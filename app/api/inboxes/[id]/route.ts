import { requirePermission } from "@/src/lib/access";
import { auditUser } from "@/src/lib/audit";
import { NextResponse } from "next/server";
import { getCurrentSession } from "@/src/lib/auth";
import { prisma } from "@/src/lib/prisma";

type InboxRouteContext = {
  params: Promise<{
    id: string;
  }>;
};

export async function DELETE(
  request: Request,
  context: InboxRouteContext,
) {
  const session = await getCurrentSession();

  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }


  const forbidden = requirePermission(session.user, "integrations.manage");


  if (forbidden) {

    return forbidden;

  }

  const { id } = await context.params;

  const inbox = await prisma.inbox.findFirst({
    where: {
      id,
      workspaceId: session.user.workspaceId,
    },
    select: {
      id: true,
    },
  });

  if (!inbox) {
    return NextResponse.json(
      { error: "Inbox not found in this workspace." },
      { status: 404 },
    );
  }

  await prisma.inbox.delete({
    where: {
      id,
    },
  });

  await auditUser(session.user, {
    action: "inbox.deleted",
    category: "settings",
    summary: `${session.user.fullName} deleted an inbox`,
    targetType: "inbox",
    targetId: id,
    request,
  });

  return NextResponse.json({ success: true });
}
