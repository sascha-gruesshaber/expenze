import { Router, Request, Response } from 'express';
import { prisma } from './prisma.js';
import { serialize, ensureCategoryExists, resolveAccountIds, accountFilterSql } from './sqlHelpers.js';

const router = Router();
const getUserId = (req: Request) => (req as any).userId as string;

const SORTS: Record<string, string> = {
  date: 't.bu_date',
  amount: 't.amount',
  counterparty: "LOWER(COALESCE(t.counterparty, ''))",
  category: "LOWER(COALESCE(t.category, ''))",
};

/**
 * Gemeinsamer Filter für Liste, Summen und Export.
 * Query-Parameter: year, month, dateFrom, dateTo, account_id, group_id, include_savings,
 * direction, category, search (Empfänger, Beschreibung, Zweck, IBAN), min, max (Beträge),
 * source (rule|ai|user|none), transfer (only|exclude), import_id
 */
export async function buildTransactionFilter(q: Record<string, string | undefined>, userId: string) {
  const params: any[] = [];
  const account_ids = await resolveAccountIds({ group_id: q.group_id || '' }, userId);
  let where = ' WHERE 1=1';
  where += accountFilterSql(params, { account_id: q.account_id, account_ids, include_savings: q.include_savings }, userId);
  if (q.year) { where += ` AND strftime('%Y', t.bu_date) = ?`; params.push(String(q.year)); }
  if (q.month) { where += ` AND strftime('%m', t.bu_date) = ?`; params.push(String(q.month).padStart(2, '0')); }
  if (q.dateFrom) { where += ' AND t.bu_date >= ?'; params.push(q.dateFrom); }
  if (q.dateTo) { where += ' AND t.bu_date <= ?'; params.push(q.dateTo); }
  if (q.direction) { where += ' AND t.direction = ?'; params.push(q.direction); }
  if (q.category) { where += ' AND t.category = ?'; params.push(q.category); }
  if (q.counterparty) { where += ' AND t.counterparty = ?'; params.push(q.counterparty); }
  if (q.search) {
    const like = `%${q.search}%`;
    where += ` AND (t.description LIKE ? OR t.counterparty LIKE ? OR t.purpose LIKE ? OR REPLACE(COALESCE(t.counterparty_iban, ''), ' ', '') LIKE ? OR t.note LIKE ?)`;
    params.push(like, like, like, `%${q.search.replace(/\s/g, '')}%`, like);
  }
  const min = parseFloat(String(q.min ?? '').replace(',', '.'));
  const max = parseFloat(String(q.max ?? '').replace(',', '.'));
  if (!isNaN(min)) { where += ' AND t.amount >= ?'; params.push(min); }
  if (!isNaN(max)) { where += ' AND t.amount <= ?'; params.push(max); }
  if (q.source === 'none') where += ' AND t.category_source IS NULL';
  else if (q.source) { where += ' AND t.category_source = ?'; params.push(q.source); }
  if (q.transfer === 'only') where += ' AND t.is_transfer = 1';
  if (q.transfer === 'exclude') where += ' AND t.is_transfer = 0';
  if (q.import_id) { where += ' AND t.import_id = ?'; params.push(parseInt(q.import_id)); }
  return { where, params };
}

const FROM = ' FROM transactions t INNER JOIN bank_accounts a ON t.account_id = a.id';

// Seitenweise Liste mit Gesamtsummen über den Filter
router.get('/transactions/page', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const q = req.query as Record<string, string>;
    const { where, params } = await buildTransactionFilter(q, userId);
    const limit = Math.min(Math.max(parseInt(q.limit) || 100, 1), 500);
    const offset = Math.max(parseInt(q.offset) || 0, 0);
    const sortCol = SORTS[q.sort] || SORTS.date;
    const dir = q.order === 'asc' ? 'ASC' : 'DESC';

    const items = await prisma.$queryRawUnsafe(
      `SELECT t.*, a.bank as bank_name, a.name as account_name${FROM}${where} ORDER BY ${sortCol} ${dir}, t.id ${dir} LIMIT ? OFFSET ?`,
      ...params, limit, offset,
    );
    const totals: any[] = await prisma.$queryRawUnsafe(
      `SELECT COUNT(*) as total,
        COALESCE(SUM(CASE WHEN t.direction = 'credit' THEN t.amount ELSE 0 END), 0) as income,
        COALESCE(SUM(CASE WHEN t.direction = 'debit' THEN t.amount ELSE 0 END), 0) as expenses
       ${FROM}${where}`,
      ...params,
    );
    const t = serialize(totals[0]);
    res.json(serialize({
      items,
      total: Number(t.total),
      income: Number(t.income),
      expenses: Number(t.expenses),
      next_offset: offset + limit < Number(t.total) ? offset + limit : null,
    }));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// CSV-Export der gefilterten Liste
router.get('/transactions/export.csv', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const { where, params } = await buildTransactionFilter(req.query as Record<string, string>, userId);
    const rows: any[] = await prisma.$queryRawUnsafe(
      `SELECT t.bu_date, t.value_date, a.name as account_name, t.counterparty, t.counterparty_iban, t.type, t.description, t.purpose,
        t.amount, t.direction, t.currency, t.category, t.is_transfer, t.note${FROM}${where} ORDER BY t.bu_date DESC, t.id DESC`,
      ...params,
    );
    const esc = (v: unknown) => {
      const s = v === null || v === undefined ? '' : String(v);
      return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const header = ['Buchungstag', 'Valuta', 'Konto', 'Empfänger', 'IBAN', 'Typ', 'Beschreibung', 'Verwendungszweck', 'Betrag', 'Währung', 'Kategorie', 'Umbuchung', 'Notiz'];
    const lines = rows.map(r => [
      r.bu_date, r.value_date, r.account_name, r.counterparty, r.counterparty_iban, r.type, r.description, r.purpose,
      ((r.direction === 'debit' ? -1 : 1) * Number(r.amount || 0)).toFixed(2).replace('.', ','),
      r.currency || 'EUR', r.category, Number(r.is_transfer) ? 'ja' : '', r.note,
    ].map(esc).join(';'));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="expenze-export-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send('﻿' + [header.join(';'), ...lines].join('\r\n'));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Einzelne Buchung ändern: Kategorie, Notiz, Umbuchung
router.patch('/transactions/:id', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const id = parseInt(req.params.id as string);
    const tx = await prisma.transaction.findFirst({ where: { id, account: { userId } } });
    if (!tx) { res.status(404).json({ error: 'Transaktion nicht gefunden' }); return; }
    const { category, note, is_transfer, category_locked } = req.body || {};
    const data: any = {};
    if (typeof category === 'string' && category) {
      await ensureCategoryExists(category, userId);
      Object.assign(data, { category, category_source: 'user', category_locked: true });
    }
    if (note !== undefined) data.note = note ? String(note).slice(0, 1000) : null;
    if (typeof is_transfer === 'boolean') data.is_transfer = is_transfer;
    if (typeof category_locked === 'boolean') data.category_locked = category_locked;
    const updated = await prisma.transaction.update({ where: { id }, data });
    res.json(updated);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Sammelaktion für mehrere Buchungen
router.post('/transactions/bulk', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const { ids, category, is_transfer } = req.body as { ids: number[]; category?: string; is_transfer?: boolean };
    if (!Array.isArray(ids) || ids.length === 0) { res.status(400).json({ error: 'Keine Buchungen ausgewählt' }); return; }
    const own = await prisma.transaction.findMany({ where: { id: { in: ids.map(Number) }, account: { userId } }, select: { id: true } });
    const ownIds = own.map(t => t.id);
    const data: any = {};
    if (category) {
      await ensureCategoryExists(category, userId);
      Object.assign(data, { category, category_source: 'user', category_locked: true });
    }
    if (typeof is_transfer === 'boolean') data.is_transfer = is_transfer;
    if (Object.keys(data).length === 0) { res.status(400).json({ error: 'Keine Änderung angegeben' }); return; }
    const result = await prisma.transaction.updateMany({ where: { id: { in: ownIds } }, data });
    res.json({ success: true, updated: result.count });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export { router as transactionRouter };
