import { Router, Request, Response } from 'express';
import { prisma } from './prisma.js';
import type { BankTemplateConfig } from './parsers/types.js';
import { invalidateTemplateCache } from './parsers/registry.js';
import { parseWithTemplate } from './parsers/templateParser.js';
import { PRESET_MODELS, fetchAllModels, fetchZdrModelIds, fetchAvailableModelIds, assertZdrModel } from './ai.js';
import { PROVIDERS, PROVIDER_IDS, PROVIDER_DEFAULTS, KEYS, isProviderId, resolveAiConfig, isConfigured, getInstanceDefaults, listProviderModels, validateBaseUrl, type AiProviderId } from './aiProvider.js';
import { requireAuth } from './authMiddleware.js';
import { chatRouter } from './chat.js';
import { importRouter } from './importRoutes.js';
import { transactionRouter } from './transactionRoutes.js';
import { suggestionRouter } from './categorySuggestions.js';
import { insightRouter } from './insightRoutes.js';
import { chatThreadRouter } from './chatThreads.js';
import { pdfRouter } from './pdfRoutes.js';
import { flowRouter } from './flowRoutes.js';
import { ZONES, accountStates, detectTransfers, parseMatchRules, serializeMatchRules, unlinkAccount } from './flows.js';
import { serialize, ensureCategoryExists, upsertSetting, excludeTransfersSql, resolveAccountIds, accountFilterSql, likePattern } from './sqlHelpers.js';

const router = Router();

// All API routes require authentication
router.use(requireAuth);
router.use(chatRouter);
router.use(importRouter);
router.use(transactionRouter);
router.use(suggestionRouter);
router.use(insightRouter);
router.use(chatThreadRouter);
router.use(pdfRouter);
router.use(flowRouter);

function getUserId(req: Request): string {
  return (req as any).userId;
}

// Get transactions with optional filters
router.get('/transactions', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const { month, year, direction, category, search, limit = '500', account_id, include_savings, group_id, dateFrom, dateTo } = req.query as Record<string, string>;
    const account_ids = await resolveAccountIds({ group_id }, userId);

    let sql = 'SELECT t.*, a.bank as bank_name FROM transactions t INNER JOIN bank_accounts a ON t.account_id = a.id WHERE 1=1';
    const params: any[] = [];

    sql += accountFilterSql(params, { account_id, account_ids, include_savings }, userId);
    if (year) { sql += ` AND strftime('%Y', t.bu_date) = ?`; params.push(year); }
    if (month) { sql += ` AND strftime('%m', t.bu_date) = ?`; params.push(month.padStart(2, '0')); }
    if (dateFrom) { sql += ` AND t.bu_date >= ?`; params.push(dateFrom); }
    if (dateTo) { sql += ` AND t.bu_date <= ?`; params.push(dateTo); }
    if (direction) { sql += ' AND t.direction = ?'; params.push(direction); }
    if (category) { sql += ' AND t.category = ?'; params.push(category); }
    if (search) { sql += ` AND (t.description LIKE ? ESCAPE '\\' OR t.counterparty LIKE ? ESCAPE '\\')`; params.push(likePattern(search), likePattern(search)); }

    sql += ' ORDER BY t.bu_date DESC LIMIT ?';
    params.push(Math.min(Math.max(parseInt(limit) || 500, 1), 5000));

    const rows = await prisma.$queryRawUnsafe(sql, ...params);
    res.json(serialize(rows));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Monthly overview
router.get('/analysis/monthly', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const { account_id, include_savings, group_id, dateFrom, dateTo } = req.query as Record<string, string>;
    const account_ids = await resolveAccountIds({ group_id }, userId);
    let sql = `
      SELECT
        strftime('%Y-%m', t.bu_date) as month,
        SUM(CASE WHEN t.direction='credit' THEN t.amount ELSE 0 END) as income,
        SUM(CASE WHEN t.direction='debit' THEN t.amount ELSE 0 END) as expenses,
        COUNT(*) as count
      FROM transactions t
      INNER JOIN bank_accounts a ON t.account_id = a.id
      WHERE 1=1
    `;
    const params: any[] = [];
    sql += accountFilterSql(params, { account_id, account_ids, include_savings }, userId);
    sql += excludeTransfersSql();
    sql += ' AND t.bu_date IS NOT NULL';
    // Ein Zeitraum mitten im Monat zählt nur seine Tage, nicht die ganzen Randmonate
    if (dateFrom) { sql += ' AND t.bu_date >= ?'; params.push(dateFrom); }
    if (dateTo) { sql += ' AND t.bu_date <= ?'; params.push(dateTo); }
    sql += ' GROUP BY month ORDER BY month ASC';

    const rows = await prisma.$queryRawUnsafe(sql, ...params);
    res.json(serialize(rows));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Category breakdown
router.get('/analysis/categories', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const { year, month, direction = 'debit', account_id, include_savings, group_id, dateFrom, dateTo } = req.query as Record<string, string>;
    const account_ids = await resolveAccountIds({ group_id }, userId);

    let sql = `
      SELECT t.category,
        CAST(SUM(t.amount) AS REAL) as total,
        COUNT(*) as count,
        COALESCE(c.category_type, 'default') as category_type
      FROM transactions t
      INNER JOIN bank_accounts a ON t.account_id = a.id
      LEFT JOIN categories c ON c.name = t.category AND c.userId = ?
      WHERE t.direction = ?
    `;
    const params: any[] = [userId, direction];

    sql += accountFilterSql(params, { account_id, account_ids, include_savings }, userId);
    sql += excludeTransfersSql();
    if (year) { sql += ` AND strftime('%Y', t.bu_date) = ?`; params.push(year); }
    if (month) { sql += ` AND strftime('%m', t.bu_date) = ?`; params.push(month.padStart(2, '0')); }
    if (dateFrom) { sql += ` AND t.bu_date >= ?`; params.push(dateFrom); }
    if (dateTo) { sql += ` AND t.bu_date <= ?`; params.push(dateTo); }

    sql += ' GROUP BY t.category ORDER BY total DESC';
    const rows = await prisma.$queryRawUnsafe(sql, ...params);
    res.json(serialize(rows));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Stats summary
router.get('/analysis/summary', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const { account_id, include_savings, group_id } = req.query as Record<string, string>;
    const account_ids = await resolveAccountIds({ group_id }, userId);
    let sql = `
      SELECT
        COUNT(*) as total_transactions,
        SUM(CASE WHEN t.direction='credit' THEN t.amount ELSE 0 END) as total_income,
        SUM(CASE WHEN t.direction='debit' THEN t.amount ELSE 0 END) as total_expenses,
        MIN(t.bu_date) as earliest,
        MAX(t.bu_date) as latest
      FROM transactions t
      INNER JOIN bank_accounts a ON t.account_id = a.id
      WHERE 1=1
    `;
    const params: any[] = [];
    sql += accountFilterSql(params, { account_id, account_ids, include_savings }, userId);
    sql += excludeTransfersSql();

    const totals: any[] = await prisma.$queryRawUnsafe(sql, ...params);
    res.json({ stats: serialize(totals[0]) });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Get all available categories (user-scoped)
router.get('/categories', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const rows = await prisma.category.findMany({ where: { userId }, orderBy: { name: 'asc' } });
    res.json(rows.map(r => r.name));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// List all bank accounts with transaction counts, current balance and linked transfers (user-scoped)
router.get('/accounts', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const accounts = await prisma.bankAccount.findMany({
      where: { userId },
      include: { _count: { select: { transactions: true } } },
      orderBy: { created_at: 'desc' },
    });
    const states = await accountStates(userId);
    res.json(accounts.map(a => ({
      ...a,
      match_rules: parseMatchRules(a.match_rules),
      transaction_count: a._count.transactions,
      ...states.get(a.id),
      _count: undefined,
    })));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Stichtagswert aus dem Body: beide Felder zusammen oder beide leer. */
function anchorFromBody(body: any): { anchor_balance: number | null; anchor_date: string | null } | { error: string } | undefined {
  if (body.anchor_balance === undefined && body.anchor_date === undefined) return undefined;
  const empty = (v: unknown) => v === null || v === undefined || v === '';
  if (empty(body.anchor_balance) && empty(body.anchor_date)) return { anchor_balance: null, anchor_date: null };
  const balance = Number(body.anchor_balance);
  if (empty(body.anchor_balance) || !Number.isFinite(balance)) return { error: 'Kontostand zum Stichtag fehlt' };
  if (!ISO_DATE.test(String(body.anchor_date || ''))) return { error: 'Stichtag bitte als Datum angeben' };
  return { anchor_balance: balance, anchor_date: String(body.anchor_date) };
}

// Konto ohne Auszüge anlegen: Bewegungen ergeben sich aus den Gegenbuchungen der anderen Konten
router.post('/accounts', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const { name, bank, account_type, iban, match_rules } = req.body || {};
    if (!String(name || '').trim()) return res.status(400).json({ error: 'Name erforderlich' });
    if (account_type !== undefined && !ZONES.includes(account_type)) return res.status(400).json({ error: 'Unbekannter Kontotyp' });
    const anchor = anchorFromBody(req.body || {});
    if (anchor && 'error' in anchor) return res.status(400).json({ error: anchor.error });
    const cleanIban = String(iban || '').replace(/\s/g, '').toUpperCase() || null;
    if (cleanIban) {
      const taken = (await prisma.bankAccount.findMany({ where: { userId, iban: { not: null } }, select: { name: true, iban: true } }))
        .find(a => a.iban!.replace(/\s/g, '').toUpperCase() === cleanIban);
      if (taken) return res.status(409).json({ error: `Diese IBAN gehört schon zum Konto „${taken.name}“` });
    }
    const account = await prisma.bankAccount.create({
      data: {
        name: String(name).trim(),
        bank: String(bank || '').trim() || 'Ohne Bank',
        account_type: account_type || 'savings',
        iban: cleanIban,
        is_virtual: true,
        match_rules: serializeMatchRules(match_rules),
        ...(anchor || {}),
        created_at: new Date().toISOString(),
        userId,
      },
    });
    const linked = await detectTransfers(userId, account.id);
    res.json({ ...account, match_rules: parseMatchRules(account.match_rules), linked });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Update bank account
router.patch('/accounts/:id', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const id = parseInt(req.params.id as string);
    const existing = await prisma.bankAccount.findFirst({ where: { id, userId } });
    if (!existing) return res.status(404).json({ error: 'Konto nicht gefunden' });

    const { name, account_type, bank, is_active, iban, account_number, bic, holder, currency, notes, match_rules } = req.body;
    const data: any = {};
    if (name !== undefined) {
      if (!String(name ?? '').trim()) return res.status(400).json({ error: 'Name erforderlich' });
      data.name = String(name).trim();
    }
    if (account_type !== undefined && !ZONES.includes(account_type)) return res.status(400).json({ error: 'Unbekannter Kontotyp' });
    if (account_type !== undefined) data.account_type = account_type;
    if (bank !== undefined) data.bank = bank;
    if (is_active !== undefined) data.is_active = is_active;
    if (iban !== undefined) {
      // Wie beim Anlegen: ohne Leerzeichen, groß, und nicht doppelt – zwei Konten mit derselben IBAN
      // machen die Zuordnung von Umbuchungen und Importen zufällig
      const cleanIban = String(iban || '').replace(/\s/g, '').toUpperCase() || null;
      if (cleanIban) {
        const taken = (await prisma.bankAccount.findMany({ where: { userId, id: { not: id }, iban: { not: null } }, select: { name: true, iban: true } }))
          .find(a => a.iban!.replace(/\s/g, '').toUpperCase() === cleanIban);
        if (taken) return res.status(409).json({ error: `Diese IBAN gehört schon zum Konto „${taken.name}“` });
      }
      data.iban = cleanIban;
    }
    if (account_number !== undefined) data.account_number = account_number || null;
    if (bic !== undefined) data.bic = bic || null;
    if (holder !== undefined) data.holder = holder || null;
    if (currency !== undefined) data.currency = currency;
    if (notes !== undefined) data.notes = notes || null;
    if (match_rules !== undefined) data.match_rules = serializeMatchRules(match_rules);
    const anchor = anchorFromBody(req.body || {});
    if (anchor && 'error' in anchor) return res.status(400).json({ error: anchor.error });
    Object.assign(data, anchor || {});

    const account = await prisma.bankAccount.update({ where: { id }, data });
    // Geänderte IBAN oder Erkennungsregeln: automatische Verknüpfungen neu bestimmen
    if (account.iban !== existing.iban || account.match_rules !== existing.match_rules) {
      await unlinkAccount(id);
      await detectTransfers(userId, id);
    }
    res.json({ ...account, match_rules: parseMatchRules(account.match_rules) });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Delete bank account and its transactions
router.delete('/accounts/:id', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const id = parseInt(req.params.id as string);
    const existing = await prisma.bankAccount.findFirst({ where: { id, userId } });
    if (!existing) return res.status(404).json({ error: 'Konto nicht gefunden' });

    // Buchungen anderer Konten, die hierher zeigten, bleiben Umbuchungen, aber ohne Gegenkonto
    await unlinkAccount(id, true);
    await prisma.$transaction([
      prisma.transaction.deleteMany({ where: { account_id: id } }),
      prisma.bankAccount.delete({ where: { id } }),
    ]);
    await detectTransfers(userId);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== Account Groups CRUD ====================

// List all groups with member accounts and transaction counts
router.get('/account-groups', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const groups = await prisma.accountGroup.findMany({
      where: { userId },
      include: { accounts: true },
      orderBy: { name: 'asc' },
    });

    // Gather tx counts for all accounts in groups
    const allAccountIds = groups.flatMap(g => g.accounts.map(a => a.id));
    let txCounts: Record<number, number> = {};
    if (allAccountIds.length > 0) {
      const rows: any[] = await prisma.$queryRawUnsafe(
        `SELECT account_id, COUNT(*) as count FROM transactions WHERE account_id IN (${allAccountIds.map(() => '?').join(',')}) GROUP BY account_id`,
        ...allAccountIds,
      );
      for (const r of rows) txCounts[Number(r.account_id)] = Number(r.count);
    }

    res.json(groups.map(g => ({
      id: g.id,
      name: g.name,
      account_type: g.account_type,
      is_active: g.is_active,
      accounts: g.accounts.map(a => ({
        id: a.id,
        name: a.name,
        bank: a.bank,
        iban: a.iban,
        account_type: a.account_type,
        transaction_count: txCounts[a.id] || 0,
      })),
      transaction_count: g.accounts.reduce((sum, a) => sum + (txCounts[a.id] || 0), 0),
    })));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Create a new group
router.post('/account-groups', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const { name, accountIds, account_type } = req.body;
    if (!name) return res.status(400).json({ error: 'Name erforderlich' });

    const groupData: any = { name, userId };
    if (account_type && !ZONES.includes(account_type)) return res.status(400).json({ error: 'Unbekannter Kontotyp' });
    if (account_type) groupData.account_type = account_type;

    const group = await prisma.accountGroup.create({ data: groupData });

    if (accountIds?.length) {
      const memberData: any = { group_id: group.id };
      if (group.account_type) memberData.account_type = group.account_type;
      memberData.is_active = group.is_active;
      await prisma.bankAccount.updateMany({
        where: { id: { in: accountIds }, userId },
        data: memberData,
      });
    }

    res.json(group);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Rename a group
router.patch('/account-groups/:id', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const id = parseInt(req.params.id as string);
    const { name, account_type, is_active } = req.body;

    const group = await prisma.accountGroup.findFirst({ where: { id, userId } });
    if (!group) return res.status(404).json({ error: 'Gruppe nicht gefunden' });

    const data: any = {};
    if (name !== undefined) data.name = name;
    if (account_type !== undefined && !ZONES.includes(account_type)) return res.status(400).json({ error: 'Unbekannter Kontotyp' });
    if (account_type !== undefined) data.account_type = account_type;
    if (is_active !== undefined) data.is_active = is_active;

    const updated = await prisma.accountGroup.update({ where: { id }, data });

    // Cascade type/active changes to member accounts
    if (account_type !== undefined || is_active !== undefined) {
      const memberData: any = {};
      if (account_type !== undefined) memberData.account_type = account_type;
      if (is_active !== undefined) memberData.is_active = is_active;
      await prisma.bankAccount.updateMany({ where: { group_id: id }, data: memberData });
    }

    res.json(updated);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Delete a group (accounts preserved, ungrouped via SetNull)
router.delete('/account-groups/:id', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const id = parseInt(req.params.id as string);

    const group = await prisma.accountGroup.findFirst({ where: { id, userId } });
    if (!group) return res.status(404).json({ error: 'Gruppe nicht gefunden' });

    // Ungroup accounts first, then delete group
    await prisma.bankAccount.updateMany({ where: { group_id: id }, data: { group_id: null } });
    await prisma.accountGroup.delete({ where: { id } });
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Assign accounts to a group
router.post('/account-groups/:id/accounts', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const id = parseInt(req.params.id as string);
    const { accountIds } = req.body;
    if (!accountIds?.length) return res.status(400).json({ error: 'accountIds erforderlich' });

    const group = await prisma.accountGroup.findFirst({ where: { id, userId } });
    if (!group) return res.status(404).json({ error: 'Gruppe nicht gefunden' });

    await prisma.bankAccount.updateMany({
      where: { id: { in: accountIds }, userId },
      data: { group_id: id, account_type: group.account_type, is_active: group.is_active },
    });
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Remove a single account from a group
router.delete('/account-groups/:id/accounts/:accountId', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const groupId = parseInt(req.params.id as string);
    const accountId = parseInt(req.params.accountId as string);

    const account = await prisma.bankAccount.findFirst({ where: { id: accountId, group_id: groupId, userId } });
    if (!account) return res.status(404).json({ error: 'Konto nicht in Gruppe gefunden' });

    await prisma.bankAccount.update({ where: { id: accountId }, data: { group_id: null } });
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== Category Rules CRUD ====================

// List all rules with tx count per category (user-scoped)
router.get('/category-rules', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const rules = await prisma.categoryRule.findMany({ where: { userId }, orderBy: { priority: 'asc' } });
    const counts: any[] = await prisma.$queryRawUnsafe(
      `SELECT t.category, COUNT(*) as count FROM transactions t INNER JOIN bank_accounts a ON t.account_id = a.id WHERE a.userId = ? GROUP BY t.category`,
      userId
    );
    const countMap: Record<string, number> = {};
    for (const row of counts) {
      countMap[row.category] = Number(row.count);
    }
    res.json(rules.map(r => ({ ...r, tx_count: countMap[r.category] || 0 })));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Create rule
const RULE_TYPES = ['keyword', 'exact', 'regex'];
const RULE_FIELDS = ['description', 'counterparty', 'both', 'counterparty_iban', 'creditor_id'];

/** Prüft die Angaben einer Regel so, wie sie danach gespeichert wäre. Liefert die Fehlermeldung oder die Werte. */
function checkRule(body: any, existing?: { category: string; pattern: string; match_field: string; match_type: string; priority: number }) {
  const text = (v: unknown, fallback?: string) => (v === undefined ? fallback : typeof v === 'string' ? v.trim() : '');
  const category = text(body?.category, existing?.category);
  const pattern = text(body?.pattern, existing?.pattern);
  // Ohne Angabe gilt „regex“ (wie bisher)
  const match_type = body?.match_type ?? existing?.match_type ?? 'regex';
  const match_field = body?.match_field ?? existing?.match_field ?? 'description';
  const priority = body?.priority ?? existing?.priority ?? 100;
  if (!category || !pattern) return { error: 'Kategorie und Muster erforderlich' };
  if (category.length > 100) return { error: 'Kategorie ist zu lang' };
  if (pattern.length > 500) return { error: 'Muster ist zu lang (höchstens 500 Zeichen)' };
  if (!RULE_TYPES.includes(match_type)) return { error: 'Unbekannter Regeltyp' };
  if (!RULE_FIELDS.includes(match_field)) return { error: 'Unbekanntes Feld' };
  if (!Number.isInteger(priority) || priority < 0 || priority > 100000) return { error: 'Priorität muss eine ganze Zahl ab 0 sein' };
  if (match_type === 'regex') {
    try { new RegExp(pattern); } catch { return { error: 'Ungültiger regulärer Ausdruck' }; }
  }
  return { data: { category, pattern, match_field, match_type, priority } };
}

router.post('/category-rules', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const checked = checkRule(req.body);
    if (!checked.data) return res.status(400).json({ error: checked.error });
    await ensureCategoryExists(checked.data.category, userId);
    const rule = await prisma.categoryRule.create({
      data: {
        ...checked.data,
        is_default: false,
        created_at: new Date().toISOString(),
        userId,
      },
    });
    res.json(rule);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Update rule
router.patch('/category-rules/:id', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const id = parseInt(req.params.id as string);
    const existing = await prisma.categoryRule.findFirst({ where: { id, userId } });
    if (!existing) return res.status(404).json({ error: 'Regel nicht gefunden' });

    // Gilt für die Kombination, die danach gespeichert ist (auch wenn nur Muster oder nur Typ geändert wird)
    const checked = checkRule(req.body || {}, existing);
    if (!checked.data) return res.status(400).json({ error: checked.error });
    if (checked.data.category !== existing.category) await ensureCategoryExists(checked.data.category, userId);

    const rule = await prisma.categoryRule.update({ where: { id }, data: checked.data });
    res.json(rule);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Delete rule
router.delete('/category-rules/:id', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const existing = await prisma.categoryRule.findFirst({ where: { id: parseInt(req.params.id as string), userId } });
    if (!existing) return res.status(404).json({ error: 'Regel nicht gefunden' });
    await prisma.categoryRule.delete({ where: { id: existing.id } });
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Categories overview with tx counts, totals, rule counts (user-scoped)
router.get('/categories/overview', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const { year, month, account_id, include_savings, group_id, dateFrom, dateTo } = req.query as Record<string, string>;
    const account_ids = await resolveAccountIds({ group_id }, userId);

    const allCats = await prisma.category.findMany({ where: { userId }, orderBy: { name: 'asc' } });

    let sql = `
      SELECT
        t.category,
        COUNT(*) as tx_count,
        CAST(SUM(CASE WHEN t.direction='debit' THEN t.amount ELSE 0 END) AS REAL) as total_debit,
        CAST(SUM(CASE WHEN t.direction='credit' THEN t.amount ELSE 0 END) AS REAL) as total_credit
      FROM transactions t
      INNER JOIN bank_accounts a ON t.account_id = a.id
      WHERE 1=1
    `;
    // Umbuchungen gehören zu keiner Kategorie (technisch stehen sie unter „Sonstiges“)
    sql += excludeTransfersSql();
    const params: any[] = [];
    sql += accountFilterSql(params, { account_id, account_ids, include_savings }, userId);
    if (year) { sql += ` AND strftime('%Y', t.bu_date) = ?`; params.push(year); }
    if (month) { sql += ` AND strftime('%m', t.bu_date) = ?`; params.push(month.padStart(2, '0')); }
    if (dateFrom) { sql += ` AND t.bu_date >= ?`; params.push(dateFrom); }
    if (dateTo) { sql += ` AND t.bu_date <= ?`; params.push(dateTo); }
    sql += ' GROUP BY t.category';

    const txStatsRaw: any[] = await prisma.$queryRawUnsafe(sql, ...params);
    const txStats = serialize(txStatsRaw);
    const statsMap: Record<string, any> = {};
    for (const s of txStats) {
      statsMap[s.category] = s;
    }

    const rules = await prisma.categoryRule.findMany({ where: { userId } });
    const ruleCountMap: Record<string, number> = {};
    for (const r of rules) {
      ruleCountMap[r.category] = (ruleCountMap[r.category] || 0) + 1;
    }

    const result = allCats.map(c => ({
      category: c.name,
      category_id: c.id,
      is_default: c.is_default,
      category_type: c.category_type,
      tx_count: Number(statsMap[c.name]?.tx_count ?? 0),
      total_debit: Number(statsMap[c.name]?.total_debit ?? 0),
      total_credit: Number(statsMap[c.name]?.total_credit ?? 0),
      rule_count: ruleCountMap[c.name] || 0,
    }));

    result.sort((a, b) => {
      // Used categories first, then unused
      if (a.tx_count > 0 && b.tx_count === 0) return -1;
      if (a.tx_count === 0 && b.tx_count > 0) return 1;
      // Within each group, sort by name
      return a.category.localeCompare(b.category, 'de');
    });

    res.json(serialize(result));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== Category CRUD ====================

// Create a new category
router.post('/categories', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const { name } = req.body;
    if (!name || typeof name !== 'string' || name.trim().length === 0) {
      return res.status(400).json({ error: 'Name darf nicht leer sein' });
    }
    const trimmed = name.trim();
    const existing = await prisma.category.findFirst({ where: { name: trimmed, userId } });
    if (existing) {
      return res.status(409).json({ error: 'Kategorie existiert bereits' });
    }
    const cat = await prisma.category.create({
      data: { name: trimmed, is_default: false, userId, created_at: new Date().toISOString() },
    });
    res.json(cat);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Update a category (rename)
router.patch('/categories/:id', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const id = parseInt(req.params.id as string);
    const { name } = req.body;
    const cat = await prisma.category.findFirst({ where: { id, userId } });
    if (!cat) return res.status(404).json({ error: 'Kategorie nicht gefunden' });

    const data: any = {};

    if (name !== undefined) {
      if (typeof name !== 'string' || name.trim().length === 0) {
        return res.status(400).json({ error: 'Name darf nicht leer sein' });
      }
      if (cat.name === 'Sonstiges') return res.status(400).json({ error: '"Sonstiges" kann nicht umbenannt werden' });

      const trimmed = name.trim();
      if (trimmed !== cat.name) {
        const duplicate = await prisma.category.findFirst({ where: { name: trimmed, userId } });
        if (duplicate) return res.status(409).json({ error: 'Kategorie existiert bereits' });
        data.name = trimmed;
      }
    }

    if (Object.keys(data).length === 0) return res.json(cat);

    // Umbenennen wirkt auf Buchungen, Regeln, Vorschläge und Budget: alles oder nichts
    const renamed = data.name && data.name !== cat.name;
    const clash = renamed ? await prisma.budget.findFirst({ where: { userId, category: data.name } }) : null;
    const [updated] = await prisma.$transaction([
      prisma.category.update({ where: { id }, data }),
      ...(renamed ? [
        prisma.$executeRawUnsafe(
          `UPDATE transactions SET category = ? WHERE category = ? AND account_id IN (SELECT id FROM bank_accounts WHERE userId = ?)`,
          data.name, cat.name, userId
        ),
        prisma.$executeRawUnsafe(`UPDATE category_rules SET category = ? WHERE category = ? AND userId = ?`, data.name, cat.name, userId),
        // KI-Vorschläge auf den alten Namen würden ihn beim Annehmen wieder anlegen
        prisma.categorySuggestion.updateMany({ where: { userId, suggested_category: cat.name }, data: { suggested_category: data.name } }),
        // Budget mitnehmen, sofern unter dem neuen Namen noch keins existiert
        clash
          ? prisma.budget.deleteMany({ where: { userId, category: cat.name } })
          : prisma.budget.updateMany({ where: { userId, category: cat.name }, data: { category: data.name } }),
      ] : []),
    ]);

    res.json(updated);
  } catch (err: any) {
    if (err?.code === 'P2002') return res.status(409).json({ error: 'Kategorie existiert bereits' });
    res.status(500).json({ error: err.message });
  }
});

// Delete a category (reassign transactions + rules to replacement)
router.post('/categories/:id/delete', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const id = parseInt(req.params.id as string);
    const { replacement_category } = req.body;
    const cat = await prisma.category.findFirst({ where: { id, userId } });
    if (!cat) return res.status(404).json({ error: 'Kategorie nicht gefunden' });
    if (cat.name === 'Sonstiges') return res.status(400).json({ error: '"Sonstiges" kann nicht gelöscht werden' });

    const replacement = String(replacement_category ?? '').trim() || 'Sonstiges';
    if (replacement === cat.name) return res.status(400).json({ error: 'Ersatzkategorie muss eine andere sein' });
    await ensureCategoryExists(replacement, userId);

    // Nach „Sonstiges“ verschoben heißt: wieder offen. Die Festlegung fällt weg, damit Regeln und
    // KI-Vorschläge die Buchungen wieder einordnen können.
    const toFallback = replacement === 'Sonstiges';
    const [txUpdated] = await prisma.$transaction([
      prisma.$executeRawUnsafe(
        `UPDATE transactions SET category = ?${toFallback ? ', category_locked = 0, category_source = NULL' : ''} WHERE category = ? AND account_id IN (SELECT id FROM bank_accounts WHERE userId = ?)`,
        replacement, cat.name, userId
      ),
      // Regeln auf „Sonstiges“ wären wirkungslos: dann entfallen sie
      toFallback
        ? prisma.categoryRule.deleteMany({ where: { userId, category: cat.name } })
        : prisma.categoryRule.updateMany({ where: { userId, category: cat.name }, data: { category: replacement } }),
      prisma.category.delete({ where: { id } }),
      prisma.budget.deleteMany({ where: { userId, category: cat.name } }),
      // Offene KI-Vorschläge auf die gelöschte Kategorie würden sie beim Annehmen wieder anlegen
      prisma.categorySuggestion.deleteMany({ where: { userId, suggested_category: cat.name, status: 'pending' } }),
    ]);

    res.json({ success: true, reassigned_transactions: txUpdated });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ── KI-Anbieter (je Nutzer) ──────────────────────────────────────────

function maskKey(key: string | null | undefined): string {
  return key ? '•'.repeat(Math.max(0, Math.min(key.length, 24) - 4)) + key.slice(-4) : '';
}

router.get('/settings/ai', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const [cfg, rows] = await Promise.all([
      resolveAiConfig(userId),
      prisma.setting.findMany({ where: { userId, key: { in: [...PROVIDER_IDS.map(KEYS.apiKey), KEYS.customBaseUrl, KEYS.disableThinking] } } }),
    ]);
    const get = (k: string) => rows.find(r => r.key === k)?.value;
    const inst = getInstanceDefaults();
    res.json({
      provider: cfg.provider,
      userChoice: cfg.userChoice,
      configured: isConfigured(cfg),
      model: cfg.model,
      zdr: cfg.zdr,
      usingInstanceKey: cfg.instanceKey,
      disableThinking: cfg.disableThinking,
      customBaseUrl: get(KEYS.customBaseUrl) ?? '',
      effectiveBaseUrl: cfg.provider === 'custom' ? cfg.baseUrl : null,
      instance: {
        provider: inst.provider,
        hasKey: inst.hasKey,
        baseUrl: inst.baseUrl,
        model: inst.model,
        disableThinking: inst.disableThinking,
        allowCustomUrl: inst.allowCustomUrl,
      },
      providers: PROVIDER_IDS.map(id => ({
        ...PROVIDERS[id],
        defaultModel: PROVIDER_DEFAULTS[id].model,
        hasOwnKey: !!get(KEYS.apiKey(id)),
        maskedKey: maskKey(get(KEYS.apiKey(id))),
      })),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/settings/ai', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const { provider, disableThinking, customBaseUrl } = req.body || {};
    if (provider !== undefined) {
      if (provider === null) {
        await prisma.setting.deleteMany({ where: { userId, key: KEYS.provider } });
      } else if (!isProviderId(provider)) {
        return res.status(400).json({ error: 'Unbekannter KI-Anbieter' });
      } else {
        await upsertSetting(KEYS.provider, provider, userId);
      }
    }
    if (disableThinking !== undefined) {
      if (disableThinking === null) await prisma.setting.deleteMany({ where: { userId, key: KEYS.disableThinking } });
      else await upsertSetting(KEYS.disableThinking, String(!!disableThinking), userId);
    }
    if (customBaseUrl !== undefined) {
      if (!customBaseUrl) {
        await prisma.setting.deleteMany({ where: { userId, key: KEYS.customBaseUrl } });
      } else {
        if (!getInstanceDefaults().allowCustomUrl) return res.status(403).json({ error: 'Eigene Server-Adressen sind in dieser Installation abgeschaltet' });
        try { await upsertSetting(KEYS.customBaseUrl, validateBaseUrl(String(customBaseUrl)), userId); }
        catch (e: any) { return res.status(400).json({ error: e.message }); }
      }
    }
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/settings/ai/key', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const { provider, apiKey } = req.body || {};
    if (!isProviderId(provider)) return res.status(400).json({ error: 'Unbekannter KI-Anbieter' });
    const key = typeof apiKey === 'string' ? apiKey.trim() : '';
    if (!key || /\s/.test(key)) return res.status(400).json({ error: 'Ungültiger API-Key' });
    if (provider === 'openrouter' && !key.startsWith('sk-')) return res.status(400).json({ error: 'Ungültiger API-Key. OpenRouter-Keys beginnen mit "sk-".' });
    if (provider === 'anthropic' && !key.startsWith('sk-ant-')) return res.status(400).json({ error: 'Ungültiger API-Key. Anthropic-Keys beginnen mit "sk-ant-".' });
    await upsertSetting(KEYS.apiKey(provider), key, userId);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/settings/ai/key', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const provider = (req.body?.provider ?? req.query.provider) as string;
    if (!isProviderId(provider)) return res.status(400).json({ error: 'Unbekannter KI-Anbieter' });
    await prisma.setting.deleteMany({ where: { userId, key: KEYS.apiKey(provider) } });
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

/** Kurzstatus für Seiten, die KI nur anbieten, wenn sie nutzbar ist. */
router.get('/settings/api-key', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const cfg = await resolveAiConfig(userId);
    res.json({ hasKey: isConfigured(cfg), provider: cfg.provider });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ── AI Import Consent Setting ────────────────────────────────────────

router.get('/settings/ai-import', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const setting = await prisma.setting.findFirst({ where: { key: 'ai_import_allowed', userId } });
    res.json({ allowed: setting?.value === 'true' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/settings/ai-import', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const { allowed } = req.body as { allowed: boolean };
    await upsertSetting('ai_import_allowed', String(!!allowed), userId);
    res.json({ success: true, allowed: !!allowed });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ── KI-Modell (je Nutzer und Anbieter) ───────────────────────────────

const customModelsKey = (p: AiProviderId) => p === 'openrouter' ? 'custom_models' : `custom_models_${p}`;

router.get('/settings/ai-model', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const cfg = await resolveAiConfig(userId);
    const p = cfg.provider;
    const customRow = await prisma.setting.findFirst({ where: { key: customModelsKey(p), userId } });
    const custom: string[] = customRow?.value ? JSON.parse(customRow.value) : [];
    let presets: { id: string; label: string }[] = [];
    let zdrIds = new Set<string>();
    let availableIds = new Set<string>();
    let listError: string | undefined;
    if (p === 'openrouter') {
      presets = PRESET_MODELS;
      [zdrIds, availableIds] = await Promise.all([
        fetchZdrModelIds().catch(() => new Set<string>()),
        fetchAvailableModelIds(cfg.apiKey),
      ]);
    } else {
      try {
        const models = await listProviderModels(cfg);
        presets = models.map(m => ({ id: m.id, label: m.name }));
        availableIds = new Set(models.map(m => m.id));
      } catch (e: any) { listError = e.message; }
    }
    res.json({
      provider: p,
      current: cfg.model ?? '',
      presets,
      custom,
      hasApiKey: isConfigured(cfg),
      zdrModelIds: [...zdrIds],
      availableModelIds: [...availableIds],
      listError,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.patch('/settings/ai-model', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const { model } = req.body;
    if (!model || typeof model !== 'string') {
      return res.status(400).json({ error: 'Model ID erforderlich' });
    }
    const cfg = await resolveAiConfig(userId);
    // Bankdaten gehen bei OpenRouter nur an Modelle ohne Datenspeicherung
    if (cfg.zdr) {
      try { await assertZdrModel(model.trim()); } catch (e: any) { return res.status(400).json({ error: e.message }); }
    }
    await upsertSetting(KEYS.model(cfg.provider), model.trim(), userId);
    res.json({ success: true, model: model.trim() });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/settings/ai-model/browse', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const cfg = await resolveAiConfig(userId, 'openrouter');
    const result = await fetchAllModels(cfg.apiKey);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/settings/ai-model/custom', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const { model } = req.body;
    const { provider } = await resolveAiConfig(userId);
    if (!model || typeof model !== 'string' || !model.trim() || (provider === 'openrouter' && !model.includes('/'))) {
      return res.status(400).json({ error: provider === 'openrouter' ? 'Model ID im Format "provider/model-name" erforderlich' : 'Model ID erforderlich' });
    }
    const existing = await prisma.setting.findFirst({ where: { key: customModelsKey(provider), userId } });
    const custom: string[] = existing?.value ? JSON.parse(existing.value) : [];
    const trimmed = model.trim();
    if (!custom.includes(trimmed)) {
      custom.push(trimmed);
      await upsertSetting(customModelsKey(provider), JSON.stringify(custom), userId);
    }
    res.json({ success: true, custom });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/settings/ai-model/custom', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const { model } = req.body;
    const { provider } = await resolveAiConfig(userId);
    const existing = await prisma.setting.findFirst({ where: { key: customModelsKey(provider), userId } });
    const custom: string[] = existing?.value ? JSON.parse(existing.value) : [];
    const filtered = custom.filter(m => m !== model);
    await upsertSetting(customModelsKey(provider), JSON.stringify(filtered), userId);
    res.json({ success: true, custom: filtered });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ── Analysis: Daily spending (Calendar heatmap) ─────────────────────
router.get('/analysis/daily', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const { year, account_id, include_savings, group_id, dateFrom, dateTo } = req.query as Record<string, string>;
    const account_ids = await resolveAccountIds({ group_id }, userId);
    const targetYear = year || String(new Date().getFullYear());

    let sql = `
      SELECT t.bu_date as day, CAST(SUM(t.amount) AS REAL) as value
      FROM transactions t
      INNER JOIN bank_accounts a ON t.account_id = a.id
      WHERE t.direction = 'debit'
    `;
    const params: any[] = [];
    if (dateFrom && dateTo) {
      sql += ` AND t.bu_date >= ? AND t.bu_date <= ?`;
      params.push(dateFrom, dateTo);
    } else {
      sql += ` AND strftime('%Y', t.bu_date) = ?`;
      params.push(targetYear);
    }
    sql += accountFilterSql(params, { account_id, account_ids, include_savings }, userId);
    sql += excludeTransfersSql();
    sql += ' GROUP BY t.bu_date ORDER BY t.bu_date ASC';

    const rows = await prisma.$queryRawUnsafe(sql, ...params);
    res.json(serialize(rows));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ── Bank Templates CRUD ─────────────────────────────────────────────

router.get('/bank-templates', async (req: Request, res: Response) => {
  const userId = getUserId(req);
  const templates = await prisma.bankTemplate.findMany({
    where: { OR: [{ userId }, { is_builtin: true }] },
  });

  // Enrich with usage stats: count transactions imported via each bank account
  const accounts = await prisma.bankAccount.findMany({
    where: { userId },
    select: { id: true, bank: true, name: true, _count: { select: { transactions: true } } },
  });

  res.json(templates.map(t => {
    const parsed = JSON.parse(t.config);
    // Match accounts by template name (AI templates are named "BankName (KI-generiert)")
    const templateBankName = t.name.replace(/\s*\(KI-generiert\)$/, '').trim();
    const matchedAccounts = accounts
      .filter(a => a.bank === templateBankName || a.bank === t.name || a.name.includes(templateBankName))
      .map(a => ({ name: a.name, bank: a.bank, txCount: a._count.transactions }));
    const txCount = matchedAccounts.reduce((sum, a) => sum + a.txCount, 0);
    return { ...t, config: parsed, matchedAccounts, txCount };
  }));
});

router.get('/bank-templates/:id', async (req: Request, res: Response) => {
  const userId = getUserId(req);
  const id = req.params.id as string;
  const template = await prisma.bankTemplate.findFirst({ where: { id, OR: [{ userId }, { is_builtin: true }] } });
  if (!template) { res.status(404).json({ error: 'Template not found' }); return; }
  res.json({ ...template, config: JSON.parse(template.config) });
});

router.post('/bank-templates', async (req: Request, res: Response) => {
  const userId = getUserId(req);
  const { name, config, is_ai_generated } = req.body || {};
  let id = String(req.body?.id || '').trim();
  if (!id || !String(name || '').trim() || !config || typeof config !== 'object') { res.status(400).json({ error: 'id, name, config required' }); return; }
  if (!/^[\w.-]{1,80}$/.test(id) || String(name).length > 120) { res.status(400).json({ error: 'Ungültige Kennung oder zu langer Name' }); return; }
  // Kennungen gelten über alle Nutzer: Eine vergebene bekommt einen eigenen Zusatz, statt zu scheitern
  if (await prisma.bankTemplate.findUnique({ where: { id }, select: { id: true } })) id = `${id.slice(0, 70)}-${Date.now().toString(36)}`;
  const template = await prisma.bankTemplate.create({
    data: {
      id,
      name: String(name).trim(),
      config: JSON.stringify(config),
      is_builtin: false,
      is_ai_generated: is_ai_generated || false,
      enabled: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      userId,
    },
  });
  invalidateTemplateCache();
  res.json({ ...template, config: JSON.parse(template.config) });
});

router.patch('/bank-templates/:id', async (req: Request, res: Response) => {
  const userId = getUserId(req);
  const id = req.params.id as string;
  // Eingebaute Vorlagen gelten für alle Nutzer und sind nicht änderbar
  const existing = await prisma.bankTemplate.findFirst({ where: { id, userId, is_builtin: false } });
  if (!existing) { res.status(404).json({ error: 'Template not found' }); return; }

  const { name, config } = req.body || {};
  const data: any = { updated_at: new Date().toISOString() };
  if (name !== undefined) {
    if (!String(name).trim() || String(name).length > 120) { res.status(400).json({ error: 'Name fehlt oder ist zu lang' }); return; }
    data.name = String(name).trim();
  }
  if (config !== undefined) {
    if (!config || typeof config !== 'object') { res.status(400).json({ error: 'Ungültige Konfiguration' }); return; }
    data.config = JSON.stringify(config);
  }
  const template = await prisma.bankTemplate.update({ where: { id }, data });
  invalidateTemplateCache();
  res.json({ ...template, config: JSON.parse(template.config) });
});

router.delete('/bank-templates/:id', async (req: Request, res: Response) => {
  const userId = getUserId(req);
  const id = req.params.id as string;
  const template = await prisma.bankTemplate.findFirst({ where: { id, userId } });
  if (!template) { res.status(404).json({ error: 'Template not found' }); return; }
  if (template.is_builtin) { res.status(400).json({ error: 'Cannot delete builtin template' }); return; }
  await prisma.bankTemplate.delete({ where: { id } });
  invalidateTemplateCache();
  res.json({ success: true });
});

router.post('/bank-templates/test', async (req: Request, res: Response) => {
  const { config, csvText, bankName } = req.body;
  if (!config || !csvText) { res.status(400).json({ error: 'config, csvText required' }); return; }
  try {
    const templateConfig = config as BankTemplateConfig;
    const transactions = parseWithTemplate(templateConfig, bankName || 'Test', csvText, 'test.csv');
    res.json({ transactions: transactions.slice(0, 20), total: transactions.length });
  } catch (e: any) {
    res.status(400).json({ error: e.message });
  }
});

// ── Reset helpers ────────────────────────────────────────────────────

/**
 * Alles, was an den Buchungen hängt, geht in einem Schritt mit: Importe zuerst (ein laufender Import findet
 * seinen Job nicht mehr und verwirft sich selbst), dann Buchungen, KI-Vorschläge und gespeicherte Rückblicke,
 * die sich auf diese Buchungen beziehen.
 */
function transactionResetOps(userId: string) {
  return [
    prisma.importLog.deleteMany({ where: { userId } }),
    prisma.transaction.deleteMany({ where: { account: { userId } } }),
    prisma.categorySuggestion.deleteMany({ where: { userId } }),
    prisma.setting.deleteMany({ where: { userId, key: { startsWith: 'monthly_review_' } } }),
    prisma.pdfSample.updateMany({ where: { userId, import_id: { not: null } }, data: { import_id: null } }),
  ];
}

function accountResetOps(userId: string) {
  return [
    ...transactionResetOps(userId),
    prisma.bankAccount.deleteMany({ where: { userId } }),
    prisma.accountGroup.deleteMany({ where: { userId } }),
  ];
}

async function deleteAllUserTransactions(userId: string) {
  await prisma.$transaction(transactionResetOps(userId));
}

async function deleteAllUserAccounts(userId: string) {
  await prisma.$transaction(accountResetOps(userId));
}

async function deleteAllUserData(userId: string) {
  await prisma.$transaction([
    ...accountResetOps(userId),
    prisma.categoryRule.deleteMany({ where: { userId } }),
    prisma.category.deleteMany({ where: { userId } }),
    prisma.bankTemplate.deleteMany({ where: { userId, is_builtin: false } }),
    prisma.setting.deleteMany({ where: { userId } }),
  ]);
  invalidateTemplateCache();
}

// ── Reset: Transactions ──────────────────────────────────────────────
router.post('/reset/transactions', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    await deleteAllUserTransactions(userId);
    res.json({ ok: true });
  } catch (err: any) {
    console.error('Reset transactions error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── Reset: Accounts (+ transactions) ────────────────────────────────
router.post('/reset/accounts', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    await deleteAllUserAccounts(userId);
    res.json({ ok: true });
  } catch (err: any) {
    console.error('Reset accounts error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── Reset: Templates ────────────────────────────────────────────────
router.post('/reset/templates', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    await prisma.bankTemplate.deleteMany({ where: { userId, is_builtin: false } });
    invalidateTemplateCache();
    res.json({ ok: true });
  } catch (err: any) {
    console.error('Reset templates error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── Delete Account: Remove all user data and the user itself ─────────
router.delete('/account', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    await deleteAllUserData(userId);

    // Delete the user record (cascades to sessions, accounts, passkeys)
    await prisma.user.delete({ where: { id: userId } });

    res.json({ ok: true });
  } catch (err: any) {
    console.error('Delete account error:', err);
    res.status(500).json({ error: err.message });
  }
});

export default router;
