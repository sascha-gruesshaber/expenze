import { detectParser, detectAllParsers, getParserByTemplateId } from './parsers/registry.js';
import { decodeBuffer, stripCsvPreamble, guessHeaderLineIndex, normalizeHeaderLine, sliceFromLine } from './parsers/csvUtils.js';
import { parseWarnings } from './parsers/types.js';
import { extractPdfText, convertPdfToCsv, validateSaldo } from './parsers/pdfParser.js';
import { callAiForText, generateTemplateConfig, hasAiForUser } from './ai.js';
import { parseWithTemplate } from './parsers/templateParser.js';
import type { ParsedTransaction, BankTemplateConfig } from './parsers/types.js';

export type { ParsedTransaction };

export interface ParseResult {
  transactions: ParsedTransaction[];
  rawText: string;
  detectedBank: string;
  saldoWarning?: string;
  accountInfo?: { accountNumber?: string; iban?: string; bankName?: string };
  generatedConfig?: { config: BankTemplateConfig; bankName: string };
}

const SUPPORTED_EXTENSIONS = new Set(['csv', 'mta', 'sta', 'xml', 'pdf']);

export async function parseFile(buffer: Buffer, filename: string, templateId?: string, userId?: string): Promise<ParseResult> {
  const ext = filename.toLowerCase().split('.').pop() || '';
  if (!SUPPORTED_EXTENSIONS.has(ext)) {
    throw new Error('Nicht unterstütztes Dateiformat. Unterstützt: CSV, MTA, STA, XML (CAMT.052), PDF.');
  }

  // PDF path: extract text → AI convert → parse CSV
  if (ext === 'pdf') {
    if (!userId) {
      throw new Error('OPENROUTER_API_KEY nicht konfiguriert. PDF-Import benötigt KI-Analyse.');
    }
    const pdfText = await extractPdfText(buffer);
    const callAi = (prompt: string) => callAiForText(prompt, userId);

    const attempt = async (hint?: string) => {
      const conv = await convertPdfToCsv(pdfText, filename, callAi, hint);
      const parser = await getParserByTemplateId(conv.csv, 'pdf-generic', userId);
      if (!parser) {
        throw new Error('KI konnte keine Transaktionen aus der PDF extrahieren. Bitte manuell als CSV importieren.');
      }
      const txs = parser.parse(conv.csv, filename);
      return { conv, txs, saldo: validateSaldo(conv.startBalance, conv.endBalance, txs) };
    };

    let best = await attempt();
    // Saldo stimmt nicht: einmal nachfassen und der KI die Abweichung mitgeben
    if (!best.saldo.valid && best.txs.length > 0) {
      const hint = `Deine letzte Umwandlung ergab ${best.txs.length} Buchungen, aber ${best.saldo.message}. ` +
        'Prüfe insbesondere fehlende oder doppelte Buchungen, Vorzeichen (Soll/Haben) und Beträge mit Tausenderpunkt. Gib das vollständige, korrigierte Ergebnis aus.';
      try {
        const second = await attempt(hint);
        if (second.txs.length > 0 && (second.saldo.valid || (second.saldo.diff ?? Infinity) < (best.saldo.diff ?? Infinity))) {
          best = second;
        }
      } catch {
        // Zweiter Versuch ist optional
      }
    }

    const { csv, startBalance, endBalance, accountNumber, iban, bankName } = best.conv;
    const transactions = best.txs;
    if (transactions.length === 0) {
      throw new Error('Keine Transaktionen in der PDF erkannt.');
    }

    // Propagate extracted account info to transactions so account resolution works
    if (iban || accountNumber) {
      for (const tx of transactions) {
        if (iban && !tx.iban) tx.iban = iban;
        if (accountNumber && (!tx.account_number || tx.account_number === 'unknown')) tx.account_number = accountNumber;
      }
    }
    if (bankName) {
      for (const tx of transactions) {
        if (!tx.bank_name || tx.bank_name === 'Unbekannt' || tx.bank_name === 'PDF Import (KI)') tx.bank_name = bankName;
      }
    }

    const saldoResult = validateSaldo(startBalance, endBalance, transactions);
    const detectedLabel = bankName ? `PDF Import (KI) — ${bankName}` : 'PDF Import (KI)';
    return {
      transactions,
      rawText: csv,
      detectedBank: detectedLabel,
      saldoWarning: saldoResult.valid ? undefined : saldoResult.message,
      accountInfo: (accountNumber || iban || bankName) ? { accountNumber, iban, bankName } : undefined,
    };
  }

  // Non-PDF path (CSV, MT940, CAMT.052)
  const rawText = ext === 'csv' ? stripCsvPreamble(decodeBuffer(buffer)) : decodeBuffer(buffer);
  const parser = templateId
    ? await getParserByTemplateId(rawText, templateId, userId)
    : await detectParser(rawText, userId);

  if (parser) {
    const transactions = parser.parse(rawText, filename);
    // Saldo passt nicht oder Zeilen nicht lesbar: nicht still übernehmen, auch nicht beim Auto-Import
    return { transactions, rawText, detectedBank: parser.bankName, saldoWarning: parseWarnings.get(transactions) };
  }

  // No built-in parser matched — try AI-generated template for CSV files
  if (ext === 'csv' && userId && await hasAiForUser(userId)) {
    // Vorspann (Kontoinfo, Zeitraum, Leerzeilen) gehört nicht in die Probe, sonst hält die KI
    // ihn für die Kopfzeile. Die Probe beginnt an der geschätzten Kopfzeile.
    const fromHeader = sliceFromLine(rawText, guessHeaderLineIndex(rawText));
    const sample = fromHeader.split(/\r?\n/).slice(0, 8).join('\n');
    const config = await generateTemplateConfig(sample, userId);

    // Erkennung über die ganze Kopfzeile, damit dieselbe Datei später sicher wiedererkannt wird
    config.detection.headerStartsWith = normalizeHeaderLine(fromHeader.split(/\r?\n/, 1)[0]);

    // Derive a bank name from the detection header
    const bankName = 'KI-Erkennung';
    const transactions = parseWithTemplate(config, bankName, rawText, filename);
    if (transactions.length === 0) {
      throw new Error('KI konnte keine Transaktionen aus der CSV-Datei extrahieren.');
    }
    return {
      transactions,
      rawText,
      detectedBank: `${bankName} (KI)`,
      generatedConfig: { config, bankName },
    };
  }

  throw new Error('Unbekanntes Dateiformat – Datei konnte keinem Parser zugeordnet werden.');
}

export async function detectTemplates(buffer: Buffer, filename: string, userId?: string): Promise<{ id: string; name: string }[]> {
  const ext = filename.toLowerCase().split('.').pop() || '';
  if (ext === 'pdf') {
    return [{ id: 'pdf-generic', name: 'PDF Import (KI)' }];
  }
  if (!SUPPORTED_EXTENSIONS.has(ext)) return [];
  const rawText = ext === 'csv' ? stripCsvPreamble(decodeBuffer(buffer)) : decodeBuffer(buffer);
  const matches = await detectAllParsers(rawText, userId);
  return matches.map(m => ({ id: m.id, name: m.name }));
}
