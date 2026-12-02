import { Router, Request, Response } from 'express';
import multer from 'multer';
import { prisma } from './prisma.js';
import { enqueueImport, kickWorker, getProgress, ATTENTION_STATUSES, ACTIVE_STATUSES, type StoredPreview } from './importManager.js';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

const getUserId = (req: Request) => (req as any).userId as string;
const now = () => new Date().toISOString();

// Leichte Darstellung eines Jobs (ohne Datei und Vorschau)
const listSelect = {
  id: true, filename: true, status: true, bank: true, total: true, duplicates: true,
  records_imported: true, records_skipped: true, imported_at: true, created_at: true, updated_at: true,
  saldo_warning: true, ai_generated: true, error: true, consent_reason: true, matching_templates: true, file_size: true,
} as const;

function toDto(job: any) {
  const p = getProgress(job.id);
  return {
    ...job,
    matching_templates: job.matching_templates ? JSON.parse(job.matching_templates) : null,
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
    const attention = jobs.filter(j => (ATTENTION_STATUSES as string[]).includes(j.status)).length;
    const active = jobs.filter(j => (ACTIVE_STATUSES as string[]).includes(j.status)).length;
    res.json({ jobs: jobs.map(toDto), attention, active });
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
  return { import_id: job.id, account: { userId } };
}

// Import verwerfen bzw. rückgängig machen
router.delete('/imports/:id', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const job = await findOwn(req);
    if (!job) { res.status(404).json({ error: 'Import nicht gefunden' }); return; }

    if (job.status !== 'done') {
      if (job.status === 'importing') { res.status(409).json({ error: 'Import läuft gerade' }); return; }
      await prisma.importLog.update({ where: { id: job.id }, data: { status: 'discarded', file_data: null, preview_json: null, updated_at: now() } });
      res.json({ success: true, deleted_transactions: 0, filename: job.filename });
      return;
    }

    const where = await importScope(job, userId);
    const deleted = await prisma.transaction.deleteMany({ where });
    await prisma.importLog.delete({ where: { id: job.id } });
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
