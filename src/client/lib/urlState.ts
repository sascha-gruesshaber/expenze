import { useCallback, useMemo, useRef } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';

/** Globale Filter, die beim Seitenwechsel erhalten bleiben. */
export const GLOBAL_FILTER_KEYS = ['year', 'month', 'account', 'dateFrom', 'dateTo'] as const;

/** Behält nur die globalen Filter aus den aktuellen Search-Params (für Links). */
export function keepGlobalSearch(prev: Record<string, unknown>) {
  const next: Record<string, unknown> = {};
  for (const k of GLOBAL_FILTER_KEYS) if (prev[k] !== undefined) next[k] = prev[k];
  return next;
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
    } as any);
  }, [navigate]);

  return [state, set];
}
