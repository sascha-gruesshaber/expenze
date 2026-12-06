import { useQuery, useMutation, useQueryClient, useInfiniteQuery } from '@tanstack/react-query';
import { apiFetch, apiPost, apiPatch } from './client';
import { accountParams, filterQs, invalidateTransactionData, type ScopeFilters } from './shared';

export type CategorySource = 'rule' | 'ai' | 'user' | 'import';

export interface Transaction {
  id: number;
  account_number: string | null;
  bu_date: string | null;
  value_date: string | null;
  type: string | null;
  description: string | null;
  counterparty: string | null;
  amount: number | null;
  direction: string | null;
  category: string | null;
  source_file: string | null;
  counterparty_iban: string | null;
  hash: string | null;
  account_id: number | null;
  bank_name: string | null;
  account_name?: string | null;
  purpose?: string | null;
  creditor_id?: string | null;
  mandate_reference?: string | null;
  balance_after?: number | null;
  note?: string | null;
  category_source?: CategorySource | null;
  category_locked?: boolean | number;
  is_transfer?: boolean | number;
  /** Eigenes Gegenkonto der Umbuchung (auch Konto ohne Auszüge) */
  transfer_account_id?: number | null;
  transfer_account_name?: string | null;
  transfer_account_type?: string | null;
  import_id?: number | null;
}

interface TransactionPage {
  items: Transaction[];
  total: number;
  /** Anzahl Umbuchungen im Filter (nicht in income/expenses enthalten) */
  transfers?: number;
  income: number;
  expenses: number;
  next_offset: number | null;
}

export interface TransactionQuery extends ScopeFilters {
  search?: string; direction?: string; category?: string; counterparty?: string;
  min?: string; max?: string; source?: string; transfer?: string;
  sort?: string; order?: string;
}

export function transactionQueryString(q: TransactionQuery): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v && k !== 'account') params.set(k, v);
  if (q.account) accountParams(params, q.account);
  return params.toString();
}

/** Filter-Objekt (Kontoauswahl aufgelöst) für Sammelaktionen „alle Treffer“. */
export function transactionFilterObject(q: TransactionQuery): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(transactionQueryString(q)).entries());
}

/** Seitenweise Buchungen mit Summen über den gesamten Filter. */
export function useTransactionPage(q: TransactionQuery) {
  const qs = transactionQueryString(q);
  return useInfiniteQuery<TransactionPage>({
    queryKey: ['transactions', 'page', qs],
    queryFn: ({ pageParam }) => apiFetch(`/transactions/page?${qs}&limit=100&offset=${pageParam}`),
    initialPageParam: 0,
    getNextPageParam: (last) => last.next_offset ?? undefined,
  });
}

export function useTransactions(q: TransactionQuery & { limit?: string }) {
  const qs = filterQs(q);
  return useQuery<Transaction[]>({ queryKey: ['transactions', qs], queryFn: () => apiFetch(`/transactions${qs}`) });
}

export function useUpdateTransaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: number; category?: string; note?: string | null; is_transfer?: boolean; category_locked?: boolean; transfer_account_id?: number | null }) =>
      apiPatch<Transaction>(`/transactions/${id}`, data),
    onSuccess: () => invalidateTransactionData(qc),
  });
}

/** Zustand einer Buchung vor einer Sammelaktion (für „Rückgängig“). */
export interface TxSnapshot {
  id: number;
  category: string | null;
  category_source: string | null;
  category_locked: boolean;
  is_transfer: boolean;
  transfer_account_id?: number | null;
  transfer_locked?: boolean;
}

export function useBulkUpdateTransactions() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { ids?: number[]; filter?: Record<string, string>; category?: string; is_transfer?: boolean }) =>
      apiPost<{ success: boolean; updated: number; previous: TxSnapshot[] }>('/transactions/bulk', data),
    onSuccess: () => invalidateTransactionData(qc),
  });
}

export function useRestoreTransactions() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (items: TxSnapshot[]) => apiPost<{ restored: number }>('/transactions/restore', { items }),
    onSuccess: () => invalidateTransactionData(qc),
  });
}
