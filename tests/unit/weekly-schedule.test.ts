import { afterEach, describe, expect, it, vi } from "vitest";

const currentUser: { value: Record<string, unknown> | null } = { value: null };

vi.mock("@/src/lib/auth", async (original) => ({
  ...(await original<typeof import("@/src/lib/auth")>()),
  getCurrentSession: async () => (currentUser.value ? { user: currentUser.value } : null),
}));

const { prisma } = await import("@/src/lib/prisma");
const { PUT } = await import("@/app/api/appointments/settings/route");
const { computeFreeSlots, isBookableSlot, parseAppointmentHours } = await import("@/src/lib/tools/appointments-math");

const timeZone = "Asia/Karachi";
// Thu 3 Dec 2026, 08:00 in Karachi (03:00 UTC).
const now = new Date("2026-12-03T03:00:00Z");

function labels(slots: Array<{ label: string }>) {
  return slots.map((slot) => slot.label);
}

function putRequest(body: unknown) {
  return new Request("http://localhost/api/appointments/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("UT-99 weekly booking schedule with several time ranges a day and closed dates", () => {
  afterEach(() => {
    currentUser.value = null;
    vi.restoreAllMocks();
  });

  it("UT-99.01 each day has its own ranges: a lunch break is skipped and Saturday has shorter hours", () => {
    const hours = parseAppointmentHours({
      schedule: {
        1: [
          { start: "09:00", end: "10:00" },
          { start: "14:00", end: "15:00" },
        ],
        6: [{ start: "10:00", end: "11:00" }],
      },
    });
    const base = { hours, slotMinutes: 30, timeZone, now, daysAhead: 14, booked: [] };

    // Monday 7 Dec: morning and afternoon, nothing over lunch.
    expect(labels(computeFreeSlots({ ...base, date: "2026-12-07" }))).toEqual([
      "Mon 7 Dec, 09:00",
      "Mon 7 Dec, 09:30",
      "Mon 7 Dec, 14:00",
      "Mon 7 Dec, 14:30",
    ]);
    // Saturday 5 Dec: 10:00-11:00 only. Tuesday (not in the schedule) is closed.
    expect(labels(computeFreeSlots({ ...base, date: "2026-12-05" }))).toEqual(["Sat 5 Dec, 10:00", "Sat 5 Dec, 10:30"]);
    expect(computeFreeSlots({ ...base, date: "2026-12-08" })).toEqual([]);

    // Booking checks follow the same ranges: 12:00 Monday (lunch) is refused, 14:30 is fine.
    expect(isBookableSlot({ ...base, startsAt: new Date("2026-12-07T07:00:00Z") }).ok).toBe(false);
    expect(isBookableSlot({ ...base, startsAt: new Date("2026-12-07T09:30:00Z") }).ok).toBe(true);
  });

  it("UT-99.02 no slots on a closed date, and booking one is refused", () => {
    const hours = parseAppointmentHours({ days: [1, 2, 3, 4, 5], start: "09:00", end: "10:00", closedDates: ["2026-12-07"] });
    const base = { hours, slotMinutes: 30, timeZone, now, daysAhead: 14, booked: [] };

    expect(computeFreeSlots({ ...base, date: "2026-12-07" })).toEqual([]);
    expect(labels(computeFreeSlots({ ...base, date: "2026-12-08" }))).toEqual(["Tue 8 Dec, 09:00", "Tue 8 Dec, 09:30"]);
    expect(isBookableSlot({ ...base, startsAt: new Date("2026-12-07T04:00:00Z") })).toEqual({ ok: false, reason: "We are closed on that day." });
  });

  it("UT-99.03 the older single-window settings are read as the same window on each chosen day", () => {
    const hours = parseAppointmentHours({ days: [1, 3], start: "09:00", end: "17:00" });

    expect(hours.schedule).toEqual({ 1: [{ start: "09:00", end: "17:00" }], 3: [{ start: "09:00", end: "17:00" }] });
    expect(hours.days).toEqual([1, 3]);
    expect(hours.closedDates).toEqual([]);
    // Broken or empty JSON falls back to Mon-Fri 09:00-17:00.
    expect(parseAppointmentHours(null).days).toEqual([1, 2, 3, 4, 5]);
    expect(parseAppointmentHours({ schedule: {} }).days).toEqual([1, 2, 3, 4, 5]);
  });

  it("UT-99.04 overlapping or invalid ranges and bad dates are dropped when read", () => {
    const hours = parseAppointmentHours({
      schedule: {
        2: [
          { start: "13:00", end: "17:00" },
          { start: "09:00", end: "14:00" },
          { start: "18:00", end: "17:00" },
          { start: "nope", end: "10:00" },
        ],
      },
      closedDates: ["2026-12-25", "25/12/2026", "2026-13-01", "2026-12-25"],
    });

    expect(hours.schedule[2]).toEqual([{ start: "09:00", end: "14:00" }]);
    expect(hours.closedDates).toEqual(["2026-12-25"]);
  });

  it("UT-99.05 the settings API saves a weekly schedule with closed dates and rejects bad input", async () => {
    currentUser.value = { id: "usr_1", workspaceId: "ws_1", fullName: "Test Admin", role: "ADMIN", customRole: null };
    const upsert = vi.spyOn(prisma.workspaceSetting, "upsert").mockResolvedValue({} as never);
    vi.spyOn(prisma.workspaceSetting, "findUnique").mockResolvedValue(null as never);
    const base = { slotMinutes: 30, daysAhead: 14, reminderMinutes: 60 };

    const ok = await PUT(
      putRequest({
        ...base,
        schedule: { 1: [{ start: "09:00", end: "13:00" }, { start: "14:00", end: "17:00" }], 6: [{ start: "10:00", end: "14:00" }] },
        closedDates: ["2026-12-25"],
      }),
    );
    expect(ok.status).toBe(200);
    const saved = (upsert.mock.calls[0][0] as { update: { appointmentHours: unknown } }).update.appointmentHours;
    expect(saved).toEqual({
      schedule: { 1: [{ start: "09:00", end: "13:00" }, { start: "14:00", end: "17:00" }], 6: [{ start: "10:00", end: "14:00" }] },
      closedDates: ["2026-12-25"],
    });

    const overlapping = await PUT(putRequest({ ...base, schedule: { 1: [{ start: "09:00", end: "13:00" }, { start: "12:00", end: "17:00" }] } }));
    expect(overlapping.status).toBe(400);
    expect((await PUT(putRequest({ ...base, schedule: { 1: [{ start: "09:00", end: "09:15" }] } }))).status).toBe(400);
    expect((await PUT(putRequest({ ...base, schedule: {} }))).status).toBe(400);
    expect((await PUT(putRequest({ ...base, schedule: { 1: [{ start: "09:00", end: "17:00" }] }, closedDates: ["Christmas"] }))).status).toBe(400);

    // The older body shape still works.
    expect((await PUT(putRequest({ ...base, days: [1, 2], start: "09:00", end: "17:00" }))).status).toBe(200);
  });
});
