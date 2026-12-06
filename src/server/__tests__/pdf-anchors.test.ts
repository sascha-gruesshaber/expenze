import { describe, it, expect } from 'vitest';
import { sanitizeAnchors, missingAnchors, pruneAnchors, safeRegex } from '../parsers/pdfAnchors.js';
import { hardcodingProblem } from '../pdfAi.js';
import type { PdfLayout, PdfLine } from '../parsers/pdfLayout.js';

function line(y: number, items: [number, string][]): PdfLine {
  const its = items.map(([x, text]) => ({ x, x2: x + text.length * 4.5, text }));
  return { page: 1, y, items: its, text: its.map(i => i.text).join('   ') };
}
const layout = (headerX: number, header = 'Soll'): PdfLayout => ({
  pages: 1, width: 595,
  lines: [line(40, [[60, 'Musterbank eG']]), line(90, [[60, 'Datum'], [headerX, header]]), line(100, [[60, '03.03.'], [480, '80,50']])],
});

describe('Layout-Merkmale', () => {
  it('verwirft unsichere, zu allgemeine und persönliche Muster', () => {
    const a = sanitizeAnchors([
      { pattern: '^Soll$', x_min: 490, x_max: 470, description: 'Spalte Soll' },
      { pattern: 'Kontoauszug 2025', description: 'Jahr' },
      { pattern: 'DE12', description: 'IBAN' },
      { pattern: '(', description: 'ungültig' },
      { pattern: '.*', description: 'passt auf alles' },
      { pattern: '(a+)+$', description: 'langsam' },
      'kein Objekt',
    ]);
    expect(a).toEqual([{ pattern: '^Soll$', x_min: 470, x_max: 490, description: 'Spalte Soll' }]);
    expect(sanitizeAnchors(null)).toEqual([]);
  });

  it('lässt keine Muster zu, die den Server blockieren können, auch keine früher gespeicherten', () => {
    for (const pattern of ['(.|\\s)*Saldo', '(Soll|Haben)+x', '(ab){2,}c', '(a)\\1', '.*.*.*.*.*Saldo']) {
      expect(safeRegex(pattern), pattern).toBeNull();
      expect(sanitizeAnchors([{ pattern, description: 'x' }])).toEqual([]);
    }
    expect(safeRegex('^(?:Soll|Haben)$')).not.toBeNull();
    expect(safeRegex('\\d{2}\\.\\d{2}\\.\\s+.*\\d,\\d{2}')).not.toBeNull();
    // Aus der Datenbank: gilt als nicht vorhanden, läuft aber nicht
    const wide: PdfLayout = { pages: 1, width: 595, lines: [line(40, [[60, 'x' + ' '.repeat(60) + 'y']])] };
    const start = Date.now();
    expect(missingAnchors([{ pattern: '(.|\\s)*Saldo', description: 'alt' }], wide)).toEqual([]);
    expect(Date.now() - start).toBeLessThan(200);
  });

  it('erkennt fest eingebaute Beträge in allen Schreibweisen, auch Salden', () => {
    const ref = { transactions: [{ date: '2025-01-02', amount: -1234.5 }, { date: '2025-01-03', amount: 45.5 }, { date: '2025-01-04', amount: -1200 }], opening_balance: 5000.25, closing_balance: 2611.25 } as any;
    expect(hardcodingProblem('return { transactions: [{ amount: -1234.5 }, { amount: 45.5 }, { amount: -1200 }] }', [ref])).toMatch(/feste Werte/);
    expect(hardcodingProblem('var o = "5.000,25", c = 261125, a = "1234,50";', [ref])).toMatch(/feste Werte/);
    expect(hardcodingProblem('var x = 595, cols = [60, 480, 1200]; return parse(doc);', [ref])).toBeNull();
  });

  it('prüft Text und Spaltenposition mit etwas Toleranz', () => {
    const anchors = sanitizeAnchors([
      { pattern: '^Soll$', x_min: 470, x_max: 480, description: 'Spalte Soll' },
      { pattern: '^\\d{2}\\.\\d{2}\\.$', x_min: 55, x_max: 65, description: 'Datum links' },
      { pattern: 'Musterbank', description: 'Bankname' },
    ]);
    expect(anchors).toHaveLength(3);
    expect(missingAnchors(anchors, layout(475))).toEqual([]);
    expect(missingAnchors(anchors, layout(488))).toEqual([]); // leicht verschoben
    expect(missingAnchors(anchors, layout(300)).map(a => a.description)).toEqual(['Spalte Soll']); // Spalte gewandert
    expect(missingAnchors(anchors, layout(475, 'Lastschrift')).map(a => a.description)).toEqual(['Spalte Soll']); // umbenannt
  });

  it('behält nur Merkmale, die auf allen Auszügen zutreffen', () => {
    const anchors = sanitizeAnchors([
      { pattern: '^Soll$', x_min: 470, x_max: 480, description: 'Spalte Soll' },
      { pattern: 'Musterbank', description: 'Bankname' },
    ]);
    expect(pruneAnchors(anchors, [layout(475), layout(300)]).map(a => a.description)).toEqual(['Bankname']);
  });
});
