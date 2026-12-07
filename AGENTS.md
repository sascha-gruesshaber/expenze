# AGENTS.md

expenze: self-hosted household ledger. Express 5 API + React 19 SPA, SQLite via Prisma, German UI.

## Commands

```bash
npm run dev                              # Vite :5173 + Express :3001 (Vite proxies /api)
npm run demo                             # demo user demo@example.com with made-up data
npm test                                 # Vitest, all server tests
npm run typecheck                        # server + client
npm run build                            # client production build
npm run db:push && npm run db:generate   # after editing prisma/schema.prisma
```

Run `npm run typecheck`, `npm test` and `npm run build` before handing in; CI runs the same. There is no linter; `noUnusedLocals`/`noUnusedParameters` are on in both tsconfigs.

## Where things are

- Server entry `src/server/server.ts` (startup data fixes, import worker). API routers in `src/server/routes/`, one per area, mounted in `routes/index.ts`; throw `HttpError` (`routes/http.ts`) instead of hand-written try/catch, parse path ids with `idParam`.
- Client routes are file-based in `src/client/routes/`; `routeTree.gen.ts` is generated, never edit it. Query hooks per area in `src/client/api/` (`hooks.ts` re-exports them). Use the shared pieces in `src/client/components/ui/` (Modal, Button, Confirm, Field, Card, Kpi, Notice, States) and the formatters in `src/client/lib/format.ts` instead of building new variants.
- Architecture overview: `docs/architecture.md`; local setup: `docs/development.md`.
- Tests: `src/server/__tests__/`, Supertest against the real routers, auth mocked to user `test-user-id`, separate `prisma/test.db`.

## Rules that are not obvious from the code

**Data and privacy**
- Every query is scoped to the user. Most tables carry `userId`; transactions are scoped through their account, so raw SQL must `INNER JOIN bank_accounts a ON t.account_id = a.id AND a.userId = ?`. Built-in templates (`is_builtin`) are shared by all users.
- Never commit real bank data. Test fixtures use made-up names and amounts, and made-up IBANs on the non-existent bank code `00000000` (`fakeIban(n)` in `__tests__/helpers.ts`; the check digits must be valid, expenze discards IBANs that fail the checksum). PDF tests mock `extractPdfLayout` and the AI calls.
- AI calls go through `src/server/aiProvider.ts` (`resolveAiConfig`, `aiComplete`), never `fetch` a provider directly. With OpenRouter, bank data may only go to Zero Data Retention endpoints (`provider.zdr`, `assertZdrModel` in `openrouter.ts`). A key from `AI_API_KEY` is only sent to the installation's own provider/URL.
- Upload tokens (`/api/upload/*`, mounted before `requireAuth`) may only submit files and ask whether a file hash is known. Never add a route there that returns user data.
- Original statement files live outside the database in `ARCHIVE_DIR` (`archive.ts`). Whatever deletes imports or a user must also remove the files (`releaseDocument`, `removeArchiveFiles`).
- Chat tools are read-only or `propose*` (return a proposal, the user confirms via REST). The `runAnalysis` sandbox (QuickJS) is the only place model-written code runs.
- Rows with `category_locked` are never changed by rules or AI.
- Own accounts are recognised by IBAN: compare only checksum-valid IBANs (`validIban` in `util.ts`), names apply only to bookings without an IBAN. No category rule and no AI suggestion may hang on an own IBAN or on the name the own accounts run under (`ownAccounts.ts`); new rules carry a direction when the counterparty both pays and receives.

**Express 5 / Prisma / SQLite**
- Wildcard routes use `{*splat}`; `req.params.id` is `string | string[]`, cast with `as string`.
- Detect a client disconnect with `res.on('close')` + `!res.writableEnded`; `req.on('close')` does not fire once the body is read.
- DB columns are camelCase (`userId`). Models with composite `@@unique` (Setting, Category): use `findFirst`, not `findUnique`.
- Raw queries return BigInt: convert with `serialize()` before `res.json`.
- Settings go through `src/server/settings.ts`; account scope and date filters through `scopeFromQuery`/`scopeSql`/`dateSql` (`sqlHelpers.ts`).
- User text in `LIKE` goes through `likePattern` (`sqlHelpers.ts`) with `ESCAPE '\'`. Unparsable ids in query params must match nothing (`-1`), never reach SQL as `NaN`.
- Multi-step changes (category rename/delete, resets, account deletion) run in one `prisma.$transaction`.
- `transactions.transfer_account_id` has no foreign key: delete accounts only through `unlinkAccount` (as `DELETE /accounts/:id` does).
- In raw SQL use single quotes for strings, e.g. `strftime('%Y', …)`; double quotes are identifiers in SQLite.

**UI**
- All user-facing text in German, du-form, short. Terms: „Buchung“ (not Transaktion), „Vorlage“ (not Template/Parser), „Empfänger“ for the counterparty, „Gegenkonto“ only for the own account of a transfer, „festgeschrieben“ for locked categories. Typography: „…“ quotes, `…`, ` – `, `z. B.`, `12 %`. Server error messages that reach the user follow the same rules. Global filters (year, month, account, dateFrom, dateTo) live in URL search params (`src/client/lib/urlState.ts`).
- Two themes, „Papier“ (light) and „Tinte“ (dark), both from the tokens in `globals.css`; never use raw color classes or `dark:` variants, a token that works in one theme works in the other. There is no accent hue: `accent` is the theme's text color (primary buttons, selection) with `on-accent` on top. Color belongs to data: `good` for income and success, `exp-red` for errors and overruns, `exp-amber` warnings, `exp-blue` hints, `cat-1`…`cat-7` + `cat-rest` for categories (`lib/categoryColors.ts`). Expense amounts are plain `text-text`, only income is `text-good`.
- Charts draw on canvas and read `C` from `lib/colors.ts` at render time (`chartColors()`, `nivoTheme()`, …), never module-level color constants. Every component that reads `C` calls `useChartTheme()` (`lib/theme.ts`) so it redraws on a theme change; put the theme into `useMemo` dependencies when colors are computed there.
- One typeface, Mona Sans: `font-heading` (wide) for headings, `num` (narrow) for amounts. No `tabular-nums` (Mona Sans only has tabular figures with a slashed zero) and no all-caps labels.
- Phones get the tab bar (`layout/TabBar.tsx`), wider screens the rail (`layout/Rail.tsx`); both read `layout/nav.ts`. `Modal` and `TransactionDrawer` turn into bottom sheets below `sm`. Button rows stay on one line on phones: give `Button` a `short` label (empty = icon only) or hide part of the text with `max-sm:sr-only` instead of letting the row wrap.
- Fetch calls use `credentials: 'include'`; a 401 redirects to `/login`.

## Workflow

- Work on a branch, hand in via pull request against `main`; never push to `main`.
- One PR per batch of related changes; open it only when it is finished and self-reviewed.
- Environment variables are documented in `README.md` (table) and `.env.template`; add new ones to both.

## Pull requests

Title and description are in English, short and to the point; the UI stays German. The title becomes the commit on `main`, so it says what changes, not how. The description follows this template; drop a section that has nothing to say:

```markdown
## What

- <what changes for the user and why, 1–5 bullets; no file lists, nothing the diff already shows>

## Screenshots

<only for visible UI changes: the few states that show the change>

## Testing

- <what was run and looked at>
- <what was not checked>
```

- Screenshots show demo data only (`npm run demo`), never real bank data; the repo is public. Take them at the size that matters for the change (phone width for phone layouts) and in the theme where it shows.
- `scripts/pr-screenshots.sh <pr-number> <image>…` stores them on the `pr-assets` branch (never merged) and prints the Markdown to paste. Use a table to put before/after or several phone screens side by side.
- A later round on the same PR updates the description instead of appending a log of rounds.
