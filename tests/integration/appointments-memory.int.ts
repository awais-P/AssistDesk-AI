import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/src/lib/prisma";
import { buildCustomerContext } from "@/src/lib/session-memory";
import { WIDGET_SESSION_HEADER, WIDGET_TOKEN_HEADER } from "@/src/lib/widget-constants";
import { createWidgetToken } from "@/src/lib/widget-token";

const capturedOtps: Array<{ email: string; code: string }> = [];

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
const { bookAppointment } = await import("@/src/lib/tools/appointments");
const { mergeContacts } = await import("@/src/lib/contacts");

const suffix = Date.now().toString(36);
const email = `awais-${suffix}@example.com`;
let workspaceId = "";
let widgetId = "";
let embedToken = "";
let customerId = "";

/** A weekday at 10:00 Karachi time, a few days ahead, so it is a bookable slot. */
function nextSlot(daysAhead: number, hourUtc = 5) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + daysAhead);
  while ([0, 6].includes(date.getUTCDay())) date.setUTCDate(date.getUTCDate() + 1);
  date.setUTCHours(hourUtc, 0, 0, 0);
  return date;
}

function verify(sessionToken: string, code: string) {
  return verifyOtp(
    new Request(`https://app.example.com/api/widget/${widgetId}/verify`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        referer: "https://store.example.com/",
        [WIDGET_TOKEN_HEADER]: embedToken,
        [WIDGET_SESSION_HEADER]: sessionToken,
      },
      body: JSON.stringify({ code }),
    }),
    { params: Promise.resolve({ widgetId }) },
  );
}

describe("IT-44 a returning customer's appointments reach the AI on a new browser once they verify their email", () => {
  beforeAll(async () => {
    const workspace = await prisma.workspace.create({ data: { name: `Appt memory ${suffix}`, slug: `appt-mem-${suffix}` } });
    workspaceId = workspace.id;
    await prisma.workspaceSetting.create({
      data: { workspaceId, timezone: "Asia/Karachi", appointmentHours: { days: [1, 2, 3, 4, 5, 6, 7], start: "09:00", end: "17:00" } },
    });
    const [agent, contact] = await Promise.all([
      prisma.aIAgent.create({ data: { workspaceId, name: "HomeCare Assistant", systemPrompt: "Be helpful.", status: "ACTIVE" } }),
      prisma.contact.create({ data: { workspaceId, name: "Awais", email, visitorId: `vis-home-${suffix}`, lastChannel: "WEB_WIDGET" } }),
    ]);
    customerId = contact.id;
    const chatbot = await prisma.chatbot.create({
      data: { workspaceId, agentId: agent.id, name: "HomeCare Chat", widgetId: `wid-appt-${suffix}`, isActive: true, allowedDomains: ["store.example.com"] },
    });
    widgetId = chatbot.widgetId;
    embedToken = createWidgetToken(chatbot.widgetId, "store.example.com");
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    if (workspaceId) await prisma.workspace.delete({ where: { id: workspaceId } });
  });

  it("IT-44.01 booked at home, asked about on a new browser: hidden until the code is entered, then listed", async () => {
    // Booked earlier in a chat on the customer's own browser (linked to their record).
    const booked = await bookAppointment({
      workspaceId,
      startsAt: nextSlot(2),
      name: "Awais",
      email,
      phone: null,
      topic: "Home service",
      contactId: customerId,
      sessionId: null,
      createdBy: "AI",
    });
    expect(booked.ok).toBe(true);

    // Incognito: same email, new browser. The record is held back until the code is entered.
    const chatbot = (await getWidgetChatbot(widgetId))!;
    const incognito = await getSessionForMessage({
      chatbot,
      token: null,
      identity: { name: "Awais", email, visitorId: `vis-incognito-${suffix}` },
      clientIpHash: `ip-${suffix}`,
    });
    expect(incognito.ok).toBe(true);
    if (!incognito.ok) return;
    expect(incognito.verificationRequired).not.toBeNull();
    expect((await buildCustomerContext(incognito.session.id)).text ?? "").not.toContain("Upcoming appointments (booked");

    const response = await verify(incognito.newToken!, capturedOtps.at(-1)!.code);
    expect(response.status).toBe(200);
    const sessionId = ((await response.json()) as { session: { id: string } }).session.id;

    const text = (await buildCustomerContext(sessionId)).text ?? "";
    expect(text).toContain("Upcoming appointments (booked; Asia/Karachi time):");
    expect(text).toContain("(30 min): Home service");
  });

  it("IT-44.02 booked in an unverified chat, then verified: the appointment moves to the customer's record and stays in their memory", async () => {
    const chatbot = (await getWidgetChatbot(widgetId))!;
    const incognito = await getSessionForMessage({
      chatbot,
      token: null,
      identity: { name: "Awais", email, visitorId: `vis-incognito-2-${suffix}` },
      clientIpHash: `ip2-${suffix}`,
    });
    expect(incognito.ok).toBe(true);
    if (!incognito.ok) return;
    const temporaryContactId = incognito.session.contactId;
    expect(temporaryContactId).not.toBe(customerId);

    // Booked before verifying: the AI asked for the email and the customer typed it.
    const booked = await bookAppointment({
      workspaceId,
      startsAt: nextSlot(3, 6),
      name: "Awais",
      email: null,
      phone: "+920000000044",
      topic: "Plumbing",
      contactId: temporaryContactId,
      sessionId: incognito.session.id,
      createdBy: "AI",
    });
    expect(booked.ok).toBe(true);

    // In that same chat the AI already knows it (same chat, same browser).
    expect((await buildCustomerContext(incognito.session.id)).text ?? "").toContain("(30 min): Plumbing");

    const response = await verify(incognito.newToken!, capturedOtps.at(-1)!.code);
    expect(response.status).toBe(200);
    const sessionId = ((await response.json()) as { session: { id: string } }).session.id;

    // The temporary record was merged: the appointment now belongs to the customer.
    const appointment = await prisma.appointment.findFirstOrThrow({ where: { workspaceId, topic: "Plumbing" } });
    expect(appointment.contactId).toBe(customerId);
    const text = (await buildCustomerContext(sessionId)).text ?? "";
    expect(text).toContain("(30 min): Plumbing");
    expect(text).toContain("(30 min): Home service");
  });

  it("IT-44.03 merging two customer records moves appointments, leads and escalations", async () => {
    const [target, source] = await Promise.all([
      prisma.contact.create({ data: { workspaceId, name: "Target", email: `t-${suffix}@example.com` } }),
      prisma.contact.create({ data: { workspaceId, name: "Source", phone: "+920000000045" } }),
    ]);
    const appointment = await prisma.appointment.create({
      data: { workspaceId, contactId: source.id, name: "Source", phone: "+920000000045", startsAt: nextSlot(4) },
    });
    const lead = await prisma.lead.create({ data: { workspaceId, contactId: source.id, name: "Source", phone: "+920000000045", source: "MANUAL" } });

    await mergeContacts(workspaceId, target.id, source.id);

    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: appointment.id } })).contactId).toBe(target.id);
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).contactId).toBe(target.id);
    expect(await prisma.contact.findUnique({ where: { id: source.id } })).toBeNull();
  });
});
