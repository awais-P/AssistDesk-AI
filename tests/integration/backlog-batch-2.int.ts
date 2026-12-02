import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { decideWidgetReply } from "@/src/lib/chatbot-widget";
import { loadContactList } from "@/src/lib/contact-list";
import { loadLeadList, parseLeadFilters } from "@/src/lib/lead-list";
import { prisma } from "@/src/lib/prisma";
import { WIDGET_SESSION_HEADER, WIDGET_TOKEN_HEADER } from "@/src/lib/widget-constants";
import { hashWidgetSessionToken } from "@/src/lib/session-lifecycle";
import { createWidgetToken } from "@/src/lib/widget-token";

type SessionUser = {
  id: string;
  role: string;
  workspaceId: string;
  fullName: string;
  email: string;
  customRole: null;
};
const signedIn: { current: { user: SessionUser } | null } = { current: null };

vi.mock("@/src/lib/auth", async (original) => ({
  ...(await original<typeof import("@/src/lib/auth")>()),
  getCurrentSession: async () => signedIn.current,
}));

const promptsRoute = await import("@/app/api/prompts/route");
const promptByIdRoute = await import("@/app/api/prompts/[id]/route");
const widgetMessagesRoute = await import("@/app/api/widget/[widgetId]/messages/route");

const suffix = Date.now().toString(36);
let workspaceId = "";
let managerId = "";
let agentId = "";
let botOneId = "";
let botTwoId = "";
let widgetId = "";

beforeAll(async () => {
  const workspace = await prisma.workspace.create({
    data: { name: `Batch2 ${suffix}`, slug: `batch2-${suffix}` },
  });
  workspaceId = workspace.id;

  const manager = await prisma.user.create({
    data: {
      workspaceId,
      fullName: "Batch2 Manager",
      email: `mgr-${suffix}@example.com`,
      username: `mgr_${suffix}`,
      passwordHash: "hash",
      role: "MANAGER",
      isEmailVerified: true,
    },
  });
  managerId = manager.id;
  signedIn.current = {
    user: {
      id: manager.id,
      role: manager.role,
      workspaceId,
      fullName: manager.fullName,
      email: manager.email,
      customRole: null,
    },
  };

  const agent = await prisma.aIAgent.create({
    data: {
      workspaceId,
      name: "Batch2 Agent",
      provider: "Default",
      model: "groq/llama-3.3-70b-versatile",
      status: "ACTIVE",
    },
  });
  agentId = agent.id;

  const botOne = await prisma.chatbot.create({
    data: {
      workspaceId,
      agentId,
      name: "Unlimited Bot",
      widgetId: `wid-b1-${suffix}`,
      allowedDomains: ["example.com"],
      maxAiMessages: null,
    },
  });
  botOneId = botOne.id;
  widgetId = botOne.widgetId;

  const botTwo = await prisma.chatbot.create({
    data: {
      workspaceId,
      agentId,
      name: "Secondary Bot",
      widgetId: `wid-b2-${suffix}`,
      allowedDomains: ["example.com"],
      maxAiMessages: 5,
    },
  });
  botTwoId = botTwo.id;
});

afterAll(async () => {
  await prisma.workspace.deleteMany({ where: { id: workspaceId } });
});

describe("IT-36 remaining backlog verification on real PostgreSQL", () => {
  it("IT-36.01 UI-39: loadContactList paginates and hides anonymous contacts cleanly", async () => {
    await prisma.contact.createMany({
      data: [
        { workspaceId, name: "Sara Ahmed", email: `sara-${suffix}@example.com`, lastSeenAt: new Date("2026-12-01T10:00:00Z") },
        { workspaceId, name: "Bilal Khan", email: `bilal-${suffix}@example.com`, lastSeenAt: new Date("2026-12-01T11:00:00Z") },
        { workspaceId, name: "Zoya Tariq", email: `zoya-${suffix}@example.com`, lastSeenAt: new Date("2026-12-01T12:00:00Z") },
        { workspaceId, visitorId: `anon-1-${suffix}`, lastSeenAt: new Date("2026-12-01T13:00:00Z") },
        { workspaceId, visitorId: `anon-2-${suffix}`, lastSeenAt: new Date("2026-12-01T14:00:00Z") },
      ],
    });

    const allPage = await loadContactList(workspaceId, { page: 1, pageSize: 10 });
    expect(allPage.total).toBe(5);

    const hiddenPage1 = await loadContactList(workspaceId, { page: 1, pageSize: 2, hideAnonymous: true });
    expect(hiddenPage1.total).toBe(3);
    expect(hiddenPage1.pageCount).toBe(2);
    expect(hiddenPage1.contacts).toHaveLength(2);
    expect(hiddenPage1.contacts.map((c) => c.name)).toEqual(["Zoya Tariq", "Bilal Khan"]);

    const hiddenPage2 = await loadContactList(workspaceId, { page: 2, pageSize: 2, hideAnonymous: true });
    expect(hiddenPage2.contacts.map((c) => c.name)).toEqual(["Sara Ahmed"]);
  });

  it("IT-36.02 UI-41: loadLeadList statusCounts respects active chatbotId filter", async () => {
    await prisma.lead.createMany({
      data: [
        { workspaceId, chatbotId: botOneId, email: `l1-${suffix}@example.com`, status: "NEW", score: 50, channel: "WEB_WIDGET", source: "FORM" },
        { workspaceId, chatbotId: botOneId, email: `l2-${suffix}@example.com`, status: "QUALIFIED", score: 80, channel: "WEB_WIDGET", source: "FORM" },
        { workspaceId, chatbotId: botTwoId, email: `l3-${suffix}@example.com`, status: "NEW", score: 40, channel: "WEB_WIDGET", source: "FORM" },
      ],
    });

    const botOneLeads = await loadLeadList(
      workspaceId,
      parseLeadFilters(new URLSearchParams(`chatbotId=${botOneId}&status=QUALIFIED`)),
      managerId,
    );

    expect(botOneLeads.total).toBe(1);
    expect(botOneLeads.statusCounts.NEW).toBe(1);
    expect(botOneLeads.statusCounts.QUALIFIED).toBe(1);
  });

  it("IT-36.03 FR-14.8 & BUG-27: unlimited maxAiMessages works and deleting all prompts does not re-seed defaults", async () => {
    const sess = await prisma.chatSession.create({
      data: {
        workspaceId,
        chatbotId: botOneId,
        channel: "WEB_WIDGET",
        status: "ACTIVE",
        aiMessageCount: 25,
      },
    });
    await prisma.chatMessage.createMany({
      data: Array.from({ length: 25 }, (_, i) => ({
        sessionId: sess.id,
        sender: "AI" as const,
        content: `Reply ${i}`,
      })),
    });

    const chatbot = await prisma.chatbot.findUniqueOrThrow({
      where: { id: botOneId },
      include: { agent: { select: { id: true, name: true, status: true } } },
    });
    expect(chatbot.maxAiMessages).toBeNull();
    expect(await decideWidgetReply({ chatbot, sessionId: sess.id, sessionStatus: "ACTIVE" })).toEqual({
      action: "AI_NOW",
    });

    // Prompt templates seed once on first GET, then stay empty once deleted.
    const firstGet = await (await promptsRoute.GET()).json();
    expect(firstGet.prompts.length).toBeGreaterThanOrEqual(3);

    for (const p of firstGet.prompts as Array<{ id: string }>) {
      const delRes = await promptByIdRoute.DELETE(new Request("http://localhost"), {
        params: Promise.resolve({ id: p.id }),
      });
      expect(delRes.status).toBe(200);
    }

    const secondGet = await (await promptsRoute.GET()).json();
    expect(secondGet.prompts).toEqual([]);
  });

  it("IT-36.04 SEC-35: widget GET messages returns pendingConfirmation for active pending tool execution", async () => {
    const rawSessionToken = `widget-session-token-sec35-${suffix}`;
    const sess = await prisma.chatSession.create({
      data: {
        workspaceId,
        chatbotId: botOneId,
        channel: "WEB_WIDGET",
        status: "ACTIVE",
        sessionTokenHash: hashWidgetSessionToken(rawSessionToken),
      },
    });
    await prisma.toolExecution.create({
      data: {
        workspaceId,
        agentId,
        sessionId: sess.id,
        toolKey: "request_refund",
        toolName: "Request refund",
        triggeredBy: "MODEL",
        status: "PENDING_CONFIRMATION",
        input: { orderNumber: "1042" },
        output: { awaiting: "Confirm refund for order #1042" },
      },
    });

    const res = await widgetMessagesRoute.GET(
      new Request(`http://localhost/api/widget/${widgetId}/messages`, {
        headers: {
          [WIDGET_TOKEN_HEADER]: createWidgetToken(widgetId, "example.com"),
          [WIDGET_SESSION_HEADER]: rawSessionToken,
        },
      }),
      { params: Promise.resolve({ widgetId }) },
    );

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.pendingConfirmation).toMatchObject({
      summary: "Confirm refund for order #1042",
    });
  });
});
