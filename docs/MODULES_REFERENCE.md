# AssistDesk AI — Modules Reference (`M1`–`M11` & Background Jobs)

This reference documents every module in `src/lib/` and `app/api/`, detailing its responsibilities, key files, core functions, inter-module communication, and enforced code invariants.

---

## Module 1 — Omnichannel Inbox, Email & Tickets (`M1`)

- **Purpose**: Ingests support conversations from Gmail/IMAP mailboxes, inbound email webhooks, Slack events, WhatsApp webhooks, and manual/API ticket creation; routes, tags, prioritizes, auto-replies, and manages human/AI ticket threads.
- **Key Files**:
  - `src/lib/email-mailbox.ts`, `src/lib/email-ingestion.ts`, `src/lib/email-threading.ts`
  - `src/lib/ticket-create.ts`, `src/lib/ticket-workflow.ts`, `src/lib/ticket-rules.ts`, `src/lib/ticket-inactivity.ts`
  - `src/lib/integrations/channel-inbound.ts`, `src/lib/integrations/channel-outbound.ts`, `src/lib/integrations/slack.ts`, `src/lib/integrations/whatsapp.ts`
  - `src/lib/mailer.ts`
- **Core Functions**:
  - `startEmailPolling()` / `pollMailboxes()`: Connects via `ImapFlow` every `30s` using stored UID cursors (`mailboxCursor()`), skips automated/bulk mail (`automatedEmailReason()`), and passes messages to `ingestIncomingEmail()`.
  - `ingestIncomingEmail()`: Deduplicates by `Message-ID` (`externalId`), detects `[PREFIX-123]` ticket references (`parseTicketReference()`), and creates a new `Ticket` (retrying `ticketNumber` on `P2002` conflict) or threads a follow-up.
  - `processIncomingTicket(ticketId, options)`: Runs `block-list` -> `checkTicketEscalation()` -> `sendInboxAutoReply()` -> `set-priority` -> `set-tags` -> `assign-to` -> `generateTicketAiReply()` (or deferred via Next.js `after()`).
  - `handleChannelInbound(...)`: Unified Slack/WhatsApp handler that deduplicates `externalMessageId`, calls `resolveContact()`, `getOrStartChannelSession()`, enforces `RATE_LIMITS.channelMessagePerConversation`, saves `USER` message, extracts contact details/leads, runs `checkInboundEscalation()`, calls `generateSessionReply()`, and invokes `deliver()`.
  - `deliverAgentMessageToChannel()`: Sends human dashboard replies back to Slack threads or WhatsApp numbers with 7-day signed attachment URLs (`withAttachmentLinks()`).
- **Enforced Invariants**:
  - Block-list rules run first and close matching tickets with no escalation, assignment, or AI reply.
  - Once a human `AGENT` replies on a ticket, `processTicketFollowUp()` keeps AI silent on subsequent customer replies.
  - Low-confidence email AI replies are stored as `SYSTEM` internal notes and never emailed.

---

## Module 2 — LangGraph Agentic Engine & Tools (`M2`)

- **Purpose**: Runs multi-step AI reasoning and real action execution using a LangGraph `StateGraph`, managed model failover, server-enforced confirmation gates, and 11 built-in + custom HTTP tools.
- **Key Files**:
  - `src/lib/agent-engine/run-agent.ts`, `graph.ts`, `model-chain.ts`, `intent-rules.ts`, `run-trace.ts`, `tool-summary.ts`
  - `src/lib/tools/registry.ts`, `builtin-tools.ts`, `http-tool.ts`, `appointments.ts`, `tool-schema.ts`, `tool-admin.ts`
  - `src/lib/llm-runtime.ts`, `src/lib/agent-config.ts`, `src/lib/model-health.ts`
- **Core Functions**:
  - `runAgentReply(input)`: Runs `buildPrompt()` and `prisma.agentRun.create()` in parallel; resolves any pending confirmation on the server (`resolvePendingConfirmation()`); executes `runAgentGraph()`; falls back through deterministic confirmation reply -> `summarizeToolResults()` -> plain `generateAgentReply()`; auto-escalates on unrecovered tool failures; saves `AgentRun` trace.
  - `runAgentGraph(...)`: LangGraph `START -> agent <-> tools -> END` loop with `25s` deadline, up to `8` steps (`maxToolSteps`), and max `4` tool calls per step (`MAX_CALLS_PER_STEP`). Strips tools on the final step to force a final answer. Withdraws streamed pre-tool text via `stream.onReset()`.
  - `runTool({ tool, rawInput, ctx })`: Validates parameters, enforces `requiresConfirmation` (`PENDING_CONFIRMATION` or single-turn `customerConsent`), runs built-in or HTTP tool, and logs `ToolExecution`.
  - **11 Built-In Tools (`BUILT_IN_TOOLS`)**: `get_customer_info`, `lookup_ticket_status`, `create_ticket`, `capture_lead`, `escalate_to_human`, `check_availability`, `book_appointment`, `search_knowledge_base`, `shopify_order_status`, `request_refund`, `get_invoice`.
- **Enforced Invariants**:
  - Confirmation-required write tools never execute solely on the LLM's output; the server verifies the customer's `"yes"`/`"no"` on the next turn (`resolvePendingConfirmation()`).
  - On email (`sessionId: null`), confirmation-required tools return `DENIED`.
  - Unverified widget visitors receive masked emails/phones and cannot inspect another customer's tickets, orders, or appointments.

---

## Module 3 — Subscription, Quotas & Stripe Billing (`M3`)

- **Purpose**: Manages `FREE`, `STARTER` (`$19/mo`), `GROWTH` (`$49/mo`), and `BUSINESS` (`$149/mo`) plans (`src/lib/billing-plans.ts`), 14-day `GROWTH` trials, monthly AI reply quotas, resource limits, and Stripe Checkout/webhooks.
- **Key Files**: `src/lib/billing.ts`, `src/lib/billing-plans.ts`, `app/api/billing/route.ts`, `app/api/billing/[action]/route.ts`, `app/api/billing/webhook/route.ts`
- **Core Functions**:
  - `aiReplyAllowed(workspaceId)`: Checks `AiInteraction` count in the current billing period against the plan's `aiReplies` limit (`100` / `1,000` / `5,000` / `25,000`).
  - `checkLimit(workspaceId, limitKey)`: Enforces `agents`, `chatbots`, `seats`, and `knowledgeSources` caps (`null` = unlimited).
  - `effectivePlan(subscription)`: Computes active plan from `TRIALING`, `ACTIVE`, `PAST_DUE` (keeps paid quota during Stripe retries), or expired/cancelled (`FREE`).
  - `startBillingMaintenance()`: Handles trial expirations and dev test-mode renewals.

---

## Module 4 — Monitoring, Analytics & Improvement Areas (`M4`)

- **Purpose**: Records per-reply telemetry (`AiInteraction`) and aggregates KPIs, latency histograms, 24h heatmaps, FAQ clusters, and knowledge-gap reports.
- **Key Files**: `src/lib/analytics.ts`, `src/lib/analytics-math.ts`, `app/api/analytics/*`
- **Core Functions**:
  - `parseAnalyticsRange()`: Parses `24h`, `7d`, `30d`, `90d`, or custom date ranges (max `180` days) in the workspace's timezone (`safeTimeZone()`).
  - `periodStats()`: Computes reply count, `avgResponseMs`, `groundedRate`, `automationRate` (`AI_RESOLVED / finished`), leads, and `MessageFeedback` helpfulness rate.
  - `clusterQuestions()` & `activityHeatmap()`: Clusters recurring questions (optionally using semantic embeddings) and builds hourly heatmaps.

---

## Module 5 — Session Lifecycle, 3-Layer Memory & SSE Realtime (`M5`)

- **Purpose**: Controls `ChatSession` state (`ACTIVE <-> ESCALATED -> CLOSED`), cross-channel customer memory with identifier redaction, and multi-instance Server-Sent Events without Redis.
- **Key Files**: `src/lib/conversation-runtime.ts`, `src/lib/session-lifecycle.ts`, `src/lib/session-memory.ts`, `src/lib/realtime.ts`, `src/lib/contacts.ts`
- **Core Functions**:
  - `generateSessionReply(...)`: Parallel-loads recent `13` messages, `aiReplyAllowed()`, hydrated KB, `ChatSession`, `buildCustomerContext()`, and `loadAgentToolset()`; calls LangGraph or `generateAgentReply()`; saves AI message and writes `AiInteraction` + `AutomationLog` in a single `$transaction`.
  - `appendSessionMessage()`: Atomic single entry point for adding `ChatMessage` rows, incrementing counters, updating `lastActivityAt` (ignored for `SYSTEM` messages), and calling `publishConversationEvent()`.
  - **3-Layer Unified Memory**:
    1. **Verbatim Window (`HISTORY_WINDOW = 12`)**: Last 12 messages sent directly.
    2. **Rolling Session Summary**: `refreshSessionSummary()` condenses older messages every 8 new messages beyond 12 into `ChatSession.summary`.
    3. **Cross-Channel Contact Memory**: `refreshContactMemory()` summarizes recent sessions (last 60 days) and open tickets into `Contact.memory`.
  - `redactIdentifiers()`: Strips emails, phone numbers, and order/ticket numbers (preserving ISO dates) whenever `!isVerifiedIdentity(session)`.
  - `publishConversationEvent()` & `createEventStream()`: Combines Node `EventEmitter` with PostgreSQL `pg_notify('assistdesk_realtime', ...)` and `LISTEN` so SSE streams (`maxDurationMs = 55_000`) wake across multiple server instances.

---

## Module 6 — Website Widget, Token Streaming & Live Voice (`M6`)

- **Purpose**: Provides the embeddable website chat widget, host-validated widget tokens, OTP identity challenges, guarded token streaming, fallback mode, and direct Deepgram voice calls.
- **Key Files**: `public/assistdesk-widget.js`, `src/lib/chatbot-widget.ts`, `src/lib/widget-conversation.ts`, `src/lib/widget-token.ts`, `src/lib/widget-session.ts`, `src/lib/llm-stream.ts`, `src/lib/reply-stream-response.ts`, `src/lib/voice.ts`
- **Core Functions**:
  - `authorizeWidgetRequest()`: Validates HMAC widget token and checks `allowedDomains` (auditing `widget.origin_denied` on mismatch).
  - `respondToVisitor()`: Executes `checkInboundEscalation()` and `decideWidgetReply()` in parallel (`AI_NOW`, `WAIT_FOR_HUMAN`, or `SYSTEM` limit notice).
  - `runFallbackIfDue()`: Triggered on widget polls/SSE ticks when `replyMode === "FALLBACK"` and no human replied within `fallbackDelaySeconds`.
  - `guardedTokenSink()`: Buffers the first `24` characters of streamed tokens to intercept safety-classifier output (`safe`/`unsafe` labels from free auto-routers) before emitting to the client.
  - `mintVoiceToken()` & `voiceConnectionUrls()`: Issues 60-second Deepgram tokens for direct browser STT (`nova-3`) and TTS (`aura-2-thalia-en`, `24kHz` `linear16`).

---

## Module 8 — Lead Generation, Scoring & Outbound Webhooks (`M8`)

- **Purpose**: Captures leads from widget forms (`FORM`), chat intent detection (`AUTO`), AI tools (`AI_TOOL`), dashboard (`MANUAL`), or REST API (`API`); deduplicates and scores leads (`0`–`100`); syncs to HubSpot; and sends signed webhooks with retries.
- **Key Files**: `src/lib/leads.ts`, `src/lib/lead-form.ts`, `src/lib/webhooks.ts`, `src/lib/webhook-admin.ts`, `src/lib/safe-fetch.ts`
- **Core Functions**:
  - `evaluateLeadCapture()`: Prompts the widget lead form (`PROMPT`) or auto-captures (`AUTO`) when contact info + buying intent are detected.
  - `captureLead()`: Resolves `Contact`, merges into any existing open lead (`NEW`, `CONTACTED`, `QUALIFIED`) rather than duplicating, scores signals (`computeLeadScore()`), creates notifications, triggers HubSpot sync, and calls `enqueueWebhookEvent()`.
  - `enqueueWebhookEvent()` / `attemptDelivery()`: Signs payloads with `X-AssistDesk-Signature: t=<unix>,v1=<hmac-sha256>`, enforces SSRF protection (`pinnedRequest()`, redirects disabled), and retries at `30s`, `2m`, and `10m` (`RETRY_DELAYS_SECONDS`).

---

## Module 9 — Support Escalation, Routing & SLA Engine (`M9`)

- **Purpose**: Centralizes all human handoffs, prevents duplicate open escalations via row locking, routes to agents, alerts Slack/Email, generates handoff summaries, and enforces response SLAs.
- **Key Files**: `src/lib/escalation.ts`, `src/lib/escalation-triggers.ts`, `src/lib/escalation-routing.ts`, `src/lib/escalation-alerts.ts`, `src/lib/escalation-summary.ts`, `src/lib/escalation-queries.ts`
- **Core Functions**:
  - `checkInboundEscalation()` / `checkTicketEscalation()`: Evaluates sentiment history, human requests, sensitive topics, keywords, and `Contact.aiPaused`.
  - `openEscalation()`: Uses `SELECT ... FOR UPDATE` row locking in Postgres, routes `PENDING` escalations via `routeNewEscalation()` (`QUEUE`, `ROUND_ROBIN`, or `SKILL_BASED` matching), sets `ChatSession.status = "ESCALATED"`, emits SSE `status`, sends background alerts, and schedules `generateEscalationSummary()`.
  - `checkEscalationSla()`: 60-second watchdog atomically flagging `slaBreachedAt` and firing `ESCALATION_SLA_BREACHED` alerts.
  - `resolveEscalation()`: Resolves as `HANDED_BACK` (sets session `ACTIVE` + `AI_RESUMED`), `CLOSED`, or `RESOLVED` (with optional `keepWithTeam` setting `Contact.aiPaused = true`).

---

## Module 10 — Knowledge Ingestion & Hybrid RAG (`M10`)

- **Purpose**: Extracts text from files (`PDF`, `DOCX`, `DOC`, `TXT`, `MD`, `CSV`) and URLs (single page or multi-page crawl), chunks with preserved headings, embeds into Pinecone or PostgreSQL, and retrieves grounded passages with extractive fallback.
- **Key Files**: `src/lib/knowledge-indexing.ts`, `src/lib/knowledge-runtime.ts`, `src/lib/knowledge-chunking.ts`, `src/lib/document-extract.ts`, `src/lib/web-crawler.ts`, `src/lib/embeddings.ts`, `src/lib/vector-store.ts`
- **Core Functions**:
  - `queueKnowledgeSourceProcessing()` -> `processKnowledgeSourceById()`: Extracts text, runs `chunkDocument()`, embeds via `embedDocumentChunks()` (semantic or `LEXICAL_EMBEDDING_MODEL`), atomically replaces `KnowledgeChunk` rows inside `$transaction`, and upserts vectors to Pinecone if configured.
  - `prefetchQuestionEmbedding()`: Starts embedding the visitor's question while parallel route checks run.
  - `retrieveKnowledgeMatches()`: Queries Pinecone/Postgres (`retrieveVectorMatches()`) and falls back to `retrieveExtractiveMatches()`.
  - `buildExtractiveAnswer()`: Last-resort formatted excerpt answer if all LLM providers are unreachable.

---

## Module 11 — Auth, RBAC, Audit, Connectors & Public API (`M11`)

- **Purpose**: Secures dashboard authentication, fine-grained permissions, audit logging, secret encryption, third-party CRM/e-commerce connectors, and the scoped `/api/v1` REST API.
- **Key Files**: `middleware.ts`, `src/lib/auth.ts`, `src/lib/access.ts`, `src/lib/rbac.ts`, `src/lib/permissions.ts`, `src/lib/audit.ts`, `src/lib/secrets.ts`, `src/lib/rate-limit.ts`, `src/lib/connectors.ts`, `src/lib/public-api.ts`, `src/lib/api-keys.ts`
- **Core Functions**:
  - `middleware()`: Refuses cross-origin state-changing `/api/*` requests carrying `assistdesk_session`.
  - `requirePermission()`: Enforces permission keys and logs `access.denied` to `AuditLog`.
  - `encryptSecret()` / `decryptSecret()`: AES-256-GCM encryption for API keys, SMTP passwords, connector tokens, and webhook secrets.
  - `apiRoute(scope, handler)`: Authenticates `Bearer` API keys, enforces scopes & rate limits, scopes queries to workspace, and logs API writes to `AuditLog`.
  - `syncLeadToHubSpot()` & `findShopifyOrder()`: Encrypted CRM and e-commerce integrations (`*.myshopify.com` domain check + customer email/phone verification).

---

## Background Jobs & Cron (`JOBS`)

- **Key Files**: `instrumentation.ts`, `src/lib/background-jobs.ts`, `app/api/cron/{knowledge,sessions,webhooks}/route.ts`
- **9 Isolated Sweep Tasks (`runBackgroundJobs()` every 5 minutes behind DB lease `jobs:background`)**:
  1. `expireIdleSessions()` — Closes idle chats per channel timeout (`WEB_WIDGET` configurable, `SLACK` 4h, `WHATSAPP` 24h, `EMAIL` 7d, `VOICE` 10m) and triggers final summaries + `Contact.memory` refresh.
  2. `expireStaleConfirmations()` — Cancels `PENDING_CONFIRMATION` tool actions older than `30` minutes.
  3. `recoverStaleKnowledgeJobs()` — Re-queues stuck or legacy-indexed knowledge sources.
  4. `processDueDeliveries()` — Retries failed outbound webhooks according to backoff schedule.
  5. `purgeOldDeliveries()` — Deletes webhook delivery logs older than 30 days.
  6. `retryPendingHubSpotSyncs()` — Retries failed HubSpot lead pushes.
  7. `purgeExpiredAuditLogs()` — Enforces workspace audit retention policy.
  8. `sendAppointmentReminders()` — Dispatches upcoming appointment reminder emails.
  9. `runTicketInactivityAutomations()` — Sends `AI follow-up` emails (e.g. 24h) and auto-closes inactive tickets (e.g. 48h) when no open escalation exists.
