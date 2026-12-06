import { useCallback, useMemo, useRef } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';

/** Globale Filter, die beim Seitenwechsel erhalten bleiben. */
const GLOBAL_FILTER_KEYS = ['year', 'month', 'account', 'dateFrom', 'dateTo'] as const;
export type GlobalSearch = Partial<Record<(typeof GLOBAL_FILTER_KEYS)[number], string>>;

/** Filter der Buchungsliste (/transactions) */
export const TX_FILTER_DEFAULTS = {
  search: '', direction: '', category: '', counterparty: '', min: '', max: '', source: '', transfer: '',
  /** Nur Buchungen aus einem bestimmten Import (Link aus dem Import-Verlauf) */
  import_id: '',
  sort: 'date', order: 'desc',
};
export type TxFilterState = typeof TX_FILTER_DEFAULTS;
export type TxSearch = Partial<TxFilterState>;

/** Die Werte kommen per JSON aus der URL: „2026“ wird zur Zahl, daher alles wieder zu Text machen. */
function pickStrings<K extends string>(raw: Record<string, unknown>, keys: readonly K[]): Partial<Record<K, string>> {
  const out: Partial<Record<K, string>> = {};
  for (const k of keys) {
    const v = raw[k];
    if (v !== undefined && v !== null && v !== '') out[k] = String(v);
  }
  return out;
}

export const validateGlobalSearch = (raw: Record<string, unknown>): GlobalSearch => pickStrings(raw, GLOBAL_FILTER_KEYS);
export const validateTxSearch = (raw: Record<string, unknown>): TxSearch =>
  pickStrings(raw, Object.keys(TX_FILTER_DEFAULTS) as (keyof TxFilterState)[]);

/** Behält nur die globalen Filter aus den aktuellen Search-Params (für Links). */
export function keepGlobalSearch(prev: GlobalSearch): GlobalSearch {
  return pickStrings(prev, GLOBAL_FILTER_KEYS);
}

/** „2026-03“ als Filter für einen Monat */
export const monthSearch = (ym: string) => ({ year: ym.slice(0, 4), month: String(parseInt(ym.slice(5, 7))) });

/** Search-Params für die Buchungsliste; leere Werte fallen weg, `account` übernimmt die Kontoauswahl. */
export function txSearch(params: TxSearch & GlobalSearch, account?: string): TxSearch & GlobalSearch {
  const s: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) if (v) s[k] = v;
  if (account) s.account = account;
  return s;
}

/**
 * Zustand in den URL-Search-Params: übersteht Reload und Zurück und lässt sich
 * verlinken. Leere Werte und Standardwerte werden aus der URL entfernt.
 */
export function useUrlState<T extends Record<string, string>>(defaults: T): [T, (patch: Partial<T>) => void] {
  const search = useSearch({ strict: false }) as Record<string, unknown>;
  const navigate = useNavigate();
  const defaultsRef = useRef(defaults);

  const keys = Object.keys(defaults);
  const state = useMemo(() => {
    const out: Record<string, string> = {};
    for (const k of keys) {
      const v = search[k];
      out[k] = v === undefined || v === null ? defaultsRef.current[k] : String(v);
    }
    return out as T;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(keys.map(k => search[k]))]);

  const set = useCallback((patch: Partial<T>) => {
    navigate({
      to: '.',
      replace: true,
      search: (prev: Record<string, unknown>) => {
        const next = { ...prev };
        for (const [k, v] of Object.entries(patch)) {
          if (v === undefined || v === '' || v === defaultsRef.current[k]) delete next[k];
          else next[k] = v;
        }
        return next;
      },
    });
  }, [navigate]);

  return [state, set];
}
