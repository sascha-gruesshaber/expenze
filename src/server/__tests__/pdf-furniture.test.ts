import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { createTestApp, cleanDatabase, seedAccount, seedImportLog, seedTransaction } from './helpers.js';
import { prisma } from '../prisma.js';
import type { PdfLayout, PdfLine } from '../parsers/pdfLayout.js';
import type { ScriptResult } from '../parsers/pdfScript.js';
import { cleanResult, furnitureProblem, keepsText, knownFurnitureLines, pageFurniture, stripFurniture } from '../parsers/pdfFurniture.js';

// ── Synthetischer mehrseitiger Auszug „Musterbank“ (keine echten Daten) ──────

const HEADER = ['Musterbank eG', 'Musterweg 1 12345 Musterstadt', 'BLZ 000 000 00'];

function line(page: number, y: number, items: [number, string][]): PdfLine {
  const its = items.map(([x, text]) => ({ x, x2: x + text.length * 4.5, text }));
  return { page, y, items: its, text: its.map(i => i.text).join('   ') };
}

interface FakeTx { day: number; type: string; name: string; purpose: string; amount: number }

/** Jede Seite: Kopf (y 40–60), Spaltenüberschrift (y 90), Buchungen ab y 120, Fußzeile (y 780). */
function statement(month: number, opening: number, pages: FakeTx[][]): { layout: PdfLayout; reference: ScriptResult } {
  const mm = String(month).padStart(2, '0');
  const fmt = (n: number) => Math.abs(n).toLocaleString('de-DE', { minimumFractionDigits: 2 }) + (n < 0 ? ' S' : ' H');
  const lines: PdfLine[] = [];
  const all = pages.flat();
  const closing = Math.round((opening + all.reduce((s, t) => s + t.amount, 0)) * 100) / 100;
  pages.forEach((txs, i) => {
    const p = i + 1;
    HEADER.forEach((h, k) => lines.push(line(p, 40 + k * 10, [[60, h]])));
    lines.push(line(p, 90, [[60, 'Bu-Tag'], [110, 'Vorgang'], [480, 'Betrag']]));
    if (p === 1) lines.push(line(p, 100, [[200, `alter Kontostand ${month}/2025`], [480, fmt(opening)]]));
    let y = 120;
    for (const t of txs) {
      lines.push(line(p, y, [[60, `${String(t.day).padStart(2, '0')}.${mm}.`], [110, t.type], [480, fmt(t.amount)]]));
      lines.push(line(p, y + 10, [[110, t.name]]));
      lines.push(line(p, y + 20, [[110, t.purpose]]));
      y += 40;
    }
    if (p === pages.length) lines.push(line(p, y, [[200, 'neuer Kontostand'], [480, fmt(closing)]]));
    lines.push(line(p, 780, [[60, `Musterbank eG Seite ${p} von ${pages.length}`]]));
  });
  return {
    layout: { pages: pages.length, width: 595, lines },
    reference: {
      account: { iban: null, account_number: null, bank: 'Musterbank eG', holder: null },
      opening_balance: opening,
      closing_balance: closing,
      transactions: all.map(t => ({ date: `2025-${mm}-${String(t.day).padStart(2, '0')}`, amount: t.amount, counterparty: t.name, purpose: t.purpose, type: t.type })),
    },
  };
}

const tx = (day: number, name: string, amount: number, purpose = `Vertrag ${name}`): FakeTx => ({ day, type: amount < 0 ? 'Lastschrift' : 'Gutschrift', name, purpose, amount });
const markt = (day: number, amount: number) => tx(day, 'Markt Mitte', amount, 'MARKT MITTE/MUSTERSTADT/DE');

// Vier Seiten je Auszug (erst ab vier Seiten zählt ein Auszug als Beleg).
// In A und B steht derselbe Markt auf jeder Seite an derselben Stelle (erste Buchung der Seite): Zufall, kein Seitenelement
const A = statement(3, 1000, [[markt(1, -10)], [markt(9, -20)], [markt(20, -15)], [markt(27, -5)]]);
const B = statement(4, 950, [[markt(2, -10)], [markt(11, -5)], [markt(25, -45)], [markt(28, -40)]]);
const C = statement(5, 850, [[tx(3, 'Stadtwerke', -80)], [tx(12, 'Telefon', -30)], [tx(20, 'Arbeitgeber', 2500)], [tx(28, 'Miete', -950)]]);
const D = statement(6, 2290, [[tx(1, 'Versicherung', -45)], [tx(8, 'Stadtwerke', -80)], [tx(15, 'Telefon', -30)], [tx(22, 'Erstattung', 15)]]);
const E = statement(7, 2150, [[tx(2, 'Miete', -950)], [tx(9, 'Baeckerei', -8)], [tx(16, 'Arbeitgeber', 2500)], [tx(23, 'Telefon', -30)]]);
const ALL = [A, B, C, D, E];
const TWO_PAGES = statement(8, 3662, [[tx(4, 'Stadtwerke', -80)], [tx(18, 'Telefon', -30)]]);

/** Liest Zahlen richtig, hängt aber alles bis zur nächsten Buchung an den Verwendungszweck – auch Fuß- und Kopfzeilen. */
const DIRTY_SCRIPT = `
function parse(doc) {
  var year = 2025, opening = null, closing = null, txs = [], cur = null;
  doc.lines.forEach(function (l) {
    var m = l.text.match(/alter Kontostand.*?([\\d.,]+ [SH])$/); if (m) { opening = parseAmount(m[1]); return; }
    m = l.text.match(/neuer Kontostand.*?([\\d.,]+ [SH])$/); if (m) { closing = parseAmount(m[1]); cur = null; return; }
    var d = l.items[0] && /^\\d{2}\\.\\d{2}\\.$/.test(l.items[0].text) ? l.items[0].text : null;
    if (d) { cur = { date: parseDate(d, year), type: l.items[1].text, amount: parseAmount(l.items[2].text), purpose: '' }; txs.push(cur); return; }
    if (!cur) return;
    /*SKIP*/
    var t = l.items.map(function (i) { return i.text; }).join(' ');
    if (!cur.counterparty) cur.counterparty = t; else cur.purpose = (cur.purpose + ' ' + t).trim();
  });
  return { account: { bank: 'Musterbank eG' }, opening_balance: opening, closing_balance: closing, transactions: txs };
}`;
/** Dasselbe Skript, das Kopf (y < 110) und Fuß (y > 700) überspringt. */
const CLEAN_SCRIPT = DIRTY_SCRIPT.replace('/*SKIP*/', 'if (l.y < 110 || l.y > 700) return;');

const ai = vi.hoisted(() => ({ repair: vi.fn() }));
const layouts = vi.hoisted(() => ({ byName: new Map<string, unknown>() }));

vi.mock('../parsers/pdfLayout.js', async (orig) => {
  const actual: any = await orig();
  return { ...actual, extractPdfLayout: vi.fn(async (buf: Buffer) => layouts.byName.get(buf.toString())) };
});
vi.mock('../pdfAi.js', async (orig) => {
  const actual: any = await orig();
  return { ...actual, repairScript: ai.repair };
});

import { improveParser, readPdfForImport, backgroundIdle } from '../pdfLearning.js';
import { cleanFurnitureTexts } from '../cleanup.js';

const USER = 'test-user-id';
const now = () => new Date().toISOString();

async function seedParser(script: string, status = 'active') {
  return prisma.pdfParser.create({ data: { userId: USER, name: 'Musterbank', keywords: JSON.stringify(['Musterbank']), script, version: 1, status, created_at: now(), updated_at: now() } });
}
async function seedSample(parserId: number | null, name: string, s: { layout: PdfLayout; reference: ScriptResult }, importId?: number) {
  return prisma.pdfSample.create({ data: {
    userId: USER, parser_id: parserId, import_id: importId ?? null, filename: name, file_hash: name, layout_json: JSON.stringify(s.layout),
    status: 'agreed', reference_json: JSON.stringify(s.reference), created_at: now(), updated_at: now(),
  } });
}

beforeAll(async () => { await createTestApp(); });
beforeEach(async () => {
  await backgroundIdle();
  await cleanDatabase();
  ai.repair.mockReset();
  layouts.byName.clear();
});

describe('Seitenköpfe und Fußzeilen erkennen', () => {
  it('lernt den Seitenkopf aus mehreren Auszügen, nicht aber einen Händler an derselben Stelle', () => {
    const known = knownFurnitureLines(ALL.map(s => s.layout));
    expect(known.map(k => k.text)).toEqual(expect.arrayContaining([...HEADER, 'Bu-Tag Vorgang Betrag']));
    // „Markt Mitte“ steht in A und B auf jeder Seite an derselben Stelle, aber nicht in der Mehrheit der Auszüge
    expect(known.map(k => k.text).join('|')).not.toMatch(/Markt/i);
    // Zwei Auszüge reichen nicht zum Lernen
    expect(knownFurnitureLines([A.layout, B.layout])).toEqual([]);

    const f = pageFurniture(C.layout, known);
    expect(f.filter(x => !x.loose).map(x => x.line)).toEqual(expect.arrayContaining(HEADER));
    // Die Fußzeile unterscheidet sich nur in der Seitenzahl
    expect(f.filter(x => x.loose).map(x => x.line)).toEqual(['Musterbank eG Seite 1 von 4']);
    expect(f.some(x => /Markt/i.test(x.line))).toBe(false);
  });

  it('braucht ohne andere Auszüge mindestens vier Seiten', () => {
    const three = statement(7, 100, [[tx(1, 'A', -1)], [tx(2, 'B', -1)], [tx(3, 'C', -1)]]);
    expect(pageFurniture(three.layout)).toHaveLength(0);
    expect(pageFurniture(C.layout).map(x => x.line)).toEqual(expect.arrayContaining(HEADER));
  });

  it('nimmt eine gelernte Zeile nur in der gelernten Höhe', () => {
    const known = knownFurnitureLines(ALL.map(s => s.layout));
    // Der Bankname steht hier zusätzlich als Empfänger mitten in den Buchungen, der Seitenkopf fehlt
    const moved: PdfLayout = { pages: 2, width: 595, lines: [line(1, 300, [[110, 'Musterbank eG']]), line(2, 300, [[110, 'Musterweg 1 12345 Musterstadt']])] };
    expect(pageFurniture(moved, known)).toHaveLength(0);
  });

  it('erkennt den Kopf der zweiten Seite eines zweiseitigen Auszugs aus dem Gelernten', () => {
    const known = knownFurnitureLines(ALL.map(s => s.layout));
    expect(pageFurniture(TWO_PAGES.layout).length).toBe(0);
    expect(pageFurniture(TWO_PAGES.layout, known).map(x => x.line)).toEqual(expect.arrayContaining(HEADER));
  });

  it('entfernt Seitenelemente erst ab zwei Treffern und lässt die Fortsetzung der Buchung stehen', () => {
    const f = pageFurniture(TWO_PAGES.layout, knownFurnitureLines(ALL.map(s => s.layout)));
    const head = HEADER.join(' ');
    expect(stripFurniture(`Rechnung 4711 ${head} Bu-Tag Vorgang Betrag`, f)).toBe('Rechnung 4711');
    // Die Buchung geht nach dem Seitenkopf weiter – auch mit Wörtern, die im Kopf vorkommen
    expect(stripFurniture(`Rechnung 4711 ${head} Bu-Tag Vorgang Betrag Kundennummer 99 Betrag 12`, f)).toBe('Rechnung 4711 Kundennummer 99 Betrag 12');
    // Derselbe Text zweimal ist ein Treffer, nicht zwei
    expect(stripFurniture('Musterbank eG Kontoführung Musterbank eG', f)).toBe('Musterbank eG Kontoführung Musterbank eG');
    // gesperrter oder zusammengezogener Text
    expect(stripFurniture('Rechnung 4711 Musterbank  eG BLZ 000 000 00', f)).toBe('Rechnung 4711');
    // ein einzelner Treffer kann echt sein (Kontoführung bei der eigenen Bank)
    expect(stripFurniture('Kontoführung Musterbank eG', f)).toBe('Kontoführung Musterbank eG');
    expect(stripFurniture('Markt Mitte MARKT MITTE/MUSTERSTADT/DE', f)).toBe('Markt Mitte MARKT MITTE/MUSTERSTADT/DE');

    const dirty: ScriptResult = { ...A.reference, transactions: A.reference.transactions.map((t, i) => (i === 0 ? { ...t, purpose: `${t.purpose} ${head}` } : t)) };
    expect(furnitureProblem(A.reference, f)).toBeNull();
    expect(furnitureProblem(dirty, f)).toMatch(/Seitenkopf oder Fußzeile im Buchungstext \(1 Buchung\)/);
    const cleaned = cleanResult(dirty, f);
    expect(cleaned.cleaned).toBe(1);
    expect(cleaned.result.transactions[0].purpose).toBe(A.reference.transactions[0].purpose);

    // Eine „Reparatur“, die den Verwendungszweck leert, behält den Text nicht
    const emptied: ScriptResult = { ...A.reference, transactions: A.reference.transactions.map(t => ({ ...t, purpose: null })) };
    expect(keepsText(dirty, A.reference, f)).toBe(true);
    expect(keepsText(dirty, emptied, f)).toBe(false);
  });
});

describe('Seitenkopf im Buchungstext: Lernschleife und Import', () => {
  it('lässt die Vorlage reparieren, ohne sie abzuwerten', async () => {
    const parser = await seedParser(DIRTY_SCRIPT);
    for (const [i, s] of ALL.entries()) await seedSample(parser.id, `${i}.pdf`, s);
    ai.repair.mockResolvedValue({ script: CLEAN_SCRIPT, name: 'Musterbank', keywords: [], anchors: [], cost_usd: 0.01, model: 'coder' });

    await improveParser(parser.id, 'Prüfung');
    expect(ai.repair).toHaveBeenCalledTimes(1);
    const cases = ai.repair.mock.calls[0][3];
    expect(cases).toHaveLength(5);
    expect(cases[0].problem).toMatch(/Seitenkopf oder Fußzeile im Buchungstext/);

    const after = await prisma.pdfParser.findUniqueOrThrow({ where: { id: parser.id } });
    expect(after).toMatchObject({ version: 2, status: 'active', last_error: null });
    const checks = (await prisma.pdfSample.findMany({ where: { parser_id: parser.id } })).map(s => JSON.parse(s.check_json!));
    expect(checks.every(c => c.equal && c.saldo_ok && !c.text_problem)).toBe(true);
  });

  it('versucht es je Skript-Version nur begrenzt; die Vorlage bleibt benutzbar und der Import bereinigt', async () => {
    const parser = await seedParser(DIRTY_SCRIPT);
    for (const [i, s] of ALL.entries()) await seedSample(parser.id, `${i}.pdf`, s);
    // Die Reparatur wird den Seitenkopf nur los, indem sie den Verwendungszweck weglässt: nicht übernehmen
    const EMPTY_SCRIPT = CLEAN_SCRIPT.replace("cur.purpose = (cur.purpose + ' ' + t).trim();", "cur.purpose = '';");
    ai.repair.mockResolvedValue({ script: EMPTY_SCRIPT, name: 'Musterbank', keywords: [], anchors: [], cost_usd: 0.01, model: 'coder' });

    await improveParser(parser.id, 'Prüfung');
    expect(ai.repair).toHaveBeenCalledTimes(2);
    await improveParser(parser.id, 'Prüfung');
    expect(ai.repair).toHaveBeenCalledTimes(2); // kein weiterer Versuch für dieselbe Version

    const after = await prisma.pdfParser.findUniqueOrThrow({ where: { id: parser.id } });
    expect(after).toMatchObject({ version: 1, status: 'active', last_error: null });
    const check = JSON.parse((await prisma.pdfSample.findFirstOrThrow({ where: { parser_id: parser.id } })).check_json!);
    expect(check).toMatchObject({ equal: true, saldo_ok: true, text_tried: true });
    expect(check.text_problem).toMatch(/Seitenkopf/);
    expect(check.summary).toMatch(/wird beim Import entfernt/);

    // Import eines neuen zweiseitigen Auszugs mit der unsauberen Vorlage: Text kommt sauber an
    layouts.byName.set('juni', TWO_PAGES.layout);
    const read = await readPdfForImport(USER, Buffer.from('juni'), 'juni.pdf', { aiAllowed: false });
    if (read.needsConsent || read.templateChoice) throw new Error('erwartet ein gelesenes Ergebnis');
    expect(read.info.mode).toBe('script');
    expect(read.result.transactions.map(t => t.purpose)).toEqual(['Vertrag Stadtwerke', 'Vertrag Telefon']);
  });

  it('bereinigt schon importierte Buchungen einmalig anhand der gespeicherten Auszüge', async () => {
    const acc = await seedAccount();
    const imp = await seedImportLog({});
    const parser = await seedParser(CLEAN_SCRIPT);
    await seedSample(parser.id, 'a.pdf', A, imp.id);
    for (const [i, s] of [B, C, D, E].entries()) await seedSample(parser.id, `${i}.pdf`, s);
    const head = HEADER.join(' ');
    const dirty = await seedTransaction(acc.id, { description: `Lastschrift Rechnung 1 ${head}`, counterparty: 'Markt Mitte' });
    const fine = await seedTransaction(acc.id, { description: 'Lastschrift Kontoführung Musterbank eG', counterparty: 'Musterbank eG' });
    await prisma.transaction.updateMany({ where: { id: { in: [dirty.id, fine.id] } }, data: { import_id: imp.id, type: 'Lastschrift' } });
    await prisma.transaction.update({ where: { id: dirty.id }, data: { purpose: `Rechnung 1 ${head}` } });

    expect(await cleanFurnitureTexts(USER)).toBe(1);
    expect(await prisma.transaction.findUniqueOrThrow({ where: { id: dirty.id } })).toMatchObject({ description: 'Lastschrift Rechnung 1', purpose: 'Rechnung 1', counterparty: 'Markt Mitte' });
    expect((await prisma.transaction.findUniqueOrThrow({ where: { id: fine.id } })).description).toBe('Lastschrift Kontoführung Musterbank eG');
    // zweiter Lauf tut nichts mehr
    await prisma.transaction.update({ where: { id: dirty.id }, data: { purpose: `Rechnung 1 ${head}` } });
    expect(await cleanFurnitureTexts(USER)).toBe(0);
  });
});
