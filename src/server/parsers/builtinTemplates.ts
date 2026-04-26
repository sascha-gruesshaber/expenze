import type { BankTemplateConfig } from './types.js';

export interface BuiltinTemplate {
  id: string;
  name: string;
  /** 'csv' (default) | 'mt940' | 'camt052' | 'pdf' — determines the parser used */
  format?: 'csv' | 'mt940' | 'camt052' | 'pdf';
  config: BankTemplateConfig;
}

export const BUILTIN_TEMPLATES: BuiltinTemplate[] = [
  {
    id: 'csv-generic',
    name: 'CSV Import (KI)',
    config: {
      detection: { headerStartsWith: '' },
      csv: { delimiter: 'auto', minColumnsPerRow: 0 },
      columns: {
        bu_date: { column: '' },
        counterparty: { column: '' },
        amount: { column: '' },
      },
      descriptionTemplate: '',
      hashFields: [],
    },
  },
  {
    id: 'mt940',
    name: 'MT940 / SWIFT',
    format: 'mt940',
    config: {
      detection: { headerStartsWith: ':20:' },
      csv: { delimiter: 'auto', minColumnsPerRow: 0 },
      columns: {
        bu_date: { column: '' },
        counterparty: { column: '' },
        amount: { column: '' },
      },
      descriptionTemplate: '{type} {purpose}',
      hashFields: ['bu_date', 'amount', 'direction', 'counterparty', 'description'],
    },
  },
  {
    id: 'camt052',
    name: 'CAMT.052 / ISO 20022',
    format: 'camt052',
    config: {
      detection: { headerStartsWith: '<?xml' },
      csv: { delimiter: 'auto', minColumnsPerRow: 0 },
      columns: {
        bu_date: { column: '' },
        counterparty: { column: '' },
        amount: { column: '' },
      },
      descriptionTemplate: '{type} {purpose}',
      hashFields: ['bu_date', 'amount', 'direction', 'counterparty', 'description'],
    },
  },
  {
    id: 'pdf-generic',
    name: 'PDF Import (KI)',
    format: 'pdf',
    config: {
      detection: { headerStartsWith: 'Datum;Empfaenger;Betrag' },
      csv: { delimiter: ';', minColumnsPerRow: 5 },
      columns: {
        bu_date: { column: 'Datum' },
        counterparty: { column: 'Empfaenger' },
        amount: { column: 'Betrag' },
        purpose: { column: 'Beschreibung' },
        counterparty_iban: { column: 'IBAN' },
        currency: { column: 'Waehrung', defaultValue: 'EUR' },
        type: { column: 'Buchungstext' },
        value_date: { column: 'Wertstellungsdatum' },
        balance_after: { column: 'Saldo' },
      },
      descriptionTemplate: '{type} {purpose}',
      hashFields: ['bu_date', 'amount', 'direction', 'counterparty', 'description'],
    },
  },
  {
    id: 'csv-german-visa-credit-card',
    name: 'Visa Kreditkarte CSV',
    config: {
      detection: {
        headerStartsWith: '"Belegdatum";"Wertstellung";"Status";"Beschreibung";"Umsatztyp";"Betrag (€)"',
      },
      csv: { delimiter: ';', minColumnsPerRow: 6 },
      columns: {
        bu_date: { column: 'Belegdatum' },
        value_date: { column: 'Wertstellung' },
        type: { column: 'Umsatztyp' },
        counterparty: { column: 'Beschreibung' },
        purpose: { column: 'Status' },
        amount: { column: 'Betrag (€)' },
        currency: { column: '', defaultValue: 'EUR' },
      },
      descriptionTemplate: '{counterparty}',
      hashFields: ['bu_date', 'value_date', 'amount', 'direction', 'counterparty', 'type'],
    },
  },
  {
    id: 'csv-sparkasse-giro',
    name: 'Sparkasse Girokonto CSV',
    config: {
      detection: {
        headerStartsWith: '"Auftragskonto";"Buchungstag";"Valutadatum";"Buchungstext";"Verwendungszweck";"Beguenstigter/Zahlungspflichtiger";"Kontonummer";"BLZ";"Betrag";"Waehrung";"Info"',
      },
      csv: { delimiter: ';', minColumnsPerRow: 11 },
      columns: {
        iban: { column: 'Auftragskonto' },
        bu_date: { column: 'Buchungstag' },
        value_date: { column: 'Valutadatum' },
        type: { column: 'Buchungstext' },
        purpose: { column: 'Verwendungszweck' },
        counterparty: { column: 'Beguenstigter/Zahlungspflichtiger' },
        counterparty_iban: { column: 'Kontonummer' },
        counterparty_bic: { column: 'BLZ' },
        amount: { column: 'Betrag' },
        currency: { column: 'Waehrung' },
        original_category: { column: 'Info' },
      },
      descriptionTemplate: '{type} {purpose}',
      hashFields: ['iban', 'bu_date', 'value_date', 'amount', 'direction', 'counterparty', 'purpose'],
    },
  },
];
