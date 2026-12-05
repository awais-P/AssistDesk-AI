import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as auth from "@/src/lib/auth";
import * as audit from "@/src/lib/audit";
import * as connectors from "@/src/lib/connectors";
import { usagePeriodStart } from "@/src/lib/billing";
import { prisma } from "@/src/lib/prisma";
import * as uploads from "@/src/lib/uploads";
import { POST as uploadAvatar, DELETE as deleteAvatar } from "@/app/api/profile/avatar/route";
import { PATCH as patchSettings } from "@/app/api/settings/route";

describe("UT-77 small backlog items (M3, M7, M11, OPS)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("UT-77.01 usagePeriodStart uses billing period start for monthly and yearly plans, and falls back to UTC month start", () => {
    const now = new Date("2026-12-03T10:00:00Z");

    expect(usagePeriodStart(null, now).toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(
      usagePeriodStart(
        {
          plan: "GROWTH",
          interval: "MONTH",
          status: "TRIALING",
          currentPeriodStart: new Date("2026-11-25T10:00:00Z"),
          currentPeriodEnd: new Date("2026-12-25T10:00:00Z"),
        },
        now,
      ).toISOString(),
    ).toBe("2026-12-01T00:00:00.000Z");

    // Monthly active subscription resets on currentPeriodStart, not calendar month 1st.
    expect(
      usagePeriodStart(
        {
          plan: "GROWTH",
          interval: "MONTH",
          status: "ACTIVE",
          currentPeriodStart: new Date("2026-11-18T14:30:00Z"),
          currentPeriodEnd: new Date("2026-12-18T14:30:00Z"),
        },
        now,
      ).toISOString(),
    ).toBe("2026-11-18T14:30:00.000Z");

    // Yearly subscription steps monthly from its original billing day anchor.
    expect(
      usagePeriodStart(
        {
          plan: "BUSINESS",
          interval: "YEAR",
          status: "ACTIVE",
          currentPeriodStart: new Date("2026-01-15T08:00:00Z"),
          currentPeriodEnd: new Date("2027-01-15T08:00:00Z"),
        },
        now,
      ).toISOString(),
    ).toBe("2026-11-15T08:00:00.000Z");

    expect(
      usagePeriodStart(
        {
          plan: "BUSINESS",
          interval: "YEAR",
          status: "ACTIVE",
          currentPeriodStart: new Date("2026-01-02T08:00:00Z"),
          currentPeriodEnd: new Date("2027-01-02T08:00:00Z"),
        },
        now,
      ).toISOString(),
    ).toBe("2026-12-02T08:00:00.000Z");
  });

  it("UT-77.02 POST & DELETE /api/profile/avatar enforce auth, store avatars and clear avatarUrl", async () => {
    vi.spyOn(auth, "getCurrentSession").mockResolvedValueOnce(null);
    const unauth = await uploadAvatar(new Request("http://localhost/api/profile/avatar", { method: "POST" }));
    expect(unauth.status).toBe(401);

    vi.spyOn(auth, "getCurrentSession").mockResolvedValue({
      user: { id: "usr_1", workspaceId: "ws_1", fullName: "Sana", email: "sana@example.com", role: "ADMIN" },
    } as never);
    vi.spyOn(uploads, "storeUpload").mockResolvedValue({
      url: "/api/uploads/avatars/0123456789abcdef0123456789abcdef.png",
      name: "avatar.png",
      mimeType: "image/png",
      size: 120,
    });
    const userUpdate = vi.spyOn(prisma.user, "update").mockResolvedValue({
      id: "usr_1",
      avatarUrl: "/api/uploads/avatars/0123456789abcdef0123456789abcdef.png",
    } as never);
    vi.spyOn(audit, "auditUser").mockResolvedValue(undefined);

    const form = new FormData();
    form.set("file", new File([new Uint8Array([1, 2, 3])], "avatar.png", { type: "image/png" }));
    const ok = await uploadAvatar(new Request("http://localhost/api/profile/avatar", { method: "POST", body: form }));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ avatarUrl: "/api/uploads/avatars/0123456789abcdef0123456789abcdef.png" });
    expect(userUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "usr_1" },
        data: { avatarUrl: "/api/uploads/avatars/0123456789abcdef0123456789abcdef.png" },
      }),
    );

    const removed = await deleteAvatar(new Request("http://localhost/api/profile/avatar", { method: "DELETE" }));
    expect(removed.status).toBe(200);
    expect(await removed.json()).toEqual({ avatarUrl: null });
  });

  it("UT-77.03 settings validates auditRetentionDays and purgeExpiredAuditLogs deletes expired rows per workspace", async () => {
    vi.spyOn(auth, "getCurrentSession").mockResolvedValue({
      user: { id: "usr_1", workspaceId: "ws_1", fullName: "Amna", email: "amna@example.com", role: "ADMIN" },
    } as never);

    const badRetention = await patchSettings(
      new Request("http://localhost/api/settings", {
        method: "PATCH",
        body: JSON.stringify({
          workspaceName: "Acme",
          supportEmail: "support@acme.test",
          auditRetentionDays: 3,
        }),
      }),
    );
    expect(badRetention.status).toBe(400);

    vi.spyOn(prisma.workspaceSetting, "findMany").mockResolvedValue([
      { workspaceId: "ws_30", auditRetentionDays: 30 },
      { workspaceId: "ws_90", auditRetentionDays: 90 },
    ] as never);
    const deleteMany = vi
      .spyOn(prisma.auditLog, "deleteMany")
      .mockResolvedValueOnce({ count: 4 } as never)
      .mockResolvedValueOnce({ count: 2 } as never);

    const deleted = await audit.purgeExpiredAuditLogs({ now: new Date("2026-12-03T00:00:00Z") });
    expect(deleted).toBe(6);
    expect(deleteMany).toHaveBeenNthCalledWith(1, {
      where: { workspaceId: "ws_30", createdAt: { lt: new Date("2026-11-03T00:00:00.000Z") } },
    });
    expect(deleteMany).toHaveBeenNthCalledWith(2, {
      where: { workspaceId: "ws_90", createdAt: { lt: new Date("2026-09-04T00:00:00.000Z") } },
    });
  });

  it("UT-77.04 retryPendingHubSpotSyncs retries connected autoSync workspaces safely", async () => {
    const findMany = vi.spyOn(prisma.connector, "findMany").mockResolvedValue([
      { workspaceId: "ws_1", config: { autoSync: true } },
      { workspaceId: "ws_2", config: { autoSync: false } },
    ] as never);
    const findPending = vi
      .spyOn(prisma.lead, "findMany")
      .mockResolvedValueOnce([{ id: "lead_1" }] as never);
    vi.spyOn(prisma.connector, "findUnique").mockResolvedValue({
      id: "con_1",
      workspaceId: "ws_1",
      provider: "HUBSPOT",
      status: "CONNECTED",
      autoSync: true,
      secret: "fake-hubspot-token",
      accountLabel: "HubSpot",
      metadata: null,
      lastSyncedAt: null,
      lastError: null,
      syncedCount: 0,
    } as never);
    vi.spyOn(prisma.lead, "findUnique").mockResolvedValue(null);

    const synced = await connectors.retryPendingHubSpotSyncs();
    expect(synced).toBe(0);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { provider: "HUBSPOT", status: "CONNECTED" } }),
    );
    expect(findPending).toHaveBeenCalledTimes(1);
  });

  it("UT-77.05 OPS-03 removes unused @stripe/stripe-js and @deepgram/sdk packages", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    expect(pkg.dependencies?.["@stripe/stripe-js"]).toBeUndefined();
    expect(pkg.dependencies?.["@deepgram/sdk"]).toBeUndefined();
    expect(pkg.devDependencies?.["@stripe/stripe-js"]).toBeUndefined();
    expect(pkg.devDependencies?.["@deepgram/sdk"]).toBeUndefined();
  });
});
