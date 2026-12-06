import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiFetch, apiPost, apiPatch, apiDelete } from './client';
import { invalidateTransactionData } from './shared';

export type Zone = 'checking' | 'savings' | 'investment' | 'rental';

export interface Account {
  id: number;
  name: string;
  iban: string | null;
  account_number: string | null;
  bic: string | null;
  bank: string;
  holder: string | null;
  account_type: string;
  is_active: boolean;
  currency: string;
  notes: string | null;
  created_at: string | null;
  transaction_count: number;
  group_id: number | null;
  /** Konto ohne Auszüge: keine eigenen Buchungen, Bewegungen aus den Gegenbuchungen */
  is_virtual: boolean;
  match_rules: MatchRules;
  anchor_balance: number | null;
  anchor_date: string | null;
  /** Aktueller Stand: letzter Saldo aus den Auszügen bzw. Stichtagswert plus Flüsse */
  balance: number | null;
  balance_date: string | null;
  /** Buchungen anderer Konten, die dieses Konto als Gegenkonto haben */
  linked_count: number;
}

/** Woran Buchungen anderer Konten ein Konto als Gegenseite erkennen */
export interface MatchRules { ibans: string[]; names: string[] }

export interface AccountInput {
  name?: string; account_type?: string; bank?: string; is_active?: boolean; iban?: string; account_number?: string;
  bic?: string; holder?: string; currency?: string; notes?: string;
  match_rules?: Partial<MatchRules>; anchor_balance?: number | null; anchor_date?: string | null;
}

export interface AccountGroupMember {
  id: number;
  name: string;
  bank: string;
  iban: string | null;
  account_type: string;
  transaction_count: number;
}

export interface AccountGroup {
  id: number;
  name: string;
  account_type: string;
  is_active: boolean;
  accounts: AccountGroupMember[];
  transaction_count: number;
}

export function useAccounts() {
  return useQuery<Account[]>({ queryKey: ['accounts'], queryFn: () => apiFetch('/accounts') });
}

/** Alle Kontoänderungen wirken auf Auswertungen: danach alles Abhängige neu laden. */
function useAccountMutation<V, R>(mutationFn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn, onSuccess: () => invalidateTransactionData(qc) });
}

export const useUpdateAccount = () =>
  useAccountMutation(({ id, ...data }: { id: number } & AccountInput) => apiPatch<Account>(`/accounts/${id}`, data));

/** Konto ohne Auszüge anlegen; `linked` = Zahl der dabei zugeordneten Buchungen. */
export const useCreateAccount = () =>
  useAccountMutation((data: AccountInput & { name: string }) => apiPost<Account & { linked: number }>('/accounts', data));

export const useDeleteAccount = () =>
  useAccountMutation((id: number) => apiDelete<{ success: boolean }>(`/accounts/${id}`));

export function useAccountGroups() {
  return useQuery<AccountGroup[]>({ queryKey: ['accountGroups'], queryFn: () => apiFetch('/account-groups') });
}

export const useCreateAccountGroup = () =>
  useAccountMutation((data: { name: string; accountIds?: number[] }) => apiPost<AccountGroup>('/account-groups', data));

export const useUpdateAccountGroup = () =>
  useAccountMutation(({ id, ...data }: { id: number; name?: string; account_type?: string; is_active?: boolean }) =>
    apiPatch<AccountGroup>(`/account-groups/${id}`, data));

export const useDeleteAccountGroup = () =>
  useAccountMutation((id: number) => apiDelete<{ success: boolean }>(`/account-groups/${id}`));

export const useAddAccountsToGroup = () =>
  useAccountMutation(({ groupId, accountIds }: { groupId: number; accountIds: number[] }) =>
    apiPost<{ success: boolean }>(`/account-groups/${groupId}/accounts`, { accountIds }));

export const useRemoveAccountFromGroup = () =>
  useAccountMutation(({ groupId, accountId }: { groupId: number; accountId: number }) =>
    apiDelete<{ success: boolean }>(`/account-groups/${groupId}/accounts/${accountId}`));
