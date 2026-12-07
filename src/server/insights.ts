import { prisma } from './prisma.js';
import { NON_EVERYDAY_TYPES, virtualBalancesByMonth, zoneFlowsByMonth } from './flows.js';
import type { Scope } from './sqlHelpers.js';
import { monthEnd, round2 } from './util.js';

const DAY = 24 * 60 * 60 * 1000;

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
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const deDate = (d: string) => d.split('-').reverse().join('.');
const deNum = (n: number) => n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function accountWhere(userId: string, scope?: Scope) {
  if (scope?.accountIds?.length) return { userId, id: { in: scope.accountIds } };
  // Standard: nur Alltagskonten; Rücklage, Anlage und Vermietung sind eigene Zonen (siehe flows.ts)
  return { userId, is_active: true, ...(scope?.includeSavings ? {} : { account_type: { notIn: NON_EVERYDAY_TYPES } }) };
}

/** Buchungen für Auswertungen: aktive Alltagskonten (bzw. Filter), keine Umbuchungen. */
async function analysisTransactions(userId: string, sinceIso?: string, scope?: Scope): Promise<Tx[]> {
  return prisma.transaction.findMany({
    where: {
      account: accountWhere(userId, scope),
      is_transfer: false,
      ...(sinceIso ? { bu_date: { gte: sinceIso } } : {}),
    },
    select: { id: true, bu_date: true, amount: true, direction: true, counterparty: true, creditor_id: true, category: true, account_id: true },
    orderBy: { bu_date: 'asc' },
  });
}

/** Neuestes Buchungsdatum = „heute“ aus Sicht der Daten (Importe hinken hinterher). */
export async function latestDataDate(userId: string, scope?: Scope): Promise<string | null> {
  // Im selben Kontenkreis wie die Auswertungen (ohne Angabe: Alltagskonten), sonst bestimmt ein Sparkonto den „aktuellen Monat“
  const t = await prisma.transaction.findFirst({ where: { account: accountWhere(userId, scope), bu_date: { not: null } }, orderBy: { bu_date: 'desc' }, select: { bu_date: true } });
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

/** Gruppierungsschlüssel für wiederkehrende Zahlungen: Gläubiger-ID oder Empfängername, plus Richtung. */
function recurringKey(t: Pick<Tx, 'creditor_id' | 'counterparty' | 'direction'>): string | null {
  const who = t.creditor_id ? `cred:${t.creditor_id.toUpperCase()}` : `cp:${(t.counterparty || '').toLowerCase().replace(/\s+/g, ' ').trim()}`;
  return who === 'cp:' ? null : `${who}|${t.direction}`;
}

/** Monatskosten aus dem erkannten Rhythmus (nicht aus dem Median der Abstände). */
function perMonth(amount: number, rhythm: RecurringPayment['rhythm']): number {
  return rhythm === 'wöchentlich' ? (amount * 52) / 12 : amount / (RHYTHM_MONTHS[rhythm] ?? 1);
}

export async function findRecurring(userId: string, scope?: Scope): Promise<RecurringPayment[]> {
  const latest = await latestDataDate(userId, scope);
  if (!latest) return [];
  const since = iso(Date.parse(latest) - 800 * DAY);
  const txs = (await analysisTransactions(userId, since, scope)).filter(t => t.bu_date && t.amount);

  const groups = new Map<string, Tx[]>();
  for (const t of txs) {
    const key = recurringKey(t);
    if (!key) continue;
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
        const newer = list.slice(i + 1);
        const sinceTx = newer.find(t => Math.abs(t.amount! - last.amount!) <= 0.009)!;
        // Erst ab der zweiten Zahlung zum neuen Preis, sonst ist es eher eine Einmalgebühr
        const confirmed = newer.filter(t => Math.abs(t.amount! - last.amount!) <= 0.009).length >= 2;
        if (confirmed && Math.abs(list[i].amount! - last.amount!) / list[i].amount! >= 0.02) {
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
      monthly_cost: round2(perMonth(last.amount!, rhythm.name)),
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
  /** Auswirkung in Euro aufs Jahr gerechnet (Einmalbeträge einfach) */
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
  // Schnitt nur über Monate, in denen überhaupt Daten vorliegen; mit weniger als 3 Monaten keine Aussage
  const monthsWithData = prevMonths.filter(mk => txs.some(t => t.bu_date?.startsWith(mk)));
  for (const [cat, mm] of monthsWithData.length >= 3 ? byCatMonth : new Map<string, Map<string, number>>()) {
    const cur = mm.get(curMonth) || 0;
    const avg = monthsWithData.reduce((s, mk) => s + (mm.get(mk) || 0), 0) / monthsWithData.length;
    if (avg > 0 && cur > avg * 1.4 && cur - avg > 50) {
      out.push({
        kind: 'category_spike',
        title: `${cat}: ${deNum(cur)} € in diesem Monat`,
        detail: `${Math.round(((cur - avg) / avg) * 100)} % über dem Schnitt der letzten ${monthsWithData.length} Monate (${deNum(avg)} €).`,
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
        amount: round2(r.monthly_cost * 12),
        link: { counterparty: r.counterparty },
      });
    }
    if (r.price_change && r.price_change.to > r.price_change.from && Date.parse(r.price_change.since) >= latestTs - 120 * DAY) {
      out.push({
        kind: 'price_change',
        title: `${r.counterparty} ist teurer geworden`,
        detail: `${deNum(r.price_change.from)} € → ${deNum(r.price_change.to)} € (${r.rhythm}) seit ${deDate(r.price_change.since)}.`,
        amount: round2(perMonth(r.price_change.to - r.price_change.from, r.rhythm) * 12),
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
  const end = monthEnd(cur);
  const txs = (await analysisTransactions(userId, start, scope)).filter(t => t.bu_date && t.bu_date <= end);
  const prev = Array.from({ length: 6 }, (_, i) => new Date(Date.UTC(y, m - 2 - i, 1)).toISOString().slice(0, 7));

  // Gutschriften in Ausgabenkategorien (Erstattungen, Rücklastschriften) mindern die Ausgaben,
  // statt als Einnahme zu zählen. Ausgabenkategorie = mehr Lastschriften als Gutschriften im Zeitraum.
  const debitSum = new Map<string, number>();
  const creditSum = new Map<string, number>();
  for (const t of txs) {
    const cat = t.category || 'Sonstiges';
    const target = t.direction === 'credit' ? creditSum : debitSum;
    target.set(cat, (target.get(cat) || 0) + (t.amount || 0));
  }
  const isExpenseCat = (cat: string) => (debitSum.get(cat) || 0) > 0 && (debitSum.get(cat) || 0) >= (creditSum.get(cat) || 0);

  const isCurrent = latest?.slice(0, 7) === cur;
  const recurring = isCurrent ? (await findRecurring(userId, scope)).filter(r => r.active && r.direction === 'debit') : [];
  const recurringKeys = new Set(recurring.map(r => r.key));

  const catCur = new Map<string, number>();
  const fixedCur = new Map<string, number>();
  const catPrev = new Map<string, number>();
  // Ausgaben je Tag (Index 0 = der 1.) für den Verlauf: der Monat selbst und jeder Vormonat
  const dailyCur = new Array<number>(31).fill(0);
  const dailyPrev = new Map<string, number[]>();
  let income = 0;
  for (const t of txs) {
    const mk = t.bu_date!.slice(0, 7);
    const dayIdx = +t.bu_date!.slice(8, 10) - 1;
    const amt = t.amount || 0;
    const cat = t.category || 'Sonstiges';
    const signed = t.direction === 'credit' ? -amt : amt;
    if (mk === cur) {
      // Einnahmekategorie: Gutschriften sind Einnahmen, Lastschriften (Rückzahlung, Korrektur) mindern sie –
      // spiegelbildlich zu Erstattungen in Ausgabenkategorien. Sonst verschwände der Betrag ganz.
      if (!isExpenseCat(cat)) { income += -signed; continue; }
      catCur.set(cat, (catCur.get(cat) || 0) + signed);
      dailyCur[dayIdx] += signed;
      const key = recurringKey(t);
      if (t.direction === 'debit' && key && recurringKeys.has(key)) fixedCur.set(cat, (fixedCur.get(cat) || 0) + amt);
    } else if (prev.includes(mk) && isExpenseCat(cat)) {
      catPrev.set(cat, (catPrev.get(cat) || 0) + signed);
      let days = dailyPrev.get(mk);
      if (!days) dailyPrev.set(mk, days = new Array<number>(31).fill(0));
      days[dayIdx] += signed;
    }
  }
  const monthsWithData = new Set(txs.filter(t => prev.includes(t.bu_date!.slice(0, 7))).map(t => t.bu_date!.slice(0, 7))).size || 1;

  // Monatsfortschritt für die Hochrechnung, gemessen am letzten Buchungstag
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const elapsed = isCurrent ? Math.max(1, +latest!.slice(8, 10)) : daysInMonth;
  const progress = elapsed / daysInMonth;

  // Bis Monatsende noch fällige Fixkosten je Kategorie
  const dueRest = new Map<string, number>();
  for (const r of recurring) {
    if (r.next_date.slice(0, 7) !== cur || r.next_date <= latest!) continue;
    const cat = r.category || 'Sonstiges';
    let times = 1;
    if (r.rhythm === 'wöchentlich' && r.interval_days > 0) {
      const monthEnd = Date.parse(end);
      for (let d = Date.parse(r.next_date) + r.interval_days * 86400000; d <= monthEnd; d += r.interval_days * 86400000) times++;
    }
    dueRest.set(cat, (dueRest.get(cat) || 0) + r.amount * times);
  }

  const budgets = await prisma.budget.findMany({ where: { userId } });
  const categories = [...new Set([...catCur.keys(), ...catPrev.keys(), ...budgets.map(b => b.category)])]
    .filter(cat => isExpenseCat(cat) || budgets.some(b => b.category === cat))
    .map(cat => {
      const spent = round2(Math.max(0, catCur.get(cat) || 0));
      const avg = round2(Math.max(0, catPrev.get(cat) || 0) / monthsWithData);
      const budget = budgets.find(b => b.category === cat)?.amount ?? null;
      // Fixkosten fallen einmal an (gebucht oder noch fällig); nur der variable Teil wird hochgerechnet
      const fixed = Math.min(spent, fixedCur.get(cat) || 0);
      const projected = isCurrent && progress < 1
        ? round2(spent + (dueRest.get(cat) || 0) + (spent - fixed) * (1 / progress - 1))
        : spent;
      return { category: cat, spent, avg, delta: round2(spent - avg), budget, projected };
    })
    .sort((a, b) => b.spent - a.spent);

  // Verlauf: Ausgaben aufgelaufen je Tag. Der laufende Monat endet am letzten Buchungstag; „üblich“ ist der
  // Schnitt der Vormonate mit Ausgaben am selben Tag. Ein kürzerer Vormonat bleibt ab seinem Ende auf dem Endstand;
  // am letzten Tag eines kürzeren Monats (Februar) zählt der Endstand der Vormonate, sonst fehlte dort, was
  // bei ihnen am 29. bis 31. abging.
  const cumulate = (days: number[], until: number) => {
    let sum = 0;
    return Array.from({ length: until }, (_, i) => round2(sum += days[i] || 0));
  };
  const prevCurves = [...dailyPrev.values()].map(days => cumulate(days, 31));
  const pace = {
    days: daysInMonth,
    elapsed,
    current: cumulate(dailyCur, elapsed),
    typical: prevCurves.length
      ? Array.from({ length: daysInMonth }, (_, i) => {
        const day = i === daysInMonth - 1 ? 30 : i;
        return round2(prevCurves.reduce((s, c) => s + c[day], 0) / prevCurves.length);
      })
      : null,
    months: prevCurves.length,
    // Summe der Hochrechnungen je Kategorie; nur im laufenden Monat
    projected: isCurrent && progress < 1 ? round2(categories.reduce((s, c) => s + c.projected, 0)) : null,
  };

  return {
    month: cur,
    latest_date: latest,
    is_current: isCurrent,
    progress: round2(progress),
    pace,
    income: round2(income),
    // Summe aus den ungekürzten Nettowerten: Eine Kategorie mit mehr Erstattung als Ausgabe steht einzeln
    // bei 0, mindert aber die Gesamtausgaben (sonst passte Einnahmen − Ausgaben nicht zum Konto)
    expenses: round2([...catCur.entries()].filter(([cat]) => isExpenseCat(cat)).reduce((sum, [, v]) => sum + v, 0)),
    categories,
  };
}

// ── Saldoverlauf je Monat (aus balance_after) ───────────────────────

export async function balanceHistory(userId: string, scope?: Scope) {
  const rows = await prisma.transaction.findMany({
    where: { account: scope?.accountIds?.length ? accountWhere(userId, scope) : { userId, is_active: true }, balance_after: { not: null }, bu_date: { not: null } },
    select: { account_id: true, bu_date: true, balance_after: true, amount: true, direction: true, id: true, account: { select: { name: true } } },
    orderBy: [{ bu_date: 'asc' }, { id: 'asc' }],
  });
  const names = new Map<number, string>();
  // Je Konto und Tag den Endsaldo bestimmen: das Ende der Saldokette, unabhängig von der Importreihenfolge
  const byDay = new Map<string, typeof rows>();
  for (const r of rows) {
    names.set(r.account_id!, r.account?.name || `Konto ${r.account_id}`);
    const k = `${r.account_id}|${r.bu_date}`;
    byDay.set(k, [...(byDay.get(k) || []), r]);
  }
  const months = new Map<string, Map<number, number>>();
  for (const dayRows of byDay.values()) {
    const starts = new Set(dayRows.map(r => Math.round((r.balance_after! - (r.direction === 'credit' ? 1 : -1) * (r.amount || 0)) * 100)));
    const endRow = dayRows.length === 1 ? dayRows[0] : (dayRows.find(r => !starts.has(Math.round(r.balance_after! * 100))) ?? dayRows[dayRows.length - 1]);
    const mk = endRow.bu_date!.slice(0, 7);
    const mm = months.get(mk) || new Map<number, number>();
    mm.set(endRow.account_id!, endRow.balance_after!); // Tage kommen sortiert, der spätere gewinnt
    months.set(mk, mm);
  }
  // Konten ohne Auszüge: Stand aus Stichtagswert und Flüssen
  for (const v of await virtualBalancesByMonth(userId, scope?.accountIds)) {
    names.set(v.id, v.name);
    for (const [mk, balance] of v.months) {
      const mm = months.get(mk) || new Map<number, number>();
      mm.set(v.id, balance);
      months.set(mk, mm);
    }
  }
  // Gleichnamige Konten unterscheidbar machen, sonst überschreibt eines das andere
  const seen = new Map<string, number>();
  for (const n of names.values()) seen.set(n, (seen.get(n) || 0) + 1);
  for (const [id, n] of names) if (seen.get(n)! > 1) names.set(id, `${n} (#${id})`);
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
// ── Kategorie-Verlauf und Sparquote je Monat ────────────────────────

/**
 * Netto-Ausgaben je Kategorie und Monat (Erstattungen abgezogen) sowie Einnahmen,
 * Ausgaben, Sparen (Netto-Zuflüsse auf Spar- und Anlagekonten), Zuschuss zur
 * Vermietung und Sparquote je Monat. Endet beim Monat der neuesten Buchung.
 */
export async function categoryTrend(userId: string, monthCount = 12, scope?: Scope, until?: string) {
  // Nie über die neueste Buchung hinaus („ganzes Jahr“ im laufenden Jahr endet beim aktuellen Monat)
  const newest = (await latestDataDate(userId, scope))?.slice(0, 7);
  const latest = until && newest && until > newest ? newest : until || newest;
  if (!latest) return { months: [], rows: [], totals: [] };
  const [y, m] = latest.split('-').map(Number);
  const months = Array.from({ length: monthCount }, (_, i) => new Date(Date.UTC(y, m - monthCount + i, 1)).toISOString().slice(0, 7));
  const end = monthEnd(latest.slice(0, 7));
  const txs = (await analysisTransactions(userId, `${months[0]}-01`, scope)).filter(t => t.bu_date && t.bu_date <= end);

  const debitSum = new Map<string, number>();
  const creditSum = new Map<string, number>();
  for (const t of txs) {
    const cat = t.category || 'Sonstiges';
    const target = t.direction === 'credit' ? creditSum : debitSum;
    target.set(cat, (target.get(cat) || 0) + (t.amount || 0));
  }
  const isExpenseCat = (cat: string) => (debitSum.get(cat) || 0) > 0 && (debitSum.get(cat) || 0) >= (creditSum.get(cat) || 0);

  const idx = new Map(months.map((mk, i) => [mk, i]));
  const perCat = new Map<string, number[]>();
  const income = months.map(() => 0);
  const savings = months.map(() => 0);
  for (const t of txs) {
    const i = idx.get(t.bu_date!.slice(0, 7));
    if (i === undefined) continue;
    const cat = t.category || 'Sonstiges';
    const amt = t.amount || 0;
    const signed = t.direction === 'credit' ? -amt : amt;
    // Einnahmekategorie: Lastschriften mindern die Einnahmen (wie in der Monatsübersicht)
    if (!isExpenseCat(cat)) { income[i] -= signed; continue; }
    const row = perCat.get(cat) || months.map(() => 0);
    row[i] += signed;
    perCat.set(cat, row);
  }

  const rows = [...perCat.entries()].map(([category, vals]) => {
    const values = vals.map(v => round2(Math.max(0, v)));
    const prev = values.slice(0, -1).filter((_, i) => txs.some(t => t.bu_date!.startsWith(months[i])));
    const avg = prev.length ? round2(prev.reduce((a, b) => a + b, 0) / prev.length) : 0;
    const last = values[values.length - 1];
    return { category, values, total: round2(values.reduce((a, b) => a + b, 0)), avg, last, delta_pct: avg > 0 ? Math.round(((last - avg) / avg) * 100) : null };
  }).filter(r => r.total > 0).sort((a, b) => b.total - a.total);

  // Flüsse auf eigene Spar-, Anlage- und Mietkonten gelten kontenübergreifend: nur ohne Kontofilter.
  // Mit Sparkonten in der Auswertung stehen deren Buchungen schon in Einnahmen und Ausgaben.
  const zoneFlows = scope?.accountIds?.length || scope?.includeSavings ? new Map<string, { saved: number; rental: number }>() : await zoneFlowsByMonth(userId);

  const totals = months.map((month, i) => {
    // ungekürzt: Monate mit mehr Erstattung als Ausgabe in einer Kategorie mindern die Summe
    const expenses = [...perCat.values()].reduce((s, vals) => s + vals[i], 0);
    const flow = zoneFlows.get(month) || { saved: 0, rental: 0 };
    // Netto: Entnahmen vom Sparkonto mindern das Gesparte (auch unter null)
    const saved = savings[i] + flow.saved;
    const surplus = income[i] - expenses - saved - flow.rental;
    return {
      month,
      income: round2(income[i]),
      expenses: round2(expenses),
      savings: round2(saved),
      rental: round2(flow.rental),
      surplus: round2(surplus),
      // Sparquote: was weder konsumiert noch in die Vermietung gesteckt wurde, bezogen auf die Einnahmen
      savings_rate: income[i] > 0 ? Math.round(((income[i] - expenses - flow.rental) / income[i]) * 100) : null,
    };
  });
  return { months, rows, totals };
}
