import { describe, it, expect } from 'vitest';
import { sanitizeAnchors, missingAnchors, pruneAnchors } from '../parsers/pdfAnchors.js';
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
