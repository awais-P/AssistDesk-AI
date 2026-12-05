import { createNotification } from "./notifications";
import { prisma } from "./prisma";
import { publishConversationEvent } from "./realtime";
import { appendSessionMessage, recordSessionEvent } from "./session-lifecycle";

/**
 * Tickets from chat (required feature, 6 Dec). When a customer orders or asks for
 * something in chat, the AI opens a ticket (create_ticket / create_sales_ticket) linked
 * to that chat and gives the customer the reference. From then on:
 *
 *  - the team's replies on the ticket go back into that chat, headed with the ticket
 *    reference (and by email too when the customer gave one);
 *  - what the customer writes in the chat after a team reply is added to the ticket,
 *    so the team sees the answer where they work;
 *  - the customer (or the AI for them) can ask about the ticket by its reference and
 *    hears the team's latest reply.
 */

export function ticketReferenceOf(prefix: string | null | undefined, ticketNumber: number) {
  return `${prefix ?? "AD"}-${ticketNumber}`;
}

/** The chat line the customer sees for a team reply on their ticket. */
export function ticketReplyChatText(reference: string, content: string) {
  return `Update on your ticket ${reference}:\n\n${content.trim()}`;
}

/** Channels that keep one thread per customer, so a reply can still arrive after the chat ended. */
const PERSISTENT_CHANNELS = new Set(["WHATSAPP", "SLACK"]);

export type TicketChatDelivery =
  | { status: "SENT"; sessionId: string; channel: string }
  | { status: "NOT_LINKED" | "CHAT_ENDED" }
  | { status: "FAILED"; sessionId: string; error: string };

/**
 * Sends a team member's ticket reply to the chat the ticket came from. The chat stays
 * with the AI (a ticket update is not a takeover); the message carries the member's
 * name and picture.
 */
export async function relayTicketReplyToChat({
  ticketId,
  content,
  author,
}: {
  ticketId: string;
  content: string;
  author: { id: string; fullName: string; avatarUrl?: string | null };
}): Promise<TicketChatDelivery> {
  const ticket = await prisma.ticket.findUnique({
    where: { id: ticketId },
    select: {
      id: true,
      workspaceId: true,
      ticketNumber: true,
      inbox: { select: { ticketPrefix: true } },
      session: { select: { id: true, status: true, channel: true, contactId: true, workspaceId: true } },
    },
  });
  const chat = ticket?.session;

  if (!ticket || !chat || chat.workspaceId !== ticket.workspaceId) {
    return { status: "NOT_LINKED" };
  }

  const reference = ticketReferenceOf(ticket.inbox?.ticketPrefix, ticket.ticketNumber);
  const text = ticketReplyChatText(reference, content);
  const { deliverAgentMessageToChannel } = await import("./integrations/channel-outbound");

  try {
    if (chat.status === "CLOSED") {
      // A website chat that ended can't be reached (the reply still goes by email);
      // WhatsApp and Slack keep the thread, so the reply is sent there.
      if (!PERSISTENT_CHANNELS.has(chat.channel)) {
        return { status: "CHAT_ENDED" };
      }

      const sent = await deliverAgentMessageToChannel(chat.id, text);

      if (sent.status === "FAILED") {
        return { status: "FAILED", sessionId: chat.id, error: sent.error ?? "The channel did not accept the message." };
      }
    } else {
      await appendSessionMessage({
        sessionId: chat.id,
        workspaceId: chat.workspaceId,
        sender: "AGENT",
        content: text,
        authorName: author.fullName,
        authorAvatarUrl: author.avatarUrl ?? null,
      });
      const sent = await deliverAgentMessageToChannel(chat.id, text);

      if (sent.status === "FAILED") {
        return { status: "FAILED", sessionId: chat.id, error: sent.error ?? "The channel did not accept the message." };
      }
    }

    await recordSessionEvent({
      workspaceId: chat.workspaceId,
      sessionId: chat.id,
      contactId: chat.contactId,
      type: "TICKET_REPLY",
      detail: `${author.fullName} replied on ticket ${reference}; the reply was sent to this chat.`,
      metadata: { ticketId: ticket.id },
    });
    publishConversationEvent({ workspaceId: chat.workspaceId, sessionId: chat.id, type: "session" });
    return { status: "SENT", sessionId: chat.id, channel: chat.channel };
  } catch (error) {
    return { status: "FAILED", sessionId: chat.id, error: error instanceof Error ? error.message : "Could not send to the chat." };
  }
}

/**
 * A customer message in a chat whose ticket the team has answered: added to the
 * ticket as the customer's reply (a resolved ticket reopens), and the team is told.
 * Returns the ticket it was added to, or null.
 */
export async function mirrorCustomerMessageToTicket({
  sessionId,
  content,
  authorName,
}: {
  sessionId: string;
  content: string;
  authorName?: string | null;
}) {
  const text = content.trim();

  if (!text) {
    return null;
  }

  // The most recent ticket from this chat that the team has replied on.
  const ticket = await prisma.ticket.findFirst({
    where: { sessionId, status: { not: "CLOSED" }, messages: { some: { sender: "AGENT" } } },
    orderBy: { updatedAt: "desc" },
    select: {
      id: true,
      workspaceId: true,
      ticketNumber: true,
      status: true,
      requesterName: true,
      inbox: { select: { ticketPrefix: true } },
    },
  });

  if (!ticket) {
    return null;
  }

  const reopened = ticket.status === "RESOLVED";
  const reference = ticketReferenceOf(ticket.inbox?.ticketPrefix, ticket.ticketNumber);

  await prisma.$transaction([
    prisma.ticketMessage.create({
      data: {
        workspaceId: ticket.workspaceId,
        ticketId: ticket.id,
        sender: "USER",
        content: text.slice(0, 4000),
        authorName: authorName ?? ticket.requesterName,
      },
    }),
    prisma.ticket.update({
      where: { id: ticket.id },
      data: reopened ? { status: "OPEN" } : { updatedAt: new Date() },
      select: { id: true },
    }),
  ]);

  await createNotification({
    workspaceId: ticket.workspaceId,
    type: "TICKET_REPLY",
    title: `${reopened ? "Reopened: " : ""}customer replied in chat on ticket ${reference}`,
    body: text.replace(/\s+/g, " ").slice(0, 140),
    link: `/dashboard/tickets/${ticket.id}`,
    dedupeMinutes: 2,
  });

  return { ticketId: ticket.id, reference, reopened };
}
