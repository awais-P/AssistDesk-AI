import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { openEscalation } from "@/src/lib/escalation";
import { prisma } from "@/src/lib/prisma";

type SignedIn = {
  user: {
    id: string;
    role: string;
    workspaceId: string;
    fullName: string;
    customRole: { id: string; name: string; permissions: string[]; deniedPermissions: string[] } | null;
  };
};
const signedIn: { current: SignedIn | null } = { current: null };
const reminderEmails: Array<{ email: string; customerName: string; slotLabel: string }> = [];

vi.mock("@/src/lib/auth", async (original) => ({
  ...(await original<typeof import("@/src/lib/auth")>()),
  getCurrentSession: async () => signedIn.current,
}));

vi.mock("@/src/lib/mailer", async (original) => ({
  ...(await original<typeof import("@/src/lib/mailer")>()),
  sendAppointmentReminderEmail: async (args: { email: string; customerName: string; slotLabel: string }) => {
    reminderEmails.push(args);
    return { status: "SENT", error: null };
  },
}));

const keysRoute = await import("@/app/api/api-keys/route");
const v1Ticket = await import("@/app/api/v1/tickets/[id]/route");
const v1Knowledge = await import("@/app/api/v1/knowledge/route");
const v1KnowledgeById = await import("@/app/api/v1/knowledge/[id]/route");
const v1Webhooks = await import("@/app/api/v1/webhooks/route");
const v1WebhookById = await import("@/app/api/v1/webhooks/[id]/route");
const promptsRoute = await import("@/app/api/prompts/route");
const apptByIdRoute = await import("@/app/api/appointments/[id]/route");
const { sendAppointmentReminders } = await import("@/src/lib/tools/appointments");

const suffix = Date.now().toString(36);
let workspaceId = "";
let adminId = "";
let managerId = "";
let billingSpecialistId = "";
let techSpecialistId = "";
let writeKey = "";
let readOnlyKey = "";

async function signInAs(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    include: { customRole: { select: { id: true, name: true, permissions: true, deniedPermissions: true } } },
  });
  signedIn.current = {
    user: {
      id: user.id,
      role: user.role,
      workspaceId: user.workspaceId,
      fullName: user.fullName,
      customRole: user.customRole,
    },
  };
}

function v1Req(path: string, key: string, method = "GET", body?: unknown) {
  return new Request(`http://localhost/api/v1${path}`, {
    method,
    headers: {
      authorization: `Bearer ${key}`,
      "content-type": "application/json",
      "x-forwarded-for": "198.51.100.30",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe("IT-39 medium batch 2 (v1 writes, expanded custom roles, skill routing, appt reminders)", () => {
  beforeAll(async () => {
    const ws = await prisma.workspace.create({
      data: { name: `MedBatch2 ${suffix}`, slug: `med-b2-${suffix}`, supportEmail: "help@b2.example" },
    });
    workspaceId = ws.id;

    const [admin, manager, billingAgent, techAgent] = await Promise.all([
      prisma.user.create({
        data: {
          workspaceId,
          fullName: "Admin B2",
          username: `adm-b2-${suffix}`,
          email: `adm-b2-${suffix}@example.com`,
          role: "ADMIN",
        },
      }),
      prisma.user.create({
        data: {
          workspaceId,
          fullName: "Manager B2",
          username: `mgr-b2-${suffix}`,
          email: `mgr-b2-${suffix}@example.com`,
          role: "MANAGER",
        },
      }),
      prisma.user.create({
        data: {
          workspaceId,
          fullName: "Billing Specialist",
          username: `bill-b2-${suffix}`,
          email: `bill-b2-${suffix}@example.com`,
          role: "AGENT",
          skills: ["billing", "refunds"],
          lastSeenAt: new Date(),
        },
      }),
      prisma.user.create({
        data: {
          workspaceId,
          fullName: "Tech Specialist",
          username: `tech-b2-${suffix}`,
          email: `tech-b2-${suffix}@example.com`,
          role: "AGENT",
          skills: ["technical"],
          lastSeenAt: new Date(),
        },
      }),
    ]);

    adminId = admin.id;
    managerId = manager.id;
    billingSpecialistId = billingAgent.id;
    techSpecialistId = techAgent.id;

    await signInAs(adminId);
    const fullRes = await keysRoute.POST(
      new Request("http://localhost/api/api-keys", {
        method: "POST",
        body: JSON.stringify({
          name: "Full Automation Key",
          scopes: ["tickets:read", "tickets:write", "knowledge:read", "knowledge:write", "webhooks:read", "webhooks:write"],
        }),
      }),
    );
    writeKey = ((await fullRes.json()) as { secret: string }).secret;

    const readRes = await keysRoute.POST(
      new Request("http://localhost/api/api-keys", {
        method: "POST",
        body: JSON.stringify({ name: "Read Key", scopes: ["tickets:read", "knowledge:read", "webhooks:read"] }),
      }),
    );
    readOnlyKey = ((await readRes.json()) as { secret: string }).secret;
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    if (workspaceId) {
      await prisma.workspace.delete({ where: { id: workspaceId } });
    }
  });

  it("IT-39.01 /api/v1 supports updating/closing tickets, managing knowledge sources, and managing webhooks with scope checks", async () => {
    const ticket = await prisma.ticket.create({
      data: { workspaceId, ticketNumber: 901, subject: "Broken clasp", status: "OPEN", priority: "LOW" },
    });

    // Read-only key is refused on write endpoints.
    expect(
      (
        await v1Ticket.PATCH(v1Req(`/tickets/${ticket.id}`, readOnlyKey, "PATCH", { status: "CLOSED" }), {
          params: Promise.resolve({ id: ticket.id }),
        })
      ).status,
    ).toBe(403);

    const patchedTicket = await v1Ticket.PATCH(
      v1Req(`/tickets/${ticket.id}`, writeKey, "PATCH", {
        status: "CLOSED",
        priority: "HIGH",
        reply: "Resolved via API automation.",
      }),
      { params: Promise.resolve({ id: ticket.id }) },
    );
    expect(patchedTicket.status).toBe(200);
    const ticketData = ((await patchedTicket.json()) as { data: { status: string; priority: string; messages: Array<{ content: string }> } }).data;
    expect(ticketData).toMatchObject({ status: "CLOSED", priority: "HIGH" });
    expect(ticketData.messages.some((m) => m.content === "Resolved via API automation.")).toBe(true);

    // Knowledge CRUD via /api/v1/knowledge
    const kbCreate = await v1Knowledge.POST(
      v1Req("/knowledge", writeKey, "POST", { title: "API Policy", type: "TEXT", content: "Ships worldwide in 3 days." }),
    );
    expect(kbCreate.status).toBe(201);
    const kbId = ((await kbCreate.json()) as { data: { id: string } }).data.id;

    const kbPatch = await v1KnowledgeById.PATCH(
      v1Req(`/knowledge/${kbId}`, writeKey, "PATCH", { title: "Updated Policy", content: "Ships in 2 days." }),
      { params: Promise.resolve({ id: kbId }) },
    );
    expect(kbPatch.status).toBe(200);

    const kbList = await v1Knowledge.GET(v1Req("/knowledge", readOnlyKey));
    expect(kbList.status).toBe(200);
    expect(JSON.stringify(await kbList.json())).toContain("Updated Policy");

    const kbDel = await v1KnowledgeById.DELETE(v1Req(`/knowledge/${kbId}`, writeKey, "DELETE"), {
      params: Promise.resolve({ id: kbId }),
    });
    expect(kbDel.status).toBe(200);

    // Webhooks CRUD via /api/v1/webhooks
    vi.stubEnv("ASSISTDESK_ALLOW_PRIVATE_WEBHOOKS", "true");
    const whCreate = await v1Webhooks.POST(
      v1Req("/webhooks", writeKey, "POST", {
        name: "CRM Push",
        url: "http://127.0.0.1:49999/webhook",
        events: ["lead.created"],
      }),
    );
    expect(whCreate.status).toBe(201);
    const whBody = (await whCreate.json()) as { data: { id: string }; secret: string };
    expect(whBody.secret).toMatch(/^whsec_/);

    const whPatch = await v1WebhookById.PATCH(
      v1Req(`/webhooks/${whBody.data.id}`, writeKey, "PATCH", { is_active: false }),
      { params: Promise.resolve({ id: whBody.data.id }) },
    );
    expect(whPatch.status).toBe(200);
    expect(((await whPatch.json()) as { data: { isActive: boolean } }).data.isActive).toBe(false);

    const whDel = await v1WebhookById.DELETE(v1Req(`/webhooks/${whBody.data.id}`, writeKey, "DELETE"), {
      params: Promise.resolve({ id: whBody.data.id }),
    });
    expect(whDel.status).toBe(200);
  });

  it("IT-39.02 expanded custom role gates govern previously hardcoded routes such as prompts", async () => {
    const grantRole = await prisma.customRole.create({
      data: { workspaceId, name: `Prompt Author ${suffix}`, baseRole: "AGENT", permissions: ["agents.manage"], deniedPermissions: [] },
    });
    await prisma.user.update({ where: { id: billingSpecialistId }, data: { customRoleId: grantRole.id } });
    await signInAs(billingSpecialistId);

    const okRes = await promptsRoute.POST(
      new Request("http://localhost/api/prompts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: `Prompt ${suffix}`, body: "Always be concise." }),
      }),
    );
    expect(okRes.status).toBe(201);

    const denyRole = await prisma.customRole.create({
      data: { workspaceId, name: `Restricted Mgr ${suffix}`, baseRole: "MANAGER", permissions: [], deniedPermissions: ["agents.manage"] },
    });
    await prisma.user.update({ where: { id: managerId }, data: { customRoleId: denyRole.id } });
    await signInAs(managerId);

    const blockedRes = await promptsRoute.POST(
      new Request("http://localhost/api/prompts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: `Blocked ${suffix}`, body: "Should fail." }),
      }),
    );
    expect(blockedRes.status).toBe(403);
  });

  it("IT-39.03 SKILL_BASED routing assigns escalations to matching specialists with fallback", async () => {
    await prisma.workspaceSetting.upsert({
      where: { workspaceId },
      create: { workspaceId, escalationRouting: "SKILL_BASED", escalationRoutingOnlineOnly: false },
      update: { escalationRouting: "SKILL_BASED", escalationRoutingOnlineOnly: false },
    });

    const [billingChat, techChat] = await Promise.all([
      prisma.chatSession.create({ data: { workspaceId, channel: "WEB_WIDGET", customerName: "Biller" } }),
      prisma.chatSession.create({ data: { workspaceId, channel: "WEB_WIDGET", customerName: "Dev" } }),
    ]);

    const billEsc = await openEscalation({
      workspaceId,
      sessionId: billingChat.id,
      trigger: "KEYWORD",
      reason: "Customer was double charged on their subscription invoice.",
    });
    expect(billEsc.escalation.assigneeId).toBe(billingSpecialistId);

    const techEsc = await openEscalation({
      workspaceId,
      sessionId: techChat.id,
      trigger: "KEYWORD",
      reason: "Customer hit a 500 error in the webhook api.",
    });
    expect(techEsc.escalation.assigneeId).toBe(techSpecialistId);
  });

  it("IT-39.04 sendAppointmentReminders sends once per due appointment and GET /api/appointments/[id]?format=ics exports calendar", async () => {
    const now = new Date();
    const soon = new Date(now.getTime() + 30 * 60_000);
    const later = new Date(now.getTime() + 5 * 60 * 60_000);

    await prisma.workspaceSetting.upsert({
      where: { workspaceId },
      create: { workspaceId, appointmentReminderMinutes: 60 },
      update: { appointmentReminderMinutes: 60 },
    });

    const [dueAppt, futureAppt] = await Promise.all([
      prisma.appointment.create({
        data: { workspaceId, name: "Sara Due", email: "sara@example.com", topic: "Billing review", startsAt: soon, durationMinutes: 30, status: "BOOKED", createdBy: "TEAM" },
      }),
      prisma.appointment.create({
        data: { workspaceId, name: "Tariq Later", email: "tariq@example.com", topic: "Demo", startsAt: later, durationMinutes: 30, status: "BOOKED", createdBy: "TEAM" },
      }),
    ]);

    const firstPass = await sendAppointmentReminders({ now });
    expect(firstPass).toBe(1);
    expect(reminderEmails).toHaveLength(1);
    expect(reminderEmails[0].email).toBe("sara@example.com");

    // Second sweep does not duplicate.
    const secondPass = await sendAppointmentReminders({ now });
    expect(secondPass).toBe(0);
    expect(reminderEmails).toHaveLength(1);

    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: dueAppt.id } })).reminderSentAt).not.toBeNull();
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: futureAppt.id } })).reminderSentAt).toBeNull();

    await signInAs(adminId);
    const icsRes = await apptByIdRoute.GET(
      new Request(`http://localhost/api/appointments/${dueAppt.id}?format=ics`),
      { params: Promise.resolve({ id: dueAppt.id }) },
    );
    expect(icsRes.status).toBe(200);
    expect(icsRes.headers.get("Content-Type")).toContain("text/calendar");
    expect(await icsRes.text()).toContain("SUMMARY:MedBatch2");
  });
});
