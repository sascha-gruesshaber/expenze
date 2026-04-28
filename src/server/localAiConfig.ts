export interface LocalAiConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface PublicLocalAiStatus {
  configured: boolean;
  provider: 'local';
  baseUrl: string;
  model: string | null;
}

export const DEFAULT_LOCAL_AI_BASE_URL = 'http://192.168.178.72:8081/v1';

let runtimeBaseUrl: string | null = null;
let runtimeModel: string | null = null;

function readEnvValue(name: string): string | null {
  const value = process.env[name]?.trim();
  return value ? value : null;
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '');
}

export function setLocalAiRuntimeConfig(config: { baseUrl?: string | null; model?: string | null }): void {
  if (config.baseUrl !== undefined) {
    const value = config.baseUrl?.trim();
    runtimeBaseUrl = value ? normalizeBaseUrl(value) : null;
  }
  if (config.model !== undefined) {
    const value = config.model?.trim();
    runtimeModel = value || null;
  }
}

export function getLocalAiEditableConfig(): { baseUrl: string; model: string | null } {
  const baseUrl = runtimeBaseUrl || readEnvValue('AI_BASE_URL') || DEFAULT_LOCAL_AI_BASE_URL;
  return {
    baseUrl: normalizeBaseUrl(baseUrl),
    model: runtimeModel || readEnvValue('AI_MODEL'),
  };
}

export function getLocalAiConfig(): LocalAiConfig | null {
  const editable = getLocalAiEditableConfig();
  const baseUrl = editable.baseUrl;
  const apiKey = readEnvValue('AI_API_KEY');
  const model = editable.model;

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
  const editable = getLocalAiEditableConfig();

  return {
    configured: config !== null,
    provider: 'local',
    baseUrl: editable.baseUrl,
    model: editable.model,
  };
}
