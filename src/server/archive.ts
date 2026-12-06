/**
 * Archiv der Originaldateien: Nach einem abgeschlossenen Import bleibt die Datei im Archivordner liegen,
 * dazu ein `Document` mit Titel, Konto und Zeitraum zum Suchen, Filtern und Herunterladen.
 *
 * Ablage: ARCHIVE_DIR/<Nutzer>/<SHA-256>.<Endung>; ohne ARCHIVE_DIR der Ordner „archive“ neben der Datenbank.
 */
import crypto from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { prisma } from './prisma.js';
import type { StatementInfo } from './parsers/pdfScript.js';
import { isRealDay, nowIso } from './util.js';

export type DocumentKind = 'pdf' | 'csv' | 'mt940' | 'camt';

const KIND_BY_EXT: Record<string, DocumentKind> = { pdf: 'pdf', csv: 'csv', sta: 'mt940', mta: 'mt940', xml: 'camt' };
const EXT_BY_KIND: Record<DocumentKind, string> = { pdf: 'pdf', csv: 'csv', mt940: 'sta', camt: 'xml' };

/** Dateiendungen, die der Import lesen kann. */
export const IMPORT_EXTENSIONS = Object.keys(KIND_BY_EXT);

export const extOf = (filename: string) => (filename.includes('.') ? filename.toLowerCase().split('.').pop() || '' : '');

export function kindOf(filename: string): DocumentKind | null {
  return KIND_BY_EXT[extOf(filename)] ?? null;
}

export const sha256 = (data: Buffer | Uint8Array) => crypto.createHash('sha256').update(data).digest('hex');

// ── Ablage ───────────────────────────────────────────────────────────

export function archiveRoot(): string {
  const own = process.env.ARCHIVE_DIR?.trim();
  if (own) return path.resolve(own);
  const db = (process.env.DATABASE_URL || 'file:./data/banking.db').replace(/^file:/, '').replace(/\?.*$/, '');
  return path.resolve(path.dirname(db), 'archive');
}

/** Ordner eines Nutzers. Die ID kommt aus der Anmeldung; was kein schlichter Name ist, wird zum Hash. */
function userDir(userId: string): string {
  const safe = /^[A-Za-z0-9_-]{1,64}$/.test(userId) ? userId : crypto.createHash('sha256').update(userId).digest('hex').slice(0, 32);
  return path.join(archiveRoot(), safe);
}

function documentPath(doc: { userId: string; file_hash: string; kind: string }): string {
  if (!/^[0-9a-f]{64}$/.test(doc.file_hash)) throw new Error('Ungültiger Datei-Hash');
  return path.join(userDir(doc.userId), `${doc.file_hash}.${EXT_BY_KIND[doc.kind as DocumentKind] ?? 'bin'}`);
}

/** Datei eines Archiv-Eintrags; null, wenn sie im Archivordner fehlt. */
export async function readDocumentFile(doc: { userId: string; file_hash: string; kind: string }): Promise<Buffer | null> {
  try {
    return await fs.readFile(documentPath(doc));
  } catch (err: any) {
    if (err?.code === 'ENOENT') return null;
    throw err;
  }
}

// ── Titel und Zeitraum ───────────────────────────────────────────────

const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const de = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
const DAY_MS = 86_400_000;

/** „November 2026“ für einen Zeitraum innerhalb eines Monats, „2026“ für ein ganzes Jahr, sonst „01.10.2026 – 15.11.2026“. */
function periodLabel(from: string, to: string): string {
  if (from.slice(0, 7) === to.slice(0, 7)) return `${MONTHS[Number(from.slice(5, 7)) - 1]} ${from.slice(0, 4)}`;
  if (from.slice(0, 4) === to.slice(0, 4) && from.endsWith('-01-01') && to.endsWith('-12-31')) return from.slice(0, 4);
  return `${de(from)} – ${de(to)}`;
}

export interface DocumentMeta { title: string; title_from_document: boolean; period_from: string | null; period_to: string | null }

/**
 * Titel und Zeitraum eines Auszugs. Der Zeitraum reicht von der ersten bis zur letzten Buchung; nennt der Auszug
 * selbst einen, gilt der – aber nur, wenn alle Buchungen darin liegen (sonst wurde er falsch gelesen).
 * Ohne Überschrift aus dem Dokument wird der Titel aus Art und Zeitraum gebildet.
 */
export function describeDocument(kind: DocumentKind, dates: (string | null | undefined)[], statement?: StatementInfo | null): DocumentMeta {
  const days = dates.filter(isRealDay).sort();
  let from = days[0] ?? null;
  let to = days[days.length - 1] ?? null;
  if (isRealDay(statement?.from) && isRealDay(statement?.to) && statement.from <= statement.to
    && (Date.parse(statement.to) - Date.parse(statement.from)) / DAY_MS <= 400
    && (!from || (statement.from <= from && to! <= statement.to))) {
    from = statement.from;
    to = statement.to;
  }
  const title = statement?.title?.replace(/\s+/g, ' ').trim().slice(0, 80) || null;
  if (title) return { title, title_from_document: true, period_from: from, period_to: to };
  const what = kind === 'pdf' ? 'Kontoauszug' : 'Umsätze';
  return { title: from && to ? `${what} ${periodLabel(from, to)}` : what, title_from_document: false, period_from: from, period_to: to };
}

// ── Dateinamen zum Herunterladen ─────────────────────────────────────

/** Namensteil ohne Zeichen, die Windows, macOS oder ZIP-Programme nicht mögen. */
export function safeName(s: string, max = 80): string {
  return s.replace(/\p{Cf}/gu, '').replace(/[\\/:*?"<>|\u0000-\u001f\u007f-\u009f]+/g, '-').replace(/\s+/g, ' ').trim().replace(/^[.\s-]+|[.\s]+$/g, '').slice(0, max).replace(/[.\s]+$/, '');
}

interface NamedDocument { title: string; filename: string; kind: string; period_to: string | null; account?: { name: string } | null }

const downloadExt = (doc: NamedDocument) => {
  const ext = extOf(doc.filename);
  return KIND_BY_EXT[ext] === doc.kind ? ext : EXT_BY_KIND[doc.kind as DocumentKind] ?? 'bin';
};

/** „2026-11-30 Girokonto Kontoauszug 11-2026.pdf“: sortiert sich im Ordner nach Datum. */
export function downloadName(doc: NamedDocument): string {
  const parts = [doc.period_to, doc.account ? safeName(doc.account.name, 40) : null, safeName(doc.title)].filter(Boolean);
  return `${parts.join(' ') || 'Auszug'}.${downloadExt(doc)}`;
}

/** Pfad im ZIP: ein Ordner je Konto, darin „2026-11-30 Kontoauszug 11-2026.pdf“. */
export function zipEntryName(doc: NamedDocument): string {
  const folder = doc.account ? safeName(doc.account.name, 60) : 'Ohne Konto';
  return `${folder || 'Konto'}/${[doc.period_to, safeName(doc.title)].filter(Boolean).join(' ') || 'Auszug'}.${downloadExt(doc)}`;
}

// ── Schreiben und Aufräumen ──────────────────────────────────────────

export interface ArchiveInput {
  userId: string;
  importId: number;
  filename: string;
  data: Buffer | Uint8Array;
  fileHash?: string | null;
  /** Buchungstage aller Buchungen der Datei (auch der Dubletten) */
  dates: (string | null)[];
  /** Buchungen, die dieser Import neu angelegt hat (0 = nur Dubletten) */
  imported: number;
  statement?: StatementInfo | null;
  accountId: number | null;
}

/**
 * Datei eines abgeschlossenen Imports ins Archiv legen (der Import steht schon auf „done“, sein file_hash ist gesetzt).
 * Dieselbe Datei (gleicher Hash) gibt es dort nur einmal.
 */
export async function archiveImport(a: ArchiveInput): Promise<void> {
  const kind = kindOf(a.filename);
  if (!kind) return;
  const buffer = Buffer.from(a.data);
  const file_hash = a.fileHash || sha256(buffer);
  const file = documentPath({ userId: a.userId, file_hash, kind });
  await fs.mkdir(path.dirname(file), { recursive: true });
  // Erst daneben schreiben, dann umbenennen: Im Archiv liegt nie eine halbe Datei
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    await fs.writeFile(tmp, buffer);
    await fs.rename(tmp, file);
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }

  try {
    const meta = describeDocument(kind, a.dates, a.statement);
    const existing = await prisma.document.findUnique({ where: { userId_file_hash: { userId: a.userId, file_hash } } });
    if (!existing) {
      await prisma.document.create({
        data: {
          userId: a.userId, file_hash, filename: a.filename, file_size: buffer.length, kind, ...meta,
          account_id: a.accountId, tx_count: a.dates.length, import_id: a.importId, created_at: nowIso(),
        },
      });
    } else {
      // Noch einmal importiert: Angaben auffrischen, aber einen im Dokument gelesenen Titel nicht durch einen gebildeten ersetzen
      const keepTitle = existing.title_from_document && !meta.title_from_document;
      // Dieselben Bytes unter anderer Endung: Die alte Datei bliebe sonst ohne Eintrag liegen
      if (existing.kind !== kind) await fs.rm(documentPath(existing), { force: true }).catch(() => {});
      // Der Eintrag zeigt auf den Import, an dem die Buchungen hängen: Einer, der nur Dubletten fand, löst ihn nicht ab
      const keepImport = a.imported === 0 && existing.import_id != null
        && await prisma.importLog.count({ where: { id: existing.import_id, userId: a.userId, status: 'done' } }) > 0;
      await prisma.document.update({
        where: { id: existing.id },
        data: {
          filename: a.filename, file_size: buffer.length, kind,
          ...(keepTitle ? {} : { title: meta.title, title_from_document: meta.title_from_document }),
          period_from: meta.period_from, period_to: meta.period_to,
          account_id: a.accountId ?? existing.account_id, tx_count: a.dates.length,
          ...(keepImport ? {} : { import_id: a.importId }),
        },
      });
    }
  } catch (err) {
    // Ohne Eintrag (z. B. Benutzerkonto währenddessen gelöscht) darf auch die Datei nicht liegen bleiben
    await dropUnlisted(a.userId, file_hash, file);
    throw err;
  }
  // Wurde der Import währenddessen rückgängig gemacht oder alles zurückgesetzt, geht die Datei gleich wieder
  await releaseDocument(a.userId, file_hash);
  await dropUnlisted(a.userId, file_hash, file);
}

/** Datei entfernen, zu der es keinen Archiv-Eintrag gibt; ein dadurch leerer Nutzerordner geht mit. */
async function dropUnlisted(userId: string, file_hash: string, file: string): Promise<void> {
  const listed = await prisma.document.count({ where: { userId, file_hash } }).catch(() => 0);
  if (listed) return;
  await fs.rm(file, { force: true }).catch(err => console.error('[Archiv] Datei nicht gelöscht:', err.message));
  await fs.rmdir(path.dirname(file)).catch(() => {});
}

/**
 * Nach dem Rückgängigmachen eines Imports: Gibt es keinen abgeschlossenen Import der Datei mehr, geht sie aus dem
 * Archiv. Sonst zeigt der Eintrag danach auf den verbliebenen Import mit den meisten Buchungen.
 */
export async function releaseDocument(userId: string, fileHash: string | null): Promise<void> {
  if (!fileHash) return;
  const rest = await prisma.importLog.findMany({
    where: { userId, file_hash: fileHash, status: 'done' },
    orderBy: [{ records_imported: 'desc' }, { id: 'asc' }],
    select: { id: true },
  });
  if (rest.length) {
    await prisma.document.updateMany({
      where: { userId, file_hash: fileHash, OR: [{ import_id: null }, { import_id: { notIn: rest.map(r => r.id) } }] },
      data: { import_id: rest[0].id },
    });
    return;
  }
  const doc = await prisma.document.findUnique({ where: { userId_file_hash: { userId, file_hash: fileHash } } });
  if (!doc) return;
  await prisma.document.delete({ where: { id: doc.id } });
  await fs.rm(documentPath(doc), { force: true }).catch(err => console.error('[Archiv] Datei nicht gelöscht:', err.message));
}

/** Archivordner eines Nutzers leeren (nachdem seine Einträge gelöscht wurden). */
export async function removeArchiveFiles(userId: string): Promise<void> {
  await fs.rm(userDir(userId), { recursive: true, force: true }).catch(err => console.error('[Archiv] Ordner nicht gelöscht:', err.message));
}
