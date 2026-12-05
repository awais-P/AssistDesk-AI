import { NextResponse } from "next/server";
import { requirePermission } from "@/src/lib/access";
import { getCurrentSession } from "@/src/lib/auth";
import { ESCALATION_OUTCOMES, type EscalationOutcome, EscalationError, acceptEscalation, assignEscalation, resolveEscalation } from "@/src/lib/escalation";
import { listEscalations } from "@/src/lib/escalation-queries";
import { generateEscalationSummary } from "@/src/lib/escalation-summary";
import { prisma } from "@/src/lib/prisma";
import { can } from "@/src/lib/permissions";

type RouteContext = { params: Promise<{ id: string }> };

async function load(workspaceId: string, userId: string, id: string) {
  const [item] = await listEscalations({ workspaceId, userId, ids: [id] });
  return item ?? null;
}

export async function GET(_request: Request, context: RouteContext) {
  const session = await getCurrentSession();

  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { id } = await context.params;
  const item = await load(session.user.workspaceId, session.user.id, id);
  return item ? NextResponse.json({ escalation: item }) : NextResponse.json({ error: "Escalation not found." }, { status: 404 });
}

type ActionBody = {
  action?: unknown;
  assigneeId?: unknown;
  assigneeIds?: unknown;
  outcome?: unknown;
  note?: unknown;
  keepWithTeam?: unknown;
  force?: unknown;
};

/**
 * Escalation actions: accept (take it from the queue; taking it from a colleague needs
 * Manager), assign (Manager), resolve (hand back to the AI, close the conversation, or
 * keep it with the team) and summarize (write the hand-over brief again).
 */
export async function PATCH(request: Request, context: RouteContext) {
  const session = await getCurrentSession();

  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { id } = await context.params;
  const body = ((await request.json().catch(() => ({}))) ?? {}) as ActionBody;
  const { workspaceId } = session.user;
  const actor = { id: session.user.id, fullName: session.user.fullName };

  try {
    switch (body.action) {
      case "accept": {
        const force = body.force === true;
        if (force) {
          const forbidden = requirePermission(session.user, "escalations.assign", request);
          if (forbidden) return forbidden;
        }
        await acceptEscalation({ workspaceId, escalationId: id, actor, force });
        break;
      }
      case "assign": {
        const forbidden = requirePermission(session.user, "escalations.assign", request);
        if (forbidden) return forbidden;
        const requestedIds = Array.isArray(body.assigneeIds)
          ? body.assigneeIds.filter(
              (entry): entry is string => typeof entry === "string" && entry.trim().length > 0,
            )
          : typeof body.assigneeId === "string" && body.assigneeId
            ? [body.assigneeId]
            : [];
        if (requestedIds.length === 0) {
          return NextResponse.json(
            { error: "Choose at least one team member to handle this escalation." },
            { status: 400 },
          );
        }
        await assignEscalation({
          workspaceId,
          escalationId: id,
          assigneeId: requestedIds[0],
          assigneeIds: requestedIds,
          actor,
        });
        break;
      }
      case "resolve": {
        if (typeof body.outcome !== "string" || !ESCALATION_OUTCOMES.includes(body.outcome as EscalationOutcome)) {
          return NextResponse.json({ error: "Choose how to resolve: HANDED_BACK, CLOSED or RESOLVED." }, { status: 400 });
        }
        const current = await prisma.escalation.findFirst({
          where: { id, workspaceId },
          select: { assigneeId: true, assigneeIds: true },
        });
        const assignedSet = new Set([
          ...(current?.assigneeId ? [current.assigneeId] : []),
          ...(current?.assigneeIds ?? []),
        ]);
        // Any assigned member resolves their own escalation; managers can resolve anyone's.
        if (assignedSet.size > 0 && !assignedSet.has(actor.id) && !can(session.user, "escalations.assign")) {
          return NextResponse.json({ error: "Only an assigned team member or a manager can resolve this escalation." }, { status: 403 });
        }
        await resolveEscalation({
          workspaceId,
          escalationId: id,
          actor,
          outcome: body.outcome as EscalationOutcome,
          note: typeof body.note === "string" ? body.note.trim().slice(0, 1000) : null,
          keepWithTeam: body.keepWithTeam === true,
        });
        break;
      }
      case "summarize": {
        const found = await prisma.escalation.updateMany({ where: { id, workspaceId }, data: { summary: null, summaryGeneratedAt: null } });
        if (found.count === 0) {
          return NextResponse.json({ error: "Escalation not found." }, { status: 404 });
        }
        await generateEscalationSummary(id);
        break;
      }
      default:
        return NextResponse.json({ error: "Unknown action. Use accept, assign, resolve or summarize." }, { status: 400 });
    }
  } catch (error) {
    if (error instanceof EscalationError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  return NextResponse.json({ escalation: await load(workspaceId, session.user.id, id) });
}
