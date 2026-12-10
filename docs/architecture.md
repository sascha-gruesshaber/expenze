# Architecture

expenze is one Node process: an Express 5 server with the API, the auth endpoints and (in production) the built React app, plus an in-process import worker. All data lives in one SQLite file accessed through Prisma.

```
Browser (React SPA) ──/api──▶ Express ──▶ Prisma ──▶ SQLite
                                 │
                                 ├─ import worker (same process, jobs in import_log)
                                 └─ AI provider (OpenRouter / Anthropic / OpenAI / own server), optional
```

## Code map

| Path | Content |
|------|---------|
| `src/server/server.ts` | Startup: CORS, auth handler, API router, static files, startup data fixes, import worker |
| `src/server/routes/` | One router per area (`accounts`, `analysis`, `categories`, `imports`, `transactions`, `flows`, `insights`, `pdf`, `chat`, …), mounted in `routes/index.ts` behind `requireAuth`; `http.ts` holds `HttpError`, `idParam` and the error middleware |
| `src/server/parsers/` | File formats: detection (`registry.ts`), CSV templates, MT940, CAMT.052, PDF layout and sandboxed PDF scripts |
| `src/server/importManager.ts` | Import job state machine and worker |
| `src/server/pdfLearning.ts`, `pdfAi.ts` | Learning PDF import |
| `src/server/archive.ts`, `zip.ts` | Archive of original statement files (files on disk, `documents` table), ZIP download |
| `src/server/uploadTokens.ts`, `uploadScript.ts` | Upload tokens and the generated script (Bash or PowerShell) for automatic uploads |
| `src/server/flows.ts` | Transfers between own accounts, account zones, balances, money flows |
| `src/server/insights.ts` | Recurring payments, anomalies, month overview with budgets, balance history |
| `src/server/categorySuggestions.ts` | AI category suggestions for "Sonstiges" |
| `src/server/aiProvider.ts`, `openrouter.ts` | The only way to call an AI model; ZDR enforcement |
| `src/server/chat.ts`, `chatScript.ts` | Chat tools, system prompt, QuickJS sandbox for analysis scripts |
| `src/client/routes/` | File-based TanStack Router pages (`routeTree.gen.ts` is generated) |
| `src/client/api/` | TanStack Query hooks per area, `client.ts` with the fetch helpers |
| `src/client/components/ui/` | Shared building blocks: `Modal`, `Button`, `Confirm`, `Field`, `Card`, `Kpi`, `Notice`, loading and empty states |
| `src/client/lib/` | Formatting (`format.ts`), chart colors, URL state, labels |
| `prisma/schema.prisma` | Database schema (applied with `prisma db push`) |

## Users and data scoping

Login is passwordless (better-auth with magic links and passkeys). `requireAuth` puts the user id on `req.userId`. Every table that belongs to a user has a `userId` column; transactions belong to a user through their bank account, so raw SQL joins `bank_accounts` and filters on `a.userId`. Built-in import templates are the only shared rows.

A new user gets the default categories and rules (`seedCategories.ts`). Defaults added in later versions are added to existing users once; categories or rules a user deleted do not come back.

## Import

An upload creates a row in `import_log` and returns immediately. The worker processes jobs one by one, so an import survives closing the tab and restarting the server.

```
queued ─▶ parsing ─▶ conflict          several templates match, the user picks one
                  ├▶ ai_consent        unknown CSV or a PDF: the user allows the AI to read it
                  ├▶ template_choice   a learned PDF template is ready: use it or keep using AI
                  ├▶ needs_review      preview with duplicates, the user confirms
                  └▶ confirmed ─▶ importing ─▶ done
any state before done ─▶ discarded;  failures ─▶ error
```

Files the user doesn't need to look at (known format, no AI involved) can skip `needs_review` ("Automatisch übernehmen").

**Formats.** `registry.ts` detects the format: CSV by its header line, MT940 by the `:20:` tag, CAMT.052 by the XML namespace, PDF by extension. CSV files are parsed by a column-mapping template. For an unknown CSV layout the AI writes such a template once from the first lines of the file (`templateAi.ts`); after that the bank's files import without AI.

**Duplicates.** Each transaction gets a `dedup_key` (account, date, amount, direction). The import counts keys per file and per database and only skips as many as already exist, so two identical purchases on the same day are both kept, and re-importing an overlapping export adds only the new rows.

**Automatic upload.** A user can create upload tokens (Einstellungen → Auto-Upload). Each comes with a generated script (Bash for Linux, macOS and NAS, PowerShell for Windows) that walks a folder, asks `GET /api/upload/known/<sha256>` for every file and sends unknown ones to `POST /api/upload`. These two routes are mounted before `requireAuth` and authenticate with `Authorization: Bearer <token>` (`requireUploadToken`); a token cannot reach any other route (the router ends every other path under `/api/upload` with 404), and only its SHA-256 is stored. The script sends each file once: a file counts as known as long as an import with its hash exists, whatever its state, so discarded or failed files do not come back every week. An undone import therefore stays in `import_log` as `discarded` (hidden from the history) instead of being deleted. Uploads in the browser never skip, so anything can be imported again by hand.

**Archive.** Right after an import reaches `done`, the original file moves from `import_log.file_data` to `ARCHIVE_DIR/<user>/<sha256>.<ext>` and a `documents` row records title, account and period. `archiveImport` checks afterwards that a finished import still holds the file and removes it again otherwise (undo, reset or account deletion in the meantime). The period is the range of the booking dates, or the period printed on the statement if all bookings lie inside it. For PDFs the AI models and the parser scripts also return `statement: { title, from, to }`; it is not part of the consensus or of a script's proof. Without a title from the document one is built ("Kontoauszug November 2026"). The same file is archived once and its row points to the import that owns the bookings (`import_id`); it is removed when its last finished import is undone, and resets delete the user's archive folder.

**Accounts.** Accounts are created from the IBAN or account number in the file. Accounts without statements ("virtual" accounts, e.g. a broker account) can be created by hand; their movements come from the transfers of other accounts.

## Learning PDF import

PDF statements have no fixed format, so expenze learns one parser script per bank layout:

1. Every uploaded PDF is stored as a `PdfSample` (the text layout with x positions, not the file).
2. Several AI models read the sample independently. If at least two agree and the result matches the statement's opening and closing balance, that reading becomes the sample's reference.
3. A coder model writes a `parse(doc)` script for the layout and repairs it until it reproduces every reference exactly. Scripts run in a QuickJS sandbox (WebAssembly, 3 s, 64 MB, no I/O).
4. Each sample the current script reproduces is a proof. With enough proofs (`pdf_proofs_required`, default 5) the template is `ready`; the next import of that bank asks whether to use it. Once the user unlocks it (`active`), the bank's PDFs import without AI.
5. An active template is only used if its layout anchors are present and the balance check passes; otherwise the AI reads the statement and the template is marked for attention ("Layout geändert?"). Every n-th import (`pdf_spot_check_every`) is checked against the AI again.

With only one AI model, PDFs are still imported (checked against the balance), but no scripts are learned.

## Categories

Each transaction has a category plus its provenance in `category_source` (`rule`, `ai`, `user`, `import`) and a `category_locked` flag.

- **Rules** match keywords, exact text, a regex, the counterparty IBAN or the creditor ID, against counterparty and/or description, optionally for one direction only (spending or income). Keywords of up to four characters match whole words only. Lower priority numbers win; user rules come before default rules.
- **AI suggestions** group the open transactions in "Sonstiges" by counterparty and direction and suggest a category per group. The user accepts, changes or rejects; rejected groups come back only when new transactions of that counterparty arrive. The rule offered with a suggestion uses the most reliable identifier the group has: creditor ID, then IBAN (each only if no other counterparty shares it), then the exact name. Card payments that run under a payment processor's name („DZ BANK AG“, „Nexi“) are grouped by the merchant in the purpose instead, and the rule matches that merchant in the description; nothing is ever offered on the processor's name or identifiers.
- Bookings with the user's own accounts are not a matter of category: there are no rules and no AI suggestions for an own IBAN or for the name the own accounts run under (`ownAccounts.ts`). They are transfers, or show up as a suggested own account.
- Whatever the user sets by hand is locked. Rules and AI never change locked rows. "Zuordnung neu aufbauen" re-evaluates everything else from the rules, including accepted AI suggestions.

## Transfers and money flows

Accounts have a type that puts them in a zone: everyday (`checking`), `savings`, `investment` or `rental`. A transfer between two own accounts is marked `is_transfer` with the other account in `transfer_account_id`. They are detected from the counterparty IBAN: a booking that names a valid IBAN belongs to the account with that IBAN and to no other. Names configured on an account only apply to bookings without an IBAN. The matching booking of the same amount on the other account is linked too, unless it names a different IBAN or is a card payment or direct debit. The user can set or correct transfers by hand (`transfer_locked`). What statements put into the IBAN field without being an IBAN (creditor IDs, references) is removed at import.

Transfers are never counted as income or spending. Analyses default to everyday accounts; the Geldflüsse page shows what moved between zones, the savings rate and the balance of accounts without statements, derived from one known balance (`anchor_balance`) plus the transfers.

## Analyses

`/analysis/*` and `/insights/*` compute everything on request with SQL over the user's transactions: month overview with budgets and a projection for the running month, categories over time, daily spending, recurring payments (rhythm detection per counterparty), unusual transactions, balance history. All of them share the same account scope and date filter helpers and exclude transfers.

## AI

All model calls go through `aiProvider.ts`. Each user picks a provider (OpenRouter, Anthropic, OpenAI or an own OpenAI-compatible server); the installation can set a default and a shared key via environment variables. With OpenRouter every request carries `provider.zdr`, and models without a Zero Data Retention endpoint are rejected before any bank data is sent. A shared key from `AI_API_KEY` is only ever sent to the installation's own provider address.

**Chat.** The assistant streams answers over SSE (TanStack AI). Its tools are read-only queries plus `propose*` tools that only return a proposal (category change, rule, budget); the client renders proposals as cards and the user applies them through the normal REST endpoints. For calculations the model writes a short JavaScript that runs in a QuickJS sandbox (15 s, 64 MB, at most 40 tool calls) with the read tools available as functions, so sums and percentages are computed, not guessed.

## Client

The client is a React SPA with TanStack Router (file-based routes) and TanStack Query. Global filters (year, month, account or group, date range) and page filters live in the URL, so every view can be linked and the back button works. All requests send cookies (`credentials: 'include'`); a 401 sends the user to `/login`. Charts use Chart.js and Nivo with the colors from `lib/colors.ts`, which mirror the CSS theme tokens; the pace chart on the overview is plain SVG. There are two themes, light („Papier“) and dark („Tinte“): `lib/theme.ts` sets `data-theme` on `<html>` (an inline script in `index.html` does it before first paint), follows the device unless the user picks one under Einstellungen → Darstellung, and swaps the chart palette.
