import { useQuery, useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { apiFetch, apiPost, apiPatch, apiPut, apiDelete } from './client';

export type AiProviderId = 'openrouter' | 'anthropic' | 'openai' | 'custom';

/** Kurzstatus: ist KI für den Nutzer nutzbar? */
export interface ApiKeyStatus {
  hasKey: boolean;
  provider: AiProviderId;
}

export function useApiKey() {
  return useQuery<ApiKeyStatus>({ queryKey: ['apiKey'], queryFn: () => apiFetch('/settings/api-key') });
}

export interface AiProviderEntry {
  id: AiProviderId;
  label: string;
  baseUrl: string | null;
  zdr: boolean;
  keyUrl: string | null;
  keyPlaceholder: string;
  thinkingToggle: boolean;
  defaultModel: string | null;
  hasOwnKey: boolean;
  maskedKey: string;
}

export interface AiSettings {
  provider: AiProviderId;
  userChoice: boolean;
  configured: boolean;
  model: string | null;
  zdr: boolean;
  usingInstanceKey: boolean;
  disableThinking: boolean;
  customBaseUrl: string;
  effectiveBaseUrl: string | null;
  instance: {
    provider: AiProviderId;
    hasKey: boolean;
    baseUrl: string | null;
    model: string | null;
    disableThinking: boolean;
    allowCustomUrl: boolean;
  };
  providers: AiProviderEntry[];
}

export function useAiSettings() {
  return useQuery<AiSettings>({ queryKey: ['aiSettings'], queryFn: () => apiFetch('/settings/ai') });
}

function invalidateAi(qc: QueryClient) {
  for (const key of ['aiSettings', 'apiKey', 'aiModel', 'modelBrowser', 'pdfAiSettings']) qc.invalidateQueries({ queryKey: [key] });
}

export function useSaveAiSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { provider?: AiProviderId | null; disableThinking?: boolean | null; customBaseUrl?: string }) =>
      apiPut<{ success: boolean }>('/settings/ai', data),
    onSuccess: () => invalidateAi(qc),
  });
}

export function useSaveAiKey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { provider: AiProviderId; apiKey: string }) => apiPut<{ success: boolean }>('/settings/ai/key', data),
    onSuccess: () => invalidateAi(qc),
  });
}

export function useDeleteAiKey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (provider: AiProviderId) => apiDelete<{ success: boolean }>('/settings/ai/key', { provider }),
    onSuccess: () => invalidateAi(qc),
  });
}

export function useAiImportSetting() {
  return useQuery<{ allowed: boolean }>({ queryKey: ['aiImportSetting'], queryFn: () => apiFetch('/settings/ai-import') });
}

export function useSaveAiImportSetting() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (allowed: boolean) => apiPut<{ success: boolean; allowed: boolean }>('/settings/ai-import', { allowed }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['aiImportSetting'] }),
  });
}

export interface AiModelSettings {
  provider: AiProviderId;
  current: string;
  presets: { id: string; label: string }[];
  custom: string[];
  hasApiKey: boolean;
  zdrModelIds: string[];
  availableModelIds: string[];
  /** Modellliste des Anbieters nicht abrufbar (z. B. Server aus) */
  listError?: string;
}

export function useAiModel() {
  return useQuery<AiModelSettings>({ queryKey: ['aiModel'], queryFn: () => apiFetch('/settings/ai-model') });
}

export function useSetAiModel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (model: string) => apiPatch<{ success: boolean }>('/settings/ai-model', { model }),
    onSuccess: () => { for (const key of ['aiModel', 'aiSettings', 'pdfAiSettings']) qc.invalidateQueries({ queryKey: [key] }); },
  });
}

export function useAddCustomModel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (model: string) => apiPost<{ success: boolean }>('/settings/ai-model/custom', { model }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['aiModel'] }),
  });
}

export function useRemoveCustomModel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (model: string) => apiDelete<{ success: boolean }>('/settings/ai-model/custom', { model }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['aiModel'] }),
  });
}

export interface BrowseModel {
  id: string;
  name: string;
  isFree: boolean;
  promptPrice: number;
  completionPrice: number;
  contextLength: number;
  provider: string;
  supportsZdr: boolean;
}

export function useModelBrowser(enabled: boolean) {
  return useQuery<{ models: BrowseModel[]; providers: string[] }>({
    queryKey: ['modelBrowser'],
    queryFn: () => apiFetch('/settings/ai-model/browse'),
    enabled,
    staleTime: 60 * 60 * 1000,
  });
}
