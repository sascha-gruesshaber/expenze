import { prisma } from './prisma.js';
import { BUILTIN_TEMPLATES } from './parsers/builtinTemplates.js';
import type { BankTemplateConfig } from './parsers/types.js';
import { PROVIDERS, PROVIDER_DEFAULTS, resolveAiConfig, requireAiConfig, isConfigured, aiComplete, extractJson } from './aiProvider.js';
export { ZDR_PROVIDER } from './aiProvider.js';

export const OPENROUTER_BASE = PROVIDERS.openrouter.baseUrl!;
export const DEFAULT_MODEL = PROVIDER_DEFAULTS.openrouter.model!;

export const PRESET_MODELS = [
  { id: 'openai/gpt-6-luna', label: 'GPT-6 Luna' },
  { id: 'google/gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite (schneller)' },
  { id: 'qwen/qwen3.5-flash-02-23', label: 'Qwen 3.5 Flash' },
  { id: 'anthropic/claude-sonnet-4.6', label: 'Claude Sonnet 4.6' },
  { id: 'deepseek/deepseek-v3.2', label: 'DeepSeek V3.2' },
  { id: 'moonshotai/kimi-k2.5', label: 'Kimi K2.5' },
  { id: 'x-ai/grok-4.1-fast', label: 'Grok 4.1 Fast' },
];

// ── KI des Nutzers ────────────────────────────────────────────────────

/** Hat der Nutzer einen nutzbaren KI-Anbieter (eigener Key, Key der Installation oder eigener Server)? */
export async function hasAiForUser(userId: string): Promise<boolean> {
  return isConfigured(await resolveAiConfig(userId));
}

// ── Dynamic model list from OpenRouter ──────────────────────────────

interface OpenRouterModel {
  id: string;
  name: string;
  pricing: { prompt: string; completion: string };
  context_length: number;
  top_provider: { max_completion_tokens: number } | null;
  architecture: { output_modalities: string[] } | null;
}

export interface BrowseModel {
  id: string;
  name: string;
  isFree: boolean;
  promptPrice: number;    // $/M tokens
  completionPrice: number;
  contextLength: number;
  provider: string;       // extracted from id (before "/")
  supportsZdr: boolean;
}

// ── Caches (1 hour TTL, keyed by API key) ────────────────────────────

const CACHE_TTL = 60 * 60 * 1000;

const rawModelsCacheMap = new Map<string, { data: OpenRouterModel[]; ts: number }>();
let zdrModelIdsCache: { data: Set<string>; ts: number } | null = null;

async function fetchRawModels(apiKey: string | null): Promise<OpenRouterModel[]> {
  const cacheKey = apiKey || '__public__';
  const cached = rawModelsCacheMap.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_TTL) {
    return cached.data;
  }

  const headers: Record<string, string> = {};
  let url = `${OPENROUTER_BASE}/models`;
  if (apiKey) {
    url = `${OPENROUTER_BASE}/models/user`;
    headers['Authorization'] = `Bearer ${apiKey}`;
  }

  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error('OpenRouter models API unavailable');
  const { data } = await res.json() as { data: OpenRouterModel[] };

  rawModelsCacheMap.set(cacheKey, { data, ts: Date.now() });
  return data;
}

export async function fetchZdrModelIds(): Promise<Set<string>> {
  if (zdrModelIdsCache && Date.now() - zdrModelIdsCache.ts < CACHE_TTL) {
    return zdrModelIdsCache.data;
  }

  try {
    const res = await fetch(`${OPENROUTER_BASE}/endpoints/zdr`);
    if (!res.ok) throw new Error('ZDR endpoint unavailable');
    const { data } = await res.json() as { data: { model_id: string }[] };
    const ids = new Set(data.map(e => e.model_id));
    zdrModelIdsCache = { data: ids, ts: Date.now() };
    return ids;
  } catch (err) {
    console.warn('[AI] Failed to fetch ZDR model list:', (err as Error).message);
    return new Set();
  }
}

export async function isZdrSupported(model: string): Promise<boolean> {
  const ids = await fetchZdrModelIds();
  return ids.has(model);
}

/** Lehnt ein Modell ab, das laut OpenRouter keine Zero Data Retention anbietet. */
export async function assertZdrModel(model: string): Promise<void> {
  const ids = await fetchZdrModelIds();
  if (ids.size > 0 && !ids.has(model)) {
    throw new Error(`Das Modell „${model}“ bietet keine Zero Data Retention. Bitte in den Einstellungen ein ZDR-Modell wählen.`);
  }
}

export async function fetchAvailableModelIds(apiKey: string | null): Promise<Set<string>> {
  try {
    const models = await fetchRawModels(apiKey);
    return new Set(models.map(m => m.id));
  } catch {
    return new Set();
  }
}

function isTextCapable(m: OpenRouterModel): boolean {
  if (!m.pricing) return false;
  const outputs = m.architecture?.output_modalities ?? [];
  if (!outputs.includes('text')) return false;
  const maxComp = m.top_provider?.max_completion_tokens ?? 0;
  if (maxComp > 0 && maxComp < 2048) return false;
  return true;
}

export async function fetchAllModels(apiKey: string | null): Promise<{ models: BrowseModel[]; providers: string[] }> {
  const [data, zdrIds] = await Promise.all([fetchRawModels(apiKey), fetchZdrModelIds()]);

  const models: BrowseModel[] = data
    .filter(m => {
      if (!isTextCapable(m)) return false;
      const price = parseFloat(m.pricing.prompt);
      if (isNaN(price)) return false;
      return true;
    })
    .map(m => {
      const promptPrice = Math.round(parseFloat(m.pricing.prompt) * 1_000_000 * 1000) / 1000;
      const completionPrice = Math.round(parseFloat(m.pricing.completion) * 1_000_000 * 1000) / 1000;
      const provider = m.id.split('/')[0] || '';
      return {
        id: m.id,
        name: m.name || m.id,
        isFree: parseFloat(m.pricing.prompt) === 0,
        promptPrice,
        completionPrice,
        contextLength: m.context_length,
        provider,
        supportsZdr: zdrIds.has(m.id),
      };
    })
    .sort((a, b) => {
      if (a.isFree !== b.isFree) return a.isFree ? -1 : 1;
      return a.promptPrice - b.promptPrice;
    });

  const providers = [...new Set(models.map(m => m.provider))].sort();
  return { models, providers };
}

export async function getModelForUser(userId: string): Promise<string> {
  return (await requireAiConfig(userId)).model;
}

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

/** KI-Aufruf mit JSON-Antwort für den Nutzer (sein Anbieter und Modell). */
export async function callAiJson(prompt: string, userId: string): Promise<any> {
  const cfg = await requireAiConfig(userId);
  const reply = await aiComplete(cfg, cfg.model, prompt, { json: true, temperature: 0.3 });
  try {
    return extractJson(reply.content);
  } catch (err) {
    console.error('[AI] Keine gültige JSON-Antwort:', reply.content.substring(0, 500));
    throw err;
  }
}

/** Freitext-KI-Aufruf für den Nutzer (z. B. PDF-Umwandlung). */
export async function callAiForText(prompt: string, userId: string): Promise<string> {
  const cfg = await requireAiConfig(userId);
  return (await aiComplete(cfg, cfg.model, prompt, { temperature: 0.1 })).content;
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

export async function generateTemplateConfig(csvSample: string, userId: string): Promise<BankTemplateConfig> {
  const parsed = await callAiJson(buildTemplatePrompt(csvSample), userId);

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

export async function suggestCategoryPattern(context: SuggestContext, userId: string): Promise<SuggestResult> {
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

  const parsed = await callAiJson(prompt, userId);
  return {
    pattern: parsed.pattern || context.counterparty,
    match_type: parsed.match_type === 'keyword' ? 'keyword' : 'regex',
    match_field: ['description', 'counterparty', 'both'].includes(parsed.match_field) ? parsed.match_field : 'description',
    explanation: parsed.explanation || '',
  };
}
