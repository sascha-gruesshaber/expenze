import { prisma } from './prisma.js';
import { DEFAULT_CATEGORIES, DEFAULT_RULES, REPLACED_DEFAULT_RULES, type DefaultRule } from './defaultRules.js';
import { getSetting, setSetting } from './settings.js';
import { parseJson } from './util.js';

/** Standardregeln liegen hinter den eigenen Regeln (kleinere Zahl gewinnt; eigene bekommen 50 oder 100). */
export const DEFAULT_RULE_BASE = 1000;
const SEEDED_KEY = 'seeded_defaults';

/** Stand der Standardregeln: 2 = Regeln mit Richtung und Wortgrenzen */
const RULES_VERSION = 2;

interface Seeded { categories: string[]; rules: string[]; migrated?: boolean; version?: number }

async function loadSeeded(userId: string): Promise<Seeded | null> {
  const v = parseJson<any>(await getSetting(userId, SEEDED_KEY), null);
  if (!v) return null;
  return { categories: Array.isArray(v.categories) ? v.categories : [], rules: Array.isArray(v.rules) ? v.rules : [], migrated: !!v.migrated, version: Number(v.version) || 1 };
}

async function saveSeeded(userId: string) {
  const value = JSON.stringify({ categories: DEFAULT_CATEGORIES.map(c => c.name), rules: DEFAULT_RULES.map(r => r.pattern), migrated: true, version: RULES_VERSION } satisfies Seeded);
  await setSetting(userId, SEEDED_KEY, value);
}

const defaultRuleData = (rule: DefaultRule, priority: number, userId: string) => ({
  category: rule.category,
  pattern: rule.pattern,
  direction: rule.direction ?? null,
  // Empfänger und Beschreibung: „REWE“ steht oft nur im Empfängerfeld
  match_field: 'both',
  match_type: 'regex',
  priority,
  is_default: true,
  userId,
  created_at: new Date().toISOString(),
});

/**
 * Standardkategorien und -regeln für einen Nutzer.
 *  - Ohne Kategorien: alles anlegen.
 *  - Sonst: nur Standards nachreichen, die es beim letzten Mal noch nicht gab. Was der Nutzer gelöscht
 *    oder umbenannt hat, kommt nicht wieder (gemerkt in der Einstellung `seeded_defaults`).
 *  - Einmalig: Standardregeln hinter die eigenen Regeln schieben und auf Empfänger + Beschreibung prüfen.
 */
export async function seedDefaultCategoriesForUser(userId: string) {
  const catCount = await prisma.category.count({ where: { userId } });

  if (catCount === 0) {
    console.log(`  Standardkategorien für Nutzer ${userId} anlegen…`);
    for (const cat of DEFAULT_CATEGORIES) {
      await prisma.category.create({
        data: { name: cat.name, is_default: true, category_type: cat.type, userId, created_at: new Date().toISOString() },
      });
    }
    for (let i = 0; i < DEFAULT_RULES.length; i++) {
      await prisma.categoryRule.create({ data: defaultRuleData(DEFAULT_RULES[i], DEFAULT_RULE_BASE + (i + 1) * 10, userId) });
    }
    await saveSeeded(userId);
    return;
  }

  const seeded = await loadSeeded(userId);
  if (!seeded?.migrated) {
    await prisma.categoryRule.updateMany({ where: { userId, is_default: true, priority: { lt: DEFAULT_RULE_BASE } }, data: { priority: { increment: DEFAULT_RULE_BASE } } });
    await prisma.categoryRule.updateMany({ where: { userId, is_default: true, match_field: 'description' }, data: { match_field: 'both' } });
  }
  if ((seeded?.version ?? 1) < RULES_VERSION) await upgradeDefaultRules(userId);

  const existingCats = await prisma.category.findMany({ where: { userId }, select: { name: true } });
  const existingNames = new Set(existingCats.map(c => c.name));
  const newCats = DEFAULT_CATEGORIES.filter(c => !existingNames.has(c.name) && !seeded?.categories.includes(c.name));
  if (newCats.length > 0) {
    console.log(`  ${newCats.length} neue Standardkategorien für Nutzer ${userId}…`);
    for (const cat of newCats) {
      await prisma.category.create({
        data: { name: cat.name, is_default: true, category_type: cat.type, userId, created_at: new Date().toISOString() },
      });
    }
  }

  // Art (Fixkosten, Einnahmen …) der Standardkategorien nachziehen
  const typeMap = new Map(DEFAULT_CATEGORIES.map(c => [c.name, c.type]));
  for (const [name, type] of typeMap) {
    if (type !== 'default') {
      await prisma.category.updateMany({
        where: { name, userId, category_type: 'default' },
        data: { category_type: type },
      });
    }
  }

  const existingRules = await prisma.categoryRule.findMany({ where: { userId, is_default: true }, select: { category: true } });
  const existingRuleCats = new Set(existingRules.map(r => r.category));
  // Eine Regel, die es unter ihrem früheren Muster schon gab, ist nicht neu (der Nutzer kann sie gelöscht haben)
  const seededPatterns = new Set(seeded?.rules ?? []);
  for (const old of seeded?.rules ?? []) {
    const next = REPLACED_DEFAULT_RULES[old];
    if (next) seededPatterns.add(next.pattern);
  }
  const newRules = DEFAULT_RULES.filter(r => !existingRuleCats.has(r.category) && !seededPatterns.has(r.pattern));
  if (newRules.length > 0) {
    const maxPriority = await prisma.categoryRule.aggregate({ where: { userId }, _max: { priority: true } });
    let nextPriority = Math.max(maxPriority._max.priority || 0, DEFAULT_RULE_BASE) + 10;
    console.log(`  ${newRules.length} neue Standardregeln für Nutzer ${userId}…`);
    for (const rule of newRules) {
      await prisma.categoryRule.create({ data: defaultRuleData(rule, nextPriority, userId) });
      nextPriority += 10;
    }
  }
  await saveSeeded(userId);
}

/**
 * Standardregeln auf den aktuellen Stand bringen: Muster mit Wortgrenzen, Richtung (nur Ausgaben oder nur
 * Einnahmen), entfallene Regeln löschen. Trifft nur Standardregeln, deren Muster der Nutzer nicht geändert hat.
 */
async function upgradeDefaultRules(userId: string) {
  const rules = await prisma.categoryRule.findMany({ where: { userId, is_default: true } });
  const directions = new Map(DEFAULT_RULES.map(r => [r.pattern, r.direction ?? null]));
  let changed = 0;
  for (const rule of rules) {
    if (rule.pattern in REPLACED_DEFAULT_RULES) {
      const next = REPLACED_DEFAULT_RULES[rule.pattern];
      if (next) await prisma.categoryRule.update({ where: { id: rule.id }, data: { pattern: next.pattern, direction: next.direction ?? null } });
      else await prisma.categoryRule.delete({ where: { id: rule.id } });
      changed++;
    } else if (!rule.direction && directions.get(rule.pattern)) {
      await prisma.categoryRule.update({ where: { id: rule.id }, data: { direction: directions.get(rule.pattern) } });
      changed++;
    }
  }
  if (changed) console.log(`  ${changed} Standardregeln für Nutzer ${userId} auf den aktuellen Stand gebracht`);
}
