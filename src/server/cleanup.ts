import { prisma } from './prisma.js';
import { stripPageBreak } from './parsers/pdfScript.js';
import { knownFurnitureLines, pageFurniture, stripFurniture } from './parsers/pdfFurniture.js';
import type { PdfLayout } from './parsers/pdfLayout.js';
import { getSetting, setSetting } from './settings.js';
import { redetectTransfers } from './flows.js';
import { removeOwnAccountRules } from './ownAccounts.js';
import { isCreditorId, isDateAsNumber, isIban, nowIso, splitIbanField } from './util.js';

const CLEANED_KEY = 'pdf_furniture_cleaned';

/**
 * Einmalig je Nutzer: Seitenköpfe/Fußzeilen aus schon importierten PDF-Buchungen entfernen. Die Seitenelemente
 * kommen aus den gespeicherten Auszügen (PdfSample) des jeweiligen Imports.
 */
export async function cleanFurnitureTexts(userId: string): Promise<number> {
  if (await getSetting(userId, CLEANED_KEY)) return 0;
  const samples = await prisma.pdfSample.findMany({ where: { userId }, select: { parser_id: true, import_id: true, layout_json: true } });
  const groups = new Map<number, { import_id: number | null; layout: PdfLayout }[]>();
  for (const s of samples) {
    // Auszüge ohne Vorlage können von verschiedenen Banken sein: daraus wird nichts gelernt
    if (!s.parser_id) continue;
    let layout: PdfLayout;
    try { layout = JSON.parse(s.layout_json); } catch { continue; }
    if (!groups.has(s.parser_id)) groups.set(s.parser_id, []);
    groups.get(s.parser_id)!.push({ import_id: s.import_id, layout });
  }
  // Beschreibung wie beim Import: Buchungsart + Verwendungszweck, auf 400 Zeichen gekürzt
  const describe = (type: string | null, purpose: string | null) => [type, purpose].filter(Boolean).join(' ').replace(/\s+/g, ' ').slice(0, 400).trim();
  let changed = 0;
  let learned = false;
  for (const list of groups.values()) {
    const known = knownFurnitureLines(list.map(s => s.layout));
    if (known.length) learned = true;
    for (const s of list) {
      if (!s.import_id) continue;
      const furniture = pageFurniture(s.layout, known);
      if (furniture.length < 2) continue;
      const txs = await prisma.transaction.findMany({
        where: { import_id: s.import_id, account: { userId } },
        select: { id: true, type: true, description: true, purpose: true, counterparty: true },
      });
      for (const t of txs) {
        const purpose = t.purpose ? stripFurniture(t.purpose, furniture) || null : t.purpose;
        const counterparty = t.counterparty ? stripFurniture(t.counterparty, furniture) : t.counterparty;
        const description = t.description === describe(t.type, t.purpose)
          ? describe(t.type, purpose)
          : stripFurniture(t.description || '', furniture);
        if (purpose === t.purpose && counterparty === t.counterparty && description === t.description) continue;
        await prisma.transaction.update({ where: { id: t.id }, data: { purpose, counterparty, description } });
        changed++;
      }
    }
  }
  // Erst abhaken, wenn es etwas zu lernen gab – sonst beim nächsten Start mit mehr Auszügen noch einmal versuchen
  if (learned) await setSetting(userId, CLEANED_KEY, nowIso());
  return changed;
}

/** Seitenwechsel-Text („Übertrag auf Blatt 4 … Übertrag von Blatt 3“) aus schon importierten PDF-Buchungen entfernen. */
export async function cleanPageBreakTexts(): Promise<number> {
  const hit = { contains: 'bertrag auf Blatt' };
  const rows = await prisma.transaction.findMany({
    where: { OR: [{ description: hit }, { purpose: hit }, { counterparty: hit }] },
    select: { id: true, description: true, purpose: true, counterparty: true },
  });
  for (const r of rows) {
    await prisma.transaction.update({
      where: { id: r.id },
      data: {
        // Die Beschreibung ist auf 400 Zeichen gekürzt, der Seitenkopf kann also angeschnitten sein
        description: stripPageBreak(r.description || '', true),
        purpose: r.purpose ? stripPageBreak(r.purpose) || null : r.purpose,
        counterparty: r.counterparty ? stripPageBreak(r.counterparty) : r.counterparty,
      },
    });
  }
  return rows.length;
}

const IBAN_FIRST = 'iban_first_migrated';

/**
 * Einmalig je Nutzer: den Bestand auf „die IBAN entscheidet“ umstellen.
 *  1. IBAN-Felder und Kontostände bereinigen (`cleanIdentifierFields`),
 *  2. automatische Umbuchungen nach der neuen Erkennung neu bestimmen; IBANs, die sich aus den bisherigen
 *     Verknüpfungen ergeben, wandern vorher in die Erkennung der Konten (`redetectTransfers`),
 *  3. Regeln auf eigene Konten oder den eigenen Namen entfernen.
 * Kategorien von Buchungen ändert das nicht; dafür gibt es „Regeln anwenden“ und „Zuordnung neu aufbauen“.
 */
export async function migrateToIbanFirst(userId: string) {
  if (await getSetting(userId, IBAN_FIRST)) return null;
  const fields = await cleanIdentifierFields(userId);
  const transfers = await redetectTransfers(userId);
  const ownRules = await removeOwnAccountRules(userId);
  await setSetting(userId, IBAN_FIRST, nowIso());
  return { fields, transfers, ownRules };
}

/**
 * Für den Bestand, was `cleanParsedFields` bei neuen Importen tut. Im IBAN-Feld bleibt nur eine gültige IBAN
 * (Gläubiger-IDs wandern in ihr Feld, Regeln darauf ebenso), und Kontostände, die in Wahrheit das
 * Buchungsdatum sind, entfallen. Erst danach stimmt die Erkennung von Umbuchungen über die IBAN.
 */
export async function cleanIdentifierFields(userId: string) {
  const rows = await prisma.transaction.findMany({
    where: { account: { userId }, OR: [{ counterparty_iban: { not: null } }, { balance_after: { not: null } }] },
    select: { id: true, counterparty_iban: true, creditor_id: true, balance_after: true, bu_date: true, value_date: true },
  });
  const noIban: number[] = [];
  const toCreditor = new Map<string, number[]>();
  const noBalance: number[] = [];
  for (const r of rows) {
    if (r.counterparty_iban && !isIban(r.counterparty_iban)) {
      const fixed = splitIbanField(r.counterparty_iban, r.creditor_id);
      if (fixed.creditor_id && fixed.creditor_id !== r.creditor_id) toCreditor.set(fixed.creditor_id, [...(toCreditor.get(fixed.creditor_id) || []), r.id]);
      else noIban.push(r.id);
    }
    if (isDateAsNumber(r.balance_after, r.bu_date, r.value_date)) noBalance.push(r.id);
  }
  const rules = (await prisma.categoryRule.findMany({ where: { userId, match_field: 'counterparty_iban' }, select: { id: true, pattern: true } }))
    .filter(r => !isIban(r.pattern) && isCreditorId(r.pattern)).map(r => r.id);
  const chunks = (ids: number[]) => Array.from({ length: Math.ceil(ids.length / 500) }, (_, i) => ids.slice(i * 500, (i + 1) * 500));
  await prisma.$transaction(async tx => {
    for (const ids of chunks(noIban)) await tx.transaction.updateMany({ where: { id: { in: ids } }, data: { counterparty_iban: null } });
    for (const [creditor_id, all] of toCreditor) {
      for (const ids of chunks(all)) await tx.transaction.updateMany({ where: { id: { in: ids } }, data: { counterparty_iban: null, creditor_id } });
    }
    for (const ids of chunks(noBalance)) await tx.transaction.updateMany({ where: { id: { in: ids } }, data: { balance_after: null } });
    if (rules.length) await tx.categoryRule.updateMany({ where: { id: { in: rules } }, data: { match_field: 'creditor_id' } });
  });
  const creditorIds = [...toCreditor.values()].reduce((n, ids) => n + ids.length, 0);
  return { ibans: noIban.length + creditorIds, creditorIds, balances: noBalance.length, rules: rules.length };
}
