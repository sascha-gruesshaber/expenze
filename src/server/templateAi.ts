import type { BankTemplateConfig } from './parsers/types.js';
import { aiJson } from './aiProvider.js';

/** Beispiel im Prompt: erfundene Bank, Kopfzeile wie bei vielen deutschen Banken. */
const EXAMPLE_HEADER = 'Buchungstag;Valuta;Auftraggeber/Empfänger;IBAN;BIC;Buchungstext;Verwendungszweck;Gläubiger-ID;Mandatsreferenz;Betrag;Währung;Saldo';
const EXAMPLE_ROW = '02.01.2025;02.01.2025;Stadtwerke Musterstadt;DE00 1234 5678 0000 0000 01;MUSTDEXXXXX;Lastschrift;Abschlag Strom Januar;DE00ZZZ00000000001;MR-4711;-58,00;EUR;1.241,50';
const EXAMPLE_CONFIG: BankTemplateConfig = {
  detection: { headerStartsWith: EXAMPLE_HEADER },
  csv: { delimiter: ';', minColumnsPerRow: 10 },
  columns: {
    bu_date: { column: 'Buchungstag' },
    value_date: { column: 'Valuta' },
    counterparty: { column: 'Auftraggeber/Empfänger' },
    counterparty_iban: { column: 'IBAN' },
    counterparty_bic: { column: 'BIC' },
    type: { column: 'Buchungstext' },
    purpose: { column: 'Verwendungszweck' },
    creditor_id: { column: 'Gläubiger-ID' },
    mandate_reference: { column: 'Mandatsreferenz' },
    amount: { column: 'Betrag' },
    currency: { column: 'Währung', defaultValue: 'EUR' },
    balance_after: { column: 'Saldo' },
  },
  descriptionTemplate: '{type} {purpose}',
  hashFields: ['bu_date', 'amount', 'direction', 'counterparty', 'purpose'],
  fallbacks: [{ field: 'counterparty', when: 'empty', copyFrom: 'type' }],
};

function buildTemplatePrompt(csvSample: string): string {
  return `Du bist ein Experte für CSV-Bankdaten. Analysiere die folgende CSV-Datei und erzeuge eine BankTemplateConfig als JSON.

## TypeScript-Interface (Schema-Referenz)

interface ColumnMapping {
  column: string;           // exakter Header-Spaltenname
  fallbackIndex?: number;   // optionaler Index falls Header-Encoding kaputt
  defaultValue?: string;    // Standardwert falls Spalte nicht existiert
  joinColumns?: string[];   // mehrere Spalten zusammenführen
  joinSeparator?: string;   // Trennzeichen beim Zusammenführen
}

interface FallbackRule {
  field: string;
  when: 'empty';
  copyFrom: string;
}

interface BankTemplateConfig {
  detection: { headerStartsWith: string };  // Anfang der Header-Zeile zur Erkennung
  csv: { delimiter: 'auto' | ';' | ','; minColumnsPerRow: number };
  columns: {
    account_number?: ColumnMapping;
    iban?: ColumnMapping;
    bank_name?: ColumnMapping;
    bu_date: ColumnMapping;       // PFLICHT: Buchungsdatum
    value_date?: ColumnMapping;
    type?: ColumnMapping;
    counterparty: ColumnMapping;  // PFLICHT: Zahlungsempfänger/-auftraggeber
    counterparty_iban?: ColumnMapping;
    counterparty_bic?: ColumnMapping;
    purpose?: ColumnMapping;
    amount: ColumnMapping;        // PFLICHT: Betrag
    currency?: ColumnMapping;
    balance_after?: ColumnMapping;
    creditor_id?: ColumnMapping;
    mandate_reference?: ColumnMapping;
    original_category?: ColumnMapping;
  };
  descriptionTemplate: string;   // z.B. '{type} {purpose}'
  hashFields: string[];          // Felder für Deduplizierung
  typeMap?: Record<string, string>;
  fallbacks?: FallbackRule[];
}

## Beispiel (erfundene Bank)
CSV:
${EXAMPLE_HEADER}
${EXAMPLE_ROW}

Passende Konfiguration:
${JSON.stringify(EXAMPLE_CONFIG, null, 2)}

## Regeln
- Verwende die EXAKTEN Spaltennamen aus dem CSV-Header für "column"
- detection.headerStartsWith: die ersten Zeichen der Header-Zeile (erstes Feld reicht)
- Erkenne das Trennzeichen (Semikolon, Komma, oder auto)
- bu_date, counterparty und amount sind PFLICHT
- hashFields: mindestens bu_date, amount, direction, counterparty
- descriptionTemplate: sinnvolle Kombination aus verfügbaren Feldern
- Falls eine Spalte für Empfänger leer sein könnte, füge eine fallback-Regel hinzu
- Antworte NUR mit dem JSON-Objekt, kein Markdown, keine Erklärung

## CSV-Daten (Header + Beispielzeilen)
${csvSample}`;
}

export async function generateTemplateConfig(csvSample: string, userId: string): Promise<BankTemplateConfig> {
  const parsed = await aiJson(userId, buildTemplatePrompt(csvSample));

  const missing = !parsed.detection?.headerStartsWith ? 'detection.headerStartsWith'
    : !parsed.columns?.bu_date ? 'columns.bu_date'
    : !parsed.columns?.counterparty ? 'columns.counterparty'
    : !parsed.columns?.amount ? 'columns.amount'
    : !Array.isArray(parsed.hashFields) || parsed.hashFields.length === 0 ? 'hashFields'
    : null;
  if (missing) {
    console.error(`[KI] CSV-Vorlage unvollständig, es fehlt ${missing}`);
    throw new Error('Die KI hat die Spalten der CSV nicht erkannt. Versuch es noch einmal oder leg die Vorlage von Hand an.');
  }

  parsed.csv ??= { delimiter: 'auto', minColumnsPerRow: 5 };
  parsed.descriptionTemplate ||= '{type} {purpose}';
  return parsed as BankTemplateConfig;
}
