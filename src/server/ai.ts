import { getLocalAiConfig } from './localAiConfig.js';
import type { BankTemplateConfig } from './parsers/types.js';
import { parseCSVRows } from './parsers/csvUtils.js';

interface SuggestContext {
  counterparty: string;
  description: string;
  category: string;
  sampleDescriptions: string[];
  amount?: number | null;
  direction?: string | null;
  type?: string | null;
  purpose?: string | null;
  originalCategory?: string | null;
}

interface SuggestResult {
  pattern: string;
  match_type: 'regex' | 'keyword';
  match_field: string;
  explanation: string;
}

const RULE_PATTERN_MAX_LENGTH = 120;

// ── Batch AI Categorization ─────────────────────────────────────────

export interface CounterpartyGroup {
  counterparty: string;
  transaction_ids: number[];
  sample_descriptions: string[];
  sample_amounts: number[];
  sample_types?: string[];
  sample_purposes?: string[];
  sample_original_categories?: string[];
  sample_transactions?: unknown[];
  total_abs_amount?: number;
  max_abs_amount?: number;
  avg_abs_amount?: number;
  direction: string;
  count: number;
}

export interface BatchSuggestion {
  counterparty: string;
  transaction_ids: number[];
  suggested_category: string;
  is_new_category: boolean;
  confidence: 'high' | 'medium' | 'low';
  confidence_score: number;
  count: number;
  total_abs_amount?: number;
  max_abs_amount?: number;
  avg_abs_amount?: number;
}

const LOCAL_AI_CONFIG_ERROR = 'Lokale KI-Konfiguration fehlt. Bitte AI_BASE_URL, AI_API_KEY und AI_MODEL serverseitig konfigurieren.';

export interface BatchCategorizationOptions {
  disableThinking?: boolean;
}

export interface CsvImportAnalysisResult {
  config: BankTemplateConfig;
  bankName: string;
  templateName: string;
  templateId: string;
  mappingRationales: Record<string, string>;
}

export const DEFAULT_BATCH_CATEGORIZATION_PROMPT = `Du bist ein Experte für Banktransaktions-Kategorisierung.

Vorhandene Kategorien (bevorzuge diese wenn passend):
{{categories}}

Hier sind {{group_count}} Empfängergruppen. Kategorisiere jede einzeln:

{{groups_json}}

Antworte NUR mit JSON:
{"results": [{"index": 0, "category": "...", "confidence_score": 0}, ...]}

Regeln:
- Wähle pro Gruppe die beste passende Kategorie.
- Verwende bevorzugt eine vorhandene Kategorie.
- Verwende "Sonstiges" nur als absolute Ausnahme, wenn keine andere Kategorie auch nur ungefähr passt.
- "confidence_score" ist eine ganze Zahl von 0 bis 100.
- 90-100 = eindeutige Kategorie, 60-89 = wahrscheinlich, 1-59 = unsicher aber beste Kategorie, 0 = wirklich nicht kategorisierbar.
- Antworte mit einem Ergebnis pro Gruppe, sortiert nach index.`;

function requireLocalAiConfig() {
  const config = getLocalAiConfig();
  if (!config) {
    throw new Error(LOCAL_AI_CONFIG_ERROR);
  }
  return config;
}

async function callWithRetry(
  prompt: string,
  temperature = 0.3,
  retries = 3,
  options?: BatchCategorizationOptions,
): Promise<any> {
  const config = requireLocalAiConfig();

  for (let attempt = 0; attempt < retries; attempt++) {
    const body: any = {
      model: config.model,
      messages: [{ role: 'user', content: prompt }],
      temperature,
    };

    if (options?.disableThinking) {
      body.chat_template_kwargs = {
        enable_thinking: false,
        preserve_thinking: false,
      };
    }

    const res = await fetch(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify(body),
    });

    if (res.status === 429 && attempt < retries - 1) {
      const delay = Math.pow(2, attempt) * 1000;
      await new Promise(r => setTimeout(r, delay));
      continue;
    }

    if (!res.ok) {
      throw new Error(`Lokale KI-Anfrage fehlgeschlagen: ${res.status}`);
    }

    const data: any = await res.json();
    const content = data.choices?.[0]?.message?.content || '';
    if (!content) {
      console.error('[AI] Empty response from local AI model.');
      throw new Error('AI returned empty response');
    }
    return parseAiJson(content);
  }
  throw new Error('Max retries exceeded');
}

function parseAiJson(content: string): any {
  const candidates = [
    content.trim(),
    content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim(),
  ];

  const fenced = content.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenced?.[1]) candidates.push(fenced[1].trim());

  const balanced = extractBalancedJson(content);
  if (balanced) candidates.push(balanced);

  for (const candidate of [...new Set(candidates)].filter(Boolean)) {
    try {
      return JSON.parse(candidate);
    } catch {
      // Try the next safe extraction candidate.
    }
  }

  console.error('[AI] Local AI response did not contain parseable JSON.');
  throw new Error('KI-Antwort konnte nicht als JSON gelesen werden.');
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

// ── Plain text AI call (for PDF conversion etc.) ────────────────────

export async function callAiForText(prompt: string, _userId?: string): Promise<string> {
  const config = requireLocalAiConfig();

  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.1,
      }),
    });

    if (res.status === 429 && attempt < 2) {
      const delay = Math.pow(2, attempt) * 1000;
      await new Promise(r => setTimeout(r, delay));
      continue;
    }

    if (!res.ok) {
      throw new Error(`KI-Analyse fehlgeschlagen: ${res.status}`);
    }

    const data: any = await res.json();
    const content = data.choices?.[0]?.message?.content || '';
    if (!content) {
      throw new Error('KI-Analyse fehlgeschlagen: Leere Antwort vom Modell.');
    }
    return content;
  }
  throw new Error('KI-Analyse fehlgeschlagen: Maximale Wiederholungen überschritten.');
}

function renderBatchPromptTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => values[key] ?? match);
}

function buildMultiGroupPrompt(groups: CounterpartyGroup[], existingCategories: string[], promptTemplate?: string): string {
  const groupEntries = groups.map((g, i) => {
    const direction = g.direction === 'credit' ? 'Einnahme' : 'Ausgabe';
    const label = (!g.counterparty || g.counterparty.trim() === '')
      ? g.sample_descriptions[0]?.substring(0, 60) || 'unbekannt'
      : g.counterparty;
    const samples = g.sample_descriptions.slice(0, 5).map((description, sampleIndex) => ({
      description,
      type: g.sample_types?.[sampleIndex] || '',
      purpose: g.sample_purposes?.[sampleIndex] || '',
      original_category: g.sample_original_categories?.[sampleIndex] || '',
      amount: g.sample_amounts[sampleIndex] !== undefined ? g.sample_amounts[sampleIndex].toFixed(2) + ' €' : '',
    }));
    return {
      index: i,
      name: label,
      direction,
      samples,
    };
  });

  return renderBatchPromptTemplate(promptTemplate?.trim() || DEFAULT_BATCH_CATEGORIZATION_PROMPT, {
    categories: existingCategories.join(', '),
    group_count: String(groups.length),
    groups_json: JSON.stringify(groupEntries, null, 1),
  });
}

function makeFallback(group: CounterpartyGroup): BatchSuggestion {
  return {
    counterparty: group.counterparty,
    transaction_ids: group.transaction_ids,
    suggested_category: 'Sonstiges',
    is_new_category: false,
    confidence: 'low',
    confidence_score: 0,
    count: group.count,
    total_abs_amount: group.total_abs_amount || 0,
    max_abs_amount: group.max_abs_amount || 0,
    avg_abs_amount: group.avg_abs_amount || 0,
  };
}

function normalizeConfidence(value: unknown): 'high' | 'medium' | 'low' {
  const raw = String(value || '').trim().toLowerCase();
  if (['high', 'hoch', 'sicher', 'eindeutig', 'true'].includes(raw)) return 'high';
  if (['medium', 'mittel', 'wahrscheinlich', 'ok', 'likely'].includes(raw)) return 'medium';
  if (['low', 'niedrig', 'unsicher', 'unklar', 'false'].includes(raw)) return 'low';
  return 'medium';
}

function normalizeSuggestedCategory(value: unknown, existingCategories: string[]): string {
  const raw = String(value || '').trim().replace(/^["']|["']$/g, '');
  if (!raw) return 'Sonstiges';
  if (/^einzahlung(en)?$/i.test(raw)) {
    return existingCategories.includes('Nebeneinkünfte') ? 'Nebeneinkünfte' : raw;
  }
  const exact = existingCategories.find(c => c === raw);
  if (exact) return exact;
  const caseInsensitive = existingCategories.find(c => c.toLowerCase() === raw.toLowerCase());
  return caseInsensitive || raw;
}

function normalizeConfidenceScore(result: any): number {
  const rawScore = result?.confidence_score ?? result?.score ?? result?.confidenceScore;
  const numeric = typeof rawScore === 'number' ? rawScore : Number(String(rawScore ?? '').replace(',', '.'));
  if (Number.isFinite(numeric)) {
    return Math.max(0, Math.min(100, Math.round(numeric)));
  }

  const confidence = normalizeConfidence(result?.confidence);
  if (confidence === 'high') return 90;
  if (confidence === 'medium') return 70;
  return 35;
}

function confidenceFromScore(score: number): 'high' | 'medium' | 'low' {
  if (score >= 90) return 'high';
  if (score >= 60) return 'medium';
  return 'low';
}

export async function categorizeGroups(
  groups: CounterpartyGroup[],
  existingCategories: string[],
  _userId?: string,
  promptTemplate?: string,
  options?: BatchCategorizationOptions,
): Promise<BatchSuggestion[]> {
  requireLocalAiConfig();

  const prompt = buildMultiGroupPrompt(groups, existingCategories, promptTemplate);
  const parsed = await callWithRetry(prompt, 0.3, 3, options);

  const results: BatchSuggestion[] = groups.map(g => makeFallback(g));
  const aiResults = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed.results)
      ? parsed.results
      : Array.isArray(parsed.categories)
        ? parsed.categories
        : [];

  if (aiResults.length === 0) {
    throw new Error('KI-Antwort enthält keine Ergebnisliste.');
  }

  let matchedResults = 0;
  for (const r of aiResults) {
    const idx = typeof r.index === 'number' ? r.index : Number(r.index);
    if (!Number.isInteger(idx) || idx < 0 || idx >= groups.length) continue;
    const group = groups[idx];
    const confidenceScore = normalizeConfidenceScore(r);
    const confidence = confidenceFromScore(confidenceScore);
    const suggestedCategory = normalizeSuggestedCategory(
      r.category ?? r.suggested_category ?? r.suggestedCategory ?? r.category_name,
      existingCategories,
    );
    results[idx] = {
      counterparty: group.counterparty,
      transaction_ids: group.transaction_ids,
      suggested_category: suggestedCategory,
      is_new_category: !existingCategories.includes(suggestedCategory),
      confidence,
      confidence_score: confidenceScore,
      count: group.count,
      total_abs_amount: group.total_abs_amount || 0,
      max_abs_amount: group.max_abs_amount || 0,
      avg_abs_amount: group.avg_abs_amount || 0,
    };
    matchedResults++;
  }

  if (matchedResults === 0) {
    throw new Error('KI-Antwort konnte keiner Empfängergruppe zugeordnet werden.');
  }

  return results;
}

// ── AI Template Generation ──────────────────────────────────────────

function normalizeTemplateId(value: string): string {
  const id = value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '').slice(0, 60);
  return id ? `ai-${id}` : `ai-csv-${Date.now()}`;
}

function validateTemplateConfig(parsed: any): BankTemplateConfig {
  if (!parsed.detection?.headerStartsWith) {
    throw new Error('KI-Antwort fehlt: detection.headerStartsWith');
  }
  if (!parsed.columns?.bu_date) {
    throw new Error('KI-Antwort fehlt: columns.bu_date');
  }
  if (!parsed.columns?.counterparty) {
    throw new Error('KI-Antwort fehlt: columns.counterparty');
  }
  if (!parsed.columns?.amount) {
    throw new Error('KI-Antwort fehlt: columns.amount');
  }
  if (!Array.isArray(parsed.hashFields) || parsed.hashFields.length === 0) {
    throw new Error('KI-Antwort fehlt: hashFields (Array)');
  }

  if (!parsed.csv) {
    parsed.csv = { delimiter: 'auto', minColumnsPerRow: 5 };
  }
  if (!parsed.descriptionTemplate) {
    parsed.descriptionTemplate = '{type} {purpose}';
  }

  return parsed as BankTemplateConfig;
}

export async function generateTemplateConfig(csvSample: string, _userId?: string): Promise<BankTemplateConfig> {
  const analysis = await analyzeCsvImportTemplate(csvSample, undefined);
  return analysis.config;
}

interface CsvHeaderAnalysis {
  headerLine: string;
  delimiter: ';' | ',';
  headers: string[];
  sampleRows: string[][];
}

const AI_MAPPING_FIELDS = [
  'bu_date',
  'value_date',
  'counterparty',
  'purpose',
  'amount',
  'currency',
  'type',
  'iban',
  'account_number',
  'bank_name',
  'counterparty_iban',
  'counterparty_bic',
  'balance_after',
  'creditor_id',
  'mandate_reference',
  'original_category',
];

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function parseCsvPhysicalLine(line: string, delimiter: ';' | ','): string[] {
  return parseCSVRows(line, delimiter)[0]?.map(cell => cell.trim()) || [];
}

function looksLikeDate(value: string): boolean {
  return /^\s*\d{1,2}\.\d{1,2}\.(\d{2}|\d{4})\s*$/.test(value) || /^\s*\d{4}-\d{2}-\d{2}\s*$/.test(value);
}

function looksLikeAmount(value: string): boolean {
  return /^\s*[+-]?\d{1,3}(\.\d{3})*(,\d{2})\s*(EUR|€)?\s*$/i.test(value)
    || /^\s*[+-]?\d+([,.]\d{2})\s*(EUR|€)?\s*$/i.test(value);
}

function scoreHeaderCandidate(cells: string[], followingRows: string[][]): number {
  const normalized = cells.map(normalizeText);
  let score = cells.length * 2;
  const joined = normalized.join(' ');

  if (/(datum|date|buchungstag|belegdatum|wertstellung|valuta)/.test(joined)) score += 12;
  if (/(betrag|amount|umsatz|wert)/.test(joined)) score += 12;
  if (/(empfanger|auftraggeber|partner|name|beschreibung|text|verwendungszweck|purpose)/.test(joined)) score += 10;
  if (/(iban|konto|bic|waehrung|wahrung|currency|saldo|status|typ|type)/.test(joined)) score += 4;

  for (const row of followingRows.slice(0, 3)) {
    if (row.length >= Math.max(3, cells.length - 1)) score += 3;
    if (row.some(looksLikeDate)) score += 5;
    if (row.some(looksLikeAmount)) score += 5;
  }

  if (cells.length < 3) score -= 20;
  if (cells.every(cell => cell === '' || looksLikeDate(cell) || looksLikeAmount(cell))) score -= 20;
  return score;
}

function analyzeCsvHeader(csvSample: string): CsvHeaderAnalysis {
  const lines = csvSample.split(/\r?\n/).filter(line => line.trim());
  let best: (CsvHeaderAnalysis & { score: number }) | null = null;

  for (const delimiter of [';' as const, ',' as const]) {
    const parsedLines = lines.map(line => parseCsvPhysicalLine(line, delimiter));
    for (let i = 0; i < parsedLines.length; i++) {
      const cells = parsedLines[i].map(cell => cell.trim()).filter((_, idx, arr) => idx < arr.length);
      const followingRows = parsedLines.slice(i + 1).filter(row => row.length > 1);
      const score = scoreHeaderCandidate(cells, followingRows);
      if (!best || score > best.score) {
        best = {
          headerLine: lines[i].trim().replace(/^\uFEFF/, ''),
          delimiter,
          headers: cells,
          sampleRows: followingRows.slice(0, 3),
          score,
        };
      }
    }
  }

  if (!best || best.headers.length < 3) {
    throw new Error('CSV-Header konnte in den ersten 10 Zeilen nicht zuverlässig erkannt werden.');
  }

  return {
    headerLine: best.headerLine,
    delimiter: best.delimiter,
    headers: best.headers,
    sampleRows: best.sampleRows,
  };
}

function buildCsvImportAnalysisPrompt(headerAnalysis: CsvHeaderAnalysis, additionalContext?: string): string {
  const context = additionalContext?.trim()
    ? `\n## Zusätzlicher Nutzer-Kontext\n${additionalContext.trim()}\n`
    : '';
  const payload = {
    delimiter: headerAnalysis.delimiter,
    headerLine: headerAnalysis.headerLine,
    validHeaders: headerAnalysis.headers,
    sampleRows: headerAnalysis.sampleRows,
  };

  return `Du bist ein strikter CSV-Bankimport-Mapping-Assistent.

Du bekommst bereits vom Server erkannte CSV-Struktur. Deine Aufgabe ist NUR, Felder aus "validHeaders" auszuwählen.

Harte Regeln:
- Antworte ausschließlich mit einem JSON-Objekt.
- Kein Markdown, kein Fließtext, keine Kommentare.
- Jeder Wert in "fields" muss entweder exakt einer Zeichenkette aus "validHeaders" entsprechen oder null sein.
- Erfinde niemals Header-Namen.
- Nutze sampleRows nur zur Entscheidung, nicht zur Rückgabe.
- Pflichtfelder: bu_date, counterparty, amount.
- Wenn es ein getrenntes Buchungsdatum und Wertstellungsdatum gibt: bu_date = Buchungsdatum/Belegdatum, value_date = Wertstellung/Valuta.
- amount ist die Spalte mit dem tatsächlichen Umsatzbetrag, nicht Saldo.
- balance_after ist nur Kontostand/Saldo nach Buchung.
- counterparty ist Händler/Empfänger/Auftraggeber/Partner/Name.
- purpose ist Verwendungszweck/Text/Beschreibung, falls vorhanden.

## JSON-Antwortschema
{
  "bankName": "kurzer Bank- oder Kartenname",
  "templateName": "sprechender Template-Name",
  "templateId": "ai-kurzer-technischer-name",
  "fields": {
    "bu_date": "EXAKTER_HEADER_ODER_NULL",
    "value_date": "EXAKTER_HEADER_ODER_NULL",
    "counterparty": "EXAKTER_HEADER_ODER_NULL",
    "purpose": "EXAKTER_HEADER_ODER_NULL",
    "amount": "EXAKTER_HEADER_ODER_NULL",
    "currency": "EXAKTER_HEADER_ODER_NULL",
    "type": "EXAKTER_HEADER_ODER_NULL",
    "iban": "EXAKTER_HEADER_ODER_NULL",
    "account_number": "EXAKTER_HEADER_ODER_NULL",
    "bank_name": "EXAKTER_HEADER_ODER_NULL",
    "counterparty_iban": "EXAKTER_HEADER_ODER_NULL",
    "counterparty_bic": "EXAKTER_HEADER_ODER_NULL",
    "balance_after": "EXAKTER_HEADER_ODER_NULL"
  },
  "mappingRationales": {
    "bu_date": "kurze Begründung",
    "counterparty": "kurze Begründung",
    "amount": "kurze Begründung"
  }
}
${context}
## Erkannte CSV-Struktur
${JSON.stringify(payload, null, 2)}`;
}

function normalizeMappingRationales(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result: Record<string, string> = {};
  for (const [key, explanation] of Object.entries(value as Record<string, unknown>)) {
    const trimmed = String(explanation || '').trim();
    if (trimmed) result[key] = trimmed.slice(0, 500);
  }
  return result;
}

function resolveHeader(value: unknown, validHeaders: string[]): string | null {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  const exact = validHeaders.find(header => header === raw);
  if (exact) return exact;
  const normalized = normalizeText(raw);
  return validHeaders.find(header => normalizeText(header) === normalized) || null;
}

function findHeaderByPatterns(validHeaders: string[], include: RegExp[], exclude: RegExp[] = []): string | null {
  return validHeaders.find(header => {
    const normalized = normalizeText(header);
    return include.some(pattern => pattern.test(normalized)) && !exclude.some(pattern => pattern.test(normalized));
  }) || null;
}

function normalizeAiFields(parsed: any, validHeaders: string[]): Record<string, string> {
  const rawFields = parsed.fields || parsed.mapping || parsed.columns || {};
  const fields: Record<string, string> = {};

  for (const field of AI_MAPPING_FIELDS) {
    const raw = rawFields[field]?.column ?? rawFields[field];
    const header = resolveHeader(raw, validHeaders);
    if (header) fields[field] = header;
  }

  fields.bu_date ||= findHeaderByPatterns(validHeaders, [/buchungstag|belegdatum|datum|date/], [/valuta|wertstellung/]) || '';
  fields.value_date ||= findHeaderByPatterns(validHeaders, [/valuta|wertstellung|value date/]) || '';
  fields.amount ||= findHeaderByPatterns(validHeaders, [/betrag|amount|umsatz/], [/saldo|kontostand|balance/]) || '';
  fields.balance_after ||= findHeaderByPatterns(validHeaders, [/saldo|kontostand|balance/]) || '';
  fields.counterparty ||= findHeaderByPatterns(validHeaders, [/empfanger|auftraggeber|zahlungspflichtiger|partner|haendler|handler|merchant|name|beschreibung/]) || '';
  fields.purpose ||= findHeaderByPatterns(validHeaders, [/verwendungszweck|purpose|text|beschreibung|details|referenz/]) || '';
  fields.currency ||= findHeaderByPatterns(validHeaders, [/waehrung|wahrung|currency/]) || '';
  fields.type ||= findHeaderByPatterns(validHeaders, [/buchungstext|umsatztyp|typ|type|art|status/]) || '';
  fields.iban ||= findHeaderByPatterns(validHeaders, [/iban/], [/gegen|zahlung|beteiligter|empfanger|auftraggeber/]) || '';
  fields.counterparty_iban ||= findHeaderByPatterns(validHeaders, [/iban.*(gegen|zahlung|beteiligter|empfanger|auftraggeber)|(gegen|zahlung|beteiligter|empfanger|auftraggeber).*iban/]) || '';
  fields.counterparty_bic ||= findHeaderByPatterns(validHeaders, [/bic.*(gegen|zahlung|beteiligter|empfanger|auftraggeber|swift)|(gegen|zahlung|beteiligter|empfanger|auftraggeber|swift).*bic/]) || '';
  fields.bank_name ||= findHeaderByPatterns(validHeaders, [/bankname|bank/]) || '';
  fields.account_number ||= findHeaderByPatterns(validHeaders, [/auftragskonto|kontonummer|konto/], [/gegen|zahlung|beteiligter|empfanger|auftraggeber/]) || '';

  for (const key of Object.keys(fields)) {
    if (!fields[key]) delete fields[key];
  }
  return fields;
}

function buildConfigFromFields(headerAnalysis: CsvHeaderAnalysis, fields: Record<string, string>): BankTemplateConfig {
  const columns: any = {};
  for (const field of AI_MAPPING_FIELDS) {
    if (fields[field]) columns[field] = { column: fields[field] };
  }
  if (!columns.currency) columns.currency = { defaultValue: 'EUR' };

  const descriptionParts = ['type', 'counterparty', 'purpose']
    .filter(field => columns[field])
    .map(field => `{${field}}`);
  const descriptionTemplate = descriptionParts.length > 0 ? descriptionParts.join(' ') : '{counterparty}';

  return validateTemplateConfig({
    detection: { headerStartsWith: headerAnalysis.headerLine },
    csv: { delimiter: headerAnalysis.delimiter, minColumnsPerRow: Math.max(3, headerAnalysis.headers.length) },
    columns,
    descriptionTemplate,
    hashFields: ['bu_date', 'amount', 'direction', 'counterparty', ...(columns.purpose ? ['purpose'] : [])],
  });
}

export async function analyzeCsvImportTemplate(
  csvSample: string,
  additionalContext: string | undefined,
  _userId?: string,
  options?: BatchCategorizationOptions,
): Promise<CsvImportAnalysisResult> {
  const headerAnalysis = analyzeCsvHeader(csvSample);
  const prompt = buildCsvImportAnalysisPrompt(headerAnalysis, additionalContext);
  const parsed = await callWithRetry(prompt, 0.1, 3, options);
  const fields = normalizeAiFields(parsed, headerAnalysis.headers);
  const config = buildConfigFromFields(headerAnalysis, fields);
  const bankName = String(parsed.bankName || parsed.bank_name || 'KI-Erkennung').trim() || 'KI-Erkennung';
  const templateName = String(parsed.templateName || parsed.template_name || `${bankName} (KI)`).trim() || `${bankName} (KI)`;
  const rawTemplateId = String(parsed.templateId || parsed.template_id || templateName).trim();

  return {
    config,
    bankName,
    templateName,
    templateId: rawTemplateId.startsWith('ai-') ? normalizeTemplateId(rawTemplateId.slice(3)) : normalizeTemplateId(rawTemplateId),
    mappingRationales: normalizeMappingRationales(parsed.mappingRationales || parsed.mapping_rationales),
  };
}

function normalizeRulePattern(value: unknown, fallback: string): string {
  const raw = String(value || fallback || '').replace(/\s+/g, ' ').trim();
  const normalized = raw || fallback || 'Sonstiges';
  return normalized.slice(0, RULE_PATTERN_MAX_LENGTH);
}

function normalizeRuleMatchType(value: unknown, pattern: string): 'regex' | 'keyword' {
  if (value !== 'regex') return 'keyword';
  try {
    new RegExp(pattern);
    return 'regex';
  } catch {
    return 'keyword';
  }
}

function isValidRegexPattern(pattern: string): boolean {
  try {
    new RegExp(pattern);
    return true;
  } catch {
    return false;
  }
}

function normalizeRuleMatchField(value: unknown): 'description' | 'counterparty' | 'both' {
  return ['description', 'counterparty', 'both'].includes(String(value))
    ? String(value) as 'description' | 'counterparty' | 'both'
    : 'counterparty';
}

function buildRuleSuggestionFallback(context: SuggestContext): string {
  const counterparty = context.counterparty.trim();
  if (counterparty.length >= 3) return counterparty;

  const descriptionWords = context.description
    .replace(/[^\p{L}\p{N}\s.-]/gu, ' ')
    .split(/\s+/)
    .map(word => word.trim())
    .filter(word => word.length >= 4 && !/^\d+[,.]?\d*$/.test(word));

  return descriptionWords[0] || counterparty || 'Sonstiges';
}

function buildRuleSuggestionPrompt(context: SuggestContext): string {
  const fallback = buildRuleSuggestionFallback(context);
  const target = {
    counterparty: context.counterparty || '',
    description: context.description || '',
    amount: context.amount ?? null,
    direction: context.direction || '',
    type: context.type || '',
    purpose: context.purpose || '',
    original_category: context.originalCategory || '',
    target_category: context.category,
  };
  const samples = context.sampleDescriptions.slice(0, 12);

  return `Du bist ein Experte fuer robuste Regeln zur Banktransaktions-Kategorisierung.

Ziel: Erzeuge genau eine sichere Regel, die aehnliche Transaktionen automatisch der Kategorie "${context.category}" zuordnet.

Zieltransaktion:
${JSON.stringify(target, null, 2)}

Aehnliche Transaktionen (maximal 12, ohne IBAN/Kontonummern):
${JSON.stringify(samples, null, 2)}

Fallback-Stichwort, falls keine bessere Regel moeglich ist:
${fallback}

Antworte NUR mit JSON:
{
  "pattern": "Stichwort oder Regex",
  "match_type": "keyword",
  "match_field": "counterparty",
  "explanation": "kurze deutsche Erklaerung"
}

Regeln:
- Bevorzuge "keyword"; nutze "regex" nur wenn es wirklich mehrere stabile Schreibvarianten abdeckt.
- Bevorzuge match_field="counterparty", wenn der Empfaenger/Absender stabil ist.
- Nutze match_field="description" nur fuer klare Anbieter- oder Vertragsbegriffe im Buchungstext.
- Nutze match_field="both" nur wenn Empfaenger und Beschreibung beide noetig sind.
- Das Muster muss kurz, robust und nicht zu breit sein.
- Verwende keine Betragswerte, Datumswerte, IBANs, Kontonummern oder Dateinamen als Muster.
- Erzeuge keine Regel, die generische Woerter wie "Kartenzahlung", "Lastschrift", "SEPA", "Online", "Payment" allein matched.
- Wenn ein einfacher Anbietername reicht, antworte mit keyword und genau diesem Anbietername.
- Die Erklaerung soll knapp sagen, warum das Muster aehnliche Buchungen trifft.`;
}

export async function suggestCategoryPattern(context: SuggestContext, _userId?: string): Promise<SuggestResult> {
  const prompt = buildRuleSuggestionPrompt(context);
  const fallback = buildRuleSuggestionFallback(context);
  const parsed = await callWithRetry(prompt, 0.1, 3, { disableThinking: true });
  let pattern = normalizeRulePattern(parsed.pattern, fallback);
  let matchTypeSource = parsed.match_type;
  if (parsed.match_type === 'regex' && !isValidRegexPattern(pattern)) {
    pattern = fallback;
    matchTypeSource = 'keyword';
  }
  const matchType = normalizeRuleMatchType(matchTypeSource, pattern);
  const matchField = normalizeRuleMatchField(parsed.match_field);

  return {
    pattern: matchType === 'regex' ? pattern : pattern.replace(/^["']|["']$/g, ''),
    match_type: matchType,
    match_field: matchField,
    explanation: String(parsed.explanation || 'Regel anhand stabiler Anbietermerkmale vorgeschlagen.').trim(),
  };
}
