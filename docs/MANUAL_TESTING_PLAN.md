# AssistDesk AI — End-to-End Manual Testing Plan

> A practical, feature-by-feature QA playbook so you can manually test **every single capability** in AssistDesk AI yourself using real browser actions, sample stores, email simulators, and API calls.

- Total Manual Test Scenarios: **62** across **16 Phases** (`MT-01` to `MT-62`)
- Reference Index: [DOCUMENTATION.md](../DOCUMENTATION.md) | [TESTING_AND_OPERATIONS.md](./TESTING_AND_OPERATIONS.md) | [API_AND_WEBHOOKS.md](./API_AND_WEBHOOKS.md)

---

## Pre-Flight: Choose How You Want to Run the App

You have two ways to test manually:

### Option A — Standard Local Server (`http://localhost:3000`)
Best when testing **everything** including custom workspaces, `.env` keys (Groq/OpenRouter/Google/Deepgram/Stripe), webhooks, and local PostgreSQL.

1. Start PostgreSQL and push migrations:
   ```powershell
   docker compose up -d
   npx prisma migrate deploy
   ```
2. Start the app:
   ```powershell
   npm run dev
   ```
3. *(Optional, huge time-saver)* Seed the pre-populated **"Northwind Gadgets (sample)"** workspace with one click via CLI:
   ```powershell
   node scripts/sample-workspace.mjs
   ```
   - Prints temporary credentials for **`owner@assistdesk.test`** (`OWNER`) and **`agent@assistdesk.test`** (`AGENT`).
   - Seeds 1 Agent, 1 Chatbot, 1 Inbox, 1 Indexed Knowledge Source (Northwind Gadgets store policies), 1 Website Chat + Lead (`Ali Khan`), 1 Escalated WhatsApp Chat (`#1042`), 1 Open Ticket (`#1`), 1 Scheduled Appointment, 1 Pending Refund Request (`8500 PKR`), 1 Custom Role (`Support Lead`), and 1 Inactive Webhook.
   - To wipe all sample data later: `node scripts/sample-workspace.mjs --delete`.

### Option B — Isolated Demo Server (`http://localhost:3100`)
Best for clean repeatable demo testing in an isolated `.next-test` build with built-in sample store enabled:
```powershell
npm run demo
```
- Opens on `http://localhost:3100`
- Admin login email: `admin@assistdesk.local` (password printed in terminal).

> **Tip on Built-In Sample Store Orders (`src/lib/sample-store.ts`)**: When running in development or with `ASSISTDESK_SAMPLE_STORE="true"`, `/api/sample-store/orders/[orderNumber]` and `/api/sample-store/invoices` are live with header `Authorization: Bearer demo-store-key`. Any order number between `1000` and `99999` works deterministically:
> - `#1042` → `OUT_FOR_DELIVERY`, 2x *2-slice toaster* (`11,600 PKR`), delivered today
> - `#1003` → `DELIVERED`, 2x *Blender 600 W* (`19,800 PKR`), delivered yesterday (ideal for Refund + Invoice testing!)

---

## Phase 1: Health, Auth, Verification, Password Reset & Setup Wizard

| ID | Feature | Prerequisites | Exact Steps | Expected Outcome |
|---|---|---|---|---|
| **MT-01** | **Health Check & Boot** | Server running | 1. Open `http://localhost:3000/api/health` in browser.<br>2. Open `http://localhost:3000/`. | `/api/health` returns HTTP `200` JSON showing app & DB status `ok`. Landing page loads cleanly with Sign Up / Login links. |
| **MT-02** | **Sign Up & Email Verification** | Clean email address + SMTP/Brevo configured (or inspect server logs/DB token if local without mail) | 1. Go to `/signup`.<br>2. Submit invalid email or short password first.<br>3. Submit valid workspace name, full name, email, and strong password.<br>4. Try logging into `/dashboard` *before* verifying email.<br>5. Open verification link on `/verify-email?token=...`. | Invalid inputs show inline validation errors. Unverified users cannot enter `/dashboard` (redirected to verification notice). Opening valid `/verify-email` link verifies `isEmailVerified = true` and allows sign-in. |
| **MT-03** | **Login, Logout & Rate Limiting** | Verified user account | 1. Go to `/login`.<br>2. Enter wrong password repeatedly (6+ attempts).<br>3. Wait for cooldown or use valid user credentials.<br>4. Verify `/dashboard` loads.<br>5. Click Logout. | Repeated bad logins return `429 Too Many Requests`. Valid login sets `httpOnly` `assistdesk_session` cookie and opens `/dashboard`. After Logout, visiting `/dashboard` redirects to `/login`. |
| **MT-04** | **Forgot & Reset Password** | Existing verified user | 1. Go to `/login` → **Forgot Password** (`/forgot-password`).<br>2. Enter user email.<br>3. Open reset link `/reset-password?token=...`.<br>4. Set new password and sign in at `/login`. | Old password stops working; new password succeeds and logs into `/dashboard`. Reset token cannot be reused a second time. |
| **MT-05** | **First-Run Setup Wizard** | Newly signed-up owner account with no setup yet | 1. Sign in and visit `/setup`.<br>2. Walk through workspace basics, first Inbox, AI Agent, starter Knowledge source, and Chatbot.<br>3. Complete the wizard. | Wizard creates working Inbox, AI Agent, Knowledge source, and Chatbot without errors and navigates into `/dashboard`. |
| **MT-06** | **User Profile Management** | Signed-in user | 1. Navigate to `/dashboard/profile`.<br>2. Update Full Name (and password if changed) and save.<br>3. Reload page. | Updated name persists across reloads and shows in header/audit logs. |

---

## Phase 2: Users, RBAC, Custom Roles, Audit Logs & Edge Security

| ID | Feature | Prerequisites | Exact Steps | Expected Outcome |
|---|---|---|---|---|
| **MT-07** | **Team Members & Role Assignment** | Signed in as `OWNER` or `ADMIN` | 1. Open `/dashboard/users`.<br>2. Invite/create a new user with `AGENT` role and a second user with `MANAGER` role.<br>3. Toggle/update a user's active status or role.<br>4. Sign in with the `AGENT` account in an Incognito window. | New users appear in `/dashboard/users`. `AGENT` can view Chats/Tickets but gets denied (`403` / hidden controls) on Admin-only actions like deleting KB sources, viewing webhook secrets, or approving refunds. |
| **MT-08** | **Custom Roles & Granular Permissions** | Signed in as `OWNER` | 1. Open `/dashboard/roles`.<br>2. Create a custom role (e.g., `Senior Support`) based on `AGENT`, adding `refunds.approve` and `audit.view`.<br>3. Assign the custom role to an Agent user on `/dashboard/users`.<br>4. Refresh as that Agent. | That Agent can now see Audit Logs and approve refunds, while standard `AGENT` users still cannot (`access.ts` permission check enforces live DB overrides). |
| **MT-09** | **Audit Logs & Sensitive Redaction** | Actions performed above | 1. Open `/dashboard/logs` → **Audit Log** tab.<br>2. Filter by category (e.g. `settings`, `security`) or actor.<br>3. Save a Slack Webhook URL or API Key elsewhere, then return to Audit Logs. | Audit events list actor, timestamp, action, and summary. Denied RBAC attempts appear too. Secrets/passwords/Slack URLs are redacted (`[REDACTED]`), never printed in plaintext. |
| **MT-10** | **Edge CSRF & Frame Header Protection** | Logged-in session cookie in browser + PowerShell terminal | 1. Run cross-origin `POST` from PowerShell carrying cookie:<br>`curl.exe -i -X POST http://localhost:3000/api/tickets -H "Origin: https://evil.example" -H "Cookie: assistdesk_session=..."`<br>2. Inspect response headers of `http://localhost:3000/dashboard` vs `http://localhost:3000/widget/<widgetId>`. | Cross-origin `POST` with session cookie returns `403` from `middleware.ts`. `/dashboard` includes `X-Frame-Options: DENY` + `frame-ancestors 'none'`, while `/widget/<widgetId>` allows framing. |

---

## Phase 3: AI Agents, System Prompts, Automations & Playground

| ID | Feature | Prerequisites | Exact Steps | Expected Outcome |
|---|---|---|---|---|
| **MT-11** | **AI Agent CRUD & Search** | Signed in as Admin/Owner | 1. Open `/dashboard/ai-agents`.<br>2. Click **New Agent**, set name, instructions, temperature, and primary model (plus fallback chain if configured).<br>3. Test search box & view switcher.<br>4. Open `/dashboard/ai-agents/[id]`. | Agent saves cleanly, shows up in list, filters correctly, and opens detail/workspace tabs. |
| **MT-12** | **Playground Token Streaming & Metrics** | Valid AI API key (`GROQ`, `GOOGLE`, or `OPENROUTER`) configured | 1. Inside `/dashboard/ai-agents/[id]` → **Playground**, enable Knowledge Base.<br>2. Ask a question covered in KB.<br>3. Watch the response area during generation. | Reply streams token-by-token instead of waiting to complete, then displays **First word** (ms) and **Complete** (ms) latency metrics. |
| **MT-13** | **Prompt Templates & Variables** | Signed in as Admin/Manager | 1. Open `/dashboard/prompts`.<br>2. Create a template containing `{{customer_name}}` and `{{order_number}}`.<br>3. Search for it, edit it, validate empty title rejection, and delete a throwaway template. | Template saves, variable chips/placeholders are preserved, search matches accurately, and invalid blank form shows error. |
| **MT-14** | **Agent Automations & Intent Rules** | Agent detail page | 1. Open Automations section under `/dashboard/ai-agents/[id]`.<br>2. Inspect default automation rules + help text.<br>3. Add/enable an intent rule (e.g., keyword/intent trigger) and test matching phrase in Playground. | Rule persists across reload; when matching phrase is sent, rule triggers configured action/tool or priority behavior. |

---

## Phase 4: Knowledge Base (Text, Files, `.doc`, Crawling & Bulk Actions)

| ID | Feature | Prerequisites | Exact Steps | Expected Outcome |
|---|---|---|---|---|
| **MT-15** | **Paste Text Source & Chunk Inspection** | Admin/Manager user | 1. Open `/dashboard/knowledge-base`.<br>2. Add **Text** source (e.g., custom store warranty FAQ with a unique code like `WARRANTY-991`).<br>3. Wait for status to change `PENDING` → `INDEXED`.<br>4. Open `/dashboard/knowledge-base/[id]`. | Status turns `INDEXED`; chunk list shows split text segments and vector/embedding metadata. |
| **MT-16** | **Document File Upload (`.pdf`, `.docx`, `.doc`, `.txt`)** | Sample `.pdf`, `.docx`, or Microsoft Word `.doc` file | 1. On `/dashboard/knowledge-base`, upload a `.doc` / `.docx` / `.pdf` file.<br>2. Watch upload progress bar.<br>3. Click into the created source once `INDEXED`. | Progress bar animates smoothly; extracted document text is readable inside the detail view without garbled binary bytes. |
| **MT-17** | **URL Single-Page & Website Crawl + SSRF Guard** | Admin user | 1. Add URL source in `single` mode for a public docs page (`https://example.com`).<br>2. Add a URL source in `crawl` mode on a multi-page site.<br>3. Try adding `http://127.0.0.1:3000/api/health` or `http://169.254.169.254/latest/meta-data/`. | Public URLs index cleanly (`crawl` captures multiple linked pages). Localhost/metadata IP URLs are **rejected** by SSRF protection (`isPrivateUrl`). |
| **MT-18** | **Zustand List Persistence & Bulk Re-Index / Delete** | At least 2 KB sources; test both Admin & Agent | 1. Set a search term and sort order on `/dashboard/knowledge-base`.<br>2. Open one source detail page, then click **Knowledge Base** in the sidebar.<br>3. Select 2 throwaway sources via checkboxes → click **Re-index**, then select again → **Delete**.<br>4. Repeat check as an `AGENT`. | Filter & sort state remain preserved when returning via sidebar. Bulk re-index & delete work cleanly for Admin (chunks deleted too), while `AGENT` is blocked from bulk mutations (`403`). |

---

## Phase 5: Chatbots, Embeddable Website Widget & Live Presence

| ID | Feature | Prerequisites | Exact Steps | Expected Outcome |
|---|---|---|---|---|
| **MT-19** | **Chatbot Customization & Branding** | Admin user | 1. Open `/dashboard/chatbots` → create or edit a Chatbot (`/dashboard/chatbots/[id]`).<br>2. Customize brand color, welcome message, suggested starter prompts, idle timeout (e.g. `15` min), and attachments toggle.<br>3. Save and open `/widget/<widgetId>` in a new tab. | Widget renders updated color, welcome text, and starter prompt chips immediately. |
| **MT-20** | **Allowed Domains Enforcement** | Chatbot settings | 1. In `/dashboard/chatbots/[id]`, set Allowed Domains to `trusted-site.example`.<br>2. Create a tiny local HTML file embedding `<script src="http://localhost:3000/assistdesk-widget.js" data-widget-id="...">` and open it on `http://localhost:8080` (not in list).<br>3. Add `localhost` to Allowed Domains and reload. | Before whitelisting `localhost`, widget/messages API rejects unlisted origin. Once `localhost` is added, Shadow DOM bubble mounts and chat works normally. |
| **MT-21** | **Widget Token Streaming & Grounded KB Replies** | Indexed KB (`MT-15` or sample policies) + Chatbot linked to Agent | 1. Open `/widget/<widgetId>`.<br>2. Ask `"What is WARRANTY-991?"` (or `"How long does shipping take?"`).<br>3. Click thumbs-up / thumbs-down feedback on the AI reply. | Response streams live in chat bubble (`delta` chunks → saved message); cites policy facts from KB. Feedback rating saves to `MessageFeedback` and affects Analytics. |
| **MT-22** | **Model Failure Fallback Mode** | Temporarily set invalid/empty AI key on test agent or offline model | 1. Ask a question covered in KB when all LLM providers fail. | System does not crash with blank error: switches cleanly to extractive KB snippet / `FALLBACK` reply mode so visitor gets a graceful answer or handover message. |
| **MT-23** | **Visitor Live Presence & Bi-Directional File Reply** | Two browser windows side-by-side: Window 1 = `/dashboard/chats`; Window 2 = `/widget/<widgetId>` | 1. Open widget in Window 2 and send `"Hello"`.<br>2. Observe Window 1 (`/dashboard/chats`) for that session.<br>3. In Window 1, pause/take over as Agent, insert an emoji at cursor position, attach a PNG image, and click Send.<br>4. Close Window 2 widget tab and wait 35 seconds. | Window 1 shows green dot (`Online now`) live via SSE while Window 2 is open. Visitor in Window 2 immediately sees the agent's text, emoji, and uploaded image. After closing Window 2, Window 1 presence transitions back to offline within ~30–35s. |

---

## Phase 6: Live Voice Calls (Deepgram STT/TTS & Barge-In)

| ID | Feature | Prerequisites | Exact Steps | Expected Outcome |
|---|---|---|---|---|
| **MT-24** | **Voice Call End-to-End (STT → LLM → TTS)** | Valid `DEEPGRAM_API_KEY` in `.env`, Voice enabled on Chatbot, working microphone (or Playwright test `VOICE_LIVE_WAV`) | 1. Open `/widget/<widgetId>` and verify phone/mic **Voice Call** button is visible (and verify it disappears when toggled OFF in chatbot settings).<br>2. Click **Start Voice Call** and grant mic permission.<br>3. Inspect Network tab on `POST /api/widget/[widgetId]/voice`.<br>4. Speak a question (e.g., `"How long does shipping take?"`), wait for spoken AI reply.<br>5. Interrupt mid-sentence by speaking again (**barge-in**).<br>6. Click **Hang Up**. | `/voice` returns short-lived Deepgram token only (`DEEPGRAM_API_KEY` never exposed). User speech transcribes live; AI reply streams phrase-by-phrase as clean spoken audio without raw Markdown (`**`, `#`). Barge-in stops playback immediately. Chat transcript is saved as a `VOICE` session under the Contact with `firstAudioMs` visible in Analytics. |
| **MT-25** | **Voice Call Start Rate Limit** | Voice enabled | 1. Rapidly trigger `POST /api/widget/[widgetId]/voice` repeatedly within 1 minute from same session/IP. | Rate limiter blocks excessive requests with `429` status without leaking credentials. |

---

## Phase 7: Session Memory, Contacts & SEC-31 OTP Verification

| ID | Feature | Prerequisites | Exact Steps | Expected Outcome |
|---|---|---|---|---|
| **MT-26** | **3-Layer Session Memory & Summary** | Active chat widget | 1. Have a 15-turn conversation in widget mentioning your favorite gadget, city, and order `#1042` early in turns 1–2.<br>2. Continue chatting past turn 13 (`HISTORY_WINDOW = 12`).<br>3. Ask `"What order number did I ask about earlier?"`. | AI recalls early details from rolling session summary / contact memory even though raw context window only keeps last 12 turns. |
| **MT-27** | **Cross-Channel Contact History (`/dashboard/contacts`)** | Sample workspace (`Ali Khan`) OR same customer using Email + Widget | 1. Open `/dashboard/contacts` and click **Ali Khan** (`/dashboard/contacts/[id]`).<br>2. Check linked sessions, tickets, leads, appointments, and persistent `memory` notes. | Single Contact profile unifies Website Chat, WhatsApp/Email history, Lead, Ticket, and AI memory summary. |
| **MT-28** | **SEC-31 OTP Verification & Redaction Guard** | Chatbot + sample store/Shopify order `#1042` belonging to `ali.khan@example.com` | 1. Start a fresh incognito widget session without logging in/verifying email.<br>2. Ask for customer private details / refund on `ali.khan@example.com` order `#1042`.<br>3. Trigger verification flow (`POST /api/widget/[widgetId]/verify` — enter email, receive 6-digit OTP, submit code). | Unverified session cannot read private customer records or submit refunds, and identifiers are redacted. Entering valid 6-digit OTP verifies the session so order/refund actions unlock for *that* customer's own email only (still blocks other customers' orders). |

---

## Phase 8: Agentic Tools, Confirmations, Appointments, Refunds & Invoices

| ID | Feature | Prerequisites | Exact Steps | Expected Outcome |
|---|---|---|---|---|
| **MT-29** | **Built-in Tool Inspector & Dry/Live Test Runner** | Admin user on `/dashboard/tools` | 1. Open `/dashboard/tools` and inspect all 11 built-in tools.<br>2. Open **Test Runner** on `lookup_ticket_status` or `check_availability` (dry-run / test input).<br>3. Run test and inspect output JSON. | Tool schema, parameters, and execution result render clearly without mutating unintended production data during dry runs. |
| **MT-30** | **Custom HTTP Tool + Sample Store Order Lookup** | `npm run dev` (sample store active) or `ASSISTDESK_SAMPLE_STORE=true` | 1. On `/dashboard/tools`, click **Create Custom Tool**.<br>2. Name: `track_demo_order`, Method: `GET`, URL: `http://localhost:3000/api/sample-store/orders/{{orderNumber}}`, Auth Header: `Authorization: Bearer demo-store-key`, Parameter: `orderNumber` (string, required).<br>3. Note: in strict prod mode (`ASSISTDESK_ALLOW_PRIVATE_TOOLS=false`), `localhost` URL is rejected by SSRF guard — test that block too if testing prod flags!<br>4. Ask the Chatbot linked to that Agent: `"Where is my order #1042?"`. | Agent invokes HTTP tool, retrieves real-time JSON (`OUT_FOR_DELIVERY`, `2-slice toaster`, tracking number), and answers naturally. Tool call appears in `/dashboard/logs` **Action Logs**. |
| **MT-31** | **Human Confirmation Gate (`Yes` / `No`)** | Active chat with Agent that has `book_appointment` or `request_refund` enabled | 1. Ask chatbot: `"Book an appointment for tomorrow at 10am with email test@example.com about billing"`.<br>2. Check `/dashboard/appointments` *before* replying.<br>3. Reply `"No"` in chat → verify no appointment created.<br>4. Repeat request, then reply `"Yes"`. | Step 2 shows **zero** appointment rows created yet (confirmation pending, 30-min TTL). Replying `"No"` cancels cleanly. Replying `"Yes"` executes `book_appointment`, returns booking confirmation, and creates row in `/dashboard/appointments`. |
| **MT-32** | **Appointment Conflict Check** | Existing booking from `MT-31` | 1. Ask chatbot to book a *second* appointment at the exact same date/time slot. | `check_availability` / `book_appointment` detects overlap and offers next available slots instead of double-booking. |
| **MT-33** | **Customer Refund Request & Manager Approval** | Verified customer chat (`MT-28`) + order `#1003` or `#1042`; two logins: `AGENT` and `MANAGER`/`OWNER` | 1. In chat, ask to request a refund for `#1003` with reason `"Damaged blender"` → confirm with `"Yes"`.<br>2. Try requesting the exact same refund again (duplicate check).<br>3. Sign in as standard `AGENT` → visit `/dashboard/refunds` and try clicking Approve.<br>4. Sign in as `MANAGER` or `OWNER` → `/dashboard/refunds`, enter note `"Approved under 30-day policy"`, click **Approve** (and test **Decline** on a second test refund). | Refund moves to **Waiting** tab (and triggers team notification); duplicate request is refused. `AGENT` is refused approval (`403`). `MANAGER` approval moves item to **Decided** tab, notifies customer in chat thread, creates Audit Log entry, and executes connector refund (or marks payout when no store linked). Declining emails customer. |
| **MT-34** | **Signed Customer Invoices (`/invoice/[token]`)** | Chatbot with `get_invoice` tool enabled | 1. In verified widget chat, ask `"Can I get the invoice for my order #1003?"`.<br>2. Copy returned `/invoice/<token>` URL and open it in an **incognito (signed-out)** tab.<br>3. Click Print / Inspect response header `X-Robots-Tag`.<br>4. Tamper with 1 character of `<token>` and reload. | Signed-out customer views formatted printable invoice (`INV-1003`, `sample` watermark clearly labeled, `no-print` hides print button in PDF, `X-Robots-Tag: noindex`). Tampered or expired token shows clean invalid/expired error page. |
| **MT-35** | **Action Logs & LangGraph Chain-of-Thought** | Completed tool chats above | 1. Open `/dashboard/logs` → **Action Logs** (Agent Runs).<br>2. Filter by tool name or status.<br>3. Expand run trace. | Displays step-by-step LLM calls, tool arguments, tool latency, duration, and final status (`SUCCESS` / `FAILED`). |

---

## Phase 9: Inboxes, Tickets, Automation Rules, Block-List & Email CLI

| ID | Feature | Prerequisites | Exact Steps | Expected Outcome |
|---|---|---|---|---|
| **MT-36** | **Inboxes, Canned Responses & Tags** | Admin/Agent | 1. Go to `/dashboard/inboxes/new`, create inbox `"Billing Support"` (`BIL`), enable auto-reply message, save.<br>2. Go to `/dashboard/canned-responses` and create snippet `"Refund Timeline"`.<br>3. Go to `/dashboard/tags` and create tag `"VIP"`. | Inbox appears in `/dashboard/inboxes` (`BIL-1`, `BIL-2` numbering); canned response and tag are selectable inside `/dashboard/tickets/[id]`. |
| **MT-37** | **Ticket Creation, Views, Filters, Bulk & Replies** | Logged in on `/dashboard/tickets` | 1. Create a manual ticket with high priority.<br>2. Test search bar, status filter, priority filter, and pagination.<br>3. Open `/dashboard/tickets/[id]`: send public **Agent Reply** using Canned Response, add an **Internal Note**, apply Tag `"VIP"`.<br>4. Select multiple tickets in list → bulk update status. | Filters/search update list accurately. Public reply appends `AGENT` message; Internal Note stays team-only (`INTERNAL_NOTE`); bulk status updates reflect immediately. |
| **MT-38** | **Inbound Email CLI & Threading (`npm run email:*`)** | Running local dev server (`npm run dev`) + `.env` configured | 1. Test outbound SMTP setup:<br>`npm run email:test`<br>2. Simulate new customer email:<br>`npm run email:receive -- --from buyer@example.com --name "Sana Tariq" --subject "Broken charger" --text "My charger stopped working."`<br>3. Check `/dashboard/tickets` for new ticket + auto-reply behavior.<br>4. Simulate customer reply onto that ticket:<br>`npm run email:receive -- --reply <TICKET_NUMBER> --text "Here is my photo, order #1042"` | `email:test` confirms SMTP delivery cleanly. `email:receive` creates a new `EMAIL` ticket (and sends inbox auto-reply if configured). `--reply` appends onto the *existing* ticket thread rather than creating a duplicate ticket! |
| **MT-39** | **Ticket Block-List & Automation Rules** | Ticket automation / settings configured on Inbox or Agent | 1. Add `spammer@blocked.test` to block-list.<br>2. Run `npm run email:receive -- --from spammer@blocked.test --subject "Free promo" --text "Buy now"`.<br>3. Send an urgent angry email (`"My payment was stolen! Legal action!"`) from normal email. | Blocked sender email does **not** trigger AI replies/auto-replies or is dropped per block rule. Urgent negative email auto-sets `URGENT`/`HIGH` priority and triggers escalation rule. |

---

## Phase 10: Omnichannel Integrations & E-Commerce / CRM Connectors

| ID | Feature | Prerequisites | Exact Steps | Expected Outcome |
|---|---|---|---|---|
| **MT-40** | **Gmail / IMAP Mailbox Polling** | Test Gmail App Password / IMAP credentials on `/dashboard/integrations` | 1. Open `/dashboard/integrations` → Email (IMAP) → enter IMAP host, port, username, password, link Inbox & Agent.<br>2. Trigger sync / wait 30s poll.<br>3. Re-run sync immediately. | Unread email becomes a Ticket (`EMAIL` source). Repeating sync skips already-seen `Message-ID` (no duplicates); password stays encrypted in DB. |
| **MT-41** | **Slack Events & WhatsApp Cloud Signatures** | Slack signing secret / WhatsApp App Secret & Verify Token in `/dashboard/integrations` | 1. **WhatsApp Verify**: `GET /api/integrations/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=<TOKEN>&hub.challenge=12345`.<br>2. Send WhatsApp `POST` with invalid `X-Hub-Signature-256`, then valid HMAC signature.<br>3. Send Slack `POST /api/integrations/slack/events` with stale timestamp (>5 min old) or bad `X-Slack-Signature`. | WhatsApp returns `12345` plain text on valid token. Unsigned/forged/replayed Slack & WhatsApp payloads return `401`/`403`; valid signed payloads process conversation replies cleanly. |
| **MT-42** | **HubSpot & Shopify Connectors** | `/dashboard/connectors` | 1. Try saving invalid Shopify domain (`not-myshopify.com`).<br>2. Connect valid test/mock Shopify (`*.myshopify.com` + token) and HubSpot API key.<br>3. Trigger order lookup (`shopify_order_status`) & lead sync.<br>4. Simulate temporary connector outage on a refund/sync. | Invalid Shopify domain rejected (`audit-and-permissions` rule). Valid connector syncs orders/leads cleanly; transient sync failure records pending retry without deleting connector credentials. |

---

## Phase 11: Lead Generation, Scoring & Signed Outgoing Webhooks

| ID | Feature | Prerequisites | Exact Steps | Expected Outcome |
|---|---|---|---|---|
| **MT-43** | **Pre-Chat Lead Form & Skip Option** | Chatbot with Lead Form ON in `/dashboard/leads/settings` & chatbot config | 1. Open widget `/widget/<widgetId>`.<br>2. On first open, inspect pre-chat Lead Form. Test **Skip** link/button if optional, then send a message.<br>3. In another fresh session, fill Name, Email, Company, Phone and submit form. | Skipping still lets visitor chat with streamed AI replies. Submitting calls `POST /api/widget/[widgetId]/lead`, creates a `FORM` Lead on `/dashboard/leads`, and proceeds to chat. |
| **MT-44** | **Intent Auto-Capture & Deduplication** | Active chatbot with Lead capture enabled | 1. Chat naturally, then send high-intent message: `"We need enterprise pricing and a quote for 50 seats next week."`<br>2. Send a follow-up buying message in the *same* session: `"Can you include annual onboarding in that quote?"`.<br>3. Open `/dashboard/leads` and `/dashboard/leads/[id]`. | First intent message creates an `AUTO` Lead with calculated intent score & timeline event. Second message **updates** the existing open Lead instead of creating a duplicate row. |
| **MT-45** | **Lead Pipeline Management & CSV Export** | Leads on `/dashboard/leads` | 1. Filter by status, channel, or source.<br>2. Click **Export CSV**.<br>3. Open `/dashboard/leads/[id]`: change status `NEW` → `QUALIFIED`, assign owner, add note. | CSV downloads cleanly with all filtered leads. Status change appends `STATUS_CHANGED` timeline entry cleanly. |
| **MT-46** | **Signed Outgoing Webhooks & Secret Security** | Webhook test receiver (e.g. `webhook.site` or local Node listener) configured in `/dashboard/leads/settings` | 1. Configure webhook URL and copy signing secret as `OWNER`/`ADMIN`.<br>2. Sign in as `AGENT` and visit `/dashboard/leads/settings` (or call API).<br>3. Trigger a new Lead / Lead update.<br>4. Verify incoming request `X-AssistDesk-Signature` (`HMAC-SHA256` of raw body using secret).<br>5. Point webhook to a failing `500` endpoint and inspect retry state. | Webhook secret is **hidden** from `AGENT` role (`p1-fixes` check). Successful delivery passes valid `HMAC-SHA256` verification; failing deliveries schedule retries (`30s` → `120s` → `600s`). |

---

## Phase 12: Escalations, Routing, SLA Watchdog & Hand-Back

| ID | Feature | Prerequisites | Exact Steps | Expected Outcome |
|---|---|---|---|---|
| **MT-47** | **Escalation Triggers (Human Request, Urdu/Roman Urdu Sentiment, Tool Failure)** | Chatbot with Escalations enabled | Test 3 ways in separate fresh chats:<br>1. Explicit: `"Let me talk to a human agent please"`<br>2. Sentiment (English / Roman Urdu / Urdu): `"Bakwas service hai, bohat gussa aa raha hai!"`<br>3. Tool error / sensitive topic trigger phrase. | All 3 escalate cleanly, attach AI-generated handover brief (`summary`), set `PENDING` status in `/dashboard/escalations`, and notify team. |
| **MT-48** | **Routing Modes (Queue, Round-Robin, Online Check) & Slack Alerts** | 2+ active team members; `/dashboard/escalations/settings` | 1. Set Slack incoming webhook URL (`https://hooks.slack.com/services/...`), enable Email alerts, click **Test Alert**.<br>2. Check Audit Log to confirm Slack webhook URL is NOT stored/shown in plaintext.<br>3. Set routing to **Round-Robin** among online agents and trigger 2 escalations back-to-back.<br>4. Log out all agents (nobody online) and trigger a 3rd escalation. | Test alert delivers to email/Slack. Round-Robin rotates between online agents (never picks offline users). When 0 agents are online, escalation cleanly falls back to shared `QUEUE`. |
| **MT-49** | **Accept Lock, Agent Reply, Hand-Back to AI & CSV Export** | Pending escalation in `/dashboard/escalations` | 1. Open `/dashboard/escalations` in 2 windows (Owner + Agent) and click **Accept** almost simultaneously.<br>2. In the winning session, chat with customer (`AI paused` shown in widget).<br>3. Test **Hand back to AI** (both standard hand-back and **Keep with team** / Resolve).<br>4. Click **Export CSV** on Escalations page. | Database `FOR UPDATE` lock guarantees only one agent claims the escalation (second gets conflict notice). Hand-back resumes AI on subsequent widget messages; Resolve closes cleanly; CSV downloads accurate queue metrics. |
| **MT-50** | **SLA Breach Watchdog** | Short SLA configured (e.g. `1` minute) | 1. Trigger a `PENDING` escalation and leave it unaccepted past `slaDueAt`.<br>2. Wait ~60–90 seconds (or call `POST /api/cron/escalation-sla` with `CRON_SECRET`). | Escalation gets flagged SLA breached and dispatches overdue alert via Email & Slack once. |

---

## Phase 13: Analytics, Improvement Areas & Reports

| ID | Feature | Prerequisites | Exact Steps | Expected Outcome |
|---|---|---|---|---|
| **MT-51** | **Analytics Dashboard & Latency Percentiles** | Mix of streamed chats, voice call, KB hits, and negative feedback | 1. Open `/dashboard/analytics`.<br>2. Verify KPI cards (Conversations, Resolution Rate, Avg/Median First-Word ms, p95 latency, Voice first-audio ms).<br>3. Filter by channel (`WEB_WIDGET`, `VOICE`, `WHATSAPP`) and date range (`7d` vs `30d`). | Charts & KPI cards dynamically recalculate when switching filters; streaming first-word and voice latencies match observed runs. |
| **MT-52** | **Knowledge Gaps & Reports Export** | At least 1 unanswered question or thumbs-down feedback | 1. Open `/dashboard/analytics/improve`.<br>2. Open `/dashboard/analytics/reports` and `/dashboard/reports`.<br>3. Generate/download CSV report. | Improvement page highlights low-confidence / thumbs-down topics to add to KB; report view loads cleanly and CSV export downloads valid tabular data. |

---

## Phase 14: Subscription Billing, Plan Limits & Stripe Test Mode

| ID | Feature | Prerequisites | Exact Steps | Expected Outcome |
|---|---|---|---|---|
| **MT-53** | **Plan Limits & Usage Enforcement** | Workspace on `FREE` plan (limit: `100` AI replies, `1` agent, `1` chatbot, `3` KB sources, `1` seat) | 1. Open `/dashboard/billing` and inspect usage meters + monthly/yearly price toggle.<br>2. Try creating a 2nd Chatbot or 2nd AI Agent on `FREE` plan.<br>3. Inspect Growth trial countdown if on trial. | Plan limit gate stops exceeding `FREE` quota with clear upgrade message (`FREE` `$0`, `STARTER` `$19/mo`, `GROWTH` `$49/mo`, `BUSINESS` `$149/mo`). |
| **MT-54** | **Upgrade / Downgrade, Downgrade Blockers & Forged Webhook Rejection** | `test` billing mode or Stripe Test keys (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`) | 1. Upgrade plan from `FREE` → `GROWTH` on `/dashboard/billing`.<br>2. Create 2 Agents + 2 Chatbots.<br>3. Try downgrading back to `FREE` while still owning 2 Agents.<br>4. Send forged webhook `POST /api/billing/webhook` without valid `Stripe-Signature`. | Upgrade unlocks higher limits immediately & records invoice/payment history. Downgrade is **blocked** while resource count exceeds target plan (`downgrade blockers`). Forged webhook is strictly rejected (`400`/`401`). |

---

## Phase 15: Public REST API (`/api/v1/*`), Settings & Cron Jobs

| ID | Feature | Prerequisites | Exact Steps | Expected Outcome |
|---|---|---|---|---|
| **MT-55** | **API Key Scoping & Immediate Revocation** | Owner/Admin on `/dashboard/api-keys` | 1. Create key `"CRM Reader"` with only `tickets:read` scope.<br>2. Copy plaintext secret immediately (refresh page and confirm plaintext cannot be viewed again).<br>3. Call `GET http://localhost:3000/api/v1/tickets` with `Authorization: Bearer <KEY>`.<br>4. Call `POST http://localhost:3000/api/v1/leads` with the *same* read-only key.<br>5. Revoke key in UI and repeat step 3. | Step 3 returns `200` JSON ticket list; Step 4 returns `403 Forbidden` (missing `leads:write` scope); Step 5 returns `401 Unauthorized` immediately after revocation. |
| **MT-56** | **Public REST API Coverage & OpenAPI Schema** | Admin API key with full scopes | 1. Open `GET /api/v1/openapi.json`.<br>2. Call `/api/v1/tickets`, `/api/v1/leads`, `/api/v1/contacts`, `/api/v1/chats`, `/api/v1/knowledge`, `/api/v1/analytics`. | OpenAPI spec matches live `/api/v1/*` paths; all resources return scoped tenant data strictly for that key's workspace. |
| **MT-57** | **Workspace Settings & Branding** | Admin/Owner on `/dashboard/settings` | 1. Update Workspace Name, Support Email, Support Signature, or retention/security toggles.<br>2. Save and reload page. | Settings persist across page loads and apply to outbound email signatures/workspace headers. |
| **MT-58** | **Background Jobs & Cron Lease Endpoints** | `CRON_SECRET` from `.env` | 1. Call without secret:<br>`curl.exe -i -X POST http://localhost:3000/api/cron/maintenance`<br>2. Call with secret:<br>`curl.exe -i -X POST http://localhost:3000/api/cron/maintenance -H "Authorization: Bearer <CRON_SECRET>"`<br>3. Also test `/api/cron/escalation-sla`, `/api/cron/email-sync`, `/api/cron/billing`. | Unauthenticated cron calls return `401`. Authorized calls acquire PostgreSQL lease cleanly and return JSON summary of swept jobs (`expireIdleSessions`, `expireStaleConfirmations`, `processDueDeliveries`, `retryPendingHubSpotSyncs`, `sendAppointmentReminders`, `runTicketInactivityAutomations`, etc.). |

---

## Phase 16: Automated Regression Verification Suite (Safety Net After Manual Testing)

After finishing manual exploratory checks, run the built-in automated suite to confirm nothing regressed:

- **MT-59**: Unit Tests: `npm test` (runs Vitest suites under `tests/unit/`)
- **MT-60**: Integration Tests (requires Postgres `assistdesk_test` + `. ./scripts/tests-env.ps1`): `npm run test:integration`
- **MT-61**: Full-Stack UI Playwright Suite: `npm run test:ui` (and live mic test `tests/ui/voice-live.spec.ts` if Deepgram key is set)
- **MT-62**: HTTP End-to-End API Script + Production Build Verification: `node scripts/e2e/e2e-all.mjs` and `npm run lint; npm run build`
