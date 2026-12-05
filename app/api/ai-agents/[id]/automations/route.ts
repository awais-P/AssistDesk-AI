import { requirePermission } from "@/src/lib/access";
import { NextResponse } from "next/server";
import { ensureAgentAutomationDefaults } from "@/src/lib/agent-automations";
import {
  LEAD_DETECTION_KEY,
  formatLeadDetectionSummary,
  parseLeadDetectionSummary,
} from "@/src/lib/lead-detection";
import { getCurrentSession } from "@/src/lib/auth";
import { prisma } from "@/src/lib/prisma";

type AgentAutomationRouteContext = {
  params: Promise<{
    id: string;
  }>;
};

type AutomationPayload = {
  id?: unknown;
  isEnabled?: unknown;
  summary?: unknown;
};

export async function GET(
  _request: Request,
  context: AgentAutomationRouteContext,
) {
  const session = await getCurrentSession();

  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { id } = await context.params;

  const agent = await prisma.aIAgent.findFirst({
    where: {
      id,
      workspaceId: session.user.workspaceId,
    },
    select: {
      id: true,
    },
  });

  if (!agent) {
    return NextResponse.json(
      { error: "AI agent not found in this workspace." },
      { status: 404 },
    );
  }

  const automations = await ensureAgentAutomationDefaults(
    session.user.workspaceId,
    agent.id,
  );

  return NextResponse.json({ automations });
}

export async function POST(
  request: Request,
  context: AgentAutomationRouteContext,
) {
  const session = await getCurrentSession();

  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }


  const forbidden = requirePermission(session.user, "agents.manage");


  if (forbidden) {

    return forbidden;

  }

  const { id: agentId } = await context.params;
  let rawBody: unknown;

  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return NextResponse.json({ error: "Request body must be a JSON object." }, { status: 400 });
  }

  const body = rawBody as AutomationPayload;

  if (typeof body.id !== "string" || !body.id.trim()) {
    return NextResponse.json(
      { error: "Automation id is required." },
      { status: 400 },
    );
  }

  if (body.isEnabled !== undefined && typeof body.isEnabled !== "boolean") {
    return NextResponse.json({ error: "isEnabled must be a boolean." }, { status: 400 });
  }

  if (body.summary !== undefined && body.summary !== null && typeof body.summary !== "string") {
    return NextResponse.json({ error: "summary must be text." }, { status: 400 });
  }

  const agent = await prisma.aIAgent.findFirst({
    where: {
      id: agentId,
      workspaceId: session.user.workspaceId,
    },
    select: {
      id: true,
    },
  });

  if (!agent) {
    return NextResponse.json(
      { error: "AI agent not found in this workspace." },
      { status: 404 },
    );
  }

  const automation = await prisma.agentAutomation.findFirst({
    where: {
      id: body.id.trim(),
      agentId,
      workspaceId: session.user.workspaceId,
    },
  });

  if (!automation) {
    return NextResponse.json(
      { error: "Automation not found for this agent." },
      { status: 404 },
    );
  }

  let resolvedSummary: string | null =
    typeof body.summary === "string"
      ? body.summary.trim() || null
      : automation.summary;

  if (
    automation.key === "assign-to" &&
    typeof body.summary === "string" &&
    resolvedSummary
  ) {
    const assignee = await prisma.user.findFirst({
      where: {
        workspaceId: session.user.workspaceId,
        isActive: true,
        OR: [
          { id: resolvedSummary },
          { email: { equals: resolvedSummary, mode: "insensitive" } },
          { username: { equals: resolvedSummary, mode: "insensitive" } },
          { fullName: { equals: resolvedSummary, mode: "insensitive" } },
        ],
      },
      select: { email: true },
    });

    if (!assignee) {
      return NextResponse.json(
        {
          error: `No active team member matches "${resolvedSummary}". Choose an active member from your workspace team.`,
        },
        { status: 400 },
      );
    }

    resolvedSummary = assignee.email;
  }

  // Lead detection: stored in one normal form ("AI: on|off", "Keywords: a, b"), at most 50 keywords.
  if (automation.key === LEAD_DETECTION_KEY && typeof body.summary === "string") {
    if (body.summary.length > 5_000) {
      return NextResponse.json({ error: "The keyword list is too long." }, { status: 400 });
    }

    resolvedSummary = formatLeadDetectionSummary(parseLeadDetectionSummary(body.summary));
  }

  const updatedAutomation = await prisma.agentAutomation.update({
    where: {
      id: automation.id,
    },
    data: {
      isEnabled:
        typeof body.isEnabled === "boolean"
          ? body.isEnabled
          : automation.isEnabled,
      summary: resolvedSummary,
    },
  });

  return NextResponse.json({ automation: updatedAutomation });
}
