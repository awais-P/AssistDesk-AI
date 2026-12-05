import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/src/lib/prisma";
import { buildCustomerContext } from "@/src/lib/session-memory";
import { listOnlineVisitorSessions, markVisitorSeen, resetVisitorPresenceForTests } from "@/src/lib/visitor-presence";
import { WIDGET_SESSION_HEADER, WIDGET_TOKEN_HEADER } from "@/src/lib/widget-constants";
import { createWidgetToken } from "@/src/lib/widget-token";

type SignedIn = { user: { id: string; role: string; workspaceId: string; fullName: string; email: string; customRole: null } };
const signedIn: { current: SignedIn | null } = { current: null };
const capturedOtps: Array<{ email: string; code: string }> = [];

vi.mock("@/src/lib/auth", async (original) => ({
  ...(await original<typeof import("@/src/lib/auth")>()),
  getCurrentSession: async () => signedIn.current,
}));

vi.mock("@/src/lib/mailer", async (original) => ({
  ...(await original<typeof import("@/src/lib/mailer")>()),
  sendVisitorOtpEmail: async ({ email, code }: { email: string; code: string }) => {
    capturedOtps.push({ email, code });
    return { status: "SENT", error: null };
  },
}));

const { getSessionForMessage } = await import("@/src/lib/widget-session");
const { getWidgetChatbot } = await import("@/src/lib/chatbot-widget");
const { POST: verifyOtp } = await import("@/app/api/widget/[widgetId]/verify/route");
const { GET: getWidgetMessages } = await import("@/app/api/widget/[widgetId]/messages/route");
const { GET: getChatContext } = await import("@/app/api/chat-sessions/[id]/context/route");
const { processKnowledgeSourceById } = await import("@/src/lib/knowledge-indexing");

const suffix = Date.now().toString(36);
let workspaceId = "";
let widgetId = "";
let embedToken = "";
let existingContactId = "";
let agentUserId = "";
let kbSourceId = "";

describe("IT-38 medium batch 1 (SEC-31 OTP, FR-17.x receipts, PER-3 DB presence, M10 cloud KB)", () => {
  beforeAll(async () => {
    const workspace = await prisma.workspace.create({
      data: { name: `MedBatch1 ${suffix}`, slug: `med-b1-${suffix}` },
    });
    workspaceId = workspace.id;

    const [owner, agent, contact] = await Promise.all([
      prisma.user.create({
        data: {
          workspaceId,
          fullName: "Owner",
          username: `owner-${suffix}`,
          email: `owner-${suffix}@example.com`,
          role: "ADMIN",
          isEmailVerified: true,
          emailVerified: new Date(),
        },
      }),
      prisma.aIAgent.create({
        data: {
          workspaceId,
          name: "Support Bot",
          systemPrompt: "Be helpful.",
          status: "ACTIVE",
        },
      }),
      prisma.contact.create({
        data: {
          workspaceId,
          name: "Ayesha Khan",
          email: `ayesha-${suffix}@example.com`,
          visitorId: `vis-original-${suffix}`,
          memory: "Purchased kettle order #5512 on 2026-11-20.",
          lastChannel: "WEB_WIDGET",
        },
      }),
    ]);
    agentUserId = owner.id;
    existingContactId = contact.id;

    const chatbot = await prisma.chatbot.create({
      data: {
        workspaceId,
        agentId: agent.id,
        name: "Storefront Chat",
        widgetId: `wid-${suffix}`,
        isActive: true,
        allowedDomains: ["store.example.com"],
      },
    });
    widgetId = chatbot.widgetId;
    embedToken = createWidgetToken(chatbot.widgetId, "store.example.com");
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    if (workspaceId) {
      await prisma.workspace.delete({ where: { id: workspaceId } });
    }
  });

  it("IT-38.01 SEC-31 holds linking existing contact until 6-digit email OTP is verified", async () => {
    const chatbot = (await getWidgetChatbot(widgetId))!;
    const resolved = await getSessionForMessage({
      chatbot,
      token: null,
      identity: {
        name: "Visitor Claim",
        email: `ayesha-${suffix}@example.com`,
        visitorId: `vis-new-device-${suffix}`,
      },
      clientIpHash: `ip-${suffix}`,
    });

    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;

    expect(resolved.verificationRequired).toEqual({
      channel: "email",
      maskedEmail: "a***@example.com",
    });
    expect(resolved.session.contactId).not.toBe(existingContactId);
    expect(resolved.session.customerEmail).toBeNull();
    expect(capturedOtps.at(-1)?.email).toBe(`ayesha-${suffix}@example.com`);
    const validOtp = capturedOtps.at(-1)!.code;

    // Memory is NOT leaked while unverified.
    expect((await buildCustomerContext(resolved.session.id)).text).toBeNull();

    const wrongRes = await verifyOtp(
      new Request(`https://app.example.com/api/widget/${widgetId}/verify`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          referer: "https://store.example.com/",
          [WIDGET_TOKEN_HEADER]: embedToken,
          [WIDGET_SESSION_HEADER]: resolved.newToken!,
        },
        body: JSON.stringify({ code: "000000" }),
      }),
      { params: Promise.resolve({ widgetId }) },
    );
    expect(wrongRes.status).toBe(400);

    const okRes = await verifyOtp(
      new Request(`https://app.example.com/api/widget/${widgetId}/verify`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          referer: "https://store.example.com/",
          [WIDGET_TOKEN_HEADER]: embedToken,
          [WIDGET_SESSION_HEADER]: resolved.newToken!,
        },
        body: JSON.stringify({ code: validOtp }),
      }),
      { params: Promise.resolve({ widgetId }) },
    );
    expect(okRes.status).toBe(200);
    const verifiedJson = (await okRes.json()) as {
      verified: boolean;
      session: { identityVerified: boolean; verificationRequired: unknown };
    };
    expect(verifiedJson.verified).toBe(true);
    expect(verifiedJson.session.identityVerified).toBe(true);
    expect(verifiedJson.session.verificationRequired).toBeNull();

    const updated = await prisma.chatSession.findUniqueOrThrow({ where: { id: resolved.session.id } });
    expect(updated.contactId).toBe(existingContactId);
    expect(updated.identityVerifiedAt).not.toBeNull();

    const ctx = await buildCustomerContext(resolved.session.id);
    expect(ctx.text).toContain("5512");
  });

  it("IT-38.02 FR-17.x read receipts update teamReadAt & visitorReadAt and PER-3 DB presence persists across cache reset", async () => {
    const chatbot = (await getWidgetChatbot(widgetId))!;
    const resolved = await getSessionForMessage({
      chatbot,
      token: null,
      identity: { name: "Presence Tester", visitorId: `vis-pres-${suffix}` },
      clientIpHash: `ip2-${suffix}`,
    });
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;

    await prisma.chatMessage.createMany({
      data: [
        { sessionId: resolved.session.id, sender: "USER", content: "Hello team" },
        { sessionId: resolved.session.id, sender: "AGENT", content: "Hi! Checking now.", authorName: "Owner" },
      ],
    });

    // Team views context -> sets teamReadAt.
    signedIn.current = {
      user: {
        id: agentUserId,
        role: "ADMIN",
        workspaceId,
        fullName: "Owner",
        email: `owner-${suffix}@example.com`,
        customRole: null,
      },
    };
    const ctxRes = await getChatContext(
      new Request(`http://localhost/api/chat-sessions/${resolved.session.id}/context`),
      { params: Promise.resolve({ id: resolved.session.id }) },
    );
    expect(ctxRes.status).toBe(200);

    // Widget loads messages -> sees teamReadAt and marks visitorReadAt + visitorLastSeenAt.
    markVisitorSeen(resolved.session.id, workspaceId);
    const widRes = await getWidgetMessages(
      new Request(`https://app.example.com/api/widget/${widgetId}/messages`, {
        headers: {
          referer: "https://store.example.com/",
          [WIDGET_TOKEN_HEADER]: embedToken,
          [WIDGET_SESSION_HEADER]: resolved.newToken!,
        },
      }),
      { params: Promise.resolve({ widgetId }) },
    );
    expect(widRes.status).toBe(200);
    const widJson = (await widRes.json()) as {
      session: { teamReadAt: string | null; visitorReadAt: string | null };
    };
    expect(widJson.session.teamReadAt).not.toBeNull();
    expect(widJson.session.visitorReadAt).not.toBeNull();

    // Clear process-local cache to simulate a second server instance reading DB presence.
    resetVisitorPresenceForTests();
    const dbOnline = await listOnlineVisitorSessions(workspaceId);
    expect(dbOnline).toContain(resolved.session.id);
  });

  it("IT-38.03 M10 re-indexes a FILE knowledge source from cloud storageUrl when local storagePath is absent", async () => {
    const source = await prisma.knowledgeSource.create({
      data: {
        workspaceId,
        title: "Cloud Handbook",
        type: "FILE",
        status: "PENDING",
        fileName: "handbook.txt",
        mimeType: "text/plain",
        storagePath: "storage/knowledge-base/nonexistent/missing.txt",
        storageUrl: "https://res.cloudinary.com/demo-cloud/raw/upload/v1/assistdesk/knowledge/handbook.txt",
      },
    });
    kbSourceId = source.id;

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("Warranty coverage extends to 24 months for registered motors.", { status: 200 }),
    );

    await processKnowledgeSourceById(kbSourceId);
    const indexed = await prisma.knowledgeSource.findUniqueOrThrow({ where: { id: kbSourceId } });
    expect(indexed.status).toBe("SYNCED");
    expect(indexed.chunkCount).toBeGreaterThanOrEqual(1);
  });
});
