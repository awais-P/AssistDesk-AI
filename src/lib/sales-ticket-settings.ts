import type { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "./prisma";
import {
  DEFAULT_SALES_TICKET_FIELDS,
  type SalesTicketField,
  type SalesTicketStatusItem,
  buildSalesTicketParameters,
  parseSalesTicketFields,
  parseSalesTicketStatuses,
} from "./sales-tickets";

export type WorkspaceSalesTicketConfig = {
  fields: SalesTicketField[];
  statuses: SalesTicketStatusItem[];
};

export async function loadWorkspaceSalesTicketConfig(
  workspaceId: string,
): Promise<WorkspaceSalesTicketConfig> {
  const settings = await prisma.workspaceSetting.findUnique({
    where: { workspaceId },
    select: {
      salesTicketFields: true,
      salesTicketStatuses: true,
    },
  });

  const fields =
    settings?.salesTicketFields == null
      ? DEFAULT_SALES_TICKET_FIELDS.map((item) => ({ ...item }))
      : parseSalesTicketFields(settings.salesTicketFields);

  const statuses = parseSalesTicketStatuses(settings?.salesTicketStatuses);

  return { fields, statuses };
}

export async function loadSalesTicketToolParameters(workspaceId: string) {
  const { fields } = await loadWorkspaceSalesTicketConfig(workspaceId);
  return buildSalesTicketParameters(fields);
}

export async function saveWorkspaceSalesTicketConfig(
  workspaceId: string,
  input: {
    fields?: SalesTicketField[];
    statuses?: SalesTicketStatusItem[];
  },
): Promise<WorkspaceSalesTicketConfig> {
  const current = await loadWorkspaceSalesTicketConfig(workspaceId);
  const nextFields = input.fields ?? current.fields;
  const nextStatuses = input.statuses ?? current.statuses;

  await prisma.workspaceSetting.upsert({
    where: { workspaceId },
    create: {
      workspaceId,
      salesTicketFields: nextFields as unknown as Prisma.InputJsonValue,
      salesTicketStatuses: nextStatuses as unknown as Prisma.InputJsonValue,
    },
    update: {
      ...(input.fields !== undefined
        ? { salesTicketFields: nextFields as unknown as Prisma.InputJsonValue }
        : {}),
      ...(input.statuses !== undefined
        ? { salesTicketStatuses: nextStatuses as unknown as Prisma.InputJsonValue }
        : {}),
    },
    select: { id: true },
  });

  return { fields: nextFields, statuses: nextStatuses };
}
