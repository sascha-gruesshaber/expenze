# expenze

A self-hosted personal finance app for importing, categorizing, and analyzing bank transactions. Built for German banks with support for CSV, MT940, CAMT.052, and PDF formats.

![TypeScript](https://img.shields.io/badge/TypeScript-5.7-blue)
![React](https://img.shields.io/badge/React-19-61dafb)
![Express](https://img.shields.io/badge/Express-5-000)
![SQLite](https://img.shields.io/badge/SQLite-Prisma-2D3748)
![License](https://img.shields.io/badge/License-MIT-green)

## Features

### Transaction Import
- **Multi-format support**: CSV, MT940 (SWIFT), CAMT.052 (ISO 20022 XML), **PDF** (AI-powered)
- **Preview-before-import flow** with duplicate detection
- **AI-powered template generation** for unknown CSV formats
- **Auto-detection** of file format and bank
- **Custom templates** — create your own CSV column mappings via UI or AI
- **Duplicate detection** with configurable hash fields
- **Background processing** with import status tracking

### Categorization
- Default categories for common expense/income types (groceries, insurance, subscriptions, etc.)
- Custom categories per user
- **Rule-based auto-categorization** with regex/keyword matching and priority ordering
- **AI-powered suggestions** for uncategorized transactions
- Batch recategorization from the transaction list

### Analytics & Dashboard
- Income/expense summary with period comparison
- Savings tracking
- Monthly trends and category breakdowns (pie charts, bar charts)
- **Advanced visualizations**: Sankey diagram, spending treemap, stacked area chart, calendar heatmap
- AI-generated spending insights

### Account Groups
- Organize bank accounts into logical groups (e.g. "Girokonten", "Sparkonten")
- Group-level analysis — filter all analytics and chat queries by group
- Cascading properties (account type, active status) from group to member accounts

### AI Chat
- Ask questions about your finances in natural language
- Streaming responses (SSE) with tool-calling (queries transactions, analyzes categories, summarizes stats)
- Choose the AI provider per user: OpenRouter (default, Zero Data Retention only), Anthropic, OpenAI, or your own OpenAI-compatible server (llama.cpp, Ollama, vLLM, LM Studio)
- Model browser with pricing and context length info (OpenRouter)
- Per-user API keys configured in settings, or one shared key for the whole installation

### Multi-User & Auth
- Passwordless authentication (magic links + passkeys/WebAuthn)
- Full data isolation between users
- Per-user categories, rules, templates, and settings
- Per-user AI provider and API keys (stored in settings); the installation can set a default for everyone

### Other
- German-localized UI
- Responsive design (dark/light theme)
- Docker deployment with single-command setup
- SQLite — no external database needed

## Tech Stack

| Layer     | Technology                                        |
|-----------|---------------------------------------------------|
| Frontend  | React 19, TanStack Router & Query, Tailwind CSS   |
| Backend   | Express 5, Node.js 20                             |
| Database  | SQLite via Prisma 7                                |
| Auth      | better-auth (magic link, passkeys)                 |
| AI        | OpenRouter, Anthropic, OpenAI or OpenAI-compatible, TanStack AI |
| Charts    | Chart.js, Nivo (Sankey, Treemap, Calendar), pdfjs-dist |
| Build     | Vite 6, TypeScript 5.7                             |
| Deploy    | Docker / Docker Compose                            |

## Getting Started

### Prerequisites
- Node.js 20+
- npm

### Setup

```bash
git clone https://github.com/sascha-gruesshaber/expenze.git
cd expenze
npm install
```

Create a `.env` file:

```env
DATABASE_URL="file:../data/banking.db"
BETTER_AUTH_SECRET="your-secret-at-least-32-characters-long"
BETTER_AUTH_URL="http://localhost:3000"

# Optional: Email (magic links logged to console if omitted)
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_USER=you@example.com
SMTP_PASS=password
SMTP_FROM=noreply@example.com
```

AI features (chat, categorization, PDF import) need an AI provider. Each user picks one under Settings → KI, or the installation sets a default for everyone (see [AI providers](#ai-providers)).

### Development

```bash
npm run dev           # Vite (5173) + Express (3001)
```

Magic links are printed to the console — no SMTP required for local development.

### Production

```bash
npm run build
npm run start         # Serves everything on port 3000
```

### Docker

```bash
docker-compose up
```

Exposes port 3000 with a persistent volume for the SQLite database.

The published image is built for `linux/amd64`. For a Raspberry Pi or another ARM machine, either build it on the device (`docker build -t expenze .`) or let GitHub build it in your fork: set the repository variable `DOCKER_PLATFORMS=linux/arm64` (Settings → Secrets and variables → Actions → Variables), and every push to `main` publishes `ghcr.io/<your-account>/expenze:latest`. A one-off build is also possible via Actions → "Build and Push Docker Image" → Run workflow.

Passkeys need HTTPS (or `localhost`) and `BETTER_AUTH_URL` set to exactly the address you open in the browser, e.g. `https://expenze.example.com`. Put a reverse proxy with TLS in front of port 3000 (Caddy, Traefik, nginx).

### AI providers

Every user chooses a provider under Settings → KI:

| Provider | Data handling |
|----------|---------------|
| **OpenRouter** (default) | Requests go only to providers with Zero Data Retention (`provider.zdr`); models without ZDR are rejected. |
| **Anthropic** | Directly to Anthropic with the user's key. Retention depends on the user's Anthropic account. |
| **OpenAI** | Directly to OpenAI with the user's key. Retention depends on the user's OpenAI account. |
| **Own server** | Any OpenAI-compatible API (`/v1/chat/completions`, `/v1/models`), e.g. llama.cpp, Ollama, vLLM, LM Studio. |

The installation can preset a provider for all users who have not chosen one themselves, including a shared key. Example for a local llama.cpp server on the LAN:

```env
AI_PROVIDER=custom
AI_BASE_URL=http://192.168.1.20:8080/v1
AI_MODEL=qwen3.6-35b-a3b        # optional, otherwise the first model the server lists
AI_DISABLE_THINKING=true         # optional: no thinking phase (faster on Qwen/DeepSeek)
# AI_API_KEY=...                 # only if the server requires one
```

A shared `AI_API_KEY` is only ever sent to the installation's own provider and, for `custom`, only to `AI_BASE_URL`, never to an address a user entered. Set `AI_ALLOW_CUSTOM_URL=false` to stop users from entering their own server address.

For llama.cpp, start `llama-server` with `--jinja` so tool calling in the chat works. PDF learning compares the output of at least two models; with a single local model, PDF statements are still imported (checked against the statement balance), but no parser scripts are learned.

### Database

```bash
npm run db:push       # Apply schema changes
npm run db:generate   # Regenerate Prisma client
```

## Project Structure

```
src/
├── client/              # React frontend
│   ├── components/      # UI components
│   │   └── BankLogo.tsx # Bank logo resolver
│   ├── lib/             # Auth client, API helpers
│   │   └── sidebarContext.tsx
│   └── routes/          # TanStack file-based routes
│       ├── _app/        # Authenticated app routes
│       │   ├── dashboard.tsx
│       │   ├── import.tsx
│       │   ├── transactions.tsx
│       │   ├── categories.tsx
│       │   ├── analytics.tsx
│       │   ├── templates.tsx
│       │   ├── accounts.tsx
│       │   ├── settings.tsx
│       │   └── chat.tsx
│       └── login.tsx
├── server/
│   ├── server.ts        # Express entry point
│   ├── routes.ts        # API routes
│   ├── auth.ts          # better-auth config
│   ├── authMiddleware.ts
│   └── parsers/         # Bank statement parsers
│       ├── builtinTemplates.ts
│       ├── templateParser.ts
│       ├── mt940Parser.ts
│       ├── camt052Parser.ts
│       ├── pdfParser.ts
│       ├── csvUtils.ts
│       └── registry.ts
└── prisma/
    └── schema.prisma    # Database schema
```

## What expenze Does NOT Do

- **No bank API integration** — transactions are imported from files, not fetched automatically
- **No scheduled payments or bill reminders**
- **No export** to CSV, PDF, or other formats
- **No investment tracking or tax reporting**
- **No transaction splitting** (e.g., splitting a grocery receipt into food + household)
- **No mobile app** — web-only (responsive design works on mobile browsers)
- **No real-time sync** across devices (standard request/response)
- **Not designed for scale** — SQLite is great for personal use, not for thousands of concurrent users

## Environment Variables

| Variable                      | Required | Description                              |
|-------------------------------|----------|------------------------------------------|
| `DATABASE_URL`                | Yes      | SQLite file path                         |
| `BETTER_AUTH_SECRET`          | Yes      | Auth secret (32+ chars)                  |
| `BETTER_AUTH_URL`             | Yes      | App URL for auth callbacks               |
| `BETTER_AUTH_TRUSTED_ORIGINS` | No       | Comma-separated CORS origins             |
| `SMTP_HOST`                   | No       | SMTP server for magic link emails        |
| `SMTP_PORT`                   | No       | SMTP port                                |
| `SMTP_USER`                   | No       | SMTP username                            |
| `SMTP_PASS`                   | No       | SMTP password                            |
| `SMTP_FROM`                   | No       | Sender email address                     |
| `SMTP_TLS_SERVERNAME`         | No       | TLS server name (SNI) if the mail server certificate does not match `SMTP_HOST` |
| `AUTH_DISABLE_SIGNUP`         | No       | `true`: login links only for existing accounts, no new sign-ups |
| `PASSKEY_RP_ID`               | No       | Passkey domain, default: host of `BETTER_AUTH_URL` |
| `PASSKEY_RP_NAME`             | No       | Name shown when creating a passkey, default `expenze` |
| `AI_PROVIDER`                 | No       | Default AI provider for users without their own choice: `openrouter` (default), `anthropic`, `openai`, `custom` |
| `AI_API_KEY`                  | No       | Shared key for `AI_PROVIDER` |
| `AI_BASE_URL`                 | No       | Server address for `AI_PROVIDER=custom`, e.g. `http://192.168.1.20:8080/v1` |
| `AI_MODEL`                    | No       | Default model for `AI_PROVIDER` |
| `AI_PDF_VERIFY_MODELS`        | No       | Comma-separated models that read PDF statements independently |
| `AI_PDF_SCRIPT_MODEL`         | No       | Model that writes PDF parser scripts |
| `AI_DISABLE_THINKING`         | No       | `true`: ask models to skip their thinking phase by default |
| `AI_ALLOW_CUSTOM_URL`         | No       | `false`: users may not enter their own server address (default `true`) |

## License

[MIT](LICENSE)
