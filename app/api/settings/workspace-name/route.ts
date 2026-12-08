import { NextResponse } from "next/server";
import { requirePermission } from "@/src/lib/access";
import { auditUser } from "@/src/lib/audit";
import { getCurrentSession } from "@/src/lib/auth";
import { prisma } from "@/src/lib/prisma";

const WORKSPACE_NAME_MAX = 120;

/**
 * Renames the workspace from the Profile page. Only the name changes, so admins do not
 * have to fill in the whole Settings form for it. Same permission as Settings.
 */
export async function PATCH(request: Request) {
  const session = await getCurrentSession();

  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const forbidden = requirePermission(session.user, "settings.manage", request);

  if (forbidden) {
    return forbidden;
  }

  const body = (await request.json().catch(() => null)) as { workspaceName?: unknown } | null;
  const workspaceName =
    body && typeof body.workspaceName === "string" ? body.workspaceName.replace(/\s+/g, " ").trim() : "";

  if (!workspaceName) {
    return NextResponse.json({ error: "Enter a workspace name." }, { status: 400 });
  }

  if (workspaceName.length > WORKSPACE_NAME_MAX) {
    return NextResponse.json(
      { error: `Keep the workspace name to ${WORKSPACE_NAME_MAX} characters or fewer.` },
      { status: 400 },
    );
  }

  const previous = await prisma.workspace.findUnique({
    where: { id: session.user.workspaceId },
    select: { name: true },
  });

  const workspace = await prisma.workspace.update({
    where: { id: session.user.workspaceId },
    data: { name: workspaceName },
    select: { id: true, name: true },
  });

  await auditUser(session.user, {
    action: "settings.updated",
    category: "settings",
    summary: `${session.user.fullName} renamed the workspace to "${workspaceName}"`,
    targetType: "workspace",
    targetId: session.user.workspaceId,
    metadata: { from: previous?.name ?? null, to: workspaceName },
    request,
  });

  return NextResponse.json({ workspace });
}
