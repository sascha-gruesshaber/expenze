import { Router, Request, Response } from 'express';
import { chat, toolDefinition, toServerSentEventsResponse } from '@tanstack/ai';
import { createOpenaiChat } from '@tanstack/ai-openai';
import { z } from 'zod';
import { prisma } from './prisma.js';
import { getLocalAiConfig } from './localAiConfig.js';

const chatRouter = Router();

// ── Helpers ─────────────────────────────────────────────────────────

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

/** Coerce value to string or undefined — LLMs often send numbers where we expect strings */
function str(v: unknown): string | undefined {
  if (v === null || v === undefined || v === '') return undefined;
  return String(v);
}

async function resolveGroupAccountIds(group_id: string, userId: string): Promise<number[] | undefined> {
  const accounts = await prisma.bankAccount.findMany({
    where: { group_id: parseInt(group_id), userId },
    select: { id: true },
  });
  return accounts.length > 0 ? accounts.map(a => a.id) : undefined;
}

async function accountFilterSql(params: any[], opts: { account_id?: string; group_id?: string }, userId: string): Promise<string> {
  let sql = ' AND a.userId = ?';
  params.push(userId);

  if (opts.group_id) {
    const ids = await resolveGroupAccountIds(opts.group_id, userId);
    if (ids && ids.length > 0) {
      sql += ` AND t.account_id IN (${ids.map(() => '?').join(',')})`;
      params.push(...ids);
    } else {
      // Group has no accounts — return no results
      sql += ' AND 1=0';
    }
  } else if (opts.account_id) {
    sql += ' AND t.account_id = ?';
    params.push(parseInt(opts.account_id));
  } else {
    sql += ' AND a.is_active = 1';
  }
  return sql;
}

// ── Tool definitions ────────────────────────────────────────────────
// Input schemas use z.any() for fields the LLM might send as numbers or strings.
// No outputSchema — avoids validation errors on tool results.

function buildTools(userId: string) {
  // 1. queryTransactions
  const queryTransactionsDef = toolDefinition({
    name: 'queryTransactions',
    description: 'Suche und filtere Transaktionen nach verschiedenen Kriterien. Gibt einzelne Buchungen zurueck.',
    inputSchema: z.object({
      month: z.any().optional().describe('Monat als Zahl (1-12)'),
      year: z.any().optional().describe('Jahr (z.B. 2025)'),
      category: z.any().optional().describe('Kategorie-Name'),
      direction: z.any().optional().describe('debit=Ausgabe, credit=Einnahme'),
      search: z.any().optional().describe('Freitext-Suche in Beschreibung und Empfaenger'),
      counterparty: z.any().optional().describe('Name des Zahlungsempfaengers/Auftraggebers'),
      limit: z.any().optional().describe('Max. Anzahl Ergebnisse (Standard 20, Max 50)'),
      account_id: z.any().optional().describe('Bestimmtes Bankkonto (ID)'),
      group_id: z.any().optional().describe('Kontogruppen-ID (filtert auf alle Konten der Gruppe)'),
    }),
  });

  const queryTransactions = queryTransactionsDef.server(async (raw: any) => {
    try {
      const year = str(raw.year);
      const month = str(raw.month);
      const account_id = str(raw.account_id);
      const group_id = str(raw.group_id);
      const category = str(raw.category);
      const direction = str(raw.direction);
      const search = str(raw.search);
      const counterparty = str(raw.counterparty);
      const limit = Math.min(Number(raw.limit) || 20, 50);

      const params: any[] = [];
      let sql = `SELECT t.id, t.bu_date, t.amount, t.direction, t.counterparty, t.description, t.category, a.bank as bank_name
        FROM transactions t INNER JOIN bank_accounts a ON t.account_id = a.id WHERE 1=1`;
      sql += await accountFilterSql(params, { account_id, group_id }, userId);
      if (year) { sql += " AND strftime('%Y', t.bu_date) = ?"; params.push(year); }
      if (month) { sql += " AND strftime('%m', t.bu_date) = ?"; params.push(month.padStart(2, '0')); }
      if (category) { sql += ' AND t.category = ?'; params.push(category); }
      if (direction) { sql += ' AND t.direction = ?'; params.push(direction); }
      if (search) { sql += ' AND (t.description LIKE ? OR t.counterparty LIKE ?)'; params.push(`%${search}%`, `%${search}%`); }
      if (counterparty) { sql += ' AND t.counterparty LIKE ?'; params.push(`%${counterparty}%`); }
      sql += ' ORDER BY t.bu_date DESC LIMIT ?';
      params.push(limit);
      const rows: any[] = await prisma.$queryRawUnsafe(sql, ...params);
      return serialize({ transactions: rows, count: rows.length });
    } catch (err: any) {
      console.error('[Chat Tool] queryTransactions failed.');
      return { transactions: [], count: 0, error: 'Transaktionen konnten nicht gelesen werden.' };
    }
  });

  // 2. getMonthlyAnalysis
  const getMonthlyAnalysisDef = toolDefinition({
    name: 'getMonthlyAnalysis',
    description: 'Zeigt monatliche Einnahmen, Ausgaben und Anzahl der Buchungen. Gut fuer Trends und Vergleiche.',
    inputSchema: z.object({
      year: z.any().optional().describe('Jahr filtern (z.B. 2025)'),
      account_id: z.any().optional().describe('Bestimmtes Bankkonto (ID)'),
      group_id: z.any().optional().describe('Kontogruppen-ID (filtert auf alle Konten der Gruppe)'),
    }),
  });

  const getMonthlyAnalysis = getMonthlyAnalysisDef.server(async (raw: any) => {
    try {
      const year = str(raw.year);
      const account_id = str(raw.account_id);
      const group_id = str(raw.group_id);
      const params: any[] = [];
      let sql = `SELECT strftime('%Y-%m', t.bu_date) as month,
        SUM(CASE WHEN t.direction='credit' THEN t.amount ELSE 0 END) as income,
        SUM(CASE WHEN t.direction='debit' THEN t.amount ELSE 0 END) as expenses,
        COUNT(*) as count
        FROM transactions t INNER JOIN bank_accounts a ON t.account_id = a.id WHERE 1=1`;
      sql += await accountFilterSql(params, { account_id, group_id }, userId);
      if (year) { sql += " AND strftime('%Y', t.bu_date) = ?"; params.push(year); }
      sql += ' GROUP BY month ORDER BY month ASC';
      const rows: any[] = await prisma.$queryRawUnsafe(sql, ...params);
      return serialize({ months: rows });
    } catch (err: any) {
      console.error('[Chat Tool] getMonthlyAnalysis failed.');
      return { months: [], error: 'Monatsanalyse konnte nicht gelesen werden.' };
    }
  });

  // 3. getCategoryBreakdown
  const getCategoryBreakdownDef = toolDefinition({
    name: 'getCategoryBreakdown',
    description: 'Zeigt Ausgaben oder Einnahmen aufgeschluesselt nach Kategorie. Gut fuer "Wo gebe ich am meisten aus?"',
    inputSchema: z.object({
      year: z.any().optional().describe('Jahr (z.B. 2025)'),
      month: z.any().optional().describe('Monat als Zahl (1-12)'),
      direction: z.any().optional().describe('debit=Ausgaben, credit=Einnahmen. Standard: debit'),
      account_id: z.any().optional().describe('Bestimmtes Bankkonto (ID)'),
      group_id: z.any().optional().describe('Kontogruppen-ID (filtert auf alle Konten der Gruppe)'),
    }),
  });

  const getCategoryBreakdown = getCategoryBreakdownDef.server(async (raw: any) => {
    try {
      const year = str(raw.year);
      const month = str(raw.month);
      const direction = str(raw.direction) || 'debit';
      const account_id = str(raw.account_id);
      const group_id = str(raw.group_id);
      const params: any[] = [direction];
      let sql = `SELECT t.category, SUM(t.amount) as total, COUNT(*) as count
        FROM transactions t INNER JOIN bank_accounts a ON t.account_id = a.id
        WHERE t.direction = ?`;
      sql += await accountFilterSql(params, { account_id, group_id }, userId);
      if (year) { sql += " AND strftime('%Y', t.bu_date) = ?"; params.push(year); }
      if (month) { sql += " AND strftime('%m', t.bu_date) = ?"; params.push(month.padStart(2, '0')); }
      sql += ' GROUP BY t.category ORDER BY total DESC';
      const rows: any[] = await prisma.$queryRawUnsafe(sql, ...params);
      return serialize({ categories: rows });
    } catch (err: any) {
      console.error('[Chat Tool] getCategoryBreakdown failed.');
      return { categories: [], error: 'Kategorieanalyse konnte nicht gelesen werden.' };
    }
  });

  // 4. getSummary
  const getSummaryDef = toolDefinition({
    name: 'getSummary',
    description: 'Gibt eine Gesamtuebersicht: Anzahl Transaktionen, Gesamteinnahmen, Gesamtausgaben, Zeitraum.',
    inputSchema: z.object({
      account_id: z.any().optional().describe('Bestimmtes Bankkonto (ID)'),
      group_id: z.any().optional().describe('Kontogruppen-ID (filtert auf alle Konten der Gruppe)'),
    }),
  });

  const getSummary = getSummaryDef.server(async (raw: any) => {
    try {
      const account_id = str(raw.account_id);
      const group_id = str(raw.group_id);
      const params: any[] = [];
      let sql = `SELECT COUNT(*) as total_transactions,
        SUM(CASE WHEN t.direction='credit' THEN t.amount ELSE 0 END) as total_income,
        SUM(CASE WHEN t.direction='debit' THEN t.amount ELSE 0 END) as total_expenses,
        MIN(t.bu_date) as earliest, MAX(t.bu_date) as latest
        FROM transactions t INNER JOIN bank_accounts a ON t.account_id = a.id WHERE 1=1`;
      sql += await accountFilterSql(params, { account_id, group_id }, userId);
      const rows: any[] = await prisma.$queryRawUnsafe(sql, ...params);
      const row = serialize(rows)[0] || {};
      return {
        total_transactions: row.total_transactions || 0,
        total_income: row.total_income || 0,
        total_expenses: row.total_expenses || 0,
        earliest: row.earliest || null,
        latest: row.latest || null,
      };
    } catch (err: any) {
      console.error('[Chat Tool] getSummary failed.');
      return { total_transactions: 0, total_income: 0, total_expenses: 0, earliest: null, latest: null, error: 'Zusammenfassung konnte nicht gelesen werden.' };
    }
  });

  // 5. getAccounts
  const getAccountsDef = toolDefinition({
    name: 'getAccounts',
    description: 'Listet alle Bankkonten des Nutzers mit Anzahl der Transaktionen auf.',
    inputSchema: z.object({}).passthrough(),
  });

  const getAccounts = getAccountsDef.server(async () => {
    try {
      const rows: any[] = await prisma.$queryRawUnsafe(
        `SELECT a.id, a.name, a.bank, a.iban, a.account_type, a.is_active, a.group_id,
          g.name as group_name, COUNT(t.id) as tx_count
        FROM bank_accounts a
        LEFT JOIN transactions t ON t.account_id = a.id
        LEFT JOIN account_groups g ON a.group_id = g.id
        WHERE a.userId = ?
        GROUP BY a.id ORDER BY a.bank, a.name`,
        userId,
      );
      return serialize({ accounts: rows });
    } catch (err: any) {
      console.error('[Chat Tool] getAccounts failed.');
      return { accounts: [], error: 'Konten konnten nicht gelesen werden.' };
    }
  });

  // 6. getCategoryMonthly
  const getCategoryMonthlyDef = toolDefinition({
    name: 'getCategoryMonthly',
    description: 'Zeigt Kategorie-Trends ueber die Monate. Gut fuer "Wie entwickeln sich meine Ausgaben fuer X?"',
    inputSchema: z.object({
      year: z.any().optional().describe('Jahr (z.B. 2025)'),
      account_id: z.any().optional().describe('Bestimmtes Bankkonto (ID)'),
      group_id: z.any().optional().describe('Kontogruppen-ID (filtert auf alle Konten der Gruppe)'),
    }),
  });

  const getCategoryMonthly = getCategoryMonthlyDef.server(async (raw: any) => {
    try {
      const year = str(raw.year);
      const account_id = str(raw.account_id);
      const group_id = str(raw.group_id);
      const params: any[] = [];
      let sql = `SELECT t.category, strftime('%Y-%m', t.bu_date) as month, SUM(t.amount) as total, COUNT(*) as count
        FROM transactions t INNER JOIN bank_accounts a ON t.account_id = a.id
        WHERE t.direction = 'debit'`;
      sql += await accountFilterSql(params, { account_id, group_id }, userId);
      if (year) { sql += " AND strftime('%Y', t.bu_date) = ?"; params.push(year); }
      sql += ' GROUP BY t.category, month ORDER BY t.category, month';
      const rows: any[] = await prisma.$queryRawUnsafe(sql, ...params);
      return serialize({ data: rows });
    } catch (err: any) {
      console.error('[Chat Tool] getCategoryMonthly failed.');
      return { data: [], error: 'Kategorie-Trends konnten nicht gelesen werden.' };
    }
  });

  // 7. getAccountGroups
  const getAccountGroupsDef = toolDefinition({
    name: 'getAccountGroups',
    description: 'Listet alle Kontogruppen des Nutzers auf, inkl. zugehoerige Konten und Transaktionsanzahl.',
    inputSchema: z.object({}).passthrough(),
  });

  const getAccountGroups = getAccountGroupsDef.server(async () => {
    try {
      const groups = await prisma.accountGroup.findMany({
        where: { userId },
        include: { accounts: true },
        orderBy: { name: 'asc' },
      });

      const allAccountIds = groups.flatMap(g => g.accounts.map(a => a.id));
      let txCounts: Record<number, number> = {};
      if (allAccountIds.length > 0) {
        const rows: any[] = await prisma.$queryRawUnsafe(
          `SELECT account_id, COUNT(*) as count FROM transactions WHERE account_id IN (${allAccountIds.map(() => '?').join(',')}) GROUP BY account_id`,
          ...allAccountIds,
        );
        for (const r of rows) txCounts[Number(r.account_id)] = Number(r.count);
      }

      return {
        groups: groups.map(g => ({
          id: g.id,
          name: g.name,
          account_type: g.account_type,
          is_active: g.is_active,
          accounts: g.accounts.map(a => ({
            id: a.id,
            name: a.name,
            bank: a.bank,
            iban: a.iban,
            transaction_count: txCounts[a.id] || 0,
          })),
          transaction_count: g.accounts.reduce((sum, a) => sum + (txCounts[a.id] || 0), 0),
        })),
      };
    } catch (err: any) {
      console.error('[Chat Tool] getAccountGroups failed.');
      return { groups: [], error: 'Kontogruppen konnten nicht gelesen werden.' };
    }
  });

  // 8. updateCategory
  const updateCategoryDef = toolDefinition({
    name: 'updateCategory',
    description: 'Temporarily disabled. Kategorie-Aenderungen sind erst wieder erlaubt, wenn eine explizite serverseitige Bestaetigung implementiert ist.',
    inputSchema: z.object({
      transaction_ids: z.array(z.any()).describe('Array von Transaktions-IDs'),
      category: z.any().describe('Name der neuen Kategorie (muss existieren)'),
    }),
  });

  const updateCategory = updateCategoryDef.server(async (raw: any) => {
    return {
      success: false,
      updated: 0,
      error: 'Kategorie-Aenderungen per Chat sind voruebergehend deaktiviert, bis eine explizite Bestaetigung implementiert ist.',
    };
  });

  return [queryTransactions, getMonthlyAnalysis, getCategoryBreakdown, getSummary, getAccounts, getCategoryMonthly, getAccountGroups, updateCategory];
}

// ── System prompt ───────────────────────────────────────────────────

function buildSystemPrompt(): string {
  const now = new Date();
  const today = now.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const monthName = now.toLocaleDateString('de-DE', { month: 'long' });
  const year = now.getFullYear();
  const month = now.getMonth() + 1;

  return `Du bist der Finanzassistent von expenze, einer persoenlichen Finanz-App.

Heute ist der ${today}. Der aktuelle Monat ist ${monthName} ${year} (year="${year}", month="${month}").

Deine Faehigkeiten:
- Transaktionen suchen und filtern (nach Datum, Kategorie, Empfaenger, Betrag)
- Monatliche Einnahmen/Ausgaben analysieren und vergleichen
- Ausgaben nach Kategorien aufschluesseln
- Gesamtuebersicht ueber alle Finanzdaten geben
- Bankkonten auflisten
- Kontogruppen auflisten und nach Gruppen filtern
- Kategorie-Trends ueber Zeit zeigen
- Kategorie-Aenderungen sind aktuell deaktiviert

Regeln:
- Antworte IMMER auf Deutsch
- Verwende deutsches Zahlenformat (1.234,56 EUR) und deutsches Datumsformat (DD.MM.YYYY)
- Verwende IMMER die verfuegbaren Tools bevor du eine Frage zu Finanzdaten beantwortest
- Gib KEINE Finanzberatung oder Anlageempfehlungen
- Sei praezise und fasse Ergebnisse uebersichtlich zusammen
- Wenn du keine passenden Daten findest, sage das ehrlich
- Wenn ein Tool leere Ergebnisse liefert, teile dem Nutzer mit dass keine Daten fuer den Zeitraum gefunden wurden
- Runde Betraege auf 2 Dezimalstellen
- Uebergib year und month IMMER als Strings an die Tools (z.B. "2025", "7")
- Aendere keine Kategorien und loese keine Schreiboperationen aus
- Wenn der Nutzer nach einer Kontogruppe fragt, verwende getAccountGroups um die Gruppen-ID zu ermitteln, dann filtere mit group_id

Formatierung (Markdown):
- Deine Antworten werden als Markdown gerendert — nutze das aktiv
- Verwende **fett** fuer Betraege und wichtige Zahlen
- Verwende Tabellen (| Spalte | ...) fuer strukturierte Daten wie Kategorien, monatliche Uebersichten oder Transaktionslisten
- Verwende Aufzaehlungen (- ...) fuer kurze Listen
- Verwende Ueberschriften (### ...) um laengere Antworten zu gliedern
- Halte Antworten kompakt und uebersichtlich`;
}

// ── POST /api/chat ──────────────────────────────────────────────────

chatRouter.post('/chat', async (req: Request, res: Response) => {
  const userId = (req as any).userId as string;

  const config = getLocalAiConfig();
  if (!config) {
    res.status(400).json({ error: 'Lokale KI-Konfiguration fehlt. Bitte AI_BASE_URL, AI_API_KEY und AI_MODEL serverseitig konfigurieren.' });
    return;
  }

  try {
    const { messages } = req.body;
    if (!Array.isArray(messages)) {
      res.status(400).json({ error: 'messages array required' });
      return;
    }
    const adapter = createOpenaiChat(config.model as any, config.apiKey, { baseURL: config.baseUrl });
    const tools = buildTools(userId);

    const abortController = new AbortController();
    req.on('close', () => abortController.abort());

    const stream = chat({
      adapter,
      messages,
      tools,
      systemPrompts: [buildSystemPrompt()],
    });

    const sseResponse = toServerSentEventsResponse(stream);

    // Bridge Web Response headers to Express
    sseResponse.headers.forEach((v: string, k: string) => res.setHeader(k, v));
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const reader = sseResponse.body?.getReader();
    if (!reader) {
      res.end();
      return;
    }

    const decoder = new TextDecoder();
    const pump = async () => {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done || abortController.signal.aborted) break;
          res.write(decoder.decode(value, { stream: true }));
        }
      } catch (err: any) {
        console.error('[Chat] Stream failed.');
      }
      res.end();
    };

    pump();
  } catch (err: any) {
    console.error('[Chat] Request failed.');
    if (!res.headersSent) {
      res.status(500).json({ error: 'Chat-Fehler: Die lokale KI-Anfrage ist fehlgeschlagen.' });
    }
  }
});

export { chatRouter };
