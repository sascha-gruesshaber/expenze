/**
 * KI-Aufrufe für den PDF-Import: unabhängige Auslesung durch mehrere Modelle (Gegenprüfung)
 * und das Schreiben/Reparieren von Parser-Skripten. Alle Aufrufe laufen ausschließlich über
 * Anbieter mit Zero Data Retention (ZDR); Modelle ohne ZDR werden abgelehnt.
 */
import { prisma } from './prisma.js';
import { OPENROUTER_BASE, fetchZdrModelIds, getApiKeyForUser } from './ai.js';
import { layoutToText, type PdfLayout } from './parsers/pdfLayout.js';
import { validateResult, SCRIPT_HELPERS, type ScriptResult } from './parsers/pdfScript.js';
import { sanitizeAnchors, type LayoutAnchor } from './parsers/pdfAnchors.js';

// ── Einstellungen ────────────────────────────────────────────────────

/** Voreinstellung: drei günstige ZDR-Modelle, die in Tests alle vier Beispiel-Auszüge exakt gelesen haben (unterschiedliche Modelle, damit Fehler unabhängig sind). */
export const DEFAULT_VERIFY_MODELS = ['google/gemini-3.1-flash-lite', 'google/gemma-4-31b-it', 'openai/gpt-6-luna'];
export const DEFAULT_SCRIPT_MODEL = 'openai/gpt-6-luna';
export const DEFAULT_PROOFS_REQUIRED = 5;
export const DEFAULT_SPOT_CHECK_EVERY = 5;

export interface PdfAiSettings {
  verifyModels: string[];
  scriptModel: string;
  proofsRequired: number;
  /** jeder n-te reine Skript-Import wird zusätzlich von den Modellen gegengeprüft (0 = nie) */
  spotCheckEvery: number;
}

export async function getPdfAiSettings(userId: string): Promise<PdfAiSettings> {
  const rows = await prisma.setting.findMany({ where: { userId, key: { in: ['pdf_verify_models', 'pdf_script_model', 'pdf_proofs_required', 'pdf_spot_check_every'] } } });
  const get = (k: string) => rows.find(r => r.key === k)?.value;
  let verifyModels = DEFAULT_VERIFY_MODELS;
  try { const v = JSON.parse(get('pdf_verify_models') || 'null'); if (Array.isArray(v) && v.length >= 2) verifyModels = v.map(String); } catch { /* Standard */ }
  const int = (v: string | undefined, d: number, min: number, max: number) => {
    const n = parseInt(v ?? '', 10);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d;
  };
  return {
    verifyModels,
    scriptModel: get('pdf_script_model') || DEFAULT_SCRIPT_MODEL,
    proofsRequired: int(get('pdf_proofs_required'), DEFAULT_PROOFS_REQUIRED, 1, 10),
    spotCheckEvery: int(get('pdf_spot_check_every'), DEFAULT_SPOT_CHECK_EVERY, 0, 100),
  };
}

// ── ZDR-Aufruf ───────────────────────────────────────────────────────

export interface ModelReply { content: string; cost_usd: number; model: string }

export class NoApiKeyError extends Error {
  constructor() { super('Kein OpenRouter API-Key hinterlegt. Bitte in den Einstellungen eintragen.'); }
}

export async function callZdrModel(userId: string, model: string, prompt: string, opts: { json?: boolean; maxTokens?: number; timeoutMs?: number } = {}): Promise<ModelReply> {
  const apiKey = await getApiKeyForUser(userId);
  if (!apiKey) throw new NoApiKeyError();
  const zdr = await fetchZdrModelIds();
  if (zdr.size > 0 && !zdr.has(model)) {
    throw new Error(`Modell ${model} wird von keinem Anbieter mit Zero Data Retention angeboten`);
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    let res: Response;
    try {
      res = await fetch(`${OPENROUTER_BASE}/chat/completions`, {
      method: 'POST',
      signal: AbortSignal.timeout(opts.timeoutMs ?? 240_000),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0,
        max_tokens: opts.maxTokens ?? 32000,
        ...(opts.json ? { response_format: { type: 'json_object' } } : {}),
        // Nur Anbieter ohne Datenspeicherung und ohne Training auf den Daten
        provider: { zdr: true, data_collection: 'deny' },
        usage: { include: true },
      }),
      });
    } catch (err: any) {
      if (err?.name === 'TimeoutError') throw new Error(`${model}: keine Antwort innerhalb von ${Math.round((opts.timeoutMs ?? 240_000) / 1000)} s`);
      throw new Error(`${model}: ${err?.message || err}`);
    }
    if ((res.status === 429 || res.status >= 500) && attempt < 2) {
      await new Promise(r => setTimeout(r, 1500 * 2 ** attempt));
      continue;
    }
    if (!res.ok) {
      const text = (await res.text()).slice(0, 300);
      throw new Error(`${model}: OpenRouter-Fehler ${res.status} ${text}`);
    }
    const data: any = await res.json();
    const content: string = data.choices?.[0]?.message?.content || '';
    if (!content.trim()) throw new Error(`${model}: leere Antwort`);
    return { content, cost_usd: Number(data.usage?.cost) || 0, model };
  }
  throw new Error(`${model}: zu viele Wiederholungen`);
}

// ── Auslesung durch ein Modell (Gegenprüfung) ────────────────────────

const MAX_CHUNK_CHARS = 60_000;

function extractionPrompt(text: string, part?: { i: number; n: number }): string {
  return `Du liest einen deutschen Bank-Kontoauszug. Der Text stammt aus einem PDF; Spalten sind durch Leerzeichen ausgerichtet.
Gib ALLE Buchungen und die Salden als JSON zurück, exakt in diesem Format:

{"account":{"iban":"DE..."|null,"account_number":"..."|null,"bank":"..."|null,"holder":"..."|null},
 "opening_balance": Zahl|null,
 "closing_balance": Zahl|null,
 "transactions":[{"date":"YYYY-MM-DD","value_date":"YYYY-MM-DD"|null,"amount":-12.34,"counterparty":"...","purpose":"...","type":"...","iban":"..."|null}]}

Regeln:
- amount mit Vorzeichen: Belastung/Soll/"S"/Minus = negativ, Gutschrift/Haben/"H"/Plus = positiv. Im JSON Punkt als Dezimaltrenner, keine Tausenderpunkte.
- date = Buchungstag. Fehlt das Jahr ("01.07."), leite es aus dem Auszug ab (Zeitraum, Auszugsdatum, alter Kontostand) und beachte den Jahreswechsel Dezember→Januar.
- opening_balance = Kontostand zu Beginn des Auszugs (alter Kontostand, Anfangssaldo, Kontostand am Vortag), closing_balance = Kontostand am Ende (neuer Kontostand, Endsaldo). Mit Vorzeichen (Soll = negativ).
- Überträge, Zwischensummen, Seitenüberträge und Kontostandszeilen sind KEINE Buchungen.
- Seitenwechsel: Übertragszeile, Fußzeile und der Kopf der nächsten Seite (Bankname, Anschrift, BLZ, Kontonummer, Spaltenüberschriften) gehören NICHT in purpose oder counterparty der Buchung davor. Geht eine Buchung auf der nächsten Seite weiter, lies dort nach dem Seitenkopf weiter.
- counterparty = Name von Empfänger bzw. Auftraggeber; purpose = Verwendungszweck (höchstens 140 Zeichen); type = Buchungsart (z. B. Lastschrift, Gutschrift, Kartenzahlung).
- Jede Buchung genau einmal, in der Reihenfolge des Auszugs.
${part ? `- Dies ist Teil ${part.i} von ${part.n} des Auszugs. Gib opening_balance nur an, wenn der Anfangssaldo in diesem Teil steht, closing_balance nur, wenn der Endsaldo in diesem Teil steht, sonst null.\n` : ''}- Antworte NUR mit dem JSON.

Kontoauszug:
${text}`;
}

function parseJsonReply(content: string): any {
  const cleaned = content.replace(/^```(?:json)?\s*/m, '').replace(/```\s*$/m, '');
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('keine JSON-Antwort');
  return JSON.parse(cleaned.slice(start, end + 1));
}

/** Einen Auszug von einem Modell auslesen lassen (bei sehr langen Auszügen seitenweise). */
export async function extractWithModel(userId: string, model: string, layout: PdfLayout): Promise<{ result: ScriptResult; cost_usd: number }> {
  const text = layoutToText(layout);
  const chunks: string[] = [];
  if (text.length <= MAX_CHUNK_CHARS) chunks.push(text);
  else {
    let cur = '';
    for (const page of text.split(/(?==== Seite \d+ ===)/)) {
      if (cur && cur.length + page.length > MAX_CHUNK_CHARS) { chunks.push(cur); cur = ''; }
      cur += page;
    }
    if (cur) chunks.push(cur);
  }
  let cost = 0;
  const parts: ScriptResult[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const reply = await callZdrModel(userId, model, extractionPrompt(chunks[i], chunks.length > 1 ? { i: i + 1, n: chunks.length } : undefined), { json: true });
    cost += reply.cost_usd;
    parts.push(validateResult(parseJsonReply(reply.content)));
  }
  const first = parts[0];
  const result: ScriptResult = {
    account: first.account,
    opening_balance: parts.find(p => p.opening_balance != null)?.opening_balance ?? null,
    closing_balance: [...parts].reverse().find(p => p.closing_balance != null)?.closing_balance ?? null,
    transactions: parts.flatMap(p => p.transactions),
  };
  return { result, cost_usd: cost };
}

// ── Skript schreiben / reparieren ────────────────────────────────────

/** Kompakte Zeilenliste mit x-Positionen, damit das Modell Spalten exakt adressieren kann. */
export function layoutForCoder(layout: PdfLayout, maxLines = 1400): string {
  return layout.lines.slice(0, maxLines)
    .map((l, i) => `${i} p${l.page} y${Math.round(l.y)} ${l.items.map(it => `[${Math.round(it.x)}-${Math.round(it.x2)}]${it.text}`).join(' ')}`)
    .join('\n');
}

function referenceForCoder(r: ScriptResult): string {
  return JSON.stringify({
    account: r.account,
    opening_balance: r.opening_balance,
    closing_balance: r.closing_balance,
    transactions: r.transactions.map(t => ({ date: t.date, amount: t.amount, counterparty: t.counterparty, type: t.type })),
  });
}

const CONTRACT = `Schreibe ein JavaScript (ES2020, läuft in einer Sandbox ohne require/fetch/Node-APIs) mit einer Funktion

  function parse(doc) { ... return result; }

Eingabe doc = { pages: Zahl, width: Seitenbreite in pt, lines: [ { page, y, text, items: [ { x, x2, text } ] } ] }
- lines sind alle Textzeilen in Lesereihenfolge (Seite für Seite, oben nach unten).
- items sind die Textstücke einer Zeile mit linker (x) und rechter (x2) Kante in pt; daran erkennst du Spalten (z. B. Soll/Haben).
- text ist die Zeile als String, Spalten durch mehrere Leerzeichen getrennt.

Rückgabe result = {
  account: { iban, account_number, bank, holder },   // aus dem Kopf des Auszugs, sonst null
  opening_balance: Zahl|null,   // Anfangssaldo mit Vorzeichen
  closing_balance: Zahl|null,   // Endsaldo mit Vorzeichen
  transactions: [ { date: "YYYY-MM-DD", value_date: "YYYY-MM-DD"|null, amount: Zahl (negativ = Soll/Ausgabe),
                    counterparty, purpose, type, iban, creditor_id, mandate_reference, balance_after } ]
}

Diese Hilfsfunktionen sind bereits definiert und sollen benutzt werden:
${SCRIPT_HELPERS}`;

const CODER_RULES = `Anforderungen:
- Das Skript muss für ALLE Auszüge dieses Bank-Layouts funktionieren (andere Monate, andere Jahre, mehr Seiten), nicht nur für diesen einen.
- KEINE Werte aus diesem Auszug fest einbauen (keine Beträge, Daten, Namen, IBANs, Kontonummern, Zeilennummern). Erkenne alles über Muster und Spaltenpositionen.
- Das Jahr aus dem Dokument ableiten (Auszugsdatum, Zeitraum, alter Kontostand); Jahreswechsel Dezember→Januar beachten.
- Mehrzeilige Buchungen: Folgezeilen gehören zur vorherigen Buchung (Empfänger, Verwendungszweck, IBAN, Gläubiger-ID, Mandatsreferenz).
- Seitenköpfe, Fußzeilen, Überträge, Zwischensummen und Kontostandszeilen sind keine Buchungen und beenden keine Buchung fälschlich mit fremdem Text.
- Robust gegen leicht verschobene x-Positionen (Toleranz ein paar pt) und Seitenwechsel mitten in einer Buchung.
- Die Saldo-Probe muss aufgehen: opening_balance + Summe(amount) = closing_balance.
- Defensiv: Findet das Skript die erwarteten Merkmale des Layouts nicht (Spaltenüberschriften, Saldozeilen, Datumsformat), wirft es einen Fehler (throw new Error("Layout unbekannt: …")) statt ein halbes Ergebnis zu liefern.

Antworte in genau zwei Blöcken:
1. \`\`\`javascript mit dem vollständigen Skript (Funktion parse, eigene Hilfsfunktionen erlaubt)
2. \`\`\`json mit {"name": "Bankname + Kontoart, z. B. Sparkasse Musterstadt Girokonto", "keywords": ["2-4 Begriffe, die in JEDEM Auszug dieser Bank und dieses Layouts vorkommen und es von anderen Banken unterscheiden"], "anchors": [...]}
   keywords: Mindestens ein Begriff ist der Name der Bank genau so, wie er im Text steht (z. B. "Sparkasse Musterstadt"); dazu typische Spaltenüberschriften oder feste Formulierungen.
   Keine allgemeinen Wörter wie "Kontoauszug", "Girokonto", "Buchung", "Betrag", "Datum", "IBAN" allein; keine persönlichen Daten, keine Zahlen.
   anchors: 3-6 Layout-Merkmale, an denen wir erkennen, dass die Bank ihr Layout geändert hat, bevor das Skript falsch liest.
   Überlege, worauf dein Skript sich verlässt, und beschreibe genau das: Spaltenüberschriften an ihrer Position, Saldozeilen, das Format
   einer Buchungszeile (Datum vorne, Betrag mit S/H rechts o. ä.). Jedes Merkmal muss in JEDEM Auszug dieses Layouts vorkommen.
   Format: {"pattern": "regulärer Ausdruck für den Text EINES Textstücks", "x_min": linke Kante von, "x_max": linke Kante bis (pt, ein paar pt Luft, oder null), "description": "kurz, deutsch"}
   Beispiel: {"pattern": "^Soll$", "x_min": 470, "x_max": 500, "description": "Spalte Soll rechts"}, {"pattern": "^\\\\d{2}\\\\.\\\\d{2}\\\\.$", "x_min": 50, "x_max": 70, "description": "Buchungsdatum TT.MM. am linken Rand"}
   Keine Jahreszahlen, Beträge, Namen oder Kontonummern in den Mustern.`;

/** Begriffe, die in fast jedem Kontoauszug stehen und daher kein Layout erkennen. */
const GENERIC_KEYWORDS = new Set([
  'kontoauszug', 'girokonto', 'konto', 'buchung', 'buchungen', 'betrag', 'datum', 'iban', 'bic', 'valuta', 'wert', 'saldo',
  'kontostand', 'umsätze', 'umsatz', 'soll', 'haben', 'eur', 'euro', 'seite', 'kontonummer', 'verwendungszweck', 'zahlungsempfänger',
  'auftraggeber', 'buchungstag', 'wertstellung', 'text', 'vorgang', 'empfänger',
]);

export interface ScriptDraft { script: string; name: string; keywords: string[]; anchors: LayoutAnchor[]; cost_usd: number; model: string }

function parseCoderReply(content: string, model: string, cost: number): ScriptDraft {
  const code = content.match(/```(?:javascript|js)\s*\n([\s\S]*?)```/i)?.[1]
    ?? content.match(/```\s*\n([\s\S]*?function\s+parse[\s\S]*?)```/)?.[1];
  if (!code || !/function\s+parse\s*\(/.test(code)) throw new Error(`${model}: Antwort enthält kein Skript mit function parse(doc)`);
  let name = 'PDF-Kontoauszug';
  let keywords: string[] = [];
  let anchors: LayoutAnchor[] = [];
  const json = content.match(/```json\s*\n([\s\S]*?)```/i)?.[1];
  if (json) {
    try {
      const meta = JSON.parse(json);
      if (typeof meta.name === 'string' && meta.name.trim()) name = meta.name.trim().slice(0, 80);
      if (Array.isArray(meta.keywords)) keywords = meta.keywords.map(String);
      anchors = sanitizeAnchors(meta.anchors);
    } catch { /* Metadaten optional */ }
  }
  // Keine persönlichen Daten als Erkennungsmerkmal (lange Ziffernfolgen, IBANs)
  keywords = keywords.map(k => k.trim())
    .filter(k => k.length >= 3 && k.length <= 60 && !/\d{4,}/.test(k) && !/\bDE\d{2}/.test(k) && !GENERIC_KEYWORDS.has(k.toLowerCase()))
    .slice(0, 4);
  // Sonst den Banknamen aus dem Namen als Erkennung nehmen (erste zwei Wörter, z. B. "Sparkasse Musterstadt")
  if (!keywords.length && name !== 'PDF-Kontoauszug') keywords = [name.split(/\s+/).slice(0, 2).join(' ')];
  return { script: code.trim(), name, keywords, anchors, cost_usd: cost, model };
}

export interface CoderSample { label: string; layout: PdfLayout; reference: ScriptResult }

export async function writeScript(userId: string, model: string, samples: CoderSample[]): Promise<ScriptDraft> {
  const main = samples[0];
  const others = samples.slice(1, 3);
  const prompt = `Du entwickelst einen Parser für PDF-Kontoauszüge einer Bank.

${CONTRACT}

Auszug "${main.label}" (Format: Zeilennummer, Seite, y, dann [x-x2]Text je Textstück):
${layoutForCoder(main.layout)}

Erwartetes Ergebnis für diesen Auszug (von mehreren Modellen unabhängig bestätigt; Texte gekürzt):
${referenceForCoder(main.reference)}
${others.map(o => `\nWeiterer Auszug desselben Layouts "${o.label}" (zum Verallgemeinern; erwartet ${o.reference.transactions.length} Buchungen, Anfangssaldo ${o.reference.opening_balance}, Endsaldo ${o.reference.closing_balance}):\n${layoutForCoder(o.layout, 400)}\n`).join('')}
${CODER_RULES}`;
  const reply = await callZdrModel(userId, model, prompt, { maxTokens: 24000 });
  return parseCoderReply(reply.content, model, reply.cost_usd);
}

export interface RepairCase { label: string; layout: PdfLayout; reference?: ScriptResult | null; problem: string }

export async function repairScript(userId: string, model: string, script: string, cases: RepairCase[], passing: string[], anchors: LayoutAnchor[] = []): Promise<ScriptDraft> {
  const shown = cases.slice(0, 3);
  const prompt = `Du verbesserst einen Parser für PDF-Kontoauszüge einer Bank.

${CONTRACT}

Aktuelles Skript:
\`\`\`javascript
${script}
\`\`\`
${anchors.length ? `\nBisherige Layout-Merkmale (anpassen, falls sie für die abweichenden Auszüge nicht mehr gelten):\n${JSON.stringify(anchors)}\n` : ''}
${passing.length ? `Bei diesen Auszügen ist das Ergebnis bereits korrekt und muss korrekt bleiben: ${passing.join(', ')}\n` : ''}
Bei diesen Auszügen stimmt das Ergebnis nicht:
${shown.map(c => `\n### ${c.label}\nProblem:\n${c.problem}\n\nZeilen (Zeilennummer, Seite, y, [x-x2]Text):\n${layoutForCoder(c.layout)}\n${c.reference ? `\nErwartetes Ergebnis (von mehreren Modellen bestätigt):\n${referenceForCoder(c.reference)}\n` : ''}`).join('\n')}

Finde die Ursache im Skript und korrigiere sie, ohne die korrekten Fälle zu verschlechtern.

${CODER_RULES}`;
  const reply = await callZdrModel(userId, model, prompt, { maxTokens: 24000 });
  return parseCoderReply(reply.content, model, reply.cost_usd);
}

/**
 * Prüft, ob ein Skript Werte aus den Referenzen fest eingebaut hat (Auswendiglernen statt Parsen).
 * Liefert eine Beschreibung des Problems oder null.
 */
export function hardcodingProblem(script: string, refs: ScriptResult[]): string | null {
  const hits = new Set<string>();
  const esc = (s: string) => s.replace(/[.]/g, '\\.');
  // Alle Schreibweisen, in denen ein Skript einen Betrag fest einbauen könnte: 1.234,50 / 1234,50 / 1234.50 / 1234.5 / 123450 (Cent)
  const check = (value: number | null | undefined) => {
    if (value == null) return;
    const abs = Math.abs(value);
    if (abs < 10) return;
    const de = abs.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const forms = new Set([de, de.replace(/\./g, ''), abs.toFixed(2), String(abs)]);
    if (abs >= 100) forms.add(String(Math.round(abs * 100)));
    // Glatte Beträge („100“) stehen auch sonst im Code: nur mit Nachkommastellen oder ab vier Stellen werten
    if (Number.isInteger(abs) && abs < 1000) forms.delete(String(abs));
    for (const f of forms) {
      if (new RegExp(`(?<![\\d.,])${esc(f)}(?![\\d])`).test(script)) { hits.add(de); return; }
    }
  };
  for (const r of refs) {
    for (const t of r.transactions) check(t.amount);
    check(r.opening_balance);
    check(r.closing_balance);
  }
  if (hits.size >= 3) return `Das Skript enthält Beträge aus dem Auszug als feste Werte (${[...hits].slice(0, 5).join(', ')}). Es muss die Werte aus doc lesen, nicht fest einbauen.`;
  return null;
}
