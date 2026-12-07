import crypto from 'crypto';

export interface ParsedTransaction {
  account_number: string;
  bu_date: string | null;
  value_date: string | null;
  type: string;
  description: string;
  counterparty: string;
  amount: number;
  direction: 'credit' | 'debit';
  source_file: string;
  counterparty_iban: string | null;
  counterparty_bic: string | null;
  purpose: string | null;
  currency: string | null;
  balance_after: number | null;
  creditor_id: string | null;
  mandate_reference: string | null;
  original_category: string | null;
  hash: string;
  iban: string | null;
  bank_name: string;
}

export interface BankParser {
  bankId: string;
  bankName: string;
  parse(text: string, filename: string): ParsedTransaction[];
}

export interface ColumnMapping {
  column: string;
  fallbackIndex?: number;
  defaultValue?: string;
  joinColumns?: string[];
  joinSeparator?: string;
}

export interface FallbackRule {
  field: string;
  when: 'empty';
  copyFrom: string;
}

export interface BankTemplateConfig {
  detection: {
    headerStartsWith: string;
  };
  csv: {
    delimiter: 'auto' | ';' | ',';
    minColumnsPerRow: number;
  };
  columns: {
    account_number?: ColumnMapping;
    iban?: ColumnMapping;
    bank_name?: ColumnMapping;
    bu_date: ColumnMapping;
    value_date?: ColumnMapping;
    type?: ColumnMapping;
    counterparty: ColumnMapping;
    counterparty_iban?: ColumnMapping;
    counterparty_bic?: ColumnMapping;
    purpose?: ColumnMapping;
    amount: ColumnMapping;
    currency?: ColumnMapping;
    balance_after?: ColumnMapping;
    creditor_id?: ColumnMapping;
    mandate_reference?: ColumnMapping;
    original_category?: ColumnMapping;
  };
  descriptionTemplate: string;
  hashFields: string[];
  typeMap?: Record<string, string>;
  fallbacks?: FallbackRule[];
}

export interface DbCategoryRule {
  id: number;
  category: string;
  pattern: string;
  match_field: string;
  match_type: string;
  priority: number;
  /** 'debit' | 'credit'; leer = gilt für beide Richtungen */
  direction?: string | null;
}

export interface RuleMatchContext {
  description: string;
  counterparty: string;
  counterparty_iban?: string | null;
  creditor_id?: string | null;
  direction?: string | null;
}

/** Suchwörter bis zu dieser Länge treffen nur als ganzes Wort („OBI“ nicht in „Immobilie“). */
const SHORT_KEYWORD = 4;
const WORD_CHAR = 'A-Za-z0-9ÄÖÜäöüß';
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Regex-Baustein für die Standardregeln: Alternativen, die nur als ganzes Wort treffen. */
export const wholeWord = (alternatives: string) => `(?<![${WORD_CHAR}])(?:${alternatives})(?![${WORD_CHAR}])`;

function keywordMatches(text: string, pattern: string): boolean {
  const p = pattern.trim();
  if (!p) return false;
  if (p.length > SHORT_KEYWORD) return text.toLowerCase().includes(p.toLowerCase());
  return new RegExp(wholeWord(escapeRegex(p)), 'i').test(text);
}

/** Prüft eine einzelne Regel gegen eine Buchung. */
export function ruleMatches(rule: Pick<DbCategoryRule, 'pattern' | 'match_field' | 'match_type' | 'direction'>, ctx: RuleMatchContext): boolean {
  // Regel nur für Ausgaben oder nur für Einnahmen: Die Richtung der Buchung muss bekannt sein und passen
  if (rule.direction && rule.direction !== ctx.direction) return false;
  const norm = (s: string | null | undefined) => (s || '').replace(/\s/g, '').toUpperCase();
  // Eindeutige Kennungen: exakter Vergleich ohne Leerzeichen
  if (rule.match_field === 'counterparty_iban') return !!ctx.counterparty_iban && norm(ctx.counterparty_iban) === norm(rule.pattern);
  if (rule.match_field === 'creditor_id') return !!ctx.creditor_id && norm(ctx.creditor_id) === norm(rule.pattern);

  const textToMatch =
    rule.match_field === 'counterparty' ? ctx.counterparty :
    rule.match_field === 'both' ? `${ctx.description} ${ctx.counterparty}` :
    ctx.description;

  if (rule.match_type === 'keyword') return keywordMatches(textToMatch, rule.pattern);
  if (rule.match_type === 'exact') {
    return textToMatch.replace(/\s+/g, ' ').trim().toLowerCase() === rule.pattern.replace(/\s+/g, ' ').trim().toLowerCase();
  }
  try {
    return new RegExp(rule.pattern, 'i').test(textToMatch);
  } catch {
    return false; // ungültige Regex überspringen
  }
}

export function categorizeWithRulesDetailed(
  description: string,
  counterparty: string,
  dbRules: DbCategoryRule[],
  extra: { counterparty_iban?: string | null; creditor_id?: string | null; direction?: string | null } = {},
): { category: string; matched: boolean; ruleId?: number } {
  const sorted = [...dbRules].sort((a, b) => a.priority - b.priority);
  const ctx = { description, counterparty, ...extra };
  for (const rule of sorted) {
    if (ruleMatches(rule, ctx)) return { category: rule.category, matched: true, ruleId: rule.id };
  }
  return { category: 'Sonstiges', matched: false };
}

export function computeHash(parts: string[]): string {
  return crypto.createHash('md5').update(parts.join('|')).digest('hex');
}

/**
 * Hinweise eines Parsers zu seinem Ergebnis (Saldo passt nicht, Zeilen nicht lesbar). Am Ergebnis-Array
 * abgelegt, damit die Parser-Schnittstelle (`parse` liefert Buchungen) bleibt, wie sie ist.
 */
export const parseWarnings = new WeakMap<object, string>();
