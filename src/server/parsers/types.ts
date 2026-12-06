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
  category: string;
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
  detect(text: string): boolean;
  parse(text: string, filename: string): ParsedTransaction[];
}

// ── Template Config interfaces ──────────────────────────────────────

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

// ── Category Rules ──────────────────────────────────────────────────

export const CATEGORY_RULES: [RegExp, string][] = [
  [/REWE|LIDL|ALDI|NETTO|KAUFLAND|EDEKA|PENNY|NORMA/i, 'Lebensmittel'],
  [/MH MULLER|MUELLER|ROSSMANN|DM-DROGERIE|DM FIL/i, 'Drogerie & Körperpflege'],
  [/FRESSNAPF|Tierhandlung|ZOOPLUS|Futterhaus/i, 'Haustier'],
  [/VPV|VERSICHERUNG|ALLIANZ|HUK|ARAG|AXA|ERGO/i, 'Versicherungen'],
  [/LECHWERKE|LEW Verteilnetz|energie schwaben|GAS Abschlag|Stadtwerke/i, 'Energie & Nebenkosten'],
  [/PHOTOVOLTAIK|Einspeisung/i, 'Einspeisung Photovoltaik'],
  [/TELEKOM|VODAFONE|O2 |INTERNET|1&1/i, 'Telefon & Internet'],
  [/APOTHEKE|ARZT|KRANKENHAUS|KLINIK|ZAHNARZT|OPTIKER/i, 'Gesundheit & Apotheke'],
  [/Grundsteuer|Gemeinde Buttenwiesen|Finanzamt|GEZ|Rundfunk/i, 'Steuern & Abgaben'],
  [/Teilzahlung Darlehen|Darlehen/i, 'Kredit & Darlehen'],
  [/Haushaltsgeld|Haushaltskonto/i, 'Haushalt'],
  [/AMAZON|EBAY|ZALANDO|OTTO|TEMU|SHEIN/i, 'Online Shopping'],
  [/TANKSTELLE|ARAL|SHELL|BP|ESSO|JET |TOTAL/i, 'Kraftstoff & Tanken'],
  [/BAHN|DB Vertrieb|FLIXBUS|MVV|ÖPNV|Nahverkehr/i, 'ÖPNV & Nahverkehr'],
  [/FLUG|LUFTHANSA|TAXI|UBER|BOOKING|AIRBNB|Hotel/i, 'Reisen & Urlaub'],
  [/Kontoführung|Abschluss/i, 'Bankgebühren'],
  [/LIEFERANDO|PIZZA|MCDONALDS|BURGER KING|SUBWAY|STARBUCKS|RESTAURANT|IMBISS/i, 'Restaurant & Lieferdienst'],
  [/SPOTIFY|NETFLIX|DISNEY|APPLE\.COM|GOOGLE \*|DAZN|YOUTUBE/i, 'Abonnements & Streaming'],
  [/PAYPAL/i, 'Online Shopping'],
  [/Miete|Kaltmiete|Warmmiete|Mietvertrag/i, 'Wohnen & Miete'],
  [/GEHALT|LOHN|Bezüge|Entgelt/i, 'Gehalt & Lohn'],
  [/Geldautomat|Abhebung|ATM/i, 'Bargeldabhebung'],
  [/TÜV|ADAC|Werkstatt|KFZ|Reparatur Auto/i, 'Auto & Werkstatt'],
  [/FITNESSSTUDIO|GYM|MCFIT|FITX|Sportverein/i, 'Sport & Fitness'],
  [/KINO|THEATER|KONZERT|EVENTIM|TICKETMASTER/i, 'Freizeit & Unterhaltung'],
  [/H&M|ZARA|C&A|PRIMARK|DEICHMANN|SCHUH/i, 'Kleidung & Schuhe'],
];

export function categorize(text: string): string {
  for (const [pattern, category] of CATEGORY_RULES) {
    if (pattern.test(text)) return category;
  }
  return 'Sonstiges';
}

export interface DbCategoryRule {
  id: number;
  category: string;
  pattern: string;
  match_field: string;
  match_type: string;
  priority: number;
}

export interface RuleMatchContext {
  description: string;
  counterparty: string;
  counterparty_iban?: string | null;
  creditor_id?: string | null;
}

/** Prüft eine einzelne Regel gegen eine Buchung. */
export function ruleMatches(rule: Pick<DbCategoryRule, 'pattern' | 'match_field' | 'match_type'>, ctx: RuleMatchContext): boolean {
  const norm = (s: string | null | undefined) => (s || '').replace(/\s/g, '').toUpperCase();
  // Eindeutige Kennungen: exakter Vergleich ohne Leerzeichen
  if (rule.match_field === 'counterparty_iban') return !!ctx.counterparty_iban && norm(ctx.counterparty_iban) === norm(rule.pattern);
  if (rule.match_field === 'creditor_id') return !!ctx.creditor_id && norm(ctx.creditor_id) === norm(rule.pattern);

  const textToMatch =
    rule.match_field === 'counterparty' ? ctx.counterparty :
    rule.match_field === 'both' ? `${ctx.description} ${ctx.counterparty}` :
    ctx.description;

  if (rule.match_type === 'keyword') {
    return textToMatch.toLowerCase().includes(rule.pattern.toLowerCase());
  }
  if (rule.match_type === 'exact') {
    return textToMatch.trim().toLowerCase() === rule.pattern.trim().toLowerCase();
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
  extra: { counterparty_iban?: string | null; creditor_id?: string | null } = {},
): { category: string; matched: boolean; ruleId?: number } {
  const sorted = [...dbRules].sort((a, b) => a.priority - b.priority);
  const ctx = { description, counterparty, ...extra };
  for (const rule of sorted) {
    if (ruleMatches(rule, ctx)) return { category: rule.category, matched: true, ruleId: rule.id };
  }
  return { category: 'Sonstiges', matched: false };
}

export function categorizeWithRules(description: string, counterparty: string, dbRules: DbCategoryRule[]): string {
  return categorizeWithRulesDetailed(description, counterparty, dbRules).category;
}

export function extractCounterpartyIban(text: string): string | null {
  const m = text.match(/IBAN:\s*([A-Z]{2}\d{2}[\d\s]{8,30})/);
  if (!m) return null;
  const iban = m[1].replace(/\s/g, '');
  return iban.length >= 15 && iban.length <= 34 ? iban : null;
}


export function computeHash(parts: string[]): string {
  return crypto.createHash('md5').update(parts.join('|')).digest('hex');
}

/**
 * Hinweise eines Parsers zu seinem Ergebnis (Saldo passt nicht, Zeilen nicht lesbar). Am Ergebnis-Array
 * abgelegt, damit die Parser-Schnittstelle (`parse` liefert Buchungen) bleibt, wie sie ist.
 */
export const parseWarnings = new WeakMap<object, string>();
