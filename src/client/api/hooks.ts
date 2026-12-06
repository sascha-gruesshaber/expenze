import { useQuery, useMutation, useQueryClient, useInfiniteQuery } from '@tanstack/react-query';
import { apiFetch, apiPost, apiPatch, apiPut, apiDelete } from './client';

// ── KI-Anbieter ──────────────────────────────────────────────────────

export type AiProviderId = 'openrouter' | 'anthropic' | 'openai' | 'custom';

/** Kurzstatus: ist KI für den Nutzer nutzbar? */
export interface ApiKeyStatus {
  hasKey: boolean;
  provider: AiProviderId;
}

export function useApiKey() {
  return useQuery<ApiKeyStatus>({
    queryKey: ['apiKey'],
    queryFn: () => apiFetch('/settings/api-key'),
  });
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

function invalidateAi(qc: ReturnType<typeof useQueryClient>) {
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
    mutationFn: (provider: AiProviderId) =>
      apiFetch<{ success: boolean }>('/settings/ai/key', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider }),
      }),
    onSuccess: () => invalidateAi(qc),
  });
}

// ── AI Import Consent ───────────────────────────────────────────────

export function useAiImportSetting() {
  return useQuery<{ allowed: boolean }>({
    queryKey: ['aiImportSetting'],
    queryFn: () => apiFetch('/settings/ai-import'),
  });
}

export function useSaveAiImportSetting() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (allowed: boolean) =>
      apiFetch<{ success: boolean; allowed: boolean }>('/settings/ai-import', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ allowed }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['aiImportSetting'] }),
  });
}

// ── AI Model Settings ───────────────────────────────────────────────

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
  return useQuery<AiModelSettings>({
    queryKey: ['aiModel'],
    queryFn: () => apiFetch('/settings/ai-model'),
  });
}

export function useSetAiModel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (model: string) =>
      apiPatch<{ success: boolean }>('/settings/ai-model', { model }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['aiModel'] }); qc.invalidateQueries({ queryKey: ['aiSettings'] }); qc.invalidateQueries({ queryKey: ['pdfAiSettings'] }); },
  });
}

export function useAddCustomModel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (model: string) =>
      apiPost<{ success: boolean }>('/settings/ai-model/custom', { model }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['aiModel'] }),
  });
}

export function useRemoveCustomModel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (model: string) =>
      apiFetch<{ success: boolean }>('/settings/ai-model/custom', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model }),
      }),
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

export interface BrowseModelsResponse {
  models: BrowseModel[];
  providers: string[];
}

export function useModelBrowser(enabled: boolean) {
  return useQuery<BrowseModelsResponse>({
    queryKey: ['modelBrowser'],
    queryFn: () => apiFetch('/settings/ai-model/browse'),
    enabled,
    staleTime: 60 * 60 * 1000,
  });
}

// Types
export interface Transaction {
  id: number;
  account_number: string | null;
  bu_date: string | null;
  value_date: string | null;
  type: string | null;
  description: string | null;
  counterparty: string | null;
  amount: number | null;
  direction: string | null;
  category: string | null;
  source_file: string | null;
  counterparty_iban: string | null;
  hash: string | null;
  account_id: number | null;
  bank_name: string | null;
  account_name?: string | null;
  purpose?: string | null;
  creditor_id?: string | null;
  mandate_reference?: string | null;
  balance_after?: number | null;
  note?: string | null;
  category_source?: 'rule' | 'ai' | 'user' | 'import' | null;
  category_locked?: boolean | number;
  is_transfer?: boolean | number;
  /** Eigenes Gegenkonto der Umbuchung (auch Konto ohne Auszüge) */
  transfer_account_id?: number | null;
  transfer_account_name?: string | null;
  transfer_account_type?: string | null;
  import_id?: number | null;
}

export interface TransactionPage {
  items: Transaction[];
  total: number;
  /** Anzahl Umbuchungen im Filter (nicht in income/expenses enthalten) */
  transfers?: number;
  income: number;
  expenses: number;
  next_offset: number | null;
}

export interface TransactionQuery {
  year?: string; month?: string; account?: string; dateFrom?: string; dateTo?: string;
  search?: string; direction?: string; category?: string; counterparty?: string;
  min?: string; max?: string; source?: string; transfer?: string;
  sort?: string; order?: string;
}

export function transactionQueryString(q: TransactionQuery): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (v && k !== 'account') params.set(k, v);
  }
  if (q.account) accountParams(params, q.account);
  return params.toString();
}

/** Seitenweise Transaktionen mit Summen über den gesamten Filter. */
export function useTransactionPage(q: TransactionQuery) {
  const qs = transactionQueryString(q);
  return useInfiniteQuery<TransactionPage>({
    queryKey: ['transactions', 'page', qs],
    queryFn: ({ pageParam }) => apiFetch(`/transactions/page?${qs}&limit=100&offset=${pageParam}`),
    initialPageParam: 0,
    getNextPageParam: (last) => last.next_offset ?? undefined,
  });
}

export function useUpdateTransaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: number; category?: string; note?: string | null; is_transfer?: boolean; category_locked?: boolean; transfer_account_id?: number | null }) =>
      apiPatch<Transaction>(`/transactions/${id}`, data),
    onSuccess: () => invalidateTransactionData(qc),
  });
}

/** Zustand einer Buchung vor einer Sammelaktion (für „Rückgängig“). */
export interface TxSnapshot {
  id: number;
  category: string | null;
  category_source: string | null;
  category_locked: boolean;
  is_transfer: boolean;
  transfer_account_id?: number | null;
  transfer_locked?: boolean;
}

export function useBulkUpdateTransactions() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { ids?: number[]; filter?: Record<string, string>; category?: string; is_transfer?: boolean }) =>
      apiPost<{ success: boolean; updated: number; previous: TxSnapshot[] }>('/transactions/bulk', data),
    onSuccess: () => invalidateTransactionData(qc),
  });
}

export function useRestoreTransactions() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (items: TxSnapshot[]) => apiPost<{ restored: number }>('/transactions/restore', { items }),
    onSuccess: () => invalidateTransactionData(qc),
  });
}

/** Filter-Objekt (ohne Sortierung, Kontoauswahl aufgelöst) für Sammelaktionen „alle Treffer“. */
export function transactionFilterObject(q: TransactionQuery): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(transactionQueryString(q)).entries());
}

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

export interface SummaryData {
  stats: {
    total_transactions: number;
    total_income: number;
    total_expenses: number;
    earliest: string;
    latest: string;
  };
  imports: ImportLogEntry[];
}

export interface ImportLogEntry {
  id: number;
  filename: string;
  imported_at: string;
  records_imported: number;
  records_skipped: number;
}

// ── Import-Jobs (serverseitig) ──────────────────────────────────────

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

export interface ImportJobDetail extends ImportJob {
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

export interface ImportJobList {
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
      if (finished) invalidateTransactionData(qc);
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

export function invalidateTransactionData(qc: ReturnType<typeof useQueryClient>) {
  for (const key of ['summary', 'transactions', 'transactionPage', 'monthly', 'categories', 'categoryList', 'accounts', 'accountGroups', 'categoryOverview', 'insights', 'suggestions', 'flows', 'flowAnalysis', 'dailySpending', 'categoryMonthly', 'budgets']) {
    qc.invalidateQueries({ queryKey: [key] });
  }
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
      onSuccess: () => { refresh(); invalidateTransactionData(qc); },
    }),
  };
}

export function useImportAutoApprove() {
  return useQuery<{ enabled: boolean }>({
    queryKey: ['importAutoApprove'],
    queryFn: () => apiFetch('/settings/import-auto-approve'),
  });
}

export function useSetImportAutoApprove() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) => apiFetch<{ enabled: boolean }>('/settings/import-auto-approve', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }),
    }),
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

export interface ImportDetailResponse {
  import: ImportJob;
  transactions: ImportTransaction[];
}

export function useImportTransactions(importId: number | null) {
  return useQuery<ImportDetailResponse>({
    queryKey: ['importTransactions', importId],
    queryFn: () => apiFetch<ImportDetailResponse>(`/imports/${importId}/transactions`),
    enabled: importId !== null,
  });
}

export interface CategoryRule {
  id: number;
  category: string;
  pattern: string;
  match_field: string;
  match_type: string;
  priority: number;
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

export interface RecategorizeRequest {
  transaction_id: number;
  category: string;
  mode: 'single' | 'counterparty' | 'pattern';
  create_rule?: boolean;
  rule?: {
    pattern: string;
    match_field: string;
    match_type: string;
    priority?: number;
  };
}

export interface RecategorizePreview {
  affected_count: number;
  sample_transactions: Transaction[];
}

export interface PatternSuggestion {
  pattern: string;
  match_type: 'regex' | 'keyword';
  match_field: string;
  explanation: string;
}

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

// Helper: build account query params
function accountParams(params: URLSearchParams, account: string) {
  if (account && account !== 'all') {
    if (account.startsWith('group:')) {
      params.set('group_id', account.slice(6));
    } else {
      params.set('account_id', account);
    }
  }
  if (account === 'all') {
    params.set('include_savings', 'true');
  }
}

// Query hooks
export function useSummary(account?: string) {
  const params = new URLSearchParams();
  if (account) accountParams(params, account);
  const qs = params.toString();

  return useQuery<SummaryData>({
    queryKey: ['summary', account || ''],
    queryFn: () => apiFetch(`/analysis/summary${qs ? `?${qs}` : ''}`),
  });
}

export function useMonthlyAnalysis(account?: string) {
  const params = new URLSearchParams();
  if (account) accountParams(params, account);
  const qs = params.toString();

  return useQuery<MonthlyData[]>({
    queryKey: ['monthly', account || ''],
    queryFn: () => apiFetch(`/analysis/monthly${qs ? `?${qs}` : ''}`),
  });
}

export function useCategories(filters: { year?: string; month?: string; direction?: string; account?: string; dateFrom?: string; dateTo?: string }) {
  const params = new URLSearchParams();
  if (filters.year) params.set('year', filters.year);
  if (filters.month) params.set('month', filters.month);
  if (filters.dateFrom) params.set('dateFrom', filters.dateFrom);
  if (filters.dateTo) params.set('dateTo', filters.dateTo);
  if (filters.direction) params.set('direction', filters.direction);
  if (filters.account) accountParams(params, filters.account);
  const qs = params.toString();

  return useQuery<CategoryData[]>({
    queryKey: ['categories', filters],
    queryFn: () => apiFetch(`/analysis/categories${qs ? `?${qs}` : ''}`),
  });
}

export function useTransactions(filters: Record<string, string>) {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([k, v]) => {
    if (v && k !== 'account') params.set(k, v);
  });
  if (filters.account) accountParams(params, filters.account);
  const qs = params.toString();

  return useQuery<Transaction[]>({
    queryKey: ['transactions', filters],
    queryFn: () => apiFetch(`/transactions${qs ? `?${qs}` : ''}`),
  });
}

export function useCategoryList() {
  return useQuery<string[]>({
    queryKey: ['categoryList'],
    queryFn: () => apiFetch('/categories'),
  });
}

export function useAccounts() {
  return useQuery<Account[]>({
    queryKey: ['accounts'],
    queryFn: () => apiFetch('/accounts'),
  });
}

// Mutations
export function useUpdateCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, category }: { id: number; category: string }) =>
      apiPatch<{ success: boolean }>(`/transactions/${id}/category`, { category }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['transactions'] });
      qc.invalidateQueries({ queryKey: ['categories'] });
      qc.invalidateQueries({ queryKey: ['categoryList'] });
    },
  });
}

export function useUpdateAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: number } & AccountInput) => apiPatch<Account>(`/accounts/${id}`, data),
    onSuccess: () => invalidateTransactionData(qc),
  });
}

/** Konto ohne Auszüge anlegen; `linked` = Zahl der dabei zugeordneten Buchungen. */
export function useCreateAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: AccountInput & { name: string }) => apiPost<Account & { linked: number }>('/accounts', data),
    onSuccess: () => invalidateTransactionData(qc),
  });
}

export function useDeleteAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => apiDelete<{ success: boolean }>(`/accounts/${id}`),
    onSuccess: () => invalidateTransactionData(qc),
  });
}

// ── Account Groups ───────────────────────────────────────────────────

export function useAccountGroups() {
  return useQuery<AccountGroup[]>({
    queryKey: ['accountGroups'],
    queryFn: () => apiFetch('/account-groups'),
  });
}

export function useCreateAccountGroup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { name: string; accountIds?: number[] }) =>
      apiPost<AccountGroup>('/account-groups', data),
    onSuccess: () => invalidateTransactionData(qc),
  });
}

export function useUpdateAccountGroup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: number; name?: string; account_type?: string; is_active?: boolean }) =>
      apiPatch<AccountGroup>(`/account-groups/${id}`, data),
    onSuccess: () => invalidateTransactionData(qc),
  });
}

export function useDeleteAccountGroup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => apiDelete<{ success: boolean }>(`/account-groups/${id}`),
    onSuccess: () => invalidateTransactionData(qc),
  });
}

export function useAddAccountsToGroup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ groupId, accountIds }: { groupId: number; accountIds: number[] }) =>
      apiPost<{ success: boolean }>(`/account-groups/${groupId}/accounts`, { accountIds }),
    onSuccess: () => invalidateTransactionData(qc),
  });
}

export function useRemoveAccountFromGroup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ groupId, accountId }: { groupId: number; accountId: number }) =>
      apiDelete<{ success: boolean }>(`/account-groups/${groupId}/accounts/${accountId}`),
    onSuccess: () => invalidateTransactionData(qc),
  });
}

// Category Rules hooks
export function useCategoryRules() {
  return useQuery<CategoryRule[]>({
    queryKey: ['categoryRules'],
    queryFn: () => apiFetch('/category-rules'),
  });
}

export function useCategoryOverview(filters?: { year?: string; month?: string; account?: string; dateFrom?: string; dateTo?: string }) {
  const params = new URLSearchParams();
  if (filters?.year) params.set('year', filters.year);
  if (filters?.month) params.set('month', filters.month);
  if (filters?.dateFrom) params.set('dateFrom', filters.dateFrom);
  if (filters?.dateTo) params.set('dateTo', filters.dateTo);
  if (filters?.account) accountParams(params, filters.account);
  const qs = params.toString();

  return useQuery<CategoryOverview[]>({
    queryKey: ['categoryOverview', filters?.year || '', filters?.month || '', filters?.account || '', filters?.dateFrom || '', filters?.dateTo || ''],
    queryFn: () => apiFetch(`/categories/overview${qs ? `?${qs}` : ''}`),
  });
}

export function useCreateCategoryRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Omit<CategoryRule, 'id' | 'is_default' | 'created_at' | 'tx_count'>) =>
      apiPost<CategoryRule>('/category-rules', data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['categoryRules'] });
      qc.invalidateQueries({ queryKey: ['categoryList'] });
      qc.invalidateQueries({ queryKey: ['categoryOverview'] });
    },
  });
}

export function useUpdateCategoryRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: number; category?: string; pattern?: string; match_field?: string; match_type?: string; priority?: number }) =>
      apiPatch<CategoryRule>(`/category-rules/${id}`, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['categoryRules'] });
      qc.invalidateQueries({ queryKey: ['categoryList'] });
      qc.invalidateQueries({ queryKey: ['categoryOverview'] });
    },
  });
}

export function useDeleteCategoryRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => apiDelete<{ success: boolean }>(`/category-rules/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['categoryRules'] });
      qc.invalidateQueries({ queryKey: ['categoryOverview'] });
    },
  });
}

export function useCreateCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) =>
      apiPost<{ id: number; name: string }>('/categories', { name }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['categoryList'] });
      qc.invalidateQueries({ queryKey: ['categoryOverview'] });
    },
  });
}

export function useUpdateCategoryMeta() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: number; name?: string }) =>
      apiPatch<{ id: number; name: string; category_type: string }>(`/categories/${id}`, data),
    // Name oder Zuordnung ändert sich überall: Budgets, Geldflüsse, Analyse, Vorschläge
    onSuccess: () => {
      invalidateTransactionData(qc);
      qc.invalidateQueries({ queryKey: ['categoryRules'] });
    },
  });
}

export function useDeleteCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, replacement_category }: { id: number; replacement_category: string }) =>
      apiPost<{ success: boolean; reassigned_transactions: number }>(`/categories/${id}/delete`, { replacement_category }),
    // Name oder Zuordnung ändert sich überall: Budgets, Geldflüsse, Analyse, Vorschläge
    onSuccess: () => {
      invalidateTransactionData(qc);
      qc.invalidateQueries({ queryKey: ['categoryRules'] });
    },
  });
}

export function useRecategorize() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: RecategorizeRequest) =>
      apiPost<{ success: boolean; updated: number }>('/transactions/recategorize', data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['transactions'] });
      qc.invalidateQueries({ queryKey: ['categories'] });
      qc.invalidateQueries({ queryKey: ['categoryList'] });
      qc.invalidateQueries({ queryKey: ['categoryOverview'] });
      qc.invalidateQueries({ queryKey: ['categoryRules'] });
    },
  });
}

export function useRecategorizePreview() {
  return useMutation({
    mutationFn: (data: { transaction_id: number; category: string; mode: string }) =>
      apiPost<RecategorizePreview>('/transactions/recategorize/preview', data),
  });
}

export function useSuggestPattern() {
  return useMutation({
    mutationFn: (data: { transaction_id: number; category: string }) =>
      apiPost<PatternSuggestion>('/ai/suggest-pattern', data),
  });
}

// ── Bank Templates ──────────────────────────────────────────────────

export interface BankTemplate {
  id: string;
  name: string;
  version: number;
  config: any;
  is_builtin: boolean;
  is_ai_generated: boolean;
  enabled: boolean;
  created_at: string | null;
  updated_at: string | null;
  matchedAccounts?: { name: string; bank: string; txCount: number }[];
  txCount?: number;
}

export function useBankTemplates() {
  return useQuery<BankTemplate[]>({
    queryKey: ['bankTemplates'],
    queryFn: () => apiFetch('/bank-templates'),
  });
}

export function useCreateBankTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { id: string; name: string; config: any }) =>
      apiPost<BankTemplate>('/bank-templates', data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['bankTemplates'] }),
  });
}

export function useUpdateBankTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: string; name?: string; config?: any }) =>
      apiPatch<BankTemplate>(`/bank-templates/${id}`, data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['bankTemplates'] }),
  });
}

export function useDeleteBankTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiDelete<{ success: boolean }>(`/bank-templates/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['bankTemplates'] }),
  });
}

export function useTestBankTemplate() {
  return useMutation({
    mutationFn: (data: { config: any; csvText: string; bankName?: string }) =>
      apiPost<{ transactions: any[]; total: number }>('/bank-templates/test', data),
  });
}

// ── KI-Kategorievorschläge (Inbox) ─────────────────────────────────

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
  rule: { match_field: string; match_type: string; pattern: string; label: string };
  samples: { id: number; bu_date: string | null; amount: number | null; direction: string | null; text: string | null }[];
}

export interface SuggestionList {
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
    onSettled: () => {
      invalidateTransactionData(qc);
      qc.invalidateQueries({ queryKey: ['categoryRules'] });
    },
  });
}

export function useSuggestionTransactions(id: number | null) {
  return useQuery<{ id: number; bu_date: string | null; amount: number | null; direction: string | null; purpose: string | null; description: string | null; counterparty: string | null }[]>({
    queryKey: ['suggestionTx', id],
    queryFn: () => apiFetch(`/suggestions/${id}/transactions`),
    enabled: id !== null,
  });
}

export interface RulePreview {
  matches: number;
  differing: number;
  locked: number;
  samples: { id: number; bu_date: string | null; counterparty: string | null; description: string | null; category: string | null }[];
}

export function useRulePreview(rule: { pattern: string; match_field: string; match_type: string; category?: string }) {
  return useQuery<RulePreview>({
    queryKey: ['rulePreview', rule],
    queryFn: () => apiPost('/category-rules/preview', rule),
    enabled: rule.pattern.length > 0,
    staleTime: 10_000,
  });
}

export function useApplyRules() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dryRun: boolean) =>
      apiPost<{ changed: number; applied: boolean; summary: { change: string; count: number }[] }>('/category-rules/apply', { dry_run: dryRun }),
    onSuccess: (r) => { if (r.applied) invalidateTransactionData(qc); },
  });
}

// ── Analytics ────────────────────────────────────────────────────────

export interface FlowData {
  nodes: { id: string; label: string; color: string }[];
  links: { source: string; target: string; value: number }[];
}

export interface DailySpending {
  day: string;
  value: number;
}

export interface CategoryMonthly {
  month: string;
  categories: Record<string, number>;
}

export function useFlowAnalysis(filters: { year?: string; month?: string; account?: string; dateFrom?: string; dateTo?: string }) {
  const params = new URLSearchParams();
  if (filters.year) params.set('year', filters.year);
  if (filters.month) params.set('month', filters.month);
  if (filters.dateFrom) params.set('dateFrom', filters.dateFrom);
  if (filters.dateTo) params.set('dateTo', filters.dateTo);
  if (filters.account) accountParams(params, filters.account);
  const qs = params.toString();

  return useQuery<FlowData>({
    queryKey: ['flowAnalysis', filters],
    queryFn: () => apiFetch(`/analysis/flow${qs ? `?${qs}` : ''}`),
  });
}

export function useDailySpending(filters: { year?: string; account?: string; dateFrom?: string; dateTo?: string }) {
  const params = new URLSearchParams();
  if (filters.year) params.set('year', filters.year);
  if (filters.dateFrom) params.set('dateFrom', filters.dateFrom);
  if (filters.dateTo) params.set('dateTo', filters.dateTo);
  if (filters.account) accountParams(params, filters.account);
  const qs = params.toString();

  return useQuery<DailySpending[]>({
    queryKey: ['dailySpending', filters],
    queryFn: () => apiFetch(`/analysis/daily${qs ? `?${qs}` : ''}`),
  });
}

export function useCategoryMonthly(filters: { year?: string; account?: string; dateFrom?: string; dateTo?: string }) {
  const params = new URLSearchParams();
  if (filters.year) params.set('year', filters.year);
  if (filters.dateFrom) params.set('dateFrom', filters.dateFrom);
  if (filters.dateTo) params.set('dateTo', filters.dateTo);
  if (filters.account) accountParams(params, filters.account);
  const qs = params.toString();

  return useQuery<CategoryMonthly[]>({
    queryKey: ['categoryMonthly', filters],
    queryFn: () => apiFetch(`/analysis/category-monthly${qs ? `?${qs}` : ''}`),
  });
}


// ── Insights & Budgets ──────────────────────────────────────────────

function scopeQs(account?: string, extra: Record<string, string | undefined> = {}) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(extra)) if (v) params.set(k, v);
  if (account) accountParams(params, account);
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export interface CategoryMonthStat {
  category: string;
  spent: number;
  avg: number;
  delta: number;
  budget: number | null;
  projected: number;
}

export interface MonthOverview {
  month: string;
  latest_date: string | null;
  is_current: boolean;
  progress: number;
  income: number;
  expenses: number;
  categories: CategoryMonthStat[];
}

export function useMonthOverview(account?: string, month?: string) {
  const qs = scopeQs(account, { month });
  return useQuery<MonthOverview>({
    queryKey: ['insights', 'overview', qs],
    queryFn: () => apiFetch(`/insights/overview${qs}`),
  });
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
  return useQuery<{ items: Anomaly[] }>({
    queryKey: ['insights', 'anomalies', qs],
    queryFn: () => apiFetch(`/insights/anomalies${qs}`),
  });
}

export interface BalanceHistory {
  accounts: string[];
  series: { month: string; total: number; accounts: Record<string, number> }[];
}

export function useBalanceHistory(account?: string) {
  const qs = scopeQs(account);
  return useQuery<BalanceHistory>({
    queryKey: ['insights', 'balance', qs],
    queryFn: () => apiFetch(`/insights/balance${qs}`),
  });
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

export interface Budget { id: number; category: string; amount: number }

export function useBudgets() {
  return useQuery<Budget[]>({ queryKey: ['budgets'], queryFn: () => apiFetch('/budgets') });
}

export function useSetBudget() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ category, amount }: { category: string; amount: number | null }) =>
      amount && amount > 0
        ? apiPut<Budget>('/budgets', { category, amount })
        : apiDelete(`/budgets/${encodeURIComponent(category)}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['budgets'] });
      qc.invalidateQueries({ queryKey: ['insights'] });
    },
  });
}

// ── Chat-Verlauf ────────────────────────────────────────────────────

export interface ChatThreadSummary {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  message_count: number;
}

export function useChatThreads() {
  return useQuery<ChatThreadSummary[]>({ queryKey: ['chatThreads'], queryFn: () => apiFetch('/chat/threads') });
}

export function useChatThread(id: string | null) {
  return useQuery<{ id: string; title: string; messages: any[] } | null>({
    queryKey: ['chatThread', id],
    queryFn: () => apiFetch(`/chat/threads/${id}`),
    enabled: !!id,
    staleTime: Infinity,
  });
}

export function useSaveChatThread() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, messages }: { id: string; messages: any[] }) => apiPut(`/chat/threads/${id}`, { messages }),
    onSuccess: (_d, v) => {
      qc.setQueryData(['chatThread', v.id], (old: any) => ({ ...(old || { id: v.id, title: '' }), messages: v.messages }));
      qc.invalidateQueries({ queryKey: ['chatThreads'] });
    },
  });
}

export function useRenameChatThread() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) => apiPatch(`/chat/threads/${id}`, { title }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['chatThreads'] }),
  });
}

export function useDeleteChatThread() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiDelete(`/chat/threads/${id}`),
    onSuccess: (_d, id) => {
      qc.removeQueries({ queryKey: ['chatThread', id] });
      qc.invalidateQueries({ queryKey: ['chatThreads'] });
    },
  });
}

export interface CategoryTrend {
  months: string[];
  rows: { category: string; values: number[]; total: number; avg: number; last: number; delta_pct: number | null }[];
  totals: { month: string; income: number; expenses: number; savings: number; rental: number; surplus: number; savings_rate: number | null }[];
}

export function useCategoryTrend(account?: string, months = 12, until?: string) {
  const qs = scopeQs(account, { months: String(months), until });
  return useQuery<CategoryTrend>({
    queryKey: ['insights', 'trend', qs],
    queryFn: () => apiFetch(`/insights/trend${qs}`),
  });
}

// ── Geldflüsse zwischen eigenen Konten ──────────────────────────────

export type Zone = 'checking' | 'savings' | 'investment' | 'rental';

export interface FlowAccount {
  id: number; name: string; bank: string; zone: Zone; is_virtual: boolean; is_active: boolean;
  /** Zuflüsse von und Abflüsse zu eigenen Konten im Zeitraum */
  in: number; out: number; net: number;
  /** Eigene Buchungen des Kontos mit der Außenwelt (Zinsen, Miete, Raten); nur bei Konten mit Auszügen */
  ext_in: number; ext_out: number;
  balance: number | null; balance_date: string | null;
}

export interface FlowMonth {
  month: string; income: number; expenses: number;
  saved_accounts: number; rental: number; rest: number;
  saved: number; savings_rate: number | null;
  by_account: Record<string, number>;
}

export interface FlowSummary {
  from: string | null; to: string | null; latest_date: string | null;
  income: number; expenses: number;
  /** total = Einnahmen − Ausgaben − Zuschuss Vermietung = accounts + rest */
  saved: { total: number; accounts: number; rest: number };
  savings_rate: number | null;
  rental: { net: number; income: number; expenses: number; categories: { category: string; total: number }[] };
  income_categories: { category: string; total: number }[];
  expense_categories: { category: string; total: number }[];
  accounts: FlowAccount[];
  months: FlowMonth[];
}

export function useFlowSummary(filters: { year?: string; month?: string; dateFrom?: string; dateTo?: string }) {
  const params = new URLSearchParams();
  for (const k of ['year', 'month', 'dateFrom', 'dateTo'] as const) if (filters[k]) params.set(k, filters[k]!);
  const qs = params.toString();
  return useQuery<FlowSummary>({
    queryKey: ['flows', 'summary', qs],
    queryFn: () => apiFetch(`/flows${qs ? `?${qs}` : ''}`),
  });
}

export interface CandidateBooking {
  id: number; date: string | null; amount: number; direction: 'debit' | 'credit';
  counterparty: string | null; purpose: string | null; category: string | null; account: string | null;
}

export interface AccountCandidate {
  key: string; name: string; iban: string | null; count: number; out: number; in: number;
  first_date: string | null; last_date: string | null; categories: string[];
  /** Die letzten Buchungen an diesen Empfänger, neueste zuerst */
  recent: CandidateBooking[];
}

/** Gegenkonten aus den Buchungen, die eigene Konten sein könnten; `ignored` sind die ausgeblendeten. */
export function useAccountCandidates() {
  return useQuery<{ items: AccountCandidate[]; ignored: { key: string; name: string }[] }>({
    queryKey: ['flows', 'candidates'],
    queryFn: () => apiFetch('/flows/candidates'),
  });
}

/** Vorschlag ausblenden („kein eigenes Konto“) oder wieder anzeigen. */
export function useIgnoreCandidate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { key: string; name?: string; ignored: boolean }) => apiPost('/flows/candidates/ignore', v),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['flows', 'candidates'] }),
  });
}

/** „Keine Umbuchung“: Die Buchungen hinter einem Vorschlag werden wieder normale Buchungen. */
export function useReleaseCandidate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (key: string) => apiPost<{ released: number }>('/flows/candidates/release', { key }),
    onSuccess: () => invalidateTransactionData(qc),
  });
}

/** Die Buchungen hinter einem Vorschlag einem vorhandenen Konto zuordnen. */
export function useAssignCandidate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { key: string; account_id: number }) => apiPost<{ linked: number }>('/flows/candidates/assign', v),
    onSuccess: () => invalidateTransactionData(qc),
  });
}

// ── PDF-Parser-Skripte (lernender PDF-Import) ───────────────────────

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
  /** Layout-Merkmale; fehlt eines beim Import, wird das Skript nicht benutzt */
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

export function usePdfParserAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action, body }: { id: number; action: 'activate' | 'deactivate' | 'disable' | 'reverify' | 'rewrite' | 'recheck' | 'rollback'; body?: object }) =>
      apiPost<{ ok: boolean }>(`/pdf-parsers/${id}/${action}`, body ?? {}),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['pdfParsers'] });
      qc.invalidateQueries({ queryKey: ['pdfParser'] });
      // Freischalten setzt wartende Importe fort
      qc.invalidateQueries({ queryKey: ['imports'] });
    },
  });
}

export function useUpdatePdfParser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: number; name?: string; keywords?: string[]; script?: string }) => apiPatch(`/pdf-parsers/${id}`, data),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['pdfParsers'] });
      qc.invalidateQueries({ queryKey: ['pdfParser'] });
    },
  });
}

export function useDeletePdfParser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => apiDelete(`/pdf-parsers/${id}`),
    onSettled: () => qc.invalidateQueries({ queryKey: ['pdfParsers'] }),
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
