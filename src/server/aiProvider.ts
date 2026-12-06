/**
 * KI-Anbieter je Nutzer: OpenRouter (Standard, nur Zero-Data-Retention-Anbieter), Anthropic, OpenAI
 * oder ein eigener OpenAI-kompatibler Server (z. B. llama.cpp, Ollama, vLLM).
 *
 * Die Installation kann per Umgebungsvariablen einen Standard vorgeben, der für alle Nutzer gilt,
 * die selbst nichts eingestellt haben (siehe README, Abschnitt „KI-Anbieter“):
 *   AI_PROVIDER, AI_API_KEY, AI_BASE_URL, AI_MODEL, AI_PDF_VERIFY_MODELS, AI_PDF_SCRIPT_MODEL,
 *   AI_DISABLE_THINKING, AI_ALLOW_CUSTOM_URL
 * Ein Schlüssel aus AI_API_KEY geht nur an den Anbieter (und bei „custom“ nur an die Adresse) der
 * Installation, nie an eine Adresse, die ein Nutzer selbst eingetragen hat.
 */
import Anthropic from '@anthropic-ai/sdk';
import { createOpenaiChat, createOpenaiChatCompletions } from '@tanstack/ai-openai';
import { createAnthropicChat } from '@tanstack/ai-anthropic';
import { prisma } from './prisma.js';
import { OPENROUTER_BASE, assertZdrModel } from './openrouter.js';
import { HttpError } from './util.js';

export type AiProviderId = 'openrouter' | 'anthropic' | 'openai' | 'custom';

export interface ProviderInfo {
  id: AiProviderId;
  label: string;
  /** Feste API-Adresse; bei „custom“ trägt sie der Nutzer oder die Installation ein */
  baseUrl: string | null;
  /** Bankdaten gehen garantiert nur an Anbieter ohne Datenspeicherung (OpenRouter `provider.zdr`) */
  zdr: boolean;
  keyUrl: string | null;
  keyPlaceholder: string;
  /** Kann „Denken aus“ an den Anbieter weitergeben */
  thinkingToggle: boolean;
}

export const PROVIDERS: Record<AiProviderId, ProviderInfo> = {
  openrouter: { id: 'openrouter', label: 'OpenRouter', baseUrl: OPENROUTER_BASE, zdr: true, keyUrl: 'https://openrouter.ai/settings/keys', keyPlaceholder: 'sk-or-v1-…', thinkingToggle: true },
  anthropic: { id: 'anthropic', label: 'Anthropic (Claude)', baseUrl: 'https://api.anthropic.com', zdr: false, keyUrl: 'https://platform.claude.com/settings/keys', keyPlaceholder: 'sk-ant-…', thinkingToggle: true },
  openai: { id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', zdr: false, keyUrl: 'https://platform.openai.com/api-keys', keyPlaceholder: 'sk-…', thinkingToggle: false },
  custom: { id: 'custom', label: 'Eigener Server', baseUrl: null, zdr: false, keyUrl: null, keyPlaceholder: 'optional', thinkingToggle: true },
};

export const PROVIDER_IDS = Object.keys(PROVIDERS) as AiProviderId[];

export function isProviderId(v: unknown): v is AiProviderId {
  return typeof v === 'string' && v in PROVIDERS;
}

/** Voreinstellungen je Anbieter. OpenRouter: getestete ZDR-Modelle; die übrigen sind Startwerte, die der Nutzer anpassen kann. */
export const PROVIDER_DEFAULTS: Record<AiProviderId, { model: string | null; verifyModels: string[]; scriptModel: string | null }> = {
  // Günstig, mit Zero Data Retention, schreibt zuverlässige Analyse-Skripte im Chat
  openrouter: {
    model: 'openai/gpt-6-luna',
    // drei günstige ZDR-Modelle, die in Tests alle vier Beispiel-Auszüge exakt gelesen haben (unterschiedliche Modelle, damit Fehler unabhängig sind)
    verifyModels: ['google/gemini-3.1-flash-lite', 'google/gemma-4-31b-it', 'openai/gpt-6-luna'],
    scriptModel: 'openai/gpt-6-luna',
  },
  anthropic: { model: 'claude-haiku-5-5', verifyModels: ['claude-haiku-5-5', 'claude-sonnet-5-5'], scriptModel: 'claude-sonnet-5-5' },
  openai: { model: 'gpt-6-luna', verifyModels: ['gpt-6-luna'], scriptModel: 'gpt-6-luna' },
  custom: { model: null, verifyModels: [], scriptModel: null },
};

/** Setting-Schlüssel je Anbieter. OpenRouter behält die bisherigen Namen, damit bestehende Einstellungen gelten. */
export const KEYS = {
  provider: 'ai_provider',
  disableThinking: 'ai_disable_thinking',
  customBaseUrl: 'custom_base_url',
  apiKey: (p: AiProviderId) => p === 'openrouter' ? 'openrouter_api_key' : `${p}_api_key`,
  model: (p: AiProviderId) => p === 'openrouter' ? 'ai_model' : `ai_model_${p}`,
  verifyModels: (p: AiProviderId) => p === 'openrouter' ? 'pdf_verify_models' : `pdf_verify_models_${p}`,
  scriptModel: (p: AiProviderId) => p === 'openrouter' ? 'pdf_script_model' : `pdf_script_model_${p}`,
  customModels: (p: AiProviderId) => p === 'openrouter' ? 'custom_models' : `custom_models_${p}`,
};

// ── Vorgaben der Installation ─────────────────────────────────────────

function env(name: string): string | null {
  const v = process.env[name]?.trim();
  return v ? v : null;
}

function envList(name: string): string[] {
  return (env(name) ?? '').split(',').map(s => s.trim()).filter(Boolean);
}

function envBool(name: string, fallback: boolean): boolean {
  const v = env(name)?.toLowerCase();
  if (!v) return fallback;
  return ['1', 'true', 'yes', 'ja', 'on'].includes(v);
}

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

/** Prüft eine vom Nutzer eingetragene Server-Adresse. */
export function validateBaseUrl(url: string): string {
  let parsed: URL;
  try { parsed = new URL(url.trim()); } catch { throw new HttpError(400, 'Ungültige Adresse. Beispiel: http://192.168.1.20:8080/v1'); }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new HttpError(400, 'Die Adresse muss mit http:// oder https:// beginnen');
  if (parsed.username || parsed.password) throw new HttpError(400, 'Zugangsdaten bitte nicht in die Adresse schreiben, sondern als API-Key');
  return normalizeBaseUrl(parsed.toString());
}

export interface InstanceDefaults {
  provider: AiProviderId;
  /** Schlüssel der Installation (AI_API_KEY) liegt vor; wird nie an das Frontend gegeben */
  hasKey: boolean;
  baseUrl: string | null;
  model: string | null;
  verifyModels: string[];
  scriptModel: string | null;
  disableThinking: boolean;
  allowCustomUrl: boolean;
}

export function getInstanceDefaults(): InstanceDefaults {
  const p = env('AI_PROVIDER')?.toLowerCase();
  const provider: AiProviderId = isProviderId(p) ? p : 'openrouter';
  const baseUrl = env('AI_BASE_URL');
  return {
    provider,
    hasKey: !!env('AI_API_KEY'),
    baseUrl: baseUrl ? normalizeBaseUrl(baseUrl) : null,
    model: env('AI_MODEL'),
    verifyModels: envList('AI_PDF_VERIFY_MODELS'),
    scriptModel: env('AI_PDF_SCRIPT_MODEL'),
    disableThinking: envBool('AI_DISABLE_THINKING', false),
    allowCustomUrl: envBool('AI_ALLOW_CUSTOM_URL', true),
  };
}

// ── Aufgelöste Konfiguration eines Nutzers ───────────────────────────

export interface AiConfig {
  provider: AiProviderId;
  baseUrl: string | null;
  apiKey: string | null;
  /** Schlüssel stammt aus der Installation (AI_API_KEY), nicht vom Nutzer */
  instanceKey: boolean;
  model: string | null;
  disableThinking: boolean;
  zdr: boolean;
  /** Der Anbieter wurde vom Nutzer gewählt (sonst Vorgabe der Installation) */
  userChoice: boolean;
}

async function userSettings(userId: string): Promise<Map<string, string>> {
  const rows = await prisma.setting.findMany({ where: { userId } });
  return new Map(rows.map(r => [r.key, r.value]));
}

export async function resolveAiConfig(userId: string, providerOverride?: AiProviderId): Promise<AiConfig> {
  const s = await userSettings(userId);
  const inst = getInstanceDefaults();
  const chosen = s.get(KEYS.provider);
  const provider: AiProviderId = providerOverride ?? (isProviderId(chosen) ? chosen : inst.provider);
  const isInstanceProvider = provider === inst.provider;

  let baseUrl = PROVIDERS[provider].baseUrl;
  if (provider === 'custom') {
    const own = inst.allowCustomUrl ? s.get(KEYS.customBaseUrl) : undefined;
    baseUrl = own ? normalizeBaseUrl(own) : inst.baseUrl;
  }

  // Schlüssel der Installation nur an deren Anbieter und bei „custom“ nur an deren Adresse
  const ownKey = s.get(KEYS.apiKey(provider)) || null;
  const instanceKeyAllowed = isInstanceProvider && inst.hasKey && (provider !== 'custom' || (!!baseUrl && baseUrl === inst.baseUrl));
  const apiKey = ownKey ?? (instanceKeyAllowed ? env('AI_API_KEY') : null);

  const model = s.get(KEYS.model(provider)) || (isInstanceProvider ? inst.model : null) || PROVIDER_DEFAULTS[provider].model;
  const thinking = s.get(KEYS.disableThinking);
  const disableThinking = thinking !== undefined ? thinking === 'true' : inst.disableThinking;

  return {
    provider,
    baseUrl,
    apiKey,
    instanceKey: !ownKey && !!apiKey,
    model,
    disableThinking: PROVIDERS[provider].thinkingToggle && disableThinking,
    zdr: PROVIDERS[provider].zdr,
    userChoice: isProviderId(chosen),
  };
}

/** KI ist nutzbar: Schlüssel vorhanden, bei einem eigenen Server reicht die Adresse. */
export function isConfigured(cfg: AiConfig): boolean {
  if (cfg.provider === 'custom') return !!cfg.baseUrl;
  return !!cfg.apiKey;
}

export class AiNotConfiguredError extends HttpError {
  constructor(cfg?: AiConfig) {
    super(400, cfg?.provider === 'custom'
      ? 'Keine Adresse für den eigenen KI-Server hinterlegt. Bitte in den Einstellungen unter KI eintragen.'
      : `Kein API-Key für ${cfg ? PROVIDERS[cfg.provider].label : 'den KI-Anbieter'} hinterlegt. Bitte in den Einstellungen unter KI eintragen.`);
  }
}

export async function hasAiForUser(userId: string): Promise<boolean> {
  return isConfigured(await resolveAiConfig(userId));
}

/** Ohne gewähltes Modell (eigener Server): das erste, das der Anbieter anbietet. */
export async function firstModel(cfg: AiConfig): Promise<string | null> {
  return (await listProviderModels(cfg).catch(() => []))[0]?.id ?? null;
}

export async function requireAiConfig(userId: string): Promise<AiConfig & { model: string }> {
  const cfg = await resolveAiConfig(userId);
  if (!isConfigured(cfg)) throw new AiNotConfiguredError(cfg);
  cfg.model ??= await firstModel(cfg);
  if (!cfg.model) throw new HttpError(400, 'Kein KI-Modell gewählt. Bitte in den Einstellungen unter KI ein Modell auswählen.');
  return cfg as AiConfig & { model: string };
}

// ── Modellliste (Anthropic, OpenAI, eigener Server) ───────────────────

export interface ProviderModel { id: string; name: string }

const modelListCache = new Map<string, { ts: number; data: ProviderModel[] }>();
const MODEL_CACHE_TTL = 10 * 60 * 1000;

function authHeaders(cfg: AiConfig): Record<string, string> {
  return cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {};
}

function anthropicClient(cfg: AiConfig): Anthropic {
  return new Anthropic({ apiKey: cfg.apiKey ?? undefined, maxRetries: 2 });
}

/** Für OpenRouter siehe openrouter.ts; hier die übrigen Anbieter. */
export async function listProviderModels(cfg: AiConfig): Promise<ProviderModel[]> {
  if (cfg.provider === 'openrouter') return [];
  if (!isConfigured(cfg)) return [];
  const cacheKey = `${cfg.provider}|${cfg.baseUrl}|${cfg.apiKey ?? ''}`;
  const cached = modelListCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < MODEL_CACHE_TTL) return cached.data;

  let data: ProviderModel[];
  if (cfg.provider === 'anthropic') {
    data = [];
    for await (const m of anthropicClient(cfg).models.list()) data.push({ id: m.id, name: m.display_name || m.id });
  } else {
    const res = await fetch(`${cfg.baseUrl}/models`, { headers: authHeaders(cfg), signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new HttpError(502, `Die Modellliste ist gerade nicht abrufbar (${res.status}).`);
    const body = await res.json() as { data?: { id: string; name?: string }[] };
    data = (body.data ?? []).map(m => ({ id: m.id, name: m.name || m.id }));
    if (cfg.provider === 'openai') {
      // Nur Textmodelle, keine Bild-, Audio-, Embedding- oder Moderationsmodelle
      data = data.filter(m => /^(gpt-|o\d|chatgpt-)/.test(m.id) && !/(audio|realtime|image|tts|transcribe|search|embedding|moderation|instruct)/.test(m.id));
    }
  }
  data.sort((a, b) => a.id.localeCompare(b.id));
  modelListCache.set(cacheKey, { ts: Date.now(), data });
  return data;
}

// ── Ein KI-Aufruf ────────────────────────────────────────────────────

/** Bankdaten gehen bei OpenRouter nur an Anbieter ohne Datenspeicherung, auch wenn die ZDR-Liste gerade nicht abrufbar ist. */
export const ZDR_PROVIDER = { zdr: true, data_collection: 'deny' } as const;

/** Zusätzliche Felder für OpenAI-kompatible Anfragen (Chat Completions). Gegenstück für den Chat: chatAdapter. */
function extraRequestFields(cfg: AiConfig): Record<string, unknown> {
  const extra: Record<string, unknown> = {};
  if (cfg.provider === 'openrouter') {
    extra.provider = ZDR_PROVIDER;
    if (cfg.disableThinking) extra.reasoning = { enabled: false };
  }
  // llama.cpp, vLLM und SGLang schalten das Denken von Qwen-, DeepSeek- u. ä. Modellen über die Chat-Vorlage ab
  if (cfg.provider === 'custom' && cfg.disableThinking) extra.chat_template_kwargs = { enable_thinking: false };
  return extra;
}

/** Chat-Adapter (TanStack AI) für den Anbieter des Nutzers. Neue Anbieter-Vorgaben auch in extraRequestFields eintragen. */
export function chatAdapter(cfg: AiConfig & { model: string }): { adapter: any; modelOptions?: Record<string, unknown>; reasoning?: 'low' } {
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
      return {
        adapter: createOpenaiChat(cfg.model as any, key, { baseURL: cfg.baseUrl! }),
        // OpenRouter-Routing; wird unverändert in den Request übernommen
        modelOptions: { provider: ZDR_PROVIDER },
      };
  }
}

export interface CompleteOptions {
  json?: boolean;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  retries?: number;
}

export interface CompleteResult { content: string; costUsd: number; model: string }

function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)); }

async function completeAnthropic(cfg: AiConfig, model: string, prompt: string, opts: CompleteOptions): Promise<CompleteResult> {
  const client = new Anthropic({ apiKey: cfg.apiKey ?? undefined, maxRetries: opts.retries ?? 2, timeout: opts.timeoutMs ?? 240_000 });
  try {
    // Streaming, damit große max_tokens nicht an HTTP-Timeouts scheitern
    const stream = client.messages.stream({
      model,
      max_tokens: opts.maxTokens ?? 16000,
      messages: [{ role: 'user', content: opts.json ? `${prompt}\n\nAntworte ausschließlich mit dem JSON-Objekt.` : prompt }],
      // „Denken aus“: geringster Aufwand; ganz abschalten lässt es sich nicht bei allen Modellen
      ...(cfg.disableThinking ? { output_config: { effort: 'low' as const } } : {}),
    });
    const msg = await stream.finalMessage();
    if (msg.stop_reason === 'refusal') throw new HttpError(502, `${model} hat die Anfrage abgelehnt.`);
    const content = msg.content.map(b => b.type === 'text' ? b.text : '').join('');
    return { content, costUsd: 0, model };
  } catch (err) {
    if (err instanceof Anthropic.APIError) throw new HttpError(502, `Anthropic-Fehler ${err.status ?? ''}: ${err.message}`.slice(0, 400));
    throw err;
  }
}

async function completeOpenAiCompatible(cfg: AiConfig, model: string, prompt: string, opts: CompleteOptions): Promise<CompleteResult> {
  const retries = opts.retries ?? 3;
  const label = PROVIDERS[cfg.provider].label;
  for (let attempt = 0; attempt < retries; attempt++) {
    const body: Record<string, unknown> = {
      model,
      messages: [{ role: 'user', content: prompt }],
      ...(opts.json ? { response_format: { type: 'json_object' } } : {}),
      ...extraRequestFields(cfg),
    };
    if (cfg.provider === 'openai') {
      // Neuere OpenAI-Modelle kennen nur max_completion_tokens und lehnen temperature ≠ 1 ab
      if (opts.maxTokens) body.max_completion_tokens = opts.maxTokens;
    } else {
      if (opts.temperature !== undefined) body.temperature = opts.temperature;
      if (opts.maxTokens) body.max_tokens = opts.maxTokens;
      if (cfg.provider === 'openrouter') body.usage = { include: true };
    }
    let res: Response;
    try {
      res = await fetch(`${cfg.baseUrl}/chat/completions`, {
        method: 'POST',
        signal: AbortSignal.timeout(opts.timeoutMs ?? 240_000),
        headers: { 'Content-Type': 'application/json', ...authHeaders(cfg) },
        body: JSON.stringify(body),
      });
    } catch (err: any) {
      if (err?.name === 'TimeoutError') throw new HttpError(504, `${model} hat nicht innerhalb von ${Math.round((opts.timeoutMs ?? 240_000) / 1000)} s geantwortet.`);
      throw new HttpError(502, `${label} antwortet nicht. Prüf die Server-Adresse in den Einstellungen. (${err?.cause?.code || err?.message || err})`);
    }
    if ((res.status === 429 || res.status >= 500) && attempt < retries - 1) {
      await sleep(1500 * 2 ** attempt);
      continue;
    }
    if (!res.ok) {
      const text = (await res.text()).slice(0, 300);
      throw new HttpError(502, `${label}-Fehler ${res.status} ${text}`);
    }
    const data: any = await res.json();
    const content: string = data.choices?.[0]?.message?.content || '';
    return { content, costUsd: Number(data.usage?.cost) || 0, model };
  }
  throw new HttpError(503, `${model} ist gerade überlastet. Bitte später noch einmal versuchen.`);
}

/** Schickt einen Prompt an den KI-Anbieter des Nutzers. Leere Antworten gelten als Fehler. */
export async function aiComplete(cfg: AiConfig, model: string, prompt: string, opts: CompleteOptions = {}): Promise<CompleteResult> {
  if (!isConfigured(cfg)) throw new AiNotConfiguredError(cfg);
  if (cfg.provider === 'openrouter') await assertZdrModel(model);
  const reply = cfg.provider === 'anthropic'
    ? await completeAnthropic(cfg, model, prompt, opts)
    : await completeOpenAiCompatible(cfg, model, prompt, opts);
  if (!reply.content.trim()) throw new HttpError(502, `${model} hat nichts geantwortet. Versuch es noch einmal oder wähl ein anderes Modell.`);
  return reply;
}

/** KI-Aufruf mit JSON-Antwort über Anbieter und Modell des Nutzers. */
export async function aiJson(userId: string, prompt: string): Promise<any> {
  const cfg = await requireAiConfig(userId);
  const reply = await aiComplete(cfg, cfg.model, prompt, { json: true, temperature: 0.3 });
  try {
    return extractJson(reply.content);
  } catch (err) {
    console.error('[KI] Keine gültige JSON-Antwort:', reply.content.substring(0, 500));
    throw err;
  }
}

/**
 * Liest das erste vollständige JSON-Objekt aus einer Modellantwort. Kleine lokale Modelle setzen gern
 * Text oder Markdown-Zäune drumherum oder hängen nach dem Objekt noch etwas an.
 */
const UNUSABLE = 'Die KI-Antwort war unbrauchbar. Bitte noch einmal versuchen.';

export function extractJson(content: string): any {
  const text = content.replace(/<think>[\s\S]*?<\/think>/g, '');
  const start = text.indexOf('{');
  if (start < 0) throw new HttpError(502, UNUSABLE);
  let depth = 0, inString = false, escaped = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      try { return JSON.parse(text.slice(start, i + 1)); } catch { break; }
    }
  }
  // Fallback: vom ersten { bis zur letzten }
  const end = text.lastIndexOf('}');
  try { return JSON.parse(text.slice(start, end + 1)); } catch { throw new HttpError(502, UNUSABLE); }
}
