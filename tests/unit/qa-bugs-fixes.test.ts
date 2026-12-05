import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashSessionToken } from "@/src/lib/auth";
import { can } from "@/src/lib/permissions";
import { prisma } from "@/src/lib/prisma";
import { RATE_LIMITS, consumeRateLimit, peekRateLimit } from "@/src/lib/rate-limit";
import {
  hashVisitorOtp,
  verifyVisitorOtpChallenge,
} from "@/src/lib/widget-session";

const cookieStore = new Map<string, string>();

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = cookieStore.get(name);
      return value ? { value } : undefined;
    },
    set: vi.fn(),
  }),
}));

describe("QA bug fixes regression tests", () => {
  beforeEach(() => {
    cookieStore.clear();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("rejects non-existent team member on assign-to automation and canonicalizes valid members to email", async () => {
    const auth = await import("@/src/lib/auth");
    const { POST: automationsPost } = await import(
      "@/app/api/ai-agents/[id]/automations/route"
    );

    cookieStore.set(auth.AUTH_COOKIE_NAME, "adm-tok-auto");
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue({
      id: "sess_adm_auto",
      token: hashSessionToken("adm-tok-auto"),
      userId: "usr_adm_auto",
      expiresAt: new Date(Date.now() + 60_000),
      user: {
        id: "usr_adm_auto",
        workspaceId: "ws_1",
        fullName: "Admin User",
        email: "admin@example.com",
        role: "ADMIN",
        isActive: true,
        isEmailVerified: true,
        emailVerified: new Date(),
        customRole: null,
      },
    } as never);

    vi.spyOn(prisma.aIAgent, "findFirst").mockResolvedValue({ id: "agent_1" } as never);
    vi.spyOn(prisma.agentAutomation, "findFirst").mockResolvedValue({
      id: "auto_assign",
      key: "assign-to",
      agentId: "agent_1",
      workspaceId: "ws_1",
      isEnabled: false,
      summary: null,
    } as never);

    vi.spyOn(prisma.user, "findFirst").mockResolvedValueOnce(null as never);

    const invalidRes = await automationsPost(
      new Request("http://localhost/api/ai-agents/agent_1/automations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: "auto_assign",
          isEnabled: true,
          summary: "ghost@unknown.com",
        }),
      }),
      { params: Promise.resolve({ id: "agent_1" }) },
    );

    expect(invalidRes.status).toBe(400);
    const invalidJson = (await invalidRes.json()) as { error?: string };
    expect(invalidJson.error).toMatch(/No active team member matches/i);

    vi.spyOn(prisma.user, "findFirst").mockResolvedValueOnce({
      email: "sara@company.com",
    } as never);
    const updateSpy = vi
      .spyOn(prisma.agentAutomation, "update")
      .mockResolvedValue({
        id: "auto_assign",
        key: "assign-to",
        isEnabled: true,
        summary: "sara@company.com",
      } as never);

    const validRes = await automationsPost(
      new Request("http://localhost/api/ai-agents/agent_1/automations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: "auto_assign",
          isEnabled: true,
          summary: "Sara Support",
        }),
      }),
      { params: Promise.resolve({ id: "agent_1" }) },
    );

    expect(validRes.status).toBe(200);
    expect(updateSpy).toHaveBeenCalledWith({
      where: { id: "auto_assign" },
      data: {
        isEnabled: true,
        summary: "sara@company.com",
      },
    });
  });

  it("denies team.manage permission for AGENT role while allowing OWNER and ADMIN", () => {
    expect(can({ role: "AGENT", customRole: null }, "team.manage")).toBe(false);
    expect(can({ role: "OWNER", customRole: null }, "team.manage")).toBe(true);
    expect(can({ role: "ADMIN", customRole: null }, "team.manage")).toBe(true);
  });

  it("redirects invited AGENT users away from /setup after email verification", async () => {
    const { POST: verifyPost } = await import("@/app/api/auth/verify/route");

    vi.spyOn(prisma.user, "findFirst").mockResolvedValue({
      id: "usr_agent_1",
      workspaceId: "ws_1",
      role: "AGENT",
      fullName: "Invited Agent",
      email: "agent@example.com",
      isActive: true,
      mustChangePassword: false,
      isEmailVerified: false,
      emailVerificationToken: "tok-agent-123",
      emailVerificationExpiresAt: new Date(Date.now() + 60_000),
    } as never);

    vi.spyOn(prisma.user, "update").mockResolvedValue({
      id: "usr_agent_1",
      workspaceId: "ws_1",
      role: "AGENT",
      fullName: "Invited Agent",
      email: "agent@example.com",
      isActive: true,
      mustChangePassword: false,
      isEmailVerified: true,
      emailVerified: new Date(),
      emailVerificationToken: null,
      emailVerificationExpiresAt: null,
    } as never);

    vi.spyOn(prisma.session, "create").mockResolvedValue({
      id: "sess_1",
      token: "hashed",
      userId: "usr_agent_1",
      expiresAt: new Date(Date.now() + 60_000),
    } as never);
    vi.spyOn(prisma.auditLog, "create").mockResolvedValue({ id: "aud_1" } as never);
    const workspaceFindSpy = vi.spyOn(prisma.workspace, "findUnique");

    const response = await verifyPost(
      new Request("http://localhost/api/auth/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: "tok-agent-123" }),
      }),
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as { redirectTo?: string };
    expect(body.redirectTo).toBe("/dashboard");
    expect(workspaceFindSpy).not.toHaveBeenCalled();
  });

  it("uses UTC Date parameters in consumeRateLimit and blocks peekRateLimit during login cooldown", async () => {
    const now = new Date();
    const queryRawSpy = vi
      .spyOn(prisma, "$queryRaw")
      .mockResolvedValue([{ count: 5, windowStart: now }] as never);

    const consumed = await consumeRateLimit("login:test@example.com", RATE_LIMITS.loginPerIdentifier);
    expect(consumed.allowed).toBe(true);
    expect(consumed.remaining).toBe(0);

    // Ensure SQL parameters contain Date objects rather than timezone-shifted string expressions.
    const rawCallArgs = queryRawSpy.mock.calls[0] ?? [];
    expect(rawCallArgs.some((arg) => arg instanceof Date)).toBe(true);

    vi.spyOn(prisma.rateLimitBucket, "findUnique").mockResolvedValue({
      key: "login:test@example.com",
      count: 5,
      windowStart: now,
      updatedAt: now,
    } as never);

    const peeked = await peekRateLimit("login:test@example.com", RATE_LIMITS.loginPerIdentifier);
    expect(peeked.allowed).toBe(false);
    expect(peeked.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("resumes an existing open widget session on OTP verify instead of leaving duplicate threads", async () => {
    const now = new Date();
    const tempSessionId = "sess_temp_otp";
    const openSessionId = "sess_existing_open";
    const code = "482913";

    vi.spyOn(prisma.contact, "findFirst").mockResolvedValue({
      id: "contact_1",
      workspaceId: "ws_1",
      email: "returning@example.com",
      phone: null,
      visitorId: null,
    } as never);
    vi.spyOn(prisma.contact, "update").mockResolvedValue({ id: "contact_1" } as never);

    vi.spyOn(prisma.chatSession, "findMany").mockResolvedValue([
      {
        id: openSessionId,
        workspaceId: "ws_1",
        chatbotId: "bot_1",
        contactId: "contact_1",
        channel: "WEB_WIDGET",
        status: "ESCALATED",
        customerName: "Returning User",
        customerEmail: "returning@example.com",
        customerPhone: null,
        visitorId: "vis_old",
        startedAt: new Date(now.getTime() - 15 * 60_000),
        lastActivityAt: new Date(now.getTime() - 60_000),
        chatbot: { sessionTimeoutMinutes: 30 },
      },
    ] as never);

    const moveMessagesSpy = vi
      .spyOn(prisma.chatMessage, "updateMany")
      .mockResolvedValue({ count: 1 } as never);
    const updateSessionSpy = vi
      .spyOn(prisma.chatSession, "update")
      .mockResolvedValue({
        id: openSessionId,
        workspaceId: "ws_1",
        chatbotId: "bot_1",
        contactId: "contact_1",
        channel: "WEB_WIDGET",
        status: "ESCALATED",
        customerName: "Returning User",
        customerEmail: "returning@example.com",
        customerPhone: null,
        visitorId: "vis_old",
        startedAt: new Date(now.getTime() - 15 * 60_000),
        lastActivityAt: now,
        chatbot: { sessionTimeoutMinutes: 30 },
      } as never);
    const deleteTempSpy = vi
      .spyOn(prisma.chatSession, "delete")
      .mockResolvedValue({ id: tempSessionId } as never);
    vi.spyOn(prisma.sessionEvent, "create").mockResolvedValue({ id: "evt_1" } as never);

    const result = await verifyVisitorOtpChallenge({
      workspaceId: "ws_1",
      session: {
        id: tempSessionId,
        workspaceId: "ws_1",
        chatbotId: "bot_1",
        contactId: null,
        visitorId: "vis_new",
        pendingVerifyContactId: "contact_1",
        pendingVerifyEmail: "returning@example.com",
        verifyCodeHash: hashVisitorOtp(tempSessionId, code),
        verifyCodeExpiresAt: new Date(now.getTime() + 5 * 60_000),
        verifyAttempts: 0,
        customerEmail: null,
        customerPhone: null,
      } as never,
      code,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.session.id).toBe(openSessionId);
      expect(result.newToken).toBeTruthy();
    }
    expect(moveMessagesSpy).toHaveBeenCalledWith({
      where: { sessionId: tempSessionId },
      data: { sessionId: openSessionId },
    });
    expect(updateSessionSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: openSessionId },
      }),
    );
    expect(deleteTempSpy).toHaveBeenCalledWith({ where: { id: tempSessionId } });
  });
});
