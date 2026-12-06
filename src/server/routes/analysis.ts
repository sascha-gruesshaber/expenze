import { Router } from 'express';
import { prisma } from '../prisma.js';
import { serialize, likePattern, scopeFromQuery, scopeSql, dateSql, NO_TRANSFERS } from '../sqlHelpers.js';

const router = Router();
const FROM = ' FROM transactions t INNER JOIN bank_accounts a ON t.account_id = a.id';

/** Letzte Buchungen für die Übersicht, mit den globalen Filtern. */
router.get('/transactions', async (req, res) => {
  const q = req.query as Record<string, string>;
  const params: unknown[] = [];
  let sql = `SELECT t.*, a.bank as bank_name${FROM} WHERE 1=1`;
  sql += scopeSql(await scopeFromQuery(q, req.userId), params, req.userId);
  sql += dateSql(q, params);
  if (q.direction) { sql += ' AND t.direction = ?'; params.push(q.direction); }
  if (q.category) { sql += ' AND t.category = ?'; params.push(q.category); }
  if (q.search) { sql += ` AND (t.description LIKE ? ESCAPE '\\' OR t.counterparty LIKE ? ESCAPE '\\')`; params.push(likePattern(q.search), likePattern(q.search)); }
  sql += ' ORDER BY t.bu_date DESC LIMIT ?';
  params.push(Math.min(Math.max(parseInt(q.limit) || 500, 1), 5000));
  res.json(serialize(await prisma.$queryRawUnsafe(sql, ...params)));
});

router.get('/analysis/monthly', async (req, res) => {
  const q = req.query as Record<string, string>;
  const params: unknown[] = [];
  let sql = `SELECT
      strftime('%Y-%m', t.bu_date) as month,
      SUM(CASE WHEN t.direction='credit' THEN t.amount ELSE 0 END) as income,
      SUM(CASE WHEN t.direction='debit' THEN t.amount ELSE 0 END) as expenses,
      COUNT(*) as count${FROM} WHERE t.bu_date IS NOT NULL`;
  sql += scopeSql(await scopeFromQuery(q, req.userId), params, req.userId) + NO_TRANSFERS;
  // Ein Zeitraum mitten im Monat zählt nur seine Tage, nicht die ganzen Randmonate
  sql += dateSql({ dateFrom: q.dateFrom, dateTo: q.dateTo }, params);
  sql += ' GROUP BY month ORDER BY month ASC';
  res.json(serialize(await prisma.$queryRawUnsafe(sql, ...params)));
});

router.get('/analysis/categories', async (req, res) => {
  const q = req.query as Record<string, string>;
  const params: unknown[] = [req.userId, q.direction || 'debit'];
  let sql = `SELECT t.category,
      CAST(SUM(t.amount) AS REAL) as total,
      COUNT(*) as count,
      COALESCE(c.category_type, 'default') as category_type${FROM}
    LEFT JOIN categories c ON c.name = t.category AND c.userId = ?
    WHERE t.direction = ?`;
  sql += scopeSql(await scopeFromQuery(q, req.userId), params, req.userId) + NO_TRANSFERS;
  sql += dateSql(q, params);
  sql += ' GROUP BY t.category ORDER BY total DESC';
  res.json(serialize(await prisma.$queryRawUnsafe(sql, ...params)));
});

router.get('/analysis/summary', async (req, res) => {
  const params: unknown[] = [];
  let sql = `SELECT
      COUNT(*) as total_transactions,
      SUM(CASE WHEN t.direction='credit' THEN t.amount ELSE 0 END) as total_income,
      SUM(CASE WHEN t.direction='debit' THEN t.amount ELSE 0 END) as total_expenses,
      MIN(t.bu_date) as earliest,
      MAX(t.bu_date) as latest${FROM} WHERE 1=1`;
  sql += scopeSql(await scopeFromQuery(req.query, req.userId), params, req.userId) + NO_TRANSFERS;
  const totals: any[] = await prisma.$queryRawUnsafe(sql, ...params);
  res.json({ stats: serialize(totals[0]) });
});

/** Ausgaben je Tag für den Kalender: ein Zeitraum oder ein ganzes Jahr. */
router.get('/analysis/daily', async (req, res) => {
  const q = req.query as Record<string, string>;
  const params: unknown[] = [];
  let sql = `SELECT t.bu_date as day, CAST(SUM(t.amount) AS REAL) as value${FROM} WHERE t.direction = 'debit'`;
  sql += q.dateFrom && q.dateTo
    ? dateSql({ dateFrom: q.dateFrom, dateTo: q.dateTo }, params)
    : dateSql({ year: q.year || String(new Date().getFullYear()) }, params);
  sql += scopeSql(await scopeFromQuery(q, req.userId), params, req.userId) + NO_TRANSFERS;
  sql += ' GROUP BY t.bu_date ORDER BY t.bu_date ASC';
  res.json(serialize(await prisma.$queryRawUnsafe(sql, ...params)));
});

export default router;
