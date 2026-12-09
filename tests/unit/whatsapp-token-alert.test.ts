import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const notifications: Array<Record<string, unknown>> = [];
const state = {
  sessionStatus: "ACTIVE" as "ACTIVE" | "ESCALATED",
  deliver: null as null | ((text: string) => Promise<void>),
};

vi.mock("@/src/lib/notifications", async (original) => ({
  ...(await original<typeof import("@/src/lib/notifications")>()),
  createNotification: async (input: Record<string, unknown>) => {
    notifications.push(input);
    return null;
  },
}));

vi.mock("@/src/lib/contacts", async (original) => ({
  ...(await original<typeof import("@/src/lib/contacts")>()),
  resolveContact: async () => ({ id: "contact_1", email: "wa-test@example.com" }),
}));

vi.mock("@/src/lib/session-lifecycle", async (original) => ({
  ...(await original<typeof import("@/src/lib/session-lifecycle")>()),
  getOrStartChannelSession: async () => ({
    session: { id: "session_1", contactId: "contact_1", customerEmail: null, status: state.sessionStatus },
  }),
  appendSessionMessage: async () => ({ id: "m1" }),
  recordSessionEvent: async () => undefined,
}));

vi.mock("@/src/lib/rate-limit", async (original) => ({
  ...(await original<typeof import("@/src/lib/rate-limit")>()),
  consumeRateLimit: async () => ({ allowed: true, count: 1, limit: 20 }),
}));

vi.mock("@/src/lib/escalation", async (original) => ({
  ...(await original<typeof import("@/src/lib/escalation")>()),
  checkInboundEscalation: async () => ({ escalated: false, sentiment: 0 }),
}));

vi.mock("@/src/lib/leads", async (original) => ({
  ...(await original<typeof import("@/src/lib/leads")>()),
  evaluateLeadCapture: async () => null,
}));

vi.mock("@/src/lib/conversation-runtime", async (original) => ({
  ...(await original<typeof import("@/src/lib/conversation-runtime")>()),
  loadAgentForReplies: async () => ({ id: "agent_1", status: "ACTIVE" }),
  generateSessionReply: async () => ({ message: { content: "Hello from the AI" } }),
}));

const { prisma } = await import("@/src/lib/prisma");
const { WhatsAppApiError, isWhatsAppTokenError } = await import("@/src/lib/integrations/whatsapp");
const { handleChannelInbound, WHATSAPP_TOKEN_EXPIRED_TITLE } = await import("@/src/lib/integrations/channel-inbound");

const integration = { id: "wa_1", workspaceId: "ws_1", agentId: "agent_1", name: "WhatsApp Business" };

function inbound(deliver: (text: string) => Promise<void>) {
  return handleChannelInbound({
    integration,
    channel: "WHATSAPP",
    conversationKey: "920000000000",
    externalMessageId: `wa:${Math.random()}`,
    identity: { whatsappId: "920000000000", name: "Test Customer" },
    customerName: "Test Customer",
    customerPhone: "+920000000000",
    text: "Hello",
    deliver,
  });
}

describe("UT-101 WhatsApp: an expired access token raises an alert, and a missing reply always says why", () => {
  let updateIntegration: ReturnType<typeof vi.spyOn>;
  let clearError: ReturnType<typeof vi.spyOn>;
  let info: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    notifications.length = 0;
    state.sessionStatus = "ACTIVE";
    vi.spyOn(prisma.chatMessage, "findUnique").mockResolvedValue(null as never);
    vi.spyOn(prisma.chatSession, "update").mockResolvedValue({} as never);
    vi.spyOn(prisma.chatSession, "findUnique").mockResolvedValue(null as never);
    vi.spyOn(prisma.automationLog, "create").mockResolvedValue({} as never);
    updateIntegration = vi.spyOn(prisma.integration, "update").mockResolvedValue({} as never);
    clearError = vi.spyOn(prisma.integration, "updateMany").mockResolvedValue({ count: 0 } as never);
    info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("UT-101.01 Meta's error code 190 or HTTP 401 is a token problem; other errors are not", () => {
    expect(isWhatsAppTokenError(new WhatsAppApiError("Session has expired", 400, 190))).toBe(true);
    expect(isWhatsAppTokenError(new WhatsAppApiError("Unauthorized", 401, null))).toBe(true);
    expect(isWhatsAppTokenError(new WhatsAppApiError("Recipient not allowed", 400, 131030))).toBe(false);
    expect(isWhatsAppTokenError(new Error("network down"))).toBe(false);
  });

  it("UT-101.02 an expired token gives a red 'token expired' alert with the fix and marks the connection as failing", async () => {
    const result = await inbound(async () => {
      throw new WhatsAppApiError("WhatsApp API error: Error validating access token: Session has expired", 401, 190);
    });

    expect(result.status).toBe("delivery-failed");
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({ type: "CHANNEL_TOKEN_EXPIRED", severity: "ERROR", title: WHATSAPP_TOKEN_EXPIRED_TITLE, link: "/dashboard/integrations" });
    expect(String(notifications[0].body)).toMatch(/expiration Never/);
    expect(updateIntegration).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "wa_1" }, data: expect.objectContaining({ status: "ERROR" }) }));
  });

  it("UT-101.03 another send error keeps the general alert and does not mark the token", async () => {
    await inbound(async () => {
      throw new WhatsAppApiError("WhatsApp API error: Recipient phone number not in allowed list", 400, 131030);
    });

    expect(notifications[0]).toMatchObject({ type: "CHANNEL_DELIVERY_FAILED" });
    expect(updateIntegration).not.toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "ERROR" }) }));
  });

  it("UT-101.04 a working send clears the warning", async () => {
    const sent: string[] = [];
    const result = await inbound(async (text) => {
      sent.push(text);
    });

    expect(result.status).toBe("replied");
    expect(sent).toEqual(["Hello from the AI"]);
    expect(clearError).toHaveBeenCalledWith({ where: { id: "wa_1", status: "ERROR" }, data: { status: "CONNECTED", statusMessage: null } });
  });

  it("UT-101.05 a conversation waiting for the team gets no AI reply, and the log says so", async () => {
    state.sessionStatus = "ESCALATED";
    const result = await inbound(async () => undefined);

    expect(result.status).toBe("human");
    const logged = info.mock.calls.map((call: unknown[]) => String(call[0])).join(" | ");
    expect(logged).toMatch(/WhatsApp Business: no AI reply sent: the conversation is with the team \(escalated\)/);
  });
});
