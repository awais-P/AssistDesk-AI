# AssistDesk AI — Complete Project Documentation

> **AssistDesk AI** is a full-stack, multi-tenant customer-support and AI agent platform built with **Next.js 15 (App Router)**, **React 19**, **Prisma 7 + PostgreSQL**, **LangGraph**, **Pinecone**, **Deepgram**, and **Stripe**.

This handbook is the central technical reference for the entire codebase. Detailed module, API, database/security, and operations guides live in [`docs/`](./docs/MODULES_REFERENCE.md), and an interactive visual explorer is available in [`architecture-explorer/`](./architecture-explorer/README.md).

---

## Documentation Index

| Document | Scope |
|---|---|
| **[DOCUMENTATION.md](./DOCUMENTATION.md)** | System overview, tech stack, boot lifecycle, end-to-end runtime flows, setup, environment variables, deployment |
| **[docs/MODULES_REFERENCE.md](./docs/MODULES_REFERENCE.md)** | Deep dive into all 11 modules (`M1`–`M11`) and Background Jobs (`files`, `functions`, `callers/callees`, `invariants`) |
| **[docs/ARCHITECTURE_MAP.md](./docs/ARCHITECTURE_MAP.md)** | Layered architecture map, exact repository folder structure & counts, dependency rules, and folder-to-module ownership |
| **[docs/API_AND_WEBHOOKS.md](./docs/API_AND_WEBHOOKS.md)** | Complete endpoint map: Auth, Dashboard, Widget & Voice, Channel Webhooks, Public REST API `/api/v1`, Outgoing Webhooks, Cron |
| **[docs/DATABASE_AND_SECURITY.md](./docs/DATABASE_AND_SECURITY.md)** | 45 Prisma models & 26 enums, Postgres `LISTEN/NOTIFY` & `FOR UPDATE` locking, Auth, RBAC, AES-256-GCM, CSRF, SSRF, OTP |
| **[docs/TESTING_AND_OPERATIONS.md](./docs/TESTING_AND_OPERATIONS.md)** | Unit tests, integration tests, Playwright UI tests, E2E scripts, demo mode, sample workspace, troubleshooting |
| **[docs/MANUAL_TESTING_PLAN.md](./docs/MANUAL_TESTING_PLAN.md)** | Step-by-step manual testing playbook (`MT-01`–`MT-62`) covering every single feature, route, tool, channel & billing gate |
| **[docs/CONCEPTS_GLOSSARY.md](./docs/CONCEPTS_GLOSSARY.md)** | Plain-English glossary of CSRF, SSRF, HMAC, AES-256-GCM, SSE, WebSockets, LangGraph, RAG, and Postgres locking |

---

## 1. Tech Stack & Core Dependencies

| Layer | Technologies Used (`package.json`) |
|---|---|
| **Framework & UI** | Next.js `15.0.0` (App Router), React `19.2.4`, Tailwind CSS `v4`, `@tanstack/react-query`, `zustand`, `react-markdown` |
| **AI & Agentic Engine** | `@langchain/langgraph` (`^1.3.0`), `@langchain/core`, `@langchain/openai` (unified OpenAI-compatible client for Groq, Google Gemini, OpenRouter, OpenAI, Anthropic) |
| **Knowledge & RAG** | `unpdf` (PDF), `mammoth` (DOCX), `word-extractor` (DOC), `@pinecone-database/pinecone` (`^7.2.0`), Firecrawl / custom crawler (`web-crawler.ts`), OCR fallback |
| **Database & Realtime** | PostgreSQL `16` + Prisma `7.8.0` (`@prisma/adapter-pg`, `pg`), Redis-free multi-instance SSE via PostgreSQL `LISTEN`/`NOTIFY` (`src/lib/realtime.ts`) |
| **Channels & Voice** | `imapflow` + `mailparser` (IMAP polling), `nodemailer` / Brevo HTTPS API (SMTP/email), Slack Events API, WhatsApp Cloud API, Deepgram STT/TTS WebSockets |
| **Billing & Connectors** | `stripe` (`^22.1.0`), HubSpot CRM API, Shopify Admin API |
| **Security & Testing** | `bcryptjs`, Node `crypto` (AES-256-GCM, HMAC-SHA256, SHA-256), `vitest` `v5`, `@playwright/test` |

---

## 2. Repository Layout

```text
AssistDesk-AI/
├── app/
│   ├── api/                      # Next.js App Router API endpoints (auth, dashboard, widget, integrations, v1, billing, cron)
│   ├── dashboard/                # Authenticated admin & agent workspace UI pages
│   ├── widget/[widgetId]/        # Embeddable customer chat & voice widget page
│   ├── invoice/[token]/          # Signed public printable order invoice page
│   ├── login/, signup/, setup/   # Authentication, verification, password reset & workspace onboarding
│   └── generated/prisma/         # Generated Prisma 7 TypeScript client
├── src/
│   ├── components/               # Dashboard UI workspaces, widget client, voice hook, charts
│   └── lib/                      # Core business logic (100+ modular files)
│       ├── agent-engine/         # LangGraph reasoning loop, model failover chain, intent rules, run trace
│       ├── integrations/         # Slack, WhatsApp, unified channel inbound/outbound, encrypted config
│       └── tools/                # 11 built-in agentic tools, HTTP tool executor, appointments, registry
├── prisma/
│   ├── schema.prisma             # 45 models and 26 enums
│   └── migrations/               # Committed SQL migrations
├── public/                       # assistdesk-widget.js loader + static assets
├── scripts/                      # Demo runner, E2E scripts, sample workspace CLI, email & voice helpers
├── tests/                        # Unit (tests/unit/), Integration (tests/integration/), UI Playwright (tests/ui/)
├── architecture-explorer/        # Standalone modular web UI explaining system architecture & flows
├── middleware.ts                 # Edge CSRF origin defense-in-depth for /api/*
├── instrumentation.ts            # Server boot hook starting keep-alive, IMAP, SLA, billing, and background jobs
└── docs/                         # Detailed technical reference guides
```

---

## 3. Framework Mechanics & Entry Points

AssistDesk AI uses **Next.js 15 App Router** as a unified full-stack runtime (Server Components + Client Components + API Route Handlers + Node.js background daemons):

| Entry Point | File | Trigger & Responsibility |
|---|---|---|
| **Server Daemon Entry** | `instrumentation.ts` (`register()`) | Runs once on Node.js boot; starts `enableLongKeepAlive()`, 30s IMAP polling, RBAC denial auditing, 60s escalation SLA watchdog, billing maintenance, and 5-minute DB-leased background jobs. |
| **Response Header Gate** | `next.config.ts` (`headers()`) | Enforces `X-Frame-Options: DENY` and `frame-ancestors 'none'` on app pages, while allowing `/widget/:path*` to render inside customer iframes. |
| **Edge Request Gate** | `middleware.ts` (`middleware()`) | Runs before `/api/:path*` in Edge Runtime; blocks cross-origin state-changing requests carrying `assistdesk_session`. |
| **Public Landing Entry** | `app/layout.tsx` → `app/page.tsx` | `RootLayout` sets global metadata & styles; `Home` renders the public landing Server Component (`/`). |
| **Dashboard Workspace Entry** | `app/dashboard/layout.tsx` | Server Component that verifies `getCurrentSession()` + email verification, then wraps `/dashboard/*` pages with `PresenceHeartbeat`, `QueryProvider`, `DashboardNavigationProvider`, and `DashboardSidebar`. |
| **Embedded Widget Entry** | `public/assistdesk-widget.js` → `app/widget/[widgetId]/page.tsx` | Shadow DOM launcher injects `<iframe referrerpolicy="origin">` → `WidgetPage` verifies `Referer` against `allowedDomains`, mints a signed widget token, and mounts `<ChatbotWidgetClient />`. |
| **Database Singleton** | `src/lib/prisma.ts` | Creates `PrismaClient` with `@prisma/adapter-pg` and omits `apiKey`, `smtpPassword`, and `passwordHash` by default unless a query explicitly opts in (`omit: { field: false }`). |

### Key Next.js 15 Patterns Used
- **File-System Routing (`app/`)**: `page.tsx` renders UI pages; `route.ts` exports HTTP handlers (`GET`, `POST`, `PATCH`, `DELETE`).
- **Async Dynamic Context**: Route `params`, `headers()`, and `cookies()` are awaited as Promises (`await context.params`).
- **Non-Blocking Work via `after()`**: Background indexing, webhooks, and notifications run via Next.js `after()` so customer replies return immediately.

---

## 4. High-Level System Architecture

```mermaid
flowchart LR
  subgraph Ingress["1. Ingress & Channels"]
    W["Website Widget & Voice<br/>(M6: /api/widget/[id]/*)"]
    S["Slack & WhatsApp<br/>(M1: /api/integrations/*)"]
    E["Email IMAP / Webhook<br/>(M1: email-mailbox.ts)"]
    V1["Public REST API v1<br/>(M11: /api/v1/*)"]
  end

  subgraph Orchestration["2. Orchestration & Gates"]
    CS["Session & 3-Layer Memory<br/>(M5: conversation-runtime.ts)"]
    TW["Ticket Workflow<br/>(M1: ticket-workflow.ts)"]
    ES["Escalation & Routing<br/>(M9: openEscalation)"]
    LD["Lead Capture & Scoring<br/>(M8: captureLead)"]
  end

  subgraph Intelligence["3. AI & Knowledge Engine"]
    LG["LangGraph Agent Engine<br/>(M2: runAgentReply / graph.ts)"]
    RAG["Hybrid RAG<br/>(M10: knowledge-runtime.ts)"]
    TR["Tool Registry & Confirm<br/>(M2: tools/registry.ts)"]
    BL["Plan Quotas & Billing<br/>(M3: billing.ts)"]
  end

  subgraph Persistence["4. Data, Realtime & Outbound"]
    PG[("PostgreSQL + Prisma<br/>(45 Models + LISTEN/NOTIFY)")]
    PC[("Pinecone / LLM Providers<br/>(Groq, Gemini, OpenRouter, OpenAI, Anthropic)")]
    SSE["SSE Streams & Deepgram<br/>(realtime.ts / voice.ts)"]
    OUT["Signed Webhooks, HubSpot & Mailer"]
  end

  W --> CS
  W --> ES
  S --> CS
  S --> LD
  E --> TW
  V1 --> TW
  CS --> BL
  CS --> LG
  TW --> LG
  LG --> RAG
  LG --> TR
  TR --> ES
  TR --> LD
  LG --> PC
  RAG --> PC
  CS --> PG
  CS --> SSE
  LD --> OUT
```

### Request & Boot Lifecycle

1. **Server Startup (`instrumentation.ts` -> `register()`)**:
   - `enableLongKeepAlive()` (`src/lib/http-keep-alive.ts`): enables persistent HTTPS connection pooling via `undici` for faster LLM/embedding calls.
   - `startEmailPolling()` (`src/lib/email-mailbox.ts`): polls connected IMAP mailboxes every `30s` (`ASSISTDESK_EMAIL_POLL_SECONDS`) using UID cursors.
   - `src/lib/access.ts` (`installRoleDenialAudit()`): hooks RBAC role refusals into `AuditLog`.
   - `startEscalationSlaChecks()` (`src/lib/escalation.ts`): runs every `60s` to flag overdue `PENDING` escalations and alert the team.
   - `startBillingMaintenance()` (`src/lib/billing.ts`): manages trial expirations and test-mode renewals.
   - `startBackgroundJobs()` (`src/lib/background-jobs.ts`): runs every `5` minutes behind a PostgreSQL lease (`consumeRateLimit("jobs:background")`) so multi-instance deployments never double-run.
2. **Edge Request Gate (`middleware.ts`)**:
   - Runs on `/api/:path*` in the Edge runtime.
   - If a state-changing request (`POST`, `PUT`, `PATCH`, `DELETE`) carries the `assistdesk_session` cookie and an `Origin` header, it refuses cross-site requests with `403`. Public widget routes, `/api/v1/*`, and external webhooks authenticate via their own tokens/signatures.

---

## 5. End-to-End Execution Walkthroughs

### 5.1 Website Widget Chat + Streaming + Tool Confirmation

```mermaid
sequenceDiagram
  actor Visitor
  participant Route as POST /api/widget/[id]/messages
  participant Widget as widget-conversation.ts
  participant Conv as conversation-runtime.ts
  participant Engine as runAgentReply / LangGraph
  participant Tools as tools/registry.ts
  participant DB as PostgreSQL + SSE

  Visitor->>Route: POST message + x-widget-token
  Route->>Route: authorizeWidgetRequest() + 3x consumeRateLimit()
  Route->>DB: getSessionForMessage() + appendSessionMessage(USER)
  Route-->>Engine: prefetchQuestionEmbedding() (non-blocking)
  Route->>Route: evaluateLeadCapture() (may PROMPT lead form)
  Route->>Widget: respondToVisitor()
  par Pre-AI Checks
    Widget->>DB: checkInboundEscalation()
    Widget->>Widget: decideWidgetReply()
  end
  Widget->>Conv: generateSessionReply(stream)
  Conv->>DB: Load history(12), aiReplyAllowed(), KB, memory(3-layer), toolset
  Conv->>Engine: runAgentReply()
  Engine->>Tools: resolvePendingConfirmation() (server YES/NO gate)
  loop LangGraph (<= maxToolSteps, 25s budget)
    Engine->>Engine: agentNode -> modelChain (stream + guardedTokenSink)
    Engine->>Tools: toolsNode -> runTool() (max 4/step)
  end
  Engine-->>Visitor: Streamed tokens (or onReset() on failover/tool-call)
  Conv->>DB: $transaction(AiInteraction, AutomationLog) + publishConversationEvent()
```

### 5.2 Inbound Email -> Ticket Workflow -> AI Reply

1. **Arrival**: Either `pollMailboxes()` (`email-mailbox.ts`) reads new mail over IMAP (filtering out `no-reply`, `Auto-Submitted`, and `Precedence: bulk/list` via `automatedEmailReason()`), or `POST /api/integrations/email/inbound` receives a webhook.
2. **Ingestion (`ingestIncomingEmail()`)**: Deduplicates via `externalId`, resolves `Contact`, and either threads onto an existing `[PREFIX-123]` ticket (`processTicketFollowUp()`) or creates a new `Ticket` (`processIncomingTicket()`).
3. **Workflow (`processIncomingTicket()`)**:
   - Evaluates **block-list** first (if matched, closes ticket and halts).
   - Runs `checkTicketEscalation()` (raises priority and skips AI if upset/sensitive).
   - Sends instant **Inbox Auto-Reply** (`sendInboxAutoReply()`) if enabled.
   - Runs enabled rules: `set-priority`, `set-tags`, `assign-to`, and `ai-response` (`generateTicketAiReply()`).
   - Confident AI answers (or successful agentic tool runs) are emailed via `sendTicketReplyEmail()`; low-confidence answers stay internal as `SYSTEM` notes with a team notification.

### 5.3 Live Voice Call Pipeline (Deepgram + Streaming LLM)

1. Browser calls `POST /api/widget/[widgetId]/voice`; server returns a `60s` Deepgram token (`mintVoiceToken()`) plus `listenUrl` (`nova-3`, `endpointing=300`, `utterance_end_ms=1000`) and `speakUrl` (`aura-2-thalia-en`, `linear16` at `24000 Hz`).
2. Browser streams microphone audio directly to Deepgram STT over WebSocket (no audio passes through AssistDesk).
3. Final transcripts are posted to `POST /api/widget/[widgetId]/messages` with `{ voice: true }` and `Accept: text/event-stream`, generating a concise spoken reply (`VOICE_MAX_TOKENS`).
4. Streamed response text is piped directly from the browser to Deepgram TTS WebSocket and played via Web Audio as chunks arrive.

---

## 6. Local Setup & Environment Variables

### Quick Start

```powershell
# 1. Install dependencies and create .env
npm ci
Copy-Item .env.example .env

# 2. Start PostgreSQL 16 (host port 5433 -> container 5432)
docker compose up -d

# 3. Generate Prisma client & apply migrations
npx prisma generate
npx prisma migrate deploy

# 4. Run development server
npm run dev
```

Open `http://localhost:3000`. Visit `/setup` to initialize your first workspace, or enable demo seeding in development.

### Key Environment Variables (`.env.example`)

| Category | Variables | Purpose |
|---|---|---|
| **Core & Security** | `DATABASE_URL`, `ASSISTDESK_ENCRYPTION_KEY` (32+ chars), `NEXT_PUBLIC_APP_URL` | Postgres connection, AES-256-GCM key & widget token signing, public URL |
| **Managed AI Keys** | `ASSISTDESK_DEFAULT_GROQ_API_KEY`, `ASSISTDESK_DEFAULT_GOOGLE_API_KEY`, `ASSISTDESK_DEFAULT_OPENROUTER_API_KEY` | Failover chain for `"Default"` agents (Groq -> Gemini -> OpenRouter) |
| **Knowledge & Storage** | `ASSISTDESK_EMBEDDING_MODEL`, `OPENAI_API_KEY`, `PINECONE_API_KEY`, `PINECONE_INDEX`, `FIRECRAWL_API_KEY`, `OCR_SPACE_API_KEY`, `CLOUDINARY_*` | Semantic embeddings, Pinecone vector store, URL crawling, scanned PDF OCR, cloud file storage |
| **Email & Voice** | `ASSISTDESK_SMTP_*`, `BREVO_API_KEY`, `DEEPGRAM_API_KEY`, `ASSISTDESK_VOICE_STT_MODEL`, `ASSISTDESK_VOICE_TTS_MODEL` | Ticket & verification emails (Brevo HTTPS fallback if SMTP blocked), Deepgram live voice |
| **Billing & Channels** | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `WHATSAPP_GRAPH_VERSION`, `ASSISTDESK_DEFAULT_COUNTRY_CODE` | Stripe Checkout/webhooks, WhatsApp Cloud API, phone normalization (default `92`) |
| **Jobs & Dev Flags** | `CRON_SECRET`, `ASSISTDESK_BACKGROUND_JOBS`, `ASSISTDESK_EMAIL_POLL_SECONDS`, `ASSISTDESK_ESCALATION_SLA`, `ASSISTDESK_SEED_DEMO`, `ASSISTDESK_ALLOW_PRIVATE_*` | Serverless cron auth, background toggles, demo/local testing toggles (never enable private/demo flags in production) |

---

## 7. Production Deployment (`DEPLOYMENT.md` & `vercel.json`)

- **Node.js Host (e.g. Railway)**:
  - Build: `npm run build` (`prisma generate && next build`)
  - Pre-deploy: `npx prisma migrate deploy`
  - Start: `npm run start`
  - Healthcheck: `GET /api/health` (`{"ok":true}`)
  - Persistent volume: mount `/app/storage` if Cloudinary is not configured.
  - Background loops run inside the Node server automatically via `instrumentation.ts`.
- **Serverless Host (e.g. Vercel)**:
  - `vercel.json` schedules `/api/cron/sessions`, `/api/cron/knowledge`, and `/api/cron/webhooks` every 5 minutes (`*/5 * * * *`), authenticated via `Authorization: Bearer <CRON_SECRET>`.
