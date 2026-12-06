import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiDelete, apiPost } from './client';

/** Einen ganzen Datenbereich löschen (Einstellungen › Löschen) */
export function useResetData() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (kind: 'transactions' | 'accounts' | 'templates') => apiPost<{ success: boolean }>(`/reset/${kind}`, {}),
    onSuccess: () => qc.invalidateQueries(),
  });
}

/** Benutzerkonto mit allen Daten löschen */
export function useDeleteUserAccount() {
  return useMutation({ mutationFn: () => apiDelete<{ success: boolean }>('/account') });
}
