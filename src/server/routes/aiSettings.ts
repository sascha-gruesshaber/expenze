import { Router } from 'express';
import { prisma } from '../prisma.js';
import { PRESET_MODELS, browseModels, zdrModelIds, availableModelIds, assertZdrModel } from '../openrouter.js';
import { PROVIDERS, PROVIDER_IDS, PROVIDER_DEFAULTS, KEYS, isProviderId, resolveAiConfig, isConfigured, getInstanceDefaults, listProviderModels, validateBaseUrl, type AiProviderId } from '../aiProvider.js';
import { getSetting, setSetting, deleteSetting } from '../settings.js';
import { HttpError, parseJson } from '../util.js';

const router = Router();
const UNKNOWN_PROVIDER = 'Unbekannter KI-Anbieter';

function maskKey(key: string | null | undefined): string {
  return key ? '•'.repeat(Math.max(0, Math.min(key.length, 24) - 4)) + key.slice(-4) : '';
}

router.get('/settings/ai', async (req, res) => {
  const userId = req.userId;
  const [cfg, rows] = await Promise.all([
    resolveAiConfig(userId),
    prisma.setting.findMany({ where: { userId, key: { in: [...PROVIDER_IDS.map(KEYS.apiKey), KEYS.customBaseUrl, KEYS.disableThinking] } } }),
  ]);
  const get = (k: string) => rows.find(r => r.key === k)?.value;
  const inst = getInstanceDefaults();
  res.json({
    provider: cfg.provider,
    userChoice: cfg.userChoice,
    configured: isConfigured(cfg),
    model: cfg.model,
    zdr: cfg.zdr,
    usingInstanceKey: cfg.instanceKey,
    disableThinking: cfg.disableThinking,
    customBaseUrl: get(KEYS.customBaseUrl) ?? '',
    effectiveBaseUrl: cfg.provider === 'custom' ? cfg.baseUrl : null,
    instance: {
      provider: inst.provider,
      hasKey: inst.hasKey,
      baseUrl: inst.baseUrl,
      model: inst.model,
      disableThinking: inst.disableThinking,
      allowCustomUrl: inst.allowCustomUrl,
    },
    providers: PROVIDER_IDS.map(id => ({
      ...PROVIDERS[id],
      defaultModel: PROVIDER_DEFAULTS[id].model,
      hasOwnKey: !!get(KEYS.apiKey(id)),
      maskedKey: maskKey(get(KEYS.apiKey(id))),
    })),
  });
});

router.put('/settings/ai', async (req, res) => {
  const userId = req.userId;
  const { provider, disableThinking, customBaseUrl } = req.body || {};
  if (provider !== undefined) {
    if (provider === null) await deleteSetting(userId, KEYS.provider);
    else if (!isProviderId(provider)) throw new HttpError(400, UNKNOWN_PROVIDER);
    else await setSetting(userId, KEYS.provider, provider);
  }
  if (disableThinking !== undefined) {
    if (disableThinking === null) await deleteSetting(userId, KEYS.disableThinking);
    else await setSetting(userId, KEYS.disableThinking, String(!!disableThinking));
  }
  if (customBaseUrl !== undefined) {
    if (!customBaseUrl) await deleteSetting(userId, KEYS.customBaseUrl);
    else {
      if (!getInstanceDefaults().allowCustomUrl) throw new HttpError(403, 'Eigene Server-Adressen sind in dieser Installation abgeschaltet');
      await setSetting(userId, KEYS.customBaseUrl, validateBaseUrl(String(customBaseUrl)));
    }
  }
  res.json({ success: true });
});

router.put('/settings/ai/key', async (req, res) => {
  const { provider, apiKey } = req.body || {};
  if (!isProviderId(provider)) throw new HttpError(400, UNKNOWN_PROVIDER);
  const key = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (!key || /\s/.test(key)) throw new HttpError(400, 'Ungültiger API-Key');
  if (provider === 'openrouter' && !key.startsWith('sk-')) throw new HttpError(400, 'Ungültiger API-Key. OpenRouter-Keys beginnen mit „sk-“.');
  if (provider === 'anthropic' && !key.startsWith('sk-ant-')) throw new HttpError(400, 'Ungültiger API-Key. Anthropic-Keys beginnen mit „sk-ant-“.');
  await setSetting(req.userId, KEYS.apiKey(provider), key);
  res.json({ success: true });
});

router.delete('/settings/ai/key', async (req, res) => {
  const provider = (req.body?.provider ?? req.query.provider) as string;
  if (!isProviderId(provider)) throw new HttpError(400, UNKNOWN_PROVIDER);
  await deleteSetting(req.userId, KEYS.apiKey(provider));
  res.json({ success: true });
});

/** Kurzstatus für Seiten, die KI nur anbieten, wenn sie nutzbar ist. */
router.get('/settings/api-key', async (req, res) => {
  const cfg = await resolveAiConfig(req.userId);
  res.json({ hasKey: isConfigured(cfg), provider: cfg.provider });
});

// Einwilligung: Bankdaten dürfen beim Import an die KI
router.get('/settings/ai-import', async (req, res) => {
  res.json({ allowed: (await getSetting(req.userId, 'ai_import_allowed')) === 'true' });
});

router.put('/settings/ai-import', async (req, res) => {
  const allowed = !!req.body?.allowed;
  await setSetting(req.userId, 'ai_import_allowed', String(allowed));
  res.json({ success: true, allowed });
});

// ── Modell (je Nutzer und Anbieter) ─────────────────────────────────

async function customModels(userId: string, provider: AiProviderId): Promise<string[]> {
  return parseJson<string[]>(await getSetting(userId, KEYS.customModels(provider)), []);
}

router.get('/settings/ai-model', async (req, res) => {
  const cfg = await resolveAiConfig(req.userId);
  const p = cfg.provider;
  let presets: { id: string; label: string }[] = [];
  let zdrIds = new Set<string>();
  let availableIds = new Set<string>();
  let listError: string | undefined;
  if (p === 'openrouter') {
    presets = PRESET_MODELS;
    [zdrIds, availableIds] = await Promise.all([zdrModelIds(), availableModelIds(cfg.apiKey)]);
  } else {
    try {
      const models = await listProviderModels(cfg);
      presets = models.map(m => ({ id: m.id, label: m.name }));
      availableIds = new Set(models.map(m => m.id));
    } catch (e: any) { listError = e.message; }
  }
  res.json({
    provider: p,
    current: cfg.model ?? '',
    presets,
    custom: await customModels(req.userId, p),
    hasApiKey: isConfigured(cfg),
    zdrModelIds: [...zdrIds],
    availableModelIds: [...availableIds],
    listError,
  });
});

router.patch('/settings/ai-model', async (req, res) => {
  const { model } = req.body || {};
  if (!model || typeof model !== 'string') throw new HttpError(400, 'Kein Modell angegeben');
  const cfg = await resolveAiConfig(req.userId);
  // Bankdaten gehen bei OpenRouter nur an Modelle ohne Datenspeicherung
  if (cfg.zdr) await assertZdrModel(model.trim());
  await setSetting(req.userId, KEYS.model(cfg.provider), model.trim());
  res.json({ success: true, model: model.trim() });
});

router.get('/settings/ai-model/browse', async (req, res) => {
  const cfg = await resolveAiConfig(req.userId, 'openrouter');
  res.json(await browseModels(cfg.apiKey));
});

router.post('/settings/ai-model/custom', async (req, res) => {
  const { model } = req.body || {};
  const { provider } = await resolveAiConfig(req.userId);
  if (!model || typeof model !== 'string' || !model.trim() || (provider === 'openrouter' && !model.includes('/'))) {
    throw new HttpError(400, provider === 'openrouter' ? 'Gib das Modell als „anbieter/modell-name“ an' : 'Kein Modell angegeben');
  }
  const custom = await customModels(req.userId, provider);
  const trimmed = model.trim();
  if (!custom.includes(trimmed)) {
    custom.push(trimmed);
    await setSetting(req.userId, KEYS.customModels(provider), JSON.stringify(custom));
  }
  res.json({ success: true, custom });
});

router.delete('/settings/ai-model/custom', async (req, res) => {
  const { provider } = await resolveAiConfig(req.userId);
  const custom = (await customModels(req.userId, provider)).filter(m => m !== req.body?.model);
  await setSetting(req.userId, KEYS.customModels(provider), JSON.stringify(custom));
  res.json({ success: true, custom });
});

export default router;
