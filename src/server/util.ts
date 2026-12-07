export const nowIso = () => new Date().toISOString();

export const round2 = (n: number) => Math.round(n * 100) / 100;

export const normIban = (s: string) => s.replace(/\s/g, '').toUpperCase();

/** Prüfziffer nach ISO 7064 (mod 97-10) über eine Zeichenfolge aus Ziffern und Buchstaben (A = 10 … Z = 35). */
function mod97(s: string): number {
  let rest = 0;
  for (const ch of s) {
    const v = ch >= 'A' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of v) rest = (rest * 10 + Number(d)) % 97;
  }
  return rest;
}

/** Eine echte IBAN: Aufbau und Prüfziffer stimmen. Referenzen, Gläubiger-IDs und Lesefehler fallen durch. */
export function isIban(s: string | null | undefined): boolean {
  const v = normIban(s || '');
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(v)) return false;
  return mod97(v.slice(4) + v.slice(0, 4)) === 1;
}

/** IBAN in einheitlicher Schreibweise, oder null, wenn der Wert keine gültige IBAN ist. */
export const validIban = (s: string | null | undefined): string | null => (isIban(s) ? normIban(s!) : null);

/** SEPA-Gläubiger-ID (z. B. DE98ZZZ09999999999): Land, Prüfziffer, Geschäftsbereich, nationale Kennung. */
export function isCreditorId(s: string | null | undefined): boolean {
  const v = normIban(s || '');
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{3}[A-Z0-9]{1,28}$/.test(v) || isIban(v)) return false;
  // Der Geschäftsbereich (Stellen 5–7) geht nicht in die Prüfziffer ein
  return mod97(v.slice(7) + v.slice(0, 4)) === 1;
}

/**
 * Name für den Vergleich: Kleinbuchstaben, Umlaute und ß in jeder Bankschreibweise gleich
 * („Strüßner“, „Struessner“, „Strusner“), nur Buchstaben, Wörter sortiert.
 */
export function nameTokens(s: string | null | undefined): string[] {
  return (s || '').toLowerCase()
    .replace(/ä|ae/g, 'a').replace(/ö|oe/g, 'o').replace(/ü|ue/g, 'u').replace(/ß|ss/g, 's')
    .split(/[^a-z]+/).filter(t => t.length > 1).sort();
}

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

/**
 * Was Banken und Vorlagen ins IBAN-Feld einer Buchung schreiben, ist nicht immer eine IBAN: Bei Lastschriften
 * steht dort mitunter die Gläubiger-ID, bei Kartenzahlungen eine Referenz. Im Feld bleibt nur eine gültige IBAN;
 * eine Gläubiger-ID wandert in ihr eigenes Feld, alles andere entfällt.
 */
export function splitIbanField(iban: string | null | undefined, creditorId: string | null | undefined) {
  const raw = (iban || '').trim();
  if (!raw || isIban(raw)) return { counterparty_iban: raw || null, creditor_id: creditorId || null };
  return { counterparty_iban: null, creditor_id: creditorId || (isCreditorId(raw) ? normIban(raw) : null) };
}

/** Ein „Kontostand“, der in Wahrheit das Datum der Buchung ist (23.03.2026 als 23032026). */
export function isDateAsNumber(value: number | null | undefined, ...dates: (string | null | undefined)[]): boolean {
  if (value == null || !Number.isInteger(value) || value < 10_000) return false;
  const digits = String(value);
  return dates.some(d => {
    const m = /^(\d{2})(\d{2})-(\d{2})-(\d{2})/.exec(d || '');
    if (!m) return false;
    const [, cc, yy, mm, dd] = m;
    // Führende Nullen gehen in der Zahl verloren (01.04.2026 → 1042026)
    return [`${dd}${mm}${cc}${yy}`, `${cc}${yy}${mm}${dd}`, `${dd}${mm}${yy}`, `${yy}${mm}${dd}`].some(v => String(Number(v)) === digits);
  });
}
