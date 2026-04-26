import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cleanDatabase, createTestApp } from './helpers.js';
import { detectParser, ensureBuiltinTemplates, invalidateTemplateCache } from '../parsers/registry.js';

const VISA_CSV = [
  '"Karte";"Visa Kreditkarte";"4000 .... .... 1000"',
  '""',
  '"Saldo vom 26.04.2026:";"-18,44 EUR"',
  '""',
  '"Belegdatum";"Wertstellung";"Status";"Beschreibung";"Umsatztyp";"Betrag (€)";"Fremdwährungsbetrag"',
  '"23.04.26";"24.04.26";"Gebucht";"Sanitized Merchant One";"Onlinezahlung";"-11,90";""',
  '"22.04.26";"23.04.26";"Gebucht";"Sanitized Merchant Two";"Im Geschäft";"-4,05";""',
  '"22.04.26";"22.04.26";"Gebucht";"Card Fee";"Entgelt";"-2,49";""',
].join('\n');

beforeAll(async () => {
  await createTestApp();
});

beforeEach(async () => {
  await cleanDatabase();
  await ensureBuiltinTemplates();
  invalidateTemplateCache();
});

describe('German Visa credit card CSV parser', () => {
  it('detects the header after metadata rows and parses transactions', async () => {
    const parser = await detectParser(VISA_CSV);

    expect(parser).not.toBeNull();
    expect(parser?.bankId).toBe('csv-german-visa-credit-card');

    const transactions = parser!.parse(VISA_CSV, 'sanitized-visa.csv');

    expect(transactions).toHaveLength(3);
    expect(transactions[0]).toMatchObject({
      bu_date: '2026-04-23',
      value_date: '2026-04-24',
      description: 'Sanitized Merchant One',
      counterparty: 'Sanitized Merchant One',
      type: 'Onlinezahlung',
      amount: 11.9,
      direction: 'debit',
      currency: 'EUR',
      source_file: 'sanitized-visa.csv',
    });
    expect(transactions[1]).toMatchObject({
      bu_date: '2026-04-22',
      value_date: '2026-04-23',
      amount: 4.05,
      direction: 'debit',
      currency: 'EUR',
    });
    expect(transactions[2]).toMatchObject({
      bu_date: '2026-04-22',
      value_date: '2026-04-22',
      amount: 2.49,
      type: 'Entgelt',
      currency: 'EUR',
    });
  });
});
