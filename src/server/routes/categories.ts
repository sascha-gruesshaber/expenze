import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma.js';
import { categorizeWithRulesDetailed, ruleMatches, type DbCategoryRule } from '../parsers/types.js';
import { serialize, ensureCategoryExists, scopeFromQuery, scopeSql, dateSql, NO_TRANSFERS } from '../sqlHelpers.js';
import { HttpError, nowIso } from '../util.js';
import { idParam } from './http.js';

const router = Router();

router.get('/categories', async (req, res) => {
  const rows = await prisma.category.findMany({ where: { userId: req.userId }, orderBy: { name: 'asc' } });
  res.json(rows.map(r => r.name));
});

/** Alle Kategorien mit Buchungszahl, Summen und Zahl der Regeln, mit den globalen Filtern. */
router.get('/categories/overview', async (req, res) => {
  const userId = req.userId;
  const q = req.query as Record<string, string>;
  const allCats = await prisma.category.findMany({ where: { userId }, orderBy: { name: 'asc' } });

  const params: unknown[] = [];
  let sql = `SELECT
      t.category,
      COUNT(*) as tx_count,
      CAST(SUM(CASE WHEN t.direction='debit' THEN t.amount ELSE 0 END) AS REAL) as total_debit,
      CAST(SUM(CASE WHEN t.direction='credit' THEN t.amount ELSE 0 END) AS REAL) as total_credit
    FROM transactions t
    INNER JOIN bank_accounts a ON t.account_id = a.id
    WHERE 1=1`;
  // Umbuchungen gehören zu keiner Kategorie (technisch stehen sie unter „Sonstiges“)
  sql += NO_TRANSFERS;
  sql += scopeSql(await scopeFromQuery(q, userId), params, userId);
  sql += dateSql(q, params);
  sql += ' GROUP BY t.category';
  const txStats: any[] = serialize(await prisma.$queryRawUnsafe(sql, ...params));
  const statsMap = new Map(txStats.map(s => [s.category, s]));

  const ruleCount = new Map<string, number>();
  for (const r of await prisma.categoryRule.findMany({ where: { userId } })) ruleCount.set(r.category, (ruleCount.get(r.category) || 0) + 1);

  const result = allCats.map(c => ({
    category: c.name,
    category_id: c.id,
    is_default: c.is_default,
    category_type: c.category_type,
    tx_count: Number(statsMap.get(c.name)?.tx_count ?? 0),
    total_debit: Number(statsMap.get(c.name)?.total_debit ?? 0),
    total_credit: Number(statsMap.get(c.name)?.total_credit ?? 0),
    rule_count: ruleCount.get(c.name) || 0,
  }));
  // Benutzte Kategorien zuerst, sonst nach Name
  result.sort((a, b) => (a.tx_count > 0) !== (b.tx_count > 0) ? (a.tx_count > 0 ? -1 : 1) : a.category.localeCompare(b.category, 'de'));
  res.json(result);
});

router.post('/categories', async (req, res) => {
  const { name } = req.body || {};
  if (typeof name !== 'string' || !name.trim()) throw new HttpError(400, 'Name fehlt');
  const trimmed = name.trim();
  if (await prisma.category.findFirst({ where: { name: trimmed, userId: req.userId } })) throw new HttpError(409, 'Diese Kategorie gibt es schon');
  res.json(await prisma.category.create({ data: { name: trimmed, is_default: false, userId: req.userId, created_at: nowIso() } }));
});

router.patch('/categories/:id', async (req, res) => {
  const userId = req.userId;
  const id = idParam(req);
  const { name } = req.body || {};
  const cat = await prisma.category.findFirst({ where: { id, userId } });
  if (!cat) throw new HttpError(404, 'Kategorie nicht gefunden');
  if (name === undefined) return res.json(cat);
  if (typeof name !== 'string' || !name.trim()) throw new HttpError(400, 'Name fehlt');
  if (cat.name === 'Sonstiges') throw new HttpError(400, '„Sonstiges“ lässt sich nicht umbenennen');
  const newName = name.trim();
  if (newName === cat.name) return res.json(cat);
  if (await prisma.category.findFirst({ where: { name: newName, userId } })) throw new HttpError(409, 'Diese Kategorie gibt es schon');

  // Umbenennen wirkt auf Buchungen, Regeln, Vorschläge und Budget: alles oder nichts
  const clash = await prisma.budget.findFirst({ where: { userId, category: newName } });
  try {
    const [updated] = await prisma.$transaction([
      prisma.category.update({ where: { id }, data: { name: newName } }),
      prisma.$executeRawUnsafe(
        `UPDATE transactions SET category = ? WHERE category = ? AND account_id IN (SELECT id FROM bank_accounts WHERE userId = ?)`,
        newName, cat.name, userId,
      ),
      prisma.$executeRawUnsafe(`UPDATE category_rules SET category = ? WHERE category = ? AND userId = ?`, newName, cat.name, userId),
      // KI-Vorschläge auf den alten Namen würden ihn beim Annehmen wieder anlegen
      prisma.categorySuggestion.updateMany({ where: { userId, suggested_category: cat.name }, data: { suggested_category: newName } }),
      // Budget mitnehmen, sofern unter dem neuen Namen noch keins existiert
      clash
        ? prisma.budget.deleteMany({ where: { userId, category: cat.name } })
        : prisma.budget.updateMany({ where: { userId, category: cat.name }, data: { category: newName } }),
    ]);
    res.json(updated);
  } catch (err: any) {
    if (err?.code === 'P2002') throw new HttpError(409, 'Diese Kategorie gibt es schon');
    throw err;
  }
});

/** Kategorie löschen; Buchungen und Regeln wandern in die Ersatzkategorie. */
router.post('/categories/:id/delete', async (req, res) => {
  const userId = req.userId;
  const id = idParam(req);
  const cat = await prisma.category.findFirst({ where: { id, userId } });
  if (!cat) throw new HttpError(404, 'Kategorie nicht gefunden');
  if (cat.name === 'Sonstiges') throw new HttpError(400, '„Sonstiges“ lässt sich nicht löschen');

  const replacement = String(req.body?.replacement_category ?? '').trim() || 'Sonstiges';
  if (replacement === cat.name) throw new HttpError(400, 'Die Ersatzkategorie muss eine andere sein');
  await ensureCategoryExists(replacement, userId);

  // Nach „Sonstiges“ verschoben heißt: wieder offen. Die Festlegung fällt weg, damit Regeln und
  // KI-Vorschläge die Buchungen wieder einordnen können.
  const toFallback = replacement === 'Sonstiges';
  const [txUpdated] = await prisma.$transaction([
    prisma.$executeRawUnsafe(
      `UPDATE transactions SET category = ?${toFallback ? ', category_locked = 0, category_source = NULL' : ''} WHERE category = ? AND account_id IN (SELECT id FROM bank_accounts WHERE userId = ?)`,
      replacement, cat.name, userId,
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
});

// ── Regeln ──────────────────────────────────────────────────────────

router.get('/category-rules', async (req, res) => {
  const rules = await prisma.categoryRule.findMany({ where: { userId: req.userId }, orderBy: { priority: 'asc' } });
  const counts: any[] = await prisma.$queryRawUnsafe(
    `SELECT t.category, COUNT(*) as count FROM transactions t INNER JOIN bank_accounts a ON t.account_id = a.id WHERE a.userId = ? GROUP BY t.category`,
    req.userId,
  );
  const countMap = new Map(counts.map(r => [r.category, Number(r.count)]));
  res.json(rules.map(r => ({ ...r, tx_count: countMap.get(r.category) || 0 })));
});

const RULE_TYPES = ['keyword', 'exact', 'regex'];
const RULE_FIELDS = ['description', 'counterparty', 'both', 'counterparty_iban', 'creditor_id'];

/** Prüft die Angaben einer Regel so, wie sie danach gespeichert wäre. */
function checkRule(body: any, existing?: { category: string; pattern: string; match_field: string; match_type: string; priority: number }) {
  const text = (v: unknown, fallback?: string) => (v === undefined ? fallback : typeof v === 'string' ? v.trim() : '');
  const category = text(body?.category, existing?.category);
  const pattern = text(body?.pattern, existing?.pattern);
  // Ohne Angabe gilt „regex“ (wie bisher)
  const match_type = body?.match_type ?? existing?.match_type ?? 'regex';
  const match_field = body?.match_field ?? existing?.match_field ?? 'description';
  const priority = body?.priority ?? existing?.priority ?? 100;
  if (!category || !pattern) throw new HttpError(400, 'Kategorie oder Muster fehlt');
  if (category.length > 100) throw new HttpError(400, 'Der Kategoriename ist zu lang');
  if (pattern.length > 500) throw new HttpError(400, 'Das Muster ist zu lang (höchstens 500 Zeichen)');
  if (!RULE_TYPES.includes(match_type)) throw new HttpError(400, 'Unbekannter Regeltyp');
  if (!RULE_FIELDS.includes(match_field)) throw new HttpError(400, 'Unbekanntes Feld');
  if (!Number.isInteger(priority) || priority < 0 || priority > 100000) throw new HttpError(400, 'Die Priorität muss eine ganze Zahl ab 0 sein');
  if (match_type === 'regex') checkRegex(pattern);
  return { category, pattern, match_field, match_type, priority };
}

function checkRegex(pattern: string) {
  try { new RegExp(pattern); } catch { throw new HttpError(400, 'Ungültiger regulärer Ausdruck'); }
}

router.post('/category-rules', async (req, res) => {
  const data = checkRule(req.body);
  await ensureCategoryExists(data.category, req.userId);
  res.json(await prisma.categoryRule.create({ data: { ...data, is_default: false, created_at: nowIso(), userId: req.userId } }));
});

router.patch('/category-rules/:id', async (req, res) => {
  const existing = await prisma.categoryRule.findFirst({ where: { id: idParam(req), userId: req.userId } });
  if (!existing) throw new HttpError(404, 'Regel nicht gefunden');
  // Gilt für die Kombination, die danach gespeichert ist (auch wenn nur Muster oder nur Typ geändert wird)
  const data = checkRule(req.body || {}, existing);
  if (data.category !== existing.category) await ensureCategoryExists(data.category, req.userId);
  res.json(await prisma.categoryRule.update({ where: { id: existing.id }, data }));
});

router.delete('/category-rules/:id', async (req, res) => {
  const existing = await prisma.categoryRule.findFirst({ where: { id: idParam(req), userId: req.userId } });
  if (!existing) throw new HttpError(404, 'Regel nicht gefunden');
  await prisma.categoryRule.delete({ where: { id: existing.id } });
  res.json({ success: true });
});

const RulePreview = z.object({
  pattern: z.string().min(1).max(500),
  match_field: z.string().default('description'),
  match_type: z.enum(['keyword', 'exact', 'regex']).default('keyword'),
  category: z.string().optional(),
});

/** Welche Buchungen würde eine Regel treffen? */
router.post('/category-rules/preview', async (req, res) => {
  const rule = RulePreview.parse(req.body);
  if (rule.match_type === 'regex') checkRegex(rule.pattern);
  const txs = await prisma.transaction.findMany({
    where: { account: { userId: req.userId } },
    select: { id: true, bu_date: true, counterparty: true, description: true, amount: true, direction: true, category: true, category_locked: true, counterparty_iban: true, creditor_id: true },
    orderBy: { bu_date: 'desc' },
  });
  const hits = txs.filter(t => ruleMatches(rule, {
    description: t.description || '', counterparty: t.counterparty || '',
    counterparty_iban: t.counterparty_iban, creditor_id: t.creditor_id,
  }));
  const differing = rule.category ? hits.filter(t => t.category !== rule.category) : [];
  res.json({
    matches: hits.length,
    differing: differing.length,
    locked: hits.filter(t => t.category_locked).length,
    samples: (differing.length ? differing : hits).slice(0, 8),
  });
});

/** Alle Regeln erneut auf nicht festgeschriebene Buchungen anwenden. dry_run zeigt nur die Änderungen. */
router.post('/category-rules/apply', async (req, res) => {
  const userId = req.userId;
  const dryRun = !!req.body?.dry_run;
  const rules = await prisma.categoryRule.findMany({ where: { userId } }) as unknown as DbCategoryRule[];
  const txs = await prisma.transaction.findMany({
    where: { account: { userId }, category_locked: false, is_transfer: false },
    select: { id: true, counterparty: true, description: true, category: true, counterparty_iban: true, creditor_id: true },
  });
  const changes: { id: number; from: string | null; to: string }[] = [];
  for (const t of txs) {
    const r = categorizeWithRulesDetailed(t.description || '', t.counterparty || '', rules, { counterparty_iban: t.counterparty_iban, creditor_id: t.creditor_id });
    if (r.matched && r.category !== t.category) changes.push({ id: t.id, from: t.category, to: r.category });
  }
  if (!dryRun) {
    const byCat = new Map<string, number[]>();
    for (const c of changes) byCat.set(c.to, [...(byCat.get(c.to) || []), c.id]);
    for (const [category, ids] of byCat) {
      await prisma.transaction.updateMany({ where: { id: { in: ids } }, data: { category, category_source: 'rule' } });
    }
  }
  const summary = new Map<string, number>();
  for (const c of changes) {
    const key = `${c.from || '–'} → ${c.to}`;
    summary.set(key, (summary.get(key) || 0) + 1);
  }
  res.json({
    changed: changes.length,
    applied: !dryRun,
    summary: [...summary.entries()].map(([change, count]) => ({ change, count })).sort((a, b) => b.count - a.count).slice(0, 20),
  });
});

export default router;
