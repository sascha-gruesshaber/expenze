import { z } from 'zod';
import { prisma } from './prisma.js';
import { aiJson } from './aiProvider.js';
import { ensureCategoryExists } from './sqlHelpers.js';
import { HttpError, isCreditorId, nameTokens, nowIso as now, normIban, validIban } from './util.js';
import { nameKey, ownIdentity, ownSide, type OwnIdentity } from './ownAccounts.js';

// ── KI-Kategorievorschläge ──────────────────────────────────────────
//
// Offene Buchungen (Kategorie „Sonstiges“, nicht festgeschrieben, keine
// Umbuchung) werden nach Empfänger und Richtung gruppiert: Was jemand überweist,
// ist etwas anderes als das, was er bekommt. Für jede Gruppe gibt es höchstens
// einen gespeicherten Vorschlag. Abgelehnte oder bewusst belassene Gruppen
// kommen erst wieder, wenn neue Buchungen dazukommen.
// Buchungen mit eigenen Konten (IBAN oder Name des Inhabers) bleiben außen vor:
// Das sind Umbuchungen, keine Frage der Kategorie (siehe ownAccounts.ts). Hat der
// Nutzer „keine Umbuchung“ festgelegt, gibt es wieder einen Vorschlag, aber keine
// Regel auf den eigenen Namen.
// Kartenzahlungen über einen Zahlungsabwickler („DZ BANK AG“, „Nexi“) werden nach
// dem Händler im Verwendungszweck gruppiert, nicht nach dem Abwickler.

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

/**
 * Zahlungsabwickler: Unter ihrem Namen laufen Kartenzahlungen bei vielen Händlern, der Händler steht nur im
 * Verwendungszweck. Name, IBAN und Gläubiger-ID gehören dem Abwickler; eine Regel darauf träfe alle Händler.
 */
const PROCESSOR = /^(dz bank|nexi\b|adyen|payone|worldline|concardis|first data|telecash|elavon|evo payments|vr payment|global payments|unzer|computop|mollie)/i;
/** Verwendungszweck einer Kartenzahlung: „Händler/Ort/Land“ */
const CARD_PURPOSE = /^[^/]{3,40}\/[^/]{2,30}\/[A-Z]{2}(\/|\s|$)/;
/** „Empfänger“, der nur die Buchungsart nennt */
const NOT_A_PAYEE = /^(übertrag|uebertrag|umbuchung|gutschrift|lastschrift|überweisung|ueberweisung|dauerauftrag|kartenzahlung|abschluss|entgelt)$/i;

/**
 * Nennen zwei Schreibweisen denselben Händler? Das erste Wort ist gleich („DM Drogeriemarkt“ / „DM Fil. 2039“)
 * oder sie teilen ein längeres Wort („AGIP“ / „AGIP,Kaufbeuren“).
 */
function sameMerchant(a: string, b: string): boolean {
  const first = (s: string) => s.toLowerCase().split(/[^a-z0-9äöüß]+/).filter(Boolean)[0];
  if (first(a) === first(b)) return true;
  const words = (s: string) => nameTokens(s).filter(t => t.length >= 4 && t !== 'gmbh');
  const other = new Set(words(b));
  return words(a).some(t => other.has(t));
}

/** Der Händler am Anfang des Verwendungszwecks, ohne Ort, Terminal- und Filialnummern. */
function merchantInPurpose(purpose: string | null): string | null {
  const head = (purpose || '').trim().split('/')[0]
    .replace(/\s{2,}.*$/, '')
    .replace(/\s+GIR(\s+\d+)?$/i, '')
    .replace(/(\s+\d+)+$/, '')
    .replace(/\s+/g, ' ').trim();
  return /[A-Za-zÄÖÜäöüß]{3}/.test(head) && head.length <= 40 ? head : null;
}

/**
 * Läuft die Buchung über einen Zahlungsabwickler, ist der Händler aus dem Verwendungszweck der eigentliche
 * Empfänger. Abwickler sind die bekannten Namen, außerdem jeder Empfänger ohne IBAN und Gläubiger-ID, dessen
 * Verwendungszweck wie eine Kartenzahlung aussieht und jemand anderen nennt.
 */
export function merchantVia(tx: Pick<OpenTx, 'counterparty' | 'purpose' | 'counterparty_iban' | 'creditor_id'>): string | null {
  const cp = (tx.counterparty || '').replace(/\s+/g, ' ').trim();
  const merchant = cp ? merchantInPurpose(tx.purpose) : null;
  if (!merchant) return null;
  if (PROCESSOR.test(cp)) return merchant;
  if (tx.counterparty_iban || tx.creditor_id || !CARD_PURPOSE.test((tx.purpose || '').trim())) return null;
  return sameMerchant(cp, merchant) ? null : merchant;
}

/** Name, unter dem die Gruppe einer Buchung läuft: der Händler hinter einem Abwickler, sonst der Empfänger. */
const payeeOf = (tx: OpenTx) => merchantVia(tx) || tx.counterparty;

export function groupKeyOf(tx: Pick<OpenTx, 'counterparty' | 'description' | 'direction' | 'purpose' | 'counterparty_iban' | 'creditor_id'>): string {
  const dir = tx.direction === 'credit' ? 'in' : 'out';
  const merchant = merchantVia(tx);
  if (merchant) return `via:${merchant.toLowerCase()}|${dir}`;
  const cp = (tx.counterparty || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (cp) return `cp:${cp}|${dir}`;
  const d = (tx.description || '').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 30);
  return `desc:${d || 'unbekannt'}|${dir}`;
}

async function loadOpenTransactions(userId: string): Promise<OpenTx[]> {
  const [txs, own] = await Promise.all([
    prisma.transaction.findMany({
      where: { account: { userId }, category: FALLBACK, category_locked: false, is_transfer: false },
      select: { id: true, counterparty: true, description: true, purpose: true, amount: true, direction: true, bu_date: true, counterparty_iban: true, creditor_id: true, transfer_locked: true },
      orderBy: { bu_date: 'desc' },
    }),
    ownIdentity(userId),
  ]);
  return txs.filter(tx => tx.transfer_locked || !ownSide(own, tx));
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

/**
 * Wem eine Gläubiger-ID oder IBAN in den Buchungen des Nutzers gehört: Kennung → Namen.
 * Zahlungsdienstleister ziehen unter einer Kennung für viele Händler ein; so eine Kennung taugt nicht als Regel.
 */
async function identifierOwners(userId: string) {
  const rows = await prisma.transaction.groupBy({
    by: ['counterparty', 'counterparty_iban', 'creditor_id'],
    where: { account: { userId }, OR: [{ counterparty_iban: { not: null } }, { creditor_id: { not: null } }] },
  });
  const owners = new Map<string, Set<string>>();
  const add = (id: string | null, name: string | null) => {
    if (!id) return;
    const set = owners.get(id) || new Set<string>();
    set.add(nameKey(name));
    owners.set(id, set);
  };
  for (const r of rows) {
    add(validIban(r.counterparty_iban), r.counterparty);
    add(creditorIdOf(r.creditor_id), r.counterparty);
  }
  return owners;
}

const creditorIdOf = (s: string | null) => (isCreditorId(s) ? normIban(s!) : null);

export interface RuleProposal {
  match_field: string;
  match_type: string;
  pattern: string;
  direction: 'debit' | 'credit';
  label: string;
  /** Lohnt sich eine Regel? Bei einer einzelnen Zahlung ohne Lastschriftmandat eher nicht. */
  recurring: boolean;
}

/**
 * Regel für eine Gruppe, in dieser Reihenfolge: Gläubiger-ID, IBAN, genauer Name. Eine Kennung zählt nur,
 * wenn alle Buchungen der Gruppe sie tragen und sie bei keinem anderen Empfänger vorkommt. Der Name gilt
 * genau („ist“), nicht als Wortteil, und die Regel nur für die Richtung der Gruppe.
 */
function ruleProposal(txs: OpenTx[], counterparty: string, groupKey: string, owners: Map<string, Set<string>>, own: OwnIdentity): RuleProposal {
  const direction = groupKey.endsWith('|in') ? 'credit' : 'debit';
  const side = direction === 'credit' ? 'Einnahmen' : 'Ausgaben';
  const none: RuleProposal = { match_field: 'counterparty', match_type: 'exact', pattern: '', direction, label: '', recurring: false };
  // Über einen Abwickler: Es bleibt nur der Händler im Text, und nur, wenn er in jeder Buchung so steht
  if (groupKey.startsWith('via:')) {
    const inText = txs.every(t => (t.description || '').toLowerCase().includes(counterparty.toLowerCase()));
    if (!inText) return none;
    return { match_field: 'description', match_type: 'keyword', pattern: counterparty, direction, label: `${side}, Beschreibung enthält „${counterparty}“`, recurring: txs.length > 1 };
  }
  // Abwickler ohne erkennbaren Händler: gar keine Regel
  if (PROCESSOR.test(counterparty.trim())) return none;
  const only = (ids: (string | null)[]) => {
    const set = new Set(ids);
    const id = set.size === 1 ? [...set][0] : null;
    return id && (owners.get(id)?.size ?? 1) <= 1 ? id : null;
  };
  const creditor = only(txs.map(t => creditorIdOf(t.creditor_id)));
  if (creditor) return { match_field: 'creditor_id', match_type: 'keyword', pattern: creditor, direction, label: `Gläubiger-ID ${creditor}`, recurring: true };
  const recurring = txs.length > 1;
  const iban = only(txs.map(t => validIban(t.counterparty_iban)));
  if (iban) return { match_field: 'counterparty_iban', match_type: 'keyword', pattern: iban, direction, label: `${side} mit IBAN ${iban}`, recurring };
  // Gruppe ohne Empfänger: Sie ist über den Anfang der Beschreibung gebildet, also muss die Regel dort suchen
  if (groupKey.startsWith('desc:')) {
    const start = (txs[0]?.description || '').trim().slice(0, 30).trim();
    return { match_field: 'description', match_type: 'keyword', pattern: start, direction, label: `${side}, Beschreibung enthält „${start}“`, recurring };
  }
  // Der eigene Name steht bei Umbuchungen auf jedes eigene Konto, und eine Buchungsart ist kein Empfänger:
  // keine Regel (leeres Muster)
  if (ownSide(own, { counterparty }) === 'name' || NOT_A_PAYEE.test(counterparty.trim())) return none;
  return { match_field: 'counterparty', match_type: 'exact', pattern: counterparty.replace(/\s+/g, ' ').trim(), direction, label: `${side}, Empfänger ist „${counterparty}“`, recurring };
}

/** Sparen und Umbuchen sind keine Kategorien: Das ergibt sich aus den eigenen Konten. */
const NOT_A_CATEGORY = /spar|geldanlage|anlage\b|umbuchung|übertrag|uebertrag|transfer|depot|tagesgeld/i;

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
- "richtung" beachten: Eine Einnahme ist nie eine Ausgabenkategorie wie Bankgebühren oder Kleidung, außer es ist erkennbar eine Erstattung. Erstattungen gehören in die Kategorie der ursprünglichen Ausgabe.
- Überweisungen auf eigene Konten, Sparpläne, Tagesgeld und Depot sind keine Kategorie. Schlage dafür weder eine vorhandene noch eine neue Kategorie vor, sondern "${FALLBACK}".
- Der Buchungstyp ("Gutschrift", "Überweisung", "Dauerauftrag", "Entgelt") sagt nichts über die Kategorie.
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
        const debit = !g.key.endsWith('|in');
        return {
          index: idx,
          empfaenger: payeeOf(first) || '(ohne Namen)',
          richtung: debit ? 'Ausgabe' : 'Einnahme',
          anzahl: g.txs.length,
          betraege: [...new Set(amounts.map(a => a.toFixed(2)))].slice(0, 4).map(a => `${a} €`),
          rhythmus: detectRhythm(g.txs.map(t => t.bu_date)) || undefined,
          // Über einen Abwickler gehört die Gläubiger-ID dem Abwickler, nicht dem Händler
          glaeubiger_id: g.key.startsWith('via:') ? undefined : first.creditor_id || undefined,
          verwendungszweck: [...new Set(g.txs.map(t => (t.purpose || t.description || '').slice(0, 90)))].slice(0, 3),
        };
      });

      let parsed: z.infer<typeof AiResult> | null = null;
      try {
        parsed = AiResult.parse(await aiJson(userId, buildPrompt(entries, categories, examples)));
      } catch (err: any) {
        state.error = err.message || 'KI-Anfrage fehlgeschlagen';
        if (/API-Key|401|403|Keine Adresse|antwortet nicht/.test(state.error!)) break; // sinnlos, weiterzumachen
        continue;
      }

      for (const r of parsed.results) {
        const g = chunk[r.index];
        if (!g) continue;
        const first = g.txs[0];
        const isNew = !categories.includes(r.category.trim());
        // Eine neue Kategorie fürs Sparen oder Umbuchen legt die KI nicht an
        const category = isNew && NOT_A_CATEGORY.test(r.category) ? FALLBACK : r.category.trim();
        const debit = !g.key.endsWith('|in');
        const data = {
          counterparty: payeeOf(first) || (first.description || '').slice(0, 40) || 'unbekannt',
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

/** Offene Vorschläge mit ihren Buchungen, dazu wie viele offene Gruppen noch keinen Vorschlag haben. */
export async function listSuggestions(userId: string) {
  const groups = groupTransactions(await loadOpenTransactions(userId));
  const suggestions = await prisma.categorySuggestion.findMany({
    where: { userId, status: 'pending' },
    orderBy: [{ tx_count: 'desc' }, { id: 'asc' }],
  });
  const [owners, own] = await Promise.all([identifierOwners(userId), ownIdentity(userId)]);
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
        rule: ruleProposal(txs, s.counterparty, s.group_key, owners, own),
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
  return { items, unsuggested, open_groups: groups.size, run: runs.get(userId) ?? null };
}

export async function suggestionTransactions(userId: string, id: number) {
  const s = await prisma.categorySuggestion.findFirst({ where: { id, userId } });
  if (!s) throw new HttpError(404, 'Vorschlag nicht gefunden');
  return (await loadOpenTransactions(userId)).filter(t => groupKeyOf(t) === s.group_key);
}

export const Decision = z.object({
  action: z.enum(['accept', 'reject', 'keep']),
  category: z.string().optional(),
  create_rule: z.boolean().optional(),
});

/** Entscheidung über einen Vorschlag. Wirkt auf alle aktuell offenen Buchungen der Gruppe. */
export async function decideSuggestion(userId: string, id: number, input: z.infer<typeof Decision>) {
  const s = await prisma.categorySuggestion.findFirst({ where: { id, userId } });
  if (!s) throw new HttpError(404, 'Vorschlag nicht gefunden');
  if (input.action === 'accept') {
    const wanted = (input.category || s.suggested_category).trim();
    if (!wanted || wanted === FALLBACK) throw new HttpError(400, 'Bitte wähl eine Kategorie');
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
    if (!category || category === FALLBACK) throw new HttpError(400, 'Bitte wähl eine Kategorie');
    await ensureCategoryExists(category, userId);
    const changedByUser = category !== s.suggested_category;
    const r = await prisma.transaction.updateMany({
      where: { id: { in: ids } },
      data: { category, category_source: changedByUser ? 'user' : 'ai', category_locked: true },
    });
    updated = r.count;
    if (input.create_rule) {
      const rule = ruleProposal(txs, s.counterparty, s.group_key, await identifierOwners(userId), await ownIdentity(userId));
      const exists = await prisma.categoryRule.findFirst({
        where: { userId, pattern: rule.pattern, match_field: rule.match_field, OR: [{ direction: null }, { direction: rule.direction }] },
      });
      if (!exists && rule.pattern && txs.length) {
        await prisma.categoryRule.create({
          data: { category, pattern: rule.pattern, match_field: rule.match_field, match_type: rule.match_type, direction: rule.direction, priority: 50, is_default: false, created_at: now(), userId },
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
