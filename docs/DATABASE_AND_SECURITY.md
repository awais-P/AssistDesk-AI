# AssistDesk AI — Database Schema & Security Architecture

---

## 1. PostgreSQL & Prisma Data Model (`prisma/schema.prisma`)

AssistDesk AI uses **PostgreSQL 16** via **Prisma 7** (`@prisma/adapter-pg` + `pg`) with **45 models** and **26 enums**:

### Models by Functional Domain

| Domain | Models |
|---|---|
| **Tenancy, Auth & RBAC** | `Workspace`, `WorkspaceSetting`, `User`, `Session`, `CustomRole`, `ApiKey`, `AuditLog`, `RateLimitBucket` |
| **Agents, Chatbots & Inboxes** | `AIAgent`, `AgentAutomation`, `Chatbot`, `Inbox`, `PromptTemplate`, `CannedResponse` |
| **Knowledge & RAG (M10)** | `KnowledgeSource`, `KnowledgeChunk` |
| **Conversations & Memory (M5)** | `Contact`, `ChatSession`, `ChatMessage`, `SessionEvent`, `MessageFeedback`, `Notification` |
| **Agentic Engine & Tools (M2)** | `AgentTool`, `AgentToolBinding`, `AgentRun`, `ToolExecution`, `Appointment` |
| **Tickets, Escalations & Leads (M1/M8/M9)** | `Ticket`, `TicketMessage`, `Tag`, `TicketTag`, `Escalation`, `Lead`, `LeadEvent` |
| **Integrations, Webhooks, Billing & Analytics (M3/M4/M11)** | `Integration`, `Connector`, `WebhookEndpoint`, `WebhookDelivery`, `Subscription`, `Invoice`, `BillingEvent`, `AiInteraction`, `AutomationLog`, `RefundRequest`, `OrderInvoice` |

### Key Database Patterns

- **Concurrency-Safe Escalation Locking (`src/lib/escalation.ts`)**:
  `openEscalation()` executes `SELECT ... FROM "ChatSession" / "Ticket" ... FOR UPDATE` inside `prisma.$transaction()` so concurrent triggers never open two escalations for the same conversation or ticket.
- **Distributed Job Lease (`src/lib/background-jobs.ts`)**:
  `runBackgroundJobsOnce()` calls `consumeRateLimit("jobs:background", { limit: 1, windowSeconds: 240 })` backed by `RateLimitBucket` so multi-instance deployments coordinate 5-minute sweeps without Redis.
- **Redis-Free Real-Time Pub/Sub (`src/lib/realtime.ts`)**:
  `publishConversationEvent()` emits to the in-process `EventEmitter` AND sends `SELECT pg_notify('assistdesk_realtime', payload)` so all app instances listening via `pg.Client` (`LISTEN assistdesk_realtime`) wake SSE streams immediately.
- **Atomic Chunk Replacement (`src/lib/knowledge-indexing.ts`)**:
  Re-indexing deletes old `KnowledgeChunk` rows and inserts new ones inside `prisma.$transaction()` so live queries never observe an empty source mid-sync.

---

## 2. Security & Privacy Controls

### Authentication & Password Storage (`src/lib/auth.ts`)
- Passwords hashed with `bcryptjs` (`12` rounds); legacy unsalted SHA-256 hashes verify once and are upgraded on login.
- Session tokens are generated with `randomBytes` and stored **only as SHA-256 hashes** (`hashSessionToken()`) in `Session` (7-day TTL).
- Email verification (`24h` token) and password reset (`1h` token) protect user accounts.

### Edge CSRF Defense (`middleware.ts`)
- Runs on `/api/:path*`.
- Rejects `POST`, `PUT`, `PATCH`, `DELETE` requests carrying the `assistdesk_session` cookie if the browser's `Origin` host does not match the request host or `NEXT_PUBLIC_APP_URL` (`403 Cross-site request refused`).

### RBAC, Custom Roles & Audit Trail (`src/lib/access.ts`, `src/lib/rbac.ts`, `src/lib/audit.ts`)
- Built-in roles (`OWNER`, `ADMIN`, `MANAGER`, `AGENT`, `VIEWER`) plus workspace-defined `CustomRole` permissions (`can(user, permissionKey)`).
- `requirePermission()` and the global `assistdeskOnRoleDenied` hook automatically log every refused access check (`action: "access.denied"`, `outcome: "DENIED"`) to `AuditLog`.

### Secret Encryption at Rest (`src/lib/secrets.ts`)
- `encryptSecret()` / `decryptSecret()` use **AES-256-GCM** keyed by `ASSISTDESK_ENCRYPTION_KEY`.
- Protects custom AI provider API keys (`AIAgent.apiKey`, omitted from default Prisma selects), integration credentials (Slack/WhatsApp/IMAP), SMTP passwords, HubSpot/Shopify connector tokens, and webhook signing secrets.

### SSRF Protection (`src/lib/safe-fetch.ts`)
- `assertPublicUrl()` and `pinnedRequest()` resolve DNS and block loopback, link-local, and private RFC1918 IP ranges before making outbound HTTP requests for webhooks (`src/lib/webhooks.ts`), custom HTTP tools (`src/lib/tools/http-tool.ts`), and URL crawling (`src/lib/web-crawler.ts`). Redirects are disabled (`redirect: "error"` / manual block).

### Widget Origin & Cross-Channel Identity Protection (`M5`, `M6`, `SEC-31`)
- **Widget Tokens (`widget-token.ts`)**: Issued when the widget iframe loads; checked on every `/api/widget/[widgetId]/*` call against `Chatbot.allowedDomains`.
- **OTP Challenge (`guardWidgetIdentityLinking`)**: If an unverified widget visitor types an email matching an existing `Contact`, the server does **not** attach the session to that `Contact` until a 6-digit email OTP is verified (`/api/widget/[widgetId]/verify`).
- **Identifier Redaction (`redactIdentifiers`)**: Even when `Contact.memory` is loaded, unverified sessions have emails, phone numbers, and ticket/order numbers stripped in code before reaching the LLM prompt.

### Prompt Injection & Output Guards
- Prompt blocks (`<knowledge>`, `<customer_memory>`, `<conversation_summary>`, `<customer_message>`) are wrapped and explicitly marked as untrusted data in `buildPrompt()`.
- `guardedTokenSink()` (`src/lib/llm-stream.ts`) buffers the first `24` characters during streaming to detect and withdraw moderation classifier output (`safe`/`unsafe` labels from free auto-routers) via `onReset()`.
