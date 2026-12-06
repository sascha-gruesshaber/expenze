import { prisma } from './prisma.js';
import { NON_EVERYDAY_TYPES } from './flows.js';

// Convert BigInt values from Prisma $queryRaw to plain numbers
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

// Auto-create category in table if it doesn't exist (user-scoped)
export async function ensureCategoryExists(name: string, userId: string) {
  const existing = await prisma.category.findFirst({ where: { name, userId } });
  if (existing) return;
  try {
    await prisma.category.create({
      data: { name, is_default: false, userId, created_at: new Date().toISOString() },
    });
  } catch (e: any) {
    // Zwei gleichzeitige Anfragen (z. B. „Alle annehmen“): Die andere war schneller, die Kategorie gibt es
    if (e?.code !== 'P2002') throw e;
  }
}

// Helper: upsert a setting for a user
export async function upsertSetting(key: string, value: string, userId: string) {
  const existing = await prisma.setting.findFirst({ where: { key, userId } });
  if (existing) {
    return prisma.setting.update({ where: { id: existing.id }, data: { value } });
  }
  return prisma.setting.create({ data: { key, value, userId } });
}

// Helper: exclude transfer categories (Umbuchungen) from analysis queries
export function excludeTransfersSql(): string {
  return ' AND t.is_transfer = 0';
}

// Helper: build account filter SQL clause (user-scoped)
// Requires the main query to use INNER JOIN bank_accounts a ON t.account_id = a.id
// Resolve group_id to array of account IDs belonging to that group (user-scoped)
/** Suchtext für LIKE: % und _ wörtlich nehmen. Im SQL dazu „ESCAPE '\\'“ angeben. */
export function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, '\\$&')}%`;
}

export async function resolveAccountIds(query: Record<string, string>, userId: string): Promise<string | undefined> {
  const { group_id } = query;
  if (!group_id) return undefined;
  // Unbekannte oder leere Gruppe: nichts treffen, nicht auf „alle Alltagskonten“ zurückfallen
  const NONE = '-1';
  const gid = parseInt(group_id);
  if (!Number.isInteger(gid)) return NONE;
  const accounts = await prisma.bankAccount.findMany({
    where: { group_id: gid, userId },
    select: { id: true },
  });
  if (accounts.length === 0) return NONE;
  return accounts.map(a => a.id).join(',');
}

export function accountFilterSql(params: any[], query: Record<string, string | undefined>, userId: string): string {
  let sql = ' AND a.userId = ?';
  params.push(userId);

  const { account_id, account_ids, include_savings } = query;
  if (account_ids) {
    // Multiple account IDs (from group resolution) — use IN clause
    const ids = account_ids.split(',').map(id => parseInt(id));
    sql += ` AND t.account_id IN (${ids.map(() => '?').join(',')})`;
    params.push(...ids);
  } else if (account_id) {
    sql += ' AND t.account_id = ?';
    // Unlesbare ID trifft nichts (NaN als Parameter wäre ein Serverfehler)
    const id = parseInt(account_id);
    params.push(Number.isInteger(id) ? id : -1);
  } else {
    sql += ' AND a.is_active = 1';
    // Standard: nur Alltagskonten; Rücklage, Anlage und Vermietung sind eigene Zonen (siehe flows.ts)
    if (include_savings !== 'true') {
      sql += ` AND a.account_type NOT IN (${NON_EVERYDAY_TYPES.map(t => `'${t}'`).join(', ')})`;
    }
  }
  return sql;
}

