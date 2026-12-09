import { afterEach, describe, expect, it, vi } from "vitest";

const { prisma } = await import("@/src/lib/prisma");
const { buildContactContext } = await import("@/src/lib/session-memory");
const { toolInstructions } = await import("@/src/lib/agent-engine/run-agent");
const { BUILT_IN_BY_KEY } = await import("@/src/lib/tools/builtin-tools");
type RuntimeTool = import("@/src/lib/tools/registry").RuntimeTool;

function tool(key: string) {
  return { key } as unknown as RuntimeTool;
}

function contactRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "contact_1",
    name: "Test Customer",
    email: "booking-test@example.com",
    phone: null,
    memory: null,
    sessions: [],
    leads: [],
    tickets: [],
    appointments: [],
    ...overrides,
  };
}

describe("UT-98 bookings: the agent books instead of opening a ticket, and every channel knows the appointment", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("UT-98.01 with book_appointment available the agent is told never to open a ticket instead of booking", () => {
    const withBooking = toolInstructions([tool("check_availability"), tool("book_appointment"), tool("create_ticket")], "Asia/Karachi");
    expect(withBooking).toMatch(/call book_appointment/);
    expect(withBooking).toMatch(/Never open a ticket instead of booking/);

    const withoutBooking = toolInstructions([tool("create_ticket")], "Asia/Karachi");
    expect(withoutBooking).not.toMatch(/book_appointment/);
  });

  it("UT-98.02 create_ticket no longer lists bookings as something to open a ticket for", () => {
    const description = BUILT_IN_BY_KEY.get("create_ticket")!.description;
    expect(description).not.toMatch(/a booking/);
    expect(description).toMatch(/book_appointment/);
  });

  it("UT-98.03 upcoming appointments are in the customer's memory, in the workspace time zone", async () => {
    vi.spyOn(prisma.workspaceSetting, "findUnique").mockResolvedValue({ crossChannelMemory: true, timezone: "Asia/Karachi" } as never);
    vi.spyOn(prisma.agentTool, "count").mockResolvedValue(1 as never);
    vi.spyOn(prisma.appointment, "findFirst").mockResolvedValue({ id: "a1" } as never);
    vi.spyOn(prisma.contact, "findFirst").mockResolvedValue(contactRow() as never);
    const findAppointments = vi
      .spyOn(prisma.appointment, "findMany")
      .mockResolvedValue([{ startsAt: new Date("2026-12-10T04:00:00Z"), durationMinutes: 30, topic: "Nurse visit" }] as never);

    const context = await buildContactContext({ workspaceId: "ws_1", contactId: "contact_1", currentChannel: "WHATSAPP" });

    expect(context.text).toContain("Upcoming appointments (booked; Asia/Karachi time):");
    expect(context.text).toContain("Thu 10 Dec, 09:00 (30 min): Nurse visit");
    expect((findAppointments.mock.calls[0][0] as { where: Record<string, unknown> }).where).toMatchObject({ workspaceId: "ws_1", status: "BOOKED" });
  });

  it("UT-98.04 with no appointments, tickets or history there is still no memory block", async () => {
    vi.spyOn(prisma.workspaceSetting, "findUnique").mockResolvedValue({ crossChannelMemory: true, timezone: "Asia/Karachi" } as never);
    vi.spyOn(prisma.agentTool, "count").mockResolvedValue(0 as never);
    vi.spyOn(prisma.appointment, "findFirst").mockResolvedValue(null as never);
    vi.spyOn(prisma.appointment, "findMany").mockResolvedValue([] as never);
    vi.spyOn(prisma.contact, "findFirst").mockResolvedValue(contactRow() as never);

    expect((await buildContactContext({ workspaceId: "ws_1", contactId: "contact_1", currentChannel: "WHATSAPP" })).text).toBeNull();
  });

  it("UT-98.05 when booking is on, a customer with none booked is told so, so a ticket is never taken for an appointment", async () => {
    vi.spyOn(prisma.workspaceSetting, "findUnique").mockResolvedValue({ crossChannelMemory: true, timezone: "Asia/Karachi" } as never);
    vi.spyOn(prisma.agentTool, "count").mockResolvedValue(1 as never);
    vi.spyOn(prisma.appointment, "findFirst").mockResolvedValue(null as never);
    vi.spyOn(prisma.appointment, "findMany").mockResolvedValue([] as never);
    vi.spyOn(prisma.contact, "findFirst").mockResolvedValue(
      contactRow({ tickets: [{ ticketNumber: "NW-13", subject: "Appointment request", status: "OPEN", previewText: "Thursday 09:00" }] }) as never,
    );

    const text = (await buildContactContext({ workspaceId: "ws_1", contactId: "contact_1", currentChannel: "WHATSAPP" })).text ?? "";
    expect(text).toContain("Upcoming appointments: none booked. A ticket is not an appointment.");
    expect(toolInstructions([tool("book_appointment")], "Asia/Karachi")).toMatch(/the topic is optional/);
  });
});
