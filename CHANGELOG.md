# AssistDesk — Change Log

Every big chunk of work gets an entry here: **date**, **module**, **files touched**, and what was **added / fixed / updated**.
Newest entries go on top. Vulnerability IDs (e.g. `SEC-03`) refer to [VULNERABILITIES.md](VULNERABILITIES.md); phase IDs refer to [ROADMAP.md](ROADMAP.md).

Entry template:

```
## YYYY-MM-DD — <short title>
**Module:** Mx – <name>   **Roadmap phase:** Px   **Author:** <name>
**Files:**
- path/to/file.ts
**Added:** ...
**Fixed:** ... (closes SEC-xx, BUG-xx)
**Updated:** ...
**Notes / follow-ups:** ...
```

---

## 2026-12-09 — Widget: "Please provide your email" dead end after skipping the email code
**Module:** M5 – sessions (SEC-31), M1 – widget   **Author:** Muhammad Awais
**Files:** app/api/widget/[widgetId]/messages/route.ts, tests/integration/prechat-email-skip.int.ts (new, IT-45)

**Problem (live):** a visitor typed an email that belongs to an existing customer, skipped the email code, then ended the chat. Every new message was rejected with "Please provide your email before starting the chat." The widget still had the email, so it never showed the form again.

**Cause:** for privacy (SEC-31) a skipped or unsent code keeps the typed email off the new chat for 24 hours, but the "email required" check only looked at the chat's saved email.

**Fixed:** the check also accepts the email (and phone) the visitor submitted in the pre-chat form. The email is still not attached to the unverified chat. IT-45 fails without the fix (the exact error) and passes with it.

---

## 2026-12-09 — Email loop stopped: AssistDesk ignores its own emails coming back in
**Module:** M1 – email channel, M9 – escalation alerts   **Author:** Muhammad Awais
**Files:** src/lib/email-mailbox.ts (`isOwnSenderAddress`, `automatedEmailReason`), src/lib/email-ingestion.ts (`ownSenderAddresses`, `emailFloodReason`), src/lib/mailer.ts (alert headers), app/api/integrations/email/inbound/route.ts, tests/unit/email-loop.test.ts (new, UT-105)

**Problem (live):** escalation alerts sent through Brevo arrived in the connected Support Gmail from `<name>@<account>.brevosend.com` (Brevo rewrites an unverified Gmail sender). The mailbox only skipped its own exact address, so each alert became a new ticket (#44, #46 …), the AI answered it, and a new escalation alert went out: a loop. It used up the Groq per-minute quota, so a WhatsApp customer got no AI reply.

**Fixed:**
- Own emails are recognised: the platform sender, the mailbox, the support/forwarding address, and Brevo's `brevosend.com` rewrite of any of them; also any email carrying AssistDesk's `X-AssistDesk-Ticket` / `X-AssistDesk-Alert` headers. Applies to the IMAP mailbox and the inbound email webhook.
- Team alerts are sent with `Auto-Submitted: auto-generated` and `X-AssistDesk-Alert`.
- Loop breaker: a sender who opened 5 email tickets in 15 minutes is skipped (logged), whatever the cause.

---

## 2026-12-09 — Voice call button on phones: always shown, explains why a call can't start
**Module:** M6 – voice (FE-6..8)   **Author:** Muhammad Awais
**Files:** src/components/widget/use-voice-call.ts (`voiceUnsupportedReason`), src/components/widget/chatbot-widget-client.tsx, tests/unit/voice-unsupported.test.ts (new, UT-104)

**Problem:** the call button did not appear on mobile. The widget hid it whenever the browser had no microphone API. Browsers remove that API on a page opened over plain **http** (an https chat inside an http site counts too), and http://homecare-pk.com loads without redirecting to https; some in-app browsers (links opened inside WhatsApp or Instagram) have no microphone at all.

**Fixed:** the button is shown whenever calls are on for the chatbot. If the browser cannot call, tapping it opens the call panel with the reason: "open this website with https://" on an insecure page, or "open it in Chrome or Safari" in an in-app browser. **Site owner:** redirect http to https on homecare-pk.com (hosting / Cloudflare "Always use HTTPS").

---

## 2026-12-09 — Stripe sandbox on Railway: Billing page shows the test card
**Module:** M3 – subscription & payment   **Author:** Muhammad Awais
**Files:** src/lib/billing.ts (`isStripeSandbox`), app/api/billing/route.ts (`sandbox` flag), src/components/dashboard/billing-workspace.tsx (banner), tests/unit/stripe-sandbox.test.ts (new, UT-103)

Stripe (Checkout, signed webhooks, portal, invoices) was already built; production only needs the keys. With a Stripe **sandbox** key (`sk_test_…` / `rk_test_…`) the Billing page now shows a blue "Stripe sandbox" banner with the test card 4242 4242 4242 4242, so a demo payment is clearly not real money. Live keys show no banner. Setup: `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` in Railway, webhook endpoint `<app>/api/billing/webhook`.

---

## 2026-12-09 — A returning customer's appointments survive email verification; the AI asks for the code
**Module:** M5 – shared context (SEC-31 email verification), M2 – appointments   **Author:** Muhammad Awais
**Files:** src/lib/contacts.ts (`mergeContacts`), src/lib/conversation-runtime.ts (`identityVerificationNote`), tests/integration/appointments-memory.int.ts (new, IT-44), tests/unit/verify-note.test.ts (new, UT-102)

**Problem (live, HomeCare PK):** an appointment booked in the website chat was not known in a new incognito chat with the same email, and in the booking chat itself the AI said it had no access to bookings.

**Root cause:** a new browser that types an existing customer's email is held on a temporary customer record until the emailed code is entered (SEC-31). When the code is entered the records are merged, but `mergeContacts` only moved chats, tickets and session events: **appointments, leads and escalations stayed on the temporary record and were unlinked when it was deleted**, so the AI could not find them. Until the code is entered, the AI also had no explanation and answered "I don't have access".

**Fixed:**
- `mergeContacts` also moves appointments, leads and escalations. IT-44.02/.03 fail without this fix and pass with it.
- Website chats waiting for the code: the AI is told why the customer's history is hidden and asks for the 6-digit code (or, if the visitor skipped it, explains it is for their privacy and offers the team by email).
- IT-44.01 confirms the full flow: booked on the customer's own browser, asked on a new browser → hidden before the code, listed after it.

---

## 2026-12-09 — WhatsApp: "access token expired" alert, and a missing reply always says why
**Module:** M5 – channels (WhatsApp/Slack)   **Author:** Muhammad Awais
**Files:** src/lib/integrations/whatsapp.ts (`WhatsAppApiError`, `isWhatsAppTokenError`), src/lib/integrations/channel-inbound.ts (`reportDeliveryFailure`, `logNoReply`), app/api/integrations/whatsapp/webhook/[integrationId]/route.ts, tests/unit/whatsapp-token-alert.test.ts (new, UT-101)

**Problem (live):** WhatsApp replies stopped after the Meta token expired, with no warning; after a 60-day token was added the server log showed the customer's messages "received" and nothing else, so it was impossible to tell why there was no reply.

**Added / fixed:**
- Graph API errors keep Meta's error code. Code 190 or HTTP 401 (expired, revoked or wrong token) raises a red bell alert "WhatsApp access token expired or invalid" with the fix (System User token, expiration Never), and marks the connection as failing in Integrations. A later successful send clears it.
- Every failed send (reply, hand-over notice, slow-down notice, unsupported-message notice) now goes through one reporter: server log, action log and bell. Before, the hand-over and slow-down notices failed silently.
- When no AI reply is sent, the server log says why: conversation with the team (escalated), handed over now, too many messages, no agent chosen, agent not active, or no reply produced.

---

## 2026-12-09 — The AI never claims a booking it did not make, and finds every appointment of the customer
**Module:** M2 – agentic tools, M5 – shared context   **Author:** Muhammad Awais
**Files:** src/lib/conversation-runtime.ts (`actionHonestyPrompt`), src/lib/session-memory.ts, app/api/appointments/route.ts, src/components/dashboard/tools/appointments-workspace.tsx, tests/unit/booking-truth.test.ts (new, UT-100), tests/unit/appointments-in-context.test.ts

**Problem (live, HomeCare PK):** in the website chat the AI told the customer "your appointment is booked for Friday 11 Dec at 10:00", but nothing was saved; asked later, it repeated that booking from the chat and did not see the 11:00 appointment the team had booked for the same customer.

**Fixed:**
- Every reply (with or without actions) now carries a rule: only say something was booked, confirmed, ordered, cancelled or refunded when an action actually did it; earlier chat messages are not proof. Agents without "Book appointment" are also told plainly that they cannot book: they note the time, say the team will confirm, and open a ticket if they can.
- The customer memory finds upcoming appointments linked to the contact **or** booked with the contact's email or phone **or** in the current chat, so a team booking made before contacts were merged is still seen. "None booked" is also stated when the team books appointments, not only when an AI agent can.
- The Appointments page says whether the AI can book: plan without AI actions, no agent with Actions on and "Book appointment" ticked, or which agents book (and reminds to tick "Check availability").

---

## 2026-12-09 — Weekly booking schedule with closed dates; agents book without extra questions
**Module:** M2 – agentic tools (appointments), M5 – shared context   **Author:** Muhammad Awais
**Files:** src/lib/tools/appointments-math.ts, app/api/appointments/settings/route.ts, src/components/dashboard/tools/appointments-workspace.tsx, src/lib/agent-engine/run-agent.ts, src/lib/session-memory.ts, tests/unit/weekly-schedule.test.ts (new, UT-99), tests/unit/appointments-in-context.test.ts (UT-98.05)

**Added:**
- Booking hours are now a weekly schedule: each day has its own time ranges (up to 4, e.g. Mon 09:00–13:00 and 14:00–17:00 for a lunch break, Sat 10:00–14:00, Sun closed), plus closed dates (holidays) where no slots are offered. "Copy Monday to Tue–Fri" in the editor.
- Stored in the existing `WorkspaceSetting.appointmentHours` JSON as `{ schedule, closedDates }`, so **no migration**; the older `{ days, start, end }` is still read and still accepted by the API.
- `computeFreeSlots` and `isBookableSlot` use each day's ranges; booking on a closed date is refused ("We are closed on that day.").

**Fixed (live, HomeCare PK):**
- After the customer said "yes" to a time, the agent asked what the service was instead of booking. The booking rule now says only a name and an email or phone are needed, the topic is optional, and book_appointment is called as soon as a time is picked.
- The website agent called ticket NW-13 a "confirmed appointment". New rule: a ticket is not an appointment, and when booking is on, the customer memory says "Upcoming appointments: none booked" if there are none, on every channel.
- The Booking hours card now shows the saved hours straight away.

---

## 2026-12-09 — Bookings become appointments, and every channel knows them
**Module:** M2 – agentic tools, M5 – shared context   **Author:** Muhammad Awais
**Files:** src/lib/agent-engine/run-agent.ts, src/lib/tools/builtin-tools.ts, src/lib/session-memory.ts, tests/unit/appointments-in-context.test.ts (new, UT-98)

**Problem (live, HomeCare PK):** a customer picked "Thu 10 Dec, 09:00" in the website chat, and the agent opened ticket NW-13 saying the appointment request "has been logged"; the Appointments page stayed empty. On WhatsApp the agent then knew ticket NW-13 but said it could not see appointments.

**Fixed:**
- `create_ticket` listed "a booking" as a reason to open a ticket, so the model chose it over `book_appointment`. Bookings are removed from that description, and agents that have `book_appointment` get an extra rule: offer times from `check_availability`, book the chosen slot with `book_appointment`, never open a ticket instead and never say it is booked unless the booking succeeded.
- The customer memory (`buildContactContext`) now lists up to 3 upcoming booked appointments in the workspace time zone, so the AI on WhatsApp, Slack, email and the website knows an appointment booked on another channel.

**Notes:** the agent must have **Book appointment** ticked on its Actions tab; without it, a ticket is still the right fallback.

---

## 2026-12-09 — Knowledge search tool finds shared sources
**Module:** M10 – knowledge base, M2 – agentic tools   **Author:** Muhammad Awais
**Files:** src/lib/tools/builtin-tools.ts, tests/unit/kb-tool-shared-sources.test.ts (new, UT-97)

**Fixed:** the `search_knowledge_base` action (used by agents with Actions on, when the passages they were given do not cover the question) only searched sources whose main agent was that agent. Sources shared with several agents through links were missed. It now uses the same rule as normal replies (`agentKnowledgeSourceWhere`: own or linked, same workspace, not deleted). Normal replies were not affected.

---

## 2026-12-09 — WhatsApp asks for email, booking slots, OTP skip remembered, workspace rename, menu trim
**Module:** M1 / M2 / M5 / M10   **Author:** Muhammad Awais
**Files:** src/lib/integrations/channel-inbound.ts, src/lib/tools/builtin-tools.ts, src/lib/widget-session.ts, app/api/settings/workspace-name/route.ts (new), app/dashboard/profile/page.tsx, src/components/dashboard/profile-form.tsx, src/components/dashboard/dashboard-config.ts, src/components/dashboard/dashboard-sidebar.tsx, tests/unit/whatsapp-email-and-otp-skip.test.ts (new, UT-96), tests/unit/otp-delivery.test.ts

**Added:**
- WhatsApp has no pre-chat form, so while the customer's email is unknown the agent is told to ask for it once (and not again if they decline). A typed email already joins the customer record.
- Profile → Workspace: admins (Settings permission) can rename the workspace with a **Change** button; others see who can. Audited as `settings.updated`.

**Fixed:**
- The website chat asked for email verification again on every message after the visitor chose "Continue without linking". The skip is now remembered for that chat, the chat it continued from and the same browser for 24 hours. A returning visitor with a known email who has not skipped is still asked.
- `check_availability` told the agent to use `startsAt` but not to hide it, so customers saw raw ISO times. The agent now shows only the readable labels and books the chosen slot with `book_appointment`.

**Updated:** Refunds and Connectors are hidden from the sidebar for now (`hiddenFromMenu`); their pages still work by URL.

**Notes:** for the agent to book, HomeCare Assistant → Actions must have **Book appointment** and **Check availability** ticked. A knowledge source that says "book in the app" steers it away from booking.

---

## 2026-12-09 — WhatsApp webhook explains dropped messages
**Module:** M1 – omnichannel (WhatsApp)   **Author:** Muhammad Awais
**Files:** app/api/integrations/whatsapp/webhook/[integrationId]/route.ts, tests/unit/whatsapp-webhook-logs.test.ts (new, UT-95)

**Added:** the webhook used to drop a customer message without a trace when the callback URL pointed at an unknown connection, the App Secret did not match, the connection was switched off or had no token / Phone number ID, or the message was for another phone number ID. Each case now logs a `[whatsapp] …` line with the reason and the fix, and every received message logs `[whatsapp] <connection>: message from +92•••••4567 received.` (number masked). Status updates (sent, delivered, read) stay quiet. Failed replies were already logged with Meta's error (e.g. an expired access token).

---

## 2026-12-09 — Brevo sends are logged with their message id
**Module:** M1 – omnichannel email   **Author:** Muhammad Awais
**Files:** src/lib/mailer.ts, tests/unit/mail-fallback.test.ts (UT-92.01 extended)

**Added:** every email Brevo accepts is logged as `[mailer] Brevo accepted "<subject>" to jo***@domain (201, id <message id>)`, recipient masked, so a sent email can be traced in Brevo → Transactional → Logs. Before, a successful Brevo send left no trace in the Railway logs.
**Fixed:** in the ticket-reply fallback, a platform sender that reports "not configured" now counts as a failure instead of being marked as sent.

---

## 2026-12-09 — Email tickets use the email connection's AI agent
**Module:** M1 – omnichannel email   **Author:** Muhammad Awais
**Files:**
- src/lib/email-ingestion.ts, src/lib/email-mailbox.ts, app/api/integrations/email/inbound/route.ts, src/lib/ticket-workflow.ts
- tests/unit/email-agent.test.ts (new, UT-94), tests/integration/email-mailbox.int.ts (select includes agentId)

**Fixed:** the **AI Agent** chosen on an Email connection (Integrations → Edit Email) was ignored. Emails were answered by the agent linked to the inbox (the demo "Store Assistant" on the Support inbox) or the first active agent, so an email about HomeCare was answered by an agent without HomeCare knowledge: confidence 0, reply kept as a draft, ticket handed to a person.
- `runEmailAutomation(result, agentId)` now passes the connection's agent as `preferredAgentId` to `processIncomingTicket`, and `processTicketFollowUp` takes it too, so new emails and replies are both answered by the chosen agent. Without a chosen agent the inbox's agent is used, as before.

---

## 2026-12-09 — Custom (OpenAI-compatible) AI provider for agents
**Module:** M1 – AI agents / M2 – agent engine   **Author:** Muhammad Awais
**Files:**
- prisma/schema.prisma, prisma/migrations/20261208120000_agent_custom_provider (new column `AIAgent.baseUrl`)
- src/lib/agent-config.ts, src/lib/custom-provider.ts (new), src/lib/llm-runtime.ts, src/lib/agent-engine/model-chain.ts, src/lib/agent-serializer.ts
- app/api/ai-agents/route.ts, app/dashboard/ai-agents/[id]/page.tsx
- src/components/dashboard/agents-workspace.tsx, src/components/dashboard/agent-configuration-workspace.tsx
- tests/unit/custom-provider.test.ts (new, UT-93)

**Added:** a **Custom (OpenAI-compatible)** provider in Create Agent and in the agent's Settings. The admin enters a **Base URL** (e.g. https://api.together.xyz/v1, https://api.deepseek.com/v1, https://api.mistral.ai/v1), types the **model name** as the provider lists it, and pastes the **API key** (stored encrypted like the other providers). Replies, streaming, background completions and the LangGraph tool engine all call `<base URL>/chat/completions`.
- Safety: the base URL must be https with no login, query or fragment; a pasted `/chat/completions` is cut back to the base. The host must resolve to a public address (SSRF guard from `safe-fetch.ts`), checked when the agent is saved and again before every call, so an agent can never be pointed at localhost, the private network or a cloud metadata address.
- A saved key is kept on edit only while the provider and the base URL stay the same, so a key is never sent to a new host.

**Fixed:** saving changes to an existing agent ran the plan's agent limit and the create rate limit, so at the limit an agent could not be edited (same bug as chatbots, IT-43). Both now apply only to new agents.

**Notes / follow-ups:** the live database gets the new column from Railway's pre-deploy `npx prisma migrate deploy`; a local dev database needs `npx prisma migrate deploy` once. Checked in the browser on the local test database: the fields show for Custom, a private base URL is refused, a public one saves, the saved key is kept, publish/unpublish works.

---

## 2026-12-08 — Email ticket replies get through on Railway (Brevo fallback)
**Module:** M1 – omnichannel email   **Author:** Muhammad Awais
**Files:**
- src/lib/mailer.ts
- tests/unit/mail-fallback.test.ts (new, UT-92)

**Fixed:** with a Gmail mailbox connected (or an inbox's own SMTP account), the agent's reply to an email ticket was sent only over SMTP (`smtp.gmail.com:465`). Railway Trial/Hobby block outgoing SMTP, so on the live site the reply timed out and the ticket showed "Reply … was not delivered".
- `sendTicketReplyEmail` now tries the mailbox's SMTP first; if that fails and a platform sender is set (`BREVO_API_KEY`), the reply goes out through Brevo's HTTPS API from the verified `ASSISTDESK_SMTP_FROM` address, with **Reply-To** set to the connected support mailbox so the customer's answer still lands where AssistDesk reads it. A `[mailer] … own SMTP failed` warning is logged.
- Without a platform sender the reply still fails with the SMTP error, as before.

**Notes / follow-ups:** reading the Gmail mailbox uses IMAP (port 993), which Railway does not block.

---

## 2026-12-08 — Widget email code (OTP): no false "We sent a code"
**Module:** M4 – widget sessions / SEC-31 identity verification   **Author:** Muhammad Awais
**Files:**
- src/lib/widget-session.ts, app/api/widget/[widgetId]/verify/route.ts, src/components/widget/chatbot-widget-client.tsx
- tests/unit/otp-delivery.test.ts (new, UT-91)

**Fixed:** when a returning customer's email matched an existing contact, the widget showed "We sent a 6-digit code to …" even when the email had failed (bad or missing Brevo key, unverified sender). The code was saved, the failure was only logged as `[widget-otp] OTP email not sent`, and the customer waited for an email that never came.
- `issueVisitorOtpChallenge` now records `IDENTITY_VERIFICATION_SENT` only after the email went out. If sending fails (FAILED or NOT_CONFIGURED) it clears the pending code, records `IDENTITY_VERIFICATION_NOT_SENT` and returns null, so no code card appears and the chat continues as a new conversation (earlier history stays unlinked, as SEC-31 requires). It does not try again for 10 minutes, so a broken mailer is not hit on every message.
- Resend: if the new code cannot be sent the route answers 503 with a plain message; the widget hides the card and shows that message as a notice.

**Added:** a "Didn't get it? Continue without linking" link on the code card. It posts `{ action: "skip" }` to the verify route (new `skipVisitorOtpChallenge`), which clears the challenge and records `IDENTITY_VERIFICATION_SKIPPED`.

**Notes / follow-ups:** the emails themselves need a valid Brevo API key (`xkeysib-…`, Transactional email permission) in Railway's `BREVO_API_KEY` and a verified sender address. Railway logs show `[widget-otp]` lines when a send fails.

---

## 2026-12-08 — Voice captions without choppy audio; honest ticket automations
**Module:** M6 – voice channel, M2/M9 – ticket automations   **Author:** Muhammad Awais
**Files:**
- src/lib/voice-text.ts, src/components/widget/use-voice-call.ts, src/components/widget/chatbot-widget-client.tsx, src/components/widget/voice-call-panel.tsx
- src/lib/agent-automations.ts, src/lib/ticket-workflow.ts
- tests/unit/voice.test.ts (UT-89.07), tests/unit/ticket-automations.test.ts (new, UT-90)

**Voice: choppy audio after the caption update.**
- Cause: each newly spoken word set React state in the voice hook, which re-rendered the whole widget (every chat bubble's Markdown) several times a second while audio played. The busy main thread handled the arriving audio late, so playback stuttered.
- Fix: the words go to a small caption store (`createCaptionStore`). Only two leaf components subscribe to it (`LiveCaption` for the chat bubble, `LiveAgentLine` in the call panel) with `useSyncExternalStore`. The widget itself re-renders only when a reply starts and ends.

**Ticket automations: wording and keywords.**
- "Set Priority" and "Set Tags" said "AI classifies…", but they are keyword rules (`classifyPriority`, `deriveTagNames`). The descriptions now say so; existing agents get the new wording too (`ensureAgentAutomationDefaults` refreshes title and description, never on/off or settings).
- The HR tags "leave" and "payroll" (left from a template) are replaced by "delivery" and "order". Damaged, missing, undelivered or wrong items are High priority; delivery and order questions are Medium.

**Tests:** UT-89.07 (the caption store notifies only on change), UT-90.01–.04 (tags, priority, wording). Unit tests 480/480, typecheck and lint clean. Smoothness to be checked on the live site after deploy.

## 2026-12-08 — Voice calls: text appears as the agent speaks; fewer cut-off turns
**Module:** M6 – LLM management (voice channel), M1 – widget   **Author:** Muhammad Awais
**Files:**
- src/components/widget/use-voice-call.ts
- src/components/widget/chatbot-widget-client.tsx
- src/lib/voice-text.ts
- src/lib/llm-runtime.ts
- tests/unit/voice.test.ts (UT-89)

**Problem (live call on homecare-pk.com):**
- The whole reply showed on screen before the agent started speaking it.
- "So I use the errand service, and I" was sent while the caller was still thinking, and the agent answered "Assalam-o-Alaikum, it looks like your message got cut off", greeting again mid-call.
- "rider" was heard as "writer".

**Fixed:**
- Captions follow the voice. Each Flush sent to speech is one part of the reply; the audio of each part is tracked on the audio clock, and its words appear in step with it (`spokenCaption`). The call panel and the chat bubble both show only what has been spoken, and the saved reply is shown whole when it ends, when the caller interrupts, or after 4 s if no audio ever plays.
- A sentence ending on "and", "I", "the"… now waits 2 s (was 1.4 s) before it is sent; a greeting still waits 1.4 s.
- Voice prompt: greet only in the first reply; if a message seems cut off, ask the caller to go on without a greeting; if a word seems misheard, use the most likely meaning.

**Tests:** UT-89.01–.06 (caption timing; the 2 s wait; the voice prompt). Unit tests 475/475, typecheck and lint clean. A local test call could not run on this PC (out of memory, no speech results); to be checked on the live site after deploy with `testenv/voice-check/voice-probe.mjs`, which now logs when the caption text changes against the audio clock.

## 2026-12-08 — Chatbots list: new chatbots missing after creating one
**Module:** M5 – Chatbots / widget, M3 – Billing   **Author:** Muhammad Awais
**Files:**
- app/dashboard/chatbots/page.tsx
- src/components/dashboard/chatbots-workspace.tsx
- src/components/dashboard/dashboard-sidebar.tsx
- app/api/chatbots/route.ts
- tests/integration/chatbot-limit.int.ts (new, IT-43)

**Problem:** after creating a chatbot, the Chatbots page still seemed to show only the first (default) one.

**Causes:**
- On the live site the new chatbot took minutes to appear. The sidebar links used `prefetch={true}`, and Next.js 15.5 keeps a fully prefetched page for 5 minutes (`staleTimes.static` = 300 s). Opening Chatbots from the sidebar showed that copy, and the same applied to every sidebar page (Tickets, Leads, ...). Development mode does not prefetch, which is why it did not show up locally.
- Creating a chatbot opens its settings page. Going Back made Next.js reuse the list it had cached before, so the new chatbot was missing until a full reload.
- The list was oldest-first and every card was about 680 px tall (the whole embed code was always shown). Only the first chatbot fitted on screen, and new ones were at the very bottom.
- Side bug: the plan limit was also checked when saving an existing chatbot, so a workspace at its limit could not edit its chatbot.

**Fixed:**
- Sidebar links use the default prefetch: only the loading screen is prefetched, and the page data is fetched fresh on every click.
- Each server render of the list carries a render id. If the page shows a render id it has already shown (a cached copy from Back), it fetches the list again, and fresh server data replaces what is on screen.
- Newest chatbots first; the header shows the count ("12 chatbots, newest first.").
- The embed code is folded under "Show embed code" (the copy button stays), so cards are about 490 px tall.
- `POST /api/chatbots` checks the plan limit only when creating.

**Tests:** IT-43.01–.03 (first chatbot allowed on Free; a second is refused with `plan_limit`; editing the existing one still works at the limit — this one failed before the fix). Checked in the browser on the demo: created a chatbot, pressed Back, the new chatbot is at the top. Typecheck clean, unit tests 469/469.

## 2026-12-08 — Voice calls: no more cut-off speech, echo loops or repeated greetings
**Module:** M6 – LLM & fast inference (voice, FE-7/FE-8)   **Author:** Claude (with Muhammad Awais)
**Files:**
- src/components/widget/use-voice-call.ts
- src/lib/voice-text.ts
- src/lib/voice.ts
- tests/unit/voice.test.ts (UT-88.01–.05)

**Problem (reported on the live site www.homecare-pk.com):** during a call the status flipped between listening and speaking, the voice stopped after a word or two, the assistant kept saying "How can I help you today?", and "Got it" was heard on every turn.

**Reproduced** with a headless Chrome probe that uses a recorded caller as the microphone (`testenv/voice-check/voice-probe.mjs`). Causes found:
1. A pause of 0.2 s ended the caller's turn, so "Hello… I want to know about… How much is it?" became three questions. Each was answered separately ("Hi there… How can I help you today?") and each new piece cut off the previous answer.
2. The "Okay / Sure / Got it" acknowledgement was timed from the caller's last word, which had always passed, so it played at once on every turn.
3. With speakers, the microphone hears the agent; browsers don't reliably cancel echo for Web Audio. Two heard words counted as an interruption, so the agent stopped itself and then answered its own words.
4. After an interruption, audio stayed muted until Deepgram confirmed "Cleared"; if that was lost the agent stayed silent.

**Fixed:**
- **End of turn:** after a pause the turn is sent only if the caller doesn't go on. The wait is 0.35 s after a question, 0.65 s after a sentence, and 1.4 s after a greeting or an unfinished phrase ("…and", "…for"). New words cancel the wait (`endOfTurnDelayMs`).
- **Echo:** words that mostly match what the agent just said are ignored while it speaks and for 1.2 s after (`isLikelyEcho`). Interrupting the agent needs 3 real words.
- **Acknowledgement:** only if the answer hasn't started 1.1 s after the turn, never on two turns in a row; "Got it." replaced by "One moment."
- **Smoother audio:** the playback buffer grows (0.1 s up to 0.7 s) when audio runs dry mid-reply on a slow computer or network. The status stays "speaking" until all flushed audio has arrived and played.
- **Mute after interruption** ends on "Cleared", on the speech connection closing, or after 2 s.

**Tests:** `voice.test.ts` 14/14 (new UT-88.01–.05); full unit suite 469/469; `tsc` and ESLint clean. A local end-to-end probe confirmed the new turn taking and echo handling. Timing could not be judged locally because this PC was out of memory. Re-run the probe on the live site after deploying.

---

## 2026-12-07 — Landing page fixes; final report checked against the template
**Module:** M7 (public pages)   **Author:** Claude (with Muhammad Awais)
**Files:** `src/components/landing/landing-nav.tsx`, `src/components/landing/effects.tsx`, `src/components/landing/sections.tsx`, `app/page.tsx`, `app/landing.css`

**Fixed:** clicking the AssistDesk logo while already on the landing page dropped the transition curtain and never lifted it (a black screen covered the page); same-page links now scroll to the top without the curtain, and the curtain always lifts after 3 s if a navigation stalls. **Updated:** nav labels capitalised (Features, How it works, Pricing, FAQ, Login); no arrow on the "Start free" buttons; removed the blue glare (the site-wide body radial glow is covered on these pages, and the chat preview lost its blue shadow).
**Report:** `AssistDesk_Final_Report_100.docx` checked against the FA-26 final report template: the Literature Review (still the template's guidance and cafeteria example) is rewritten with sources [22]–[24]; modules are numbered 1.7.1–1.7.11 and Chapter 2 sections 2.4–2.8 as in the template; table captions are 1.1, 1.2 and A.1 and are plain text; two unsupported claims copied from the SRS ("<500ms", "100% data parity") were corrected. Word updates all fields with no errors (176 pages).

---

## 2026-12-07 — New landing, login and sign-up design
**Module:** M7 (public pages)   **Author:** Claude (with Muhammad Awais)
**Files:** `app/page.tsx`, `app/login/page.tsx`, `app/signup/page.tsx`, `app/landing.css` (new), `src/components/landing/` (new: `landing-nav.tsx`, `motion.tsx`, `effects.tsx`, `sections.tsx`, `auth-shell.tsx`)

**Updated:** the landing page was redesigned after an editorial portfolio style, kept in AssistDesk's own black, white and blue look and fonts. Added a striped-gradient hero, staggered word reveals, words that light up while scrolling, large feature rows (one shows a live, looping chat with an AI action), a sticky four-step section, pixel-block rows, a rotating channel ring, counters, a use-case carousel, a "works with" grid, pricing from `billing-plans.ts`, an FAQ accordion, and a footer with a live Islamabad clock. Also inertia wheel scrolling, a page-transition curtain between the landing, login and sign-up pages, and a mobile menu. No new packages; everything respects "reduce motion". Login and sign-up use a shared split layout (`AuthShell`) with the same forms, labels, buttons and validation as before.
**Notes:** the other pages that use `SiteNavbar` (forgot/reset password, verify email) are unchanged. UI-AUTH-01..07 pass on the new pages; ESLint and TypeScript are clean for the changed files.

---

## 2026-12-07 — Final test run and final report / deck
**Module:** all   **Author:** Claude (with Muhammad Awais)
**Files:** none in the app (test outputs and the report builders live in `testenv/`)

**Updated:** final run on 4–7 Dec 2026: unit 464/464, integration 232 passed + 1 skipped (opt-in real-model test), browser 92 passed + 1 passed on retry (UI-WID-05, dev-mode reload) + 1 skipped (UI-VOI-02, opt-in live call), end-to-end API 133/133 and 16/16. The browser suite ran in two parts, each on a fresh test server and database. Built `AssistDesk_Final_Report_100.docx` and `AssistDesk_100_Presentation.pptx` (24 slides) from these results.

---

## 2026-12-06 — Free plan: the AI can open tickets from chat
**Module:** M3, M2   **Author:** Claude (with Muhammad Awais)
**Files:** `src/lib/tools/registry.ts` (`FREE_PLAN_TOOL_KEYS`), `src/lib/billing-plans.ts`, `src/components/dashboard/plan-feature-notice.tsx`; tests UT-87.01, IT-42.01

**Updated:** on the Free plan the agent keeps the three ticket actions (`create_ticket`, `create_sales_ticket`, `lookup_ticket_status`), so a customer who orders or asks for something gets a ticket reference and later the team's reply. All other AI actions (bookings, store look-ups, refunds, the workspace's own tools) still need a paid plan. The plan's feature list and the upgrade notice say so. Tests: unit and integration (required features, tools, billing) pass.

---

## 2026-12-06 — The six required features from the 5 Dec QA list
**Module:** M3, M7, M5, M8, M2, M9   **Author:** Claude (with Muhammad Awais)
**Files (main ones):** `src/lib/billing-plans.ts`, `src/lib/billing.ts`, `src/lib/knowledge-indexing.ts`, `src/lib/tools/registry.ts`, `src/lib/escalation.ts`, `app/api/billing/plan/route.ts`, `src/components/dashboard/plan-feature-notice.tsx`; `src/lib/session-lifecycle.ts`, `app/api/chat-sessions/[id]/messages/route.ts`, `src/lib/refunds.ts`, `src/components/widget/chatbot-widget-client.tsx`, `src/components/dashboard/chats-workspace.tsx`; `src/lib/live-stamp.ts`, `src/lib/use-live-refresh.ts`, `app/api/live/route.ts`; `src/lib/conversation-topic.ts`; `src/lib/lead-detection.ts`, `src/lib/lead-detection-settings.ts`, `src/lib/leads.ts`, `src/lib/lead-form.ts`, `src/lib/agent-automations.ts`, `app/api/ai-agents/[id]/automations/route.ts`; `src/lib/ticket-chat.ts`, `src/lib/tools/builtin-tools.ts`, `app/api/tickets/[id]/messages/route.ts`, `src/components/dashboard/ticket-detail-workspace.tsx`; migrations `20261206120000_chat_message_author_avatar`, `20261206130000_chat_session_topic`, `20261206140000_ticket_chat_session`; tests UT-87, IT-42

Each item was first checked against the code; all six were missing or only partly there.

**Added:**
- **Free tier (M3):** the Free plan is 1 AI assistant, 1 knowledge source of up to **2,000 words**, no AI actions and no escalations. Indexing a source that goes over the word allowance fails with a clear message (how many words, how many are allowed). On Free the agent gets no tools and escalation triggers are off; the Tools, Escalations, Escalation settings and agent Actions pages show a notice with a link to Billing. Paid plans have no word limit; workspaces without a subscription (from before billing) stay unlimited. `GET /api/billing/plan` tells the dashboard what the plan includes.
- **Profile pictures in chat (M7/M5):** a team member's reply stores their profile picture (`ChatMessage.authorAvatarUrl`); the website widget and the dashboard Chats thread show it (or the initial when there is none). Refund messages sent for a manager carry theirs. Uploading a picture in Profile already existed.
- **Live pages (M7):** Tickets, a ticket's page, Leads, Contacts, Appointments, Refunds, Logs and the Overview refresh themselves when their data changes. Each page asks `/api/live?scope=…` every 8 s (Overview 15 s) for a fingerprint (row count and latest change time); it reloads only when that changed, keeps its filters and page, and pauses while the browser tab is hidden. Escalations and Chats already updated live.
- **Topic of the conversation (M5):** after the customer writes, a short background AI call decides whether the subject changed and names it in 3–7 words (`ChatSession.topic`, `topicUpdatedAt`). A change is put on the timeline ("Topic changed from … to …"), the conversation summary and the customer's memory are refreshed at once, and the Chats list and side panel update live. Messages close together are looked at once (2.5 s). Without AI the first question names the conversation. `ASSISTDESK_TOPIC_DETECTION=off` switches it off.
- **AI lead detection (M8):** a new **Lead Detection** automation per AI agent (on by default) with the business's own keywords and an AI switch. A customer message is checked against the team's keywords (whole words, any case, Urdu too), then the built-in buying phrases, and then, if AI is on, a short AI check that recognises buying interest however it is worded ("I need 40 of these for my café before Friday") and names what the customer wants. It shows the lead form or saves the lead as before, and the lead's note says "AI noticed buying interest: …". The AI check is only made when its answer changes something, and it waits at most 3.5 s. With the automation off only the built-in phrases are used. Keywords are cleaned and limited to 50 on save.
- **Tickets from chat (M2/M7):** a ticket opened by the AI in a chat (`create_ticket`, `create_sales_ticket`) remembers that chat (`Ticket.sessionId`), and the AI is told to give the customer the ticket reference. The team's replies on the ticket go back into that chat as "Update on your ticket AD-…" with the member's name and picture (and by email when there is an address); the chat stays with the AI. What the customer writes in the chat after a team reply is added to the ticket (a resolved ticket reopens) and the team is notified. Asking about a ticket by its reference now returns the team's latest reply, and works in the same chat or a later chat from the same browser. A website chat that has ended can't be reached, so the reply goes by email only and the ticket page says so; WhatsApp and Slack still receive it. The ticket page links to the chat.

**Results (6 Dec):** typecheck 0 errors, lint 0 errors on the changed files, unit **464/464** (46 files), integration **232/232** (31 files, + 1 opt-in skipped), all 3 new migrations applied.

**Notes / follow-ups:** live pages poll (cheap indexed aggregates) rather than push; across several servers that is still correct. New notes SEC-40 and SEC-41 in VULNERABILITIES.md.

---

## 2026-12-06 — Merge check after the 5 Dec partner commits; project docs restored
**Module:** repository, tests, docs   **Author:** Claude (with Muhammad Awais)

- **Docs restored:** merging `awais` into `main` (`9a83ff7`) and pushing the result to `awais` deleted the project documents from the branch, because `main` is kept without them. `CHANGELOG.md`, `VERIFICATION_REPORT.md`, `TESTING_INSTRUCTIONS.md`, `ROADMAP.md`, `NON_FUNCTIONAL_REQUIREMENTS.md` and the `M2_…`–`M11_…` module docs were restored from `47aa1aa` (the last commit that had them, including the 5 Dec edits). **`main` must only be updated from `awais`, never merged back into it.**
- **Tests:** IT-01.01 counts 12 built-in actions (the sales-ticket action was added); duplicate group ids fixed (the 4 Dec final-fix tests are now UT-82 and IT-41; UT-77 and IT-37 stay with the 3 Dec tests); the 5 Dec test files got ids UT-83 to UT-86 with numbered tests.
- **Results (6 Dec):** typecheck 0 errors, lint 0 errors (4 warnings), unit 455/455, integration 223/223 (+1 opt-in skipped), all 6 new migrations applied.

---

## 2026-12-05 — Sales tickets, synced assignments, multi-assignee escalations, multi-agent knowledge (partner commits `47aa1aa`, `96c1159`)
**Module:** M2, M7, M9, M10, M1, M8   **Author:** Ahmed Mujtaba (entry written on 6 Dec from the commits)
**Files (main ones):** `src/lib/tools/builtin-tools.ts` (`create_sales_ticket`), `app/api/sales-tickets/settings/route.ts`, `src/components/dashboard/sales-ticket-settings-modal.tsx`, `src/lib/assignment-sync.ts`, `src/lib/escalation.ts`, `src/lib/knowledge-agents.ts`, `src/lib/slack-webhook.ts`, migrations `20261205120000_sales_ticket_tool_custom_fields_and_statuses`, `20261205150000_escalation_multi_assignees`, `20261205220000_knowledge_source_multi_agents`; tests UT-81, UT-83 to UT-86

**Added:**
- **`create_sales_ticket` AI action (M2):** when a customer wants to buy something, place an order or get a quote, the AI collects name, email/phone, product, quantity/budget and the workspace's own custom fields, asks the customer to confirm, then creates a **SALES** ticket. Tickets now have a type (SUPPORT/SALES), custom fields, custom statuses and a phone number; the workspace sets its sales fields and statuses in a settings dialog.
- **Synced assignments (M7/M9):** the person handling a conversation's escalation is also the assignee of its ticket (and the other way round), in both directions without loops.
- **Multi-assignee escalations (M9):** an escalation can have several assignees.
- **Multi-agent knowledge (M10):** one knowledge source can serve several AI agents (existing single-agent links were carried over).
- **Slack sharing (M8/M9):** the same Slack webhook can be used for lead and escalation alerts.
- **QA fixes:** assign-to automation checks the team member exists; invited agents skip setup after verifying; rate-limit dates in UTC; an OTP verification resumes the open widget conversation; a pending OTP is kept on follow-up messages; lead capture can wait for identity verification.

---

## 2026-12-05 — Speed, SEO and faster-feeling voice calls
**Module:** M7 (dashboard speed), public site SEO, M6 FE-6..8 (voice)   **Author:** Claude (with Muhammad Awais)
**Files:** `package.json`, `next.config.ts`, `tsconfig.json`, `.gitignore`, `README.md`, new `scripts/fast.mjs`, `scripts/bench-dev.mjs`, `scripts/page-weight.mjs`, `app/opengraph-image.tsx`, `app/{login,signup,forgot-password,reset-password,verify-email}/layout.tsx`; changed `app/layout.tsx`, `app/page.tsx`, `app/dashboard/layout.tsx`, `app/setup/page.tsx`, `app/widget/[widgetId]/page.tsx`, `src/lib/prisma.ts`, `src/lib/voice.ts`, `src/lib/voice-text.ts`, `src/lib/llm-runtime.ts`, `src/components/widget/use-voice-call.ts`, `app/api/widget/[widgetId]/voice/route.ts`; tests `tests/unit/voice.test.ts` (UT-67.05–UT-67.09), `tests/ui/voice-live.spec.ts`

**Speed (measured with `scripts/bench-dev.mjs`, 10 dashboard pages in Chrome, same test database):**
- **`npm run fast`** runs the production build locally (builds into `.next-prod` only when the code changed): pages load in **0.1–0.5 s** instead of 1.2–5.3 s in development; first visits 4.7 s in total instead of 40.5 s (8.6x), repeat visits 4.0 s instead of 20.8 s (5x); about 110 KB of JavaScript per page instead of 2.1 MB.
- **`npm run dev` uses Turbopack** (`dev:webpack` keeps the old one): the server starts in about 10 s instead of 26 s, first visits are about 20% faster. Turbopack's root is pinned to the app folder (the parent folder's own package-lock.json made it watch everything above).
- Heavy server-only libraries (LangChain, Pinecone, Stripe, mail, `pg`, …) are loaded at runtime instead of compiled into every route (`serverExternalPackages`): webpack dev start 26 s → 13 s.
- Opt-in query timing: `ASSISTDESK_LOG_QUERIES=1` prints every database query with its time. It showed the queries themselves are fast (Settings: 5 queries, ~30 ms); the remaining time in development is development-mode rendering.

**SEO:**
- Every page used to declare the home page as its canonical URL (set once in the root layout); each public page now has its own canonical, title and description (home, login, sign-up, forgot password).
- Private pages say `noindex`: dashboard, setup, verify email, reset password and the chat widget (robots.txt alone still lets a linked URL be listed).
- A generated preview image (`/opengraph-image`, 1200×630) for links shared on WhatsApp, LinkedIn, Slack and X.

**Voice calls (measured with the live call test, real Deepgram and Groq on free tiers):**
- **Quick acknowledgement:** three short phrases ("Okay.", "Sure.", "Got it.") are rendered once per server with Deepgram's REST API and cached; when the answer's audio hasn't started 300 ms after the caller stops, one plays at once. The caller now hears a response **about 0.43 s after their last word** (was ~1.3 s). It is not counted as the answer's first audio.
- Deepgram only speaks after a `Flush`, and the app flushed once at the end of the reply; it now flushes after each phrase (within Deepgram's 20-a-minute limit), and the first phrase may be a few words long ("Sure, I can help.").
- The speech connection is reopened (new token) at the start of a turn, in parallel with the AI, when Deepgram has closed it; before, that waited for the first phrase.
- The pause that ends the caller's turn is 200 ms (was 300; `ASSISTDESK_VOICE_ENDPOINTING_MS` to tune); the voice prompt asks for a short first sentence and uses at most 3 knowledge passages and 6 earlier messages (a shorter prompt, faster first word, and less of Groq's free per-minute token budget).
- **Honest measurement:** the time to the first audio is now measured from the caller's last word (from Deepgram's word timestamps), so it includes the pause detection it used to leave out. A breakdown is printed per turn. Measured on free tiers: end of turn ~430 ms after the last word, AI's first words ~550 ms later, speech ~300 ms later; **the answer itself is heard 1.3–1.5 s after the last word**.

---

## 2026-12-04 — Final cross-check: fixes after merging the 2 Dec backlog work
**Module:** M1, M2, M5, M7, M8, cross-cutting security   **Author:** Claude (with Muhammad Awais)
**Files:** `middleware.ts`, `src/lib/rate-limit.ts`, `src/lib/chatbot-widget.ts`, `app/widget/[widgetId]/page.tsx`, `app/api/widget/[widgetId]/messages/route.ts`, `src/components/widget/chatbot-widget-client.tsx`, `src/components/dashboard/chatbot-configuration-workspace.tsx`, `src/components/setup/setup-wizard.tsx`, `app/api/knowledge-sources/[id]/route.ts`, `src/lib/lead-list.ts`, 52 route handlers under `app/api` (request body guard), `scripts/e2e/e2e-all.mjs`; tests `tests/unit/final-fixes.test.ts` (UT-82), `tests/integration/final-fixes.int.ts` (IT-41), `tests/unit/middleware.test.ts` (UT-63.04), `tests/ui/setup-wizard.spec.ts`

Every claim in the 1–2 Dec entries was checked in the code (all present); these defects were found and fixed:

**Fixed:**
- **SEC-21 (rate limits):** `CF-Connecting-IP`, `Fly-Client-IP` and similar headers were trusted from any client, so anyone could pick their own sign-up/login rate-limit bucket. They are now used only when `ASSISTDESK_CLIENT_IP_HEADER` names one (behind a CDN); otherwise the rightmost `X-Forwarded-For` hop is used (UT-82).
- **FR-6.8:** the new "pill" style for system messages in the widget never showed, because an older branch caught them first.
- **FR-15.1:** the unsaved-changes warning on chatbot settings kept firing after a save and ignored six fields; it now compares every field with the last saved values. In the setup wizard it warned on every reload after step 1; it now warns only for edits on the current step that weren't saved yet.
- **SEC-35:** the Confirm/Cancel buttons are offered only while the AI handles the chat (not after a human took over), and disappear once pressed (IT-41.01).
- **Audit log:** a widget used from a site that isn't allowed was audited on every anonymous page load; it is now recorded at most once an hour per chatbot and site (IT-41.02).
- **BUG-15:** a JSON body of `null` crashed 52 route handlers with a 500; they now treat it as an empty body (IT-41.03). The knowledge-source PATCH refuses a non-string `agentId` with a 400 (IT-41.04).
- **UI-41:** the lead CSV export sorts by a unique last key, so 2,000-row batches can't repeat or skip a lead.
- **Dashboard access:** signed-out visitors to `/dashboard/*` now get a real 307 redirect to `/login` from the middleware, before any page or loading skeleton is rendered (before, the redirect was streamed inside a 200 page) (UT-63.04).

**Updated tests:** the setup-wizard browser tests and the end-to-end script follow the email verification link after sign-up (SEC-21) and verify invited users (SEC-17); the end-to-end script uses the current default model.

**Results (4 Dec):** typecheck 0 errors; lint 0 errors (5 warnings); unit 411/411; integration 212/212 (+1 opt-in skipped); end-to-end 133/133; browser 93 tests: every spec passes on a fresh database (the takeover tests can need their automatic retry). See VERIFICATION_REPORT §0.

---

## 2026-12-03 — M6 Automatic AI Feedback Loop & M1 Bidirectional WhatsApp Media
**Module:** M1 & M6   **Author:** Ahmed Mujtaba
**Files:**
- `src/lib/model-feedback.ts`, `src/lib/llm-runtime.ts`, `src/lib/agent-engine/model-chain.ts`, `src/lib/agent-engine/run-agent.ts`, `src/lib/conversation-runtime.ts`, `src/lib/ticket-workflow.ts`
- `app/api/widget/[widgetId]/feedback/route.ts`, `src/lib/analytics.ts`, `src/components/dashboard/analytics-improve-workspace.tsx`, `src/components/dashboard/chats-workspace.tsx`
- `src/lib/uploads.ts`, `src/lib/voice.ts`, `src/lib/document-extract.ts`, `src/lib/integrations/whatsapp.ts`, `src/lib/integrations/whatsapp-media.ts`, `src/lib/integrations/channel-inbound.ts`, `src/lib/integrations/channel-outbound.ts`, `app/api/integrations/whatsapp/webhook/[integrationId]/route.ts`, `app/api/chat-attachments/route.ts`, `src/components/widget/chatbot-widget-client.tsx`
- tests `tests/unit/feedback-and-whatsapp-media.test.ts` (`UT-80.01`–`UT-80.04`), `tests/integration/feedback-and-whatsapp-media.int.ts` (`IT-40.01`–`IT-40.02`)
**Added:**
- **M6 FE-3 Automatic Feedback Loop:** Added workspace-scoped Laplace-smoothed model ranking from customer 👍/👎 feedback (`getPreferredManagedModels` wired into `llm-runtime.ts`, `run-agent.ts`, `model-chain.ts`, `conversation-runtime.ts`, `ticket-workflow.ts`, with cache invalidation on new ratings). Thumbs-down ratings now automatically re-open `AiInteraction.reviewedAt`, record `WEAK_REPLY_FLAGGED` session timeline events, raise `WEAK_AI_REPLY` dashboard notifications, and expose model/review status + mark-reviewed toggles on `/dashboard/analytics/improve`.
- **M1 FE-3 Bidirectional WhatsApp Media:** Added inbound WhatsApp `image`, `document`, and `audio`/voice-note parsing (`parseWhatsAppMessages`), Cloud API media download + attachment storage (`storeUploadBuffer`, including audio `.mp3`/`.ogg`/`.m4a`/`.wav`/`.webm`/`.amr`), Deepgram pre-recorded voice-note transcription (`transcribeAudioBuffer`), document & image OCR/text extraction (`extractImageText`), native outbound WhatsApp media delivery (`uploadWhatsAppMedia` + `sendWhatsAppMedia` in `deliverWhatsAppAttachments`), automatic outbound Deepgram TTS voice-note replies (`synthesizeVoiceNoteBuffer` when inbound was a voice note), and audio attachment playback/upload in Chats and Widget UIs.

---

## 2026-12-03 (Medium Batch 2) — M11 Public API Write Endpoints & Custom Roles Expansion, M9 Skill-Based Routing & M2 Appointment Reminders/`.ics`
**Module:** M2, M9 & M11   **Author:** Ahmed Mujtaba
**Files:**
- `prisma/schema.prisma`, `prisma/migrations/20261203220000_skills_routing_and_appointment_reminders/migration.sql`
- `src/lib/api-keys-public.ts`, `src/lib/public-api.ts`, `src/lib/public-api-spec.ts`, `app/api/v1/tickets/[id]/route.ts`, `app/api/v1/knowledge/route.ts`, `app/api/v1/knowledge/[id]/route.ts`, `app/api/v1/webhooks/route.ts`, `app/api/v1/webhooks/[id]/route.ts`
- `src/lib/permissions.ts`, `src/components/dashboard/roles-workspace.tsx`, and 51 workspace API routes & dashboard pages migrated from `requireRole`/`hasRole` to `requirePermission`/`can`
- `src/lib/escalation-routing.ts`, `src/lib/escalation.ts`, `app/api/escalations/alerts/route.ts`, `src/components/dashboard/escalation-alerts-section.tsx`, `app/api/users/[id]/route.ts`, `app/dashboard/users/page.tsx`, `src/components/dashboard/users-workspace.tsx`
- `src/lib/mailer.ts`, `src/lib/tools/appointments-math.ts`, `src/lib/tools/appointments.ts`, `src/lib/background-jobs.ts`, `app/api/appointments/settings/route.ts`, `app/api/appointments/[id]/route.ts`, `src/components/dashboard/tools/appointments-workspace.tsx`
- tests `tests/unit/medium-batch-2.test.ts` (`UT-79.01`–`UT-79.04`), `tests/integration/medium-batch-2.int.ts` (`IT-39.01`–`IT-39.04`), `tests/unit/audit-and-permissions.test.ts`, `tests/integration/custom-roles.int.ts`
**Added:**
- **M11 Public API Write Endpoints:** Added `PATCH /api/v1/tickets/{id}`, `GET/POST /api/v1/knowledge`, `GET/PATCH/DELETE /api/v1/knowledge/{id}`, `GET/POST /api/v1/webhooks`, `PATCH/DELETE /api/v1/webhooks/{id}`, new API scopes (`knowledge:read`, `knowledge:write`, `webhooks:read`, `webhooks:write`), audit trails, and OpenAPI 3.1 schema definitions.
- **M11 Expanded Custom Roles:** Expanded `PERMISSIONS` from 11 to 19 granular permissions (`tickets.delete`, `contacts.manage`, `analytics.view`, `agents.manage`, `chatbots.manage`, `integrations.manage`, `team.manage`, `settings.manage`) and replaced hardcoded role gates across dashboard routes & pages.
- **M9 Skill-Based Routing:** Added `User.skills`, `WorkspaceSetting.escalationSkillRules`, `SKILL_BASED` routing mode with keyword matching + round-robin tiebreaking and generalist fallback, skill rules UI in `EscalationAlertsSection`, and skill tagging on Users.
- **M2 Appointment Reminders & `.ics`:** Added configurable `WorkspaceSetting.appointmentReminderMinutes`, idempotent background email reminder sweep (`sendAppointmentReminders` in `runBackgroundJobs()`), and RFC 5545 `.ics` calendar export via `GET /api/appointments/[id]?format=ics`.

---

## 2026-12-03 (Medium Batch 1) — M1 Widget UX (`FR-17.x`), M5 Multi-Instance Scaling (`PER-3`) & Email OTP Linking (`SEC-31`), M10 Cloud KB Storage & Scanned PDF OCR
**Module:** M1, M5 & M10   **Author:** Ahmed Mujtaba
**Files:**
- `prisma/schema.prisma`, `prisma/migrations/20261203180000_kb_cloud_widget_presence_otp/migration.sql`
- `src/lib/uploads.ts`, `src/lib/knowledge-indexing.ts`, `src/lib/document-extract.ts`, `app/api/knowledge-sources/route.ts`, `app/api/knowledge-sources/[id]/route.ts`, `app/api/knowledge-sources/bulk/route.ts`
- `src/lib/realtime.ts`, `src/lib/visitor-presence.ts`, `app/api/chat-sessions/events/route.ts`
- `src/lib/mailer.ts`, `src/lib/session-memory.ts`, `src/lib/widget-session.ts`, `app/api/widget/[widgetId]/verify/route.ts`, `app/api/widget/[widgetId]/messages/route.ts`, `app/api/widget/[widgetId]/stream/route.ts`
- `src/lib/chat-session-list.ts`, `app/api/chat-sessions/[id]/context/route.ts`, `app/api/chat-sessions/[id]/messages/route.ts`, `src/components/widget/chatbot-widget-client.tsx`, `src/components/dashboard/chats-workspace.tsx`
- tests `tests/unit/medium-batch-1.test.ts` (`UT-78.01`–`UT-78.03`), `tests/integration/medium-batch-1.int.ts` (`IT-38.01`–`IT-38.03`)
**Added:**
- **M10 Cloud Storage & OCR:** Added `KnowledgeSource.storageUrl` backed by Cloudinary uploads (`uploadBufferToCloud`, `deleteCloudUploadByUrl`), automatic remote buffer fetching during re-index when local storage is missing, and scanned-PDF OCR fallback (`encodeRawPixelsToPng`, `extractImages`, supporting Vision LLMs, OCR.space, and custom OCR endpoints).
- **M5 `PER-3 / OPS-09` Multi-instance Scaling:** Added PostgreSQL `LISTEN/NOTIFY` event bus broadcasting in `realtime.ts` and throttled `ChatSession.visitorLastSeenAt` persistence + cross-instance `listOnlineVisitorSessions`.
- **M5 `SEC-31` Visitor Email OTP:** Added 6-digit email OTP verification before linking an unverified website visitor to an existing customer record (`/api/widget/[widgetId]/verify`, `sendVisitorOtpEmail`, inline OTP verification card in `ChatbotWidgetClient`).
- **M1 `FR-17.x` Widget Polish:** Team-availability status indicator (`bg-emerald-400` vs AI-only `bg-sky-300`), bidirectional `teamReadAt`/`visitorReadAt` read receipts (`Delivered` → `Seen`), and distinct AI Assistant vs Human Agent message styling.

---

## 2026-12-03 — Small (`S`) backlog completion: onboarding KB requirement, billing period usage, isolated billing browser test, Tickets advanced filters, user profile avatar, HubSpot background retry, audit retention & cleanup (`FR-3.6`, `FR-5.4`, `OPS-03`, `OPS-10`)
**Module:** M1, M3, M7, M10, M11 & Tooling   **Author:** Ahmed Mujtaba
**Files:**
- `package.json`, `package-lock.json` (`OPS-03`)
- `prisma/schema.prisma`, `prisma/migrations/20261203120000_user_avatar_and_audit_retention/migration.sql`
- `src/components/setup/setup-wizard.tsx`, `tests/ui/setup-wizard.spec.ts` (`FR-3.6`)
- `src/lib/billing.ts`, `app/api/billing/route.ts`, `tests/ui/billing.spec.ts`, `tests/ui/README.md`, `M3_SUBSCRIPTION_PAYMENT.md`
- `src/components/dashboard/tickets-client.tsx`, `tests/ui/tickets.spec.ts` (`FR-5.4`)
- `app/api/profile/avatar/route.ts`, `app/dashboard/layout.tsx`, `app/dashboard/profile/page.tsx`, `src/components/dashboard/dashboard-sidebar.tsx`, `src/components/dashboard/profile-form.tsx`
- `src/lib/connectors.ts`, `src/lib/audit.ts`, `src/lib/background-jobs.ts`, `app/api/settings/route.ts`, `app/dashboard/settings/page.tsx`, `src/components/dashboard/settings-workspace.tsx`, `M11_INTEGRATIONS_CUSTOMIZATION.md`
- `scripts/e2e/seed-demo.mjs` (`OPS-10`)
- `REMAINING_WORK.md`
- tests `tests/unit/small-backlog-fixes.test.ts` (`UT-77.01`–`UT-77.05`), `tests/integration/small-backlog-fixes.int.ts` (`IT-37.01`–`IT-37.02`)
**Added:**
- `User.avatarUrl` (`String?`), `POST` / `DELETE /api/profile/avatar` (2 MB PNG/JPG/GIF/WebP via `storeUpload` under `avatars` with audit events `profile.avatar_updated` / `profile.avatar_removed`), avatar upload/remove UI in `ProfileForm`, and avatar rendering with initials fallback in `DashboardSidebar`.
- Collapsible `Filters` toggle and `role="region" aria-label="Advanced filters"` panel on Tickets (`FR-5.4`) alongside quick filter controls.
- `billing.ts` `usagePeriodStart(subscription, now)` so active paid monthly subscriptions count AI-reply usage from `currentPeriodStart` and yearly subscriptions step monthly from `currentPeriodStart`, falling back to UTC month start on Free/Trialing.
- `UI-BIL-04` browser test in `tests/ui/billing.spec.ts` operating on an isolated throwaway workspace for Growth/Business checkout, Cancel, and Keep plan checks.
- Background jobs wired into `runBackgroundJobs()`: `retryPendingHubSpotSyncs` (auto-sync retry sweep for connected HubSpot integrations) and `purgeExpiredAuditLogs` (using configurable `WorkspaceSetting.auditRetentionDays`, `7..3650` days or unlimited via Settings UI & `/api/settings`).
**Removed / Fixed:**
- Uninstalled unused `@stripe/stripe-js` and `@deepgram/sdk` packages (`OPS-03`).
- Removed `"Skip for now"` on Step 3 (Knowledge Base) of `SetupWizard` so URLs, manual knowledge text, or prior saved sources are required before advancing (`FR-3.6`).
- Removed obsolete PGlite 500-retry loop from `scripts/e2e/seed-demo.mjs` (`OPS-10`) and synced `M3_SUBSCRIPTION_PAYMENT.md` / `M11_INTEGRATIONS_CUSTOMIZATION.md`.
**Documented Decisions (SRS/SDS deviations):**
- M1 `FR-8.1`: Full multi-tab agent configuration workspace is retained in place of a side drawer for richer tool/prompt/knowledge editing.
- M1 Agent delete & M10 `FE-3` knowledge delete: Immediate hard delete with transactional cascades and audit logging is retained in place of SDS soft-delete flags (`DELETED` state).
- M3 Over-limit workspaces: Soft-cap retention on downgrade — existing seats/items/usage stay intact while creating new items above the plan cap is blocked.

---

## 2026-12-02 (pass 2) — Remaining M1/M2/M4/M5/M7/M8 UX, validation & API hardening (UI-39, UI-41, UI-42, FR-11.1, SEC-35, FR-2/4, FR-6.8, FR-15.1, USE-2, UI-23, BUG-15)
**Module:** M1, M2, M4, M5, M7, M8 & API Input Validation   **Author:** Ahmed Mujtaba
**Files:**
- `src/lib/contact-list.ts`, `app/api/contacts/route.ts`, `app/dashboard/contacts/page.tsx`, `src/components/dashboard/contacts-workspace.tsx`
- `src/lib/lead-list.ts`, `app/dashboard/leads/page.tsx`, `src/components/dashboard/leads-workspace.tsx`
- `src/lib/analytics.ts`, `src/components/dashboard/analytics-overview-workspace.tsx`
- `src/lib/lead-form.ts`, `app/api/widget/[widgetId]/messages/route.ts`, `src/components/widget/chatbot-widget-client.tsx`
- `src/lib/use-unsaved-changes.ts`, `app/login/page.tsx`, `src/components/setup/setup-wizard.tsx`, `src/components/dashboard/chatbot-configuration-workspace.tsx`, `src/components/dashboard/profile-form.tsx`
- `src/lib/request-body.ts`, `app/api/ai-agents/route.ts`, `app/api/chatbots/route.ts`, `app/api/canned-responses/route.ts`, `app/api/tickets/route.ts`, `app/api/tickets/bulk/route.ts`, `app/api/tickets/[id]/route.ts`, `app/api/tickets/[id]/messages/route.ts`
- tests `tests/unit/backlog-batch-2.test.ts` (`UT-76.01`–`UT-76.06`), `tests/integration/backlog-batch-2.int.ts` (`IT-36.01`–`IT-36.04`)
**Added / Fixed:**
- **UI-39:** Added page/pageSize pagination and a `Hide anonymous visitors` toggle to `/dashboard/contacts`, `loadContactList`, and `GET /api/contacts`.
- **UI-41:** Filtered `loadLeadList` `statusCounts` by active filters, added the chatbot filter select on `/dashboard/leads`, and batched `exportLeadsCsv` across pages up to 50,000 rows.
- **UI-42 & FR-11.1:** Applied `channel` filtering to `contacts`, `tickets`, `feedback`, and `takeovers` in `loadAnalyticsReports` and `loadImprovementAreas` (with higher limits); added 30 s visibility-aware KPI polling on `AnalyticsOverviewWorkspace`.
- **SEC-35, USE-2 & FR-6.8:** Returned active `pendingConfirmation` in `/api/widget/[widgetId]/messages` and added **Confirm** / **Cancel** action buttons in `ChatbotWidgetClient`; added live per-field lead validation (`validateLeadFieldValue`); styled `SYSTEM` messages as centered timeline pills.
- **FR-2/4, UI-23, FR-15.1 & BUG-15:** Added debounced live inbox prefix checks and inline validation in `setup-wizard.tsx`, `app/login/page.tsx`, and `chatbot-configuration-workspace.tsx`; added `useUnsavedChanges` `beforeunload` warning; added `readJsonObject` across write API routes.

---

## 2026-12-02 — Remaining backlog sweep (SEC-14, M5 origin audit & timeouts, DATA-10, AI-07, FR-14.8, BUG-19/25/26/27, UI-24/32/37, A11Y-02/04/06, OPS-05, Docs)
**Module:** M1, M5, M7, M8 & Cross-cutting Security/Accessibility/Docs   **Author:** Ahmed Mujtaba
**Files:**
- `next.config.ts`, `src/lib/chatbot-widget.ts`, `app/widget/[widgetId]/page.tsx`
- `app/api/contacts/[id]/route.ts`, `src/lib/webhooks.ts`, `src/lib/background-jobs.ts`
- `src/lib/ticket-workflow.ts`, `src/lib/llm-runtime.ts`, `src/lib/conversation-runtime.ts`, `app/api/widget/[widgetId]/messages/route.ts`
- `prisma/schema.prisma`, `prisma/migrations/20261202120000_nullable_max_ai_messages_and_prompts_seeded/migration.sql`
- `app/api/chatbots/route.ts`, `src/lib/widget-conversation.ts`, `src/components/dashboard/chatbot-configuration-workspace.tsx`, `src/components/dashboard/chatbots-workspace.tsx`
- `app/api/tags/route.ts`, `app/dashboard/tickets/page.tsx`, `src/components/dashboard/tickets-client.tsx`
- `app/api/prompts/route.ts`, `app/api/prompts/[id]/route.ts`, `app/dashboard/prompts/page.tsx`
- `src/components/dashboard/agents-workspace.tsx`, `src/components/dashboard/inboxes-workspace.tsx`, deleted `src/components/dashboard/workspace-resource-overview.tsx`
- `src/components/setup/setup-wizard.tsx`, `src/components/dashboard/api-keys-workspace.tsx`, `src/components/dashboard/roles-workspace.tsx`, `src/components/dashboard/connectors-workspace.tsx`
- `app/globals.css`, `app/invoice/[token]/page.tsx`, `src/components/widget/chatbot-widget-client.tsx`, `src/components/widget/voice-call-panel.tsx`
- `AGENTS.md`, `ROADMAP.md`, `VERIFICATION_REPORT.md`, `REMAINING_WORK.md`, `CHANGELOG.md`
- tests `tests/unit/remaining-fixes.test.ts` (`UT-75.01`–`UT-75.10`)
**Fixed:**
- **SEC-14 & M5 widget origin audit:** Added `script-src 'self' 'unsafe-inline'` (with `'unsafe-eval'` outside production) to `appHeaders` and `widgetHeaders` CSP in `next.config.ts`; logged disallowed widget API/iframe origins via `recordAudit` (`widget.origin_denied`, category `access`, outcome `DENIED`).
- **DATA-10:** Contact erasure (`DELETE /api/contacts/[id]`) now reads erased leads inside the transaction and emits `lead.deleted` webhook events; added `purgeOldDeliveries({ olderThanDays: 30 })` to `src/lib/webhooks.ts` and wired it into `runBackgroundJobs()`.
- **AI-07 & BUG-25:** Added `\b` word boundaries to ticket priority and tag regexes in `src/lib/ticket-workflow.ts`; stripped synthetic `[Customer attached: ...]` notes from KB retrieval queries and short-circuits attachment-only turns cleanly in `src/lib/llm-runtime.ts` / `conversation-runtime.ts`.
- **FR-14.8:** Made `Chatbot.maxAiMessages` nullable (`Int?`) so leaving the field empty sets unlimited AI replies (`null`); guarded widget reply checks against `null`.
- **BUG-26, BUG-27, UI-32, UI-37:** Added `MANAGER` role enforcement to `POST /api/tags`; hid row and bulk Delete ticket actions in the UI below Manager; added `WorkspaceSetting.promptsSeeded` so deleting all prompt templates never re-seeds defaults; added empty-workspace vs empty-search messaging on Agents and Inboxes; removed dead `workspace-resource-overview.tsx`.
- **BUG-19, UI-24 & A11Y-02/04/06:** Preserved custom system prompts on Agent Name changes and removed saved URLs incrementally in `setup-wizard.tsx`; added remove buttons to URL/domain chips; linked labels with `htmlFor`/`id` across `setup-wizard.tsx`, `api-keys-workspace.tsx`, `roles-workspace.tsx`, and `connectors-workspace.tsx`; added `inert` + `aria-hidden` to closed Agents drawer; raised dark `--color-slate-500` theme token to `#94a3b8` and light-surface labels to `text-slate-600` for WCAG AA contrast.
- **OPS-05 & Docs:** Updated `AGENTS.md` Next.js 15 docs pointer, added final-phase section to `ROADMAP.md`, synced `VERIFICATION_REPORT.md` M5/M7/M8/M2/§5.2 statuses, and removed completed entries from `REMAINING_WORK.md`.

---

## 2026-12-01 — High-priority security & validation fixes (SEC-21, SEC-17, SEC-32, SEC-28/33/34, SEC-29, BUG-14, BUG-15, DATA-07)
**Module:** Cross-cutting Security & M1/M2/M5/M8   **Author:** Ahmed Mujtaba
**Files:**
- `src/lib/auth.ts`, `src/lib/rate-limit.ts`, `app/api/auth/signup/route.ts`, `app/api/auth/verify/route.ts`, `app/api/auth/logout/route.ts`, `app/signup/page.tsx`, `app/setup/page.tsx`, `app/dashboard/layout.tsx`
- `app/api/profile/route.ts`, `src/components/dashboard/profile-form.tsx`, `app/api/users/route.ts`
- `app/api/contacts/[id]/route.ts`, `src/components/dashboard/contact-detail-workspace.tsx`
- `src/lib/safe-fetch.ts`, `src/lib/webhooks.ts`, `src/lib/tools/http-tool.ts`
- `src/lib/uploads.ts`, `app/api/uploads/[folder]/[file]/route.ts`, `src/lib/chat-session-list.ts`, `src/lib/widget-conversation.ts`, `src/lib/integrations/channel-outbound.ts`
- `app/api/ai-agents/[id]/automations/route.ts`, `app/api/settings/route.ts`, `app/api/knowledge-sources/route.ts`, `app/api/knowledge-sources/[id]/route.ts`, `app/api/inboxes/route.ts`
- `prisma/schema.prisma`, `prisma/migrations/20261201120000_integration_webhook_secret_index/migration.sql`
- tests `tests/unit/security-p1-fixes.test.ts` (`UT-74`), updated `UT-55.13`, `UT-69.02`, `IT-15.01`, `IT-32.01`, `IT-32.03`, `UI-AUTH-04`
**Fixed:**
- **SEC-21:** Signup no longer issues a session cookie prior to email verification; `getCurrentSession()` rejects unverified users across APIs unless `{ allowUnverified: true }` is passed for layout/setup/logout redirects; `/setup` enforces verification; `/api/auth/verify` routes verified accounts dynamically to `/setup` or `/dashboard`; `getRequestIp` validates IPs, resolves the rightmost untrusted proxy hop in `X-Forwarded-For`, and respects `ASSISTDESK_TRUST_PROXY=false`.
- **SEC-17:** Changing an account's email in Profile resets `isEmailVerified` to `false`, revokes active sessions, and sends a verification email; invited users created via `/api/users` start unverified (`isEmailVerified: false`) and receive a verification link.
- **SEC-32:** `PATCH /api/contacts/[id]` enforces `requireRole(session.user, "MANAGER")` when modifying customer AI memory (`body.memory !== undefined`), and the UI hides AI memory edit/clear actions below Manager.
- **SEC-28 / SEC-33 / SEC-34:** Added `resolvePublicAddress`, `createPinnedLookup`, and `pinnedRequest` in `src/lib/safe-fetch.ts` using Node `http`/`https` custom DNS `lookup` pinning; updated `safeFetch`, `webhooks.ts`, and `tools/http-tool.ts` to share DNS-rebinding protection.
- **SEC-29:** Added HMAC-SHA256 signed expiring links (`signUploadUrl`, `verifySignedUploadUrl`) for `/api/uploads/attachments/*` with `403` rejection on missing/invalid/expired signatures and `Cache-Control: private, no-store`; re-signs local attachment URLs when serializing widget/dashboard messages and channel outbound links.
- **BUG-14 / BUG-15 / DATA-07:** Wrapped `/api/inboxes` and `/api/users` writes in `prisma.$transaction` with `P2002` mapped to `409 Conflict`; added guarded JSON object/type validation to `/api/ai-agents/[id]/automations`, `/api/settings`, and `/api/knowledge-sources`; added `@@index([webhookSecret])` on `Integration`.

---

## 2026-11-21 — Zustand and TanStack Query on the knowledge base list (SRS CON-2)
**Module:** M10 / SRS CON-2   **Author:** Claude (with Muhammad Awais)
**Files:** new `src/components/providers/query-provider.tsx`, `src/lib/stores/knowledge-list-store.ts`; changed `app/dashboard/layout.tsx`, `src/components/dashboard/knowledge-base-client.tsx`; tests `tests/unit/knowledge-list-store.test.ts` (UT-73), `tests/ui/knowledge-base.spec.ts` (UI-KB-08)

**Updated:**
- **TanStack Query** (one client for the dashboard): the knowledge base list is a query. It starts from the server-rendered list, refetches every 4 s while something is indexing (this replaces the hand-written polling), when the tab regains focus and after changes; bulk re-index/delete is a mutation that updates the list at once and then refetches the real statuses.
- **Zustand**: the table's search, filters, sort, page size and page are a store kept for the browser tab, so opening a source and coming back (or reloading) keeps the same view. It is restored after hydration, so the server and browser render the same first frame.
- Both libraries were installed but unused since the start (DOC-03); they are now used where they help, and the rest of the dashboard keeps server components and plain state.

---

## 2026-11-20 — Escalation alerts by email and Slack, and round-robin routing
**Module:** M9 (with M8's notifier)   **Author:** Claude (with Muhammad Awais)
**Files:** new `src/lib/escalation-alerts.ts`, `src/lib/escalation-routing.ts`, `src/lib/slack-webhook.ts` (moved out of `leads.ts`), `app/api/escalations/alerts/route.ts`, `app/api/escalations/alerts/test/route.ts`, `src/components/dashboard/escalation-alerts-section.tsx`, migration `20261120120000_escalation_alerts_routing`; changed `prisma/schema.prisma`, `src/lib/escalation.ts`, `src/lib/leads.ts`, `app/api/leads/settings/route.ts`, `src/components/dashboard/escalation-settings-workspace.tsx`, `escalations-workspace.tsx`, `chats-workspace.tsx`; tests `tests/unit/escalation-routing-alerts.test.ts` (UT-72), `tests/integration/escalation-routing.int.ts` (IT-35), `tests/ui/escalations.spec.ts` (UI-ESC-05)

**Added:**
- **Alerts outside the dashboard:** on the Escalation settings page, a list of up to 10 emails and a Slack incoming webhook (stored encrypted, shown masked). New escalations alert them, or only high and urgent ones if chosen; escalations nobody accepted in time always alert. Each alert names the customer, channel, priority, reason and who owns it, with a link. A **Send a test alert** button reports each channel. A failing channel raises one dashboard warning an hour. Alerts are sent in the background so the customer's reply never waits for them.
- **Round-robin routing:** "Shared queue" (as before) or "Round-robin". Round-robin assigns each new escalation to the next person in turn: everyone who handles conversations, or the people chosen, and by default only those online now. If nobody is available it waits in the shared queue. The person picked is emailed. It stays *waiting* until they accept, so the response time still applies and anyone can step in. Two escalations opened at the same moment go to different people (the settings row is locked while picking).
- The queue shows "Assigned to X, not accepted yet" for these; the conversation timeline shows "Assigned by round-robin". Missed response times and refund requests also got timeline labels.

**Updated:** the Slack sender used by lead alerts moved to `src/lib/slack-webhook.ts` and is shared.

---

## 2026-11-20 — Refunds approved by the team, and invoice links
**Module:** M2 (FE-1), with M11 (Shopify connector, permissions)   **Author:** Claude (with Muhammad Awais)
**Files:** new `src/lib/refunds.ts`, `src/lib/store-orders.ts`, `src/lib/order-invoices.ts`, `app/api/refund-requests/route.ts`, `app/api/refund-requests/[id]/route.ts`, `app/api/refund-requests/settings/route.ts`, `app/dashboard/refunds/page.tsx` + `loading.tsx`, `src/components/dashboard/tools/refunds-workspace.tsx`, `app/invoice/[token]/page.tsx`, `src/components/invoice/print-button.tsx`, migration `20261119120000_refunds_and_invoices`; changed `prisma/schema.prisma`, `src/lib/connectors.ts`, `src/lib/tools/builtin-tools.ts`, `src/lib/permissions.ts`, `src/lib/sample-workspace.ts`, `src/components/dashboard/dashboard-config.ts`, `dashboard-sidebar.tsx`, `dashboard-route-skeleton.tsx`, `connectors-workspace.tsx`, `app/robots.ts`; tests `tests/unit/refunds-invoices.test.ts` (UT-71), `tests/integration/refunds-invoices.int.ts` (IT-34), `tests/ui/refunds.spec.ts` (UI-REF-01, UI-REF-02), counts updated in IT-01.01, IT-25.01, the tool-admin test and UT-54.03

**Added:**
- **`request_refund` AI action:** asks the customer to confirm, checks that the order is theirs (email or phone must match), that it isn't cancelled or already refunded, that it is inside the refund window (default 30 days) and that there is no open request for it. It then creates a **pending refund request**, notifies the team and records it on the conversation. The AI is told never to say the refund is approved. **The AI never moves money.**
- **Refunds page** (Main group of the sidebar): waiting / decided / all, search, Approve or Decline with an optional note. Deciding needs the new **`refunds.approve`** permission (managers and above; custom roles can add or remove it). Admins set the refund window.
  - Shopify order: approving refunds it in Shopify (Shopify calculates what can be refunded; the customer is emailed by Shopify). A failure is kept as "Store refund failed" with the reason and can be retried or declined; a token without `write_orders` no longer marks the whole connector broken.
  - No store: approving marks it "Approved, pay out manually".
  - The customer is told the outcome in the conversation if it is still open, otherwise by email. Every decision is audited.
- **`get_invoice` AI action and invoice page:** for the customer's own order (Shopify, or the sample store in demos), the AI shares a link to a printable invoice (`/invoice/<token>`, 24 random bytes, works for 30 days, not indexed, no referrer) with lines, subtotal, tax and total, and a **Print / Save as PDF** button. Sample-store invoices are marked as sample data. Expired links show a short message.
- The sample workspace now includes one pending refund request (no conversation or email attached, so deciding it messages nobody).

**Notes:** the sample store (used for demo orders and invoices) is off in production unless `ASSISTDESK_SAMPLE_STORE=true`. Existing agents need the two new actions switched on in their Actions tab.

---

## 2026-11-19 — Knowledge base table: bulk actions, upload progress, .doc files
**Module:** M10 (FR-10.1, FR-10.2, FR-10.6)   **Author:** Claude (with Muhammad Awais)
**Files:** new `app/api/knowledge-sources/bulk/route.ts`, `src/types/word-extractor.d.ts`, `tests/fixtures/returns-policy.doc` (saved by Microsoft Word); dependency `word-extractor@1`; changed `src/components/dashboard/knowledge-base-client.tsx`, `src/components/dashboard/dashboard-config.ts`, `src/lib/document-extract.ts`, `src/lib/knowledge-file-types.ts`; tests `tests/unit/knowledge-doc.test.ts` (UT-70), `tests/integration/knowledge-bulk.int.ts` (IT-33), `tests/ui/knowledge-base.spec.ts` (UI-KB-06, UI-KB-07), `tests/unit/knowledge-ingestion.test.ts` (UT-13.01)

**Added:**
- **Bulk actions (FR-10.6):** a checkbox on every row and a "select all on this page" box (shown half-ticked when only some are selected). A bar shows how many are selected with **Re-index**, **Delete** (with a confirmation) and **Clear selection**. `POST /api/knowledge-sources/bulk` (`knowledge.manage`, at most 100 at a time) only touches the caller's workspace, removes vectors and stored files with each source, and writes one audit entry.
- **Upload progress (FR-10.2):** files are sent with XMLHttpRequest, so the dialog shows a progress bar and the percentage, then "Indexing…" while the file is read.
- **Word .doc files (FR-10.2):** legacy Word 97–2003 documents are read with `word-extractor` (pure JavaScript), alongside PDF, .docx, HTML and text.
- **Sidebar (FR-10.1):** Knowledge Base moved from Setup to the AI group, after AI Agents.

**Notes:** uploaded knowledge files are still stored on the server's volume (not cloud storage).

---

## 2026-11-19 — Chats reply box: attachments, emoji, online dot, avatars
**Module:** M7 (FR-6.1, FR-6.2, FR-6.6, FR-6.7), M5   **Author:** Claude (with Muhammad Awais)
**Files:** new `src/lib/visitor-presence.ts`, `src/lib/emoji-set.ts`, `app/api/chat-attachments/route.ts`; changed `src/components/dashboard/chats-workspace.tsx`, `app/api/chat-sessions/[id]/messages/route.ts`, `app/api/chat-sessions/events/route.ts`, `app/api/widget/[widgetId]/stream/route.ts`, `app/api/widget/[widgetId]/messages/route.ts`, `src/lib/integrations/channel-outbound.ts`, `src/lib/rate-limit.ts`, `src/components/widget/chatbot-widget-client.tsx`; tests `tests/unit/chats-reply.test.ts` (UT-69), `tests/integration/chats-reply.int.ts` (IT-32), `tests/ui/chats.spec.ts` (UI-CHT-04)

**Added:**
- **Attachments in replies (FR-6.6):** a paperclip button in the Chats reply box; up to 3 images, PDF, TXT or DOCX files of 5 MB each per reply (`POST /api/chat-attachments`, signed-in team members, 20 uploads a minute). A reply can be files only. The website widget shows them inline; WhatsApp and Slack customers get them as download links under the text.
- **Emoji (FR-6.7):** an emoji button with the same set as the widget, inserted where the cursor is.
- **Customer online dot (FR-6.2):** the widget's live connection checks in every few seconds; the Chats stream sends a `presence` event whenever the list of visitors with the chat open changes (gone for 30 s = offline). A green dot on the avatar, "Online now" in the conversation header, and "(online now)" after the name for screen readers. Website and voice conversations only (other channels can't tell).
- **Avatars (FR-6.1):** initials with a stable colour per customer in the list and the conversation header.

**Fixed:** the dot was first announced before the customer's name by screen readers ("Online now, Visitor"); it is now announced after it.

**Notes:** presence is kept in memory per server process (like the live updates); with several instances a visitor on another instance shows as offline until they write.

---

## 2026-11-18 — First live voice calls; Groq's retired Llama models replaced
**Module:** M6 (FE-1, FE-5, FE-6), M5   **Author:** Claude (with Muhammad Awais)
**Files:** `src/lib/agent-config.ts`, `src/lib/llm-runtime.ts`, `src/lib/llm-stream.ts`, `src/lib/agent-engine/model-chain.ts`, `src/lib/conversation-runtime.ts`, `src/lib/demo-data.ts`, `src/components/widget/use-voice-call.ts`, `prisma/schema.prisma`, migration `20261118120000_groq_retired_llama`; new `scripts/voice/make-test-question.mjs`, `tests/ui/voice-live.spec.ts` (UI-VOI-02), `tests/unit/groq-models.test.ts` (UT-68); `tests/unit/agent-and-integration-config.test.ts` (UT-07.08)

**Fixed:**
- **Groq retired its Llama models** (`llama-3.3-70b-versatile`, `llama-3.1-8b-instant`: "model not found"). The managed and own-key Groq lists now offer **Qwen 3.8 27B (fastest, the new default)**, GPT-OSS 120B and GPT-OSS 20B. A migration moves existing agents (including the setup wizard's and the demo agent) to Qwen 3.8, and agents saved later with an old model id are mapped on the fly.
- **Reasoning models answer at once:** Groq requests send `reasoning_effort: "none"` for Qwen 3 and `"low"` for GPT-OSS (streamed, non-streamed and LangGraph calls). Measured first word: Qwen ~100–500 ms, GPT-OSS ~400–950 ms.
- **Callers were cut off at the start:** recording only began once the Deepgram connection was open, so words said right after pressing Call were lost. Recording now starts as soon as the microphone is granted and the audio is held until the connection opens.
- **Groq free-tier budget:** Groq counts each request's whole `max_tokens` against a per-minute output budget (Qwen 3.8: 1,000 tokens a minute). Calls now ask for at most 200 tokens (`VOICE_MAX_TOKENS`), and background jobs (summaries, customer memory, briefs) always use GPT-OSS 20B, so live replies keep Qwen's budget.

**Verified live (first real calls, nothing simulated):** UI-VOI-02 plays a recorded question (made with Deepgram's own speech) as the microphone; Deepgram transcribed "What is your return policy?", the agent answered from the knowledge base, and the answer was spoken. On the local dev server with free tiers: end of speech to first audio **1.1–2.8 s**; the server's own time to the first word **0.5–1.5 s** (Groq Qwen 3.8). Production (pre-built, no dev compilation) should be faster; under 500 ms reliably needs Groq's paid tier.

**Notes:** headless Chrome's fake microphone (`--use-file-for-fake-audio-capture`) gives only silence, so the live test feeds the recording through Web Audio instead; the recording lives in `tests/ui/.auth/` because Playwright empties `test-results/`.

---

## 2026-11-18 — Voice calls in the website widget (Deepgram speech in and out)
**Module:** M6 (FE-6, FE-7, FE-8), M1 (FR-16.6), M5 (FE-2), M9 (FE-2), M4   **Author:** Claude (with Muhammad Awais)
**Files:** new `src/lib/voice.ts`, `src/lib/voice-text.ts`, `src/lib/reply-stream-client.ts`, `app/api/widget/[widgetId]/voice/route.ts`, `src/components/widget/use-voice-call.ts`, `src/components/widget/voice-call-panel.tsx`, migration `20261118090000_voice_calls` (`Chatbot.voiceEnabled`, `AiInteraction.firstAudioMs`); changed `src/lib/llm-runtime.ts`, `src/lib/widget-conversation.ts`, `src/lib/widget-session.ts`, `src/lib/rate-limit.ts`, `src/lib/escalation-summary.ts`, `src/lib/analytics.ts`, `app/api/widget/[widgetId]/route.ts`, `app/api/widget/[widgetId]/messages/route.ts`, `app/api/chatbots/route.ts`, `app/api/analytics/export/route.ts`, `app/dashboard/chatbots/[id]/page.tsx`, `src/components/widget/chatbot-widget-client.tsx`, `src/components/dashboard/{chatbot-configuration-workspace,agent-configuration-workspace,analytics-overview-workspace,chats-workspace}.tsx`, `.env.example`, `DEPLOYMENT.md`; tests `tests/unit/voice.test.ts` (UT-67), `tests/integration/voice.int.ts` (IT-31), `tests/ui/voice.spec.ts` (UI-VOI-01), `tests/ui/streaming.spec.ts`

**Added:**
- **A call button in the website chat** (chatbot setting "Voice calls", needs `DEEPGRAM_API_KEY`). The visitor talks; the agent answers out loud; the call panel shows the live transcript, "answered in … ms", mute and end.
- **Speech in (FE-7):** the browser streams the microphone to Deepgram Nova-3 directly; a 300 ms pause (endpointing) or 1 s of silence (utterance end) ends the caller's turn. Talking over the agent stops it at once (barge-in).
- **The answer** goes through the same streamed AI pipeline as the chat, told to reply in one to three short spoken sentences.
- **Speech out (FE-8):** each finished phrase of the streamed reply is sent to Deepgram Aura-2 straight away, so the agent starts talking before the reply is complete; the raw audio is played back to back with Web Audio. Markdown, links and emojis are not read aloud.
- **Latency (FE-6):** the time from the end of the caller's speech to the first audio is measured in the browser, stored (`AiInteraction.firstAudioMs`), shown in the call panel and in Analytics ("Voice: first audio … median · p95"), and exported in the CSV.
- **Security:** the browser gets a 60-second Deepgram token from `POST /api/widget/{id}/voice`; the API key never leaves the server and no audio passes through AssistDesk. Starting calls (10 an hour per visitor) and renewing tokens are rate limited; latency reports are accepted only for replies in the caller's own call, once.
- **Conversations:** every call is its own **VOICE** conversation under the same customer as their chat (M5 FE-2), shown in Chats with the voice icon and a "Voice call started" event; the escalation brief says it was a call and uses its transcript (M9 FE-2). An abandoned call closes after 10 minutes.

**Fixed:** the streaming browser tests now check the stream itself (pieces sent by the server); the growing bubble is only expected when the model really sent several pieces (free models sometimes answer in one).

**Notes / follow-ups:**
- Needs a Deepgram account (free $200 credit, no card) and a key with Member permission, locally and on Railway. Tested so far with Deepgram simulated (unit, integration, and a browser test with simulated WebSockets and a generated microphone); a live test with the real key is next.
- The < 500 ms target depends on the model: the free OpenRouter models took 0.9–6 s to their first word on calls. With a Groq key the first audio should come in well under a second.
- OpenRouter's free daily quota ran out during testing (local and production share the key): add a Groq key or OpenRouter credits.

---

## 2026-11-17 — Streaming follow-ups: keep-alive, first word in Analytics, lead form; cooldown fix
**Module:** M5, M6 (FE-5), M4, M8   **Author:** Claude (with Muhammad Awais)
**Files:** new `src/lib/http-keep-alive.ts`; dependency `undici@7`; changed `instrumentation.ts`, `src/lib/llm-runtime.ts`, `src/lib/agent-engine/model-chain.ts`, `src/lib/model-health.ts`, `src/lib/analytics.ts`, `src/components/dashboard/analytics-overview-workspace.tsx`, `app/api/analytics/export/route.ts`, `app/api/widget/[widgetId]/lead/route.ts`, `src/components/widget/chatbot-widget-client.tsx`; tests UT-66.14–66.15, IT-30.05–30.06, UI-STR-03–04

**Added:**
- **Longer HTTPS keep-alive (40 s)** for the calls to the AI and embedding providers, set once at server start. Node closed idle connections after 4 s, so after a normal pause between messages every call paid a new TLS handshake. Measured against OpenRouter: after 6 / 20 / 45 s idle, 780 / 916 / 777 ms before and 457 / 460 / 447 ms after (no failed reuse).
- **Analytics shows the time to the first word:** median and p95 under "Avg. response time", a "First word" column per agent, and a "First word (ms)" column in the interactions CSV. Only streamed replies count; WhatsApp, Slack and email replies have no first word.
- **The answer after the lead form streams too:** when the visitor submits or skips the form, the answer to the question they asked before it appeared arrives word by word.

**Fixed:**
- **No AI replies while every keyed model was cooling down.** If all models the server has a key for were rate-limited at the same time, the "never empty the chain" rule kept only the keyless ones (Groq and Google on Railway), so nothing was called and visitors got the knowledge-base fallback for up to 2 minutes. Keyless models are now dropped first (UT-66.15 fails without the fix).
- The busy and retired model lists are shared by every route in the server process; before, each route could keep its own copy and re-discover the same 429.

---

## 2026-11-17 — Token streaming of AI replies, with latency work
**Module:** M5, M6 (FE-5), M2, M7   **Author:** Claude (with Muhammad Awais)
**Files:** new `src/lib/llm-stream.ts`, `src/lib/reply-stream-response.ts`, `src/lib/streaming-markdown.ts`, migration `20261117090000_ai_first_token_latency` (`AiInteraction.firstTokenMs`); changed `src/lib/llm-runtime.ts`, `src/lib/agent-engine/{model-chain,graph,run-agent}.ts`, `src/lib/conversation-runtime.ts`, `src/lib/widget-conversation.ts`, `src/lib/model-health.ts`, `src/lib/embeddings.ts`, `src/lib/knowledge-indexing.ts`, `src/lib/knowledge-runtime.ts`, `src/lib/agent-config.ts`, `app/api/widget/[widgetId]/messages/route.ts`, `app/api/ai-agents/[id]/playground/route.ts`, `src/components/widget/chatbot-widget-client.tsx`, `src/components/dashboard/agent-configuration-workspace.tsx`; tests `tests/unit/token-streaming.test.ts` (UT-66), `tests/integration/token-streaming.int.ts` (IT-30), `tests/ui/streaming.spec.ts` (UI-STR-01/02), `tests/unit/tools.test.ts` (UT-45.01), `tests/ui/chats.spec.ts`, `tests/ui/p1-fixes.spec.ts`

**Added:**
- **Token streaming (P2 #11).** The website chat and the Playground show the AI reply word by word while the model writes it. The words travel straight from the provider through the message request to the browser (one JSON object per line, `Accept: application/x-ndjson`); there is no detour through the database or the live-update stream. Clients that don't ask for it still get one JSON reply.
- Real streaming for every provider: OpenAI-compatible (Groq, OpenAI, OpenRouter), Anthropic, Google, and the tool-using LangGraph engine. If a model fails half-way, or writes text and then decides to call a tool, the text shown so far is withdrawn and the next model starts clean. Moderation labels from free routers ("User Safety: …") are held back for the first 24 characters and never shown.
- **Time to the first word** is measured for every streamed reply, stored in `AiInteraction.firstTokenMs`, written to the server log (`[latency] … first word after … ms`) and shown in the Playground ("First word … • Complete …"). Total and first-word times share one starting point.
- The browser paints the growing reply at most once per animation frame, and unfinished Markdown (`**bold`, `` `code ``, half-written links) is closed while it streams, so no stray asterisks flicker.

**Latency (measured on the demo with the real OpenRouter models):**
- **Rate-limited and slow models cool down for 2 minutes** (429, 503, timeouts). Before, every reply first waited for Gemma 4's 429 (about 350 ms). Retired models are still skipped for 6 hours.
- **Removed two retired free models** (Qwen 3.8 27B, Nemotron 3 Super; OpenRouter answers 404 "unavailable for free"), which cost a wasted round trip after every restart.
- **Question embeddings are cached** (1 hour, 500 questions) and shared while in flight: a repeated question's knowledge search went from 447–832 ms to 14 ms.
- **The embedding call starts as soon as the message is saved**, alongside lead capture, escalation and history loading, instead of after them.
- **Independent work runs in parallel:** history, plan limit, knowledge, customer memory and tools load together; the escalation check and the reply-mode decision run together; the knowledge search and the run record run together. The new-chat notification and the offline email wait until the visitor has their reply.

**Fixed:** UI-CHT-03 and UI-P1-01 depended on data left by earlier runs (seeded chats on the first page, the demo inbox's auto-reply state); both now set up what they need.

**Notes / follow-ups:**
- The biggest remaining wait is the model itself: OpenRouter's free models took 0.7–7.9 s to their first word. A Groq key (free tier) brings that to a few hundred milliseconds.
- Each new HTTPS connection costs about 300 ms (warm embedding call ≈ 470 ms, after 6 s idle ≈ 790 ms); Node closes idle connections after 4 s. Keeping them open longer needs the `undici` package (not installed yet).
- Production compression is skipped for the stream (`Cache-Control: no-transform`); the stream was verified on the dev server, not yet with `next start`.
- Lead-form submissions (the AI answers after the form) still reply in one piece.

---

## 2026-11-16 — Sample workspace with test logins for the live site
**Module:** operations (touches M1–M11 data)   **Author:** Claude (with Muhammad Awais)
**Files:** new `src/lib/sample-workspace.ts`, `app/api/admin/sample-workspace/route.ts`, `scripts/sample-workspace.mjs`, `tests/integration/sample-workspace.int.ts` (IT-29); `DEPLOYMENT.md`

**Added:** `node scripts/sample-workspace.mjs` (run in the host's console) creates "Northwind Gadgets (sample)" with one of everything (agent with automations and tools, chatbot, knowledge text, email channel, contact with a website chat and a WhatsApp chat, ticket, lead, escalation, appointment, custom role, canned response, tag, prompt template, disabled webhook, analytics rows) and two verified logins (Owner and Agent on the reserved `.test` domain). The passwords are generated on the server and printed only in the console. Running it again gives new passwords; `--delete` removes everything. The route requires `CRON_SECRET`.

---

## 2026-11-16 — Emails on Railway through Brevo (SMTP is blocked)
**Module:** M1, M8, operations   **Author:** Claude (with Muhammad Awais)
**Files:** `src/lib/mailer.ts`, `app/api/leads/settings/route.ts`, `src/components/dashboard/lead-settings-workspace.tsx`, `.env.example`, `DEPLOYMENT.md`, new `tests/unit/brevo-email.test.ts` (UT-65); `tests/unit/email-verification.test.ts` (UT-55.08 message)

**Fixed:** on Railway no verification email arrived ("[mailer] Failed to send verification email: Connection timeout"). Railway's Trial and Hobby plans block outgoing SMTP. With `BREVO_API_KEY` set, the platform sender (verification, password reset, team alerts, ticket replies without their own SMTP) now posts to Brevo's HTTPS API from `ASSISTDESK_SMTP_FROM`; without it, SMTP works as before. An inbox's own SMTP account or Gmail connection still sends over SMTP.

**Updated:** the lead-alert settings count Brevo as a configured sender; `DEPLOYMENT.md` lists `BREVO_API_KEY` and the Brevo steps.

**Notes / follow-ups:** an inbox's own SMTP sender and Gmail replies stay blocked on Railway Trial/Hobby (Pro allows SMTP).

---

## 2026-11-16 — Live on Railway; build no longer needs the database address
**Module:** operations   **Author:** Claude (with Muhammad Awais)
**Files:** `src/lib/prisma.ts`, `tests/unit/deployment.test.ts` (UT-64.03), `DEPLOYMENT.md`

**Fixed:** the first Railway build stopped with "DATABASE_URL is not configured" because `next build` loads every API route and the variable wasn't set yet. During the build (`NEXT_PHASE=phase-production-build`) the database module now uses a placeholder address; no connection is made while building, and the running server still refuses to start without `DATABASE_URL`.

**Updated:** `DEPLOYMENT.md` warns that `npx prisma migrate deploy` belongs in the pre-deploy command: as the start command it runs the migrations and exits, so the server never starts and the health check fails.

**Notes / follow-ups:** the app is live at https://assistdesk-ai-production.up.railway.app (main branch). Production has no Stripe keys yet, so billing is off.

---

## 2026-11-16 — Ready for production on Railway
**Module:** operations   **Author:** Claude (with Muhammad Awais)
**Files:** new `DEPLOYMENT.md`, `app/api/health/route.ts`, `tests/unit/deployment.test.ts` (UT-64); changed `package.json` (`build` runs `prisma generate` first; Node 24), `src/lib/billing.ts`

**Added:** a step-by-step Railway guide (project, PostgreSQL, variables, pre-deploy migrations, health check, volume for uploads, checks after deploying) and `/api/health` for the platform's health check.

**Fixed:** with payments switched off (production without Stripe keys) new workspaces no longer get a 14-day trial that would end on the Free plan with no way to upgrade; they stay unlimited until billing is configured.

---

## 2026-11-16 — Priority-1 fixes before the demo
**Module:** M1, M5, M7, M8, M10, M11 and operations   **Author:** Claude (with Muhammad Awais)
**Files:**
- New: `src/lib/ticket-rules.ts`, `src/lib/ticket-inactivity.ts`, `src/lib/chat-alerts.ts`, `src/lib/background-jobs.ts`, `src/lib/api-errors.ts`, `middleware.ts`, `vercel.json`, `prisma/migrations/20261116150000_inbox_auto_reply/`, `prisma/migrations/20261116160000_verify_existing_users/`
- Changed: `src/lib/ticket-workflow.ts`, `src/lib/integrations/serialize.ts`, `app/api/integrations/route.ts`, `app/dashboard/integrations/page.tsx`, `integrations-workspace.tsx`, `app/api/knowledge-sources/route.ts`, `app/api/knowledge-sources/[id]/route.ts`, `app/api/ai-agents/[id]/playground/route.ts`, `app/api/widget/[widgetId]/messages/route.ts`, `app/api/inboxes/route.ts`, `app/dashboard/inboxes/{new,[id]}/page.tsx`, `inbox-editor.tsx`, `agent-configuration-workspace.tsx`, `chatbot-configuration-workspace.tsx`, `setup-wizard.tsx`, `demo-data.ts`, `instrumentation.ts`, `app/api/cron/sessions/route.ts`, `next.config.ts`, `eslint.config.mjs`, `prisma/schema.prisma`, `.env.example`, partner test files `email-verification.test.ts` / `password-reset.test.ts` (lint only), three `loading.tsx` files (unused imports)
- Tests: `tests/unit/ticket-rules.test.ts` (UT-61, UT-62), `tests/unit/middleware.test.ts` (UT-63), `tests/integration/p1-fixes.int.ts` (IT-28), `tests/ui/p1-fixes.spec.ts` (UI-P1-01…03)

**Fixed:**
- **Webhook secret (SEC-19):** the email webhook secret and WhatsApp verify token reach the browser only for Admins and Owners; other roles see "Only Admins and Owners can see this value".
- **Block list (BUG-03):** matches exact addresses, whole domains (and subdomains) and whole-word keywords in the subject or message; it runs first, so a blocked ticket is closed with no escalation, assignment, auto-reply or AI reply, on the email path too.
- **Auto-assign (BUG-05):** tickets are assigned only by the "Assign To" automation.
- **Error messages (SEC-16):** database and file-system errors are logged on the server and replaced by a plain message.
- **Playground (SEC-39):** 30 tests a minute per user and only while the plan has AI replies left.
- **Dead settings (UI-44, BUG-06):** "AI Follow-up" and "Close Ticket" now run (one follow-up, then close; counted from our last real reply; escalated tickets skipped); inbox auto-reply sends a chosen canned response on a new email ticket (FR-15.5); "Email notifications" also emails the team when a chat starts while nobody is online (FR-13.8). The automation drawer explains what each setting accepts.
- **Background jobs (OPS-13):** session expiry, knowledge recovery, webhook retries and the ticket automations run every 5 minutes in the server (one instance per round, via a database lease); `vercel.json` schedules the cron routes for serverless hosting. Off with `ASSISTDESK_BACKGROUND_JOBS=false`.
- **Security headers (SEC-14, partly):** dashboard pages can't be framed (`frame-ancestors 'none'`, `X-Frame-Options`), plus nosniff, referrer and permissions policies and HSTS in production; the widget stays frameable. Signed-in API writes from another site are refused (403).
- **Locked-out accounts (DATA-11):** the email-verification migration had marked every existing account unverified, so they could no longer sign in; a follow-up migration marks accounts without a pending verification as verified.
- **Lint:** 0 errors (the partner's test files used `any`; generated Playwright reports and the demo build folder are no longer linted).

**Updated:** all migrations applied to the dev database `assistdeskDb` (M9, M11, partner's, M3 and the two above).

**Tests on 16 Nov:** unit 337/337, integration 162 + 1 opt-in skipped, browser UI-P1 3/3, typecheck 0 errors, lint 0 errors.

---

## 2026-11-16 — Remaining-work list for M1–M11
**Module:** all   **Author:** Claude (with Muhammad Awais)
**Files:** new `REMAINING_WORK.md`; updated `ROADMAP.md` (pointer), `M11_INTEGRATIONS_CUSTOMIZATION.md` and `VERIFICATION_REPORT.md` (custom roles now cover ten permissions, incl. `billing.manage`)

**Added:** a module-by-module list of everything still missing, re-checked against the code on 16 Nov: Priority 1 fixes before the demo (webhook secret visible to every role, block-list domain rules, auto-assign when switched off, settings that do nothing, unscheduled cron jobs, Playground limits, raw error messages, security headers, dev DB migrations, lint), the biggest score gains (token streaming, a voice channel that lifts M6/M5/M9/M1, Chats attachments, knowledge-base table, live third-party runs, SDS rewrite) and the polish backlog. Overall verified completion ≈ 79%.

**Updated:** items fixed since the 10 Oct verification are listed in REMAINING_WORK.md §6 (API Keys page, lead API access, logged refusals, email cross-tenant fix).

---

## 2026-11-16 — Module 3 Subscription & Payment: plans, Stripe, renewals, invoices
**Module:** M3 – Subscription & Payment Management   **Author:** Claude (with Muhammad Awais)
**Files:**
- New: `src/lib/billing-plans.ts`, `src/lib/billing.ts`, `app/api/billing/route.ts`, `app/api/billing/[action]/route.ts`, `app/api/billing/webhook/route.ts`, `app/api/billing/invoices/[id]/route.ts`, `app/dashboard/billing/page.tsx`, `src/components/dashboard/billing-workspace.tsx`, `prisma/migrations/20261116090000_module3_billing/`, `M3_SUBSCRIPTION_PAYMENT.md`
- Changed: `prisma/schema.prisma`, `src/lib/permissions.ts` (`billing.manage`), `app/api/auth/signup/route.ts` (trial), `app/api/{ai-agents,chatbots,knowledge-sources,users}/route.ts` (limits), `src/lib/conversation-runtime.ts`, `src/lib/ticket-workflow.ts` (AI-reply limit), `instrumentation.ts`, `app/api/cron/sessions/route.ts`, `dashboard-config.ts`, `dashboard-sidebar.tsx`, `roles-workspace.tsx`, `.env.example`, `.env.demo.example`
- Tests: `tests/unit/billing.test.ts` (UT-58), `tests/integration/billing.int.ts` (IT-26), `tests/integration/billing-stripe.int.ts` (IT-27), `tests/ui/billing.spec.ts` (UI-BIL-01…03); Module 11 unit groups renumbered UT-55→UT-59, UT-56→UT-60 (the partner's new files use UT-55/UT-56)

**Added:**
- **Plans (FE-1):** Free, Starter, Growth, Business, monthly or yearly, with enforced limits on AI replies per month, agents, chatbots, team members and knowledge sources (402 with an upgrade message; the AI hands over when replies run out). New workspaces get a 14-day Growth trial; workspaces from before billing stay unlimited until they choose a plan.
- **Stripe (FE-2, FE-3):** Checkout with `price_data` (no dashboard setup), signed and idempotent webhooks, automatic renewal, failed payments (past due keeps the plan while Stripe retries), customer portal.
- **Changes (FE-4):** upgrade/downgrade with proration, downgrade refused while over the smaller plan's limits, cancel at period end and undo.
- **Invoices and history (FE-5):** Stripe invoices with hosted/PDF links, printable invoice page, billing history, audit entries, alerts on payment, failure and trial end.
- **Billing page** (Settings) with usage meters, plan cards, invoices and history; development TEST mode clearly labelled.

**Fixed:** a trial that can't start no longer blocks a sign-up.

**Updated:** Module 11 browser tests UI-M11-01…05 ran (5/5).

**Notes / follow-ups:** run `npx prisma migrate deploy` on the dev database; add `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` (test keys) to try real Checkout.

---

## 2026-11-15 — Module 11 Integrations & System Customization: audit log, public API, connectors, custom roles
**Module:** M11 – Integrations & System Customization   **Author:** Claude (with Muhammad Awais)
**Files:**
- New: `src/lib/{audit,audit-queries,access,permissions,custom-roles,api-keys,api-keys-public,public-api,public-api-spec,ticket-create,connectors}.ts`, `app/api/audit-logs/`, `app/api/api-keys/**`, `app/api/v1/**`, `app/api/connectors/**`, `app/api/roles/**`, `app/dashboard/{api-keys,connectors,roles}/page.tsx`, `src/components/dashboard/{audit-log,api-keys,connectors,roles}-workspace.tsx`, `prisma/migrations/20261115120000_module11_integrations/`, `M11_INTEGRATIONS_CUSTOMIZATION.md`
- Changed: `prisma/schema.prisma`, `src/lib/auth.ts`, `src/lib/rbac.ts`, `instrumentation.ts`, `src/lib/leads.ts`, `src/lib/lead-form.ts`, `src/lib/tools/{builtin-tools,registry}.ts`, `app/api/tickets/route.ts`, audit hooks in auth/users/profile/settings/integrations/webhooks/agents/chatbots/inboxes/knowledge/tools/leads/escalations routes, permission checks in exports/knowledge/escalations, `app/dashboard/{logs,leads,analytics,escalations/settings}`, `logs-tabs.tsx`, `escalations-workspace.tsx`, `dashboard-config.ts`, `dashboard-sidebar.tsx`
- Tests: `tests/unit/audit-and-permissions.test.ts` (UT-54, UT-57, UT-59, UT-60), `tests/integration/{audit-log,public-api,connectors,custom-roles}.int.ts` (IT-22–IT-25), `tests/ui/integrations-admin.spec.ts` (UI-M11-01…05, not yet run), IT-01.01 / IT-08.01 (9 built-in actions), IT-21.07 (CSV needs export permission)

**Added:**
- **Security & audit log (FE-5).** Sign-ins (and failed ones), sign-outs, password changes, team/role/custom-role changes, settings, integrations, webhooks, connectors, API keys, deletions, data exports, API writes and **refused access**. Secrets redacted, IPs hashed, append-only (database trigger refuses UPDATE). Logs → Security & audit with filters, 7-day tiles and CSV.
- **Public REST API (FE-2).** `/api/v1` for tickets, contacts, leads, conversations and escalations, with cursor pages and an OpenAPI 3.1 description. **API Keys page** (replaces the placeholder): keys shown once, HMAC-stored, scoped, expiring, revocable, 120 requests/min, usage tracked.
- **Connectors (FE-1).** HubSpot: leads sync to contacts automatically or with Sync now. Shopify: the AI action *Shopify order status*, shown only to the order's customer; `*.myshopify.com` only. Tokens encrypted; failures flag the connector and alert the team.
- **Permissions and custom roles (FE-3, FE-4).** Nine named permissions; custom roles add or remove them on top of a base level; Roles page with the matrix and assignment. Exports, the knowledge base, escalation rules/assignment, audit, API keys, connectors and roles now follow permissions.

**Updated:** ticket creation shared by the dashboard and the API (`ticket-create.ts`); the escalations CSV now needs *Export data* (Manager by default) like the other exports; lead source "Public API".

**Notes / follow-ups:** run `npx prisma migrate deploy` once on the dev database. Run `npx playwright test -g "UI-M11"` when the PC has memory for the dev server.

---

## 2026-11-15 — Module 9 Support Escalation: triggers, hand-over brief, queue, SLA
**Module:** M9 – Support Escalation   **Author:** Claude (with Muhammad Awais)
**Files:**
- New: `src/lib/escalation-triggers.ts`, `src/lib/escalation.ts`, `src/lib/escalation-summary.ts`, `src/lib/escalation-queries.ts`, `app/api/escalations/route.ts`, `app/api/escalations/[id]/route.ts`, `app/api/escalations/settings/route.ts`, `app/dashboard/escalations/page.tsx`, `app/dashboard/escalations/settings/page.tsx`, `src/components/dashboard/escalations-workspace.tsx`, `src/components/dashboard/escalation-settings-workspace.tsx`, `prisma/migrations/20261115090000_module9_escalation/`, `M9_SUPPORT_ESCALATION.md`
- Changed: `prisma/schema.prisma`, `src/lib/widget-conversation.ts`, `src/lib/integrations/channel-inbound.ts`, `src/lib/ticket-workflow.ts`, `src/lib/tools/builtin-tools.ts`, `src/lib/session-lifecycle.ts`, `app/api/chat-sessions/[id]/route.ts`, `…/messages/route.ts`, `…/context/route.ts`, `app/api/cron/sessions/route.ts`, `instrumentation.ts`, `src/components/dashboard/chats-workspace.tsx`, `dashboard-config.ts`, `dashboard-sidebar.tsx`
- Tests: `tests/unit/escalation.test.ts` (UT-50–UT-53), `tests/integration/escalation.int.ts` (IT-19, IT-20), `tests/integration/escalation-api.int.ts` (IT-21), `tests/ui/escalations.spec.ts` (UI-ESC-01…04), `tests/integration/tools.int.ts` (IT-02.09)

**Added:**
- **Automatic escalation (FE-1).** Before the AI answers on the website, WhatsApp, Slack or an email ticket, the customer's message is checked for a request for a person, a sensitive topic (safety → urgent, legal, payment dispute, fraud, cancellation), the workspace's own trigger phrases, and negative sentiment (one angry message or three in a row), in English, Roman Urdu and Urdu. The customer is told a person will reply instead of getting an AI answer.
- **Sentiment triggers (FE-3).** A deterministic scorer with negation, intensifiers and shouting; every customer message's score is stored. **Escalations → Settings** (Admin): trigger switches, threshold, phrases, response time.
- **Hand-over brief (FE-2, FE-5).** Written in the background by the agent's model from the transcript and the customer's history on every channel; built from the messages when no model answers. Shown in the queue and in a new **Chats banner**.
- **Escalations page (FE-6).** Queue / Mine / In progress / Resolved / All, stat tiles (waiting, in progress, overdue, time to accept, within SLA), reasons breakdown, accept, take over (Manager), assign (Manager), resolve (hand back to the AI / close / keep with the team), rewrite brief, CSV export. Sidebar entry after Chats.
- **SLA.** Deadline per escalation; checked every minute in the server and from `/api/cron/sessions`; a breach is flagged once with an error alert.
- **Keep a customer with the team.** `Contact.aiPaused`: their next conversations go straight to a person until handed back.
- Data: `Escalation` model, `EscalationStatus` enum, escalation settings on `WorkspaceSetting`, `Contact.aiPaused`, `ChatMessage.sentiment`.

**Updated:**
- The AI's `escalate_to_human` action, auto hand-over on a failed action, **Take over / Hand back / Close** in Chats, and a team member's reply now all create or resolve an escalation record, so every hand-over is in one queue. `HUMAN_TAKEOVER` events are still written, so M4 analytics and M5 resolution are unchanged.
- Closing or expiring a conversation resolves its open escalation.
- Escalated email tickets get a raised priority and an internal note, and the AI does not reply to them or their follow-ups.

**Fixed (found while testing):** an email whose body repeats the subject was scored twice and escalated on mild wording.

**Notes / follow-ups:** run `npx prisma migrate deploy` once on the dev database. Remaining: voice-call transcript in the brief (M6), routing to teams/skills, email/Slack alerts for escalations.

---

## 2026-10-19 — Gmail mailbox checks can be switched on for the demo server
**Files:** `scripts/demo/start.mjs`, `.env.demo.example`
**Updated:** `npm run demo` still does not read mailboxes by default. Setting `ASSISTDESK_EMAIL_POLLING=true` in `.env.demo` turns real Gmail email → tickets on for a live email demo; the browser tests are unaffected, because the test data has no Gmail connection.

## 2026-10-19 — Email by Gmail mailbox: real emails become tickets automatically
**Module:** M1 – Omnichannel (email) / M7 – Tickets   **Roadmap phase:** P6   **Author:** Claude (with Muhammad Awais)
**Files:** `src/lib/email-mailbox.ts` (new), `src/lib/email-mailbox-settings.ts` (new), `instrumentation.ts` (new), `app/api/integrations/route.ts`, `src/lib/integrations/config.ts`, `src/lib/mailer.ts`, `src/components/dashboard/integrations-workspace.tsx`, `scripts/demo/start.mjs`, `package.json` (imapflow, mailparser), `tests/unit/email-mailbox.test.ts` (new), `tests/integration/email-mailbox.int.ts` (new)

**Added:**
- **Gmail mailbox connections.** Integrations → Email → Provider "Gmail" takes a Gmail address and an App Password.
  - Saving logs in to test the connection. The password is stored encrypted, and the same mailbox cannot be connected twice.
- **Automatic mailbox checks.** The dev server checks every connected mailbox every 30 seconds (`ASSISTDESK_EMAIL_POLL_SECONDS`). Started from `instrumentation.ts`; off for `npm run demo`, or anywhere with `ASSISTDESK_EMAIL_POLLING=false`.
  - New emails become tickets and run the AI workflow.
  - A customer's reply with the `[PREFIX-N]` reference joins its ticket.
  - Only mail that arrives after connecting is read, using a UID cursor, so nothing is read twice.
  - Bounces, no-reply senders, auto-replies, newsletters and the mailbox's own messages are skipped.
  - A wrong App Password marks the connection as an error and notifies the team.
- **Replies from the same Gmail.** Ticket replies, including the AI's, go out through that Gmail over SMTP when the inbox has no SMTP of its own.
- **Tests.** Unit tests UT-49.01–49.10. Integration tests IT-18.01–18.06 use an in-memory IMAP server and the real database.
- **Results.** Unit 243/243; integration 76/76 + 1 opt-in skipped; lint and tsc clean.

## 2026-10-19 — Greetings answered as greetings; fallback answers keep their section
**Module:** M10 – Knowledge Base   **Roadmap phase:** P6   **Author:** Claude (with Muhammad Awais)
**Files:** `src/lib/knowledge-runtime.ts`, `src/lib/knowledge-chunking.ts`, `src/lib/llm-runtime.ts`, `tests/unit/knowledge-retrieval.test.ts`

**Fixed:**
- **"hello" after a question was answered with knowledge-base passages.** Short messages are searched together with the previous question, and the greeting check looked at that combined text.
  - A message that is only a greeting is now answered "Hello! How can I help you today?".
  - A greeting is never combined with the previous question.
- **The fallback answer quoted the wrong lines.** It took an ordinary sentence and attached the headings after it as list items.
  - Only a heading, a line ending in ":" or "Services include" now introduces a list.
  - A bare heading is never quoted.
  - On equal matches, the fuller list wins.
  - A generic "Services include:" is prefixed with its section heading.
- **Chunking lost the structure of a document:**
  - Sections in one chunk are now kept apart by a blank line.
  - A list longer than 1,000 characters keeps one item per line instead of being joined into one sentence.

**Added:**
- UT-48.05 to UT-48.07. UT-48.07 runs a whole document through the real chunker and asks "i need ui services".

**Notes / follow-ups:**
- Re-sync existing knowledge sources so their chunks get the new layout.

## 2026-10-19 — Clearer answers when no AI model replies; "UI" is searchable
**Module:** M10 – Knowledge Base   **Roadmap phase:** P6   **Author:** Claude (with Muhammad Awais)
**Files:** `src/lib/knowledge-runtime.ts`, `src/lib/embeddings.ts`, `tests/unit/knowledge-retrieval.test.ts`

**Fixed:**
- **The knowledge-base fallback was vague and messy.** This is the reply used when every AI model call fails. It joined a bulleted list into one run-on sentence, mixed unrelated sections, and quoted the document's own "Chatbot Response Guidelines" to the customer.
  - It now keeps line breaks and quotes the best-matching list as a list, under its heading.
  - It never quotes text written for the bot ("the chatbot should…", "Response Guidelines").
  - It shortens long sentences at a word boundary.
  - The wording is clearer: "Here's what I found:", or below the threshold "I'm not completely sure, but this is the closest information I have:… Would you like me to connect you with our team?".
- **Admin-facing replies no longer reach customers.** The greeting reply and the "no information" reply were written for admins ("Add a text source…") and are now customer-facing.
- **The search tokenizer dropped every word shorter than three letters.** So "UI services" searched only for "services". Two-letter words such as UI, AI and QA are now kept; common two-letter English words were added to the stop words.

**Added:** UT-16.04 and UT-48.01–48.04.

**Notes / follow-ups:**
- These replies only appear when the AI model call fails. The agent's Playground shows the reason ("fallbackReason"), and the server log shows a line beginning with `[llm]`.
- Keyword-only (lexical) sources are not indexed with two-letter words until they are re-synced. Sources indexed with semantic embeddings are not affected.

## 2026-10-19 — Email demo on localhost (SMTP replies, simulated inbound email)
**Module:** M7 – Dashboard (tickets) / M1 – Omnichannel   **Roadmap phase:** P6   **Author:** Claude (with Muhammad Awais)
**Files:** `scripts/demo/email.mjs` (new), `package.json`, `.env.demo.example`, `TESTING_INSTRUCTIONS.md`

**Added:**
- `npm run email:test` sends one test email through the `ASSISTDESK_SMTP_*` account (the sender of ticket replies), with a hint about Gmail App Passwords when it fails.
- `npm run email:receive -- --from <customer> --subject "..."` delivers an email to the demo workspace the way an email provider would:
  - It posts to the inbound webhook with the workspace's secret, read from the database.
  - It then reports the ticket and whether the AI reply was emailed: sent, not configured, failed, kept as a low-confidence draft, or a fallback answer.
- `--reply <ticket number>` threads a customer reply into an existing ticket.
- `.env.demo.example` has a commented Gmail SMTP block.

**Notes / follow-ups:**
- No application code changed: SMTP sending (inbox or platform account) and the inbound webhook already existed.
- A real mailbox still cannot deliver to localhost. A public deployment, or a tunnel, plus an email provider's inbound route would be needed for that.
- While SMTP is set, the UI tests also send their example.com replies through it.

## 2026-10-18 — An ID for every test; business-rule tests from the SRS
**Module:** all (testing)   **Roadmap phase:** P6   **Author:** Claude (with Muhammad Awais)
**Files:** every file in `tests/unit/`, `tests/integration/` and `tests/ui/`; `tests/unit/business-rules.test.ts` (new), `tests/integration/business-rules.int.ts` (new), `TESTING_INSTRUCTIONS.md`, `tests/ui/README.md`, `VERIFICATION_REPORT.md`

**Added:**
- **Per-test IDs.**
  - Every Vitest test name now starts with its own ID, `<group>.<two-digit number>`, for example `UT-01.08 rejects short passwords` or `IT-02.08 'no' cancels a pending action`.
  - One test runs with `npx vitest run -t "UT-01.08"` or `npm run test:integration -- -t "IT-02.08"`.
  - Two digits are used so that `IT-02.1` cannot also select `IT-02.10`.
  - Before this, only groups had IDs, so `-t "IT-02"` was the smallest unit that could be run.
- **Business-rule (decision-table) tests** built from the Business Rule column of the SRS. Each test is one column R1, R2, … of its decision table:

  | Group | Rule | Requirements | Tests |
  |---|---|---|---|
  | IT-14 | BR-1, when the AI answers in the widget | FR-14.2, 14.4–14.6, 14.8 | 9 |
  | IT-15 | BR-2, account registration | FR-1.1–1.3 | 6 |
  | IT-16 | BR-3, inbox email address | FR-2.1–2.3 | 6 |
  | UT-46 | BR-4, allowed widget domains | FR-4.3, FR-13.4 | 5 |
  | IT-17 | BR-5, confidence threshold | FR-8.5 | 3 |
  | UT-47 | BR-7, when the lead form is shown | Module 8 FE-1 | 8 |

  - The integration groups call the real route handlers and functions against the test database. Only the session lookup is mocked.

**Fixed (UI tests):**
- **UI-WID-06 failed both attempts when the UI suite was run twice within an hour.** There were two causes, both in the tests:
  - **Shared client address.** The server allows 10 new widget conversations per client address per hour, and every widget test came from localhost. The retry's message was refused with 429, but the test did not notice, because the widget shows a message before the server accepts it.
  - **Reply sent too early.** The test sent the team reply while the visitor's first message was still waiting for a slow AI answer. Until that answer returns, the widget has no session, so it is not listening for live replies.
  - **Dev-mode reload.** In a full run, the development server sometimes reloads the widget page after compiling a route. The reload carried no Referer, so the widget correctly refused to load ("This website is not allowed…").
- **The fix**, in `tests/ui/helpers.ts`:
  - `newVisitorContext()` gives each visitor its own `X-Forwarded-For`, on the message requests only, so the SSE stream stays untouched.
  - It also sends the embedding site as Referer on every load of the widget page, so a reload keeps working. The widget then restores its conversation from local storage.
  - `sendVisitorMessage()` now waits until the server accepts the message (HTTP 200) and shows the server's error if it does not.
  - Used by UI-WID-02, UI-WID-03, UI-WID-06 and UI-ANL-02.

**Updated:**
- **Split unit tests.** Tests that checked several cases in one test were split into one test per case, with the same assertions:
  - UT-04 unsafe URLs
  - UT-06 domain matching and normalising
  - UT-20 per-channel session windows
  - UT-29 buying intent
  - UT-31 lead score and temperature
  - UT-39 yes and no
- **Playwright test names.** The requirement references moved from `[FR-…]` at the start to ` - FR-…` at the end, for example `UI-WID-05 a website that is not allowed cannot load the widget - FR-4.3, FR-13.4`.
  - Square brackets are pattern syntax for `-g`, so a full name copied from the report did not select its own test. Now it does.
- **Final report Chapter 5 and Appendix C** (kept outside the repo):
  - Every Test ID and test name is now taken from the code.
  - A check confirms that each of the 217 IDs selects exactly one test and that all 114 printed names match the code.
- **`VERIFICATION_REPORT.md`:**
  - **10 Oct row:** 43/43 was correct for that date: 14 + 12 + 11 + 6. The 3 ticket-workflow tests were added on 17 Oct.
  - **Wording:** `IT-01` is described as a group. The database is described as `TEST_DATABASE_URL`, with PGlite named as the 10 Oct server.
  - **New:** an 18 Oct table with the current totals.
- **Totals:** unit 225/225; integration 70/70 + 1 opt-in skipped.

**Notes / follow-ups:**
- **UI-TKT-02 can fail on its first attempt on the PGlite test database.** The error is `DriverAdapterError: portal "" does not exist`: the Tickets page runs several queries at once, and the PGlite socket server mixes them up. Real PostgreSQL (Docker, or a local server) does not do this. For the demo, use real PostgreSQL.
- The business-rule tests found five differences from the SRS, recorded in the report's Appendix C:

  | Requirement | Difference |
  |---|---|
  | FR-1.1 | Digits and symbols in the full name are not refused. |
  | FR-2.2 | Dots are kept in an inbox prefix. |
  | FR-2.3 | Continue is refused by the server rather than disabled. |
  | FR-15.4 | Ticket prefix length and uniqueness are not checked. |
  | FR-8.5 | Below the threshold the AI says it does not know instead of staying silent. |

## 2026-10-18 — One-step demo and test environment (`npm run demo`)
**Module:** all (testing / demo)   **Roadmap phase:** P6   **Author:** Claude (with Muhammad Awais)
**Files:** `scripts/demo/start.mjs` (new), `.env.demo.example` (new), `package.json`, `playwright.config.ts`, `vitest.integration.config.mts`, `scripts/e2e/config.mjs`, `.gitignore`, `README.md`, `TESTING_INSTRUCTIONS.md`

**Added:**
- **`npm run demo`** does everything in one step:
  - checks the demo database (`TEST_DATABASE_URL` from `.env.demo`) and applies the migrations;
  - starts AssistDesk on port 3100, building into `.next-test`, with the demo settings;
  - signs in once, which creates the demo admin;
  - loads the sample store (`seed-demo.mjs`) if it is missing.
  It works with Docker Postgres or any local or throwaway database.
- **`.env.demo.example`:** a template for the git-ignored `.env.demo`. The browser tests, integration tests and end-to-end scripts all read `.env.demo` themselves, so no variables need typing into the terminal. Values already set in the shell still take priority.

**Verified on this PC:**
- `npm run demo` ran through to "Ready".
- With no settings in the terminal, 12 browser tests and 3 integration tests passed using only `.env.demo`.

---

## 2026-10-18 — Test environment template, separate test build folder, latency test fix
**Module:** all (testing)   **Roadmap phase:** P6   **Author:** Claude (with Muhammad Awais)
**Files:** `scripts/tests-env.example.ps1` (new), `next.config.ts`, `.gitignore`, `tsconfig.json`, `tests/ui/analytics.spec.ts`, `tests/ui/helpers.ts`, `README.md`, `TESTING_INSTRUCTIONS.md`, `scripts/e2e/README.md`

**Added:**
- **`scripts/tests-env.example.ps1`:** a committed template for the git-ignored `scripts/tests-env.ps1` loader. The docs say to copy it once and fill in local values.

**Fixed:**
- **Two dev servers on one project:** they shared `.next`, overwrote each other's files and broke pages; the symptoms were random 404s, "Loading tools…" and forced reloads. `next.config.ts` now takes `distDir` from `NEXT_DIST_DIR`, so a test server can build into its own folder, e.g. `.next-test`, which is git-ignored.
- **UI-ANL-02:** the latency chart covers only the last 24 hours, so the test failed when the sample data was older. It now creates one AI reply first when the chart is empty (`ensureRecentAiReply`).

---

## 2026-10-18 — Every test can be run by its name, on its own
**Module:** all (testing)   **Roadmap phase:** P6   **Author:** Claude (with Muhammad Awais)
**Files:**
- `tests/unit/*.test.ts`, `tests/integration/*.int.ts`
- `TESTING_INSTRUCTIONS.md`

**Fixed:**
- **Test names:** 42 test and group names contained brackets, e.g. `… (SEC-01)`. `vitest -t` reads its text as a pattern, so pasting those names ran nothing. They now use `- SEC-01` style. All 186 unit and 46 integration names now run when pasted after `-t`.
- **Order dependencies:** 10 integration tests passed only after the tests before them.
  - IT-11 relied on an earlier test to sign the user in; it now signs in with `beforeEach`.
  - IT-08 and IT-09 relied on the HTTP tool and built-ins created by earlier tests; they now create them if missing (`ensureTrackOrderTool`, `ensureBuiltInTools`).
  - Every unit and integration test was checked by running it alone by `file:line`.
- **Lint:** removed an unused variable in `channel-signatures.test.ts`.

**Updated:**
- **TESTING_INSTRUCTIONS.md:**
  - UT-07 has 9 tests, not 3.
  - The placeholder names were replaced with real test names.
  - New section on running a test by its name. Playwright titles contain `[FR-…]`, so those tests run by ID or by `file:line`.
  - `npx playwright install chrome` is used, because the tests use the installed Chrome.
  - The docker-compose database is on port 5433.

**Results:** unit 186/186, integration 46/46 (+1 skipped), each test also passes alone.

---

## 2026-10-17 — Faster ticket creation (UI-45)
**Module:** M7 – User Dashboard   **Roadmap phase:** P6   **Author:** Claude (with Muhammad Awais)
**Files:**
- `src/lib/ticket-workflow.ts`, `app/api/tickets/route.ts`
- `tests/integration/ticket-workflow.int.ts` (new, IT-12), `tests/ui/tickets.spec.ts`

**Fixed:**
- **UI-45:** creating a ticket from the dashboard waited for the AI reply before the dialog closed, which took 20 s or more on free models. Measured on the dev server, it now returns in about 0.9 s.
  - `processIncomingTicket(id, { deferAiReply: true })` still applies routing, priority, tags and assignment inside the request, so the response is unchanged.
  - The AI reply runs in `after()`. Afterwards the ticket moves to In Progress only if its status is still the one the rules left (`updateMany` on the expected status), so an agent's change made meanwhile is kept.
  - A ticket closed by the block list gets no AI reply.
  - Email tickets still reply inside the request (unchanged).

**Tests:**
- IT-12 has three cases: the reply runs in the background, an agent's status change is kept, and the non-deferred path is unchanged.
- Unit 139/139; integration 46/46 (+1 skipped); `tickets.spec.ts` 8/8.

---

## 2026-10-17 — Testing phase: Playwright browser suite, test IDs and traceability
**Module:** all (testing)   **Roadmap phase:** P6   **Author:** Claude (with Muhammad Awais)
**Files:**
- `playwright.config.ts`, `tests/ui/*.spec.ts`, `tests/ui/helpers.ts`, `tests/ui/global-setup.ts`, `tests/ui/README.md` (new)
- `tests/unit/*.test.ts`, `tests/integration/*.int.ts` (test IDs only)
- `scripts/e2e/e2e-all.mjs`, `scripts/e2e/e2e-m2.mjs`, `scripts/e2e/seed-demo.mjs` (new)
- `package.json` (`test:ui`, `@playwright/test` 1.55 dev dependency), `.gitignore`

**Added:**
- **Playwright browser suite:** 65 tests (`npm run test:ui`) driving the real UI in the system Chrome, covering SRS FR-1 to FR-17 plus the main workflows of M2, M4, M5 and M8. Each title starts with a test ID and its requirements, e.g. `UI-WID-06 [FR-6.4, FR-6.5, M5 takeover]`. This test opens the widget as a visitor, takes the chat over from the dashboard and checks that the agent's reply arrives live.
- **Stable test IDs** for the traceability matrix: Vitest groups `UT-01…UT-45` and `IT-01…IT-11`; end-to-end sections `API-01…API-09`.
- **`scripts/e2e/seed-demo.mjs`:** the sample-store seed (policies, FAQ, order-tracking tool, chats, tickets, leads, appointments), now reading its settings from `config.mjs`.

**Results (17 Oct, throwaway PGlite database, dev server):**

| Suite | Result |
|---|---|
| Unit | 139/139 |
| Integration | 43/43 (+1 skipped) |
| Browser | 65/65 (61 first time, 4 on the automatic retry because of dev-mode recompiles and reloads) |
| End-to-end API | 131/131 |
| M2 with a real model | 16/16 |
| **Total** | **394/394** |

**Fixed:**
- **OPS-15:** `e2e-all.mjs` crashed without writing results when the server went down; it now records a failed check.
- `e2e-m2.mjs` asked for a slot that an earlier run had already booked, so the AI correctly refused it; the script now picks a free slot.

**Found (open, in VULNERABILITIES):**
- **UI-45:** manual ticket creation waits for the AI triage.
- **OPS-14:** the dev server heap grew past 6 GB after about 80 minutes of test runs.

**Notes / follow-ups:**
- Chrome does not deliver an SSE response to a page whose context adds extra request headers, so the widget tests do not set `X-Forwarded-For`.
- Tests must wait for React hydration before typing (`waitForHydration`).
- Re-run the browser suite on a production build before the final evaluation.

---

## 2026-10-10 — Full verification pass (all modules vs Proposal / SRS / SDS)
**Module:** all   **Roadmap phase:** P6   **Author:** Claude (with Muhammad Awais)
**Result:** Full write-up: **[VERIFICATION_REPORT.md](VERIFICATION_REPORT.md)**.
- Every Proposal feature of M1, M7, M10, M5, M8, M4 and M2 is in the code. Some SRS functional requirements, NFR timings and named technologies are missing or done differently; all are listed in the report.
- Honest FR-level completion is **≈ 63%** (ROADMAP said ≈ 66%), still above the 60% target.

**Verified (fresh database):**
- all 18 migrations apply, with no schema drift;
- `tsc` clean; ESLint 0 errors;
- unit tests **139/139**; integration tests **43/43**;
- `next build` passes.
- End-to-end: `scripts/e2e/e2e-all.mjs` passed **131/131** against the live app with real AI answers, and found no application defects. The Module 2 re-run was blocked by the free AI quota (50 requests/day), not a defect.

**Fixed:**
- **BUG-34:** the reasoning engine dropped tool calls beyond the 4th in a step without a reply, which OpenAI-compatible APIs reject. They are now answered as deferred (`MAX_CALLS_PER_STEP`), with a new integration test.

**Updated (document accuracy):**
- **ROADMAP:** verified percentages per module (M1 80, M7 85, M10 78, M5 80, M8 88, M4 84, M2 88, M9 32). Pinecone is marked "coded, not configured".
- **M4 doc:** tool analytics now exist; the Leads KPI counts every source; the on-close record and latency are worded accurately; chatbot preview traffic is counted.
- **M5 doc:** email and voice expiry policies are unused; the cron is not scheduled; the Playground is not rate-limited; session starts are limited per chatbot and IP; refused origins are not logged.
- **M8 doc:** retries need the cron or the leads API; forgetting a customer sends no `lead.deleted` webhooks; `capture_lead` exists.
- **M2 doc:** timeout range corrected.
- **All three module docs:** end-to-end numbers are marked as recorded runs whose scripts are not yet in the repo.

**Notes / follow-ups (VULNERABILITIES):**
- **DOC-07:** the SDS is out of date (17 of 36 models) and must be updated.
- **DOC-08 (fixed):** the end-to-end scripts are now in `scripts/e2e/`, with a README.
- **UI-44:** settings that do nothing — 2 automations, the email-notifications toggle, inbox auto-reply.
- **OPS-13:** cron jobs are not scheduled; webhook retries depend on them.
- **SEC-39:** the Playground has no rate limit, and refused requests are not logged.
- **DATA-10:** "Forget customer" sends no `lead.deleted` webhooks.

---

## 2026-10-09 — Module 2 (Agentic Tool & Action Management) completed
**Module:** M2   **Roadmap phase:** P4   **Author:** Claude (with Muhammad Awais)
**Result:** M2 ≈ 10% → ≈ 90%. All five features plus the SRS events (log every tool call; on failure inform the customer and escalate) work on every channel, built in four tested increments. LangGraph (SRS CON-4) is now real. Full write-up and demo script: **[M2_AGENTIC_TOOLS.md](M2_AGENTIC_TOOLS.md)**. Increments 1–4 were pushed as `8ee6a25`.

**Database: migrations `20261003090000_module2_tools`, `20261006090000_module2_run_trace`:**
- New `AgentTool`, `AgentToolBinding`, `AgentRun` (with `trace`, the chain of thought), `ToolExecution` (the action log, with the model's reason), `Appointment`.
- `AIAgent`: `toolsEnabled`, `maxToolSteps`, `escalateOnToolFailure`, `intentRules`. `WorkspaceSetting`: booking hours, slot length, days ahead.

**Added:**
- **Increment 1: tools.**
  - Registry (`src/lib/tools/registry.ts`) that validates, holds for confirmation, executes and logs every call.
  - 8 built-in actions (`builtin-tools.ts`): customer info, ticket status (own tickets only), create ticket, capture lead (M8), hand over to a human (M5 takeover), check availability, book appointment (serializable re-check), search knowledge base.
  - Custom HTTP tools (`http-tool.ts`): URL/body templates, encrypted secret headers, response-field filter, SSRF guard, no redirects, 100 KB cap.
  - Server-side confirmation in English and Roman Urdu with a 30-minute window.
  - Appointment slot maths (time zones, DST).
  - Sample store (`/api/sample-store/*`) for the order-tracking and invoice templates.
- **Increment 2: reasoning.**
  - LangGraph `StateGraph` (`agent-engine/graph.ts`) with step limit, 25 s budget, at most 4 calls per step, and tools removed on the last step.
  - Multi-provider model chain through `ChatOpenAI`.
  - Intent rules: Suggest, or Always run first (forced `tool_choice` with retry).
  - Fallbacks: confirmed-action reply → answer from tool results (`tool-summary.ts`) → knowledge-base answer.
  - Auto hand-over on unrecovered tool failure.
  - Wired into widget/WhatsApp/Slack (`conversation-runtime.ts`), email tickets (`ticket-workflow.ts`) and the Playground (test mode: lookups real, writes simulated).
- **Increment 3: admin.**
  - APIs: tools CRUD and test, agent tool settings, appointments, booking hours, free slots — all with RBAC (SRS SEC-2).
  - Pages: **Tools** (built-ins, HTTP tool builder with live checks, templates, test drawer, 30-day stats), agent **Actions** tab (bindings, steps, hand-over, intent rules with a live preview), **Appointments** (views, search, day groups, complete/cancel/notes, team booking, booking hours).
- **Increment 4: visibility (FE-5).**
  - Stored chain of thought (`run-trace.ts`).
  - **Logs → AI actions**: runs or actions; filters, sort, pagination (UI-4); summary; deep links; timeline drawer (`run-timeline.tsx`).
  - Playground “Show reasoning” and “Testing as”.
  - Chats side-panel **AI actions**.
  - Analytics → Reports **AI actions**: per-action success rate, avg/p95 time, run outcomes.
- **Resilience:**
  - Retired-model memory (`model-health.ts`): a 404 or “unavailable” model is skipped for 6 hours.
  - Cleaner model errors.
  - The sessions cron expires unanswered confirmations.
- **Tests:** 26 new unit cases (the unit suite now has 139) and an integration suite on a real database (`vitest.integration.config.mts`, `npm run test:integration`): `tools`, `agent-engine`, `tool-admin`, `action-logs` (42 cases), plus an opt-in real-model test. A real-model end-to-end widget run passed **16/16**.
- **Docs:** `M2_AGENTIC_TOOLS.md`; `.env.example`: `ASSISTDESK_ALLOW_PRIVATE_TOOLS`, `ASSISTDESK_SAMPLE_STORE`.

**Fixed (found while testing; details in VULNERABILITIES.md):**
- **SEC-38:** placeholders in a tool URL's host were accepted, because the check ran after they were replaced.
- **BUG-31:** a masked email the model echoed back (`s***@example.com`) was stored on the appointment.
- **BUG-32:** a just-confirmed booking was proposed again in the same turn. Also, the customer was asked twice when the model asked first.
- **BUG-33:** unanswered confirmations stayed “waiting” forever.
- **AI-17:** the AI promised a confirmation email that is never sent.
- **UI-43:** real Playground lookups were labelled “Test mode”, and Playground actions counted in the stats.
- Smaller fixes:
  - built-in actions appeared in random order;
  - team booking could only pick the first 8 times of a day;
  - sample-store dates were UTC and contradicted the status;
  - vitest configs used the deprecated `__dirname`.
- Closes **DOC-02** (LangGraph and Pinecone both used now). **AI-10**, **AI-14** and **OPS-03** are partly fixed.

**Updated:**
- `ROADMAP.md`: M2 ≈ 90%; overall ≈ 67%.
- The sample store is off in production unless `ASSISTDESK_SAMPLE_STORE=true`.
- In development, the private-URL error explains `ASSISTDESK_ALLOW_PRIVATE_TOOLS`.

**Notes / follow-ups:**
- Set a free Groq key before the demo.
- Checks on 2026-10-09: `npm run build` passes (with `NODE_OPTIONS=--max-old-space-size=3072` on this low-memory machine); typecheck clean; lint has no errors.
- New open items:
  - SEC-34: tool DNS rebinding, and admin-chosen destinations;
  - SEC-35: rule-based confirmation words;
  - SEC-36: prompt injection through API results;
  - SEC-37: public demo key on the sample store;
  - AI-18: free-model tool-calling quality;
  - OPS-12: per-process model memory.
- Appointment reminders and calendar sync are future work.

---

## 2026-09-30 — Module 4 (Monitoring & Analytics) completed
**Module:** M4 (bonus: M6 FE-3 feedback loop)   **Roadmap phase:** P5   **Author:** Claude (with Muhammad Awais)
**Result:** M4 ≈ 40% → ≈ 90%. All five features and the whole analytics mock-up M-11 (FR-11.1–11.7) run on real data. Tool-action analytics will come with M2. Full write-up and demo script: **[M4_ANALYTICS.md](M4_ANALYTICS.md)**.

**Database: migration `20260930150000_module4_analytics`:**
- New **`AiInteraction`** analytics store: one row per customer-facing AI reply (question, latency, tokens, model, confidence, grounded, fallback, sources, review state). Recorded in `conversation-runtime.ts` (widget, WhatsApp, Slack) and `ticket-workflow.ts` (email); playground tests are excluded.
- New **`MessageFeedback`** (👍/👎 plus an optional comment per AI reply).

**Added:**
- **Analytics logic** (`src/lib/analytics.ts`, `src/lib/analytics-math.ts`):
  - ranges 24h/7d/30d/90d/custom (max 180 days), channel filter, workspace time zone, previous-period comparison;
  - FR-11 KPIs; 24 hourly latency buckets (avg, p95, gaps); daily volume by channel; resolution mix; channels; activity heatmap; recent interactions; per-agent quality;
  - FAQ clustering (word overlap, containment, light stemming, semantic embeddings when configured);
  - customer behaviour, leads and tickets reports;
  - improvement areas: knowledge gaps, unhelpful replies, escalation reasons, unanswered.
- **APIs:**
  - `GET /api/analytics`, `/live` (FR-11.4 polling), `/reports`, `/improvements`;
  - `POST /api/analytics/interactions/review` (Manager+);
  - `GET /api/analytics/export?type=interactions|conversations|faq` (CSV, anonymised, Manager+);
  - `GET /api/chat-sessions/[id]/transcript` (text/JSON, FE-2);
  - `POST /api/widget/[id]/feedback`.
- **Analytics pages** (sidebar "Analytics"; the ticket Reports page stays):
  - shared `analytics-nav.tsx` (tabs, date range, channel);
  - **Overview:** FR-11.1–11.4 KPI cards with live polling, secondary metrics, 24-hour latency chart with tooltips, volume chart, resolution mix, channels, recent interactions with channel icons and green/amber status, agent table, exports;
  - **Reports:** FAQ with filter and sort, customer behaviour with heatmap, leads, tickets;
  - **Improve:** knowledge gaps with "Add answer to knowledge base" (saved as a Q/A text source and marked handled) and "Mark as handled"; unhelpful replies; escalations; unanswered conversations.
  - All charts are inline SVG; no new dependency.
- **Widget:** 👍/👎 on every AI reply, with an optional "What was missing?" note; the rating is restored on reload.
- **Tests:** `tests/unit/analytics.test.ts` (16 cases; the suite now has 113) and a 43-check end-to-end script (see M4 doc §6).

**Fixed:**
- **UI-04:** there were no FR-11 analytics.
- New **AI-15:** FAQ grouping missed "deliver/delivery" and short questions contained in longer ones.
- The knowledge-gap review limit (200 ids) is raised to 1,000.

**Notes / follow-ups:**
- Tool analytics come with M2.
- Rollup tables are needed for large tenants (OPS-11).
- Wording-only knowledge-gap grouping (AI-16).
- Customer and ticket counts ignore the channel filter (UI-42).

---

## 2026-09-30 — Module 8 (Lead Generation System) completed
**Module:** M8 (bonus: FR-11.3 Leads KPI from M4)   **Roadmap phase:** P3   **Author:** Claude (with Muhammad Awais)
**Result:** M8 ≈ 10% → ≈ 92%. All five features (FE-1 to FE-5) and the SRS lead events are implemented. Full write-up and demo script: **[M8_LEAD_GENERATION.md](M8_LEAD_GENERATION.md)**.

**Database: migration `20260930090000_module8_leads`:**
- New `Lead` (with enum `LeadStatus` NEW / CONTACTED / QUALIFIED / CONVERTED / LOST), `LeadEvent` (timeline), `WebhookEndpoint`, `WebhookDelivery`.
- `Chatbot.leadForm` (JSON form config) and `ChatSession.leadState` (PROMPTED / CAPTURED / SKIPPED).
- `WorkspaceSetting.leadNotifyEmails`, `leadSlackWebhookUrl` (encrypted) and `autoCaptureLeads`.

**Added:**
- **FE-1 lead forms** (`src/lib/lead-form.ts`):
  - per-chatbot form: up to 8 fields (name/email/phone/company plus custom text, long text, number, dropdown), title/description/button/thank-you texts, marketing-consent checkbox, allow-skip;
  - trigger: buying intent / after N messages / after the first message;
  - server-side sanitising and per-field validation;
  - an inline card in the widget; the AI pauses while it is open and then answers the held question;
  - skip, or typing on, counts as skipped; asked once per conversation; survives a reload.
- **FE-2 automatic collection:**
  - known details (pre-chat fields, typed in chat, customer record) prefill the form or capture the lead without showing it;
  - emails and phones typed in any message are detected and linked to the Contact;
  - buying intent on WhatsApp/Slack from a reachable customer creates the lead (intent rules in English, Roman Urdu and Urdu; complaints excluded).
- **Lead service** (`src/lib/leads.ts`):
  - one open lead per customer (a returning customer updates it);
  - joins the M5 Contact (including the browser id);
  - score 0–100 with hot/warm/cold;
  - background "Interested in" summary;
  - timeline events; session context updated;
  - a lead line in customer memory.
- **FE-3 notifications:** dashboard alert, email to up to 10 team addresses (`sendTeamEmail` in `mailer.ts`), a Slack incoming-webhook message, a "Send test" button, and per-lead results logged (failures raise a warning).
- **FE-4 webhooks** (`src/lib/webhooks.ts`):
  - events `lead.created` / `lead.updated` / `lead.status_changed` / `lead.deleted`;
  - HMAC-SHA256 `X-AssistDesk-Signature` (`t=…,v1=…`) plus `X-AssistDesk-Delivery` for idempotency;
  - public-URL (SSRF) check, no redirects, 10 s timeout;
  - retries after 30 s / 2 min / 10 min, then FAILED with a timeline event and an alert;
  - delivery log with payloads; manual retry; secret shown once and rotatable;
  - `/api/cron/webhooks`, and retries also sent while the Leads page is open.
- **FE-4 export:** CSV of the filtered list with custom columns, UTF-8 BOM and CSV-injection defusing (Manager+).
- **FE-5 lead database:**
  - `/dashboard/leads`: status pills, search, filters (source, channel, temperature, owner, dates), sortable columns, pagination, add lead, export, settings;
  - `/dashboard/leads/[id]`: status/owner, edit, score breakdown, conversation, notes, timeline, deliveries, resend, delete;
  - `/dashboard/leads/settings`: notifications, auto-capture, webhooks.
- **Other UI:**
  - Chatbot → **Lead capture** builder with live preview (`lead-form-builder.tsx`);
  - Chats context panel **Lead** section with "Create lead";
  - **Leads** sidebar item;
  - Overview **Leads captured** KPI (FR-11.3).
- **APIs:**
  - `app/api/leads/**` (list, create, detail/patch/delete, notes, resend, export, settings, settings/test);
  - `app/api/webhooks/**` (CRUD, test, rotate, deliveries, retry);
  - `app/api/widget/[widgetId]/lead`; `app/api/cron/webhooks`.
- **Refactor:**
  - `respondToVisitor()` in `widget-conversation.ts`, shared by messages and the lead form;
  - pure identity helpers moved to `src/lib/identity.ts` (re-exported by `contacts.ts`).
- **Tests:** `tests/unit/leads.test.ts` (19 cases; the suite now has 97, all passing), a 72-check end-to-end script with a signature-verifying local receiver, and browser checks (see M8 doc §7).

**Fixed:**
- **UI-25:** there was no Leads page.
- New **BUG-30:** a lead-form submission created a second Contact, which made the customer look unverified.
- New **UI-40:** the widget asked for the email twice while the lead form was open.
- Lead deletion is race-safe (404 instead of 500).
- "Forget this customer" now deletes their leads too.

**Updated:**
- `.env.example`: `ASSISTDESK_ALLOW_PRIVATE_WEBHOOKS`, `/api/cron/webhooks`.
- The chatbot save API accepts `leadForm`; the Chats context API returns `lead` / `leadState`; the widget config returns the public form.

**Notes / follow-ups:**
- Rule-based intent detection (AI-14) will be complemented by the M2 `capture_lead` tool.
- There is no API-key access for external systems yet (M11).
- Email notifications need platform SMTP.
- Webhook DNS-rebinding window (SEC-33).
- Status counts are workspace totals (UI-41).
- The PGlite test DB is unreliable for concurrent requests (OPS-10).
- During testing the free AI tier hit its daily limit, so replies used the knowledge-base fallback.

---

## 2026-09-29 — Module 5 (Real-Time Context & Session Management) completed
**Module:** M5 (bonus: SEC-08, SEC-18, SEC-30, BUG-07, BUG-08, AI-08)   **Roadmap phase:** P1   **Author:** Claude (with Muhammad Awais)
**Result:** M5 ≈ 25% → ≈ 90%. All six features (FE-1 to FE-6) and all SRS backend events are implemented. Voice is deferred to Module 3. The full design, the "different scenario" and a demo script are in **[M5_SESSION_CONTEXT.md](M5_SESSION_CONTEXT.md)**.

**Database: migrations `20260929180000_module5_sessions`, `20260929190000_module5_email_threading`, `20260929200000_module5_session_visitor`:**
- New `Contact` model: one per customer, joining email / phone / WhatsApp / Slack / browser identities. It is the "Unified Memory Buffer".
- New `SessionEvent` audit trail and `RateLimitBucket` model.
- `ChatSession` gains:
  - `contactId`, `previousSessionId`;
  - `sessionTokenHash` (secret token, stored hashed);
  - `lastActivityAt`, `closedReason`, `resolution`;
  - `summary` / `summarizedMessageCount`, `messageCount` / `aiMessageCount`;
  - `clientIpHash`, `visitorId`.
- `Chatbot.sessionTimeoutMinutes` (30) and `rateLimitPerMinute` (10); `WorkspaceSetting.crossChannelMemory`; `Ticket.contactId`; `TicketMessage.externalId` (email Message-ID dedupe).
- The backfill sets counters and last activity on existing sessions.

**Added:**
- **Session lifecycle** (`src/lib/session-lifecycle.ts`):
  - start, continue, expire and close, with a reason and a resolution (AI resolved / handled by team / unanswered);
  - customer notices on close;
  - a closed session is final, and the next message starts a linked session.
- **Expiry policies per channel:** widget 30 min (configurable, plus a 24 h cap), Slack 4 h, WhatsApp 24 h, email 7 days, at least 60 min during human takeover. Expiry is applied lazily, when the Chats page loads, and from `/api/cron/sessions` (`CRON_SECRET`).
- **Customer identity** (`src/lib/contacts.ts`):
  - E.164 phone normalisation (`ASSISTDESK_DEFAULT_COUNTRY_CODE`, default 92);
  - find by any identifier, link new ones, merge duplicates; race-safe.
- **Memory** (`src/lib/session-memory.ts`):
  - the last 12 messages;
  - a rolling and final session summary (in the background via `after()`, with an extractive fallback);
  - a customer profile on close;
  - a `<customer_memory>` block with recent sessions on other channels (carried over immediately) and open tickets.
- **Privacy:**
  - masked email and phone;
  - **trust level**: memory for an unverified web visitor (who only typed an email or phone) has identifiers **redacted in code**;
  - unverified sessions are labelled in memory;
  - workspace toggle; memory edit/clear; "Forget this customer".
- **Widget:**
  - secret session token (header / `?session=`) and anonymous visitor id;
  - **End chat**; expiry warning; "New conversation — we still remember" divider;
  - 429 cooldown;
  - **SSE live updates** with a polling fallback.
- **Channels:**
  - WhatsApp and Slack use the same pipeline (contact, session policy, per-conversation limit with a one-time notice, memory);
  - Slack reads the user's email when the `users:read.email` scope is granted.
- **Email** (`src/lib/email-threading.ts`, `email-ingestion.ts`):
  - replies with `[PREFIX-NUMBER]` thread into their ticket, but only from the requester;
  - tickets reopen on reply; quoted text is stripped; HTML is converted to text;
  - Message-ID dedupe;
  - the AI runs after the webhook answers, and its reply uses the thread plus customer memory;
  - no AI follow-ups once a human has answered.
- **Rate limiting** (`src/lib/rate-limit.ts`), PostgreSQL, shared, fail-open, hashed keys:
  - widget per conversation (chatbot setting), per IP and per widget;
  - new sessions per IP; attachments per IP;
  - channel conversations; inbound email; login; signup; "Summarise now".
  - Every breach returns 429 + `Retry-After` and is logged.
- **Real time** (`src/lib/realtime.ts`): event bus plus SSE streams for the widget (`/api/widget/[id]/stream`) and the dashboard (`/api/chat-sessions/events`), with 2 s database polling for multi-instance setups. Measured 2–52 ms.
- **Dashboard APIs:**
  - `GET /api/chat-sessions` (filters + `include`);
  - `GET /api/chat-sessions/[id]/context`, `POST /api/chat-sessions/[id]/summary`;
  - `GET/PATCH/DELETE /api/contacts[/id]`, `GET/POST /api/cron/sessions`.
- **Dashboard UI:**
  - **Chats**: Open / Human / Closed / All, channel and search filters; live updates; expiry countdown; ended reason; *Customer & context* panel with summary, "Summarise now", "What the AI knows", other conversations, tickets and activity; deep links.
  - **Contacts**: list and detail with memory edit, timeline and forget (new sidebar item).
  - **Chatbot settings**: conversation timeout and message rate limit.
  - **Settings**: Cross-channel memory switch.
- **Tests:** `tests/unit/sessions-and-memory.test.ts` (31 cases; the suite now has 78, all passing), plus a 60-check end-to-end script run against the dev server (see M5 doc §12).

**Fixed:**
- **SEC-08:** public chat rate limits and length cap.
- **SEC-18:** the session id is no longer a bearer token; secret token, stored hashed.
- **SEC-30:** the in-memory login limiter is replaced by the shared DB limiter with hashed keys and 30 attempts per IP.
- **BUG-08:** email threading and dedupe; the webhook no longer waits for the LLM.
- **BUG-07:** email ticket numbers now retry on conflict.
- **AI-08:** email AI sees the full latest message and the thread; HTML is converted to text.
- New: the rate limiter used the database's local time (`NOW()`), which gave a wrong `Retry-After` on non-UTC databases; it now uses UTC.
- New: the demo seeder crashed on a fresh database (`adminUser` undefined).
- New: the in-session prompt refused to repeat details the customer had just given ("what was my order number?").
- New: reasoning-model thoughts leaked into summaries; only the tagged output is kept now.
- Dashboard replies and status changes go through the lifecycle: takeover on reply, no reopening closed sessions (409), events logged.

**Updated:**
- `llm-runtime.ts` prompt: company facts come only from the knowledge base, customer-given details may be repeated back, memory privacy rules.
- `ticket-workflow.ts`: AI reply extracted and shared, with thread history and memory.
- Manual tickets link to the requester's Contact.
- `.env.example`: `ASSISTDESK_DEFAULT_COUNTRY_CODE`, cron jobs.

**Notes / follow-ups:**
- Voice channel (M3).
- Redis or `LISTEN/NOTIFY` for multi-instance push.
- Email OTP to verify web identities.
- "Hide anonymous visitors" filter on Contacts.
- Role check on memory edits.
- Concurrency of the email retry was verified only sequentially: the PGlite test database cannot run parallel connections.
- On the free LLM tier, heavy test bursts exhaust the per-minute quota, and replies then fall back to the knowledge-base answer.

---

## 2026-09-29 — Module 7 (User Dashboard) and Module 10 (Knowledge Base) completed
**Modules:** M7 + M10 (bonus: M11 FE-3/FE-4 RBAC, all 4 Critical security issues)   **Author:** Claude (with Muhammad Awais)
**Result:** M7 ≈ 75% → ≈ 90%, M10 ≈ 70% → ≈ 90%. Every proposal feature of both modules is implemented; M10 uses Pinecone once a key is added.

**Database: migration `20260929090000_module7_module10`:**
- New `Notification` model (dashboard alerts, per-user read state) and `PromptTemplate` model (SRS FR-9).
- `User.mustChangePassword`; `TicketMessage.authorName`.
- Embedding tracking: `KnowledgeSource.embeddingModel` / `vectorStore` and `KnowledgeChunk.embeddingModel`.
- Existing sessions are cleared, because session tokens are now stored hashed.

**Module 10: Knowledge Base:**
- **FE-1, real vector storage:**
  - Real embeddings via OpenRouter (`openai/text-embedding-3-small`, using the existing key), with Google or OpenAI as alternatives.
  - An offline keyword model is used if the provider is down; the source is flagged "keyword search only" and an alert is raised.
  - **Pinecone** vectors (one namespace per workspace, SRS SEC-4) switch on automatically when `PINECONE_API_KEY` and `PINECONE_INDEX` are set. Otherwise vectors are stored in PostgreSQL.
- **FE-2, better retrieval:**
  - Section-aware chunking: a heading always starts a new chunk; chunks are ~1000 characters with overlap.
  - Hybrid search: 85% semantic + 15% keyword, with a Unicode tokenizer that handles Urdu and accents.
  - The AI now sees the top 5 **full** chunks, instead of 3 excerpts of 360 characters.
  - The agent's **confidence threshold** now decides which passages may ground an answer (SRS FR-8.5). Off-topic questions get "I don't have that information" plus a handoff offer.
  - Verified with paraphrases that share no keywords with the source ("money back" → Refund Policy, "sole came off" → Warranty, "open on Sunday" → Support hours).
- **FE-3/FE-5, UI:**
  - One Re-sync action; search, filters, sorting and pagination.
  - Search-mode column (Semantic · Pinecone/PostgreSQL / Keyword); "Re-index all"; a real "Test URL" check.
  - Detail page with metadata, a paginated chunk list and a **Test retrieval** box showing overall, semantic and keyword score bars.
  - Deleting a source purges its vectors.
- **FE-4, durable indexing:** sources start PENDING; jobs run after the response (`after()`). Stuck or legacy sources are re-queued when the knowledge-base page loads and by `/api/cron/knowledge` (`CRON_SECRET`). Chunks are replaced atomically.

**Module 7: User Dashboard:**
- **FE-3, alerts:**
  - New **Overview** home page (`/dashboard`) with real KPIs for 7 or 30 days: AI replies, average response time, fallback rate, tokens, open tickets, active and waiting chats, team online, and a per-agent performance table.
  - Knowledge health and recent alerts.
  - **Notifications bell** with an unread badge and mark-as-read, raised for:
    - new chats and chats waiting for a human;
    - new email tickets and low-confidence AI answers;
    - knowledge sync failures and keyword-only indexing;
    - integration errors and failed Slack/WhatsApp/email deliveries;
    - team invites.
- **Tickets (SRS FR-5):**
  - Server-side pagination, sorting and filtering (fixes the "only 50 oldest tickets" bug), and filter chips that work.
  - Real checkboxes with **bulk actions** (status, priority, assign, tag, delete).
  - Timeline shows the real author; internal notes no longer reopen tickets or overwrite the preview.
  - Serialized sidebar edits; a working Markdown toolbar and variables menu.
  - A single canned-response variable set (old spellings still work).
- **Prompts page (SRS FR-9.1–9.6):** CRUD, search, variable chips, live preview, 3 default templates, and "Use prompt template" in ticket AI drafts. Internal notes are excluded from AI drafts.
- **Reports:** only real numbers now (first-response time, resolution time, AI-resolved rate, per-channel figures, AI latency and fallback); the invented metrics are removed.
- **Users:**
  - Search, filters and pagination; only allowed actions are shown.
  - Invites return a **one-time temporary password** and force a password change at first sign-in.
- **Profile and Settings (FE-5):**
  - Change password (signs out other devices).
  - Workspace info and role description; timezone select.
  - Settings are read-only below Admin; the fake theme switch is removed.
- **Shell:**
  - Mobile top bar and off-canvas menu (SRS UI-2).
  - Nested-route highlighting and SVG icons.
  - `loading.tsx`, `error.tsx` and `not-found.tsx`.
  - Temporary-password banner.
  - Login no longer shows demo credentials; signup validates inline and has a confirm-password field.

**Security (all 4 Critical items closed):**
- **SEC-01:** bcrypt password hashing, with automatic upgrade of old SHA-256 hashes. The plaintext/hash-as-password comparison is gone, and password hashes are never selected (global Prisma omit plus narrowed ticket queries).
- **SEC-02:** demo `admin/admin` seeding is removed. The dev-only demo needs `ASSISTDESK_SEED_DEMO=true` and `ASSISTDESK_DEMO_PASSWORD`.
- **SEC-03:** the email webhook **requires** its secret.
- **SEC-04:** **RBAC enforced** on 17 route files: Admin for team, settings, integrations and inboxes; Manager for AI, knowledge, prompts and deletions. Nobody can change the Owner or their own role.
- **SEC-05/13:** login rate limit (5 attempts per 10 minutes), hashed session tokens, `secure` cookie in production.
- **SEC-06:** random temporary passwords for invites.

**Tooling:**
- ESLint now really lints: it extends `next/core-web-vitals` and `next/typescript`; 0 errors.
- `npm install` works without `--legacy-peer-deps`: unused `@langchain/pinecone` removed, `@types/node` bumped to 24.
- Added `bcryptjs`.

**Files:**
- New libs: `src/lib/` `embeddings.ts`, `vector-store.ts`, `knowledge-chunking.ts`, `notifications.ts`, `rbac.ts`, `prompt-templates.ts`, `canned-variables.ts`, `form-validation.ts`.
- Rewritten libs: `src/lib/auth.ts`, `src/lib/knowledge-indexing.ts`.
- Updated libs: `knowledge-runtime.ts`, `llm-runtime.ts`, `prisma.ts`, `demo-data.ts`, `mailer.ts`, `ticket-workflow.ts`, `email-ingestion.ts`, `setup.ts`, `integrations/channel-inbound.ts`.
- New API routes:
  - `app/api/notifications`, `app/api/profile/password`
  - `app/api/prompts` (+ `[id]`), `app/api/tickets/bulk`
  - `app/api/knowledge-sources/{search,reindex,test-url}`, `app/api/cron/knowledge`
- Updated API routes: auth (login, signup, logout), users, profile, tickets (list, `[id]`, messages, draft), canned responses, tags, email inbound, plus role checks on settings, integrations, inboxes, AI agents, chatbots, knowledge sources and uploads.
- UI:
  - New: `app/dashboard/page.tsx` (Overview) plus its loading, error and not-found pages; `overview-workspace.tsx`, `notifications-bell.tsx`, `prompts-workspace.tsx` with its page.
  - Updated: sidebar and config, layout, settings, profile, login, signup, landing, tickets list and detail, canned responses, reports, users, logs, tags, knowledge-base list and detail, the agent Sources tab, and the setup wizard (now ends on Overview).
- Tests: `tests/unit/auth-and-rbac.test.ts`, `tests/unit/knowledge-retrieval.test.ts` (47 unit tests in total). Also `eslint.config.mjs`, `package.json`.

**Verified:**
- `tsc` clean; 47/47 tests; `eslint .` 0 errors; `next build` OK (50 pages).
- End-to-end on a fresh temporary database:
  - **Auth:** signup validation, invite, and the forced password change.
  - **Roles:** the Agent role is refused on settings, invites, agent delete and ticket delete (single and bulk), but can change status.
  - **Security:** the login lockout returns 429 after 5 failures, the email webhook refuses a missing or wrong secret, and ticket responses contain no secrets.
  - **Knowledge base:** real embeddings (SYNCED, `openrouter:openai/text-embedding-3-small`) and semantic retrieval with paraphrases.
  - **Answers:** grounded answers, the off-topic refusal, and the widget answer from the knowledge base.
  - **Tickets:** pagination and page 2, search by number, priority filter, and the bulk update through the UI.
  - **Overview and prompts:** the Overview KPIs and alerts update, and the prompt-template draft uses customer name plus warranty knowledge.

**Found and fixed during testing:**
- The chunker attached headings to the wrong section and merged sections.
- The semantic score calibration was too strict for `text-embedding-3-small`.
- Setup finished on Tickets instead of Overview.
- The dev Prisma client cache check was missing the new models.
- ESLint was scanning the Chrome profile folders.

**Notes / follow-ups:**
- Add `PINECONE_API_KEY` + `PINECONE_INDEX` (dimension 1536, cosine) to use Pinecone, then click "Re-index all".
- Add a Groq key (AI-10): the free OpenRouter models fail intermittently, and the fallback then answers from the knowledge base.
- Set `CRON_SECRET` and schedule `/api/cron/knowledge`.
- Run `npx prisma migrate deploy`. Everyone signs in again once, because of hashed sessions.
- New issues: SEC-30, BUG-26, BUG-27, AI-11.

---

## 2026-09-28 — Module 1 completed (Assistant Creation & Omnichannel Integration)
**Module:** M1 (with small groundwork for M5/M9/M6)   **Roadmap phase:** Module 1   **Author:** Claude (with Muhammad Awais)
**Result:** M1 ≈ 65% → ≈ 92%. All five proposal features (FE-1 … FE-5) are implemented; live Slack/WhatsApp/SMTP tests need real accounts.

**Database — migration `20260928120000_module1_complete`:**
- AIAgent: `tone`, `responseLength`, `maxTokens`. Chatbot: `avatarUrl`, `conversationStarters`, `fallbackDelaySeconds`; `Chatbot → AIAgent` changed from Cascade to **Restrict**.
- KnowledgeSource: `crawlMode`, `maxPages`, `pageCount`. Inbox: `senderName`, `smtpHost/Port/User/Password/Secure`.
- ChatSession: `integrationId`, `externalId`. ChatMessage: `attachments`, `authorName`, `externalId` (unique, used for dedupe).
- Integration: `externalId` (unique per type), `statusMessage`. User: `lastSeenAt`. TicketMessage: `deliveryStatus`, `deliveryError`.
- Data fix: keyless "Groq" agents moved to the managed Default provider.

**Added:**
- **FE-1 appearance and conversation flows**
  - Bot avatar upload (Cloudinary if configured, otherwise local storage); up to 4 conversation-starter chips.
  - The launcher button takes the brand colour and avatar.
  - Markdown replies in the widget; the live preview uses real settings (no fake messages).
- **FE-2 training data**
  - PDF (unpdf) and Word .docx (mammoth) extraction, with a 10 MB limit and a file-type allow-list.
  - Drag-and-drop upload.
  - **Website crawling:** single page, or same-site crawl of up to 25 pages via sitemap and links. It uses Firecrawl when `FIRECRAWL_API_KEY` is set, otherwise a built-in crawler.
  - URL re-sync now fetches the page again.
- **FE-3 channels**
  - **Slack:** Events API, signature verification, DMs and @mentions, threaded replies.
  - **WhatsApp:** Cloud API webhook verify, X-Hub-Signature-256, text replies.
  - Both test their credentials on save (real CONNECTED/ERROR status), encrypt tokens, show step-by-step setup guides, and dedupe retried events.
  - Integrations page: Web Widget row and per-channel on/off toggles.
  - Outbound email for ticket replies and confident AI replies. It uses the inbox's own SMTP (verified on save) or the platform SMTP from `.env`, and shows the delivery status on the ticket.
- **FE-4 behaviour**
  - Tone (Friendly / Professional / Casual / Empathetic / Direct), response length (Short / Balanced / Detailed), and a max-reply-tokens setting.
  - The agent's temperature and token limit are now honoured.
  - **Reply modes work:** Always; Operator offline (based on dashboard presence); Fallback (the AI answers if no human replies within N seconds).
- **FE-5 deploy**
  - Publish / Unpublish (only Live agents answer on channels).
  - Real online/offline status.
  - Pause/resume takes effect immediately; "Test widget" button.
  - Deleting an agent that powers chatbots is blocked with a clear message.
- **Widget:**
  - file and image attachments, an emoji picker, voice typing (Web Speech API);
  - an inline contact card with email and phone validation;
  - a typing indicator, polling every 4 s for new messages, and a "Powered by AssistDesk AI" footer.
- **Chats (dashboard):**
  - team members can reply;
  - Take over (the AI pauses), Hand back to AI, Close and Reopen;
  - live refresh, a mobile layout, and a presence heartbeat.
- **Playground:** conversation history, Markdown, the model and latency per reply, a warning when the knowledge-base fallback answered, and a double-send guard.
- **Tests:** Vitest set up (`npm test`), 31 unit tests covering:
  - encryption, widget tokens and domain matching;
  - SSRF blocking;
  - Slack and WhatsApp signatures and parsing;
  - PDF, DOCX and HTML extraction and the crawler scope;
  - agent and integration config;
  - the LLM reply sanity check.
- `.env.example` documenting every environment variable.

**Fixed:**
- SEC-07: domain allow-list. The iframe Referer is checked, a signed embed token is issued, and the check fails closed.
- SEC-09: SSRF guard with a public-IP check, redirect re-validation and a size cap.
- SEC-10 and SEC-25: provider keys encrypted with AES-256-GCM and never sent to the browser (masked preview only); a blank field on edit keeps the stored key.
- SEC-15, SEC-20, SEC-22, SEC-24, SEC-26.
- BUG-04, BUG-10, BUG-12, BUG-13, BUG-21, BUG-22, BUG-23, BUG-24.
- AI-03: timeouts, logged errors, and managed failover Groq → Gemini → OpenRouter.
- AI-05, AI-06, AI-09.
- DATA-02.
- UI-05, UI-08, UI-12 – UI-17, UI-26 – UI-29.
- DOC-04, OPS-06.

The partial fixes are listed in the VULNERABILITIES.md status log.

**Also fixed during testing:**
- Crawler links containing `#` were skipped.
- The widget treated a `localhost:<other port>` site as the dashboard.
- OpenRouter's retired free models were replaced, and moderation-model replies are rejected.
- Focus returns to the message box after picking an emoji.

**Files:**
- New libs:
  - `src/lib/`: `secrets.ts`, `safe-fetch.ts`, `html-text.ts`, `web-crawler.ts`, `document-extract.ts`, `knowledge-file-types.ts`, `widget-token.ts`, `widget-constants.ts`, `presence.ts`, `uploads.ts`, `conversation-runtime.ts`, `mailer.ts`, `agent-serializer.ts`
  - `src/lib/integrations/`: `slack.ts`, `whatsapp.ts`, `config.ts`, `serialize.ts`, `channel-inbound.ts`, `channel-outbound.ts`
- New routes:
  - `app/api/integrations/slack/events/[integrationId]`, `app/api/integrations/whatsapp/webhook/[integrationId]`
  - `app/api/chat-sessions/[id]` (+ `/messages`), `app/api/presence`, `app/api/uploads/avatar`, `app/api/uploads/[folder]/[file]`, `app/api/widget/[widgetId]/attachments`
- Rewritten:
  - `src/lib/llm-runtime.ts`, `src/lib/chatbot-widget.ts`
  - `app/widget/[widgetId]/page.tsx`, `app/api/widget/[widgetId]/route.ts`, `app/api/widget/[widgetId]/messages/route.ts`
  - `app/api/ai-agents/route.ts`, `app/api/integrations/route.ts`
  - `src/components/widget/chatbot-widget-client.tsx`, `public/assistdesk-widget.js`
- Updated:
  - `prisma/schema.prisma`, `src/lib/prisma.ts` (global omit of secrets)
  - `src/lib/agent-config.ts`, `src/lib/knowledge-indexing.ts`, `src/lib/knowledge-runtime.ts`, `src/lib/ticket-workflow.ts`, `src/lib/setup.ts`, `src/lib/demo-data.ts`, `src/lib/chatbot-config.ts`
  - API routes for chatbots, inboxes, knowledge sources, the ticket draft/messages, integrations `[id]` and `ai-agents/[id]`
  - UI components: agents, agent configuration, chatbots, chatbot configuration, the widget preview, chats, integrations, the inbox editor, the knowledge base, ticket detail, and the new `presence-heartbeat.tsx`
  - their `app/dashboard/**` pages and `layout.tsx`
- Config: `package.json` (+unpdf, mammoth, nodemailer, react-markdown, vitest, vite, @types/nodemailer; `test` script), `vitest.config.mts`, `tests/unit/*`, `tests/fixtures/*`, `.gitignore`, `.env.example`.

**Verified:**
- `tsc` clean; 31/31 tests; Next lint rules 0 errors; `next build` OK.
- End-to-end on a temporary database:
  - signup and the setup wizard;
  - Playground with memory;
  - the widget embedded on a separate origin (allowed and blocked domains, email card, emoji, attachments);
  - Fallback mode, human reply, takeover and hand-back;
  - avatar upload, starters, pause;
  - PDF, DOCX and a 3-page crawl, with answers from them;
  - signed and forged Slack/WhatsApp webhooks, and dedupe;
  - SMTP verification, and a real email captured by a local SMTP server.

**Notes / follow-ups:**
- Set `ASSISTDESK_ENCRYPTION_KEY` (required in production). Add a free Groq key for faster answers (AI-10).
- Run `npx prisma migrate deploy` on your database.
- Live Slack/WhatsApp tests need a Slack app, a Meta developer app and a public URL (e.g. `ngrok http 3000`).
- ESLint config lints nothing (OPS-04). Installs need `--legacy-peer-deps` (OPS-07).
- Nothing committed (per request).

---

## 2026-09-28 — Baseline audit & 60% roadmap (no code changes)
**Module:** All (planning)   **Roadmap phase:** P0   **Author:** Claude (with Muhammad Awais)
**Files:**
- ROADMAP.md (new)
- VULNERABILITIES.md (new)
- CHANGELOG.md (new)

**Added:**
- Full audit of the 30% codebase against the Proposal, SRS (FR-1 … FR-17, NFRs) and SDS Chapter 3–5.
- Module-by-module completion estimate, chosen modules for the 60% milestone, and a dated plan up to the 15 Oct 2026 deadline.
- Vulnerability / issue register (security, bugs, data, UI, docs mismatch). Nothing was fixed yet — list only.

**State of the repo at audit time:**
- `main` is level with `origin/main` (last commit `4a11868 "updated"`, 2026-05-11).
- ~21 files of **uncommitted** chatbot-widget runtime work (widget API, `/widget/[widgetId]` page, `public/assistdesk-widget.js`, migration `20260511073000_add_chatbot_widget_runtime`). Commit this first (roadmap P0).
- `tsc --noEmit` passes, `eslint` passes.
- No PostgreSQL is installed/running on this machine, so the app could not be exercised end-to-end during the audit.
