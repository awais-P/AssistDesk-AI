import { afterEach, describe, expect, it, vi } from "vitest";

const currentUser: { value: Record<string, unknown> | null } = { value: null };

vi.mock("@/src/lib/auth", async (original) => ({
  ...(await original<typeof import("@/src/lib/auth")>()),
  getCurrentSession: async () => (currentUser.value ? { user: currentUser.value } : null),
}));

vi.mock("@/src/lib/billing", async (original) => ({
  ...(await original<typeof import("@/src/lib/billing")>()),
  planIncludes: async () => planAllowsActions.value,
}));

const planAllowsActions = { value: true };

const { prisma } = await import("@/src/lib/prisma");
const { buildContactContext } = await import("@/src/lib/session-memory");
const { actionHonestyPrompt } = await import("@/src/lib/conversation-runtime");
const { GET } = await import("@/app/api/appointments/route");

function contactRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "contact_1",
    name: "Test Customer",
    email: "booking-test@example.com",
    phone: "+920000000000",
    memory: null,
    sessions: [],
    leads: [],
    tickets: [],
    ...overrides,
  };
}

function agent(name: string, toolsEnabled: boolean, keys: string[]) {
  return { name, toolsEnabled, toolBindings: keys.map((key) => ({ tool: { key, isEnabled: true } })) };
}

async function listStatus() {
  vi.spyOn(prisma.appointment, "count").mockResolvedValue(0 as never);
  vi.spyOn(prisma.appointment, "findMany").mockResolvedValue([] as never);
  vi.spyOn(prisma.appointment, "findFirst").mockResolvedValue(null as never);
  vi.spyOn(prisma.workspaceSetting, "findUnique").mockResolvedValue(null as never);
  const response = await GET(new Request("http://localhost/api/appointments?view=upcoming"));
  expect(response.status).toBe(200);
  return ((await response.json()) as { aiBooking: { planAllowsActions: boolean; agentsThatBook: string[]; agentsMissingAvailability: string[] } }).aiBooking;
}

describe("UT-100 the AI never claims a booking that was not made, and finds the customer's real appointments", () => {
  afterEach(() => {
    currentUser.value = null;
    planAllowsActions.value = true;
    vi.restoreAllMocks();
  });

  it("UT-100.01 every reply is told not to claim actions that did not happen; without the booking action it is told it cannot book", () => {
    const withoutBooking = actionHonestyPrompt(["create_ticket"]);
    expect(withoutBooking).toMatch(/Only say that something was booked/);
    expect(withoutBooking).toMatch(/You cannot book appointments in this chat/);
    expect(withoutBooking).toMatch(/open a ticket for it/);

    const noTools = actionHonestyPrompt([]);
    expect(noTools).toMatch(/You cannot book appointments/);
    expect(noTools).not.toMatch(/open a ticket/);

    const withBooking = actionHonestyPrompt(["check_availability", "book_appointment"]);
    expect(withBooking).toMatch(/Only say that something was booked/);
    expect(withBooking).not.toMatch(/You cannot book/);
  });

  it("UT-100.02 the memory finds appointments by contact, email, phone or this chat (a team booking before contacts are merged)", async () => {
    vi.spyOn(prisma.workspaceSetting, "findUnique").mockResolvedValue({ crossChannelMemory: true, timezone: "Asia/Karachi" } as never);
    vi.spyOn(prisma.agentTool, "count").mockResolvedValue(0 as never);
    vi.spyOn(prisma.appointment, "findFirst").mockResolvedValue({ id: "a1" } as never);
    vi.spyOn(prisma.contact, "findFirst").mockResolvedValue(contactRow() as never);
    const findMany = vi
      .spyOn(prisma.appointment, "findMany")
      .mockResolvedValue([{ startsAt: new Date("2026-12-09T06:00:00Z"), durationMinutes: 30, topic: null }] as never);

    const text = (await buildContactContext({ workspaceId: "ws_1", contactId: "contact_1", currentChannel: "WEB_WIDGET", excludeSessionId: "session_1" })).text ?? "";

    expect(text).toContain("Wed 9 Dec, 11:00 (30 min)");
    const where = (findMany.mock.calls[0][0] as { where: { OR: unknown[] } }).where;
    expect(where.OR).toEqual([
      { contactId: "contact_1" },
      { email: { equals: "booking-test@example.com", mode: "insensitive" } },
      { phone: "+920000000000" },
      { sessionId: "session_1" },
    ]);
  });

  it("UT-100.03 a workspace whose team books (no AI booking) still tells the AI when a customer has none", async () => {
    vi.spyOn(prisma.workspaceSetting, "findUnique").mockResolvedValue({ crossChannelMemory: true, timezone: "Asia/Karachi" } as never);
    vi.spyOn(prisma.agentTool, "count").mockResolvedValue(0 as never);
    vi.spyOn(prisma.appointment, "findFirst").mockResolvedValue({ id: "someone-elses" } as never);
    vi.spyOn(prisma.appointment, "findMany").mockResolvedValue([] as never);
    vi.spyOn(prisma.contact, "findFirst").mockResolvedValue(
      contactRow({ tickets: [{ ticketNumber: "NW-13", subject: "Appointment request", status: "OPEN", previewText: null }] }) as never,
    );

    const text = (await buildContactContext({ workspaceId: "ws_1", contactId: "contact_1", currentChannel: "WHATSAPP" })).text ?? "";
    expect(text).toContain("Upcoming appointments: none booked.");
  });

  it("UT-100.04 the Appointments page says why the AI cannot book: plan, no agent, or missing availability", async () => {
    currentUser.value = { id: "usr_1", workspaceId: "ws_1", fullName: "Test Admin", role: "ADMIN", customRole: null };
    const agents = vi.spyOn(prisma.aIAgent, "findMany");

    agents.mockResolvedValue([agent("HomeCare Assistant", true, ["create_ticket"])] as never);
    expect(await listStatus()).toEqual({ planAllowsActions: true, agentsThatBook: [], agentsMissingAvailability: [] });

    agents.mockResolvedValue([agent("HomeCare Assistant", true, ["book_appointment"]), agent("Off agent", false, ["book_appointment"])] as never);
    expect(await listStatus()).toEqual({
      planAllowsActions: true,
      agentsThatBook: ["HomeCare Assistant"],
      agentsMissingAvailability: ["HomeCare Assistant"],
    });

    planAllowsActions.value = false;
    expect((await listStatus()).planAllowsActions).toBe(false);
  });
});
