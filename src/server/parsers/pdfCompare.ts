/**
 * Vergleich von Auszugs-Ergebnissen (Skript vs. KI-Modelle) und Saldo-Probe.
 * Zwei Ergebnisse gelten als gleich, wenn sie dieselben Buchungen (Datum + Betrag in Cent, als Multimenge)
 * und dieselben Anfangs-/Endsalden haben. Texte (Empfänger, Zweck) werden nur als Hinweis verglichen,
 * weil Modelle sie unterschiedlich zusammenfassen.
 */
import type { ScriptResult } from './pdfScript.js';

export interface NormTx {
  date: string;
  cents: number;
  counterparty: string;
}

export interface Normalized {
  opening: number | null;
  closing: number | null;
  txs: NormTx[];
}

export function normalize(r: ScriptResult): Normalized {
  const c = (v: number | null | undefined) => (v === null || v === undefined ? null : Math.round(v * 100));
  return {
    opening: c(r.opening_balance),
    closing: c(r.closing_balance),
    txs: r.transactions
      .map(t => ({ date: t.date, cents: Math.round(t.amount * 100), counterparty: (t.counterparty || '').trim() }))
      .sort((a, b) => a.date.localeCompare(b.date) || a.cents - b.cents),
  };
}

export interface SaldoCheck {
  ok: boolean;
  /** false, wenn Anfangs- oder Endsaldo fehlt (dann ist keine Probe möglich) */
  checked: boolean;
  diff_cents?: number;
  message?: string;
}

export function saldoCheck(r: ScriptResult): SaldoCheck {
  const n = normalize(r);
  if (n.opening === null || n.closing === null) return { ok: false, checked: false, message: 'Anfangs- oder Endsaldo nicht erkannt' };
  const sum = n.txs.reduce((s, t) => s + t.cents, 0);
  const diff = n.opening + sum - n.closing;
  if (diff === 0) return { ok: true, checked: true, diff_cents: 0 };
  return {
    ok: false, checked: true, diff_cents: diff,
    message: `Saldo-Probe: ${eur(n.opening)} + Buchungen ${eur(sum)} = ${eur(n.opening + sum)}, Endsaldo laut Auszug ${eur(n.closing)} (Differenz ${eur(diff)})`,
  };
}

export interface Diff {
  equal: boolean;
  /** kurze deutsche Zusammenfassung für UI und Reparatur-Prompt */
  summary: string;
  only_a: NormTx[];
  only_b: NormTx[];
  /** gleicher Betrag, Datum weicht um wenige Tage ab (zählt als Unterschied) */
  date_shifts: { a: NormTx; b: NormTx }[];
  balances_differ: boolean;
  /** Empfänger-Abweichungen bei sonst gleicher Buchung (nur Hinweis) */
  text_hints: number;
}

const DAY = 86_400_000;

export function compare(a: ScriptResult, b: ScriptResult, labelA = 'A', labelB = 'B'): Diff {
  const na = normalize(a), nb = normalize(b);
  const restB = [...nb.txs];
  const onlyA: NormTx[] = [];
  let textHints = 0;
  for (const t of na.txs) {
    const i = restB.findIndex(x => x.date === t.date && x.cents === t.cents);
    if (i >= 0) {
      if (!similarText(t.counterparty, restB[i].counterparty)) textHints++;
      restB.splice(i, 1);
    } else onlyA.push(t);
  }
  // Gleicher Betrag mit leicht verschobenem Datum (Buchungs- vs. Wertstellungstag) separat ausweisen
  const shifts: { a: NormTx; b: NormTx }[] = [];
  for (let k = onlyA.length - 1; k >= 0; k--) {
    const t = onlyA[k];
    const i = restB.findIndex(x => x.cents === t.cents && Math.abs(Date.parse(x.date) - Date.parse(t.date)) <= 4 * DAY);
    if (i >= 0) { shifts.push({ a: t, b: restB[i] }); restB.splice(i, 1); onlyA.splice(k, 1); }
  }
  const balancesDiffer = na.opening !== nb.opening || na.closing !== nb.closing;
  const equal = onlyA.length === 0 && restB.length === 0 && shifts.length === 0 && !balancesDiffer;

  const parts: string[] = [];
  if (equal) parts.push(`${labelA} und ${labelB} stimmen überein (${na.txs.length} Buchungen)`);
  else {
    parts.push(`${labelA}: ${na.txs.length} Buchungen, ${labelB}: ${nb.txs.length} Buchungen`);
    if (balancesDiffer) parts.push(`Salden: ${labelA} ${eur(na.opening)} → ${eur(na.closing)}, ${labelB} ${eur(nb.opening)} → ${eur(nb.closing)}`);
    const fmt = (t: NormTx) => `${t.date} ${eur(t.cents)}${t.counterparty ? ` ${t.counterparty.slice(0, 40)}` : ''}`;
    if (onlyA.length) parts.push(`nur bei ${labelA}: ${onlyA.slice(0, 15).map(fmt).join('; ')}${onlyA.length > 15 ? ` … (+${onlyA.length - 15})` : ''}`);
    if (restB.length) parts.push(`nur bei ${labelB}: ${restB.slice(0, 15).map(fmt).join('; ')}${restB.length > 15 ? ` … (+${restB.length - 15})` : ''}`);
    if (shifts.length) parts.push(`anderes Datum: ${shifts.slice(0, 10).map(s => `${eur(s.a.cents)} ${s.a.date} vs. ${s.b.date}`).join('; ')}`);
  }
  return { equal, summary: parts.join('\n'), only_a: onlyA, only_b: restB, date_shifts: shifts, balances_differ: balancesDiffer, text_hints: textHints };
}

function similarText(a: string, b: string): boolean {
  const n = (s: string) => s.toLowerCase().replace(/[^a-z0-9äöüß]/g, '');
  const x = n(a), y = n(b);
  if (!x || !y) return true;
  return x.includes(y.slice(0, 8)) || y.includes(x.slice(0, 8));
}

function eur(cents: number | null): string {
  if (cents === null) return '–';
  return (cents / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
}

/**
 * Konsens mehrerer Ergebnisse: Gruppen identischer Ergebnisse bilden. Konsens gilt, wenn mindestens
 * `minAgree` Ergebnisse identisch sind UND deren Saldo-Probe aufgeht (sofern Salden vorhanden).
 */
export function consensus<T extends { label: string; result: ScriptResult }>(
  results: T[], minAgree = 2,
): { agreed: T[]; result: ScriptResult | null; groups: T[][] } {
  const groups: T[][] = [];
  for (const r of results) {
    const g = groups.find(g => compare(g[0].result, r.result).equal);
    if (g) g.push(r); else groups.push([r]);
  }
  groups.sort((a, b) => b.length - a.length);
  const best = groups[0];
  if (best && best.length >= minAgree) {
    const s = saldoCheck(best[0].result);
    if (s.ok || !s.checked) return { agreed: best, result: best[0].result, groups };
  }
  return { agreed: [], result: null, groups };
}
