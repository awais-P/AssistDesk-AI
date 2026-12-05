# AssistDesk AI — Programming & System Concepts Glossary

Plain-English guide to the programming, security, database, networking, and AI concepts used across **AssistDesk AI**, mapped to the exact files where each one is implemented.

---

## 1. Security & Authentication

| Concept | Plain-English Meaning | How AssistDesk Implements It |
|---|---|---|
| **CSRF (Cross-Site Request Forgery)** | Tricking a logged-in user's browser into sending an unwanted request (using their stored cookies) from another malicious site. | `SameSite=Lax` session cookies + [`middleware.ts`](../middleware.ts) refusing state-changing `/api/*` requests when the browser's `Origin` host does not match the app host. |
| **SSRF (Server-Side Request Forgery)** | Tricking a backend server into making HTTP requests to private/internal destinations (like `localhost` or cloud metadata IPs). | [`src/lib/safe-fetch.ts`](../src/lib/safe-fetch.ts) (`assertPublicUrl()` & `pinnedRequest()`) resolves DNS, blocks private/loopback IP ranges, and disables redirects for webhooks, HTTP tools, and URL crawlers. |
| **Hashing vs. Encryption** | **Hashing** (`bcrypt`, `SHA-256`) is one-way—used when you only verify a value later. **Encryption** (`AES-256-GCM`) is two-way—used when you must decrypt a secret later. | [`src/lib/auth.ts`](../src/lib/auth.ts) hashes passwords (`bcrypt`, 12 rounds) and stores SHA-256 hashes of session tokens/API keys. [`src/lib/secrets.ts`](../src/lib/secrets.ts) encrypts LLM/Slack/WhatsApp/Stripe/webhook keys with `AES-256-GCM`. |
| **HMAC Signature** | A cryptographic seal proving an incoming webhook payload wasn't forged or modified in transit. | [`src/lib/webhooks.ts`](../src/lib/webhooks.ts) signs outbound payloads as `X-AssistDesk-Signature: t=<ts>,v1=<hmac-sha256>`. Inbound Slack/WhatsApp/Stripe webhooks verify signatures similarly. |
| **HttpOnly Cookie** | A cookie stored by the browser that client-side JavaScript (`document.cookie`) cannot read or steal. | `assistdesk_session` is set `HttpOnly` on login so XSS scripts cannot exfiltrate session credentials. |
| **RBAC & Audit Logging** | Checking whether a user's role permits an action and recording every sensitive/denied attempt. | [`src/lib/access.ts`](../src/lib/access.ts) (`requirePermission()`) and `assistdeskOnRoleDenied` log `access.denied` rows to `AuditLog`. |
| **CSP & `X-Frame-Options`** | HTTP response headers controlling whether another website is allowed to embed your page in an `<iframe>`. | [`next.config.ts`](../next.config.ts) blocks framing (`DENY`, `frame-ancestors 'none'`) on dashboard pages while allowing `/widget/*` so customer sites can embed the chat widget (validated by `Referer` in [`app/widget/[widgetId]/page.tsx`](../app/widget/%5BwidgetId%5D/page.tsx)). |
| **OTP & PII Redaction** | Verifying identity via a 6-digit email code before linking historical customer data; stripping sensitive IDs when unverified. | [`src/lib/widget-session.ts`](../src/lib/widget-session.ts) triggers an email OTP challenge if an unverified visitor types an existing customer's email; [`src/lib/session-memory.ts`](../src/lib/session-memory.ts) runs `redactIdentifiers()`. |

---

## 2. Web, APIs & Real-Time Communication

- **REST API & Route Handlers (`app/api/**/route.ts`)**: File-system HTTP endpoints (`GET`, `POST`, `PATCH`, `DELETE`). Public integrations use `/api/v1/*` ([`src/lib/public-api.ts`](../src/lib/public-api.ts)).
- **Edge Runtime vs. Node.js Runtime**: Lightweight pre-route checks (`middleware.ts`) run in Edge; full Prisma, IMAP, PDF, and AI execution runs in Node.js (`instrumentation.ts`).
- **SSE (Server-Sent Events)**: Long-lived HTTP `text/event-stream` responses pushing live events (`createEventStream()` in [`src/lib/realtime.ts`](../src/lib/realtime.ts)) and word-by-word AI tokens ([`src/lib/llm-stream.ts`](../src/lib/llm-stream.ts)).
- **WebSockets**: Full-duplex persistent sockets used directly between browser and Deepgram for live voice calls ([`src/lib/voice.ts`](../src/lib/voice.ts)).
- **Webhooks**: Event-driven HTTP pushes between servers—inbound from Slack/WhatsApp/Stripe/Email and outbound to customer CRMs with backoff retries (`30s`, `2m`, `10m`).
- **Rate Limiting**: `RateLimitBucket` counters in PostgreSQL ([`src/lib/rate-limit.ts`](../src/lib/rate-limit.ts)) protecting IP, widget, session, channel, and API-key traffic.
- **Shadow DOM & `<iframe>`**: [`public/assistdesk-widget.js`](../public/assistdesk-widget.js) isolates the floating launcher CSS via Shadow DOM and isolates widget JS/tokens inside a cross-origin `<iframe>`.
- **Next.js `after()`**: Schedules non-critical work (indexing, webhooks, alerts) right after the HTTP response is sent.

---

## 3. Databases, Concurrency & Background Jobs

- **ORM (`Prisma 7`) & Migrations**: Typed database client generated from [`prisma/schema.prisma`](../prisma/schema.prisma) (`45` models, `26` enums) using `@prisma/adapter-pg`.
- **Transactions (`prisma.$transaction`)**: Atomic all-or-nothing database writes (e.g., saving messages + counters or replacing `KnowledgeChunk` rows).
- **Row Locking (`SELECT ... FOR UPDATE`)**: Serializes concurrent escalation triggers on the same session/ticket inside [`src/lib/escalation.ts`](../src/lib/escalation.ts) so duplicates are never created.
- **PostgreSQL `LISTEN` / `NOTIFY`**: Multi-instance real-time event pub/sub without Redis ([`src/lib/realtime.ts`](../src/lib/realtime.ts)).
- **Distributed DB Lease**: `consumeRateLimit("jobs:background", ...)` in [`src/lib/background-jobs.ts`](../src/lib/background-jobs.ts) ensures only one app instance runs each 5-minute maintenance sweep.
- **IMAP vs. SMTP**: `ImapFlow` polls incoming mail via UID cursors ([`src/lib/email-mailbox.ts`](../src/lib/email-mailbox.ts)); `Nodemailer` / Brevo sends outgoing mail ([`src/lib/mailer.ts`](../src/lib/mailer.ts)).

---

## 4. AI, RAG & Agentic Engineering

- **LLM, Tokens & Temperature**: Language models process ~4-character tokens; low temperature (`0.2–0.3`) keeps support replies grounded and factual ([`src/lib/llm-runtime.ts`](../src/lib/llm-runtime.ts)).
- **Embeddings & Vector Search**: Numeric meaning-vectors stored in Pinecone ([`src/lib/vector-store.ts`](../src/lib/vector-store.ts)) or PostgreSQL for semantic search.
- **RAG & Chunking**: Splits documents by headings ([`src/lib/knowledge-chunking.ts`](../src/lib/knowledge-chunking.ts)) and injects only passages meeting `confidenceThreshold` into `<knowledge>` ([`src/lib/knowledge-runtime.ts`](../src/lib/knowledge-runtime.ts)).
- **LangGraph (`StateGraph`) & Tool Calling**: Controlled `agent` ↔ `tools` reasoning loop ([`src/lib/agent-engine/graph.ts`](../src/lib/agent-engine/graph.ts)) with server-enforced customer confirmation for write actions ([`src/lib/tools/registry.ts`](../src/lib/tools/registry.ts)).
- **Model Failover & Moderation Guard**: Managed provider chain (`Groq -> Google -> OpenRouter`) plus `guardedTokenSink()` buffering the first `24` chars to intercept safety-classifier labels during streaming.
- **STT, TTS & VAD**: Deepgram speech-to-text (`nova-3`), voice activity detection (`300ms`/`1000ms`), and streaming text-to-speech (`aura-2-thalia-en` at `24kHz`).
