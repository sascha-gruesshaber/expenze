import { prisma } from './prisma.js';
import { Prisma } from '../generated/prisma/client.js';
import { parseFile, detectTemplates } from './parsers/parseFile.js';
import { invalidateTemplateCache } from './parsers/registry.js';
import { categorizeWithRulesDetailed, computeHash, type DbCategoryRule, type ParsedTransaction, type BankTemplateConfig } from './parsers/types.js';
import { detectTransfers, promoteImportedVirtualAccounts } from './flows.js';
import { readPdfForImport, toParsedTransactions, type PdfReadInfo } from './pdfLearning.js';
import { archiveImport, sha256 } from './archive.js';
import type { StatementInfo } from './parsers/pdfScript.js';
import { getSetting } from './settings.js';
import { isDateAsNumber, normIban, nowIso as now, splitIbanField } from './util.js';

// ── Import-Jobs ──────────────────────────────────────────────────────
//
// Jeder Upload wird als ImportLog-Zeile mit Status gespeichert und von einem
// Worker im Serverprozess abgearbeitet. Damit überlebt ein Import das Schließen
// des Tabs und einen Server-Neustart.
//
//   queued ──parse──▶ conflict | ai_consent | template_choice | needs_review | confirmed | error
//   template_choice: eine geprüfte PDF-Vorlage passt; der Nutzer entscheidet Vorlage oder weiter KI
//   confirmed ──import──▶ importing ──▶ done | error
//   (jederzeit vor done) ──▶ discarded

export type ImportStatus =
  | 'queued' | 'parsing' | 'conflict' | 'ai_consent' | 'template_choice' | 'needs_review'
  | 'confirmed' | 'importing' | 'done' | 'error' | 'discarded';

export const ATTENTION_STATUSES: ImportStatus[] = ['conflict', 'ai_consent', 'template_choice', 'needs_review'];

/** consent_reason eines Jobs, der auf die Entscheidung zu einer PDF-Vorlage wartet */
export const templateReason = (parserId: number) => `template:${parserId}`;
/** consent_reason: diesen Auszug ohne Rückfrage per KI lesen */
export const AI_ONCE_REASON = 'pdf_ai_once';
/** consent_reason: wie 'pdf' (wartet auf die KI-Zustimmung), danach aber ohne Rückfrage zur Vorlage */
export const AI_ONCE_CONSENT = 'pdf_once';

/** Wartende Importe einer Vorlage wieder einreihen (nach Freischalten oder „weiter mit KI“). */
export async function resumeTemplateJobs(userId: string, parserId: number) {
  await prisma.importLog.updateMany({
    where: { userId, status: 'template_choice', consent_reason: templateReason(parserId) },
    data: { status: 'queued', consent_reason: null, updated_at: now() },
  });
  kickWorker();
}
export const ACTIVE_STATUSES: ImportStatus[] = ['queued', 'parsing', 'confirmed', 'importing'];

export interface StoredPreview {
  transactions: (ParsedTransaction & { isDuplicate: boolean })[];
  accountInfo?: { accountNumber?: string; iban?: string; bankName?: string; holder?: string };
  generatedConfig?: { config: BankTemplateConfig; bankName: string };
  /** Wie ein PDF gelesen wurde (Skript oder Gegenprüfung durch Modelle) */
  pdfInfo?: PdfReadInfo;
  /** Überschrift und Zeitraum aus dem Auszug, für das Archiv */
  statement?: StatementInfo;
}

// Live-Fortschritt beim Einfügen (nur im Speicher; der Endstand steht in der DB)
const progress = new Map<number, { processed: number; total: number }>();

export function getProgress(id: number) {
  return progress.get(id);
}


// ── Deduplizierung ───────────────────────────────────────────────────

/** Formatübergreifender Schlüssel: Konto + Datum + Betrag + Richtung. */
export function computeDedupKey(tx: {
  iban: string | null;
  account_number: string;
  bu_date: string | null;
  amount: number;
  direction: string;
}): string {
  const rawAccount = (tx.iban || tx.account_number || '').replace(/\s/g, '');
  const normalizedAccount = rawAccount.slice(-10).replace(/^0+/, '');
  const amountCents = Math.round(tx.amount * 100);
  return computeHash([normalizedAccount, tx.bu_date || '', String(amountCents), tx.direction]);
}

/**
 * Gleiche Buchungen innerhalb einer Datei (z. B. zwei Mal 4,50 € beim Bäcker am
 * selben Tag) bekommen sonst denselben Hash und würden am Unique-Index
 * scheitern. Ab dem zweiten Vorkommen wird die Laufnummer angehängt; der erste
 * Hash bleibt unverändert, damit bestehende Daten weiter passen.
 */
export function disambiguateHashes(transactions: ParsedTransaction[]): void {
  const seen = new Map<string, number>();
  for (const tx of transactions) {
    const n = (seen.get(tx.hash) || 0) + 1;
    seen.set(tx.hash, n);
    if (n > 1) tx.hash = `${tx.hash}#${n}`;
  }
}

/** Die Datei nennt für diese Buchung kein Konto (weder IBAN noch Kontonummer). */
const noAccount = (tx: ParsedTransaction) => !tx.iban && (!tx.account_number || tx.account_number === 'unknown');

/**
 * Auf welchen Konten liegen die Buchungen, die als Dubletten erkannt wurden? Konto → Anzahl.
 * Gleiche Abgrenzung wie in planDuplicates: Ohne Konto in der Datei zählen nur Buchungen derselben Bank.
 */
async function accountsOfDuplicates(transactions: ParsedTransaction[], dedupKeys: string[], isDuplicate: boolean[], userId: string): Promise<Map<number, number>> {
  const scopes = new Map<string | null, Set<string>>();
  transactions.forEach((tx, i) => {
    if (!isDuplicate[i] || !dedupKeys[i]) return;
    const bank = noAccount(tx) ? tx.bank_name || '' : null;
    if (!scopes.has(bank)) scopes.set(bank, new Set());
    scopes.get(bank)!.add(dedupKeys[i]);
  });
  const votes = new Map<number, number>();
  for (const [bank, keys] of scopes) {
    // Für die Mehrheit reicht ein Ausschnitt
    const rows = await prisma.transaction.findMany({
      where: { dedup_key: { in: [...keys].slice(0, 500) }, account: bank === null ? { userId } : { userId, bank } },
      select: { account_id: true },
    });
    for (const r of rows) if (r.account_id != null) votes.set(r.account_id, (votes.get(r.account_id) || 0) + 1);
  }
  return votes;
}

/**
 * Bestimmt Duplikate als Multimenge: Kommt ein Schlüssel in der Datei n-mal
 * und in der DB k-mal vor, sind genau min(n, k) Zeilen Duplikate. Zeilen, deren
 * exakter Hash schon existiert, werden bevorzugt als Duplikat gewertet.
 */
export async function planDuplicates(transactions: ParsedTransaction[], userId: string): Promise<{ dedupKeys: string[]; isDuplicate: boolean[] }> {
  const dedupKeys = transactions.map(tx => computeDedupKey(tx));
  const dbCount = new Map<string, number>();
  const existingHashes = new Set<string>();

  // Nennt die Datei kein Konto, enthält der Schlüssel keins: Dann zählen nur Buchungen derselben Bank als
  // vorhanden, sonst wäre eine gleich hohe Buchung vom selben Tag bei einer anderen Bank eine „Dublette“.
  const scopes = new Map<string | null, Set<string>>();
  transactions.forEach((tx, i) => {
    if (!dedupKeys[i]) return;
    const bank = noAccount(tx) ? tx.bank_name || '' : null;
    if (!scopes.has(bank)) scopes.set(bank, new Set());
    scopes.get(bank)!.add(dedupKeys[i]);
  });
  for (const [bank, keys] of scopes) {
    const unique = [...keys];
    for (let i = 0; i < unique.length; i += 500) {
      const batch = unique.slice(i, i + 500);
      const rows = await prisma.transaction.findMany({
        where: { dedup_key: { in: batch }, account: bank === null ? { userId } : { userId, bank } },
        select: { dedup_key: true, hash: true },
      });
      for (const r of rows) {
        if (r.dedup_key) dbCount.set(r.dedup_key, (dbCount.get(r.dedup_key) || 0) + 1);
        if (r.hash) existingHashes.add(r.hash);
      }
    }
  }

  const isDuplicate = transactions.map(() => false);
  const remaining = new Map(dbCount);
  const take = (key: string) => {
    const left = remaining.get(key) || 0;
    if (left <= 0) return false;
    remaining.set(key, left - 1);
    return true;
  };

  // 1. Exakte Treffer (gleicher Hash) zuerst
  transactions.forEach((tx, i) => {
    // Der Hash allein reicht nicht: PDF- und KI-CSV-Hashes enthalten das Konto nicht, gleiche Buchungen
    // auf zwei Konten (z. B. Kontoführung 4,90 €) sind keine Dubletten. Der Schlüssel enthält das Konto.
    if (existingHashes.has(tx.hash) && take(dedupKeys[i])) isDuplicate[i] = true;
  });
  // 2. Übrige über die Anzahl je Schlüssel
  transactions.forEach((_tx, i) => {
    if (!isDuplicate[i] && take(dedupKeys[i])) isDuplicate[i] = true;
  });

  return { dedupKeys, isDuplicate };
}

// ── Gelesene Werte prüfen ────────────────────────────────────────────

/**
 * Bereinigt, was Vorlage oder KI in die falschen Felder gelesen haben, bevor es in die Vorschau geht:
 * Im IBAN-Feld bleibt nur eine gültige IBAN (eine Gläubiger-ID wandert in ihr Feld), und ein Kontostand, der
 * in Wahrheit das Buchungsdatum ist, entfällt. Der Hash der Buchung ist da schon gebildet und bleibt gleich.
 * Liefert die Zahl der verworfenen Kontostände.
 */
export function cleanParsedFields(transactions: ParsedTransaction[]): number {
  let balances = 0;
  for (const tx of transactions) {
    Object.assign(tx, splitIbanField(tx.counterparty_iban, tx.creditor_id));
    if (isDateAsNumber(tx.balance_after, tx.bu_date, tx.value_date)) {
      tx.balance_after = null;
      balances++;
    }
  }
  return balances;
}

// ── Konto-Zuordnung ──────────────────────────────────────────────────

interface InMemoryAccount {
  id: number;
  iban: string | null;
  account_number: string | null;
  bank: string;
  is_virtual: boolean;
}

async function resolveAccountInMemory(
  tx: { iban: string | null; account_number: string; bank_name: string },
  userId: string,
  accounts: InMemoryAccount[],
): Promise<number> {
  const hasIban = !!tx.iban;
  const hasAccNum = tx.account_number !== '' && tx.account_number !== 'unknown';
  const norm = (s: string | null) => normIban(s || '');
  const bare = (s: string | null) => norm(s).replace(/^0+/, '');
  // Kontonummer steckt am Ende der IBAN (letzte 10 Stellen); irgendwo in der IBAN zählt nur bei langen Nummern
  const ibanHolds = (iban: string | null, accNum: string | null) => {
    const n = bare(accNum);
    if (n.length < 5 || !iban) return false;
    return bare(norm(iban).slice(-10)) === n || (n.length >= 8 && norm(iban).slice(4).includes(n));
  };

  // Datei nennt kein Konto: ein Konto je Bank dafür, statt Buchungen ohne Konto oder jedes Mal ein neues
  if (!hasIban && !hasAccNum) {
    const existing = accounts.find(a => !a.iban && !a.account_number && a.bank === tx.bank_name && !a.is_virtual);
    if (existing) return existing.id;
  }

  if (hasIban) {
    const existing = accounts.find(a => norm(a.iban) === norm(tx.iban));
    if (existing) {
      if (!existing.account_number && hasAccNum) {
        await prisma.bankAccount.update({ where: { id: existing.id }, data: { account_number: tx.account_number } });
        existing.account_number = tx.account_number;
      }
      return existing.id;
    }
  }

  if (hasAccNum) {
    const existing = accounts.find(a => !!a.account_number && bare(a.account_number) === bare(tx.account_number));
    if (existing) {
      if (!existing.iban && hasIban) {
        await prisma.bankAccount.update({ where: { id: existing.id }, data: { iban: tx.iban } });
        existing.iban = tx.iban!;
      }
      return existing.id;
    }
  }

  if (hasAccNum) {
    const match = accounts.find(a => ibanHolds(a.iban, tx.account_number));
    if (match) {
      if (!match.account_number) {
        await prisma.bankAccount.update({ where: { id: match.id }, data: { account_number: tx.account_number } });
        match.account_number = tx.account_number;
      }
      return match.id;
    }
  }

  if (hasIban) {
    const match = accounts.find(a => ibanHolds(tx.iban, a.account_number));
    if (match) {
      if (!match.iban) {
        await prisma.bankAccount.update({ where: { id: match.id }, data: { iban: tx.iban } });
        match.iban = tx.iban!;
      }
      return match.id;
    }
  }

  // Unterscheidbarer Name: Bank (wenn bekannt, nicht nur das Dateiformat) + letzte vier Stellen
  const digits = (tx.iban || tx.account_number || '').replace(/\s/g, '');
  const suffix = digits.length >= 4 ? ` ···${digits.slice(-4)}` : '';
  const genericFormat = /^(MT940|CAMT|CAMT\.?052|CSV|PDF)\b/i.test(tx.bank_name || '') || /KI-generisch/i.test(tx.bank_name || '');
  const base = tx.bank_name === 'C24' ? 'C24 Smartkonto' : genericFormat || !tx.bank_name ? 'Girokonto' : `${tx.bank_name} Girokonto`;
  const name = base + (suffix || (!hasIban && !hasAccNum ? ' (ohne Kontonummer)' : ''));
  const account = await prisma.bankAccount.create({
    data: {
      name,
      iban: tx.iban || null,
      account_number: hasAccNum ? tx.account_number : null,
      bank: tx.bank_name,
      account_type: 'checking',
      created_at: now(),
      userId,
    },
  });
  accounts.push({ id: account.id, iban: account.iban, account_number: account.account_number, bank: account.bank, is_virtual: false });
  return account.id;
}

// ── Job anlegen ──────────────────────────────────────────────────────

/**
 * Der jüngste Import dieser Datei (gleicher SHA-256), egal in welchem Zustand: Auch was verworfen, rückgängig
 * gemacht wurde oder fehlschlug, soll der automatische Upload nicht von selbst noch einmal einreichen.
 * Ein rückgängig gemachter Import bleibt dafür als „discarded“ stehen.
 */
export function findImportByHash(userId: string, hash: string) {
  return prisma.importLog.findFirst({ where: { userId, file_hash: hash }, orderBy: { id: 'desc' }, select: { id: true, status: true } });
}

export async function enqueueImport(
  userId: string,
  file: { buffer: Buffer; originalname: string; size: number },
  opts: { hash?: string; source?: string } = {},
) {
  const job = await prisma.importLog.create({
    data: {
      userId,
      filename: file.originalname,
      status: 'queued',
      file_data: new Uint8Array(file.buffer),
      file_size: file.size,
      file_hash: opts.hash ?? sha256(file.buffer),
      source: opts.source ?? null,
      created_at: now(),
      updated_at: now(),
    },
  });
  kickWorker();
  return job;
}

async function setJob(id: number, data: Prisma.ImportLogUpdateInput) {
  await prisma.importLog.update({ where: { id }, data: { ...data, updated_at: now() } });
}

// ── Phase 1: Datei analysieren ───────────────────────────────────────

async function parseJob(jobId: number) {
  const job = await prisma.importLog.findUnique({ where: { id: jobId } });
  if (!job) return;
  // Ohne Datei gäbe es nichts zu tun, und der Worker zöge denselben Job endlos wieder
  if (!job.userId || !job.file_data) {
    await prisma.importLog.updateMany({ where: { id: jobId, status: 'queued' }, data: { status: 'error', error: 'Datei nicht mehr vorhanden. Bitte erneut hochladen.', updated_at: now() } });
    return;
  }
  const userId = job.userId;
  const filename = job.filename || 'import';
  // Ergebnis nur eintragen, solange der Job noch analysiert wird: Wurde er inzwischen verworfen, bleibt er es
  const setJob = async (id: number, data: Prisma.ImportLogUpdateManyMutationInput) => {
    await prisma.importLog.updateMany({ where: { id, status: 'parsing' }, data: { ...data, updated_at: now() } });
  };
  const buffer = Buffer.from(job.file_data);
  const ext = filename.toLowerCase().split('.').pop() || '';

  await prisma.importLog.updateMany({ where: { id: jobId, status: 'queued' }, data: { status: 'parsing', error: null, updated_at: now() } });

  try {
    const aiAllowed = (await getSetting(userId, 'ai_import_allowed')) === 'true';
    const templateId = job.template_id || undefined;

    if (!templateId && ext !== 'pdf') {
      const matching = await detectTemplates(buffer, filename, userId);
      if (matching.length > 1) {
        await setJob(jobId, { status: 'conflict', matching_templates: JSON.stringify(matching) });
        return;
      }
      if (ext === 'csv' && matching.length === 0 && !aiAllowed) {
        await setJob(jobId, { status: 'ai_consent', consent_reason: 'csv' });
        return;
      }
    }
    let parsed: Awaited<ReturnType<typeof parseFile>>;
    let pdfInfo: PdfReadInfo | undefined;
    let statement: StatementInfo | undefined;
    if (ext === 'pdf') {
      // Freigeschaltetes Skript braucht keine KI; sonst lesen mehrere Modelle gegen (nur mit Zustimmung)
      const once = job.consent_reason === AI_ONCE_REASON || job.consent_reason === AI_ONCE_CONSENT;
      const read = await readPdfForImport(userId, buffer, filename, { aiAllowed, importId: jobId, skipTemplateQuestion: once });
      if (read.needsConsent) {
        // „Nur diesmal mit KI“ gilt auch nach der Zustimmung noch: sonst käme die Frage zur Vorlage erneut
        await setJob(jobId, { status: 'ai_consent', consent_reason: once ? AI_ONCE_CONSENT : 'pdf' });
        return;
      }
      if (read.templateChoice) {
        await setJob(jobId, { status: 'template_choice', consent_reason: templateReason(read.templateChoice.parser_id) });
        return;
      }
      pdfInfo = read.info;
      statement = read.result.statement;
      const bank = read.result.account?.bank || read.info.parser?.name || 'PDF-Import';
      parsed = {
        transactions: toParsedTransactions(read.result, filename, bank),
        rawText: '',
        detectedBank: read.info.mode === 'script' ? `PDF-Vorlage: ${read.info.parser?.name} (v${read.info.parser?.version})` : `PDF (KI-Gegenprüfung) – ${bank}`,
        saldoWarning: read.info.saldo_ok ? undefined : read.info.saldo_message || (read.info.mode === 'single' ? 'Die Modelle waren sich nicht einig – bitte Buchungen prüfen.' : undefined),
        accountInfo: {
          accountNumber: read.result.account?.account_number || undefined, iban: read.result.account?.iban || undefined,
          bankName: read.result.account?.bank || undefined, holder: read.result.account?.holder || undefined,
        },
      };
      if (read.info.mode === 'single' && parsed.saldoWarning === undefined) parsed.saldoWarning = 'Die Modelle waren sich nicht einig – bitte Buchungen prüfen.';
    } else {
      parsed = await parseFile(buffer, filename, templateId, userId);
    }
    const { transactions, detectedBank, saldoWarning, accountInfo, generatedConfig } = parsed;

    if (transactions.length === 0) {
      await setJob(jobId, { status: 'error', error: 'In der Datei sind keine Buchungen zu erkennen.' });
      return;
    }

    disambiguateHashes(transactions);
    cleanParsedFields(transactions);
    const { isDuplicate } = await planDuplicates(transactions, userId);
    const duplicates = isDuplicate.filter(Boolean).length;

    const preview: StoredPreview = {
      transactions: transactions.map((tx, i) => ({ ...tx, isDuplicate: isDuplicate[i] })),
      accountInfo,
      generatedConfig,
      pdfInfo,
      statement,
    };

    // Automatisch übernehmen, wenn gewünscht und nichts Auffälliges vorliegt
    const autoApprove = (await getSetting(userId, 'import_auto_approve')) === 'true';
    // PDFs per freigeschaltetem Skript mit stimmender Saldo-Probe brauchen keinen prüfenden Blick
    const needsLook = !!saldoWarning || !!generatedConfig || (ext === 'pdf' && pdfInfo?.mode !== 'script');

    await setJob(jobId, {
      // Nur Duplikate: nichts zu prüfen, Job direkt abschließen
      status: (autoApprove && !needsLook) || duplicates === transactions.length ? 'confirmed' : 'needs_review',
      bank: detectedBank,
      total: transactions.length,
      duplicates,
      saldo_warning: saldoWarning || null,
      ai_generated: !!generatedConfig || (ext === 'pdf' && pdfInfo?.mode !== 'script'),
      preview_json: JSON.stringify(preview),
      matching_templates: null,
      consent_reason: null,
    });
  } catch (err: any) {
    console.error(`[Import ${jobId}] Analyse fehlgeschlagen:`, err.message || err);
    await setJob(jobId, { status: 'error', error: err.message || 'Unbekannter Fehler' });
  }
}

// ── Phase 2: Buchungen schreiben ─────────────────────────────────

async function importJob(jobId: number) {
  const job = await prisma.importLog.findUnique({ where: { id: jobId } });
  if (!job) return;
  if (!job.userId || !job.preview_json) {
    await setJob(jobId, { status: 'error', error: 'Vorschau nicht mehr vorhanden. Bitte erneut hochladen.' });
    return;
  }
  const userId = job.userId;

  // Nur starten, wenn der Job noch bestätigt ist (nicht inzwischen verworfen)
  const started = await prisma.importLog.updateMany({ where: { id: jobId, status: 'confirmed' }, data: { status: 'importing', updated_at: now() } });
  if (started.count === 0) return;

  try {
    const preview = JSON.parse(job.preview_json) as StoredPreview;
    const transactions: ParsedTransaction[] = preview.transactions.map(({ isDuplicate: _d, ...tx }) => tx);
    const override = job.bank_name_override?.trim();
    if (override) for (const tx of transactions) tx.bank_name = override;

    // Duplikate neu bestimmen: Seit der Vorschau kann ein anderer Import gelaufen
    // sein. Bei einem fortgesetzten Import zählen die eigenen Zeilen als vorhanden.
    const { dedupKeys, isDuplicate } = await planDuplicates(transactions, userId);
    const dbRules = await prisma.categoryRule.findMany({ where: { userId } }) as unknown as DbCategoryRule[];

    const rawAccounts = await prisma.bankAccount.findMany({
      where: { userId },
      select: { id: true, iban: true, account_number: true, bank: true, is_virtual: true },
    });
    const accounts: InMemoryAccount[] = rawAccounts.map(a => ({ ...a }));
    const accountCache = new Map<string, number>();
    // Wie viele neue Buchungen auf welchem Konto landen (für das Konto des Auszugs im Archiv)
    const perAccount = new Map<number, number>();

    const p = { processed: 0, total: transactions.length };
    progress.set(jobId, p);
    let duplicates = 0;

    for (let idx = 0; idx < transactions.length; idx++) {
      const tx = transactions[idx];
      p.processed++;
      if (isDuplicate[idx]) { duplicates++; continue; }

      // Jede Buchung bekommt ein Konto: Ohne wäre sie unsichtbar, nicht löschbar und nie eine Dublette
      const accountKey = tx.iban || (tx.account_number !== 'unknown' && tx.account_number) || `bank:${tx.bank_name}`;
      let accountId = accountCache.get(accountKey);
      if (accountId === undefined) {
        accountId = await resolveAccountInMemory(tx, userId, accounts);
        accountCache.set(accountKey, accountId);
      }
      perAccount.set(accountId, (perAccount.get(accountId) || 0) + 1);

      const { category, matched } = categorizeWithRulesDetailed(tx.description || '', tx.counterparty || '', dbRules, {
        counterparty_iban: tx.counterparty_iban,
        creditor_id: tx.creditor_id,
        direction: tx.direction,
      });

      try {
        await prisma.transaction.create({
          data: {
            account_number: tx.account_number,
            bu_date: tx.bu_date,
            value_date: tx.value_date,
            type: tx.type,
            description: tx.description,
            counterparty: tx.counterparty,
            counterparty_iban: tx.counterparty_iban,
            counterparty_bic: tx.counterparty_bic,
            purpose: tx.purpose,
            currency: tx.currency,
            balance_after: tx.balance_after,
            creditor_id: tx.creditor_id,
            mandate_reference: tx.mandate_reference,
            original_category: tx.original_category,
            amount: tx.amount,
            direction: tx.direction,
            category,
            category_source: matched ? 'rule' : null,
            source_file: tx.source_file,
            hash: tx.hash,
            dedup_key: dedupKeys[idx],
            account_id: accountId,
            import_id: jobId,
          },
        });
      } catch (e: any) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
          duplicates++;
        } else {
          throw e;
        }
      }

      if (idx % 100 === 99) await new Promise<void>(r => setImmediate(r));
    }

    if (preview.generatedConfig) await saveGeneratedTemplate(preview.generatedConfig, override, userId);

    const imported = await prisma.transaction.count({ where: { import_id: jobId } });
    // Wurde der Job währenddessen verworfen, bleibt er verworfen; seine Buchungen gehen mit
    const stillOurs = await prisma.importLog.count({ where: { id: jobId, status: 'importing' } });
    if (!stillOurs) {
      await prisma.transaction.deleteMany({ where: { import_id: jobId } });
      return;
    }
    const fileHash = job.file_hash ?? (job.file_data ? sha256(Buffer.from(job.file_data)) : null);
    await setJob(jobId, {
      status: 'done',
      imported_at: now(),
      records_imported: imported,
      records_skipped: transactions.length - imported,
      duplicates,
      bank: override || job.bank,
      file_hash: fileHash,
      // Rohdaten nach erfolgreichem Import verwerfen (die Datei geht gleich ins Archiv)
      file_data: null,
      preview_json: null,
    });

    // Originaldatei ins Archiv – erst jetzt, wo der Import abgeschlossen ist: So hält immer ein Import den Eintrag,
    // und was gleichzeitig rückgängig gemacht oder zurückgesetzt wird, räumt archiveImport selbst wieder ab.
    // Scheitert das Archivieren, bleibt der Import trotzdem gültig
    if (job.file_data) {
      try {
        // Konto des Auszugs: das mit den meisten Buchungen der Datei, neue wie schon vorhandene (Dubletten)
        const votes = await accountsOfDuplicates(transactions, dedupKeys, isDuplicate, userId);
        for (const [id, n] of perAccount) votes.set(id, (votes.get(id) || 0) + n);
        const docAccount: number | null = [...votes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
        await archiveImport({
          userId, importId: jobId, filename: job.filename || 'import', data: job.file_data, fileHash,
          dates: transactions.map(tx => tx.bu_date), statement: preview.statement, accountId: docAccount, imported,
        });
      } catch (err) {
        console.error(`[Import ${jobId}] Archivieren fehlgeschlagen:`, err);
      }
    }

    // Inhaber aus dem Kopf des Auszugs merken: Unter diesem Namen laufen die eigenen Konten (ownAccounts.ts)
    const holder = preview.accountInfo?.holder?.trim();
    if (holder && perAccount.size === 1) {
      await prisma.bankAccount.updateMany({ where: { id: [...perAccount.keys()][0], userId, OR: [{ holder: null }, { holder: '' }] }, data: { holder } });
    }

    await promoteImportedVirtualAccounts(userId);
    await detectTransfers(userId).catch(e => console.error('Transfer-Erkennung fehlgeschlagen:', e));
  } catch (err: any) {
    console.error(`[Import ${jobId}] Import fehlgeschlagen:`, err);
    await prisma.importLog.updateMany({ where: { id: jobId, status: 'importing' }, data: { status: 'error', error: 'Der Import ist fehlgeschlagen. Bitte noch einmal versuchen.', updated_at: now() } });
  } finally {
    progress.delete(jobId);
  }
}

/** KI-generierte CSV-Vorlage speichern, damit das Format künftig direkt erkannt wird. */
async function saveGeneratedTemplate(generated: NonNullable<StoredPreview['generatedConfig']>, override: string | undefined, userId: string) {
  const { config } = generated;
  const templateBankName = override || generated.bankName;
  try {
    const headerToMatch = config.detection.headerStartsWith?.trim();
    const existingTemplates = await prisma.bankTemplate.findMany({ where: { userId, is_builtin: false } });
    const duplicate = headerToMatch && existingTemplates.find(t => {
      const parsed = JSON.parse(t.config);
      return parsed.detection?.headerStartsWith?.trim() === headerToMatch;
    });
    if (duplicate) return;
    const templateId = `ai-${config.detection.headerStartsWith.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase().slice(0, 40)}-${Date.now()}`;
    await prisma.bankTemplate.create({
      data: {
        id: templateId,
        name: `${templateBankName} (KI-generiert)`,
        config: JSON.stringify(config),
        is_builtin: false,
        is_ai_generated: true,
        enabled: true,
        created_at: now(),
        updated_at: now(),
        userId,
      },
    });
    invalidateTemplateCache();
  } catch (err) {
    // Die Vorlage ist nur ein Komfort; der Import selbst ist schon durch
    console.warn('[Import] KI-Vorlage nicht gespeichert:', (err as Error).message);
  }
}

// ── Worker ───────────────────────────────────────────────────────────

let running = false;
let again = false;

/** Arbeitet alle offenen Jobs nacheinander ab. Mehrfachaufrufe sind harmlos. */
export function kickWorker(): Promise<void> {
  if (running) { again = true; return Promise.resolve(); }
  running = true;
  return (async () => {
    try {
      do {
        again = false;
        for (;;) {
          const next = await prisma.importLog.findFirst({
            where: { status: { in: ['queued', 'confirmed'] } },
            orderBy: { id: 'asc' },
            select: { id: true, status: true },
          });
          if (!next) break;
          if (next.status === 'queued') await parseJob(next.id);
          else await importJob(next.id);
        }
      } while (again);
    } catch (err) {
      console.error('[Import-Worker] Fehler:', err);
    } finally {
      running = false;
    }
  })();
}

/** Beim Serverstart: unterbrochene Jobs wieder aufnehmen und regelmäßig nachsehen. */
export async function startImportWorker() {
  await prisma.importLog.updateMany({ where: { status: 'parsing' }, data: { status: 'queued' } });
  await prisma.importLog.updateMany({ where: { status: 'importing' }, data: { status: 'confirmed' } });
  kickWorker();
  setInterval(() => { kickWorker(); }, 10_000).unref();
}

/** Für Tests: wartet, bis der Worker nichts mehr zu tun hat. */
export async function drainWorker() {
  for (let i = 0; i < 200; i++) {
    await kickWorker();
    const open = await prisma.importLog.count({ where: { status: { in: ['queued', 'parsing', 'confirmed', 'importing'] } } });
    if (!open && !running) return;
    await new Promise(r => setTimeout(r, 25));
  }
}
