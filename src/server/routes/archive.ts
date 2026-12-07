import { Router } from 'express';
import { prisma } from '../prisma.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { downloadName, readDocumentFile, zipEntryName } from '../archive.js';
import { NON_EVERYDAY_TYPES } from '../flows.js';
import { scopeFromQuery } from '../sqlHelpers.js';
import { HttpError, monthEnd } from '../util.js';
import { ZipWriter, ZIP_MAX_BYTES, ZIP_MAX_FILES } from '../zip.js';
import { idParam } from './http.js';

const router = Router();

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Zeitraum aus der Query (wie die globalen Filter): Jahr, Monat zusammen mit Jahr, von, bis. */
function periodFromQuery(q: Record<string, unknown>): { from?: string; to?: string } {
  const day = (v: unknown) => (typeof v === 'string' && ISO_DAY.test(v) ? v : undefined);
  let from = day(q.dateFrom), to = day(q.dateTo);
  const year = /^\d{4}$/.test(String(q.year ?? '')) ? String(q.year) : null;
  if (year) {
    const m = Number(q.month);
    const month = Number.isInteger(m) && m >= 1 && m <= 12 ? String(m).padStart(2, '0') : null;
    const start = `${year}-${month ?? '01'}-01`;
    const end = month ? monthEnd(`${year}-${month}`) : `${year}-12-31`;
    if (!from || start > from) from = start;
    if (!to || end < to) to = end;
  }
  return { from, to };
}

/**
 * Gemeinsamer Filter für Liste und Sammel-Download.
 * Query: year, month, dateFrom, dateTo, account_id, group_id, include_savings (wie bei den Buchungen), q (Titel, Dateiname, Konto).
 * Ein Auszug gehört zu einem Zeitraum, wenn er ihn berührt.
 */
async function findDocuments(query: Record<string, unknown>, userId: string) {
  const scope = await scopeFromQuery(query, userId);
  const where: Prisma.DocumentWhereInput = { userId };
  if (scope.accountIds?.length) where.account_id = { in: scope.accountIds };
  else {
    const account: Prisma.BankAccountWhereInput = { is_active: true, ...(scope.includeSavings ? {} : { account_type: { notIn: [...NON_EVERYDAY_TYPES] } }) };
    // Auszüge gelöschter Konten zeigt nur „Alle Konten“
    where.OR = scope.includeSavings ? [{ account }, { account_id: null }] : [{ account }];
  }
  const { from, to } = periodFromQuery(query);
  // Widersprüchlicher Zeitraum (von nach bis): nichts, wie bei den Buchungen
  if (from && to && from > to) return [];
  if (from) where.period_to = { gte: from };
  if (to) where.period_from = { lte: to };

  const rows = await prisma.document.findMany({
    where,
    orderBy: [{ period_to: 'desc' }, { id: 'desc' }],
    include: { account: { select: { id: true, name: true, bank: true } } },
  });
  // Suche in JavaScript: wenige Zeilen, und so zählen Umlaute und Großschreibung nicht
  const words = String(query.q ?? '').toLocaleLowerCase('de').split(/\s+/).filter(Boolean);
  if (!words.length) return rows;
  return rows.filter(d => {
    const text = [d.title, d.filename, d.account?.name, d.account?.bank].filter(Boolean).join(' ').toLocaleLowerCase('de');
    return words.every(w => text.includes(w));
  });
}

type Found = Awaited<ReturnType<typeof findDocuments>>[number];

const toDto = (d: Found) => ({
  id: d.id, title: d.title, title_from_document: d.title_from_document, filename: d.filename, kind: d.kind, file_size: d.file_size,
  period_from: d.period_from, period_to: d.period_to, tx_count: d.tx_count, import_id: d.import_id, created_at: d.created_at,
  account: d.account, download_name: downloadName(d),
});

// Archivierte Auszüge, neueste zuerst
router.get('/archive', async (req, res) => {
  const documents = await findDocuments(req.query, req.userId);
  res.json({
    documents: documents.map(toDto),
    total_size: documents.reduce((s, d) => s + d.file_size, 0),
    // Ob es überhaupt etwas im Archiv gibt (für den leeren Zustand: nichts archiviert oder nur weggefiltert)
    total: await prisma.document.count({ where: { userId: req.userId } }),
  });
});

// Alle Auszüge des Filters als ZIP, ein Ordner je Konto
router.get('/archive/zip', async (req, res) => {
  const documents = await findDocuments(req.query, req.userId);
  if (!documents.length) throw new HttpError(404, 'Zu diesem Filter liegt nichts im Archiv.');
  if (documents.length > ZIP_MAX_FILES || documents.reduce((s, d) => s + d.file_size, 0) > ZIP_MAX_BYTES) {
    throw new HttpError(400, 'Das sind zu viele Auszüge für eine ZIP-Datei. Schränke Zeitraum oder Konto ein.');
  }
  const { from, to } = periodFromQuery(req.query);
  const label = from && to && from.slice(0, 4) === to.slice(0, 4) ? from.slice(0, 4) : new Date().toISOString().slice(0, 10);
  // Ohne Umlaute: Alte Programme zeigen sonst „Kontoausz?ge“
  res.attachment(`expenze-kontoauszuege-${label}.zip`);
  res.setHeader('Content-Type', 'application/zip');
  // Bricht der Download ab, hört das Packen auf, ohne dass daraus ein Fehler wird
  let gone = false;
  res.on('close', () => { if (!res.writableEnded) gone = true; });
  const zip = new ZipWriter(res);
  try {
    for (const d of documents) {
      if (gone) return;
      const data = await readDocumentFile(d);
      // Fehlt eine Datei im Archivordner, soll der Rest trotzdem ankommen
      if (!data) { console.error(`[Archiv] Datei fehlt: Dokument ${d.id}`); continue; }
      const day = d.period_to ?? d.created_at.slice(0, 10);
      await zip.add(zipEntryName(d), data, new Date(`${day}T12:00:00`));
    }
    await zip.finish();
    res.end();
  } catch (err) {
    if (gone || res.destroyed) return;
    throw err;
  }
});

// Ein Auszug: zum Ansehen (PDF im Browser) oder mit ?download=1 als Datei mit sprechendem Namen
router.get('/archive/:id/file', async (req, res) => {
  const doc = await prisma.document.findFirst({ where: { id: idParam(req), userId: req.userId }, include: { account: { select: { name: true } } } });
  if (!doc) throw new HttpError(404, 'Auszug nicht gefunden');
  const data = await readDocumentFile(doc);
  if (!data) throw new HttpError(404, 'Die Datei fehlt im Archivordner.');
  const name = downloadName(doc);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (doc.kind === 'pdf' && req.query.download !== '1') {
    res.setHeader('Content-Type', 'application/pdf');
    // encodeURIComponent lässt ' ( ) * stehen; in filename* (RFC 5987) müssen auch sie kodiert sein
    const encoded = encodeURIComponent(name).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encoded}`);
  } else {
    // Alles außer PDF nur als Download: Bankdateien werden nicht im Browser dargestellt
    res.attachment(name);
    res.setHeader('Content-Type', doc.kind === 'pdf' ? 'application/pdf' : 'application/octet-stream');
  }
  res.send(data);
});

export default router;
