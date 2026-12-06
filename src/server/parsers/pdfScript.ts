/**
 * Ausführung KI-generierter PDF-Parser-Skripte in einer Sandbox (QuickJS als WebAssembly):
 * kein Zugriff auf Dateisystem, Netz oder Node-APIs, begrenzte Laufzeit und begrenzter Speicher.
 *
 * Vertrag des Skripts: Es definiert `function parse(doc)` und gibt ein ScriptResult zurück.
 * `doc` ist das PdfLayout (Zeilen mit Text und Spaltenpositionen).
 */
import { getQuickJS, shouldInterruptAfterDeadline } from 'quickjs-emscripten';
import type { PdfLayout } from './pdfLayout.js';

export interface ScriptTransaction {
  /** Buchungstag YYYY-MM-DD */
  date: string;
  /** Wertstellung YYYY-MM-DD */
  value_date?: string | null;
  /** Betrag mit Vorzeichen: negativ = Ausgabe/Soll, positiv = Einnahme/Haben */
  amount: number;
  counterparty?: string | null;
  purpose?: string | null;
  /** Buchungsart, z. B. Lastschrift, Gutschrift, Kartenzahlung */
  type?: string | null;
  iban?: string | null;
  creditor_id?: string | null;
  mandate_reference?: string | null;
  balance_after?: number | null;
}

/** Angaben zum Auszug selbst, für das Archiv. Zählen nicht zum Vergleich zweier Ergebnisse. */
export interface StatementInfo {
  /** Überschrift mit Nummer oder Monat, wie sie im Auszug steht, z. B. „Kontoauszug 11/2026“ */
  title: string | null;
  /** Zeitraum des Auszugs (YYYY-MM-DD), nur wenn er im Auszug steht */
  from: string | null;
  to: string | null;
}

export interface ScriptResult {
  account?: { iban?: string | null; account_number?: string | null; bank?: string | null; holder?: string | null };
  statement?: StatementInfo;
  opening_balance?: number | null;
  closing_balance?: number | null;
  transactions: ScriptTransaction[];
}

/**
 * Hilfsfunktionen, die jedem Skript zur Verfügung stehen. Bewusst klein und gut getestet,
 * damit generierter Code die fehleranfälligen Teile (Zahlen, Daten) nicht selbst schreiben muss.
 */
export const SCRIPT_HELPERS = String.raw`
/** Deutscher Betrag → Zahl. Versteht "1.234,56", "-1.234,56", "+7.494,67 €", "16,70 S" (Soll = negativ), "100,00 H", "751,58-". */
function parseAmount(s) {
  if (s === null || s === undefined) return NaN;
  var t = String(s).replace(/−/g, '-').replace(/EUR|€/gi, '').trim();
  var neg = false;
  var m = t.match(/^(.*?)\s*([SH])$/);
  if (m) { t = m[1].trim(); if (m[2] === 'S') neg = true; }
  if (/-$/.test(t)) { neg = !neg; t = t.slice(0, -1).trim(); }
  if (/^-/.test(t)) { neg = !neg; t = t.slice(1).trim(); }
  if (/^\+/.test(t)) t = t.slice(1).trim();
  t = t.replace(/\s/g, '');
  if (!/^\d{1,3}(\.\d{3})*(,\d+)?$|^\d+(,\d+)?$/.test(t)) return NaN;
  var n = parseFloat(t.replace(/\./g, '').replace(',', '.'));
  return neg ? -n : n;
}
/** "01.07.2025", "01.07.25" oder "01.07." (+ year) → "2025-07-01"; null wenn ungültig. */
function parseDate(s, year) {
  var m = String(s || '').trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{2,4})?$/);
  if (!m) return null;
  var y = m[3] ? Number(m[3]) : Number(year);
  if (!y) return null;
  if (y < 100) y += 2000;
  var d = Number(m[1]), mo = Number(m[2]);
  if (d < 1 || d > 31 || mo < 1 || mo > 12) return null;
  if (new Date(Date.UTC(y, mo - 1, d)).getUTCMonth() !== mo - 1) return null; // 31.02. gibt es nicht
  return y + '-' + (mo < 10 ? '0' : '') + mo + '-' + (d < 10 ? '0' : '') + d;
}
/** Text zwischen zwei x-Positionen (pt) einer Zeile. */
function textBetween(line, x1, x2) {
  return line.items.filter(function (i) { return i.x >= x1 && i.x < x2; }).map(function (i) { return i.text; }).join(' ').trim();
}
`;

export class ScriptError extends Error {}

const TIME_LIMIT_MS = 3000;
const MEMORY_LIMIT = 64 * 1024 * 1024;

/** Skript auf ein Layout anwenden. Wirft ScriptError mit verständlicher Meldung. */
export async function runPdfScript(script: string, layout: PdfLayout): Promise<ScriptResult> {
  const QuickJS = await getQuickJS();
  const code = `${SCRIPT_HELPERS}\n${script}\n;JSON.stringify(parse(${JSON.stringify(layout)}));`;
  let out: unknown;
  try {
    out = QuickJS.evalCode(code, {
      shouldInterrupt: shouldInterruptAfterDeadline(Date.now() + TIME_LIMIT_MS),
      memoryLimitBytes: MEMORY_LIMIT,
    });
  } catch (err: any) {
    const msg = err?.message || String(err);
    if (/interrupted/i.test(msg)) throw new ScriptError(`Skript-Zeitlimit (${TIME_LIMIT_MS} ms) überschritten`);
    throw new ScriptError(`Skriptfehler: ${msg}${err?.stack ? `\n${String(err.stack).split('\n').slice(0, 3).join('\n')}` : ''}`);
  }
  if (typeof out !== 'string') throw new ScriptError('parse(doc) hat nichts zurückgegeben');
  let result: any;
  try { result = JSON.parse(out); } catch { throw new ScriptError('Ergebnis ist kein gültiges JSON'); }
  return validateResult(result);
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Seitenwechsel aus einem Buchungstext entfernen: „Übertrag auf Blatt 4“, der Seitenkopf der nächsten
 * Seite und „Übertrag von Blatt 3“ hängen sonst an der letzten Buchung der Seite. Geht die Buchung auf
 * der nächsten Seite weiter, bleibt der Text dahinter erhalten. Fehlt „Übertrag von Blatt“, fällt nur die
 * Übertragszeile selbst weg (den Seitenkopf erkennt pdfFurniture). `truncated`: Text wurde abgeschnitten
 * (alte Daten), dann zählt auch ein angeschnittenes Ende und alles nach „Übertrag auf Blatt“ ist Seitenkopf.
 */
export function stripPageBreak(text: string, truncated = false): string {
  const between = truncated
    ? /\s*Übertrag\s+auf\s+Blatt\s+\d+\b[\s\S]*?(?:Übertrag\s+von\s+Blatt\s+\d+\b|$)/gi
    : /\s*Übertrag\s+auf\s+Blatt\s+\d+\b[\s\S]*?Übertrag\s+von\s+Blatt\s+\d+\b/gi;
  let s = text
    .replace(between, ' ')
    .replace(/\s*Übertrag\s+(?:auf|von)\s+Blatt\s+\d+\b/gi, ' ');
  if (truncated) s = s.replace(/\s+Übertrag(?:\s+a(?:uf?)?(?:\s+B(?:l(?:a(?:tt?)?)?)?)?)?\s*$/i, '');
  return s.replace(/\s+/g, ' ').trim();
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Angaben zum Auszug bereinigen: einzeiliger Titel mit Buchstaben, höchstens 80 Zeichen; Zeitraum nur vollständig. */
export function cleanStatement(v: any): StatementInfo {
  const s = v && typeof v === 'object' ? v : {};
  let title: string | null = typeof s.title === 'string' ? s.title.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).trim() : null;
  if (!title || title.length < 3 || !/\p{L}/u.test(title)) title = null;
  const day = (d: unknown) => (typeof d === 'string' && ISO_DAY.test(d) && !isNaN(Date.parse(d)) ? d : null);
  const from = day(s.from), to = day(s.to);
  return from && to && from <= to ? { title, from, to } : { title, from: null, to: null };
}

/** Struktur prüfen und bereinigen; grobe Fehler als ScriptError. */
export function validateResult(r: any): ScriptResult {
  if (!r || typeof r !== 'object' || !Array.isArray(r.transactions)) {
    throw new ScriptError('Ergebnis braucht ein Feld "transactions" (Array)');
  }
  const txs: ScriptTransaction[] = [];
  r.transactions.forEach((t: any, i: number) => {
    const amount = num(t?.amount);
    if (!t || typeof t.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(t.date)) {
      throw new ScriptError(`Buchung ${i + 1}: "date" fehlt oder ist nicht YYYY-MM-DD (${JSON.stringify(t?.date)})`);
    }
    // Zeilen über 0,00 („Rechnungsabschluss“) sind keine Buchung: weglassen statt den ganzen Auszug zu verwerfen
    if (amount === 0) return;
    if (amount === null) throw new ScriptError(`Buchung ${i + 1} (${t.date}): ungültiger Betrag ${JSON.stringify(t.amount)}`);
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    const text = (v: unknown) => (typeof v === 'string' ? stripPageBreak(v) || null : null);
    txs.push({
      date: t.date,
      value_date: typeof t.value_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(t.value_date) ? t.value_date : null,
      amount: Math.round(amount * 100) / 100,
      counterparty: text(t.counterparty),
      purpose: text(t.purpose),
      type: str(t.type),
      iban: str(t.iban)?.replace(/\s/g, '') ?? null,
      creditor_id: str(t.creditor_id),
      mandate_reference: str(t.mandate_reference),
      balance_after: num(t.balance_after),
    });
  });
  const acc = r.account && typeof r.account === 'object' ? r.account : {};
  const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  return {
    account: { iban: s(acc.iban)?.replace(/\s/g, '') ?? null, account_number: s(acc.account_number), bank: s(acc.bank), holder: s(acc.holder) },
    statement: cleanStatement(r.statement),
    opening_balance: num(r.opening_balance),
    closing_balance: num(r.closing_balance),
    transactions: txs,
  };
}
