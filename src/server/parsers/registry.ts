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
  format?: string;
  config: BankTemplateConfig;
}

/** Je Nutzer: eingebaute Vorlagen plus die eigenen. Fremde Vorlagen dürfen nie eine Datei lesen. */
const templateCache = new Map<string, LoadedTemplate[]>();

/**
 * Upsert builtin templates into the database.
 */
export async function ensureBuiltinTemplates(): Promise<void> {
  for (const t of BUILTIN_TEMPLATES) {
    await prisma.bankTemplate.upsert({
      where: { id: t.id },
      update: {
        name: t.name,
        config: JSON.stringify({ ...t.config, _format: t.format || 'csv' }),
        is_builtin: true,
        updated_at: new Date().toISOString(),
      },
      create: {
        id: t.id,
        name: t.name,
        config: JSON.stringify({ ...t.config, _format: t.format || 'csv' }),
        is_builtin: true,
        enabled: true,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    });
  }

  // Remove orphaned built-in templates (e.g. csv-c24, csv-volksbank, csv-olb)
  const builtinIds = BUILTIN_TEMPLATES.map(t => t.id);
  await prisma.bankTemplate.deleteMany({ where: { is_builtin: true, id: { notIn: builtinIds } } });

  // Migrate existing AI-generated templates (ai-* prefix)
  await prisma.bankTemplate.updateMany({
    where: { id: { startsWith: 'ai-' }, is_builtin: false },
    data: { is_ai_generated: true },
  });
}

/**
 * Load all enabled templates from DB, parse JSON configs, cache in memory.
 */
async function loadTemplates(userId?: string): Promise<LoadedTemplate[]> {
  const cacheKey = userId ?? '';
  const cached = templateCache.get(cacheKey);
  if (cached) return cached;

  if (templateCache.size === 0) await ensureBuiltinTemplates();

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

/**
 * Invalidate the in-memory cache (call after CRUD operations).
 */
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
  const csvTemplates = templates.filter(t => !t.format || t.format === 'csv');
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

function csvParserFor(t: LoadedTemplate): BankParser {
  return {
    bankId: t.id,
    bankName: t.name,
    detect: () => true,
    parse: (csv: string, filename: string) => parseWithTemplate(t.config, t.name, csv, filename),
  };
}

/**
 * Detect parser by checking content format.
 * Supports CSV templates, MT940, and CAMT.052.
 */
export async function detectAllParsers(text: string, userId?: string): Promise<{ id: string; name: string; parser: BankParser }[]> {
  const templates = await loadTemplates(userId);
  const matches: { id: string; name: string; parser: BankParser }[] = [];

  // Check MT940 format first
  if (detectMT940(text)) {
    for (const t of templates) {
      if (t.format === 'mt940') {
        matches.push({
          id: t.id,
          name: t.name,
          parser: {
            bankId: t.id,
            bankName: t.name,
            detect: () => true,
            parse: (content: string, filename: string) => parseMT940(content, filename),
          },
        });
      }
    }
    if (matches.length > 0) return matches;
  }

  // Check CAMT.052 XML format
  if (detectCAMT052(text)) {
    for (const t of templates) {
      if (t.format === 'camt052') {
        matches.push({
          id: t.id,
          name: t.name,
          parser: {
            bankId: t.id,
            bankName: t.name,
            detect: () => true,
            parse: (content: string, filename: string) => parseCAMT052(content, filename),
          },
        });
      }
    }
    if (matches.length > 0) return matches;
  }

  // CSV templates: match by header line (skip pdf format — handled separately)
  for (const t of matchCsvTemplates(text, templates)) {
    matches.push({ id: t.id, name: t.name, parser: csvParserFor(t) });
  }

  return matches;
}

/**
 * Get a parser for a specific template ID.
 */
export async function getParserByTemplateId(text: string, templateId: string, userId?: string): Promise<BankParser | null> {
  const templates = await loadTemplates(userId);
  const t = templates.find(tmpl => tmpl.id === templateId);
  if (!t) return null;

  if (t.format === 'mt940') {
    return {
      bankId: t.id,
      bankName: t.name,
      detect: () => true,
      parse: (content: string, filename: string) => parseMT940(content, filename),
    };
  }
  if (t.format === 'camt052') {
    return {
      bankId: t.id,
      bankName: t.name,
      detect: () => true,
      parse: (content: string, filename: string) => parseCAMT052(content, filename),
    };
  }
  // PDF format uses parseWithTemplate (AI output is CSV)
  if (t.format === 'pdf') {
    return {
      bankId: t.id,
      bankName: t.name,
      detect: () => true,
      parse: (csv: string, filename: string) =>
        parseWithTemplate(t.config, t.name, csv, filename),
    };
  }
  // CSV
  return {
    bankId: t.id,
    bankName: t.name,
    detect: () => true,
    parse: (csv: string, filename: string) =>
      parseWithTemplate(t.config, t.name, csv, filename),
  };
}

/**
 * Detect parser by checking content format.
 * Supports CSV templates, MT940, and CAMT.052.
 */
export async function detectParser(text: string, userId?: string): Promise<BankParser | null> {
  const templates = await loadTemplates(userId);

  // Check MT940 format first (before CSV, since MT940 has distinct markers)
  if (detectMT940(text)) {
    const mt940Template = templates.find(t => t.format === 'mt940');
    if (mt940Template) {
      return {
        bankId: mt940Template.id,
        bankName: mt940Template.name,
        detect: () => true,
        parse: (content: string, filename: string) => parseMT940(content, filename),
      };
    }
  }

  // Check CAMT.052 XML format
  if (detectCAMT052(text)) {
    const camtTemplate = templates.find(t => t.format === 'camt052');
    if (camtTemplate) {
      return {
        bankId: camtTemplate.id,
        bankName: camtTemplate.name,
        detect: () => true,
        parse: (content: string, filename: string) => parseCAMT052(content, filename),
      };
    }
  }

  // CSV templates: match by header line (skip pdf format — handled separately)
  const [csvMatch] = matchCsvTemplates(text, templates);
  if (csvMatch) return csvParserFor(csvMatch);

  return null;
}
