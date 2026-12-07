# expenze

Self-hosted household ledger for German bank accounts. Import your statements (CSV, MT940, CAMT.052 or PDF), let rules and AI sort them into categories, and see where your money goes. Your data stays in one SQLite file on your own server.

The interface is in German.

![Übersicht](docs/screenshots/dashboard.png)

## Features

**Import**
- MT940 and CAMT.052 work out of the box. For a CSV layout it hasn't seen yet, the AI writes a column template once from the first lines of the file; after that that bank's files import without AI.
- PDF statements are read by several AI models and checked against the statement balance. From these readings expenze learns a parser script per bank; once you unlock it, that bank's PDFs import without AI.
- Imports run in the background and survive closing the tab or restarting the server. Duplicates are detected per account, so re-importing an overlapping export is safe.
- Automatic upload: under Einstellungen → Auto-Upload you generate a small script (with its own upload token) that syncs a folder on your computer or NAS with expenze, e.g. once a week: Bash for Linux, macOS and NAS (cron), PowerShell for Windows (Task Scheduler). It uploads only files expenze has not seen; the token can submit files and nothing else.

**Archive**
- The original file of every finished import is kept in the archive, with its account, the statement period and a title (for PDFs the heading read from the statement, e.g. "Kontoauszug 11/2026").
- Filter by account, period and text, open a PDF in the browser, download single files or everything in the filter as a ZIP with one folder per account.

**Categories**
- Rules by keyword, exact text, regex, IBAN or creditor ID, with default rules for common German merchants.
- AI suggestions for everything left in "Sonstiges", grouped by counterparty, which you accept or reject.
- Categories you set yourself are locked; rules and AI never overwrite them.

**Analysis**
- Overview with income, spending, fixed costs and subscriptions, budgets per category and a projection for the running month.
- Categories over time, spending treemap and a daily spending calendar.
- Money flows between your own accounts: transfers are detected and kept out of income and spending, savings rate per month, accounts without statements (e.g. a broker account) tracked through the transfers to them.
- Recurring payments and unusual transactions; an AI review of the last month.

**AI assistant**
- Ask questions about your finances in a chat. The model computes sums in a sandbox over your real transactions instead of guessing, and changes (new rule, category, budget) are only proposed; you confirm them.

**Everything else**
- Passwordless login with magic links and passkeys, several users with fully separate data.
- AI provider per user: OpenRouter (Zero Data Retention endpoints only), Anthropic, OpenAI or your own OpenAI-compatible server (llama.cpp, Ollama, vLLM, LM Studio). AI is optional; import of MT940/CAMT and of CSV layouts that already have a template, rules and analyses work without it.
- CSV export of any filtered transaction list.

| | |
|---|---|
| ![Buchungen](docs/screenshots/transactions.png) | ![Analyse](docs/screenshots/analytics.png) |
| ![Geldflüsse](docs/screenshots/flows.png) | ![Kategorien](docs/screenshots/categories.png) |

The screenshots show made-up demo data (`npm run demo`).

## Quick start with Docker

```bash
mkdir expenze && cd expenze
curl -O https://raw.githubusercontent.com/sascha-gruesshaber/expenze/main/docker-compose.yml
cat > .env <<EOF
BETTER_AUTH_SECRET=$(openssl rand -hex 32)
BETTER_AUTH_URL=http://localhost:3000
EOF
docker compose up -d
```

Open <http://localhost:3000> and log in with your e-mail address. Without SMTP settings the login link is printed in the container log (`docker compose logs expenze`).

The database and the archive of original statements (`/app/data/archive`) live in the volume `expenze-data` (`/app/data` in the container); back up that volume. For access from other machines, put a reverse proxy with TLS in front of port 3000 (Caddy, Traefik, nginx) and set `BETTER_AUTH_URL` to exactly the address you open in the browser, e.g. `https://expenze.example.com`; passkeys need HTTPS.

The published image is built for `linux/amd64`. For a Raspberry Pi or another ARM machine, build it on the device (`docker build -t expenze .`) or let GitHub build it in your fork: set the repository variable `DOCKER_PLATFORMS=linux/arm64` (Settings → Secrets and variables → Actions → Variables), and every push to `main` publishes `ghcr.io/<your-account>/expenze:latest`.

## Run it locally

```bash
npm install
npm run demo   # optional: demo user demo@example.com with sample data
npm run dev    # http://localhost:5173
```

Set `BETTER_AUTH_SECRET` in `.env` first (it is created from `.env.template` on install). The login link appears in the terminal. [docs/development.md](docs/development.md) covers tests, the database schema, Docker and troubleshooting; [docs/architecture.md](docs/architecture.md) explains how import, categorization and the AI parts fit together.

## AI providers

Every user picks a provider under Einstellungen → KI:

| Provider | Data handling |
|----------|---------------|
| **OpenRouter** (default) | Requests go only to providers with Zero Data Retention (`provider.zdr`); models without ZDR are rejected. |
| **Anthropic** | Directly to Anthropic with the user's key. Retention depends on the user's Anthropic account. |
| **OpenAI** | Directly to OpenAI with the user's key. Retention depends on the user's OpenAI account. |
| **Own server** | Any OpenAI-compatible API (`/v1/chat/completions`, `/v1/models`), e.g. llama.cpp, Ollama, vLLM, LM Studio. |

The installation can preset a provider for all users who have not chosen one, including a shared key. Example for a llama.cpp server on the LAN:

```env
AI_PROVIDER=custom
AI_BASE_URL=http://192.168.1.20:8080/v1
AI_MODEL=qwen3.6-35b-a3b        # optional, otherwise the first model the server lists
AI_DISABLE_THINKING=true         # optional: no thinking phase (faster on Qwen/DeepSeek)
# AI_API_KEY=...                 # only if the server requires one
```

A shared `AI_API_KEY` is only sent to the installation's own provider and, for `custom`, only to `AI_BASE_URL`, never to an address a user entered. Set `AI_ALLOW_CUSTOM_URL=false` to stop users from entering their own server address.

For llama.cpp, start `llama-server` with `--jinja` so tool calling in the chat works. Learning PDF parsers needs at least two models that agree; with a single local model PDF statements are still imported (checked against the statement balance), but no parser scripts are learned.

## Configuration

All settings are environment variables, read from `.env` (see [.env.template](.env.template)).

| Variable | Required | Description |
|----------|----------|-------------|
| `BETTER_AUTH_SECRET` | yes | Secret for sessions and login links, 32+ characters |
| `BETTER_AUTH_URL` | yes in production | Address users open in the browser, e.g. `https://expenze.example.com`; default `http://localhost:5173` |
| `BETTER_AUTH_TRUSTED_ORIGINS` | no | Further allowed origins, comma-separated |
| `DATABASE_URL` | no | SQLite file, default `file:./data/banking.db` (Docker: `file:/app/data/banking.db`) |
| `ARCHIVE_DIR` | no | Folder for the archived original statements, default `archive` next to the database |
| `PORT` | no | Port in production, default `3000` |
| `TZ` | no | Time zone for "today", default `Europe/Berlin` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | no | Mail server for login links; without it links are printed to the log |
| `SMTP_TLS_SERVERNAME` | no | TLS server name (SNI) if the mail server certificate does not match `SMTP_HOST` |
| `AUTH_DISABLE_SIGNUP` | no | `true`: login links only for existing users, no new sign-ups |
| `PASSKEY_RP_ID` | no | Passkey domain, default: host of `BETTER_AUTH_URL` |
| `PASSKEY_RP_NAME` | no | Name shown when creating a passkey, default `expenze` |
| `AI_PROVIDER` | no | Default AI provider for users without their own choice: `openrouter` (default), `anthropic`, `openai`, `custom` |
| `AI_API_KEY` | no | Shared key for `AI_PROVIDER` |
| `AI_BASE_URL` | no | Server address for `AI_PROVIDER=custom` |
| `AI_MODEL` | no | Default model for `AI_PROVIDER` |
| `AI_PDF_VERIFY_MODELS` | no | Comma-separated models that read PDF statements independently |
| `AI_PDF_SCRIPT_MODEL` | no | Model that writes PDF parser scripts |
| `AI_DISABLE_THINKING` | no | `true`: ask models to skip their thinking phase |
| `AI_ALLOW_CUSTOM_URL` | no | `false`: users may not enter their own server address |

## What expenze does not do

- No connection to bank APIs (FinTS, PSD2): transactions come from files you download.
- No investment tracking (prices, positions) and no tax reports.
- No splitting of one transaction into several categories.
- No mobile app; the web app works in mobile browsers.
- Built for a household, not for many concurrent users.

## Tech stack

React 19, TanStack Router and Query, Tailwind CSS, Chart.js and Nivo on the client; Express 5, Prisma 7 with SQLite (better-sqlite3), better-auth and TanStack AI on the server; QuickJS (WebAssembly) as sandbox for AI-written code; Vitest and Supertest for tests.

## License

[MIT](LICENSE)
