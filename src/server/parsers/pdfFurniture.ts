/**
 * Seitenköpfe und Fußzeilen eines Auszugs erkennen (ohne KI) und aus Buchungstexten heraushalten.
 *
 * Buchungen stehen auf einem Zeilenraster: Derselbe Händler landet leicht auf zwei Seiten in derselben Höhe.
 * „Gleicher Text, gleiche Höhe, zwei Seiten“ reicht deshalb nicht. Als Beleg zählt ein Auszug erst ab vier
 * Seiten, und nur Zeilen, die dort auf (fast) jeder Seite an derselben Stelle stehen. Gelernt (`knownFurnitureLines`)
 * wird eine Zeile, wenn das in der Mehrheit von mindestens drei solchen Auszügen desselben Layouts so ist.
 * Kürzere Auszüge lernen nichts, werden aber mit dem Gelernten bereinigt – an derselben Höhe wie gelernt.
 *
 * Ein Buchungstext gilt erst als verunreinigt, wenn er mindestens ZWEI verschiedene Seitenelemente enthält:
 * Ein einzelnes kann echt sein (der Bankname als Empfänger der Kontoführungsgebühr).
 */
import type { PdfLayout, PdfLine } from './pdfLayout.js';
import { stripPageBreak, type ScriptResult, type ScriptTransaction } from './pdfScript.js';

/** Höhenabweichung in pt, bis zu der zwei Zeilen als „gleiche Stelle“ gelten. */
const Y_TOLERANCE = 2.5;
/** Ab so vielen Seiten zählt ein Auszug als Beleg. */
const EVIDENCE_PAGES = 4;
/** So viele Auszüge mit Beleg braucht es mindestens, um aus ihnen zu lernen. */
const EVIDENCE_SAMPLES = 3;

/** Gelernte Zeile eines Layouts. */
export interface KnownLine {
  text: string;
  /** Abstand von oben in pt, an dem die Zeile steht */
  y: number;
  /** Zahlen dürfen abweichen (Seitenzahl, Erstellungsdatum) */
  loose: boolean;
}

export interface Furniture {
  /** Text der Zeile, wie er im Auszug steht (Leerzeichen vereinheitlicht) */
  line: string;
  loose: boolean;
  /** ganze Zeile zuerst, danach längere einzelne Textstücke (für Skripte, die nur eine Spalte lesen) */
  patterns: RegExp[];
}

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();
const lineText = (l: PdfLine) => collapse(l.items.map(i => i.text).join(' '));
/** Vergleichsschlüssel ohne Leerzeichen: manche PDFs sperren Text („R a iffe is e n b a n k“). */
const exactKey = (s: string) => s.toLowerCase().replace(/\s+/g, '');
const looseKey = (s: string) => exactKey(s).replace(/\d[\d.,]*/g, '#');
const keyOf = (text: string, loose: boolean) => (loose ? `~${looseKey(text)}` : exactKey(text));
const usable = (s: string) => s.replace(/\s/g, '').length >= 4 && /\p{L}{2}/u.test(s.replace(/\s/g, ''));
/** Ohne Zahlen muss genug Text bleiben: „Rechnung 12“ oder ein Datum mit Betrag sind keine Seitenelemente. */
const enoughWords = (s: string) => (s.replace(/\d[\d.,]*/g, ' ').match(/\p{L}{3,}/gu) || []).length >= 2;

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
 * Zeilen, die im Auszug auf (fast) jeder Seite in derselben Höhe stehen. Eine Seite darf abweichen: Die erste
 * hat oft einen eigenen Kopf, die letzte ist manchmal ein Hinweisblatt. Auszüge unter vier Seiten liefern nichts.
 */
export function repeatedLines(layout: PdfLayout): KnownLine[] {
  const pageCount = layout.pages || 0;
  if (pageCount < EVIDENCE_PAGES) return [];
  const rows = rowsOf(layout).filter(r => usable(r.text));
  const need = pageCount - 1;
  const out = new Map<string, KnownLine>();
  for (const loose of [false, true]) {
    const groups = new Map<string, Row[]>();
    for (const r of rows) { const k = keyOf(r.text, loose); if (!groups.has(k)) groups.set(k, []); groups.get(k)!.push(r); }
    for (const [k, list] of groups) {
      if (loose && (out.has(exactKey(list[0].text)) || !enoughWords(list[0].text))) continue;
      for (const r of list) {
        const pages = new Set(list.filter(o => Math.abs(o.y - r.y) <= Y_TOLERANCE).map(o => o.page));
        if (pages.size >= need) { out.set(k, { text: r.text, y: r.y, loose }); break; }
      }
    }
  }
  return [...out.values()];
}

/** Seitenelemente eines Layouts: Zeilen, die in der Mehrheit der Auszüge mit Beleg (≥ 4 Seiten, mindestens 3 Auszüge) wiederkehren. */
export function knownFurnitureLines(layouts: PdfLayout[]): KnownLine[] {
  const evidence = layouts.filter(l => (l.pages || 0) >= EVIDENCE_PAGES);
  if (evidence.length < EVIDENCE_SAMPLES) return [];
  const count = new Map<string, { line: KnownLine; n: number }>();
  for (const l of evidence) {
    for (const line of repeatedLines(l)) {
      const k = keyOf(line.text, line.loose);
      const c = count.get(k);
      // gleiche Zeile muss auch in derselben Höhe stehen
      if (c && Math.abs(c.line.y - line.y) > Y_TOLERANCE * 2) continue;
      if (c) c.n++; else count.set(k, { line, n: 1 });
    }
  }
  const need = Math.max(EVIDENCE_SAMPLES, Math.ceil(evidence.length / 2));
  return [...count.values()].filter(c => c.n >= need).map(c => c.line);
}

/** Gespeicherte Zeilen prüfen (Einstellung `pdf_furniture`); Unbrauchbares fällt weg. */
export function sanitizeKnownLines(v: unknown): KnownLine[] {
  if (!Array.isArray(v)) return [];
  return v.filter((l): l is KnownLine => !!l && typeof l.text === 'string' && typeof l.y === 'number' && typeof l.loose === 'boolean');
}

/**
 * Seitenelemente eines Auszugs: gelernte Zeilen (`known`, aus `knownFurnitureLines`), die hier in der gelernten
 * Höhe stehen. Ein Auszug ab vier Seiten bringt zusätzlich seine eigenen mit.
 */
export function pageFurniture(layout: PdfLayout, known: KnownLine[] = []): Furniture[] {
  const lines = [...known, ...repeatedLines(layout)];
  if (!lines.length) return [];
  const byKey = new Map<string, KnownLine[]>();
  for (const l of lines) { const k = keyOf(l.text, l.loose); if (!byKey.has(k)) byKey.set(k, []); byKey.get(k)!.push(l); }
  const at = (text: string, loose: boolean, y: number) => (byKey.get(keyOf(text, loose)) || []).some(l => Math.abs(l.y - y) <= Y_TOLERANCE * 2);

  const seen = new Set<string>();
  const out: Furniture[] = [];
  for (const r of rowsOf(layout)) {
    if (!usable(r.text)) continue;
    const loose = !at(r.text, false, r.y);
    if (loose && !at(r.text, true, r.y)) continue;
    const key = keyOf(r.text, loose);
    if (seen.has(key)) continue;
    seen.add(key);
    // Einzelne Textstücke nur, wenn sie lang und mehrteilig sind – ein Wort wie „Kontonummer“ kommt auch in Buchungen vor
    const parts = r.items.filter(t => t !== r.text && t.length >= 12 && t.split(' ').length >= 2 && usable(t));
    out.push({ line: r.text, loose, patterns: [r.text, ...parts].map(t => toPattern(t, loose)) });
  }
  return out;
}

interface Hit { start: number; end: number; line: string }

/** Fundstellen im Text, überlappende zusammengefasst. Derselbe Text an zwei Stellen oder in zwei Zeilen zählt einmal. */
function hits(text: string, furniture: Furniture[]): { ranges: Hit[]; distinct: number } {
  const raw: Hit[] = [];
  for (const f of furniture) {
    for (const p of f.patterns) {
      p.lastIndex = 0;
      for (let m = p.exec(text); m; m = p.exec(text)) {
        raw.push({ start: m.index, end: m.index + m[0].length, line: f.line });
        if (!m[0].length) p.lastIndex++;
      }
    }
  }
  raw.sort((a, b) => a.start - b.start || b.end - a.end);
  const ranges: Hit[] = [];
  for (const h of raw) {
    const last = ranges[ranges.length - 1];
    if (last && h.start < last.end) last.end = Math.max(last.end, h.end);
    else ranges.push({ ...h });
  }
  return { ranges, distinct: new Set(ranges.map(r => exactKey(text.slice(r.start, r.end)))).size };
}

/** Enthält der Text Seitenelemente (mindestens zwei verschiedene)? Liefert die betroffenen Zeilen, sonst []. */
export function furnitureIn(text: string | null | undefined, furniture: Furniture[]): string[] {
  if (!text || furniture.length < 2) return [];
  const h = hits(text, furniture);
  return h.distinct >= 2 ? [...new Set(h.ranges.map(r => r.line))] : [];
}

/**
 * Seitenelemente aus einem Buchungstext entfernen (nur wenn mindestens zwei verschiedene darin vorkommen).
 * Entfernt werden nur die Fundstellen selbst: Geht die Buchung auf der nächsten Seite weiter, bleibt der Rest stehen.
 */
export function stripFurniture(text: string, furniture: Furniture[]): string {
  if (furniture.length < 2) return text;
  const h = hits(text, furniture);
  if (h.distinct < 2) return text;
  let s = '';
  let pos = 0;
  for (const r of h.ranges) { s += `${text.slice(pos, r.start)} `; pos = r.end; }
  return stripPageBreak(s + text.slice(pos));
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
    + `Sie dürfen weder in purpose noch in counterparty landen; eine Buchung endet vor dem Seitenwechsel oder geht nach dem Seitenkopf weiter. `
    + `Der übrige Text der Buchung muss vollständig erhalten bleiben.\n${bad.slice(0, 8).join('\n')}`;
}

/**
 * Behält `after` allen Buchungstext von `before`, der kein Seitenelement ist? Schutz davor, dass eine Reparatur
 * den Seitenkopf loswird, indem sie Verwendungszwecke kürzt oder leert.
 */
export function keepsText(before: ScriptResult, after: ScriptResult, furniture: Furniture[]): boolean {
  const words = (t: ScriptTransaction) => `${t.counterparty || ''} ${t.purpose || ''}`.toLowerCase().split(/\s+/).filter(Boolean);
  const key = (t: ScriptTransaction) => `${t.date}|${Math.round(t.amount * 100)}`;
  const have = new Map<string, Set<string>>();
  for (const t of after.transactions) { if (!have.has(key(t))) have.set(key(t), new Set()); words(t).forEach(w => have.get(key(t))!.add(w)); }
  return cleanResult(before, furniture).result.transactions.every(t => {
    const got = have.get(key(t));
    return !!got && words(t).every(w => got.has(w));
  });
}
