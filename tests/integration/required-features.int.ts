import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/src/lib/prisma";

/**
 * The six "required missing features" of 6 Dec 2026, against a real database. Each
 * workspace here is created on a plan explicitly, because workspaces without a
 * subscription (from before billing) are not limited.
 */

process.env.ASSISTDESK_ESCALATION_SUMMARY = "off";
// The AI buying check is off for the other integration tests; here its answer is mocked.
process.env.ASSISTDESK_AI_LEAD_DETECTION = "on";

type SessionUser = { id: string; role: string; workspaceId: string; fullName: string; email: string; customRole: null; avatarUrl?: string | null };
const signedIn: { current: { user: SessionUser } | null } = { current: null };

// The AI is replaced where a test needs a fixed answer (topic detection); null = no AI.
const llm = { reply: null as string | null };
vi.mock("@/src/lib/llm-runtime", async (original) => ({
  ...(await original<typeof import("@/src/lib/llm-runtime")>()),
  generateCompletion: async () => llm.reply,
}));

vi.mock("@/src/lib/auth", async (original) => ({
  ...(await original<typeof import("@/src/lib/auth")>()),
  getCurrentSession: async () => signedIn.current,
}));

const { planIncludes, knowledgeWordAllowance } = await import("@/src/lib/billing");
const { loadAgentToolset, ensureBuiltInTools } = await import("@/src/lib/tools/registry");
const { checkInboundEscalation } = await import("@/src/lib/escalation");
const { processKnowledgeSourceById } = await import("@/src/lib/knowledge-indexing");
const replyRoute = await import("@/app/api/chat-sessions/[id]/messages/route");
const widgetMessagesRoute = await import("@/app/api/widget/[widgetId]/messages/route");
const { hashWidgetSessionToken } = await import("@/src/lib/session-lifecycle");
const { WIDGET_SESSION_HEADER, WIDGET_TOKEN_HEADER } = await import("@/src/lib/widget-constants");
const { createWidgetToken } = await import("@/src/lib/widget-token");
const { liveStamp } = await import("@/src/lib/live-stamp");
const { refreshConversationTopic } = await import("@/src/lib/conversation-topic");
const { evaluateLeadCapture } = await import("@/src/lib/leads");
const { ensureAgentAutomationDefaults } = await import("@/src/lib/agent-automations");
const automationsRoute = await import("@/app/api/ai-agents/[id]/automations/route");
const ticketMessagesRoute = await import("@/app/api/tickets/[id]/messages/route");
const { BUILT_IN_TOOLS } = await import("@/src/lib/tools/builtin-tools");
const { appendSessionMessage } = await import("@/src/lib/session-lifecycle");

const suffix = Date.now().toString(36);
const NL = String.fromCharCode(10);
const ids = { free: "", paid: "", legacy: "", freeAgent: "", paidAgent: "" };

async function workspace(key: "free" | "paid" | "legacy", plan: string | null) {
  const created = await prisma.workspace.create({ data: { name: `Req ${key} ${suffix}`, slug: `req-${key}-${suffix}` } });
  if (plan) await prisma.subscription.create({ data: { workspaceId: created.id, plan, status: "ACTIVE" } });
  ids[key] = created.id;
}

beforeAll(async () => {
  await workspace("free", "FREE");
  await workspace("paid", "GROWTH");
  await workspace("legacy", null);
  for (const key of ["free", "paid"] as const) {
    const agent = await prisma.aIAgent.create({
      data: { workspaceId: ids[key], name: `Agent ${key}`, provider: "Default", model: "groq/qwen/qwen3.8-27b", status: "ACTIVE", toolsEnabled: true },
    });
    ids[`${key}Agent`] = agent.id;
    await ensureBuiltInTools(ids[key]);
    const tools = await prisma.agentTool.findMany({ where: { workspaceId: ids[key] }, select: { id: true } });
    await prisma.agentToolBinding.createMany({ data: tools.map((tool) => ({ agentId: agent.id, toolId: tool.id })) });
  }
});

afterAll(async () => {
  await prisma.workspace.deleteMany({ where: { id: { in: [ids.free, ids.paid, ids.legacy] } } });
  await prisma.$disconnect();
});

describe("IT-42 required features against PostgreSQL", () => {
  it("IT-42.01 Free plan: only the ticket actions and no escalations; paid and pre-billing workspaces keep everything", async () => {
    expect(await planIncludes(ids.free, "actions")).toBe(false);
    expect(await planIncludes(ids.free, "escalations")).toBe(false);
    expect(await planIncludes(ids.paid, "actions")).toBe(true);
    expect(await planIncludes(ids.legacy, "escalations")).toBe(true);

    // Free: only the ticket actions (open a ticket from chat, look up its status).
    expect((await loadAgentToolset(ids.free, ids.freeAgent)).tools.map((tool) => tool.key).sort()).toEqual(["create_sales_ticket", "create_ticket", "lookup_ticket_status"]);
    expect((await loadAgentToolset(ids.paid, ids.paidAgent)).tools.length).toBeGreaterThan(5);

    // "I want to talk to a human" escalates on a paid plan, not on Free (the team can still take over).
    for (const [key, expected] of [["free", false], ["paid", true]] as const) {
      const session = await prisma.chatSession.create({ data: { workspaceId: ids[key], channel: "WEB_WIDGET" } });
      await prisma.chatMessage.create({ data: { sessionId: session.id, sender: "USER", content: "I want to talk to a human please" } });
      const result = await checkInboundEscalation({ workspaceId: ids[key], sessionId: session.id, text: "I want to talk to a human please" });
      expect(result.escalated).toBe(expected);
    }
  });

  it("IT-42.02 Free plan: the knowledge base holds at most 2,000 words, with a clear message", async () => {
    const long = Array.from({ length: 2100 }, (_, index) => `word${index}`).join(" ");
    const tooLong = await prisma.knowledgeSource.create({ data: { workspaceId: ids.free, title: "Big FAQ", type: "TEXT", rawText: long } });
    const failed = await processKnowledgeSourceById(tooLong.id);
    expect(failed?.status).toBe("FAILED");
    expect(failed?.processingError).toMatch(/2,100 words, but the Free plan allows 2,000 words/);

    await prisma.knowledgeSource.update({ where: { id: tooLong.id }, data: { rawText: "Our store opens at 9 am and delivery takes three days." } });
    expect((await processKnowledgeSourceById(tooLong.id))?.status).toBe("SYNCED");
    expect(await knowledgeWordAllowance(ids.free, "another-source")).toMatchObject({ limit: 2000, remaining: 1989 });

    // Paid plans have no word limit.
    const paid = await prisma.knowledgeSource.create({ data: { workspaceId: ids.paid, title: "Big FAQ", type: "TEXT", rawText: long } });
    expect((await processKnowledgeSourceById(paid.id))?.status).toBe("SYNCED");
  });

  it("IT-42.03 a team member's reply carries their profile picture to the customer's chat widget", async () => {
    const member = await prisma.user.create({
      data: { workspaceId: ids.paid, fullName: "Sana Malik", email: `sana-${suffix}@example.com`, username: `sana_${suffix}`, role: "AGENT", isEmailVerified: true, avatarUrl: "https://res.cloudinary.com/demo/image/upload/sana.png" },
    });
    signedIn.current = { user: { id: member.id, role: "AGENT", workspaceId: ids.paid, fullName: member.fullName, email: member.email, customRole: null, avatarUrl: member.avatarUrl } };
    const bot = await prisma.chatbot.create({ data: { workspaceId: ids.paid, agentId: ids.paidAgent, name: "Site bot", widgetId: `wid-req-${suffix}`, allowedDomains: ["example.com"] } });
    const token = `widget-session-req-${suffix}`;
    const chat = await prisma.chatSession.create({ data: { workspaceId: ids.paid, chatbotId: bot.id, channel: "WEB_WIDGET", sessionTokenHash: hashWidgetSessionToken(token) } });

    const reply = await replyRoute.POST(new Request("http://localhost", { method: "POST", body: JSON.stringify({ content: "Hi, I'm checking your order now." }) }), { params: Promise.resolve({ id: chat.id }) });
    expect(reply.status).toBe(200);
    expect((await reply.json()).message).toMatchObject({ authorName: "Sana Malik", authorAvatarUrl: "https://res.cloudinary.com/demo/image/upload/sana.png" });

    const widget = await (
      await widgetMessagesRoute.GET(
        new Request(`http://localhost/api/widget/${bot.widgetId}/messages`, { headers: { [WIDGET_TOKEN_HEADER]: createWidgetToken(bot.widgetId, "example.com"), [WIDGET_SESSION_HEADER]: token } }),
        { params: Promise.resolve({ widgetId: bot.widgetId }) },
      )
    ).json();
    expect(widget.messages.find((message: { sender: string }) => message.sender === "AGENT")).toMatchObject({ authorName: "Sana Malik", authorAvatarUrl: "https://res.cloudinary.com/demo/image/upload/sana.png" });
  });

  it("IT-42.04 live pages: the fingerprint changes when a page's data changes, and only then", async () => {
    const before = { tickets: await liveStamp(ids.paid, { kind: "tickets" }), leads: await liveStamp(ids.paid, { kind: "leads" }) };
    expect(await liveStamp(ids.paid, { kind: "tickets" })).toBe(before.tickets);

    const ticket = await prisma.ticket.create({ data: { workspaceId: ids.paid, ticketNumber: 990001, subject: "Kettle leaks", requesterName: "Ali" } });
    const afterTicket = await liveStamp(ids.paid, { kind: "tickets" });
    expect(afterTicket).not.toBe(before.tickets);
    expect(await liveStamp(ids.paid, { kind: "leads" })).toBe(before.leads);

    // One ticket: a new message changes its fingerprint.
    const one = await liveStamp(ids.paid, { kind: "ticket", id: ticket.id });
    await prisma.ticketMessage.create({ data: { workspaceId: ids.paid, ticketId: ticket.id, sender: "USER", content: "Any update?" } });
    expect(await liveStamp(ids.paid, { kind: "ticket", id: ticket.id })).not.toBe(one);
    // Another workspace's ticket can't be watched.
    expect(await liveStamp(ids.free, { kind: "ticket", id: ticket.id })).toBe("0|0@0");
  });

  it("IT-42.05 the conversation topic is set, changes when the customer changes subject, and the change is on the timeline", async () => {
    const chat = await prisma.chatSession.create({ data: { workspaceId: ids.paid, channel: "WEB_WIDGET" } });
    const say = async (sender: "USER" | "AI", content: string) => {
      await appendSessionMessage({ sessionId: chat.id, workspaceId: ids.paid, sender, content });
      await new Promise((resolve) => setTimeout(resolve, 5));
    };
    const read = () => prisma.chatSession.findUniqueOrThrow({ where: { id: chat.id }, select: { topic: true, topicUpdatedAt: true } });

    // First message: the topic is set.
    await say("USER", "Where is my order 1042?");
    llm.reply = "<changed>yes</changed><topic>Order #1042 delivery status</topic>";
    expect(await refreshConversationTopic(chat.id)).toBe("Order #1042 delivery status");
    const first = await read();

    // Same subject, reworded by the AI: no change.
    await say("AI", "It ships tomorrow.");
    await say("USER", "Okay, and which courier?");
    llm.reply = "<changed>no</changed><topic>Order 1042 courier</topic>";
    expect(await refreshConversationTopic(chat.id)).toBe("Order #1042 delivery status");
    expect((await read()).topicUpdatedAt?.getTime()).toBe(first.topicUpdatedAt?.getTime());

    // New subject: topic and time change, and the timeline says so.
    await say("USER", "Also, can I get a refund for the kettle I bought last month? It leaks.");
    llm.reply = "<changed>yes</changed><topic>Refund for a leaking kettle</topic>";
    expect(await refreshConversationTopic(chat.id)).toBe("Refund for a leaking kettle");
    expect((await read()).topicUpdatedAt!.getTime()).toBeGreaterThan(first.topicUpdatedAt!.getTime());
    const event = await prisma.sessionEvent.findFirstOrThrow({ where: { sessionId: chat.id, type: "TOPIC_CHANGED" } });
    expect(event.detail).toBe('Topic changed from "Order #1042 delivery status" to "Refund for a leaking kettle".');
    // The summary is brought up to date at once (it covers the earlier subject too).
    expect((await prisma.chatSession.findUniqueOrThrow({ where: { id: chat.id }, select: { summary: true } })).summary).toContain("order 1042");

    // No AI available: a new conversation is named after its first question.
    llm.reply = null;
    const other = await prisma.chatSession.create({ data: { workspaceId: ids.paid, channel: "WHATSAPP" } });
    await prisma.chatMessage.create({ data: { sessionId: other.id, sender: "USER", content: "Do you deliver to Lahore and how long does it take?" } });
    expect(await refreshConversationTopic(other.id)).toBe("Do you deliver to Lahore and how long…");
  });
  it("IT-42.06 lead detection is an automation: the team's own keywords show the lead form, and it can be switched off", async () => {
    const owner = await prisma.user.create({
      data: { workspaceId: ids.paid, fullName: "Owner", email: `owner-${suffix}@example.com`, username: `owner_${suffix}`, role: "OWNER", isEmailVerified: true },
    });
    signedIn.current = { user: { id: owner.id, role: "OWNER", workspaceId: ids.paid, fullName: owner.fullName, email: owner.email, customRole: null } };
    const automations = await ensureAgentAutomationDefaults(ids.paid, ids.paidAgent);
    const detection = automations.find((automation) => automation.key === "lead-detection")!;
    expect(detection).toMatchObject({ isEnabled: true, summary: "AI: on" + NL + "Keywords: " });

    // Saved through the dashboard route: keywords are cleaned up and stored in one form.
    const saved = await automationsRoute.POST(
      new Request("http://localhost", { method: "POST", body: JSON.stringify({ id: detection.id, summary: "AI: off" + NL + "Keywords: Franchise, franchise,  bulk   order" }) }),
      { params: Promise.resolve({ id: ids.paidAgent }) },
    );
    expect(saved.status).toBe(200);
    expect((await saved.json()).automation.summary).toBe("AI: off" + NL + "Keywords: Franchise, bulk order");

    const bot = await prisma.chatbot.create({
      data: { workspaceId: ids.paid, agentId: ids.paidAgent, name: "Lead bot", widgetId: `wid-lead-${suffix}`, leadForm: { enabled: true, trigger: "ON_INTENT", fields: [{ key: "email", label: "Email", type: "email", required: true }] } },
    });
    const ask = async (message: string) => {
      const chat = await prisma.chatSession.create({ data: { workspaceId: ids.paid, chatbotId: bot.id, channel: "WEB_WIDGET" } });
      await prisma.chatMessage.create({ data: { sessionId: chat.id, sender: "USER", content: message } });
      const session = await prisma.chatSession.findUniqueOrThrow({ where: { id: chat.id } });
      return evaluateLeadCapture({ session, message, chatbotLeadForm: bot.leadForm });
    };

    // "franchise" is not a built-in buying phrase, but the team added it.
    expect((await ask("Tell me about the FRANCHISE opportunity in Karachi")).action).toBe("PROMPT");
    expect((await ask("Is there a franchised outlet near me")).action).toBe("NONE"); // whole words only
    expect((await ask("What is the price of the steel kettle?")).action).toBe("PROMPT"); // built-in phrase still works

    // Automation off: the team's keywords no longer count (built-in phrases do).
    await prisma.agentAutomation.update({ where: { id: detection.id }, data: { isEnabled: false } });
    expect((await ask("Tell me about the franchise opportunity in Karachi")).action).toBe("NONE");
    expect((await ask("What is the price of the steel kettle?")).action).toBe("PROMPT");
    await prisma.agentAutomation.update({ where: { id: detection.id }, data: { isEnabled: true, summary: "AI: on" + NL + "Keywords: franchise" } });
  });

  it("IT-42.07 the AI recognises buying interest that no keyword catches, and the lead is saved with what the customer wants", async () => {
    const chatOn = async (email: string, message: string) => {
      const chat = await prisma.chatSession.create({ data: { workspaceId: ids.paid, channel: "WHATSAPP", customerEmail: email, customerName: "Hina" } });
      await prisma.chatMessage.create({ data: { sessionId: chat.id, sender: "USER", content: message } });
      const session = await prisma.chatSession.findUniqueOrThrow({ where: { id: chat.id } });
      return evaluateLeadCapture({ session, message, agentId: ids.paidAgent });
    };

    llm.reply = "<buying>yes</buying><interest>40 toasters for a cafe before Friday</interest>";
    const captured = await chatOn(`hina-${suffix}@example.com`, "I need 40 of these for my cafe before Friday");
    expect(captured.action).toBe("CAPTURED");
    const lead = await prisma.lead.findFirstOrThrow({ where: { workspaceId: ids.paid, email: `hina-${suffix}@example.com` } });
    expect(lead.intent).toBe("40 toasters for a cafe before Friday.");
    const event = await prisma.leadEvent.findFirstOrThrow({ where: { leadId: lead.id }, orderBy: { createdAt: "asc" } });
    expect(event.detail).toContain("AI noticed buying interest: 40 toasters for a cafe before Friday");

    // The AI says no (a happy customer): no lead.
    llm.reply = "<buying>no</buying><interest></interest>";
    expect((await chatOn(`omar-${suffix}@example.com`, "My kettle arrived yesterday and it works great")).action).toBe("NONE");

    // AI switched off in the automation: the same wording is not a lead.
    await prisma.agentAutomation.updateMany({ where: { agentId: ids.paidAgent, key: "lead-detection" }, data: { summary: "AI: off" + NL + "Keywords: " } });
    llm.reply = "<buying>yes</buying><interest>40 toasters</interest>";
    expect((await chatOn(`zara-${suffix}@example.com`, "I need 40 of these for my cafe before Friday")).action).toBe("NONE");
    llm.reply = null;
  });
  it("IT-42.08 a ticket from chat: the customer gets the reference, the team's reply comes back in the chat, and the customer's answer lands on the ticket", async () => {
    const tool = (key: string) => BUILT_IN_TOOLS.find((definition) => definition.key === key)!;
    const chat = await prisma.chatSession.create({ data: { workspaceId: ids.paid, channel: "WEB_WIDGET", visitorId: `visitor-${suffix}` } });
    await prisma.chatMessage.create({ data: { sessionId: chat.id, sender: "USER", content: "Can you set aside 3 steel kettles for me? I'll collect them Monday." } });
    const ctx = (sessionId: string) => ({
      workspaceId: ids.paid, agentId: ids.paidAgent, runId: null, step: 1, sessionId, ticketId: null, contactId: null,
      channel: "WEB_WIDGET" as const, verifiedIdentity: false, customer: { name: "Bilal", email: null, phone: null },
      timeZone: "Asia/Karachi", dryRun: false, triggeredBy: "MODEL" as const,
    });

    // The AI opens the ticket; the result tells it to give the customer the reference.
    const created = (await tool("create_ticket").execute({ subject: "Hold 3 steel kettles", description: "Customer wants 3 steel kettles set aside, collecting Monday." }, ctx(chat.id))) as Record<string, string>;
    expect(created.reference).toMatch(/^[A-Z]+-\d+$/);
    expect(created.followUp).toContain("reply in this chat");
    expect(created.tellCustomer).toContain(created.reference);
    const ticket = await prisma.ticket.findFirstOrThrow({ where: { workspaceId: ids.paid, subject: "Hold 3 steel kettles" } });
    expect(ticket.sessionId).toBe(chat.id);

    // The team replies on the ticket: it reaches the chat with the reference, name and picture.
    const member = await prisma.user.create({
      data: { workspaceId: ids.paid, fullName: "Usman Tariq", email: `usman-${suffix}@example.com`, username: `usman_${suffix}`, role: "AGENT", isEmailVerified: true, avatarUrl: "https://res.cloudinary.com/demo/image/upload/usman.png" },
    });
    signedIn.current = { user: { id: member.id, role: "AGENT", workspaceId: ids.paid, fullName: member.fullName, email: member.email, customRole: null, avatarUrl: member.avatarUrl } };
    const reply = await ticketMessagesRoute.POST(
      new Request("http://localhost", { method: "POST", body: JSON.stringify({ content: "Done - 3 kettles are reserved under your name until Monday 6 pm.", mode: "reply" }) }),
      { params: Promise.resolve({ id: ticket.id }) },
    );
    expect(reply.status).toBe(200);
    expect((await reply.json()).message.chatDelivery).toBe("SENT");
    const inChat = await prisma.chatMessage.findFirstOrThrow({ where: { sessionId: chat.id, sender: "AGENT" } });
    expect(inChat.content).toBe(`Update on your ticket ${created.reference}:` + NL + NL + "Done - 3 kettles are reserved under your name until Monday 6 pm.");
    expect(inChat).toMatchObject({ authorName: "Usman Tariq", authorAvatarUrl: "https://res.cloudinary.com/demo/image/upload/usman.png" });
    expect(await prisma.sessionEvent.count({ where: { sessionId: chat.id, type: "TICKET_REPLY" } })).toBe(1);
    // A ticket update does not take the chat over from the AI.
    expect((await prisma.chatSession.findUniqueOrThrow({ where: { id: chat.id } })).status).toBe("ACTIVE");

    // The customer answers in the chat: the answer is added to the ticket and the team is told.
    await appendSessionMessage({ sessionId: chat.id, workspaceId: ids.paid, sender: "USER", content: "Perfect, can you also add a kettle descaler?", authorName: "Bilal" });
    const onTicket = await prisma.ticketMessage.findFirstOrThrow({ where: { ticketId: ticket.id, sender: "USER" }, orderBy: { createdAt: "desc" } });
    expect(onTicket).toMatchObject({ content: "Perfect, can you also add a kettle descaler?", authorName: "Bilal" });
    expect(await prisma.notification.count({ where: { workspaceId: ids.paid, type: "TICKET_REPLY", title: { contains: created.reference } } })).toBe(1);

    // Asking about the ticket by its reference: in this chat, or a later chat from the same browser.
    const later = await prisma.chatSession.create({ data: { workspaceId: ids.paid, channel: "WEB_WIDGET", visitorId: `visitor-${suffix}` } });
    for (const sessionId of [chat.id, later.id]) {
      const status = (await tool("lookup_ticket_status").execute({ reference: created.reference }, ctx(sessionId))) as { found: boolean; lastReply: { from: string; message: string } };
      expect(status.found).toBe(true);
      expect(status.lastReply).toMatchObject({ from: "team", message: "Done - 3 kettles are reserved under your name until Monday 6 pm." });
    }
    // Someone else's browser can't read it.
    const stranger = await prisma.chatSession.create({ data: { workspaceId: ids.paid, channel: "WEB_WIDGET", visitorId: `other-${suffix}` } });
    expect(((await tool("lookup_ticket_status").execute({ reference: created.reference }, ctx(stranger.id))) as { found: boolean }).found).toBe(false);
  });

  it("IT-42.09 a website chat that has ended can't be reached: the reply is kept on the ticket and nothing is added to the old chat", async () => {
    const chat = await prisma.chatSession.create({ data: { workspaceId: ids.paid, channel: "WEB_WIDGET", status: "CLOSED" } });
    const ticket = await prisma.ticket.create({ data: { workspaceId: ids.paid, ticketNumber: 990077, subject: "Order 12 mugs", requesterName: "Ayesha", sessionId: chat.id } });
    const reply = await ticketMessagesRoute.POST(
      new Request("http://localhost", { method: "POST", body: JSON.stringify({ content: "Your mugs are ready.", mode: "reply" }) }),
      { params: Promise.resolve({ id: ticket.id }) },
    );
    expect((await reply.json()).message.chatDelivery).toBe("CHAT_ENDED");
    expect(await prisma.chatMessage.count({ where: { sessionId: chat.id } })).toBe(0);
    expect(await prisma.ticketMessage.count({ where: { ticketId: ticket.id, sender: "AGENT" } })).toBe(1);
  });
});
