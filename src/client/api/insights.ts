import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiFetch, apiPost, apiPut, apiDelete } from './client';
import { scopeQs } from './shared';

export interface CategoryMonthStat {
  category: string;
  spent: number;
  avg: number;
  delta: number;
  budget: number | null;
  projected: number;
}

/** Aufgelaufene Ausgaben je Tag; Index 0 ist der 1. des Monats */
export interface MonthPace {
  days: number;
  /** Tag der neuesten Buchung im laufenden Monat, sonst der letzte Tag */
  elapsed: number;
  current: number[];
  /** Schnitt der Vormonate, `null` ohne Vormonate */
  typical: number[] | null;
  /** Zahl der Vormonate im Schnitt */
  months: number;
  /** Hochrechnung zum Monatsende, nur im laufenden Monat */
  projected: number | null;
}

export interface MonthOverview {
  month: string;
  latest_date: string | null;
  is_current: boolean;
  progress: number;
  pace: MonthPace;
  income: number;
  expenses: number;
  categories: CategoryMonthStat[];
}

export function useMonthOverview(account?: string, month?: string) {
  const qs = scopeQs(account, { month });
  return useQuery<MonthOverview>({ queryKey: ['insights', 'overview', qs], queryFn: () => apiFetch(`/insights/overview${qs}`) });
}

export interface RecurringPayment {
  key: string;
  counterparty: string;
  direction: 'debit' | 'credit';
  category: string | null;
  rhythm: string;
  interval_days: number;
  amount: number;
  monthly_cost: number;
  count: number;
  first_date: string;
  last_date: string;
  next_date: string;
  active: boolean;
  price_change: { from: number; to: number; since: string } | null;
}

export function useRecurring(account?: string) {
  const qs = scopeQs(account);
  return useQuery<{ items: RecurringPayment[]; monthly_total: number }>({
    queryKey: ['insights', 'recurring', qs],
    queryFn: () => apiFetch(`/insights/recurring${qs}`),
  });
}

export interface Anomaly {
  kind: 'unusual_amount' | 'category_spike' | 'new_recurring' | 'price_change';
  title: string;
  detail: string;
  amount: number;
  date?: string;
  link: Record<string, string>;
}

export function useAnomalies(account?: string) {
  const qs = scopeQs(account);
  return useQuery<{ items: Anomaly[] }>({ queryKey: ['insights', 'anomalies', qs], queryFn: () => apiFetch(`/insights/anomalies${qs}`) });
}

export interface BalanceHistory {
  accounts: string[];
  series: { month: string; total: number; accounts: Record<string, number> }[];
}

export function useBalanceHistory(account?: string) {
  const qs = scopeQs(account);
  return useQuery<BalanceHistory>({ queryKey: ['insights', 'balance', qs], queryFn: () => apiFetch(`/insights/balance${qs}`) });
}

export interface MonthlyReview {
  month: string;
  headline: string;
  summary: string;
  highlights: string[];
  tips: string[];
  generated_at: string;
  preliminary: boolean;
  /** Neueste Buchung zum Zeitpunkt der Erstellung */
  data_until?: string | null;
}

export function useMonthlyReview(month?: string) {
  return useQuery<MonthlyReview | null>({
    queryKey: ['insights', 'review', month],
    queryFn: () => apiFetch(`/insights/review?month=${month}`),
    enabled: !!month,
  });
}

export function useGenerateReview() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (month: string) => apiPost<MonthlyReview>('/insights/review', { month }),
    onSuccess: (data) => qc.setQueryData(['insights', 'review', data.month], data),
  });
}

/** Budget setzen; ohne Betrag (oder 0) wird es entfernt. */
export function useSetBudget() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ category, amount }: { category: string; amount: number | null }) =>
      amount && amount > 0
        ? apiPut('/budgets', { category, amount })
        : apiDelete(`/budgets/${encodeURIComponent(category)}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['insights'] }),
  });
}

export interface CategoryTrend {
  months: string[];
  rows: { category: string; values: number[]; total: number; avg: number; last: number; delta_pct: number | null }[];
  totals: { month: string; income: number; expenses: number; savings: number; rental: number; surplus: number; savings_rate: number | null }[];
}

export function useCategoryTrend(account?: string, months = 12, until?: string) {
  const qs = scopeQs(account, { months: String(months), until });
  return useQuery<CategoryTrend>({ queryKey: ['insights', 'trend', qs], queryFn: () => apiFetch(`/insights/trend${qs}`) });
}
