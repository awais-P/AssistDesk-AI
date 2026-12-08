import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sentTo: string[] = [];
const currentUser: { value: Record<string, unknown> | null } = { value: null };

vi.mock("@/src/lib/mailer", async (original) => ({
  ...(await original<typeof import("@/src/lib/mailer")>()),
  sendVisitorOtpEmail: async ({ email }: { email: string }) => {
    sentTo.push(email);
    return { status: "SENT", error: null };
  },
}));

vi.mock("@/src/lib/auth", async (original) => ({
  ...(await original<typeof import("@/src/lib/auth")>()),
  getCurrentSession: async () => (currentUser.value ? { user: currentUser.value } : null),
}));

vi.mock("@/src/lib/audit", async (original) => ({
  ...(await original<typeof import("@/src/lib/audit")>()),
  auditUser: async () => undefined,
  trackAudit: () => undefined,
}));

const { prisma } = await import("@/src/lib/prisma");
const { issueVisitorOtpChallenge, visitorDeclinedVerification } = await import("@/src/lib/widget-session");
const { channelReplyPrompt, WHATSAPP_ASK_EMAIL } = await import("@/src/lib/integrations/channel-inbound");
const { PATCH: renameWorkspace } = await import("@/app/api/settings/workspace-name/route");

function admin(role = "ADMIN") {
  return { id: "usr_1", workspaceId: "ws_1", fullName: "Test Admin", role, customRole: null };
}

function renameRequest(body: unknown) {
  return new Request("http://localhost/api/settings/workspace-name", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("UT-96 WhatsApp email ask, remembered OTP skip, workspace rename", () => {
  beforeEach(() => {
    sentTo.length = 0;
    currentUser.value = null;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("UT-96.01 a WhatsApp reply asks for the email only while none is known", () => {
    expect(channelReplyPrompt(null, "WHATSAPP", false)).toBe(WHATSAPP_ASK_EMAIL);
    expect(channelReplyPrompt("Base prompt.", "WHATSAPP", false)).toBe(`Base prompt. ${WHATSAPP_ASK_EMAIL}`);
    expect(channelReplyPrompt("Base prompt.", "WHATSAPP", true)).toBe("Base prompt.");
    expect(channelReplyPrompt(null, "WHATSAPP", true)).toBeUndefined();
    expect(channelReplyPrompt(null, "SLACK", false)).toBeUndefined();
    expect(WHATSAPP_ASK_EMAIL).toMatch(/ask once/i);
  });

  it("UT-96.02 after 'Continue without linking' no new code is emailed on later messages", async () => {
    vi.spyOn(prisma.chatSession, "findUnique").mockResolvedValue({
      workspaceId: "ws_1",
      visitorId: "visitor-test-1",
      previousSessionId: null,
    } as never);
    // First lookup: no recent NOT_SENT failure. Second: the visitor skipped earlier.
    vi.spyOn(prisma.sessionEvent, "findFirst")
      .mockResolvedValueOnce(null as never)
      .mockResolvedValueOnce({ id: "evt_skipped" } as never);
    const update = vi.spyOn(prisma.chatSession, "update").mockResolvedValue({ id: "sess_1" } as never);

    const result = await issueVisitorOtpChallenge({
      sessionId: "sess_1",
      workspaceId: "ws_1",
      targetContact: { id: "contact_1", email: "returning@example.com" },
    });

    expect(result).toBeNull();
    expect(sentTo).toEqual([]);
    expect(update).not.toHaveBeenCalled();
  });

  it("UT-96.03 the skip is remembered for this chat, the previous chat and the same browser for 24 hours", async () => {
    vi.spyOn(prisma.chatSession, "findUnique").mockResolvedValue({
      workspaceId: "ws_1",
      visitorId: "visitor-test-1",
      previousSessionId: "sess_old",
    } as never);
    const findEvent = vi.spyOn(prisma.sessionEvent, "findFirst").mockResolvedValue(null as never);

    expect(await visitorDeclinedVerification("sess_1")).toBe(false);
    const where = (findEvent.mock.calls[0][0] as { where: Record<string, unknown> }).where;
    expect(where).toMatchObject({ workspaceId: "ws_1", type: "IDENTITY_VERIFICATION_SKIPPED" });
    expect(where.OR).toEqual([
      { sessionId: "sess_1" },
      { sessionId: "sess_old" },
      { session: { visitorId: "visitor-test-1" } },
    ]);
    const since = (where.createdAt as { gte: Date }).gte.getTime();
    expect(Date.now() - since).toBeGreaterThanOrEqual(24 * 60 * 60 * 1000 - 1000);
  });

  it("UT-96.04 a returning visitor who has not skipped still gets a code", async () => {
    vi.spyOn(prisma.chatSession, "findUnique").mockResolvedValue({
      workspaceId: "ws_1",
      visitorId: null,
      previousSessionId: null,
    } as never);
    vi.spyOn(prisma.sessionEvent, "findFirst").mockResolvedValue(null as never);
    vi.spyOn(prisma.chatSession, "update").mockResolvedValue({ id: "sess_1" } as never);
    vi.spyOn(prisma.sessionEvent, "create").mockResolvedValue({ id: "evt" } as never);

    const result = await issueVisitorOtpChallenge({
      sessionId: "sess_1",
      workspaceId: "ws_1",
      targetContact: { id: "contact_1", email: "returning@example.com" },
    });

    expect(result).toMatchObject({ channel: "email" });
    expect(sentTo).toEqual(["returning@example.com"]);
  });

  it("UT-96.05 workspace rename: admins only, trims spaces, rejects blank and over-long names", async () => {
    const update = vi.spyOn(prisma.workspace, "update").mockResolvedValue({ id: "ws_1", name: "HomeCare PK" } as never);
    vi.spyOn(prisma.workspace, "findUnique").mockResolvedValue({ name: "Old Name" } as never);

    expect((await renameWorkspace(renameRequest({ workspaceName: "X" }))).status).toBe(401);

    currentUser.value = admin("AGENT");
    expect((await renameWorkspace(renameRequest({ workspaceName: "X" }))).status).toBe(403);

    currentUser.value = admin();
    expect((await renameWorkspace(renameRequest({ workspaceName: "   " }))).status).toBe(400);
    expect((await renameWorkspace(renameRequest({ workspaceName: "a".repeat(121) }))).status).toBe(400);
    expect(update).not.toHaveBeenCalled();

    const ok = await renameWorkspace(renameRequest({ workspaceName: "  HomeCare   PK " }));
    expect(ok.status).toBe(200);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "ws_1" }, data: { name: "HomeCare PK" } }),
    );
  });
});
