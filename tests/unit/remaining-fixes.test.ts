import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashSessionToken } from "@/src/lib/auth";
import { authorizeWidgetRequest, decideWidgetReply, isFallbackReplyDue } from "@/src/lib/chatbot-widget";
import { buildPrompt, buildRetrievalQuery, stripAttachmentNotes } from "@/src/lib/llm-runtime";
import { prisma } from "@/src/lib/prisma";
import {
  CHANNEL_IDLE_MINUTES,
  getExpiryReason,
  getIdleTimeoutMinutes,
} from "@/src/lib/session-lifecycle";
import { classifyPriority } from "@/src/lib/ticket-workflow";
import { purgeOldDeliveries } from "@/src/lib/webhooks";
import { WIDGET_TOKEN_HEADER, createWidgetToken } from "@/src/lib/widget-token";

const cookieStore = new Map<string, string>();

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = cookieStore.get(name);
      return value ? { value } : undefined;
    },
  }),
}));

describe("UT-75 remaining backlog fixes", () => {
  beforeEach(() => {
    cookieStore.clear();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("UT-75.01 SEC-14: next.config.ts CSP includes script-src on both app and widget routes", async () => {
    const configMod = await import("@/next.config");
    const nextConfig = configMod.default;
    const headersList = await nextConfig.headers!();

    const widgetRule = headersList.find((rule) => rule.source === "/widget/:path*");
    const appRule = headersList.find((rule) => rule.source === "/:path((?!widget(?:/|$)).*)");

    const widgetCsp = widgetRule?.headers.find((h) => h.key === "Content-Security-Policy")?.value;
    const appCsp = appRule?.headers.find((h) => h.key === "Content-Security-Policy")?.value;

    expect(widgetCsp).toContain("script-src 'self' 'unsafe-inline'");
    expect(appCsp).toContain("script-src 'self' 'unsafe-inline'");
  });

  it("UT-75.02 M5: authorizeWidgetRequest writes widget.origin_denied audit event on disallowed host", async () => {
    vi.stubEnv("ASSISTDESK_ENCRYPTION_KEY", "test-widget-secret-1234567890");
    vi.spyOn(prisma.chatbot, "findUnique").mockResolvedValue({
      id: "bot_1",
      workspaceId: "ws_1",
      name: "Help Bot",
      widgetId: "wid_1",
      allowedDomains: ["allowed.example.com"],
      agent: { id: "ag_1", name: "Agent", status: "ACTIVE" },
    } as never);
    const auditSpy = vi.spyOn(prisma.auditLog, "create").mockResolvedValue({ id: "aud_1" } as never);

    const token = createWidgetToken("wid_1", "evil.example.net");
    const req = new Request("http://localhost/api/widget/wid_1/messages", {
      headers: { [WIDGET_TOKEN_HEADER]: token },
    });

    const access = await authorizeWidgetRequest(req, "wid_1");
    expect(access.ok).toBe(false);
    if (!access.ok) {
      expect(access.status).toBe(403);
    }
    expect(auditSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          workspaceId: "ws_1",
          action: "widget.origin_denied",
          category: "access",
          outcome: "DENIED",
          targetId: "bot_1",
        }),
      }),
    );
  });

  it("UT-75.03 DATA-10: erasing a contact enqueues lead.deleted webhook for each erased lead", async () => {
    const auth = await import("@/src/lib/auth");
    const webhooks = await import("@/src/lib/webhooks");
    const { DELETE } = await import("@/app/api/contacts/[id]/route");

    cookieStore.set(auth.AUTH_COOKIE_NAME, "mgr-token");
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue({
      id: "sess_mgr",
      token: hashSessionToken("mgr-token"),
      userId: "usr_mgr",
      expiresAt: new Date(Date.now() + 60_000),
      user: {
        id: "usr_mgr",
        workspaceId: "ws_1",
        fullName: "Manager",
        email: "mgr@example.com",
        role: "MANAGER",
        isActive: true,
        isEmailVerified: true,
        emailVerified: new Date(),
        customRole: null,
      },
    } as never);

    vi.spyOn(prisma.contact, "findFirst").mockResolvedValue({
      id: "con_1",
      _count: { sessions: 1, tickets: 0 },
    } as never);
    vi.spyOn(prisma, "$transaction").mockImplementation(async (callback) => {
      return callback({
        lead: {
          findMany: async () => [{ id: "lead_1", email: "c@example.com", phone: null }],
          deleteMany: async () => ({ count: 1 }),
        },
        chatSession: {
          deleteMany: async () => ({ count: 0 }),
          updateMany: async () => ({ count: 1 }),
        },
        ticket: { updateMany: async () => ({ count: 0 }) },
        sessionEvent: { deleteMany: async () => ({ count: 0 }) },
        contact: { delete: async () => ({ id: "con_1" }) },
      } as never);
    });
    vi.spyOn(prisma.sessionEvent, "create").mockResolvedValue({ id: "evt_1" } as never);
    const webhookSpy = vi.spyOn(webhooks, "enqueueWebhookEvent").mockResolvedValue([] as never);

    const res = await DELETE(new Request("http://localhost/api/contacts/con_1", { method: "DELETE" }), {
      params: Promise.resolve({ id: "con_1" }),
    });

    expect(res.status).toBe(200);
    expect(webhookSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "ws_1",
        event: "lead.deleted",
        data: expect.objectContaining({
          lead: { id: "lead_1", email: "c@example.com", phone: null },
          deletedBy: "mgr@example.com",
        }),
      }),
    );
  });

  it("UT-75.04 DATA-10: purgeOldDeliveries deletes old finished deliveries past retention cutoff", async () => {
    const deleteSpy = vi.spyOn(prisma.webhookDelivery, "deleteMany").mockResolvedValue({ count: 12 } as never);
    const deleted = await purgeOldDeliveries({ olderThanDays: 30 });

    expect(deleted).toBe(12);
    expect(deleteSpy).toHaveBeenCalledWith({
      where: {
        status: { in: ["SUCCESS", "FAILED"] },
        createdAt: { lt: expect.any(Date) },
      },
    });
  });

  it("UT-75.05 AI-07: classifyPriority uses word boundaries so 'download' does not trigger 'down'", () => {
    expect(classifyPriority("How do I download my receipt?")).toBe("LOW");
    expect(classifyPriority("Our production server is down")).toBe("URGENT");
    expect(classifyPriority("Cannot debug screenshot issue")).toBe("LOW");
    expect(classifyPriority("We found a critical outage")).toBe("URGENT");
  });

  it("UT-75.06 BUG-25: attachment-only messages do not search the knowledge base using the filename", async () => {
    expect(stripAttachmentNotes("[Customer attached: invoice-down.png]")).toBe("");
    expect(stripAttachmentNotes("Check this invoice\n[Customer attached: inv.pdf]")).toBe("Check this invoice");
    expect(buildRetrievalQuery("[Customer attached: pricing-plan.pdf]", [])).toBe("");

    const result = await buildPrompt({
      agent: {
        provider: "OPENROUTER",
        model: "test-model",
        apiKey: null,
        systemPrompt: "Helpful assistant.",
        confidenceThreshold: 0.5,
      },
      question: "[Customer attached: secret-product-down.png]",
      sources: [
        {
          id: "src_1",
          title: "Product Notes",
          type: "TEXT",
          status: "SYNCED",
          sourceUrl: null,
          rawText: "secret-product-down pricing is $99.",
        },
      ],
      history: [],
      channel: "WEB_WIDGET",
    });

    expect(result.grounded.matches).toEqual([]);
    expect(result.grounded.usedSourceIds).toEqual([]);
    expect(result.grounded.reply).toContain("attachment");
  });

  it("UT-75.07 BUG-26: POST /api/tags requires MANAGER role", async () => {
    const auth = await import("@/src/lib/auth");
    const { POST } = await import("@/app/api/tags/route");

    cookieStore.set(auth.AUTH_COOKIE_NAME, "agent-token");
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue({
      id: "sess_ag",
      token: hashSessionToken("agent-token"),
      userId: "usr_ag",
      expiresAt: new Date(Date.now() + 60_000),
      user: {
        id: "usr_ag",
        workspaceId: "ws_1",
        fullName: "Agent",
        email: "ag@example.com",
        role: "AGENT",
        isActive: true,
        isEmailVerified: true,
        emailVerified: new Date(),
        customRole: null,
      },
    } as never);

    const res = await POST(
      new Request("http://localhost/api/tags", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "vip" }),
      }),
    );

    expect(res.status).toBe(403);
  });

  it("UT-75.08 BUG-27: GET /api/prompts does not re-seed default prompts after prompts were deleted", async () => {
    const auth = await import("@/src/lib/auth");
    const { GET } = await import("@/app/api/prompts/route");

    cookieStore.set(auth.AUTH_COOKIE_NAME, "owner-token");
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue({
      id: "sess_own",
      token: hashSessionToken("owner-token"),
      userId: "usr_own",
      expiresAt: new Date(Date.now() + 60_000),
      user: {
        id: "usr_own",
        workspaceId: "ws_1",
        fullName: "Owner",
        email: "owner@example.com",
        role: "OWNER",
        isActive: true,
        isEmailVerified: true,
        emailVerified: new Date(),
        customRole: null,
      },
    } as never);

    vi.spyOn(prisma.promptTemplate, "count").mockResolvedValue(0);
    vi.spyOn(prisma.workspaceSetting, "findUnique").mockResolvedValue({ promptsSeeded: true } as never);
    const createManySpy = vi.spyOn(prisma.promptTemplate, "createMany").mockResolvedValue({ count: 0 } as never);
    vi.spyOn(prisma.promptTemplate, "findMany").mockResolvedValue([] as never);

    const res = await GET();
    expect(res.status).toBe(200);
    expect(createManySpy).not.toHaveBeenCalled();
    const body = await res.json();
    expect(body.prompts).toEqual([]);
  });

  it("UT-75.09 FR-14.8: null maxAiMessages allows unlimited AI replies in widget decisions", async () => {
    vi.spyOn(prisma.chatMessage, "count").mockResolvedValue(50);
    const decision = await decideWidgetReply({
      chatbot: {
        id: "bot_1",
        workspaceId: "ws_1",
        name: "Unlimited Bot",
        isActive: true,
        aiRepliesEnabled: true,
        maxAiMessages: null,
        replyMode: "ALWAYS",
        fallbackDelaySeconds: 60,
        agent: { id: "ag_1", name: "Agent", status: "ACTIVE" },
      } as never,
      sessionId: "sess_1",
      sessionStatus: "ACTIVE",
    });

    expect(decision).toEqual({ action: "AI_NOW" });

    vi.spyOn(prisma.chatMessage, "findFirst").mockResolvedValue({
      createdAt: new Date(Date.now() - 120_000),
    } as never);
    vi.spyOn(prisma.chatSession, "findUnique").mockResolvedValue({ status: "ACTIVE" } as never);
    vi.spyOn(prisma.chatMessage, "count")
      .mockResolvedValueOnce(0) // answeredAfter
      .mockResolvedValueOnce(50); // aiReplyCount

    const fallbackDue = await isFallbackReplyDue(
      {
        id: "bot_1",
        workspaceId: "ws_1",
        name: "Unlimited Bot",
        isActive: true,
        aiRepliesEnabled: true,
        maxAiMessages: null,
        replyMode: "FALLBACK",
        fallbackDelaySeconds: 60,
        agent: { id: "ag_1", name: "Agent", status: "ACTIVE" },
      } as never,
      "sess_1",
    );

    expect(fallbackDue).toBe(true);
  });

  it("UT-75.10 M5 FE-5: VOICE (10m) and EMAIL (7d) channel idle timeouts apply in expiry checks", () => {
    const now = new Date("2026-12-02T12:00:00.000Z");
    const voiceSession = {
      channel: "VOICE",
      status: "ACTIVE",
      startedAt: new Date(now.getTime() - 11 * 60_000),
      lastActivityAt: new Date(now.getTime() - 11 * 60_000),
      chatbot: { sessionTimeoutMinutes: 60 },
    };
    expect(getIdleTimeoutMinutes(voiceSession)).toBe(CHANNEL_IDLE_MINUTES.VOICE);
    expect(getExpiryReason(voiceSession, now)).toBe("IDLE_TIMEOUT");

    const activeEmailSession = {
      channel: "EMAIL",
      status: "ACTIVE",
      startedAt: new Date(now.getTime() - 2 * 24 * 60 * 60_000),
      lastActivityAt: new Date(now.getTime() - 2 * 24 * 60 * 60_000),
      chatbot: null,
    };
    expect(getIdleTimeoutMinutes(activeEmailSession)).toBe(CHANNEL_IDLE_MINUTES.EMAIL);
    expect(getExpiryReason(activeEmailSession, now)).toBeNull();

    const expiredEmailSession = {
      ...activeEmailSession,
      lastActivityAt: new Date(now.getTime() - 8 * 24 * 60 * 60_000),
    };
    expect(getExpiryReason(expiredEmailSession, now)).toBe("IDLE_TIMEOUT");
  });
});
