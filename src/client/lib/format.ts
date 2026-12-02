const eurFormat = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });

export function fmt(n: number | null | undefined): string {
  return eurFormat.format(n || 0);
}

/** Betrag in Euro; mit sign: true immer mit Vorzeichen (+/−). */
export function formatEUR(n: number | null | undefined, opts: { sign?: boolean; decimals?: number } = {}): string {
  const v = n || 0;
  const d = opts.decimals ?? 2;
  const s = Math.abs(v).toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d }) + ' €';
  if (opts.sign) return (v >= 0 ? '+' : '−') + s;
  return v < 0 ? '−' + s : s;
}

export function fmtDate(d: string | null | undefined): string {
  if (!d) return '\u2014';
  const [y, m, day] = d.split('-');
  return `${day}.${m}.${y}`;
}
