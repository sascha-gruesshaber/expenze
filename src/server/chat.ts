import { Router, Request, Response } from 'express';
import { prisma } from './prisma.js';
import { getLocalAiConfig } from './localAiConfig.js';

const chatRouter = Router();

type ChatRole = 'system' | 'user' | 'assistant';

interface ChatCompletionMessage {
  role: ChatRole;
  content: string;
}

interface AccountSummaryRow {
  name: string | null;
  bank: string | null;
  account_type: string | null;
  is_active: number | boolean | null;
  group_name: string | null;
  tx_count: number | bigint | null;
}

interface SummaryRow {
  total_transactions: number | bigint | null;
  total_income: number | null;
  total_expenses: number | null;
  earliest: string | null;
  latest: string | null;
}

interface CategoryTotalRow {
  category: string | null;
  direction: string | null;
  total: number | null;
  count: number | bigint | null;
}

interface MonthlyTotalRow {
  month: string | null;
  income: number | null;
  expenses: number | null;
  count: number | bigint | null;
}

interface TransactionDetailRow {
  bu_date: string | null;
  amount: number | null;
  direction: string | null;
  category: string | null;
  description: string | null;
  counterparty: string | null;
}

interface DetailFilters {
  includeDetails: boolean;
  limit: number;
  year?: string;
  month?: string;
  direction?: 'credit' | 'debit';
  category?: string;
  search?: string;
}

function serialize<T>(data: T): T {
  if (data === null || data === undefined) return data;
  if (typeof data === 'bigint') return Number(data) as unknown as T;
  if (Array.isArray(data)) return data.map(serialize) as unknown as T;
  if (typeof data === 'object') {
    const result: any = {};
    for (const [key, value] of Object.entries(data)) {
      result[key] = serialize(value);
    }
    return result;
  }
  return data;
}

function amount(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function count(value: number | bigint | null | undefined): number {
  if (typeof value === 'bigint') return Number(value);
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function shorten(value: string | null | undefined, maxLength = 80): string {
  const normalized = (value || '').replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 3).trim()}...`;
}

function formatAmount(value: number): string {
  return value.toLocaleString('de-DE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function textFromMessage(message: any): string {
  if (typeof message?.content === 'string') {
    return message.content;
  }
  if (Array.isArray(message?.parts)) {
    return message.parts
      .filter((part: any) => part?.type === 'text' && typeof part.content === 'string')
      .map((part: any) => part.content)
      .join('');
  }
  return '';
}

function trimMessageContent(content: string, maxLength = 2000): string {
  const normalized = content.trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength).trim()}...`;
}

function latestUserQuestion(messages: any[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === 'user') {
      return textFromMessage(messages[index]);
    }
  }
  return '';
}

function toChatMessages(messages: any[], systemPrompt: string): ChatCompletionMessage[] {
  const history = messages
    .filter((message: any) => message?.role === 'user' || message?.role === 'assistant')
    .slice(-12)
    .map((message: any) => ({
      role: message.role as 'user' | 'assistant',
      content: trimMessageContent(textFromMessage(message)),
    }))
    .filter(message => message.content.length > 0);

  return [
    { role: 'system', content: systemPrompt },
    ...history,
  ];
}

function extractMonth(question: string): string | undefined {
  const lower = question.toLowerCase();
  const monthNames: Record<string, string> = {
    januar: '01',
    februar: '02',
    maerz: '03',
    märz: '03',
    april: '04',
    mai: '05',
    juni: '06',
    juli: '07',
    august: '08',
    september: '09',
    oktober: '10',
    november: '11',
    dezember: '12',
  };

  for (const [name, value] of Object.entries(monthNames)) {
    if (lower.includes(name)) return value;
  }

  const numericMatch = lower.match(/\b(?:monat|month)\s*(\d{1,2})\b/) || lower.match(/\b(\d{1,2})\.(?:\s|\d{4}\b)/);
  if (!numericMatch) return undefined;

  const month = Number(numericMatch[1]);
  if (month < 1 || month > 12) return undefined;
  return String(month).padStart(2, '0');
}

function extractDetailFilters(question: string, categories: string[]): DetailFilters {
  const lower = question.toLowerCase();
  const now = new Date();
  const includeDetails = /\b(transaktion|transaktionen|buchung|buchungen|zahlungen|liste|zeig|zeige|details|einzel)\b/i.test(question);
  const requestedLimit = Number(lower.match(/\b(?:letzten|letzte|last|limit)\s+(\d{1,3})\b/)?.[1] || lower.match(/\b(\d{1,3})\s+(?:transaktionen|buchungen)\b/)?.[1]);
  const limit = Math.max(1, Math.min(requestedLimit || 20, 20));

  let year = lower.match(/\b(20\d{2}|19\d{2})\b/)?.[1];
  let month = extractMonth(question);

  if (lower.includes('dieser monat') || lower.includes('aktueller monat')) {
    year = String(now.getFullYear());
    month = String(now.getMonth() + 1).padStart(2, '0');
  } else if (lower.includes('letzter monat') || lower.includes('vergangener monat')) {
    const previousMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    year = String(previousMonth.getFullYear());
    month = String(previousMonth.getMonth() + 1).padStart(2, '0');
  } else if (lower.includes('dieses jahr') || lower.includes('aktuelles jahr')) {
    year = String(now.getFullYear());
  } else if (lower.includes('letztes jahr') || lower.includes('vergangenes jahr')) {
    year = String(now.getFullYear() - 1);
  }

  let direction: 'credit' | 'debit' | undefined;
  if (/\b(einnahme|einnahmen|gutschrift|gutschriften|gehalt)\b/i.test(question)) {
    direction = 'credit';
  } else if (/\b(ausgabe|ausgaben|abbuchung|abbuchungen|zahlung|zahlungen|kosten)\b/i.test(question)) {
    direction = 'debit';
  }

  const category = categories.find(name => lower.includes(name.toLowerCase()));
  const quoted = question.match(/["'`„“](.{3,60}?)["'`”“]/)?.[1]?.trim();

  return {
    includeDetails,
    limit,
    year,
    month,
    direction,
    category,
    search: quoted,
  };
}

async function queryTransactionDetails(userId: string, filters: DetailFilters): Promise<TransactionDetailRow[]> {
  if (!filters.includeDetails) return [];

  const params: any[] = [userId];
  let sql = `SELECT t.bu_date, t.amount, t.direction, t.category, t.description, t.counterparty
    FROM transactions t
    INNER JOIN bank_accounts a ON t.account_id = a.id
    WHERE a.userId = ? AND a.is_active = 1`;

  if (filters.year) {
    sql += " AND strftime('%Y', t.bu_date) = ?";
    params.push(filters.year);
  }
  if (filters.month) {
    sql += " AND strftime('%m', t.bu_date) = ?";
    params.push(filters.month);
  }
  if (filters.direction) {
    sql += ' AND t.direction = ?';
    params.push(filters.direction);
  }
  if (filters.category) {
    sql += ' AND t.category = ?';
    params.push(filters.category);
  }
  if (filters.search) {
    sql += ' AND (t.description LIKE ? OR t.counterparty LIKE ?)';
    params.push(`%${filters.search}%`, `%${filters.search}%`);
  }

  sql += ' ORDER BY t.bu_date DESC, t.id DESC LIMIT ?';
  params.push(filters.limit);

  const rows = await prisma.$queryRawUnsafe<TransactionDetailRow[]>(sql, ...params);
  return serialize(rows);
}

function buildFinanceContextText(params: {
  accounts: AccountSummaryRow[];
  summary: SummaryRow;
  categoryTotals: CategoryTotalRow[];
  monthlyTotals: MonthlyTotalRow[];
  detailRows: TransactionDetailRow[];
}): string {
  const totalIncome = amount(params.summary.total_income);
  const totalExpenses = amount(params.summary.total_expenses);
  const netAmount = totalIncome - totalExpenses;

  const accountLines = params.accounts.map(account => {
    const status = account.is_active ? 'aktiv' : 'inaktiv';
    const group = account.group_name ? `, Gruppe: ${shorten(account.group_name, 40)}` : '';
    return `- ${shorten(account.name || 'Unbenanntes Konto', 50)} (${shorten(account.account_type || 'unbekannt', 30)}, ${shorten(account.bank || 'unbekannte Bank', 40)}, ${status}${group}, Buchungen: ${count(account.tx_count)})`;
  });

  const categoryLines = params.categoryTotals.map(row => {
    const label = row.direction === 'credit' ? 'Einnahmen' : 'Ausgaben';
    return `- ${shorten(row.category || 'Ohne Kategorie', 50)} (${label}): ${formatAmount(amount(row.total))} EUR, ${count(row.count)} Buchungen`;
  });

  const monthlyLines = params.monthlyTotals.map(row => {
    const income = amount(row.income);
    const expenses = amount(row.expenses);
    return `- ${row.month || 'Unbekannt'}: Einnahmen ${formatAmount(income)} EUR, Ausgaben ${formatAmount(expenses)} EUR, Netto ${formatAmount(income - expenses)} EUR, ${count(row.count)} Buchungen`;
  });

  const detailLines = params.detailRows.map(row => {
    const sign = row.direction === 'credit' ? '+' : '-';
    const label = shorten(row.description || row.counterparty || 'Ohne Beschreibung', 70);
    return `- ${row.bu_date || 'Unbekannt'}: ${sign}${formatAmount(amount(row.amount))} EUR, ${shorten(row.category || 'Ohne Kategorie', 40)}, ${label}`;
  });

  return [
    'Serverseitig gelesener Finanzkontext (kompakt, read-only, ohne IBANs):',
    '',
    `Konten: ${params.accounts.length}`,
    accountLines.length > 0 ? accountLines.join('\n') : '- Keine Konten gefunden',
    '',
    'Gesamtuebersicht:',
    `- Transaktionen: ${count(params.summary.total_transactions)}`,
    `- Zeitraum: ${params.summary.earliest || 'unbekannt'} bis ${params.summary.latest || 'unbekannt'}`,
    `- Einnahmen gesamt: ${formatAmount(totalIncome)} EUR`,
    `- Ausgaben gesamt: ${formatAmount(totalExpenses)} EUR`,
    `- Netto: ${formatAmount(netAmount)} EUR`,
    '',
    'Kategorie-Summen (begrenzt):',
    categoryLines.length > 0 ? categoryLines.join('\n') : '- Keine Kategorie-Summen gefunden',
    '',
    'Monatliche Summen (begrenzt):',
    monthlyLines.length > 0 ? monthlyLines.join('\n') : '- Keine Monats-Summen gefunden',
    '',
    'Einzeltransaktionen:',
    detailLines.length > 0
      ? detailLines.join('\n')
      : '- Nicht enthalten. Einzelne Buchungen werden nur bei Detailfragen mit maximal 20 Treffern bereitgestellt.',
  ].join('\n');
}

async function buildFinanceContext(userId: string, question: string): Promise<string> {
  const accountsPromise = prisma.$queryRawUnsafe<AccountSummaryRow[]>(
    `SELECT a.name, a.bank, a.account_type, a.is_active, g.name as group_name, COUNT(t.id) as tx_count
      FROM bank_accounts a
      LEFT JOIN transactions t ON t.account_id = a.id
      LEFT JOIN account_groups g ON a.group_id = g.id
      WHERE a.userId = ?
      GROUP BY a.id
      ORDER BY a.is_active DESC, a.bank, a.name
      LIMIT 50`,
    userId,
  );

  const summaryPromise = prisma.$queryRawUnsafe<SummaryRow[]>(
    `SELECT COUNT(*) as total_transactions,
      SUM(CASE WHEN t.direction='credit' THEN t.amount ELSE 0 END) as total_income,
      SUM(CASE WHEN t.direction='debit' THEN t.amount ELSE 0 END) as total_expenses,
      MIN(t.bu_date) as earliest,
      MAX(t.bu_date) as latest
      FROM transactions t
      INNER JOIN bank_accounts a ON t.account_id = a.id
      WHERE a.userId = ? AND a.is_active = 1`,
    userId,
  );

  const categoryTotalsPromise = prisma.$queryRawUnsafe<CategoryTotalRow[]>(
    `SELECT t.category, t.direction, SUM(t.amount) as total, COUNT(*) as count
      FROM transactions t
      INNER JOIN bank_accounts a ON t.account_id = a.id
      WHERE a.userId = ? AND a.is_active = 1
      GROUP BY t.category, t.direction
      ORDER BY t.direction, total DESC
      LIMIT 40`,
    userId,
  );

  const monthlyTotalsPromise = prisma.$queryRawUnsafe<MonthlyTotalRow[]>(
    `SELECT strftime('%Y-%m', t.bu_date) as month,
      SUM(CASE WHEN t.direction='credit' THEN t.amount ELSE 0 END) as income,
      SUM(CASE WHEN t.direction='debit' THEN t.amount ELSE 0 END) as expenses,
      COUNT(*) as count
      FROM transactions t
      INNER JOIN bank_accounts a ON t.account_id = a.id
      WHERE a.userId = ? AND a.is_active = 1
      GROUP BY month
      ORDER BY month DESC
      LIMIT 36`,
    userId,
  );

  const [accountsRaw, summaryRaw, categoryTotalsRaw, monthlyTotalsRaw] = await Promise.all([
    accountsPromise,
    summaryPromise,
    categoryTotalsPromise,
    monthlyTotalsPromise,
  ]);

  const accounts = serialize(accountsRaw);
  const summary = serialize(summaryRaw)[0] || {
    total_transactions: 0,
    total_income: 0,
    total_expenses: 0,
    earliest: null,
    latest: null,
  };
  const categoryTotals = serialize(categoryTotalsRaw);
  const monthlyTotals = serialize(monthlyTotalsRaw).reverse();
  const categories = categoryTotals
    .map(row => row.category)
    .filter((category): category is string => Boolean(category));
  const detailFilters = extractDetailFilters(question, categories);
  const detailRows = await queryTransactionDetails(userId, detailFilters);

  return buildFinanceContextText({
    accounts,
    summary,
    categoryTotals,
    monthlyTotals,
    detailRows,
  });
}

function buildSystemPrompt(financeContext: string): string {
  const now = new Date();
  const today = now.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const monthName = now.toLocaleDateString('de-DE', { month: 'long' });
  const year = now.getFullYear();
  const month = now.getMonth() + 1;

  return `Du bist der Finanzassistent von expenze, einer persoenlichen Finanz-App.

Heute ist der ${today}. Der aktuelle Monat ist ${monthName} ${year} (year="${year}", month="${month}").

Du bekommst Finanzdaten ausschliesslich als kompakten serverseitigen Kontext. Es gibt keine Tools und keine Schreibfunktionen.

Regeln:
- Antworte IMMER auf Deutsch
- Verwende deutsches Zahlenformat (1.234,56 EUR) und deutsches Datumsformat (DD.MM.YYYY)
- Beantworte Finanzfragen nur anhand des bereitgestellten Kontexts
- Gib KEINE Finanzberatung oder Anlageempfehlungen
- Sei praezise und fasse Ergebnisse uebersichtlich zusammen
- Wenn der Kontext nicht reicht, sage ehrlich, welche Information fehlt
- Runde Betraege auf 2 Dezimalstellen
- Aendere keine Kategorien und loese keine Schreiboperationen aus
- Erfinde keine einzelnen Buchungen, IBANs, Kontonummern oder Details

Formatierung (Markdown):
- Verwende **fett** fuer Betraege und wichtige Zahlen
- Verwende Tabellen fuer strukturierte Daten, wenn es die Lesbarkeit verbessert
- Halte Antworten kompakt und uebersichtlich

${financeContext}`;
}

function sseWrite(res: Response, chunk: Record<string, unknown>): void {
  res.write(`data: ${JSON.stringify(chunk)}\n\n`);
}

function sseDone(res: Response): void {
  res.write('data: [DONE]\n\n');
}

function beginSse(res: Response): void {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
}

function emitTextResponse(res: Response, content: string, model: string): void {
  const timestamp = Date.now();
  const runId = `chat-${timestamp}`;
  const messageId = `msg-${timestamp}`;

  sseWrite(res, { type: 'RUN_STARTED', timestamp, runId, model });
  sseWrite(res, { type: 'TEXT_MESSAGE_START', timestamp: Date.now(), messageId, role: 'assistant', model });
  sseWrite(res, { type: 'TEXT_MESSAGE_CONTENT', timestamp: Date.now(), messageId, delta: content, model });
  sseWrite(res, { type: 'TEXT_MESSAGE_END', timestamp: Date.now(), messageId, model });
  sseWrite(res, { type: 'RUN_FINISHED', timestamp: Date.now(), runId, finishReason: 'stop', model });
  sseDone(res);
  res.end();
}

function emitGenericError(res: Response, model?: string): void {
  const timestamp = Date.now();
  const runId = `chat-${timestamp}`;

  if (!res.headersSent) {
    beginSse(res);
  }

  sseWrite(res, {
    type: 'RUN_ERROR',
    timestamp,
    runId,
    model,
    error: { message: 'Chat-Fehler: Die lokale KI-Anfrage ist fehlgeschlagen.' },
  });
  sseDone(res);
  res.end();
}

async function callLocalChatCompletion(messages: ChatCompletionMessage[], signal: AbortSignal): Promise<string> {
  const config = getLocalAiConfig();
  if (!config) {
    throw new Error('LOCAL_AI_CONFIG_MISSING');
  }

  const response = await fetch(`${config.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${config.apiKey}`,
    },
    signal,
    body: JSON.stringify({
      model: config.model,
      messages,
      temperature: 0.2,
      stream: false,
    }),
  });

  if (!response.ok) {
    throw new Error('LOCAL_AI_REQUEST_FAILED');
  }

  const data: any = await response.json();
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || content.trim().length === 0) {
    throw new Error('LOCAL_AI_EMPTY_RESPONSE');
  }

  return content;
}

chatRouter.post('/chat', async (req: Request, res: Response) => {
  const userId = (req as any).userId as string;
  const config = getLocalAiConfig();

  if (!config) {
    res.status(400).json({ error: 'Lokale KI-Konfiguration fehlt. Bitte AI_BASE_URL, AI_API_KEY und AI_MODEL serverseitig konfigurieren.' });
    return;
  }

  const { messages } = req.body;
  if (!Array.isArray(messages)) {
    res.status(400).json({ error: 'messages array required' });
    return;
  }

  const abortController = new AbortController();
  req.on('close', () => abortController.abort());

  try {
    const question = latestUserQuestion(messages);
    const financeContext = await buildFinanceContext(userId, question);
    const localMessages = toChatMessages(messages, buildSystemPrompt(financeContext));
    const assistantResponse = await callLocalChatCompletion(localMessages, abortController.signal);

    beginSse(res);
    emitTextResponse(res, assistantResponse, config.model);
  } catch (err: any) {
    if (abortController.signal.aborted) {
      if (!res.headersSent) res.end();
      return;
    }

    if (err?.message === 'LOCAL_AI_CONFIG_MISSING') {
      res.status(400).json({ error: 'Lokale KI-Konfiguration fehlt. Bitte AI_BASE_URL, AI_API_KEY und AI_MODEL serverseitig konfigurieren.' });
      return;
    }

    console.error('[Chat] Local AI request failed.');
    emitGenericError(res, config.model);
  }
});

export { chatRouter };
