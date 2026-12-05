/**
 * Whole-project overview data for AssistDesk AI.
 * Grounded directly in instrumentation.ts, middleware.ts, prisma/schema.prisma,
 * and src/lib/*.
 */

export const PROJECT_STATS = [
  { label: "Core Modules", value: "11", detail: "Omnichannel, LangGraph Tools, Billing, Analytics, Memory, Voice, Leads, Escalation, RAG, RBAC/API, Jobs" },
  { label: "Prisma Data Models", value: "45", detail: "PostgreSQL + pg adapter across workspaces, sessions, tickets, tools, leads, KB, billing" },
  { label: "Channels Supported", value: "5", detail: "Website Widget, Live Voice (Deepgram), Email (IMAP/SMTP), Slack, WhatsApp" },
  { label: "Background Daemons", value: "5", detail: "Keep-Alive, Gmail IMAP Poll, Escalation SLA, Billing Renewal, 5-min Maintenance Jobs" },
];

export const SYSTEM_LAYERS = [
  {
    id: "layer-edge",
    name: "1. Ingress & Edge Security",
    color: "sky",
    description: "All HTTP, widget, webhook, and public API traffic enters through Next.js 15 App Router endpoints protected by CSRF origin checking and per-IP/session rate limits.",
    items: [
      { label: "middleware.ts (Origin CSRF Gate)", moduleId: "m11-platform" },
      { label: "app/api/widget/[widgetId]/*", moduleId: "m6-widget-voice" },
      { label: "app/api/integrations/{slack,whatsapp,email}/*", moduleId: "m1-omnichannel" },
      { label: "app/api/v1/* (Public API)", moduleId: "m11-platform" },
      { label: "app/api/billing/webhook (Stripe)", moduleId: "m3-billing" },
    ],
  },
  {
    id: "layer-orchestration",
    name: "2. Channel & Lifecycle Orchestration",
    color: "indigo",
    description: "Normalizes incoming messages, resolves Customer Contact identity, enforces rate limits, opens/resumes ChatSessions or Tickets, and runs pre-AI gates (Lead Capture + Escalation).",
    items: [
      { label: "widget-conversation.ts (respondToVisitor)", moduleId: "m6-widget-voice" },
      { label: "channel-inbound.ts (handleChannelInbound)", moduleId: "m1-omnichannel" },
      { label: "ticket-workflow.ts (processIncomingTicket)", moduleId: "m1-omnichannel" },
      { label: "session-lifecycle.ts (startSession / appendSessionMessage)", moduleId: "m5-memory-realtime" },
      { label: "leads.ts (evaluateLeadCapture / captureLead)", moduleId: "m8-leads" },
      { label: "escalation.ts (checkInboundEscalation / openEscalation)", moduleId: "m9-escalation" },
    ],
  },
  {
    id: "layer-intelligence",
    name: "3. AI Runtime, LangGraph & RAG",
    color: "violet",
    description: "Assembles the 3-layer customer memory, grounds the prompt via hybrid vector + keyword retrieval, and executes either single-turn streaming or multi-step LangGraph tool calling.",
    items: [
      { label: "conversation-runtime.ts (generateSessionReply)", moduleId: "m5-memory-realtime" },
      { label: "agent-engine/run-agent.ts (runAgentReply)", moduleId: "m2-agentic-tools" },
      { label: "agent-engine/graph.ts (runAgentGraph)", moduleId: "m2-agentic-tools" },
      { label: "llm-runtime.ts (buildPrompt / callManagedChain)", moduleId: "m2-agentic-tools" },
      { label: "knowledge-runtime.ts (retrieveKnowledgeMatches)", moduleId: "m10-knowledge-rag" },
      { label: "tools/registry.ts (runTool / resolvePendingConfirmation)", moduleId: "m2-agentic-tools" },
    ],
  },
  {
    id: "layer-delivery",
    name: "4. Real-Time Delivery & Outbound Integrations",
    color: "emerald",
    description: "Streams tokens over SSE with moderation guarding, synchronizes multi-instance chat updates via PostgreSQL LISTEN/NOTIFY, delivers channel replies, and dispatches signed webhooks.",
    items: [
      { label: "realtime.ts (publishConversationEvent / createEventStream)", moduleId: "m5-memory-realtime" },
      { label: "llm-stream.ts (guardedTokenSink)", moduleId: "m6-widget-voice" },
      { label: "channel-outbound.ts (deliverAgentMessageToChannel)", moduleId: "m1-omnichannel" },
      { label: "webhooks.ts (enqueueWebhookEvent / pinnedRequest)", moduleId: "m8-leads" },
      { label: "connectors.ts (HubSpot / Shopify)", moduleId: "m11-platform" },
    ],
  },
  {
    id: "layer-data",
    name: "5. Persistence, Vectors & Background Jobs",
    color: "amber",
    description: "PostgreSQL (via Prisma 7 + pg adapter) stores all transactional state, session transcripts, vector fallback chunks, and audit logs; Pinecone optionally stores semantic vectors; instrumentation.ts runs 5 periodic loops.",
    items: [
      { label: "PostgreSQL (Prisma Client)", moduleId: "m11-platform" },
      { label: "Pinecone Vector Index", moduleId: "m10-knowledge-rag" },
      { label: "instrumentation.ts (Server Boot)", moduleId: "bg-jobs" },
      { label: "background-jobs.ts (5-Min DB-Leased Sweep)", moduleId: "bg-jobs" },
      { label: "analytics.ts (AiInteraction Store)", moduleId: "m4-analytics" },
    ],
  },
];

export const BOOT_SEQUENCE = [
  {
    step: 1,
    fn: "register()",
    file: "instrumentation.ts",
    detail: "Runs once on Node.js runtime startup. Initializes keep-alive sockets and starts all server-side background loops.",
  },
  {
    step: 2,
    fn: "enableLongKeepAlive()",
    file: "src/lib/http-keep-alive.ts",
    detail: "Configures undici persistent HTTPS connection pooling so LLM and embedding API calls reuse TLS sessions.",
  },
  {
    step: 3,
    fn: "startEmailPolling()",
    file: "src/lib/email-mailbox.ts",
    detail: "Polls connected Gmail/IMAP mailboxes every 30s (ASSISTDESK_EMAIL_POLL_SECONDS) using UID cursors; converts inbound emails into Tickets.",
  },
  {
    step: 4,
    fn: "installRoleDenialAudit()",
    file: "src/lib/access.ts",
    detail: "Installs globalThis.assistdeskOnRoleDenied hook so every refused RBAC/permission check writes an AuditLog row.",
  },
  {
    step: 5,
    fn: "startEscalationSlaChecks()",
    file: "src/lib/escalation.ts",
    detail: "Runs every 60s to flag PENDING escalations past slaDueAt, record ESCALATION_SLA_BREACHED events, and notify/alert the team.",
  },
  {
    step: 6,
    fn: "startBillingMaintenance() & startBackgroundJobs()",
    file: "src/lib/billing.ts & src/lib/background-jobs.ts",
    detail: "Maintains trial expirations/renewals and runs a DB-leased 5-minute sweep across 9 maintenance tasks (sessions, confirmations, KB recovery, webhooks, HubSpot, audits, appointments, ticket inactivity).",
  },
];

export const COMMUNICATION_MATRIX = [
  {
    caller: "Widget / Voice UI",
    entry: "POST /api/widget/[widgetId]/messages",
    calls: ["authorizeWidgetRequest", "getSessionForMessage", "prefetchQuestionEmbedding", "evaluateLeadCapture", "respondToVisitor"],
    sends: "Customer text/attachments, widget token, session token, visitorId",
    target: "M6 -> M5 -> M9 -> M2 -> M10",
  },
  {
    caller: "Slack / WhatsApp Webhook",
    entry: "POST /api/integrations/{slack,whatsapp}/...",
    calls: ["handleChannelInbound", "resolveContact", "getOrStartChannelSession", "evaluateLeadCapture", "checkInboundEscalation", "generateSessionReply"],
    sends: "externalMessageId, conversationKey, ContactIdentity, deliver() callback",
    target: "M1 -> M5 -> M8 -> M9 -> M2",
  },
  {
    caller: "Email IMAP / Webhook",
    entry: "pollMailboxes() / POST /api/integrations/email/inbound",
    calls: ["ingestIncomingEmail", "processIncomingTicket", "processTicketFollowUp", "generateTicketAiReply", "sendTicketReplyEmail"],
    sends: "Parsed email headers, [PREFIX-NUM] reference, Ticket + TicketMessage",
    target: "M1 -> M9 -> M2 -> M5 -> Mailer",
  },
  {
    caller: "Session AI Orchestrator",
    entry: "generateSessionReply()",
    calls: ["aiReplyAllowed", "hydrateKnowledgeSources", "buildCustomerContext", "loadAgentToolset", "runAgentReply / generateAgentReply", "appendSessionMessage", "scheduleMemoryRefresh"],
    sends: "12-turn history, 3-layer memory, hydrated KB sources, RuntimeTool[]",
    target: "M3 + M10 + M5 + M2 -> M4 (AiInteraction)",
  },
  {
    caller: "LangGraph Reasoning Engine",
    entry: "runAgentReply() -> runAgentGraph()",
    calls: ["buildPrompt", "resolvePendingConfirmation", "matchIntentRules", "buildModelChain", "runTool", "summarizeToolResults", "openEscalation (on tool failure)"],
    sends: "SystemMessage + tools + ToolContext -> AIMessage / ToolMessage loop",
    target: "M2 -> LLM Providers / Built-in & HTTP Tools -> AgentRun",
  },
  {
    caller: "Lead Capture & Webhooks",
    entry: "captureLead()",
    calls: ["resolveContact", "computeLeadScore", "enqueueWebhookEvent", "syncLeadToHubSpot", "createNotification"],
    sends: "Normalized LeadValues, HMAC-SHA256 signed JSON (X-AssistDesk-Signature)",
    target: "M8 -> External Webhooks + HubSpot CRM",
  },
  {
    caller: "Escalation Engine",
    entry: "openEscalation() / checkInboundEscalation()",
    calls: ["evaluateEscalation", "routeNewEscalation", "appendSessionMessage", "publishConversationEvent", "sendEscalationAlerts", "scheduleEscalationSummary"],
    sends: "Postgres FOR UPDATE lock, Escalation row, SSE 'status' event, Slack/Email alert",
    target: "M9 -> M5 Realtime + Alerts + Summary LLM",
  },
  {
    caller: "Knowledge Indexing Pipeline",
    entry: "queueKnowledgeSourceProcessing()",
    calls: ["processKnowledgeSourceById", "crawlWebsite / extractDocumentText", "chunkDocument", "embedDocumentChunks", "upsertChunkVectors"],
    sends: "Extracted text -> chunks -> float[] embeddings -> Postgres / Pinecone",
    target: "M10 -> Postgres + Pinecone",
  },
];

export const PRISMA_DOMAINS = [
  {
    domain: "Tenancy, Auth & RBAC",
    color: "sky",
    models: ["Workspace", "WorkspaceSetting", "User", "Session", "CustomRole", "ApiKey", "AuditLog", "RateLimitBucket"],
  },
  {
    domain: "Agents, Chatbots & Knowledge",
    color: "violet",
    models: ["AIAgent", "AgentAutomation", "Chatbot", "Inbox", "KnowledgeSource", "KnowledgeChunk", "PromptTemplate", "CannedResponse"],
  },
  {
    domain: "Conversations & Memory (M5)",
    color: "indigo",
    models: ["Contact", "ChatSession", "ChatMessage", "SessionEvent", "MessageFeedback", "Notification"],
  },
  {
    domain: "Agentic Tools & Runs (M2)",
    color: "emerald",
    models: ["AgentTool", "AgentToolBinding", "AgentRun", "ToolExecution", "Appointment"],
  },
  {
    domain: "Tickets, Escalations & Leads (M1/M8/M9)",
    color: "amber",
    models: ["Ticket", "TicketMessage", "Tag", "TicketTag", "Escalation", "Lead", "LeadEvent"],
  },
  {
    domain: "Integrations, Billing & Analytics (M3/M4/M11)",
    color: "rose",
    models: ["Integration", "Connector", "WebhookEndpoint", "WebhookDelivery", "Subscription", "Invoice", "BillingEvent", "AiInteraction", "AutomationLog", "RefundRequest", "OrderInvoice"],
  },
];
