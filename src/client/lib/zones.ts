import { C } from './colors';
import type { Zone } from '../api/hooks';

/** Kontotyp → Bezeichnung des Kontos */
export const TYPE_LABELS: Record<string, string> = {
  checking: 'Girokonto',
  savings: 'Sparkonto',
  investment: 'Depot',
  rental: 'Mietkonto',
};

/** Zone, zu der ein Kontotyp gehört (siehe src/server/flows.ts) */
export const ZONE_LABELS: Record<Zone, string> = {
  checking: 'Alltag',
  savings: 'Rücklage',
  investment: 'Anlage',
  rental: 'Vermietung',
};

export const TYPE_OPTIONS = [
  { value: 'checking', label: 'Girokonto (Alltag)' },
  { value: 'savings', label: 'Sparkonto, Tagesgeld (Rücklage)' },
  { value: 'investment', label: 'Depot, Sparplan (Anlage)' },
  { value: 'rental', label: 'Mietkonto (Vermietung)' },
];

/** Was eine Überweisung vom Alltag auf ein Konto dieser Zone bedeutet */
export const ZONE_MEANING: Record<Zone, string> = {
  checking: 'Umbuchungen zwischen Alltagskonten sind neutral.',
  savings: 'Was hierhin fließt, ist gespart. Was zurückkommt, mindert das Gesparte.',
  investment: 'Was hierhin fließt, ist angelegt. Was zurückkommt, mindert das Gesparte.',
  rental: 'Was hierhin fließt, ist ein Zuschuss zur Vermietung: weder Konsum noch Sparen.',
};

export const zoneOf = (type: string | null | undefined): Zone =>
  (type === 'savings' || type === 'investment' || type === 'rental' ? type : 'checking');

/** Farbe einer Zone im wirksamen Theme */
export const zoneColor = (zone: Zone): string =>
  ({ checking: C.grey, savings: C.blue, investment: C.purple, rental: C.amber })[zone];

/**
 * Betrag aus deutscher oder englischer Schreibweise („10.000,50“, „10000.5“); NaN bei Unsinn.
 * „1.200“ und „1.000.000“ sind Tausenderpunkte, „12.50“ ein Dezimalpunkt.
 */
export function parseAmount(input: string): number {
  const s = input.replace(/[€\s]/g, '').replace(/−/g, '-');
  if (!s) return NaN;
  const german = s.includes(',') || /^-?\d{1,3}(\.\d{3})+$/.test(s);
  return Number(german ? s.replace(/\./g, '').replace(',', '.') : s);
}
