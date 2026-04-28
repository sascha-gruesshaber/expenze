import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { api, cleanDatabase, createTestApp } from './helpers.js';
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
  it('is not handled by a built-in template and goes through AI analysis flow', async () => {
    const parser = await detectParser(VISA_CSV);

    expect(parser).toBeNull();

    const res = await api()
      .post('/api/import/preview')
      .attach('file', Buffer.from(VISA_CSV), 'sanitized-visa.csv');

    expect(res.status).toBe(200);
    expect(res.body.requiresAiAnalysis).toBe(true);
    expect(res.body.reason).toBe('csv');
  });
});
