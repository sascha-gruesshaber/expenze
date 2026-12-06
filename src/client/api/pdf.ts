import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiFetch, apiPost, apiPut, apiDelete } from './client';
import type { AiProviderId } from './ai';

export type PdfParserStatus = 'learning' | 'ready' | 'active' | 'attention' | 'disabled';

export interface PdfVerification {
  model: string; ok: boolean; tx_count?: number; saldo_ok?: boolean; agreed?: boolean; error?: string; cost_usd?: number; at: string;
}

export interface PdfSampleInfo {
  id: number;
  filename: string;
  /** agreed = Modelle einig (Referenz), disputed = uneinig, pending, none = nur per Skript gelesen */
  status: 'agreed' | 'disputed' | 'pending' | 'none';
  import_id: number | null;
  created_at: string;
  cost_usd: number;
  verifications: PdfVerification[];
  check: { version: number; equal: boolean; saldo_ok: boolean; summary: string; at: string; current: boolean } | null;
  reference_count: number | null;
}

export interface PdfParserSummary {
  id: number;
  name: string;
  status: PdfParserStatus;
  version: number;
  model: string | null;
  busy: boolean;
  progress: string | null;
  last_error: string | null;
  runs: number;
  activated_at: string | null;
  created_at: string;
  updated_at: string;
  keywords: string[];
  /** Layout-Merkmale; fehlt eines beim Import, wird die Vorlage nicht benutzt */
  anchors: { pattern: string; x_min?: number | null; x_max?: number | null; description: string }[];
  cost_usd: number;
  proofs: number;
  samples: number;
}

export interface PdfParserDetail extends Omit<PdfParserSummary, 'samples'> {
  script: string;
  history: { version: number; model: string | null; created_at: string; reason: string; script: string }[];
  proofs_required: number;
  samples: PdfSampleInfo[];
}

export function usePdfParsers() {
  return useQuery<{ proofs_required: number; parsers: PdfParserSummary[]; unassigned: PdfSampleInfo[] }>({
    queryKey: ['pdfParsers'],
    queryFn: () => apiFetch('/pdf-parsers'),
    // Solange im Hintergrund gelernt/geprüft wird, regelmäßig nachladen
    refetchInterval: (q) => (q.state.data?.parsers.some(p => p.busy) ? 2500 : false),
  });
}

export function usePdfParser(id: number | null) {
  return useQuery<PdfParserDetail>({
    queryKey: ['pdfParser', id],
    queryFn: () => apiFetch(`/pdf-parsers/${id}`),
    enabled: id !== null,
    refetchInterval: (q) => (q.state.data?.busy ? 2500 : false),
  });
}

export type PdfParserAction = 'activate' | 'deactivate' | 'disable' | 'reverify' | 'rewrite' | 'recheck' | 'rollback';

export function usePdfParserAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action, body }: { id: number; action: PdfParserAction; body?: object }) =>
      apiPost<{ ok: boolean }>(`/pdf-parsers/${id}/${action}`, body ?? {}),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['pdfParsers'] });
      qc.invalidateQueries({ queryKey: ['pdfParser'] });
      // Freischalten setzt wartende Importe fort
      qc.invalidateQueries({ queryKey: ['imports'] });
    },
  });
}

export function useDeletePdfParser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => apiDelete(`/pdf-parsers/${id}`),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['pdfParsers'] });
      qc.invalidateQueries({ queryKey: ['imports'] }); // wartende Importe laufen ohne die Vorlage weiter
    },
  });
}

export function useDeletePdfSample() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => apiDelete(`/pdf-samples/${id}`),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['pdfParsers'] });
      qc.invalidateQueries({ queryKey: ['pdfParser'] });
    },
  });
}

export interface PdfAiSettings {
  provider: AiProviderId;
  /** Anbieter mit Zero-Data-Retention-Pflicht (OpenRouter); dann mindestens zwei Prüfmodelle */
  zdr: boolean;
  verifyModels: string[];
  scriptModel: string;
  proofsRequired: number;
  spotCheckEvery: number;
  defaults: { verifyModels: string[]; scriptModel: string | null };
  /** Auswahl: bei OpenRouter ZDR-Modelle mit Preis, sonst Modelle des Anbieters ohne Preis */
  zdr_models: { id: string; name: string; prompt: number | null; completion: number | null }[];
}

export function usePdfAiSettings() {
  return useQuery<PdfAiSettings>({ queryKey: ['pdfAiSettings'], queryFn: () => apiFetch('/settings/pdf-ai') });
}

export function useSavePdfAiSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Partial<Pick<PdfAiSettings, 'verifyModels' | 'scriptModel' | 'proofsRequired' | 'spotCheckEvery'>>) => apiPut('/settings/pdf-ai', data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['pdfAiSettings'] });
      qc.invalidateQueries({ queryKey: ['pdfParsers'] });
    },
  });
}
