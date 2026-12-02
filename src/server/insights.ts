import { prisma } from './prisma.js';

const DAY = 24 * 60 * 60 * 1000;

// ── Umbuchungen zwischen eigenen Konten ─────────────────────────────

/**
 * Markiert Buchungen zwischen eigenen (Nicht-Spar-)Konten als Umbuchung:
 *  1. Gegenpartei-IBAN ist ein eigenes Konto, oder
 *  2. Lastschrift auf Konto A und Gutschrift gleicher Höhe auf Konto B innerhalb von ±3 Tagen.
 * Sparkonten bleiben außen vor: Überweisungen dorthin zählen bewusst als Sparen.
 * Gesperrte (vom Nutzer gesetzte) Kategorien werden nicht verändert.
 */
export async function detectTransfers(userId: string): Promise<number> {
  const accounts = await prisma.bankAccount.findMany({
    where: { userId },
    select: { id: true, iban: true, account_type: true },
  });
  const nonSavings = accounts.filter(a => a.account_type !== 'savings');
  if (nonSavings.length < 2) return 0;

  const ownIbans = new Map<string, number>();
  for (const a of nonSavings) if (a.iban) ownIbans.set(a.iban.replace(/\s/g, '').toUpperCase(), a.id);
  const accountIds = nonSavings.map(a => a.id);

  const candidates = await prisma.transaction.findMany({
    where: { account_id: { in: accountIds }, is_transfer: false },
    select: { id: true, account_id: true, amount: true, direction: true, bu_date: true, counterparty_iban: true, category_locked: true },
  });

  const toMark = new Set<number>();

  // 1. IBAN-Treffer
  for (const tx of candidates) {
    const cp = tx.counterparty_iban?.replace(/\s/g, '').toUpperCase();
    if (cp && ownIbans.has(cp) && ownIbans.get(cp) !== tx.account_id) toMark.add(tx.id);
  }

  // 2. Paare gleicher Höhe
  const credits = new Map<number, typeof candidates>();
  for (const tx of candidates) {
    if (tx.direction !== 'credit' || !tx.bu_date) continue;
    const cents = Math.round((tx.amount || 0) * 100);
    const list = credits.get(cents) || [];
    list.push(tx);
    credits.set(cents, list);
  }
  const usedCredits = new Set<number>();
  for (const debit of candidates) {
    if (debit.direction !== 'debit' || !debit.bu_date) continue;
    const cents = Math.round((debit.amount || 0) * 100);
    if (cents < 100) continue; // Kleinstbeträge sind zu mehrdeutig
    const t = Date.parse(debit.bu_date);
    const match = (credits.get(cents) || []).find(c =>
      !usedCredits.has(c.id) && c.account_id !== debit.account_id &&
      Math.abs(Date.parse(c.bu_date!) - t) <= 3 * DAY);
    if (match) {
      usedCredits.add(match.id);
      toMark.add(debit.id);
      toMark.add(match.id);
    }
  }

  if (toMark.size === 0) return 0;
  const ids = [...toMark];
  const transferCat = await prisma.category.findFirst({ where: { userId, category_type: 'transfer' }, orderBy: { id: 'asc' } });

  await prisma.transaction.updateMany({ where: { id: { in: ids } }, data: { is_transfer: true } });
  if (transferCat) {
    await prisma.transaction.updateMany({
      where: { id: { in: ids }, category_locked: false },
      data: { category: transferCat.name, category_source: 'rule' },
    });
  }
  return ids.length;
}

// ── Gemeinsame Helfer ───────────────────────────────────────────────

interface Tx {
  id: number;
  bu_date: string | null;
  amount: number | null;
  direction: string | null;
  counterparty: string | null;
  creditor_id: string | null;
  category: string | null;
  account_id: number | null;
}

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const round2 = (n: number) => Math.round(n * 100) / 100;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const deDate = (d: string) => d.split('-').reverse().join('.');
const deNum = (n: number) => n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Welche Konten in die Auswertung eingehen (wie der globale Kontofilter). */
export interface Scope { accountIds?: number[]; includeSavings?: boolean }

function accountWhere(userId: string, scope?: Scope) {
  if (scope?.accountIds?.length) return { userId, id: { in: scope.accountIds } };
  return { userId, is_active: true, ...(scope?.includeSavings ? {} : { account_type: { not: 'savings' } }) };
}

/** Buchungen für Auswertungen: aktive Girokonten (bzw. Filter), keine Umbuchungen, keine Transfer-Kategorien. */
async function analysisTransactions(userId: string, sinceIso?: string, scope?: Scope): Promise<Tx[]> {
  const transferCats = (await prisma.category.findMany({ where: { userId, category_type: 'transfer' }, select: { name: true } })).map(c => c.name);
  return prisma.transaction.findMany({
    where: {
      account: accountWhere(userId, scope),
      is_transfer: false,
      ...(transferCats.length ? { NOT: { category: { in: transferCats } } } : {}),
      ...(sinceIso ? { bu_date: { gte: sinceIso } } : {}),
    },
    select: { id: true, bu_date: true, amount: true, direction: true, counterparty: true, creditor_id: true, category: true, account_id: true },
    orderBy: { bu_date: 'asc' },
  });
}

/** Neuestes Buchungsdatum = „heute“ aus Sicht der Daten (Importe hinken hinterher). */
export async function latestDataDate(userId: string, scope?: Scope): Promise<string | null> {
  const t = await prisma.transaction.findFirst({ where: { account: scope ? accountWhere(userId, scope) : { userId } }, orderBy: { bu_date: 'desc' }, select: { bu_date: true } });
  return t?.bu_date ?? null;
}

// ── Wiederkehrende Zahlungen ────────────────────────────────────────

export interface RecurringPayment {
  key: string;
  counterparty: string;
  direction: 'debit' | 'credit';
  category: string | null;
  rhythm: 'wöchentlich' | 'monatlich' | 'vierteljährlich' | 'halbjährlich' | 'jährlich';
  interval_days: number;
  amount: number;          // letzter Betrag
  monthly_cost: number;    // auf den Monat umgerechnet
  count: number;
  first_date: string;
  last_date: string;
  next_date: string;
  active: boolean;
  price_change: { from: number; to: number; since: string } | null;
}

const RHYTHMS: { name: RecurringPayment['rhythm']; min: number; max: number }[] = [
  { name: 'wöchentlich', min: 6, max: 8 },
  { name: 'monatlich', min: 26, max: 35 },
  { name: 'vierteljährlich', min: 84, max: 97 },
  { name: 'halbjährlich', min: 170, max: 195 },
  { name: 'jährlich', min: 345, max: 385 },
];

const RHYTHM_MONTHS: Partial<Record<RecurringPayment['rhythm'], number>> = { 'monatlich': 1, 'vierteljährlich': 3, 'halbjährlich': 6, 'jährlich': 12 };

/** Nächste Fälligkeit: Kalendermonate für Monatsrhythmen (gleicher Tag), sonst Tage. */
function nextDue(last: string, rhythm: RecurringPayment['rhythm'], intervalDays: number): string {
  const months = RHYTHM_MONTHS[rhythm];
  if (!months) return iso(Date.parse(last) + Math.round(intervalDays) * DAY);
  const [y, m, d] = last.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return iso(Date.UTC(y, m - 1 + months, Math.min(d, lastDay)));
}

export async function findRecurring(userId: string, scope?: Scope): Promise<RecurringPayment[]> {
  const latest = await latestDataDate(userId, scope);
  if (!latest) return [];
  const since = iso(Date.parse(latest) - 800 * DAY);
  const txs = (await analysisTransactions(userId, since, scope)).filter(t => t.bu_date && t.amount);

  const groups = new Map<string, Tx[]>();
  for (const t of txs) {
    const who = t.creditor_id ? `cred:${t.creditor_id.toUpperCase()}` : `cp:${(t.counterparty || '').toLowerCase().replace(/\s+/g, ' ').trim()}`;
    if (who === 'cp:') continue;
    const key = `${who}|${t.direction}`;
    const list = groups.get(key) || [];
    list.push(t);
    groups.set(key, list);
  }

  const latestTs = Date.parse(latest);
  const out: RecurringPayment[] = [];
  for (const [key, list] of groups) {
    if (list.length < 2) continue;
    // Viele Buchungen am selben Tag sprechen für Einkäufe, nicht für einen Vertrag
    const days = [...new Set(list.map(t => t.bu_date!))].sort();
    if (days.length < list.length * 0.8) continue;
    const ts = days.map(d => Date.parse(d));
    const gaps = ts.slice(1).map((t, i) => (t - ts[i]) / DAY);
    const med = median(gaps);
    const rhythm = RHYTHMS.find(r => med >= r.min && med <= r.max);
    if (!rhythm) continue;
    const regular = gaps.filter(g => Math.abs(g - med) <= Math.max(4, med * 0.25)).length / gaps.length;
    if (regular < 0.7) continue;
    if (list.length < 3 && rhythm.name !== 'jährlich' && rhythm.name !== 'halbjährlich') continue;

    const amounts = list.map(t => t.amount!);
    const medAmount = median(amounts);
    const spread = median(amounts.map(a => Math.abs(a - medAmount))) / (medAmount || 1);
    if (spread > 0.25) continue; // stark schwankend → kein Vertrag

    // Preisänderung: letzter Betrag weicht vom vorherigen Betrag ab
    const last = list[list.length - 1];
    let price_change: RecurringPayment['price_change'] = null;
    for (let i = list.length - 2; i >= 0; i--) {
      if (Math.abs(list[i].amount! - last.amount!) > 0.009) {
        const sinceTx = list.slice(i + 1).find(t => Math.abs(t.amount! - last.amount!) <= 0.009)!;
        if (Math.abs(list[i].amount! - last.amount!) / list[i].amount! >= 0.02) {
          price_change = { from: list[i].amount!, to: last.amount!, since: sinceTx.bu_date! };
        }
        break;
      }
    }

    const cats = new Map<string, number>();
    for (const t of list) if (t.category) cats.set(t.category, (cats.get(t.category) || 0) + 1);
    const category = [...cats.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    const lastTs = ts[ts.length - 1];

    out.push({
      key,
      counterparty: last.counterparty || '—',
      direction: (last.direction as 'debit' | 'credit') || 'debit',
      category,
      rhythm: rhythm.name,
      interval_days: Math.round(med),
      amount: round2(last.amount!),
      monthly_cost: round2(last.amount! * (30.44 / med)),
      count: list.length,
      first_date: days[0],
      last_date: days[days.length - 1],
      next_date: nextDue(days[days.length - 1], rhythm.name, med),
      active: latestTs - lastTs <= (med * 1.6 + 5) * DAY,
      price_change,
    });
  }
  return out.sort((a, b) => Number(b.active) - Number(a.active) || b.monthly_cost - a.monthly_cost);
}

// ── Auffälligkeiten ─────────────────────────────────────────────────

export interface Anomaly {
  kind: 'unusual_amount' | 'category_spike' | 'new_recurring' | 'price_change';
  title: string;
  detail: string;
  amount: number;
  date?: string;
  link: Record<string, string>;
}

export async function findAnomalies(userId: string, scope?: Scope, recurring?: RecurringPayment[]): Promise<Anomaly[]> {
  const latest = await latestDataDate(userId, scope);
  if (!latest) return [];
  const latestTs = Date.parse(latest);
  const txs = await analysisTransactions(userId, iso(latestTs - 400 * DAY), scope);
  const recentCutoff = latestTs - 45 * DAY;
  const out: Anomaly[] = [];

  // 1. Ungewöhnlich hohe Beträge bei bekannten Empfängern
  const history = new Map<string, number[]>();
  for (const t of txs) {
    if (t.direction !== 'debit' || !t.counterparty || !t.bu_date || Date.parse(t.bu_date) >= recentCutoff) continue;
    const k = t.counterparty.toLowerCase();
    history.set(k, [...(history.get(k) || []), t.amount || 0]);
  }
  // Je Empfänger nur der größte Ausreißer; Händler mit ohnehin stark schwankenden
  // Beträgen (Supermarkt, Kiosk) nur, wenn der Betrag auch über ihren bisherigen Spitzen liegt.
  const unusual = new Map<string, { t: Tx; m: number; n: number }>();
  for (const t of txs) {
    if (t.direction !== 'debit' || !t.bu_date || Date.parse(t.bu_date) < recentCutoff) continue;
    const k = (t.counterparty || '').toLowerCase();
    const h = history.get(k);
    if (!h || h.length < 3) continue;
    const m = median(h);
    const p90 = [...h].sort((a, b) => a - b)[Math.floor(h.length * 0.9)];
    const amt = t.amount || 0;
    if (amt > m * 1.8 && amt - m > 25 && amt > p90 * 1.25) {
      const prev = unusual.get(k);
      if (!prev || amt > (prev.t.amount || 0)) unusual.set(k, { t, m, n: (prev?.n ?? 0) + 1 });
      else prev.n++;
    }
  }
  for (const { t, m, n } of unusual.values()) {
    out.push({
      kind: 'unusual_amount',
      title: `${t.counterparty}: ${deNum(t.amount!)} € statt üblich ${deNum(m)} €`,
      detail: n > 1
        ? `${n}× deutlich mehr als sonst in den letzten Wochen, zuletzt am ${deDate(t.bu_date!)}.`
        : `Am ${deDate(t.bu_date!)} deutlich mehr als sonst bei diesem Empfänger.`,
      amount: round2((t.amount || 0) - m),
      date: t.bu_date!,
      link: { counterparty: t.counterparty! },
    });
  }

  // 2. Kategorien im laufenden Monat deutlich über dem Schnitt der Vormonate
  const curMonth = latest.slice(0, 7);
  const [cy, cm] = curMonth.split('-').map(Number);
  const prevMonths = Array.from({ length: 6 }, (_, i) => new Date(Date.UTC(cy, cm - 2 - i, 1)).toISOString().slice(0, 7));
  const byCatMonth = new Map<string, Map<string, number>>();
  for (const t of txs) {
    if (t.direction !== 'debit' || !t.category || !t.bu_date) continue;
    const mk = t.bu_date.slice(0, 7);
    const mm = byCatMonth.get(t.category) || new Map<string, number>();
    mm.set(mk, (mm.get(mk) || 0) + (t.amount || 0));
    byCatMonth.set(t.category, mm);
  }
  for (const [cat, mm] of byCatMonth) {
    const cur = mm.get(curMonth) || 0;
    const avg = prevMonths.reduce((s, mk) => s + (mm.get(mk) || 0), 0) / prevMonths.length;
    if (avg > 0 && cur > avg * 1.4 && cur - avg > 50) {
      out.push({
        kind: 'category_spike',
        title: `${cat}: ${deNum(cur)} € in diesem Monat`,
        detail: `${Math.round(((cur - avg) / avg) * 100)} % über dem Schnitt der letzten 6 Monate (${deNum(avg)} €).`,
        amount: round2(cur - avg),
        link: { category: cat, year: String(cy), month: String(cm) },
      });
    }
  }

  // 3. Neue Verträge und Preiserhöhungen
  for (const r of recurring ?? await findRecurring(userId, scope)) {
    if (!r.active || r.direction !== 'debit') continue;
    if (Date.parse(r.first_date) >= latestTs - 100 * DAY) {
      out.push({
        kind: 'new_recurring',
        title: `Neue wiederkehrende Zahlung: ${r.counterparty}`,
        detail: `${deNum(r.amount)} € ${r.rhythm}, seit ${deDate(r.first_date)}.`,
        amount: r.monthly_cost,
        link: { counterparty: r.counterparty },
      });
    }
    if (r.price_change && r.price_change.to > r.price_change.from && Date.parse(r.price_change.since) >= latestTs - 120 * DAY) {
      out.push({
        kind: 'price_change',
        title: `${r.counterparty} ist teurer geworden`,
        detail: `${deNum(r.price_change.from)} € → ${deNum(r.price_change.to)} € (${r.rhythm}) seit ${deDate(r.price_change.since)}.`,
        amount: round2((r.price_change.to - r.price_change.from) * (30.44 / r.interval_days) * 12),
        link: { counterparty: r.counterparty },
      });
    }
  }

  return out.sort((a, b) => b.amount - a.amount).slice(0, 12);
}

// ── Monatsübersicht mit Budgets ─────────────────────────────────────

export async function monthOverview(userId: string, month?: string, scope?: Scope) {
  const latest = await latestDataDate(userId, scope);
  const cur = month || latest?.slice(0, 7) || new Date().toISOString().slice(0, 7);
  const [y, m] = cur.split('-').map(Number);
  const start = new Date(Date.UTC(y, m - 7, 1)).toISOString().slice(0, 10);
  const txs = await analysisTransactions(userId, start, scope);
  const prev = Array.from({ length: 6 }, (_, i) => new Date(Date.UTC(y, m - 2 - i, 1)).toISOString().slice(0, 7));

  const catCur = new Map<string, number>();
  const catPrev = new Map<string, number>();
  let income = 0, expenses = 0;
  for (const t of txs) {
    if (!t.bu_date) continue;
    const mk = t.bu_date.slice(0, 7);
    const amt = t.amount || 0;
    const cat = t.category || 'Sonstiges';
    if (mk === cur) {
      if (t.direction === 'credit') income += amt; else { expenses += amt; catCur.set(cat, (catCur.get(cat) || 0) + amt); }
    } else if (prev.includes(mk) && t.direction === 'debit') {
      catPrev.set(cat, (catPrev.get(cat) || 0) + amt);
    }
  }
  const monthsWithData = new Set(txs.filter(t => t.bu_date && prev.includes(t.bu_date.slice(0, 7))).map(t => t.bu_date!.slice(0, 7))).size || 1;

  // Monatsfortschritt für die Hochrechnung, gemessen am letzten Buchungstag
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const isCurrent = latest?.slice(0, 7) === cur;
  const elapsed = isCurrent ? Math.max(1, +latest!.slice(8, 10)) : daysInMonth;
  const progress = elapsed / daysInMonth;

  const budgets = await prisma.budget.findMany({ where: { userId } });
  const categories = [...new Set([...catCur.keys(), ...catPrev.keys(), ...budgets.map(b => b.category)])].map(cat => {
    const spent = round2(catCur.get(cat) || 0);
    const avg = round2((catPrev.get(cat) || 0) / monthsWithData);
    const budget = budgets.find(b => b.category === cat)?.amount ?? null;
    const projected = isCurrent && progress < 1 ? round2(spent / progress) : spent;
    return { category: cat, spent, avg, delta: round2(spent - avg), budget, projected };
  }).sort((a, b) => b.spent - a.spent);

  return {
    month: cur,
    latest_date: latest,
    is_current: isCurrent,
    progress: round2(progress),
    income: round2(income),
    expenses: round2(expenses),
    categories,
  };
}

// ── Saldoverlauf je Monat (aus balance_after) ───────────────────────

export async function balanceHistory(userId: string, scope?: Scope) {
  const rows = await prisma.transaction.findMany({
    where: { account: scope?.accountIds?.length ? accountWhere(userId, scope) : { userId, is_active: true }, balance_after: { not: null }, bu_date: { not: null } },
    select: { account_id: true, bu_date: true, balance_after: true, id: true, account: { select: { name: true } } },
    orderBy: [{ bu_date: 'asc' }, { id: 'asc' }],
  });
  const names = new Map<number, string>();
  // letzter Saldo je Konto und Monat
  const months = new Map<string, Map<number, number>>();
  for (const r of rows) {
    names.set(r.account_id!, r.account?.name || `Konto ${r.account_id}`);
    const mk = r.bu_date!.slice(0, 7);
    const mm = months.get(mk) || new Map<number, number>();
    mm.set(r.account_id!, r.balance_after!);
    months.set(mk, mm);
  }
  const last = new Map<number, number>();
  const series = [...months.keys()].sort().map(month => {
    for (const [id, b] of months.get(month)!) last.set(id, b);
    const per: Record<string, number> = {};
    let total = 0;
    for (const [id, b] of last) { per[names.get(id)!] = round2(b); total += b; }
    return { month, total: round2(total), accounts: per };
  });
  return { accounts: [...names.values()], series };
}
