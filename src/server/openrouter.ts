/** OpenRouter: Modellliste und die Liste der Modelle mit Zero Data Retention (ZDR), beide eine Stunde zwischengespeichert. */
import { HttpError } from './util.js';

export const OPENROUTER_BASE = 'https://openrouter.ai/api/v1';

export const PRESET_MODELS = [
  { id: 'openai/gpt-6-luna', label: 'GPT-6 Luna' },
  { id: 'google/gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite (schneller)' },
  { id: 'qwen/qwen3.5-flash-02-23', label: 'Qwen 3.5 Flash' },
  { id: 'anthropic/claude-sonnet-4.6', label: 'Claude Sonnet 4.6' },
  { id: 'deepseek/deepseek-v3.2', label: 'DeepSeek V3.2' },
  { id: 'moonshotai/kimi-k2.5', label: 'Kimi K2.5' },
  { id: 'x-ai/grok-4.1-fast', label: 'Grok 4.1 Fast' },
];

const CACHE_TTL = 60 * 60 * 1000;
const UNREACHABLE = 'OpenRouter ist gerade nicht erreichbar. Bitte später noch einmal versuchen.';

interface ZdrEndpoint { model_id: string; model_name: string; pricing?: { prompt?: string; completion?: string } }

let zdrCache: { ts: number; data: ZdrEndpoint[] } | null = null;

async function zdrEndpoints(): Promise<ZdrEndpoint[]> {
  if (zdrCache && Date.now() - zdrCache.ts < CACHE_TTL) return zdrCache.data;
  const res = await fetch(`${OPENROUTER_BASE}/endpoints/zdr`);
  if (!res.ok) throw new HttpError(502, UNREACHABLE);
  const { data } = await res.json() as { data: ZdrEndpoint[] };
  zdrCache = { ts: Date.now(), data };
  return data;
}

/** IDs der ZDR-Modelle; leer, wenn die Liste gerade nicht abrufbar ist. */
export async function zdrModelIds(): Promise<Set<string>> {
  try {
    return new Set((await zdrEndpoints()).map(e => e.model_id));
  } catch (err) {
    console.warn('[KI] ZDR-Modellliste nicht abrufbar:', (err as Error).message);
    return new Set();
  }
}

/**
 * Lehnt ein Modell ab, das laut OpenRouter keine Zero Data Retention anbietet. Ist die Liste nicht abrufbar,
 * schützt weiter die Vorgabe `provider.zdr`, die jede Anfrage mitschickt.
 */
export async function assertZdrModel(model: string): Promise<void> {
  const ids = await zdrModelIds();
  if (ids.size > 0 && !ids.has(model)) {
    throw new HttpError(400, `Das Modell „${model}“ bietet keine Zero Data Retention. Bitte in den Einstellungen ein ZDR-Modell wählen.`);
  }
}

/** ZDR-Modelle mit Preis je Million Token (günstigster ZDR-Anbieter je Modell), für die PDF-Einstellungen. */
export async function zdrModelsWithPrice(): Promise<{ id: string; name: string; prompt: number; completion: number }[]> {
  const best = new Map<string, { id: string; name: string; prompt: number; completion: number }>();
  for (const e of await zdrEndpoints()) {
    const prompt = Number(e.pricing?.prompt) * 1e6, completion = Number(e.pricing?.completion) * 1e6;
    if (!Number.isFinite(prompt) || prompt <= 0 || /embed|rerank|tts|guard|image|vl-|voxtral/i.test(e.model_id)) continue;
    const cur = best.get(e.model_id);
    if (!cur || prompt + completion / 4 < cur.prompt + cur.completion / 4) best.set(e.model_id, { id: e.model_id, name: e.model_name, prompt, completion });
  }
  return [...best.values()].sort((a, b) => a.prompt - b.prompt);
}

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
  /** $ je Million Token */
  promptPrice: number;
  completionPrice: number;
  contextLength: number;
  provider: string;
  supportsZdr: boolean;
}

/** Je API-Key: Mit Key liefert OpenRouter nur die Modelle, die die Kontoeinstellungen erlauben. */
const modelsCache = new Map<string, { data: OpenRouterModel[]; ts: number }>();

async function fetchModels(apiKey: string | null): Promise<OpenRouterModel[]> {
  const cacheKey = apiKey || '';
  const cached = modelsCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_TTL) return cached.data;
  const res = await fetch(apiKey ? `${OPENROUTER_BASE}/models/user` : `${OPENROUTER_BASE}/models`, {
    headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
  });
  if (!res.ok) throw new HttpError(502, UNREACHABLE);
  const { data } = await res.json() as { data: OpenRouterModel[] };
  modelsCache.set(cacheKey, { data, ts: Date.now() });
  return data;
}

export async function availableModelIds(apiKey: string | null): Promise<Set<string>> {
  try {
    return new Set((await fetchModels(apiKey)).map(m => m.id));
  } catch {
    return new Set();
  }
}

function isTextCapable(m: OpenRouterModel): boolean {
  if (!m.pricing || isNaN(parseFloat(m.pricing.prompt))) return false;
  if (!(m.architecture?.output_modalities ?? []).includes('text')) return false;
  const maxComp = m.top_provider?.max_completion_tokens ?? 0;
  return maxComp === 0 || maxComp >= 2048;
}

export async function browseModels(apiKey: string | null): Promise<{ models: BrowseModel[]; providers: string[] }> {
  const [data, zdrIds] = await Promise.all([fetchModels(apiKey), zdrModelIds()]);
  const perMillion = (price: string) => Math.round(parseFloat(price) * 1_000_000 * 1000) / 1000;
  const models: BrowseModel[] = data
    .filter(isTextCapable)
    .map(m => ({
      id: m.id,
      name: m.name || m.id,
      isFree: parseFloat(m.pricing.prompt) === 0,
      promptPrice: perMillion(m.pricing.prompt),
      completionPrice: perMillion(m.pricing.completion),
      contextLength: m.context_length,
      provider: m.id.split('/')[0] || '',
      supportsZdr: zdrIds.has(m.id),
    }))
    .sort((a, b) => (a.isFree !== b.isFree ? (a.isFree ? -1 : 1) : a.promptPrice - b.promptPrice));
  return { models, providers: [...new Set(models.map(m => m.provider))].sort() };
}
