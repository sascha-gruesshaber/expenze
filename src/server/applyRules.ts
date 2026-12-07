import { prisma } from './prisma.js';
import { categorizeWithRulesDetailed, type DbCategoryRule } from './parsers/types.js';

const FALLBACK = 'Sonstiges';
const CHUNK = 500;

export interface ApplyRulesResult {
  /** Buchungen, die eine andere Kategorie bekommen (haben) */
  changed: number;
  /** Davon ohne passende Regel: wieder offen („Sonstiges“). Nur beim Neuaufbau */
  reopened: number;
  /** Kategorie stimmt schon, nur die Festschreibung durch einen KI-Vorschlag fällt weg. Nur beim Neuaufbau */
  unlocked: number;
  applied: boolean;
  rebuild: boolean;
  summary: { change: string; count: number }[];
}

/**
 * Regeln erneut anwenden. `dryRun` zeigt nur die Änderungen.
 *  - Standard: Nicht festgeschriebene Buchungen, auf die eine Regel passt, bekommen deren Kategorie.
 *  - `rebuild`: die automatische Zuordnung von vorn. Alles, was nicht der Nutzer selbst festgelegt hat (auch
 *    angenommene KI-Vorschläge), wird neu bewertet; passt keine Regel, ist die Buchung wieder offen
 *    („Sonstiges“) und kann neu vorgeschlagen werden.
 * Umbuchungen bekommen keine Kategorie.
 */
export async function applyRules(userId: string, opts: { dryRun?: boolean; rebuild?: boolean } = {}): Promise<ApplyRulesResult> {
  const dryRun = !!opts.dryRun;
  const rebuild = !!opts.rebuild;
  const rules = await prisma.categoryRule.findMany({ where: { userId } }) as unknown as DbCategoryRule[];
  const txs = await prisma.transaction.findMany({
    where: {
      account: { userId }, is_transfer: false,
      ...(rebuild ? { OR: [{ category_source: null }, { category_source: { not: 'user' } }] } : { category_locked: false }),
    },
    select: { id: true, counterparty: true, description: true, category: true, counterparty_iban: true, creditor_id: true, direction: true, category_locked: true, category_source: true },
  });
  const changes: { id: number; from: string | null; to: string; matched: boolean }[] = [];
  // Kategorie stimmt schon, nur die Festschreibung durch einen KI-Vorschlag fällt weg
  const unlocked: number[] = [];
  for (const t of txs) {
    const r = categorizeWithRulesDetailed(t.description || '', t.counterparty || '', rules, { counterparty_iban: t.counterparty_iban, creditor_id: t.creditor_id, direction: t.direction });
    if (r.matched && r.category !== t.category) changes.push({ id: t.id, from: t.category, to: r.category, matched: true });
    else if (rebuild && !r.matched && t.category !== FALLBACK) changes.push({ id: t.id, from: t.category, to: FALLBACK, matched: false });
    else if (rebuild && (t.category_locked || (t.category_source ?? null) !== (r.matched ? 'rule' : null))) unlocked.push(t.id);
  }
  if (!dryRun) {
    await prisma.$transaction(async tx => {
      const byCat = new Map<string, number[]>();
      for (const c of changes.filter(c => c.matched)) byCat.set(c.to, [...(byCat.get(c.to) || []), c.id]);
      for (const [category, ids] of byCat) {
        for (let i = 0; i < ids.length; i += CHUNK) await tx.transaction.updateMany({ where: { id: { in: ids.slice(i, i + CHUNK) } }, data: { category, category_source: 'rule', category_locked: false } });
      }
      const open = changes.filter(c => !c.matched).map(c => c.id);
      for (let i = 0; i < open.length; i += CHUNK) await tx.transaction.updateMany({ where: { id: { in: open.slice(i, i + CHUNK) } }, data: { category: FALLBACK, category_source: null, category_locked: false } });
      if (rebuild) {
        for (let i = 0; i < unlocked.length; i += CHUNK) {
          const ids = unlocked.slice(i, i + CHUNK);
          await tx.transaction.updateMany({ where: { id: { in: ids }, category: FALLBACK }, data: { category_source: null, category_locked: false } });
          await tx.transaction.updateMany({ where: { id: { in: ids }, category: { not: FALLBACK } }, data: { category_source: 'rule', category_locked: false } });
        }
        // Entscheidungen zu KI-Vorschlägen beziehen sich auf die alte Zuordnung
        await tx.categorySuggestion.deleteMany({ where: { userId } });
      }
    }, { timeout: 60_000 });
  }
  const summary = new Map<string, number>();
  for (const c of changes) {
    const key = `${c.from || '–'} → ${c.to}`;
    summary.set(key, (summary.get(key) || 0) + 1);
  }
  return {
    changed: changes.length,
    reopened: changes.filter(c => !c.matched).length,
    unlocked: unlocked.length,
    applied: !dryRun,
    rebuild,
    summary: [...summary.entries()].map(([change, count]) => ({ change, count })).sort((a, b) => b.count - a.count).slice(0, 20),
  };
}
