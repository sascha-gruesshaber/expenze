import { Router, type Request } from 'express';
import { prisma } from '../prisma.js';
import { zdrModelsWithPrice } from '../openrouter.js';
import { DEFAULT_PROOFS_REQUIRED, getPdfAiSettings, pdfModelDefaults } from '../pdfAi.js';
import { resolveAiConfig, listProviderModels, KEYS } from '../aiProvider.js';
import { startReverify, startRewrite, startRecheck, countProofs, activateParser } from '../pdfLearning.js';
import { resumeTemplateJobs } from '../importManager.js';
import { setSetting } from '../settings.js';
import { HttpError, nowIso as now, parseJson } from '../util.js';
import { idParam } from './http.js';

const router = Router();
const BUSY = 'Es läuft gerade eine Prüfung. Bitte danach noch einmal versuchen.';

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
  const parser = await prisma.pdfParser.findFirst({ where: { id: idParam(req), userId: req.userId } });
  if (!parser) throw new HttpError(404, 'Vorlage nicht gefunden');
  return parser;
}

router.get('/pdf-parsers', async (req, res) => {
  const userId = req.userId;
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
        proofs: countProofs(p, own),
        samples: own.length,
      };
    }),
    // Auszüge, die (noch) keinem Skript zugeordnet sind, z. B. weil die Modelle uneinig waren
    unassigned: samples.filter(s => !s.parser_id).map(s => sampleDto(s)),
  });
});

router.get('/pdf-parsers/:id', async (req, res) => {
  const p = await own(req);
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
    proofs: countProofs(p, samples),
    proofs_required: settings.proofsRequired,
    samples: samples.map(s => sampleDto(s, p.version)),
  });
});

router.post('/pdf-parsers/:id/activate', async (req, res) => {
  const p = await own(req);
  const samples = await prisma.pdfSample.findMany({ where: { parser_id: p.id } });
  // Früher freischalten geht (ab einem Beweis); die Schwelle bestimmt nur, ab wann wir beim Import nachfragen
  if (countProofs(p, samples) < 1) throw new HttpError(400, 'Die Vorlage hat noch keinen Beweis');
  await activateParser(p.id);
  // Importe, die auf die Entscheidung zu dieser Vorlage warten, laufen jetzt per Skript weiter
  await resumeTemplateJobs(p.userId, p.id);
  res.json({ ok: true });
});

router.post('/pdf-parsers/:id/deactivate', async (req, res) => {
  const p = await own(req);
  await prisma.pdfParser.update({ where: { id: p.id }, data: { status: 'learning', activated_at: null, updated_at: now() } });
  startRecheck(p.id);
  res.json({ ok: true });
});

router.post('/pdf-parsers/:id/disable', async (req, res) => {
  const p = await own(req);
  await prisma.pdfParser.update({ where: { id: p.id }, data: { status: 'disabled', activated_at: null, updated_at: now() } });
  // Importe, die auf die Entscheidung zu dieser Vorlage warten, hingen sonst fest
  await resumeTemplateJobs(p.userId, p.id);
  res.json({ ok: true });
});

router.post('/pdf-parsers/:id/reverify', async (req, res) => {
  const p = await own(req);
  if (p.busy) throw new HttpError(409, BUSY);
  startReverify(p.id, { all: !!req.body?.all });
  res.json({ ok: true });
});

router.post('/pdf-parsers/:id/rewrite', async (req, res) => {
  const p = await own(req);
  if (p.busy) throw new HttpError(409, BUSY);
  startRewrite(p.id);
  res.json({ ok: true });
});

router.post('/pdf-parsers/:id/recheck', async (req, res) => {
  const p = await own(req);
  startRecheck(p.id);
  res.json({ ok: true });
});

// Frühere Version wiederherstellen (wird danach gegen alle Auszüge geprüft)
router.post('/pdf-parsers/:id/rollback', async (req, res) => {
  const p = await own(req);
  if (p.busy) throw new HttpError(409, BUSY);
  const history = parseJson<any[]>(p.history, []);
  const target = history.find(h => h.version === Number(req.body?.version));
  if (!target) throw new HttpError(404, 'Version nicht gefunden');
  history.push({ version: p.version, script: p.script, model: p.model, created_at: now(), reason: `ersetzt durch Wiederherstellung v${target.version}` });
  await prisma.pdfParser.update({
    where: { id: p.id },
    data: { script: target.script, model: target.model, version: p.version + 1, history: JSON.stringify(history.slice(-10)), status: uncheckedStatus(p.status), updated_at: now() },
  });
  startRecheck(p.id);
  res.json({ ok: true });
});

router.delete('/pdf-parsers/:id', async (req, res) => {
  const p = await own(req);
  await prisma.pdfParser.delete({ where: { id: p.id } });
  // Importe, die auf die Entscheidung zu dieser Vorlage warten, laufen ohne sie weiter
  await resumeTemplateJobs(p.userId, p.id);
  res.json({ ok: true });
});

router.delete('/pdf-samples/:id', async (req, res) => {
  const userId = req.userId;
  const s = await prisma.pdfSample.findFirst({ where: { id: idParam(req), userId } });
  if (!s) throw new HttpError(404, 'Auszug nicht gefunden');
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

router.get('/settings/pdf-ai', async (req, res) => {
  const userId = req.userId;
  const [settings, cfg] = await Promise.all([getPdfAiSettings(userId), resolveAiConfig(userId)]);
  // Auswahl: bei OpenRouter nur ZDR-Modelle mit Preis, sonst die Modelle des Anbieters (ohne Preis)
  let models: { id: string; name: string; prompt: number | null; completion: number | null }[] = [];
  try {
    models = cfg.provider === 'openrouter'
      ? await zdrModelsWithPrice()
      : (await listProviderModels(cfg)).map(m => ({ ...m, prompt: null, completion: null }));
  } catch { /* Auswahl dann nur mit gespeicherten Werten */ }
  res.json({ ...settings, zdr: cfg.zdr, defaults: pdfModelDefaults(cfg.provider, cfg.model), zdr_models: models });
});

router.put('/settings/pdf-ai', async (req, res) => {
  const userId = req.userId;
  const { verifyModels, scriptModel, proofsRequired, spotCheckEvery } = req.body || {};
  const { provider, zdr } = await resolveAiConfig(userId);
  if (verifyModels !== undefined) {
    // OpenRouter: mindestens zwei Modelle. Bei anderen Anbietern (z. B. eigener Server mit nur einem Modell)
    // reicht eines; dann wird jeder Auszug mit Saldo-Probe gelesen, Skripte lernt expenze aber erst ab zwei Modellen.
    const min = zdr ? 2 : 1;
    if (!Array.isArray(verifyModels) || verifyModels.length < min || verifyModels.length > 4) {
      throw new HttpError(400, `Für die Gegenprüfung braucht es ${min} bis 4 Modelle`);
    }
    if (new Set(verifyModels).size !== verifyModels.length) throw new HttpError(400, 'Wähl jedes Modell nur einmal aus');
    await setSetting(userId, KEYS.verifyModels(provider), JSON.stringify(verifyModels.map(String)));
  }
  if (typeof scriptModel === 'string' && scriptModel.trim()) await setSetting(userId, KEYS.scriptModel(provider), scriptModel.trim());
  if (proofsRequired !== undefined) await setSetting(userId, 'pdf_proofs_required', String(Math.min(10, Math.max(1, parseInt(proofsRequired) || DEFAULT_PROOFS_REQUIRED))));
  if (spotCheckEvery !== undefined) await setSetting(userId, 'pdf_spot_check_every', String(Math.min(100, Math.max(0, parseInt(spotCheckEvery) || 0))));
  // Nur die Beweis-Schwelle kann den Status ändern; ein Modellwechsel braucht keine neue Prüfung
  if (proofsRequired !== undefined) {
    const parsers = await prisma.pdfParser.findMany({ where: { userId, status: { in: ['learning', 'ready'] } }, select: { id: true } });
    parsers.forEach(p => startRecheck(p.id));
  }
  res.json(await getPdfAiSettings(userId));
});

export default router;
