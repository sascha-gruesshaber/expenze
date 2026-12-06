# AGENTS.md

expenze: self-hosted household ledger. Express 5 API + React 19 SPA, SQLite via Prisma, German UI.

## Commands

```bash
npm run dev                                       # Vite :5173 + Express :3001 (Vite proxies /api)
npm test                                          # Vitest, all server tests
npx tsc --noEmit --project tsconfig.server.json   # type-check server
npx tsc --noEmit --project tsconfig.client.json   # type-check client (tsconfig.json only has references)
npm run db:push && npm run db:generate            # after editing prisma/schema.prisma
```

Run both type-checks and `npm test` before handing in. There is no linter.

## Where things are

- Server entry `src/server/server.ts` (startup migrations, import worker); API in `src/server/routes.ts` plus the routers it mounts.
- Client routes are file-based in `src/client/routes/`; `routeTree.gen.ts` is generated, never edit it. Data hooks live in `src/client/api/hooks.ts`.
- Tests: `src/server/__tests__/`, Supertest against the real routers, auth mocked to user `test-user-id`, separate `prisma/test.db`.

## Rules that are not obvious from the code

**Data and privacy**
- Every query is scoped to the user. Most tables carry `userId`; transactions are scoped through their account, so raw SQL must `INNER JOIN bank_accounts a ON t.account_id = a.id AND a.userId = ?`. Built-in templates (`is_builtin`) are shared by all users.
- Never commit real bank data. Test fixtures use made-up names, amounts and invalid IBANs (`DE00 0000 …`). PDF tests mock `extractPdfLayout` and the AI calls.
- AI calls go through `src/server/aiProvider.ts` (`resolveAiConfig`, `aiComplete`), never `fetch` a provider directly. With OpenRouter, bank data may only go to Zero Data Retention endpoints (`provider.zdr`, `assertZdrModel`). A key from `AI_API_KEY` is only sent to the installation's own provider/URL.
- Chat tools are read-only or `propose*` (return a proposal, the user confirms via REST). The `runAnalysis` sandbox (QuickJS) is the only place model-written code runs.
- Rows with `category_locked` are never changed by rules or AI.

**Express 5 / Prisma / SQLite**
- Wildcard routes use `{*splat}`; `req.params.id` is `string | string[]`, cast with `as string`.
- Detect a client disconnect with `res.on('close')` + `!res.writableEnded`; `req.on('close')` does not fire once the body is read.
- DB columns are camelCase (`userId`). Models with composite `@@unique` (Setting, Category): use `findFirst`, not `findUnique`.
- Raw queries return BigInt: convert with `serialize()` before `res.json`.
- User text in `LIKE` goes through `likePattern` (`sqlHelpers.ts`) with `ESCAPE '\'`. Unparsable ids in query params must match nothing (`-1`), never reach SQL as `NaN`.
- Multi-step changes (category rename/delete, resets, account deletion) run in one `prisma.$transaction`.
- `transactions.transfer_account_id` has no foreign key: delete accounts only through `unlinkAccount` (as `DELETE /accounts/:id` does).
- In raw SQL use single quotes for strings, e.g. `strftime('%Y', …)`; double quotes are identifiers in SQLite.

**UI**
- All user-facing text in German, du-form. Tailwind for styling. Global filters (year, month, account, dateFrom, dateTo) live in URL search params (`src/client/lib/urlState.ts`).
- Fetch calls use `credentials: 'include'`; a 401 redirects to `/login`.

## Workflow

- Work on a branch, hand in via pull request against `main`; never push to `main`.
- One PR per batch of related changes; open it only when it is finished and self-reviewed.
- Environment variables are documented in `README.md` (table) and `.env.template`; add new ones to both.
