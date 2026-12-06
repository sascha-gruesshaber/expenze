import { Router, type Request, type Response } from 'express';
import { prisma } from './prisma.js';
import { OPENROUTER_BASE } from './ai.js';
import { getPdfAiSettings, pdfModelDefaults } from './pdfAi.js';
import { resolveAiConfig, listProviderModels, KEYS } from './aiProvider.js';
import { startReverify, startRewrite, startRecheck, countProofs, activateParser } from './pdfLearning.js';
import { resumeTemplateJobs } from './importManager.js';
import { upsertSetting } from './sqlHelpers.js';

const router = Router();
const getUserId = (req: Request) => (req as any).userId as string;
const now = () => new Date().toISOString();
const parseJson = <T>(s: string | null | undefined, d: T): T => { try { return s ? JSON.parse(s) as T : d; } catch { return d; } };

/** Zählt Beweise: bestätigte Auszüge, bei denen die aktuelle Skriptversion exakt die Referenz liefert. */
const proofsOf = countProofs;

function sampleDto(s: any, parserVersion?: number) {
  const check = parseJson<any>(s.check_json, null);
  return {
    id: s.id, filename: s.filename, status: s.status, import_id: s.import_id, created_at: s.created_at, cost_usd: s.cost_usd,
    verifications: parseJson<any[]>(s.verifications, []),
    check: check ? { ...check, current: parserVersion === undefined || check.version === parserVersion } : null,
    reference_count: s.reference_json ? parseJson<any>(s.reference_json, { transactions: [] }).transactions.length : null,
  };
}

async function own(req: Request) {
  const userId = getUserId(req);
  const id = parseInt(req.params.id as string);
  return prisma.pdfParser.findFirst({ where: { id, userId } });
}

router.get('/pdf-parsers', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const settings = await getPdfAiSettings(userId);
    const parsers = await prisma.pdfParser.findMany({ where: { userId }, orderBy: { updated_at: 'desc' } });
    const samples = await prisma.pdfSample.findMany({
      where: { userId },
      select: { id: true, parser_id: true, status: true, check_json: true, filename: true, created_at: true, cost_usd: true, import_id: true, verifications: true, reference_json: true },
      orderBy: { created_at: 'desc' },
    });
    res.json({
      proofs_required: settings.proofsRequired,
      parsers: parsers.map(p => {
        const own = samples.filter(s => s.parser_id === p.id);
        return {
          id: p.id, name: p.name, status: p.status, version: p.version, model: p.model, busy: p.busy, progress: p.progress,
          last_error: p.last_error, runs: p.runs, activated_at: p.activated_at, updated_at: p.updated_at, created_at: p.created_at,
          keywords: parseJson<string[]>(p.keywords, []),
          anchors: parseJson<any[]>(p.anchors, []),
          cost_usd: p.cost_usd + own.reduce((s, x) => s + x.cost_usd, 0),
          proofs: proofsOf(p, own),
          samples: own.length,
        };
      }),
      // Auszüge, die (noch) keinem Skript zugeordnet sind, z. B. weil die Modelle uneinig waren
      unassigned: samples.filter(s => !s.parser_id).map(s => sampleDto(s)),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/pdf-parsers/:id', async (req: Request, res: Response) => {
  try {
    const p = await own(req);
    if (!p) { res.status(404).json({ error: 'Skript nicht gefunden' }); return; }
    const settings = await getPdfAiSettings(p.userId);
    const samples = await prisma.pdfSample.findMany({ where: { parser_id: p.id }, orderBy: { created_at: 'desc' } });
    res.json({
      id: p.id, name: p.name, status: p.status, version: p.version, model: p.model, busy: p.busy, progress: p.progress,
      last_error: p.last_error, runs: p.runs, activated_at: p.activated_at, created_at: p.created_at, updated_at: p.updated_at,
      keywords: parseJson<string[]>(p.keywords, []),
      anchors: parseJson<any[]>(p.anchors, []),
      script: p.script,
      history: parseJson<any[]>(p.history, []).map(h => ({ version: h.version, model: h.model, created_at: h.created_at, reason: h.reason, script: h.script })),
      cost_usd: p.cost_usd + samples.reduce((s, x) => s + x.cost_usd, 0),
      proofs: proofsOf(p, samples),
      proofs_required: settings.proofsRequired,
      samples: samples.map(s => sampleDto(s, p.version)),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/pdf-parsers/:id/activate', async (req: Request, res: Response) => {
  const p = await own(req);
  if (!p) { res.status(404).json({ error: 'Skript nicht gefunden' }); return; }
  const samples = await prisma.pdfSample.findMany({ where: { parser_id: p.id } });
  // Früher freischalten geht (ab einem Beweis); die Schwelle bestimmt nur, ab wann wir beim Import nachfragen
  if (countProofs(p, samples) < 1) {
    res.status(400).json({ error: 'Das Skript hat noch keinen Beweis' });
    return;
  }
  await activateParser(p.id);
  // Importe, die auf die Entscheidung zu dieser Vorlage warten, laufen jetzt per Skript weiter
  await resumeTemplateJobs(p.userId, p.id);
  res.json({ ok: true });
});

router.post('/pdf-parsers/:id/deactivate', async (req: Request, res: Response) => {
  const p = await own(req);
  if (!p) { res.status(404).json({ error: 'Skript nicht gefunden' }); return; }
  await prisma.pdfParser.update({ where: { id: p.id }, data: { status: 'learning', activated_at: null, updated_at: now() } });
  startRecheck(p.id);
  res.json({ ok: true });
});

router.post('/pdf-parsers/:id/disable', async (req: Request, res: Response) => {
  const p = await own(req);
  if (!p) { res.status(404).json({ error: 'Skript nicht gefunden' }); return; }
  await prisma.pdfParser.update({ where: { id: p.id }, data: { status: 'disabled', activated_at: null, updated_at: now() } });
  // Importe, die auf die Entscheidung zu dieser Vorlage warten, hingen sonst fest
  await resumeTemplateJobs(p.userId, p.id);
  res.json({ ok: true });
});

router.post('/pdf-parsers/:id/reverify', async (req: Request, res: Response) => {
  const p = await own(req);
  if (!p) { res.status(404).json({ error: 'Skript nicht gefunden' }); return; }
  if (p.busy) { res.status(409).json({ error: 'Es läuft bereits eine Prüfung' }); return; }
  startReverify(p.id, { all: !!req.body?.all });
  res.json({ ok: true });
});

router.post('/pdf-parsers/:id/rewrite', async (req: Request, res: Response) => {
  const p = await own(req);
  if (!p) { res.status(404).json({ error: 'Skript nicht gefunden' }); return; }
  if (p.busy) { res.status(409).json({ error: 'Es läuft bereits eine Prüfung' }); return; }
  startRewrite(p.id);
  res.json({ ok: true });
});

router.post('/pdf-parsers/:id/recheck', async (req: Request, res: Response) => {
  const p = await own(req);
  if (!p) { res.status(404).json({ error: 'Skript nicht gefunden' }); return; }
  startRecheck(p.id);
  res.json({ ok: true });
});

// Frühere Version wiederherstellen (wird danach gegen alle Auszüge geprüft)
router.post('/pdf-parsers/:id/rollback', async (req: Request, res: Response) => {
  const p = await own(req);
  if (!p) { res.status(404).json({ error: 'Skript nicht gefunden' }); return; }
  if (p.busy) { res.status(409).json({ error: 'Es läuft gerade eine Prüfung – bitte danach noch einmal' }); return; }
  const history = parseJson<any[]>(p.history, []);
  const target = history.find(h => h.version === Number(req.body?.version));
  if (!target) { res.status(404).json({ error: 'Version nicht gefunden' }); return; }
  history.push({ version: p.version, script: p.script, model: p.model, created_at: now(), reason: `ersetzt durch Wiederherstellung v${target.version}` });
  await prisma.pdfParser.update({
    where: { id: p.id },
    data: { script: target.script, model: target.model, version: p.version + 1, history: JSON.stringify(history.slice(-10)), status: uncheckedStatus(p.status), updated_at: now() },
  });
  startRecheck(p.id);
  res.json({ ok: true });
});

// Name, Erkennungsbegriffe oder (für Fortgeschrittene) das Skript selbst ändern
router.patch('/pdf-parsers/:id', async (req: Request, res: Response) => {
  const p = await own(req);
  if (!p) { res.status(404).json({ error: 'Skript nicht gefunden' }); return; }
  const { name, keywords, script } = req.body || {};
  const data: any = { updated_at: now() };
  if (typeof name === 'string' && name.trim()) data.name = name.trim().slice(0, 80);
  if (Array.isArray(keywords)) data.keywords = JSON.stringify(keywords.map(String).map(k => k.trim()).filter(Boolean).slice(0, 6));
  if (typeof script === 'string' && script.trim() && script !== p.script) {
    if (!/function\s+parse\s*\(/.test(script)) { res.status(400).json({ error: 'Das Skript braucht eine Funktion parse(doc)' }); return; }
    if (p.busy) { res.status(409).json({ error: 'Es läuft gerade eine Prüfung – bitte danach noch einmal' }); return; }
    const history = parseJson<any[]>(p.history, []);
    history.push({ version: p.version, script: p.script, model: p.model, created_at: now(), reason: 'von Hand geändert' });
    Object.assign(data, { script, version: p.version + 1, model: 'von Hand', history: JSON.stringify(history.slice(-10)), status: uncheckedStatus(p.status) });
  }
  await prisma.pdfParser.update({ where: { id: p.id }, data });
  if (data.script) startRecheck(p.id);
  res.json({ ok: true });
});

router.delete('/pdf-parsers/:id', async (req: Request, res: Response) => {
  const p = await own(req);
  if (!p) { res.status(404).json({ error: 'Skript nicht gefunden' }); return; }
  await prisma.pdfParser.delete({ where: { id: p.id } });
  // Importe, die auf die Entscheidung zu dieser Vorlage warten, laufen ohne sie weiter
  await resumeTemplateJobs(p.userId, p.id);
  res.json({ ok: true });
});

router.delete('/pdf-samples/:id', async (req: Request, res: Response) => {
  const userId = getUserId(req);
  const s = await prisma.pdfSample.findFirst({ where: { id: parseInt(req.params.id as string), userId } });
  if (!s) { res.status(404).json({ error: 'Auszug nicht gefunden' }); return; }
  await prisma.pdfSample.delete({ where: { id: s.id } });
  if (s.parser_id) startRecheck(s.parser_id);
  res.json({ ok: true });
});

/**
 * Status nach einer Änderung am Skript von Hand (oder Wiederherstellen): Was freigeschaltet war, liest erst
 * wieder ohne KI, wenn die Prüfung bestanden ist; Ausgeschaltetes bleibt aus.
 */
function uncheckedStatus(status: string): string {
  return status === 'active' || status === 'attention' ? 'attention' : status === 'disabled' ? 'disabled' : 'learning';
}

// ── Einstellungen ────────────────────────────────────────────────────

let zdrCache: { ts: number; data: { id: string; name: string; prompt: number; completion: number }[] } | null = null;

/** ZDR-fähige Modelle mit Preis (günstigster ZDR-Anbieter je Modell), für die Auswahl in den Einstellungen. */
async function zdrModels() {
  if (zdrCache && Date.now() - zdrCache.ts < 3600_000) return zdrCache.data;
  const res = await fetch(`${OPENROUTER_BASE}/endpoints/zdr`);
  if (!res.ok) throw new Error('ZDR-Modellliste nicht erreichbar');
  const { data } = await res.json() as { data: { model_id: string; model_name: string; pricing?: { prompt?: string; completion?: string } }[] };
  const best = new Map<string, { id: string; name: string; prompt: number; completion: number }>();
  for (const e of data) {
    const prompt = Number(e.pricing?.prompt) * 1e6, completion = Number(e.pricing?.completion) * 1e6;
    if (!Number.isFinite(prompt) || prompt <= 0 || /embed|rerank|tts|guard|image|vl-|voxtral/i.test(e.model_id)) continue;
    const cur = best.get(e.model_id);
    if (!cur || prompt + completion / 4 < cur.prompt + cur.completion / 4) best.set(e.model_id, { id: e.model_id, name: e.model_name, prompt, completion });
  }
  const list = [...best.values()].sort((a, b) => a.prompt - b.prompt);
  zdrCache = { ts: Date.now(), data: list };
  return list;
}

router.get('/settings/pdf-ai', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const [settings, cfg] = await Promise.all([getPdfAiSettings(userId), resolveAiConfig(userId)]);
    // Auswahl: bei OpenRouter nur ZDR-Modelle mit Preis, sonst die Modelle des Anbieters (ohne Preis)
    let models: { id: string; name: string; prompt: number | null; completion: number | null }[] = [];
    try {
      models = cfg.provider === 'openrouter'
        ? await zdrModels()
        : (await listProviderModels(cfg)).map(m => ({ ...m, prompt: null, completion: null }));
    } catch { /* Auswahl dann nur mit gespeicherten Werten */ }
    res.json({ ...settings, zdr: cfg.zdr, defaults: pdfModelDefaults(cfg.provider, cfg.model), zdr_models: models });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/settings/pdf-ai', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const { verifyModels, scriptModel, proofsRequired, spotCheckEvery } = req.body || {};
    const { provider, zdr } = await resolveAiConfig(userId);
    if (verifyModels !== undefined) {
      // OpenRouter: mindestens zwei Modelle. Bei anderen Anbietern (z. B. eigener Server mit nur einem Modell)
      // reicht eines; dann wird jeder Auszug mit Saldo-Probe gelesen, Skripte lernt expenze aber erst ab zwei Modellen.
      const min = zdr ? 2 : 1;
      if (!Array.isArray(verifyModels) || verifyModels.length < min || verifyModels.length > 4) {
        res.status(400).json({ error: `Für die Gegenprüfung braucht es ${min} bis 4 Modelle` }); return;
      }
      if (new Set(verifyModels).size !== verifyModels.length) { res.status(400).json({ error: 'Jedes Modell nur einmal auswählen' }); return; }
      await upsertSetting(KEYS.verifyModels(provider), JSON.stringify(verifyModels.map(String)), userId);
    }
    if (typeof scriptModel === 'string' && scriptModel.trim()) await upsertSetting(KEYS.scriptModel(provider), scriptModel.trim(), userId);
    if (proofsRequired !== undefined) await upsertSetting('pdf_proofs_required', String(Math.min(10, Math.max(1, parseInt(proofsRequired) || 3))), userId);
    if (spotCheckEvery !== undefined) await upsertSetting('pdf_spot_check_every', String(Math.min(100, Math.max(0, parseInt(spotCheckEvery) || 0))), userId);
    // Nur die Beweis-Schwelle kann den Status ändern; ein Modellwechsel braucht keine neue Prüfung
    if (proofsRequired !== undefined) {
      const parsers = await prisma.pdfParser.findMany({ where: { userId, status: { in: ['learning', 'ready'] } }, select: { id: true } });
      parsers.forEach(p => startRecheck(p.id));
    }
    res.json(await getPdfAiSettings(userId));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export { router as pdfRouter };
