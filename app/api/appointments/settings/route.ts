import { requirePermission } from "@/src/lib/access";
import { NextResponse } from "next/server";
import type { Prisma } from "@/app/generated/prisma/client";
import { getCurrentSession } from "@/src/lib/auth";
import { prisma } from "@/src/lib/prisma";
import { loadAppointmentSettings } from "@/src/lib/tools/appointments";
import {
  MAX_CLOSED_DATES,
  MAX_WINDOWS_PER_DAY,
  REMINDER_MINUTES_OPTIONS,
  buildAppointmentHours,
  parseClosedDates,
  parseTimeWindows,
  scheduleFromDays,
  type TimeWindow,
} from "@/src/lib/tools/appointments-math";

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const SLOT_OPTIONS = [15, 20, 30, 45, 60, 90, 120];

/** Module 2 FE-1: business hours, slot length and reminder emails for appointments. */
export async function PUT(request: Request) {
  const session = await getCurrentSession();

  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const forbidden = requirePermission(session.user, "integrations.manage");

  if (forbidden) {
    return forbidden;
  }

  const body = ((await request.json().catch(() => ({}))) ?? {}) as {
    slotMinutes?: unknown;
    daysAhead?: unknown;
    days?: unknown;
    start?: unknown;
    end?: unknown;
    reminderMinutes?: unknown;
    schedule?: unknown;
    closedDates?: unknown;
  };
  const slotMinutes = Number(body.slotMinutes);
  const daysAhead = Number(body.daysAhead);
  const days = Array.isArray(body.days) ? [...new Set(body.days.map(Number))].filter((day) => Number.isInteger(day) && day >= 1 && day <= 7).sort() : [];
  const start = typeof body.start === "string" ? body.start : "";
  const end = typeof body.end === "string" ? body.end : "";
  const reminderMinutes =
    body.reminderMinutes === undefined ? undefined : Number(body.reminderMinutes);

  if (
    reminderMinutes !== undefined &&
    (!Number.isInteger(reminderMinutes) ||
      !(REMINDER_MINUTES_OPTIONS as readonly number[]).includes(reminderMinutes))
  ) {
    return NextResponse.json(
      { error: `Reminder time must be one of ${REMINDER_MINUTES_OPTIONS.join(", ")} minutes.` },
      { status: 400 },
    );
  }

  if (!SLOT_OPTIONS.includes(slotMinutes)) {
    return NextResponse.json({ error: `Slot length must be one of ${SLOT_OPTIONS.join(", ")} minutes.` }, { status: 400 });
  }

  if (!Number.isInteger(daysAhead) || daysAhead < 1 || daysAhead > 60) {
    return NextResponse.json({ error: "Customers can book from 1 to 60 days ahead." }, { status: 400 });
  }

  // Weekly schedule (each day its own windows) or the older single window for chosen days.
  let schedule: Partial<Record<number, TimeWindow[]>>;

  if (body.schedule !== undefined) {
    const raw = body.schedule && typeof body.schedule === "object" ? (body.schedule as Record<string, unknown>) : {};
    schedule = {};

    for (let day = 1; day <= 7; day += 1) {
      const given = Array.isArray(raw[day]) ? (raw[day] as unknown[]) : [];

      if (given.length > MAX_WINDOWS_PER_DAY) {
        return NextResponse.json({ error: `Up to ${MAX_WINDOWS_PER_DAY} time ranges a day.` }, { status: 400 });
      }

      const windows = parseTimeWindows(given);

      if (windows.length !== given.length) {
        return NextResponse.json(
          { error: "Each time range needs a start and a later end, and ranges on the same day must not overlap." },
          { status: 400 },
        );
      }

      if (windows.some((window) => minutesBetween(window.start, window.end) < slotMinutes)) {
        return NextResponse.json({ error: "A time range is shorter than one slot." }, { status: 400 });
      }

      if (windows.length) schedule[day] = windows;
    }
  } else {
    if (days.length === 0) {
      return NextResponse.json({ error: "Choose at least one working day." }, { status: 400 });
    }

    if (!TIME.test(start) || !TIME.test(end) || end <= start) {
      return NextResponse.json({ error: "Opening hours need a start and a later end time, like 09:00 to 17:00." }, { status: 400 });
    }

    if (minutesBetween(start, end) < slotMinutes) {
      return NextResponse.json({ error: "The opening hours are shorter than one slot." }, { status: 400 });
    }

    schedule = scheduleFromDays(days, start, end);
  }

  if (Object.keys(schedule).length === 0) {
    return NextResponse.json({ error: "Open at least one day." }, { status: 400 });
  }

  const givenClosed = Array.isArray(body.closedDates) ? body.closedDates : [];
  const closedDates = parseClosedDates(givenClosed);

  if (givenClosed.length > MAX_CLOSED_DATES || closedDates.length !== new Set(givenClosed).size) {
    return NextResponse.json({ error: `Closed dates must be real dates (YYYY-MM-DD), up to ${MAX_CLOSED_DATES}.` }, { status: 400 });
  }

  const built = buildAppointmentHours(schedule, closedDates);
  const hours = { schedule: built.schedule, closedDates: built.closedDates } as unknown as Prisma.InputJsonValue;
  await prisma.workspaceSetting.upsert({
    where: { workspaceId: session.user.workspaceId },
    update: {
      appointmentSlotMinutes: slotMinutes,
      appointmentDaysAhead: daysAhead,
      appointmentHours: hours,
      ...(reminderMinutes !== undefined ? { appointmentReminderMinutes: reminderMinutes } : {}),
    },
    create: {
      workspaceId: session.user.workspaceId,
      appointmentSlotMinutes: slotMinutes,
      appointmentDaysAhead: daysAhead,
      appointmentHours: hours,
      ...(reminderMinutes !== undefined ? { appointmentReminderMinutes: reminderMinutes } : {}),
    },
  });

  return NextResponse.json({ settings: await loadAppointmentSettings(session.user.workspaceId) });
}

function minutesBetween(start: string, end: string) {
  const [startHours, startMinutes] = start.split(":").map(Number);
  const [endHours, endMinutes] = end.split(":").map(Number);
  return endHours * 60 + endMinutes - (startHours * 60 + startMinutes);
}
