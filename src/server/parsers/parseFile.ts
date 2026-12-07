import { detectParser, detectAllParsers, getParserByTemplateId } from './registry.js';
import { decodeBuffer, stripCsvPreamble, guessHeaderLineIndex, normalizeHeaderLine, sliceFromLine } from './csvUtils.js';
import { parseWarnings } from './types.js';
import { generateTemplateConfig } from '../templateAi.js';
import { hasAiForUser } from '../aiProvider.js';
import { parseWithTemplate } from './templateParser.js';
import type { ParsedTransaction, BankTemplateConfig } from './types.js';

export interface ParseResult {
  transactions: ParsedTransaction[];
  rawText: string;
  detectedBank: string;
  saldoWarning?: string;
  accountInfo?: { accountNumber?: string; iban?: string; bankName?: string; holder?: string };
  generatedConfig?: { config: BankTemplateConfig; bankName: string };
}

/** PDFs liest pdfLearning.ts, hier nur die Textformate. */
const SUPPORTED_EXTENSIONS = new Set(['csv', 'mta', 'sta', 'xml']);

const extOf = (filename: string) => filename.toLowerCase().split('.').pop() || '';
const textOf = (buffer: Buffer, ext: string) => (ext === 'csv' ? stripCsvPreamble(decodeBuffer(buffer)) : decodeBuffer(buffer));

export async function parseFile(buffer: Buffer, filename: string, templateId?: string, userId?: string): Promise<ParseResult> {
  const ext = extOf(filename);
  if (!SUPPORTED_EXTENSIONS.has(ext)) {
    throw new Error('Dieses Dateiformat kennt expenze nicht. Möglich sind CSV, MT940 (.sta, .mta), CAMT.052 (.xml) und PDF.');
  }

  const rawText = textOf(buffer, ext);
  const parser = templateId
    ? await getParserByTemplateId(templateId, userId)
    : await detectParser(rawText, userId);

  if (parser) {
    const transactions = parser.parse(rawText, filename);
    // Saldo passt nicht oder Zeilen nicht lesbar: nicht still übernehmen, auch nicht beim Auto-Import
    return { transactions, rawText, detectedBank: parser.bankName, saldoWarning: parseWarnings.get(transactions) };
  }

  if (ext === 'csv' && userId && await hasAiForUser(userId)) {
    // Vorspann (Kontoinfo, Zeitraum, Leerzeilen) gehört nicht in die Probe, sonst hält die KI
    // ihn für die Kopfzeile. Die Probe beginnt an der geschätzten Kopfzeile.
    const fromHeader = sliceFromLine(rawText, guessHeaderLineIndex(rawText));
    const sample = fromHeader.split(/\r?\n/).slice(0, 8).join('\n');
    const config = await generateTemplateConfig(sample, userId);

    // Erkennung über die ganze Kopfzeile, damit dieselbe Datei später sicher wiedererkannt wird
    config.detection.headerStartsWith = normalizeHeaderLine(fromHeader.split(/\r?\n/, 1)[0]);

    const bankName = 'KI-Erkennung';
    const transactions = parseWithTemplate(config, bankName, rawText, filename);
    if (transactions.length === 0) {
      throw new Error('Die KI hat in der CSV-Datei keine Buchungen gefunden.');
    }
    return {
      transactions,
      rawText,
      detectedBank: `${bankName} (KI)`,
      generatedConfig: { config, bankName },
    };
  }

  throw new Error('Das Format dieser Datei ist unbekannt.');
}

export async function detectTemplates(buffer: Buffer, filename: string, userId?: string): Promise<{ id: string; name: string }[]> {
  const ext = extOf(filename);
  if (!SUPPORTED_EXTENSIONS.has(ext)) return [];
  const matches = await detectAllParsers(textOf(buffer, ext), userId);
  return matches.map(m => ({ id: m.id, name: m.name }));
}
