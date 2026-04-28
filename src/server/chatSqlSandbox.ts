import { prisma } from './prisma.js';

export const CHAT_SQL_DEFAULT_LIMIT = 100;
export const CHAT_SQL_MAX_LIMIT = 500;

export interface SandboxQueryResult {
  sql: string;
  rows: Record<string, unknown>[];
  rowCount: number;
  maxRows: number;
}

const FORBIDDEN_KEYWORDS = [
  'insert',
  'update',
  'delete',
  'drop',
  'alter',
  'create',
  'attach',
  'detach',
  'pragma',
  'vacuum',
  'reindex',
  'replace',
  'truncate',
  'analyze',
  'explain',
  'begin',
  'commit',
  'rollback',
  'savepoint',
  'release',
  'union',
  'with',
];

const FORBIDDEN_TABLES = [
  'transactions',
  'bank_accounts',
  'account_groups',
  'account',
  'user',
  'session',
  'verification',
  'passkey',
  'category_rules',
  'categories',
  'bank_templates',
  'settings',
  'import_log',
  'sqlite_master',
  'sqlite_schema',
];

const SENSITIVE_TERMS = [
  'iban',
  'bic',
  'account_number',
  'counterparty_iban',
  'counterparty_bic',
  'creditor_id',
  'mandate_reference',
  'source_file',
  'hash',
  'dedup_key',
  'userid',
  'password',
  'token',
  'secret',
];

function serialize<T>(data: T): T {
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

function normalizeSql(sql: string): string {
  return sql
    .trim()
    .replace(/^```(?:sql)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function containsWord(sql: string, word: string): boolean {
  return new RegExp(`\\b${word}\\b`, 'i').test(sql);
}

function clampLimit(limit?: number): number {
  if (!limit || !Number.isFinite(limit)) return CHAT_SQL_DEFAULT_LIMIT;
  return Math.max(1, Math.min(Math.floor(limit), CHAT_SQL_MAX_LIMIT));
}

export function validateSandboxSql(sql: string): string {
  const normalized = normalizeSql(sql);
  const lower = normalized.toLowerCase();

  if (!normalized) {
    throw new Error('Leere SQL-Abfrage.');
  }
  if (normalized.length > 8000) {
    throw new Error('SQL-Abfrage ist zu lang.');
  }
  if (!lower.startsWith('select ')) {
    throw new Error('Nur SELECT-Abfragen sind erlaubt.');
  }
  if (normalized.includes(';')) {
    throw new Error('Mehrere SQL-Statements sind nicht erlaubt.');
  }
  if (normalized.includes('--') || normalized.includes('/*') || normalized.includes('*/')) {
    throw new Error('SQL-Kommentare sind nicht erlaubt.');
  }
  if (normalized.includes('?') || normalized.includes('$')) {
    throw new Error('SQL-Parameter sind in Modellabfragen nicht erlaubt.');
  }
  if (!/\bfrom\s+finance_transactions\b/i.test(normalized)) {
    throw new Error('Die Abfrage muss finance_transactions verwenden.');
  }
  if (/\bjoin\b/i.test(normalized)) {
    throw new Error('JOINs sind in Chat-Abfragen nicht erlaubt.');
  }
  if (/\bfrom\s+(?!finance_transactions\b)[a-z_][a-z0-9_]*\b/i.test(normalized)) {
    throw new Error('Nur finance_transactions darf abgefragt werden.');
  }

  for (const keyword of FORBIDDEN_KEYWORDS) {
    if (containsWord(normalized, keyword)) {
      throw new Error('Diese SQL-Operation ist nicht erlaubt.');
    }
  }
  for (const table of FORBIDDEN_TABLES) {
    if (containsWord(normalized, table)) {
      throw new Error('Direkter Tabellenzugriff ist nicht erlaubt.');
    }
  }
  for (const term of SENSITIVE_TERMS) {
    if (containsWord(normalized, term)) {
      throw new Error('Diese Spalte oder Information ist im Chat nicht erlaubt.');
    }
  }

  return normalized;
}

function truncateCell(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (normalized.length <= 240) return normalized;
  return `${normalized.slice(0, 237).trim()}...`;
}

function sanitizeRows(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  return rows.map(row => {
    const sanitized: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row)) {
      sanitized[key] = truncateCell(value);
    }
    return sanitized;
  });
}

export async function executeSandboxSql(userId: string, sql: string, limit?: number): Promise<SandboxQueryResult> {
  const validatedSql = validateSandboxSql(sql);
  const maxRows = clampLimit(limit);

  const wrappedSql = `
    WITH finance_transactions AS (
      SELECT
        t.bu_date AS bu_date,
        t.value_date AS value_date,
        CAST(t.amount AS REAL) AS amount,
        t.direction AS direction,
        COALESCE(t.category, 'Ohne Kategorie') AS category,
        t.description AS description,
        t.counterparty AS counterparty,
        t.type AS type,
        t.currency AS currency,
        a.name AS account_name,
        a.bank AS bank_name,
        a.account_type AS account_type,
        g.name AS group_name
      FROM transactions t
      INNER JOIN bank_accounts a ON t.account_id = a.id
      LEFT JOIN account_groups g ON a.group_id = g.id AND g.userId = a.userId
      WHERE a.userId = ? AND a.is_active = 1
    )
    SELECT * FROM (${validatedSql}) AS sandbox_result
    LIMIT ?
  `;

  const rows = await prisma.$queryRawUnsafe<Record<string, unknown>[]>(wrappedSql, userId, maxRows);
  const serializedRows = serialize(rows);

  return {
    sql: validatedSql,
    rows: sanitizeRows(serializedRows),
    rowCount: serializedRows.length,
    maxRows,
  };
}
