import { afterEach, describe, expect, it, vi } from 'vitest';
import { suggestCategoryPattern } from '../ai.js';

const ORIGINAL_ENV = {
  AI_BASE_URL: process.env.AI_BASE_URL,
  AI_API_KEY: process.env.AI_API_KEY,
  AI_MODEL: process.env.AI_MODEL,
};

function restoreEnv() {
  if (ORIGINAL_ENV.AI_BASE_URL === undefined) delete process.env.AI_BASE_URL;
  else process.env.AI_BASE_URL = ORIGINAL_ENV.AI_BASE_URL;

  if (ORIGINAL_ENV.AI_API_KEY === undefined) delete process.env.AI_API_KEY;
  else process.env.AI_API_KEY = ORIGINAL_ENV.AI_API_KEY;

  if (ORIGINAL_ENV.AI_MODEL === undefined) delete process.env.AI_MODEL;
  else process.env.AI_MODEL = ORIGINAL_ENV.AI_MODEL;
}

function configureLocalAi() {
  process.env.AI_BASE_URL = 'http://local-ai.test/v1';
  process.env.AI_API_KEY = 'local';
  process.env.AI_MODEL = 'test-model';
}

afterEach(() => {
  vi.unstubAllGlobals();
  restoreEnv();
});

describe('suggestCategoryPattern', () => {
  it('disables thinking and asks for a robust rule suggestion', async () => {
    configureLocalAi();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      choices: [{
        message: {
          content: JSON.stringify({
            pattern: 'Amazon',
            match_type: 'keyword',
            match_field: 'counterparty',
            explanation: 'Amazon ist der stabile Empfaenger.',
          }),
        },
      }],
    }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await suggestCategoryPattern({
      counterparty: 'Amazon EU S.a.r.l.',
      description: 'AMAZON MKTPLACE PMTS',
      category: 'Shopping',
      amount: 42.5,
      direction: 'debit',
      type: 'Kartenzahlung',
      sampleDescriptions: [
        JSON.stringify({ counterparty: 'Amazon EU S.a.r.l.', description: 'AMAZON MKTPLACE PMTS', amount: 42.5 }),
      ],
    });

    expect(result).toEqual({
      pattern: 'Amazon',
      match_type: 'keyword',
      match_field: 'counterparty',
      explanation: 'Amazon ist der stabile Empfaenger.',
    });

    const requestBody = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(requestBody.chat_template_kwargs).toEqual({
      enable_thinking: false,
      preserve_thinking: false,
    });
    expect(requestBody.temperature).toBe(0.1);
    expect(requestBody.messages[0].content).toContain('Antworte NUR mit JSON');
    expect(requestBody.messages[0].content).toContain('Verwende keine Betragswerte');
  });

  it('falls back to keyword when the model returns an invalid regex', async () => {
    configureLocalAi();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      choices: [{
        message: {
          content: JSON.stringify({
            pattern: '[Amazon',
            match_type: 'regex',
            match_field: 'both',
            explanation: 'Ungültige Regex vom Modell.',
          }),
        },
      }],
    }), { status: 200 })));

    const result = await suggestCategoryPattern({
      counterparty: 'Amazon EU S.a.r.l.',
      description: 'AMAZON MKTPLACE PMTS',
      category: 'Shopping',
      sampleDescriptions: [],
    });

    expect(result.pattern).toBe('Amazon EU S.a.r.l.');
    expect(result.match_type).toBe('keyword');
    expect(result.match_field).toBe('both');
  });
});
