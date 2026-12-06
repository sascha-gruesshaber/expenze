# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
# Development (Vite on 5173, Express on 3001)
npm run dev

# Production build + start (serves both on 3000)
npm run build
npm run start

# Type-checking
npx tsc --noEmit --project tsconfig.server.json   # server
npx tsc --noEmit --project tsconfig.client.json    # client (tsconfig.json only has references)

# Database
npm run db:push       # apply schema changes
npm run db:generate   # regenerate Prisma client

# Testing
npm test              # run all tests (vitest)
npm run test:watch    # watch mode
```

Tests use Vitest + Supertest. Test files are in `src/server/__tests__/`. Auth is mocked (passthrough with fixed test user). A separate `prisma/test.db` is used. No linting configured.

## Architecture

**Express 5 backend** (`src/server/`) serves a **React 19 SPA** (`src/client/`) with **SQLite via Prisma** (`prisma/schema.prisma`). In dev, Vite proxies `/api` to Express. In production, Express serves the built SPA and API on one port.

### Server

- **Entry**: `src/server/server.ts` — Express setup, static serving, startup migrations
- **Routes**: `src/server/routes.ts` — all API endpoints (large file, ~2000 lines)
- **Auth**: `src/server/auth.ts` (better-auth config) + `src/server/authMiddleware.ts` (`requireAuth` middleware attaches `userId`/`userEmail`/`userName` to `req`)
- **Database**: `src/server/prisma.ts` — singleton Prisma client with better-sqlite3 adapter
- **AI**: `src/server/ai.ts` (OpenRouter, per-user API keys via `getApiKeyForUser(userId)` — no global env var) + `src/server/chat.ts` (TanStack AI chat with tool-calling, SSE streaming)
- **Routers** (mounted in `routes.ts`): `transactionRoutes.ts` (paginated list `/transactions/page`, CSV export, PATCH, bulk by `ids` or `filter` returning `previous` for undo via `/transactions/restore`; `buildTransactionFilter` is the shared filter; list totals exclude transfers), `importRoutes.ts` (import jobs), `categorySuggestions.ts` (AI category review inbox, rule preview/apply), `insightRoutes.ts` (overview, recurring, anomalies, balance, budgets, AI monthly review), `chatThreads.ts` (saved chat threads)
- **Import**: `src/server/importManager.ts` — persistent job state machine in `import_log` (`queued → parsing → needs_review/conflict/ai_consent → confirmed → importing → done`), in-process worker started in `server.ts`, survives page close and server restart. Duplicate detection counts dedup keys per file vs. DB (multiset), so identical same-day purchases are kept. Undoing a finished import (`DELETE /imports/:id`) releases auto-linked counterparts on other accounts (`releaseTwins(…, autoOnly)`), turns an emptied account with anchor balance back into a virtual one (`demoteEmptiedAccounts`) and re-runs `detectTransfers`. Status changes by the worker and by discard are conditional writes (a discarded job stays discarded)
- **Insights**: `src/server/insights.ts` — recurring payments, anomalies, month overview with budgets/projection, balance history, category trend. All analyses exclude transfers and by default only cover everyday accounts (`account_type = checking`). Refunds reduce the expenses of their category, debits in an income category reduce income; per category a month never goes below 0, the totals use the unclamped net values
- **Money flows**: `src/server/flows.ts` + `flowRoutes.ts` — every account belongs to a zone via `account_type`: `checking` (Alltag), `savings` (Rücklage), `investment` (Anlage), `rental` (Vermietung). `detectTransfers` links a transaction to its own counter account (`transfer_account_id`, sets `is_transfer`) by IBAN, by `BankAccount.match_rules` (extra IBANs, counterparty names) by equal amounts within ±3 days, or as the same-amount counterpart (±5 days) of a transaction already linked to its account; `transfer_locked` marks links the user set and detection leaves alone, except that a newly created or changed account (`detectTransfers(userId, forAccount)`) also takes hand-marked open transfers matching its IBAN/name, and a booking the user just marked as transfer gets a matching own account right away (`linkMarked`, which also re-links a previously released counterpart via `relinkTwins`). Unmarking a linked transfer also releases its auto-linked counterpart (`releaseTwins`); deleting an account leaves its transfers open instead of turning them into expenses. Suggestions can be created as account, assigned to an existing account (`/flows/candidates/assign`, adds a match rule) or released as "no transfer" (`/flows/candidates/release`). The zones of both sides give the meaning: everyday → savings/investment = saving, back = withdrawal, everyday → rental = subsidy (neither expense nor saving). `flowSummary` (`GET /flows`) reports income − expenses − rental subsidy = saved (per account, savings categories without account, rest on the checking account). Accounts without statements (`is_virtual`, `POST /accounts`) have no transactions of their own; their balance is `anchor_balance` at `anchor_date` plus the linked flows before/after. Importing into such an account turns it into a normal one. A transfer whose both sides are imported counts once (`transferEvents`). There are no transfer or savings categories (`category_type` is only `default` or `fallback`): whether a transaction is a transfer is `is_transfer` alone, and analyses ignore its category. A marked transfer without counter account counts nowhere and is listed as a suggestion for an own account (`accountCandidates`); a category set by the user on such a row clears the mark. `migrateTransferCategories` converts old data on startup
- **Category provenance**: `transactions.category_source` (rule | ai | user | import) and `category_locked`; locked rows are never touched by rules or AI
- **Chat tools** (`chat.ts`): read-only analysis tools (incl. `getSavingsFlows` for saving and flows between own accounts) plus `propose*` tools that only return proposals; the client renders them as cards and the user confirms via the normal REST endpoints
- **Chat analysis scripts** (`chatScript.ts`): the `runAnalysis` tool runs a model-written JavaScript in a QuickJS asyncify sandbox (15 s, 64 MB, max. 40 calls); the read tools plus `transactions()` are exposed as synchronous functions, so the sandbox computes sums/percentages instead of the model; `transactions()` fails above `MAX_SCRIPT_ROWS` instead of computing on a part

### Client

- **Entry**: `src/client/main.tsx`
- **Routing**: TanStack Router with file-based routes in `src/client/routes/`. Route tree auto-generated by Vite plugin (`routeTree.gen.ts` — do not edit).
- **Data fetching**: TanStack Query hooks in `src/client/api/hooks.ts`, fetch helpers in `src/client/api/client.ts`
- **URL state**: global filters (year, month, account, dateFrom, dateTo) and page filters live in the URL search params (`lib/urlState.ts`); sidebar links keep the global ones
- **Auth client**: `src/client/lib/auth.ts` — `useSession()`, `signOut`, `authClient`
- **All fetch calls** use `credentials: 'include'`; 401 responses redirect to `/login`

### Parser System (`src/server/parsers/`)

Modular parsers for bank statement import:
- `registry.ts` — auto-detects format (CSV by header, MT940 by `:20:` tag, CAMT.052 by XML namespace, PDF by extension)
- `templateParser.ts` — generic CSV parser driven by column-mapping config
- `mt940Parser.ts` — SWIFT MT940 format (`.mta`/`.sta` files)
- `camt052Parser.ts` — ISO 20022 XML (`.xml` files)
- `pdfParser.ts` — PDF text extraction (`pdfjs-dist`) + AI conversion to CSV
- `builtinTemplates.ts` — built-in templates: CSV (KI-generic), MT940, CAMT.052, PDF (KI-generic). Old bank-specific CSV templates (C24, Volksbank, OLB) deprecated in favor of AI auto-generation.
- `csvUtils.ts` — shared utilities (encoding detection with Windows-1252 fallback, delimiter detection, date/amount parsing with calendar check, `stripCsvPreamble` for bank exports with lines before the header)
- `types.ts` — `parseWarnings` (WeakMap on the returned array): MT940/CAMT report saldo mismatches and unreadable lines there; `parser.ts` passes them on as `saldoWarning`
- `pdfLayout.ts` — PDF → lines with x positions (`extractPdfLayout`), `pdfScript.ts` — runs generated `function parse(doc)` scripts in a QuickJS WASM sandbox (3 s, 64 MB, no I/O), `pdfCompare.ts` — compare results (multiset of date+cents, balances), `saldoCheck`, `consensus`

### Learning PDF import (`src/server/pdfLearning.ts`, `pdfAi.ts`, `pdfRoutes.ts`)

- Every uploaded PDF is stored as a `PdfSample` (layout, not the file). Several ZDR models (`pdf_verify_models`, OpenRouter `provider.zdr`) read it independently; if ≥2 agree and the balance check passes, that is the sample's reference.
- A coder model (`pdf_script_model`) writes one `PdfParser` script per bank layout and repairs it in a loop until it reproduces all references (no regressions, no hardcoded amounts). Each sample the current script reproduces exactly counts as a proof.
- Status: `learning` → `ready` (proofs ≥ `pdf_proofs_required`, default 5) → `active` only by the user (Freischalten, possible from 1 proof). When a `ready` parser matches a PDF in an import, the job waits in `template_choice` (one question per parser): use template (activates), only this one with AI, AI for today (`ai_until_day`), or N more imports with AI (`ai_runs_left`). Ready parsers without an open question are listed as `templates_ready` in `GET /imports`. Active parsers read PDFs without AI; every `pdf_spot_check_every`-th run is verified again; a failing check sets `attention`. "Mit KI nachprüfen & korrigieren" (`/pdf-parsers/:id/reverify`) re-verifies samples and repairs the script. A plain recheck (`startRecheck`, settings change) never calls the coder (`improveParser(…, { repair: false })`), and no repair runs when `ai_import_allowed` is `'false'`.
- Layout-change detection: the coder also returns `anchors` (regex + optional x range, `parsers/pdfAnchors.ts`), pruned to those that hold on every correctly read sample. At import an active parser is only used if all anchors are present and the saldo check passes (proofs always had balances); otherwise the AI path reads the statement and the parser goes to `attention` ("Layout geändert?"). Scripts are asked to throw on unknown layouts. Anchor patterns come from a model and must pass `safeRegex` (no nested quantifiers/backreferences). `tryParser` additionally requires that ≥90 % of the amounts a script returns appear in the statement text (`amountsFromLayout`); drafts with hardcoded amounts or balances are discarded (`hardcodingProblem`).
- Page headers/footers (`parsers/pdfFurniture.ts`): lines that sit at the same height on (almost) every page are learned without AI from a parser's samples (`knownFurnitureLines`: only statements with ≥4 pages count as evidence, at least 3 of them, majority; stored per parser with their height in setting `pdf_furniture`). Shorter statements learn nothing but are cleaned with what was learned for their parser (AI path: parsers whose keywords match), only at the learned height. A booking text containing ≥2 of them is cleaned at import (`cleanResult`, script and AI path) and is a repair task for the coder (`text_problem` in `check_json`, at most `MAX_TEXT_ROUNDS` per script version); it never demotes a parser, amounts decide, and a text-only repair is only accepted if it keeps the rest of the booking text (`keepsText`). `validateResult` additionally strips "Übertrag auf/von Blatt N" (`stripPageBreak`).
- Background work runs in-process (`background()`), `busy` flags are reset on startup. Tests mock `extractPdfLayout` and the pdfAi calls; never commit real statements.

## Key Conventions

### Express 5 Specifics
- Wildcard routes use `{*splat}` syntax, not `*`
- `req.params.id` returns `string | string[]` — always cast with `as string`
- A client disconnect is detected with `res.on('close')` + `!res.writableEnded` (`req.on('close')` does not fire once the body is read)

### Prisma / Database
- Column names are camelCase in DB (`userId`, not `user_id`) — Prisma default
- For models with composite `@@unique` (Setting, Category): use `findFirst` with filters, not `findUnique`
- Raw SQL for transactions must join through bank_accounts: `INNER JOIN bank_accounts a ON t.account_id = a.id AND a.userId = ?`
- BigInt from raw queries needs serialization to Number for JSON responses
- User text in `LIKE` goes through `likePattern` (`sqlHelpers.ts`) with `ESCAPE '\'`; unparsable ids in query params must hit nothing (`-1`), never reach SQL as `NaN`
- Multi-step changes (category rename/delete, resets, account deletion) run in one `prisma.$transaction`
- In raw SQL, use single quotes for `strftime` format strings: `strftime('%Y', ...)` not `strftime("%Y", ...)` — better-sqlite3 treats double quotes as identifiers
- `AccountGroup` model: groups multiple `BankAccount`s, cascades `account_type`/`is_active` to members
- No foreign key on `transactions.transfer_account_id`: deleting an account must go through `unlinkAccount` (as `DELETE /accounts/:id` does)
- `BankAccount` new fields: `bic`, `holder`, `currency`, `notes`, `group_id` (FK to `AccountGroup`)
- `BankTemplate.is_ai_generated` — flags templates auto-generated by AI

### Multi-User Data Scoping
- `userId` column on: `bank_accounts`, `account_groups`, `categories`, `category_rules`, `bank_templates`, `settings`, `import_log`
- Transactions scoped indirectly via `account_id → bank_accounts.userId`
- Built-in templates (`is_builtin: true`) are globally accessible regardless of userId

### UI
- German language throughout (labels, messages, placeholders)
- Tailwind CSS for styling
