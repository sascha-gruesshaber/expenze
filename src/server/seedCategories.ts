import { prisma } from './prisma.js';
import { DEFAULT_CATEGORIES, DEFAULT_RULES } from './defaultRules.js';

/** Standardregeln liegen hinter den eigenen Regeln (kleinere Zahl gewinnt; eigene bekommen 50 oder 100). */
export const DEFAULT_RULE_BASE = 1000;
const SEEDED_KEY = 'seeded_defaults';

interface Seeded { categories: string[]; rules: string[]; migrated?: boolean }

async function loadSeeded(userId: string): Promise<Seeded | null> {
  const row = await prisma.setting.findFirst({ where: { key: SEEDED_KEY, userId } });
  if (!row) return null;
  try {
    const v = JSON.parse(row.value);
    return { categories: Array.isArray(v?.categories) ? v.categories : [], rules: Array.isArray(v?.rules) ? v.rules : [], migrated: !!v?.migrated };
  } catch {
    return null;
  }
}

async function saveSeeded(userId: string) {
  const value = JSON.stringify({ categories: DEFAULT_CATEGORIES.map(c => c.name), rules: DEFAULT_RULES.map(r => r.pattern), migrated: true } satisfies Seeded);
  const existing = await prisma.setting.findFirst({ where: { key: SEEDED_KEY, userId } });
  if (existing) await prisma.setting.update({ where: { id: existing.id }, data: { value } });
  else await prisma.setting.create({ data: { key: SEEDED_KEY, value, userId } });
}

const defaultRuleData = (rule: { category: string; pattern: string }, priority: number, userId: string) => ({
  category: rule.category,
  pattern: rule.pattern,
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
export async function seedDefaultCategoriesForUser(userId: string, userEmail?: string) {
  const label = userEmail || userId;
  const catCount = await prisma.category.count({ where: { userId } });

  if (catCount === 0) {
    console.log(`  Seeding default categories for ${label}...`);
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

  const existingCats = await prisma.category.findMany({ where: { userId }, select: { name: true } });
  const existingNames = new Set(existingCats.map(c => c.name));
  const newCats = DEFAULT_CATEGORIES.filter(c => !existingNames.has(c.name) && !seeded?.categories.includes(c.name));
  if (newCats.length > 0) {
    console.log(`  Adding ${newCats.length} new default categories for ${label}...`);
    for (const cat of newCats) {
      await prisma.category.create({
        data: { name: cat.name, is_default: true, category_type: cat.type, userId, created_at: new Date().toISOString() },
      });
    }
  }

  // Sync category_type for existing default categories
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
  const newRules = DEFAULT_RULES.filter(r => !existingRuleCats.has(r.category) && !seeded?.rules.includes(r.pattern));
  if (newRules.length > 0) {
    const maxPriority = await prisma.categoryRule.aggregate({ where: { userId }, _max: { priority: true } });
    let nextPriority = Math.max(maxPriority._max.priority || 0, DEFAULT_RULE_BASE) + 10;
    console.log(`  Adding ${newRules.length} new default rules for ${label}...`);
    for (const rule of newRules) {
      await prisma.categoryRule.create({ data: defaultRuleData(rule, nextPriority, userId) });
      nextPriority += 10;
    }
  }
  await saveSeeded(userId);
}
