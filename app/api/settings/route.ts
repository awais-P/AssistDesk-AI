import { requireRole } from "@/src/lib/rbac";
import { auditUser } from "@/src/lib/audit";
import { NextResponse } from "next/server";
import { getCurrentSession, isValidEmail } from "@/src/lib/auth";
import { prisma } from "@/src/lib/prisma";

type SettingsPayload = {
  workspaceName?: unknown;
  supportEmail?: unknown;
  timezone?: unknown;
  theme?: unknown;
  supportSignature?: unknown;
  /** Module 5: let the AI use what a customer said on other channels. */
  crossChannelMemory?: unknown;
};

export async function PATCH(request: Request) {
  const session = await getCurrentSession();

  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const forbidden = requireRole(session.user, "ADMIN");

  if (forbidden) {
    return forbidden;
  }

  let rawBody: unknown;

  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return NextResponse.json({ error: "Request body must be a JSON object." }, { status: 400 });
  }

  const body = rawBody as SettingsPayload;
  const workspaceName = typeof body.workspaceName === "string" ? body.workspaceName.trim().slice(0, 120) : "";
  const supportEmail = typeof body.supportEmail === "string" ? body.supportEmail.trim().toLowerCase() : "";

  if (!workspaceName || !supportEmail) {
    return NextResponse.json(
      { error: "Workspace name and support email are required." },
      { status: 400 },
    );
  }

  if (!isValidEmail(supportEmail)) {
    return NextResponse.json(
      { error: "Please enter a valid support email address." },
      { status: 400 },
    );
  }

  if (body.crossChannelMemory !== undefined && typeof body.crossChannelMemory !== "boolean") {
    return NextResponse.json(
      { error: "crossChannelMemory must be true or false." },
      { status: 400 },
    );
  }

  const timezone = typeof body.timezone === "string" && body.timezone.trim() ? body.timezone.trim().slice(0, 80) : "Asia/Karachi";
  const theme = typeof body.theme === "string" && body.theme.trim() ? body.theme.trim().slice(0, 40) : "dark";
  const supportSignature = typeof body.supportSignature === "string" ? body.supportSignature.trim().slice(0, 1000) || null : null;

  const [workspace, settings] = await prisma.$transaction([
    prisma.workspace.update({
      where: {
        id: session.user.workspaceId,
      },
      data: {
        name: workspaceName,
        supportEmail,
      },
    }),
    prisma.workspaceSetting.upsert({
      where: {
        workspaceId: session.user.workspaceId,
      },
      update: {
        timezone,
        theme,
        supportSignature,
        ...(typeof body.crossChannelMemory === "boolean"
          ? { crossChannelMemory: body.crossChannelMemory }
          : {}),
      },
      create: {
        workspaceId: session.user.workspaceId,
        timezone,
        theme,
        supportSignature,
        crossChannelMemory: body.crossChannelMemory !== false,
      },
    }),
  ]);

  await auditUser(session.user, {
    action: "settings.updated",
    category: "settings",
    summary: `${session.user.fullName} updated the workspace settings`,
    targetType: "workspace",
    targetId: session.user.workspaceId,
    metadata: { workspaceName, supportEmail, timezone: settings.timezone, crossChannelMemory: settings.crossChannelMemory },
    request,
  });

  return NextResponse.json({ workspace, settings });
}
