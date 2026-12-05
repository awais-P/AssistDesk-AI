import type { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "./prisma";

type AssignmentDb = Prisma.TransactionClient | typeof prisma;

/**
 * Shared assignment synchronization across Tickets, Escalations, Chats, and Leads.
 * Kept one-hop in each direction so neither helper recursively triggers the other.
 */

export async function findActiveSessionEscalationAssignee({
  workspaceId,
  sessionId,
  db = prisma,
}: {
  workspaceId: string;
  sessionId: string | null | undefined;
  db?: AssignmentDb;
}): Promise<string | null> {
  if (!sessionId) {
    return null;
  }

  const open = await db.escalation.findFirst({
    where: {
      workspaceId,
      sessionId,
      status: { in: ["PENDING", "ACCEPTED"] },
      assigneeId: { not: null },
    },
    orderBy: [{ acceptedAt: "desc" }, { createdAt: "desc" }],
    select: { assigneeId: true },
  });

  return open?.assigneeId ?? null;
}

export async function syncAssignmentFromTicket({
  workspaceId,
  ticketId,
  assigneeId,
  acceptOnAssign = true,
  db = prisma,
}: {
  workspaceId: string;
  ticketId: string;
  assigneeId: string | null;
  acceptOnAssign?: boolean;
  db?: AssignmentDb;
}) {
  const openEscalations = await db.escalation.findMany({
    where: {
      workspaceId,
      ticketId,
      status: { in: ["PENDING", "ACCEPTED"] },
    },
    select: {
      id: true,
      sessionId: true,
      acceptedAt: true,
      assigneeIds: true,
    },
  });

  if (openEscalations.length === 0) {
    return;
  }

  const now = new Date();

  if (assigneeId) {
    for (const escalation of openEscalations) {
      await db.escalation.update({
        where: { id: escalation.id },
        data: {
          assigneeId,
          assigneeIds: Array.from(new Set([assigneeId, ...(escalation.assigneeIds ?? [])])),
          ...(acceptOnAssign
            ? { status: "ACCEPTED", acceptedAt: escalation.acceptedAt ?? now }
            : {}),
        },
        select: { id: true },
      });

      if (escalation.sessionId) {
        await db.lead.updateMany({
          where: { workspaceId, sessionId: escalation.sessionId, ownerId: null },
          data: { ownerId: assigneeId },
        });
      }
    }
  } else {
    await db.escalation.updateMany({
      where: { id: { in: openEscalations.map((item) => item.id) } },
      data: {
        assigneeId: null,
        assigneeIds: [],
        status: "PENDING",
        acceptedAt: null,
      },
    });
  }
}

export async function syncAssignmentFromEscalation({
  workspaceId,
  ticketId,
  sessionId,
  assigneeId,
  db = prisma,
}: {
  workspaceId: string;
  ticketId: string | null | undefined;
  sessionId: string | null | undefined;
  assigneeId: string | null;
  db?: AssignmentDb;
}) {
  if (ticketId) {
    await db.ticket.updateMany({
      where: { id: ticketId, workspaceId },
      data: { assigneeId },
    });
  }

  if (sessionId && assigneeId) {
    await db.lead.updateMany({
      where: { workspaceId, sessionId, ownerId: null },
      data: { ownerId: assigneeId },
    });

    const events = await db.sessionEvent.findMany({
      where: { workspaceId, sessionId, type: "TICKET_CREATED" },
      select: { metadata: true },
      take: 25,
    });

    const sessionTicketIds = events
      .map((event) => {
        if (
          event.metadata &&
          typeof event.metadata === "object" &&
          !Array.isArray(event.metadata)
        ) {
          const id = (event.metadata as Record<string, unknown>).ticketId;
          return typeof id === "string" ? id : null;
        }
        return null;
      })
      .filter((id): id is string => Boolean(id));

    if (sessionTicketIds.length > 0) {
      await db.ticket.updateMany({
        where: {
          id: { in: sessionTicketIds },
          workspaceId,
          assigneeId: null,
          status: { in: ["OPEN", "IN_PROGRESS"] },
        },
        data: { assigneeId },
      });
    }
  }
}

export async function syncAssignmentFromLead({
  workspaceId,
  sessionId,
  ownerId,
  db = prisma,
}: {
  workspaceId: string;
  sessionId: string | null | undefined;
  ownerId: string | null;
  db?: AssignmentDb;
}) {
  if (!sessionId || !ownerId) {
    return;
  }

  await db.escalation.updateMany({
    where: {
      workspaceId,
      sessionId,
      status: { in: ["PENDING", "ACCEPTED"] },
      assigneeId: null,
    },
    data: {
      assigneeId: ownerId,
      assigneeIds: [ownerId],
      status: "ACCEPTED",
      acceptedAt: new Date(),
    },
  });

  const events = await db.sessionEvent.findMany({
    where: { workspaceId, sessionId, type: "TICKET_CREATED" },
    select: { metadata: true },
    take: 25,
  });

  const sessionTicketIds = events
    .map((event) => {
      if (
        event.metadata &&
        typeof event.metadata === "object" &&
        !Array.isArray(event.metadata)
      ) {
        const id = (event.metadata as Record<string, unknown>).ticketId;
        return typeof id === "string" ? id : null;
      }
      return null;
    })
    .filter((id): id is string => Boolean(id));

  if (sessionTicketIds.length > 0) {
    await db.ticket.updateMany({
      where: {
        id: { in: sessionTicketIds },
        workspaceId,
        assigneeId: null,
        status: { in: ["OPEN", "IN_PROGRESS"] },
      },
      data: { assigneeId: ownerId },
    });
  }
}
