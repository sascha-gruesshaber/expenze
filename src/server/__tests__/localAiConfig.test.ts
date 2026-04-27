import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_LOCAL_AI_BASE_URL, getLocalAiConfig, getPublicLocalAiStatus, hasLocalAiConfig, setLocalAiRuntimeConfig } from '../localAiConfig.js';

const ORIGINAL_ENV = {
  AI_BASE_URL: process.env.AI_BASE_URL,
  AI_API_KEY: process.env.AI_API_KEY,
  AI_MODEL: process.env.AI_MODEL,
};

function clearLocalAiEnv() {
  delete process.env.AI_BASE_URL;
  delete process.env.AI_API_KEY;
  delete process.env.AI_MODEL;
}

afterEach(() => {
  setLocalAiRuntimeConfig({ baseUrl: null, model: null });

  if (ORIGINAL_ENV.AI_BASE_URL === undefined) delete process.env.AI_BASE_URL;
  else process.env.AI_BASE_URL = ORIGINAL_ENV.AI_BASE_URL;

  if (ORIGINAL_ENV.AI_API_KEY === undefined) delete process.env.AI_API_KEY;
  else process.env.AI_API_KEY = ORIGINAL_ENV.AI_API_KEY;

  if (ORIGINAL_ENV.AI_MODEL === undefined) delete process.env.AI_MODEL;
  else process.env.AI_MODEL = ORIGINAL_ENV.AI_MODEL;
});

describe('local AI environment config', () => {
  it('returns null when required values are missing', () => {
    clearLocalAiEnv();
    process.env.AI_BASE_URL = 'http://local-ai:11434/v1';
    process.env.AI_MODEL = 'llama-local';

    expect(getLocalAiConfig()).toBeNull();
    expect(hasLocalAiConfig()).toBe(false);
  });

  it('reads and normalizes configured local AI values', () => {
    process.env.AI_BASE_URL = ' http://local-ai:11434/v1/ ';
    process.env.AI_API_KEY = ' local-placeholder-key ';
    process.env.AI_MODEL = ' llama-local ';

    expect(getLocalAiConfig()).toEqual({
      baseUrl: 'http://local-ai:11434/v1',
      apiKey: 'local-placeholder-key',
      model: 'llama-local',
    });
    expect(hasLocalAiConfig()).toBe(true);
  });

  it('exposes editable model settings but not the API key in public status', () => {
    process.env.AI_BASE_URL = 'http://local-ai:11434/v1/';
    process.env.AI_API_KEY = 'secret-local-key';
    process.env.AI_MODEL = 'llama-local';

    const status = getPublicLocalAiStatus();

    expect(status).toEqual({
      configured: true,
      provider: 'local',
      baseUrl: 'http://local-ai:11434/v1',
      model: 'llama-local',
    });
    expect(status).not.toHaveProperty('apiKey');
  });

  it('uses the Raspberry Pi local API URL as the editable default', () => {
    clearLocalAiEnv();

    const status = getPublicLocalAiStatus();

    expect(status.baseUrl).toBe(DEFAULT_LOCAL_AI_BASE_URL);
    expect(status.model).toBeNull();
  });
});
