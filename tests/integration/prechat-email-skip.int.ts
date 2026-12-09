import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/src/lib/prisma";
import { WIDGET_SESSION_HEADER, WIDGET_TOKEN_HEADER } from "@/src/lib/widget-constants";
import { createWidgetToken } from "@/src/lib/widget-token";

vi.mock("@/src/lib/mailer", async (original) => ({
  ...(await original<typeof import("@/src/lib/mailer")>()),
  sendVisitorOtpEmail: async () => ({ status: "SENT", error: null }),
}));

// The AI reply is not what this test is about.
vi.mock("@/src/lib/widget-conversation", async (original) => ({
  ...(await original<typeof import("@/src/lib/widget-conversation")>()),
  respondToVisitor: async () => ({ messages: [], waitingForHuman: false, firstTokenMs: null }),
}));

const messagesRoute = await import("@/app/api/widget/[widgetId]/messages/route");
const { skipVisitorOtpChallenge } = await import("@/src/lib/widget-session");
const { closeSession } = await import("@/src/lib/session-lifecycle");

const suffix = Date.now().toString(36);
const email = `returning-${suffix}@example.com`;
const visitorId = `vis-other-browser-${suffix}`;
let workspaceId = "";
let widgetId = "";

function send(message: string, sessionToken: string | null) {
  return messagesRoute.POST(
    new Request(`http://localhost/api/widget/${widgetId}/messages`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        referer: "https://store.example.com/",
        [WIDGET_TOKEN_HEADER]: createWidgetToken(widgetId, "store.example.com"),
        ...(sessionToken ? { [WIDGET_SESSION_HEADER]: sessionToken } : {}),
      },
      body: JSON.stringify({ message, customerName: "Returning Customer", customerEmail: email, visitorId }),
    }),
    { params: Promise.resolve({ widgetId }) },
  );
}

describe("IT-45 a visitor who skipped the email code can still chat when the chatbot requires an email", () => {
  beforeAll(async () => {
    const workspace = await prisma.workspace.create({ data: { name: `Prechat ${suffix}`, slug: `prechat-${suffix}` } });
    workspaceId = workspace.id;
    const agent = await prisma.aIAgent.create({ data: { workspaceId, name: "Bot", systemPrompt: "Be helpful.", status: "ACTIVE" } });
    // The email already belongs to a customer first seen on another browser.
    await prisma.contact.create({ data: { workspaceId, name: "Returning Customer", email, visitorId: `vis-home-${suffix}` } });
    const chatbot = await prisma.chatbot.create({
      data: {
        workspaceId,
        agentId: agent.id,
        name: "Store Chat",
        widgetId: `wid-prechat-${suffix}`,
        isActive: true,
        allowedDomains: ["store.example.com"],
        requireName: true,
        requireEmail: true,
      },
    });
    widgetId = chatbot.widgetId;
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    if (workspaceId) await prisma.workspace.delete({ where: { id: workspaceId } });
  });

  it("IT-45.01 skip the code, end the chat, send again: the message is accepted (no 'provide your email' dead end)", async () => {
    const first = await send("hello", null);
    expect(first.status).toBe(200);
    const firstJson = (await first.json()) as { session: { id: string; token?: string }; sessionToken?: string };
    const sessionId = firstJson.session.id;
    const token = first.headers.get(WIDGET_SESSION_HEADER) ?? firstJson.sessionToken ?? firstJson.session.token ?? null;

    await skipVisitorOtpChallenge({ workspaceId, sessionId });
    await closeSession(sessionId, "CLOSED_BY_CUSTOMER");

    const again = await send("hi", token);
    const body = (await again.json()) as { error?: string };

    expect(body.error ?? "").not.toMatch(/provide your email/);
    expect(again.status).toBe(200);

    // SEC-31 still holds: the typed email is not attached to the new, unverified chat.
    const latest = await prisma.chatSession.findFirstOrThrow({ where: { workspaceId }, orderBy: { startedAt: "desc" } });
    expect(latest.id).not.toBe(sessionId);
    expect(latest.customerEmail).toBeNull();
  });
});
