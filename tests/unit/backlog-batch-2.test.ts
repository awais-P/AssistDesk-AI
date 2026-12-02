import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashSessionToken } from "@/src/lib/auth";
import { loadImprovementAreas, loadAnalyticsReports, parseAnalyticsRange } from "@/src/lib/analytics";
import { loadContactList } from "@/src/lib/contact-list";
import { validateLeadFieldValue } from "@/src/lib/lead-form";
import { EXPORT_BATCH_SIZE, exportLeadsCsv, loadLeadList, parseLeadFilters } from "@/src/lib/lead-list";
import { prisma } from "@/src/lib/prisma";
import { readJsonObject } from "@/src/lib/request-body";
import { createWidgetToken } from "@/src/lib/widget-token";
import { WIDGET_SESSION_HEADER, WIDGET_TOKEN_HEADER } from "@/src/lib/widget-constants";

const cookieStore = new Map<string, string>();

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = cookieStore.get(name);
      return value ? { value } : undefined;
    },
  }),
}));

describe("UT-76 second remaining-work batch", () => {
  beforeEach(() => {
    cookieStore.clear();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("UT-76.01 UI-39: loadContactList paginates and hides anonymous contacts when requested", async () => {
    const findManySpy = vi.spyOn(prisma.contact, "findMany").mockResolvedValue([] as never);
    const countSpy = vi.spyOn(prisma.contact, "count").mockResolvedValue(42);

    const result = await loadContactList("ws_1", {
      query: "ali",
      page: 2,
      pageSize: 15,
      hideAnonymous: true,
    });

    expect(result.page).toBe(2);
    expect(result.pageSize).toBe(15);
    expect(result.pageCount).toBe(3);
    expect(result.total).toBe(42);

    expect(findManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 15,
        take: 15,
        where: {
          workspaceId: "ws_1",
          AND: [
            {
              OR: [
                { name: { contains: "ali", mode: "insensitive" } },
                { email: { contains: "ali", mode: "insensitive" } },
                { phone: { contains: "ali", mode: "insensitive" } },
              ],
            },
            {
              OR: [{ name: { not: null } }, { email: { not: null } }, { phone: { not: null } }],
            },
          ],
        },
      }),
    );
    expect(countSpy).toHaveBeenCalledTimes(1);
  });

  it("UT-76.02 UI-41: loadLeadList filters statusCounts and exportLeadsCsv batches past 5,000 rows", async () => {
    vi.spyOn(prisma.lead, "findMany").mockResolvedValue([] as never);
    vi.spyOn(prisma.lead, "count").mockResolvedValue(0);
    const groupSpy = vi.spyOn(prisma.lead, "groupBy").mockResolvedValue([] as never);

    const filters = parseLeadFilters(new URLSearchParams("status=QUALIFIED&chatbotId=bot_1&q=acme"));
    await loadLeadList("ws_1", filters, "usr_1");

    expect(groupSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        by: ["status"],
        where: expect.objectContaining({
          workspaceId: "ws_1",
          chatbotId: "bot_1",
          AND: expect.any(Array),
        }),
      }),
    );
    const groupWhere = groupSpy.mock.calls[0]?.[0]?.where as Record<string, unknown>;
    expect(groupWhere.status).toBeUndefined();

    const makeRow = (idx: number) => ({
      id: `lead_${idx}`,
      name: `Lead ${idx}`,
      email: `lead${idx}@example.com`,
      phone: null,
      company: null,
      intent: null,
      source: "FORM",
      channel: "WEB_WIDGET",
      status: "NEW",
      score: 50,
      marketingConsent: false,
      fields: [],
      lastActivityAt: new Date("2026-12-01T00:00:00Z"),
      createdAt: new Date("2026-12-01T00:00:00Z"),
      chatbot: null,
      owner: null,
      sessionId: null,
      contactId: null,
    });

    const batch1 = Array.from({ length: EXPORT_BATCH_SIZE }, (_, i) => makeRow(i));
    const batch2 = [makeRow(EXPORT_BATCH_SIZE)];
    const exportFindSpy = vi
      .spyOn(prisma.lead, "findMany")
      .mockReset()
      .mockResolvedValueOnce(batch1 as never)
      .mockResolvedValueOnce(batch2 as never);

    const exported = await exportLeadsCsv("ws_1", parseLeadFilters(new URLSearchParams()), "usr_1");
    expect(exported.count).toBe(EXPORT_BATCH_SIZE + 1);
    expect(exportFindSpy).toHaveBeenCalledTimes(2);
    expect(exportFindSpy.mock.calls[1]?.[0]).toEqual(
      expect.objectContaining({ skip: EXPORT_BATCH_SIZE }),
    );
  });

  it("UT-76.03 UI-42: analytics reports and improvement areas apply the channel filter", async () => {
    vi.spyOn(prisma.aiInteraction, "findMany").mockResolvedValue([] as never);
    vi.spyOn(prisma.aiInteraction, "count").mockResolvedValue(0);
    vi.spyOn(prisma.chatSession, "findMany").mockResolvedValue([] as never);
    const contactCountSpy = vi.spyOn(prisma.contact, "count").mockResolvedValue(0);
    vi.spyOn(prisma.lead, "findMany").mockResolvedValue([] as never);
    const ticketSpy = vi.spyOn(prisma.ticket, "findMany").mockResolvedValue([] as never);
    vi.spyOn(prisma.toolExecution, "findMany").mockResolvedValue([] as never);
    vi.spyOn(prisma.agentRun, "findMany").mockResolvedValue([] as never);
    vi.spyOn(prisma.aIAgent, "findMany").mockResolvedValue([] as never);
    const feedbackSpy = vi.spyOn(prisma.messageFeedback, "findMany").mockResolvedValue([] as never);
    const takeoverSpy = vi.spyOn(prisma.sessionEvent, "findMany").mockResolvedValue([] as never);

    const range = parseAnalyticsRange(new URLSearchParams("range=7d&channel=WHATSAPP"), "UTC");
    await loadAnalyticsReports("ws_1", range);

    expect(contactCountSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          sessions: { some: { channel: "WHATSAPP" } },
        }),
      }),
    );
    expect(ticketSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          source: "WHATSAPP",
        }),
      }),
    );

    await loadImprovementAreas("ws_1", range);
    expect(feedbackSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 200,
        where: expect.objectContaining({
          message: { is: { session: { channel: "WHATSAPP" } } },
        }),
      }),
    );
    expect(takeoverSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 200,
        where: expect.objectContaining({
          session: { channel: "WHATSAPP" },
        }),
      }),
    );
  });

  it("UT-76.04 USE-2: validateLeadFieldValue validates individual lead fields live while typing", () => {
    expect(
      validateLeadFieldValue({ key: "name", label: "Name", type: "text", required: true }, "").error,
    ).toBe("Name is required.");
    expect(
      validateLeadFieldValue({ key: "email", label: "Email", type: "email", required: true }, "bad@").error,
    ).toContain("valid email");
    expect(
      validateLeadFieldValue({ key: "email", label: "Email", type: "email", required: true }, "a@b.com").error,
    ).toBeNull();
    expect(
      validateLeadFieldValue({ key: "seats", label: "Seats", type: "number", required: false }, "abc").error,
    ).toBe("Seats must be a number.");
    expect(
      validateLeadFieldValue(
        { key: "plan", label: "Plan", type: "select", required: true, options: ["Pro", "Team"] },
        "Enterprise",
      ).error,
    ).toContain("Choose one of the options");
  });

  it("UT-76.05 SEC-35: GET /api/widget/[widgetId]/messages returns active pendingConfirmation", async () => {
    vi.stubEnv("ASSISTDESK_ENCRYPTION_KEY", "test-widget-secret-1234567890");
    vi.spyOn(prisma.chatbot, "findUnique").mockResolvedValue({
      id: "bot_1",
      workspaceId: "ws_1",
      name: "Support Bot",
      widgetId: "wid_1",
      allowedDomains: ["example.com"],
      replyMode: "ALWAYS",
      fallbackDelaySeconds: 60,
      isActive: true,
      aiRepliesEnabled: true,
      maxAiMessages: 20,
      leadForm: null,
      agent: { id: "ag_1", name: "Agent", status: "ACTIVE" },
    } as never);
    vi.spyOn(prisma.chatSession, "findFirst").mockResolvedValue({
      id: "sess_1",
      workspaceId: "ws_1",
      chatbotId: "bot_1",
      channel: "WEB_WIDGET",
      status: "ACTIVE",
      startedAt: new Date(),
      lastActivityAt: new Date(),
      endedAt: null,
      closedReason: null,
      customerName: null,
      customerEmail: null,
      customerPhone: null,
      leadState: "NONE",
      aiMessageCount: 1,
      sessionTokenHash: hashSessionToken("sess-tok-1"),
      previousSessionId: null,
      chatbot: { sessionTimeoutMinutes: 30 },
    } as never);
    vi.spyOn(prisma.sessionEvent, "findFirst").mockResolvedValue(null as never);
    vi.spyOn(prisma.chatMessage, "findMany").mockResolvedValue([] as never);
    vi.spyOn(prisma.toolExecution, "findFirst").mockResolvedValue({
      id: "exec_1",
      toolName: "Request refund",
      output: { awaiting: "Request a refund for order #1042" },
    } as never);
    vi.spyOn(prisma.user, "count").mockResolvedValue(0);
    vi.spyOn(prisma.user, "findMany").mockResolvedValue([] as never);
    vi.spyOn(prisma.chatMessage, "count").mockResolvedValue(0);
    vi.spyOn(prisma.chatMessage, "findFirst").mockResolvedValue(null as never);
    vi.spyOn(prisma.chatbot, "findFirst").mockResolvedValue(null as never);

    const { GET } = await import("@/app/api/widget/[widgetId]/messages/route");
    const token = createWidgetToken("wid_1", "example.com");
    const req = new Request("http://localhost/api/widget/wid_1/messages", {
      headers: {
        [WIDGET_TOKEN_HEADER]: token,
        [WIDGET_SESSION_HEADER]: "widget-session-token-1234567890",
      },
    });
    const res = await GET(req, { params: Promise.resolve({ widgetId: "wid_1" }) });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.pendingConfirmation).toEqual({
      id: "exec_1",
      summary: "Request a refund for order #1042",
    });
  }, 15_000);

  it("UT-76.06 BUG-15: readJsonObject & API routes reject null, arrays, and primitives with 400", async () => {
    for (const raw of ["null", "[1,2]", '"text"', "42", "{bad"]) {
      const parsed = await readJsonObject(
        new Request("http://localhost/api/test", { method: "POST", body: raw }),
      );
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) {
        expect(parsed.response.status).toBe(400);
      }
    }

    const auth = await import("@/src/lib/auth");
    const { POST: postTicket } = await import("@/app/api/tickets/route");
    cookieStore.set(auth.AUTH_COOKIE_NAME, "mgr-tok");
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue({
      id: "sess_m",
      token: hashSessionToken("mgr-tok"),
      userId: "usr_m",
      expiresAt: new Date(Date.now() + 60_000),
      user: {
        id: "usr_m",
        workspaceId: "ws_1",
        fullName: "Mgr",
        email: "mgr@example.com",
        role: "MANAGER",
        isActive: true,
        isEmailVerified: true,
        emailVerified: new Date(),
        customRole: null,
      },
    } as never);

    const badTicketRes = await postTicket(
      new Request("http://localhost/api/tickets", { method: "POST", body: "null" }),
    );
    expect(badTicketRes.status).toBe(400);

    const { POST: postAgent } = await import("@/app/api/ai-agents/route");
    vi.spyOn(prisma.subscription, "findUnique").mockResolvedValue({
      plan: "GROWTH",
      status: "ACTIVE",
      trialEndsAt: null,
      currentPeriodEnd: new Date(Date.now() + 86_400_000),
    } as never);
    vi.spyOn(prisma.aIAgent, "count").mockResolvedValue(0);
    vi.spyOn(prisma.rateLimitBucket, "upsert").mockResolvedValue({ count: 1 } as never);
    const badAgentRes = await postAgent(
      new Request("http://localhost/api/ai-agents", {
        method: "POST",
        body: JSON.stringify({ name: 123 }),
      }),
    );
    expect(badAgentRes.status).toBe(400);
  }, 15_000);
});
