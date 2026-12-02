/**
 * Layout-Merkmale („Anker“) eines PDF-Layouts: Muster, die in jedem Auszug dieses Layouts vorkommen,
 * z. B. Spaltenüberschriften an ihrer Position oder das Format der Buchungszeilen. Das Modell, das das
 * Skript schreibt, schlägt sie vor; behalten werden nur die, die auf allen korrekt gelesenen Auszügen
 * zutreffen. Fehlt beim Import ein Merkmal, hat sich das Layout vermutlich geändert und das Skript wird
 * nicht stillschweigend benutzt.
 */
import type { PdfLayout } from './pdfLayout.js';

export interface LayoutAnchor {
  /** regulärer Ausdruck (ohne Schrägstriche, Groß-/Kleinschreibung egal) */
  pattern: string;
  /** Bereich der linken Kante x des Textstücks in pt, in dem der Treffer liegen muss (optional) */
  x_min?: number | null;
  x_max?: number | null;
  /** kurze deutsche Beschreibung, z. B. „Spaltenüberschrift Soll rechts“ */
  description: string;
}

const MAX_ANCHORS = 8;
/** Toleranz für x-Positionen in pt */
const X_TOLERANCE = 12;

/** Vorschläge des Modells prüfen: gültige, sichere Muster ohne persönliche Daten. */
export function sanitizeAnchors(raw: unknown): LayoutAnchor[] {
  if (!Array.isArray(raw)) return [];
  const out: LayoutAnchor[] = [];
  for (const a of raw) {
    if (!a || typeof a !== 'object') continue;
    const pattern = String((a as any).pattern ?? '').trim();
    const description = String((a as any).description ?? '').trim().slice(0, 120) || pattern;
    if (pattern.length < 2 || pattern.length > 120) continue;
    // Keine Zahlen aus dem Auszug (Jahre, Kontonummern, IBANs) als Merkmal
    if (/[0-9]{4,}/.test(pattern) || /DE ?[0-9]{2}/.test(pattern)) continue;
    // Verschachtelte Wiederholungen können sehr langsam werden
    if (/\([^)]*[+*][^)]*\)[+*{]/.test(pattern)) continue;
    let re: RegExp;
    try { re = new RegExp(pattern, 'i'); } catch { continue; }
    if (re.test('') || re.test('x')) continue; // passt auf alles
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 2000 ? Math.round(v) : null);
    let x_min = num((a as any).x_min);
    let x_max = num((a as any).x_max);
    if (x_min !== null && x_max !== null && x_min > x_max) [x_min, x_max] = [x_max, x_min];
    out.push({ pattern, x_min, x_max, description });
    if (out.length >= MAX_ANCHORS) break;
  }
  return out;
}

function anchorMatches(a: LayoutAnchor, re: RegExp, layout: PdfLayout): boolean {
  const hasX = a.x_min != null || a.x_max != null;
  const lo = (a.x_min ?? -Infinity) - X_TOLERANCE;
  const hi = (a.x_max ?? Infinity) + X_TOLERANCE;
  for (const line of layout.lines) {
    if (!hasX && re.test(line.text.slice(0, 400))) return true;
    for (const it of line.items) {
      if (it.x >= lo && it.x <= hi && re.test(it.text.slice(0, 400))) return true;
    }
  }
  return false;
}

/** Welche Merkmale fehlen in diesem Auszug? */
export function missingAnchors(anchors: LayoutAnchor[], layout: PdfLayout): LayoutAnchor[] {
  return anchors.filter(a => {
    let re: RegExp;
    try { re = new RegExp(a.pattern, 'i'); } catch { return false; }
    return !anchorMatches(a, re, layout);
  });
}

/** Nur Merkmale behalten, die in allen (korrekt gelesenen) Auszügen vorkommen. */
export function pruneAnchors(anchors: LayoutAnchor[], layouts: PdfLayout[]): LayoutAnchor[] {
  return anchors.filter(a => layouts.every(l => missingAnchors([a], l).length === 0));
}
