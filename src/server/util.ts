export const nowIso = () => new Date().toISOString();

export const round2 = (n: number) => Math.round(n * 100) / 100;

export const normIban = (s: string) => s.replace(/\s/g, '').toUpperCase();

export function parseJson<T>(s: string | null | undefined, fallback: T): T {
  try { return s ? JSON.parse(s) as T : fallback; } catch { return fallback; }
}

/** Heutiges Datum (YYYY-MM-DD) in der Zeitzone des Nutzers, für „Heute weiter mit KI“. */
/** „2026-02-28“ ja, „2026-02-31“ oder „2026-13-01“ nein: ein Tag, den es im Kalender gibt. */
export function isRealDay(d: unknown): d is string {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const t = new Date(`${d}T00:00:00Z`);
  return !isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
}

export function todayLocal(d = new Date()): string {
  return d.toLocaleDateString('sv-SE', { timeZone: process.env.TZ || 'Europe/Berlin' });
}

/** Letzter Tag eines Monats „YYYY-MM“ als „YYYY-MM-DD“. */
export function monthEnd(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/** Fehler mit HTTP-Status, dessen Meldung (deutsch, kurz) so beim Nutzer ankommt. */
export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
