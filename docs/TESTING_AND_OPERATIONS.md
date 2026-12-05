# AssistDesk AI — Testing & Operations Guide

---

## 1. NPM Scripts (`package.json`)

| Command | Purpose |
|---|---|
| `npm run dev` | Starts Next.js development server (`next dev`) |
| `npm run build` | Generates Prisma client (`prisma generate`) and builds Next.js production bundle (`next build`) |
| `npm run start` | Runs production build (`next start`, triggering `instrumentation.ts`) |
| `npm run lint` | Runs ESLint across the repository |
| `npm test` | Runs Vitest unit test suite (`tests/unit/*.test.ts`) |
| `npm run test:watch` | Runs unit tests in watch mode |
| `npm run test:integration` | Runs Vitest integration tests (`vitest.integration.config.mts`, `tests/integration/*.int.ts`) |
| `npm run test:ui` | Runs Playwright end-to-end browser tests (`tests/ui/*.spec.ts`) |
| `npm run demo` | Starts isolated demo/test server on port `3100` using `.env.demo` (`scripts/demo/start.mjs`) |
| `npm run email:test` | Runs email demo test helper (`scripts/demo/email.mjs test`) |
| `npm run email:receive` | Simulates/tests inbound email receipt (`scripts/demo/email.mjs receive`) |

---

## 2. Test Suites Overview

- **Unit Tests (`tests/unit/` — 39 files)**:
  Fast, isolated Vitest tests covering agent/integration config, analytics math, audit & RBAC permissions, billing plans, Brevo email, business rules, channel signatures, email mailbox cursors, escalation triggers/routing/alerts, knowledge chunking & retrieval, leads, middleware CSRF, password reset, refunds/invoices, safe-fetch SSRF, AES-256-GCM secrets, sessions/memory redaction, ticket rules, token streaming, tools, voice, and widget security.
- **Integration Tests (`tests/integration/` — 29 files)**:
  Database-backed tests running against a local/throwaway PostgreSQL database (`TEST_DATABASE_URL`, configured via `scripts/tests-env.ps1` or `.env.demo`). Covers LangGraph agent engine (`agent-engine.int.ts`), real model calls (`real-model.int.ts`), Stripe billing (`billing-stripe.int.ts`), escalations, knowledge bulk indexing, public API v1, ticket workflow, token streaming, tools, voice, and sample workspace.
- **Playwright UI Tests (`tests/ui/` — 21 specs)**:
  End-to-end browser verification across auth, setup wizard, agents, agentic tools, chatbots, chats, streaming, voice/live voice, escalations, inbox integrations, knowledge base, leads, prompts, refunds, tickets, billing, analytics, and embedded widget.

---

## 3. Running Demo & Integration Tests Locally

### Quick Demo Mode (`.env.demo`)

```powershell
# 1. Start PostgreSQL container and create test/demo DB once
docker compose up -d
docker compose exec postgres createdb -U assistdesk assistdesk_test

# 2. Configure .env.demo from template
Copy-Item .env.demo.example .env.demo

# 3. Start demo server on http://localhost:3100 (builds into .next-test)
npm run demo

# 4. In another terminal, run UI / Integration / E2E suites
npm run test:ui
npm run test:integration
node scripts/e2e/e2e-all.mjs
```

### Standalone Integration Environment

```powershell
Copy-Item scripts/tests-env.example.ps1 scripts/tests-env.ps1
. .\scripts\tests-env.ps1
npx prisma migrate deploy
npm run test:integration
```

---

## 4. Sample Workspace Seeding (`scripts/sample-workspace.mjs`)

For quick manual QA or demos (local or live deployment):

```powershell
# Create "Northwind Gadgets (sample)" workspace and print Owner + Agent credentials
node scripts/sample-workspace.mjs

# Delete the sample workspace and all associated data
node scripts/sample-workspace.mjs --delete
```

Requires `CRON_SECRET` matching the target server's environment (`POST/DELETE /api/admin/sample-workspace`).

---

## 5. Architecture Explorer (`architecture-explorer/`)

To interactively browse modules, step through all 7 end-to-end runtime runs, and inspect UML sequence & swimlane diagrams:

```powershell
node architecture-explorer/server.mjs
```

Open `http://127.0.0.1:4100`.
