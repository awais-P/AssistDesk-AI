# AssistDesk workflow (working notes)

One sample run from sign-up to an AI reply, built up while studying the code.
Example business: a kettle shop that uploads `products.csv` and puts a chat widget on `kettleshop.com`.
Module 5 reference: [M5_SESSION_CONTEXT.md](../M5_SESSION_CONTEXT.md).

The diagrams are Mermaid: they render on GitHub and in VS Code's Markdown preview.

## Overview

```mermaid
flowchart LR
  Z["0 · Server start"] --> A["1 · Sign up"]
  A --> B["2 · Setup wizard"]
  B --> C["3 · Upload knowledge file"]
  C --> D["4 · Customer opens the site"]
  D --> E["5 · Message → AI reply"]
  E --> F["6 · Session closes"]
  F -. "next message" .-> E
  E --> G["7 · Module flows"]
```

## 0. How the server starts and handles a request

```mermaid
flowchart TD
  subgraph BUILD ["Build (Railway build step)"]
    B1["npm run build"] --> B2["prisma generate<br/>typed client → app/generated/prisma"]
    B2 --> B3["next build<br/>compiles app/ into .next<br/>(DB not reachable: placeholder URL)"]
  end
  subgraph DEPLOY ["Pre-deploy"]
    D1["npx prisma migrate deploy<br/>applies pending migrations"]
  end
  subgraph START ["Start: npm start → next start"]
    S1["next.config.ts<br/>security headers, server-only packages"] --> S2["instrumentation.ts register()<br/>runs once"]
    S2 --> S3["email polling every 30 s · escalation SLA checks ·<br/>billing upkeep · background jobs every 5 min<br/>(session expiry, knowledge retry, webhook retry)"]
    S3 --> S4["Ready on port 8080"]
  end
  BUILD --> DEPLOY --> START
```

```mermaid
flowchart TD
  R["Request"] --> MW{"middleware.ts (edge)<br/>/dashboard or /api only"}
  MW -- "dashboard page, no session cookie" --> LOGIN["Redirect to /login"]
  MW -- "cross-site POST with the cookie" --> F403["403"]
  MW -- ok --> T{"Which file matches?"}
  T -- "page" --> L1["app/layout.tsx<br/>root: metadata, CSS"]
  L1 --> L2["app/dashboard/layout.tsx<br/>checks the session in the DB, sidebar,<br/>TanStack Query provider"]
  L2 --> P["page.tsx (Server Component)<br/>auth + loads data via src/lib → Prisma"]
  P --> C["src/components/… ('use client')<br/>interactive UI, live refresh"]
  T -- "API" --> A["app/api/…/route.ts<br/>auth: cookie · widget token · API key · webhook signature"]
  A --> LIB["src/lib business logic → Prisma → PostgreSQL"]
  LIB --> RES["JSON, stream or SSE;<br/>after() for background work"]
```

Code: [next.config.ts](../next.config.ts) · [instrumentation.ts](../instrumentation.ts) · [middleware.ts](../middleware.ts) · [app/dashboard/layout.tsx](../app/dashboard/layout.tsx) · [src/lib/prisma.ts](../src/lib/prisma.ts)

## 1. Sign up

```mermaid
flowchart TD
  A["Owner signs up<br/>POST /api/auth/signup"] --> B["Workspace + OWNER user<br/>created in one transaction"]
  B --> C["Verification email sent"]
  C --> D["Growth plan trial started"]
  D --> E["Login"]
  E --> F{"Inbox, agent and<br/>chatbot all exist?"}
  F -- No --> G["Setup wizard (/setup)"]
  F -- Yes --> H["Dashboard"]
```

Code: [signup/route.ts](../app/api/auth/signup/route.ts) · [setup.ts:116](../src/lib/setup.ts:116)

## 2. Setup wizard

```mermaid
flowchart TD
  S1["Step 1 · Inbox<br/>POST /api/inboxes<br/>where email tickets land"]
  S2["Step 2 · AI Agent<br/>POST /api/ai-agents<br/>provider (Groq by default) + model + API key,<br/>system prompt, tone, temperature 0.7,<br/>confidence threshold 0.5, max tokens 512,<br/>tools on/off (Module 2)"]
  S3["Step 3 · Knowledge Base<br/>POST /api/knowledge-sources<br/>see section 3"]
  S4["Step 4 · Chatbot<br/>POST /api/chatbots → gets a widgetId<br/>linked to the agent, allowed domains,<br/>welcome message, require email,<br/>reply mode ALWAYS, AI reply limit 20,<br/>timeout 30 min, rate limit 10/min"]
  S5["Embed snippet pasted on kettleshop.com<br/>#lt;script src='.../assistdesk-widget.js' async#gt;"]
  S1 --> S2 --> S3 --> S4 --> S5 --> D["Dashboard"]
```

Code: [setup-wizard.tsx](../src/components/setup/setup-wizard.tsx) · [chatbot-config.ts:168](../src/lib/chatbot-config.ts:168)

## 3. Uploading a knowledge file (products.csv)

```mermaid
flowchart TD
  U["Upload products.csv<br/>POST /api/knowledge-sources"] --> V{"Checks pass?<br/>plan source limit · file type<br/>PDF, DOCX, HTML, TXT, MD, CSV, JSON<br/>≤ 10 MB"}
  V -- No --> X["Error 400 / 402"]
  V -- Yes --> R["KnowledgeSource row<br/>status PENDING, linked to the agent"]
  R --> F["File saved in storage/knowledge-base/"]
  F --> Q["Response sent;<br/>indexing queued in the background"]
  Q --> P

  subgraph IDX ["Background indexing"]
    P["status PROCESSING"] --> T["Extract text from the file"]
    T --> W{"Within the plan's<br/>word allowance?<br/>(Free: 2,000 words)"}
    W -- No --> FAIL["status FAILED<br/>error shown on the source"]
    W -- Yes --> C["Chunk the text<br/>~1,000 chars, 150 overlap, max 1,500"]
    C --> E["Embed each chunk<br/>OpenRouter / Google / OpenAI,<br/>else keyword-hash fallback"]
    E --> ST["Chunk text → PostgreSQL<br/>vectors → Pinecone or PostgreSQL"]
    ST --> OK["status SYNCED"]
  end

  P -. "stuck > 5 min" .-> CR["Retried by /api/cron/knowledge"]
  CR -.-> P
```

Code: [knowledge-sources/route.ts](../app/api/knowledge-sources/route.ts) · [knowledge-indexing.ts:299](../src/lib/knowledge-indexing.ts:299) · [knowledge-chunking.ts](../src/lib/knowledge-chunking.ts) · [embeddings.ts:42](../src/lib/embeddings.ts:42) · [vector-store.ts](../src/lib/vector-store.ts)

## 4. Customer opens kettleshop.com

```mermaid
flowchart TD
  O["Customer opens kettleshop.com"] --> L["Widget script loads<br/>and asks for a widget token"]
  L --> H{"Host in the chatbot's<br/>allowed domains?"}
  H -- No --> D["403 + audit log"]
  H -- Yes --> W["Widget opens with<br/>the welcome message"]
```

Code: [chatbot-widget.ts:99](../src/lib/chatbot-widget.ts:99)

## 5. Customer sends a message → AI reply

### 5a. Find the customer and the session

```mermaid
flowchart TD
  M["Customer sends a message<br/>POST /api/widget/{widgetId}/messages"] --> N["Normalise ids<br/>email lower-case · phone → +92… ·<br/>WhatsApp id also gives the phone"]
  N --> FIND{"Contacts matching ANY of<br/>email · phone · whatsappId ·<br/>slackUserId · visitorId"}
  FIND -- none --> C1["Create a Contact<br/>CONTACT_CREATED"]
  FIND -- one --> C2["Add only the missing ids,<br/>update lastSeenAt / lastChannel<br/>CHANNEL_LINKED"]
  FIND -- "two or more" --> C3["Merge into the oldest<br/>CONTACTS_MERGED"]
  FIND -- "website: typed email/phone of a<br/>customer from another browser" --> OTP["Email code first;<br/>linked only after it is verified"]
  C1 & C2 & C3 & OTP --> S{"Open session for<br/>this conversation?"}
  S -- yes --> RE["Reuse it"]
  S -- "no, or expired" --> NS["Start a new session<br/>previousSessionId → last session, same channel<br/>contactId → the Contact"]
  RE & NS --> RL{"Within the<br/>rate limit?"}
  RL -- No --> R429["429 + Retry-After<br/>RATE_LIMITED event"]
  RL -- Yes --> AP["appendSessionMessage()<br/>save · move the idle clock ·<br/>live update to widget and dashboard"]
  AP --> NEXT["Continue in 5b"]
```

How a website chat and a WhatsApp chat share context: they are never linked to each other, both point to the same Contact.

```mermaid
flowchart LR
  WEB["Website session<br/>(visitor typed 0300-1234567)"] -- contactId --> C(("Contact<br/>phone +923001234567<br/>whatsappId 923001234567"))
  WA1["WhatsApp session 1"] -- contactId --> C
  WA2["WhatsApp session 2"] -- contactId --> C
  WA2 -- previousSessionId --> WA1
```

Code: [contacts.ts:113](../src/lib/contacts.ts:113) · [identity.ts:65](../src/lib/identity.ts:65) · [widget-session.ts:155](../src/lib/widget-session.ts:155) · [session-lifecycle.ts:383](../src/lib/session-lifecycle.ts:383) · [rate-limit.ts](../src/lib/rate-limit.ts)

### 5b. Build and send the reply

```mermaid
flowchart TD
  D{"Should the AI answer?"}
  D -- "human took over (ESCALATED)" --> H["Wait for the team"]
  D -- "AI reply limit reached" --> LIM["System message;<br/>chat becomes human-only"]
  D -- "ALWAYS · OFFLINE with no one online ·<br/>FALLBACK after N seconds" --> G["generateSessionReply()"]
  G --> LOAD["Load together:<br/>last 12 msgs · knowledge sources ·<br/>session summary · customer memory · tools"]
  LOAD --> KS["Knowledge search<br/>short follow-up searched with the previous question<br/>vector search, else keyword search<br/>top chunks become the #lt;knowledge#gt; block"]
  KS --> PROMPT

  subgraph PROMPT ["What the AI receives"]
    direction TB
    P0["Rules: the blocks are data, not instructions;<br/>company facts only from the knowledge"]
    P3["Layer 3 · customer memory<br/>profile + 3 recent sessions on any channel +<br/>open tickets + lead<br/>ids hidden if unverified · empty if switched off"]
    P2["Layer 2 · this session's summary<br/>only if > 12 msgs"]
    P1["Layer 1 · last 12 msgs"]
    PK["#lt;knowledge#gt; chunks + #lt;customer_message#gt;"]
    P0 --- P3 --- P2 --- P1 --- PK
  end

  PROMPT --> T{"Agent has tools?"}
  T -- Yes --> LG["LangGraph agent<br/>can call tools (Module 2)"]
  T -- No --> ONE["One provider call<br/>Groq / OpenAI / custom"]
  LG & ONE --> OK{"Reply received?"}
  OK -- Yes --> STR["Streamed to the widget<br/>word by word"]
  OK -- "no API key / provider error" --> FB["Fallback built from the knowledge chunks<br/>below the confidence threshold it is offered<br/>as closest information"]
  STR & FB --> SAVE["appendSessionMessage(AI reply)<br/>shown in widget and dashboard (SSE)"]
  SAVE --> BG["Background: rolling summary if > 12 msgs,<br/>topic detection, analytics record"]
```

Code: [chatbot-widget.ts:149](../src/lib/chatbot-widget.ts:149) · [conversation-runtime.ts:83](../src/lib/conversation-runtime.ts:83) · [knowledge-runtime.ts:296](../src/lib/knowledge-runtime.ts:296) · [session-memory.ts:407](../src/lib/session-memory.ts:407) · [llm-runtime.ts](../src/lib/llm-runtime.ts)

### 5c. Lead capture (Module 8), runs right after the message is saved

Order on the website: message saved → **lead check** → **escalation check** (5d) → AI reply (5b).

```mermaid
flowchart TD
  M["Message saved"] --> T{"Lead trigger fires?<br/>buying intent (own keywords → built-in phrases → AI check)<br/>· after N messages · after the first message<br/>(once per conversation, not if an open lead exists)"}
  T -- No --> NEXT["Continue: escalation check, then AI reply"]
  T -- Yes --> K{"Do we already know every<br/>required field? (pre-chat form,<br/>email typed in chat, Contact)"}
  K -- Yes --> AUTO["Lead captured directly<br/>source AUTO"]
  K -- No --> FORM["Inline form in the chat, prefilled<br/>leadState = PROMPTED, AI held"]
  FORM -- submit --> SUB["Validated server-side<br/>lead captured, source FORM"]
  FORM -- "skip / keeps typing" --> SK["leadState = SKIPPED<br/>not asked again in this conversation"]
  SUB --> HELD["AI answers the question it held back"]
  SK --> HELD
  AUTO --> NEXT
  WA["WhatsApp / Slack:<br/>buying intent from a reachable customer"] --> AUTO

  AUTO & SUB --> L["Lead row (one open lead per Contact:<br/>a returning customer updates it)<br/>score 0–100 → hot ≥ 70 · warm 40–69 · cold"]
  L --> N["Notify: dashboard bell · team email · Slack webhook<br/>(each result logged on the lead)"]
  L --> W["Signed webhooks lead.created / updated / …<br/>retries after 30 s, 2 min, 10 min, then FAILED"]
  L --> I["Background: 'Interested in…' intent line<br/>→ added to customer memory (M5)"]
```

Code: [leads.ts:586](../src/lib/leads.ts:586) (`evaluateLeadCapture`) · [leads.ts:213](../src/lib/leads.ts:213) (`captureLead`) · [lead-form.ts](../src/lib/lead-form.ts) · [lead-detection.ts](../src/lib/lead-detection.ts) · [webhooks.ts](../src/lib/webhooks.ts) · [messages/route.ts:415](../app/api/widget/[widgetId]/messages/route.ts:415)

### 5d. Escalation (Module 9), checked before the AI answers

```mermaid
flowchart TD
  M["Customer message<br/>(widget · WhatsApp · Slack · email ticket)"] --> S["Sentiment scored and stored<br/>lexicon: English, Roman Urdu, Urdu"]
  S --> D{"Triggers, first match wins"}
  D -- "1 · customer kept with the team" --> E
  D -- "2 · sensitive topic: safety, legal,<br/>payment dispute, fraud, cancellation" --> E
  D -- "3 · workspace's own trigger phrase" --> E
  D -- "4 · asks for a person" --> E
  D -- "5 · one very negative message, or<br/>3 negative in a row" --> E
  D -- none --> AI["AI answers (5b)"]
  AI -. "AI calls escalate_to_human,<br/>or a tool fails" .-> E
  TEAM["Team member takes over or replies"] --> E

  E["Escalation PENDING (one open per conversation, row lock)<br/>conversation ESCALATED · AI paused<br/>customer told a person will reply · SLA deadline (15 min)"]
  E --> B["Background: hand-over brief (≤ 90 words)<br/>Issue · Tried so far · Mood · Customer history · Next step<br/>from last 40 msgs + other channels (M5) + voice transcript"]
  E --> AL["Alerts: bell · team email · Slack"]
  E --> Q["Escalations queue + banner in Chats"]
  Q --> ACC["ACCEPTED: accept / assign<br/>customer sees '… joined the conversation'"]
  E -. "nobody accepts in time<br/>(checked every minute)" .-> BR["SLA breached: alert"]
  ACC --> R["RESOLVED: hand back to AI · close ·<br/>keep customer with the team (Contact.aiPaused)"]
  R --> LOG["Logged: trigger, reason, sentiment, priority, owner,<br/>times, outcome · CSV export · 30-day figures"]
```

Code: [escalation-triggers.ts](../src/lib/escalation-triggers.ts) · [escalation.ts](../src/lib/escalation.ts) · [escalation-summary.ts](../src/lib/escalation-summary.ts) · [escalation-alerts.ts](../src/lib/escalation-alerts.ts) · [widget-conversation.ts:153](../src/lib/widget-conversation.ts:153) · [channel-inbound.ts](../src/lib/integrations/channel-inbound.ts)

## 6. Session closes

```mermaid
flowchart TD
  T["Idle timeout · 24 h cap ·<br/>customer End chat · team Close"] --> C["Session CLOSED<br/>notice to the customer<br/>SESSION_EXPIRED / SESSION_CLOSED logged"]
  C --> S["Final summary → ChatSession.summary"]
  S --> M["Profile rewritten → Contact.memory"]
  TOP["Topic change · Summarise now"] -.-> M
  M --> N["Next message → new session<br/>previousSessionId → this one, same Contact"]
```

Code: [session-lifecycle.ts:338](../src/lib/session-lifecycle.ts:338) · [session-memory.ts:214](../src/lib/session-memory.ts:214)

## 7. All 11 modules

Where each module's flow is: M1 → sections 2 and 7.1 · M5 → 5a, 6 · M8 → 5c · M9 → 5d · M10 → 3, 5b, 7.7 · the rest below.

### How the modules connect

```mermaid
flowchart LR
  CUST["Customer<br/>widget · WhatsApp · Slack · email · voice"] --> M1["M1 Assistants<br/>and channels"]
  M1 --> M5["M5 Session,<br/>memory, rate limit"]
  M5 --> M8["M8 Lead check"]
  M8 --> M9["M9 Escalation check"]
  M9 --> M6["M6 LLM runtime,<br/>streaming, voice"]
  M6 <--> M10["M10 Knowledge<br/>search"]
  M6 <--> M2["M2 Tools via<br/>LangGraph"]
  M6 --> M4["M4 Analytics"]
  M3["M3 Plans and billing"] -. "limits" .-> M6
  M3 -. "limits" .-> M1
  STAFF["Business staff"] --> M7["M7 Dashboard"]
  M7 --> M1
  M11["M11 RBAC, audit,<br/>API, connectors"] -. "guards every request" .-> M7
  M2 --> M11
  M8 --> M11
```

### 7.1 M1 · Assistant creation and omnichannel

```mermaid
flowchart TD
  A["AI agent<br/>provider + model, system prompt,<br/>tone, response length, max tokens"] --> K["Training data (M10)<br/>files · website crawl · typed text"]
  K --> C["Chatbot = the agent's website face<br/>colour, avatar, welcome message,<br/>conversation starters, reply mode, allowed domains"]
  A --> CH["Channels, each linked to an agent<br/>WhatsApp · Slack · email inbox"]
  C --> PUB["Agent ACTIVE + embed snippet<br/>= deployed"]
  CH --> PUB
  PUB --> PIPE["Every channel uses the same pipeline<br/>(sections 5a–5d)"]
```

### 7.2 M2 · Agentic tools and actions

```mermaid
flowchart TD
  Q["Customer message"] --> IR{"Intent rule matches?<br/>admin phrases → a tool<br/>(PREFER or ALWAYS)"}
  IR --> G["LangGraph loop: agent ⇄ tools<br/>up to maxToolSteps · 25 s deadline<br/>model: agent's own, then fallback chain"]
  G --> NEED{"Does the tool change data?"}
  NEED -- yes --> ASK["Ask the customer first<br/>PENDING_CONFIRMATION;<br/>the server checks their 'yes' next turn"]
  NEED -- no --> RUN
  ASK -- "yes" --> RUN["Run the tool<br/>11 built-in (booking, order status, invoice,<br/>ticket, lead, refund…) or a custom HTTP tool<br/>(SSRF guard, encrypted headers)"]
  RUN --> LOG["ToolExecution + AgentRun trace<br/>= chain of thought in Logs → AI actions"]
  RUN -- "fails" --> ESC["Hand over to a human (M9)"]
  LOG --> ANS["Final answer to the customer"]
```

Code: [agent-engine/run-agent.ts](../src/lib/agent-engine/run-agent.ts) · [agent-engine/graph.ts](../src/lib/agent-engine/graph.ts) · [tools/registry.ts](../src/lib/tools/registry.ts) · [tools/builtin-tools.ts](../src/lib/tools/builtin-tools.ts) · [tools/http-tool.ts](../src/lib/tools/http-tool.ts)

### 7.3 M3 · Subscription and payment

```mermaid
flowchart TD
  S["Sign-up → 14-day Growth trial"] --> P["Billing page: Free · Starter · Growth · Business<br/>monthly or yearly"]
  P --> CO["Stripe Checkout (card on Stripe's page)"]
  CO --> WH["POST /api/billing/webhook (signed, each event once)<br/>checkout.session.completed → ACTIVE"]
  WH --> REN["Each period: invoice.paid → renewed + invoice<br/>invoice.payment_failed → PAST_DUE, alert"]
  P --> CH["Upgrade / downgrade → prorated<br/>Cancel → at period end → Free"]
  WH --> LIM["Limits enforced: agents, chatbots, seats,<br/>knowledge sources, AI replies per month"]
  LIM -. "checked before every AI reply" .-> AI["AI reply or<br/>'a person will reply' notice"]
```

Code: [billing.ts](../src/lib/billing.ts) · [billing-plans.ts](../src/lib/billing-plans.ts) · [billing/webhook/route.ts](../app/api/billing/webhook/route.ts)

### 7.4 M4 · Monitoring and analytics

```mermaid
flowchart TD
  R["Every AI reply, any channel"] --> AI["AiInteraction row<br/>question, latency, first word ms,<br/>grounded?, fallback?, channel"]
  FB["Widget 👍 / 👎"] --> MF["MessageFeedback"]
  SE["Sessions, leads, tickets,<br/>escalations, tool runs"] --> AGG
  AI --> AGG["Aggregation for a date range"]
  MF --> AGG
  AGG --> OV["Analytics: KPIs (response time, volume,<br/>AI-resolved %, CSAT), latency chart, live sessions"]
  AGG --> REP["Reports: FAQ clusters, activity heatmap,<br/>leads, tickets, AI actions"]
  AGG --> IMP["Improve: knowledge gaps → add to KB,<br/>👎 replies, escalation reasons"]
  AGG --> EXP["Transcripts download · anonymised CSV"]
```

Code: [analytics.ts](../src/lib/analytics.ts) · [analytics-math.ts](../src/lib/analytics-math.ts) · [app/api/analytics](../app/api/analytics)

### 7.5 M6 · LLM management and fast inference

```mermaid
flowchart TD
  subgraph TEXT ["Text replies"]
    P["Agent's provider + model<br/>OpenAI · Anthropic · Google · Groq ·<br/>OpenRouter · Custom (OpenAI-compatible)"] --> CHAIN["Busy or failing? → next model<br/>in the fallback chain (skipped 2 min)"]
    CHAIN --> STR["Streamed word by word (NDJSON)<br/>time to first word stored"]
  end
  subgraph VOICE ["Voice call from the widget"]
    MIC["Browser mic"] --> STT["Deepgram speech-to-text over WebSocket<br/>nova-3; end of speech = VAD/endpointing"]
    STT --> LLM["Same reply pipeline (Groq for speed)"]
    LLM --> TTS["Deepgram streaming text-to-speech<br/>aura-2; audio starts before the reply ends"]
  end
  FB["👍 / 👎 feedback"] --> IMP["Improve page → new knowledge<br/>→ re-indexed (M10) → better answers"]
```

Code: [llm-runtime.ts](../src/lib/llm-runtime.ts) · [agent-engine/model-chain.ts](../src/lib/agent-engine/model-chain.ts) · [llm-stream.ts](../src/lib/llm-stream.ts) · [voice.ts](../src/lib/voice.ts) · [agent-config.ts](../src/lib/agent-config.ts)

### 7.6 M7 · User dashboard

```mermaid
flowchart TD
  L["Login (session cookie)"] --> O["Overview: KPIs, per-agent performance,<br/>notifications bell"]
  O --> MAN["Manage agents, chatbots, knowledge,<br/>channels, prompts, canned responses"]
  MAN --> PG["Playground: test the agent's answers<br/>before going live"]
  PG --> GO["Set the agent ACTIVE"]
  O --> WORK["Daily work: Chats, Tickets,<br/>Escalations, Leads, Contacts"]
  O --> PROF["Profile, password, users,<br/>workspace settings"]
```

Code: [app/dashboard](../app/dashboard) · [src/components/dashboard](../src/components/dashboard) · [ai-agents/[id]/playground/route.ts](../app/api/ai-agents/[id]/playground/route.ts)

### 7.7 M10 · Knowledge base management

```mermaid
flowchart TD
  ADD["Add: file · URL (page or crawl) · text"] --> IDX["Index in the background (section 3)<br/>extract → chunk → embed → store"]
  ED["Edit or re-sync"] --> IDX
  DEL["Delete"] --> PURGE["Chunks removed, vectors purged"]
  IDX --> SYN["SYNCED: new chunks replace old ones<br/>in one transaction"]
  SYN --> NOW["The next question already searches them<br/>(no restart, no cache to clear)"]
  Q["Customer question"] --> RET["Vector search (Pinecone or PostgreSQL)<br/>else keyword search → top chunks"]
  NOW --> RET
  RET --> ANS["Grounded answer, or 'I don't have that'<br/>below the confidence threshold"]
```

Code: [knowledge-indexing.ts](../src/lib/knowledge-indexing.ts) · [knowledge-runtime.ts](../src/lib/knowledge-runtime.ts) · [vector-store.ts](../src/lib/vector-store.ts) · [web-crawler.ts](../src/lib/web-crawler.ts)

### 7.8 M11 · Integrations and system customisation

```mermaid
flowchart TD
  REQ["Dashboard request"] --> MW["middleware: login cookie,<br/>cross-site check"]
  MW --> PERM{"requirePermission<br/>role: Owner · Admin · Manager · Agent<br/>or a custom role"}
  PERM -- denied --> DEN["403 + access.denied in the audit log"]
  PERM -- allowed --> ACT["Action → AuditLog entry<br/>(append-only, CSV export)"]
  API["External system"] --> V1["/api/v1 REST: Bearer API key<br/>hashed · scoped · expiring · rate-limited"]
  V1 --> ACT
  CON["Connectors (secrets AES-256-GCM)"] --> HS["HubSpot: new leads synced (M8)"]
  CON --> SH["Shopify: order status for the AI (M2)"]
  WH["Signed outbound webhooks (M8)"] --> EXT["CRM / Zapier / own systems"]
```

Code: [middleware.ts](../middleware.ts) · [access.ts](../src/lib/access.ts) · [permissions.ts](../src/lib/permissions.ts) · [audit.ts](../src/lib/audit.ts) · [public-api.ts](../src/lib/public-api.ts) · [connectors.ts](../src/lib/connectors.ts) · [secrets.ts](../src/lib/secrets.ts)

## Reference: when the Contact changes

| When | What changes |
|---|---|
| Every incoming message | Created if new; missing ids added (existing ones never overwritten); name only if empty; `lastSeenAt`, `lastChannel` |
| One message matches two Contacts | Merged into the older one; sessions, tickets and events move over |
| Email typed in a WhatsApp/Slack chat | Email added to the Contact (may cause a merge) |
| Website email code verified | Visitor's Contact merged into the real customer's |
| Session closes / topic changes / "Summarise now" | `memory` and `memoryUpdatedAt` rewritten |
| Human takes over or hands back | `aiPaused` |
| Staff edit | Name or memory (`MEMORY_EDITED`) |
| "Forget this customer" | Contact deleted |

## Reference: session expiry (idle time)

| Channel | Closes after idle |
|---|---|
| Website | 30 min (per chatbot), hard cap 24 h |
| Slack | 4 h |
| WhatsApp | 24 h |
| Email | 7 days |
| Voice | 10 min |
| Any chat a human took over | at least 60 min |
