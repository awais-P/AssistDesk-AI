import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/src/lib/prisma";
import { hashWidgetSessionToken } from "@/src/lib/session-lifecycle";
import { WIDGET_SESSION_HEADER, WIDGET_TOKEN_HEADER } from "@/src/lib/widget-constants";
import { createWidgetToken } from "@/src/lib/widget-token";

/**
 * Fixes from the final cross-check (4 Dec), against a real database: Confirm/Cancel only while
 * the AI handles the chat, denied widget origins audited once an hour, request bodies of `null`
 * refused cleanly, and a knowledge source's agent must be an id.
 */

type SessionUser = { id: string; role: string; workspaceId: string; fullName: string; email: string; customRole: null };
const signedIn: { current: { user: SessionUser } | null } = { current: null };

vi.mock("@/src/lib/auth", async (original) => ({
  ...(await original<typeof import("@/src/lib/auth")>()),
  getCurrentSession: async () => signedIn.current,
}));

const widgetMessagesRoute = await import("@/app/api/widget/[widgetId]/messages/route");
const tagsRoute = await import("@/app/api/tags/route");
const knowledgeRoute = await import("@/app/api/knowledge-sources/[id]/route");
const { auditDeniedWidgetOrigin } = await import("@/src/lib/chatbot-widget");

const suffix = Date.now().toString(36);
let workspaceId = "";
let agentId = "";
let chatbot = { id: "", workspaceId: "", widgetId: "" };

beforeAll(async () => {
  workspaceId = (await prisma.workspace.create({ data: { name: `Final ${suffix}`, slug: `final-${suffix}` } })).id;
  const manager = await prisma.user.create({
    data: { workspaceId, fullName: "Final Manager", email: `final-${suffix}@example.com`, username: `final_${suffix}`, role: "MANAGER", isEmailVerified: true },
  });
  signedIn.current = { user: { id: manager.id, role: "MANAGER", workspaceId, fullName: manager.fullName, email: manager.email, customRole: null } };
  agentId = (await prisma.aIAgent.create({ data: { workspaceId, name: "Final Agent", provider: "Default", model: "groq/qwen/qwen3.8-27b", status: "ACTIVE" } })).id;
  const bot = await prisma.chatbot.create({ data: { workspaceId, agentId, name: "Final Bot", widgetId: `wid-final-${suffix}`, allowedDomains: ["example.com"] } });
  chatbot = { id: bot.id, workspaceId, widgetId: bot.widgetId };
});

afterAll(async () => {
  await prisma.workspace.deleteMany({ where: { id: workspaceId } });
  await prisma.$disconnect();
});

describe("IT-41 final cross-check fixes", () => {
  it("IT-41.01 SEC-35: Confirm/Cancel is offered only while the AI handles the chat, not after a human took over", async () => {
    const token = `widget-session-final-${suffix}`;
    const session = await prisma.chatSession.create({
      data: { workspaceId, chatbotId: chatbot.id, channel: "WEB_WIDGET", status: "ACTIVE", sessionTokenHash: hashWidgetSessionToken(token) },
    });
    await prisma.toolExecution.create({
      data: {
        workspaceId,
        agentId,
        sessionId: session.id,
        toolKey: "request_refund",
        toolName: "Request a refund",
        triggeredBy: "MODEL",
        status: "PENDING_CONFIRMATION",
        input: { order_number: "1042" },
        output: { awaiting: "Request a refund for order 1042" },
      },
    });
    const read = async () =>
      (
        await widgetMessagesRoute.GET(
          new Request(`http://localhost/api/widget/${chatbot.widgetId}/messages`, {
            headers: { [WIDGET_TOKEN_HEADER]: createWidgetToken(chatbot.widgetId, "example.com"), [WIDGET_SESSION_HEADER]: token },
          }),
          { params: Promise.resolve({ widgetId: chatbot.widgetId }) },
        )
      ).json();

    expect((await read()).pendingConfirmation).toMatchObject({ summary: "Request a refund for order 1042" });

    await prisma.chatSession.update({ where: { id: session.id }, data: { status: "ESCALATED" } });
    expect((await read()).pendingConfirmation).toBeNull();
  });

  it("IT-41.02 a widget used from a site that isn't allowed is audited once an hour per site, not on every load", async () => {
    const audit = (host: string) => auditDeniedWidgetOrigin({ chatbot, host, widgetId: chatbot.widgetId, summary: `Blocked widget load from ${host}` });
    for (let index = 0; index < 5; index += 1) await audit("evil.example");
    await audit("other.example");

    const rows = await prisma.auditLog.findMany({ where: { workspaceId, action: "widget.origin_denied" }, select: { metadata: true } });
    expect(rows.map((row) => (row.metadata as { host: string }).host).sort()).toEqual(["evil.example", "other.example"]);
  });

  it("IT-41.03 BUG-15: a request body of null is refused, not a server error", async () => {
    const response = await tagsRoute.POST(new Request("http://localhost/api/tags", { method: "POST", headers: { "content-type": "application/json" }, body: "null" }));
    expect(response.status).toBe(400);
  });

  it("IT-41.04 a knowledge source's agent must be an agent id (or null), never a number", async () => {
    const source = await prisma.knowledgeSource.create({ data: { workspaceId, agentId, title: "Returns", type: "TEXT", rawText: "30 days", status: "SYNCED" } });
    const patch = (body: unknown) =>
      knowledgeRoute.PATCH(new Request("http://localhost", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), {
        params: Promise.resolve({ id: source.id }),
      });

    expect((await patch({ agentId: 42 })).status).toBe(400);
    expect((await prisma.knowledgeSource.findUniqueOrThrow({ where: { id: source.id } })).agentId).toBe(agentId);
    // A client can't pick a lifecycle state: asking for one only queues a re-index.
    expect((await patch({ status: "SYNCED" })).status).toBe(200);
    expect((await prisma.knowledgeSource.findUniqueOrThrow({ where: { id: source.id } })).status).toBe("PENDING");
  });
});
