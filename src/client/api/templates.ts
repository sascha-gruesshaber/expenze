import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiFetch, apiPost, apiPatch, apiDelete } from './client';

/** Spalte der CSV für ein Feld (wie BankTemplateConfig in src/server/parsers/types.ts) */
export interface ColumnMapping {
  column: string;
  fallbackIndex?: number;
  defaultValue?: string;
  joinColumns?: string[];
  joinSeparator?: string;
}

export interface FallbackRule { field: string; when: 'empty'; copyFrom: string }

export interface CsvTemplateConfig {
  detection: { headerStartsWith: string };
  csv: { delimiter: 'auto' | ';' | ','; minColumnsPerRow: number };
  columns: Record<string, ColumnMapping | undefined>;
  descriptionTemplate: string;
  hashFields: string[];
  typeMap?: Record<string, string>;
  fallbacks?: FallbackRule[];
}

/** Eingebaute Formate (MT940, CAMT.052, PDF) haben statt einer CSV-Beschreibung nur `_format`. */
export type TemplateConfig = Partial<CsvTemplateConfig> & { _format?: string };

export interface BankTemplate {
  id: string;
  name: string;
  version: number;
  config: TemplateConfig;
  is_builtin: boolean;
  is_ai_generated: boolean;
  enabled: boolean;
  created_at: string | null;
  updated_at: string | null;
  matchedAccounts?: { name: string; bank: string; txCount: number }[];
  txCount?: number;
}

/** Buchung aus dem Vorlagen-Test */
export interface TemplateTestRow {
  bu_date: string | null;
  counterparty: string;
  description: string;
  amount: number;
  direction: 'credit' | 'debit';
}

export function useBankTemplates() {
  return useQuery<BankTemplate[]>({ queryKey: ['bankTemplates'], queryFn: () => apiFetch('/bank-templates') });
}

function useTemplateMutation<V, R>(mutationFn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn, onSuccess: () => qc.invalidateQueries({ queryKey: ['bankTemplates'] }) });
}

export const useCreateBankTemplate = () =>
  useTemplateMutation((data: { id: string; name: string; config: CsvTemplateConfig }) => apiPost<BankTemplate>('/bank-templates', data));

export const useUpdateBankTemplate = () =>
  useTemplateMutation(({ id, ...data }: { id: string; name?: string; config?: TemplateConfig }) => apiPatch<BankTemplate>(`/bank-templates/${id}`, data));

export const useDeleteBankTemplate = () =>
  useTemplateMutation((id: string) => apiDelete<{ success: boolean }>(`/bank-templates/${id}`));

export function useTestBankTemplate() {
  return useMutation({
    mutationFn: (data: { config: TemplateConfig; csvText: string; bankName?: string }) =>
      apiPost<{ transactions: TemplateTestRow[]; total: number }>('/bank-templates/test', data),
  });
}
