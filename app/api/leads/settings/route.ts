import { requirePermission } from "@/src/lib/access";
import { NextResponse } from "next/server";
import { auditUser } from "@/src/lib/audit";
import { isPlatformEmailConfigured } from "@/src/lib/mailer";
import { getCurrentSession } from "@/src/lib/auth";
import { normalizeEmail } from "@/src/lib/identity";
import { prisma } from "@/src/lib/prisma";
import { decryptSecret, encryptSecret } from "@/src/lib/secrets";
import { SLACK_WEBHOOK_PATTERN, maskSlackUrl, slackWebhooksMatch } from "@/src/lib/slack-webhook";

const MAX_NOTIFY_EMAILS = 10;

async function readSettings(workspaceId: string) {
  const settings = await prisma.workspaceSetting.findUnique({
    where: { workspaceId },
    select: {
      leadNotifyEmails: true,
      leadSlackWebhookUrl: true,
      escalationSlackWebhookUrl: true,
      autoCaptureLeads: true,
    },
  });

  const otherSlackWebhookUrl = maskSlackUrl(settings?.escalationSlackWebhookUrl ?? null);

  return {
    notifyEmails: settings?.leadNotifyEmails ?? [],
    slackWebhookUrl: maskSlackUrl(settings?.leadSlackWebhookUrl ?? null),
    slackConfigured: Boolean(settings?.leadSlackWebhookUrl),
    otherSlackWebhookUrl,
    otherSlackConfigured: Boolean(otherSlackWebhookUrl),
    slackMatchesOther: slackWebhooksMatch(settings?.leadSlackWebhookUrl, settings?.escalationSlackWebhookUrl),
    autoCaptureLeads: settings?.autoCaptureLeads !== false,
    emailConfigured: isPlatformEmailConfigured(),
  };
}

/** Lead notification settings (Module 8 FE-3) and automatic capture (FE-2). */
export async function GET() {
  const session = await getCurrentSession();

  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  return NextResponse.json({ settings: await readSettings(session.user.workspaceId) });
}

type SettingsPayload = {
  notifyEmails?: unknown;
  slackWebhookUrl?: unknown;
  useEscalationSlackWebhook?: unknown;
  autoCaptureLeads?: unknown;
};

export async function PATCH(request: Request) {
  const session = await getCurrentSession();

  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const forbidden = requirePermission(session.user, "integrations.manage");

  if (forbidden) {
    return forbidden;
  }

  const body = ((await request.json().catch(() => ({}))) ?? {}) as SettingsPayload;
  const data: { leadNotifyEmails?: string[]; leadSlackWebhookUrl?: string | null; autoCaptureLeads?: boolean } = {};

  if (body.notifyEmails !== undefined) {
    if (!Array.isArray(body.notifyEmails)) {
      return NextResponse.json({ error: "Notification emails must be a list." }, { status: 400 });
    }

    const emails = [...new Set(body.notifyEmails.map((value) => (typeof value === "string" ? value.trim() : "")).filter(Boolean))];
    const invalid = emails.filter((email) => !normalizeEmail(email));

    if (invalid.length > 0) {
      return NextResponse.json({ error: `Not a valid email: ${invalid.join(", ")}` }, { status: 400 });
    }

    if (emails.length > MAX_NOTIFY_EMAILS) {
      return NextResponse.json({ error: `Up to ${MAX_NOTIFY_EMAILS} notification emails.` }, { status: 400 });
    }

    data.leadNotifyEmails = emails.map((email) => normalizeEmail(email) as string);
  }

  if (body.slackWebhookUrl !== undefined) {
    const url = typeof body.slackWebhookUrl === "string" ? body.slackWebhookUrl.trim() : "";

    if (url && !SLACK_WEBHOOK_PATTERN.test(url)) {
      return NextResponse.json(
        { error: "Paste a Slack incoming-webhook URL, like https://hooks.slack.com/services/T000/B000/XXXX." },
        { status: 400 },
      );
    }

    data.leadSlackWebhookUrl = url ? encryptSecret(url) : null;
  } else if (body.useEscalationSlackWebhook !== undefined) {
    if (body.useEscalationSlackWebhook !== true) {
      return NextResponse.json({ error: "useEscalationSlackWebhook must be true." }, { status: 400 });
    }

    const existing = await prisma.workspaceSetting.findUnique({
      where: { workspaceId: session.user.workspaceId },
      select: { escalationSlackWebhookUrl: true },
    });
    const decrypted = decryptSecret(existing?.escalationSlackWebhookUrl ?? null);

    if (!decrypted || !SLACK_WEBHOOK_PATTERN.test(decrypted)) {
      return NextResponse.json({ error: "Add and save a Slack webhook in Escalations Settings first." }, { status: 400 });
    }

    data.leadSlackWebhookUrl = encryptSecret(decrypted);
  }

  if (body.autoCaptureLeads !== undefined) {
    if (typeof body.autoCaptureLeads !== "boolean") {
      return NextResponse.json({ error: "autoCaptureLeads must be true or false." }, { status: 400 });
    }

    data.autoCaptureLeads = body.autoCaptureLeads;
  }

  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: "Nothing to update." }, { status: 400 });
  }

  await auditUser(session.user, {
    action: "settings.leads_updated",
    category: "settings",
    summary: `${session.user.fullName} changed the lead notification settings`,
    metadata: { fields: Object.keys(data) },
    request,
  });
  await prisma.workspaceSetting.upsert({
    where: { workspaceId: session.user.workspaceId },
    update: data,
    create: { workspaceId: session.user.workspaceId, ...data },
  });

  return NextResponse.json({ settings: await readSettings(session.user.workspaceId) });
}
