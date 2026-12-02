/**
 * PDF-Text mit Layout: Textstücke werden über ihre Position zu Zeilen gruppiert,
 * die x-Position bleibt erhalten (wichtig für Soll/Haben-Spalten).
 *
 * Das Ergebnis ist rein deterministisch und dient zweierlei:
 * - als Eingabe für generierte Parser-Skripte (strukturierte Zeilen mit Spaltenpositionen),
 * - als Text für die KI (monospace gerendert, Spalten bleiben untereinander).
 */

export interface PdfItem {
  /** linke Kante in pt */
  x: number;
  /** rechte Kante in pt */
  x2: number;
  text: string;
}

export interface PdfLine {
  page: number;
  /** Abstand von oben in pt (wächst nach unten) */
  y: number;
  items: PdfItem[];
  /** Zeile als Text, Abstände zwischen Spalten als mehrere Leerzeichen */
  text: string;
}

export interface PdfLayout {
  pages: number;
  /** Seitenbreite in pt (für die Spaltenumrechnung) */
  width: number;
  lines: PdfLine[];
}

/** Breite einer Textspalte im Monospace-Rendering (pt pro Zeichen). */
const PT_PER_CHAR = 4.2;

export async function extractPdfLayout(buffer: Buffer | Uint8Array): Promise<PdfLayout> {
  const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjsLib.getDocument({ data: new Uint8Array(buffer), useSystemFonts: true, verbosity: 0 }).promise;

  const lines: PdfLine[] = [];
  let width = 595;
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const viewport = page.getViewport({ scale: 1 });
    width = Math.max(width, viewport.width);
    const content = await page.getTextContent();

    const raw: { x: number; x2: number; y: number; h: number; text: string }[] = [];
    for (const it of content.items as any[]) {
      if (!('str' in it)) continue;
      const text = String(it.str).replace(/\s+/g, ' ');
      if (!text.trim()) continue;
      const [a, b, , , e, f] = it.transform as number[];
      const h = Math.hypot(a, b) || it.height || 8;
      // pdf.js: Ursprung unten links → in Abstand von oben umrechnen
      const y = viewport.height - f;
      raw.push({ x: e, x2: e + (it.width || text.length * h * 0.5), y, h, text });
    }

    // Nach Zeilen gruppieren: gleiche Grundlinie (Toleranz abhängig von der Schriftgröße)
    raw.sort((a, b) => a.y - b.y || a.x - b.x);
    const groups: (typeof raw)[] = [];
    for (const r of raw) {
      const g = groups[groups.length - 1];
      if (g && Math.abs(g[0].y - r.y) <= Math.max(2, Math.min(g[0].h, r.h) * 0.45)) g.push(r);
      else groups.push([r]);
    }

    for (const g of groups) {
      g.sort((a, b) => a.x - b.x);
      // Direkt aneinanderstoßende Stücke zusammenführen (pdf.js zerlegt Wörter manchmal)
      const items: PdfItem[] = [];
      for (const r of g) {
        const last = items[items.length - 1];
        const gap = last ? r.x - last.x2 : Infinity;
        if (last && gap < r.h * 0.25) {
          last.text += (gap > r.h * 0.12 && !last.text.endsWith(' ') && !r.text.startsWith(' ') ? ' ' : '') + r.text;
          last.x2 = Math.max(last.x2, r.x2);
        } else {
          items.push({ x: round1(r.x), x2: round1(r.x2), text: r.text });
        }
      }
      for (const it of items) { it.text = it.text.trim(); it.x2 = round1(it.x2); }
      lines.push({ page: p, y: round1(g[0].y), items: items.filter(i => i.text), text: renderLine(items) });
    }
  }
  const pageCount = doc.numPages;
  await (doc as any).cleanup?.();

  if (!lines.some(l => l.text.trim())) {
    throw new Error('PDF enthält keinen extrahierbaren Text. Bitte eine Text-PDF verwenden (kein Scan/Bild).');
  }
  return { pages: pageCount, width: round1(width), lines };
}

function round1(n: number) { return Math.round(n * 10) / 10; }

/** Zeile so rendern, dass Spalten über Zeilen hinweg untereinander stehen. */
function renderLine(items: PdfItem[]): string {
  let out = '';
  for (const it of items) {
    const col = Math.round(it.x / PT_PER_CHAR);
    if (out.length < col) out += ' '.repeat(col - out.length);
    else if (out.length) out += '  ';
    out += it.text;
  }
  return out;
}

/** Layout als Text für die KI, Seiten markiert. */
export function layoutToText(layout: PdfLayout): string {
  const out: string[] = [];
  let page = 0;
  for (const l of layout.lines) {
    if (l.page !== page) {
      page = l.page;
      out.push(`=== Seite ${page} ===`);
    }
    out.push(l.text.replace(/\s+$/, ''));
  }
  return out.join('\n');
}

/** Klassischer Fließtext (alle Stücke einer Seite mit Leerzeichen), wie bisher. */
export function layoutToPlainText(layout: PdfLayout): string {
  const pages: string[][] = [];
  for (const l of layout.lines) (pages[l.page - 1] ||= []).push(l.items.map(i => i.text).join(' '));
  return pages.map(p => p.join(' ')).join('\n--- Seitenumbruch ---\n');
}
