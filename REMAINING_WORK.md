# AssistDesk: Remaining Work

> **Updated:** 6 Dec 2026 · **Overall progress:** ≈ 95% (equal weight of the 11 modules: the average of the table below)
> This file lists **only what is still open**. Everything finished is in [CHANGELOG.md](CHANGELOG.md) (newest first) and the evidence is in [VERIFICATION_REPORT.md](VERIFICATION_REPORT.md).

---

## 0. Before you start (new team member)

- **Run the app:** follow the setup README (`.env.example`, `docker-compose.yml`), then `npx prisma migrate deploy` and `npm run dev`. Production runs on Railway from the `main` branch; see [DEPLOYMENT.md](DEPLOYMENT.md).
- **Where things are:**
  - pages in `app/`, API routes in `app/api/`;
  - business logic in `src/lib/` (one file per area, e.g. `escalation.ts`, `leads.ts`, `refunds.ts`);
  - UI components in `src/components/`;
  - database schema in `prisma/schema.prisma`.
- **Module docs:** `M2_…` to `M11_…` in the repo root explain each module, its design and its known limits.
- **Tests** (see [TESTING_INSTRUCTIONS.md](TESTING_INSTRUCTIONS.md)):
  - unit: `npm test`;
  - integration (needs a throwaway database): `npm run test:integration`;
  - browser: `npm run demo`, then `npm run test:ui`.
- **Test IDs:** the next free IDs are **UT-88** (unit) and **IT-43** (integration). Put the ID in the test name and list it in `tests/ui/README.md`.
- **Git:**
  - work on your own branch and push only when asked;
  - `main` gets one squashed commit without the project docs.
- **When you finish an item:**
  - delete it from this file;
  - add a dated entry to `CHANGELOG.md`;
  - update the module's status row in `VERIFICATION_REPORT.md`.
- **Effort:** **S** is under half a day, **M** is 1–2 days, **L** is 3 or more days. ⚠️ means it needs an outside account or key that only the team can create.

---

## 1. Status at a glance

| Module | Done | Biggest thing missing |
|---|---|---|
| M1 Assistant creation & omnichannel | ≈ 96% | Slack sign-in with OAuth |
| M2 Agentic tools | ≈ 97% | Live Shopify run; Google/Outlook OAuth calendar sync |
| M3 Subscription & payment | ≈ 90% | One run with live Stripe test keys; tax and currencies |
| M4 Monitoring & analytics | ≈ 89% | Speed never measured on big data; SRS latency definition diff |
| M5 Real-time context & sessions | ≈ 99% | Core backlog complete |
| M6 LLM management & fast inference | ≈ 88% | Caller hears an acknowledgement ~0.43 s after speaking; the answer itself 1.3–1.5 s (target 0.5 s) |
| M7 User dashboard | ≈ 99% | Core backlog complete |
| M8 Lead generation | ≈ 96% | Optional CRM two-way sync |
| M9 Support escalation | ≈ 99% | Core backlog complete |
| M10 Knowledge base | ≈ 94% | Pinecone and Firecrawl not switched on |
| M11 Integrations & customization | ≈ 95% | Live HubSpot/Shopify run; two-way CRM sync; more connectors |

---

## 2. Start here: priorities in order

1. **Final report and slide deck** *(in progress, L)*. The build scripts are in `testenv/report` and the test results in `testenv/testing`.
   - Done:
     - unit, integration and end-to-end results re-run on 4 Dec and saved in `testenv/testing/results` (411/411; 212/212 + 1 skipped; 133/133), alongside the 3 Dec Postgres runs for Medium Batch 1 & 2 and Feedback/WhatsApp Media;
     - the October results kept in `testing/results-60`.
   - Left:
     1. Re-run the browser suite **in two halves with a fresh test database for each** (a single 25-minute run crashes PGlite, OPS-10), or against local PostgreSQL once a managed AI key (`ASSISTDESK_DEFAULT_GROQ_API_KEY`) is set in `.env`, merge/copy `test-results/ui-results.json` to `testing/results/ui.json`, then run `python testing/collect_results.py`.
     2. Draw the new diagrams in `report/diagrams`:
        - updated conceptual and layered diagrams;
        - a class diagram of the entities added after 60%;
        - sequence diagrams for Stripe checkout, streamed replies and voice, escalation with routing and alerts, and the public API with connectors.
     4. Take screenshots of the new screens: Escalations, Billing, Refunds, Connectors, Roles, Audit log, API keys, the voice call and the invoice page.
     5. Copy `build_report.py` to a final version with Chapters 3–5 rewritten for the final system:
        - 45 data models;
        - Railway deployment;
        - the APIs now used: Stripe, Deepgram, Brevo, Shopify, HubSpot, Cloudinary, WhatsApp, Slack.
     6. Rebuild the deck.
2. ~~**Production build check** *(S)*~~ — verified passing on 2 Dec (`npx tsc --noEmit`, `npm run lint` 0 errors, `npm run build` compiled cleanly; Railway `main` live at `assistdesk-ai-production.up.railway.app`).
3. **Demo script for the final evaluation** *(S)*. Walk through:
   - chat and the AI action with confirmation;
   - a voice call;
   - escalation with round-robin assignment;
   - a refund request approved on the Refunds page;
   - a lead and its webhook;
   - billing, an API key and a connector;
   - analytics.
4. **Rotate the keys that were pasted into chat** *(S)*: the Groq key, the Deepgram key, the WhatsApp token and the Meta App Secret. Create new ones, update `.env` and Railway, and delete the old ones.
5. ~~**Module docs check** *(S)*~~ — synced `M2`–`M11` Limitations sections with `REMAINING_WORK.md` on 2 Dec (`M2`, `M4`, `M5`, `M8`, `M9` updated).
6. **Live third-party runs** ⚠️ *(S each, once the accounts exist)*: see §3. Each one only needs to run once, with the result written into the module doc.
7. The module lists in §4, as time allows.

---

## 2b. Reported Bugs & Required Missing Features (5 Dec QA)

### Bugs / Issues (fix first)
- [x] **Login 10-min cooldown UX & enforcement**: Fixed UTC vs local timestamp skew between `consumeRateLimit` and `peekRateLimit` in `src/lib/rate-limit.ts`, exposed `retryAfterSeconds` from `app/api/auth/login/route.ts`, and added a live `M:SS` countdown + disabled button in `app/login/page.tsx`.
- [x] **Edit Knowledge Source in `AI Agents → Sources`**: Added `Edit` modal support (`PATCH /api/knowledge-sources/[id]`) directly inside `src/components/dashboard/agent-configuration-workspace.tsx`.
- [x] **Sidebar resets scroll position on tab change**: Changed desktop `<aside>` to sticky viewport height (`lg:sticky lg:top-0 lg:h-screen`) in `src/components/dashboard/dashboard-sidebar.tsx` so `<nav>` keeps its scroll position across navigation.
- [x] **Assign existing KB source inside `AI Agents → Sources` & unify Add Source UI**: Added `"Attach Existing"` tab + `"Detach from agent"` action and aligned Title / URL crawl / File options in `src/components/dashboard/agent-configuration-workspace.tsx`.
- [x] **Validate team member exists in `Assign To` automation**: Validated assigned team member against active workspace users on `POST /api/ai-agents/[id]/automations` and replaced raw textbox with an active team member selector.
- [x] **Escalation UI overlay on chat box**: Fixed escalation banner flex shrink/overflow (`shrink-0 max-h-44 overflow-y-auto` + `min-h-0 overflow-hidden`) inside `src/components/dashboard/chats-workspace.tsx`.
- [x] **Same email resumes existing chat**: Updated `verifyVisitorOtpChallenge` + `getSessionForMessage` (`src/lib/widget-session.ts`), `app/api/widget/[widgetId]/verify/route.ts`, and `src/components/widget/chatbot-widget-client.tsx` to resume an existing open (`ACTIVE`/`ESCALATED`) session instead of splitting threads.
- [x] **Invited Agent stuck on onboarding (`/setup`) from email verification link**: Skipped `/setup` redirect for non-`OWNER`/`ADMIN` roles in `app/api/auth/verify/route.ts` and `app/api/auth/login/route.ts`, and guarded `app/setup/page.tsx`.
- [x] **Hide `/dashboard/users` & block team lookup for `AGENT` role**: Gated `app/dashboard/users/page.tsx` on `team.manage` and filtered `DashboardSidebar` links via `hiddenSections` in `app/dashboard/layout.tsx`.
- [x] **Voice recording Firefox codec/library prompt & cross-browser compat**: Replaced `MediaRecorder` codec negotiation with Web Audio `AudioContext` `linear16` 16 kHz PCM capture (`ScriptProcessorNode` downsampling, with fallback only if Web Audio is absent) in `src/components/widget/use-voice-call.ts`.
- [x] **Connect Email button color mismatch**: Matched `Connect Email` button styling in `src/components/dashboard/integrations-workspace.tsx` with the dark channel buttons (`secondaryButtonClassName`).
- [x] **Enable Voice Calls & remove `Coming soon` in Integrations**: Replaced placeholder `Coming soon` Voice row in `src/components/dashboard/integrations-workspace.tsx` + `app/dashboard/integrations/page.tsx` with live Voice status & chatbot links.
- [x] **`AI Agents → Automations` Configure UI clarity**: Replaced generic `summary` textbox in `src/components/dashboard/agent-configuration-workspace.tsx` with team dropdown (`assign-to`), duration + unit picker (`ai-follow-up` / `close-ticket`), and inline error display.
- [x] **Order placements & customer data indexing**: Connected `create_sales_ticket` chat order capture with `resolveContact` unified Contact indexing (external e-commerce store sync remains tracked in Missing Features below).

### Required Missing Features (all done 6 Dec; details in CHANGELOG "2026-12-06 — The six required features")
- [x] **Strict Free tier limits**: 1 assistant, 1 knowledge source of up to 2,000 words, no AI actions except the ticket ones (open a ticket from chat, look up its status), no escalations (`billing-plans.ts`, `billing.ts`, `knowledge-indexing.ts`, `loadAgentToolset`, `escalation.ts`), with notices on the affected pages.
- [x] **Human agent avatars in Chat**: stored on each team message (`ChatMessage.authorAvatarUrl`) and shown in the widget and `/dashboard/chats`.
- [x] **Active hydration / live auto-refresh**: Tickets, ticket page, Leads, Contacts, Appointments, Refunds, Logs and Overview refresh when their data changes (`/api/live` fingerprints, `useLiveRefresh`); Escalations and Chats already did.
- [x] **Active topic/context refresh on topic shift**: `ChatSession.topic` set and changed by a background AI check; a change is on the timeline and refreshes the summary and customer memory (`conversation-topic.ts`).
- [x] **AI Lead Detection Tool + customizable keywords in Automations**: the per-agent **Lead Detection** automation (own keywords + AI switch) in `lead-detection.ts`, used for the lead form and automatic capture. Stored on the automation rather than `WorkspaceSetting`, so each agent can differ.
- [x] **Two-way Ticket ⇄ Chat replies for order tickets**: `Ticket.sessionId`; team replies go to the chat (widget/WhatsApp/Slack) and by email; the customer's answers in chat go to the ticket; the reference lookup returns the team's latest reply (`ticket-chat.ts`).

---

## 3. Needs an account or key from the team ⚠️

| Service | What it unlocks | Free option | Status |
|---|---|---|---|
| Pinecone | Vector database for the knowledge base (M10 FE-1) | Free tier | Coded, not configured (vectors are stored in Postgres meanwhile) |
| Firecrawl | Better website crawling (M10 FR-10.3) | Free tier | Coded, not configured (the built-in crawler is used meanwhile) |
| Stripe | One recorded checkout run (M3, OPS-18) | Test mode keys and the Stripe CLI | Tested against a fake Stripe only |
| Shopify | Order status, refunds and invoices on a real store (M2, M11) | Partner development store; the app needs `read_orders` and `write_orders` | Tested against a fake Shopify only; check that API version `2024-10` is still supported |
| HubSpot | Live lead sync (M11, OPS-17) | Developer test portal | Tested against a fake HubSpot only |
| Slack | A live channel run (M1) | Free Slack workspace | Not run against a real workspace |
| Google / Outlook calendar | Appointment calendar sync (M2) | Free developer accounts | Not built |

Already working in production: Groq, Deepgram, Brevo email, WhatsApp. Keys go in `.env` (local) or Railway variables only, never in the repository.

---

## 4. Open items by module

### M1: Assistant creation & omnichannel (≈ 96%)
- **FE-3 / FR-16.5 Slack OAuth** *(M)*: Slack connects with a pasted bot token; the SRS asks for "Add to Slack" with `oauth.v2.access`.

### M2: Agentic tools (≈ 97%)
- **Calendar OAuth sync** ⚠️ *(M)*: appointment reminder emails and `.ics` calendar export are built; two-way Google/Outlook OAuth sync needs external developer app keys.
- **Live Shopify run** ⚠️: see §3.

### M3: Subscription & payment (≈ 90%)
- **Live Stripe run** ⚠️ *(S once keys exist)*: record one end-to-end checkout in `M3_SUBSCRIPTION_PAYMENT.md` (OPS-18).
- **Tax and currencies** *(M)*: Stripe Tax/VAT and currencies other than USD.

### M4: Monitoring & analytics (≈ 89%)
- **FR-11.2 / 11.3 / 11.5 and the latency definition** *(S–M)*: these are built differently from the SRS (explained in the M4 doc §8). Either align them, or keep the documented deviation and say so in the report.
- **PER-2, analytics under 2 s** *(M)*: never measured, and analytics add up raw rows (OPS-11). Measure once with a large workspace; add summary tables if it is slow.

### M5: Real-time context & sessions (≈ 99%)
- No open code items (`PER-3 / OPS-09` Postgres `LISTEN/NOTIFY` + DB presence and `SEC-31` email OTP linking are implemented).

### M6: LLM management & fast inference (≈ 88%)
- **FE-6, voice answer under 500 ms** *(M)*: since 5 Dec the caller hears a quick acknowledgement ~0.43 s after their last word, but the answer itself starts 1.3–1.5 s after it on free tiers (end of turn ~430 ms, AI's first words ~550 ms, speech ~300 ms). Remaining options:
  - Deepgram **Flux** (`/v2/listen`, end-of-turn detection ~260 ms; check it is on the account's plan);
  - paid Groq and Deepgram tiers, or a server region closer to the providers;
  - starting the AI on Deepgram's early end-of-turn signal.

  Record the new measurement in the module doc.

### M7: User dashboard (≈ 99%)
- No open code items (advanced ticket filters `FR-5.4` and user profile avatar upload/remove are implemented).

### M9: Support escalation (≈ 99%)
- No open code items (`SKILL_BASED` topic-to-specialist routing with round-robin fallback is implemented).

### M10: Knowledge base (≈ 94%)
- **Pinecone and Firecrawl** ⚠️: see §3. Alternative to Pinecone: pgvector in the existing Postgres.

### M11: Integrations & customization (≈ 95%)
- **Live HubSpot and Shopify runs** ⚠️: see §3.
- **Two-way CRM sync** *(M)*: HubSpot → AssistDesk.
- **More connectors** *(M each)*: Salesforce, Zendesk, WooCommerce.

---

## 5. Cross-cutting work

### 5.1 Operations and tooling
- **Dev server memory** *(S, note)*: after about 30 minutes of compiling every dashboard route in development mode, the dev server can run out of memory (6 GB heap). Restart it between long test runs, or use `npm run fast` (production mode) for demos; production builds are not affected.
- **CSP** *(M, optional)*: `script-src` still allows `'unsafe-inline'` (needed by Next.js without nonces); nonces would make it stricter.
- ~~**OPS-03** & **OPS-10**~~: `@stripe/stripe-js` and `@deepgram/sdk` removed and legacy PGlite 500-retry loop removed from `scripts/e2e/seed-demo.mjs` (`e2e` still runs cleanly against local Postgres).

### 5.4 Documentation
- **Module docs** *(S)*: check that each `M…` doc's "Limitations" section matches this file.

---

## 6. Accepted limitations & design decisions (explain in the report, no code needed)

- **AI-18:** free models call tools less reliably than paid ones.
- **SEC-36:** tool results are passed to the model; they are filtered, but a malicious business API could still try to steer it.
- **AI-14:** the buying-intent trigger for the lead form uses keywords; the AI's `capture_lead` action covers the rest.
- **AI-16:** without an embedding model, FAQ and gap groups are matched on wording only.
- **AI-19:** sentiment for escalation uses a word list (English, Roman Urdu, Urdu), not an ML model; the threshold is adjustable.
- **AI-11:** the semantic score thresholds are tuned to `text-embedding-3-small`; re-tune them if the model changes.
- **M1 `FR-8.1` (full configuration page vs side drawer):** editing an agent uses a dedicated multi-tab page rather than a narrow side drawer so prompt/tool/knowledge configuration stays manageable.
- **M1 Agent delete & M10 `FE-3` knowledge delete (hard delete vs soft delete):** deleting an AI agent or knowledge source performs an immediate hard delete with transactional cascades and an audit-log entry instead of maintaining a soft-deleted `DELETED` state.
- **M3 Over-limit workspaces (soft-cap retention):** if a workspace downgrades or is already above a plan limit, existing seats, resources, and past usage are preserved (read-only/retained) while creating new items above the cap is blocked.
