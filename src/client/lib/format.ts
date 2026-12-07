export const MONTHS_SHORT = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
export const MONTHS_LONG = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

const MINUS = '−';
/** Geschütztes Leerzeichen: Betrag und „€“, Zahl und „%“ bleiben in einer Zeile */
const NBSP = ' ';

/** Zahl im deutschen Format, negative Werte mit echtem Minuszeichen. */
export function formatNum(n: number | null | undefined, decimals = 0, maxDecimals = decimals): string {
  const v = n || 0;
  const s = Math.abs(v).toLocaleString('de-DE', { minimumFractionDigits: decimals, maximumFractionDigits: maxDecimals });
  return v < 0 && s !== '0' ? MINUS + s : s;
}

/**
 * Betrag in Euro. `sign`: immer mit Vorzeichen (+/−). `decimals`: Nachkommastellen (Standard 2).
 * `compact`: ganze Euro, unter 10 € mit Cent.
 */
export function formatEUR(n: number | null | undefined, opts: { sign?: boolean; decimals?: number; compact?: boolean } = {}): string {
  const v = n || 0;
  const d = opts.compact ? (Math.abs(v) < 10 ? 2 : 0) : (opts.decimals ?? 2);
  const s = Math.abs(v).toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d }) + NBSP + '€';
  if (opts.sign) return (v >= 0 ? '+' : MINUS) + s;
  return v < 0 ? MINUS + s : s;
}

/** Ganze Euro, z. B. für Achsen und Kennzahlen. */
export const eur0 = (n: number | null | undefined) => formatEUR(n, { decimals: 0 });

/** Prozent mit Leerzeichen: „12 %“. */
export function formatPct(n: number | null | undefined, decimals = 0): string {
  return `${formatNum(n, decimals)}${NBSP}%`;
}

/** „2026-03“ → „Mär 26“ (bzw. „Mär“ ohne Jahr). */
export function monthShort(ym: string, withYear = true): string {
  const name = MONTHS_SHORT[parseInt(ym.slice(5, 7)) - 1];
  if (!name) return ym;
  return withYear ? `${name} ${ym.slice(2, 4)}` : name;
}

/** „2026-03“ → „März 2026“. */
export function monthLong(ym: string | null | undefined): string {
  if (!ym) return '';
  const name = MONTHS_LONG[parseInt(ym.slice(5, 7)) - 1];
  return name ? `${name} ${ym.slice(0, 4)}` : ym;
}

/** „2026-03-01“ → „01.03.2026“; mit `short` „01.03.26“. Ohne Zeitzonen-Umrechnung. */
export function fmtDate(d: string | null | undefined, short = false): string {
  if (!d) return '–';
  const [y, m, day] = d.slice(0, 10).split('-');
  return `${day}.${m}.${short ? y.slice(2) : y}`;
}

/** Zeitstempel (ISO, UTC) in Ortszeit: „01.03.2026, 14:05“. */
export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '–';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** Dateigröße: „1,5 KB“. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${formatNum(bytes / 1024, 0, 1)} KB`;
  return `${formatNum(bytes / 1024 / 1024, 0, 1)} MB`;
}

/** Modellpreis in US-Dollar je Million Token: „0,15 $“, „kostenlos“. */
export function formatModelPrice(perMillion: number): string {
  if (perMillion === 0) return 'kostenlos';
  return `${formatNum(perMillion, 2, perMillion < 0.01 ? 4 : 2)} $`;
}

/** Kosten in US-Dollar, kleine Beträge in Cent: „0,4 ct“, „1,20 $“. */
export function formatUsd(v: number): string {
  return v < 1 ? `${formatNum(v * 100, v < 0.1 ? 2 : 1)} ct` : `${formatNum(v, 2)} $`;
}
