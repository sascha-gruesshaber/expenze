import { Router, Request, Response } from 'express';
import { chat, chatParamsFromRequestBody, toolDefinition, toServerSentEventsResponse } from '@tanstack/ai';
import { createOpenaiChat } from '@tanstack/ai-openai';
import { z } from 'zod';
import { prisma } from './prisma.js';
import { getModelForUser, getApiKeyForUser, OPENROUTER_BASE } from './ai.js';
import { serialize, excludeTransfersSql } from './sqlHelpers.js';
import { buildTransactionFilter } from './transactionRoutes.js';
import { findRecurring, findAnomalies, monthOverview, latestDataDate } from './insights.js';
import { ruleMatches } from './parsers/types.js';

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

/** Gemeinsame Filterfelder aller Auswertungs-Tools. */
const filterFields = {
  year: z.any().optional().describe('Jahr, z. B. "2025"'),
  month: z.any().optional().describe('Monat 1–12 (nur zusammen mit year sinnvoll)'),
  dateFrom: z.any().optional().describe('Startdatum YYYY-MM-DD (inklusive)'),
  dateTo: z.any().optional().describe('Enddatum YYYY-MM-DD (inklusive)'),
  category: z.any().optional().describe('Exakter Kategorie-Name'),
  counterparty: z.any().optional().describe('Exakter Empfänger-/Auftraggebername (für Teilsuche: search)'),
  search: z.any().optional().describe('Teilsuche in Empfänger, Beschreibung, Verwendungszweck, IBAN, Notiz'),
  direction: z.any().optional().describe('debit = Ausgaben, credit = Einnahmen'),
  min: z.any().optional().describe('Mindestbetrag in EUR'),
  max: z.any().optional().describe('Höchstbetrag in EUR'),
  account_id: z.any().optional().describe('Konto-ID'),
  group_id: z.any().optional().describe('Kontogruppen-ID'),
};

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

async function filteredIds(q: Record<string, string | undefined>, userId: string, limit = 1000): Promise<number[]> {
  const { where, params } = await buildTransactionFilter(q, userId);
  const rows: any[] = await prisma.$queryRawUnsafe(`SELECT t.id${FROM}${where} ORDER BY t.bu_date DESC LIMIT ?`, ...params, limit);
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
      COUNT(*) as count${FROM}${where}${excludeTransfersSql(params, userId)}
    GROUP BY key`;
  const rows: any[] = serialize(await prisma.$queryRawUnsafe(sql, ...params));
  const metric = q.direction === 'credit' ? 'income' : 'expenses';
  const chronological = ['month', 'year', 'weekday'].includes(groupBy);
  rows.sort((a, b) => chronological ? String(a.key).localeCompare(String(b.key)) : b[metric] - a[metric]);
  const total = rows.reduce((s, r) => s + Number(r[metric]), 0);
  return {
    metric,
    total: r2(total),
    rows: rows.slice(0, chronological ? 60 : limit).map(r => ({
      key: groupBy === 'weekday' ? WEEKDAYS[Number(r.key)] : r.key,
      expenses: r2(r.expenses),
      income: r2(r.income),
      count: Number(r.count),
      share_pct: total ? Math.round((Number(r[metric]) / total) * 1000) / 10 : 0,
    })),
    more: rows.length > limit && !chronological ? rows.length - limit : 0,
  };
}

// ── Tools ───────────────────────────────────────────────────────────

export function buildTools(userId: string) {
  const queryTransactions = toolDefinition({
    name: 'queryTransactions',
    description: 'Einzelne Buchungen suchen. Liefert die passenden Buchungen (neueste zuerst oder nach Betrag), die Gesamtanzahl und Summen über ALLE Treffer sowie einen Link auf die gefilterte Liste.',
    inputSchema: z.object({
      ...filterFields,
      sort: z.any().optional().describe('"date" (Standard) oder "amount" (größte zuerst)'),
      limit: z.any().optional().describe('Anzahl Buchungen (Standard 15, max. 50)'),
    }),
  }).server(safe('queryTransactions', async (raw) => {
    const q = pickFilter(raw);
    const limit = Math.min(Number(raw.limit) || 15, 50);
    const order = raw.sort === 'amount' ? 't.amount DESC' : 't.bu_date DESC, t.id DESC';
    const { where, params } = await buildTransactionFilter(q, userId);
    const items: any[] = await prisma.$queryRawUnsafe(
      `SELECT t.id, t.bu_date as date, t.amount, t.direction, t.counterparty, t.description, t.category, t.is_transfer, a.name as account${FROM}${where} ORDER BY ${order} LIMIT ?`,
      ...params, limit,
    );
    const totals: any[] = await prisma.$queryRawUnsafe(
      `SELECT COUNT(*) as total,
        COALESCE(SUM(CASE WHEN t.direction = 'credit' THEN t.amount ELSE 0 END), 0) as income,
        COALESCE(SUM(CASE WHEN t.direction = 'debit' THEN t.amount ELSE 0 END), 0) as expenses${FROM}${where}`,
      ...params,
    );
    const t = serialize(totals[0]);
    return serialize({
      transactions: items.map(i => ({ ...i, description: String(i.description || '').slice(0, 80), is_transfer: !!Number(i.is_transfer) })),
      total_count: Number(t.total),
      income: r2(t.income),
      expenses: r2(t.expenses),
      shown: items.length,
      link: transactionsLink(q),
    });
  }));

  const aggregate = toolDefinition({
    name: 'aggregate',
    description: 'Summen gruppiert nach category, counterparty, month, year, weekday oder account. Umbuchungen zwischen eigenen Konten sind ausgeschlossen. Für „Wo gebe ich am meisten aus?“, „Top-Händler“, Monatsverläufe, Wochentagsmuster.',
    inputSchema: z.object({
      ...filterFields,
      groupBy: z.any().describe('category | counterparty | month | year | weekday | account'),
      limit: z.any().optional().describe('Anzahl Gruppen (Standard 15, max. 50); Zeitgruppen werden immer vollständig geliefert'),
    }),
  }).server(safe('aggregate', async (raw) => {
    const q = pickFilter(raw);
    const groupBy = String(raw.groupBy || 'category');
    return { groupBy, ...(await aggregateRows(userId, q, groupBy, Math.min(Number(raw.limit) || 15, 50))), link: transactionsLink(q) };
  }));

  const comparePeriods = toolDefinition({
    name: 'comparePeriods',
    description: 'Vergleicht zwei Zeiträume (z. B. dieser vs. letzter Monat, 2024 vs. 2025), gruppiert nach Kategorie oder Empfänger. Liefert Summe A, Summe B und Differenz je Gruppe, größte Veränderungen zuerst.',
    inputSchema: z.object({
      fromA: z.any().describe('Start Zeitraum A, YYYY-MM-DD'),
      toA: z.any().describe('Ende Zeitraum A, YYYY-MM-DD'),
      fromB: z.any().describe('Start Zeitraum B, YYYY-MM-DD'),
      toB: z.any().describe('Ende Zeitraum B, YYYY-MM-DD'),
      groupBy: z.any().optional().describe('category (Standard) oder counterparty'),
      direction: z.any().optional().describe('debit (Standard) oder credit'),
      account_id: z.any().optional(),
      group_id: z.any().optional(),
    }),
  }).server(safe('comparePeriods', async (raw) => {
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
    return { groupBy, total_a: a.total, total_b: b.total, delta: r2(b.total - a.total), rows: rows.slice(0, 20) };
  }));

  const getRecurring = toolDefinition({
    name: 'findRecurring',
    description: 'Erkennt wiederkehrende Zahlungen (Abos, Verträge, Miete, Gehalt) mit Rhythmus, Betrag, Monatskosten, nächster Fälligkeit und Preisänderungen.',
    inputSchema: z.object({
      direction: z.any().optional().describe('debit (Standard) = Fixkosten/Abos, credit = regelmäßige Einnahmen'),
      include_inactive: z.any().optional().describe('true = auch beendete Zahlungen'),
    }),
  }).server(safe('findRecurring', async (raw) => {
    const dir = str(raw.direction) || 'debit';
    const all = (await findRecurring(userId)).filter(r => r.direction === dir && (raw.include_inactive ? true : r.active));
    return {
      items: all.map(r => ({ counterparty: r.counterparty, category: r.category, rhythm: r.rhythm, amount: r.amount, monthly_cost: r.monthly_cost, next_date: r.next_date, last_date: r.last_date, active: r.active, price_change: r.price_change })),
      monthly_total: r2(all.filter(r => r.active).reduce((s, r) => s + r.monthly_cost, 0)),
      yearly_total: r2(all.filter(r => r.active).reduce((s, r) => s + r.monthly_cost, 0) * 12),
    };
  }));

  const getAnomalies = toolDefinition({
    name: 'findAnomalies',
    description: 'Findet Auffälligkeiten: ungewöhnlich hohe Beträge, Kategorien deutlich über dem Schnitt, neue Abos, Preiserhöhungen.',
    inputSchema: z.object({}).passthrough(),
  }).server(safe('findAnomalies', async () => ({ items: await findAnomalies(userId) })));

  const getMonthOverview = toolDefinition({
    name: 'getMonthOverview',
    description: 'Monatsbilanz: Einnahmen, Ausgaben und je Kategorie Ausgaben, 6-Monats-Schnitt, Budget und Hochrechnung bis Monatsende.',
    inputSchema: z.object({ month: z.any().optional().describe('YYYY-MM, Standard: neuester Monat mit Daten') }),
  }).server(safe('getMonthOverview', async (raw) => monthOverview(userId, str(raw.month))));

  const getAccounts = toolDefinition({
    name: 'getAccounts',
    description: 'Konten und Kontogruppen mit IDs, Typ, aktuellem Saldo und Buchungsanzahl.',
    inputSchema: z.object({}).passthrough(),
  }).server(safe('getAccounts', async () => {
    const accounts = await prisma.bankAccount.findMany({
      where: { userId },
      include: { group: { select: { id: true, name: true } }, _count: { select: { transactions: true } } },
      orderBy: [{ bank: 'asc' }, { name: 'asc' }],
    });
    const out = [];
    for (const a of accounts) {
      const last = await prisma.transaction.findFirst({ where: { account_id: a.id, balance_after: { not: null } }, orderBy: [{ bu_date: 'desc' }, { id: 'desc' }], select: { balance_after: true, bu_date: true } });
      out.push({ id: a.id, name: a.name, bank: a.bank, type: a.account_type, active: a.is_active, group: a.group, transactions: a._count.transactions, balance: last?.balance_after ?? null, balance_date: last?.bu_date ?? null });
    }
    return { accounts: out };
  }));

  const getBudgets = toolDefinition({
    name: 'getBudgets',
    description: 'Monatsbudgets je Kategorie mit Verbrauch im aktuellen Monat.',
    inputSchema: z.object({}).passthrough(),
  }).server(safe('getBudgets', async () => {
    const ov = await monthOverview(userId);
    return { month: ov.month, budgets: ov.categories.filter(c => c.budget !== null).map(c => ({ category: c.category, budget: c.budget, spent: c.spent, projected: c.projected, used_pct: Math.round((c.spent / (c.budget || 1)) * 100) })) };
  }));

  // Vorschläge: schreiben NICHTS, der Nutzer bestätigt in der Oberfläche
  const proposeCategoryChange = toolDefinition({
    name: 'proposeCategoryChange',
    description: 'Schlägt vor, Buchungen einer Kategorie zuzuordnen. Ändert NICHTS — der Nutzer sieht eine Karte mit Vorschau und bestätigt selbst. Entweder transaction_ids oder Filterfelder angeben.',
    inputSchema: z.object({
      ...filterFields,
      transaction_ids: z.array(z.any()).optional().describe('Konkrete Buchungs-IDs (aus queryTransactions)'),
      new_category: z.any().describe('Ziel-Kategorie'),
      reason: z.any().optional().describe('Kurze Begründung für den Nutzer'),
    }),
  }).server(safe('proposeCategoryChange', async (raw) => {
    const category = str(raw.new_category);
    if (!category) return { error: 'new_category fehlt' };
    let ids: number[];
    if (Array.isArray(raw.transaction_ids) && raw.transaction_ids.length) {
      ids = raw.transaction_ids.map((x: any) => parseInt(String(x))).filter((x: number) => !isNaN(x));
    } else {
      const q = pickFilter(raw);
      if (!Object.values(q).some(Boolean)) return { error: 'Bitte Filter oder transaction_ids angeben' };
      ids = await filteredIds(q, userId);
    }
    const txs = await prisma.transaction.findMany({
      where: { id: { in: ids }, account: { userId } },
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
      pattern: z.any().describe('Suchmuster, z. B. "REWE" oder eine IBAN/Gläubiger-ID'),
      match_field: z.any().optional().describe('counterparty (Standard) | description | counterparty_iban | creditor_id'),
      match_type: z.any().optional().describe('keyword (Standard, Teiltext) | exact | regex'),
      category: z.any().describe('Ziel-Kategorie'),
      reason: z.any().optional(),
    }),
  }).server(safe('proposeRule', async (raw) => {
    const rule = {
      pattern: String(raw.pattern || ''),
      match_field: ['counterparty', 'description', 'counterparty_iban', 'creditor_id'].includes(raw.match_field) ? raw.match_field : 'counterparty',
      match_type: ['keyword', 'exact', 'regex'].includes(raw.match_type) ? raw.match_type : 'keyword',
      category: String(raw.category || ''),
    };
    if (!rule.pattern || !rule.category) return { error: 'pattern und category sind nötig' };
    if (rule.match_type === 'regex') { try { new RegExp(rule.pattern); } catch { return { error: 'Ungültiger regulärer Ausdruck' }; } }
    const txs = await prisma.transaction.findMany({
      where: { account: { userId } },
      select: { id: true, bu_date: true, counterparty: true, description: true, amount: true, direction: true, category: true, counterparty_iban: true, creditor_id: true },
      orderBy: { bu_date: 'desc' },
    });
    const hits = txs.filter(t => ruleMatches(rule as any, { description: t.description || '', counterparty: t.counterparty || '', counterparty_iban: t.counterparty_iban, creditor_id: t.creditor_id }));
    const duplicate = await prisma.categoryRule.findFirst({ where: { userId, pattern: rule.pattern, match_field: rule.match_field, category: rule.category } });
    return {
      proposal: 'rule',
      rule,
      reason: str(raw.reason) || null,
      matches: hits.length,
      differing: hits.filter(t => t.category !== rule.category).length,
      samples: hits.slice(0, 6).map(({ description, counterparty_iban, creditor_id, ...t }) => t),
      already_exists: !!duplicate,
      note_for_assistant: 'Vorschlag wird als Karte angezeigt. Der Nutzer legt die Regel selbst an.',
    };
  }));

  const proposeBudget = toolDefinition({
    name: 'proposeBudget',
    description: 'Schlägt ein Monatsbudget für eine Kategorie vor (z. B. auf Basis des Durchschnitts). Setzt NICHTS — der Nutzer bestätigt in einer Karte.',
    inputSchema: z.object({
      category: z.any().describe('Kategorie'),
      amount: z.any().describe('Monatsbetrag in EUR'),
      reason: z.any().optional(),
    }),
  }).server(safe('proposeBudget', async (raw) => {
    const amount = Number(String(raw.amount).replace(',', '.'));
    if (!raw.category || !(amount > 0)) return { error: 'category und positiver amount nötig' };
    const ov = await monthOverview(userId);
    const c = ov.categories.find(x => x.category === raw.category);
    return { proposal: 'budget', category: String(raw.category), amount: r2(amount), avg: c?.avg ?? 0, current_budget: c?.budget ?? null, reason: str(raw.reason) || null };
  }));

  return [queryTransactions, aggregate, comparePeriods, getRecurring, getAnomalies, getMonthOverview, getAccounts, getBudgets, proposeCategoryChange, proposeRule, proposeBudget];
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

  return `Du bist der Finanzassistent von expenze, einer persönlichen Finanz-App. Du arbeitest wie ein aufmerksamer Analyst: erst Daten holen, dann knapp und konkret antworten.

Heute ist der ${today}. Die Daten reichen vom ${fmt(range._min.bu_date)} bis ${fmt(latest)} (${range._count} Buchungen). „Dieser Monat“ meint den Monat der neuesten Buchung, falls der aktuelle Kalendermonat noch keine Daten hat — sag dann dazu, welchen Monat du nimmst.

Konten (id: Name, Bank, Typ${groups.length ? ', Gruppe' : ''}):
${accounts.map(a => `- ${a.id}: ${a.name || '—'}, ${a.bank}, ${a.account_type}${a.is_active ? '' : ' (inaktiv)'}${a.group_id ? `, Gruppe ${a.group_id}` : ''}`).join('\n') || '- keine'}
${groups.length ? `Kontogruppen: ${groups.map(g => `${g.id} = ${g.name}`).join(', ')}\n` : ''}
Kategorien: ${categories.map(c => c.name + (c.category_type === 'transfer' ? ' (Umbuchung)' : '')).join(', ')}

Arbeitsweise:
- Nutze IMMER Tools, bevor du Zahlen nennst. Rate nie.
- Für Summen und Rankings „aggregate“, für einzelne Buchungen „queryTransactions“, für Vergleiche „comparePeriods“, für Abos/Fixkosten „findRecurring“, für „Was ist auffällig?“ „findAnomalies“, für Monatsbilanz und Budgets „getMonthOverview“.
- Sparkonten sind ohne account_id standardmäßig ausgeblendet; Umbuchungen zwischen eigenen Konten zählen nicht als Einnahme oder Ausgabe.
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

// ── POST /api/chat ──────────────────────────────────────────────────

chatRouter.post('/chat', async (req: Request, res: Response) => {
  const userId = getUserId(req);

  const apiKey = await getApiKeyForUser(userId);
  if (!apiKey) {
    res.status(400).json({ error: 'Kein OpenRouter API-Key konfiguriert. Bitte in den Einstellungen hinterlegen.' });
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
    const { messages, threadId } = params;
    const model = await getModelForUser(userId);
    console.log('[Chat] Request from user', userId, '| model:', model, '| messages:', messages.length);

    const adapter = createOpenaiChat(model as any, apiKey, { baseURL: OPENROUTER_BASE });
    const abortController = new AbortController();
    req.on('close', () => abortController.abort());

    const stream = chat({
      adapter,
      messages,
      threadId,
      tools: buildTools(userId),
      systemPrompts: [await buildSystemPrompt(userId)],
      abortController,
    });

    const sseResponse = toServerSentEventsResponse(stream, { abortController });
    sseResponse.headers.forEach((v: string, k: string) => res.setHeader(k, v));
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const reader = sseResponse.body?.getReader();
    if (!reader) { res.end(); return; }
    const decoder = new TextDecoder();
    (async () => {
      try {
        while (true) {
          const { done, value } = await reader.read();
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
