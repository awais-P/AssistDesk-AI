import { prisma } from "./prisma";

/**
 * Live pages (dashboard data that keeps changing): a fingerprint per area made of the
 * latest change time and the number of rows. Two equal stamps mean nothing a page shows
 * has changed, so it doesn't need to reload. Every query is an indexed aggregate.
 */
export type LiveScope =
  | { kind: "tickets" }
  | { kind: "ticket"; id: string }
  | { kind: "leads" }
  | { kind: "contacts" }
  | { kind: "appointments" }
  | { kind: "refunds" }
  | { kind: "logs" }
  | { kind: "overview" };

const SIMPLE = ["tickets", "leads", "contacts", "appointments", "refunds", "logs", "overview"] as const;

export function parseLiveScope(raw: string | null): LiveScope | null {
  if (!raw) return null;
  if ((SIMPLE as readonly string[]).includes(raw)) return { kind: raw as (typeof SIMPLE)[number] };
  const ticket = /^ticket:([A-Za-z0-9_-]{1,40})$/.exec(raw);
  return ticket ? { kind: "ticket", id: ticket[1] } : null;
}

type Aggregate = { _count: { _all: number }; _max: Record<string, Date | null> };

function part(aggregate: Aggregate, field: string) {
  return `${aggregate._count._all}@${aggregate._max[field]?.getTime() ?? 0}`;
}

export async function liveStamp(workspaceId: string, scope: LiveScope): Promise<string> {
  const where = { workspaceId };

  switch (scope.kind) {
    case "tickets": {
      const [tickets, messages] = await Promise.all([
        prisma.ticket.aggregate({ where, _count: { _all: true }, _max: { updatedAt: true } }),
        prisma.ticketMessage.aggregate({ where, _count: { _all: true }, _max: { createdAt: true } }),
      ]);
      return `${part(tickets, "updatedAt")}|${part(messages, "createdAt")}`;
    }
    case "ticket": {
      const [ticket, messages] = await Promise.all([
        prisma.ticket.findFirst({ where: { id: scope.id, workspaceId }, select: { updatedAt: true } }),
        prisma.ticketMessage.aggregate({ where: { ticketId: scope.id, workspaceId }, _count: { _all: true }, _max: { createdAt: true } }),
      ]);
      return `${ticket?.updatedAt.getTime() ?? 0}|${part(messages, "createdAt")}`;
    }
    case "leads":
      return part(await prisma.lead.aggregate({ where, _count: { _all: true }, _max: { updatedAt: true } }), "updatedAt");
    case "contacts":
      return part(await prisma.contact.aggregate({ where, _count: { _all: true }, _max: { updatedAt: true } }), "updatedAt");
    case "appointments":
      return part(await prisma.appointment.aggregate({ where, _count: { _all: true }, _max: { updatedAt: true } }), "updatedAt");
    case "refunds":
      return part(await prisma.refundRequest.aggregate({ where, _count: { _all: true }, _max: { updatedAt: true } }), "updatedAt");
    case "logs":
      return part(await prisma.automationLog.aggregate({ where, _count: { _all: true }, _max: { createdAt: true } }), "createdAt");
    case "overview": {
      const [tickets, chats, leads, escalations] = await Promise.all([
        prisma.ticket.aggregate({ where, _count: { _all: true }, _max: { updatedAt: true } }),
        prisma.chatSession.aggregate({ where, _count: { _all: true }, _max: { lastActivityAt: true } }),
        prisma.lead.aggregate({ where, _count: { _all: true }, _max: { updatedAt: true } }),
        prisma.escalation.aggregate({ where, _count: { _all: true }, _max: { updatedAt: true } }),
      ]);
      return [part(tickets, "updatedAt"), part(chats, "lastActivityAt"), part(leads, "updatedAt"), part(escalations, "updatedAt")].join("|");
    }
  }
}
