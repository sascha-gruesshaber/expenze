import { useQuery } from '@tanstack/react-query';
import { apiFetch } from './client';
import { filterQs, scopeQs, type ScopeFilters } from './shared';

export interface MonthlyData {
  month: string;
  income: number;
  expenses: number;
  count: number;
}

/** Kategorie-Typen wie auf dem Server (src/server/defaultRules.ts) */
export type CategoryType = 'default' | 'fallback';

export interface CategoryData {
  category: string;
  total: number;
  count: number;
  category_type: CategoryType;
}

interface SummaryData {
  stats: {
    total_transactions: number;
    total_income: number;
    total_expenses: number;
    earliest: string;
    latest: string;
  };
}

export function useSummary(account?: string) {
  const qs = scopeQs(account);
  return useQuery<SummaryData>({ queryKey: ['summary', qs], queryFn: () => apiFetch(`/analysis/summary${qs}`) });
}

export function useMonthlyAnalysis(account?: string, range?: { dateFrom?: string; dateTo?: string }) {
  const hasRange = !!(range?.dateFrom && range?.dateTo);
  const qs = scopeQs(account, hasRange ? range : {});
  return useQuery<MonthlyData[]>({ queryKey: ['monthly', qs], queryFn: () => apiFetch(`/analysis/monthly${qs}`) });
}

export function useCategories(filters: ScopeFilters & { direction?: string }) {
  const qs = filterQs(filters);
  return useQuery<CategoryData[]>({ queryKey: ['categories', qs], queryFn: () => apiFetch(`/analysis/categories${qs}`) });
}

export function useDailySpending(filters: Omit<ScopeFilters, 'month'>) {
  const qs = filterQs(filters);
  return useQuery<{ day: string; value: number }[]>({ queryKey: ['dailySpending', qs], queryFn: () => apiFetch(`/analysis/daily${qs}`) });
}
