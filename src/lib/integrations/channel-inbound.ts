import { createNotification } from "../notifications";
import { Prisma } from "@/app/generated/prisma/client";
import { type ContactIdentity, resolveContact } from "../contacts";
import { generateSessionReply, loadAgentForReplies } from "../conversation-runtime";
import { extractContactDetails } from "../lead-form";
import { evaluateLeadCapture } from "../leads";
import { checkInboundEscalation } from "../escalation";
import { prisma } from "../prisma";
import { isWhatsAppTokenError } from "./whatsapp";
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

export const WHATSAPP_TOKEN_EXPIRED_TITLE = "WhatsApp access token expired or invalid";
export const WHATSAPP_TOKEN_EXPIRED_HELP =
  "Meta rejected the access token, so WhatsApp customers get no replies. In Meta Business Settings create a System User token with expiration Never (permissions whatsapp_business_messaging and whatsapp_business_management) and paste it in Integrations → WhatsApp.";

/**
 * A reply, notice or hand-over message could not be sent: logged, shown in the bell and,
 * when Meta rejected the access token, the connection is marked as failing with the fix.
 */
export async function reportDeliveryFailure({
  integration,
  channel,
  error,
  what,
  agentId = null,
}: {
  integration: InboundIntegration;
  channel: InboundChannel;
  error: unknown;
  what: string;
  agentId?: string | null;
}) {
  const message = error instanceof Error ? error.message : String(error);
  const label = channel === "SLACK" ? "Slack" : "WhatsApp";
  const tokenProblem = channel === "WHATSAPP" && isWhatsAppTokenError(error);
  console.error(`[${channel.toLowerCase()}] ${integration.name}: ${what} could not be sent: ${message}`);

  try {
    await prisma.automationLog.create({
      data: {
        workspaceId: integration.workspaceId,
        agentId,
        action: `${channel}_DELIVERY`,
        status: "FAILED",
        summary: `${what} could not be delivered: ${message}`.slice(0, 500),
      },
    });

    if (tokenProblem) {
      await prisma.integration.update({
        where: { id: integration.id },
        data: { status: "ERROR", statusMessage: WHATSAPP_TOKEN_EXPIRED_HELP },
        select: { id: true },
      });
    }

    await createNotification({
      workspaceId: integration.workspaceId,
      type: tokenProblem ? "CHANNEL_TOKEN_EXPIRED" : "CHANNEL_DELIVERY_FAILED",
      severity: "ERROR",
      title: tokenProblem ? WHATSAPP_TOKEN_EXPIRED_TITLE : `${label} reply could not be delivered`,
      body: (tokenProblem ? `${integration.name}: ${WHATSAPP_TOKEN_EXPIRED_HELP}` : `${integration.name}: ${message}`).slice(0, 300),
      link: "/dashboard/integrations",
      dedupeMinutes: 30,
    });
  } catch (reportError) {
    console.error(`[${channel.toLowerCase()}] Could not record the delivery failure:`, reportError);
  }
}

/** A message got no AI reply: the server log says why, so it is never silent. */
function logNoReply(integration: InboundIntegration, channel: InboundChannel, why: string) {
  console.info(`[${channel.toLowerCase()}] ${integration.name}: no AI reply sent: ${why}.`);
}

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
      await deliver(RATE_LIMIT_NOTICE).catch((error) =>
        reportDeliveryFailure({ integration, channel, error, what: "The slow-down notice" }),
      );
    }

    logNoReply(integration, channel, "the customer sent too many messages in a minute");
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
        reportDeliveryFailure({ integration, channel, error, what: "The hand-over notice" }),
      );
    }

    logNoReply(integration, channel, `the conversation was handed to the team (${trigger.decision?.trigger ?? "escalation"})`);
    return { status: "human" as const };
  }

  if (session.status === "ESCALATED") {
    logNoReply(
      integration,
      channel,
      "the conversation is with the team (escalated); reply from Escalations or Chats, or hand it back to the AI there",
    );
    return { status: "human" as const };
  }

  if (!integration.agentId) {
    logNoReply(integration, channel, "no AI agent is chosen for this connection (Integrations)");
    return { status: "no-agent" as const };
  }

  const agent = await loadAgentForReplies(integration.agentId);

  if (!agent || agent.status !== "ACTIVE") {
    logNoReply(integration, channel, "the chosen AI agent is not active (AI Agents)");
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
    logNoReply(integration, channel, "the AI produced no reply (for example the plan's monthly AI replies are used up)");
    return { status: "no-message" as const };
  }

  try {
    await deliver(result.message.content);
  } catch (error) {
    await reportDeliveryFailure({ integration, channel, error, what: "The reply", agentId: agent.id });
    return { status: "delivery-failed" as const };
  }

  // A working send clears an earlier "token expired" warning on the connection.
  await prisma.integration
    .updateMany({ where: { id: integration.id, status: "ERROR" }, data: { status: "CONNECTED", statusMessage: null } })
    .catch(() => undefined);

  return { status: "replied" as const };
}
