export interface LocalAiConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface PublicLocalAiStatus {
  configured: boolean;
  provider: 'local';
  model: string | null;
}

function readEnvValue(name: string): string | null {
  const value = process.env[name]?.trim();
  return value ? value : null;
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '');
}

export function getLocalAiConfig(): LocalAiConfig | null {
  const baseUrl = readEnvValue('AI_BASE_URL');
  const apiKey = readEnvValue('AI_API_KEY');
  const model = readEnvValue('AI_MODEL');

  if (!baseUrl || !apiKey || !model) {
    return null;
  }

  return {
    baseUrl: normalizeBaseUrl(baseUrl),
    apiKey,
    model,
  };
}

export function hasLocalAiConfig(): boolean {
  return getLocalAiConfig() !== null;
}

export function getPublicLocalAiStatus(): PublicLocalAiStatus {
  const config = getLocalAiConfig();

  return {
    configured: config !== null,
    provider: 'local',
    model: config?.model ?? null,
  };
}
