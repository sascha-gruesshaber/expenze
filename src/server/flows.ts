import { prisma } from './prisma.js';
import { getSetting, setSetting } from './settings.js';
import { monthEnd, normIban, parseJson, round2, validIban } from './util.js';
import { ownIdentity, ownSide, parseMatchRules, type MatchRules } from './ownAccounts.js';

export { parseMatchRules, type MatchRules };

/**
 * Geldflüsse zwischen eigenen Konten.
 *
 * Jedes Konto gehört zu einer Zone (BankAccount.account_type):
 *   checking = Alltag, savings = Rücklage, investment = Anlage, rental = Vermietung.
 * Eine Buchung mit transfer_account_id ist eine Umbuchung zu einem eigenen Konto; aus den Zonen
 * beider Seiten ergibt sich, was sie bedeutet (Alltag → Rücklage = Sparen, zurück = Entsparen,
 * Alltag → Vermietung = Zuschuss, gleiche Zone = neutral).
 * Konten ohne Auszüge (is_virtual) haben keine eigenen Buchungen: ihre Bewegungen sind die
 * Gegenbuchungen der anderen Konten, ihr Stand ergibt sich aus einem Stichtagswert plus Flüssen.
 */

export const ZONES = ['checking', 'savings', 'investment', 'rental'] as const;
export type Zone = typeof ZONES[number];
/** Kontotypen, die nicht zum Alltag zählen und deshalb in Auswertungen standardmäßig fehlen. */
export const NON_EVERYDAY_TYPES = ['savings', 'investment', 'rental'];

export const zoneOf = (type: string | null | undefined): Zone =>
  (NON_EVERYDAY_TYPES.includes(type || '') ? type : 'checking') as Zone;
const isSavingZone = (z: Zone) => z === 'savings' || z === 'investment';

const DAY = 86_400_000;
const cents = (n: number | null) => Math.round((n || 0) * 100);

// ── Erkennungsregeln ────────────────────────────────────────────────

export const normName = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** Eingabe (Objekt mit ibans/names) bereinigen; leer → null. */
export function serializeMatchRules(input: unknown): string | null {
  const v = (input ?? {}) as { ibans?: unknown; names?: unknown };
  const uniq = (x: unknown, norm: (s: string) => string) => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const s of Array.isArray(x) ? x : []) {
      const t = String(s).trim();
      if (!t || seen.has(norm(t))) continue;
      seen.add(norm(t));
      out.push(t);
    }
    return out;
  };
  const rules = { ibans: uniq(v.ibans, normIban).map(normIban), names: uniq(v.names, normName) };
  return rules.ibans.length || rules.names.length ? JSON.stringify(rules) : null;
}

// ── Umbuchungen erkennen ────────────────────────────────────────────

/** Kartenzahlungen und Lastschriften gehen an Händler, nie an ein eigenes Konto: kein Paar gleicher Höhe. */
const NOT_A_TRANSFER = /karte|card|lastschrift|direct debit/i;

/**
 * Verknüpft Buchungen mit dem eigenen Gegenkonto (transfer_account_id) und markiert sie als Umbuchung.
 * Maßgeblich ist die IBAN: Nennt eine Buchung eine gültige IBAN, entscheidet allein sie.
 *  1. IBAN des Empfängers gehört zu einem eigenen Konto (auch Konto ohne Auszüge),
 *  2. Buchung ohne IBAN: Name des Empfängers steht in der Erkennung eines Kontos,
 *  3. Abgang auf Konto A und Zugang gleicher Höhe auf Konto B innerhalb von ±3 Tagen,
 *  4. Gegenstück gleicher Höhe (±5 Tage) zu einer Buchung, die schon diesem Konto zugeordnet ist.
 * In 3. und 4. scheidet aus, wer eine gültige IBAN nennt, die nicht zum anderen Konto gehört: Das ist eine
 * Zahlung von oder an jemand anderen, auch wenn Betrag und Tag passen.
 * Die Kategorie bleibt unberührt: Umbuchungen zählen in keiner Auswertung nach Kategorie.
 * Vom Nutzer festgelegte Buchungen (transfer_locked) bleiben unverändert. Zwei Ausnahmen, bei denen auch von
 * Hand markierte Umbuchungen ohne Gegenkonto ein Konto bekommen, wenn IBAN oder Name passen (sonst blieben
 * sie für immer offen): `forAccount` – dieses Konto wurde gerade angelegt oder seine Erkennung geändert;
 * `forIds` – diese Buchungen hat der Nutzer gerade als Umbuchung markiert.
 * Liefert die Zahl der neu verknüpften Buchungen.
 */
export async function detectTransfers(userId: string, forAccount?: number, forIds: number[] = []): Promise<number> {
  const accounts = await prisma.bankAccount.findMany({
    where: { userId },
    select: { id: true, iban: true, is_virtual: true, match_rules: true, account_type: true },
  });
  if (accounts.length < 2) return 0;

  const byIban = new Map<string, number>();
  const byName = new Map<string, number>();
  const ibansOf = new Map<number, Set<string>>();
  for (const a of accounts) {
    const rules = parseMatchRules(a.match_rules);
    const own = [a.iban || '', ...rules.ibans].map(normIban).filter(Boolean);
    for (const i of own) byIban.set(i, a.id);
    ibansOf.set(a.id, new Set(own));
    for (const n of rules.names) byName.set(normName(n), a.id);
  }
  const real = accounts.filter(a => !a.is_virtual);

  const candidates = await prisma.transaction.findMany({
    where: { account_id: { in: real.map(a => a.id) }, transfer_account_id: null, transfer_locked: false },
    select: { id: true, account_id: true, amount: true, direction: true, bu_date: true, type: true, counterparty: true, counterparty_iban: true, category: true },
  });

  const link = new Map<number, number>(); // Buchung → Gegenkonto

  // 1. + 2. IBAN, und nur ohne IBAN der Name. Was im IBAN-Feld steht, aber keine IBAN ist (Gläubiger-ID,
  // Referenz), zählt nicht.
  const targetOf = (tx: { counterparty: string | null; counterparty_iban: string | null }) => {
    const cp = validIban(tx.counterparty_iban);
    if (cp) return byIban.get(cp);
    return tx.counterparty ? byName.get(normName(tx.counterparty)) : undefined;
  };
  for (const tx of candidates) {
    const target = targetOf(tx);
    if (target !== undefined && target !== tx.account_id) link.set(tx.id, target);
  }
  const lockedLinks = new Set<number>();
  if (forAccount !== undefined || forIds.length) {
    const marked = new Set(forIds);
    const lockedOpen = await prisma.transaction.findMany({
      where: { account_id: { in: real.map(a => a.id) }, is_transfer: true, transfer_account_id: null, transfer_locked: true },
      select: { id: true, account_id: true, counterparty: true, counterparty_iban: true },
    });
    for (const tx of lockedOpen) {
      const target = targetOf(tx);
      if (target === undefined || target === tx.account_id) continue;
      if (target === forAccount || marked.has(tx.id)) { link.set(tx.id, target); lockedLinks.add(tx.id); }
    }
  }

  // 3. Paare gleicher Höhe zwischen Konten mit Auszügen
  // Nennt eine Seite eine IBAN, die nicht zum anderen Konto gehört, ist es kein Paar.
  const contradicts = (tx: { counterparty_iban: string | null }, otherAccount: number) => {
    const cp = validIban(tx.counterparty_iban);
    const known = ibansOf.get(otherAccount);
    return !!cp && !!known?.size && !known.has(cp);
  };
  const pairable = (tx: { type: string | null }) => !NOT_A_TRANSFER.test(tx.type || '');
  const credits = new Map<number, typeof candidates>();
  for (const tx of candidates) {
    if (tx.direction !== 'credit' || !tx.bu_date || link.has(tx.id) || !pairable(tx)) continue;
    const list = credits.get(cents(tx.amount)) || [];
    list.push(tx);
    credits.set(cents(tx.amount), list);
  }
  for (const debit of candidates) {
    if (debit.direction !== 'debit' || !debit.bu_date || link.has(debit.id) || !pairable(debit)) continue;
    const c = cents(debit.amount);
    if (c < 100) continue; // Kleinstbeträge sind zu mehrdeutig
    const t = Date.parse(debit.bu_date);
    // nächstgelegene passende Gutschrift auf einem anderen eigenen Konto
    const match = (credits.get(c) || [])
      .filter(cr => !link.has(cr.id) && cr.account_id !== debit.account_id && Math.abs(Date.parse(cr.bu_date!) - t) <= 3 * DAY)
      .filter(cr => !contradicts(debit, cr.account_id!) && !contradicts(cr, debit.account_id!))
      .sort((a, b) => Math.abs(Date.parse(a.bu_date!) - t) - Math.abs(Date.parse(b.bu_date!) - t))[0];
    if (match) {
      link.set(debit.id, match.account_id!);
      link.set(match.id, debit.account_id!);
    }
  }

  // 4. Gegenstück einer schon zugeordneten Buchung: Nennt die eine Seite das andere Konto (per IBAN oder
  // Name), die andere Seite aber nichts, gehört die Buchung gleicher Höhe dort trotzdem dazu. Nennt sie
  // dagegen eine IBAN, die bei jenem Konto nicht hinterlegt ist, kommt das Geld von jemand anderem.
  const realIds = real.map(a => a.id);
  const linkedBefore = await prisma.transaction.findMany({
    where: { account_id: { in: realIds }, transfer_account_id: { in: realIds }, bu_date: { not: null } },
    select: { id: true, account_id: true, transfer_account_id: true, amount: true, direction: true, bu_date: true },
  });
  const isReal = new Set(realIds);
  interface Side { id: number; account: number; target: number; cents: number; direction: string | null; t: number }
  const sides: Side[] = [
    ...linkedBefore.map(tx => ({ id: tx.id, account: tx.account_id!, target: tx.transfer_account_id!, cents: cents(tx.amount), direction: tx.direction, t: Date.parse(tx.bu_date!) })),
    ...candidates.filter(tx => tx.bu_date && isReal.has(link.get(tx.id) ?? -1))
      .map(tx => ({ id: tx.id, account: tx.account_id!, target: link.get(tx.id)!, cents: cents(tx.amount), direction: tx.direction, t: Date.parse(tx.bu_date!) })),
  ].sort((a, b) => a.t - b.t);
  const opposite = (d: string | null) => (d === 'debit' ? 'credit' : 'debit');
  const sidesByKey = new Map<string, Side[]>();
  for (const s of sides) {
    const k = `${s.account}|${s.target}|${s.direction}|${s.cents}`;
    sidesByKey.set(k, [...(sidesByKey.get(k) || []), s]);
  }
  const used = new Set<number>();
  const nearest = <T extends { id: number; t: number }>(list: T[] | undefined, t: number, ok: (x: T) => boolean = () => true) =>
    (list || []).filter(x => !used.has(x.id) && Math.abs(x.t - t) <= 5 * DAY && ok(x)).sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))[0];
  // Seiten, deren Gegenstück schon zugeordnet ist, sind erledigt
  const alone: Side[] = [];
  for (const s of sides) {
    if (used.has(s.id)) continue;
    used.add(s.id);
    const twin = nearest(sidesByKey.get(`${s.target}|${s.account}|${opposite(s.direction)}|${s.cents}`), s.t);
    if (twin) used.add(twin.id);
    else alone.push(s);
  }
  const free = new Map<string, { id: number; t: number; counterparty_iban: string | null }[]>();
  for (const tx of candidates) {
    if (link.has(tx.id) || !tx.bu_date || cents(tx.amount) < 100 || !pairable(tx)) continue;
    const k = `${tx.account_id}|${tx.direction}|${cents(tx.amount)}`;
    free.set(k, [...(free.get(k) || []), { id: tx.id, t: Date.parse(tx.bu_date), counterparty_iban: tx.counterparty_iban }]);
  }
  for (const s of alone) {
    const twin = nearest(free.get(`${s.target}|${opposite(s.direction)}|${s.cents}`), s.t, x => !contradicts(x, s.account));
    if (!twin) continue;
    used.add(twin.id);
    link.set(twin.id, s.account);
  }

  if (link.size === 0) return 0;
  const byTarget = new Map<number, number[]>();
  for (const [txId, target] of link) byTarget.set(target, [...(byTarget.get(target) || []), txId]);
  // Zwischen Lesen und Schreiben kann der Nutzer eine Buchung festgelegt haben: nur schreiben, was noch offen ist
  let linked = 0;
  for (const [target, ids] of byTarget) {
    const auto = ids.filter(id => !lockedLinks.has(id));
    const byHand = ids.filter(id => lockedLinks.has(id));
    const data = { is_transfer: true, transfer_account_id: target };
    if (auto.length) linked += (await prisma.transaction.updateMany({ where: { id: { in: auto }, transfer_account_id: null, transfer_locked: false }, data })).count;
    if (byHand.length) linked += (await prisma.transaction.updateMany({ where: { id: { in: byHand }, transfer_account_id: null, is_transfer: true }, data })).count;
  }
  return linked;
}

/**
 * IBANs aus bestehenden Verknüpfungen in die Erkennung der Konten übernehmen, bevor nur noch die IBAN zählt:
 * Buchungen, die bisher über den Namen oder die Gegenbuchung einem Konto zugeordnet sind und eine IBAN nennen,
 * die bei keinem Konto steht (alte IBAN nach einer Bankfusion, Konto ohne hinterlegte IBAN). Übernommen wird
 * eine IBAN nur, wenn alle ihre verknüpften Buchungen auf dasselbe Konto zeigen, es mindestens zwei sind und
 * der Empfänger den Namen der eigenen Konten trägt oder in der Erkennung des Kontos steht. Eine zufällig
 * gleich hohe Zahlung von jemand anderem macht dessen IBAN so nicht zum eigenen Konto.
 */
async function adoptLinkedIbans(userId: string): Promise<number> {
  const accounts = await prisma.bankAccount.findMany({ where: { userId }, select: { id: true, iban: true, match_rules: true } });
  const own = await ownIdentity(userId);
  const namesOf = new Map(accounts.map(a => [a.id, new Set(parseMatchRules(a.match_rules).names.map(normName))]));
  const linked = await prisma.transaction.groupBy({
    by: ['transfer_account_id', 'counterparty', 'counterparty_iban'],
    where: { account: { userId }, transfer_account_id: { not: null }, counterparty_iban: { not: null } },
    _count: { _all: true },
  });
  const byIban = new Map<string, { targets: Set<number>; count: number; named: boolean }>();
  for (const row of linked) {
    const iban = validIban(row.counterparty_iban);
    const target = row.transfer_account_id!;
    if (!iban || own.ibans.has(iban) || !namesOf.has(target)) continue;
    const g = byIban.get(iban) || { targets: new Set<number>(), count: 0, named: true };
    g.targets.add(target);
    g.count += row._count._all;
    const name = row.counterparty || '';
    if (ownSide(own, { counterparty: name }) !== 'name' && !namesOf.get(target)!.has(normName(name))) g.named = false;
    byIban.set(iban, g);
  }
  const add = new Map<number, string[]>();
  for (const [iban, g] of byIban) {
    if (g.targets.size !== 1 || g.count < 2 || !g.named) continue;
    const target = [...g.targets][0];
    add.set(target, [...(add.get(target) || []), iban]);
  }
  for (const [id, ibans] of add) {
    const rules = parseMatchRules(accounts.find(a => a.id === id)!.match_rules);
    await prisma.bankAccount.update({ where: { id }, data: { match_rules: serializeMatchRules({ ibans: [...rules.ibans, ...ibans], names: rules.names }) } });
  }
  return [...add.values()].reduce((n, ibans) => n + ibans.length, 0);
}

/**
 * Alle automatischen Verknüpfungen lösen und neu bestimmen. Einmalig nach der Umstellung auf „die IBAN
 * entscheidet“: Was früher über einen Namen oder eine Gegenbuchung gleicher Höhe verknüpft wurde, obwohl
 * die Buchung eine fremde IBAN nennt, ist danach wieder eine normale Buchung. Vom Nutzer festgelegte
 * Umbuchungen (transfer_locked) und markierte ohne Gegenkonto bleiben.
 */
export async function redetectTransfers(userId: string) {
  const adopted = await adoptLinkedIbans(userId);
  const before = await prisma.transaction.findMany({
    where: { account: { userId }, transfer_locked: false, transfer_account_id: { not: null } },
    select: { id: true, transfer_account_id: true },
  });
  if (before.length) {
    await prisma.transaction.updateMany({ where: { id: { in: before.map(t => t.id) } }, data: { transfer_account_id: null, is_transfer: false } });
  }
  await detectTransfers(userId);
  const after = await prisma.transaction.findMany({
    where: { account: { userId }, transfer_locked: false, transfer_account_id: { not: null } },
    select: { id: true, transfer_account_id: true },
  });
  const now = new Map(after.map(t => [t.id, t.transfer_account_id]));
  const was = new Set(before.map(t => t.id));
  return {
    adopted,
    released: before.filter(t => !now.has(t.id)).length,
    moved: before.filter(t => now.has(t.id) && now.get(t.id) !== t.transfer_account_id).length,
    added: after.filter(t => !was.has(t.id)).length,
  };
}

/**
 * Buchungen, die als Umbuchung markiert sind, aber kein Gegenkonto haben, und denen der Nutzer eine
 * Kategorie gegeben hat: Mit Kategorie ist es eine Buchung mit der Außenwelt, die Markierung fällt weg
 * und bleibt weg (transfer_locked). Ohne `ids` für alle Buchungen des Nutzers (Bestand).
 */
export async function releaseRecategorizedTransfers(userId: string, ids?: number[]): Promise<number> {
  const r = await prisma.transaction.updateMany({
    where: {
      account: { userId },
      ...(ids ? { id: { in: ids } } : { transfer_locked: false }),
      is_transfer: true,
      transfer_account_id: null,
      category_source: 'user',
      category: { not: null },
    },
    data: { is_transfer: false, transfer_locked: true },
  });
  return r.count;
}

const FALLBACK_CATEGORY = 'Sonstiges';

/**
 * Einmalige Umstellung: Die Kategorietypen „Umbuchung“ und „Sparen“ gibt es nicht mehr. Ob eine Buchung
 * eine Umbuchung ist, sagt allein is_transfer; wohin sie geht, das Gegenkonto.
 *  - Buchungen in diesen Kategorien werden Umbuchungen (ohne Gegenkonto: „Gegenkonto offen“, erscheinen
 *    als Vorschlag für ein eigenes Konto). Was der Nutzer ausdrücklich als „keine Umbuchung“ festgelegt
 *    hat, bleibt eine normale Buchung.
 *  - Ihre Kategorie wird die Auffangkategorie, Regeln und Budgets auf diese Kategorien entfallen.
 * Läuft bei jedem Start und tut nichts, wenn keine solche Kategorie mehr existiert.
 */
export async function migrateTransferCategories(userId: string) {
  const cats = await prisma.category.findMany({ where: { userId, category_type: { in: ['transfer', 'savings'] } }, select: { id: true, name: true } });
  if (!cats.length) return null;
  const names = cats.map(c => c.name);
  const inCats = { account: { userId }, category: { in: names } };
  const marked = await prisma.transaction.updateMany({
    where: { ...inCats, is_transfer: false, transfer_locked: false },
    data: { is_transfer: true },
  });
  const moved = await prisma.transaction.updateMany({
    where: inCats,
    data: { category: FALLBACK_CATEGORY, category_source: null, category_locked: false },
  });
  const rules = await prisma.categoryRule.deleteMany({ where: { userId, category: { in: names } } });
  await prisma.budget.deleteMany({ where: { userId, category: { in: names } } });
  await prisma.category.deleteMany({ where: { id: { in: cats.map(c => c.id) } } });
  return { categories: names, transactions: moved.count, marked: marked.count, rules: rules.count };
}

/**
 * Löst die Verknüpfungen zu einem Konto.
 *  - Geänderte Erkennung (deleting = false): Die automatischen Verknüpfungen in beide Richtungen fallen
 *    weg und werden gleich neu bestimmt; vom Nutzer gesetzte bleiben.
 *  - Konto wird gelöscht (deleting = true): Alle Buchungen, die dorthin zeigten, bleiben Umbuchungen,
 *    aber ohne Gegenkonto. So zählen sie nicht plötzlich als Ausgabe und erscheinen als Vorschlag.
 */
export async function unlinkAccount(accountId: number, deleting = false) {
  if (deleting) {
    await prisma.transaction.updateMany({
      where: { transfer_account_id: accountId },
      data: { transfer_account_id: null, transfer_locked: false },
    });
    return;
  }
  await prisma.transaction.updateMany({
    where: {
      transfer_locked: false,
      OR: [{ transfer_account_id: accountId }, { account_id: accountId, transfer_account_id: { not: null } }],
    },
    data: { transfer_account_id: null, is_transfer: false },
  });
}

const TWIN_WINDOW = 5 * DAY;

/**
 * Hebt der Nutzer eine verknüpfte Umbuchung auf, gehört die Gegenbuchung auf dem anderen Konto dazu –
 * auch eine von Hand verknüpfte: Sonst zählte der Betrag als Ausgabe und zugleich als Umbuchung. `lock` hält
 * die Gegenbuchung dauerhaft heraus („keine Umbuchung“). Liefert den vorherigen Zustand für „Rückgängig“.
 */
export async function releaseTwins(
  rows: { id: number; account_id: number | null; transfer_account_id: number | null; amount: number | null; direction: string | null; bu_date: string | null }[],
  lock: boolean,
  /** Nur automatisch verknüpfte Gegenbuchungen freigeben (von Hand gesetzte Gegenkonten bleiben) */
  autoOnly = false,
) {
  const previous: { id: number; category: string | null; category_source: string | null; category_locked: boolean; is_transfer: boolean; transfer_account_id: number | null; transfer_locked: boolean }[] = [];
  const taken = new Set(rows.map(r => r.id));
  for (const r of rows) {
    if (r.transfer_account_id == null || r.account_id == null || !r.bu_date) continue;
    const t = Date.parse(r.bu_date);
    const twins = await prisma.transaction.findMany({
      where: {
        account_id: r.transfer_account_id, transfer_account_id: r.account_id, is_transfer: true,
        ...(autoOnly ? { transfer_locked: false } : {}),
        direction: r.direction === 'debit' ? 'credit' : 'debit', bu_date: { not: null }, id: { notIn: [...taken] },
      },
      select: { id: true, amount: true, bu_date: true, category: true, category_source: true, category_locked: true, is_transfer: true, transfer_account_id: true, transfer_locked: true },
    });
    const twin = twins
      .filter(x => cents(x.amount) === cents(r.amount) && Math.abs(Date.parse(x.bu_date!) - t) <= TWIN_WINDOW)
      .sort((a, b) => Math.abs(Date.parse(a.bu_date!) - t) - Math.abs(Date.parse(b.bu_date!) - t))[0];
    if (!twin) continue;
    taken.add(twin.id);
    const { amount: _a, bu_date: _d, ...snapshot } = twin;
    previous.push(snapshot);
    await prisma.transaction.update({ where: { id: twin.id }, data: { is_transfer: false, transfer_account_id: null, transfer_locked: lock } });
  }
  return previous;
}

type TwinRow = { id: number; account_id: number | null; transfer_account_id: number | null; amount: number | null; direction: string | null; bu_date: string | null };

/**
 * Gegenstück zu `releaseTwins`: Bekommt eine Buchung (wieder) ein Gegenkonto, wird die dort als „keine
 * Umbuchung“ freigegebene Gegenbuchung gleicher Höhe (±5 Tage) wieder verknüpft. Sonst bliebe sie als
 * Einnahme bzw. Ausgabe stehen und der Betrag zählte doppelt. Liefert den vorherigen Zustand für „Rückgängig“.
 */
export async function relinkTwins(rows: TwinRow[]) {
  const previous: { id: number; category: string | null; category_source: string | null; category_locked: boolean; is_transfer: boolean; transfer_account_id: number | null; transfer_locked: boolean }[] = [];
  const taken = new Set(rows.map(r => r.id));
  for (const r of rows) {
    if (r.transfer_account_id == null || r.account_id == null || !r.bu_date) continue;
    const t = Date.parse(r.bu_date);
    const twins = await prisma.transaction.findMany({
      where: {
        account_id: r.transfer_account_id, transfer_account_id: null, is_transfer: false, transfer_locked: true,
        direction: r.direction === 'debit' ? 'credit' : 'debit', bu_date: { not: null }, id: { notIn: [...taken] },
      },
      select: { id: true, amount: true, bu_date: true, category: true, category_source: true, category_locked: true, is_transfer: true, transfer_account_id: true, transfer_locked: true },
    });
    const twin = twins
      .filter(x => cents(x.amount) === cents(r.amount) && Math.abs(Date.parse(x.bu_date!) - t) <= TWIN_WINDOW)
      .sort((a, b) => Math.abs(Date.parse(a.bu_date!) - t) - Math.abs(Date.parse(b.bu_date!) - t))[0];
    if (!twin) continue;
    taken.add(twin.id);
    const { amount: _a, bu_date: _d, ...snapshot } = twin;
    previous.push(snapshot);
    await prisma.transaction.update({ where: { id: twin.id }, data: { is_transfer: true, transfer_account_id: r.account_id, transfer_locked: false } });
  }
  return previous;
}

/**
 * Der Nutzer hat diese Buchungen gerade als Umbuchung markiert: Passen IBAN oder Name zu einem eigenen Konto,
 * bekommen sie es gleich als Gegenkonto, samt Gegenbuchung dort.
 */
export async function linkMarked(userId: string, ids: number[]) {
  if (!ids.length) return [];
  await detectTransfers(userId, undefined, ids);
  const linked = await prisma.transaction.findMany({
    where: { id: { in: ids }, transfer_account_id: { not: null } },
    select: { id: true, account_id: true, transfer_account_id: true, amount: true, direction: true, bu_date: true },
  });
  return relinkTwins(linked);
}

/**
 * Ein Import wurde rückgängig gemacht: Ein Konto, das dadurch keine Buchungen mehr hat, aber einen Stand
 * zum Stichtag, ist wieder ein Konto ohne Auszüge. Sonst hätte es keinen Kontostand mehr.
 */
export async function demoteEmptiedAccounts(userId: string, accountIds: number[]) {
  if (!accountIds.length) return;
  await prisma.bankAccount.updateMany({
    where: { userId, id: { in: accountIds }, is_virtual: false, anchor_balance: { not: null }, transactions: { none: {} } },
    data: { is_virtual: true },
  });
}

/** Ein Konto ohne Auszüge, in das importiert wurde, ist ab dann ein normales Konto. */
export async function promoteImportedVirtualAccounts(userId: string) {
  await prisma.bankAccount.updateMany({ where: { userId, is_virtual: true, transactions: { some: {} } }, data: { is_virtual: false } });
}

// ── Flüsse ──────────────────────────────────────────────────────────

export interface FlowEvent { date: string; amount: number; from: number; to: number }

/**
 * Alle Umbuchungen zwischen eigenen Konten als Ereignisse „von → nach“. Sind beide Seiten
 * importiert (Abgang hier, Zugang dort), ist das dasselbe Ereignis und zählt einmal.
 */
export async function transferEvents(userId: string): Promise<FlowEvent[]> {
  const txs = await prisma.transaction.findMany({
    where: { account: { userId }, transfer_account_id: { not: null }, bu_date: { not: null } },
    select: { account_id: true, transfer_account_id: true, amount: true, direction: true, bu_date: true },
    orderBy: [{ bu_date: 'asc' }, { id: 'asc' }],
  });
  const key = (e: FlowEvent) => `${e.from}|${e.to}|${cents(e.amount)}`;
  const debitSide: FlowEvent[] = [];
  const creditSide = new Map<string, { e: FlowEvent; used: boolean }[]>();
  for (const tx of txs) {
    if (!tx.amount || tx.account_id === tx.transfer_account_id) continue;
    if (tx.direction === 'credit') {
      const e = { date: tx.bu_date!, amount: tx.amount, from: tx.transfer_account_id!, to: tx.account_id! };
      creditSide.set(key(e), [...(creditSide.get(key(e)) || []), { e, used: false }]);
    } else {
      debitSide.push({ date: tx.bu_date!, amount: tx.amount, from: tx.account_id!, to: tx.transfer_account_id! });
    }
  }
  const out: FlowEvent[] = [];
  for (const d of debitSide) {
    out.push(d);
    const t = Date.parse(d.date);
    const twin = (creditSide.get(key(d)) || [])
      .filter(c => !c.used && Math.abs(Date.parse(c.e.date) - t) <= 5 * DAY)
      .sort((a, b) => Math.abs(Date.parse(a.e.date) - t) - Math.abs(Date.parse(b.e.date) - t))[0];
    if (twin) twin.used = true;
  }
  for (const list of creditSide.values()) for (const c of list) if (!c.used) out.push(c.e);
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

interface AnchoredAccount { id: number; anchor_balance: number | null; anchor_date: string | null }

/** Stand eines Kontos ohne Auszüge am Ende von `day`: Stichtagswert plus Flüsse dazwischen. */
export function virtualBalanceAt(account: AnchoredAccount, events: FlowEvent[], day: string): number | null {
  if (account.anchor_balance == null || !account.anchor_date) return null;
  const [lo, hi, sign] = day >= account.anchor_date ? [account.anchor_date, day, 1] : [day, account.anchor_date, -1];
  let net = 0;
  for (const e of events) {
    if (e.date <= lo || e.date > hi) continue;
    if (e.to === account.id) net += e.amount;
    else if (e.from === account.id) net -= e.amount;
  }
  return round2(account.anchor_balance + sign * net);
}

/** Letzter bekannter Saldo eines Kontos mit Auszügen (Ende der Saldokette des letzten Tages). */
async function statementBalance(accountId: number, until?: string): Promise<{ balance: number; date: string } | null> {
  const last = await prisma.transaction.findFirst({
    where: { account_id: accountId, balance_after: { not: null }, bu_date: until ? { lte: until } : { not: null } },
    orderBy: [{ bu_date: 'desc' }, { id: 'desc' }],
    select: { bu_date: true },
  });
  if (!last?.bu_date) return null;
  const rows = await prisma.transaction.findMany({
    where: { account_id: accountId, bu_date: last.bu_date, balance_after: { not: null } },
    select: { balance_after: true, amount: true, direction: true },
    orderBy: { id: 'asc' },
  });
  const starts = new Set(rows.map(r => cents(r.balance_after! - (r.direction === 'credit' ? 1 : -1) * (r.amount || 0))));
  const end = rows.length === 1 ? rows[0] : (rows.find(r => !starts.has(cents(r.balance_after))) ?? rows[rows.length - 1]);
  return { balance: round2(end.balance_after!), date: last.bu_date };
}

async function latestDate(userId: string): Promise<string | null> {
  const t = await prisma.transaction.findFirst({ where: { account: { userId } }, orderBy: { bu_date: 'desc' }, select: { bu_date: true } });
  return t?.bu_date ?? null;
}

/** Aktueller Stand und Zahl der verknüpften Buchungen je Konto (für die Kontenliste). */
export async function accountStates(userId: string) {
  const accounts = await prisma.bankAccount.findMany({ where: { userId }, select: { id: true, is_virtual: true, anchor_balance: true, anchor_date: true } });
  const events = await transferEvents(userId);
  const latest = await latestDate(userId);
  const today = new Date().toISOString().slice(0, 10);
  const linked = await prisma.transaction.groupBy({ by: ['transfer_account_id'], where: { account: { userId }, transfer_account_id: { not: null } }, _count: { _all: true } });
  const linkedCount = new Map(linked.map(l => [l.transfer_account_id!, l._count._all]));
  const out = new Map<number, { balance: number | null; balance_date: string | null; linked_count: number }>();
  for (const a of accounts) {
    let balance: number | null = null;
    let balance_date: string | null = null;
    if (a.is_virtual) {
      // Stand zum neuesten Buchungstag, mindestens aber zum Stichtag
      const day = [latest, a.anchor_date].filter(Boolean).sort().pop() || today;
      balance = virtualBalanceAt(a, events, day);
      balance_date = balance == null ? null : day;
    } else {
      const s = await statementBalance(a.id);
      balance = s?.balance ?? null;
      balance_date = s?.date ?? null;
    }
    out.set(a.id, { balance, balance_date, linked_count: linkedCount.get(a.id) || 0 });
  }
  return out;
}

/** Monatsend-Stände der Konten ohne Auszüge (für den Saldoverlauf). */
export async function virtualBalancesByMonth(userId: string, accountIds?: number[]) {
  const accounts = await prisma.bankAccount.findMany({
    where: { userId, is_virtual: true, anchor_date: { not: null }, anchor_balance: { not: null }, ...(accountIds?.length ? { id: { in: accountIds } } : { is_active: true }) },
    select: { id: true, name: true, anchor_balance: true, anchor_date: true },
  });
  if (!accounts.length) return [];
  const events = await transferEvents(userId);
  const latest = (await latestDate(userId)) || new Date().toISOString().slice(0, 10);
  return accounts.map(a => {
    const own = events.filter(e => e.from === a.id || e.to === a.id);
    const first = [a.anchor_date!, ...own.map(e => e.date)].sort()[0];
    const last = [latest, a.anchor_date!].sort().pop()!;
    const months = new Map<string, number>();
    for (const month of monthRange(first.slice(0, 7), last.slice(0, 7))) {
      months.set(month, virtualBalanceAt(a, own, monthEnd(month) < last ? monthEnd(month) : last)!);
    }
    return { id: a.id, name: a.name, months };
  });
}


function monthRange(first: string, last: string): string[] {
  const out: string[] = [];
  let [y, m] = first.split('-').map(Number);
  while (out.length < 600) {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    if (key > last) break;
    out.push(key);
    if (++m > 12) { m = 1; y++; }
  }
  return out;
}

/** Netto-Zuflüsse je Monat in Rücklage/Anlage und in die Vermietung (für die Sparquote im Verlauf). */
export async function zoneFlowsByMonth(userId: string) {
  const accounts = await prisma.bankAccount.findMany({ where: { userId }, select: { id: true, account_type: true } });
  const zone = new Map(accounts.map(a => [a.id, zoneOf(a.account_type)]));
  const out = new Map<string, { saved: number; rental: number }>();
  for (const e of await transferEvents(userId)) {
    const zf = zone.get(e.from), zt = zone.get(e.to);
    if (!zf || !zt) continue;
    const m = out.get(e.date.slice(0, 7)) || { saved: 0, rental: 0 };
    if (isSavingZone(zt)) m.saved += e.amount;
    if (isSavingZone(zf)) m.saved -= e.amount;
    if (zt === 'rental') m.rental += e.amount;
    if (zf === 'rental') m.rental -= e.amount;
    out.set(e.date.slice(0, 7), m);
  }
  return out;
}

// ── Auswertung für einen Zeitraum ───────────────────────────────────

export interface FlowRange { from?: string; to?: string }

/** Zeitraum aus den globalen Filtern (year, month, dateFrom, dateTo). */
export function rangeFromQuery(q: Record<string, string | undefined>): FlowRange {
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  if ((q.dateFrom && iso.test(q.dateFrom)) || (q.dateTo && iso.test(q.dateTo))) {
    return { from: q.dateFrom && iso.test(q.dateFrom) ? q.dateFrom : undefined, to: q.dateTo && iso.test(q.dateTo) ? q.dateTo : undefined };
  }
  const y = parseInt(q.year || '');
  if (!y) return {};
  const m = parseInt(q.month || '');
  if (m >= 1 && m <= 12) {
    const mk = `${y}-${String(m).padStart(2, '0')}`;
    return { from: `${mk}-01`, to: monthEnd(mk) };
  }
  return { from: `${y}-01-01`, to: `${y}-12-31` };
}

interface MonthBucket { income: number; expenses: number; by_account: Map<number, number> }

/**
 * Wohin das Geld im Zeitraum geflossen ist:
 *   Einnahmen − Ausgaben (Alltag) = Rücklage/Anlage (netto) + Vermietung (netto) + Rest auf dem Girokonto
 */
export async function flowSummary(userId: string, range: FlowRange = {}) {
  const inRange = (d: string) => (!range.from || d >= range.from) && (!range.to || d <= range.to);
  const accounts = await prisma.bankAccount.findMany({
    where: { userId },
    select: { id: true, name: true, bank: true, account_type: true, is_virtual: true, is_active: true, anchor_balance: true, anchor_date: true },
    orderBy: { name: 'asc' },
  });
  const zone = new Map(accounts.map(a => [a.id, zoneOf(a.account_type)]));
  const latest = await latestDate(userId);
  const allEvents = await transferEvents(userId);
  const events = allEvents.filter(e => inRange(e.date) && zone.has(e.from) && zone.has(e.to));

  // Buchungen mit der Außenwelt (keine Umbuchungen) auf aktiven Konten mit Auszügen
  const txs = await prisma.transaction.findMany({
    where: {
      account: { userId, is_active: true },
      is_transfer: false,
      bu_date: { not: null, ...(range.from ? { gte: range.from } : {}), ...(range.to ? { lte: range.to } : {}) },
    },
    select: { account_id: true, bu_date: true, amount: true, direction: true, category: true },
  });
  const everyday = txs.filter(t => zone.get(t.account_id!) === 'checking');

  // Gutschriften in Ausgabenkategorien (Erstattungen) mindern die Ausgaben, statt als Einnahme zu zählen
  const debitSum = new Map<string, number>();
  const creditSum = new Map<string, number>();
  for (const t of everyday) {
    const cat = t.category || 'Sonstiges';
    const target = t.direction === 'credit' ? creditSum : debitSum;
    target.set(cat, (target.get(cat) || 0) + (t.amount || 0));
  }
  const isExpenseCat = (cat: string) => (debitSum.get(cat) || 0) > 0 && (debitSum.get(cat) || 0) >= (creditSum.get(cat) || 0);

  const buckets = new Map<string, MonthBucket>();
  const bucket = (month: string) => {
    let b = buckets.get(month);
    if (!b) buckets.set(month, b = { income: 0, expenses: 0, by_account: new Map() });
    return b;
  };
  const expenseCats = new Map<string, number>();
  const incomeCats = new Map<string, number>();
  for (const t of everyday) {
    const b = bucket(t.bu_date!.slice(0, 7));
    const cat = t.category || 'Sonstiges';
    const amt = t.amount || 0;
    if (t.direction === 'credit' && !isExpenseCat(cat)) {
      b.income += amt;
      incomeCats.set(cat, (incomeCats.get(cat) || 0) + amt);
      continue;
    }
    const signed = t.direction === 'credit' ? -amt : amt;
    b.expenses += signed;
    expenseCats.set(cat, (expenseCats.get(cat) || 0) + signed);
  }

  // Umbuchungen: je Konto außerhalb des Alltags Zu- und Abflüsse
  const stats = new Map<number, { in: number; out: number; ext_in: number; ext_out: number }>();
  const stat = (id: number) => {
    let s = stats.get(id);
    if (!s) stats.set(id, s = { in: 0, out: 0, ext_in: 0, ext_out: 0 });
    return s;
  };
  for (const e of events) {
    const b = bucket(e.date.slice(0, 7));
    if (zone.get(e.to) !== 'checking') { stat(e.to).in += e.amount; b.by_account.set(e.to, (b.by_account.get(e.to) || 0) + e.amount); }
    if (zone.get(e.from) !== 'checking') { stat(e.from).out += e.amount; b.by_account.set(e.from, (b.by_account.get(e.from) || 0) - e.amount); }
  }

  // Eigene Buchungen der Konten außerhalb des Alltags: Zinsen, Miete, Darlehensraten, Kosten
  const rentalCats = new Map<string, number>();
  let rentalIncome = 0, rentalExpenses = 0;
  for (const t of txs) {
    const z = zone.get(t.account_id!);
    if (!z || z === 'checking') continue;
    const amt = t.amount || 0;
    const s = stat(t.account_id!);
    if (t.direction === 'credit') s.ext_in += amt; else s.ext_out += amt;
    if (z === 'rental') {
      const cat = t.category || 'Sonstiges';
      if (t.direction === 'credit') rentalIncome += amt;
      else { rentalExpenses += amt; rentalCats.set(cat, (rentalCats.get(cat) || 0) + amt); }
    }
  }

  const netOf = (m: Map<number, number>, pick: (z: Zone) => boolean) =>
    [...m.entries()].reduce((s, [id, v]) => s + (pick(zone.get(id)!) ? v : 0), 0);
  const isRental = (z: Zone) => z === 'rental';

  const monthKeys = [...buckets.keys()].sort();
  const months = (monthKeys.length ? monthRange(monthKeys[0], monthKeys[monthKeys.length - 1]) : []).map(month => {
    const b = bucket(month);
    const saved_accounts = netOf(b.by_account, isSavingZone);
    const rental = netOf(b.by_account, isRental);
    const rest = b.income - b.expenses - saved_accounts - rental;
    return {
      month,
      income: round2(b.income),
      expenses: round2(b.expenses),
      saved_accounts: round2(saved_accounts),
      rental: round2(rental),
      rest: round2(rest),
      // gespart = alles, was weder ausgegeben noch in die Vermietung gesteckt wurde
      saved: round2(b.income - b.expenses - rental),
      savings_rate: b.income > 0 ? Math.round(((b.income - b.expenses - rental) / b.income) * 100) : null,
      by_account: Object.fromEntries([...b.by_account.entries()].map(([id, v]) => [id, round2(v)])),
    };
  });

  const sum = (pick: (m: typeof months[number]) => number) => months.reduce((s, m) => s + pick(m), 0);
  const income = sum(m => m.income);
  const expenses = sum(m => m.expenses);
  const savedAccounts = sum(m => m.saved_accounts);
  const rental = sum(m => m.rental);

  const asOf = range.to && (!latest || range.to < latest) ? range.to : latest || new Date().toISOString().slice(0, 10);
  const accountRows = [];
  for (const a of accounts) {
    const z = zone.get(a.id)!;
    if (z === 'checking') continue;
    const s = stats.get(a.id) || { in: 0, out: 0, ext_in: 0, ext_out: 0 };
    let balance: number | null, balance_date: string | null;
    if (a.is_virtual) {
      balance = virtualBalanceAt(a, allEvents, asOf);
      balance_date = balance == null ? null : asOf;
    } else {
      const st = await statementBalance(a.id, range.to);
      balance = st?.balance ?? null;
      balance_date = st?.date ?? null;
    }
    if (!a.is_active && !s.in && !s.out) continue;
    accountRows.push({
      id: a.id, name: a.name, bank: a.bank, zone: z, is_virtual: a.is_virtual, is_active: a.is_active,
      in: round2(s.in), out: round2(s.out), net: round2(s.in - s.out),
      ext_in: round2(s.ext_in), ext_out: round2(s.ext_out),
      balance, balance_date,
    });
  }

  const top = (m: Map<string, number>) => [...m.entries()].map(([category, total]) => ({ category, total: round2(total) })).filter(c => c.total > 0).sort((a, b) => b.total - a.total);
  const saved = income - expenses - rental;
  return {
    from: range.from ?? null,
    to: range.to ?? null,
    latest_date: latest,
    income: round2(income),
    expenses: round2(expenses),
    saved: {
      total: round2(saved),
      accounts: round2(savedAccounts),
      rest: round2(saved - savedAccounts),
    },
    savings_rate: income > 0 ? Math.round((saved / income) * 100) : null,
    rental: {
      net: round2(rental),
      income: round2(rentalIncome),
      expenses: round2(rentalExpenses),
      categories: top(rentalCats),
    },
    income_categories: top(incomeCats),
    expense_categories: top(expenseCats),
    accounts: accountRows,
    months,
  };
}

// ── Vorschläge: Gegenkonten, die eigene Konten sein könnten ─────────

const IGNORED_KEY = 'flow_ignored_candidates';
const RECENT_PER_CANDIDATE = 8;

export interface IgnoredCandidate { key: string; name: string }

/** Vorschläge, die der Nutzer ausgeblendet hat („kein eigenes Konto“). */
export async function ignoredCandidates(userId: string): Promise<IgnoredCandidate[]> {
  const v = parseJson<unknown>(await getSetting(userId, IGNORED_KEY), []);
  return Array.isArray(v) ? v.filter(x => x && typeof x.key === 'string').map(x => ({ key: x.key, name: String(x.name || x.key) })) : [];
}

/** Blendet einen Vorschlag aus (ignored = true) oder holt ihn zurück. */
export async function setCandidateIgnored(userId: string, key: string, name: string, ignored: boolean) {
  const list = (await ignoredCandidates(userId)).filter(c => c.key !== key);
  if (ignored) list.push({ key, name: name || key });
  await setSetting(userId, IGNORED_KEY, JSON.stringify(list));
  return list;
}

const candidateKey = (t: { counterparty: string | null; counterparty_iban: string | null }) => {
  const iban = validIban(t.counterparty_iban);
  const name = (t.counterparty || '').trim();
  return iban ? `iban:${iban}` : name ? `name:${normName(name)}` : null;
};

const CANDIDATE_SELECT = {
  id: true, account_id: true, counterparty: true, counterparty_iban: true, amount: true, direction: true, bu_date: true,
  category: true, purpose: true, description: true, is_transfer: true, account: { select: { name: true } },
} as const;

/**
 * Buchungen, hinter denen ein eigenes Konto stecken dürfte, das expenze noch nicht kennt:
 *  - als Umbuchung markiert, aber ohne Gegenkonto,
 *  - oder der Empfänger trägt den Namen, unter dem die eigenen Konten laufen (nicht festgelegt, kein
 *    eigenes Konto per IBAN). Die zählen bis zur Entscheidung weiter als Einnahme oder Ausgabe.
 */
async function candidateRows(userId: string) {
  const open = { account: { userId, is_virtual: false }, transfer_account_id: null };
  const own = await ownIdentity(userId);
  const ownNames = own.names.size
    ? (await prisma.transaction.groupBy({
        by: ['counterparty'],
        where: { ...open, is_transfer: false, transfer_locked: false, counterparty: { not: null } },
      })).map(r => r.counterparty!).filter(name => ownSide(own, { counterparty: name }) === 'name')
    : [];
  const txs = await prisma.transaction.findMany({
    where: {
      ...open,
      OR: [{ is_transfer: true }, ...(ownNames.length ? [{ is_transfer: false, transfer_locked: false, counterparty: { in: ownNames } }] : [])],
    },
    select: CANDIDATE_SELECT,
    orderBy: [{ bu_date: 'desc' }, { id: 'desc' }],
  });
  return { txs, own };
}

/**
 * Vorschläge für eigene Konten, gruppiert nach IBAN (ohne IBAN nach Name).
 * Jeder Vorschlag bringt seine letzten Buchungen mit, damit erkennbar ist, was dahintersteckt.
 * Ausgeblendete Vorschläge fehlen in `items` und stehen in `ignored`.
 */
export async function accountCandidates(userId: string) {
  const { txs } = await candidateRows(userId);
  interface Group { iban: string | null; names: Map<string, number>; count: number; unmarked: number; out: number; in: number; first: string; last: string; categories: Set<string>; recent: typeof txs }
  const groups = new Map<string, Group>();
  for (const t of txs) {
    const key = candidateKey(t);
    const name = (t.counterparty || '').trim();
    if (!key) continue;
    let g = groups.get(key);
    if (!g) groups.set(key, g = { iban: validIban(t.counterparty_iban), names: new Map(), count: 0, unmarked: 0, out: 0, in: 0, first: t.bu_date || '', last: t.bu_date || '', categories: new Set(), recent: [] });
    if (name) g.names.set(name, (g.names.get(name) || 0) + 1);
    g.count++;
    if (!t.is_transfer) g.unmarked++;
    if (t.direction === 'credit') g.in += t.amount || 0; else g.out += t.amount || 0;
    if (t.bu_date) {
      if (!g.first || t.bu_date < g.first) g.first = t.bu_date;
      if (t.bu_date > g.last) g.last = t.bu_date;
    }
    if (t.category) g.categories.add(t.category);
    if (g.recent.length < RECENT_PER_CANDIDATE) g.recent.push(t); // txs kommen neueste zuerst
  }
  const all = [...groups.entries()]
    .map(([key, g]) => ({
      key,
      name: [...g.names.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || g.iban || '—',
      iban: g.iban,
      count: g.count,
      /** So viele Buchungen zählen noch als Einnahme oder Ausgabe (Empfänger trägt den eigenen Namen) */
      unmarked: g.unmarked,
      out: round2(g.out),
      in: round2(g.in),
      first_date: g.first || null,
      last_date: g.last || null,
      categories: [...g.categories],
      recent: g.recent.map(t => ({
        id: t.id,
        date: t.bu_date,
        amount: round2(t.amount || 0),
        direction: t.direction,
        counterparty: t.counterparty,
        purpose: t.purpose || t.description || null,
        category: t.category,
        account: t.account?.name ?? null,
      })),
    }))
    .sort((a, b) => (b.out + b.in) - (a.out + a.in));
  const ignored = await ignoredCandidates(userId);
  const hidden = new Set(ignored.map(c => c.key));
  return { items: all.filter(c => !hidden.has(c.key)).slice(0, 30), ignored };
}

/** Die Buchungen hinter einem Vorschlag (gleiche Gruppierung wie accountCandidates). */
async function candidateTransactions(userId: string, key: string) {
  const { txs, own } = await candidateRows(userId);
  return { txs: txs.filter(t => candidateKey(t) === key), own };
}

/** „Keine Umbuchung“: Die Buchungen des Vorschlags werden wieder normale Buchungen und bleiben es. */
export async function releaseCandidate(userId: string, key: string): Promise<number> {
  const ids = (await candidateTransactions(userId, key)).txs.map(t => t.id);
  if (!ids.length) return 0;
  const r = await prisma.transaction.updateMany({ where: { id: { in: ids } }, data: { is_transfer: false, transfer_locked: true } });
  return r.count;
}

/**
 * „Gehört zu Konto X“: Die Buchungen des Vorschlags bekommen ein vorhandenes Konto als Gegenkonto, und
 * IBAN bzw. Name wandern in dessen Erkennung, damit künftige Buchungen gleich dort landen.
 * Liefert die Zahl der zugeordneten Buchungen oder null, wenn das Konto nicht dem Nutzer gehört.
 */
export async function assignCandidate(userId: string, key: string, accountId: number): Promise<number | null> {
  const account = await prisma.bankAccount.findFirst({ where: { id: accountId, userId } });
  if (!account) return null;
  const { txs, own } = await candidateTransactions(userId, key);
  const rules = parseMatchRules(account.match_rules);
  const value = key.slice(key.indexOf(':') + 1);
  if (key.startsWith('iban:')) rules.ibans.push(value);
  // Der eigene Name steht bei Umbuchungen auf jedes Konto: Er wandert nicht in die Erkennung eines einzelnen
  else if (ownSide(own, { counterparty: value }) !== 'name') rules.names.push(value);
  await prisma.bankAccount.update({ where: { id: accountId }, data: { match_rules: serializeMatchRules(rules) } });
  const ids = txs.filter(t => t.account_id !== accountId).map(t => t.id);
  // Eine Entscheidung des Nutzers: bleibt bestehen, auch wenn die Erkennung des Kontos später geändert wird
  if (ids.length) await prisma.transaction.updateMany({ where: { id: { in: ids } }, data: { is_transfer: true, transfer_account_id: accountId, transfer_locked: true } });
  await detectTransfers(userId, accountId);
  return ids.length;
}
