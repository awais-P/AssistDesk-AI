import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/src/lib/prisma";

type SignedIn = { user: { id: string; role: string; workspaceId: string; fullName: string; email: string; customRole: null } };
const signedIn: { current: SignedIn | null } = { current: null };

vi.mock("@/src/lib/auth", async (original) => ({
  ...(await original<typeof import("@/src/lib/auth")>()),
  getCurrentSession: async () => signedIn.current,
}));

const billing = await import("@/src/lib/billing");
const { purgeExpiredAuditLogs, recordAudit, SYSTEM_ACTOR } = await import("@/src/lib/audit");
const { PATCH: patchSettings } = await import("@/app/api/settings/route");

const suffix = Date.now().toString(36);
let wsMonthly = "";
let wsYearly = "";
let wsRetention = "";
let wsKeepForever = "";
let adminId = "";

describe("IT-37 billing-period usage and audit-log retention against PostgreSQL", () => {
  beforeAll(async () => {
    const [mWs, yWs, rWs, kWs] = await Promise.all([
      prisma.workspace.create({ data: { name: `M3 Monthly ${suffix}`, slug: `m3-month-${suffix}` } }),
      prisma.workspace.create({ data: { name: `M3 Yearly ${suffix}`, slug: `m3-year-${suffix}` } }),
      prisma.workspace.create({ data: { name: `M11 Retention ${suffix}`, slug: `m11-ret-${suffix}` } }),
      prisma.workspace.create({ data: { name: `M11 Forever ${suffix}`, slug: `m11-keep-${suffix}` } }),
    ]);
    wsMonthly = mWs.id;
    wsYearly = yWs.id;
    wsRetention = rWs.id;
    wsKeepForever = kWs.id;

    const admin = await prisma.user.create({
      data: {
        workspaceId: wsRetention,
        fullName: "Retention Admin",
        username: `ret-admin-${suffix}`,
        email: `ret-admin-${suffix}@example.com`,
        role: "ADMIN",
        isEmailVerified: true,
        emailVerified: new Date(),
      },
    });
    adminId = admin.id;
  });

  afterAll(async () => {
    await prisma.workspace.deleteMany({
      where: { id: { in: [wsMonthly, wsYearly, wsRetention, wsKeepForever] } },
    });
    await prisma.$disconnect();
  });

  it("IT-37.01 loadUsage counts AI replies from subscription currentPeriodStart rather than UTC calendar month 1st", async () => {
    const now = new Date();
    const twoDaysAgo = new Date(now.getTime() - 2 * 86_400_000);
    const fiveDaysAgo = new Date(now.getTime() - 5 * 86_400_000);
    const periodEnd = new Date(now.getTime() + 28 * 86_400_000);

    await prisma.subscription.create({
      data: {
        workspaceId: wsMonthly,
        plan: "STARTER",
        interval: "MONTH",
        status: "ACTIVE",
        provider: "TEST",
        currentPeriodStart: twoDaysAgo,
        currentPeriodEnd: periodEnd,
      },
    });

    await prisma.aiInteraction.createMany({
      data: [
        { workspaceId: wsMonthly, channel: "WEB_WIDGET", question: "before renewal", latencyMs: 100, createdAt: fiveDaysAgo },
        { workspaceId: wsMonthly, channel: "WEB_WIDGET", question: "inside current period", latencyMs: 100, createdAt: now },
      ],
    });

    const usage = await billing.loadUsage(wsMonthly);
    expect(usage.aiReplies).toBe(1);

    const anchor35DaysAgo = new Date(now.getTime() - 35 * 86_400_000);
    const yearEnd = new Date(now.getTime() + 330 * 86_400_000);
    await prisma.subscription.create({
      data: {
        workspaceId: wsYearly,
        plan: "GROWTH",
        interval: "YEAR",
        status: "ACTIVE",
        provider: "TEST",
        currentPeriodStart: anchor35DaysAgo,
        currentPeriodEnd: yearEnd,
      },
    });
    await prisma.aiInteraction.createMany({
      data: [
        { workspaceId: wsYearly, channel: "WEB_WIDGET", question: "last monthly cycle", latencyMs: 100, createdAt: new Date(now.getTime() - 20 * 86_400_000) },
        { workspaceId: wsYearly, channel: "WEB_WIDGET", question: "this monthly cycle", latencyMs: 100, createdAt: now },
      ],
    });
    const yearlyUsage = await billing.loadUsage(wsYearly);
    expect(yearlyUsage.aiReplies).toBe(1);
  });

  it("IT-37.02 PATCH /api/settings saves auditRetentionDays and purgeExpiredAuditLogs deletes only old logs", async () => {
    signedIn.current = {
      user: { id: adminId, role: "ADMIN", workspaceId: wsRetention, fullName: "Retention Admin", email: `ret-admin-${suffix}@example.com`, customRole: null },
    };

    const res = await patchSettings(
      new Request("http://localhost/api/settings", {
        method: "PATCH",
        body: JSON.stringify({
          workspaceName: `M11 Retention ${suffix}`,
          supportEmail: "support@example.com",
          auditRetentionDays: 30,
        }),
      }),
    );
    expect(res.status).toBe(200);
    const saved = await prisma.workspaceSetting.findUniqueOrThrow({ where: { workspaceId: wsRetention } });
    expect(saved.auditRetentionDays).toBe(30);

    await prisma.workspaceSetting.create({ data: { workspaceId: wsKeepForever, auditRetentionDays: null } });

    const oldDate = new Date(Date.now() - 45 * 86_400_000);
    await prisma.auditLog.create({
      data: {
        workspaceId: wsRetention,
        actorType: "SYSTEM",
        actorName: "AssistDesk",
        action: "legacy.event",
        category: "settings",
        summary: "Expired log",
        createdAt: oldDate,
      },
    });
    await prisma.auditLog.create({
      data: {
        workspaceId: wsKeepForever,
        actorType: "SYSTEM",
        actorName: "AssistDesk",
        action: "legacy.event",
        category: "settings",
        summary: "Retained forever log",
        createdAt: oldDate,
      },
    });
    await recordAudit({
      workspaceId: wsRetention,
      actor: SYSTEM_ACTOR,
      action: "recent.event",
      category: "settings",
      summary: "Recent log",
    });

    await purgeExpiredAuditLogs();

    const retentionLogs = await prisma.auditLog.findMany({ where: { workspaceId: wsRetention }, select: { action: true } });
    expect(retentionLogs.some((item) => item.action === "legacy.event")).toBe(false);
    expect(retentionLogs.some((item) => item.action === "recent.event")).toBe(true);

    const foreverLogs = await prisma.auditLog.findMany({ where: { workspaceId: wsKeepForever }, select: { action: true } });
    expect(foreverLogs.some((item) => item.action === "legacy.event")).toBe(true);
  });
});
