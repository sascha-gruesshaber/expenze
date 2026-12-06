import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { createTestApp, api, cleanDatabase } from './helpers.js';
import { prisma } from '../prisma.js';
import type { PdfLayout, PdfLine } from '../parsers/pdfLayout.js';
import type { ScriptResult } from '../parsers/pdfScript.js';

// ── Synthetischer Kontoauszug „Musterbank“ (keine echten Daten) ──────────────

interface FakeTx { day: number; text: string; name: string; amount: number }

function line(page: number, y: number, items: [number, string][]): PdfLine {
  const its = items.map(([x, text]) => ({ x, x2: x + text.length * 4.5, text }));
  return { page, y, items: its, text: its.map(i => i.text).join('   ') };
}

function statement(month: number, opening: number, txs: FakeTx[], header = 'Bu-Tag'): { layout: PdfLayout; reference: ScriptResult } {
  const mm = String(month).padStart(2, '0');
  const fmt = (n: number) => Math.abs(n).toLocaleString('de-DE', { minimumFractionDigits: 2 }) + (n < 0 ? ' S' : ' H');
  const lines: PdfLine[] = [
    line(1, 40, [[60, 'Musterbank eG'], [380, `Kontoauszug ${month}/2025`]]),
    line(1, 60, [[60, 'IBAN DE00 1234 5678 0000 0000 00']]),
    line(1, 90, [[60, header], [110, 'Vorgang'], [480, 'Betrag']]),
    line(1, 100, [[200, `alter Kontostand vom 01.${mm}.2025`], [480, fmt(opening)]]),
  ];
  let y = 120;
  for (const t of txs) {
    lines.push(line(1, y, [[60, `${String(t.day).padStart(2, '0')}.${mm}.`], [110, t.text], [480, fmt(t.amount)]]));
    lines.push(line(1, y + 10, [[110, t.name]]));
    y += 25;
  }
  const closing = Math.round((opening + txs.reduce((s, t) => s + t.amount, 0)) * 100) / 100;
  lines.push(line(1, y + 10, [[200, `neuer Kontostand vom 28.${mm}.2025`], [480, fmt(closing)]]));
  return {
    layout: { pages: 1, width: 595, lines },
    reference: {
      account: { iban: 'DE00123456780000000000', account_number: null, bank: 'Musterbank eG', holder: null },
      opening_balance: opening,
      closing_balance: closing,
      transactions: txs.map(t => ({ date: `2025-${mm}-${String(t.day).padStart(2, '0')}`, amount: t.amount, counterparty: t.name, type: t.text })),
    },
  };
}

/** Das Skript, das die (gemockte) KI für die Musterbank „schreibt“. */
const GOOD_SCRIPT = `
function parse(doc) {
  var year = null, opening = null, closing = null, txs = [], cur = null;
  doc.lines.forEach(function (l) {
    var m = l.text.match(/Kontoauszug \\d+\\/(\\d{4})/); if (m) year = Number(m[1]);
    m = l.text.match(/alter Kontostand.*?([\\d.,]+ [SH])$/); if (m) { opening = parseAmount(m[1]); return; }
    m = l.text.match(/neuer Kontostand.*?([\\d.,]+ [SH])$/); if (m) { closing = parseAmount(m[1]); return; }
    var d = l.items[0] && /^\\d{2}\\.\\d{2}\\.$/.test(l.items[0].text) ? l.items[0].text : null;
    if (d) { cur = { date: parseDate(d, year), type: l.items[1].text, amount: parseAmount(l.items[2].text) }; txs.push(cur); return; }
    if (cur && l.items[0] && l.items[0].x > 100 && l.items[0].x < 120 && !cur.counterparty) cur.counterparty = l.items[0].text;
  });
  return { account: { iban: 'DE00123456780000000000', bank: 'Musterbank eG' }, opening_balance: opening, closing_balance: closing, transactions: txs };
}`;

/** Fehlerhaftes Skript: vergisst das Vorzeichen (S/H). */
const BAD_SCRIPT = GOOD_SCRIPT.replace('amount: parseAmount(l.items[2].text)', 'amount: Math.abs(parseAmount(l.items[2].text))');

const statements = [
  statement(3, 1000, [{ day: 3, text: 'Lastschrift', name: 'Stadtwerke', amount: -80.5 }, { day: 15, text: 'Gutschrift', name: 'Arbeitgeber', amount: 2500 }, { day: 20, text: 'Kartenzahlung', name: 'Baeckerei', amount: -12.4 }]),
  statement(4, 3407.1, [{ day: 2, text: 'Lastschrift', name: 'Versicherung', amount: -45 }, { day: 9, text: 'Kartenzahlung', name: 'Markt', amount: -63.27 }]),
  statement(5, 3298.83, [{ day: 5, text: 'Gutschrift', name: 'Erstattung', amount: 19.99 }, { day: 11, text: 'Lastschrift', name: 'Telefon', amount: -29.99 }, { day: 25, text: 'Gutschrift', name: 'Arbeitgeber', amount: 2500 }]),
  statement(6, 5788.83, [{ day: 1, text: 'Lastschrift', name: 'Miete', amount: -950 }]),
  // Neues Layout derselben Bank: andere Spaltenüberschrift, das Skript liest trotzdem etwas Plausibles
  statement(7, 4838.83, [{ day: 4, text: 'Lastschrift', name: 'Stadtwerke', amount: -80.5 }], 'Buchungstag'),
];

/** Layout-Merkmale, wie sie das Modell vorschlägt: eines trifft auf die Musterbank zu, eines nicht. */
const ANCHORS = [
  { pattern: '^Bu-Tag$', x_min: 55, x_max: 65, description: 'Spalte Bu-Tag links' },
  { pattern: '^Soll$', x_min: 470, x_max: 490, description: 'Spalte Soll rechts' },
];

// ── Mocks: Layout-Extraktion und KI ──────────────────────────────────────────

const ai = vi.hoisted(() => ({
  extract: vi.fn(),
  write: vi.fn(),
  repair: vi.fn(),
}));

vi.mock('../parsers/pdfLayout.js', async (orig) => {
  const actual: any = await orig();
  // Testdateien enthalten nur den Index des synthetischen Auszugs
  return { ...actual, extractPdfLayout: vi.fn(async (buf: Buffer) => statements[Number(buf.toString())].layout) };
});

vi.mock('../pdfAi.js', async (orig) => {
  const actual: any = await orig();
  return {
    ...actual,
    extractWithModel: ai.extract,
    writeScript: ai.write,
    repairScript: ai.repair,
  };
});

import { readPdfForImport, backgroundIdle, startReverify } from '../pdfLearning.js';
import { runPdfScript } from '../parsers/pdfScript.js';
import { compare, consensus, saldoCheck } from '../parsers/pdfCompare.js';

const USER = 'test-user-id';

/** Modelle lesen korrekt, außer `wrongModel` (lässt die letzte Buchung weg). */
function modelsRead(wrongModel?: string) {
  ai.extract.mockImplementation(async (_u: string, model: string, layout: PdfLayout) => {
    const idx = statements.findIndex(s => s.layout === layout || s.layout.lines[0].text === layout.lines[0].text);
    const ref = statements[idx].reference;
    const result = model === wrongModel ? { ...ref, transactions: ref.transactions.slice(0, -1) } : ref;
    return { result: JSON.parse(JSON.stringify(result)), cost_usd: 0.001 };
  });
}

beforeAll(async () => {
  await createTestApp();
});

beforeEach(async () => {
  await backgroundIdle();
  await cleanDatabase();
  await prisma.setting.create({ data: { userId: USER, key: 'openrouter_api_key', value: 'test' } });
  ai.extract.mockReset(); ai.write.mockReset(); ai.repair.mockReset();
});

describe('Sandbox für Parser-Skripte', () => {
  it('liefert das Ergebnis eines Skripts und stellt Hilfsfunktionen bereit', async () => {
    const r = await runPdfScript(GOOD_SCRIPT, statements[0].layout);
    expect(r.transactions).toHaveLength(3);
    expect(r.transactions[0]).toMatchObject({ date: '2025-03-03', amount: -80.5, counterparty: 'Stadtwerke' });
    expect(saldoCheck(r).ok).toBe(true);
  });

  it('bricht Endlosschleifen ab und hat keinen Zugriff auf Node', async () => {
    await expect(runPdfScript('function parse(doc) { while (true) {} }', statements[0].layout)).rejects.toThrow(/Zeitlimit/);
    await expect(runPdfScript('function parse(doc) { return require("fs"); }', statements[0].layout)).rejects.toThrow(/Skriptfehler/);
    await expect(runPdfScript('function parse(doc) { return { transactions: [{ date: "2025-01-01", amount: process.env.X }] }; }', statements[0].layout)).rejects.toThrow();
  });

  it('versteht deutsche Beträge und Datumsangaben', async () => {
    const r = await runPdfScript(`function parse(doc) { return { transactions: [
      { date: parseDate('01.07.', 2025), amount: parseAmount('1.234,56 S') },
      { date: parseDate('31.12.24'), amount: parseAmount('+7.494,67 €') },
      { date: parseDate('02.01.2026'), amount: parseAmount('751,58-') },
    ] }; }`, statements[0].layout);
    expect(r.transactions.map(t => [t.date, t.amount])).toEqual([['2025-07-01', -1234.56], ['2024-12-31', 7494.67], ['2026-01-02', -751.58]]);
  });
});

describe('Vergleich und Konsens', () => {
  it('erkennt fehlende Buchungen und abweichende Daten', () => {
    const ref = statements[0].reference;
    const missing = { ...ref, transactions: ref.transactions.slice(1) };
    const shifted = { ...ref, transactions: ref.transactions.map((t, i) => (i === 0 ? { ...t, date: '2025-03-04' } : t)) };
    expect(compare(ref, ref).equal).toBe(true);
    expect(compare(ref, missing).only_a).toHaveLength(1);
    expect(compare(ref, shifted).date_shifts).toHaveLength(1);
  });

  it('braucht zwei übereinstimmende Modelle mit stimmender Saldo-Probe', () => {
    const ref = statements[0].reference;
    const wrong = { ...ref, transactions: ref.transactions.slice(1) };
    expect(consensus([{ label: 'a', result: ref }, { label: 'b', result: wrong }]).result).toBeNull();
    const c = consensus([{ label: 'a', result: ref }, { label: 'b', result: wrong }, { label: 'c', result: ref }]);
    expect(c.agreed.map(x => x.label)).toEqual(['a', 'c']);
  });
});

describe('Lernender PDF-Import', () => {
  it('lernt ein Skript, sammelt Beweise und liest nach Freischaltung ohne KI', async () => {
    await api().put('/api/settings/pdf-ai').send({ proofsRequired: 3 });
    modelsRead('openai/gpt-6-luna');
    ai.write.mockResolvedValue({ script: BAD_SCRIPT, name: 'Musterbank Girokonto', keywords: ['Musterbank', 'Bu-Tag'], anchors: ANCHORS, cost_usd: 0.01, model: 'coder' });
    ai.repair.mockResolvedValue({ script: GOOD_SCRIPT, name: 'Musterbank Girokonto', keywords: ['Musterbank'], anchors: [], cost_usd: 0.01, model: 'coder' });

    // Erster Auszug: Modelle einigen sich (2 von 3), Skript wird geschrieben und repariert
    const first = await readPdfForImport(USER, Buffer.from('0'), 'maerz.pdf', { aiAllowed: true });
    expect(first.needsConsent).toBeFalsy();
    if (first.needsConsent || first.templateChoice) throw new Error('erwartet ein gelesenes Ergebnis');
    expect(first.info.mode).toBe('consensus');
    expect(first.info.models?.filter(m => m.agreed)).toHaveLength(2);
    expect(first.result.transactions).toHaveLength(3);
    await backgroundIdle();

    let list = (await api().get('/api/pdf-parsers')).body;
    expect(list.parsers).toHaveLength(1);
    expect(list.parsers[0]).toMatchObject({ name: 'Musterbank Girokonto', status: 'learning', version: 2, proofs: 1 });
    // Nur Merkmale, die auf den korrekt gelesenen Auszügen zutreffen, bleiben
    expect(list.parsers[0].anchors.map((a: any) => a.pattern)).toEqual(['^Bu-Tag$']);
    expect(ai.repair).toHaveBeenCalledTimes(1);

    await readPdfForImport(USER, Buffer.from('1'), 'april.pdf', { aiAllowed: true });
    await backgroundIdle();
    await readPdfForImport(USER, Buffer.from('2'), 'mai.pdf', { aiAllowed: true });
    await backgroundIdle();
    list = (await api().get('/api/pdf-parsers')).body;
    expect(list.parsers[0]).toMatchObject({ status: 'ready', proofs: 3, samples: 3 });
    expect(ai.write).toHaveBeenCalledTimes(1); // kein zweites Skript für dasselbe Layout

    // Nächster Auszug: Die geprüfte Vorlage passt, der Nutzer wird gefragt statt wieder die KI zu bemühen
    ai.extract.mockClear();
    const question = await readPdfForImport(USER, Buffer.from('3'), 'juni.pdf', { aiAllowed: true });
    expect(question.templateChoice?.parser_id).toBe(list.parsers[0].id);
    expect(ai.extract).not.toHaveBeenCalled();

    const ok = await api().post(`/api/pdf-parsers/${list.parsers[0].id}/activate`);
    expect(ok.status).toBe(200);

    // Ab jetzt: nur Skript, keine KI – auch ohne KI-Zustimmung
    ai.extract.mockClear();
    const scripted = await readPdfForImport(USER, Buffer.from('3'), 'juni.pdf', { aiAllowed: false });
    if (scripted.needsConsent || scripted.templateChoice) throw new Error('erwartet ein gelesenes Ergebnis');
    expect(scripted.info.mode).toBe('script');
    expect(scripted.result.transactions).toHaveLength(1);
    expect(ai.extract).not.toHaveBeenCalled();
  });

  it('wählt unter freigeschalteten Skripten das passende; ein Fehlgriff führt nicht zu „Prüfung nötig“', async () => {
    const ts = new Date().toISOString();
    // Allgemeine Begriffe passen, Skript liest aber nichts (andere Bank)
    const other = await prisma.pdfParser.create({ data: {
      userId: USER, name: 'Andere Bank', keywords: JSON.stringify(['Bu-Tag']), script: 'function parse(doc) { return { transactions: [] }; }',
      version: 1, status: 'active', created_at: ts, updated_at: ts,
    } });
    // Richtiges Skript ohne Erkennungsbegriffe: wird genommen, weil die Saldo-Probe aufgeht
    const right = await prisma.pdfParser.create({ data: {
      userId: USER, name: 'Musterbank', keywords: '[]', script: GOOD_SCRIPT, version: 1, status: 'active', created_at: ts, updated_at: ts,
    } });
    const r = await readPdfForImport(USER, Buffer.from('1'), 'april.pdf', { aiAllowed: false });
    if (r.needsConsent || r.templateChoice) throw new Error('erwartet ein gelesenes Ergebnis');
    expect(r.info.parser?.id).toBe(right.id);
    expect((await prisma.pdfParser.findUnique({ where: { id: other.id } }))!.status).toBe('active');

    // Liest keines der Skripte den Auszug, braucht das Skript mit passenden Begriffen eine Prüfung
    await prisma.pdfParser.update({ where: { id: right.id }, data: { status: 'disabled' } });
    const none = await readPdfForImport(USER, Buffer.from('2'), 'mai.pdf', { aiAllowed: false });
    expect(none.needsConsent).toBe(true);
    expect((await prisma.pdfParser.findUnique({ where: { id: other.id } }))!.status).toBe('attention');
  });

  it('fragt ohne freigeschaltetes Skript nach KI-Zustimmung', async () => {
    const r = await readPdfForImport(USER, Buffer.from('0'), 'maerz.pdf', { aiAllowed: false });
    expect(r.needsConsent).toBe(true);
  });

  it('nutzt keine Referenz, wenn die Modelle uneinig sind', async () => {
    ai.extract.mockImplementation(async (_u: string, model: string) => {
      const ref = statements[0].reference;
      const n = model.length % 3; // jedes Modell liest etwas anderes
      return { result: { ...ref, transactions: ref.transactions.slice(0, n + 1) }, cost_usd: 0 };
    });
    await api().put('/api/settings/pdf-ai').send({ verifyModels: ['a/x', 'b/xy', 'c/xyz'] });
    const r = await readPdfForImport(USER, Buffer.from('0'), 'maerz.pdf', { aiAllowed: true });
    if (r.needsConsent || r.templateChoice) throw new Error('erwartet ein gelesenes Ergebnis');
    expect(r.info.mode).toBe('single');
    await backgroundIdle();
    expect(ai.write).not.toHaveBeenCalled();
    const list = (await api().get('/api/pdf-parsers')).body;
    expect(list.unassigned[0].status).toBe('disputed');
  });

  it('„Mit KI nachprüfen“ prüft per Skript gelesene Auszüge nach und repariert bei Abweichung', async () => {
    // Freigeschaltetes, aber fehlerhaftes Skript: Saldo-Probe geht auf, das Jahr ist aber falsch
    const wrongYear = GOOD_SCRIPT.replace('parseDate(d, year)', 'parseDate(d, year - 1)');
    const parser = await prisma.pdfParser.create({ data: {
      userId: USER, name: 'Musterbank', keywords: JSON.stringify(['Musterbank']), script: wrongYear, version: 1, status: 'active',
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    } });
    const r = await readPdfForImport(USER, Buffer.from('1'), 'april.pdf', { aiAllowed: false });
    if (r.needsConsent || r.templateChoice) throw new Error('erwartet ein gelesenes Ergebnis');
    expect(r.info.mode).toBe('script');

    modelsRead();
    ai.repair.mockResolvedValue({ script: GOOD_SCRIPT, name: 'Musterbank', keywords: [], anchors: [], cost_usd: 0.01, model: 'coder' });
    startReverify(parser.id);
    await backgroundIdle();
    const detail = (await api().get(`/api/pdf-parsers/${parser.id}`)).body;
    expect(detail.samples[0].status).toBe('agreed');
    expect(detail.version).toBe(2);
    expect(detail.status).toBe('active');
    expect(detail.history[0].version).toBe(1);
    expect(detail.samples[0].check).toMatchObject({ equal: true, current: true });
  });
  it('benutzt ein Skript nicht, wenn Layout-Merkmale fehlen (Layout geändert)', async () => {
    const ts = new Date().toISOString();
    const parser = await prisma.pdfParser.create({ data: {
      userId: USER, name: 'Musterbank', keywords: JSON.stringify(['Musterbank']), anchors: JSON.stringify([ANCHORS[0]]),
      script: GOOD_SCRIPT, version: 1, status: 'active', created_at: ts, updated_at: ts,
    } });
    // Bekanntes Layout: Merkmal vorhanden, Skript liest
    const ok = await readPdfForImport(USER, Buffer.from('3'), 'juni.pdf', { aiAllowed: false });
    expect(ok.needsConsent).toBeFalsy();

    // Das Skript würde den neuen Auszug sogar mit stimmender Saldo-Probe lesen, das Merkmal fehlt aber
    expect(saldoCheck(await runPdfScript(GOOD_SCRIPT, statements[4].layout)).ok).toBe(true);
    const changed = await readPdfForImport(USER, Buffer.from('4'), 'juli.pdf', { aiAllowed: false });
    expect(changed.needsConsent).toBe(true);
    const p = (await prisma.pdfParser.findUnique({ where: { id: parser.id } }))!;
    expect(p.status).toBe('attention');
    expect(p.last_error).toMatch(/Layout geändert\? Nicht gefunden: Spalte Bu-Tag links/);
  });

  it('verlangt die Saldo-Probe: ein Skript ohne Anfangs-/Endsaldo wird nicht benutzt', async () => {
    const noBalances = GOOD_SCRIPT.replace('opening_balance: opening, closing_balance: closing', 'opening_balance: null, closing_balance: null');
    const ts = new Date().toISOString();
    const parser = await prisma.pdfParser.create({ data: {
      userId: USER, name: 'Musterbank', keywords: JSON.stringify(['Musterbank']), script: noBalances, version: 1, status: 'active', created_at: ts, updated_at: ts,
    } });
    const r = await readPdfForImport(USER, Buffer.from('1'), 'april.pdf', { aiAllowed: false });
    expect(r.needsConsent).toBe(true);
    const p = (await prisma.pdfParser.findUnique({ where: { id: parser.id } }))!;
    expect(p.status).toBe('attention');
    expect(p.last_error).toMatch(/Anfangs- oder Endsaldo nicht erkannt/);
  });
  it('Freischalten geht schon ab einem Beweis, ohne Beweis nicht', async () => {
    const ts = new Date().toISOString();
    const parser = await prisma.pdfParser.create({ data: {
      userId: USER, name: 'Musterbank', keywords: '[]', script: GOOD_SCRIPT, version: 1, status: 'learning', created_at: ts, updated_at: ts,
    } });
    expect((await api().post(`/api/pdf-parsers/${parser.id}/activate`)).status).toBe(400);
    await prisma.pdfSample.create({ data: {
      userId: USER, file_hash: 'h1', filename: 'maerz.pdf', layout_json: JSON.stringify(statements[0].layout), parser_id: parser.id,
      status: 'agreed', reference_json: JSON.stringify(statements[0].reference),
      check_json: JSON.stringify({ version: 1, equal: true, saldo_ok: true, summary: '', at: ts }), created_at: ts, updated_at: ts,
    } });
    expect((await api().post(`/api/pdf-parsers/${parser.id}/activate`)).status).toBe(200);
    expect((await prisma.pdfParser.findUnique({ where: { id: parser.id } }))!.status).toBe('active');
  });
});

describe('Rückfrage beim Import, wenn eine geprüfte Vorlage passt', () => {
  async function drain() {
    const { drainWorker } = await import('../importManager.js');
    await drainWorker();
    await backgroundIdle();
  }
  async function jobs() {
    const res = await api().get('/api/imports');
    return res.body as { jobs: any[]; attention: number; templates_ready: any[] };
  }
  /** Geprüfte Vorlage mit 5 Beweisen (Standard-Schwelle) */
  async function readyParser() {
    const ts = new Date().toISOString();
    const parser = await prisma.pdfParser.create({ data: {
      userId: USER, name: 'Musterbank Girokonto', keywords: JSON.stringify(['Musterbank']), anchors: JSON.stringify([ANCHORS[0]]),
      script: GOOD_SCRIPT, version: 1, status: 'ready', created_at: ts, updated_at: ts,
    } });
    for (let i = 0; i < 5; i++) {
      const st = statements[i % 4];
      await prisma.pdfSample.create({ data: {
        userId: USER, file_hash: `beweis-${i}`, filename: `beweis-${i}.pdf`, layout_json: JSON.stringify(st.layout), parser_id: parser.id,
        status: 'agreed', reference_json: JSON.stringify(st.reference),
        check_json: JSON.stringify({ version: 1, equal: true, saldo_ok: true, summary: '', at: ts }), created_at: ts, updated_at: ts,
      } });
    }
    return parser;
  }

  beforeEach(async () => {
    await prisma.setting.create({ data: { userId: USER, key: 'ai_import_allowed', value: 'true' } });
    modelsRead();
  });

  it('wartet auf die Entscheidung und liest nach „Vorlage benutzen“ alle wartenden Auszüge per Skript', async () => {
    const parser = await readyParser();
    // Ohne laufenden Import: Hinweis auf die bereite Vorlage
    let list = await jobs();
    expect(list.templates_ready).toMatchObject([{ parser_id: parser.id, proofs: 5, proofs_required: 5 }]);
    expect(list.attention).toBe(1);

    await api().post('/api/imports').attach('files', Buffer.from('2'), 'mai.pdf').attach('files', Buffer.from('3'), 'juni.pdf');
    await drain();
    list = await jobs();
    expect(list.jobs.map(j => j.status)).toEqual(['template_choice', 'template_choice']);
    expect(list.templates_ready).toEqual([]);
    expect(list.attention).toBe(1); // eine Frage, nicht eine je Auszug
    expect(list.jobs[0].template_choice).toMatchObject({ parser_id: parser.id, name: 'Musterbank Girokonto' });
    expect(ai.extract).not.toHaveBeenCalled();

    const res = await api().post(`/api/imports/${list.jobs[0].id}/pdf-template`).send({ choice: 'template' });
    expect(res.status).toBe(200);
    await drain();
    list = await jobs();
    expect(list.jobs.map(j => j.status)).toEqual(['needs_review', 'needs_review']);
    expect(list.jobs.every(j => j.bank.startsWith('PDF-Vorlage'))).toBe(true);
    expect(ai.extract).not.toHaveBeenCalled();
    expect((await prisma.pdfParser.findUnique({ where: { id: parser.id } }))!.status).toBe('active');
  });

  it('„Noch N Importe mit KI“ liest N Auszüge per KI und fragt dann wieder', async () => {
    const parser = await readyParser();
    await api().post('/api/imports').attach('files', Buffer.from('1'), 'april.pdf').attach('files', Buffer.from('2'), 'mai.pdf');
    await drain();
    let list = await jobs();
    await api().post(`/api/imports/${list.jobs[0].id}/pdf-template`).send({ choice: 'ai_more', count: 1 });
    await drain();
    list = await jobs();
    // Ältester Auszug (april) per KI, der nächste wartet wieder auf die Entscheidung
    expect(list.jobs.map(j => [j.filename, j.status])).toEqual([['mai.pdf', 'template_choice'], ['april.pdf', 'needs_review']]);
    expect(ai.extract).toHaveBeenCalled();
    expect((await prisma.pdfParser.findUnique({ where: { id: parser.id } }))!.ai_runs_left).toBe(0);
  });

  it('„Heute weiter mit KI“ fragt heute nicht mehr, „Nur diesen per KI“ nur für den einen Auszug', async () => {
    const parser = await readyParser();
    await api().post('/api/imports').attach('files', Buffer.from('1'), 'april.pdf');
    await drain();
    let list = await jobs();
    await api().post(`/api/imports/${list.jobs[0].id}/pdf-template`).send({ choice: 'ai_once' });
    await drain();
    expect((await jobs()).jobs[0].status).toBe('needs_review');
    expect((await prisma.pdfParser.findUnique({ where: { id: parser.id } }))!.ai_until_day).toBeNull();

    await api().post('/api/imports').attach('files', Buffer.from('2'), 'mai.pdf');
    await drain();
    list = await jobs();
    expect(list.jobs[0].status).toBe('template_choice');
    await api().post(`/api/imports/${list.jobs[0].id}/pdf-template`).send({ choice: 'ai_today' });
    await drain();
    await api().post('/api/imports').attach('files', Buffer.from('3'), 'juni.pdf');
    await drain();
    list = await jobs();
    expect(list.jobs.map(j => j.status)).toEqual(['needs_review', 'needs_review', 'needs_review']);
    expect(list.templates_ready).toEqual([]); // zurückgestellt: heute kein Hinweis mehr
    expect((await prisma.pdfParser.findUnique({ where: { id: parser.id } }))!.status).toBe('ready');
  });
});

describe('Seitenwechsel im Buchungstext', () => {
  const kopf = 'Raiffeisenbank Unteres Zusamtal eG 86647 Buttenwiesen BLZ 720 691 79 VR-NetKonto und EUR-Konto Kontonummer';

  it('entfernt Übertrag, Seitenkopf und Übertrag der nächsten Seite', async () => {
    const { stripPageBreak, validateResult } = await import('../parsers/pdfScript.js');
    expect(stripPageBreak(`REF 906610/260022 Übertrag auf Blatt 3 ${kopf} Übertrag von Blatt 2`)).toBe('REF 906610/260022');
    // Die Buchung geht auf der nächsten Seite weiter: der Rest bleibt
    expect(stripPageBreak(`EREF: 7433 Übertrag auf Blatt 4 ${kopf} Übertrag von Blatt 3 MREF: MT90`)).toBe('EREF: 7433 MREF: MT90');
    expect(stripPageBreak('Übertrag von Blatt 1 Miete Mai')).toBe('Miete Mai');
    // Ohne „Übertrag von Blatt“ fällt nur die Übertragszeile weg, die Fortsetzung bleibt
    expect(stripPageBreak('Abschlag Übertrag auf Blatt 2 Kd-Nr 4711 Zähler 0815')).toBe('Abschlag Kd-Nr 4711 Zähler 0815');
    // gewöhnliche Texte mit „Übertrag“ bleiben
    expect(stripPageBreak('Übertrag Sparkonto')).toBe('Übertrag Sparkonto');
    // abgeschnittene Altdaten
    expect(stripPageBreak(`REF 1 Übertrag auf Blatt 3 ${kopf} Übertrag v`, true)).toBe('REF 1');
    expect(stripPageBreak('REF 1 Übertrag auf Bl', true)).toBe('REF 1');

    const r = validateResult({ transactions: [{ date: '2023-05-31', amount: 1200, counterparty: 'Zuschuss Haushaltskonto', type: 'GUTSCHRIFT', purpose: `Übertrag auf Blatt 4 ${kopf} Übertrag von Blatt 3` }] });
    expect(r.transactions[0]).toMatchObject({ counterparty: 'Zuschuss Haushaltskonto', purpose: null });
  });

  it('bereinigt schon importierte Buchungen', async () => {
    const { prisma } = await import('../prisma.js');
    const { seedAccount, seedTransaction } = await import('./helpers.js');
    const { cleanPageBreakTexts } = await import('../cleanup.js');
    const acc = await seedAccount();
    const tx = await seedTransaction(acc.id, { description: `GUTSCHRIFT Übertrag auf Blatt 4 ${kopf} Übertrag von Blatt 3`, counterparty: 'Zuschuss' });
    await prisma.transaction.update({ where: { id: tx.id }, data: { purpose: `Übertrag auf Blatt 4 ${kopf} Übertrag von Blatt 3` } });
    const other = await seedTransaction(acc.id, { description: 'Übertrag Sparkonto', counterparty: 'Sparkonto' });
    expect(await cleanPageBreakTexts()).toBe(1);
    expect(await prisma.transaction.findUniqueOrThrow({ where: { id: tx.id } })).toMatchObject({ description: 'GUTSCHRIFT', purpose: null, counterparty: 'Zuschuss' });
    expect((await prisma.transaction.findUniqueOrThrow({ where: { id: other.id } })).description).toBe('Übertrag Sparkonto');
  });
});
