/**
 * Complete project documentation data mapped into the HTML Architecture Explorer:
 *  - Code Reading Guide (4-step strategy tailored to AssistDesk AI)
 *  - API & Webhooks Reference (Auth, Widget/Voice, Integrations, Dashboard, Public API v1, Outgoing Webhooks, Cron)
 *  - Database (45 models, 26 enums) & Security Controls
 *  - Setup, Environment Variables, Billing Plans, Testing (39/29/21), & Deployment
 */

export const PROJECT_STRUCTURE = {
  summary:
    "How AssistDesk AI is physically organized on disk and how architectural layers depend on one another—from Next.js App Router pages and 134 API routes down to 122 modular library files and 45 PostgreSQL models.",
  dependencyDiagram: {
    id: "structure-layers",
    kind: "architecture",
    title: "Layered Dependency Architecture Map",
    subtitle: "Dependencies strictly flow left-to-right from surfaces through thin API routes into src/lib/ engines and PostgreSQL.",
    width: 1080,
    height: 480,
    lanes: [
      { title: "1. Client & External", subtitle: "Browsers & Webhooks", x: 18, w: 230 },
      { title: "2. Edge & App Router", subtitle: "Headers, CSRF & 134 Routes", x: 288, w: 240 },
      { title: "3. Core Logic (src/lib)", subtitle: "122 Domain Modules", x: 568, w: 245 },
      { title: "4. Daemons & Data", subtitle: "Postgres, LLMs & Workers", x: 853, w: 210 },
    ],
    nodes: [
      { id: "dash-ui", x: 36, y: 84, w: 194, h: 64, title: "Dashboard UI", sub: "app/dashboard/* (69 files)", color: "sky", file: "app/dashboard/layout.tsx" },
      { id: "widget-ui", x: 36, y: 194, w: 194, h: 64, title: "Embedded Widget", sub: "public/assistdesk-widget.js", color: "indigo", file: "public/assistdesk-widget.js" },
      { id: "ext-sys", x: 36, y: 304, w: 194, h: 64, title: "Slack / WhatsApp / Mail", sub: "External Webhooks & API v1", color: "emerald", file: "app/api/v1/route.ts" },

      { id: "edge-mw", x: 308, y: 84, w: 200, h: 64, title: "next.config + middleware", sub: "CSP Headers + Origin CSRF", color: "amber", file: "middleware.ts" },
      { id: "api-routes", x: 308, y: 194, w: 200, h: 72, title: "app/api/** (134 routes)", sub: "Thin auth/validation layer", color: "sky", file: "app/api/widget/[widgetId]/messages/route.ts" },
      { id: "widget-page", x: 308, y: 310, w: 200, h: 64, title: "app/widget/[id]/page.tsx", sub: "Referer check + Widget Token", color: "indigo", file: "app/widget/[widgetId]/page.tsx" },

      { id: "orch", x: 588, y: 84, w: 205, h: 68, title: "Runtime Orchestrators", sub: "conversation & ticket-workflow", color: "violet", file: "src/lib/conversation-runtime.ts" },
      { id: "engines", x: 588, y: 196, w: 205, h: 72, title: "Domain Engines", sub: "agent-engine/, tools/, RAG, M8/M9", color: "violet", file: "src/lib/agent-engine/run-agent.ts" },
      { id: "sec-lib", x: 588, y: 312, w: 205, h: 64, title: "Security & Platform Libs", sub: "auth, access, secrets, safe-fetch", color: "rose", file: "src/lib/access.ts" },

      { id: "boot", x: 870, y: 84, w: 176, h: 64, title: "instrumentation.ts", sub: "IMAP, SLA, Billing, 5m Jobs", color: "emerald", file: "instrumentation.ts" },
      { id: "pg-db", x: 870, y: 194, w: 176, h: 72, title: "PostgreSQL (Prisma)", sub: "45 Models + LISTEN/NOTIFY", color: "amber", file: "src/lib/prisma.ts" },
      { id: "cloud", x: 870, y: 310, w: 176, h: 64, title: "External AI & Cloud", sub: "LLMs, Pinecone, Deepgram, Stripe", color: "sky", file: "src/lib/agent-engine/model-chain.ts" },
    ],
    edges: [
      { id: "sl1", from: "dash-ui", to: "edge-mw", label: "Session requests", shortLabel: "cookie + Origin", payload: "Browser requests to /dashboard & /api/*", returns: "CSP headers + CSRF validation", color: "#8c8c96" },
      { id: "sl2", from: "widget-ui", to: "widget-page", label: "Iframe load", shortLabel: "Referer check", payload: "<iframe referrerpolicy='origin'>", returns: "Signed x-widget-token", color: "#8c8c96" },
      { id: "sl3", from: "ext-sys", to: "api-routes", label: "HMAC / Bearer", shortLabel: "webhooks / v1", payload: "Signed webhook JSON or Bearer API key", returns: "200/201 JSON", color: "#8c8c96" },
      { id: "sl4", from: "edge-mw", to: "api-routes", label: "Verified request", shortLabel: "passes CSRF", payload: "Validated HTTP request", returns: "Routed to app/api/**/route.ts", color: "#8c8c96" },
      { id: "sl5", from: "api-routes", to: "orch", label: "Delegates logic", shortLabel: "orchestrate", payload: "Normalized inputs + workspaceId", returns: "Structured result or SSE stream", color: "#8c8c96" },
      { id: "sl6", from: "orch", to: "engines", label: "AI, RAG & Tools", shortLabel: "agent + RAG", payload: "History, memory, KB, tools", returns: "Reply + RunTrace", color: "#8c8c96" },
      { id: "sl7", from: "api-routes", to: "sec-lib", label: "Auth & RBAC", shortLabel: "auth / audit", payload: "Cookie / API key + PermissionKey", returns: "Actor context or 401/403", color: "#8c8c96" },
      { id: "sl8", from: "boot", to: "pg-db", label: "5-min DB lease", shortLabel: "cron / IMAP / SLA", payload: "Background sweeps & polling", returns: "Updated sessions, tickets, deliveries", color: "#8c8c96" },
      { id: "sl9", from: "engines", to: "pg-db", label: "prisma.$transaction", shortLabel: "SQL + pg_notify", payload: "State mutations & telemetry", returns: "Rows + SSE wakeups", color: "#8c8c96" },
      { id: "sl10", from: "engines", to: "cloud", label: "HTTPS / WSS", shortLabel: "LLMs & Vectors", payload: "Prompts, embeddings, Stripe, webhooks", returns: "Tokens, vectors, confirmations", color: "#8c8c96" },
    ],
  },
  folders: [
    {
      id: "root",
      path: "/ (Root Config & Boot)",
      count: "6 key config files",
      owner: "Platform & Boot",
      role: "Top-level Next.js, Edge middleware, server boot hooks, Prisma config, Docker Postgres, and Vercel cron schedule.",
      keyFiles: ["instrumentation.ts", "middleware.ts", "next.config.ts", "prisma.config.ts", "docker-compose.yml", "vercel.json"],
      usedBy: "Next.js build/runtime & Docker Compose",
      dependsOn: "Starts src/lib/ background loops; middleware stays zero-import for Edge Runtime",
    },
    {
      id: "app-api",
      path: "app/api/",
      count: "134 route files",
      owner: "All Modules (M1–M11, Cron)",
      role: "Next.js App Router HTTP/SSE endpoints. Stays thin: checks auth/permissions/rate-limits, parses input, and delegates business logic to src/lib/.",
      keyFiles: [
        "app/api/widget/[widgetId]/messages/route.ts",
        "app/api/knowledge-sources/route.ts",
        "app/api/tickets/route.ts",
        "app/api/escalations/[id]/route.ts",
        "app/api/v1/route.ts",
        "app/api/billing/webhook/route.ts",
      ],
      usedBy: "Dashboard React Query client, Widget iframe, Slack/WhatsApp/Stripe webhooks, Public REST API consumers",
      dependsOn: "src/lib/* business modules & src/lib/prisma.ts",
    },
    {
      id: "app-dashboard",
      path: "app/dashboard/",
      count: "69 files",
      owner: "Admin & Agent UI",
      role: "Authenticated workspace App Router pages (overview, AI agents, chatbots, chats, tickets, knowledge base, escalations, leads, tools, analytics, billing, settings).",
      keyFiles: [
        "app/dashboard/layout.tsx",
        "app/dashboard/page.tsx",
        "app/dashboard/chats/page.tsx",
        "app/dashboard/tickets/[id]/page.tsx",
        "app/dashboard/ai-agents/[id]/page.tsx",
      ],
      usedBy: "Workspace team members (Owner, Admin, Manager, Agent, Viewer)",
      dependsOn: "src/lib/auth.ts (server session guard) & src/components/dashboard/*",
    },
    {
      id: "app-public-widget",
      path: "app/widget/, login/, signup/, setup/",
      count: "Public & Auth Pages",
      owner: "M6 & M11",
      role: "Customer-facing embeddable widget iframe (/widget/[widgetId]), public printable invoices (/invoice/[token]), and auth/onboarding pages.",
      keyFiles: ["app/widget/[widgetId]/page.tsx", "app/invoice/[token]/page.tsx", "app/login/page.tsx", "app/setup/page.tsx"],
      usedBy: "Website visitors, customers viewing invoices, new workspace signups",
      dependsOn: "src/components/widget/*, src/lib/chatbot-widget.ts, src/lib/widget-token.ts",
    },
    {
      id: "src-components",
      path: "src/components/",
      count: "73 files",
      owner: "Client UI Layer",
      role: "Interactive 'use client' React components: dashboard workspaces, SVG analytics charts, agentic action run timelines, setup wizard, widget chat, and Deepgram voice hook.",
      keyFiles: [
        "src/components/widget/chatbot-widget-client.tsx",
        "src/components/widget/use-voice-call.ts",
        "src/components/dashboard/chats-workspace.tsx",
        "src/components/dashboard/tools/run-timeline.tsx",
      ],
      usedBy: "app/dashboard/* and app/widget/[widgetId]/page.tsx",
      dependsOn: "app/api/* endpoints, TanStack Query, Zustand, and browser-safe helpers in src/lib/",
    },
    {
      id: "src-lib-core",
      path: "src/lib/ (Core Modules)",
      count: "122 files total",
      owner: "M1, M3, M4, M5, M6, M8, M9, M10, M11",
      role: "The heart of AssistDesk: all server-side orchestration, auth, RBAC, billing, 3-layer memory, escalation, lead scoring, RAG ingestion/retrieval, webhooks, and Postgres realtime.",
      keyFiles: [
        "src/lib/conversation-runtime.ts",
        "src/lib/ticket-workflow.ts",
        "src/lib/escalation.ts",
        "src/lib/leads.ts",
        "src/lib/knowledge-indexing.ts",
        "src/lib/realtime.ts",
        "src/lib/background-jobs.ts",
      ],
      usedBy: "app/api/*, instrumentation.ts, Server Components",
      dependsOn: "src/lib/prisma.ts, agent-engine/, tools/, integrations/, external SDKs",
    },
    {
      id: "src-lib-agent",
      path: "src/lib/agent-engine/",
      count: "6 files",
      owner: "M2 (LangGraph Engine)",
      role: "Encapsulates multi-step LangGraph StateGraph execution, OpenAI-compatible provider failover chain, intent rules, tool result summaries, and Action Log trace formatting.",
      keyFiles: ["run-agent.ts", "graph.ts", "model-chain.ts", "intent-rules.ts", "run-trace.ts", "tool-summary.ts"],
      usedBy: "conversation-runtime.ts & ticket-workflow.ts",
      dependsOn: "@langchain/langgraph, @langchain/openai, src/lib/tools/registry.ts, src/lib/llm-runtime.ts",
    },
    {
      id: "src-lib-tools",
      path: "src/lib/tools/",
      count: "7 files",
      owner: "M2 (Agentic Tools)",
      role: "Tool registry, server-side confirmation gate (PENDING_CONFIRMATION), 11 built-in tools, SSRF-safe custom HTTP tool executor, and appointment slot scheduling.",
      keyFiles: ["registry.ts", "builtin-tools.ts", "http-tool.ts", "appointments.ts", "tool-schema.ts"],
      usedBy: "agent-engine/graph.ts & agent-engine/run-agent.ts",
      dependsOn: "src/lib/prisma.ts, leads.ts, escalation.ts, connectors.ts, safe-fetch.ts",
    },
    {
      id: "src-lib-integrations",
      path: "src/lib/integrations/",
      count: "7 files",
      owner: "M1 (Slack & WhatsApp)",
      role: "Unified inbound channel handler (handleChannelInbound), outbound reply delivery with signed attachment links, and Slack/WhatsApp API clients.",
      keyFiles: ["channel-inbound.ts", "channel-outbound.ts", "slack.ts", "whatsapp.ts", "config.ts"],
      usedBy: "app/api/integrations/{slack,whatsapp}/* & dashboard chat reply",
      dependsOn: "conversation-runtime.ts, contacts.ts, session-lifecycle.ts, escalation.ts, leads.ts",
    },
    {
      id: "prisma-folder",
      path: "prisma/ & public/ & scripts/ & tests/",
      count: "36 migrations • 93 tests",
      owner: "Schema, Assets, Ops & QA",
      role: "PostgreSQL schema (45 models, 26 enums), committed migrations, Shadow DOM widget loader (public/assistdesk-widget.js), demo/E2E scripts, and Vitest + Playwright suites.",
      keyFiles: ["prisma/schema.prisma", "public/assistdesk-widget.js", "scripts/sample-workspace.mjs", "tests/unit/", "tests/integration/", "tests/ui/"],
      usedBy: "Prisma CLI, customer websites embedding the widget, CI & local test runners",
      dependsOn: "PostgreSQL 16 (Docker port 5433) and Next.js runtime",
    },
  ],
  boundaries: [
    {
      rule: "Edge Runtime Isolation",
      detail: "middleware.ts must never import from src/lib/* because Edge Runtime has no Node fs or PostgreSQL TCP sockets.",
    },
    {
      rule: "Thin API Routes -> Fat src/lib/",
      detail: "app/api/** files handle HTTP auth, rate-limits, and JSON serialization only; domain state machines live in src/lib/* so background jobs and tests can reuse them.",
    },
    {
      rule: "Browser-Safe Pure Helpers",
      detail: "Config/validation files (billing-plans.ts, permissions.ts, agent-config.ts, lead-form.ts) avoid Node/Prisma imports so Client Components can share exact rules.",
    },
    {
      rule: "Default Secret Omission in Prisma",
      detail: "src/lib/prisma.ts omits aIAgent.apiKey, inbox.smtpPassword, and user.passwordHash globally unless a server caller explicitly passes omit: { field: false }.",
    },
    {
      rule: "Single Message Choke-Point",
      detail: "All chat messages go through appendSessionMessage() in session-lifecycle.ts so counters, idle clocks, and pg_notify SSE events stay synchronized.",
    },
  ],
};

export const BASICS_GLOSSARY = {
  intro:
    "Plain-English explanations of the programming, security, database, networking, and AI concepts used inside AssistDesk AI—and the exact files where each one lives.",
  categories: [
    {
      id: "security",
      name: "Security & Authentication",
      items: [
        {
          term: "CSRF (Cross-Site Request Forgery)",
          short: "Tricking your browser into sending a request to another site where you're logged in.",
          howItWorks:
            "Because browsers automatically attach cookies (like your login cookie) to requests, a malicious website could submit a hidden POST form to AssistDesk. AssistDesk blocks this in two ways: SameSite=Lax cookies plus middleware.ts checking that the browser's Origin header matches our own host on every POST/PUT/PATCH/DELETE.",
          whereInProject: "middleware.ts",
        },
        {
          term: "SSRF (Server-Side Request Forgery)",
          short: "Tricking a backend server into calling internal/private URLs like localhost or cloud metadata.",
          howItWorks:
            "When users enter URLs (for webhooks, custom HTTP tools, or knowledge crawling), a hacker could pass http://127.0.0.1:5432 or http://169.254.169.254. safe-fetch.ts resolves DNS first, blocks private/loopback IP ranges, and disables HTTP redirects so the server only calls public internet addresses.",
          whereInProject: "src/lib/safe-fetch.ts",
        },
        {
          term: "Hashing (SHA-256 & bcrypt) vs Encryption (AES-256-GCM)",
          short: "Hashing is one-way (for passwords/tokens); encryption is two-way (for API keys you need to read back).",
          howItWorks:
            "You never need to read a user's password back, so auth.ts hashes passwords with slow bcrypt (12 rounds) and hashes session tokens/API keys with fast SHA-256. By contrast, AssistDesk MUST read your Stripe/OpenAI/Slack keys later to call those APIs—so secrets.ts encrypts them two-way with AES-256-GCM using ASSISTDESK_ENCRYPTION_KEY.",
          whereInProject: "src/lib/auth.ts & src/lib/secrets.ts",
        },
        {
          term: "HMAC Signature (Webhook Signing)",
          short: "A cryptographic tamper-proof seal proving a webhook really came from AssistDesk (or Slack/Stripe).",
          howItWorks:
            "Sender and receiver share a secret. Before sending JSON, webhooks.ts computes HMAC-SHA256(secret, timestamp + '.' + body) and puts it in X-AssistDesk-Signature. The receiver recomputes the hash and verifies it matches using timing-safe comparison (safeEqual) and rejects old timestamps (>5 min) to prevent replay attacks.",
          whereInProject: "src/lib/webhooks.ts & src/lib/secrets.ts",
        },
        {
          term: "HttpOnly Cookie & Session Token",
          short: "A browser login pass that JavaScript on the page cannot steal.",
          howItWorks:
            "When you log in, the server creates a random token, saves its SHA-256 hash in PostgreSQL (Session table), and sends the raw token in a cookie marked HttpOnly. Even if malicious JS runs on the page, document.cookie cannot read an HttpOnly cookie.",
          whereInProject: "src/lib/auth.ts",
        },
        {
          term: "RBAC (Role-Based Access Control) & Audit Log",
          short: "Checking if a user's role allows an action—and recording who tried what.",
          howItWorks:
            "Roles (OWNER, ADMIN, MANAGER, AGENT, VIEWER, or CustomRole) map to specific permissions (e.g. billing:manage). Every sensitive API calls requirePermission(); if denied, access.ts returns 403 and writes an access.denied entry into AuditLog.",
          whereInProject: "src/lib/access.ts & src/lib/permissions.ts",
        },
        {
          term: "CSP & X-Frame-Options (Clickjacking Defense)",
          short: "HTTP headers telling browsers which sites are allowed to embed your page in an iframe.",
          howItWorks:
            "next.config.ts sends X-Frame-Options: DENY and frame-ancestors 'none' on dashboard pages so attackers cannot hide AssistDesk inside an invisible iframe. For /widget/*, that header is relaxed because customer websites intentionally embed the chat widget—and WidgetPage checks the Referer header against allowedDomains instead.",
          whereInProject: "next.config.ts & app/widget/[widgetId]/page.tsx",
        },
        {
          term: "OTP (One-Time Password) & PII Redaction",
          short: "Proving identity with a 6-digit email code before unlocking private customer memory.",
          howItWorks:
            "If an anonymous widget visitor types someone else's email, they shouldn't automatically see that person's past chats or orders. AssistDesk sends a 6-digit email OTP challenge first; until verified, redactIdentifiers() strips emails, phones, and order numbers from the AI prompt.",
          whereInProject: "src/lib/widget-session.ts & src/lib/session-memory.ts",
        },
      ],
    },
    {
      id: "web",
      name: "Web, APIs & Real-Time Communication",
      items: [
        {
          term: "REST API & Route Handler",
          short: "Standard HTTP endpoints (GET, POST, PATCH, DELETE) exchanging JSON over URLs.",
          howItWorks:
            "In Next.js App Router, any route.ts file inside app/api/ becomes an HTTP endpoint. GET reads data, POST creates/triggers actions, PATCH updates fields, and DELETE removes records. Public integrations use /api/v1/* with Bearer API keys.",
          whereInProject: "app/api/**/route.ts & src/lib/public-api.ts",
        },
        {
          term: "Middleware & Edge Runtime vs Node Runtime",
          short: "A lightweight checkpoint running before routes (Edge) vs full server power (Node).",
          howItWorks:
            "Edge Runtime starts instantly with minimal APIs (no filesystem, no Postgres TCP pools), making it ideal for middleware.ts header/cookie checks. Heavy work—like Prisma DB queries, PDF parsing, and IMAP sockets—runs in the Node.js runtime.",
          whereInProject: "middleware.ts & instrumentation.ts",
        },
        {
          term: "SSE (Server-Sent Events) & Token Streaming",
          short: "Keeping one HTTP response open so the server can push updates or AI words as they happen.",
          howItWorks:
            "Unlike normal HTTP (request -> wait -> one full response), SSE uses Content-Type: text/event-stream to push chunks immediately: both for AI word-by-word typing (replyStreamResponse) and live chat/inbox updates (createEventStream).",
          whereInProject: "src/lib/realtime.ts & src/lib/llm-stream.ts",
        },
        {
          term: "WebSocket (Full-Duplex Live Connection)",
          short: "A two-way persistent tunnel for ultra-fast audio/data streaming.",
          howItWorks:
            "For live voice calls, the browser needs to send microphone audio while simultaneously receiving spoken audio back with zero delay. Browser code opens direct WebSockets to Deepgram STT and TTS using a 60-second token minted by the server.",
          whereInProject: "src/lib/voice.ts & src/components/widget/use-voice-call.ts",
        },
        {
          term: "Webhook (Push Notification Between Servers)",
          short: "Instead of asking 'anything new?' every second, one server calls your URL when an event happens.",
          howItWorks:
            "Inbound: Slack, WhatsApp, and Stripe POST JSON to AssistDesk's webhook URLs whenever a message or payment occurs. Outbound: AssistDesk POSTs signed JSON to a customer's CRM URL whenever a lead is captured, retrying at 30s, 2m, and 10m if the target server is down.",
          whereInProject: "src/lib/webhooks.ts & app/api/integrations/*",
        },
        {
          term: "Rate Limiting (Sliding / Window Buckets)",
          short: "Capping how many requests one IP, user, or session can make per minute.",
          howItWorks:
            "Protects the app and LLM API budget from spam or bots. consumeRateLimit() counts hits inside RateLimitBucket in Postgres and returns HTTP 429 Too Many Requests when exceeded.",
          whereInProject: "src/lib/rate-limit.ts",
        },
        {
          term: "Shadow DOM & Iframe (Widget Isolation)",
          short: "Wrapping the embedded chat widget so the host website's CSS and JS cannot break or spy on it.",
          howItWorks:
            "public/assistdesk-widget.js creates a Shadow DOM for the floating chat button (isolating CSS) and loads the chat UI inside an <iframe> pointing to AssistDesk's own origin (isolating tokens, cookies, and JS).",
          whereInProject: "public/assistdesk-widget.js",
        },
        {
          term: "Next.js after() (Post-Response Background Work)",
          short: "Running slow tasks right after sending the HTTP response so the user doesn't wait.",
          howItWorks:
            "Uploading a PDF or capturing a lead shouldn't freeze the browser while embeddings compute or webhooks fire. Wrapping that work in after(() => ...) sends the 201/200 response immediately and finishes the heavy work asynchronously.",
          whereInProject: "src/lib/knowledge-indexing.ts & src/lib/webhooks.ts",
        },
      ],
    },
    {
      id: "db",
      name: "Databases, Concurrency & Background Jobs",
      items: [
        {
          term: "ORM (Prisma) & Migrations",
          short: "Writing type-safe TypeScript queries instead of raw SQL strings, with versioned schema history.",
          howItWorks:
            "prisma/schema.prisma defines all 45 tables and 26 enums. `prisma generate` builds TypeScript methods (`prisma.ticket.findMany(...)`), and `prisma migrate deploy` applies committed SQL changes safely to PostgreSQL.",
          whereInProject: "prisma/schema.prisma & src/lib/prisma.ts",
        },
        {
          term: "Database Transaction ($transaction)",
          short: "All-or-nothing grouping: either every SQL write succeeds, or all of them roll back cleanly.",
          howItWorks:
            "When saving an AI message and incrementing ChatSession.messageCount—or replacing KnowledgeChunks during re-indexing—wrapping both queries in prisma.$transaction() guarantees the database never ends up half-updated.",
          whereInProject: "src/lib/session-lifecycle.ts & src/lib/knowledge-indexing.ts",
        },
        {
          term: "Row Locking (SELECT ... FOR UPDATE)",
          short: "Making concurrent requests wait in line on a single database row to stop race conditions.",
          howItWorks:
            "If two angry messages arrive at the exact same millisecond, both might try to create an Escalation. openEscalation() runs `SELECT ... FOR UPDATE` on the session/ticket row inside a transaction so the second request waits and reuses the first escalation instead of creating a duplicate.",
          whereInProject: "src/lib/escalation.ts",
        },
        {
          term: "Pub/Sub via PostgreSQL LISTEN / NOTIFY",
          short: "Broadcasting live events across multiple Node servers using Postgres itself (no Redis needed).",
          howItWorks:
            "When a message is saved on Server A, realtime.ts sends `pg_notify('assistdesk_realtime', payload)`. Server B is running `LISTEN assistdesk_realtime`, receives it instantly, and wakes up its connected SSE widget/dashboard streams.",
          whereInProject: "src/lib/realtime.ts",
        },
        {
          term: "Distributed DB Lease",
          short: "A database lock ensuring only ONE server instance runs a scheduled job per interval.",
          howItWorks:
            "If you run 3 copies of AssistDesk behind a load balancer, all 3 have a 5-minute timer. runBackgroundJobsOnce() tries to claim `consumeRateLimit('jobs:background', { limit: 1, windowSeconds: 240 })`; only the winner runs the sweep.",
          whereInProject: "src/lib/background-jobs.ts",
        },
        {
          term: "IMAP vs SMTP (Email Protocols)",
          short: "IMAP reads incoming emails from a mailbox; SMTP sends outgoing emails.",
          howItWorks:
            "AssistDesk uses ImapFlow every 30s to read new customer emails using a UID cursor (never re-importing old mail), and uses Nodemailer (SMTP) or Brevo's HTTPS API to send replies, OTPs, and password resets.",
          whereInProject: "src/lib/email-mailbox.ts & src/lib/mailer.ts",
        },
      ],
    },
    {
      id: "ai",
      name: "AI, RAG & Agentic Engineering",
      items: [
        {
          term: "LLM, Tokens & Temperature",
          short: "Large Language Model (the AI brain), text pieces (tokens), and creativity dial (temperature).",
          howItWorks:
            "Models read and generate text in ~4-character chunks called tokens (used for billing quotas and context limits). Low temperature (e.g. 0.2–0.3) makes replies factual and consistent rather than random.",
          whereInProject: "src/lib/llm-runtime.ts & src/lib/agent-config.ts",
        },
        {
          term: "Embeddings & Vector Search",
          short: "Converting sentences into arrays of numbers (vectors) so computers can search by meaning, not exact words.",
          howItWorks:
            "Keyword search misses 'return policy' if the user asks 'how do I send a broken item back?'. Embeddings turn both into coordinates in meaning-space; Pinecone (or Postgres cosine similarity) finds the closest passages.",
          whereInProject: "src/lib/embeddings.ts & src/lib/vector-store.ts",
        },
        {
          term: "RAG (Retrieval-Augmented Generation) & Chunking",
          short: "Searching your own docs first and pasting the best excerpts into the prompt so the AI doesn't hallucinate.",
          howItWorks:
            "Documents are split into smaller heading-aware pieces (chunking), embedded, and stored. At chat time, retrieveKnowledgeMatches() fetches top passages above confidenceThreshold and puts them inside <knowledge> tags.",
          whereInProject: "src/lib/knowledge-chunking.ts & src/lib/knowledge-runtime.ts",
        },
        {
          term: "LangGraph (StateGraph) & Tool Calling",
          short: "A controlled AI loop where the model can ask the server to run real functions (tools) before answering.",
          howItWorks:
            "Instead of a single prompt->reply, runAgentGraph() runs an agent <-> tools loop: the AI decides to call `check_availability` or `lookup_ticket_status`, our server runs the TypeScript function, feeds the JSON result back to the AI, and repeats up to maxToolSteps.",
          whereInProject: "src/lib/agent-engine/graph.ts & src/lib/tools/registry.ts",
        },
        {
          term: "Model Failover Chain & Moderation Guard",
          short: "Automatically trying backup AI models if the primary one times out, errors, or returns safety labels.",
          howItWorks:
            "Managed agents try Groq -> Google Gemini -> OpenRouter in order within a 25s budget. During streaming, guardedTokenSink() holds the first 24 characters so if a free router accidentally outputs a safety label ('safe'/'unsafe'), it withdraws it via onReset() and tries the next model.",
          whereInProject: "src/lib/agent-engine/model-chain.ts & src/lib/llm-stream.ts",
        },
        {
          term: "STT, TTS & VAD (Voice AI)",
          short: "Speech-to-Text (ears), Text-to-Speech (voice), and Voice Activity Detection (knowing when you stopped talking).",
          howItWorks:
            "Deepgram STT (nova-3) turns mic audio into text and uses VAD (300ms pause / 1s silence) to detect end-of-turn. Once AssistDesk streams the AI's text reply, Deepgram TTS (aura-2-thalia-en) speaks it back as 24kHz PCM audio.",
          whereInProject: "src/lib/voice.ts",
        },
      ],
    },
  ],
};

export const FRAMEWORK_GUIDE = {
  summary:
    "AssistDesk AI is built on Next.js 15 (App Router) + React 19 + Prisma 7 + LangGraph. Instead of a separate Express backend and SPA frontend, Next.js runs BOTH the React UI (Server & Client Components) and the backend API/SSE/background daemons in one unified runtime.",
  bootAndRequestPipeline: [
    {
      stage: "1. Process Boot",
      file: "instrumentation.ts",
      exportName: "register()",
      when: "Runs ONCE when the Node.js server starts (next dev / next start).",
      whatItDoes:
        "Initializes undici HTTP keep-alive, starts 30s IMAP email polling, hooks RBAC denial auditing, starts 60s escalation SLA checks, starts billing maintenance, and starts the 5-minute DB-leased background job loop.",
    },
    {
      stage: "2. Response Headers",
      file: "next.config.ts",
      exportName: "headers()",
      when: "Applied to matching HTTP paths before content is served.",
      whatItDoes:
        "Sets strict security headers (X-Frame-Options: DENY, frame-ancestors 'none') on all app/dashboard pages while allowing /widget/:path* to be embedded inside customer iframes.",
    },
    {
      stage: "3. Edge Request Gate",
      file: "middleware.ts",
      exportName: "middleware(request)",
      when: "Runs in Edge Runtime before every /api/:path* handler.",
      whatItDoes:
        "Checks POST/PUT/PATCH/DELETE requests that carry the assistdesk_session cookie: if Origin host does not match the app host, immediately returns 403 Cross-site request refused.",
    },
    {
      stage: "4. App Router Match",
      file: "app/**/page.tsx or app/api/**/route.ts",
      exportName: "default function Page / export async function POST",
      when: "Routes URL paths directly by folder structure (file-system routing).",
      whatItDoes:
        "Pages render Server Components (wrapping Client Components); API Route Handlers parse JSON/streams, authorize session/token/API-key, and call src/lib/* modules.",
    },
    {
      stage: "5. Persistence & Post-Response",
      file: "src/lib/prisma.ts & Next after()",
      exportName: "prisma / after(fn)",
      when: "During request execution and right after HTTP response flushes.",
      whatItDoes:
        "prisma.ts reuses a single PostgreSQL Pool adapter with default secret omission (apiKey, smtpPassword, passwordHash). Non-critical work (KB indexing, webhook delivery, offline alerts) runs inside Next.js after().",
    },
  ],
  entryPoints: [
    {
      surface: "Server Daemon Entry",
      entryFile: "instrumentation.ts",
      color: "emerald",
      trigger: "Server startup (NEXT_RUNTIME === 'nodejs')",
      flow: "register() -> enableLongKeepAlive() + startEmailPolling() + startEscalationSlaChecks() + startBillingMaintenance() + startBackgroundJobs()",
    },
    {
      surface: "Public Landing Entry",
      entryFile: "app/layout.tsx -> app/page.tsx",
      color: "sky",
      trigger: "GET /",
      flow: "RootLayout wraps Home (Server Component) with SiteNavbar and links to /signup and /login.",
    },
    {
      surface: "Dashboard App Entry",
      entryFile: "app/dashboard/layout.tsx",
      color: "indigo",
      trigger: "GET /dashboard/*",
      flow: "Checks getCurrentSession(); redirects to /login or /verify-email if needed; mounts PresenceHeartbeat, React QueryProvider, DashboardNavigationProvider, and DashboardSidebar around child pages.",
    },
    {
      surface: "Third-Party Widget Entry",
      entryFile: "public/assistdesk-widget.js -> app/widget/[widgetId]/page.tsx",
      color: "violet",
      trigger: "<script> embedded on customer website",
      flow: "assistdesk-widget.js creates Shadow DOM launcher + <iframe referrerpolicy='origin'> pointing to /widget/[widgetId]. WidgetPage verifies Referer against allowedDomains, mints signed widget token, and mounts <ChatbotWidgetClient />.",
    },
    {
      surface: "API & Webhook Entries",
      entryFile: "middleware.ts -> app/api/**/route.ts",
      color: "amber",
      trigger: "HTTP/SSE calls from Widget, Dashboard, Slack, WhatsApp, Stripe, Public API v1, or Cron",
      flow: "Edge CSRF check -> Route handler validates auth (cookie / x-widget-token / HMAC / Bearer API key / CRON_SECRET) -> delegates to src/lib/*.",
    },
  ],
  nextjsMechanics: [
    {
      title: "File-System Routing (app/)",
      detail: "Folders define URLs: app/dashboard/tickets/[id]/page.tsx serves /dashboard/tickets/:id, and app/api/widget/[widgetId]/messages/route.ts serves POST/GET /api/widget/:widgetId/messages.",
    },
    {
      title: "Server Components vs 'use client'",
      detail: "Files without 'use client' (like app/dashboard/layout.tsx and app/widget/[widgetId]/page.tsx) run ONLY on the server—they safely read cookies, headers, and query Prisma directly before streaming HTML/props to interactive 'use client' components in src/components/.",
    },
    {
      title: "Next.js 15 Async Params & Headers",
      detail: "Dynamic route params, headers(), and cookies() are async Promises in Next.js 15 (e.g. const { widgetId } = await context.params; const h = await headers();).",
    },
    {
      title: "Background Work via Next.js after()",
      detail: "Routes use after(() => ...) (see knowledge-indexing.ts, webhooks.ts, ticket-workflow.ts, widget messages) so HTTP responses return immediately to the user while indexing, webhooks, and emails finish in the background.",
    },
    {
      title: "Prisma 7 Singleton & Safe Defaults",
      detail: "src/lib/prisma.ts connects via @prisma/adapter-pg, keeps one global client in dev across hot reloads, and omits sensitive columns (apiKey, smtpPassword, passwordHash) globally unless explicitly requested with omit: { field: false }.",
    },
    {
      title: "Dual Build Directories (distDir)",
      detail: "next.config.ts reads process.env.NEXT_DIST_DIR || '.next', allowing npm run demo (port 3100, .next-test) to run alongside npm run dev (port 3000, .next) without corrupting build artifacts.",
    },
  ],
};

export const READING_GUIDE = {
  intro:
    "Don't read 100+ files alphabetically. Read outside-in by execution slices: learn the nouns & boot spine first, trace one vertical request end-to-end, use sequence diagrams for chronology, and read tests for edge cases.",
  steps: [
    {
      id: "step-1",
      number: 1,
      duration: "~10 min",
      title: "Learn the Nouns & Boot Spine First",
      why: "Understanding the core database models, server startup daemons, and edge request guard gives you the mental scaffolding before touching any feature code.",
      files: ["prisma/schema.prisma", "instrumentation.ts", "middleware.ts"],
      takeaways: [
        "Core nouns: Workspace -> AIAgent / Chatbot / Inbox -> Contact -> ChatSession / Ticket -> AgentRun / Escalation / Lead.",
        "instrumentation.ts starts 5 background loops once on Node boot (keep-alive, 30s Gmail IMAP poll, role denial audit hook, 60s escalation SLA, billing + 5-min maintenance).",
        "middleware.ts runs in Edge runtime on /api/* and blocks cross-origin state-changing requests carrying assistdesk_session.",
      ],
      jump: { label: "Inspect Database & Security", action: { view: "handbook", docId: "security" } },
    },
    {
      id: "step-2",
      number: 2,
      duration: "~20 min",
      title: "Trace One Complete Vertical Slice (Start-to-End)",
      why: "Once you follow a single widget chat message from HTTP POST to LangGraph and Postgres, ~70% of the repo clicks—because Slack, WhatsApp, Voice, and Email all converge onto the same core runtime.",
      files: [
        "app/api/widget/[widgetId]/messages/route.ts",
        "src/lib/widget-conversation.ts",
        "src/lib/conversation-runtime.ts",
        "src/lib/agent-engine/run-agent.ts",
        "src/lib/agent-engine/graph.ts",
      ],
      takeaways: [
        "Ignore low-level helper files (uploads.ts, secrets.ts, safe-fetch.ts) until a trace step calls them.",
        "Look at how generateSessionReply() parallel-loads history(12), billing quota, KB sources, 3-layer memory, and tools in one Promise.all().",
        "Look at how runAgentReply() resolves server-side tool confirmations before running the LangGraph loop.",
      ],
      jump: { label: "Step Through Run R1 (Widget Chat)", action: { view: "flows", flowId: "widget-agentic-run" } },
    },
    {
      id: "step-3",
      number: 3,
      duration: "~15 min",
      title: "Use UML Sequence & Swimlane Diagrams for Chronology",
      why: "Jumping across 8 files hides who passed what payload to whom. Sequence diagrams flatten a multi-file call stack onto a single numbered timeline.",
      files: [
        "src/lib/agent-engine/run-agent.ts",
        "src/lib/tools/registry.ts",
        "src/lib/llm-stream.ts",
        "src/lib/realtime.ts",
      ],
      takeaways: [
        "Open Code Diagrams in the sidebar and press F for fullscreen (Esc to exit).",
        "Use UML Sequence Diagrams (SEQ) for chronological call/return order and loop/alt blocks.",
        "Use Swimlane Architecture Diagrams (FLOW) and click any box to isolate only its direct callers and callees.",
      ],
      jump: { label: "Open LangGraph Sequence Diagram", action: { view: "diagrams", diagramId: "agentic-langgraph" } },
    },
    {
      id: "step-4",
      number: 4,
      duration: "On demand",
      title: "Read Tests as Executable Specs",
      why: "Unit and integration tests show concrete inputs, mocked external boundaries, and exact invariants in ~50 lines—much faster than reading defensive branches in production code.",
      files: [
        "tests/integration/agent-engine.int.ts",
        "tests/unit/sessions-and-memory.test.ts",
        "tests/unit/escalation.test.ts",
        "tests/unit/widget-security.test.ts",
      ],
      takeaways: [
        "39 unit tests verify pure rules (redaction, chunking, billing math, HMAC signatures, SSRF, RBAC).",
        "29 integration tests verify real Postgres transactions, FOR UPDATE escalation locks, LangGraph tool confirmation, and ticket workflows.",
        "21 Playwright specs verify full browser flows end-to-end.",
      ],
      jump: { label: "View Testing & Operations", action: { view: "handbook", docId: "ops" } },
    },
  ],
};

export const API_REFERENCE = {
  zones: [
    {
      id: "auth",
      name: "1. Authentication & Onboarding",
      auth: "Public / Session Cookie",
      color: "sky",
      endpoints: [
        {
          method: "POST",
          path: "/api/auth/signup",
          desc: "Creates Workspace, owner User (bcrypt 12 rounds), and email verification token",
          example: {
            request: `{
  "fullName": "Sara Khan",
  "email": "sara@northwind.test",
  "password": "StrongPassword123",
  "workspaceName": "Northwind Gadgets"
}`,
            response: `// 201 Created (verification email sent via SMTP/Brevo)
{
  "success": true,
  "requiresVerification": true,
  "email": "sara@northwind.test"
}`,
          },
        },
        {
          method: "POST",
          path: "/api/auth/login",
          desc: "Verifies password (rehashes legacy SHA-256), sets HttpOnly assistdesk_session cookie",
          example: {
            request: `{
  "email": "sara@northwind.test",
  "password": "StrongPassword123"
}`,
            response: `// 200 OK (+ Set-Cookie: assistdesk_session=<token>; HttpOnly; SameSite=Lax)
{
  "success": true,
  "redirectTo": "/dashboard"
}
// 403 Forbidden if email unverified:
{ "error": "...", "unverified": true, "email": "sara@northwind.test" }`,
          },
        },
        { method: "POST", path: "/api/auth/logout", desc: "Deletes Session row and clears session cookie" },
        { method: "GET", path: "/api/auth/verify", desc: "Consumes emailVerificationToken to verify user email (?token=<hex>)" },
        { method: "POST", path: "/api/auth/resend-verification", desc: "Re-issues 24-hour verification link" },
        { method: "POST", path: "/api/auth/forgot-password", desc: "Issues 1-hour passwordResetToken" },
        { method: "POST", path: "/api/auth/reset-password", desc: "Enforces password rules (>=8 chars, letter + digit) and updates hash" },
      ],
    },
    {
      id: "widget",
      name: "2. Website Widget & Live Voice",
      auth: "Signed x-widget-token + allowedDomains",
      color: "indigo",
      endpoints: [
        { method: "GET", path: "/api/widget/[widgetId]", desc: "Returns public chatbot config, theme, welcome message, and operator presence" },
        {
          method: "GET",
          path: "/api/widget/[widgetId]/messages",
          desc: "Polls messages, session state, pending confirmation, lead prompt, and runsFallbackIfDue()",
          example: {
            headers: `x-widget-token: <signed_widget_token>
x-widget-session: <secret_session_token>`,
            response: `// 200 OK
{
  "session": { "id": "ses_123", "status": "ACTIVE", "channel": "WEB_WIDGET", "identityVerified": false },
  "messages": [
    { "id": "msg_1", "sender": "USER", "content": "Where is order #1042?", "attachments": [], "createdAt": "2026-12-03T08:00:00.000Z" },
    { "id": "msg_2", "sender": "AI", "content": "Your order #1042 is out for delivery.", "rating": null }
  ],
  "operatorsOnline": true,
  "pendingConfirmation": null,
  "verificationRequired": null,
  "leadPrompt": null
}`,
          },
        },
        {
          method: "POST",
          path: "/api/widget/[widgetId]/messages",
          desc: "3-tier rate limits, identity OTP guard, lead check, and streams (SSE) or returns AI/handoff reply",
          example: {
            headers: `Content-Type: application/json
Accept: text/event-stream   // optional: omit for single JSON response
x-widget-token: <signed_widget_token>
x-widget-session: <secret_session_token>  // omit on first message`,
            request: `{
  "message": "Book a demo tomorrow at 3pm",
  "customerName": "Ali",
  "customerEmail": "ali@example.com",
  "visitorId": "vis_browser_99",
  "attachments": []
}`,
            response: `// If Accept: text/event-stream (NDJSON / SSE events):
data: {"type":"start","sessionToken":"<new_secret_if_started>","session":{...},"messages":[...]}
data: {"type":"token","text":"I can book "}
data: {"type":"done","session":{...},"waitingForHuman":false,"pendingConfirmation":{"id":"te_1","summary":"Book demo..."},"leadPrompt":null,"firstTokenMs":210}`,
          },
        },
        {
          method: "GET",
          path: "/api/widget/[widgetId]/stream",
          desc: "SSE endpoint (55s max) emitting message & session events via subscribeToSession()",
          example: {
            headers: `GET /api/widget/wgt_1/stream?token=<widget_token>&session=<session_token>&after=2026-12-03T08:00:00Z`,
            response: `event: message
data: [{"id":"msg_3","sender":"AGENT","content":"Hi Ali, I took over!","createdAt":"2026-12-03T08:02:10Z"}]

event: session
data: {"session":{"id":"ses_123","status":"ESCALATED"},"operatorsOnline":true}`,
          },
        },
        { method: "POST", path: "/api/widget/[widgetId]/session", desc: "Starts, fetches, or closes a widget session" },
        {
          method: "POST",
          path: "/api/widget/[widgetId]/verify",
          desc: "Verifies 6-digit SEC-31 OTP code to unlock cross-channel Contact memory",
          example: {
            request: `{ "action": "verify", "code": "482910" }
// Or to resend: { "action": "resend" }`,
            response: `// 200 OK
{
  "verified": true,
  "session": { "id": "ses_123", "status": "ACTIVE", "identityVerified": true }
}`,
          },
        },
        {
          method: "POST",
          path: "/api/widget/[widgetId]/lead",
          desc: "Submits or skips the widget lead form and triggers AI reply",
          example: {
            request: `{
  "values": { "name": "Ali", "email": "ali@example.com", "phone": "+923001234567", "company": "Acme" },
  "consent": true,
  "skip": false
}`,
            response: `// 200 OK (or SSE stream if a question was held back)
{
  "session": { "id": "ses_123", "leadState": "CAPTURED" },
  "messages": [{ "id": "msg_sys", "sender": "SYSTEM", "content": "Thanks Ali..." }],
  "lead": { "id": "lead_42", "created": true },
  "contact": { "name": "Ali", "email": "ali@example.com", "phone": "+923001234567" }
}`,
          },
        },
        { method: "POST", path: "/api/widget/[widgetId]/feedback", desc: "Records MessageFeedback (+1 / -1) on an AI message" },
        { method: "POST", path: "/api/widget/[widgetId]/attachments", desc: "Uploads chat attachments (multipart/form-data -> local storage or Cloudinary)" },
        {
          method: "POST",
          path: "/api/widget/[widgetId]/voice",
          desc: "Mints 60s Deepgram token + STT (nova-3) / TTS (aura-2-thalia-en) WebSocket URLs",
          example: {
            request: `// Start call:
{ "action": "start", "chatSessionToken": "<optional_chat_token>", "customerEmail": "ali@example.com" }
// Or record audio latency: { "action": "metrics", "messageId": "msg_9", "firstAudioMs": 420 }
// Or hang up: { "action": "end" }`,
            response: `// 200 OK (on start)
{
  "sessionToken": "<voice_session_token>",
  "session": { "id": "ses_v1", "channel": "VOICE", "status": "ACTIVE" },
  "deepgram": {
    "token": "<60s_deepgram_jwt>",
    "listenUrl": "wss://api.deepgram.com/v1/listen?model=nova-3&endpointing=300&utterance_end_ms=1000...",
    "speakUrl": "wss://api.deepgram.com/v1/speak?model=aura-2-thalia-en&encoding=linear16&sample_rate=24000",
    "sampleRate": 24000
  }
}`,
          },
        },
      ],
    },
    {
      id: "integrations",
      name: "3. Channel Webhooks (Email / Slack / WhatsApp)",
      auth: "Provider HMAC Signature / Secret",
      color: "emerald",
      endpoints: [
        {
          method: "POST",
          path: "/api/integrations/email/inbound",
          desc: "Ingests inbound email webhook -> ingestIncomingEmail() -> processIncomingTicket()",
          example: {
            request: `{
  "fromName": "Maya",
  "fromEmail": "maya@customer.com",
  "subject": "Re: [AD-458103] Damaged package",
  "text": "Here is my photo, please help.",
  "messageId": "<abc123@mail.customer.com>"
}`,
            response: `// 200 OK
{ "ticket": { "id": "tkt_8", "ticketNumber": 458103 }, "outcome": "threaded" }`,
          },
        },
        {
          method: "POST",
          path: "/api/integrations/slack/events/[integrationId]",
          desc: "Verifies X-Slack-Signature, filters bots, calls handleChannelInbound('SLACK')",
          example: {
            headers: `X-Slack-Signature: v0=<hmac_sha256>
X-Slack-Request-Timestamp: 1796248000`,
            request: `{
  "type": "event_callback",
  "event": { "type": "message", "user": "U012ABC", "channel": "C099XYZ", "thread_ts": "1796248000.001", "text": "Need invoice #1042", "client_msg_id": "slk_1" }
}`,
            response: `// 200 OK (AI reply posted back to Slack thread asynchronously)
{ "ok": true }`,
          },
        },
        {
          method: "GET/POST",
          path: "/api/integrations/whatsapp/webhook/[integrationId]",
          desc: "Handles Meta challenge (GET) & X-Hub-Signature-256 (POST) -> handleChannelInbound('WHATSAPP')",
          example: {
            headers: `X-Hub-Signature-256: sha256=<hmac_sha256>`,
            request: `{
  "entry": [{ "changes": [{ "value": { "contacts": [{ "wa_id": "923001234567", "profile": { "name": "Zain" } }], "messages": [{ "id": "wamid.123", "type": "text", "text": { "body": "Hi, do you ship to Lahore?" } }] } }] }]
}`,
            response: `// 200 OK (AI reply delivered via WhatsApp Graph API)
{ "received": true }`,
          },
        },
      ],
    },
    {
      id: "v1",
      name: "4. Public REST API (/api/v1/*)",
      auth: "Authorization: Bearer <api_key> (SHA-256 hashed, scoped, rate-limited, audited)",
      color: "violet",
      endpoints: [
        { method: "GET", path: "/api/v1", desc: "Describes API key scopes and workspace (describeKey)" },
        { method: "GET", path: "/api/v1/openapi.json", desc: "Returns generated OpenAPI JSON specification" },
        {
          method: "GET/POST",
          path: "/api/v1/tickets",
          desc: "Lists workspace tickets or creates a ticket (triggers processIncomingTicket)",
          example: {
            headers: `Authorization: Bearer ad_live_xxxxxxxxxxxx`,
            request: `// POST /api/v1/tickets
{
  "subject": "Order #1042 delayed",
  "message": "Tracking has not updated since Monday.",
  "requester_email": "buyer@example.com",
  "requester_name": "Bilal",
  "priority": "HIGH"
}`,
            response: `// 201 Created
{
  "data": { "id": "tkt_99", "ticketNumber": 458104, "reference": "T-458104", "status": "OPEN", "priority": "HIGH", "messages": [...] }
}`,
          },
        },
        {
          method: "GET/PATCH",
          path: "/api/v1/tickets/[id]",
          desc: "Reads ticket thread (hiding [[INTERNAL_NOTE]]) or updates status/priority/reply",
          example: {
            request: `// PATCH /api/v1/tickets/tkt_99
{
  "status": "IN_PROGRESS",
  "reply": "We contacted the courier and will update you shortly."
}`,
            response: `// 200 OK
{ "data": { "id": "tkt_99", "status": "IN_PROGRESS", "messages": [...] } }`,
          },
        },
        { method: "GET/POST", path: "/api/v1/contacts", desc: "Lists or upserts contacts via resolveContact({ name, email, phone })" },
        {
          method: "GET/POST",
          path: "/api/v1/leads",
          desc: "Lists or captures leads via captureLead(..., source: 'API')",
          example: {
            request: `// POST /api/v1/leads
{
  "name": "Hina",
  "email": "hina@company.io",
  "company": "Acme Corp",
  "interest": "50-seat Business plan"
}`,
            response: `// 201 Created (or 200 OK if updating existing open lead)
{ "data": { "id": "lead_7", "status": "NEW", "score": 65, "source": "API" }, "created": true }`,
          },
        },
        { method: "GET", path: "/api/v1/conversations", desc: "Lists ChatSessions filtered by ?status= and ?channel=" },
        { method: "GET", path: "/api/v1/conversations/[id]", desc: "Fetches full transcript for one ChatSession" },
        { method: "GET", path: "/api/v1/escalations", desc: "Lists escalations (PENDING / ACCEPTED / RESOLVED / all)" },
        {
          method: "GET/POST/PATCH/DELETE",
          path: "/api/v1/knowledge(/[id])?",
          desc: "Manages TEXT/URL knowledge sources with plan limit & SSRF checks",
          example: {
            request: `// POST /api/v1/knowledge
{
  "title": "Shipping Policy",
  "type": "URL",
  "url": "https://example.com/shipping",
  "crawl_mode": "SINGLE",
  "agent_id": "agt_1"
}`,
            response: `// 201 Created (background indexing queued)
{ "data": { "id": "kb_12", "title": "Shipping Policy", "status": "PENDING", "chunkCount": 0 } }`,
          },
        },
        { method: "GET/POST/PATCH/DELETE", path: "/api/v1/webhooks(/[id])?", desc: "Manages outbound webhook endpoints" },
      ],
    },
    {
      id: "dashboard",
      name: "5. Dashboard & Workspace APIs",
      auth: "Session Cookie + Edge Origin CSRF + requirePermission()",
      color: "amber",
      endpoints: [
        { method: "CRUD", path: "/api/ai-agents/* & /api/prompts/*", desc: "Configure agents, automations, tool bindings, playground tests, and prompt templates" },
        { method: "CRUD", path: "/api/chatbots/* & /api/chat-sessions/*", desc: "Manage widgets, live workspace SSE (/api/chat-sessions/events), transcripts, summaries" },
        {
          method: "CRUD",
          path: "/api/knowledge-sources/*",
          desc: "Upload files (multipart), crawl URLs, bulk ops, reindex, hybrid search, URL test",
          example: {
            request: `// JSON (URL or TEXT) OR multipart/form-data (file, title, type="FILE", agentId)
{
  "title": "Returns FAQ",
  "type": "TEXT",
  "rawText": "Items can be returned within 30 days with receipt.",
  "agentId": "agt_1"
}`,
            response: `// 201 Created (triggers queueKnowledgeSourceProcessing via after())
{ "source": { "id": "kb_15", "status": "PENDING", "type": "TEXT" } }`,
          },
        },
        { method: "CRUD", path: "/api/tickets/* & /api/inboxes/*", desc: "Ticket inbox, bulk updates, AI drafts, replies, canned responses, tags" },
        {
          method: "CRUD",
          path: "/api/escalations/* & /api/leads/*",
          desc: "Queue actions (accept/assign/resolve/summarize), alert tests, routing settings, lead notes & export",
          example: {
            request: `// PATCH /api/escalations/[id]
// action: "accept" | "assign" | "resolve" | "summarize"
{
  "action": "resolve",
  "outcome": "HANDED_BACK",   // or "CLOSED" | "RESOLVED"
  "note": "Refund issued, AI can handle follow-ups.",
  "keepWithTeam": false
}`,
            response: `// 200 OK
{ "escalation": { "id": "esc_5", "status": "RESOLVED", "resolution": "HANDED_BACK" } }`,
          },
        },
        { method: "CRUD", path: "/api/tools/*, /api/action-logs/*, /api/appointments/*, /api/refund-requests/*", desc: "Custom HTTP tools, tool dry-run tests, AgentRun traces, booking slots, refund approvals" },
        { method: "GET/POST", path: "/api/analytics/* & /api/billing/*", desc: "KPIs, live metrics, reports, FAQ clustering, Stripe checkout/portal/webhook" },
        { method: "CRUD", path: "/api/users, /api/roles, /api/api-keys, /api/audit-logs, /api/connectors/*", desc: "RBAC, custom roles, API keys, audit logs, HubSpot/Shopify connectors, presence" },
      ],
    },
    {
      id: "cron",
      name: "6. Health, Cron & Outgoing Webhooks",
      auth: "CRON_SECRET / HMAC-SHA256",
      color: "rose",
      endpoints: [
        { method: "GET", path: "/api/health", desc: "Liveness & PostgreSQL connectivity check ({ ok: true })" },
        { method: "GET", path: "/api/cron/{sessions,knowledge,webhooks}", desc: "Serverless 5-min cron entrypoints (vercel.json) guarded by Bearer CRON_SECRET" },
        { method: "POST/DELETE", path: "/api/admin/sample-workspace", desc: "Creates/deletes 'Northwind Gadgets (sample)' workspace (CRON_SECRET)" },
        {
          method: "OUTBOUND",
          path: "X-AssistDesk-Signature (webhooks.ts)",
          desc: "Events: lead.created, lead.updated, lead.status_changed, lead.deleted, webhook.test. Retries at 30s, 2m, 10m via SSRF-safe pinnedRequest().",
          example: {
            headers: `Content-Type: application/json
User-Agent: AssistDesk-Webhooks/1.0
X-AssistDesk-Event: lead.created
X-AssistDesk-Delivery: whd_901
X-AssistDesk-Signature: t=1796248120,v1=<hex_hmac_sha256_of_"t.body">`,
            request: `// POST to your registered HTTPS webhook URL:
{
  "id": "whd_901",
  "event": "lead.created",
  "createdAt": "2026-12-03T08:40:00.000Z",
  "workspace": { "id": "ws_1", "name": "Northwind Gadgets" },
  "data": {
    "lead": { "id": "lead_42", "name": "Ali", "email": "ali@example.com", "status": "NEW", "score": 70, "temperature": "WARM" },
    "chatbot": { "id": "bot_1", "name": "Support Bot" },
    "conversation": { "id": "ses_123", "channel": "WEB_WIDGET" }
  }
}`,
            response: `// Your server should return HTTP 2xx within 10s.
// Non-2xx or timeout retries at +30s, +2m, and +10m.`,
          },
        },
      ],
    },
  ],
};

export const DB_AND_SECURITY = {
  counts: { models: 45, enums: 26 },
  domains: [
    {
      name: "Tenancy, Auth & RBAC",
      color: "sky",
      models: ["Workspace", "WorkspaceSetting", "User", "Session", "CustomRole", "ApiKey", "AuditLog", "RateLimitBucket"],
    },
    {
      name: "Agents, Chatbots & Inboxes",
      color: "violet",
      models: ["AIAgent", "AgentAutomation", "Chatbot", "Inbox", "PromptTemplate", "CannedResponse"],
    },
    {
      name: "Knowledge & RAG (M10)",
      color: "amber",
      models: ["KnowledgeSource", "KnowledgeChunk"],
    },
    {
      name: "Conversations & Memory (M5)",
      color: "indigo",
      models: ["Contact", "ChatSession", "ChatMessage", "SessionEvent", "MessageFeedback", "Notification"],
    },
    {
      name: "Agentic Tools & Runs (M2)",
      color: "emerald",
      models: ["AgentTool", "AgentToolBinding", "AgentRun", "ToolExecution", "Appointment"],
    },
    {
      name: "Tickets, Escalations & Leads (M1/M8/M9)",
      color: "rose",
      models: ["Ticket", "TicketMessage", "Tag", "TicketTag", "Escalation", "Lead", "LeadEvent"],
    },
    {
      name: "Integrations, Billing & Analytics (M3/M4/M11)",
      color: "amber",
      models: ["Integration", "Connector", "WebhookEndpoint", "WebhookDelivery", "Subscription", "Invoice", "BillingEvent", "AiInteraction", "AutomationLog", "RefundRequest", "OrderInvoice"],
    },
  ],
  pgPatterns: [
    {
      title: "Row-Locked Escalations (SELECT ... FOR UPDATE)",
      file: "src/lib/escalation.ts",
      detail: "openEscalation() locks the target ChatSession or Ticket row inside prisma.$transaction() so two concurrent triggers never open duplicate escalations.",
    },
    {
      title: "Distributed Job Lease (RateLimitBucket)",
      file: "src/lib/background-jobs.ts",
      detail: "runBackgroundJobsOnce() claims a 4-minute PostgreSQL lease via consumeRateLimit('jobs:background') so multi-instance servers never double-run sweeps.",
    },
    {
      title: "Redis-Free Realtime (LISTEN / NOTIFY)",
      file: "src/lib/realtime.ts",
      detail: "publishConversationEvent() emits locally AND runs pg_notify('assistdesk_realtime', ...) so SSE streams on any server instance wake immediately.",
    },
    {
      title: "Atomic Knowledge Chunk Replacement",
      file: "src/lib/knowledge-indexing.ts",
      detail: "Re-indexing deletes old KnowledgeChunk rows and inserts new ones inside prisma.$transaction() so concurrent chats never see empty sources.",
    },
  ],
  securityControls: [
    {
      title: "Passwords & Hashed Sessions",
      file: "src/lib/auth.ts",
      detail: "bcrypt (12 rounds) for passwords; session tokens and API keys are stored only as SHA-256 hashes (never plaintext).",
    },
    {
      title: "Edge Origin CSRF Defense",
      file: "middleware.ts",
      detail: "Refuses state-changing /api/* requests carrying assistdesk_session when Origin host mismatches the app host.",
    },
    {
      title: "RBAC & Automatic Denial Auditing",
      file: "src/lib/access.ts",
      detail: "requirePermission() and global assistdeskOnRoleDenied hook log every refused permission check (access.denied) to AuditLog.",
    },
    {
      title: "AES-256-GCM Secret Encryption",
      file: "src/lib/secrets.ts",
      detail: "Encrypts agent API keys (omitted from default Prisma reads), SMTP passwords, Slack/WhatsApp tokens, HubSpot/Shopify keys, and webhook secrets.",
    },
    {
      title: "SSRF Network Guard",
      file: "src/lib/safe-fetch.ts",
      detail: "assertPublicUrl() and pinnedRequest() block private/loopback IPs and disable redirects for webhooks, HTTP tools, and URL crawlers.",
    },
    {
      title: "Widget OTP & Memory Redaction (SEC-31)",
      file: "src/lib/widget-session.ts & session-memory.ts",
      detail: "Unverified visitors typing an existing customer's email receive a 6-digit OTP challenge; unverified sessions pass through redactIdentifiers() in code.",
    },
  ],
};

export const OPS_GUIDE = {
  stack: [
    { layer: "Framework & UI", tech: "Next.js 15.0.0 (App Router), React 19.2.4, Tailwind CSS v4, TanStack Query, Zustand" },
    { layer: "AI & Agents", tech: "@langchain/langgraph ^1.3.0, @langchain/core, @langchain/openai (Groq, Gemini, OpenRouter, OpenAI, Anthropic)" },
    { layer: "Knowledge & RAG", tech: "unpdf, mammoth, word-extractor, @pinecone-database/pinecone, Firecrawl / custom crawler, OCR fallback" },
    { layer: "Data & Realtime", tech: "PostgreSQL 16 + Prisma 7.8.0 (@prisma/adapter-pg), LISTEN/NOTIFY SSE" },
    { layer: "Channels & Voice", tech: "imapflow + mailparser, nodemailer / Brevo HTTPS, Slack Events, WhatsApp Cloud, Deepgram STT/TTS" },
    { layer: "Billing & Testing", tech: "Stripe ^22.1.0, Vitest v5 (39 unit, 29 integration), Playwright (21 UI specs)" },
  ],
  plans: [
    { key: "FREE", name: "Free", monthly: "$0", yearly: "$0", aiReplies: "100 / mo", agents: "1", chatbots: "1", seats: "2", kb: "5" },
    { key: "STARTER", name: "Starter", monthly: "$19", yearly: "$190", aiReplies: "1,000 / mo", agents: "2", chatbots: "2", seats: "3", kb: "25" },
    { key: "GROWTH", name: "Growth (14d Trial)", monthly: "$49", yearly: "$490", aiReplies: "5,000 / mo", agents: "5", chatbots: "5", seats: "10", kb: "100" },
    { key: "BUSINESS", name: "Business", monthly: "$149", yearly: "$1,490", aiReplies: "25,000 / mo", agents: "Unlimited", chatbots: "Unlimited", seats: "50", kb: "Unlimited" },
  ],
  commands: [
    { cmd: "npm run dev", desc: "Start Next.js dev server on http://localhost:3000" },
    { cmd: "npm run build", desc: "Run prisma generate && next build" },
    { cmd: "npm run start", desc: "Start production Next.js server (runs instrumentation.ts)" },
    { cmd: "npm run lint", desc: "Run ESLint across repository" },
    { cmd: "npm test", desc: "Run 39 Vitest unit test suites (tests/unit/*.test.ts)" },
    { cmd: "npm run test:integration", desc: "Run 29 Postgres-backed integration suites (tests/integration/*.int.ts)" },
    { cmd: "npm run test:ui", desc: "Run 21 Playwright browser specs (tests/ui/*.spec.ts)" },
    { cmd: "npm run demo", desc: "Start isolated demo server on http://localhost:3100 using .env.demo" },
    { cmd: "node scripts/sample-workspace.mjs", desc: "Seed 'Northwind Gadgets (sample)' workspace via CRON_SECRET" },
    { cmd: "node architecture-explorer/server.mjs", desc: "Start this Architecture Explorer on http://127.0.0.1:4100" },
  ],
  envGroups: [
    { group: "Core & Security", vars: "DATABASE_URL, ASSISTDESK_ENCRYPTION_KEY (32+ chars), NEXT_PUBLIC_APP_URL" },
    { group: "Managed AI Keys", vars: "ASSISTDESK_DEFAULT_GROQ_API_KEY, ASSISTDESK_DEFAULT_GOOGLE_API_KEY, ASSISTDESK_DEFAULT_OPENROUTER_API_KEY" },
    { group: "Knowledge & Storage", vars: "ASSISTDESK_EMBEDDING_MODEL, OPENAI_API_KEY, PINECONE_API_KEY, PINECONE_INDEX, FIRECRAWL_API_KEY, OCR_SPACE_API_KEY, CLOUDINARY_*" },
    { group: "Email & Voice", vars: "ASSISTDESK_SMTP_*, BREVO_API_KEY, DEEPGRAM_API_KEY, ASSISTDESK_VOICE_STT_MODEL, ASSISTDESK_VOICE_TTS_MODEL" },
    { group: "Billing & Channels", vars: "STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, WHATSAPP_GRAPH_VERSION, ASSISTDESK_DEFAULT_COUNTRY_CODE" },
    { group: "Cron & Dev Flags", vars: "CRON_SECRET, ASSISTDESK_BACKGROUND_JOBS, ASSISTDESK_EMAIL_POLL_SECONDS, ASSISTDESK_ESCALATION_SLA, ASSISTDESK_SEED_DEMO" },
  ],
  deployment: [
    {
      target: "Node.js Server (e.g. Railway)",
      notes: "Build: npm run build | Pre-deploy: npx prisma migrate deploy | Start: npm run start | Healthcheck: /api/health | Mount /app/storage volume if Cloudinary is unset. Background loops run automatically inside instrumentation.ts.",
    },
    {
      target: "Serverless Hosting (e.g. Vercel)",
      notes: "vercel.json invokes /api/cron/sessions, /api/cron/knowledge, and /api/cron/webhooks every 5 minutes (*/5 * * * *) authenticated by Authorization: Bearer <CRON_SECRET>.",
    },
  ],
};

export const MANUAL_TESTING_PLAN = {
  intro:
    "Interactive QA playbook covering every single user-facing and system feature across 16 phases (MT-01 to MT-62). Progress saves in browser storage so you can test module by module.",
  launchModes: [
    {
      title: "Option A — Full Local Stack (http://localhost:3000)",
      commands: [
        "docker compose up -d",
        "npx prisma migrate deploy",
        "npm run dev",
        "node scripts/sample-workspace.mjs",
      ],
      notes:
        "Best for testing every feature with .env keys. sample-workspace.mjs creates 'Northwind Gadgets (sample)' with owner@assistdesk.test, agent@assistdesk.test, KB policies, ticket #1, escalation, appointment, and refund request (8500 PKR).",
    },
    {
      title: "Option B — Isolated Demo Server (http://localhost:3100)",
      commands: ["npm run demo"],
      notes:
        "Starts an isolated .next-test build with admin@assistdesk.local and sample store enabled. Sample order #1042 = OUT_FOR_DELIVERY (2-slice toaster); #1003 = DELIVERED (Blender 600 W) using Bearer demo-store-key.",
    },
  ],
  phases: [
    {
      id: "p1-auth",
      title: "Phase 1 — Health, Auth, Password Reset & Setup",
      cases: [
        {
          id: "MT-01",
          feature: "Health Check & Landing",
          route: "/api/health, /",
          prereq: "Server running on localhost:3000 or 3100",
          steps: "Open /api/health then open / in browser.",
          expected: "/api/health returns 200 JSON (ok); landing page loads cleanly with Sign Up / Login links.",
        },
        {
          id: "MT-02",
          feature: "Sign Up & Email Verification",
          route: "/signup, /verify-email",
          prereq: "SMTP/Brevo key or check DB/logs for verification token",
          steps: "Submit invalid inputs, then valid signup; try accessing /dashboard before verifying; open /verify-email?token=...",
          expected: "Invalid form shows errors; unverified user is blocked from /dashboard; valid token verifies account.",
        },
        {
          id: "MT-03",
          feature: "Login, Logout & Rate Limiting",
          route: "/login, /dashboard",
          prereq: "Verified user account",
          steps: "Submit wrong password 6+ times, then sign in with right password, then click Logout.",
          expected: "Repeated bad attempts return 429; valid login sets httpOnly assistdesk_session cookie; logout blocks /dashboard.",
        },
        {
          id: "MT-04",
          feature: "Forgot & Reset Password",
          route: "/forgot-password, /reset-password",
          prereq: "Verified user",
          steps: "Request reset link on /forgot-password, open /reset-password?token=..., set new password and log in.",
          expected: "Old password stops working; new password logs in; reused token is rejected.",
        },
        {
          id: "MT-05",
          feature: "First-Run Setup Wizard",
          route: "/setup",
          prereq: "Fresh owner account",
          steps: "Complete Workspace, Inbox, AI Agent, starter Knowledge, and Chatbot steps in /setup.",
          expected: "Creates Inbox, Agent, KB source, and Chatbot cleanly and redirects to /dashboard.",
        },
        {
          id: "MT-06",
          feature: "User Profile Management",
          route: "/dashboard/profile",
          prereq: "Signed-in user",
          steps: "Change Full Name / password on /dashboard/profile, save, and reload page.",
          expected: "Changes persist across reloads and update actor display in header & logs.",
        },
      ],
    },
    {
      id: "p2-rbac",
      title: "Phase 2 — Users, RBAC, Custom Roles & Security",
      cases: [
        {
          id: "MT-07",
          feature: "Team Members & Role Enforcement",
          route: "/dashboard/users",
          prereq: "Signed in as OWNER or ADMIN",
          steps: "Create AGENT and MANAGER accounts; sign in as AGENT in Incognito and open Admin pages.",
          expected: "AGENT can handle chats/tickets but gets denied (403/hidden) on KB deletes, webhook secrets & refund approvals.",
        },
        {
          id: "MT-08",
          feature: "Custom Roles & Overrides",
          route: "/dashboard/roles",
          prereq: "Signed in as OWNER",
          steps: "Create custom role based on AGENT + refunds.approve + audit.view; assign to an Agent and test.",
          expected: "That Agent gains refund approval and audit log access while standard Agents remain denied.",
        },
        {
          id: "MT-09",
          feature: "Audit Logs & Redaction",
          route: "/dashboard/logs",
          prereq: "Owner/Admin or audit.view user",
          steps: "Open /dashboard/logs -> Audit Log; filter by category; save a Slack URL/API Key and inspect entries.",
          expected: "Tracks actions & RBAC denials; secrets/Slack webhook URLs are always redacted cleanly.",
        },
        {
          id: "MT-10",
          feature: "Edge CSRF & Frame Headers",
          route: "middleware.ts, next.config.ts",
          prereq: "Active assistdesk_session cookie",
          steps: "Send cross-origin POST to /api/tickets with Origin: https://evil.example + Cookie; check headers on /dashboard vs /widget/[id].",
          expected: "Cross-origin POST returns 403; /dashboard sends X-Frame-Options: DENY; /widget allows iframe embedding.",
        },
      ],
    },
    {
      id: "p3-ai",
      title: "Phase 3 — AI Agents, Prompts, Automations & Playground",
      cases: [
        {
          id: "MT-11",
          feature: "AI Agent CRUD & Model Chain",
          route: "/dashboard/ai-agents",
          prereq: "Admin/Owner",
          steps: "Create new agent with instructions, model, and temperature; search/filter; open /dashboard/ai-agents/[id].",
          expected: "Agent persists cleanly and opens configuration & playground workspace.",
        },
        {
          id: "MT-12",
          feature: "Playground Token Streaming",
          route: "/dashboard/ai-agents/[id]",
          prereq: "Valid Groq/Google/OpenRouter API key",
          steps: "Open Playground with KB enabled, ask a KB question, and watch response streaming.",
          expected: "Answer streams incrementally and prints 'First word' & 'Complete' ms latencies.",
        },
        {
          id: "MT-13",
          feature: "Prompt Templates & Variables",
          route: "/dashboard/prompts",
          prereq: "Admin/Manager",
          steps: "Create prompt containing {{customer_name}} & {{order_number}}; test search, validation, edit, and delete.",
          expected: "Variables preserved accurately; blank validation fails; edits and deletes persist.",
        },
        {
          id: "MT-14",
          feature: "Agent Automations & Intent Rules",
          route: "/dashboard/ai-agents/[id]",
          prereq: "Agent workspace open",
          steps: "Configure an automation / keyword intent rule, save, and trigger matching phrase in Playground.",
          expected: "Rule persists on reload and triggers mapped action/priority on match.",
        },
      ],
    },
    {
      id: "p4-kb",
      title: "Phase 4 — Knowledge Base, Files, Crawling & Bulk Actions",
      cases: [
        {
          id: "MT-15",
          feature: "Text Source & Chunk Inspection",
          route: "/dashboard/knowledge-base",
          prereq: "Admin/Manager",
          steps: "Paste text FAQ containing unique keyword WARRANTY-991; wait for INDEXED; open /dashboard/knowledge-base/[id].",
          expected: "Status transitions PENDING -> INDEXED with split text chunks visible on detail view.",
        },
        {
          id: "MT-16",
          feature: "File Upload (.pdf, .docx, .doc, .txt)",
          route: "/dashboard/knowledge-base",
          prereq: "Sample .pdf/.docx/.doc file",
          steps: "Upload a Microsoft Word .doc or .pdf file, watch progress bar, open source after INDEXED.",
          expected: "Progress bar completes and extracted readable text shows inside detail view.",
        },
        {
          id: "MT-17",
          feature: "URL Single/Crawl & SSRF Guard",
          route: "/dashboard/knowledge-base",
          prereq: "Admin user",
          steps: "Ingest https://example.com (single/crawl), then try adding http://127.0.0.1:3000/api/health.",
          expected: "Public URL indexes cleanly; loopback/private IP is blocked by SSRF guard.",
        },
        {
          id: "MT-18",
          feature: "Zustand Table State & Bulk Re-Index / Delete",
          route: "/dashboard/knowledge-base",
          prereq: "2+ throwaway sources + Agent account",
          steps: "Set search+sort -> open source -> go back via sidebar; bulk re-index & delete as Admin; test bulk bar as Agent.",
          expected: "Table filter/sort survives navigation; Admin bulk actions clean up chunks; Agent gets 403.",
        },
      ],
    },
    {
      id: "p5-widget",
      title: "Phase 5 — Chatbots, Website Widget, Streaming & Presence",
      cases: [
        {
          id: "MT-19",
          feature: "Chatbot Customization & Branding",
          route: "/dashboard/chatbots/[id], /widget/[widgetId]",
          prereq: "Admin user",
          steps: "Change colors, welcome message, starter questions, idle timeout (5-1440m), attachments toggle; open /widget/[id].",
          expected: "Widget renders updated branding, greeting, and starter chips immediately.",
        },
        {
          id: "MT-20",
          feature: "Allowed Domains Whitelist",
          route: "/dashboard/chatbots/[id]",
          prereq: "Local HTML page using public/assistdesk-widget.js",
          steps: "Restrict Allowed Domains to other.example and open widget on localhost; then add localhost and reload.",
          expected: "Unlisted host is blocked cleanly; whitelisted host loads Shadow DOM launcher and messages.",
        },
        {
          id: "MT-21",
          feature: "Widget Token Streaming & Feedback",
          route: "/widget/[widgetId]",
          prereq: "Indexed KB (WARRANTY-991 / Northwind FAQ)",
          steps: "Ask KB question in widget, observe streamed tokens, click thumbs up/down on reply.",
          expected: "Reply streams via NDJSON (start/delta/done), cites KB facts, and records MessageFeedback.",
        },
        {
          id: "MT-22",
          feature: "LLM Failure Fallback Mode",
          route: "/widget/[widgetId]",
          prereq: "Test agent with invalid/missing AI keys",
          steps: "Ask KB question when all LLM models fail or time out.",
          expected: "Graceful FALLBACK reply returned with extractive KB snippet instead of crash/500.",
        },
        {
          id: "MT-23",
          feature: "Live Visitor Presence & File/Emoji Reply",
          route: "/dashboard/chats + /widget/[widgetId]",
          prereq: "2 side-by-side windows",
          steps: "Keep widget open -> inspect 'Online now' dot in /dashboard/chats -> send text + emoji + PNG -> close widget & wait 35s.",
          expected: "Presence shows 'Online now' while widget open; visitor sees uploaded PNG & emoji live; goes offline ~30s after closing.",
        },
      ],
    },
    {
      id: "p6-voice",
      title: "Phase 6 — Live Voice Calls (Deepgram STT/TTS & Barge-In)",
      cases: [
        {
          id: "MT-24",
          feature: "Voice Call End-to-End & Barge-In",
          route: "/widget/[widgetId], /api/widget/[id]/voice",
          prereq: "DEEPGRAM_API_KEY configured + Chatbot Voice toggle ON + Mic",
          steps: "Verify mic button visibility toggle; start call; check /voice response has no master key; speak question & interrupt mid-reply; hang up.",
          expected: "Short-lived token used; live STT transcript & phrase-by-phrase audio (no raw Markdown); barge-in interrupts; saved as VOICE session + firstAudioMs.",
        },
        {
          id: "MT-25",
          feature: "Voice Start Rate Limiting",
          route: "/api/widget/[widgetId]/voice",
          prereq: "Voice enabled",
          steps: "Trigger rapid repeated voice session starts in under 1 minute.",
          expected: "Rate limiter returns 429 cleanly without leaking server keys.",
        },
      ],
    },
    {
      id: "p7-memory",
      title: "Phase 7 — Session Memory, Contacts & SEC-31 OTP Verification",
      cases: [
        {
          id: "MT-26",
          feature: "3-Layer Session Memory (>12 Turns)",
          route: "/widget/[widgetId], /dashboard/chats",
          prereq: "Active widget session",
          steps: "Mention specific detail in turn 1-2; exchange 14+ messages; ask AI to recall turn-1 detail.",
          expected: "AI recalls early context from rolling session summary + Contact memory beyond HISTORY_WINDOW=12.",
        },
        {
          id: "MT-27",
          feature: "Unified Contact Timeline",
          route: "/dashboard/contacts/[id]",
          prereq: "Sample workspace 'Ali Khan' or multi-channel customer",
          steps: "Open Ali Khan under /dashboard/contacts and inspect Sessions, Tickets, Leads, Appointments & Memory.",
          expected: "Single contact aggregates Web Widget, WhatsApp/Email sessions, Leads, Tickets, and persistent memory.",
        },
        {
          id: "MT-28",
          feature: "SEC-31 Email OTP Verification & Redaction",
          route: "/api/widget/[widgetId]/verify",
          prereq: "Unverified incognito widget session",
          steps: "Request private customer order/refund unverified -> complete 6-digit email OTP -> query own order vs another customer's order.",
          expected: "Unverified access blocked & identifiers redacted; OTP unlocks ONLY verified customer's records.",
        },
      ],
    },
    {
      id: "p8-tools",
      title: "Phase 8 — Agentic Tools, Confirmations, Appointments, Refunds & Invoices",
      cases: [
        {
          id: "MT-29",
          feature: "Built-In Tool Registry & Test Runner",
          route: "/dashboard/tools",
          prereq: "Admin user",
          steps: "Open /dashboard/tools, inspect all 11 built-ins, run Test Runner on check_availability or lookup_ticket_status.",
          expected: "Renders tool JSON schema & test output clearly without unintended DB writes on dry runs.",
        },
        {
          id: "MT-30",
          feature: "Custom HTTP Tool + Sample Store Order",
          route: "/dashboard/tools, /api/sample-store/orders/[number]",
          prereq: "Dev mode or ASSISTDESK_SAMPLE_STORE=true",
          steps: "Create GET HTTP tool -> http://localhost:3000/api/sample-store/orders/{{orderNumber}} + Header Authorization: Bearer demo-store-key; ask chat 'Where is #1042?'.",
          expected: "AI invokes tool, reads OUT_FOR_DELIVERY 2-slice toaster data, and logs call in /dashboard/logs (prod SSRF blocks private IP unless flagged).",
        },
        {
          id: "MT-31",
          feature: "Human Confirmation Gate (Yes / No)",
          route: "/widget/[widgetId], /dashboard/appointments",
          prereq: "Agent with book_appointment enabled",
          steps: "Ask to book appointment -> verify DB has NO row yet -> reply 'No' -> ask again -> reply 'Yes'.",
          expected: "Zero mutations before 'Yes'; 'No' cancels cleanly (30m TTL); 'Yes' books & inserts appointment row.",
        },
        {
          id: "MT-32",
          feature: "Appointment Conflict Detection",
          route: "/widget/[widgetId], /dashboard/appointments",
          prereq: "Booked slot from MT-31",
          steps: "Ask AI to book another appointment on exact overlapping slot.",
          expected: "check_availability / book_appointment rejects overlap cleanly and proposes free times.",
        },
        {
          id: "MT-33",
          feature: "Refund Workflow & Manager Decision",
          route: "/dashboard/refunds",
          prereq: "Verified chat + order #1003; AGENT & MANAGER logins",
          steps: "Request refund in chat + confirm 'Yes'; try duplicate refund; try approving as AGENT; approve with note as MANAGER/OWNER; decline a 2nd test refund.",
          expected: "Duplicates blocked; AGENT denied (403); MANAGER approval moves to Decided tab, notifies chat, audits, and triggers payout/store refund; decline emails visitor.",
        },
        {
          id: "MT-34",
          feature: "Signed Printable Invoices",
          route: "/invoice/[token]",
          prereq: "Verified chat + get_invoice tool",
          steps: "Request invoice for #1003; open /invoice/[token] signed out in Incognito; verify Print & X-Robots-Tag: noindex; tamper token.",
          expected: "Displays formatted invoice (marked sample, print button hidden on PDF, noindex header); tampered/expired link shows error.",
        },
        {
          id: "MT-35",
          feature: "Action Logs & LangGraph Trace",
          route: "/dashboard/logs",
          prereq: "Completed tool calls above",
          steps: "Open /dashboard/logs -> Action Logs; filter by tool or status; inspect run trace.",
          expected: "Shows model step trace, inputs, latencies, and tool execution statuses.",
        },
      ],
    },
    {
      id: "p9-tickets",
      title: "Phase 9 — Inboxes, Tickets, Block-List, Rules & Email CLI",
      cases: [
        {
          id: "MT-36",
          feature: "Inboxes, Canned Responses & Tags",
          route: "/dashboard/inboxes, /dashboard/canned-responses, /dashboard/tags",
          prereq: "Admin/Agent",
          steps: "Create Billing inbox (BIL) with auto-reply; create canned snippet & VIP tag.",
          expected: "New inbox prefix generates BIL-* tickets; snippet & tag available inside ticket composer.",
        },
        {
          id: "MT-37",
          feature: "Ticket Filters, Replies, Internal Notes & Bulk",
          route: "/dashboard/tickets, /dashboard/tickets/[id]",
          prereq: "Logged-in teammate",
          steps: "Create manual ticket, filter/search, send public reply via canned snippet + Internal Note + Tag, bulk change status.",
          expected: "Filters match accurately; Internal Note stays hidden from requester; bulk actions update list cleanly.",
        },
        {
          id: "MT-38",
          feature: "Email CLI Test & Threading Simulator",
          route: "scripts/demo/email.mjs",
          prereq: "Local server running",
          steps: "Run 'npm run email:test', then 'npm run email:receive -- --from buyer@example.com --subject \"Broken charger\" --text \"Help\"', then rerun with '--reply <NUM>'.",
          expected: "email:test checks SMTP; email:receive creates EMAIL ticket (+ auto-reply); --reply threads onto existing ticket.",
        },
        {
          id: "MT-39",
          feature: "Block-List & Priority/Escalate Rules",
          route: "/dashboard/inboxes, /dashboard/tickets",
          prereq: "Block-list & workflow rules enabled",
          steps: "Block spammer@blocked.test and simulate inbound email from them; send urgent angry email from normal customer.",
          expected: "Blocked address gets dropped without auto/AI reply; angry email escalates priority & triggers alert.",
        },
      ],
    },
    {
      id: "p10-integrations",
      title: "Phase 10 — Channels (IMAP, Slack, WhatsApp) & Connectors",
      cases: [
        {
          id: "MT-40",
          feature: "Gmail / IMAP Mailbox Sync & Dedupe",
          route: "/dashboard/integrations",
          prereq: "Test IMAP/Gmail App Password",
          steps: "Connect IMAP inbox & trigger poll twice with an unread message.",
          expected: "Creates ticket once; Message-ID deduplicates 2nd poll; password encrypted at rest.",
        },
        {
          id: "MT-41",
          feature: "Slack & WhatsApp HMAC Signature Verification",
          route: "/api/integrations/slack/events, /api/integrations/whatsapp/webhook",
          prereq: "Configured signing secrets",
          steps: "Test WhatsApp hub.verify_token challenge; send forged vs valid X-Hub-Signature-256 & X-Slack-Signature (and stale timestamp).",
          expected: "Valid verify returns challenge; forged/replayed requests return 401/403; valid signed events create/reply to sessions.",
        },
        {
          id: "MT-42",
          feature: "HubSpot & Shopify Connectors",
          route: "/dashboard/connectors",
          prereq: "Admin user",
          steps: "Try non-myshopify domain; connect mock/test Shopify & HubSpot; trigger order lookup, lead sync & simulate temporary failure.",
          expected: "Bad Shopify hostname rejected; valid connector syncs cleanly; failed sync queues retry without erasing creds.",
        },
      ],
    },
    {
      id: "p11-leads",
      title: "Phase 11 — Lead Capture, Scoring & Signed Webhooks",
      cases: [
        {
          id: "MT-43",
          feature: "Pre-Chat Lead Form & Skip Streaming",
          route: "/dashboard/leads/settings, /widget/[widgetId]",
          prereq: "Lead form enabled",
          steps: "Click Skip on lead form and send message; in 2nd session, fill and submit lead form.",
          expected: "Skipping allows immediate streamed chat; submitting creates FORM Lead on /dashboard/leads.",
        },
        {
          id: "MT-44",
          feature: "Intent Auto-Capture & Deduplication",
          route: "/widget/[widgetId], /dashboard/leads",
          prereq: "Lead capture active",
          steps: "Send 'Quote for 50 seats next week' then follow up with 'Include onboarding in quote' in same session.",
          expected: "Creates scored AUTO Lead once and updates the open Lead on follow-up instead of duplicating.",
        },
        {
          id: "MT-45",
          feature: "Lead Pipeline, Notes & CSV Export",
          route: "/dashboard/leads, /dashboard/leads/[id]",
          prereq: "Existing leads",
          steps: "Filter leads, click Export CSV, open detail page, change NEW -> QUALIFIED & add note.",
          expected: "CSV downloads cleanly; status change records STATUS_CHANGED timeline event.",
        },
        {
          id: "MT-46",
          feature: "Signed Outgoing Webhooks & Secret Isolation",
          route: "/dashboard/leads/settings",
          prereq: "Webhook receiver URL + Admin & Agent users",
          steps: "Save webhook + copy secret as Admin; check visibility as Agent; trigger lead & verify X-AssistDesk-Signature HMAC; test 500 failure retry.",
          expected: "Secret hidden from Agent; HMAC-SHA256 matches raw body; 500 failure schedules retries (30s/120s/600s).",
        },
      ],
    },
    {
      id: "p12-escalations",
      title: "Phase 12 — Escalations, Routing, SLA Watchdog & Hand-Back",
      cases: [
        {
          id: "MT-47",
          feature: "Human Request & Urdu/English Sentiment Escalations",
          route: "/widget/[widgetId], /dashboard/escalations",
          prereq: "Escalations enabled",
          steps: "Test: (1) 'Talk to a human', (2) angry Urdu/Roman Urdu ('bohat gussa aa raha hai'), (3) unrecovered tool error.",
          expected: "Each opens PENDING escalation with AI handover brief in /dashboard/escalations.",
        },
        {
          id: "MT-48",
          feature: "Queue, Round-Robin Routing & Slack Test Alert",
          route: "/dashboard/escalations/settings",
          prereq: "2+ teammates, Slack incoming webhook URL",
          steps: "Save Slack webhook + click Test Alert; inspect Audit Log for redaction; enable Round-Robin & trigger 2 escalations; repeat with 0 agents online.",
          expected: "Test alert delivers & URL is redacted in Audit Log; Round-Robin rotates online teammates only; 0 online falls back to QUEUE.",
        },
        {
          id: "MT-49",
          feature: "Accept Lock, Keep-With-Team, Hand-Back & CSV",
          route: "/dashboard/escalations",
          prereq: "Pending escalation + 2 logged-in windows",
          steps: "Click Accept almost simultaneously in 2 windows; reply as agent; test Hand back to AI & Resolve; Export CSV.",
          expected: "FOR UPDATE lock lets only 1 agent claim; hand-back resumes AI; Resolve & CSV export work accurately.",
        },
        {
          id: "MT-50",
          feature: "SLA Breach Watchdog Alerts",
          route: "/api/cron/escalation-sla",
          prereq: "1-min SLA & pending escalation past slaDueAt",
          steps: "Let escalation pass slaDueAt and wait 60s (or POST /api/cron/escalation-sla with CRON_SECRET).",
          expected: "Flags SLA overdue breach and dispatches alert by Email & Slack once.",
        },
      ],
    },
    {
      id: "p13-analytics",
      title: "Phase 13 — Analytics, Reports & Improvement Areas",
      cases: [
        {
          id: "MT-51",
          feature: "KPIs, Streaming First-Word & Voice Latency",
          route: "/dashboard/analytics",
          prereq: "Streamed chats & voice runs completed",
          steps: "Open /dashboard/analytics; inspect median/p95 first-word ms & voice firstAudioMs; switch channel & date filters.",
          expected: "Cards & charts recalculate dynamically across filters with accurate latency metrics.",
        },
        {
          id: "MT-52",
          feature: "Knowledge Gaps & CSV Reports",
          route: "/dashboard/analytics/improve, /dashboard/reports",
          prereq: "Negative feedback or unanswered prompt",
          steps: "Inspect /dashboard/analytics/improve and download CSV from /dashboard/reports.",
          expected: "Highlights low-confidence topics for KB improvement; report CSV exports cleanly.",
        },
      ],
    },
    {
      id: "p14-billing",
      title: "Phase 14 — Subscription Billing, Plan Limits & Stripe Test Mode",
      cases: [
        {
          id: "MT-53",
          feature: "Plan Quotas & Limit Blocks",
          route: "/dashboard/billing",
          prereq: "FREE plan workspace (1 agent, 1 chatbot, 100 AI replies)",
          steps: "Inspect usage bars & monthly/yearly toggle; try creating 2nd AI Agent or 2nd Chatbot on FREE plan.",
          expected: "Enforces tier quota with clear upgrade notice instead of silently creating excess resources.",
        },
        {
          id: "MT-54",
          feature: "Upgrade, Downgrade Blocker & Signed Webhook",
          route: "/dashboard/billing, /api/billing/webhook",
          prereq: "test billing mode or Stripe Test keys",
          steps: "Upgrade FREE -> GROWTH, add 2 Agents, try downgrading back to FREE; POST forged payload to /api/billing/webhook.",
          expected: "Upgrade raises quota & adds invoice record; downgrade blocked while >1 agent exists; forged Stripe webhook rejected (400/401).",
        },
      ],
    },
    {
      id: "p15-v1-cron",
      title: "Phase 15 — Public REST API (/api/v1), Settings & Cron Maintenance",
      cases: [
        {
          id: "MT-55",
          feature: "Scoped API Key Creation & Revocation",
          route: "/dashboard/api-keys",
          prereq: "Owner/Admin",
          steps: "Create key with tickets:read only -> copy secret -> GET /api/v1/tickets -> POST /api/v1/leads -> revoke key -> repeat GET.",
          expected: "Plaintext secret shown once; GET=200, POST leads=403 (scope missing); after revoke GET=401.",
        },
        {
          id: "MT-56",
          feature: "OpenAPI Schema & v1 Endpoints",
          route: "/api/v1/openapi.json, /api/v1/*",
          prereq: "Full-scope API key",
          steps: "Fetch /api/v1/openapi.json and query tickets, leads, contacts, chats, knowledge & analytics.",
          expected: "Spec aligns cleanly with endpoints and enforces strict tenant isolation.",
        },
        {
          id: "MT-57",
          feature: "Workspace Settings & Signature",
          route: "/dashboard/settings",
          prereq: "Owner/Admin",
          steps: "Update Workspace Name, Support Email & Support Signature; save and reload.",
          expected: "Settings persist and signature applies to outgoing email communications.",
        },
        {
          id: "MT-58",
          feature: "DB-Leased Cron Maintenance Sweep",
          route: "/api/cron/maintenance",
          prereq: "CRON_SECRET from .env",
          steps: "POST /api/cron/maintenance without token, then with Authorization: Bearer <CRON_SECRET>.",
          expected: "Unauthorized call returns 401; authorized call acquires lease & returns JSON sweep summary (idle sessions, confirmations, webhooks, HubSpot, reminders, ticket inactivity).",
        },
      ],
    },
    {
      id: "p16-auto",
      title: "Phase 16 — Automated Safety-Net Suites After Manual QA",
      cases: [
        {
          id: "MT-59",
          feature: "Vitest Unit Suite",
          route: "tests/unit/*.test.ts",
          prereq: "Node dependencies installed",
          steps: "Run: npm test",
          expected: "All 39 unit test suites pass with zero failures.",
        },
        {
          id: "MT-60",
          feature: "Postgres Integration Suite",
          route: "tests/integration/*.int.ts",
          prereq: "assistdesk_test DB created + . ./scripts/tests-env.ps1",
          steps: "Run: npm run test:integration",
          expected: "All 29 integration suites pass against test database.",
        },
        {
          id: "MT-61",
          feature: "Playwright Browser UI Suite",
          route: "tests/ui/*.spec.ts",
          prereq: "Test env configured",
          steps: "Run: npm run test:ui",
          expected: "All 21 browser specs pass end-to-end.",
        },
        {
          id: "MT-62",
          feature: "HTTP E2E, ESLint & Production Build",
          route: "scripts/e2e/e2e-all.mjs, package.json",
          prereq: "Running app + clean build",
          steps: "Run: node scripts/e2e/e2e-all.mjs ; npm run lint ; npm run build",
          expected: "Zero lint/type/build errors and HTTP E2E assertions pass.",
        },
      ],
    },
  ],
};

