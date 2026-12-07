import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiDelete, apiFetch, apiPost } from './client';

/** Token für den automatischen Upload per Skript (das Token selbst gibt es nur beim Anlegen) */
export interface UploadToken {
  id: number;
  name: string;
  /** Anfang des Tokens, zum Wiedererkennen */
  prefix: string;
  /** Dateien, die über dieses Token eingereicht wurden */
  uploads: number;
  created_at: string;
  last_used_at: string | null;
}

/** Art des Skripts: Bash für Linux, macOS und NAS, PowerShell für Windows */
export type UploadScriptKind = 'bash' | 'powershell';

export interface CreatedUploadToken {
  token: UploadToken;
  kind: UploadScriptKind;
  /** Das Token im Klartext: wird nur dieses eine Mal geliefert */
  secret: string;
  /** Fertiges Skript mit Adresse, Token und Ordner */
  script: string;
  script_name: string;
}

export function useUploadTokens() {
  return useQuery<{ tokens: UploadToken[] }>({ queryKey: ['uploadTokens'], queryFn: () => apiFetch('/upload-tokens') });
}

export function useCreateUploadToken() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; folder: string; kind: UploadScriptKind }) =>
      apiPost<CreatedUploadToken>('/upload-tokens', { ...input, base_url: window.location.origin }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['uploadTokens'] }),
  });
}

export function useDeleteUploadToken() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => apiDelete<{ success: boolean }>(`/upload-tokens/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['uploadTokens'] }),
  });
}
