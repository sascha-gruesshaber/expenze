import { Router, Request, Response } from 'express';
import { getLocalAiConfig } from './localAiConfig.js';
import { CHAT_SQL_MAX_LIMIT, executeSandboxSql, type SandboxQueryResult } from './chatSqlSandbox.js';

const chatRouter = Router();

type ChatRole = 'system' | 'user' | 'assistant';

interface ChatCompletionMessage {
  role: ChatRole;
  content: string;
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
    .slice(-10)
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

function currentDateText(): { today: string; year: number; month: number; isoDate: string } {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const day = now.getDate();
  return {
    today: now.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }),
    year,
    month,
    isoDate: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
  };
}

function stripCodeFence(content: string): string {
  return content
    .trim()
    .replace(/^```(?:json|sql)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function extractBalancedJson(content: string): string | null {
  const start = content.search(/[\[{]/);
  if (start < 0) return null;

  const stack = [content[start]];
  let inString = false;
  let escaped = false;

  for (let i = start + 1; i < content.length; i++) {
    const ch = content[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;

    if (ch === '{' || ch === '[') stack.push(ch);
    if (ch === '}' || ch === ']') {
      const last = stack.pop();
      if ((ch === '}' && last !== '{') || (ch === ']' && last !== '[')) return null;
      if (stack.length === 0) return content.slice(start, i + 1);
    }
  }

  return null;
}

function extractSqlFromModelResponse(content: string): string {
  const candidates = [
    content.trim(),
    stripCodeFence(content),
  ];

  const balanced = extractBalancedJson(content);
  if (balanced) candidates.unshift(balanced);

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (typeof parsed?.sql === 'string') return parsed.sql;
    } catch {
      // Try the next extraction candidate.
    }
  }

  const sqlFence = content.match(/```sql\s*([\s\S]*?)\s*```/i);
  if (sqlFence?.[1]) return sqlFence[1].trim();

  const raw = stripCodeFence(content);
  if (/^select\s/i.test(raw)) return raw;

  throw new Error('SQL_NOT_FOUND');
}

function buildSqlPrompt(repairReason?: string): string {
  const { today, year, month, isoDate } = currentDateText();
  const repairText = repairReason
    ? `\nDie vorherige Abfrage wurde vom Server abgelehnt: ${repairReason}\nErzeuge jetzt eine korrigierte sichere Abfrage.`
    : '';

  return `Du bist ein SQL-Planer fuer den expenze-Finanzchat.

Heute ist ${today}. Nutze fuer relative Zeitraeume dieses Referenzdatum: ${isoDate}. Aktuelles Jahr: ${year}. Aktueller Monat: ${month}.

Erzeuge genau eine SQLite-SELECT-Abfrage als JSON:
{"sql":"SELECT ..."}

Erlaubte Datenquelle:
finance_transactions

Erlaubte Spalten:
- bu_date: Buchungsdatum als ISO-Datum YYYY-MM-DD
- value_date: Wertstellungsdatum als ISO-Datum YYYY-MM-DD
- amount: positiver Betrag
- direction: "debit" fuer Ausgaben oder "credit" fuer Einnahmen
- category: Kategorie
- description: Buchungstext
- counterparty: Empfaenger oder Absender
- type: Buchungstyp
- currency: Waehrung
- account_name: Anzeigename des Kontos
- bank_name: Bankname
- account_type: Kontoart
- group_name: Kontogruppe

Regeln:
- Antworte NUR mit JSON, ohne Markdown.
- Verwende ausschliesslich SELECT ... FROM finance_transactions.
- Verwende keine JOINs, keine Subqueries auf andere Tabellen, keine Schreiboperationen.
- Verwende lower(...) LIKE fuer unscharfe Textsuchen.
- Nutze direction='debit' fuer Fragen nach Ausgaben, Kosten, Rechnungen, Bestellungen oder Abbuchungen.
- Nutze GROUP BY und SUM(amount), wenn nach Summen, Kategorien, Versicherungen, Haendlern oder Zeitraeumen gefragt wird.
- Gib bei Detailfragen relevante Spalten wie bu_date, counterparty, description, category, amount, account_name, bank_name zurueck.
- Begrenze Detailabfragen mit LIMIT, maximal ${CHAT_SQL_MAX_LIMIT}.

Beispiele:
{"sql":"SELECT SUM(amount) AS total, COUNT(*) AS count FROM finance_transactions WHERE direction='debit' AND bu_date >= date('${isoDate}', '-2 months') AND (lower(counterparty) LIKE '%amazon%' OR lower(description) LIKE '%amazon%')"}
{"sql":"SELECT counterparty, category, SUM(amount) AS total, COUNT(*) AS count FROM finance_transactions WHERE direction='debit' AND (lower(category) LIKE '%versicherung%' OR lower(counterparty) LIKE '%versicherung%' OR lower(description) LIKE '%versicherung%') GROUP BY counterparty, category ORDER BY total DESC LIMIT 100"}
{"sql":"SELECT bu_date, counterparty, description, category, amount, account_name, bank_name FROM finance_transactions WHERE direction='debit' AND (lower(counterparty) LIKE '%telekom%' OR lower(counterparty) LIKE '%vodafone%' OR lower(counterparty) LIKE '%telefonica%' OR lower(description) LIKE '%handy%' OR lower(description) LIKE '%mobilfunk%') ORDER BY bu_date DESC LIMIT 100"}
${repairText}`;
}

function formatRowsForPrompt(result: SandboxQueryResult): string {
  return JSON.stringify({
    rowCount: result.rowCount,
    maxRows: result.maxRows,
    rows: result.rows,
  });
}

function buildAnswerPrompt(question: string, result: SandboxQueryResult): string {
  const { today, isoDate } = currentDateText();

  return `Du bist der Finanzassistent von expenze, einer persoenlichen Finanz-App.

Heute ist ${today}. Referenzdatum fuer relative Zeitraeume: ${isoDate}.

Nutzerfrage:
${question}

Serverseitig ausgefuehrte, read-only gepruefte Abfrage:
${result.sql}

Abfrageergebnis als JSON:
${formatRowsForPrompt(result)}

Regeln:
- Antworte IMMER auf Deutsch.
- Verwende deutsches Zahlenformat (1.234,56 EUR) und deutsches Datumsformat (DD.MM.YYYY).
- Beantworte die Frage ausschliesslich anhand des JSON-Ergebnisses.
- Gib keine Finanzberatung oder Anlageempfehlungen.
- Erfinde keine Buchungen, Konten, IBANs, Kontonummern oder Details.
- Wenn die Daten nicht reichen, sage konkret, was fehlt.
- Runde Betraege auf 2 Dezimalstellen.
- Aendere keine Kategorien und schlage keine Schreiboperation als erledigt vor.
- Bei Detaildaten: nutze eine kompakte Tabelle, wenn es lesbarer ist.
- Erwaehne SQL nur, wenn es hilft, eine Unsicherheit oder Einschraenkung zu erklaeren.`;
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

async function callLocalChatCompletion(
  messages: ChatCompletionMessage[],
  signal: AbortSignal,
  temperature = 0.2,
  thinkingEnabled = false,
): Promise<string> {
  const config = getLocalAiConfig();
  if (!config) {
    throw new Error('LOCAL_AI_CONFIG_MISSING');
  }

  const body: any = {
    model: config.model,
    messages,
    temperature,
    stream: false,
    chat_template_kwargs: {
      enable_thinking: thinkingEnabled,
      preserve_thinking: false,
    },
  };

  const response = await fetch(`${config.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${config.apiKey}`,
    },
    signal,
    body: JSON.stringify(body),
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

async function planAndRunSql(messages: any[], userId: string, signal: AbortSignal, thinkingEnabled: boolean): Promise<SandboxQueryResult> {
  let repairReason: string | undefined;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const sqlPlanMessages = toChatMessages(messages, buildSqlPrompt(repairReason));
    const sqlPlanResponse = await callLocalChatCompletion(sqlPlanMessages, signal, 0, thinkingEnabled);
    const sql = extractSqlFromModelResponse(sqlPlanResponse);

    try {
      return await executeSandboxSql(userId, sql, CHAT_SQL_MAX_LIMIT);
    } catch (err: any) {
      repairReason = err?.message || 'Die Abfrage ist nicht erlaubt.';
    }
  }

  throw new Error('SAFE_SQL_FAILED');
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
  const thinkingEnabled = req.body?.data?.thinkingEnabled === true || req.body?.thinkingEnabled === true;

  const abortController = new AbortController();
  req.on('close', () => abortController.abort());

  try {
    const question = latestUserQuestion(messages);
    const queryResult = await planAndRunSql(messages, userId, abortController.signal, thinkingEnabled);
    const answerMessages: ChatCompletionMessage[] = [
      { role: 'system', content: buildAnswerPrompt(question, queryResult) },
    ];
    const assistantResponse = await callLocalChatCompletion(answerMessages, abortController.signal, 0.2, thinkingEnabled);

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
