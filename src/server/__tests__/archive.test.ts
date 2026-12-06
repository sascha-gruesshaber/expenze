import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { existsSync, readdirSync } from 'fs';
import zlib from 'zlib';
import { PassThrough } from 'stream';
import { createTestApp, api, cleanDatabase, USER } from './helpers.js';
import { prisma } from '../prisma.js';
import { invalidateTemplateCache } from '../parsers/registry.js';
import type { PdfLayout } from '../parsers/pdfLayout.js';
import type { ScriptResult } from '../parsers/pdfScript.js';

// ── Mocks: PDF-Layout und KI (keine echten Auszüge, keine echten Aufrufe) ─────

const ai = vi.hoisted(() => ({ extract: vi.fn() }));

const PDF_LAYOUT: PdfLayout = {
  pages: 1, width: 595,
  lines: [{ page: 1, y: 40, text: 'Musterbank eG   Kontoauszug 11/2026', items: [{ x: 60, x2: 120, text: 'Musterbank eG' }, { x: 380, x2: 470, text: 'Kontoauszug 11/2026' }] }],
};

vi.mock('../parsers/pdfLayout.js', async (orig) => {
  const actual: any = await orig();
  return { ...actual, extractPdfLayout: vi.fn(async () => PDF_LAYOUT) };
});

vi.mock('../pdfAi.js', async (orig) => {
  const actual: any = await orig();
  return { ...actual, extractWithModel: ai.extract, writeScript: vi.fn(async () => { throw new Error('kein Skript im Test'); }) };
});

import { archiveImport, archiveRoot, describeDocument, downloadName, safeName, zipEntryName } from '../archive.js';
import { cleanStatement } from '../parsers/pdfScript.js';
import { backgroundIdle } from '../pdfLearning.js';
import { ZipWriter } from '../zip.js';

// ── CSV-Vorlage und Testdaten (erfunden) ─────────────────────────────────────

const HEADER = 'IBAN Auftragskonto;Bankname Auftragskonto;Buchungstag;Name Zahlungsbeteiligter;Buchungstext;Verwendungszweck;Betrag';
const IBAN_GIRO = 'DE00370400440532013000';
const IBAN_SPAR = 'DE00370400440532013999';

const csv = (iban: string, rows: [string, string, string][]) =>
  [HEADER, ...rows.map(([date, name, amount]) => `${iban};Testbank;${date};${name};Lastschrift;Einkauf;${amount}`)].join('\n');

const NOVEMBER = csv(IBAN_GIRO, [['03.11.2026', 'REWE', '-42,50'], ['28.11.2026', 'Stadtwerke', '-80,00']]);
const DEZEMBER = csv(IBAN_GIRO, [['30.12.2026', 'REWE', '-12,00'], ['02.01.2027', 'Bäcker', '-3,20']]);
const SPAR_2025 = csv(IBAN_SPAR, [['15.06.2025', 'Zinsen', '4,11']]);

async function drain() {
  const { drainWorker } = await import('../importManager.js');
  await drainWorker();
  await backgroundIdle();
}

/** Datei hochladen und den Import abschließen; liefert die Import-ID. */
async function importFile(content: string | Buffer, name: string): Promise<number> {
  const res = await api().post('/api/imports').attach('files', Buffer.from(content), name);
  expect(res.status).toBe(200);
  const id = res.body.jobs[0].id as number;
  await drain();
  const job = await prisma.importLog.findUniqueOrThrow({ where: { id } });
  if (job.status === 'needs_review') {
    await api().post(`/api/imports/${id}/confirm`).send({});
    await drain();
  }
  expect((await prisma.importLog.findUniqueOrThrow({ where: { id } })).status).toBe('done');
  return id;
}

const archiveFiles = () => (existsSync(`${archiveRoot()}/${USER}`) ? readdirSync(`${archiveRoot()}/${USER}`) : []);

/** ZIP lesen: Inhaltsverzeichnis am Ende, dann jede Datei auspacken. */
function unzip(buf: Buffer): Record<string, Buffer> {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(end + 10);
  let pos = buf.readUInt32LE(end + 16);
  const out: Record<string, Buffer> = {};
  for (let i = 0; i < count; i++) {
    expect(buf.readUInt32LE(pos)).toBe(0x02014b50);
    const method = buf.readUInt16LE(pos + 10);
    const crc = buf.readUInt32LE(pos + 16);
    const size = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const local = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    const dataStart = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(dataStart, dataStart + size);
    const data = method === 8 ? zlib.inflateRawSync(raw) : Buffer.from(raw);
    expect(zlib.crc32(data)).toBe(crc);
    out[name] = data;
    pos += 46 + nameLen;
  }
  return out;
}

beforeAll(async () => {
  await createTestApp();
});

beforeEach(async () => {
  await backgroundIdle();
  await cleanDatabase();
  await api().post('/api/reset/transactions');
  ai.extract.mockReset();
  await prisma.bankTemplate.upsert({
    where: { id: 'test-archiv' },
    update: {},
    create: {
      id: 'test-archiv', name: 'Test Archiv', is_builtin: false, enabled: true, userId: USER,
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      config: JSON.stringify({
        detection: { headerStartsWith: HEADER },
        csv: { delimiter: ';', minColumnsPerRow: 5 },
        columns: {
          iban: { column: 'IBAN Auftragskonto' }, bank_name: { column: 'Bankname Auftragskonto' }, bu_date: { column: 'Buchungstag' },
          type: { column: 'Buchungstext' }, counterparty: { column: 'Name Zahlungsbeteiligter' }, purpose: { column: 'Verwendungszweck' },
          amount: { column: 'Betrag' },
        },
        descriptionTemplate: '{type} {purpose}',
        hashFields: ['iban', 'bu_date', 'amount', 'direction', 'counterparty'],
      }),
    },
  });
  invalidateTemplateCache();
});

describe('Titel und Zeitraum', () => {
  it('bildet den Titel aus Art und Zeitraum, wenn das Dokument keinen nennt', () => {
    expect(describeDocument('pdf', ['2026-11-03', '2026-11-28'])).toEqual({ title: 'Kontoauszug November 2026', title_from_document: false, period_from: '2026-11-03', period_to: '2026-11-28' });
    expect(describeDocument('csv', ['2026-10-01', null, '2026-11-15']).title).toBe('Umsätze 01.10.2026 – 15.11.2026');
    expect(describeDocument('camt', [])).toEqual({ title: 'Umsätze', title_from_document: false, period_from: null, period_to: null });
  });

  it('nimmt Überschrift und Zeitraum aus dem Auszug, den Zeitraum aber nur, wenn die Buchungen darin liegen', () => {
    const st = { title: 'Kontoauszug 11/2026', from: '2026-11-01', to: '2026-11-30' };
    expect(describeDocument('pdf', ['2026-11-03', '2026-11-28'], st)).toEqual({ title: 'Kontoauszug 11/2026', title_from_document: true, period_from: '2026-11-01', period_to: '2026-11-30' });
    // Falsch gelesener Zeitraum (Buchung liegt außerhalb): erste bis letzte Buchung
    expect(describeDocument('pdf', ['2026-11-03', '2026-12-02'], st)).toMatchObject({ title: 'Kontoauszug 11/2026', period_from: '2026-11-03', period_to: '2026-12-02' });
    expect(describeDocument('pdf', ['2026-11-03'], { title: null, from: '2026-01-01', to: '2026-12-31' }).title).toBe('Kontoauszug 2026');
  });

  it('bereinigt, was KI oder Vorlage als Angaben zum Auszug liefern', () => {
    expect(cleanStatement({ title: '  Kontoauszug\n  Nr. 3  ', from: '2026-03-01', to: '2026-03-31' })).toEqual({ title: 'Kontoauszug Nr. 3', from: '2026-03-01', to: '2026-03-31' });
    expect(cleanStatement({ title: '12/2026', from: '2026-03-31', to: '2026-03-01' })).toEqual({ title: null, from: null, to: null });
    expect(cleanStatement({ title: 'x'.repeat(200), from: '31.03.2026', to: '2026-03-31' }).title).toHaveLength(80);
    expect(cleanStatement(undefined)).toEqual({ title: null, from: null, to: null });
    // Tage, die es nicht gibt, sind kein Zeitraum
    expect(cleanStatement({ title: 'Kontoauszug', from: '2026-02-01', to: '2026-02-31' })).toEqual({ title: 'Kontoauszug', from: null, to: null });
    expect(describeDocument('csv', ['2026-13-01', '2026-11-03', '2026-11-28'])).toMatchObject({ title: 'Umsätze November 2026', period_from: '2026-11-03', period_to: '2026-11-28' });
    // Unsichtbare Richtungs- und Steuerzeichen könnten einen Namen anders aussehen lassen, als er ist
    expect(cleanStatement({ title: 'Konto\u202eauszug\u0085 3' }).title).toBe('Konto auszug 3');
  });

  it('baut Dateinamen ohne Zeichen, die im Dateisystem stören', () => {
    expect(safeName('Konto: A/B "x" <1>?')).toBe('Konto- A-B -x- -1-');
    expect(safeName('fdp.\u202egnp')).toBe('fdp.gnp');
    // Auch nach dem Kürzen kein Punkt am Ende: Windows nimmt solche Ordnernamen nicht
    expect(safeName(`${'A'.repeat(59)}.de`, 60)).toBe('A'.repeat(59));
    const doc = { title: 'Kontoauszug 11/2026', filename: 'auszug.PDF', kind: 'pdf', period_to: '2026-11-30', account: { name: 'Giro ···3000' } };
    expect(downloadName(doc)).toBe('2026-11-30 Giro ···3000 Kontoauszug 11-2026.pdf');
    expect(zipEntryName(doc)).toBe('Giro ···3000/2026-11-30 Kontoauszug 11-2026.pdf');
    expect(zipEntryName({ ...doc, filename: 'x.mta', kind: 'mt940', account: null, period_to: null })).toBe('Ohne Konto/Kontoauszug 11-2026.mta');
  });
});

describe('ZIP', () => {
  it('schreibt ein lesbares Archiv, komprimiert nur, was kleiner wird, und hält Namen eindeutig', async () => {
    const out = new PassThrough();
    const chunks: Buffer[] = [];
    out.on('data', c => chunks.push(c));
    const zip = new ZipWriter(out);
    const text = Buffer.from('Buchungstag;Betrag\n'.repeat(200));
    const noise = Buffer.from(Array.from({ length: 300 }, (_, i) => (i * 7919) % 251));
    await zip.add('Giro/2026-11-30 Kontoauszug März.csv', text);
    await zip.add('Giro/2026-11-30 Kontoauszug März.csv', noise);
    await zip.finish();
    const files = unzip(Buffer.concat(chunks));
    expect(Object.keys(files)).toEqual(['Giro/2026-11-30 Kontoauszug März.csv', 'Giro/2026-11-30 Kontoauszug März (2).csv']);
    expect(files['Giro/2026-11-30 Kontoauszug März.csv'].equals(text)).toBe(true);
    expect(files['Giro/2026-11-30 Kontoauszug März (2).csv'].equals(noise)).toBe(true);
    expect(Buffer.concat(chunks).length).toBeLessThan(text.length);
  });

  it('verkraftet Datumswerte außerhalb des ZIP-Formats und einen Empfänger, der weg ist', async () => {
    const out = new PassThrough();
    const chunks: Buffer[] = [];
    out.on('data', c => chunks.push(c));
    const zip = new ZipWriter(out);
    await zip.add('a.csv', Buffer.from('a'), new Date('2108-01-31T12:00:00'));
    await zip.add('b.csv', Buffer.from('b'), new Date('kein Datum'));
    await zip.finish();
    expect(Object.keys(unzip(Buffer.concat(chunks)))).toEqual(['a.csv', 'b.csv']);

    // Abgebrochener Download: Das Schreiben endet mit einem Fehler, statt für immer zu warten
    const gone = new PassThrough();
    gone.destroy();
    await expect(new ZipWriter(gone).add('a.csv', Buffer.from('a'))).rejects.toThrow();
    const slow = new PassThrough({ highWaterMark: 1 });
    const pending = new ZipWriter(slow).add('a.csv', Buffer.alloc(100_000, 1));
    setTimeout(() => slow.destroy(), 20);
    await expect(pending).rejects.toThrow();
  });
});

describe('Archiv', () => {
  it('legt die Originaldatei nach dem Import ab, mit Konto, Zeitraum und gebildetem Titel', async () => {
    const id = await importFile(NOVEMBER, 'Umsätze November.csv');
    const job = await prisma.importLog.findUniqueOrThrow({ where: { id } });
    expect(job.file_data).toBeNull();
    expect(job.file_hash).toMatch(/^[0-9a-f]{64}$/);

    const res = await api().get('/api/archive?include_savings=true');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.documents).toHaveLength(1);
    const doc = res.body.documents[0];
    expect(doc).toMatchObject({
      title: 'Umsätze November 2026', title_from_document: false, filename: 'Umsätze November.csv', kind: 'csv',
      period_from: '2026-11-03', period_to: '2026-11-28', tx_count: 2, import_id: id, file_size: Buffer.byteLength(NOVEMBER),
    });
    expect(doc.account.name).toContain('3000');
    expect(res.body.total_size).toBe(doc.file_size);
    expect(archiveFiles()).toEqual([`${job.file_hash}.csv`]);

    const file = await api().get(`/api/archive/${doc.id}/file`).buffer(true).parse((r, cb) => { const c: Buffer[] = []; r.on('data', d => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); });
    expect(file.status).toBe(200);
    expect((file.body as Buffer).toString()).toBe(NOVEMBER);
    expect(file.headers['content-disposition']).toContain('attachment');
    expect(decodeURIComponent(file.headers['content-disposition'])).toContain('2026-11-28');
  });

  it('filtert nach Konto, Zeitraum und Suchtext', async () => {
    await importFile(NOVEMBER, 'november.csv');
    await importFile(DEZEMBER, 'dezember.csv');
    await importFile(SPAR_2025, 'sparkonto.csv');
    const spar = await prisma.bankAccount.findFirstOrThrow({ where: { iban: IBAN_SPAR } });
    await prisma.bankAccount.update({ where: { id: spar.id }, data: { account_type: 'savings', name: 'Tagesgeld' } });
    const giro = await prisma.bankAccount.findFirstOrThrow({ where: { iban: IBAN_GIRO } });
    const titles = async (qs: string) => (await api().get(`/api/archive${qs}`)).body.documents.map((d: any) => d.filename);

    // Standard wie überall: nur Alltagskonten
    expect(await titles('')).toEqual(['dezember.csv', 'november.csv']);
    expect(await titles('?include_savings=true')).toEqual(['dezember.csv', 'november.csv', 'sparkonto.csv']);
    expect(await titles(`?account_id=${spar.id}`)).toEqual(['sparkonto.csv']);
    expect(await titles(`?account_id=${giro.id}&year=2026`)).toEqual(['dezember.csv', 'november.csv']);
    // Der Dezember-Auszug reicht bis in den Januar: Er gehört zu beiden Jahren
    expect(await titles('?year=2027')).toEqual(['dezember.csv']);
    expect(await titles('?year=2026&month=11')).toEqual(['november.csv']);
    expect(await titles('?dateFrom=2026-12-01&dateTo=2026-12-31')).toEqual(['dezember.csv']);
    expect(await titles('?year=2025&include_savings=true')).toEqual(['sparkonto.csv']);
    expect(await titles('?include_savings=true&q=tagesgeld')).toEqual(['sparkonto.csv']);
    expect(await titles('?q=NOVEMBER')).toEqual(['november.csv']);
    expect(await titles('?account_id=abc')).toEqual([]);
    // „von“ nach „bis“: nichts, auch wenn ein Auszug beide Tage überspannt
    expect(await titles('?dateFrom=2027-01-01&dateTo=2026-12-31')).toEqual([]);
  });

  it('packt die gefilterten Auszüge in ein ZIP, ein Ordner je Konto', async () => {
    await importFile(NOVEMBER, 'november.csv');
    await importFile(SPAR_2025, 'sparkonto.csv');
    const res = await api().get('/api/archive/zip?include_savings=true').buffer(true).parse((r, cb) => { const c: Buffer[] = []; r.on('data', d => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/zip');
    const files = unzip(res.body as Buffer);
    const names = Object.keys(files).sort();
    expect(names).toHaveLength(2);
    expect(names[0]).toMatch(/3000\/2026-11-28 Umsätze November 2026\.csv$/);
    expect(names[1]).toMatch(/3999\/2025-06-15 Umsätze Juni 2025\.csv$/);
    expect(files[names[0]].toString()).toBe(NOVEMBER);

    expect((await api().get('/api/archive/zip?year=1999')).status).toBe(404);
  });

  it('hält eine doppelt importierte Datei nur einmal und entfernt sie erst mit dem letzten Import', async () => {
    const first = await importFile(NOVEMBER, 'november.csv');
    const second = await importFile(NOVEMBER, 'november-kopie.csv');
    expect(await prisma.document.count()).toBe(1);
    expect(archiveFiles()).toHaveLength(1);
    // Der Eintrag zeigt weiter auf den Import mit den Buchungen, nicht auf den, der nur Dubletten fand
    expect((await prisma.document.findFirstOrThrow()).import_id).toBe(first);
    // Auch ohne neue Buchung bleibt der Auszug bei seinem Konto
    const giro = await prisma.bankAccount.findFirstOrThrow({ where: { iban: IBAN_GIRO } });
    expect((await prisma.document.findFirstOrThrow()).account_id).toBe(giro.id);
    expect((await api().get(`/api/transactions/page?import_id=${first}&account=all`)).body.total).toBe(2);

    // Geht der erste Import, hält der zweite die Datei, und der Eintrag zeigt auf ihn
    await api().delete(`/api/imports/${first}`);
    expect((await prisma.document.findFirstOrThrow()).import_id).toBe(second);
    await api().delete(`/api/imports/${second}`);
    expect(await prisma.document.count()).toBe(0);
    expect(archiveFiles()).toEqual([]);
  });

  it('lässt keine Datei liegen, wenn der Import oder das Benutzerkonto inzwischen weg ist', async () => {
    const input = { importId: 999_999, filename: 'weg.csv', data: Buffer.from(NOVEMBER), dates: ['2026-11-03'], accountId: null, imported: 1 };
    // Import währenddessen rückgängig gemacht oder zurückgesetzt: Der Eintrag geht gleich wieder
    await archiveImport({ ...input, userId: USER });
    expect(await prisma.document.count()).toBe(0);
    expect(archiveFiles()).toEqual([]);
    // Benutzerkonto gelöscht: Der Eintrag lässt sich nicht anlegen, die Datei bleibt nicht zurück
    await expect(archiveImport({ ...input, userId: 'gibt-es-nicht' })).rejects.toThrow();
    expect(existsSync(`${archiveRoot()}/gibt-es-nicht`)).toBe(false);
  });

  it('gibt nur eigene Auszüge heraus und räumt beim Zurücksetzen auf', async () => {
    await importFile(NOVEMBER, 'november.csv');
    const doc = await prisma.document.findFirstOrThrow();
    await prisma.user.upsert({ where: { id: 'other' }, update: {}, create: { id: 'other', name: 'Other', email: 'other@example.com' } });
    await prisma.document.update({ where: { id: doc.id }, data: { userId: 'other' } });
    expect((await api().get(`/api/archive/${doc.id}/file`)).status).toBe(404);
    expect((await api().get('/api/archive?include_savings=true')).body.documents).toEqual([]);
    await prisma.document.update({ where: { id: doc.id }, data: { userId: USER } });

    expect((await api().post('/api/reset/transactions')).status).toBe(200);
    expect(await prisma.document.count()).toBe(0);
    expect(archiveFiles()).toEqual([]);
  });

  it('übernimmt bei PDFs Überschrift und Zeitraum, die die KI im Auszug gelesen hat', async () => {
    await prisma.setting.createMany({ data: [
      { userId: USER, key: 'openrouter_api_key', value: 'test' },
      { userId: USER, key: 'ai_import_allowed', value: 'true' },
    ] });
    const reference: ScriptResult = {
      account: { iban: IBAN_GIRO, bank: 'Musterbank eG' },
      statement: { title: 'Kontoauszug 11/2026', from: '2026-11-01', to: '2026-11-30' },
      opening_balance: 100, closing_balance: 57.5,
      transactions: [{ date: '2026-11-03', amount: -42.5, counterparty: 'REWE', type: 'Lastschrift' }],
    };
    // Ein Modell nennt keine Überschrift: Für das Archiv zählt das erste einige Modell, das eine nennt
    let call = 0;
    ai.extract.mockImplementation(async () => ({
      result: JSON.parse(JSON.stringify(call++ === 0 ? { ...reference, statement: { title: null, from: null, to: null } } : reference)),
      cost_usd: 0,
    }));

    await importFile(Buffer.from('%PDF-erfunden'), 'auszug_2026_011.pdf');
    const doc = await prisma.document.findFirstOrThrow({ include: { account: true } });
    expect(doc).toMatchObject({ kind: 'pdf', title: 'Kontoauszug 11/2026', title_from_document: true, period_from: '2026-11-01', period_to: '2026-11-30', tx_count: 1 });
    expect(doc.account?.iban).toBe(IBAN_GIRO);

    const res = await api().get(`/api/archive/${doc.id}/file`);
    expect(res.headers['content-type']).toContain('application/pdf');
    expect(res.headers['content-disposition']).toContain('inline');
    expect((await api().get(`/api/archive/${doc.id}/file?download=1`)).headers['content-disposition']).toContain('attachment');
  });
});
