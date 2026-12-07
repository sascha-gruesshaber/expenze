import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiFetch, apiPost } from './client';
import { filterQs, invalidateTransactionData, type ScopeFilters } from './shared';
import type { Zone } from './accounts';

export interface FlowAccount {
  id: number; name: string; bank: string; zone: Zone; is_virtual: boolean; is_active: boolean;
  /** Zuflüsse von und Abflüsse zu eigenen Konten im Zeitraum */
  in: number; out: number; net: number;
  /** Eigene Buchungen des Kontos mit der Außenwelt (Zinsen, Miete, Raten); nur bei Konten mit Auszügen */
  ext_in: number; ext_out: number;
  balance: number | null; balance_date: string | null;
}

export interface FlowMonth {
  month: string; income: number; expenses: number;
  saved_accounts: number; rental: number; rest: number;
  saved: number; savings_rate: number | null;
  by_account: Record<string, number>;
}

export interface FlowSummary {
  from: string | null; to: string | null; latest_date: string | null;
  income: number; expenses: number;
  /** total = Einnahmen − Ausgaben − Zuschuss Vermietung = accounts + rest */
  saved: { total: number; accounts: number; rest: number };
  savings_rate: number | null;
  rental: { net: number; income: number; expenses: number; categories: { category: string; total: number }[] };
  income_categories: { category: string; total: number }[];
  expense_categories: { category: string; total: number }[];
  accounts: FlowAccount[];
  months: FlowMonth[];
}

/** Geldflüsse gelten immer über alle Konten, daher ohne Kontoauswahl. */
export function useFlowSummary({ account: _account, ...filters }: ScopeFilters) {
  const qs = filterQs(filters);
  return useQuery<FlowSummary>({ queryKey: ['flows', 'summary', qs], queryFn: () => apiFetch(`/flows${qs}`) });
}

export interface CandidateBooking {
  id: number; date: string | null; amount: number; direction: 'debit' | 'credit';
  counterparty: string | null; purpose: string | null; category: string | null; account: string | null;
}

export interface AccountCandidate {
  key: string; name: string; iban: string | null; count: number; out: number; in: number;
  /** So viele der Buchungen sind noch keine Umbuchung: Der Empfänger trägt den Namen der eigenen Konten */
  unmarked: number;
  first_date: string | null; last_date: string | null; categories: string[];
  /** Die letzten Buchungen an diesen Empfänger, neueste zuerst */
  recent: CandidateBooking[];
}

/** Gegenkonten aus den Buchungen, die eigene Konten sein könnten; `ignored` sind die ausgeblendeten. */
export function useAccountCandidates() {
  return useQuery<{ items: AccountCandidate[]; ignored: { key: string; name: string }[] }>({
    queryKey: ['flows', 'candidates'],
    queryFn: () => apiFetch('/flows/candidates'),
  });
}

/** Vorschlag ausblenden („kein eigenes Konto“) oder wieder anzeigen. */
export function useIgnoreCandidate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { key: string; name?: string; ignored: boolean }) => apiPost('/flows/candidates/ignore', v),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['flows', 'candidates'] }),
  });
}

/** „Keine Umbuchung“: Die Buchungen hinter einem Vorschlag werden wieder normale Buchungen. */
export function useReleaseCandidate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (key: string) => apiPost<{ released: number }>('/flows/candidates/release', { key }),
    onSuccess: () => invalidateTransactionData(qc),
  });
}

/** Die Buchungen hinter einem Vorschlag einem vorhandenen Konto zuordnen. */
export function useAssignCandidate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { key: string; account_id: number }) => apiPost<{ linked: number }>('/flows/candidates/assign', v),
    onSuccess: () => invalidateTransactionData(qc),
  });
}
