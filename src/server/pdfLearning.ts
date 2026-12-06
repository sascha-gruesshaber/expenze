/**
 * Lernender PDF-Import.
 *
 * Ablauf:
 * 1. Import: Passt ein freigeschaltetes Skript (status=active) und geht dessen Saldo-Probe auf, wird der Auszug
 *    nur per Skript gelesen – ohne KI, nichts verlässt den Server. Jeder n-te solche Import wird als Stichprobe
 *    im Hintergrund trotzdem von den Modellen gegengeprüft.
 * 2. Sonst lesen mehrere ZDR-Modelle den Auszug unabhängig. Sind sich mindestens zwei einig (und geht die
 *    Saldo-Probe auf), wird das zur Referenz des Auszugs (PdfSample.status=agreed).
 * 3. Im Hintergrund wird für das Layout ein Skript geschrieben bzw. repariert und gegen ALLE gespeicherten
 *    Auszüge geprüft. Ein Beweis = Auszug mit Referenz, bei dem das Skript exakt dasselbe Ergebnis liefert.
 * 4. Ab N Beweisen ist das Skript „bereit“; freigeschaltet wird es von Hand.
 */
import crypto from 'crypto';
import { prisma } from './prisma.js';
import { extractPdfLayout, layoutToText, type PdfLayout } from './parsers/pdfLayout.js';
import { runPdfScript, ScriptError, type ScriptResult } from './parsers/pdfScript.js';
import { compare, consensus, saldoCheck } from './parsers/pdfCompare.js';
import { missingAnchors, pruneAnchors, type LayoutAnchor } from './parsers/pdfAnchors.js';
import {
  cleanResult, furnitureProblem, keepsText, knownFurnitureLines, pageFurniture, sanitizeKnownLines,
  type Furniture, type KnownLine,
} from './parsers/pdfFurniture.js';
import {
  extractWithModel, getPdfAiSettings, hardcodingProblem, repairScript, writeScript,
  type CoderSample, type RepairCase,
} from './pdfAi.js';
import { computeHash, categorize, type ParsedTransaction } from './parsers/types.js';

const now = () => new Date().toISOString();
const MAX_REPAIR_ROUNDS = 4;
/** Reparaturrunden, wenn nur noch Seitenköpfe im Buchungstext stören (der Import entfernt sie ohnehin). */
const MAX_TEXT_ROUNDS = 2;

// ── Hintergrund-Warteschlange (nacheinander, damit pro Nutzer nicht zwei Skripte gleichzeitig entstehen) ──

let chain: Promise<void> = Promise.resolve();
const pending = new Set<string>();

let runningKey: string | null = null;
const rerun = new Map<string, () => Promise<void>>();

function background(key: string, fn: () => Promise<void>) {
  if (pending.has(key)) {
    // Eine Prüfung, die gerade läuft, hat den Stand vor dieser Anforderung gelesen: danach noch einmal.
    // Nur für die Prüfung ohne KI, sonst kostete ein Doppelklick zwei KI-Läufe.
    if (key.startsWith('pruefen-') && runningKey === key) rerun.set(key, fn);
    return;
  }
  pending.add(key);
  chain = chain
    .then(() => { runningKey = key; return fn(); })
    .catch(err => console.error(`[PDF-Lernen] ${key}:`, err?.message || err))
    .finally(() => {
      runningKey = null;
      pending.delete(key);
      const again = rerun.get(key);
      if (again) { rerun.delete(key); background(key, again); }
    });
}

/** Für Tests: auf alle Hintergrundarbeiten warten. */
export function backgroundIdle(): Promise<void> {
  return chain.then(() => (pending.size ? backgroundIdle() : undefined));
}

/** Nach einem Neustart hängengebliebene „busy“-Markierungen lösen. */
export async function resetBusyParsers() {
  await prisma.pdfParser.updateMany({ where: { busy: true }, data: { busy: false, progress: null, last_error: 'Unterbrochen durch Neustart' } });
}

// ── Hilfen ───────────────────────────────────────────────────────────

const parseJson = <T>(s: string | null | undefined, d: T): T => { try { return s ? JSON.parse(s) as T : d; } catch { return d; } };

function keywordsMatch(keywords: string[], text: string): boolean {
  if (!keywords.length) return false;
  const t = text.toLowerCase().replace(/\s+/g, ' ');
  return keywords.every(k => t.includes(k.toLowerCase().replace(/\s+/g, ' ')));
}

export interface Verification {
  model: string;
  ok: boolean;
  tx_count?: number;
  saldo_ok?: boolean;
  agreed?: boolean;
  error?: string;
  cost_usd?: number;
  at: string;
}

export interface SampleCheck {
  version: number;
  equal: boolean;
  saldo_ok: boolean;
  summary: string;
  at: string;
  /** Seitenkopf/Fußzeile im Buchungstext (Beträge stimmen trotzdem) */
  text_problem?: string;
  /** Für diese Skript-Version wurde die Reparatur des Textproblems schon versucht */
  text_tried?: boolean;
}

// ── Seitenköpfe und Fußzeilen ────────────────────────────────────────

const FURNITURE_KEY = 'pdf_furniture';

/** Je Vorlage die Zeilen, die in ihren Auszügen als Seitenkopf/Fußzeile erkannt wurden. */
async function loadKnownFurniture(userId: string): Promise<Record<string, KnownLine[]>> {
  const row = await prisma.setting.findFirst({ where: { userId, key: FURNITURE_KEY } });
  const v = parseJson<Record<string, unknown>>(row?.value, {});
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  return Object.fromEntries(Object.entries(v).map(([id, lines]) => [id, sanitizeKnownLines(lines)]));
}

async function saveKnownFurniture(userId: string, parserId: number, lines: KnownLine[]) {
  const all = await loadKnownFurniture(userId);
  all[String(parserId)] = lines.slice(0, 80);
  // Einträge gelöschter Vorlagen fallen weg
  const alive = new Set((await prisma.pdfParser.findMany({ where: { userId }, select: { id: true } })).map(p => String(p.id)));
  for (const id of Object.keys(all)) if (!alive.has(id)) delete all[id];
  const value = JSON.stringify(all);
  const row = await prisma.setting.findFirst({ where: { userId, key: FURNITURE_KEY } });
  if (row) await prisma.setting.update({ where: { id: row.id }, data: { value } });
  else await prisma.setting.create({ data: { userId, key: FURNITURE_KEY, value } });
}

/**
 * Seitenköpfe/Fußzeilen aus den Buchungstexten eines gelesenen Auszugs entfernen. Benutzt wird nur das Gelernte
 * der Vorlagen in `parserIds` – nie das einer anderen Bank.
 */
function withoutFurniture(result: ScriptResult, layout: PdfLayout, known: Record<string, KnownLine[]>, parserIds: number[]): ScriptResult {
  return cleanResult(result, pageFurniture(layout, parserIds.flatMap(id => known[String(id)] ?? []))).result;
}

export interface PdfReadInfo {
  mode: 'script' | 'consensus' | 'single';
  parser?: { id: number; name: string; version: number; status: string };
  models?: { model: string; agreed: boolean; error?: string }[];
  sample_id: number;
  saldo_ok: boolean;
  saldo_message?: string;
}

/** Ergebnis in das Import-Format umwandeln. */
export function toParsedTransactions(r: ScriptResult, filename: string, bankFallback: string): ParsedTransaction[] {
  const accNo = r.account?.account_number || (r.account?.iban ? r.account.iban.replace(/\s/g, '').slice(-10).replace(/^0+/, '') : 'unknown');
  return r.transactions.map(t => {
    const direction: 'credit' | 'debit' = t.amount < 0 ? 'debit' : 'credit';
    const amount = Math.abs(t.amount);
    const counterparty = t.counterparty || '';
    const description = [t.type, t.purpose].filter(Boolean).join(' ').replace(/\s+/g, ' ').slice(0, 400).trim();
    return {
      account_number: accNo,
      bu_date: t.date,
      value_date: t.value_date || t.date,
      type: t.type || '',
      description,
      counterparty,
      amount,
      direction,
      category: categorize(description + ' ' + counterparty),
      source_file: filename,
      counterparty_iban: t.iban || null,
      counterparty_bic: null,
      purpose: t.purpose || null,
      currency: 'EUR',
      balance_after: t.balance_after ?? null,
      creditor_id: t.creditor_id || null,
      mandate_reference: t.mandate_reference || null,
      original_category: null,
      hash: computeHash([t.date, String(amount), direction, counterparty, description]),
      iban: r.account?.iban || null,
      bank_name: r.account?.bank || bankFallback,
    };
  });
}

// ── Gegenprüfung durch mehrere Modelle ────────────────────────────────

export async function verifyLayout(userId: string, layout: PdfLayout, models: string[]) {
  const runs = await Promise.all(models.map(async model => {
    try {
      const { result, cost_usd } = await extractWithModel(userId, model, layout);
      return { label: model, model, result, cost_usd, error: undefined as string | undefined };
    } catch (err: any) {
      return { label: model, model, result: null as ScriptResult | null, cost_usd: 0, error: String(err?.message || err).slice(0, 300) };
    }
  }));
  const ok = runs.filter(r => r.result) as { label: string; model: string; result: ScriptResult; cost_usd: number }[];
  const cons = consensus(ok, 2);
  const agreedSet = new Set(cons.agreed.map(a => a.model));
  const verifications: Verification[] = runs.map(r => ({
    model: r.model,
    ok: !!r.result,
    tx_count: r.result?.transactions.length,
    saldo_ok: r.result ? saldoCheck(r.result).ok : undefined,
    agreed: agreedSet.has(r.model),
    error: r.error,
    cost_usd: r.cost_usd,
    at: now(),
  }));
  // Ohne Konsens: bestes Einzelergebnis (Saldo-Probe geht auf) für den Import, aber nicht als Referenz
  const single = cons.result ? null : ok.find(r => saldoCheck(r.result).ok) ?? null;
  return {
    consensus: cons.result,
    single: single?.result ?? null,
    verifications,
    cost_usd: runs.reduce((s, r) => s + r.cost_usd, 0),
    errors: runs.filter(r => r.error).map(r => `${r.model}: ${r.error}`),
  };
}

// ── Import-Einstieg ──────────────────────────────────────────────────

export type PdfImportRead =
  | { needsConsent: true; templateChoice?: undefined }
  | { needsConsent?: false; templateChoice: { parser_id: number; name: string } }
  | { needsConsent?: false; templateChoice?: undefined; result: ScriptResult; info: PdfReadInfo };

/** Beweise der aktuellen Skript-Version: bestätigte Auszüge, die das Skript exakt und mit stimmender Saldo-Probe liest. */
export function countProofs(parser: { version: number }, samples: { status: string; check_json: string | null }[]) {
  return samples.filter(s => {
    if (s.status !== 'agreed') return false;
    const c = parseJson<any>(s.check_json, null);
    return c && c.version === parser.version && c.equal && c.saldo_ok;
  }).length;
}

/** Heutiges Datum (YYYY-MM-DD) in der Zeitzone des Nutzers, für „Heute weiter mit KI“. */
export function todayLocal(d = new Date()): string {
  return d.toLocaleDateString('sv-SE', { timeZone: process.env.TZ || 'Europe/Berlin' });
}

type ParserTry =
  | { ok: true; result: ScriptResult; saldo: ReturnType<typeof saldoCheck> }
  | { ok: false; message: string };

/**
 * Skript auf einen Auszug anwenden. Brauchbar nur, wenn alle Layout-Merkmale vorkommen, Buchungen erkannt werden und
 * die Saldo-Probe aufgeht (geprüfte Skripte haben sie bei jedem Beweis bestanden; fehlt sie, hat sich vermutlich das
 * Layout geändert).
 */
async function tryParser(p: { script: string; anchors: string | null }, layout: PdfLayout): Promise<ParserTry> {
  const missing = missingAnchors(parseJson<LayoutAnchor[]>(p.anchors, []), layout);
  if (missing.length) return { ok: false, message: `Layout geändert? Nicht gefunden: ${missing.map(a => a.description).join(', ')}` };
  let result: ScriptResult;
  try {
    result = await runPdfScript(p.script, layout);
  } catch (err: any) {
    return { ok: false, message: err.message };
  }
  const s = saldoCheck(result);
  if (result.transactions.length === 0) return { ok: false, message: 'keine Buchungen erkannt' };
  // Ein Skript, das Werte fest eingebaut hat, bestünde die Saldo-Probe mit seinen eigenen Salden
  if (!amountsFromLayout(result, layout)) return { ok: false, message: 'Die Beträge des Skripts stehen nicht in diesem Auszug – Layout geändert?' };
  if (!s.ok) return { ok: false, message: (!s.checked ? 'Anfangs- oder Endsaldo nicht erkannt (bei den bestätigten Auszügen vorhanden) – Layout geändert?' : s.message) || 'Saldo-Probe fehlgeschlagen' };
  return { ok: true, result, saldo: s };
}

/** Stehen (fast) alle gelesenen Beträge so im Auszug? Schutz vor fest eingebauten Werten. */
export function amountsFromLayout(result: ScriptResult, layout: PdfLayout): boolean {
  const text = layout.lines.map(l => l.text).join('\n').replace(/[\s\u00a0]/g, '');
  const found = result.transactions.filter(t => {
    const de = Math.abs(t.amount).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return text.includes(de) || text.includes(de.replace(/\./g, '')) || text.includes(Math.abs(t.amount).toFixed(2));
  }).length;
  return found >= Math.ceil(result.transactions.length * 0.9);
}

/**
 * Auszug für einen Import lesen. Nutzt ein freigeschaltetes Skript, wenn möglich; sonst die Gegenprüfung
 * durch die Modelle (nur mit KI-Zustimmung). Stößt das Lernen im Hintergrund an.
 */
export async function readPdfForImport(userId: string, buffer: Buffer, filename: string, opts: { aiAllowed: boolean; importId?: number; skipTemplateQuestion?: boolean }): Promise<PdfImportRead> {
  const layout = await extractPdfLayout(buffer);
  const text = layoutToText(layout);
  const hash = crypto.createHash('sha256').update(buffer).digest('hex');
  const settings = await getPdfAiSettings(userId);
  const furniture = await loadKnownFurniture(userId);
  // Für den KI-Weg: Vorlagen, deren Erkennungsbegriffe auf diesen Auszug passen (dieselbe Bank, dasselbe Layout)
  const sameLayout = (await prisma.pdfParser.findMany({ where: { userId, status: { not: 'disabled' } }, select: { id: true, keywords: true } }))
    .filter(p => keywordsMatch(parseJson<string[]>(p.keywords, []), text)).map(p => p.id);

  // 1) Freigeschaltete Skripte. Zuerst die, deren Erkennungsbegriffe passen; fremde nur, wenn sie den Auszug
  //    einwandfrei lesen (siehe tryParser).
  const active = await prisma.pdfParser.findMany({ where: { userId, status: 'active' }, orderBy: { updated_at: 'desc' } });
  const ranked = active
    .map(p => ({ p, matched: keywordsMatch(parseJson<string[]>(p.keywords, []), text) }))
    .sort((a, b) => Number(b.matched) - Number(a.matched));
  const failures: { id: number; message: string }[] = [];
  for (const { p, matched } of ranked) {
    const t = await tryParser(p, layout);
    if (!t.ok) {
      if (matched) failures.push({ id: p.id, message: t.message });
      continue;
    }
    const { result, saldo: s } = t;
    const sample = await upsertSample(userId, hash, filename, layout, { parser_id: p.id, import_id: opts.importId });
    const runs = p.runs + 1;
    await prisma.pdfParser.update({ where: { id: p.id }, data: { runs, updated_at: now() } });
    if (opts.aiAllowed && settings.spotCheckEvery > 0 && runs % settings.spotCheckEvery === 0 && sample.status !== 'agreed') {
      background(`stichprobe-${sample.id}`, () => verifySample(sample.id, 'Stichprobe'));
    }
    return {
      result: withoutFurniture(result, layout, furniture, [p.id]),
      info: { mode: 'script', parser: { id: p.id, name: p.name, version: p.version, status: p.status }, sample_id: sample.id, saldo_ok: s.ok, saldo_message: s.message },
    };
  }
  // Kein Skript konnte den Auszug lesen: Skripte, deren Begriffe passten, brauchen eine Prüfung (Layout geändert?)
  for (const f of failures) {
    await prisma.pdfParser.update({ where: { id: f.id }, data: { status: 'attention', last_error: `${filename}: ${f.message}`, updated_at: now() } });
  }

  // Gleiche Datei schon einmal von den Modellen bestätigt? Dann ohne neue KI-Kosten wiederverwenden.
  const known = await prisma.pdfSample.findUnique({ where: { userId_file_hash: { userId, file_hash: hash } } });
  if (known?.status === 'agreed' && known.reference_json) {
    const result = withoutFurniture(parseJson<ScriptResult>(known.reference_json, { transactions: [] }), layout, furniture, known.parser_id ? [known.parser_id] : sameLayout);
    background(`lernen-${known.id}`, () => learnFromSample(known.id));
    return { result, info: { mode: 'consensus', sample_id: known.id, saldo_ok: saldoCheck(result).ok, models: parseJson<Verification[]>(known.verifications, []).map(v => ({ model: v.model, agreed: !!v.agreed, error: v.error })) } };
  }

  // 2) Geprüfte, aber noch nicht freigeschaltete Vorlage passt: den Nutzer fragen, ob ab jetzt die Vorlage liest
  //    (außer er hat „heute weiter mit KI“ oder „noch N Importe mit KI“ gewählt).
  if (!opts.skipTemplateQuestion) {
    const ready = await prisma.pdfParser.findMany({ where: { userId, status: 'ready' }, orderBy: { updated_at: 'desc' } });
    for (const p of ready) {
      if (!keywordsMatch(parseJson<string[]>(p.keywords, []), text)) continue;
      if (!(await tryParser(p, layout)).ok) continue;
      if (p.ai_until_day && p.ai_until_day >= todayLocal()) break;
      if (p.ai_runs_left > 0) {
        // Erst zählen, wenn die KI wirklich liest: Ohne Zustimmung kommt der Job nach der Rückfrage noch einmal hier vorbei
        if (opts.aiAllowed) await prisma.pdfParser.update({ where: { id: p.id }, data: { ai_runs_left: { decrement: 1 } } });
        break;
      }
      return { templateChoice: { parser_id: p.id, name: p.name } };
    }
  }

  if (!opts.aiAllowed) return { needsConsent: true };

  // 3) Gegenprüfung durch mehrere Modelle
  const v = await verifyLayout(userId, layout, settings.verifyModels);
  const raw = v.consensus ?? v.single;
  if (!raw) {
    throw new Error(`Die KI-Modelle konnten den Auszug nicht übereinstimmend lesen.${v.errors.length ? ' ' + v.errors.join(' · ') : ''}`);
  }
  const result = withoutFurniture(raw, layout, furniture, sameLayout);
  const sample = await upsertSample(userId, hash, filename, layout, {
    import_id: opts.importId,
    status: v.consensus ? 'agreed' : 'disputed',
    reference_json: v.consensus ? JSON.stringify(v.consensus) : null,
    verifications: JSON.stringify(v.verifications),
    addCost: v.cost_usd,
  });
  background(`lernen-${sample.id}`, () => learnFromSample(sample.id));
  const s = saldoCheck(result);
  return {
    result,
    info: {
      mode: v.consensus ? 'consensus' : 'single',
      models: v.verifications.map(x => ({ model: x.model, agreed: !!x.agreed, error: x.error })),
      sample_id: sample.id,
      saldo_ok: s.ok,
      saldo_message: s.message,
    },
  };
}

async function upsertSample(userId: string, hash: string, filename: string, layout: PdfLayout, data: {
  parser_id?: number; import_id?: number; status?: string; reference_json?: string | null; verifications?: string; addCost?: number;
}) {
  const existing = await prisma.pdfSample.findUnique({ where: { userId_file_hash: { userId, file_hash: hash } } });
  if (existing) {
    // Eine bestehende Referenz nicht durch „uneinig“ überschreiben
    const keepRef = existing.status === 'agreed' && data.status !== 'agreed';
    return prisma.pdfSample.update({
      where: { id: existing.id },
      data: {
        filename,
        parser_id: data.parser_id ?? existing.parser_id,
        import_id: data.import_id ?? existing.import_id,
        ...(data.status && !keepRef ? { status: data.status } : {}),
        ...(data.reference_json !== undefined && !keepRef ? { reference_json: data.reference_json } : {}),
        ...(data.verifications ? { verifications: data.verifications } : {}),
        cost_usd: existing.cost_usd + (data.addCost ?? 0),
        updated_at: now(),
      },
    });
  }
  return prisma.pdfSample.create({
    data: {
      userId, file_hash: hash, filename, layout_json: JSON.stringify(layout),
      parser_id: data.parser_id ?? null, import_id: data.import_id ?? null,
      status: data.status ?? 'none',
      reference_json: data.reference_json ?? null,
      verifications: data.verifications ?? null,
      cost_usd: data.addCost ?? 0,
      created_at: now(), updated_at: now(),
    },
  });
}

// ── Lernen: Skript zuordnen, schreiben, prüfen, reparieren ─────────────

/** Auszug mit (neuer) Referenz einem Skript zuordnen oder ein neues Skript schreiben lassen. */
export async function learnFromSample(sampleId: number) {
  const sample = await prisma.pdfSample.findUnique({ where: { id: sampleId } });
  if (!sample) return;
  const layout = parseJson<PdfLayout>(sample.layout_json, { pages: 0, width: 0, lines: [] });
  const text = layoutToText(layout);
  const reference = sample.status === 'agreed' ? parseJson<ScriptResult | null>(sample.reference_json, null) : null;

  let parserId = sample.parser_id;
  if (!parserId) {
    const parsers = await prisma.pdfParser.findMany({ where: { userId: sample.userId, status: { not: 'disabled' } } });
    // Zuerst: Liefert ein vorhandenes Skript schon exakt die Referenz? Dann gehört der Auszug dazu.
    for (const p of parsers) {
      if (!reference) break;
      try {
        const r = await runPdfScript(p.script, layout);
        if (compare(r, reference).equal) { parserId = p.id; break; }
      } catch { /* nächstes Skript */ }
    }
    if (!parserId) parserId = parsers.find(p => keywordsMatch(parseJson<string[]>(p.keywords, []), text))?.id ?? null;
    if (parserId) await prisma.pdfSample.update({ where: { id: sample.id }, data: { parser_id: parserId } });
  }

  if (!parserId) {
    if (!reference) return; // ohne bestätigte Referenz kein neues Skript
    await createParser(sample.userId, sample.id);
    return;
  }
  await improveParser(parserId, 'neuer Auszug');
}

async function createParser(userId: string, sampleId: number) {
  const settings = await getPdfAiSettings(userId);
  const sample = await prisma.pdfSample.findUniqueOrThrow({ where: { id: sampleId } });
  const parser = await prisma.pdfParser.create({
    data: {
      userId, name: 'Neues PDF-Layout', keywords: '[]', script: 'function parse(doc) { return { transactions: [] }; }', version: 0,
      status: 'learning', busy: true, progress: `Skript wird geschrieben (${settings.scriptModel})…`, created_at: now(), updated_at: now(),
    },
  });
  await prisma.pdfSample.update({ where: { id: sampleId }, data: { parser_id: parser.id } });
  try {
    const samples: CoderSample[] = [{ label: sample.filename, layout: parseJson(sample.layout_json, {} as PdfLayout), reference: parseJson(sample.reference_json, {} as ScriptResult) }];
    const draft = await writeScript(userId, settings.scriptModel, samples);
    // Auch die erste Version darf die Referenz nicht auswendig gelernt haben
    const hard = hardcodingProblem(draft.script, samples.map(s => s.reference!).filter(Boolean));
    if (hard) {
      await prisma.pdfParser.update({ where: { id: parser.id }, data: { cost_usd: { increment: draft.cost_usd } } });
      throw new Error(hard);
    }
    await prisma.pdfParser.update({
      where: { id: parser.id },
      data: {
        name: draft.name, keywords: JSON.stringify(draft.keywords), anchors: JSON.stringify(draft.anchors), script: draft.script, version: 1, model: draft.model,
        cost_usd: { increment: draft.cost_usd }, history: JSON.stringify([]), progress: 'Skript wird geprüft…', updated_at: now(),
      },
    });
  } catch (err: any) {
    await prisma.pdfParser.update({ where: { id: parser.id }, data: { busy: false, progress: null, last_error: err.message, updated_at: now() } });
    return;
  }
  await improveParser(parser.id, 'erste Version');
}

interface CheckOutcome { sampleId: number; label: string; layout: PdfLayout; reference: ScriptResult | null; result: ScriptResult | null; furniture: Furniture[]; ok: boolean; proof: boolean; problem?: string; textProblem?: string; check: SampleCheck }

/** Skript deterministisch gegen alle Auszüge des Layouts prüfen (ohne KI). */
async function evaluate(script: string, version: number, samples: { id: number; filename: string; layout_json: string; reference_json: string | null; status: string }[]): Promise<CheckOutcome[]> {
  const out: CheckOutcome[] = [];
  const layouts = new Map(samples.map(s => [s.id, parseJson<PdfLayout>(s.layout_json, { pages: 0, width: 0, lines: [] })]));
  const known = knownFurnitureLines([...layouts.values()]);
  for (const s of samples) {
    const layout = layouts.get(s.id)!;
    const reference = s.status === 'agreed' ? parseJson<ScriptResult | null>(s.reference_json, null) : null;
    let result: ScriptResult | null = null;
    let problem: string | undefined;
    try { result = await runPdfScript(script, layout); } catch (err: any) { problem = err instanceof ScriptError ? err.message : String(err?.message || err); }
    let equal = false;
    let saldoOk = false;
    let summary = problem || '';
    if (result) {
      const sc = saldoCheck(result);
      saldoOk = sc.ok;
      if (reference) {
        const d = compare(result, reference, 'Skript', 'Referenz');
        equal = d.equal;
        summary = d.summary;
        if (!equal) problem = d.summary;
      } else {
        summary = sc.ok ? `Saldo-Probe stimmt (${result.transactions.length} Buchungen), noch keine KI-Referenz` : (sc.message || 'Saldo nicht prüfbar');
        if (!sc.ok) problem = sc.message;
        if (result.transactions.length === 0) problem = 'Keine Buchungen erkannt';
      }
    }
    const ok = !problem;
    // Beträge stimmen, aber im Buchungstext steht ein Seitenkopf: kein Fehlschlag (der Import entfernt ihn),
    // aber ein Auftrag an die Reparatur
    const furniture = pageFurniture(layout, known);
    const textProblem = (result && furnitureProblem(result, furniture)) || undefined;
    if (textProblem && ok) summary += ' · Seitenkopf im Buchungstext (wird beim Import entfernt)';
    out.push({
      sampleId: s.id, label: s.filename, layout, reference, result, furniture, ok, proof: !!reference && equal && saldoOk,
      problem, textProblem, check: { version, equal, saldo_ok: saldoOk, summary, at: now(), ...(textProblem ? { text_problem: textProblem.split('\n')[0] } : {}) },
    });
  }
  return out;
}

/** Prüfen, ggf. reparieren (mehrere Runden), Status neu berechnen. */
export async function improveParser(parserId: number, reason: string, opts: { repair?: boolean } = {}) {
  let parser = await prisma.pdfParser.findUnique({ where: { id: parserId } });
  if (!parser) return;
  const settings = await getPdfAiSettings(parser.userId);
  await prisma.pdfParser.update({ where: { id: parserId }, data: { busy: true, progress: 'Skript wird gegen alle Auszüge geprüft…', last_error: null } });

  try {
    const samples = await prisma.pdfSample.findMany({ where: { parser_id: parserId }, orderBy: { created_at: 'asc' } });
    let outcomes = await evaluate(parser.script, parser.version, samples);
    let script = parser.script;
    let version = parser.version;
    let model = parser.model;
    let cost = 0;
    const history = parseJson<any[]>(parser.history, []);
    let anchors = parseJson<LayoutAnchor[]>(parser.anchors, []);
    const refs = outcomes.filter(o => o.reference).map(o => o.reference!);
    // Seitenkopf im Text: je Skript-Version nur einmal reparieren lassen, sonst kostet jeder neue Auszug KI-Aufrufe
    let textRounds = samples.some(s => { const c = parseJson<SampleCheck | null>(s.check_json, null); return c?.version === parser!.version && c.text_tried; }) ? MAX_TEXT_ROUNDS : 0;
    let textTried = textRounds > 0;
    const needsWork = (o: CheckOutcome) => !o.ok || (!!o.textProblem && textRounds < MAX_TEXT_ROUNDS);

    // Reparieren schickt das Layout an das Coder-Modell: nicht mehr, wenn die KI-Zustimmung widerrufen wurde
    const consent = (await prisma.setting.findFirst({ where: { userId: parser.userId, key: 'ai_import_allowed' } }))?.value !== 'false';
    const repair = opts.repair !== false && consent;
    for (let round = 1; repair && round <= MAX_REPAIR_ROUNDS && outcomes.some(needsWork) && refs.length > 0; round++) {
      const work = outcomes.filter(needsWork);
      const textOnly = work.every(o => o.ok);
      await prisma.pdfParser.update({ where: { id: parserId }, data: { progress: textOnly
        ? `Reparatur ${round}/${MAX_REPAIR_ROUNDS}: Seitenkopf im Buchungstext bei ${work.length} Auszug/Auszügen…`
        : `Reparatur ${round}/${MAX_REPAIR_ROUNDS}: ${outcomes.filter(o => !o.ok).length} Auszug/Auszüge weichen ab…` } });
      const failing: RepairCase[] = work.map(o => ({ label: o.label, layout: o.layout, reference: o.reference, problem: [o.problem, o.textProblem].filter(Boolean).join('\n') }));
      const clean = (o: CheckOutcome) => o.ok && !o.textProblem;
      const passing = outcomes.filter(clean).map(o => o.label);
      if (work.some(o => o.textProblem)) { textRounds++; textTried = true; }
      let draft;
      try {
        draft = await repairScript(parser.userId, settings.scriptModel, script, failing, passing, anchors);
      } catch (err: any) {
        await prisma.pdfParser.update({ where: { id: parserId }, data: { last_error: err.message } });
        break;
      }
      cost += draft.cost_usd;
      const hard = hardcodingProblem(draft.script, refs);
      if (hard) { outcomes = outcomes.map(o => (o.ok ? o : { ...o, problem: `${o.problem}\n${hard}` })); continue; }
      const next = await evaluate(draft.script, version + 1, samples);
      const okBefore = outcomes.filter(o => o.ok).length;
      const okAfter = next.filter(o => o.ok).length;
      const cleanBefore = outcomes.filter(clean).length;
      const cleanAfter = next.filter(clean).length;
      // Nur übernehmen, wenn nichts schlechter wird
      const regressed = outcomes.some(o => o.ok && !next.find(n => n.sampleId === o.sampleId)?.ok);
      // Eine reine Textreparatur darf den Seitenkopf nicht loswerden, indem sie Verwendungszwecke kürzt oder leert
      const textKept = outcomes.every(o => {
        const n = next.find(x => x.sampleId === o.sampleId);
        return !o.result || !n?.result || keepsText(o.result, n.result, o.furniture);
      });
      if ((okAfter > okBefore || (okAfter === okBefore && cleanAfter > cleanBefore && textKept)) && !regressed) {
        history.push({ version, script, model, created_at: now(), reason });
        script = draft.script;
        version += 1;
        model = draft.model;
        if (draft.anchors.length) anchors = draft.anchors;
        outcomes = next;
        reason = `Reparatur (${failing.length} abweichende Auszüge)`;
      }
    }

    for (const o of outcomes) {
      const check: SampleCheck = o.textProblem && textTried ? { ...o.check, text_tried: true } : o.check;
      // updateMany: Ein inzwischen gelöschter Auszug darf den Lauf (und das reparierte Skript) nicht verwerfen
      await prisma.pdfSample.updateMany({ where: { id: o.sampleId }, data: { check_json: JSON.stringify(check) } });
    }
    await saveKnownFurniture(parser.userId, parserId, knownFurnitureLines(outcomes.map(o => o.layout)));
    // Layout-Merkmale nur behalten, wenn sie auf allen korrekt gelesenen Auszügen zutreffen
    const okLayouts = outcomes.filter(o => o.ok).map(o => o.layout);
    if (okLayouts.length) anchors = pruneAnchors(anchors, okLayouts);
    const proofs = outcomes.filter(o => o.proof).length;
    const failing = outcomes.filter(o => !o.ok);
    parser = await prisma.pdfParser.findUniqueOrThrow({ where: { id: parserId } });
    let status = parser.status;
    if (status === 'learning' || status === 'ready') status = proofs >= settings.proofsRequired && failing.length === 0 ? 'ready' : 'learning';
    // Freigeschaltet bleibt nur, was mindestens einen gültigen Beweis hat
    else if (status === 'active' && (failing.some(f => f.reference) || proofs === 0)) status = 'attention';
    else if (status === 'attention' && failing.length === 0 && proofs >= 1) status = 'active';

    await prisma.pdfParser.update({
      where: { id: parserId },
      data: {
        script, version, model, status,
        anchors: JSON.stringify(anchors),
        history: JSON.stringify(history.slice(-10)),
        cost_usd: { increment: cost },
        busy: false, progress: null,
        last_error: failing.length ? `${failing.length} Auszug/Auszüge weichen noch ab` : null,
        updated_at: now(),
      },
    });
  } catch (err: any) {
    await prisma.pdfParser.update({ where: { id: parserId }, data: { busy: false, progress: null, last_error: err.message, updated_at: now() } });
  }
}

/** Auszug (erneut) von den Modellen gegenprüfen lassen und danach das Skript prüfen/reparieren. */
export async function verifySample(sampleId: number, reason: string) {
  const sample = await prisma.pdfSample.findUnique({ where: { id: sampleId } });
  if (!sample) return;
  const settings = await getPdfAiSettings(sample.userId);
  if (sample.parser_id) await prisma.pdfParser.update({ where: { id: sample.parser_id }, data: { busy: true, progress: `${reason}: ${sample.filename} wird von ${settings.verifyModels.length} Modellen gelesen…` } });
  try {
    const layout = parseJson<PdfLayout>(sample.layout_json, { pages: 0, width: 0, lines: [] });
    const v = await verifyLayout(sample.userId, layout, settings.verifyModels);
    await prisma.pdfSample.update({
      where: { id: sampleId },
      data: {
        status: v.consensus ? 'agreed' : sample.status === 'agreed' ? 'agreed' : 'disputed',
        ...(v.consensus ? { reference_json: JSON.stringify(v.consensus) } : {}),
        verifications: JSON.stringify(v.verifications),
        cost_usd: { increment: v.cost_usd },
        updated_at: now(),
      },
    });
  } finally {
    if (sample.parser_id) await prisma.pdfParser.update({ where: { id: sample.parser_id }, data: { busy: false, progress: null } });
  }
  await learnFromSample(sampleId);
}

// ── Aktionen aus der Oberfläche ──────────────────────────────────────

/** Mit KI nachprüfen: Auszüge ohne Referenz (nur per Skript gelesen) und die neuesten bestätigten erneut gegenprüfen. */
export function startReverify(parserId: number, opts: { all?: boolean } = {}) {
  background(`nachpruefen-${parserId}`, async () => {
    const samples = await prisma.pdfSample.findMany({ where: { parser_id: parserId }, orderBy: { created_at: 'desc' } });
    const todo = opts.all ? samples : [
      ...samples.filter(s => s.status !== 'agreed'),
      ...samples.filter(s => s.status === 'agreed').slice(0, 2),
    ].slice(0, 6);
    for (const s of todo) {
      const fresh = await prisma.pdfSample.findUnique({ where: { id: s.id } });
      if (!fresh) continue;
      const settings = await getPdfAiSettings(fresh.userId);
      await prisma.pdfParser.update({ where: { id: parserId }, data: { busy: true, progress: `Nachprüfung: ${fresh.filename} wird von ${settings.verifyModels.length} Modellen gelesen…` } });
      try {
        const v = await verifyLayout(fresh.userId, parseJson<PdfLayout>(fresh.layout_json, { pages: 0, width: 0, lines: [] }), settings.verifyModels);
        await prisma.pdfSample.update({
          where: { id: s.id },
          data: {
            status: v.consensus ? 'agreed' : fresh.status === 'agreed' ? 'agreed' : 'disputed',
            ...(v.consensus ? { reference_json: JSON.stringify(v.consensus) } : {}),
            verifications: JSON.stringify(v.verifications),
            cost_usd: { increment: v.cost_usd },
            updated_at: now(),
          },
        });
      } catch (err: any) {
        await prisma.pdfParser.update({ where: { id: parserId }, data: { last_error: err.message } });
      }
    }
    await improveParser(parserId, 'Nachprüfung');
  });
}

/** Skript von Grund auf neu schreiben lassen (mit allen bestätigten Auszügen), danach prüfen. */
export function startRewrite(parserId: number) {
  background(`neu-${parserId}`, async () => {
    const parser = await prisma.pdfParser.findUnique({ where: { id: parserId } });
    if (!parser) return;
    const settings = await getPdfAiSettings(parser.userId);
    const samples = await prisma.pdfSample.findMany({ where: { parser_id: parserId, status: 'agreed' }, orderBy: { created_at: 'desc' }, take: 3 });
    if (!samples.length) {
      await prisma.pdfParser.update({ where: { id: parserId }, data: { last_error: 'Kein bestätigter Auszug vorhanden – zuerst „Mit KI nachprüfen“' } });
      return;
    }
    await prisma.pdfParser.update({ where: { id: parserId }, data: { busy: true, progress: `Skript wird neu geschrieben (${settings.scriptModel})…` } });
    try {
      const draft = await writeScript(parser.userId, settings.scriptModel, samples.map(s => ({
        label: s.filename, layout: parseJson(s.layout_json, {} as PdfLayout), reference: parseJson(s.reference_json, {} as ScriptResult),
      })));
      const all = await prisma.pdfSample.findMany({ where: { parser_id: parserId } });
      const before = (await evaluate(parser.script, parser.version, all)).filter(o => o.ok).length;
      const after = (await evaluate(draft.script, parser.version + 1, all)).filter(o => o.ok).length;
      const hard = hardcodingProblem(draft.script, samples.map(s => parseJson(s.reference_json, {} as ScriptResult)).filter(r => Array.isArray(r.transactions)));
      if (hard) {
        await prisma.pdfParser.update({ where: { id: parserId }, data: { cost_usd: { increment: draft.cost_usd }, last_error: `Neue Version verworfen: ${hard}` } });
      } else if (after >= before) {
        const history = parseJson<any[]>(parser.history, []);
        history.push({ version: parser.version, script: parser.script, model: parser.model, created_at: now(), reason: 'neu geschrieben' });
        await prisma.pdfParser.update({
          where: { id: parserId },
          data: {
            script: draft.script, version: parser.version + 1, model: draft.model, history: JSON.stringify(history.slice(-10)),
            keywords: draft.keywords.length ? JSON.stringify(draft.keywords) : parser.keywords,
            ...(draft.anchors.length ? { anchors: JSON.stringify(draft.anchors) } : {}),
            cost_usd: { increment: draft.cost_usd }, updated_at: now(),
          },
        });
      } else {
        await prisma.pdfParser.update({ where: { id: parserId }, data: { cost_usd: { increment: draft.cost_usd }, last_error: `Neue Version war schlechter (${after} statt ${before} korrekte Auszüge) und wurde verworfen` } });
      }
    } catch (err: any) {
      await prisma.pdfParser.update({ where: { id: parserId }, data: { busy: false, progress: null, last_error: err.message } });
      return;
    }
    await improveParser(parserId, 'neu geschrieben');
  });
}

/** Skript freischalten: ab jetzt liest es Auszüge dieses Layouts ohne KI. */
export async function activateParser(parserId: number) {
  await prisma.pdfParser.update({
    where: { id: parserId },
    data: { status: 'active', activated_at: now(), last_error: null, ai_until_day: null, ai_runs_left: 0, updated_at: now() },
  });
}

/** Nur deterministisch neu prüfen (z. B. nach Änderung der Beweis-Schwelle): kein KI-Aufruf, keine Reparatur. */
export function startRecheck(parserId: number) {
  background(`pruefen-${parserId}`, () => improveParser(parserId, 'Prüfung', { repair: false }));
}
