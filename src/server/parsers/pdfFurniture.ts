/**
 * Seitenköpfe und Fußzeilen eines Auszugs erkennen (ohne KI) und aus Buchungstexten heraushalten.
 *
 * Buchungen stehen auf einem Zeilenraster: Derselbe Händler landet leicht auf zwei Seiten in derselben Höhe.
 * „Gleicher Text, gleiche Höhe, zwei Seiten“ reicht deshalb nicht. Als Seitenelement gilt eine Zeile nur, wenn
 *  - sie in der Mehrheit der Auszüge desselben Layouts auf (fast) jeder Seite an derselben Stelle steht
 *    (`knownFurnitureLines`, gelernt aus den gespeicherten Auszügen), oder
 *  - der Auszug selbst mindestens vier Seiten hat und die Zeile auf (fast) jeder davon steht.
 * Zeilen, die sich nur in Zahlen unterscheiden (Blattnummer, Übertrag mit Betrag), zählen mit, wenn sie direkt
 * an ein Seitenelement grenzen.
 *
 * Ein Buchungstext gilt erst als verunreinigt, wenn er mindestens ZWEI verschiedene Seitenelemente enthält:
 * Ein einzelnes kann echt sein (der Bankname als Empfänger der Kontoführungsgebühr).
 */
import type { PdfLayout, PdfLine } from './pdfLayout.js';
import { stripPageBreak, type ScriptResult } from './pdfScript.js';

/** Höhenabweichung in pt, bis zu der zwei Zeilen als „gleiche Stelle“ gelten. */
const Y_TOLERANCE = 2.5;
/** Ab so vielen Seiten reicht der Auszug allein als Beleg. */
const OWN_EVIDENCE_PAGES = 4;

export interface Furniture {
  /** Text der Zeile, wie er im Auszug steht (Leerzeichen vereinheitlicht) */
  line: string;
  /** Wörter der bis zu zwei Zeilen davor und danach (Kontoinhaber, Kontonummer): Bruchstücke davon fallen beim Bereinigen mit weg */
  near: string[];
  /** Zahlen dürfen abweichen (Blattnummer, Übertragsbetrag) */
  loose: boolean;
  /** ganze Zeile zuerst, danach längere einzelne Textstücke (für Skripte, die nur eine Spalte lesen) */
  patterns: RegExp[];
}

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();
const lineText = (l: PdfLine) => collapse(l.items.map(i => i.text).join(' '));
/** Vergleichsschlüssel ohne Leerzeichen: manche PDFs sperren Text („R a iffe is e n b a n k“). */
const exactKey = (s: string) => s.toLowerCase().replace(/\s+/g, '');
const looseKey = (s: string) => exactKey(s).replace(/\d[\d.,]*/g, '#');
const usable = (s: string) => s.replace(/\s/g, '').length >= 4 && /\p{L}{2}/u.test(s.replace(/\s/g, ''));

/** Muster für einen Text; Leerzeichen sind überall optional, Zahlen bei `loose` beliebig. */
function toPattern(text: string, loose: boolean): RegExp {
  const esc = (ch: string) => ch.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  const chars = (part: string) => [...part.replace(/\s+/g, '')].map(esc).join('\\s*');
  const body = loose
    ? text.split(/(\d[\d.,]*)/).map((part, i) => (i % 2 ? '\\d[\\d.,]*' : chars(part))).filter(Boolean).join('\\s*')
    : chars(text);
  return new RegExp(`(?<![\\p{L}\\d])${body}(?![\\p{L}\\d])`, 'giu');
}

interface Row { page: number; y: number; text: string; items: string[] }

function rowsOf(layout: PdfLayout): Row[] {
  return (layout.lines || []).map(l => ({ page: l.page, y: l.y, text: lineText(l), items: l.items.map(i => collapse(i.text)) }));
}

/**
 * Steht die Zeile (nach Schlüssel) auf (fast) jeder Seite in derselben Höhe? Eine Seite darf abweichen:
 * Die erste hat oft einen eigenen Kopf, die letzte ist manchmal ein Hinweisblatt.
 */
function onEveryPage(rows: Row[], pageCount: number, key: (s: string) => string): (r: Row) => boolean {
  const seen = new Map<string, Row[]>();
  for (const r of rows) { const k = key(r.text); if (!seen.has(k)) seen.set(k, []); seen.get(k)!.push(r); }
  const need = Math.max(2, pageCount - 1);
  return r => new Set(seen.get(key(r.text))!.filter(o => Math.abs(o.y - r.y) <= Y_TOLERANCE).map(o => o.page)).size >= need;
}

/** Kennzeichen für Zeilen, bei denen die Zahlen abweichen dürfen (in `known`). */
const LOOSE = '~';

/**
 * Zeilen, die im Auszug auf jeder Seite (ab der zweiten) an derselben Stelle stehen. Mit `~` davor: nur bis auf
 * Zahlen gleich (Seitenzahl, Übertrag). Einzeln noch kein Beleg, siehe oben.
 */
export function repeatedLines(layout: PdfLayout): string[] {
  const rows = rowsOf(layout);
  const exact = onEveryPage(rows, layout.pages || 0, exactKey);
  const loose = onEveryPage(rows, layout.pages || 0, looseKey);
  const out = new Map<string, string>();
  for (const r of rows) {
    if (!usable(r.text)) continue;
    if (exact(r)) out.set(exactKey(r.text), r.text);
    // Ohne Zahlen muss genug Text bleiben: „Rechnung 12“ oder ein Datum mit Betrag sind keine Seitenelemente
    else if (loose(r) && (r.text.replace(/\d[\d.,]*/g, ' ').match(/\p{L}{3,}/gu) || []).length >= 2) out.set(LOOSE + looseKey(r.text), LOOSE + r.text);
  }
  return [...out.values()];
}

const knownKey = (t: string) => (t.startsWith(LOOSE) ? LOOSE + looseKey(t.slice(1)) : exactKey(t));

/** Seitenelemente eines Layouts aus mehreren Auszügen: Zeilen, die in der Mehrheit der mehrseitigen Auszüge wiederkehren. */
export function knownFurnitureLines(layouts: PdfLayout[]): string[] {
  const multi = layouts.filter(l => (l.pages || 0) >= 2);
  if (multi.length < 2) return [];
  const count = new Map<string, { text: string; n: number }>();
  for (const l of multi) {
    for (const text of repeatedLines(l)) {
      const c = count.get(knownKey(text)) || { text, n: 0 };
      c.n++;
      count.set(knownKey(text), c);
    }
  }
  const need = Math.max(2, Math.ceil(multi.length / 2));
  return [...count.values()].filter(c => c.n >= need).map(c => c.text);
}

/** Seitenelemente eines Auszugs. `known`: Zeilen aus `knownFurnitureLines` (andere Auszüge desselben Layouts). */
export function pageFurniture(layout: PdfLayout, known: string[] = []): Furniture[] {
  const rows = rowsOf(layout);
  const keys = new Set(known.map(knownKey));
  if ((layout.pages || 0) >= OWN_EVIDENCE_PAGES) for (const t of repeatedLines(layout)) keys.add(knownKey(t));
  const exact = rows.map(r => usable(r.text) && keys.has(exactKey(r.text)));

  const seen = new Set<string>();
  const out: Furniture[] = [];
  rows.forEach((r, i) => {
    let loose = false;
    if (!exact[i]) {
      if (!usable(r.text)) return;
      // nur bis auf Zahlen gleich (Seitenzahl, Übertrag)
      if (!keys.has(LOOSE + looseKey(r.text))) return;
      loose = true;
    }
    const key = loose ? LOOSE + looseKey(r.text) : exactKey(r.text);
    if (seen.has(key)) return;
    seen.add(key);
    // Einzelne Textstücke nur, wenn sie lang und mehrteilig sind – ein Wort wie „Kontonummer“ kommt auch in Buchungen vor
    const parts = r.items.filter(t => t !== r.text && t.length >= 12 && t.split(' ').length >= 2 && usable(t));
    const near = [rows[i - 2], rows[i - 1], rows[i + 1], rows[i + 2]].filter(n => n && n.page === r.page).flatMap(n => n.text.toLowerCase().split(' '));
    out.push({ line: r.text, loose, near, patterns: [r.text, ...parts].map(t => toPattern(t, loose)) });
  });
  return out;
}

function hits(text: string, furniture: Furniture[]): Furniture[] {
  return furniture.filter(f => f.patterns.some(p => { p.lastIndex = 0; return p.test(text); }));
}

/** Enthält der Text Seitenelemente (mindestens zwei verschiedene)? Liefert sie, sonst []. */
export function furnitureIn(text: string | null | undefined, furniture: Furniture[]): string[] {
  if (!text || furniture.length < 2) return [];
  const found = hits(text, furniture);
  return found.length >= 2 ? found.map(f => f.line) : [];
}

/** Seitenelemente aus einem Buchungstext entfernen (nur wenn mindestens zwei darin vorkommen). */
export function stripFurniture(text: string, furniture: Furniture[]): string {
  if (furniture.length < 2) return text;
  const found = hits(text, furniture);
  if (found.length < 2) return text;
  // Alles vor dem ersten Seitenelement gehört sicher zur Buchung
  let first = text.length;
  for (const f of found) for (const p of f.patterns) { p.lastIndex = 0; const m = p.exec(text); if (m && m.index < first) first = m.index; }
  let tail = text.slice(first);
  for (const f of [...found].sort((a, b) => b.line.length - a.line.length)) {
    for (const p of f.patterns) { p.lastIndex = 0; tail = tail.replace(p, ' '); }
  }
  // Bleiben dahinter nur Bruchstücke von Seitenelementen („und EUR-Konto Kontonummer“), fallen sie auch weg.
  // Geht die Buchung auf der nächsten Seite weiter, bleibt der Rest stehen.
  const words = new Set(furniture.flatMap(f => [...f.line.toLowerCase().split(' '), ...f.near]));
  const rest = collapse(tail);
  if (rest && rest.split(' ').every(w => words.has(w.toLowerCase()))) tail = '';
  return stripPageBreak(`${text.slice(0, first)} ${tail}`);
}

/** Buchungstexte eines Ergebnisses bereinigen. `cleaned` = Zahl der geänderten Buchungen. */
export function cleanResult(result: ScriptResult, furniture: Furniture[]): { result: ScriptResult; cleaned: number } {
  if (furniture.length < 2) return { result, cleaned: 0 };
  let cleaned = 0;
  const transactions = result.transactions.map(t => {
    const purpose = t.purpose ? stripFurniture(t.purpose, furniture) || null : t.purpose;
    const counterparty = t.counterparty ? stripFurniture(t.counterparty, furniture) || null : t.counterparty;
    if (purpose === t.purpose && counterparty === t.counterparty) return t;
    cleaned++;
    return { ...t, purpose, counterparty };
  });
  return cleaned ? { result: { ...result, transactions }, cleaned } : { result, cleaned: 0 };
}

/** Beschreibung für UI und Reparatur-Auftrag, wenn Buchungstexte Seitenelemente enthalten; sonst null. */
export function furnitureProblem(result: ScriptResult, furniture: Furniture[]): string | null {
  if (furniture.length < 2) return null;
  const bad: string[] = [];
  for (const t of result.transactions) {
    const found = [...new Set([...furnitureIn(t.purpose, furniture), ...furnitureIn(t.counterparty, furniture)])];
    if (found.length) bad.push(`${t.date} ${t.amount}: enthält ${found.slice(0, 3).map(l => `„${l.slice(0, 60)}“`).join(', ')}`);
  }
  if (!bad.length) return null;
  return `Seitenkopf oder Fußzeile im Buchungstext (${bad.length} Buchung${bad.length === 1 ? '' : 'en'}): Diese Zeilen stehen auf jeder Seite an derselben Stelle und gehören zu keiner Buchung. `
    + `Sie dürfen weder in purpose noch in counterparty landen; eine Buchung endet vor dem Seitenwechsel oder geht nach dem Seitenkopf weiter.\n${bad.slice(0, 8).join('\n')}`;
}
