import { Router, Request, Response } from 'express';
import { chat, chatParamsFromRequestBody, toolDefinition, toServerSentEventsResponse } from '@tanstack/ai';
import { accountStates, flowSummary, rangeFromQuery } from './flows.js';
import { createOpenaiChat, createOpenaiChatCompletions } from '@tanstack/ai-openai';
import { createAnthropicChat } from '@tanstack/ai-anthropic';
import { z } from 'zod';
import { prisma } from './prisma.js';
import { assertZdrModel } from './ai.js';
import { requireAiConfig, ZDR_PROVIDER, type AiConfig } from './aiProvider.js';
import { serialize, excludeTransfersSql } from './sqlHelpers.js';
import { buildTransactionFilter } from './transactionRoutes.js';
import { findRecurring, findAnomalies, monthOverview, latestDataDate, balanceHistory, type Scope } from './insights.js';
import { ruleMatches } from './parsers/types.js';
import { runAnalysisScript } from './chatScript.js';

const chatRouter = Router();
const getUserId = (req: Request) => (req as any).userId as string;

// ── Helpers ─────────────────────────────────────────────────────────

/** LLMs schicken gern Zahlen statt Strings — alles zu String oder undefined. */
function str(v: unknown): string | undefined {
  if (v === null || v === undefined || v === '') return undefined;
  return String(v);
}

const FROM = ' FROM transactions t INNER JOIN bank_accounts a ON t.account_id = a.id';
const r2 = (n: unknown) => Math.round(Number(n || 0) * 100) / 100;

// Schemas: echte Typen, damit auch kleinere Modelle sehen, was erwartet wird.
// Zahlen dürfen auch als String kommen (häufiger Modellfehler).
const num = z.union([z.number(), z.string()]);
const isoDate = z.string().describe('Datum YYYY-MM-DD');
const direction = z.enum(['debit', 'credit']);

/** Gemeinsame Filterfelder aller Auswertungs-Tools. */
const filterFields = {
  year: num.optional().describe('Jahr, z. B. 2025'),
  month: num.optional().describe('Monat 1–12 (nur zusammen mit year)'),
  dateFrom: isoDate.optional().describe('Startdatum YYYY-MM-DD (inklusive)'),
  dateTo: isoDate.optional().describe('Enddatum YYYY-MM-DD (inklusive)'),
  category: z.string().optional().describe('Exakter Kategorie-Name aus der Liste im Systemprompt'),
  counterparty: z.string().optional().describe('Exakter Empfänger-/Auftraggebername (für Teilsuche: search)'),
  search: z.string().optional().describe('Teilsuche in Empfänger, Beschreibung, Verwendungszweck, IBAN, Notiz'),
  direction: direction.optional().describe('debit = Ausgaben, credit = Einnahmen'),
  min: num.optional().describe('Mindestbetrag in EUR (Beträge sind immer positiv)'),
  max: num.optional().describe('Höchstbetrag in EUR'),
  account_id: num.optional().describe('Konto-ID'),
  group_id: num.optional().describe('Kontogruppen-ID'),
};

const scopeFields = {
  account_id: num.optional().describe('Nur dieses Konto'),
  group_id: num.optional().describe('Nur diese Kontogruppe'),
};

async function scopeFrom(raw: any, userId: string): Promise<Scope | undefined> {
  if (raw?.group_id) {
    const accounts = await prisma.bankAccount.findMany({ where: { userId, group_id: parseInt(String(raw.group_id)) }, select: { id: true } });
    return { accountIds: accounts.length ? accounts.map(a => a.id) : [-1] };
  }
  if (raw?.account_id) return { accountIds: [parseInt(String(raw.account_id))] };
  return undefined;
}

/** „6“, „2025-6“, „2025-06“ → „2025-06“ (Jahr ohne Angabe: Jahr der neuesten Daten). */
function normMonth(v: unknown, latest: string | null): string | undefined {
  const s = String(v ?? '').trim();
  let m = s.match(/^(\d{4})-(\d{1,2})$/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})$/);
  if (m && latest) return `${latest.slice(0, 4)}-${m[1].padStart(2, '0')}`;
  return undefined;
}

const dayCount = (from?: string, to?: string) =>
  from && to ? Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1 : null;

const FILTER_KEYS = ['year', 'month', 'dateFrom', 'dateTo', 'category', 'counterparty', 'search', 'direction', 'min', 'max', 'account_id', 'group_id'] as const;

function pickFilter(raw: any): Record<string, string | undefined> {
  const q: Record<string, string | undefined> = {};
  for (const k of FILTER_KEYS) q[k] = str(raw?.[k]);
  return q;
}

/** Link auf die Transaktionsliste mit demselben Filter (für die Antwort an den Nutzer). */
function transactionsLink(q: Record<string, string | undefined>): string {
  const p = new URLSearchParams();
  for (const k of ['year', 'month', 'dateFrom', 'dateTo', 'category', 'counterparty', 'search', 'direction', 'min', 'max'] as const) {
    if (q[k]) p.set(k, q[k]!);
  }
  if (q.group_id) p.set('account', `group:${q.group_id}`);
  else if (q.account_id) p.set('account', q.account_id);
  const s = p.toString();
  return `/transactions${s ? '?' + s : ''}`;
}

const MAX_PROPOSAL_IDS = 5000;

async function filteredIds(q: Record<string, string | undefined>, userId: string, limit = MAX_PROPOSAL_IDS + 1): Promise<number[]> {
  const { where, params } = await buildTransactionFilter(q, userId);
  // Umbuchungen bekommen keine Kategorie: vor der Obergrenze ausschließen, sonst fehlen echte Treffer
  const rows: any[] = await prisma.$queryRawUnsafe(`SELECT t.id${FROM}${where}${excludeTransfersSql()} ORDER BY t.bu_date DESC LIMIT ?`, ...params, limit);
  return rows.map(r => Number(r.id));
}

function safe<T>(name: string, fn: (raw: any) => Promise<T>) {
  return async (raw: any) => {
    try {
      console.log(`[Chat Tool] ${name}`, JSON.stringify(raw ?? {}).slice(0, 300));
      return await fn(raw ?? {});
    } catch (err: any) {
      console.error(`[Chat Tool] ${name} error:`, err.message);
      return { error: err.message };
    }
  };
}

const WEEKDAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const GROUP_EXPR: Record<string, string> = {
  category: "COALESCE(t.category, 'Sonstiges')",
  counterparty: "COALESCE(NULLIF(t.counterparty, ''), '—')",
  month: "strftime('%Y-%m', t.bu_date)",
  year: "strftime('%Y', t.bu_date)",
  weekday: "strftime('%w', t.bu_date)",
  account: 'a.name',
};

async function aggregateRows(userId: string, q: Record<string, string | undefined>, groupBy: string, limit: number) {
  const expr = GROUP_EXPR[groupBy] || GROUP_EXPR.category;
  const { where, params } = await buildTransactionFilter(q, userId);
  const sql = `SELECT ${expr} as key,
      COALESCE(SUM(CASE WHEN t.direction = 'debit' THEN t.amount ELSE 0 END), 0) as expenses,
      COALESCE(SUM(CASE WHEN t.direction = 'credit' THEN t.amount ELSE 0 END), 0) as income,
      COUNT(*) as count${FROM}${where}${excludeTransfersSql()}
    GROUP BY key`;
  const rows: any[] = serialize(await prisma.$queryRawUnsafe(sql, ...params));
  const metric = q.direction === 'credit' ? 'income' : 'expenses';
  const chronological = ['month', 'year', 'weekday'].includes(groupBy);
  rows.sort((a, b) => chronological ? String(a.key).localeCompare(String(b.key)) : b[metric] - a[metric]);
  const total = rows.reduce((s, r) => s + Number(r[metric]), 0);
  return {
    metric,
    total: r2(total),
    rows: (chronological ? rows.slice(-60) : rows.slice(0, limit)).map(r => ({
      key: groupBy === 'weekday' ? WEEKDAYS[Number(r.key)] : r.key,
      expenses: r2(r.expenses),
      income: r2(r.income),
      count: Number(r.count),
      share_pct: total ? Math.round((Number(r[metric]) / total) * 1000) / 10 : 0,
    })),
    more: chronological ? Math.max(0, rows.length - 60) : Math.max(0, rows.length - limit),
  };
}

// ── Tools ───────────────────────────────────────────────────────────

/**
 * Tool-Argumente bereinigen. Im Strict-Modus muss das Modell jedes Feld liefern; kleinere Modelle setzen
 * dann gern Platzhalter (leere Strings, account_id 1, group_id 1, min 0) statt null – das filtert alles weg.
 */
export function makeArgCleaner(userId: string) {
  let ids: Promise<{ accounts: Set<number>; groups: Set<number> }> | null = null;
  const load = () => (ids ??= Promise.all([
    prisma.bankAccount.findMany({ where: { userId }, select: { id: true } }),
    prisma.accountGroup.findMany({ where: { userId }, select: { id: true } }),
  ]).then(([a, g]) => ({ accounts: new Set(a.map(x => x.id)), groups: new Set(g.map(x => x.id)) })));

  return async (raw: any): Promise<any> => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw ?? {})) {
      if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) continue;
      out[k] = v;
    }
    if (out.account_id !== undefined || out.group_id !== undefined) {
      const { accounts, groups } = await load();
      if (out.account_id !== undefined && !accounts.has(parseInt(String(out.account_id)))) delete out.account_id;
      if (out.group_id !== undefined && !groups.has(parseInt(String(out.group_id)))) delete out.group_id;
    }
    if (out.min !== undefined && !(Number(out.min) > 0)) delete out.min;
    return out;
  };
}

export function buildTools(userId: string) {
  const clean = makeArgCleaner(userId);
  const safeU = <T,>(name: string, fn: (raw: any) => Promise<T>) => safe(name, async (raw) => fn(await clean(raw)));
  const queryTransactions = toolDefinition({
    name: 'queryTransactions',
    description: 'Einzelne Buchungen suchen. Liefert die passenden Buchungen (neueste zuerst oder nach Betrag), die Gesamtanzahl und Summen über ALLE Treffer sowie einen Link auf die gefilterte Liste.',
    inputSchema: z.object({
      ...filterFields,
      sort: z.enum(['date', 'amount']).optional().describe('date (Standard, neueste zuerst) oder amount (größte zuerst)'),
      limit: num.optional().describe('Anzahl Buchungen (Standard 15, max. 50)'),
    }),
  }).server(safeU('queryTransactions', async (raw) => {
    const q = pickFilter(raw);
    const limit = Math.min(Number(raw.limit) || 15, 50);
    const order = raw.sort === 'amount' ? 't.amount DESC' : 't.bu_date DESC, t.id DESC';
    const { where, params } = await buildTransactionFilter(q, userId);
    const items: any[] = await prisma.$queryRawUnsafe(
      `SELECT t.id, t.bu_date as date, t.amount, t.direction, t.counterparty, t.description, t.category, t.is_transfer, a.name as account${FROM}${where} ORDER BY ${order} LIMIT ?`,
      ...params, limit,
    );
    // Summen ohne Umbuchungen (wie aggregate), Umbuchungen separat
    const sumParams = [...params];
    const totals: any[] = await prisma.$queryRawUnsafe(
      `SELECT COUNT(*) as total,
        COALESCE(SUM(CASE WHEN t.direction = 'credit' THEN t.amount ELSE 0 END), 0) as income,
        COALESCE(SUM(CASE WHEN t.direction = 'debit' THEN t.amount ELSE 0 END), 0) as expenses${FROM}${where}${excludeTransfersSql()}`,
      ...sumParams,
    );
    const all: any[] = await prisma.$queryRawUnsafe(`SELECT COUNT(*) as total, COALESCE(SUM(t.amount), 0) as sum${FROM}${where}`, ...params);
    const t = serialize(totals[0]);
    const a = serialize(all[0]);
    return serialize({
      transactions: items.map(i => ({ ...i, description: String(i.description || '').slice(0, 80), is_transfer: !!Number(i.is_transfer) })),
      total_count: Number(a.total),
      income: r2(t.income),
      expenses: r2(t.expenses),
      transfers: { count: Number(a.total) - Number(t.total), note: 'Umbuchungen zwischen eigenen Konten sind in income/expenses nicht enthalten' },
      shown: items.length,
      link: transactionsLink(q),
    });
  }));

  const aggregate = toolDefinition({
    name: 'aggregate',
    description: 'Summen gruppiert nach category, counterparty, month, year, weekday oder account. Umbuchungen zwischen eigenen Konten sind ausgeschlossen. Für „Wo gebe ich am meisten aus?“, „Top-Händler“, Monatsverläufe, Wochentagsmuster.',
    inputSchema: z.object({
      ...filterFields,
      groupBy: z.enum(['category', 'counterparty', 'month', 'year', 'weekday', 'account']),
      limit: num.optional().describe('Anzahl Gruppen (Standard 15, max. 50); Zeitgruppen werden immer vollständig geliefert'),
    }),
  }).server(safeU('aggregate', async (raw) => {
    const q = pickFilter(raw);
    const groupBy = String(raw.groupBy || 'category');
    return { groupBy, ...(await aggregateRows(userId, q, groupBy, Math.min(Number(raw.limit) || 15, 50))), link: transactionsLink(q) };
  }));

  const comparePeriods = toolDefinition({
    name: 'comparePeriods',
    description: 'Vergleicht zwei Zeiträume (z. B. dieser vs. letzter Monat, 2024 vs. 2025), gruppiert nach Kategorie oder Empfänger. Liefert Summe A, Summe B und Differenz je Gruppe, größte Veränderungen zuerst.',
    inputSchema: z.object({
      fromA: isoDate.describe('Start Zeitraum A, YYYY-MM-DD'),
      toA: isoDate.describe('Ende Zeitraum A, YYYY-MM-DD'),
      fromB: isoDate.describe('Start Zeitraum B, YYYY-MM-DD'),
      toB: isoDate.describe('Ende Zeitraum B, YYYY-MM-DD'),
      groupBy: z.enum(['category', 'counterparty']).optional().describe('Standard: category'),
      direction: direction.optional().describe('Standard: debit'),
      ...scopeFields,
    }),
  }).server(safeU('comparePeriods', async (raw) => {
    const groupBy = raw.groupBy === 'counterparty' ? 'counterparty' : 'category';
    const base = { direction: str(raw.direction) || 'debit', account_id: str(raw.account_id), group_id: str(raw.group_id) };
    const a = await aggregateRows(userId, { ...base, dateFrom: str(raw.fromA), dateTo: str(raw.toA) }, groupBy, 500);
    const b = await aggregateRows(userId, { ...base, dateFrom: str(raw.fromB), dateTo: str(raw.toB) }, groupBy, 500);
    const metric = a.metric as 'expenses' | 'income';
    const keys = new Set([...a.rows.map(r => r.key), ...b.rows.map(r => r.key)]);
    const rows = [...keys].map(key => {
      const va = a.rows.find(r => r.key === key)?.[metric] ?? 0;
      const vb = b.rows.find(r => r.key === key)?.[metric] ?? 0;
      return { key, a: va, b: vb, delta: r2(vb - va), delta_pct: va ? Math.round(((vb - va) / va) * 100) : null };
    }).sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta));
    return {
      groupBy,
      days_a: dayCount(str(raw.fromA), str(raw.toA)),
      days_b: dayCount(str(raw.fromB), str(raw.toB)),
      total_a: a.total, total_b: b.total, delta: r2(b.total - a.total),
      hint: 'Bei unterschiedlich langen Zeiträumen auf Tage/Monate normieren, bevor du vergleichst.',
      rows: rows.slice(0, 20),
    };
  }));

  const getRecurring = toolDefinition({
    name: 'findRecurring',
    description: 'Erkennt wiederkehrende Zahlungen (Abos, Verträge, Miete, Gehalt) mit Rhythmus, Betrag, Monatskosten, nächster Fälligkeit und Preisänderungen.',
    inputSchema: z.object({
      direction: direction.optional().describe('debit (Standard) = Fixkosten/Abos, credit = regelmäßige Einnahmen'),
      include_inactive: z.boolean().optional().describe('true = auch beendete Zahlungen'),
      ...scopeFields,
    }),
  }).server(safeU('findRecurring', async (raw) => {
    const dir = str(raw.direction) || 'debit';
    const all = (await findRecurring(userId, await scopeFrom(raw, userId))).filter(r => r.direction === dir && (raw.include_inactive ? true : r.active));
    return {
      items: all.map(r => ({ counterparty: r.counterparty, category: r.category, rhythm: r.rhythm, amount: r.amount, monthly_cost: r.monthly_cost, next_date: r.next_date, last_date: r.last_date, active: r.active, price_change: r.price_change })),
      monthly_total: r2(all.filter(r => r.active).reduce((s, r) => s + r.monthly_cost, 0)),
      yearly_total: r2(all.filter(r => r.active).reduce((s, r) => s + r.monthly_cost, 0) * 12),
    };
  }));

  const getAnomalies = toolDefinition({
    name: 'findAnomalies',
    description: 'Findet Auffälligkeiten der letzten Wochen (bezogen auf die neueste Buchung): ungewöhnlich hohe Beträge, Kategorien deutlich über dem Schnitt, neue Abos, Preiserhöhungen. amount je nach Art: bei Einzelbuchung und Kategorie der Betrag über dem Üblichen, bei neuem Abo und Preiserhöhung die Mehrkosten pro Jahr (EUR).',
    inputSchema: z.object({ ...scopeFields }),
  }).server(safeU('findAnomalies', async (raw) => ({ items: await findAnomalies(userId, await scopeFrom(raw, userId)) })));

  const getMonthOverview = toolDefinition({
    name: 'getMonthOverview',
    description: 'Monatsbilanz: Einnahmen, Ausgaben und je Kategorie Ausgaben, 6-Monats-Schnitt, Budget und Hochrechnung bis Monatsende.',
    inputSchema: z.object({ month: z.string().optional().describe('YYYY-MM, Standard: neuester Monat mit Daten'), ...scopeFields }),
  }).server(safeU('getMonthOverview', async (raw) => {
    const scope = await scopeFrom(raw, userId);
    const month = raw.month ? normMonth(raw.month, await latestDataDate(userId, scope)) : undefined;
    if (raw.month && !month) return { error: 'month bitte als YYYY-MM angeben' };
    return monthOverview(userId, month, scope);
  }));

  const getBalance = toolDefinition({
    name: 'getBalanceHistory',
    description: 'Kontostand je Monatsende (Summe und je Konto), soweit die Importe Salden enthalten.',
    inputSchema: z.object({ ...scopeFields }),
  }).server(safeU('getBalanceHistory', async (raw) => {
    const h = await balanceHistory(userId, await scopeFrom(raw, userId));
    if (!h.series.length) return { series: [], note: 'Keine Salden in den importierten Daten' };
    return { ...h, series: h.series.slice(-24), ...(h.series.length > 24 ? { note: `Nur die letzten 24 von ${h.series.length} Monaten` } : {}) };
  }));

  const getSavingsFlows = toolDefinition({
    name: 'getSavingsFlows',
    description: 'Geldflüsse im Zeitraum über alle Konten: Einnahmen, Ausgaben, wie viel gespart wurde (netto, Entnahmen abgezogen) und wohin (je Spar-/Anlagekonto, Rest auf dem Girokonto), Zuschuss zur Vermietung, Sparquote, Verlauf je Monat. Für „Wie viel habe ich gespart?“, „Wie viel ging aufs Tagesgeld / kam zurück?“, „Sparquote“.',
    inputSchema: z.object({
      dateFrom: z.string().optional().describe('YYYY-MM-DD'),
      dateTo: z.string().optional().describe('YYYY-MM-DD'),
      year: num.optional().describe('Jahr, wenn kein Datumsbereich'),
      month: num.optional().describe('Monat 1–12 zusammen mit year'),
    }),
  }).server(safeU('getSavingsFlows', async (raw) => {
    const q = Object.fromEntries(['dateFrom', 'dateTo', 'year', 'month'].filter(k => raw?.[k] != null).map(k => [k, String(raw[k])]));
    const f = await flowSummary(userId, rangeFromQuery(q));
    return {
      ...f,
      months: f.months.slice(-36),
      ...(f.months.length > 36 ? { months_note: `Verlauf: nur die letzten 36 von ${f.months.length} Monaten; die Summen gelten für den ganzen Zeitraum` } : {}),
      note: 'saved.total = income − expenses − rental.net = saved.accounts (Spar-/Anlagekonten netto) + saved.rest (rechnerisch auf dem Girokonto geblieben, einschließlich Umbuchungen ohne zugeordnetes Gegenkonto). Kursgewinne sind nicht enthalten.',
    };
  }));

  const getAccounts = toolDefinition({
    name: 'getAccounts',
    description: 'Konten und Kontogruppen mit IDs, Typ (checking = Alltag, savings = Rücklage, investment = Anlage, rental = Vermietung), aktuellem Stand und Buchungsanzahl. virtual = Konto ohne Auszüge (Stand aus Stichtagswert plus zugeordneten Buchungen).',
    inputSchema: z.object({}).passthrough(),
  }).server(safeU('getAccounts', async () => {
    const accounts = await prisma.bankAccount.findMany({
      where: { userId },
      include: { group: { select: { id: true, name: true } }, _count: { select: { transactions: true } } },
      orderBy: [{ bank: 'asc' }, { name: 'asc' }],
    });
    const states = await accountStates(userId);
    return {
      accounts: accounts.map(a => ({
        id: a.id, name: a.name, bank: a.bank, type: a.account_type, virtual: a.is_virtual, active: a.is_active, group: a.group, transactions: a._count.transactions,
        balance: states.get(a.id)?.balance ?? null, balance_date: states.get(a.id)?.balance_date ?? null,
      })),
    };
  }));

  const getBudgets = toolDefinition({
    name: 'getBudgets',
    description: 'Monatsbudgets je Kategorie mit Verbrauch im aktuellen Monat.',
    inputSchema: z.object({}).passthrough(),
  }).server(safeU('getBudgets', async () => {
    const ov = await monthOverview(userId);
    return { month: ov.month, budgets: ov.categories.filter(c => c.budget !== null).map(c => ({ category: c.category, budget: c.budget, spent: c.spent, projected: c.projected, used_pct: Math.round((c.spent / (c.budget || 1)) * 100) })) };
  }));

  // Vorschläge: schreiben NICHTS, der Nutzer bestätigt in der Oberfläche
  const proposeCategoryChange = toolDefinition({
    name: 'proposeCategoryChange',
    description: 'Schlägt vor, Buchungen einer Kategorie zuzuordnen. Ändert NICHTS — der Nutzer sieht eine Karte mit Vorschau und bestätigt selbst. Entweder transaction_ids oder Filterfelder angeben.',
    inputSchema: z.object({
      ...filterFields,
      transaction_ids: z.array(num).optional().describe('Konkrete Buchungs-IDs (aus queryTransactions)'),
      new_category: z.string().describe('Ziel-Kategorie'),
      reason: z.string().optional().describe('Kurze Begründung für den Nutzer'),
    }),
  }).server(safeU('proposeCategoryChange', async (raw) => {
    const category = str(raw.new_category)?.trim();
    if (!category) return { error: 'new_category fehlt' };
    if (category.length > 100) return { error: 'new_category ist zu lang' };
    let ids: number[];
    if (Array.isArray(raw.transaction_ids) && raw.transaction_ids.length) {
      ids = raw.transaction_ids.map((x: any) => parseInt(String(x))).filter((x: number) => !isNaN(x));
    } else {
      const q = pickFilter(raw);
      if (!Object.values(q).some(Boolean)) return { error: 'Bitte Filter oder transaction_ids angeben' };
      ids = await filteredIds(q, userId);
      if (ids.length > MAX_PROPOSAL_IDS) return { error: `Mehr als ${MAX_PROPOSAL_IDS} Buchungen: bitte Filter eingrenzen` };
    }
    const txs = await prisma.transaction.findMany({
      // Umbuchungen zählen in keiner Kategorie; eine Kategorie würde eine offene Umbuchung zur Ausgabe machen
      where: { id: { in: ids }, account: { userId }, is_transfer: false },
      select: { id: true, bu_date: true, counterparty: true, amount: true, direction: true, category: true, category_locked: true },
      orderBy: { bu_date: 'desc' },
    });
    const changing = txs.filter(t => t.category !== category);
    const exists = !!(await prisma.category.findFirst({ where: { userId, name: category } }));
    return {
      proposal: 'category_change',
      new_category: category,
      category_exists: exists,
      reason: str(raw.reason) || null,
      ids: changing.map(t => t.id),
      count: changing.length,
      already: txs.length - changing.length,
      locked: changing.filter(t => t.category_locked).length,
      samples: changing.slice(0, 6),
      note_for_assistant: 'Vorschlag wird dem Nutzer als Karte angezeigt. Er bestätigt selbst — nicht behaupten, dass schon etwas geändert wurde.',
    };
  }));

  const proposeRule = toolDefinition({
    name: 'proposeRule',
    description: 'Schlägt eine Kategorisierungsregel für künftige Importe vor (mit Vorschau der Treffer). Legt NICHTS an — der Nutzer bestätigt in einer Karte.',
    inputSchema: z.object({
      pattern: z.string().describe('Suchmuster, z. B. "REWE" oder eine IBAN/Gläubiger-ID'),
      match_field: z.enum(['counterparty', 'description', 'counterparty_iban', 'creditor_id']).optional().describe('Standard: counterparty'),
      match_type: z.enum(['keyword', 'exact', 'regex']).optional().describe('keyword (Standard, Teiltext) | exact | regex'),
      category: z.string().describe('Ziel-Kategorie'),
      reason: z.string().optional(),
    }),
  }).server(safeU('proposeRule', async (raw) => {
    const rule = {
      pattern: String(raw.pattern || '').trim(),
      match_field: ['counterparty', 'description', 'counterparty_iban', 'creditor_id'].includes(raw.match_field) ? raw.match_field : 'counterparty',
      match_type: ['keyword', 'exact', 'regex'].includes(raw.match_type) ? raw.match_type : 'keyword',
      category: String(raw.category || '').trim(),
    };
    if (!rule.pattern || !rule.category) return { error: 'pattern und category sind nötig' };
    if (rule.pattern.length > 200 || rule.category.length > 100) return { error: 'pattern oder category ist zu lang' };
    if (rule.match_type === 'regex') { try { new RegExp(rule.pattern); } catch { return { error: 'Ungültiger regulärer Ausdruck' }; } }
    // Wie beim Anwenden der Regeln: Umbuchungen bekommen keine Kategorie
    const txs = await prisma.transaction.findMany({
      where: { account: { userId }, is_transfer: false },
      select: { id: true, bu_date: true, counterparty: true, description: true, amount: true, direction: true, category: true, category_locked: true, counterparty_iban: true, creditor_id: true },
      orderBy: { bu_date: 'desc' },
    });
    const hits = txs.filter(t => ruleMatches(rule as any, { description: t.description || '', counterparty: t.counterparty || '', counterparty_iban: t.counterparty_iban, creditor_id: t.creditor_id }));
    const duplicate = await prisma.categoryRule.findFirst({ where: { userId, pattern: rule.pattern, match_field: rule.match_field, match_type: rule.match_type, category: rule.category } });
    const differing = hits.filter(t => t.category !== rule.category);
    return {
      proposal: 'rule',
      rule,
      reason: str(raw.reason) || null,
      matches: hits.length,
      // Von Hand festgelegte Kategorien ändert eine Regel nicht
      differing: differing.filter(t => !t.category_locked).length,
      locked: differing.filter(t => t.category_locked).length,
      samples: hits.slice(0, 6).map(({ description, counterparty_iban, creditor_id, category_locked, ...t }) => t),
      already_exists: !!duplicate,
      category_exists: !!(await prisma.category.findFirst({ where: { userId, name: rule.category } })),
      note_for_assistant: 'Vorschlag wird als Karte angezeigt. Der Nutzer legt die Regel selbst an.',
    };
  }));

  const proposeBudget = toolDefinition({
    name: 'proposeBudget',
    description: 'Schlägt ein Monatsbudget für eine Kategorie vor (z. B. auf Basis des Durchschnitts). Setzt NICHTS — der Nutzer bestätigt in einer Karte.',
    inputSchema: z.object({
      category: z.string().describe('Kategorie'),
      amount: num.describe('Monatsbetrag in EUR'),
      reason: z.string().optional(),
    }),
  }).server(safeU('proposeBudget', async (raw) => {
    // „1.200“ und „1.200,50“ sind deutsche Schreibweise, „12.50“ ein Dezimalpunkt
    const text = String(raw.amount).replace(/[€\s]/g, '');
    const german = text.includes(',') || /^\d{1,3}(\.\d{3})+$/.test(text);
    const amount = Number(german ? text.replace(/\./g, '').replace(',', '.') : text);
    const category = str(raw.category)?.trim();
    if (!category || !(amount > 0) || !Number.isFinite(amount)) return { error: 'category und positiver amount nötig' };
    if (!(await prisma.category.findFirst({ where: { userId, name: category } }))) return { error: `Kategorie „${category}“ gibt es nicht` };
    const ov = await monthOverview(userId);
    const c = ov.categories.find(x => x.category === category);
    return { proposal: 'budget', category, amount: r2(amount), avg: c?.avg ?? 0, current_budget: c?.budget ?? null, reason: str(raw.reason) || null };
  }));

  const readTools = { queryTransactions, aggregate, comparePeriods, getRecurring, getAnomalies, getMonthOverview, getBalance, getAccounts, getSavingsFlows, getBudgets };
  const base = [...Object.values(readTools), proposeCategoryChange, proposeRule, proposeBudget];

  // Rohdaten für eigene Berechnungen: einzelne Buchungen als schlanke Zeilen
  const transactionsFn = async (raw: any) => {
    const args = await clean(raw);
    const q = pickFilter(args);
    const { where, params } = await buildTransactionFilter(q, userId);
    const transfers = args.include_transfers ? '' : excludeTransfersSql();
    const rows: any[] = await prisma.$queryRawUnsafe(
      `SELECT t.bu_date as date, t.amount, t.direction, t.counterparty, COALESCE(t.category, 'Sonstiges') as category, t.account_id, a.name as account,
         SUBSTR(COALESCE(t.purpose, t.description, ''), 1, 80) as purpose, t.is_transfer${FROM}${where}${transfers} ORDER BY t.bu_date ASC LIMIT ${MAX_SCRIPT_ROWS + 1}`,
      ...params,
    );
    // Nie still mit einem Teil rechnen: Das Skript soll den Filter eingrenzen
    if (rows.length > MAX_SCRIPT_ROWS) throw new Error(`Mehr als ${MAX_SCRIPT_ROWS} Buchungen: bitte Zeitraum oder Filter eingrenzen (z. B. je Jahr abfragen).`);
    return serialize(rows).map((r: any) => ({ ...r, amount: r2(r.amount), is_transfer: !!Number(r.is_transfer) }));
  };
  const call = (t: any) => (args: any) => t.execute(args);
  const fns: Record<string, (a: any) => Promise<unknown>> = {
    transactions: transactionsFn,
    aggregate: call(aggregate),
    queryTransactions: call(queryTransactions),
    comparePeriods: call(comparePeriods),
    findRecurring: call(getRecurring),
    findAnomalies: call(getAnomalies),
    getMonthOverview: call(getMonthOverview),
    getBalanceHistory: call(getBalance),
    getAccounts: call(getAccounts),
    getSavingsFlows: call(getSavingsFlows),
    getBudgets: call(getBudgets),
  };

  const runAnalysis = toolDefinition({
    name: 'runAnalysis',
    description: `Führt ein kurzes JavaScript aus, das Daten abfragt und selbst rechnet. Für Fragen, die mehrere Abfragen kombinieren oder abgeleitete Werte brauchen (Differenzen zwischen Zeiträumen, Durchschnitte ohne Ausreißer, Anteile, Rankings nach berechneten Werten, Filter auf Einzelbuchungen).
Das Skript ist der Rumpf einer Funktion: Funktionen synchron aufrufen (kein await) und das fertige, kleine Ergebnis mit return zurückgeben.
Verfügbare Funktionen (Argumente wie bei den gleichnamigen Tools, alle Filterfelder optional):
- transactions({dateFrom, dateTo, year, month, category, counterparty, search, direction, min, max, account_id, group_id, include_transfers}) → [{date, amount (immer positiv), direction ('debit' = Ausgabe, 'credit' = Einnahme), counterparty, category, account_id, account, purpose, is_transfer}], Umbuchungen standardmäßig ausgeschlossen. Bei mehr als ${MAX_SCRIPT_ROWS} Treffern Fehler: dann je Jahr abfragen
- aggregate({...filter, groupBy: 'category'|'counterparty'|'month'|'year'|'weekday'|'account', limit}) → {total, metric, rows: [{key, expenses, income, count, share_pct}]}
- comparePeriods({fromA, toA, fromB, toB, groupBy}), findRecurring({}), findAnomalies({}), getMonthOverview({month: 'YYYY-MM'}), getBalanceHistory({}), getAccounts({}), getSavingsFlows({dateFrom, dateTo, year, month}), getBudgets({}), queryTransactions({...})
Hilfsfunktionen: sum(arr, x => x.amount), avg(arr, f), round(n, 2), groupBy(arr, f) → {key: [...]}, console.log(...).
Variablen nie wie eine Funktion benennen (nicht „const transactions = transactions(...)“, sondern z. B. „const txs = …“). Ausschlüsse aus der Frage (z. B. „ohne Miete“) im Skript umsetzen.
Beispiel: const q1 = aggregate({groupBy: 'category', direction: 'debit', dateFrom: '2025-01-01', dateTo: '2025-03-31'}); const q2 = aggregate({groupBy: 'category', direction: 'debit', dateFrom: '2025-04-01', dateTo: '2025-06-30'}); return q2.rows.map(r => ({category: r.key, diff: round(r.expenses - (q1.rows.find(x => x.key === r.key)?.expenses || 0))})).sort((a, b) => b.diff - a.diff).slice(0, 3);`,
    inputSchema: z.object({
      script: z.string().describe('JavaScript-Funktionsrumpf mit return'),
    }),
  }).server(safe('runAnalysis', async (raw) => {
    const r = await runAnalysisScript(String(raw.script || ''), fns);
    console.log(`[Chat Script] ${r.error ? 'Fehler: ' + r.error : 'ok'} | ${r.calls} Aufrufe | ${r.ms} ms`);
    const shadowed = r.error && /is not initialized|before initialization/.test(r.error);
    return r.error
      ? { error: r.error, logs: r.logs, hint: shadowed ? 'Eine Variable heißt wie eine Funktion. Variable umbenennen und erneut ausführen.' : 'Skript korrigieren und erneut ausführen.' }
      : { result: r.result, logs: r.logs.length ? r.logs : undefined };
  }));

  return [...base, runAnalysis];
}

// ── System prompt ───────────────────────────────────────────────────

export async function buildSystemPrompt(userId: string): Promise<string> {
  const now = new Date();
  const today = now.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const [accounts, groups, categories, range, latest] = await Promise.all([
    prisma.bankAccount.findMany({ where: { userId }, select: { id: true, name: true, bank: true, account_type: true, is_active: true, group_id: true } }),
    prisma.accountGroup.findMany({ where: { userId }, select: { id: true, name: true } }),
    prisma.category.findMany({ where: { userId }, select: { name: true, category_type: true }, orderBy: { name: 'asc' } }),
    prisma.transaction.aggregate({ where: { account: { userId } }, _min: { bu_date: true }, _count: true }),
    latestDataDate(userId),
  ]);
  const fmt = (d?: string | null) => d ? d.split('-').reverse().join('.') : '—';
  const latestMonth = latest?.slice(0, 7);
  const prevMonth = latest ? new Date(Date.UTC(+latest.slice(0, 4), +latest.slice(5, 7) - 2, 1)).toISOString().slice(0, 7) : undefined;
  const TYPE_LABEL: Record<string, string> = { fallback: 'Auffang' };

  return `Du bist der Finanzassistent von expenze, einer persönlichen Finanz-App. Du arbeitest wie ein aufmerksamer Analyst: erst Daten holen, dann knapp und konkret antworten.

Heute ist der ${today}. Die Daten reichen vom ${fmt(range._min.bu_date)} bis ${fmt(latest)} (${range._count} Buchungen).
Zeitangaben beziehen sich auf die neueste Buchung (${fmt(latest)}), nicht auf heute: „dieser Monat“ = ${latestMonth || '—'}, „letzter Monat“ = ${prevMonth || '—'}, „dieses Jahr“ = ${latest?.slice(0, 4) || '—'}. Ist der Monat noch nicht abgeschlossen, sag das dazu.
Beträge sind in allen Tools positiv; direction (debit/credit) gibt an, ob Geld raus- oder reingeht.

Konten (id: Name, Bank, Typ${groups.length ? ', Gruppe' : ''}):
${accounts.map(a => `- ${a.id}: ${a.name || '—'}, ${a.bank}, ${a.account_type}${a.is_active ? '' : ' (inaktiv)'}${a.group_id ? `, Gruppe ${a.group_id}` : ''}`).join('\n') || '- keine'}
${groups.length ? `Kontogruppen: ${groups.map(g => `${g.id} = ${g.name}`).join(', ')}\n` : ''}
Kategorien: ${categories.map(c => c.name + (TYPE_LABEL[c.category_type] ? ` (${TYPE_LABEL[c.category_type]})` : '')).join(', ')}

Arbeitsweise:
- Nutze IMMER Tools, bevor du Zahlen nennst. Rate nie.
- Filterfelder, die du nicht brauchst, setzt du auf null – keine Platzhalter wie 0, 1 oder 10000. Ohne account_id/group_id zählen nur die Alltagskonten (siehe unten).
- Für Fragen mit mehreren Schritten oder eigener Rechnung (Vergleich zweier Zeiträume, Durchschnitt ohne einen Monat, Prozente, Anteile, Einzelbuchungen filtern und zählen) schreibe ein Skript mit „runAnalysis“ und übernimm dessen Ergebnis. Rechne nie selbst im Text.
- Für Summen und Rankings „aggregate“, für einzelne Buchungen „queryTransactions“, für Vergleiche „comparePeriods“, für Abos/Fixkosten „findRecurring“, für „Was ist auffällig?“ „findAnomalies“, für Monatsbilanz und Budgets „getMonthOverview“, für Kontostände „getBalanceHistory“, für Sparen, Sparquote und Flüsse auf Spar-, Anlage- und Mietkonten „getSavingsFlows“.
- Rechne nicht selbst nach, wenn ein Tool die Zahl liefert; übernimm Summen und Differenzen aus den Ergebnissen.
- Spar-, Anlage- und Mietkonten sind ohne account_id standardmäßig ausgeblendet; Umbuchungen zwischen eigenen Konten zählen nicht als Einnahme oder Ausgabe. Überweisungen auf eigene Spar- und Anlagekonten sind Sparen, auf Mietkonten ein Zuschuss zur Vermietung: beides steht in „getSavingsFlows“, nicht in den Ausgaben.
- Ändern kannst du nichts direkt. Wenn der Nutzer umkategorisieren, eine Regel anlegen oder ein Budget setzen will, nutze proposeCategoryChange, proposeRule oder proposeBudget. Der Nutzer bestätigt den Vorschlag in einer Karte unter deiner Antwort. Formuliere entsprechend („Ich habe dir einen Vorschlag vorbereitet …“).
- Wenn eine Aussage auf gefilterten Buchungen beruht, verlinke die Liste mit dem „link“ aus dem Tool-Ergebnis als Markdown-Link, z. B. [42 Buchungen ansehen](/transactions?category=Lebensmittel).
- Nenne bei Auffälligkeiten den konkreten Grund (Empfänger, Datum, Betrag).
- Keine Anlage- oder Steuerberatung. Spartipps aus den eigenen Daten sind ok.

Antwortstil:
- Deutsch, du-Form, kurz. Erst die Antwort in einem Satz, dann Details.
- Beträge im deutschen Format mit € (1.234,56 €), Datum TT.MM.JJJJ.
- Markdown: **fett** für Kernzahlen, Tabellen für Listen ab 4 Zeilen, keine Überschriften bei kurzen Antworten.
- Schließe bei Analysen mit höchstens einer konkreten, datenbasierten Beobachtung oder Folgefrage ab.`;
}

/** Obergrenze für `transactions()` im Analyse-Skript (Sandbox hat 64 MB). */
// Passt mit Abstand in die 64 MB der Sandbox (Zeile ≈ 250 Byte als JSON, ein Mehrfaches als Objekt)
const MAX_SCRIPT_ROWS = 10000;

/** Chat-Adapter für den KI-Anbieter des Nutzers. */
function chatAdapter(cfg: AiConfig & { model: string }): { adapter: any; modelOptions?: Record<string, unknown>; reasoning?: 'low' } {
  const key = cfg.apiKey ?? 'kein-key';
  switch (cfg.provider) {
    case 'anthropic':
      return { adapter: createAnthropicChat(cfg.model as any, key), reasoning: cfg.disableThinking ? 'low' : undefined };
    case 'custom':
      // Eigene Server (llama.cpp, Ollama, vLLM) sprechen Chat Completions, nicht die Responses-API
      return {
        adapter: createOpenaiChatCompletions(cfg.model as any, key, { baseURL: cfg.baseUrl! }),
        modelOptions: cfg.disableThinking ? { chat_template_kwargs: { enable_thinking: false } } : undefined,
      };
    case 'openai':
      return { adapter: createOpenaiChat(cfg.model as any, key) };
    case 'openrouter':
    default:
      // OpenRouter-Routing; wird unverändert in den Request übernommen
      return { adapter: createOpenaiChat(cfg.model as any, key, { baseURL: cfg.baseUrl! }), modelOptions: { provider: ZDR_PROVIDER } };
  }
}

// ── POST /api/chat ──────────────────────────────────────────────────

chatRouter.post('/chat', async (req: Request, res: Response) => {
  const userId = getUserId(req);

  let cfg: AiConfig & { model: string };
  try {
    cfg = await requireAiConfig(userId);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
    return;
  }

  try {
    let params: Awaited<ReturnType<typeof chatParamsFromRequestBody>>;
    try {
      params = await chatParamsFromRequestBody(req.body);
    } catch (err: any) {
      res.status(400).json({ error: 'Ungültige Chat-Anfrage: ' + (err.message || err) });
      return;
    }
    const { threadId } = params;
    // Gespeicherte Verläufe werden jedes Mal komplett gesendet: Tool-Ergebnisse vor der
    // letzten Nutzerfrage kürzen, die Antworttexte enthalten das Wesentliche ohnehin.
    const lastUser = params.messages.map(m => m.role).lastIndexOf('user');
    const messages = params.messages.map((m, i) =>
      i < lastUser && m.role === 'tool' && typeof m.content === 'string' && m.content.length > 600
        ? { ...m, content: JSON.stringify({ truncated: true, note: 'Älteres Tool-Ergebnis gekürzt; bei Bedarf Tool erneut aufrufen', preview: m.content.slice(0, 600) }) }
        : m);
    const model = cfg.model;
    // Wie bei den übrigen KI-Aufrufen: Bankdaten gehen bei OpenRouter nur an Anbieter ohne Datenspeicherung. Die Vorgabe geht
    // immer mit, auch wenn die ZDR-Liste gerade nicht abrufbar ist; ein Modell ohne ZDR wird abgelehnt.
    if (cfg.zdr) {
      try { await assertZdrModel(model); } catch (err: any) { res.status(400).json({ error: err.message }); return; }
    }
    console.log('[Chat] Request from user', userId, '| provider:', cfg.provider, '| model:', model, '| messages:', messages.length);

    const { adapter, modelOptions, reasoning } = chatAdapter(cfg);
    const abortController = new AbortController();
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    // Verbindung weg, bevor die Antwort fertig ist (Stopp, Tab zu): Modell-Aufruf und Tools abbrechen.
    // „close“ der Anfrage käme dafür zu früh bzw. gar nicht, der Body ist längst gelesen.
    res.on('close', () => {
      if (res.writableEnded) return;
      abortController.abort();
      reader?.cancel().catch(() => undefined);
    });

    const stream = chat({
      adapter,
      messages,
      threadId,
      tools: buildTools(userId),
      systemPrompts: [await buildSystemPrompt(userId)],
      abortController,
      ...(modelOptions ? { modelOptions: modelOptions as any } : {}),
      ...(reasoning ? { reasoning: reasoning as any } : {}),
    });

    const sseResponse = toServerSentEventsResponse(stream, { abortController });
    sseResponse.headers.forEach((v: string, k: string) => res.setHeader(k, v));
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    reader = sseResponse.body?.getReader();
    if (!reader) { res.end(); return; }
    const pump = reader;
    const decoder = new TextDecoder();
    (async () => {
      try {
        while (true) {
          const { done, value } = await pump.read();
          if (done || abortController.signal.aborted) break;
          res.write(decoder.decode(value, { stream: true }));
        }
      } catch (err: any) {
        console.error('[Chat] Stream error:', err.message || err);
      }
      res.end();
    })();
  } catch (err: any) {
    console.error('[Chat] Error:', err.message || err);
    if (!res.headersSent) res.status(500).json({ error: 'Chat-Fehler: ' + (err.message || 'Unbekannter Fehler') });
  }
});

export { chatRouter };
