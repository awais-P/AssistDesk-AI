# AssistDesk AI — Channels & Settings Organization Audit Report

> [!NOTE]
> Audited live against the local AssistDesk AI dashboard at `1440×900` desktop viewport across every channel, integration, workflow settings screen, and configuration drawer (baseline commit `96c1159`).

---

## 1. Executive Summary & Overall Verdict

**Verdict: Partially Organized Core, Significantly Fragmented Cross-Channel & Settings Architecture**

AssistDesk AI covers rich functionality across **Web Chat Widget**, **Voice Calls**, **Email / Inboxes**, **Slack**, **WhatsApp**, **CRM/Store Connectors**, **AI Agents & Knowledge Base**, **Escalations**, **Leads**, **Appointments**, and **Workspace Settings**. Individual screens look clean and cohesive in isolation, **but related settings are split across multiple navigation groups (`Main`, `AI`, `Setup`, `Settings`) and hidden sub-routes**, causing overlap, duplicate agent assignment controls, and user confusion.

### Summary Scorecard

| Area | Current State | Assessment |
| :--- | :--- | :--- |
| **External Channels Hub** (`/dashboard/integrations`) | Clean central view for Web Chat Widget summary, Email, Slack, WhatsApp, Voice | Good entry point, but overlaps with `Setup → Chatbots` and `Setup → Inboxes` |
| **Email Configuration** | Split across 3 routes (`Integrations`, `Inboxes`, `Settings`) | **Fragmented** — two places select the AI Agent; SMTP, forwarding, and signature live apart |
| **Slack Configuration** | Split across 3 routes (`Integrations`, `Escalations`, `Leads`) | **Confusing** — inbound Bot (`xoxb-`) vs outbound Incoming Webhook (`hooks.slack.com`) are isolated |
| **Web Chat & Voice** (`/dashboard/chatbots/[id]`) | 6 accordions; Voice toggle inside `Notifications` | **Misplaced control** — `Voice calls` sits inside the `Notifications` accordion |
| **Lead Capture & Webhooks** | Split between `Chatbots`, `Leads → Settings`, and `Connectors` | **Mixed up** — per-bot form, global auto-capture, webhooks, and CRM sync sit in 3 places |
| **AI Agents & Knowledge Base** | Tabbed agent workspace + multi-agent KB modal | **Well organized** — clean separation of `Sources`, `Automations`, `Actions`, `Playground`, `Settings` |
| **Escalations Routing & Rules** (`/dashboard/escalations/settings`) | Single page with toggles, SLA, alerts, routing | **Well organized**, though discoverable only via the Escalations page (not sidebar) |

---

## 2. Complete Visual Inventory of Channels & Settings

### A. Sidebar Information Architecture

The sidebar divides navigation into four top-level groups:
- **`MAIN`**: Overview, Tickets, Chats, Escalations *(houses Escalation Settings)*, Contacts, Leads *(houses Lead Settings)*, Appointments *(houses Booking Hours)*, Refunds, Analytics, Reports, Users
- **`AI`**: AI Agents, Knowledge Base, Tools, Prompts, Logs
- **`SETUP`**: Inboxes, Chatbots, Canned Responses, Tags
- **`SETTINGS`**: API Keys, Settings, Integrations, Connectors, Billing, Roles, Profile

---

### B. Integrations Hub & Messaging Channels (`/dashboard/integrations`)

**What lives here:**
- **Top actions**: `Connect Email`, `Connect Slack`, `Connect WhatsApp`
- **Channel status table**:
  1. **Web Chat Widget** *(links out via `Manage chatbots` to `/dashboard/chatbots`)*
  2. **Email Integration** (`Support Address`, `Forwarding Address`, `Provider`, `Inbox` link, `AI Agent` link, `Auto-create tickets from emails`, `Sync outgoing replies later`)
  3. **Slack Workspace** (`Connection Name`, `AI Agent`, `Bot User OAuth Token`, `Signing Secret`, `Event Subscriptions Request URL`)
  4. **WhatsApp Business** (`Connection Name`, `AI Agent`, `Phone Number ID`, `Access Token`, `App Secret`, `Webhook Callback URL & Verify Token`)
  5. **Voice Calls** *(shows Deepgram status and `Configure Voice` button pointing to Chatbots)*

---

### C. Website Chatbots & Voice (`/dashboard/chatbots` & `/dashboard/chatbots/[id]`)

**What lives here:**
- **Chatbots List** (`/dashboard/chatbots`): Shows each widget's assigned Agent, Domains, Color/Position/AI-replies summary, Welcome Message, and full `<script>` embed snippet.
- **Chatbot Configuration** (`/dashboard/chatbots/[id]`): Six accordion sections on the left + Live Preview, Embed snippet, and Pause/Delete controls on the right:
  1. **Basic Information**: Name, Allowed Domains
  2. **AI Responses**: Enable AI replies, AI Agent selector, Reply Mode (`Always` / `Operator Offline` / `Fallback`), Additional Prompt, Max Messages, Timeout, Rate Limit
  3. **Appearance**: Avatar, Primary Color, Widget Position
  4. **Messages & Fields**: Welcome Message, Conversation Starters, Required Pre-chat Fields (`Name`, `Email`, `Phone`)
  5. **Lead capture**: Enable form, Trigger (`buying intent`), Title/Description/Button/Success text, Marketing consent, Skip toggle, Custom Form Fields + Live form preview
  6. **Notifications**: **`Email notifications`** AND **`Voice calls`** *(Deepgram live voice button toggle)*

---

### D. Email Inboxes (`/dashboard/inboxes` & `/dashboard/inboxes/[id]`)

**What lives here:**
- **Inboxes List**: Name, `@assistdesk.ai` address, Ticket Prefix (`AD`), Assigned AI Agent, Edit/Delete.
- **Inbox Configuration**: Inbox Name, Email Address prefix (`@assistdesk.ai`) + availability check, Ticket Prefix, **Email Sender** (`Default AssistDesk sender` vs `Custom SMTP`), **Auto-reply** (toggle + canned response template), and **AI Agent** selector.

---

### E. AI Agents & Knowledge Base (`/dashboard/ai-agents/[id]` & `/dashboard/knowledge-base`)

**What lives here:**
- **AI Agent Settings tab**: Name, Provider, Model, Tone, Response Length, Max Reply Tokens, Confidence Threshold, Temperature, System Prompt.
- **AI Agent Sources tab**: Attached Knowledge Sources (`+ Add Source`, `Attach Existing`, `Detach from agent`).
- **Knowledge Base Add/Edit modal**: Title, Type (`URL` / `FILE` / `TEXT`), Crawl options, and **Attach AI agents (optional)** multi-select checkboxes.

---

## 3. Disorganization & Mix-Up Evaluation

### Critical & High-Impact Issues Found

| Severity | Finding | Where Settings Currently Live | Why This Causes Confusion |
| :--- | :--- | :--- | :--- |
| **High** | **Email configuration is split 3 ways with duplicate AI Agent pickers** | 1. `Setup → Inboxes → [id]`<br>2. `Settings → Integrations → Connect Email`<br>3. `Settings → Settings` *(Support Signature)* | Setting up Email requires visiting two different sidebar groups (`Setup` and `Settings`), and **both** `Inbox Configuration` and the `Connect Email` drawer expose an `AI Agent` dropdown. Users don't know which screen owns inbound forwarding vs outbound SMTP vs agent routing. |
| **High** | **`Voice calls` toggle is buried inside Chatbot `Notifications`** | `Setup → Chatbots → [id] → Notifications` *(also listed in `Settings → Integrations`)* | Calling/voice is an interactive communication channel (Deepgram real-time speech), not a notification. Anyone clicking `Configure Voice` in Integrations is sent to Chatbots and wouldn't expect Voice under `Notifications`. |
| **High** | **Slack Bot vs Slack Alert Webhooks are disconnected** | 1. `Settings → Integrations → Connect Slack` *(Bot `xoxb-` + Signing Secret)*<br>2. `Main → Escalations → Settings` *(Incoming Webhook)*<br>3. `Main → Leads → Settings` *(Incoming Webhook)* | A user setting up Slack for alerts often lands on `Integrations → Connect Slack` (and sees Bot Token / App Credentials) instead of `Incoming Webhooks`, or vice versa. While Escalations and Leads share webhooks in 1 click, Slack webhook storage is still separated from the Slack integration hub. |
| **Medium** | **Channels are split across `Setup` vs `Settings`** | `Setup`: Inboxes (Email), Chatbots (Web)<br>`Settings → Integrations`: Web Widget, Email, Slack, WhatsApp, Voice | Two concepts (`Setup` vs `Settings → Integrations`) both manage customer channels. Web Chat Widget and Email even appear in **both** places with different levels of control. |
| **Medium** | **Lead Capture & Developer Webhooks are split across 3 screens** | 1. `Chatbots → Lead capture` & `Required Fields`<br>2. `Leads → Settings` *(Auto-capture, Alerts, Outbound Webhooks)*<br>3. `Settings → Connectors` *(HubSpot CRM)* | Lead capture rules live partly per-chatbot and partly globally in Leads Settings. Meanwhile, outbound `Webhooks` are tucked at the bottom of `Leads → Settings` rather than alongside `API Keys` / `Connectors`. |
| **Medium** | **Feature settings are hidden off-sidebar** | `Escalations → Settings`<br>`Leads → Settings`<br>`Appointments → Booking hours (Edit)` | None of these settings appear under `Settings` or `Setup`. Admins looking for escalation SLAs, lead alerts, or booking hours have to navigate into the operational queues first. |
| **Low** | **Minor UI consistency & copy overlap** | `Integrations` table & `Chatbots` | `Connected` vs lowercase `connected` status badge casing; full `<script>` embed snippet repeated on both the Chatbots list cards and every Chatbot's detail page; Chatbot `Notifications → Email notifications` overlaps conceptually with `Messages & Fields → Required Fields (Email)`. |

---

## 4. Prioritized Fix List, Reasons & Target Locations

| ID | Status | Proposed Fix | Reason / Problem Solved | Appropriate Channel / Target Location |
| :--- | :--- | :--- | :--- | :--- |
| **FIX-1** | Proposed | Move `Voice calls` toggle out of Chatbot `Notifications` into a dedicated `Voice Calls` section and deep-link `Configure Voice` in Integrations (`?section=voice#voice-calls`) | Real-time Deepgram voice calling is a live interactive channel capability, not a notification setting. Leaving it inside `Notifications` hid it from admins clicking `Configure Voice` from Integrations. | **Web Chatbot Configuration** (`/dashboard/chatbots/[id]` → **Voice Calls** accordion) |
| **FIX-2** | Proposed | Reorganize sidebar groups into `Main`, `AI`, `Channels`, and `Settings` | Customer channels were split between `Setup` (`Chatbots`, `Inboxes`) and `Settings` (`Integrations`), making it unclear where channel settings live. Grouping `Integrations`, `Chatbots`, `Inboxes`, `Canned Responses`, and `Tags` under **`Channels`** keeps all messaging channels together. | **Sidebar → `Channels`** + **`Settings`** |
| **FIX-3** | Proposed | Surface Slack Bot channel picker & Alert Webhooks inside the Slack Channel drawer (`Integrations`) and Escalations / Leads alert settings | Users setting up Slack saw Bot OAuth Tokens (`xoxb-`) in `Integrations → Connect Slack`, while Incoming Webhooks (`hooks.slack.com/services/...`) lived in Escalations / Leads. Supporting 1-click Bot channel selection and incoming webhooks keeps all Slack settings unified. | **Slack Channel** (`/dashboard/integrations`) + synced with **Escalations** / **Leads** settings |
| **FIX-4** | Proposed | Cross-link Email Channel (`Connect Email`), `Inbox Configuration`, and `Support Signature` and sync Inbox AI Agent defaults | Email setup spanned `Connect Email` (forwarding/Gmail + AI agent), `Inboxes` (`@assistdesk.ai`, prefix, SMTP, auto-reply + AI agent), and `Settings` (`Support Signature`). Auto-filling the chosen Inbox's AI agent in `Connect Email` and cross-linking all 3 surfaces avoids conflicting configuration. | **Email Channel & Inboxes** (`/dashboard/integrations` ↔ `/dashboard/inboxes/[id]` ↔ `/dashboard/settings`) |
| **FIX-5** | Proposed | Cross-link Lead Capture Forms, Global Lead Settings (`#webhooks`), CRM Connectors & API Keys | Per-bot pre-chat fields & buying-intent forms live in `Chatbots`, global auto-capture/alerts/webhooks live in `Leads → Settings`, and HubSpot/Shopify live in `Connectors`. Direct cross-links eliminate hunting across pages. | **Web Chatbot (`Lead capture`)** ↔ **Leads Settings (`#webhooks`)** ↔ **Connectors** & **API Keys** |
| **FIX-6** | Proposed | Add Workflow & Channel Settings directory inside Workspace Settings and normalize status badge casing | Escalations settings, Lead settings, and Appointment booking hours aren't standalone top-level sidebar items; adding a quick-links grid in `Settings` makes every workspace configuration screen discoverable in 1 click. | **Workspace Settings** (`/dashboard/settings` → Workflow & Channel Settings) |

---

## 5. Recommended Reorganization Blueprint

```mermaid
flowchart LR
    C["Channels (Unified Hub)"] --> W["Web Widget & Voice"]
    C --> E["Email & Inboxes (Inbound + SMTP + Signature + Agent)"]
    C --> S["Slack (Bot Chat + Alert Webhooks)"]
    C --> WA["WhatsApp Business"]

    A["AI Workspace"] --> AG["AI Agents & Prompts"]
    A --> KB["Knowledge Base (Multi-Agent)"]
    A --> T["Tools, Actions & Booking Hours"]

    WKS["Workspace & Workflows"] --> ESC["Escalations (Rules, SLA, Routing)"]
    WKS --> LD["Leads (Auto-capture, Form defaults, Alerts)"]
    WKS --> DEV["Integrations & Developer (HubSpot, Shopify, Webhooks, API Keys)"]
    WKS --> GEN["General, Users, Roles, Billing"]
```

### Concrete Quick Wins (Highest UX Impact / Lowest Code Churn)
1. **Move `Voice calls` out of `Notifications` in Chatbot Config**: Put it in its own `Voice Calls` accordion and make `Configure Voice` in Integrations link directly to it.
2. **Unify `Setup` Channels under a clear `Channels` group** (`Web Chatbots`, `Email & Inboxes`, `Slack & WhatsApp`) instead of splitting `Chatbots` + `Inboxes` under `Setup` and `Email` + `Slack` + `WhatsApp` under `Settings → Integrations`.
3. **Consolidate Email Ownership**: Clearly label `Email Integration` as *Inbound Email Source (Forwarding / Gmail)* linked to an *Inbox*, auto-populate `AI Agent` from the Inbox, and surface a direct link to `Support Signature`.
4. **Centralize Slack Alert Destinations**: Allow picking a connected Slack Bot channel in 1 click from Leads and Escalations as well as saving Incoming Webhooks inside the Slack integration hub.
5. **Group Outbound `Webhooks` with `API Keys` / `Connectors`** (or cross-link both from `Leads → Settings`) so automation/CRM engineers don't have to look inside Leads to find signed webhooks.
