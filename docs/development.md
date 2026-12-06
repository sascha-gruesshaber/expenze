# Development

How to run expenze on your machine, fill it with demo data and work on the code.

## Requirements

- Node.js 24 (the Docker image uses `node:24-slim`; Node 22 works too)
- npm
- Build tools for `better-sqlite3` if no prebuilt binary exists for your platform (`python3`, `make`, `g++`)

## First start

```bash
git clone https://github.com/sascha-gruesshaber/expenze.git
cd expenze
npm install            # also copies .env.template to .env if there is no .env yet
```

Open `.env` and set a secret:

```env
BETTER_AUTH_SECRET=<32+ random characters, e.g. from: openssl rand -hex 32>
```

`BETTER_AUTH_URL` can stay empty in development; it defaults to `http://localhost:5173`. `DATABASE_URL` is `file:./data/banking.db`, and the folder `data/` is ignored by git.

```bash
npm run dev
```

This generates the Prisma client, applies the schema to the SQLite file and starts two processes:

| Process | Port | Purpose |
|---------|------|---------|
| Vite | 5173 | the React app with hot reload; proxies `/api` to Express |
| Express | 3001 | API and auth (`tsx watch`, restarts on changes) |

Open <http://localhost:5173>, enter any e-mail address and click "Anmeldelink senden". Without SMTP settings the login link is printed in the terminal; open it in the same browser.

## Demo data

To look at the app without importing real statements:

```bash
npm run demo
```

This creates the user `demo@example.com` with a checking and a savings account and about 14 months of made-up transactions (salary, rent, groceries, subscriptions, transfers). Log in with that address. Running it again replaces the demo accounts. Use `DEMO_EMAIL=you@example.com npm run demo` to put the data into another user.

The README screenshots are taken from this data set. Never commit real bank data: not as test fixtures, not as screenshots.

## AI features

Chat, monthly review, category suggestions, unknown CSV formats and PDF statements need an AI provider. Locally the cheapest options are:

- an OpenRouter key, entered under Einstellungen → KI (only Zero Data Retention models are used), or
- a local OpenAI-compatible server (llama.cpp, Ollama, LM Studio) via `AI_PROVIDER=custom` and `AI_BASE_URL` in `.env`.

Everything else (MT940, CAMT.052, CSV layouts that already have a template, rules, analyses) works without AI.

## Checks

```bash
npm run typecheck      # server + client
npm test               # Vitest, server tests against a throwaway SQLite DB (prisma/test.db)
npm run build          # production build of the client
```

CI runs the same three commands on every pull request (`.github/workflows/ci.yml`). There is no linter; unused code is caught by `noUnusedLocals` in both tsconfigs.

Tests live in `src/server/__tests__/`. They call the real Express routers through Supertest, with authentication mocked to a fixed test user. PDF tests mock the layout extraction and the AI calls, so no test needs network access or an API key.

## Database schema

The schema is `prisma/schema.prisma`. There are no migration files: the app applies the schema with `prisma db push` on every start.

```bash
# after editing prisma/schema.prisma
npm run db:push
npm run db:generate
```

Self-hosted installations update by pulling a new image, so a schema change must work on an existing database without manual steps. Data fixes that existing installations need go into the startup code in `src/server/server.ts`.

## Production build locally

```bash
npm run build
NODE_ENV=production PORT=3000 BETTER_AUTH_URL=http://localhost:3000 npm start
```

In production Express serves the built client from `dist/client` and the API on one port.

## Docker

```bash
docker build -t expenze .
docker run -p 3000:3000 -v expenze-data:/app/data --env-file .env expenze
```

Inside the container the database lives in `/app/data/banking.db`; mount a volume there. Don't set `DATABASE_URL` in the `.env` you pass to the container unless you also move the volume.

**Upgrading from an image before December 2026:** older images set `DATABASE_URL=file:../data/banking.db`, which resolved to `/data/banking.db`, outside the volume. Copy the database out of the running old container *before* you recreate it, then into the volume:

```bash
docker cp expenze:/data/banking.db ./banking.db   # old container, still running
docker compose pull && docker compose up -d
docker compose stop expenze && docker cp ./banking.db expenze:/app/data/banking.db && docker compose start expenze
```

## Troubleshooting

- **Port 3001 or 5173 already in use:** the dev ports are fixed (Vite proxies to 3001). Stop the other process, or run the production build on another `PORT`.
- **"Invalid origin" or a login link that points to the wrong port:** `BETTER_AUTH_URL` must be exactly the address in the browser bar. In dev, leave it empty or set `http://localhost:5173`.
- **Passkeys don't work:** they need `localhost` or HTTPS, and `BETTER_AUTH_URL` must match the address you use.
- **Prisma client out of date** (type errors about missing fields): `npm run db:generate`.
