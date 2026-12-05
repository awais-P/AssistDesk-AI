# AssistDesk AI — API & Webhooks Reference

All API routes live under `app/api/` using Next.js 15 App Router route handlers. Authentication falls into five distinct zones: **Dashboard Session Cookie**, **Widget Token**, **Provider Webhooks**, **Public API Key (`/api/v1`)**, and **Cron Secret**.

---

## 1. Authentication & Onboarding (`/api/auth/*`)

| Route | Purpose |
|---|---|
| `POST /api/auth/signup` | Creates Workspace, owner User (`bcrypt` 12 rounds), and email verification token |
| `POST /api/auth/login` | Validates email + password, rehashes legacy SHA-256 if needed, sets `assistdesk_session` `HttpOnly` cookie |
| `POST /api/auth/logout` | Deletes active `Session` row and clears cookie |
| `GET /api/auth/verify` | Verifies email verification token (`emailVerificationToken`) |
| `POST /api/auth/resend-verification` | Re-issues 24-hour verification link |
| `POST /api/auth/forgot-password` | Issues 1-hour `passwordResetToken` |
| `POST /api/auth/reset-password` | Validates password rules (`>= 8` chars, letter + digit) and updates hash |

---

## 2. Website Widget & Voice API (`/api/widget/[widgetId]/*`)

Protected by `authorizeWidgetRequest()` (`src/lib/chatbot-widget.ts`): requires a signed widget token (`x-widget-token` header or `?token=` query param) matching `widgetId` and checks the host against `Chatbot.allowedDomains`.

| Route | Purpose |
|---|---|
| `GET /api/widget/[widgetId]` | Returns public chatbot config, theme, welcome message, and online operator indicator |
| `GET /api/widget/[widgetId]/messages` | Polls session state, messages, pending confirmation, lead prompt, and runs `runFallbackIfDue()` |
| `POST /api/widget/[widgetId]/messages` | Enforces 3-tier rate limits, saves `USER` message, guards identity linking (OTP), evaluates lead capture, and streams (`Accept: text/event-stream`) or returns AI/handoff reply |
| `GET /api/widget/[widgetId]/stream` | SSE endpoint (`createEventStream`, 55s max) emitting `message` and `session` events via `subscribeToSession()` |
| `POST /api/widget/[widgetId]/session` | Starts, fetches, or closes a widget session |
| `POST /api/widget/[widgetId]/verify` | Verifies 6-digit SEC-31 OTP code to unlock cross-channel `Contact` memory |
| `POST /api/widget/[widgetId]/lead` | Submits or skips the widget lead capture form and triggers AI reply |
| `POST /api/widget/[widgetId]/feedback` | Records `MessageFeedback` (`+1` / `-1`) on an AI reply |
| `POST /api/widget/[widgetId]/attachments` | Uploads widget chat attachments (`storage/uploads` or Cloudinary) |
| `POST /api/widget/[widgetId]/voice` | Mints a 60s Deepgram token + STT/TTS WebSocket URLs (`mintVoiceToken()`) |

---

## 3. Channel Webhooks & Inbound Integrations (`/api/integrations/*`)

| Route | Verification | Pipeline |
|---|---|---|
| `POST /api/integrations/email/inbound` | Integration webhook secret | Calls `ingestIncomingEmail()` -> `processIncomingTicket()` or `processTicketFollowUp()` |
| `POST /api/integrations/slack/events/[integrationId]` | `X-Slack-Signature` HMAC + timestamp check | Handles URL verification, ignores bots, calls `handleChannelInbound()` (`channel: "SLACK"`) |
| `GET/POST /api/integrations/whatsapp/webhook/[integrationId]` | Verify token (`GET`) & `X-Hub-Signature-256` (`POST`) | Extracts text messages, skips receipts, calls `handleChannelInbound()` (`channel: "WHATSAPP"`) |

---

## 4. Dashboard & Workspace APIs (Session Cookie + CSRF Middleware)

All routes below authenticate the `assistdesk_session` cookie and enforce RBAC/permissions via `requirePermission()` (`src/lib/access.ts`). State-changing requests with a cookie are checked by `middleware.ts` against `Origin`.

| Domain | Endpoints |
|---|---|
| **AI Agents & Prompts** | `/api/ai-agents`, `/api/ai-agents/[id]`, `/api/ai-agents/[id]/automations`, `/api/ai-agents/[id]/tools`, `/api/ai-agents/[id]/playground`, `/api/prompts`, `/api/prompts/[id]` |
| **Chatbots & Chats** | `/api/chatbots`, `/api/chatbots/[id]`, `/api/chat-sessions`, `/api/chat-sessions/events` (workspace SSE), `/api/chat-sessions/[id]`, `/api/chat-sessions/[id]/{context,messages,summary,transcript}`, `/api/chat-attachments` |
| **Knowledge Base** | `/api/knowledge-sources`, `/api/knowledge-sources/[id]`, `/api/knowledge-sources/bulk`, `/api/knowledge-sources/reindex`, `/api/knowledge-sources/search`, `/api/knowledge-sources/test-url` |
| **Tickets & Inboxes** | `/api/tickets`, `/api/tickets/bulk`, `/api/tickets/[id]`, `/api/tickets/[id]/{draft,messages}`, `/api/inboxes`, `/api/inboxes/[id]`, `/api/canned-responses`, `/api/tags` |
| **Escalations & Leads** | `/api/escalations`, `/api/escalations/[id]`, `/api/escalations/settings`, `/api/escalations/alerts`, `/api/escalations/alerts/test`, `/api/leads`, `/api/leads/[id]`, `/api/leads/[id]/{notes,resend}`, `/api/leads/export`, `/api/leads/settings` |
| **Tools, Logs & Ops** | `/api/tools`, `/api/tools/[id]`, `/api/tools/[id]/test`, `/api/action-logs`, `/api/action-logs/runs/[id]`, `/api/appointments`, `/api/appointments/{settings,slots,[id]}`, `/api/refund-requests`, `/api/refund-requests/{settings,[id]}` |
| **Analytics & Reports** | `/api/analytics`, `/api/analytics/{live,reports,improvements,export,interactions/review}` |
| **Billing & Stripe** | `/api/billing`, `/api/billing/[action]`, `/api/billing/invoices/[id]`, `/api/billing/webhook` (Stripe signature) |
| **Admin, Connectors & Security** | `/api/users`, `/api/roles`, `/api/api-keys`, `/api/audit-logs`, `/api/settings`, `/api/profile`, `/api/connectors`, `/api/connectors/[provider]`, `/api/integrations`, `/api/webhooks`, `/api/webhooks/[id]/{deliveries,rotate,test}`, `/api/webhooks/deliveries/[id]/retry`, `/api/notifications`, `/api/presence` |

---

## 5. Public REST API (`/api/v1/*`)

Wrapped with `apiRoute(scope, handler)` (`src/lib/public-api.ts`). Authenticate with `Authorization: Bearer <api_key>`. Keys are hashed with SHA-256, rate-limited per key, scoped to the key's workspace, and all mutations are recorded in `AuditLog`.

| Endpoint | Method(s) | Scope / Purpose |
|---|---|---|
| `/api/v1` | `GET` | Describe key scopes & workspace (`describeKey`) |
| `/api/v1/openapi.json` | `GET` | OpenAPI JSON specification (`src/lib/public-api-spec.ts`) |
| `/api/v1/tickets` & `/api/v1/tickets/[id]` | `GET`, `POST`, `PATCH` | List/get/create/update tickets (internal `[[INTERNAL_NOTE]]` messages are filtered out; `POST` runs `processIncomingTicket`) |
| `/api/v1/contacts` | `GET`, `POST` | List or upsert workspace contacts (`resolveContact`) |
| `/api/v1/leads` | `GET`, `POST` | List or capture leads (`captureLead(..., source: "API")`) |
| `/api/v1/conversations` & `/api/v1/conversations/[id]` | `GET` | List sessions (filterable by `status`, `channel`) and inspect transcripts |
| `/api/v1/escalations` | `GET` | List escalations (`PENDING`, `ACCEPTED`, `RESOLVED`, `all`) |
| `/api/v1/knowledge` & `/api/v1/knowledge/[id]` | `GET`, `POST`, `PATCH`, `DELETE` | Manage `TEXT` / `URL` knowledge sources (enforces plan limits & SSRF URL checks; triggers async indexing) |
| `/api/v1/webhooks` & `/api/v1/webhooks/[id]` | `GET`, `POST`, `PATCH`, `DELETE` | Manage outbound lead webhook endpoints |

---

## 6. Outgoing Signed Webhooks (`src/lib/webhooks.ts`)

- **Subscribed Events**: `lead.created`, `lead.updated`, `lead.status_changed`, `lead.deleted`, plus `webhook.test`.
- **Headers Sent**:
  - `Content-Type: application/json`
  - `User-Agent: AssistDesk-Webhooks/1.0`
  - `X-AssistDesk-Event`: event name
  - `X-AssistDesk-Delivery`: stable `WebhookDelivery.id` for receiver idempotency
  - `X-AssistDesk-Signature`: `t=<unix_seconds>,v1=<hex_hmac_sha256_of_"t.body">`
- **Retry Schedule**: Up to `4` attempts total (`RETRY_DELAYS_SECONDS = [30, 120, 600]` — 30s, 2m, 10m).
- **SSRF Guard**: `validateWebhookUrl()` and `pinnedRequest()` require HTTPS in production, block private/loopback IPs, and disable HTTP redirects.

---

## 7. Cron & Operational Endpoints

- `GET /api/health` — Database connectivity & service healthcheck (`{"ok":true}`).
- `GET /api/cron/sessions`, `GET /api/cron/knowledge`, `GET /api/cron/webhooks` — Serverless cron triggers (`vercel.json`) guarded by `Authorization: Bearer <CRON_SECRET>`.
- `POST/DELETE /api/admin/sample-workspace` — Creates or deletes the `"Northwind Gadgets (sample)"` workspace; requires `CRON_SECRET`.

---

## 8. Request & Response Payload Examples

### 8.1 Login (`POST /api/auth/login`)

**Passed:**
```json
{ "email": "sara@northwind.test", "password": "StrongPassword123" }
```

**Received (`200 OK` + `Set-Cookie: assistdesk_session=<token>; HttpOnly; SameSite=Lax`):**
```json
{ "success": true, "redirectTo": "/dashboard" }
```
*(Returns `403` with `{ "error": "...", "unverified": true, "email": "..." }` if email verification is incomplete.)*

---

### 8.2 Widget Chat Message (`POST /api/widget/[widgetId]/messages`)

**Passed (Headers + JSON):**
```http
Content-Type: application/json
Accept: text/event-stream
x-widget-token: <signed_widget_token>
x-widget-session: <secret_session_token>
```
```json
{
  "message": "Book a demo tomorrow at 3pm",
  "customerName": "Ali",
  "customerEmail": "ali@example.com",
  "visitorId": "vis_browser_99",
  "attachments": []
}
```

**Received (Streaming `text/event-stream` or JSON):**
```text
data: {"type":"start","sessionToken":"<new_secret_if_started>","session":{"id":"ses_123","status":"ACTIVE"},"messages":[...]}
data: {"type":"token","text":"I can book "}
data: {"type":"done","session":{...},"waitingForHuman":false,"pendingConfirmation":{"id":"te_1","summary":"Book demo..."},"leadPrompt":null,"firstTokenMs":210}
```

---

### 8.3 Live Voice Call Start (`POST /api/widget/[widgetId]/voice`)

**Passed:**
```json
{ "action": "start", "chatSessionToken": "<optional_chat_token>", "customerEmail": "ali@example.com" }
```

**Received (`200 OK`):**
```json
{
  "sessionToken": "<voice_session_token>",
  "session": { "id": "ses_v1", "channel": "VOICE", "status": "ACTIVE" },
  "deepgram": {
    "token": "<60s_deepgram_jwt>",
    "listenUrl": "wss://api.deepgram.com/v1/listen?model=nova-3&endpointing=300&utterance_end_ms=1000...",
    "speakUrl": "wss://api.deepgram.com/v1/speak?model=aura-2-thalia-en&encoding=linear16&sample_rate=24000",
    "sampleRate": 24000
  }
}
```

---

### 8.4 Public API Ticket & Lead (`POST /api/v1/tickets`, `POST /api/v1/leads`)

**Passed (`Authorization: Bearer <api_key>`):**
```json
{
  "subject": "Order #1042 delayed",
  "message": "Tracking has not updated since Monday.",
  "requester_email": "buyer@example.com",
  "requester_name": "Bilal",
  "priority": "HIGH"
}
```

**Received (`201 Created`):**
```json
{
  "data": { "id": "tkt_99", "ticketNumber": 458104, "reference": "T-458104", "status": "OPEN", "priority": "HIGH" }
}
```

---

### 8.5 Outgoing Signed Webhook (`src/lib/webhooks.ts`)

**Headers & Body Sent to Customer Webhook URL:**
```http
X-AssistDesk-Event: lead.created
X-AssistDesk-Delivery: whd_901
X-AssistDesk-Signature: t=1796248120,v1=<hex_hmac_sha256_of_"t.body">
```
```json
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
}
```
