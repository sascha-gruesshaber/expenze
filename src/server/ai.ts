import { BUILTIN_TEMPLATES } from './parsers/builtinTemplates.js';
import { getLocalAiConfig } from './localAiConfig.js';
import type { BankTemplateConfig } from './parsers/types.js';

interface SuggestContext {
  counterparty: string;
  description: string;
  category: string;
  sampleDescriptions: string[];
}

interface SuggestResult {
  pattern: string;
  match_type: 'regex' | 'keyword';
  match_field: string;
  explanation: string;
}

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
}

const LOCAL_AI_CONFIG_ERROR = 'Lokale KI-Konfiguration fehlt. Bitte AI_BASE_URL, AI_API_KEY und AI_MODEL serverseitig konfigurieren.';

export interface BatchCategorizationOptions {
  disableThinking?: boolean;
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
    };
    matchedResults++;
  }

  if (matchedResults === 0) {
    throw new Error('KI-Antwort konnte keiner Empfängergruppe zugeordnet werden.');
  }

  return results;
}

// ── AI Template Generation ──────────────────────────────────────────

function buildTemplatePrompt(csvSample: string): string {
  const c24Config = JSON.stringify(BUILTIN_TEMPLATES[0].config, null, 2);
  const vbConfig = JSON.stringify(BUILTIN_TEMPLATES[1].config, null, 2);

  return `Du bist ein Experte für CSV-Bankdaten. Analysiere die folgende CSV-Datei und erzeuge eine BankTemplateConfig als JSON.

## TypeScript-Interface (Schema-Referenz)

interface ColumnMapping {
  column: string;           // exakter Header-Spaltenname
  fallbackIndex?: number;   // optionaler Index falls Header-Encoding kaputt
  defaultValue?: string;    // Standardwert falls Spalte nicht existiert
  joinColumns?: string[];   // mehrere Spalten zusammenführen
  joinSeparator?: string;   // Trennzeichen beim Zusammenführen
}

interface FallbackRule {
  field: string;
  when: 'empty';
  copyFrom: string;
}

interface BankTemplateConfig {
  detection: { headerStartsWith: string };  // Anfang der Header-Zeile zur Erkennung
  csv: { delimiter: 'auto' | ';' | ','; minColumnsPerRow: number };
  columns: {
    account_number?: ColumnMapping;
    iban?: ColumnMapping;
    bank_name?: ColumnMapping;
    bu_date: ColumnMapping;       // PFLICHT: Buchungsdatum
    value_date?: ColumnMapping;
    type?: ColumnMapping;
    counterparty: ColumnMapping;  // PFLICHT: Zahlungsempfänger/-auftraggeber
    counterparty_iban?: ColumnMapping;
    counterparty_bic?: ColumnMapping;
    purpose?: ColumnMapping;
    amount: ColumnMapping;        // PFLICHT: Betrag
    currency?: ColumnMapping;
    balance_after?: ColumnMapping;
    creditor_id?: ColumnMapping;
    mandate_reference?: ColumnMapping;
    original_category?: ColumnMapping;
  };
  descriptionTemplate: string;   // z.B. '{type} {purpose}'
  hashFields: string[];          // Felder für Deduplizierung
  typeMap?: Record<string, string>;
  fallbacks?: FallbackRule[];
}

## Beispiel 1: C24 Bank
${c24Config}

## Beispiel 2: Volksbank
${vbConfig}

## Regeln
- Verwende die EXAKTEN Spaltennamen aus dem CSV-Header für "column"
- detection.headerStartsWith: die ersten Zeichen der Header-Zeile (erstes Feld reicht)
- Erkenne das Trennzeichen (Semikolon, Komma, oder auto)
- bu_date, counterparty und amount sind PFLICHT
- hashFields: mindestens bu_date, amount, direction, counterparty
- descriptionTemplate: sinnvolle Kombination aus verfügbaren Feldern
- Falls eine Spalte für Empfänger leer sein könnte, füge eine fallback-Regel hinzu
- Antworte NUR mit dem JSON-Objekt, kein Markdown, keine Erklärung

## CSV-Daten (Header + Beispielzeilen)
${csvSample}`;
}

export async function generateTemplateConfig(csvSample: string, _userId?: string): Promise<BankTemplateConfig> {
  const prompt = buildTemplatePrompt(csvSample);
  const parsed = await callWithRetry(prompt);

  // Validate required fields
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

  // Ensure csv defaults
  if (!parsed.csv) {
    parsed.csv = { delimiter: 'auto', minColumnsPerRow: 5 };
  }
  if (!parsed.descriptionTemplate) {
    parsed.descriptionTemplate = '{type} {purpose}';
  }

  return parsed as BankTemplateConfig;
}

export async function suggestCategoryPattern(context: SuggestContext, _userId?: string): Promise<SuggestResult> {
  const prompt = `Du bist ein Experte für Banktransaktions-Kategorisierung. Analysiere diese Transaktion und schlage ein Muster vor, das ähnliche Transaktionen automatisch der Kategorie "${context.category}" zuordnet.

Transaktion:
- Empfänger: ${context.counterparty}
- Beschreibung: ${context.description}

Ähnliche Transaktionen:
${context.sampleDescriptions.map(s => `- ${s}`).join('\n')}

Antworte NUR mit einem JSON-Objekt (keine Markdown-Formatierung):
{
  "pattern": "das regex-muster oder stichwort",
  "match_type": "regex" oder "keyword",
  "match_field": "description" oder "counterparty" oder "both",
  "explanation": "kurze deutsche Erklärung warum dieses Muster gewählt wurde"
}

Bevorzuge einfache, robuste Muster. Verwende "keyword" wenn ein einfaches Stichwort ausreicht. Verwende "regex" nur wenn mehrere Varianten abgedeckt werden müssen.`;

  const parsed = await callWithRetry(prompt);
  return {
    pattern: parsed.pattern || context.counterparty,
    match_type: parsed.match_type === 'keyword' ? 'keyword' : 'regex',
    match_field: ['description', 'counterparty', 'both'].includes(parsed.match_field) ? parsed.match_field : 'description',
    explanation: parsed.explanation || '',
  };
}
