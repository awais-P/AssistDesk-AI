# Browser UI tests (Playwright)

System-level tests that drive a **running** AssistDesk server in Chrome, the way a user would. Each test title starts with a test case ID (for example `UI-TKT-02`) and ends with the SRS requirements it checks (for example `- FR-5.5, FR-5.2`), so a result can be traced back to its requirement. Run one test with its ID: `npx playwright test -g "UI-TKT-02"`.

These browser tests are the project's functional test suite. The ID groups map
to the feature areas below:

| File | IDs | Covers |
|---|---|---|
| `auth.spec.ts` | UI-AUTH-01…07 | FR-1 login, sign-up, validation, sign-up limit, redirects |
| `setup-wizard.spec.ts` | UI-SETUP-01…02 | FR-2, FR-3, FR-4 onboarding wizard |
| `tickets.spec.ts` | UI-TKT-01…08 | FR-5 tickets list, create, search, filters, views, bulk, menu, pagination |
| `chats.spec.ts` | UI-CHT-01…03 | FR-6 conversation list, thread, search, filters |
| `agents.spec.ts` | UI-AGT-01…06 | FR-7, FR-8 agents and agent settings |
| `prompts.spec.ts` | UI-PRM-01…03 | FR-9 prompt templates and variables |
| `knowledge-base.spec.ts` | UI-KB-01…08 | FR-10 knowledge sources, ingestion, filters |
| `refunds.spec.ts` | UI-REF-01…02 | M2 FE-1 refunds approved on the Refunds page; the public invoice page and its expiry |
| `analytics.spec.ts` | UI-ANL-01…06 | FR-11 KPIs, latency chart, interactions, reports, export |
| `chatbots.spec.ts` | UI-BOT-01…05 | FR-12, FR-13, FR-14 chatbots and their configuration |
| `inbox-integrations.spec.ts` | UI-INB-01…03, UI-INT-01…02 | FR-15 inbox configuration, FR-16 integrations |
| `widget.spec.ts` | UI-WID-01…06 | FR-17 website widget, grounded answers, live takeover |
| `agentic-tools.spec.ts` | UI-M2-01…05 | Module 2 tools, test runner, action logs, appointments |
| `leads.spec.ts` | UI-LED-01…04 | Module 8 leads, detail, CSV, settings |
| `escalations.spec.ts` | UI-ESC-01…05 | Module 9 escalation queue, accept and hand back, settings, CSV, alerts and round-robin routing |
| `integrations-admin.spec.ts` | UI-M11-01…05 | Module 11 audit log, API keys, custom roles, connectors, OpenAPI |
| `billing.spec.ts` | UI-BIL-01…04 | Module 3 billing page, yearly prices, webhook signature, isolated plan lifecycle |
| `p1-fixes.spec.ts` | UI-P1-01…03 | Inbox auto-reply, automation help, security headers |
| `voice.spec.ts` | UI-VOI-01 | A voice call (Deepgram simulated, real AI) |
| `voice-live.spec.ts` | UI-VOI-02 | A real call with real Deepgram (opt-in: `VOICE_LIVE_WAV`) |
| `streaming.spec.ts` | UI-STR-01…04 | Token streaming in the widget, Playground and after the lead form; first word in Analytics (real AI) |

Unit groups `UT-01`–`UT-86`, integration groups `IT-01`–`IT-41`, and HTTP
end-to-end groups `API-01`–`API-09` cover the same requirements at different
boundaries. Their full coverage map and commands are in
[TESTING_INSTRUCTIONS.md](../../TESTING_INSTRUCTIONS.md).

## Running

1. Start the app against a **throwaway** database with the demo data seeded (same settings as `scripts/e2e/README.md`: `ASSISTDESK_SEED_DEMO=true`, `ASSISTDESK_DEMO_PASSWORD`, `ASSISTDESK_ALLOW_PRIVATE_TOOLS=true`). The tests create and delete their own agents, chatbots, prompts, tickets and accounts.
2. Fill the demo workspace once with the sample store: `node scripts/e2e/seed-demo.mjs` (same environment variables as the end-to-end scripts; it uses the real AI for the sample chats). The read-only checks look for these records (Ali Raza, Hina Shah, Usman Tariq, the store-policy source…).
3. Run:

   ```bash
   E2E_BASE_URL=http://localhost:3000 ASSISTDESK_DEMO_PASSWORD=… npm run test:ui
   ```

   Chrome must be installed (the tests use `channel: "chrome"`; no browser download is needed). Results are written to `test-results/ui-results.json` and an HTML report to `playwright-report/`.

Notes:

- One worker, in order: the tests share the demo workspace, and dev mode compiles each route the first time it is opened.
- Sign-up is limited per network, so tests that create accounts send a documentation-range address (`198.51.100.x`) in `X-Forwarded-For`.
- `UI-WID-02` needs a working AI model or the knowledge-base fallback; both answer the warranty question from the store-policy source.
