import type { BankTemplateConfig, ColumnMapping, ParsedTransaction } from './types.js';
import { categorize, computeHash } from './types.js';
import {
  detectDelimiter, parseCSVRows, parseCsvDate, parseCsvAmount,
  findHeaderLineIndex, headerCandidateLines, normalizeHeaderLine, sliceFromLine,
} from './csvUtils.js';

/**
 * Resolve a ColumnMapping to a raw string value from a CSV row.
 */
function resolveColumn(
  mapping: ColumnMapping | undefined,
  headerIndex: Map<string, number>,
  row: string[],
): string {
  if (!mapping) return '';

  // joinColumns: concatenate multiple columns
  if (mapping.joinColumns && mapping.joinColumns.length > 0) {
    const parts: string[] = [];
    for (const colName of mapping.joinColumns) {
      const idx = headerIndex.get(colName);
      if (idx !== undefined && idx < row.length) {
        const val = row[idx].trim();
        if (val) parts.push(val);
      }
    }
    return parts.join(mapping.joinSeparator || ' ') || mapping.defaultValue || '';
  }

  // Try header name lookup
  if (mapping.column) {
    // Exact match first
    const idx = headerIndex.get(mapping.column);
    if (idx !== undefined && idx < row.length) {
      return row[idx].trim();
    }
    // Partial match (for garbled encoding like "Empf" matching "Empfänger/Auftraggeber")
    if (mapping.column.length >= 3) {
      for (const [name, colIdx] of headerIndex) {
        if (name.startsWith(mapping.column) && colIdx < row.length) {
          return row[colIdx].trim();
        }
      }
    }
  }

  // Fallback by index
  if (mapping.fallbackIndex !== undefined && mapping.fallbackIndex < row.length) {
    return row[mapping.fallbackIndex].trim();
  }

  return mapping.defaultValue || '';
}

function delimiterFor(config: BankTemplateConfig, headerLine: string): string {
  return config.csv.delimiter === 'auto' ? detectDelimiter(headerLine) : config.csv.delimiter;
}

function buildHeaderIndex(header: string[]): Map<string, number> {
  const headerIndex = new Map<string, number>();
  for (let i = 0; i < header.length; i++) {
    headerIndex.set(header[i].trim(), i);
  }
  return headerIndex;
}

/** Spalte wie in resolveColumn auffindbar (exakt oder Präfix ab 3 Zeichen)? */
function hasNamedColumn(name: string, headerIndex: Map<string, number>): boolean {
  if (headerIndex.has(name)) return true;
  if (name.length < 3) return false;
  for (const h of headerIndex.keys()) if (h.startsWith(name)) return true;
  return false;
}

/**
 * Zeile der Kopfzeile im Text. Viele Exporte (DKB, Sparkasse, Visa) haben davor einen
 * Vorspann. Reihenfolge: exakt passendes Erkennungsmerkmal, dann die erste Zeile, die
 * alle benannten Pflichtspalten (Datum, Gegenpartei, Betrag) enthält, dann eine Zeile,
 * die mit dem Erkennungsmerkmal beginnt, sonst wie bisher die erste Zeile.
 */
function findHeaderRowLine(text: string, config: BankTemplateConfig): number {
  const detector = config.detection?.headerStartsWith ?? '';
  const exact = findHeaderLineIndex(text, detector, 'exact');
  if (exact >= 0) return exact;

  const required = [config.columns.bu_date, config.columns.counterparty, config.columns.amount]
    .flatMap(m => (m?.joinColumns?.length ? m.joinColumns : m?.column ? [m.column] : []))
    .filter(Boolean);
  if (required.length > 0) {
    const lines = headerCandidateLines(text);
    for (let i = 0; i < lines.length; i++) {
      const line = normalizeHeaderLine(lines[i]);
      if (!line) continue;
      const cells = parseCSVRows(line, delimiterFor(config, line))[0] ?? [];
      const headerIndex = buildHeaderIndex(cells);
      if (required.every(name => hasNamedColumn(name, headerIndex))) return i;
    }
  }

  const prefix = findHeaderLineIndex(text, detector, 'prefix');
  return prefix >= 0 ? prefix : 0;
}

/**
 * Parse a CSV text using a BankTemplateConfig and return ParsedTransaction[].
 */
export function parseWithTemplate(
  config: BankTemplateConfig,
  bankName: string,
  text: string,
  filename: string,
): ParsedTransaction[] {
  // Kopfzeile finden (davor kann Vorspann stehen) und erst ab dort lesen
  const headerLineIndex = findHeaderRowLine(text, config);
  const body = sliceFromLine(text, headerLineIndex);
  const headerLine = body.split(/\r?\n/, 1)[0];
  const delimiter = delimiterFor(config, headerLine);

  const rows = parseCSVRows(body, delimiter);
  if (rows.length < 2) return [];

  const headerIndex = buildHeaderIndex(rows[0]);

  const transactions: ParsedTransaction[] = [];

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (row.length < config.csv.minColumnsPerRow) continue;

    // Resolve all column values
    const cols = config.columns;
    const accountNumber = resolveColumn(cols.account_number, headerIndex, row);
    const iban = resolveColumn(cols.iban, headerIndex, row) || null;
    const bankNameVal = resolveColumn(cols.bank_name, headerIndex, row) || bankName;
    const buDateStr = resolveColumn(cols.bu_date, headerIndex, row);
    const buDate = parseCsvDate(buDateStr);
    if (!buDate) continue;

    const valueDateStr = resolveColumn(cols.value_date, headerIndex, row);
    const valueDate = valueDateStr ? parseCsvDate(valueDateStr) : null;

    let typeRaw = resolveColumn(cols.type, headerIndex, row);
    let counterparty = resolveColumn(cols.counterparty, headerIndex, row).substring(0, 100);
    const counterpartyIban = resolveColumn(cols.counterparty_iban, headerIndex, row) || null;
    const counterpartyBic = resolveColumn(cols.counterparty_bic, headerIndex, row) || null;
    const purpose = resolveColumn(cols.purpose, headerIndex, row);
    const amountStr = resolveColumn(cols.amount, headerIndex, row);
    const { amount, direction } = parseCsvAmount(amountStr);
    if (!Number.isFinite(amount)) continue; // kein lesbarer Betrag: keine Buchung
    const currency = resolveColumn(cols.currency, headerIndex, row) || null;
    const creditorId = resolveColumn(cols.creditor_id, headerIndex, row) || null;
    const mandateReference = resolveColumn(cols.mandate_reference, headerIndex, row) || null;
    const originalCategory = resolveColumn(cols.original_category, headerIndex, row) || null;

    // Apply typeMap
    if (config.typeMap && typeRaw) {
      typeRaw = config.typeMap[typeRaw] || typeRaw;
    }
    const type = typeRaw || 'Sonstiges';

    // Apply fallbacks
    if (config.fallbacks) {
      for (const fb of config.fallbacks) {
        if (fb.when === 'empty') {
          if (fb.field === 'counterparty' && !counterparty) {
            const sourceVal = fb.copyFrom === 'type' ? typeRaw : '';
            if (sourceVal) counterparty = sourceVal;
          }
        }
      }
    }

    // Balance after (signed: negative for debit)
    let balanceAfter: number | null = null;
    const balanceStr = resolveColumn(cols.balance_after, headerIndex, row);
    if (balanceStr) {
      const parsed = parseCsvAmount(balanceStr);
      if (Number.isFinite(parsed.amount)) balanceAfter = parsed.direction === 'debit' ? -parsed.amount : parsed.amount;
    }

    // Interpolate descriptionTemplate
    // {field} = resolved field value, {_col:Name} = raw column access
    const fieldValues: Record<string, string> = {
      account_number: accountNumber,
      iban: iban || '',
      bank_name: bankNameVal,
      bu_date: buDate,
      value_date: valueDate || '',
      type: typeRaw,
      counterparty,
      counterparty_iban: counterpartyIban || '',
      counterparty_bic: counterpartyBic || '',
      purpose,
      amount: String(amount),
      direction,
      currency: currency || '',
      balance_after: balanceAfter !== null ? String(balanceAfter) : '',
      creditor_id: creditorId || '',
      mandate_reference: mandateReference || '',
      original_category: originalCategory || '',
    };

    const description = config.descriptionTemplate
      .replace(/\{_col:([^}]+)\}/g, (_match, colName: string) => {
        const idx = headerIndex.get(colName);
        if (idx !== undefined && idx < row.length) return row[idx].trim();
        return '';
      })
      .replace(/\{(\w+)\}/g, (_match, field: string) => {
        return fieldValues[field] || '';
      })
      .replace(/\s+/g, ' ')
      .substring(0, 400)
      .trim();

    const category = categorize(description + ' ' + counterparty);

    // Hash computation from hashFields
    const hashParts = config.hashFields.map(f => {
      if (f === 'description') return description;
      return fieldValues[f] || '';
    });
    const hash = computeHash(hashParts);

    transactions.push({
      account_number: accountNumber,
      bu_date: buDate,
      value_date: valueDate,
      type,
      description,
      counterparty,
      counterparty_iban: counterpartyIban,
      counterparty_bic: counterpartyBic,
      purpose: purpose || null,
      currency,
      balance_after: balanceAfter,
      creditor_id: creditorId,
      mandate_reference: mandateReference,
      original_category: originalCategory,
      amount,
      direction,
      category,
      source_file: filename,
      hash,
      iban,
      bank_name: bankNameVal,
    });
  }

  return transactions;
}
