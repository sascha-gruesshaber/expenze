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
