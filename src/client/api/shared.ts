import type { QueryClient } from '@tanstack/react-query';

/** Kontoauswahl der Filter („“ = Girokonten, „all“, „group:3“, Konto-ID) als Query-Parameter. */
export function accountParams(params: URLSearchParams, account: string) {
  if (account === 'all') params.set('include_savings', 'true');
  else if (account.startsWith('group:')) params.set('group_id', account.slice(6));
  else if (account) params.set('account_id', account);
}

/** Query-String („?…“ oder „“) aus Feldern und Kontoauswahl; leere Werte fallen weg. */
export function scopeQs(account?: string, extra: Record<string, string | undefined> = {}) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(extra)) if (v) params.set(k, v);
  if (account) accountParams(params, account);
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

/** Zeitraum-Filter, wie sie die Auswertungen bekommen */
export interface ScopeFilters { year?: string; month?: string; account?: string; dateFrom?: string; dateTo?: string }

export function filterQs(filters: ScopeFilters) {
  const { account, ...rest } = filters as Record<string, string | undefined>;
  return scopeQs(account, rest);
}

const TX_DEPENDENT = [
  'summary', 'transactions', 'monthly', 'categories', 'categoryList', 'accounts', 'accountGroups', 'categoryOverview',
  'insights', 'suggestions', 'suggestionTx', 'rulePreview', 'flows', 'dailySpending', 'archive',
];

/** Alles neu laden, was von Buchungen abhängt */
export function invalidateTransactionData(qc: QueryClient) {
  for (const key of TX_DEPENDENT) qc.invalidateQueries({ queryKey: [key] });
}

export function invalidateRules(qc: QueryClient) {
  for (const key of ['categoryRules', 'categoryList', 'categoryOverview']) qc.invalidateQueries({ queryKey: [key] });
}
