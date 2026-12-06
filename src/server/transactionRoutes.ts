import { Router, Request, Response } from 'express';
import { prisma } from './prisma.js';
import { serialize, ensureCategoryExists, resolveAccountIds, accountFilterSql, likePattern } from './sqlHelpers.js';
import { detectTransfers, releaseRecategorizedTransfers, releaseTwins, relinkTwins, linkMarked } from './flows.js';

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
 * source (rule|ai|user|none), transfer (only|exclude|open = ohne Gegenkonto), import_id, locked (0|1), not_category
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
  // Umbuchungen gehören zu keiner Kategorie (technisch stehen sie unter „Sonstiges“)
  if (q.category) { where += ' AND t.category = ? AND t.is_transfer = 0'; params.push(q.category); }
  if (q.counterparty) { where += ' AND t.counterparty = ?'; params.push(q.counterparty); }
  if (q.search) {
    const like = likePattern(q.search);
    // Betrag als Suchbegriff („63,27“, „-63.27“, „63,27 €“) findet auch die Buchung mit diesem Betrag
    const amountMatch = q.search.trim().match(/^[-−+]?\s*(\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*€?$/);
    // „1.200“ ist ein Tausenderpunkt, „12.50“ ein Dezimalpunkt
    const german = amountMatch && (amountMatch[1].includes(',') || /^\d{1,3}(\.\d{3})+$/.test(amountMatch[1]));
    const amount = amountMatch ? parseFloat(german ? amountMatch[1].replace(/\./g, '').replace(',', '.') : amountMatch[1]) : NaN;
    const E = ` ESCAPE '\\'`;
    where += ` AND (t.description LIKE ?${E} OR t.counterparty LIKE ?${E} OR t.purpose LIKE ?${E} OR REPLACE(COALESCE(t.counterparty_iban, ''), ' ', '') LIKE ?${E} OR t.note LIKE ?${E}${isNaN(amount) ? '' : ' OR ABS(t.amount - ?) < 0.005'})`;
    params.push(like, like, like, likePattern(q.search.replace(/\s/g, '')), like);
    if (!isNaN(amount)) params.push(amount);
  }
  const min = parseFloat(String(q.min ?? '').replace(',', '.'));
  const max = parseFloat(String(q.max ?? '').replace(',', '.'));
  if (!isNaN(min)) { where += ' AND t.amount >= ?'; params.push(min); }
  if (!isNaN(max)) { where += ' AND t.amount <= ?'; params.push(max); }
  if (q.source === 'none') where += ' AND t.category_source IS NULL';
  else if (q.source) { where += ' AND t.category_source = ?'; params.push(q.source); }
  if (q.transfer === 'only') where += ' AND t.is_transfer = 1';
  if (q.transfer === 'exclude') where += ' AND t.is_transfer = 0';
  if (q.transfer === 'open') where += ' AND t.is_transfer = 1 AND t.transfer_account_id IS NULL';
  if (q.import_id) { const id = parseInt(q.import_id); where += ' AND t.import_id = ?'; params.push(Number.isInteger(id) ? id : -1); }
  if (q.locked === '0' || q.locked === '1') { where += ' AND t.category_locked = ?'; params.push(parseInt(q.locked)); }
  if (q.not_category) { where += " AND COALESCE(t.category, '') != ?"; params.push(q.not_category); }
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
      `SELECT t.*, a.bank as bank_name, a.name as account_name, ta.name as transfer_account_name, ta.account_type as transfer_account_type
       ${FROM} LEFT JOIN bank_accounts ta ON ta.id = t.transfer_account_id${where} ORDER BY ${sortCol} ${dir}, t.id ${dir} LIMIT ? OFFSET ?`,
      ...params, limit, offset,
    );
    // Summen ohne Umbuchungen zwischen eigenen Konten (wie Dashboard und Analyse); Anzahl der Umbuchungen separat
    const isTransfer = 't.is_transfer = 1';
    const totals: any[] = await prisma.$queryRawUnsafe(
      `SELECT COUNT(*) as total,
        COALESCE(SUM(CASE WHEN ${isTransfer} THEN 1 ELSE 0 END), 0) as transfers,
        COALESCE(SUM(CASE WHEN t.direction = 'credit' AND NOT ${isTransfer} THEN t.amount ELSE 0 END), 0) as income,
        COALESCE(SUM(CASE WHEN t.direction = 'debit' AND NOT ${isTransfer} THEN t.amount ELSE 0 END), 0) as expenses
       ${FROM}${where}`,
      ...params,
    );
    const t = serialize(totals[0]);
    res.json(serialize({
      items,
      total: Number(t.total),
      transfers: Number(t.transfers),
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
    const quote = (s: string) => (/[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
    const esc = (v: unknown) => quote(v === null || v === undefined ? '' : String(v));
    // Texte aus Auszügen, die mit = + - @ beginnen, würde Excel als Formel auswerten: Apostroph davor
    const text = (v: unknown) => {
      const s = v === null || v === undefined ? '' : String(v);
      return quote(/^\s*[=+\-@]|^[\t\r]/.test(s) ? `'${s}` : s);
    };
    const header = ['Buchungstag', 'Valuta', 'Konto', 'Empfänger', 'IBAN', 'Typ', 'Beschreibung', 'Verwendungszweck', 'Betrag', 'Währung', 'Kategorie', 'Umbuchung', 'Notiz'];
    const lines = rows.map(r => [
      esc(r.bu_date), esc(r.value_date), text(r.account_name), text(r.counterparty), text(r.counterparty_iban), text(r.type), text(r.description), text(r.purpose),
      esc(((r.direction === 'debit' ? -1 : 1) * Number(r.amount || 0)).toFixed(2).replace('.', ',')),
      text(r.currency || 'EUR'), text(r.category), Number(r.is_transfer) ? 'ja' : '', text(r.note),
    ].join(';'));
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
    const { note, is_transfer, category_locked, transfer_account_id } = req.body || {};
    const category = typeof req.body?.category === 'string' ? req.body.category.trim().slice(0, 100) : undefined;
    const data: any = {};
    // Gegenkonto von Hand: die automatische Erkennung lässt die Buchung danach in Ruhe
    if (typeof transfer_account_id === 'number') {
      const target = await prisma.bankAccount.findFirst({ where: { id: transfer_account_id, userId } });
      if (!target || target.id === tx.account_id) { res.status(400).json({ error: 'Gegenkonto nicht gefunden' }); return; }
      Object.assign(data, { transfer_account_id: target.id, is_transfer: true, transfer_locked: true });
    } else if (transfer_account_id === null) {
      Object.assign(data, { transfer_account_id: null, transfer_locked: true });
    }
    if (typeof category === 'string' && category) {
      await ensureCategoryExists(category, userId);
      Object.assign(data, { category, category_source: 'user', category_locked: true });
    }
    if (note !== undefined) data.note = note ? String(note).slice(0, 1000) : null;
    if (typeof is_transfer === 'boolean' && typeof transfer_account_id !== 'number') {
      Object.assign(data, { is_transfer, transfer_locked: true });
      if (!is_transfer) data.transfer_account_id = null;
    }
    if (typeof category_locked === 'boolean') data.category_locked = category_locked;
    // Eine Kategorie von Hand hebt die Markierung auf, solange kein Gegenkonto dranhängt
    if (data.category && data.is_transfer === undefined && tx.is_transfer && tx.transfer_account_id == null && data.transfer_account_id == null) {
      Object.assign(data, { is_transfer: false, transfer_locked: true });
    }
    const updated = await prisma.transaction.update({ where: { id }, data });
    // Verknüpfung aufgehoben oder umgehängt: Die Gegenbuchung auf dem bisherigen Konto gehört dazu. Sie bleibt
    // draußen (gesperrt), sonst verknüpfte die Erkennung sie gleich wieder und der Betrag zählte doppelt.
    const unlinked = tx.transfer_account_id != null && updated.transfer_account_id !== tx.transfer_account_id;
    if (unlinked) await releaseTwins([tx], true);
    if (updated.transfer_account_id != null && updated.transfer_account_id !== tx.transfer_account_id) {
      // Gegenkonto von Hand gesetzt: das Gegenstück auf dem anderen Konto gleich mitverknüpfen
      await relinkTwins([updated]);
      await detectTransfers(userId);
    } else if (updated.is_transfer && !tx.is_transfer && updated.transfer_account_id == null) {
      // Von Hand als Umbuchung markiert: ein passendes eigenes Konto gleich zuordnen
      await linkMarked(userId, [id]);
    }
    res.json(await prisma.transaction.findUnique({ where: { id } }) ?? updated);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

const SNAPSHOT = { id: true, category: true, category_source: true, category_locked: true, is_transfer: true, transfer_account_id: true, transfer_locked: true } as const;

/**
 * Sammelaktion für mehrere Buchungen: entweder ids oder filter (gleiche Parameter wie die Liste,
 * z. B. für „alle Treffer auswählen“). Liefert den vorherigen Zustand für „Rückgängig“.
 */
router.post('/transactions/bulk', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const { ids, filter, is_transfer } = req.body as { ids?: number[]; filter?: Record<string, string>; category?: string; is_transfer?: boolean };
    const category = typeof req.body?.category === 'string' ? req.body.category.trim().slice(0, 100) : '';
    let candidateIds: number[];
    if (filter && typeof filter === 'object') {
      const { where, params } = await buildTransactionFilter(filter, userId);
      const rows: any[] = await prisma.$queryRawUnsafe(`SELECT t.id${FROM}${where} LIMIT 20000`, ...params);
      candidateIds = rows.map(r => Number(r.id));
    } else if (Array.isArray(ids) && ids.length > 0) {
      candidateIds = ids.map(Number).filter(Number.isInteger);
    } else {
      res.status(400).json({ error: 'Keine Buchungen ausgewählt' }); return;
    }
    const own = await prisma.transaction.findMany({ where: { id: { in: candidateIds }, account: { userId } }, select: SNAPSHOT });
    const ownIds = own.map(t => t.id);
    const data: any = {};
    if (category) {
      await ensureCategoryExists(category, userId);
      Object.assign(data, { category, category_source: 'user', category_locked: true });
    }
    if (typeof is_transfer === 'boolean') {
      Object.assign(data, { is_transfer, transfer_locked: true });
      if (!is_transfer) data.transfer_account_id = null;
    }
    if (Object.keys(data).length === 0) { res.status(400).json({ error: 'Keine Änderung angegeben' }); return; }
    const result = await prisma.transaction.updateMany({ where: { id: { in: ownIds } }, data });
    // „Keine Umbuchung“ für verknüpfte Buchungen: die automatisch verknüpften Gegenbuchungen fallen mit weg
    let twins: Awaited<ReturnType<typeof releaseTwins>> = [];
    if (is_transfer === false) {
      const linked = await prisma.transaction.findMany({
        where: { id: { in: own.filter(t => t.transfer_account_id != null).map(t => t.id) } },
        select: { id: true, account_id: true, amount: true, direction: true, bu_date: true },
      });
      const target = new Map(own.map(t => [t.id, t.transfer_account_id]));
      twins = await releaseTwins(linked.map(t => ({ ...t, transfer_account_id: target.get(t.id) ?? null })), true);
    }
    // Als Umbuchung markiert: ein passendes eigenes Konto gleich zuordnen, samt Gegenbuchung dort
    if (is_transfer === true) twins = await linkMarked(userId, own.filter(t => !t.is_transfer).map(t => t.id));
    // Eine Kategorie von Hand hebt die Markierung auf, solange kein Gegenkonto dranhängt
    if (category && typeof is_transfer !== 'boolean') await releaseRecategorizedTransfers(userId, ownIds);
    res.json({ success: true, updated: result.count, previous: [...own, ...twins] });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Rückgängig: vorherigen Zustand (aus /transactions/bulk) wiederherstellen
router.post('/transactions/restore', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const items = (req.body?.items || []) as { id: number; category: string | null; category_source: string | null; category_locked: boolean; is_transfer: boolean; transfer_account_id?: number | null; transfer_locked?: boolean }[];
    if (!Array.isArray(items) || items.length === 0) { res.status(400).json({ error: 'Nichts wiederherzustellen' }); return; }
    const own = new Map((await prisma.transaction.findMany({ where: { id: { in: items.map(i => Number(i.id)).filter(Number.isInteger) }, account: { userId } }, select: { id: true, account_id: true } })).map(t => [t.id, t.account_id]));
    const valid = items.filter(i => own.has(Number(i.id)));
    const SOURCES = new Set(['rule', 'ai', 'user', 'import']);
    // Wurde die Kategorie inzwischen gelöscht oder umbenannt, gibt es sie nach „Rückgängig“ wieder
    for (const name of new Set(valid.map(i => (typeof i.category === 'string' ? i.category.trim().slice(0, 100) : '')).filter(Boolean))) {
      await ensureCategoryExists(name, userId);
    }
    // Gegenkonto nur übernehmen, wenn es (noch) ein eigenes Konto ist; sonst bleibt die Umbuchung offen
    const accounts = new Set((await prisma.bankAccount.findMany({ where: { userId }, select: { id: true } })).map(a => a.id));
    const counter = (i: { id: number; is_transfer: boolean; transfer_account_id?: number | null }) =>
      i.is_transfer && typeof i.transfer_account_id === 'number' && accounts.has(i.transfer_account_id) && i.transfer_account_id !== own.get(Number(i.id))
        ? i.transfer_account_id : null;
    await prisma.$transaction(valid.map(i => prisma.transaction.update({
      where: { id: Number(i.id) },
      data: {
        category: typeof i.category === 'string' && i.category.trim() ? i.category.trim().slice(0, 100) : null,
        category_source: i.category_source && SOURCES.has(i.category_source) ? i.category_source : null,
        category_locked: !!i.category_locked, is_transfer: !!i.is_transfer,
        // ältere Snapshots kennen Gegenkonto und Festlegung noch nicht: dann unverändert lassen
        ...(i.transfer_account_id !== undefined ? { transfer_account_id: counter(i) } : {}),
        ...(i.transfer_locked !== undefined ? { transfer_locked: !!i.transfer_locked } : {}),
      },
    })));
    res.json({ restored: valid.length });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export { router as transactionRouter };
