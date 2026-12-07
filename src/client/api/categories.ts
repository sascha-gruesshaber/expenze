import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiFetch, apiPost, apiPatch, apiDelete } from './client';
import { filterQs, invalidateRules, invalidateTransactionData, type ScopeFilters } from './shared';
import type { CategoryType } from './analysis';

export interface CategoryRule {
  id: number;
  category: string;
  pattern: string;
  match_field: string;
  match_type: string;
  priority: number;
  /** Nur Ausgaben ('debit') oder nur Einnahmen ('credit'); leer = beides */
  direction?: 'debit' | 'credit' | null;
  is_default: boolean;
  created_at: string | null;
  tx_count?: number;
}

export interface CategoryOverview {
  category: string;
  category_id: number;
  is_default: boolean;
  category_type: CategoryType;
  tx_count: number;
  total_debit: number;
  total_credit: number;
  rule_count: number;
}

export function useCategoryList() {
  return useQuery<string[]>({ queryKey: ['categoryList'], queryFn: () => apiFetch('/categories') });
}

export function useCategoryRules() {
  return useQuery<CategoryRule[]>({ queryKey: ['categoryRules'], queryFn: () => apiFetch('/category-rules') });
}

export function useCategoryOverview(filters: ScopeFilters = {}) {
  const qs = filterQs(filters);
  return useQuery<CategoryOverview[]>({ queryKey: ['categoryOverview', qs], queryFn: () => apiFetch(`/categories/overview${qs}`) });
}

export type NewCategoryRule = Omit<CategoryRule, 'id' | 'is_default' | 'created_at' | 'tx_count'>;

export function useCreateCategoryRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: NewCategoryRule) => apiPost<CategoryRule>('/category-rules', data),
    onSuccess: () => invalidateRules(qc),
  });
}

export function useUpdateCategoryRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: number } & Partial<NewCategoryRule>) => apiPatch<CategoryRule>(`/category-rules/${id}`, data),
    onSuccess: () => invalidateRules(qc),
  });
}

export function useDeleteCategoryRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => apiDelete<{ success: boolean }>(`/category-rules/${id}`),
    onSuccess: () => invalidateRules(qc),
  });
}

export function useCreateCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => apiPost<{ id: number; name: string }>('/categories', { name }),
    onSuccess: () => invalidateRules(qc),
  });
}

/** Umbenennen und Löschen ändern Kategorien überall: Budgets, Geldflüsse, Analyse, Vorschläge */
function useCategoryChange<V, R>(mutationFn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn, onSuccess: () => { invalidateTransactionData(qc); invalidateRules(qc); } });
}

export const useUpdateCategoryMeta = () =>
  useCategoryChange(({ id, ...data }: { id: number; name?: string }) =>
    apiPatch<{ id: number; name: string; category_type: string }>(`/categories/${id}`, data));

export const useDeleteCategory = () =>
  useCategoryChange(({ id, replacement_category }: { id: number; replacement_category: string }) =>
    apiPost<{ success: boolean; reassigned_transactions: number }>(`/categories/${id}/delete`, { replacement_category }));

export interface RulePreview {
  matches: number;
  differing: number;
  locked: number;
  samples: { id: number; bu_date: string | null; counterparty: string | null; description: string | null; category: string | null }[];
}

export function useRulePreview(rule: { pattern: string; match_field: string; match_type: string; direction?: string | null; category?: string }) {
  return useQuery<RulePreview>({
    queryKey: ['rulePreview', rule],
    queryFn: () => apiPost('/category-rules/preview', rule),
    enabled: rule.pattern.length > 0,
    staleTime: 10_000,
  });
}

export interface RuleApplyResult {
  changed: number;
  /** Davon ohne passende Regel: wieder offen („Sonstiges“). Nur beim Neuaufbau */
  reopened: number;
  /** Kategorie bleibt, aber die Festschreibung durch einen KI-Vorschlag fällt weg. Nur beim Neuaufbau */
  unlocked: number;
  applied: boolean;
  rebuild: boolean;
  summary: { change: string; count: number }[];
}

export function useApplyRules() {
  const qc = useQueryClient();
  return useMutation({
    // rebuild: die automatische Zuordnung von vorn, außer was der Nutzer selbst festgelegt hat
    mutationFn: (v: boolean | { dryRun: boolean; rebuild?: boolean }) => {
      const { dryRun, rebuild = false } = typeof v === 'boolean' ? { dryRun: v } : v;
      return apiPost<RuleApplyResult>('/category-rules/apply', { dry_run: dryRun, rebuild });
    },
    onSuccess: (r) => { if (r.applied) invalidateTransactionData(qc); },
  });
}

export interface CategorySuggestion {
  id: number;
  group_key: string;
  counterparty: string;
  direction: 'debit' | 'credit';
  suggested_category: string;
  is_new_category: boolean;
  confidence: 'high' | 'medium' | 'low';
  reason: string | null;
  tx_count: number;
  total: number;
  rhythm: string | null;
  /** `recurring`: Eine Regel lohnt sich (Lastschrift oder mehrere Buchungen), sonst ist es eine einzelne Zahlung */
  rule: { match_field: string; match_type: string; pattern: string; direction: 'debit' | 'credit'; label: string; recurring: boolean };
  samples: { id: number; bu_date: string | null; amount: number | null; direction: string | null; text: string | null }[];
}

interface SuggestionList {
  items: CategorySuggestion[];
  unsuggested: number;
  open_groups: number;
  run: { running: boolean; done: number; total: number; error?: string } | null;
}

export function useSuggestions() {
  const qc = useQueryClient();
  return useQuery<SuggestionList>({
    queryKey: ['suggestions'],
    queryFn: async () => {
      const prev = qc.getQueryData<SuggestionList>(['suggestions']);
      const data = await apiFetch<SuggestionList>('/suggestions');
      if (prev?.run?.running && !data.run?.running) qc.invalidateQueries({ queryKey: ['categoryList'] });
      return data;
    },
    refetchInterval: (q) => (q.state.data?.run?.running ? 1500 : false),
  });
}

export function useRefreshSuggestions() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiPost<{ started: boolean }>('/suggestions/refresh', {}),
    onSuccess: () => setTimeout(() => qc.invalidateQueries({ queryKey: ['suggestions'] }), 300),
  });
}

export function useDecideSuggestion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: number; action: 'accept' | 'reject' | 'keep'; category?: string; create_rule?: boolean }) =>
      apiPost<{ updated: number; rule_created: boolean }>(`/suggestions/${id}/decide`, body),
    // Optimistisch aus der Liste nehmen, damit die Inbox flüssig bleibt
    onMutate: async ({ id }) => {
      await qc.cancelQueries({ queryKey: ['suggestions'] });
      const prev = qc.getQueryData<SuggestionList>(['suggestions']);
      if (prev) qc.setQueryData<SuggestionList>(['suggestions'], { ...prev, items: prev.items.filter(i => i.id !== id) });
      return { prev };
    },
    onError: (_e, _v, ctx) => { if (ctx?.prev) qc.setQueryData(['suggestions'], ctx.prev); },
    onSettled: () => { invalidateTransactionData(qc); invalidateRules(qc); },
  });
}

export function useSuggestionTransactions(id: number | null) {
  return useQuery<{ id: number; bu_date: string | null; amount: number | null; direction: string | null; purpose: string | null; description: string | null; counterparty: string | null }[]>({
    queryKey: ['suggestionTx', id],
    queryFn: () => apiFetch(`/suggestions/${id}/transactions`),
    enabled: id !== null,
  });
}
