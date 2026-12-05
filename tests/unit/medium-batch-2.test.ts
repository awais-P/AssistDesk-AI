import { describe, expect, it } from "vitest";
import { API_SCOPE_KEYS } from "@/src/lib/api-keys-public";
import { inferEscalationSkills, normalizeSkills, parseSkillRules } from "@/src/lib/escalation-routing";
import { ADMIN_ONLY_PERMISSIONS, PERMISSION_KEYS, can, validateCustomRole } from "@/src/lib/permissions";
import { OPENAPI_SPEC } from "@/src/lib/public-api-spec";
import { buildAppointmentIcs, clampReminderMinutes } from "@/src/lib/tools/appointments-math";

describe("UT-79 medium batch 2 (M9 skills, M2 .ics/reminders, M11 permissions & v1 spec)", () => {
  it("UT-79.01 skill normalization, rule parsing and escalation skill inference", () => {
    expect(normalizeSkills([" Billing ", "Refunds!", "billing", "x"])).toEqual(["billing", "refunds"]);

    const parsed = parseSkillRules([
      { skill: "VIP Desk", keywords: ["Enterprise", "SLA", "enterprise"] },
    ]);
    expect(parsed).toEqual([{ skill: "vip-desk", keywords: ["enterprise", "sla"] }]);

    expect(
      inferEscalationSkills({
        reason: "Customer reports an invoice double charge on subscription billing",
        trigger: "KEYWORD",
      }),
    ).toContain("billing");

    expect(
      inferEscalationSkills({
        reason: "Enterprise customer asking about SLA contract",
        rules: parsed,
      }),
    ).toEqual(["vip-desk"]);
  });

  it("UT-79.02 buildAppointmentIcs creates valid iCalendar events and clampReminderMinutes clamps bounds", () => {
    expect(clampReminderMinutes(0)).toBe(0);
    expect(clampReminderMinutes(30)).toBe(30);
    expect(clampReminderMinutes(-5)).toBe(60);
    expect(clampReminderMinutes(5000)).toBe(60);

    const ics = buildAppointmentIcs({
      id: "appt_123",
      workspaceName: "Acme Desk",
      name: "Ayesha Khan",
      email: "ayesha@example.com",
      topic: "Onboarding, Setup; Demo",
      startsAt: new Date("2026-12-05T14:00:00.000Z"),
      durationMinutes: 45,
      supportEmail: "support@acme.example",
    });

    expect(ics).toContain("BEGIN:VCALENDAR");
    expect(ics).toContain("UID:appt_123@assistdesk.ai");
    expect(ics).toContain("DTSTART:20261205T140000Z");
    expect(ics).toContain("DTEND:20261205T144500Z");
    expect(ics).toContain("SUMMARY:Acme Desk: Onboarding\\, Setup\\; Demo");
    expect(ics).toContain("ORGANIZER;CN=\"Acme Desk\":MAILTO:support@acme.example");
    expect(ics).toContain("END:VCALENDAR");
  });

  it("UT-79.03 expanded custom-role permissions allow granular module delegation while guarding admin-only keys", () => {
    for (const key of [
      "agents.manage",
      "chatbots.manage",
      "contacts.manage",
      "analytics.view",
      "integrations.manage",
      "team.manage",
      "settings.manage",
      "tickets.delete",
    ] as const) {
      expect(PERMISSION_KEYS).toContain(key);
    }

    const customAgent = {
      role: "AGENT",
      customRole: { permissions: ["agents.manage", "chatbots.manage"], deniedPermissions: [] },
    };
    expect(can(customAgent, "agents.manage")).toBe(true);
    expect(can(customAgent, "chatbots.manage")).toBe(true);
    expect(can(customAgent, "team.manage")).toBe(false);

    expect(ADMIN_ONLY_PERMISSIONS).toContain("team.manage");
    expect(ADMIN_ONLY_PERMISSIONS).toContain("settings.manage");
    expect(
      validateCustomRole({ baseRole: "MANAGER", permissions: ["team.manage"], deniedPermissions: [] }),
    ).toMatch(/admins/i);
    expect(
      validateCustomRole({ baseRole: "AGENT", permissions: ["agents.manage"], deniedPermissions: [] }),
    ).toBeNull();
  });

  it("UT-79.04 OpenAPI spec and API scopes include write/management endpoints", () => {
    expect(API_SCOPE_KEYS).toContain("knowledge:read");
    expect(API_SCOPE_KEYS).toContain("knowledge:write");
    expect(API_SCOPE_KEYS).toContain("webhooks:read");
    expect(API_SCOPE_KEYS).toContain("webhooks:write");

    expect(OPENAPI_SPEC.paths["/tickets/{id}"]).toHaveProperty("patch");
    expect(OPENAPI_SPEC.paths).toHaveProperty(["/knowledge"]);
    expect(OPENAPI_SPEC.paths).toHaveProperty(["/knowledge/{id}"]);
    expect(OPENAPI_SPEC.paths).toHaveProperty(["/webhooks"]);
    expect(OPENAPI_SPEC.paths).toHaveProperty(["/webhooks/{id}"]);
  });
});
