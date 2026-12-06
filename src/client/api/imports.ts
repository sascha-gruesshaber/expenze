import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiFetch, apiPost, apiPut, apiDelete } from './client';
import { invalidateTransactionData } from './shared';

export type ImportJobStatus =
  | 'queued' | 'parsing' | 'conflict' | 'ai_consent' | 'template_choice' | 'needs_review'
  | 'confirmed' | 'importing' | 'done' | 'error' | 'discarded';

/** Entscheidung, wenn eine geprüfte PDF-Vorlage passt */
export type PdfTemplateChoice = 'template' | 'ai_once' | 'ai_today' | 'ai_more';

export interface ImportJob {
  id: number;
  filename: string;
  status: ImportJobStatus;
  bank: string | null;
  total: number | null;
  duplicates: number | null;
  records_imported: number | null;
  records_skipped: number | null;
  imported_at: string | null;
  created_at: string | null;
  updated_at: string | null;
  saldo_warning: string | null;
  ai_generated: boolean;
  error: string | null;
  consent_reason: string | null;
  matching_templates: { id: string; name: string }[] | null;
  /** Status template_choice: die passende, geprüfte PDF-Vorlage */
  template_choice: { parser_id: number; name: string; version: number; proofs: number; proofs_required: number; samples: number } | null;
  file_size: number | null;
  /** Name des Upload-Tokens, wenn die Datei per Skript kam; sonst null (im Browser hochgeladen) */
  source: string | null;
  progress: { processed: number; total: number } | null;
}

export interface PreviewTransaction {
  bu_date: string | null;
  counterparty: string;
  description: string;
  amount: number;
  direction: 'credit' | 'debit';
  type: string;
  purpose: string | null;
  currency: string | null;
  balance_after: number | null;
  counterparty_iban: string | null;
  isDuplicate: boolean;
}

interface ImportJobDetail extends ImportJob {
  has_file: boolean;
  preview: {
    accountInfo?: { accountNumber?: string; iban?: string; bankName?: string };
    transactions: PreviewTransaction[];
    /** Nur bei PDFs: wie der Auszug gelesen wurde */
    pdfInfo?: {
      mode: 'script' | 'consensus' | 'single';
      parser?: { id: number; name: string; version: number; status: string };
      models?: { model: string; agreed: boolean; error?: string }[];
      sample_id: number;
      saldo_ok: boolean;
      saldo_message?: string;
    };
  } | null;
}

interface ImportJobList {
  jobs: ImportJob[];
  /** Geprüfte PDF-Vorlagen, die auf Freischaltung warten (ohne offene Rückfrage im Import) */
  templates_ready: NonNullable<ImportJob['template_choice']>[];
  attention: number;
  active: number;
}

/** Alle Importe; pollt, solange etwas läuft. */
export function useImportJobs() {
  const qc = useQueryClient();
  return useQuery<ImportJobList>({
    queryKey: ['imports'],
    queryFn: async () => {
      const prev = qc.getQueryData<ImportJobList>(['imports']);
      const data = await apiFetch<ImportJobList>('/imports');
      // Ein Import wurde fertig: abhängige Daten neu laden
      const finished = data.jobs.some(j => j.status === 'done' && prev?.jobs.find(p => p.id === j.id && p.status !== 'done'));
      if (finished) { invalidateTransactionData(qc); qc.invalidateQueries({ queryKey: ['archive'] }); }
      return data;
    },
    refetchInterval: (q) => (q.state.data && q.state.data.active > 0 ? 1000 : 15000),
  });
}

export function useImportJob(id: number | null) {
  return useQuery<ImportJobDetail>({
    queryKey: ['imports', id],
    queryFn: () => apiFetch(`/imports/${id}`),
    enabled: id !== null,
  });
}

export function useImportActions() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['imports'] });
  const opts = { onSuccess: refresh };
  return {
    upload: useMutation({
      mutationFn: (files: File[]) => {
        const fd = new FormData();
        files.forEach(f => fd.append('files', f));
        return apiPost<{ jobs: { id: number }[] }>('/imports', fd);
      },
      ...opts,
    }),
    confirm: useMutation({
      mutationFn: ({ id, bankName }: { id: number; bankName?: string }) => apiPost(`/imports/${id}/confirm`, { bankName }),
      ...opts,
    }),
    chooseTemplate: useMutation({
      mutationFn: ({ id, templateId }: { id: number; templateId: string }) => apiPost(`/imports/${id}/template`, { templateId }),
      ...opts,
    }),
    consent: useMutation({
      mutationFn: (id: number) => apiPost(`/imports/${id}/consent`, {}),
      onSuccess: () => { refresh(); qc.invalidateQueries({ queryKey: ['aiImportSetting'] }); },
    }),
    pdfTemplate: useMutation({
      mutationFn: ({ id, choice, count }: { id: number; choice: PdfTemplateChoice; count?: number }) => apiPost(`/imports/${id}/pdf-template`, { choice, count }),
      onSuccess: () => { refresh(); qc.invalidateQueries({ queryKey: ['pdfParsers'] }); },
    }),
    retry: useMutation({ mutationFn: (id: number) => apiPost(`/imports/${id}/retry`, {}), ...opts }),
    remove: useMutation({
      mutationFn: (id: number) => apiDelete<{ success: boolean; deleted_transactions: number }>(`/imports/${id}`),
      onSuccess: () => { refresh(); invalidateTransactionData(qc); qc.invalidateQueries({ queryKey: ['archive'] }); },
    }),
  };
}

export function useImportAutoApprove() {
  return useQuery<{ enabled: boolean }>({ queryKey: ['importAutoApprove'], queryFn: () => apiFetch('/settings/import-auto-approve') });
}

export function useSetImportAutoApprove() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) => apiPut<{ enabled: boolean }>('/settings/import-auto-approve', { enabled }),
    onSuccess: (data) => qc.setQueryData(['importAutoApprove'], data),
  });
}

export interface ImportTransaction {
  id: number;
  bu_date: string | null;
  value_date: string | null;
  type: string;
  description: string;
  counterparty: string;
  amount: number;
  direction: 'credit' | 'debit';
  category: string;
  source_file: string;
  counterparty_iban: string | null;
  purpose: string | null;
  currency: string | null;
  balance_after: number | null;
  bank_name: string;
  account_name: string;
}

export function useImportTransactions(importId: number | null) {
  return useQuery<{ import: ImportJob; transactions: ImportTransaction[] }>({
    queryKey: ['importTransactions', importId],
    queryFn: () => apiFetch(`/imports/${importId}/transactions`),
    enabled: importId !== null,
  });
}
