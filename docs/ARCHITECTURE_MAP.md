# AssistDesk AI — Architecture Map & Project Structure

This document maps how the repository is organized on disk, how architectural layers depend on each other, and which modules own which folders.

---

## 1. Layered Dependency Architecture Map

```mermaid
flowchart TB
  subgraph Clients["Client & External Surfaces"]
    BrowserDash["Dashboard Browser UI<br/>(app/dashboard/* + src/components/dashboard/*)"]
    WidgetIframe["Embedded Widget Iframe<br/>(public/assistdesk-widget.js -> app/widget/[widgetId]/page.tsx)"]
    ExternalWebhooks["External Systems<br/>(Slack, WhatsApp, Email, Stripe, REST Clients)"]
  end

  subgraph Edge["Edge & HTTP Gateway"]
    NextHeaders["next.config.ts<br/>(CSP, X-Frame-Options, distDir)"]
    EdgeMw["middleware.ts<br/>(Origin CSRF Check on /api/* — Zero src/lib imports)"]
    ApiRoutes["app/api/** (134 route.ts files)<br/>(Auth, Validation, Rate Limit, Response Formatting)"]
  end

  subgraph Core["Core Domain & Business Logic (src/lib/ — 122 files)"]
    Orchestrators["Orchestrators<br/>(widget-conversation.ts, conversation-runtime.ts,<br/>ticket-workflow.ts, channel-inbound.ts)"]
    Engines["Specialized Engines<br/>(agent-engine/, tools/, integrations/,<br/>escalation.ts, leads.ts, knowledge-indexing.ts)"]
    Platform["Platform & Security<br/>(auth.ts, access.ts, secrets.ts, safe-fetch.ts,<br/>billing.ts, realtime.ts, background-jobs.ts)"]
  end

  subgraph Daemons["Boot & Background Workers"]
    Instr["instrumentation.ts<br/>(Starts Keep-Alive, IMAP Poll, SLA, Billing, 5m Jobs)"]
    Cron["app/api/cron/* + vercel.json<br/>(Serverless fallback for 5m sweeps)"]
  end

  subgraph Infra["Persistence & External Providers"]
    Prisma["src/lib/prisma.ts -> PostgreSQL 16<br/>(45 Models, 26 Enums, 36 Migrations, LISTEN/NOTIFY)"]
    Cloud["LLMs (Groq/Gemini/OpenRouter/OpenAI/Anthropic),<br/>Pinecone, Deepgram, Stripe, HubSpot, Shopify, SMTP/Brevo"]
  end

  BrowserDash --> NextHeaders --> EdgeMw --> ApiRoutes
  WidgetIframe --> NextHeaders --> ApiRoutes
  ExternalWebhooks --> ApiRoutes
  ApiRoutes --> Orchestrators
  Orchestrators --> Engines --> Platform
  Instr --> Platform
  Cron --> Platform
  Orchestrators --> Prisma
  Engines --> Prisma
  Platform --> Prisma
  Engines --> Cloud
  Platform --> Cloud
```

---

## 2. Complete Repository Structure & Ownership

```text
AssistDesk-AI/
├── middleware.ts                    # Edge CSRF origin check for /api/* (cookie requests only)
├── instrumentation.ts               # Server startup hook (keep-alive, IMAP, SLA, billing, 5m jobs)
├── next.config.ts                   # Security headers (CSP/framing split for /widget/*), distDir
├── prisma.config.ts                 # Prisma 7 CLI/adapter configuration
├── docker-compose.yml               # Local PostgreSQL 16 container (port 5433)
├── vercel.json                      # Serverless 5-min cron schedule (/api/cron/*)
│
├── app/                             # Next.js 15 App Router (UI pages + API routes)
│   ├── layout.tsx, page.tsx         # Root HTML shell, metadata, and public landing page (/)
│   ├── globals.css, icon.svg        # Global styles and app icon
│   ├── login/, signup/, setup/      # Auth, email verification, password reset, onboarding
│   ├── widget/[widgetId]/page.tsx   # Server-validated iframe entry for embedded chat widget
│   ├── invoice/[token]/page.tsx     # Signed public printable order invoice page
│   ├── dashboard/ (69 files)        # Authenticated workspace UI (layout.tsx + 25+ sections)
│   ├── api/ (134 files)             # All HTTP/SSE endpoints:
│   │   ├── auth/                    # Signup, login, logout, verify, password reset
│   │   ├── widget/[widgetId]/       # Public widget messages, SSE stream, voice, OTP, leads
│   │   ├── integrations/            # Inbound Email, Slack Events, WhatsApp Cloud webhooks
│   │   ├── v1/                      # Scoped Public REST API + OpenAPI spec
│   │   ├── billing/                 # Stripe Checkout, portal, invoices, webhooks
│   │   ├── cron/                    # Serverless maintenance endpoints (sessions, knowledge, webhooks)
│   │   └── [domain]/                # Dashboard APIs (agents, chatbots, tickets, knowledge, leads, etc.)
│   └── generated/prisma/            # Generated Prisma 7 TypeScript client & model types
│
├── src/
│   ├── components/ (73 files)       # Client & UI components ('use client')
│   │   ├── dashboard/               # Workspace views, charts/, tools/ (action logs, run timeline)
│   │   ├── widget/                  # chatbot-widget-client.tsx, use-voice-call.ts, voice-call-panel.tsx
│   │   ├── providers/               # TanStack QueryProvider
│   │   ├── setup/                   # Onboarding setup wizard
│   │   └── ui/                      # Brand logo, navbar, skeletons
│   ├── lib/ (122 files total)       # Core domain logic & server runtime
│   │   ├── agent-engine/ (6 files)  # LangGraph StateGraph, run-agent, model-chain, intent-rules, run-trace
│   │   ├── integrations/ (7 files)  # channel-inbound, channel-outbound, slack, whatsapp, config
│   │   ├── tools/ (7 files)         # 11 built-in tools, http-tool, appointments, registry, schema
│   │   ├── stores/                  # Client-side Zustand stores (knowledge-list-store.ts)
│   │   └── *.ts                     # Auth, RBAC, Prisma, Billing, Memory, Escalation, Leads, RAG, Webhooks
│   └── types/                       # TypeScript declaration shims (word-extractor.d.ts)
│
├── prisma/
│   ├── schema.prisma                # 45 models and 26 enums
│   └── migrations/ (36 folders)     # Committed SQL migration history
│
├── public/ (7 files)                # Static assets + assistdesk-widget.js Shadow DOM loader
├── storage/                         # Local file storage (knowledge-base/ & uploads/attachments/)
├── scripts/ (12 files)              # Demo runner, E2E scripts, sample-workspace CLI, email/voice helpers
├── tests/
│   ├── unit/ (39 files)             # Fast Vitest unit tests
│   ├── integration/ (29 files)      # Postgres-backed integration tests
│   ├── ui/ (25 files)               # 21 Playwright browser specs + setup/helpers
│   └── fixtures/                    # Sample PDF/DOC/DOCX fixtures for ingestion tests
├── docs/ (6 files)                  # Modular technical documentation handbooks
└── architecture-explorer/ (21 files)# Standalone zero-dependency interactive architecture website
```

---

## 3. Architectural Boundaries & Design Rules

1. **Edge Isolation (`middleware.ts`)**: `middleware.ts` never imports from `src/lib/*` because it runs in the Edge Runtime (which lacks Node.js APIs and `pg` TCP sockets).
2. **Thin Route Handlers (`app/api/**`)**: Route files handle HTTP concerns only (auth, rate limit, parameter parsing, `NextResponse`), delegating business rules and DB transactions to `src/lib/*`.
3. **Browser-Safe vs. Server-Only Modules**: Pure config/validation helpers (like `billing-plans.ts`, `permissions.ts`, `agent-config.ts`, `lead-form.ts`) contain no Node/Prisma imports so Client Components can safely import them.
4. **Secret Protection by Default (`src/lib/prisma.ts`)**: `aIAgent.apiKey`, `inbox.smtpPassword`, and `user.passwordHash` are globally omitted on Prisma queries unless explicitly opted in (`omit: { field: false }`).
5. **Single Message Choke-Point (`appendSessionMessage()`)**: Every `ChatMessage` insert flows through `session-lifecycle.ts` so counters, `lastActivityAt`, and PostgreSQL `LISTEN/NOTIFY` SSE events stay consistent.

---

## 4. Folder-to-Module Ownership Map

| Folder / Files | Owned By | Purpose |
|---|---|---|
| `src/lib/email-*.ts`, `ticket-*.ts`, `integrations/*`, `mailer.ts` | **M1** (Omnichannel & Tickets) | IMAP polling, email threading, ticket rules, Slack/WhatsApp inbound & outbound |
| `src/lib/agent-engine/*`, `src/lib/tools/*`, `llm-runtime.ts` | **M2** (Agentic Engine & Tools) | LangGraph reasoning loop, model failover chain, confirmation gates, 11+ tools |
| `src/lib/billing*.ts`, `app/api/billing/*` | **M3** (Billing & Quotas) | Plan limits (`FREE`/`STARTER`/`GROWTH`/`BUSINESS`), Stripe checkout & webhooks |
| `src/lib/analytics*.ts`, `app/api/analytics/*` | **M4** (Analytics & QA) | `AiInteraction` telemetry, heatmaps, FAQ clustering, improvement reports |
| `src/lib/conversation-runtime.ts`, `session-*.ts`, `realtime.ts`, `contacts.ts` | **M5** (Sessions, Memory & SSE) | Session state machine, 3-layer memory, PII redaction, Postgres `LISTEN/NOTIFY` |
| `public/assistdesk-widget.js`, `chatbot-widget.ts`, `widget-*.ts`, `voice.ts`, `llm-stream.ts` | **M6** (Widget, Streaming & Voice) | Iframe security, token streaming + moderation guard, Deepgram STT/TTS voice |
| `src/lib/leads.ts`, `lead-*.ts`, `webhooks.ts`, `safe-fetch.ts` | **M8** (Leads & Webhooks) | Lead forms, intent capture, scoring, deduplication, HMAC-signed webhook retries |
| `src/lib/escalation*.ts`, `app/api/escalations/*` | **M9** (Support Escalation) | Row-locked escalations, Queue/Round-Robin/Skill routing, alerts, 60s SLA watchdog |
| `src/lib/knowledge-*.ts`, `document-extract.ts`, `web-crawler.ts`, `embeddings.ts`, `vector-store.ts` | **M10** (Knowledge & RAG) | File/URL extraction, chunking, embeddings, Pinecone/Postgres vector search |
| `middleware.ts`, `auth.ts`, `access.ts`, `rbac.ts`, `audit.ts`, `secrets.ts`, `connectors.ts`, `public-api.ts` | **M11** (Platform & Security) | Auth, RBAC, audit trail, AES-256-GCM secrets, HubSpot/Shopify, `/api/v1` |
| `instrumentation.ts`, `background-jobs.ts`, `app/api/cron/*` | **JOBS** (Boot & Maintenance) | Startup daemons and 5-minute DB-leased maintenance sweep |
