import { prisma } from './prisma.js';
import { stripPageBreak } from './parsers/pdfScript.js';
import { knownFurnitureLines, pageFurniture, stripFurniture } from './parsers/pdfFurniture.js';
import type { PdfLayout } from './parsers/pdfLayout.js';
import { getSetting, setSetting } from './settings.js';
import { nowIso } from './util.js';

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
