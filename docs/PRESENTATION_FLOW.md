# FYP-2 final evaluation: presentation flow

Order and talking points for the evaluation, mapped to the rubric (15 marks).
Evidence numbers come from [VERIFICATION_REPORT.md](../VERIFICATION_REPORT.md) §0 unless marked otherwise.

## The flow

```mermaid
flowchart TD
  A["1 · Problem and solution<br/>1 min"] --> B["2 · Architecture and tech stack<br/>R4 · 3 min"]
  B --> C["3 · End-to-end demo<br/>R1 · 6 min"]
  C --> D["4 · Trace one feature through the code<br/>R2 · 3 min"]
  D --> E["5 · Testing and verification<br/>R5 · 3 min"]
  E --> F["6 · Documents match the code<br/>R6 · 1 min"]
  F --> G["7 · Live change<br/>R3 · when the evaluator asks"]
  G --> H["Questions"]
```

Lead with the demo early: R1 is worth the most and sets the tone. Keep the live change for when evaluators ask; have the three options below rehearsed.

---

## 1. Problem and solution (1 min)

- **Problem:** small businesses answer the same questions on their website, WhatsApp, Slack and email; customers repeat themselves on every channel; staff can't be online 24/7.
- **AssistDesk:** one AI support desk. Upload your knowledge, set up an AI agent, put a chat widget on your site, connect WhatsApp / Slack / email. The AI answers from your knowledge, remembers the customer across channels, takes actions (tickets, bookings, order status), and hands over to a human when needed.
- **Scope:** 11 modules (M1–M11). Final verification ≈ 95% overall; deployed on Railway.

## 2. Architecture and tech stack (R4, 2.5 marks, 3 min)

Show one architecture slide, then justify each choice in one line.

| Layer | Technology | Why |
|---|---|---|
| App (UI + API) | **Next.js 15 App Router**, TypeScript, React 19 | One codebase for dashboard, widget and REST API; server route handlers; `after()` for background jobs |
| Database | **PostgreSQL + Prisma 7** | Relational data (workspaces, sessions, tickets, leads); typed queries; migrations |
| AI | Groq / OpenRouter / Google / OpenAI / custom OpenAI-compatible; **LangGraph** for tool calling | Per-agent provider choice, fallback between models, multi-step tool use |
| Knowledge search | Chunking + embeddings (text-embedding-3-small), vectors in PostgreSQL, **Pinecone** optional | Semantic + keyword retrieval with a confidence threshold |
| Live updates | **Server-Sent Events** + polling fallback | Works on serverless; measured 2–52 ms |
| Channels | WhatsApp Cloud API, Slack, Brevo/SMTP email, Deepgram voice | Signed webhooks, one shared pipeline |
| Payments | **Stripe** Checkout + signed webhooks | Plans, trial, renewals |
| Frontend state | TanStack Query, Zustand | Server cache + small client state |
| Testing | **Vitest** (unit, integration), **Playwright** (browser), HTTP E2E script | See section 5 |

**Deviations from the SRS/SDS, and why** (evaluators will ask; say them before they do):

| Documents said | We built | Justification |
|---|---|---|
| Redis for memory and rate limiting | PostgreSQL (`Contact`, `RateLimitBucket`) | One database, consistent, shared across instances, no extra infrastructure |
| WebSockets | Server-Sent Events | No separate socket server; serverless-friendly; meets the ≤ 1 s target |
| Pinecone / Firecrawl | Coded, but not configured in production: vectors in PostgreSQL, built-in crawler | Free-tier limits; the code switches automatically when keys are set |
| Custom TypeScript AI runtime (SDS) | LangGraph | Needed multi-step tool calling with confirmation |
| Multi-instance real time | In-process event bus + 2 s polling | Single instance today; swap for Redis or Postgres LISTEN/NOTIFY to scale |

## 3. End-to-end demo (R1, 3 marks, 6 min)

R1 asks for **UI, business logic and database** working together. One story, and show the database at least once (Prisma Studio or a table in the dashboard).

```mermaid
flowchart LR
  S["Sign up → setup wizard"] --> K["Upload products.csv<br/>→ SYNCED"]
  K --> AG["AI agent + chatbot<br/>embed on the test site"]
  AG --> W["Widget: ask a product question<br/>AI answers from the file"]
  W --> T["Ask for a human<br/>→ escalation, team replies live"]
  T --> WA["Same customer on WhatsApp<br/>AI remembers the website chat"]
  WA --> DB["Show it in Contacts<br/>and in the database"]
  DB --> AN["Analytics, leads, billing"]
```

1. **Setup (M1, M10):** sign up → wizard → upload a file → status goes PENDING → PROCESSING → SYNCED. Open the source and show its chunks.
2. **Widget (M1, M6):** ask a question from the file; the reply streams word by word. Ask something not in the file → the AI says it doesn't know and offers the team.
3. **Tools (M2):** "Track my order #1042" or book an appointment → tool call visible in Logs → AI actions.
4. **Escalation (M9) and real time (M5):** "I want to talk to a person" → Escalations queue → take over → reply appears in the widget instantly.
5. **Cross-channel memory (M5):** message from WhatsApp with the same phone → the AI refers to the website chat. Contacts → the customer → timeline shows both channels.
6. **Leads (M8), Analytics (M4), Billing (M3), Integrations/API keys/Roles (M11), Dashboard (M7):** one screen each, 20 seconds each.

Backup: have the sample workspace seeded (`node scripts/sample-workspace.mjs`) and a screen recording in case Wi-Fi, WhatsApp or the AI provider fails.

## 4. Trace a feature through the code (R2, 2.5 marks, 3 min)

Pick **cross-channel memory (M5)**: it touches the API, business logic and database, and you know it well. Open the files in this order:

```mermaid
flowchart TD
  R["app/api/widget/[widgetId]/messages/route.ts<br/>request arrives"] --> C["src/lib/contacts.ts:113<br/>resolveContact: find or create the customer"]
  C --> S["src/lib/session-lifecycle.ts<br/>startSession / appendSessionMessage"]
  S --> G["src/lib/conversation-runtime.ts:83<br/>generateSessionReply: loads history, knowledge, memory"]
  G --> M["src/lib/session-memory.ts:407<br/>buildContactContext: layer 3 memory"]
  M --> L["src/lib/llm-runtime.ts<br/>prompt with #lt;customer_memory#gt; → provider"]
  L --> DB["prisma/schema.prisma<br/>Contact · ChatSession · SessionEvent"]
```

Say for each file: *what comes in, what it decides, what it writes to the database*. The full walkthrough is in [WORKFLOW.md](WORKFLOW.md) §5.

Be ready for: "How do you know it's the same customer?" (normalised email/phone/WhatsApp id/visitor id, merge), "What stops someone typing another person's email?" (email code before linking; details hidden when unverified), "Where is the profile stored?" (`Contact.memory`, rewritten on session close).

## 5. Live change (R3, 2.5 marks)

Rubric: **you plan and verify; AI may only implement**. Say the plan out loud first, then ask the AI to implement it, then verify it yourself with a test and in the UI.

Template to say:
1. **Requirement:** what changes and why.
2. **Where:** the file and function (you name it, not the AI).
3. **Test first:** which test will prove it.
4. **Implement** (AI allowed).
5. **Verify:** run the test, then show it in the UI.

Three rehearsed options (small, safe, testable):

| Change | Where | Verify |
|---|---|---|
| Slack idle timeout 4 h → 2 h | `CHANNEL_IDLE_MINUTES` in [session-lifecycle.ts:29](../src/lib/session-lifecycle.ts:29) | Add a Slack expiry case next to UT-20.02 in `tests/unit/sessions-and-memory.test.ts` (none exists yet), run `npx vitest run tests/unit/sessions-and-memory.test.ts` |
| AI history window 12 → 8 messages | `HISTORY_WINDOW` in [session-memory.ts:16](../src/lib/session-memory.ts:16) | Unit test + "What the AI knows" in the Chats panel |
| Per-IP widget limit 30 → 20 / min | `RATE_LIMITS` in [rate-limit.ts](../src/lib/rate-limit.ts) | Unit test for the limit; send messages quickly → 429 "please wait" |

If the evaluator chooses the change, use the same five steps.

## 6. Testing and verification (R5, 3 marks, 3 min)

| Level | Tool | Count | Where |
|---|---|---|---|
| Unit | Vitest | 496 tests, 51 files (UT-01…UT-94), all passing (re-run 9 Dec, 17 s) | `tests/unit/` |
| Integration on a real database | Vitest | 232 tests, 31 files (IT-01…IT-43) | `tests/integration/` |
| Browser | Playwright (Chrome) | 93 tests, 21 specs | `tests/ui/` |
| End-to-end over HTTP with real AI | `scripts/e2e/e2e-all.mjs` | 133 checks | `scripts/e2e/` |
| Static checks | `tsc --noEmit`, ESLint | 0 errors | |
| Manual | 62 scenarios | | [MANUAL_TESTING_PLAN.md](MANUAL_TESTING_PLAN.md) |

**How AI-generated code was verified** (say this clearly):
- Every feature is traced to a requirement ID and has tests with IDs (e.g. UT-12 channel signatures, IT-40 WhatsApp media).
- AI wrote code; we reviewed it, ran type checks, lint and the full suite before each commit, and re-checked the claims in CHANGELOG against the code (the 4 Dec cross-check found and fixed eight defects).
- Security behaviour has its own tests: signature checks, rate limits (429), the impostor test (another browser typing a customer's email gets nothing private).

Live: run one suite (`npx vitest run tests/unit/sessions-and-memory.test.ts`) and open the Playwright HTML report.

## 7. Documents match the code (R6, 1 mark)

- Show the report chapters: requirements → architecture/design (class + sequence diagrams) → SE process → testing with evidence.
- Point out that the design has the Module 5 entities (`Contact`, `SessionEvent`, `RateLimitBucket`) and the flows (session expiry, SSE, human takeover), because the old SDS didn't.

## Workflow recordings (backup for the live demo)

One short clip per workflow (1–3 min), named `NN-module-what.mp4`. Record in this order: the first eight cover R1.

| # | Workflow | Modules | Show | Before recording |
|---|---|---|---|---|
| 1 | Setup from zero | M1, M7, M10, M3 | Sign up → wizard → upload a file → PENDING → SYNCED → open its chunks → chatbot appearance → embed snippet | New test account |
| 2 | Website chat answers from the file | M1, M6, M10 | Question from the file (reply streams) → a question not in the file ("I don't have that") → conversation starters | AI quota free: wait 1 min between clips |
| 3 | AI takes an action | M2 | "Track order #…" or book an appointment → AI asks to confirm → "yes" → done → Logs → AI actions (chain of thought) → Tools page, a custom HTTP tool | Sample store / tool set up |
| 4 | Lead capture | M8 | "Price for 20 units?" → inline form → submit → AI answers the held question → Leads: score, hot/warm, timeline, webhook delivery, CSV | Lead form on the chatbot |
| 5 | Escalation and live takeover | M9, M5 | "I want to talk to a person" (or an angry message) → hand-over notice → Escalations queue: brief, SLA → Accept → reply appears instantly in the widget → hand back to AI | Two windows side by side |
| 6 | Cross-channel memory | M5 | Website chat with a phone number → WhatsApp from the same number → AI remembers → Contacts: timeline with both channels → Chats: "What the AI knows" | **WhatsApp token fixed** |
| 7 | End chat and resume | M5 | End chat → final summary → new message → divider → AI still remembers | — |
| 8 | Billing | M3 | Plans → Stripe Checkout (test card 4242…) → Active + invoice → upgrade (prorated) → customer portal → cancel at period end | Stripe sandbox set; **separate test account** |
| 9 | Slack | M1 | DM the bot → reply → @mention in a channel → reply in thread → both in Chats | Slack events arriving |
| 10 | Email | M1, M9 | Send an email → ticket → AI reply → reply to it → threaded into the same ticket | Mail connection working |
| 11 | Voice call | M6, M9 | Call from the widget → speak → captions + spoken reply → transcript in Chats | Quiet room, Deepgram key |
| 12 | Analytics | M4 | Overview KPIs and latency chart → Reports: FAQ clusters, heatmap → Improve: add a knowledge gap to the KB → 👎 feedback | Some chat history |
| 13 | Dashboard and playground | M7 | Overview, notifications bell → Playground test → set agent ACTIVE → profile | — |
| 14 | Roles, audit, API | M11 | Log in as an Agent → restricted page refused → audit log shows it → custom role → create an API key → call `/api/v1/leads` → Connectors page | Agent test user |
| 15 | Rate limit and expiry | M5 | Chatbot limit 2/min → third message: "please wait" → timeout setting → expired chat notice | Reset the limit afterwards |
| 16 | Tests running | R5 | `npx vitest run` → 496 passed → Playwright HTML report | — |

**Recording rules:** never show secrets on screen (Railway variables, API keys, `xoxb-`/`whsec_` values, the Agent test user's password); use sample data, not real customer data; leave a minute between AI-heavy clips so Groq's per-minute limit doesn't cut in; record at 1080p with the browser zoomed to 110–125%.

## Tonight's checklist

- [x] Fixed stale lines in [M5_SESSION_CONTEXT.md](../M5_SESSION_CONTEXT.md) (9 Dec): expiry scheduling (§5.2), voice (status, §2, §5.2), email-code verification (§6.3, §14).
- [ ] [VERIFICATION_REPORT.md](../VERIFICATION_REPORT.md) §0.2 still lists "email OTP before linking a visitor" as left for M5; it was added 5 Dec. Mention it if asked, or add a dated note.
- [ ] Confirm the final report's Chapters 3–5 describe the current system (VERIFICATION_REPORT §0.3 says the SDS still described the 30% system).
- [x] Unit suite re-run 9 Dec: 496/496 passing. Screenshot it for the slides.
- [ ] Demo data seeded; AI provider key with quota; WhatsApp test number working; screen recording as backup.
- [ ] Each member rehearses their own feature trace and one live change: individual competency is assessed.
- [ ] Formal attire (0.5 marks).
