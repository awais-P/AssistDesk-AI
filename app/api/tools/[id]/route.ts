import { requirePermission } from "@/src/lib/access";
import { NextResponse } from "next/server";
import { auditUser } from "@/src/lib/audit";
import { getCurrentSession } from "@/src/lib/auth";
import { prisma } from "@/src/lib/prisma";
import { loadSalesTicketToolParameters } from "@/src/lib/sales-ticket-settings";
import { BUILT_IN_BY_KEY } from "@/src/lib/tools/builtin-tools";
import { type HttpToolInput, httpToolData, serializeTool, validateHttpTool } from "@/src/lib/tools/tool-admin";

type ToolRouteContext = { params: Promise<{ id: string }> };

type ToolPatch = HttpToolInput & { agentIds?: unknown };

/**
 * Module 2 FE-3. Managers may switch tools on/off and reword built-in descriptions;
 * changing a custom HTTP tool (URL, credentials) or a confirmation rule needs an Admin.
 */
export async function PATCH(request: Request, context: ToolRouteContext) {
  const session = await getCurrentSession();

  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const forbidden = requirePermission(session.user, "agents.manage");

  if (forbidden) {
    return forbidden;
  }

  const { id } = await context.params;
  const workspaceId = session.user.workspaceId;
  const tool = await prisma.agentTool.findFirst({ where: { id, workspaceId } });

  if (!tool) {
    return NextResponse.json({ error: "Tool not found in this workspace." }, { status: 404 });
  }

  const body = ((await request.json().catch(() => ({}))) ?? {}) as ToolPatch;
  const onlyToggle = Object.keys(body).every((key) => key === "isEnabled");

  if (tool.type === "HTTP" && !onlyToggle) {
    const admin = requirePermission(session.user, "integrations.manage");

    if (admin) {
      return admin;
    }

    const checked = await validateHttpTool(
      {
        name: body.name ?? tool.name,
        description: body.description ?? tool.description,
        parameters: body.parameters ?? tool.parameters,
        httpMethod: body.httpMethod ?? tool.httpMethod,
        httpUrl: body.httpUrl ?? tool.httpUrl,
        httpHeaders: body.httpHeaders ?? tool.httpHeaders,
        httpBody: body.httpBody === undefined ? tool.httpBody : body.httpBody,
        httpTimeoutMs: body.httpTimeoutMs ?? tool.httpTimeoutMs,
        responseFields: body.responseFields ?? tool.responseFields,
        requiresConfirmation: body.requiresConfirmation ?? tool.requiresConfirmation,
        isEnabled: body.isEnabled ?? tool.isEnabled,
      },
      { existingHeaders: tool.httpHeaders, existingKey: tool.key },
    );

    if (!checked.ok) {
      return NextResponse.json({ error: checked.error }, { status: 400 });
    }

    const updated = await prisma.agentTool.update({
      where: { id: tool.id },
      // A changed tool has not been tested in its new form.
      data: { ...httpToolData(checked.value), lastTestStatus: null, lastTestedAt: null },
      include: { bindings: { select: { agentId: true } } },
    });

    return NextResponse.json({ tool: serializeTool(updated) });
  }

  const data: { isEnabled?: boolean; description?: string; requiresConfirmation?: boolean } = {};

  if (typeof body.isEnabled === "boolean") {
    data.isEnabled = body.isEnabled;
  }

  if (tool.type === "BUILT_IN") {
    const definition = tool.builtInKey ? BUILT_IN_BY_KEY.get(tool.builtInKey) : null;

    if (body.description !== undefined) {
      const description = typeof body.description === "string" ? body.description.trim().slice(0, 1000) : "";

      if (description && description.length < 15) {
        return NextResponse.json({ error: "Describe when the AI should use this action (at least 15 characters), or leave it empty to restore the default." }, { status: 400 });
      }

      data.description = description || definition?.description || tool.description;
    }

    if (typeof body.requiresConfirmation === "boolean" && body.requiresConfirmation !== tool.requiresConfirmation) {
      const admin = requirePermission(session.user, "integrations.manage");

      if (admin) {
        return admin;
      }

      if (definition?.effect === "READ" && body.requiresConfirmation) {
        return NextResponse.json({ error: "Lookups don't change anything, so they never need the customer's confirmation." }, { status: 400 });
      }

      data.requiresConfirmation = body.requiresConfirmation;
    }
  }

  const updated = await prisma.agentTool.update({
    where: { id: tool.id },
    data,
    include: { bindings: { select: { agentId: true } } },
  });
  const salesParameters =
    updated.builtInKey === "create_sales_ticket"
      ? await loadSalesTicketToolParameters(workspaceId)
      : undefined;

  return NextResponse.json({ tool: serializeTool(updated, undefined, salesParameters) });
}

/** Only custom tools can be deleted; built-in actions are switched off instead. */
export async function DELETE(request: Request, context: ToolRouteContext) {
  const session = await getCurrentSession();

  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const forbidden = requirePermission(session.user, "integrations.manage");

  if (forbidden) {
    return forbidden;
  }

  const { id } = await context.params;
  const tool = await prisma.agentTool.findFirst({ where: { id, workspaceId: session.user.workspaceId }, select: { id: true, type: true } });

  if (!tool) {
    return NextResponse.json({ error: "Tool not found in this workspace." }, { status: 404 });
  }

  if (tool.type === "BUILT_IN") {
    return NextResponse.json({ error: "Built-in actions can't be deleted. Switch it off instead." }, { status: 400 });
  }

  // Bindings cascade; past executions keep their tool name and key for the action log.
  await prisma.agentTool.deleteMany({ where: { id: tool.id, workspaceId: session.user.workspaceId } });

  await auditUser(session.user, {
    action: "tool.deleted",
    category: "ai",
    summary: `${session.user.fullName} deleted an AI action (tool)`,
    targetType: "tool",
    targetId: id,
    request,
  });

  return NextResponse.json({ success: true });
}
