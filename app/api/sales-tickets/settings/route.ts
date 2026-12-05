import { requirePermission } from "@/src/lib/access";
import { NextResponse } from "next/server";
import { auditUser } from "@/src/lib/audit";
import { getCurrentSession } from "@/src/lib/auth";
import { can } from "@/src/lib/permissions";
import { readJsonObject } from "@/src/lib/request-body";
import {
  loadWorkspaceSalesTicketConfig,
  saveWorkspaceSalesTicketConfig,
} from "@/src/lib/sales-ticket-settings";
import {
  MAX_SALES_CUSTOM_FIELDS,
  MAX_SALES_CUSTOM_STATUSES,
  SALES_STATUS_COLORS,
  validateSalesTicketSettingsInput,
} from "@/src/lib/sales-tickets";

/** Reads custom capture fields and custom pipeline statuses for sales tickets. */
export async function GET() {
  const session = await getCurrentSession();

  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const config = await loadWorkspaceSalesTicketConfig(session.user.workspaceId);

  return NextResponse.json({
    fields: config.fields,
    statuses: config.statuses,
    colors: SALES_STATUS_COLORS,
    limits: {
      fields: MAX_SALES_CUSTOM_FIELDS,
      statuses: MAX_SALES_CUSTOM_STATUSES,
    },
    canEdit: can(session.user, "agents.manage"),
  });
}

/** Updates custom capture fields and custom pipeline statuses for sales tickets. */
export async function PUT(request: Request) {
  const session = await getCurrentSession();

  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const forbidden = requirePermission(session.user, "agents.manage");

  if (forbidden) {
    return forbidden;
  }

  const parsed = await readJsonObject(request);

  if (!parsed.ok) {
    return parsed.response;
  }

  const validated = validateSalesTicketSettingsInput(parsed.body);

  if (!validated.ok) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }

  const config = await saveWorkspaceSalesTicketConfig(session.user.workspaceId, {
    fields: validated.fields,
    statuses: validated.statuses,
  });

  await auditUser(session.user, {
    action: "sales_tickets.settings_updated",
    category: "ai",
    summary: `${session.user.fullName} updated sales ticket custom fields (${config.fields.length}) and statuses (${config.statuses.length}).`,
    targetType: "workspace_setting",
    targetId: session.user.workspaceId,
    request,
  });

  return NextResponse.json({
    fields: config.fields,
    statuses: config.statuses,
    colors: SALES_STATUS_COLORS,
    limits: {
      fields: MAX_SALES_CUSTOM_FIELDS,
      statuses: MAX_SALES_CUSTOM_STATUSES,
    },
    canEdit: true,
  });
}
