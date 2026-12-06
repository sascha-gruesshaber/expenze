import { Router, Request, Response } from 'express';
import multer from 'multer';
import { prisma } from './prisma.js';
import {
  enqueueImport, kickWorker, getProgress, resumeTemplateJobs, templateReason, AI_ONCE_REASON,
  ATTENTION_STATUSES, ACTIVE_STATUSES, type StoredPreview,
} from './importManager.js';
import { activateParser, countProofs, todayLocal } from './pdfLearning.js';
import { getPdfAiSettings } from './pdfAi.js';
import { demoteEmptiedAccounts, detectTransfers, releaseTwins } from './flows.js';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024, files: 50 } });

const getUserId = (req: Request) => (req as any).userId as string;
const now = () => new Date().toISOString();

// Leichte Darstellung eines Jobs (ohne Datei und Vorschau)
const listSelect = {
  id: true, filename: true, status: true, bank: true, total: true, duplicates: true,
  records_imported: true, records_skipped: true, imported_at: true, created_at: true, updated_at: true,
  saldo_warning: true, ai_generated: true, error: true, consent_reason: true, matching_templates: true, file_size: true,
} as const;

const templateParserId = (job: { status: string; consent_reason: string | null }) =>
  job.status === 'template_choice' && job.consent_reason?.startsWith('template:') ? Number(job.consent_reason.slice(9)) : null;

interface TemplateInfo { parser_id: number; name: string; proofs: number; proofs_required: number; samples: number; version: number }

/** Infos zu den Vorlagen, auf deren Entscheidung Importe warten (für die Rückfrage in der Warteschlange). */
async function templateInfos(userId: string, parserIds: number[]) {
  const ids = [...new Set(parserIds)];
  const out = new Map<number, TemplateInfo>();
  if (!ids.length) return out;
  const settings = await getPdfAiSettings(userId);
  const parsers = await prisma.pdfParser.findMany({ where: { userId, id: { in: ids } } });
  const samples = await prisma.pdfSample.findMany({ where: { userId, parser_id: { in: ids } }, select: { parser_id: true, status: true, check_json: true } });
  for (const p of parsers) {
    const own = samples.filter(s => s.parser_id === p.id);
    out.set(p.id, { parser_id: p.id, name: p.name, version: p.version, proofs: countProofs(p, own), proofs_required: settings.proofsRequired, samples: own.length });
  }
  return out;
}

function toDto(job: any, templates?: Map<number, TemplateInfo>) {
  const p = getProgress(job.id);
  const tid = templateParserId(job);
  return {
    ...job,
    matching_templates: job.matching_templates ? JSON.parse(job.matching_templates) : null,
    template_choice: tid !== null ? templates?.get(tid) ?? null : null,
    progress: p ?? null,
  };
}

async function findOwn(req: Request) {
  const id = parseInt(req.params.id as string);
  if (isNaN(id)) return null;
  return prisma.importLog.findFirst({ where: { id, userId: getUserId(req) } });
}

// Dateien hochladen → je Datei ein Job
router.post('/imports', upload.array('files'), async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const files = (req.files as Express.Multer.File[]) || [];
    if (files.length === 0) {
      res.status(400).json({ error: 'Keine Datei hochgeladen' });
      return;
    }
    const jobs = [];
    for (const f of files) {
      const job = await enqueueImport(userId, { buffer: f.buffer, originalname: f.originalname, size: f.size });
      jobs.push({ id: job.id, filename: job.filename, status: job.status });
    }
    res.json({ jobs });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Alle Importe (offene zuerst, dann Verlauf)
router.get('/imports', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const jobs = await prisma.importLog.findMany({
      where: { userId, status: { not: 'discarded' } },
      orderBy: { id: 'desc' },
      take: 200,
      select: listSelect,
    });
    // Viele Auszüge, die auf dieselbe Vorlagen-Entscheidung warten, zählen als eine offene Frage
    const asked = new Set(jobs.map(templateParserId).filter((x): x is number => x !== null));
    // Geprüfte Vorlagen, die gerade nicht gefragt werden und auch nicht zurückgestellt sind: als Hinweis zeigen
    const today = todayLocal();
    const readyParsers = await prisma.pdfParser.findMany({ where: { userId, status: 'ready' }, select: { id: true, ai_until_day: true, ai_runs_left: true } });
    const readyIds = readyParsers
      .filter(p => !asked.has(p.id) && !(p.ai_until_day && p.ai_until_day >= today) && p.ai_runs_left === 0)
      .map(p => p.id);
    const templates = await templateInfos(userId, [...asked, ...readyIds]);
    const templates_ready = readyIds.map(id => templates.get(id)).filter(Boolean);
    const attention = jobs.filter(j => j.status !== 'template_choice' && (ATTENTION_STATUSES as string[]).includes(j.status)).length + asked.size + templates_ready.length;
    const active = jobs.filter(j => (ACTIVE_STATUSES as string[]).includes(j.status)).length;
    res.json({ jobs: jobs.map(j => toDto(j, templates)), attention, active, templates_ready });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Ein Import mit Vorschau
router.get('/imports/:id', async (req: Request, res: Response) => {
  try {
    const job = await findOwn(req);
    if (!job) { res.status(404).json({ error: 'Import nicht gefunden' }); return; }
    let preview = null;
    if (job.preview_json && job.status === 'needs_review') {
      const stored = JSON.parse(job.preview_json) as StoredPreview;
      preview = {
        accountInfo: stored.accountInfo,
        pdfInfo: stored.pdfInfo,
        transactions: stored.transactions.map(tx => ({
          bu_date: tx.bu_date, counterparty: tx.counterparty, description: tx.description,
          amount: tx.amount, direction: tx.direction, type: tx.type, purpose: tx.purpose,
          currency: tx.currency, balance_after: tx.balance_after, counterparty_iban: tx.counterparty_iban,
          isDuplicate: tx.isDuplicate,
        })),
      };
    }
    const { file_data, preview_json, ...rest } = job;
    res.json({ ...toDto(rest), has_file: !!file_data, preview });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Originaldatei (für die PDF-Ansicht)
router.get('/imports/:id/file', async (req: Request, res: Response) => {
  const job = await findOwn(req);
  if (!job?.file_data) { res.status(404).json({ error: 'Datei nicht gefunden' }); return; }
  const isPdf = (job.filename || '').toLowerCase().endsWith('.pdf');
  res.setHeader('Content-Type', isPdf ? 'application/pdf' : 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(job.filename || 'import')}"`);
  res.send(Buffer.from(job.file_data));
});

// Vorschau bestätigen
router.post('/imports/:id/confirm', async (req: Request, res: Response) => {
  const job = await findOwn(req);
  if (!job) { res.status(404).json({ error: 'Import nicht gefunden' }); return; }
  if (job.status !== 'needs_review') { res.status(409).json({ error: 'Import wartet nicht auf Bestätigung' }); return; }
  const bankName = (req.body?.bankName as string | undefined)?.trim();
  await prisma.importLog.update({
    where: { id: job.id },
    data: { status: 'confirmed', bank_name_override: bankName || null, updated_at: now() },
  });
  kickWorker();
  res.json({ success: true });
});

// Vorlagen-Konflikt auflösen
router.post('/imports/:id/template', async (req: Request, res: Response) => {
  const job = await findOwn(req);
  if (!job) { res.status(404).json({ error: 'Import nicht gefunden' }); return; }
  const templateId = req.body?.templateId as string | undefined;
  if (!templateId) { res.status(400).json({ error: 'Keine Vorlage angegeben' }); return; }
  if (job.status !== 'conflict' || !job.file_data) { res.status(409).json({ error: 'Dieser Import wartet nicht auf eine Vorlagen-Auswahl' }); return; }
  await prisma.importLog.update({ where: { id: job.id }, data: { status: 'queued', template_id: templateId, updated_at: now() } });
  kickWorker();
  res.json({ success: true });
});

// KI-Zustimmung erteilen und Job erneut einreihen
router.post('/imports/:id/consent', async (req: Request, res: Response) => {
  const userId = getUserId(req);
  const job = await findOwn(req);
  if (!job) { res.status(404).json({ error: 'Import nicht gefunden' }); return; }
  const existing = await prisma.setting.findFirst({ where: { key: 'ai_import_allowed', userId } });
  if (existing) await prisma.setting.update({ where: { id: existing.id }, data: { value: 'true' } });
  else await prisma.setting.create({ data: { key: 'ai_import_allowed', value: 'true', userId } });
  // Alle anderen Jobs, die auf Zustimmung warten, gleich mitnehmen
  await prisma.importLog.updateMany({ where: { userId, status: 'ai_consent' }, data: { status: 'queued', updated_at: now() } });
  kickWorker();
  res.json({ success: true });
});

// Geprüfte PDF-Vorlage gefunden: Vorlage benutzen oder weiter per KI lesen
router.post('/imports/:id/pdf-template', async (req: Request, res: Response) => {
  const userId = getUserId(req);
  const job = await findOwn(req);
  if (!job) { res.status(404).json({ error: 'Import nicht gefunden' }); return; }
  const parserId = templateParserId(job);
  if (parserId === null) { res.status(409).json({ error: 'Dieser Import wartet nicht auf eine Vorlagen-Entscheidung' }); return; }
  const parser = await prisma.pdfParser.findFirst({ where: { id: parserId, userId } });
  const choice = String(req.body?.choice || '');
  if (!parser) {
    // Vorlage inzwischen gelöscht: einfach weiter per KI
    await prisma.importLog.update({ where: { id: job.id }, data: { status: 'queued', consent_reason: AI_ONCE_REASON, updated_at: now() } });
    kickWorker();
    res.json({ success: true });
    return;
  }
  switch (choice) {
    case 'template': {
      // Seit der Frage kann die Vorlage ihre Beweise verloren haben oder ausgeschaltet worden sein
      const samples = await prisma.pdfSample.findMany({ where: { parser_id: parser.id } });
      if (!['ready', 'learning'].includes(parser.status) || countProofs(parser, samples) < 1) {
        res.status(409).json({ error: 'Die Vorlage ist nicht mehr geprüft. Bitte diesen Auszug per KI lesen lassen.' });
        return;
      }
      await activateParser(parser.id);
      break;
    }
    case 'ai_once':
      // Nur dieser Auszug per KI, beim nächsten wird wieder gefragt
      await prisma.importLog.update({ where: { id: job.id }, data: { status: 'queued', consent_reason: AI_ONCE_REASON, updated_at: now() } });
      kickWorker();
      res.json({ success: true });
      return;
    case 'ai_today':
      await prisma.pdfParser.update({ where: { id: parser.id }, data: { ai_until_day: todayLocal(), updated_at: now() } });
      break;
    case 'ai_more': {
      const n = Math.max(1, Math.min(100, Number(req.body?.count) || 10));
      await prisma.pdfParser.update({ where: { id: parser.id }, data: { ai_runs_left: n, updated_at: now() } });
      break;
    }
    default:
      res.status(400).json({ error: 'Unbekannte Auswahl' });
      return;
  }
  await resumeTemplateJobs(userId, parser.id);
  res.json({ success: true });
});

// Erneut versuchen (nach Fehler)
router.post('/imports/:id/retry', async (req: Request, res: Response) => {
  const job = await findOwn(req);
  if (!job) { res.status(404).json({ error: 'Import nicht gefunden' }); return; }
  if (job.status !== 'error') { res.status(409).json({ error: 'Nur fehlgeschlagene Importe können wiederholt werden' }); return; }
  const next = job.preview_json ? 'confirmed' : job.file_data ? 'queued' : null;
  if (!next) { res.status(409).json({ error: 'Datei nicht mehr vorhanden. Bitte erneut hochladen.' }); return; }
  await prisma.importLog.update({ where: { id: job.id }, data: { status: next, error: null, updated_at: now() } });
  kickWorker();
  res.json({ success: true });
});

// Buchungen eines Imports
router.get('/imports/:id/transactions', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const job = await findOwn(req);
    if (!job) { res.status(404).json({ error: 'Import nicht gefunden' }); return; }
    const transactions = await prisma.transaction.findMany({
      where: await importScope(job, userId),
      orderBy: { bu_date: 'desc' },
      include: { account: { select: { bank: true, name: true } } },
    });
    const { file_data, preview_json, ...entry } = job;
    res.json({
      import: entry,
      transactions: transactions.map(({ account, ...t }) => ({ ...t, bank_name: account?.bank, account_name: account?.name })),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * Buchungen eines Imports: über import_id. Altbestand ohne import_id wird über
 * den Dateinamen gefunden, aber nur, wenn es genau einen Import mit diesem
 * Namen gibt — sonst würde „Umsaetze.csv“ alle Monate treffen.
 */
async function importScope(job: { id: number; filename: string | null }, userId: string): Promise<any> {
  const own = await prisma.transaction.count({ where: { import_id: job.id } });
  if (own === 0 && job.filename) {
    const sameName = await prisma.importLog.count({ where: { userId, filename: job.filename, status: 'done' } });
    if (sameName === 1) return { import_id: null, source_file: job.filename, account: { userId } };
  }
  // Der Job gehört dem Nutzer; ohne Kontofilter, damit auch alte Buchungen ohne Konto verschwinden
  return { import_id: job.id };
}

// Import verwerfen bzw. rückgängig machen
router.delete('/imports/:id', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const job = await findOwn(req);
    if (!job) { res.status(404).json({ error: 'Import nicht gefunden' }); return; }

    if (job.status !== 'done') {
      // Mit Bedingung schreiben: Der Worker kann den Job seit dem Lesen übernommen haben
      const discarded = await prisma.importLog.updateMany({
        where: { id: job.id, status: { notIn: ['importing', 'done'] } },
        data: { status: 'discarded', file_data: null, preview_json: null, updated_at: now() },
      });
      if (discarded.count === 0) { res.status(409).json({ error: 'Import läuft gerade' }); return; }
      // Ein abgebrochener Import kann schon Buchungen geschrieben haben: mit verwerfen
      const partial = await prisma.transaction.deleteMany({ where: { import_id: job.id } });
      res.json({ success: true, deleted_transactions: partial.count, filename: job.filename });
      return;
    }

    const where = await importScope(job, userId);
    // Was mit den Buchungen verschwindet, hat Spuren auf anderen Konten: automatisch gepaarte Gegenbuchungen
    // wären sonst weiter Umbuchungen auf ein Konto, auf dem das Gegenstück fehlt
    const going = await prisma.transaction.findMany({
      where, select: { id: true, account_id: true, transfer_account_id: true, amount: true, direction: true, bu_date: true },
    });
    const deleted = await prisma.transaction.deleteMany({ where });
    await prisma.importLog.delete({ where: { id: job.id } });
    await releaseTwins(going.filter(t => t.transfer_account_id != null), false, true);
    await demoteEmptiedAccounts(userId, [...new Set(going.map(t => t.account_id).filter((id): id is number => id != null))]);
    // Was über IBAN oder Namen zum Konto gehört, wird gleich wieder verknüpft
    await detectTransfers(userId).catch(e => console.error('Transfer-Erkennung fehlgeschlagen:', e));
    res.json({ success: true, deleted_transactions: deleted.count, filename: job.filename });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Einstellung: unauffällige Importe automatisch übernehmen
router.get('/settings/import-auto-approve', async (req: Request, res: Response) => {
  const s = await prisma.setting.findFirst({ where: { key: 'import_auto_approve', userId: getUserId(req) } });
  res.json({ enabled: s?.value === 'true' });
});

router.put('/settings/import-auto-approve', async (req: Request, res: Response) => {
  const userId = getUserId(req);
  const value = req.body?.enabled ? 'true' : 'false';
  const s = await prisma.setting.findFirst({ where: { key: 'import_auto_approve', userId } });
  if (s) await prisma.setting.update({ where: { id: s.id }, data: { value } });
  else await prisma.setting.create({ data: { key: 'import_auto_approve', value, userId } });
  res.json({ enabled: value === 'true' });
});

export { router as importRouter };
