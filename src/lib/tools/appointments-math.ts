/**
 * Module 2 FE-1 appointment booking: business hours, free slots and slot checks in the
 * workspace time zone. Pure functions, unit-tested.
 */

/** One opening window in a day, local time ("09:00"–"13:00"). */
export type TimeWindow = { start: string; end: string };

/**
 * Weekly schedule (9 Dec): each ISO weekday (1 = Monday … 7 = Sunday) has its own opening
 * windows, e.g. Mon 09:00–13:00 and 14:00–17:00, Sat 10:00–14:00, Sun closed; plus closed
 * dates (holidays, YYYY-MM-DD in the workspace time zone). Stored as JSON in
 * WorkspaceSetting.appointmentHours; the older { days, start, end } shape is still read.
 * `days`, `start` and `end` are derived (open days, earliest opening, latest closing).
 */
export type AppointmentHours = {
  schedule: Partial<Record<number, TimeWindow[]>>;
  closedDates: string[];
  days: number[];
  start: string;
  end: string;
};

export const MAX_WINDOWS_PER_DAY = 4;
export const MAX_CLOSED_DATES = 100;
export const MIN_LEAD_MINUTES = 60;

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE_KEY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function minutesOf(time: string) {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

/** Valid windows of one day, sorted; a window overlapping an earlier one is dropped. */
export function parseTimeWindows(raw: unknown): TimeWindow[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  const windows = raw
    .map((item) => (item && typeof item === "object" ? (item as Record<string, unknown>) : {}))
    .filter((item) => typeof item.start === "string" && typeof item.end === "string" && TIME.test(item.start) && TIME.test(item.end))
    .map((item) => ({ start: item.start as string, end: item.end as string }))
    .filter((window) => minutesOf(window.end) > minutesOf(window.start))
    .sort((left, right) => minutesOf(left.start) - minutesOf(right.start));
  const kept: TimeWindow[] = [];

  for (const window of windows) {
    const previous = kept.at(-1);
    if (!previous || minutesOf(window.start) >= minutesOf(previous.end)) {
      kept.push(window);
    }
  }

  return kept.slice(0, MAX_WINDOWS_PER_DAY);
}

export function parseClosedDates(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }

  return [...new Set(raw.filter((value): value is string => typeof value === "string" && DATE_KEY.test(value)))]
    .sort()
    .slice(0, MAX_CLOSED_DATES);
}

/** Builds the full hours object (with the derived fields) from a schedule. */
export function buildAppointmentHours(schedule: Partial<Record<number, TimeWindow[]>>, closedDates: string[] = []): AppointmentHours {
  const clean: Partial<Record<number, TimeWindow[]>> = {};

  for (let day = 1; day <= 7; day += 1) {
    const windows = parseTimeWindows(schedule[day]);
    if (windows.length) clean[day] = windows;
  }

  const days = Object.keys(clean).map(Number).sort((left, right) => left - right);
  const all = days.flatMap((day) => clean[day] ?? []);
  const start = all.reduce((earliest, window) => (minutesOf(window.start) < minutesOf(earliest) ? window.start : earliest), all[0]?.start ?? "09:00");
  const end = all.reduce((latest, window) => (minutesOf(window.end) > minutesOf(latest) ? window.end : latest), all[0]?.end ?? "17:00");

  return { schedule: clean, closedDates: parseClosedDates(closedDates), days, start, end };
}

/** The same window on each of these days (the older settings shape). */
export function scheduleFromDays(days: number[], start: string, end: string) {
  return Object.fromEntries(days.map((day) => [day, [{ start, end }]])) as Partial<Record<number, TimeWindow[]>>;
}

export const DEFAULT_APPOINTMENT_HOURS: AppointmentHours = buildAppointmentHours(scheduleFromDays([1, 2, 3, 4, 5], "09:00", "17:00"));

export function parseAppointmentHours(raw: unknown): AppointmentHours {
  const value = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  let hours: AppointmentHours;

  if (value.schedule && typeof value.schedule === "object") {
    hours = buildAppointmentHours(value.schedule as Partial<Record<number, TimeWindow[]>>, parseClosedDates(value.closedDates));
  } else {
    const days = Array.isArray(value.days)
      ? [...new Set(value.days.map(Number).filter((day) => Number.isInteger(day) && day >= 1 && day <= 7))]
      : DEFAULT_APPOINTMENT_HOURS.days;
    const start = typeof value.start === "string" && TIME.test(value.start) ? value.start : "09:00";
    const end = typeof value.end === "string" && TIME.test(value.end) ? value.end : "17:00";
    hours = minutesOf(end) > minutesOf(start) ? buildAppointmentHours(scheduleFromDays(days, start, end), parseClosedDates(value.closedDates)) : DEFAULT_APPOINTMENT_HOURS;
  }

  return hours.days.length ? hours : { ...DEFAULT_APPOINTMENT_HOURS, closedDates: hours.closedDates };
}

export function clampSlotMinutes(value: unknown) {
  const minutes = Number(value);
  return [15, 20, 30, 45, 60, 90, 120].includes(minutes) ? minutes : 30;
}

export const REMINDER_MINUTES_OPTIONS = [0, 15, 30, 60, 120, 1440] as const;

export function clampReminderMinutes(value: unknown) {
  const minutes = Number(value);
  return Number.isInteger(minutes) && minutes >= 0 && minutes <= 1440 ? minutes : 60;
}

function formatIcsDate(date: Date) {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

function escapeIcsText(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

/** Generates a standard RFC 5545 `.ics` calendar event for Google/Outlook/Apple Calendar. */
export function buildAppointmentIcs({
  id,
  workspaceName,
  name,
  email,
  topic,
  startsAt,
  durationMinutes,
  supportEmail,
}: {
  id: string;
  workspaceName: string;
  name: string;
  email?: string | null;
  topic?: string | null;
  startsAt: Date;
  durationMinutes: number;
  supportEmail?: string | null;
}) {
  const endsAt = new Date(startsAt.getTime() + durationMinutes * 60_000);
  const summary = topic ? `${workspaceName}: ${topic}` : `Appointment with ${workspaceName}`;
  const description = `Booked for ${name}${email ? ` (${email})` : ""}${topic ? ` — ${topic}` : ""}`;
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//AssistDesk AI//Appointments//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${id}@assistdesk.ai`,
    `DTSTAMP:${formatIcsDate(new Date())}`,
    `DTSTART:${formatIcsDate(startsAt)}`,
    `DTEND:${formatIcsDate(endsAt)}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `DESCRIPTION:${escapeIcsText(description)}`,
    ...(supportEmail ? [`ORGANIZER;CN="${escapeIcsText(workspaceName)}":MAILTO:${supportEmail}`] : []),
    "STATUS:CONFIRMED",
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return `${lines.join("\r\n")}\r\n`;
}

/** Calendar parts of an instant in a time zone. */
function localParts(date: Date, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      weekday: "short",
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );

  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    isoWeekday: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(parts.weekday) + 1,
  };
}

/** The UTC instant of a wall-clock time in a time zone (handles DST by re-checking). */
export function zonedTimeToUtc(year: number, month: number, day: number, hour: number, minute: number, timeZone: string) {
  const target = Date.UTC(year, month - 1, day, hour, minute);
  let guess = target;

  for (let index = 0; index < 3; index += 1) {
    const parts = localParts(new Date(guess), timeZone);
    const shown = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
    const diff = target - shown;

    if (diff === 0) {
      break;
    }

    guess += diff;
  }

  return new Date(guess);
}

export function formatSlot(date: Date, timeZone: string) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

export type BookedSlot = { startsAt: Date; durationMinutes: number };

/** "2026-12-25" for a local calendar date. */
function dateKey(year: number, month: number, day: number) {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function overlaps(start: number, minutes: number, booked: BookedSlot[]) {
  const end = start + minutes * 60_000;
  return booked.some((item) => {
    const bookedStart = item.startsAt.getTime();
    const bookedEnd = bookedStart + item.durationMinutes * 60_000;
    return start < bookedEnd && end > bookedStart;
  });
}

/**
 * Free slots from `now`, in business hours, not overlapping existing bookings, at
 * least MIN_LEAD_MINUTES ahead. `date` (YYYY-MM-DD, workspace time zone) limits the
 * search to that day.
 */
export function computeFreeSlots({
  hours,
  slotMinutes,
  timeZone,
  now,
  daysAhead,
  booked,
  date = null,
  limit = 8,
}: {
  hours: AppointmentHours;
  slotMinutes: number;
  timeZone: string;
  now: Date;
  daysAhead: number;
  booked: BookedSlot[];
  date?: string | null;
  limit?: number;
}) {
  const slots: Array<{ startsAt: string; label: string }> = [];
  const earliest = now.getTime() + MIN_LEAD_MINUTES * 60_000;
  const today = localParts(now, timeZone);
  const closed = new Set(hours.closedDates);
  const requested = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.split("-").map(Number) : null;

  for (let offset = 0; offset <= Math.min(60, daysAhead) && slots.length < limit; offset += 1) {
    // Noon UTC of the local date avoids DST edges when stepping days.
    const dayInstant = new Date(Date.UTC(today.year, today.month - 1, today.day + offset, 12));
    const dayYear = dayInstant.getUTCFullYear();
    const dayMonth = dayInstant.getUTCMonth() + 1;
    const dayDate = dayInstant.getUTCDate();

    if (requested && (requested[0] !== dayYear || requested[1] !== dayMonth || requested[2] !== dayDate)) {
      continue;
    }

    const weekday = ((dayInstant.getUTCDay() + 6) % 7) + 1;

    if (closed.has(dateKey(dayYear, dayMonth, dayDate))) {
      continue;
    }

    for (const window of hours.schedule[weekday] ?? []) {
      const endMinutes = minutesOf(window.end);

      for (let minute = minutesOf(window.start); minute + slotMinutes <= endMinutes && slots.length < limit; minute += slotMinutes) {
        const start = zonedTimeToUtc(dayYear, dayMonth, dayDate, Math.floor(minute / 60), minute % 60, timeZone);

        if (start.getTime() < earliest || overlaps(start.getTime(), slotMinutes, booked)) {
          continue;
        }

        slots.push({ startsAt: start.toISOString(), label: formatSlot(start, timeZone) });
      }
    }
  }

  return slots;
}

/** Whether `startsAt` is a bookable slot right now (business hours, alignment, free). */
export function isBookableSlot({
  startsAt,
  hours,
  slotMinutes,
  timeZone,
  now,
  daysAhead,
  booked,
}: {
  startsAt: Date;
  hours: AppointmentHours;
  slotMinutes: number;
  timeZone: string;
  now: Date;
  daysAhead: number;
  booked: BookedSlot[];
}) {
  if (Number.isNaN(startsAt.getTime())) {
    return { ok: false as const, reason: "That is not a valid date and time." };
  }

  if (startsAt.getTime() < now.getTime() + MIN_LEAD_MINUTES * 60_000) {
    return { ok: false as const, reason: `Appointments must be at least ${MIN_LEAD_MINUTES} minutes from now.` };
  }

  if (startsAt.getTime() > now.getTime() + daysAhead * 24 * 60 * 60_000) {
    return { ok: false as const, reason: `Appointments can be booked up to ${daysAhead} days ahead.` };
  }

  const parts = localParts(startsAt, timeZone);
  const minute = parts.hour * 60 + parts.minute;

  if (hours.closedDates.includes(dateKey(parts.year, parts.month, parts.day))) {
    return { ok: false as const, reason: "We are closed on that day." };
  }

  const window = (hours.schedule[parts.isoWeekday] ?? []).find(
    (item) => minute >= minutesOf(item.start) && minute + slotMinutes <= minutesOf(item.end),
  );

  if (!window) {
    return { ok: false as const, reason: "That time is outside business hours." };
  }

  if ((minute - minutesOf(window.start)) % slotMinutes !== 0) {
    return { ok: false as const, reason: "Please choose one of the offered slots." };
  }

  if (overlaps(startsAt.getTime(), slotMinutes, booked)) {
    return { ok: false as const, reason: "That slot was just taken." };
  }

  return { ok: true as const };
}
