import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashSessionToken } from "@/src/lib/auth";
import { prisma } from "@/src/lib/prisma";
import { decryptSecret, encryptSecret } from "@/src/lib/secrets";
import { slackWebhooksMatch } from "@/src/lib/slack-webhook";

const cookieStore = new Map<string, string>();

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = cookieStore.get(name);
      return value ? { value } : undefined;
    },
    set: vi.fn(),
  }),
}));

async function mockAdminSession() {
  const auth = await import("@/src/lib/auth");
  cookieStore.set(auth.AUTH_COOKIE_NAME, "slack-test-token");
  vi.spyOn(prisma.session, "findUnique").mockResolvedValue({
    id: "sess_slack_1",
    token: hashSessionToken("slack-test-token"),
    userId: "usr_admin_1",
    expiresAt: new Date(Date.now() + 60_000),
    user: {
      id: "usr_admin_1",
      workspaceId: "ws_slack_1",
      fullName: "Admin User",
      email: "admin@example.com",
      role: "ADMIN",
      isActive: true,
      isEmailVerified: true,
      emailVerified: new Date(),
      customRole: null,
    },
  } as never);
}

describe("UT-86 cross-channel Slack webhook sharing (Leads <-> Escalations)", () => {
  beforeEach(() => {
    cookieStore.clear();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.spyOn(prisma.auditLog, "create").mockResolvedValue({ id: "audit_1" } as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("UT-86.01 slackWebhooksMatch compares independently encrypted copies of the same URL", () => {
    const url = "https://hooks.slack.com/services/T123/B456/secret789";
    const first = encryptSecret(url);
    const second = encryptSecret(url);

    expect(first).not.toBe(second);
    expect(slackWebhooksMatch(first, second)).toBe(true);
    expect(slackWebhooksMatch(first, encryptSecret("https://hooks.slack.com/services/T123/B456/other"))).toBe(false);
    expect(slackWebhooksMatch(first, null)).toBe(false);
  });

  it("UT-86.02 GET /api/escalations/alerts surfaces the saved Leads Slack webhook as masked preview", async () => {
    await mockAdminSession();
    const leadsUrl = "https://hooks.slack.com/services/T111/B222/abc123";
    vi.spyOn(prisma.workspaceSetting, "findUnique").mockResolvedValue({
      escalationNotifyEmails: [],
      escalationSlackWebhookUrl: null,
      leadSlackWebhookUrl: encryptSecret(leadsUrl),
      escalationAlertUrgentOnly: false,
      escalationRouting: "QUEUE",
      escalationRoutingUserIds: [],
      escalationRoutingOnlineOnly: true,
      escalationSkillRules: [],
    } as never);
    vi.spyOn(prisma.user, "findMany").mockResolvedValue([] as never);

    const { GET } = await import("@/app/api/escalations/alerts/route");
    const response = await GET();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.settings.slackConfigured).toBe(false);
    expect(body.settings.otherSlackConfigured).toBe(true);
    expect(body.settings.otherSlackWebhookUrl).toBe("https://hooks.slack.com/services/…abc123");
    expect(body.settings.slackMatchesOther).toBe(false);
    expect(JSON.stringify(body)).not.toContain("T111/B222");
  });

  it("UT-86.03 PATCH /api/escalations/alerts copies the Leads Slack webhook in one click and rejects when Leads has none", async () => {
    await mockAdminSession();
    const leadsUrl = "https://hooks.slack.com/services/T111/B222/abc123";
    const row = {
      escalationNotifyEmails: [] as string[],
      escalationSlackWebhookUrl: null as string | null,
      leadSlackWebhookUrl: null as string | null,
      escalationAlertUrgentOnly: false,
      escalationRouting: "QUEUE",
      escalationRoutingUserIds: [] as string[],
      escalationRoutingOnlineOnly: true,
      escalationSkillRules: [],
    };

    vi.spyOn(prisma.workspaceSetting, "findUnique").mockImplementation((async () => ({ ...row })) as never);
    const upsertSpy = vi.spyOn(prisma.workspaceSetting, "upsert").mockImplementation((async (args: {
      update: { escalationSlackWebhookUrl?: string | null };
    }) => {
      if (args.update.escalationSlackWebhookUrl !== undefined) {
        row.escalationSlackWebhookUrl = args.update.escalationSlackWebhookUrl;
      }
      return { id: "ws_setting_1" };
    }) as never);
    vi.spyOn(prisma.user, "findMany").mockResolvedValue([] as never);

    const { PATCH } = await import("@/app/api/escalations/alerts/route");

    const missingRes = await PATCH(
      new Request("http://localhost:3000/api/escalations/alerts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ useLeadsSlackWebhook: true }),
      }),
    );
    expect(missingRes.status).toBe(400);

    row.leadSlackWebhookUrl = encryptSecret(leadsUrl);

    const okRes = await PATCH(
      new Request("http://localhost:3000/api/escalations/alerts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ useLeadsSlackWebhook: true }),
      }),
    );
    const body = await okRes.json();

    expect(okRes.status).toBe(200);
    expect(upsertSpy).toHaveBeenCalledTimes(1);
    expect(decryptSecret(row.escalationSlackWebhookUrl)).toBe(leadsUrl);
    expect(body.settings.slackConfigured).toBe(true);
    expect(body.settings.slackWebhookUrl).toBe("https://hooks.slack.com/services/…abc123");
    expect(body.settings.slackMatchesOther).toBe(true);
  });

  it("UT-86.04 GET and PATCH /api/leads/settings surface and copy the Escalations Slack webhook in one click", async () => {
    await mockAdminSession();
    const escUrl = "https://hooks.slack.com/services/T999/B888/xyz789";
    const row = {
      leadNotifyEmails: [] as string[],
      leadSlackWebhookUrl: null as string | null,
      escalationSlackWebhookUrl: null as string | null,
      autoCaptureLeads: true,
    };

    vi.spyOn(prisma.workspaceSetting, "findUnique").mockImplementation((async () => ({ ...row })) as never);
    const upsertSpy = vi.spyOn(prisma.workspaceSetting, "upsert").mockImplementation((async (args: {
      update: { leadSlackWebhookUrl?: string | null };
    }) => {
      if (args.update.leadSlackWebhookUrl !== undefined) {
        row.leadSlackWebhookUrl = args.update.leadSlackWebhookUrl;
      }
      return { id: "ws_setting_1" };
    }) as never);

    const { GET, PATCH } = await import("@/app/api/leads/settings/route");

    const missingRes = await PATCH(
      new Request("http://localhost:3000/api/leads/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ useEscalationSlackWebhook: true }),
      }),
    );
    expect(missingRes.status).toBe(400);

    row.escalationSlackWebhookUrl = encryptSecret(escUrl);

    const getRes = await GET();
    const getBody = await getRes.json();
    expect(getRes.status).toBe(200);
    expect(getBody.settings.slackConfigured).toBe(false);
    expect(getBody.settings.otherSlackConfigured).toBe(true);
    expect(getBody.settings.otherSlackWebhookUrl).toBe("https://hooks.slack.com/services/…xyz789");
    expect(getBody.settings.slackMatchesOther).toBe(false);
    expect(JSON.stringify(getBody)).not.toContain("T999/B888");

    const patchRes = await PATCH(
      new Request("http://localhost:3000/api/leads/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ useEscalationSlackWebhook: true }),
      }),
    );
    const patchBody = await patchRes.json();

    expect(patchRes.status).toBe(200);
    expect(upsertSpy).toHaveBeenCalledTimes(1);
    expect(decryptSecret(row.leadSlackWebhookUrl)).toBe(escUrl);
    expect(patchBody.settings.slackConfigured).toBe(true);
    expect(patchBody.settings.slackWebhookUrl).toBe("https://hooks.slack.com/services/…xyz789");
    expect(patchBody.settings.slackMatchesOther).toBe(true);
  });
});
