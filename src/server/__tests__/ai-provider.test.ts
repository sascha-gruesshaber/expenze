import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { createTestApp, api, cleanDatabase } from './helpers.js';
import { resolveAiConfig, aiComplete, extractJson, isConfigured } from '../aiProvider.js';

const USER = 'test-user-id';
const ENV_KEYS = ['AI_PROVIDER', 'AI_API_KEY', 'AI_BASE_URL', 'AI_MODEL', 'AI_DISABLE_THINKING', 'AI_ALLOW_CUSTOM_URL', 'AI_PDF_VERIFY_MODELS', 'AI_PDF_SCRIPT_MODEL'];

function setEnv(vars: Record<string, string>) {
  for (const k of ENV_KEYS) delete process.env[k];
  Object.assign(process.env, vars);
}

/** Fängt die Anfragen an den KI-Anbieter ab und antwortet mit einem festen Text. */
function mockFetch(content = '{"ok":true}') {
  const calls: { url: string; headers: Record<string, string>; body: any }[] = [];
  const fn = vi.fn(async (url: any, init: any) => {
    const u = String(url);
    calls.push({ url: u, headers: init?.headers ?? {}, body: init?.body ? JSON.parse(init.body) : null });
    if (u.endsWith('/endpoints/zdr')) return new Response(JSON.stringify({ data: [{ model_id: 'openai/gpt-6-luna' }] }), { status: 200 });
    if (u.endsWith('/models')) return new Response(JSON.stringify({ data: [{ id: 'qwen-local' }, { id: 'gemma-local' }] }), { status: 200 });
    return new Response(JSON.stringify({ choices: [{ message: { content } }], usage: { cost: 0.001 } }), { status: 200 });
  });
  vi.stubGlobal('fetch', fn);
  return calls;
}

beforeAll(async () => { await createTestApp(); });
beforeEach(async () => { await cleanDatabase(); setEnv({}); });
afterEach(() => { vi.unstubAllGlobals(); setEnv({}); });

describe('KI-Anbieter: Auflösung', () => {
  it('Standard ist OpenRouter mit ZDR, ohne Key nicht nutzbar', async () => {
    const cfg = await resolveAiConfig(USER);
    expect(cfg.provider).toBe('openrouter');
    expect(cfg.zdr).toBe(true);
    expect(isConfigured(cfg)).toBe(false);
  });

  it('Vorgabe der Installation gilt für Nutzer ohne eigene Einstellung, samt Key', async () => {
    setEnv({ AI_PROVIDER: 'custom', AI_BASE_URL: 'http://192.0.2.10:8080/v1/', AI_API_KEY: 'instanz-key', AI_MODEL: 'qwen-local', AI_DISABLE_THINKING: 'true' });
    const cfg = await resolveAiConfig(USER);
    expect(cfg).toMatchObject({ provider: 'custom', baseUrl: 'http://192.0.2.10:8080/v1', apiKey: 'instanz-key', instanceKey: true, model: 'qwen-local', disableThinking: true, zdr: false, userChoice: false });
    expect(isConfigured(cfg)).toBe(true);
  });

  it('Key der Installation geht nie an eine Adresse, die der Nutzer eingetragen hat', async () => {
    setEnv({ AI_PROVIDER: 'custom', AI_BASE_URL: 'http://192.0.2.10:8080/v1', AI_API_KEY: 'instanz-key' });
    await api().put('/api/settings/ai').send({ customBaseUrl: 'http://198.51.100.7:11434/v1' }).expect(200);
    const cfg = await resolveAiConfig(USER);
    expect(cfg.baseUrl).toBe('http://198.51.100.7:11434/v1');
    expect(cfg.apiKey).toBeNull();
  });

  it('Key der Installation geht nicht an einen anderen Anbieter', async () => {
    setEnv({ AI_PROVIDER: 'openrouter', AI_API_KEY: 'sk-or-instanz' });
    await api().put('/api/settings/ai').send({ provider: 'openai' }).expect(200);
    const cfg = await resolveAiConfig(USER);
    expect(cfg.provider).toBe('openai');
    expect(cfg.apiKey).toBeNull();
  });

  it('eigene Adressen lassen sich per AI_ALLOW_CUSTOM_URL abschalten', async () => {
    setEnv({ AI_ALLOW_CUSTOM_URL: 'false' });
    const res = await api().put('/api/settings/ai').send({ customBaseUrl: 'http://198.51.100.7/v1' });
    expect(res.status).toBe(403);
  });

  it('lehnt Adressen ohne http(s) oder mit Zugangsdaten ab', async () => {
    expect((await api().put('/api/settings/ai').send({ customBaseUrl: 'file:///etc/passwd' })).status).toBe(400);
    expect((await api().put('/api/settings/ai').send({ customBaseUrl: 'http://user:pw@198.51.100.7/v1' })).status).toBe(400);
  });

  it('Modell und Key werden je Anbieter gespeichert', async () => {
    mockFetch();
    await api().put('/api/settings/ai/key').send({ provider: 'openrouter', apiKey: 'sk-or-v1-test' }).expect(200);
    await api().patch('/api/settings/ai-model').send({ model: 'openai/gpt-6-luna' }).expect(200);
    await api().put('/api/settings/ai').send({ provider: 'anthropic' }).expect(200);
    await api().put('/api/settings/ai/key').send({ provider: 'anthropic', apiKey: 'sk-ant-test' }).expect(200);
    await api().patch('/api/settings/ai-model').send({ model: 'claude-haiku-5-5' }).expect(200);

    expect((await resolveAiConfig(USER)).model).toBe('claude-haiku-5-5');
    expect((await resolveAiConfig(USER, 'openrouter'))).toMatchObject({ model: 'openai/gpt-6-luna', apiKey: 'sk-or-v1-test' });

    const status = (await api().get('/api/settings/ai').expect(200)).body;
    expect(status.provider).toBe('anthropic');
    expect(status.configured).toBe(true);
    // Keys verlassen den Server nur maskiert
    expect(JSON.stringify(status)).not.toContain('sk-ant-test');
    expect(status.providers.find((p: any) => p.id === 'anthropic').maskedKey).toMatch(/test$/);
  });

  it('prüft Key-Formate', async () => {
    expect((await api().put('/api/settings/ai/key').send({ provider: 'anthropic', apiKey: 'sk-falsch' })).status).toBe(400);
    expect((await api().put('/api/settings/ai/key').send({ provider: 'nope', apiKey: 'x' })).status).toBe(400);
  });
});

describe('KI-Anbieter: Anfragen', () => {
  it('OpenRouter: nur ZDR-Anbieter, „Denken aus“ als reasoning.enabled=false', async () => {
    const calls = mockFetch();
    const cfg = { ...(await resolveAiConfig(USER)), apiKey: 'sk-or-v1-test', disableThinking: true };
    const reply = await aiComplete(cfg, 'openai/gpt-6-luna', 'Hallo', { json: true, temperature: 0.3 });
    expect(reply.costUsd).toBe(0.001);
    const req = calls.find(c => c.url.endsWith('/chat/completions'))!;
    expect(req.url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(req.body).toMatchObject({ model: 'openai/gpt-6-luna', temperature: 0.3, provider: { zdr: true, data_collection: 'deny' }, reasoning: { enabled: false }, response_format: { type: 'json_object' } });
    expect(req.headers.Authorization).toBe('Bearer sk-or-v1-test');
  });

  it('OpenRouter: Modell ohne ZDR wird abgelehnt', async () => {
    mockFetch();
    const cfg = { ...(await resolveAiConfig(USER)), apiKey: 'sk-or-v1-test' };
    await expect(aiComplete(cfg, 'meta/kein-zdr', 'Hallo')).rejects.toThrow(/Zero Data Retention/);
  });

  it('eigener Server: ohne Key, Denken über chat_template_kwargs aus, kein ZDR-Feld', async () => {
    setEnv({ AI_PROVIDER: 'custom', AI_BASE_URL: 'http://192.0.2.10:8080/v1', AI_DISABLE_THINKING: 'true' });
    const calls = mockFetch();
    const cfg = await resolveAiConfig(USER);
    await aiComplete(cfg, 'qwen-local', 'Hallo', { temperature: 0 });
    const req = calls.find(c => c.url.endsWith('/chat/completions'))!;
    expect(req.url).toBe('http://192.0.2.10:8080/v1/chat/completions');
    expect(req.headers.Authorization).toBeUndefined();
    expect(req.body.chat_template_kwargs).toEqual({ enable_thinking: false });
    expect(req.body.provider).toBeUndefined();
  });

  it('OpenAI: max_completion_tokens statt max_tokens, keine temperature', async () => {
    const calls = mockFetch();
    const cfg = { ...(await resolveAiConfig(USER, 'openai')), apiKey: 'sk-test' };
    await aiComplete(cfg, 'gpt-6-luna', 'Hallo', { temperature: 0.3, maxTokens: 1000 });
    const req = calls.find(c => c.url.endsWith('/chat/completions'))!;
    expect(req.url).toBe('https://api.openai.com/v1/chat/completions');
    expect(req.body.max_completion_tokens).toBe(1000);
    expect(req.body.max_tokens).toBeUndefined();
    expect(req.body.temperature).toBeUndefined();
  });

  it('eigener Server ohne gewähltes Modell nimmt das erste angebotene', async () => {
    setEnv({ AI_PROVIDER: 'custom', AI_BASE_URL: 'http://192.0.2.11:8080/v1' });
    const calls = mockFetch();
    const { callAiJson } = await import('../ai.js');
    expect(await callAiJson('Gib JSON', USER)).toEqual({ ok: true });
    expect(calls.find(c => c.url.endsWith('/chat/completions'))!.body.model).toBe('gemma-local');
  });
});

describe('extractJson', () => {
  it('liest JSON aus Text, Markdown-Zäunen und nach <think>-Blöcken', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('<think>{"falsch":true}</think>Ergebnis: {"a":"}"} und mehr {x}')).toEqual({ a: '}' });
  });
  it('wirft ohne JSON', () => {
    expect(() => extractJson('nichts')).toThrow();
  });
});
