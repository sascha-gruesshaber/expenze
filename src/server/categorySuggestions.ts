import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from './prisma.js';
import { callAiJson } from './ai.js';
import { ensureCategoryExists } from './sqlHelpers.js';
import { categorizeWithRulesDetailed, ruleMatches, type DbCategoryRule } from './parsers/types.js';

// ── KI-Kategorievorschläge ──────────────────────────────────────────
//
// Offene Buchungen (Kategorie „Sonstiges“, nicht festgeschrieben, keine
// Umbuchung) werden nach Gegenpartei gruppiert. Für jede Gruppe gibt es höchstens
// einen gespeicherten Vorschlag. Abgelehnte oder bewusst belassene Gruppen
// kommen erst wieder, wenn neue Buchungen dazukommen.

const router = Router();
const getUserId = (req: Request) => (req as any).userId as string;
const now = () => new Date().toISOString();
const FALLBACK = 'Sonstiges';

interface OpenTx {
  id: number;
  counterparty: string | null;
  description: string | null;
  purpose: string | null;
  amount: number | null;
  direction: string | null;
  bu_date: string | null;
  counterparty_iban: string | null;
  creditor_id: string | null;
}

export function groupKeyOf(tx: Pick<OpenTx, 'counterparty' | 'description'>): string {
  const cp = (tx.counterparty || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (cp) return `cp:${cp}`;
  const d = (tx.description || '').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 30);
  return `desc:${d || 'unbekannt'}`;
}

async function loadOpenTransactions(userId: string): Promise<OpenTx[]> {
  return prisma.transaction.findMany({
    where: { account: { userId }, category: FALLBACK, category_locked: false, is_transfer: false },
    select: { id: true, counterparty: true, description: true, purpose: true, amount: true, direction: true, bu_date: true, counterparty_iban: true, creditor_id: true },
    orderBy: { bu_date: 'desc' },
  });
}

function groupTransactions(txs: OpenTx[]) {
  const groups = new Map<string, OpenTx[]>();
  for (const tx of txs) {
    const key = groupKeyOf(tx);
    const list = groups.get(key) || [];
    list.push(tx);
    groups.set(key, list);
  }
  return groups;
}

/** Erkennt einen Rhythmus aus Buchungsdaten (für den Prompt und die Anzeige). */
export function detectRhythm(dates: (string | null)[]): string | null {
  const ts = dates.filter(Boolean).map(d => Date.parse(d!)).filter(n => !isNaN(n)).sort((a, b) => a - b);
  if (ts.length < 3) return null;
  const gaps = ts.slice(1).map((t, i) => (t - ts[i]) / 86_400_000).sort((a, b) => a - b);
  const median = gaps[Math.floor(gaps.length / 2)];
  if (median >= 6 && median <= 8) return 'wöchentlich';
  if (median >= 26 && median <= 35) return 'monatlich';
  if (median >= 85 && median <= 95) return 'vierteljährlich';
  if (median >= 175 && median <= 190) return 'halbjährlich';
  if (median >= 350 && median <= 380) return 'jährlich';
  return null;
}

/** Beste eindeutige Kennung einer Gruppe für eine robuste Regel. */
function ruleProposal(txs: OpenTx[], counterparty: string, groupKey = '') {
  const ibans = new Set(txs.map(t => t.counterparty_iban?.replace(/\s/g, '').toUpperCase()).filter(Boolean));
  const creditors = new Set(txs.map(t => t.creditor_id?.replace(/\s/g, '').toUpperCase()).filter(Boolean));
  if (creditors.size === 1 && txs.every(t => t.creditor_id)) {
    return { match_field: 'creditor_id', match_type: 'keyword', pattern: [...creditors][0]!, label: `Gläubiger-ID ${[...creditors][0]}` };
  }
  if (ibans.size === 1 && txs.every(t => t.counterparty_iban)) {
    return { match_field: 'counterparty_iban', match_type: 'keyword', pattern: [...ibans][0]!, label: `IBAN ${[...ibans][0]}` };
  }
  // Gruppe ohne Empfänger: Sie ist über den Anfang der Beschreibung gebildet, also muss die Regel dort suchen
  if (groupKey.startsWith('desc:')) {
    const start = (txs[0]?.description || '').trim().slice(0, 30).trim();
    if (start) return { match_field: 'description', match_type: 'keyword', pattern: start, label: `Beschreibung enthält „${start}“` };
  }
  return { match_field: 'counterparty', match_type: 'keyword', pattern: counterparty, label: `Empfänger enthält „${counterparty}“` };
}

// ── Lauf-Status je Nutzer (Ergebnisse landen sofort in der DB) ──────

interface RunState { running: boolean; done: number; total: number; error?: string; startedAt: string }
const runs = new Map<string, RunState>();

const AiResult = z.object({
  results: z.array(z.object({
    index: z.coerce.number(),
    category: z.string().min(1),
    confidence: z.enum(['high', 'medium', 'low']).catch('low'),
    reason: z.string().optional().default(''),
  })),
});

async function fewShotExamples(userId: string): Promise<string[]> {
  const rows: any[] = await prisma.$queryRawUnsafe(
    `SELECT t.counterparty as cp, t.category as cat, COUNT(*) as n,
        MAX(CASE WHEN t.category_source IN ('user','ai') OR t.category_locked = 1 THEN 1 ELSE 0 END) as confirmed
     FROM transactions t INNER JOIN bank_accounts a ON t.account_id = a.id
     WHERE a.userId = ? AND t.category != ? AND t.is_transfer = 0 AND COALESCE(t.counterparty, '') != ''
     GROUP BY t.counterparty, t.category
     ORDER BY confirmed DESC, n DESC LIMIT 40`,
    userId, FALLBACK,
  );
  return rows.map(r => `${r.cp} → ${r.cat}`);
}

function buildPrompt(entries: object[], categories: string[], examples: string[]): string {
  return `Du kategorisierst Banktransaktionen eines deutschen Privathaushalts.

Vorhandene Kategorien (nutze diese, wenn irgend möglich, exakt so geschrieben):
${categories.join(', ')}

${examples.length ? `So hat der Nutzer bisher zugeordnet (Empfänger → Kategorie). Halte dich an diesen Stil:\n${examples.join('\n')}\n` : ''}
Zu kategorisierende Empfängergruppen:
${JSON.stringify(entries, null, 1)}

Hinweise:
- "glaeubiger_id" (SEPA-Gläubiger-ID) und "rhythmus" deuten auf Verträge, Abos, Versicherungen oder Abschläge hin.
- Nur wenn keine vorhandene Kategorie passt, schlage eine kurze neue deutsche Kategorie vor.
- Wenn die Daten nicht reichen, antworte mit "${FALLBACK}" und confidence "low".
- "reason": ein kurzer deutscher Satz, woran du es erkennst (max. 15 Wörter).

Antworte NUR mit JSON:
{"results": [{"index": 0, "category": "...", "confidence": "high|medium|low", "reason": "..."}]}`;
}

/** Holt neue Vorschläge für offene Gruppen. Läuft im Hintergrund weiter. */
export async function refreshSuggestions(userId: string): Promise<void> {
  if (runs.get(userId)?.running) return;
  const state: RunState = { running: true, done: 0, total: 0, startedAt: now() };
  runs.set(userId, state);

  try {
    const groups = groupTransactions(await loadOpenTransactions(userId));
    const existing = await prisma.categorySuggestion.findMany({ where: { userId } });
    const byKey = new Map(existing.map(s => [s.group_key, s]));

    // Vorschläge für Gruppen ohne offene Buchungen mehr aufräumen
    const staleIds = existing.filter(s => s.status === 'pending' && !groups.has(s.group_key)).map(s => s.id);
    if (staleIds.length) await prisma.categorySuggestion.deleteMany({ where: { id: { in: staleIds } } });

    const todo: { key: string; txs: OpenTx[] }[] = [];
    for (const [key, txs] of groups) {
      const s = byKey.get(key);
      if (s && s.status !== 'pending' && (s.decided_tx_count ?? 0) >= txs.length) continue; // entschieden, nichts Neues
      if (s && s.status === 'pending' && s.tx_count === txs.length) continue; // Vorschlag aktuell
      todo.push({ key, txs });
    }
    // Größte Gruppen zuerst
    todo.sort((a, b) => b.txs.length - a.txs.length);
    state.total = todo.length;
    if (todo.length === 0) return;

    const categories = (await prisma.category.findMany({ where: { userId }, orderBy: { name: 'asc' } }))
      .map(c => c.name).filter(n => n !== FALLBACK);
    const examples = await fewShotExamples(userId);

    const CHUNK = 20;
    for (let i = 0; i < todo.length; i += CHUNK) {
      const chunk = todo.slice(i, i + CHUNK);
      const entries = chunk.map((g, idx) => {
        const first = g.txs[0];
        const amounts = g.txs.map(t => t.amount || 0);
        const debit = g.txs.filter(t => t.direction === 'debit').length >= g.txs.length / 2;
        return {
          index: idx,
          empfaenger: first.counterparty || '(ohne Namen)',
          richtung: debit ? 'Ausgabe' : 'Einnahme',
          anzahl: g.txs.length,
          betraege: [...new Set(amounts.map(a => a.toFixed(2)))].slice(0, 4).map(a => `${a} €`),
          rhythmus: detectRhythm(g.txs.map(t => t.bu_date)) || undefined,
          glaeubiger_id: first.creditor_id || undefined,
          verwendungszweck: [...new Set(g.txs.map(t => (t.purpose || t.description || '').slice(0, 90)))].slice(0, 3),
        };
      });

      let parsed: z.infer<typeof AiResult> | null = null;
      try {
        parsed = AiResult.parse(await callAiJson(buildPrompt(entries, categories, examples), userId));
      } catch (err: any) {
        state.error = err.message || 'KI-Anfrage fehlgeschlagen';
        if (/API-Key|401|403|Keine Adresse|nicht erreichbar/.test(state.error!)) break; // sinnlos, weiterzumachen
        continue;
      }

      for (const r of parsed.results) {
        const g = chunk[r.index];
        if (!g) continue;
        const first = g.txs[0];
        const category = r.category.trim();
        const debit = g.txs.filter(t => t.direction === 'debit').length >= g.txs.length / 2;
        const data = {
          counterparty: first.counterparty || (first.description || '').slice(0, 40) || 'unbekannt',
          direction: debit ? 'debit' : 'credit',
          suggested_category: category,
          is_new_category: category !== FALLBACK && !categories.includes(category),
          confidence: category === FALLBACK ? 'low' : r.confidence,
          reason: r.reason || null,
          status: 'pending',
          tx_count: g.txs.length,
          decided_tx_count: null,
          decided_at: null,
        };
        // Was der Nutzer während dieses Laufs entschieden hat, bleibt entschieden
        const cur = await prisma.categorySuggestion.findFirst({ where: { userId, group_key: g.key }, select: { status: true, decided_at: true } });
        if (cur && cur.status !== 'pending' && cur.decided_at && cur.decided_at >= state.startedAt) continue;
        await prisma.categorySuggestion.upsert({
          where: { userId_group_key: { userId, group_key: g.key } },
          create: { userId, group_key: g.key, created_at: now(), ...data },
          update: data,
        });
      }
      state.done = Math.min(state.total, i + chunk.length);
    }
  } catch (err: any) {
    console.error('[Vorschläge] Fehler:', err);
    state.error = err.message || 'Unbekannter Fehler';
  } finally {
    state.running = false;
  }
}

// ── Routen ──────────────────────────────────────────────────────────

router.post('/suggestions/refresh', async (req: Request, res: Response) => {
  const userId = getUserId(req);
  refreshSuggestions(userId); // bewusst nicht abwarten
  res.json({ started: true });
});

router.get('/suggestions', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const groups = groupTransactions(await loadOpenTransactions(userId));
    const suggestions = await prisma.categorySuggestion.findMany({
      where: { userId, status: 'pending' },
      orderBy: [{ tx_count: 'desc' }, { id: 'asc' }],
    });
    const items = suggestions
      .filter(s => groups.has(s.group_key))
      .map(s => {
        const txs = groups.get(s.group_key)!;
        const total = txs.reduce((sum, t) => sum + (t.amount || 0), 0);
        return {
          ...s,
          tx_count: txs.length,
          total,
          rhythm: detectRhythm(txs.map(t => t.bu_date)),
          rule: ruleProposal(txs, s.counterparty, s.group_key),
          samples: txs.slice(0, 4).map(t => ({ id: t.id, bu_date: t.bu_date, amount: t.amount, direction: t.direction, text: t.purpose || t.description })),
        };
      });

    // Offene Gruppen ohne Vorschlag (noch nie gefragt oder neue Buchungen)
    const decided = await prisma.categorySuggestion.findMany({ where: { userId, status: { not: 'pending' } } });
    const decidedMap = new Map(decided.map(d => [d.group_key, d]));
    const pendingKeys = new Set(suggestions.map(s => s.group_key));
    let unsuggested = 0;
    for (const [key, txs] of groups) {
      if (pendingKeys.has(key)) continue;
      const d = decidedMap.get(key);
      if (d && (d.decided_tx_count ?? 0) >= txs.length) continue;
      unsuggested++;
    }

    const run = runs.get(userId) ?? null;
    res.json({ items, unsuggested, open_groups: groups.size, run });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/suggestions/:id/transactions', async (req: Request, res: Response) => {
  const userId = getUserId(req);
  const s = await prisma.categorySuggestion.findFirst({ where: { id: parseInt(req.params.id as string), userId } });
  if (!s) { res.status(404).json({ error: 'Vorschlag nicht gefunden' }); return; }
  const txs = (await loadOpenTransactions(userId)).filter(t => groupKeyOf(t) === s.group_key);
  res.json(txs);
});

const Decision = z.object({
  action: z.enum(['accept', 'reject', 'keep']),
  category: z.string().optional(),
  create_rule: z.boolean().optional(),
});

/** Entscheidung über einen Vorschlag. Wirkt auf alle aktuell offenen Buchungen der Gruppe. */
export async function decideSuggestion(userId: string, id: number, input: z.infer<typeof Decision>) {
  const s = await prisma.categorySuggestion.findFirst({ where: { id, userId } });
  if (!s) throw Object.assign(new Error('Vorschlag nicht gefunden'), { status: 404 });
  if (input.action === 'accept') {
    const wanted = (input.category || s.suggested_category).trim();
    if (!wanted || wanted === FALLBACK) throw Object.assign(new Error('Bitte eine Kategorie wählen'), { status: 400 });
  }
  // Nur ein Aufruf entscheidet: Ein Doppelklick legte sonst zwei Regeln an
  const claimed = await prisma.categorySuggestion.updateMany({ where: { id, userId, status: 'pending' }, data: { status: 'deciding' } });
  if (claimed.count === 0) return { updated: 0, rule_created: false };
  try {
    return await applyDecision(userId, id, s, input);
  } catch (err) {
    await prisma.categorySuggestion.updateMany({ where: { id, status: 'deciding' }, data: { status: 'pending' } });
    throw err;
  }
}

async function applyDecision(userId: string, id: number, s: { group_key: string; suggested_category: string; counterparty: string }, input: z.infer<typeof Decision>) {
  const txs = (await loadOpenTransactions(userId)).filter(t => groupKeyOf(t) === s.group_key);
  const ids = txs.map(t => t.id);
  let updated = 0;
  let ruleCreated = false;

  if (input.action === 'accept') {
    const category = (input.category || s.suggested_category).trim();
    if (!category || category === FALLBACK) throw Object.assign(new Error('Bitte eine Kategorie wählen'), { status: 400 });
    await ensureCategoryExists(category, userId);
    const changedByUser = category !== s.suggested_category;
    const r = await prisma.transaction.updateMany({
      where: { id: { in: ids } },
      data: { category, category_source: changedByUser ? 'user' : 'ai', category_locked: true },
    });
    updated = r.count;
    if (input.create_rule) {
      const rule = ruleProposal(txs, s.counterparty, s.group_key);
      const exists = await prisma.categoryRule.findFirst({ where: { userId, pattern: rule.pattern, match_field: rule.match_field } });
      if (!exists && rule.pattern) {
        await prisma.categoryRule.create({
          data: { category, pattern: rule.pattern, match_field: rule.match_field, match_type: rule.match_type, priority: 50, is_default: false, created_at: now(), userId },
        });
        ruleCreated = true;
      }
    }
    await prisma.categorySuggestion.update({ where: { id }, data: { status: 'accepted', decided_tx_count: 0, decided_at: now(), suggested_category: category } });
  } else if (input.action === 'keep') {
    // „Sonstiges ist richtig“: festschreiben, damit sie nicht mehr als offen gelten.
    // decided_tx_count = 0 (wie bei „Annehmen“): Die Buchungen sind danach nicht mehr offen, jede neue
    // Buchung dieses Empfängers ist also etwas Neues und soll wieder vorgeschlagen werden.
    const r = await prisma.transaction.updateMany({ where: { id: { in: ids } }, data: { category_source: 'user', category_locked: true } });
    updated = r.count;
    await prisma.categorySuggestion.update({ where: { id }, data: { status: 'kept', decided_tx_count: 0, decided_at: now() } });
  } else {
    await prisma.categorySuggestion.update({ where: { id }, data: { status: 'rejected', decided_tx_count: ids.length, decided_at: now() } });
  }
  return { updated, rule_created: ruleCreated };
}

router.post('/suggestions/:id/decide', async (req: Request, res: Response) => {
  try {
    const input = Decision.parse(req.body);
    res.json(await decideSuggestion(getUserId(req), parseInt(req.params.id as string), input));
  } catch (err: any) {
    res.status(err.status || (err instanceof z.ZodError ? 400 : 500)).json({ error: err.message });
  }
});

// Abgelehnte/belassene Gruppen wieder vorschlagen lassen
router.post('/suggestions/reset', async (req: Request, res: Response) => {
  const userId = getUserId(req);
  const r = await prisma.categorySuggestion.deleteMany({ where: { userId, status: { in: ['rejected'] } } });
  res.json({ reset: r.count });
});

// ── Regeln: Vorschau und erneut anwenden ───────────────────────────

const RulePreview = z.object({
  pattern: z.string().min(1).max(500),
  match_field: z.string().default('description'),
  match_type: z.enum(['keyword', 'exact', 'regex']).default('keyword'),
  category: z.string().optional(),
});

/** Welche Buchungen würde eine Regel treffen? */
router.post('/category-rules/preview', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const rule = RulePreview.parse(req.body);
    if (rule.match_type === 'regex') {
      try { new RegExp(rule.pattern); } catch { res.status(400).json({ error: 'Ungültiger regulärer Ausdruck' }); return; }
    }
    const txs = await prisma.transaction.findMany({
      where: { account: { userId } },
      select: { id: true, bu_date: true, counterparty: true, description: true, amount: true, direction: true, category: true, category_locked: true, counterparty_iban: true, creditor_id: true },
      orderBy: { bu_date: 'desc' },
    });
    const hits = txs.filter(t => ruleMatches(rule, {
      description: t.description || '', counterparty: t.counterparty || '',
      counterparty_iban: t.counterparty_iban, creditor_id: t.creditor_id,
    }));
    const differing = rule.category ? hits.filter(t => t.category !== rule.category) : [];
    res.json({
      matches: hits.length,
      differing: differing.length,
      locked: hits.filter(t => t.category_locked).length,
      samples: (differing.length ? differing : hits).slice(0, 8),
    });
  } catch (err: any) {
    res.status(err instanceof z.ZodError ? 400 : 500).json({ error: err.message });
  }
});

/** Alle Regeln erneut auf nicht festgeschriebene Buchungen anwenden. dry_run zeigt nur die Änderungen. */
router.post('/category-rules/apply', async (req: Request, res: Response) => {
  try {
    const userId = getUserId(req);
    const dryRun = !!req.body?.dry_run;
    const rules = await prisma.categoryRule.findMany({ where: { userId } }) as unknown as DbCategoryRule[];
    const txs = await prisma.transaction.findMany({
      where: { account: { userId }, category_locked: false, is_transfer: false },
      select: { id: true, counterparty: true, description: true, category: true, counterparty_iban: true, creditor_id: true, bu_date: true, amount: true },
    });
    const changes: { id: number; from: string | null; to: string }[] = [];
    for (const t of txs) {
      const r = categorizeWithRulesDetailed(t.description || '', t.counterparty || '', rules, { counterparty_iban: t.counterparty_iban, creditor_id: t.creditor_id });
      if (r.matched && r.category !== t.category) changes.push({ id: t.id, from: t.category, to: r.category });
    }
    if (!dryRun) {
      const byCat = new Map<string, number[]>();
      for (const c of changes) byCat.set(c.to, [...(byCat.get(c.to) || []), c.id]);
      for (const [category, ids] of byCat) {
        await prisma.transaction.updateMany({ where: { id: { in: ids } }, data: { category, category_source: 'rule' } });
      }
    }
    // Zusammenfassung je Wechsel
    const summary = new Map<string, number>();
    for (const c of changes) summary.set(`${c.from || '–'} → ${c.to}`, (summary.get(`${c.from || '–'} → ${c.to}`) || 0) + 1);
    res.json({
      changed: changes.length,
      applied: !dryRun,
      summary: [...summary.entries()].map(([change, count]) => ({ change, count })).sort((a, b) => b.count - a.count).slice(0, 20),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export { router as suggestionRouter };
