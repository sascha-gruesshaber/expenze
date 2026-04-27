import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanDatabase, createTestApp, api } from './helpers.js';
import { ensureBuiltinTemplates, invalidateTemplateCache } from '../parsers/registry.js';
import { prisma } from '../prisma.js';

const ORIGINAL_ENV = {
  AI_BASE_URL: process.env.AI_BASE_URL,
  AI_API_KEY: process.env.AI_API_KEY,
  AI_MODEL: process.env.AI_MODEL,
};

const UNKNOWN_CSV = [
  'Export fuer Kreditkarte',
  'Zeitraum;April 2026',
  'Datum;Partner;Text;Betrag',
  '01.04.2026;Shop Eins;Kauf A;-10,00',
  '02.04.2026;Shop Zwei;Kauf B;-20,00',
  '03.04.2026;Arbeitgeber;Gutschrift;100,00',
  '04.04.2026;Cafe;Kaffee;-4,50',
  '05.04.2026;Tanke;Benzin;-55,00',
  '06.04.2026;Apotheke;Medizin;-12,30',
  '07.04.2026;Bahn;Ticket;-9,90',
  '08.04.2026;LINE11_SECRET;Darf nicht in den Prompt;-1,00',
  '09.04.2026;LINE12_SECRET;Darf auch nicht in den Prompt;-2,00',
].join('\n');

function mockAiResponse() {
  const fetchMock = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{
        message: {
          content: JSON.stringify({
            bankName: 'KI Testbank',
            templateName: 'KI Testbank CSV',
            templateId: 'ai-ki-testbank-csv',
            fields: {
              bu_date: 'Datum',
              counterparty: 'Partner',
              purpose: 'Text',
              amount: 'Betrag',
              currency: null,
            },
            mappingRationales: {
              bu_date: 'Datum enthaelt Datumswerte.',
              counterparty: 'Partner enthaelt die Gegenpartei.',
              amount: 'Betrag enthaelt positive und negative Werte.',
            },
          }),
        },
      }],
    }),
  }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

async function waitForImport(importId: string) {
  let status: any;
  for (let i = 0; i < 30; i++) {
    const res = await api().get(`/api/import/${importId}/status`);
    expect(res.status).toBe(200);
    status = res.body;
    if (status.status === 'done' || status.status === 'error') break;
    await new Promise(r => setTimeout(r, 100));
  }
  return status;
}

beforeAll(async () => {
  await createTestApp();
});

beforeEach(async () => {
  process.env.AI_BASE_URL = 'http://local-ai.test/v1';
  process.env.AI_API_KEY = 'local';
  process.env.AI_MODEL = 'test-model';
  await cleanDatabase();
  await ensureBuiltinTemplates();
  invalidateTemplateCache();
});

afterEach(() => {
  if (ORIGINAL_ENV.AI_BASE_URL === undefined) delete process.env.AI_BASE_URL;
  else process.env.AI_BASE_URL = ORIGINAL_ENV.AI_BASE_URL;
  if (ORIGINAL_ENV.AI_API_KEY === undefined) delete process.env.AI_API_KEY;
  else process.env.AI_API_KEY = ORIGINAL_ENV.AI_API_KEY;
  if (ORIGINAL_ENV.AI_MODEL === undefined) delete process.env.AI_MODEL;
  else process.env.AI_MODEL = ORIGINAL_ENV.AI_MODEL;
  vi.unstubAllGlobals();
});

describe('AI CSV import analysis', () => {
  it('marks unknown CSVs for explicit AI analysis without calling AI', async () => {
    const fetchMock = mockAiResponse();

    const res = await api()
      .post('/api/import/preview')
      .attach('file', Buffer.from(UNKNOWN_CSV), 'unknown.csv');

    expect(res.status).toBe(200);
    expect(res.body.requiresAiAnalysis).toBe(true);
    expect(res.body.reason).toBe('csv');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends only the first 10 physical CSV lines and disables thinking when requested', async () => {
    const fetchMock = mockAiResponse();

    const res = await api()
      .post('/api/import/ai-csv/analyze')
      .field('additionalContext', 'Kreditkartenumsatz')
      .field('disableThinking', 'true')
      .attach('file', Buffer.from(UNKNOWN_CSV), 'unknown.csv');

    expect(res.status).toBe(200);
    expect(res.body.mappingRationales.amount).toContain('Betrag');
    expect(res.body.generatedConfig.columns.amount.column).toBe('Betrag');
    expect(res.body.total).toBe(9);

    const requestBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    const prompt = requestBody.messages[0].content;
    expect(prompt).toContain('"validHeaders"');
    expect(prompt).toContain('"Datum"');
    expect(prompt).toContain('"Shop Eins"');
    expect(prompt).not.toContain('07.04.2026;Bahn;Ticket;-9,90');
    expect(prompt).not.toContain('LINE11_SECRET');
    expect(prompt).not.toContain('LINE12_SECRET');
    expect(requestBody.chat_template_kwargs).toEqual({
      enable_thinking: false,
      preserve_thinking: false,
    });
  });

  it('imports once without saving a template', async () => {
    mockAiResponse();
    const previewRes = await api()
      .post('/api/import/ai-csv/analyze')
      .attach('file', Buffer.from(UNKNOWN_CSV), 'unknown.csv');

    const confirmRes = await api()
      .post('/api/import/confirm')
      .send({ previewId: previewRes.body.previewId, saveTemplate: false });

    expect(confirmRes.status).toBe(200);
    const status = await waitForImport(confirmRes.body.importId);
    expect(status.status).toBe('done');

    const customTemplates = await prisma.bankTemplate.findMany({ where: { userId: 'test-user-id', is_builtin: false } });
    expect(customTemplates).toHaveLength(0);
  });

  it('saves the template and imports the current file', async () => {
    mockAiResponse();
    const previewRes = await api()
      .post('/api/import/ai-csv/analyze')
      .attach('file', Buffer.from(UNKNOWN_CSV), 'unknown.csv');

    const confirmRes = await api()
      .post('/api/import/confirm')
      .send({
        previewId: previewRes.body.previewId,
        saveTemplate: true,
        templateName: previewRes.body.templateName,
        templateId: previewRes.body.templateId,
      });

    expect(confirmRes.status).toBe(200);
    const status = await waitForImport(confirmRes.body.importId);
    expect(status.status).toBe('done');

    const saved = await prisma.bankTemplate.findUnique({ where: { id: 'ai-ki-testbank-csv' } });
    expect(saved?.is_ai_generated).toBe(true);
    expect(saved?.userId).toBe('test-user-id');
  });
});
