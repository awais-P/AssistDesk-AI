import { notFound, redirect } from "next/navigation";
import { getCurrentSession } from "@/src/lib/auth";
import { can } from "@/src/lib/permissions";
import { prisma } from "@/src/lib/prisma";
import { loadWorkspaceSalesTicketConfig } from "@/src/lib/sales-ticket-settings";
import { parseTicketCustomFieldValues } from "@/src/lib/sales-tickets";
import { TicketDetailWorkspace } from "@/src/components/dashboard/ticket-detail-workspace";

type TicketDetailPageProps = {
  params: Promise<{
    id: string;
  }>;
};

function resolveTimeZone(timeZone: string | null | undefined) {
  if (!timeZone) {
    return "UTC";
  }

  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return timeZone;
  } catch {
    return "UTC";
  }
}

export default async function TicketDetailPage({
  params,
}: TicketDetailPageProps) {
  const [{ id }, session] = await Promise.all([
    params,
    getCurrentSession(),
  ]);

  if (!session) {
    redirect("/login");
  }

  const [ticket, cannedResponses, users, tags, settings, salesConfig] = await Promise.all([
    prisma.ticket.findFirst({
      where: {
        id,
        workspaceId: session.user.workspaceId,
      },
      select: {
        id: true,
        ticketNumber: true,
        subject: true,
        previewText: true,
        requesterName: true,
        requesterEmail: true,
        requesterPhone: true,
        contact: {
          select: {
            id: true,
            name: true,
            email: true,
            phone: true,
          },
        },
        session: { select: { id: true, channel: true, status: true } },
        source: true,
        type: true,
        status: true,
        customStatus: true,
        customFields: true,
        priority: true,
        createdAt: true,
        updatedAt: true,
        inbox: {
          select: {
            id: true,
            name: true,
            emailPrefix: true,
          },
        },
        assignee: {
          select: {
            id: true,
            fullName: true,
            email: true,
          },
        },
        ticketTags: {
          select: {
            tag: {
              select: {
                id: true,
                name: true,
                color: true,
              },
            },
          },
        },
        messages: {
          select: {
            id: true,
            sender: true,
            content: true,
            authorName: true,
            deliveryStatus: true,
            deliveryError: true,
            createdAt: true,
          },
          orderBy: {
            createdAt: "asc",
          },
          take: 100,
        },
        logs: {
          select: {
            id: true,
            action: true,
            status: true,
            model: true,
            tokens: true,
            durationMs: true,
            summary: true,
            createdAt: true,
          },
          orderBy: {
            createdAt: "desc",
          },
          take: 50,
        },
      },
    }),
    prisma.cannedResponse.findMany({
      where: {
        workspaceId: session.user.workspaceId,
      },
      select: {
        id: true,
        title: true,
        body: true,
      },
      orderBy: {
        createdAt: "desc",
      },
      take: 50,
    }),
    prisma.user.findMany({
      where: {
        workspaceId: session.user.workspaceId,
        isActive: true,
      },
      orderBy: {
        fullName: "asc",
      },
      select: {
        id: true,
        fullName: true,
        email: true,
      },
    }),
    prisma.tag.findMany({
      where: {
        workspaceId: session.user.workspaceId,
      },
      orderBy: {
        name: "asc",
      },
      select: {
        id: true,
        name: true,
        color: true,
      },
    }),
    prisma.workspaceSetting.findUnique({
      where: {
        workspaceId: session.user.workspaceId,
      },
      select: {
        timezone: true,
      },
    }),
    loadWorkspaceSalesTicketConfig(session.user.workspaceId),
  ]);

  if (!ticket) {
    notFound();
  }

  return (
    <TicketDetailWorkspace
      currentUser={{
        id: session.user.id,
        fullName: session.user.fullName,
        email: session.user.email,
      }}
      ticket={{
        id: ticket.id,
        ticketNumber: ticket.ticketNumber,
        subject: ticket.subject,
        previewText: ticket.previewText,
        requesterName: ticket.requesterName,
        requesterEmail: ticket.requesterEmail,
        requesterPhone: ticket.requesterPhone,
        contact: ticket.contact,
        session: ticket.session,
        source: ticket.source,
        type: ticket.type,
        status: ticket.status,
        customStatus: ticket.customStatus,
        customFields: parseTicketCustomFieldValues(ticket.customFields),
        priority: ticket.priority,
        createdAt: ticket.createdAt.toISOString(),
        updatedAt: ticket.updatedAt.toISOString(),
        inbox: ticket.inbox
          ? {
              id: ticket.inbox.id,
              name: ticket.inbox.name,
              emailPrefix: ticket.inbox.emailPrefix,
            }
          : null,
        assignee: ticket.assignee
          ? {
              id: ticket.assignee.id,
              fullName: ticket.assignee.fullName,
              email: ticket.assignee.email,
            }
          : null,
        tags: ticket.ticketTags.map((item) => ({
          id: item.tag.id,
          name: item.tag.name,
          color: item.tag.color,
        })),
        messages: ticket.messages.map((message) => ({
          id: message.id,
          sender: message.sender,
          content: message.content,
          authorName: message.authorName,
          deliveryStatus: message.deliveryStatus,
          deliveryError: message.deliveryError,
          createdAt: message.createdAt.toISOString(),
        })),
        logs: ticket.logs.map((log) => ({
          id: log.id,
          action: log.action,
          status: log.status,
          model: log.model,
          tokens: log.tokens,
          durationMs: log.durationMs,
          summary: log.summary,
          createdAt: log.createdAt.toISOString(),
        })),
      }}
      cannedResponses={cannedResponses.map((item) => ({
        id: item.id,
        title: item.title,
        body: item.body,
      }))}
      users={users}
      tags={tags}
      salesStatuses={salesConfig.statuses}
      canConfigureSales={can(session.user, "agents.manage")}
      timeZone={resolveTimeZone(settings?.timezone)}
    />
  );
}
