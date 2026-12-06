import { prisma } from '../prisma.js';
import type { BankParser, BankTemplateConfig } from './types.js';
import { BUILTIN_TEMPLATES } from './builtinTemplates.js';
import { parseWithTemplate } from './templateParser.js';
import { parseMT940, detectMT940 } from './mt940Parser.js';
import { parseCAMT052, detectCAMT052 } from './camt052Parser.js';
import { findHeaderLineIndex } from './csvUtils.js';

interface LoadedTemplate {
  id: string;
  name: string;
  format: string;
  config: BankTemplateConfig;
}

/** Je Nutzer: eingebaute Vorlagen plus die eigenen. Fremde Vorlagen dürfen nie eine Datei lesen. */
const templateCache = new Map<string, LoadedTemplate[]>();

export async function ensureBuiltinTemplates(): Promise<void> {
  const now = new Date().toISOString();
  for (const t of BUILTIN_TEMPLATES) {
    const config = JSON.stringify({ ...t.config, _format: t.format || 'csv' });
    await prisma.bankTemplate.upsert({
      where: { id: t.id },
      update: { name: t.name, config, is_builtin: true, updated_at: now },
      create: { id: t.id, name: t.name, config, is_builtin: true, enabled: true, created_at: now, updated_at: now },
    });
  }
  // Abgeschaffte eingebaute Vorlagen (alte Bank-CSVs, PDF per KI) verschwinden aus der Liste
  await prisma.bankTemplate.deleteMany({ where: { is_builtin: true, id: { notIn: BUILTIN_TEMPLATES.map(t => t.id) } } });
}

let builtinsReady: Promise<void> | null = null;

async function loadTemplates(userId?: string): Promise<LoadedTemplate[]> {
  const cacheKey = userId ?? '';
  const cached = templateCache.get(cacheKey);
  if (cached) return cached;

  builtinsReady ??= ensureBuiltinTemplates().catch(err => { builtinsReady = null; throw err; });
  await builtinsReady;

  const rows = await prisma.bankTemplate.findMany({ where: userId ? { OR: [{ is_builtin: true }, { userId }] } : { is_builtin: true } });
  const loaded: LoadedTemplate[] = [];
  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.config);
      loaded.push({ id: row.id, name: row.name, format: parsed._format || 'csv', config: parsed as BankTemplateConfig });
    } catch {
      console.error(`Vorlage ${row.id} hat keine lesbare Konfiguration und wird übersprungen`);
    }
  }
  templateCache.set(cacheKey, loaded);
  return loaded;
}

export function invalidateTemplateCache(): void {
  templateCache.clear();
}

/**
 * CSV-Vorlagen, deren Erkennungsmerkmal zur Kopfzeile passt. Die Kopfzeile muss nicht
 * die erste Zeile sein (Vorspann bei DKB, Sparkasse, Visa). Erst exakte Treffer
 * (KI-Vorlagen speichern die ganze Kopfzeile), dann Präfix-Treffer (ältere, manuelle
 * Vorlagen). Innerhalb einer Stufe gewinnt die früheste Zeile, damit eine Vorlage, die
 * schon auf die erste Zeile passt, nicht von einem späteren Zufallstreffer verdrängt wird.
 */
function matchCsvTemplates(text: string, templates: LoadedTemplate[]): LoadedTemplate[] {
  const csvTemplates = templates.filter(t => t.format === 'csv');
  for (const mode of ['exact', 'prefix'] as const) {
    let best = Infinity;
    let hits: LoadedTemplate[] = [];
    for (const t of csvTemplates) {
      const idx = findHeaderLineIndex(text, t.config.detection.headerStartsWith ?? '', mode);
      if (idx < 0 || idx > best) continue;
      if (idx < best) { best = idx; hits = []; }
      hits.push(t);
    }
    if (hits.length > 0) return hits;
  }
  return [];
}

function parserFor(t: LoadedTemplate): BankParser {
  const parse = t.format === 'mt940' ? parseMT940
    : t.format === 'camt052' ? parseCAMT052
    : (text: string, filename: string) => parseWithTemplate(t.config, t.name, text, filename);
  return { bankId: t.id, bankName: t.name, parse };
}

/** Alle Vorlagen, die die Datei lesen könnten: MT940 und CAMT.052 am Inhalt, CSV an der Kopfzeile. */
export async function detectAllParsers(text: string, userId?: string): Promise<{ id: string; name: string; parser: BankParser }[]> {
  const templates = await loadTemplates(userId);
  const format = detectMT940(text) ? 'mt940' : detectCAMT052(text) ? 'camt052' : null;
  const byFormat = format ? templates.filter(t => t.format === format) : [];
  const hits = byFormat.length ? byFormat : matchCsvTemplates(text, templates);
  return hits.map(t => ({ id: t.id, name: t.name, parser: parserFor(t) }));
}

export async function detectParser(text: string, userId?: string): Promise<BankParser | null> {
  return (await detectAllParsers(text, userId))[0]?.parser ?? null;
}

export async function getParserByTemplateId(templateId: string, userId?: string): Promise<BankParser | null> {
  const t = (await loadTemplates(userId)).find(tmpl => tmpl.id === templateId);
  return t ? parserFor(t) : null;
}
