import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma.js';
import { zoneFlowsByMonth } from '../flows.js';
import { aiJson } from '../aiProvider.js';
import { findRecurring, findAnomalies, monthOverview, balanceHistory, categoryTrend } from '../insights.js';
import { scopeFromQuery } from '../sqlHelpers.js';
import { getSetting, setSetting } from '../settings.js';
import { HttpError, nowIso, parseJson, round2 } from '../util.js';

const router = Router();
const MONTH = /^\d{4}-\d{2}$/;
const scopeOf = (req: Request) => scopeFromQuery(req.query, req.userId);

router.get('/insights/overview', async (req, res) => {
  const month = String(req.query.month || '');
  res.json(await monthOverview(req.userId, MONTH.test(month) ? month : undefined, await scopeOf(req)));
});

router.get('/insights/recurring', async (req, res) => {
  const items = await findRecurring(req.userId, await scopeOf(req));
  const active = items.filter(r => r.active && r.direction === 'debit');
  res.json({
    items,
    monthly_total: round2(active.reduce((s, r) => s + r.monthly_cost, 0)),
  });
});

router.get('/insights/anomalies', async (req, res) => {
  res.json({ items: await findAnomalies(req.userId, await scopeOf(req)) });
});

router.get('/insights/trend', async (req, res) => {
  const months = Math.min(Math.max(parseInt(String(req.query.months)) || 12, 3), 36);
  const until = MONTH.test(String(req.query.until || '')) ? String(req.query.until) : undefined;
  res.json(await categoryTrend(req.userId, months, await scopeOf(req), until));
});

router.get('/insights/balance', async (req, res) => {
  res.json(await balanceHistory(req.userId, await scopeOf(req)));
});

// ── Budgets ─────────────────────────────────────────────────────────

const BudgetInput = z.object({ category: z.string().min(1), amount: z.coerce.number().positive() });

router.put('/budgets', async (req, res) => {
  const userId = req.userId;
  const { category, amount } = BudgetInput.parse(req.body);
  const budget = await prisma.budget.upsert({
    where: { userId_category: { userId, category } },
    update: { amount },
    create: { userId, category, amount, created_at: nowIso() },
  });
  res.json(budget);
});

router.delete('/budgets/:category', async (req, res) => {
  const r = await prisma.budget.deleteMany({ where: { userId: req.userId, category: req.params.category as string } });
  res.json({ deleted: r.count });
});

// ── KI-Monatsrückblick (zwischengespeichert je Monat) ───────────────

const Review = z.object({
  headline: z.string(),
  summary: z.string(),
  highlights: z.array(z.string()).max(6).default([]),
  tips: z.array(z.string()).max(4).default([]),
});

const reviewKey = (month: string) => `monthly_review_${month}`;

router.get('/insights/review', async (req, res) => {
  const userId = req.userId;
  const month = String(req.query.month || '');
  if (!MONTH.test(month)) throw new HttpError(400, 'Monat fehlt');
  res.json(parseJson(await getSetting(userId, reviewKey(month)), null));
});

router.post('/insights/review', async (req, res) => {
  const userId = req.userId;
  const ov = await monthOverview(userId, MONTH.test(String(req.body?.month)) ? req.body.month : undefined);
  const [y, m] = ov.month.split('-').map(Number);
  const prevMonth = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
  const prev = await monthOverview(userId, prevMonth);
  const recurring = await findRecurring(userId);
  // Auffälligkeiten beziehen sich auf die letzten Wochen: nur beim neuesten Monat mitgeben
  const anomalies = ov.is_current ? await findAnomalies(userId, undefined, recurring) : [];
  const fixed = recurring.filter(r => r.active && r.direction === 'debit');

  // Alles vorrechnen, damit das Modell nicht selbst rechnen muss
  const r0 = (n: number) => Math.round(n);
  const running = ov.is_current && ov.progress < 1;
  // Hochrechnen erst ab der Monatsmitte; nach wenigen Tagen ist sie bedeutungslos (2 Tage × 15 ≠ Monat)
  const canProject = running && ov.progress >= 0.5;
  const saldo = ov.income - ov.expenses;
  // Was aufs Mietkonto fließt, ist weder Konsum noch gespart (wie in der Geldfluss-Auswertung)
  const rental = (await zoneFlowsByMonth(userId)).get(ov.month)?.rental ?? 0;
  const avgExpenses = ov.categories.reduce((s, c) => s + c.avg, 0);
  const projectedExpenses = ov.categories.reduce((s, c) => s + c.projected, 0);
  const significant = ov.categories.filter(c => c.spent > 0 || c.budget)
    .filter(c => c.category !== 'Sonstiges' || c.spent > ov.expenses * 0.15)
    .slice(0, 12);

  const facts = {
    monat: ov.month,
    monat_abgeschlossen: !running,
    fortschritt_des_monats_prozent: r0(ov.progress * 100),
    einnahmen: r0(ov.income),
    ausgaben: r0(ov.expenses),
    saldo: r0(saldo),
    zuschuss_vermietung: r0(rental),
    sparquote_prozent: ov.income > 0 ? r0(((saldo - rental) / ov.income) * 100) : null,
    ausgaben_hochrechnung_monatsende: canProject ? r0(projectedExpenses) : null,
    ausgaben_schnitt_6_monate: r0(avgExpenses),
    vormonat: { einnahmen: r0(prev.income), ausgaben: r0(prev.expenses), saldo: r0(prev.income - prev.expenses) },
    kategorien: significant.map(c => ({
      kategorie: c.category,
      ausgegeben: r0(c.spent),
      schnitt_6_monate: r0(c.avg),
      abweichung_prozent: c.avg > 0 ? r0(((c.spent - c.avg) / c.avg) * 100) : null,
      budget: c.budget,
      hochrechnung: canProject ? r0(c.projected) : undefined,
    })),
    fixkosten_pro_monat: r0(fixed.reduce((s, r) => s + r.monthly_cost, 0)),
    fixkosten_top: fixed.slice(0, 6).map(r => ({ empfaenger: r.counterparty, betrag: r.amount, rhythmus: r.rhythm })),
    auffaelligkeiten: anomalies.slice(0, 6).map(a => `${a.title} – ${a.detail}`),
  };

  const prompt = `Du schreibst einen kurzen, persönlichen Monatsrückblick für eine Finanz-App. Sprich den Nutzer mit „du“ an, Deutsch, sachlich und freundlich, keine Floskeln, keine Anlageberatung.
Nutze ausschließlich diese Fakten (Beträge in EUR, bereits gerechnet — rechne nicht selbst nach):
${JSON.stringify(facts, null, 1)}

Ist der Monat nicht abgeschlossen, ist das ein Zwischenstand: formuliere vorläufig („bisher“) und beziehe dich, falls vorhanden, auf die Hochrechnung. Ohne Hochrechnung keine Prognose fürs Monatsende und keine Wertung fehlender Einnahmen (Gehalt kommt oft erst später).
Antworte als JSON:
{"headline": "ein Satz mit der wichtigsten Erkenntnis, max. 90 Zeichen",
 "summary": "2–3 Sätze Gesamtbild: Saldo bzw. Sparquote, Vergleich zu Vormonat und Schnitt",
 "highlights": ["2–4 konkrete Beobachtungen mit Zahlen (z. B. Kategorie deutlich über Schnitt, neues Abo)"],
 "tips": ["0–2 konkrete, datenbasierte Vorschläge (z. B. Budget für X, Abo Y prüfen)"]}
Beträge im Text im Format 1.234 € (ohne Nachkommastellen, außer unter 10 €).`;

  const parsed = Review.safeParse(await aiJson(userId, prompt));
  if (!parsed.success) throw new HttpError(502, 'Die KI-Antwort war unbrauchbar. Bitte noch einmal versuchen.');
  const review = {
    ...parsed.data,
    month: ov.month,
    generated_at: nowIso(),
    preliminary: running,
    data_until: ov.latest_date,
  };
  await setSetting(userId, reviewKey(ov.month), JSON.stringify(review));
  res.json(review);
});

export default router;
