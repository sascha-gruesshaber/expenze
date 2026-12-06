import { prisma } from './prisma.js';
import { stripPageBreak } from './parsers/pdfScript.js';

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
