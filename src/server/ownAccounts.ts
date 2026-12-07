import { prisma } from './prisma.js';
import { HttpError, nameTokens, validIban } from './util.js';

/**
 * Woran eine Buchung mit einem eigenen Konto zu erkennen ist.
 *
 * Verlässlich ist nur die IBAN. Der Name des Kontoinhabers steht dagegen bei jeder Überweisung zwischen eigenen
 * Konten (Tagesgeld, Depot, Mietkonto, Gemeinschaftskonto) und sagt nichts darüber, wofür das Geld ist. Deshalb
 * gibt es auf eigene IBANs und eigene Namen weder Kategorieregeln noch KI-Vorschläge: Solche Buchungen sind
 * Umbuchungen, oder der Nutzer ordnet sie einzeln zu.
 */
export interface OwnIdentity {
  /** IBANs eigener Konten (Konto selbst und „Erkennung“), normalisiert */
  ibans: Set<string>;
  /** Namen, unter denen eigene Konten in Buchungen auftauchen, als `nameKey` */
  names: Set<string>;
}

/** Vergleichsform eines Namens: ohne Groß-/Kleinschreibung, Umlaute, Satzzeichen und Wortreihenfolge. */
export const nameKey = (s: string | null | undefined): string => nameTokens(s).join(' ');

/** Ein einzelnes Wort („Müller“) ist kein Name, an dem sich ein Konto festmachen ließe. */
const isFullName = (key: string) => key.includes(' ');

export interface MatchRules { ibans: string[]; names: string[] }

/** Erkennung eines Kontos (BankAccount.match_rules): JSON {"ibans": [], "names": []}. */
export function parseMatchRules(raw: string | null | undefined): MatchRules {
  if (!raw) return { ibans: [], names: [] };
  try {
    const v = JSON.parse(raw);
    const list = (x: unknown) => (Array.isArray(x) ? x.map(String).map(s => s.trim()).filter(Boolean) : []);
    return { ibans: list(v?.ibans), names: list(v?.names) };
  } catch {
    return { ibans: [], names: [] };
  }
}

export async function ownIdentity(userId: string): Promise<OwnIdentity> {
  const [accounts, user] = await Promise.all([
    prisma.bankAccount.findMany({ where: { userId }, select: { id: true, iban: true, holder: true, match_rules: true } }),
    prisma.user.findUnique({ where: { id: userId }, select: { name: true } }),
  ]);
  const ibans = new Set<string>();
  const names = new Set<string>();
  const accountOf = new Map<string, number>();
  const addName = (s: string | null | undefined) => {
    const key = nameKey(s);
    if (isFullName(key)) names.add(key);
  };
  addName(user?.name);
  for (const a of accounts) {
    const rules = parseMatchRules(a.match_rules);
    for (const i of [a.iban, ...rules.ibans]) {
      const v = validIban(i);
      if (v) { ibans.add(v); accountOf.set(v, a.id); }
    }
    addName(a.holder);
    for (const n of rules.names) addName(n);
  }
  // Wie die Banken den Inhaber schreiben, zeigen die Buchungen an die IBAN eines anderen eigenen Kontos.
  // Nennt eine Buchung die IBAN ihres eigenen Kontos, ist das eine Gebühr o. Ä. der Bank, kein Name.
  if (ibans.size) {
    const seen = await prisma.transaction.groupBy({
      by: ['account_id', 'counterparty', 'counterparty_iban'],
      where: { account: { userId }, counterparty_iban: { not: null }, counterparty: { not: null } },
    });
    for (const row of seen) {
      const iban = validIban(row.counterparty_iban);
      if (iban && ibans.has(iban) && accountOf.get(iban) !== row.account_id) addName(row.counterparty);
    }
  }
  return { ibans, names };
}

/** Gehört die Gegenseite dieser Buchung zu den eigenen Konten? */
export function ownSide(own: OwnIdentity, tx: { counterparty?: string | null; counterparty_iban?: string | null }): 'iban' | 'name' | null {
  const iban = validIban(tx.counterparty_iban);
  if (iban && own.ibans.has(iban)) return 'iban';
  const key = nameKey(tx.counterparty);
  return key && own.names.has(key) ? 'name' : null;
}

type RuleTarget = { pattern: string; match_field: string; match_type: string };

/** Hängt die Regel an einem eigenen Konto (IBAN) oder am Namen, unter dem die eigenen Konten laufen? */
function ownRuleTarget(own: OwnIdentity, rule: RuleTarget): 'iban' | 'name' | null {
  if (rule.match_type === 'regex') return null;
  if (rule.match_field === 'counterparty_iban') {
    const iban = validIban(rule.pattern);
    return iban && own.ibans.has(iban) ? 'iban' : null;
  }
  if (rule.match_field !== 'counterparty' && rule.match_field !== 'both') return null;
  return own.names.has(nameKey(rule.pattern)) ? 'name' : null;
}

/** Eine Regel, die an einem eigenen Konto oder am eigenen Namen hängt, gibt es nicht. */
export async function assertNotOwnAccount(userId: string, rule: RuleTarget) {
  const target = ownRuleTarget(await ownIdentity(userId), rule);
  if (target === 'iban') throw new HttpError(400, 'Das ist die IBAN eines eigenen Kontos. Buchungen dorthin sind Umbuchungen und brauchen keine Regel.');
  if (target === 'name') throw new HttpError(400, 'Unter diesem Namen laufen deine eigenen Konten. Der Name steht bei jeder Umbuchung und taugt nicht für eine Regel – nimm die IBAN des Empfängers.');
}

/**
 * Bestand: Regeln auf eigene Konten oder den eigenen Namen entfernen. Frühere Versionen haben sie aus
 * KI-Vorschlägen angelegt („Empfänger enthält <Name des Inhabers>“ → eine Kategorie für alle Umbuchungen).
 */
export async function removeOwnAccountRules(userId: string): Promise<number> {
  const own = await ownIdentity(userId);
  const rules = await prisma.categoryRule.findMany({ where: { userId, is_default: false }, select: { id: true, pattern: true, match_field: true, match_type: true } });
  const ids = rules.filter(r => ownRuleTarget(own, r)).map(r => r.id);
  if (ids.length) await prisma.categoryRule.deleteMany({ where: { id: { in: ids } } });
  return ids.length;
}
