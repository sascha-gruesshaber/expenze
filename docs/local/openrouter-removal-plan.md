# OpenRouter Removal Plan

This is a planning document only. It describes how to remove OpenRouter and use a local OpenAI-compatible API in the LAN.

Target configuration:

```env
AI_BASE_URL=http://local-ai-host:port/v1
AI_API_KEY=local-or-placeholder-key
AI_MODEL=local-model-name
```

Security goal: financial data may be sent only to the configured local LAN AI API, not to OpenRouter or any third-party model provider.

## Current OpenRouter Inventory

### Server Files

`src/server/ai.ts`

- Main OpenRouter integration file.
- Defines `OPENROUTER_BASE = 'https://openrouter.ai/api/v1'`.
- Defines OpenRouter-specific model defaults:
  - `DEFAULT_MODEL = 'google/gemini-3.1-flash-lite-preview'`
  - `PRESET_MODELS`
  - `FREE_MODEL = { id: 'openrouter/free', label: 'Kostenlos (Auto-Router)' }`
- Stores and reads a per-user OpenRouter key from the database setting key `openrouter_api_key`.
- Reads and writes model choices using setting key `ai_model`.
- Reads and writes custom model choices using setting key `custom_models`.
- Calls OpenRouter model-list endpoints:
  - `GET https://openrouter.ai/api/v1/models`
  - `GET https://openrouter.ai/api/v1/models/user`
- Calls OpenRouter ZDR endpoint:
  - `GET https://openrouter.ai/api/v1/endpoints/zdr`
- Calls OpenRouter chat completions endpoint:
  - `POST https://openrouter.ai/api/v1/chat/completions`
- Adds OpenRouter-specific request body field when ZDR is available:
  - `provider: { zdr: true }`

OpenRouter-specific functions and types in `src/server/ai.ts`:

- `OpenRouterModel`
- `OPENROUTER_BASE`
- `DEFAULT_MODEL`
- `PRESET_MODELS`
- `FREE_MODEL`
- `getApiKeyForUser`
- `hasApiKeyForUser`
- `fetchRawModels`
- `fetchZdrModelIds`
- `isZdrSupported`
- `fetchAvailableModelIds`
- `isTextCapable`
- `fetchAllModels`
- `getModelForUser`
- `callWithRetry`
- `callAiForText`
- `categorizeGroups`
- `generateTemplateConfig`
- `suggestCategoryPattern`

`src/server/chat.ts`

- Imports `OPENROUTER_BASE`, `getApiKeyForUser`, and `getModelForUser` from `src/server/ai.ts`.
- Rejects chat if no OpenRouter API key is stored.
- Creates the chat adapter with:
  - `createOpenaiChat(model as any, apiKey, { baseURL: OPENROUTER_BASE })`
- Comment says the cast is for OpenRouter compatibility.
- Streams chat responses to the browser with Server-Sent Events.
- Uses tool calls that query local financial data and pass the results into the model conversation.

`src/server/parser.ts`

- Imports `callAiForText`, `generateTemplateConfig`, and `hasApiKeyForUser`.
- PDF import requires AI and currently throws an `OPENROUTER_API_KEY` error when missing.
- Unknown CSV template detection uses AI only when `hasApiKeyForUser(userId)` is true.

`src/server/routes.ts`

- Imports OpenRouter-related helpers from `src/server/ai.ts`.
- Internal app endpoints currently tied to OpenRouter settings:
  - `GET /api/settings/api-key`
  - `PUT /api/settings/api-key`
  - `DELETE /api/settings/api-key`
  - `GET /api/settings/ai-model`
  - `PATCH /api/settings/ai-model`
  - `GET /api/settings/ai-model/browse`
  - `POST /api/settings/ai-model/custom`
  - `DELETE /api/settings/ai-model/custom`
- Internal AI endpoints that use OpenRouter through `src/server/ai.ts`:
  - `POST /api/ai/suggest-pattern`
  - `POST /api/ai/batch-categorize`
- AI import consent endpoints are not OpenRouter-specific by themselves, but their text and behavior currently refer to sending data to OpenRouter:
  - `GET /api/settings/ai-import`
  - `PUT /api/settings/ai-import`
- Error handling includes OpenRouter-specific messages about API limits, invalid keys, and OpenRouter settings.

### Client Files

`src/client/api/hooks.ts`

- Comment says `OpenRouter API Key`.
- Provides client hooks for:
  - `/settings/api-key`
  - `/settings/ai-model`
  - `/settings/ai-model/browse`
  - `/settings/ai-model/custom`
- Types include OpenRouter/ZDR concepts:
  - `zdrModelIds`
  - `availableModelIds`
  - `supportsZdr`
  - model pricing fields
  - provider list

`src/client/routes/settings.tsx`

- Shows an `OpenRouter API-Key` settings section.
- Links to `https://openrouter.ai/settings/keys`.
- Requires keys to start with `sk-`.
- Placeholder is `sk-or-v1-...`.
- Shows OpenRouter privacy and ZDR text.
- Shows an OpenRouter-driven model dropdown.
- Uses ZDR shield indicators.
- Warns that PDF and unknown CSV data are sent to `KI-Dienst (OpenRouter)`.

`src/client/components/layout/AiModelSwitcher.tsx`

- Shows missing key text that refers to `OPENROUTER_API_KEY` in `.env`.
- Shows OpenRouter model availability errors.
- Contains an info dialog explaining OpenRouter as the AI gateway.
- Links to `https://openrouter.ai` and `https://openrouter.ai/settings/keys`.
- Mentions `Kostenlos (Auto-Router)`.
- Shows ZDR explanations and shield indicators.

`src/client/components/layout/ModelBrowserDialog.tsx`

- Implements OpenRouter-style model browser:
  - provider filters
  - price filters
  - free/paid model handling
  - ZDR filter
  - context length
  - pricing display
- Depends on `/settings/ai-model/browse`.

`src/client/components/import/ImportQueue.tsx`

- AI consent panel says PDF full content or CSV first lines are sent to `KI-Dienst (OpenRouter)`.

### Documentation Files

`README.md`

- Says AI suggestions use OpenRouter.
- Says chat uses multiple providers via OpenRouter.
- Says per-user OpenRouter API keys are stored in settings.
- Lists `OpenRouter API` in the tech stack.
- Says AI features require an OpenRouter API key configured after login.

`docs/local/README.md`

- Already states the target direction:
  - Raspberry Pi 5
  - Docker Compose
  - local OpenAI-compatible AI API
  - no OpenRouter dependency

### Package And Environment

`package.json`

- Does not directly contain OpenRouter package names.
- Uses OpenAI-compatible TanStack packages:
  - `@tanstack/ai`
  - `@tanstack/ai-openai`
  - `@tanstack/ai-react`
- These can remain if they work with a local OpenAI-compatible endpoint.

`.env.template`

- Currently has no `OPENROUTER_API_KEY`.
- Currently has no `AI_BASE_URL`, `AI_API_KEY`, or `AI_MODEL`.

`Dockerfile`

- Currently has no AI environment variables.
- Runtime uses `npm start`.

`docker-compose.yml`

- Loads `.env` through `env_file`.
- Currently has no explicit AI variables documented.

### Setting Keys In SQLite

OpenRouter-specific or AI-related setting keys currently used:

- `openrouter_api_key`: per-user API key for OpenRouter. This should be removed or migrated away.
- `ai_model`: per-user selected model. This conflicts with the target central `AI_MODEL` environment variable.
- `custom_models`: per-user OpenRouter/custom model list. This likely becomes unnecessary.
- `ai_import_allowed`: user consent for AI-assisted import. This is still useful, but text should say local AI API, not OpenRouter.

### User-Facing OpenRouter Text

Known user-facing strings that must be changed or removed:

- `OpenRouter API-Key`
- `OpenRouter API-Key` link text.
- `https://openrouter.ai`
- `https://openrouter.ai/settings/keys`
- `OpenRouter Datenschutz-Einstellungen`
- `Zero Data Retention`
- `ZDR`
- `Kostenlos (Auto-Router)`
- `OPENROUTER_API_KEY`
- `sk-or-v1-...`
- `API-Key muss mit "sk-" beginnen`
- `Kein OpenRouter API-Key konfiguriert`
- `OpenRouter API-Limit erreicht`
- `OpenRouter API-Key ungültig`
- `KI-Dienst (OpenRouter)`
- README descriptions of OpenRouter as gateway/provider.

## Replacement Design

### Environment Variables

Use process environment variables as the single source of truth:

- `AI_BASE_URL`: base URL of the local OpenAI-compatible API, for example `http://192.168.1.20:11434/v1`.
- `AI_API_KEY`: API key sent as Bearer token. For local systems that do not check keys, allow a harmless placeholder such as `local`.
- `AI_MODEL`: model name passed in the OpenAI-compatible request body.

Recommended validation:

- Fail AI features with a clear local configuration error if `AI_BASE_URL` or `AI_MODEL` is missing.
- Allow `AI_API_KEY` to be empty only if the local adapter is known to support no-auth requests. Safer first version: require it, even if the value is `local`.
- Normalize `AI_BASE_URL` so calls do not accidentally produce `//chat/completions`.
- Do not accept or display these values through the browser UI.

### Server API Shape

Replace OpenRouter-specific helpers with generic local AI helpers:

- `getAiConfig()`
  - Reads `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL`.
  - Returns `{ baseUrl, apiKey, model }`.
- `hasAiConfig()`
  - Checks whether local AI config is usable.
- `callLocalChatCompletion(messages, options)`
  - Calls `${AI_BASE_URL}/chat/completions`.
  - Sends `Authorization: Bearer ${AI_API_KEY}` only when configured.
  - Sends OpenAI-compatible fields: `model`, `messages`, `temperature`.
  - Does not send OpenRouter-only `provider` or `zdr` fields.
- `callAiForJson(prompt, temperature)`
  - Replaces `callWithRetry`.
  - Keeps strict JSON extraction and validation.
- `callAiForText(prompt, userId?)`
  - No longer needs `userId` for API key/model lookup.
  - Uses environment config.

### Internal App Endpoints

Preferred first version for local self-hosting:

- Remove or disable API-key editing endpoints in the UI:
  - no browser form for `AI_API_KEY`
  - no storage of local AI key in SQLite
- Keep a read-only AI status endpoint if needed:
  - `GET /api/settings/ai-status`
  - Returns safe booleans/strings only, for example `{ configured: true, model: "..." }`.
  - Must not return `AI_API_KEY`.
- Simplify model settings:
  - `AI_MODEL` comes from environment.
  - No model browser.
  - No per-user model selection in the first safe implementation.

Compatibility option:

- Keep `/api/settings/ai-model` temporarily but make it read-only from environment.
- Return a minimal response compatible with existing UI while the UI is simplified.
- Do not call model-list endpoints.

### Client UX

Replace OpenRouter setup UI with local status text:

- Show whether local AI is configured.
- Show configured model name.
- Explain that configuration is done in `.env` or Docker Compose, not in browser settings.
- Keep the AI import consent toggle, but change wording to local AI API in the LAN.
- Remove ZDR, pricing, provider, free-model, OpenRouter account, and OpenRouter key language.

## Code Paths That Currently Require An OpenRouter API Key

These paths call `getApiKeyForUser` or `hasApiKeyForUser`:

- Chat:
  - `POST /api/chat` in `src/server/chat.ts`
  - Requires `openrouter_api_key`.
- PDF import:
  - `parseFile(... ext === 'pdf')` in `src/server/parser.ts`
  - Calls `callAiForText`.
- Unknown CSV template generation:
  - `parseFile(... ext === 'csv' && no parser matched)` in `src/server/parser.ts`
  - Calls `hasApiKeyForUser`, then `generateTemplateConfig`.
- Batch categorization:
  - `POST /api/ai/batch-categorize` in `src/server/routes.ts`
  - Calls `categorizeGroups`.
- Suggested category rule:
  - `POST /api/ai/suggest-pattern` in `src/server/routes.ts`
  - Calls `suggestCategoryPattern`.
- Model status and browser:
  - `GET /api/settings/ai-model`
  - `GET /api/settings/ai-model/browse`
- API-key management:
  - `GET /api/settings/api-key`
  - `PUT /api/settings/api-key`
  - `DELETE /api/settings/api-key`

## Code Paths That Call Model Or ZDR Endpoints

Model list calls:

- `fetchRawModels(null)` calls `GET ${OPENROUTER_BASE}/models`.
- `fetchRawModels(apiKey)` calls `GET ${OPENROUTER_BASE}/models/user`.
- `fetchAvailableModelIds(apiKey)` calls `fetchRawModels(apiKey)`.
- `fetchAllModels(apiKey)` calls `fetchRawModels(apiKey)`.
- `GET /api/settings/ai-model` calls `fetchAvailableModelIds(apiKey)`.
- `GET /api/settings/ai-model/browse` calls `fetchAllModels(apiKey)`.

ZDR calls:

- `fetchZdrModelIds()` calls `GET ${OPENROUTER_BASE}/endpoints/zdr`.
- `isZdrSupported(model)` calls `fetchZdrModelIds()`.
- `GET /api/settings/ai-model` calls `fetchZdrModelIds()`.
- `fetchAllModels(apiKey)` calls `fetchZdrModelIds()`.
- AI completion calls use the ZDR result to add `provider: { zdr: true }`.

Completion calls:

- `callWithRetry(...)` calls `POST ${OPENROUTER_BASE}/chat/completions`.
- `callAiForText(...)` calls `POST ${OPENROUTER_BASE}/chat/completions`.
- `src/server/chat.ts` uses TanStack's OpenAI adapter with `baseURL: OPENROUTER_BASE`.

## Code Paths That Send Prompts Or Financial Data To AI

PDF import:

- File: `src/server/parser.ts`
- Flow: PDF buffer -> `extractPdfText` -> `convertPdfToCsv` -> `callAiForText`.
- Data sent: extracted PDF text, likely full statement text, plus prompt instructions.
- Sensitivity: very high. May include account numbers, IBANs, names, counterparties, balances, transaction descriptions, dates, and amounts.

Unknown CSV template generation:

- File: `src/server/parser.ts`
- Flow: raw CSV -> first six lines -> `generateTemplateConfig`.
- Data sent: CSV header and first sample lines.
- Sensitivity: high. May include real counterparties, amounts, dates, account metadata, and bank-specific columns.

Batch categorization:

- Files: `src/server/routes.ts`, `src/server/ai.ts`
- Flow: `/api/ai/batch-groups` reads uncategorized transactions; `/api/ai/batch-categorize` sends grouped samples.
- Data sent: counterparty names, sample descriptions, sample amounts, direction, existing category names.
- Sensitivity: high.

Suggested category rule:

- Files: `src/server/routes.ts`, `src/server/ai.ts`
- Flow: selected transaction and similar samples -> `suggestCategoryPattern`.
- Data sent: counterparty, description, similar transaction descriptions, chosen category.
- Sensitivity: high.

Chat:

- File: `src/server/chat.ts`
- Flow: user messages + tool results -> streaming AI response.
- Data available to tools:
  - transactions
  - monthly analysis
  - category breakdown
  - summary
  - accounts
  - category monthly trends
  - account groups
- Data sent through tool results may include counterparties, descriptions, categories, bank names, IBANs, amounts, dates, totals, and transaction IDs.
- Sensitivity: very high.

## Compatibility Risks

Streaming:

- The current chat uses TanStack AI streaming and Server-Sent Events.
- A local OpenAI-compatible API must support streaming in the way `@tanstack/ai-openai` expects.
- Some local runtimes implement `/v1/chat/completions` but differ in streaming chunks, tool-call chunks, or finish reasons.
- Safe approach: first migrate non-streaming JSON/text AI calls, then migrate chat streaming separately.

Tool calls:

- Chat relies on model tool calling.
- Many local models either do not support tool calls or support them imperfectly.
- If tool calls fail, chat may answer without querying the database, or may produce malformed tool arguments.
- Safe approach: test with read-only tools first, and keep category-changing tool calls disabled until local model behavior is proven.

JSON output:

- `generateTemplateConfig`, `categorizeGroups`, and `suggestCategoryPattern` expect strict JSON.
- Local models may wrap JSON in Markdown, omit fields, return comments, or use invalid types.
- Current code extracts the first `{...}` block and parses it. This may fail on nested or explanatory output.
- Safe approach: keep validation, keep fallback behavior, add small tests with recorded fake local AI responses.

Model lists:

- OpenRouter provides model metadata, pricing, context length, and provider availability.
- A local API may not provide compatible `/models` metadata, or may return a much smaller/different shape.
- Safe approach: remove the model browser initially. Use `AI_MODEL` from environment.

ZDR:

- ZDR is OpenRouter-specific and should be removed.
- For local LAN AI, privacy comes from local deployment boundaries, not provider ZDR claims.
- UI should not show ZDR shields.

Local model quality:

- PDF-to-CSV and CSV-template generation need reliable extraction and structured output.
- Smaller local models may make formatting mistakes.
- Safe approach: keep manual import paths and built-in templates working without AI.

Authentication:

- Some local APIs require no API key, some require a dummy key, some require a real local token.
- Safe approach: support `AI_API_KEY` but never expose it to the browser.

Privacy:

- Even with local AI, prompts contain sensitive financial data.
- Do not log prompts, completions, or tool results.
- Ensure `AI_BASE_URL` points to a LAN host, not a public provider URL.

## Safe Phased Implementation Checklist

Phase 1: Server AI configuration only

- Add `AI_BASE_URL`, `AI_API_KEY`, and `AI_MODEL` to `.env.template`.
- Add a local AI config helper in server code.
- Do not remove OpenRouter UI yet.
- Add tests for config validation.
- Run `npm run build` and `npm test`.

Phase 2: Replace non-chat AI calls

- Replace `OPENROUTER_BASE` completion calls with `${AI_BASE_URL}/chat/completions`.
- Remove `provider: { zdr: true }` from request bodies.
- Make PDF import, unknown CSV template generation, batch categorization, and pattern suggestion use env config.
- Replace OpenRouter error messages with local AI configuration messages.
- Keep existing consent flow.
- Run `npm run build` and `npm test`.

Phase 3: Remove model-list and ZDR dependencies

- Remove `fetchRawModels`, `fetchZdrModelIds`, `fetchAvailableModelIds`, and `fetchAllModels`.
- Remove `/api/settings/ai-model/browse` or return a minimal local-only response temporarily.
- Remove `PRESET_MODELS` and `FREE_MODEL`.
- Make model status read from `AI_MODEL`.
- Run `npm run build` and `npm test`.

Phase 4: Simplify UI

- Remove browser-side API-key editing for OpenRouter.
- Remove model browser, pricing filters, provider filters, and ZDR indicators.
- Replace settings text with local AI status and setup instructions.
- Change import consent text from OpenRouter to local AI API.
- Run `npm run build` and `npm test`.

Phase 5: Chat migration

- Change `src/server/chat.ts` to use local `AI_BASE_URL`, `AI_API_KEY`, and `AI_MODEL`.
- Test streaming against the chosen local API.
- If tool calls are unreliable, temporarily disable write-capable tool calls such as category updates.
- Keep logs free of prompts, tool results, and transaction data.
- Run `npm run build` and `npm test`.

Phase 6: Documentation and cleanup

- Update README and local docs.
- Document required local AI API capabilities:
  - OpenAI-compatible `/v1/chat/completions`
  - JSON-capable responses
  - streaming support for chat, if chat remains enabled
  - tool-call support, if chat tools remain enabled
- Search for remaining `openrouter`, `OPENROUTER`, `ZDR`, and `OPENROUTER_API_KEY`.
- Run `npm run build`, `npm test`, and `git status --short`.

## Suggested Small Commits

1. `docs: add OpenRouter removal plan`
   - Add this document only.

2. `config: add local AI environment variables`
   - Update `.env.template`.
   - Add server config helper.
   - No behavior change yet.

3. `server: route non-chat AI calls to local API`
   - Replace direct OpenRouter completion calls.
   - Keep import consent and fallback behavior.

4. `server: remove OpenRouter model and ZDR lookups`
   - Remove model-list and ZDR endpoint calls.
   - Simplify model status to `AI_MODEL`.

5. `ui: replace OpenRouter AI settings with local AI status`
   - Remove key editing, model browser, pricing, provider, and ZDR UI.
   - Update consent wording.

6. `chat: use local OpenAI-compatible API`
   - Move chat adapter to `AI_BASE_URL`.
   - Verify streaming and tool calls.

7. `docs: document Raspberry Pi local AI setup`
   - Update README and `docs/local`.
   - Include Docker Compose examples without secrets.

## Acceptance Criteria

- No code references remain for `openrouter`, `OPENROUTER`, `OPENROUTER_API_KEY`, `ZDR`, or `openrouter.ai`.
- AI requests use only `AI_BASE_URL`, `AI_API_KEY`, and `AI_MODEL`.
- No AI secret is stored in SQLite.
- The browser never receives `AI_API_KEY`.
- No prompts, completions, imported bank data, or transaction data are logged.
- `npm run build` succeeds.
- `npm test` succeeds.
- Docker deployment can point to a local LAN AI API without exposing financial data to third-party AI providers.
