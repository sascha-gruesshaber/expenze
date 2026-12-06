import { prisma } from './prisma.js';
import { NON_EVERYDAY_TYPES } from './flows.js';
import { nowIso } from './util.js';

/** BigInt aus $queryRaw in Zahlen umwandeln, sonst scheitert res.json. */
export function serialize<T>(data: T): T {
  if (data === null || data === undefined) return data;
  if (typeof data === 'bigint') return Number(data) as unknown as T;
  if (Array.isArray(data)) return data.map(serialize) as unknown as T;
  if (typeof data === 'object') {
    const result: any = {};
    for (const [key, value] of Object.entries(data)) {
      result[key] = serialize(value);
    }
    return result;
  }
  return data;
}

export async function ensureCategoryExists(name: string, userId: string) {
  const existing = await prisma.category.findFirst({ where: { name, userId } });
  if (existing) return;
  try {
    await prisma.category.create({
      data: { name, is_default: false, userId, created_at: nowIso() },
    });
  } catch (e: any) {
    // Zwei gleichzeitige Anfragen (z. B. „Alle annehmen“): Die andere war schneller, die Kategorie gibt es
    if (e?.code !== 'P2002') throw e;
  }
}

/** Umbuchungen zwischen eigenen Konten zählen in keiner Auswertung. */
export const NO_TRANSFERS = ' AND t.is_transfer = 0';

/** Suchtext für LIKE: % und _ wörtlich nehmen. Im SQL dazu „ESCAPE '\\'“ angeben. */
export function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, '\\$&')}%`;
}

/** Welche Konten in eine Auswertung eingehen (wie der globale Kontofilter). */
export interface Scope { accountIds?: number[]; includeSavings?: boolean }

/** Kontofilter aus der Query (group_id, account_id, include_savings). Unlesbare oder leere Angaben treffen nichts. */
export async function scopeFromQuery(q: Record<string, unknown>, userId: string): Promise<Scope> {
  const id = (v: unknown) => { const n = parseInt(String(v)); return Number.isInteger(n) ? n : -1; };
  if (q.group_id) {
    const accounts = await prisma.bankAccount.findMany({ where: { userId, group_id: id(q.group_id) }, select: { id: true } });
    return { accountIds: accounts.length ? accounts.map(a => a.id) : [-1] };
  }
  if (q.account_id) return { accountIds: [id(q.account_id)] };
  return { includeSavings: q.include_savings === 'true' };
}

/** SQL zum Kontofilter. Die Abfrage muss `INNER JOIN bank_accounts a ON t.account_id = a.id` enthalten. */
export function scopeSql(scope: Scope, params: unknown[], userId: string): string {
  let sql = ' AND a.userId = ?';
  params.push(userId);
  if (scope.accountIds?.length) {
    sql += ` AND t.account_id IN (${scope.accountIds.map(() => '?').join(',')})`;
    params.push(...scope.accountIds);
  } else {
    sql += ' AND a.is_active = 1';
    // Standard: nur Alltagskonten; Rücklage, Anlage und Vermietung sind eigene Zonen (siehe flows.ts)
    if (!scope.includeSavings) sql += ` AND a.account_type NOT IN (${NON_EVERYDAY_TYPES.map(t => `'${t}'`).join(', ')})`;
  }
  return sql;
}

/** Zeitraum aus der Query: Jahr, Monat (zusammen mit Jahr), von, bis. */
export function dateSql(q: { year?: unknown; month?: unknown; dateFrom?: unknown; dateTo?: unknown }, params: unknown[]): string {
  let sql = '';
  if (q.year) { sql += ` AND strftime('%Y', t.bu_date) = ?`; params.push(String(q.year)); }
  if (q.month) { sql += ` AND strftime('%m', t.bu_date) = ?`; params.push(String(q.month).padStart(2, '0')); }
  if (q.dateFrom) { sql += ' AND t.bu_date >= ?'; params.push(String(q.dateFrom)); }
  if (q.dateTo) { sql += ' AND t.bu_date <= ?'; params.push(String(q.dateTo)); }
  return sql;
}
