import { createNotification } from "../notifications";
import { Prisma } from "@/app/generated/prisma/client";
import { type ContactIdentity, resolveContact } from "../contacts";
import { generateSessionReply, loadAgentForReplies } from "../conversation-runtime";
import { extractContactDetails } from "../lead-form";
import { evaluateLeadCapture } from "../leads";
import { checkInboundEscalation } from "../escalation";
import { prisma } from "../prisma";
import { RATE_LIMITS, consumeRateLimit } from "../rate-limit";
import {
  appendSessionMessage,
  getOrStartChannelSession,
  recordSessionEvent,
} from "../session-lifecycle";

type InboundChannel = "SLACK" | "WHATSAPP";

type InboundIntegration = {
  id: string;
  workspaceId: string;
  agentId: string | null;
  name: string;
};

const RATE_LIMIT_NOTICE =
  "You're sending messages very quickly. Please wait a minute and try again.";

/**
 * Handles one inbound Slack/WhatsApp message (Module 5 on persistent channels):
 * identifies the customer, continues or starts the conversation session (applying
 * the channel's idle policy), rate-limits it, stores the message and replies with
 * the AI agent, including memory from the customer's other channels.
 */

/**
 * WhatsApp has no pre-chat form, so the customer's email is asked for in the chat. An email
 * typed in the chat joins the customer record (see handleChannelInbound), which links this WhatsApp chat to
 * their emails and website chats.
 */
export const WHATSAPP_ASK_EMAIL =
  "We do not have this customer's email address yet. After answering their message, politely ask once for their email address, so we can send confirmations and recognise them on our website and by email. Do not ask again if you already asked earlier in this conversation or they did not want to share it, and never hold back help until they share it.";

/** The extra system prompt for a channel reply: on WhatsApp, ask for a missing email. */
export function channelReplyPrompt(
  extraSystemPrompt: string | null | undefined,
  channel: "SLACK" | "WHATSAPP",
  emailKnown: boolean,
) {
  const parts = [extraSystemPrompt, channel === "WHATSAPP" && !emailKnown ? WHATSAPP_ASK_EMAIL : null];
  return parts.filter(Boolean).join(" ") || undefined;
}

export async function handleChannelInbound({
  integration,
  channel,
  conversationKey,
  externalMessageId,
  identity,
  customerName,
  customerPhone,
  text,
  attachments,
  extraSystemPrompt,
  deliver,
}: {
  integration: InboundIntegration;
  channel: InboundChannel;
  conversationKey: string;
  externalMessageId: string;
  identity: ContactIdentity;
  customerName: string | null;
  customerPhone?: string | null;
  text: string;
  attachments?: Array<{ url: string; name: string; mimeType: string; size: number }>;
  extraSystemPrompt?: string | null;
  deliver: (reply: string) => Promise<void>;
}) {
  // Provider retries: skip before touching sessions if we already stored this message.
  const duplicate = await prisma.chatMessage.findUnique({
    where: { externalId: externalMessageId },
    select: { id: true },
  });

  if (duplicate) {
    return { status: "duplicate" as const };
  }

  const contact = await resolveContact(
    integration.workspaceId,
    { ...identity, name: identity.name ?? customerName },
    channel,
  );
  const { session } = await getOrStartChannelSession({
    workspaceId: integration.workspaceId,
    channel,
    integrationId: integration.id,
    externalId: conversationKey,
    contactId: contact?.id ?? null,
    customerName,
    customerPhone: customerPhone ?? null,
  });

  if (contact && session.contactId !== contact.id) {
    await prisma.chatSession.update({
      where: { id: session.id },
      data: { contactId: contact.id, customerName: customerName ?? session.customerName },
      select: { id: true },
    });
  }

  const limit = await consumeRateLimit(
    `channel:${integration.id}:${conversationKey}`,
    RATE_LIMITS.channelMessagePerConversation,
  );

  if (!limit.allowed) {
    await recordSessionEvent({
      workspaceId: integration.workspaceId,
      sessionId: session.id,
      contactId: contact?.id ?? null,
      type: "RATE_LIMITED",
      detail: `More than ${RATE_LIMITS.channelMessagePerConversation.limit} ${channel === "SLACK" ? "Slack" : "WhatsApp"} messages in a minute.`,
      metadata: { scope: "channel-conversation", channel },
    });

    // Tell the customer once per window instead of silently dropping messages.
    if (limit.count === limit.limit + 1) {
      await deliver(RATE_LIMIT_NOTICE).catch(() => undefined);
    }

    return { status: "rate-limited" as const };
  }

  try {
    await appendSessionMessage({
      sessionId: session.id,
      workspaceId: integration.workspaceId,
      sender: "USER",
      content: text.slice(0, 4000),
      attachments: attachments && attachments.length > 0 ? attachments : undefined,
      authorName: customerName,
      externalId: externalMessageId,
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { status: "duplicate" as const };
    }

    throw error;
  }

  await prisma.integration.update({
    where: { id: integration.id },
    data: { lastSyncedAt: new Date() },
    select: { id: true },
  });

  // Module 8 FE-2: an email typed in the chat joins the customer record, and buying
  // intent from a reachable customer creates (or updates) their lead.
  let emailKnown = Boolean(contact?.email || session.customerEmail);

  try {
    const typed = extractContactDetails(text);
    emailKnown ||= Boolean(typed.email);

    if (typed.email && contact && !contact.email) {
      await resolveContact(integration.workspaceId, { ...identity, email: typed.email }, channel);
      await prisma.chatSession.update({
        where: { id: session.id },
        data: { customerEmail: typed.email },
        select: { id: true },
      });
    }

    const leadSession = await prisma.chatSession.findUnique({
      where: { id: session.id },
      select: {
        id: true,
        workspaceId: true,
        channel: true,
        chatbotId: true,
        contactId: true,
        leadState: true,
        customerName: true,
        customerEmail: true,
        customerPhone: true,
      },
    });

    if (leadSession) {
      await evaluateLeadCapture({ session: leadSession, message: text, agentId: integration.agentId });
    }
  } catch (error) {
    console.error(`[${channel.toLowerCase()}] Lead capture failed:`, error);
  }

  // Module 9 FE-1/FE-3: escalation triggers run before the AI answers.
  const trigger = await checkInboundEscalation({ workspaceId: integration.workspaceId, sessionId: session.id, text });

  if (trigger.escalated) {
    if (trigger.noticeMessage) {
      await deliver(trigger.noticeMessage.content).catch((error) =>
        console.error(`[${channel.toLowerCase()}] Failed to deliver hand-over notice:`, error),
      );
    }

    return { status: "human" as const };
  }

  if (session.status === "ESCALATED") {
    return { status: "human" as const };
  }

  if (!integration.agentId) {
    return { status: "no-agent" as const };
  }

  const agent = await loadAgentForReplies(integration.agentId);

  if (!agent || agent.status !== "ACTIVE") {
    return { status: "agent-inactive" as const };
  }

  const result = await generateSessionReply({
    sessionId: session.id,
    workspaceId: integration.workspaceId,
    agent,
    channel,
    extraSystemPrompt: channelReplyPrompt(extraSystemPrompt, channel, emailKnown),
    logAction: `${channel}_REPLY`,
    logSummary: `${channel === "SLACK" ? "Slack" : "WhatsApp"} reply generated via ${integration.name}.`,
  });

  if (!result) {
    return { status: "no-message" as const };
  }

  try {
    await deliver(result.message.content);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[${channel.toLowerCase()}] Failed to deliver reply: ${message}`);

    await prisma.automationLog.create({
      data: {
        workspaceId: integration.workspaceId,
        agentId: agent.id,
        action: `${channel}_DELIVERY`,
        status: "FAILED",
        summary: `Reply could not be delivered: ${message}`.slice(0, 500),
      },
    });

    await createNotification({
      workspaceId: integration.workspaceId,
      type: "CHANNEL_DELIVERY_FAILED",
      severity: "ERROR",
      title: `${channel === "SLACK" ? "Slack" : "WhatsApp"} reply could not be delivered`,
      body: `${integration.name}: ${message}`.slice(0, 300),
      link: "/dashboard/integrations",
      dedupeMinutes: 30,
    });

    return { status: "delivery-failed" as const };
  }

  return { status: "replied" as const };
}
