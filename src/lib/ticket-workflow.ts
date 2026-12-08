import { after } from "next/server";
import { syncAssignmentFromTicket } from "./assignment-sync";
import { aiReplyAllowed } from "./billing";
import { checkTicketEscalation, findOpenEscalation } from "./escalation";
import { createNotification } from "./notifications";
import { ensureAgentAutomationDefaults } from "./agent-automations";
import { describeBlockMatch, matchBlockList, parseBlockList } from "./ticket-rules";
import { estimateTokenUsage, hydrateKnowledgeSources } from "./knowledge-runtime";
import { mergeAgentKnowledgeSources } from "./knowledge-agents";
import { type ConversationTurn, generateAgentReply, toRuntimeAgent } from "./llm-runtime";
import { applyCannedVariables, formatTicketLabel } from "./canned-variables";
import { sendTicketReplyEmail } from "./mailer";
import { prisma } from "./prisma";
import { recordSessionEvent } from "./session-lifecycle";
import { buildContactContext } from "./session-memory";
import { runAgentReply } from "./agent-engine/run-agent";
import { safeTimeZone } from "./analytics-math";
import { loadAgentToolset } from "./tools/registry";

function normalize(value: string | null | undefined) {
  return (value || "").trim().toLowerCase();
}

function buildTicketContext(ticket: {
  subject: string;
  previewText: string | null;
  requesterName: string | null;
  requesterEmail: string | null;
}) {
  return [
    ticket.subject,
    ticket.previewText,
    ticket.requesterName,
    ticket.requesterEmail,
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * "Set Priority" automation: a rule-based classifier on purpose (instant, free, the same
 * result every time, easy to explain). The AI model is kept for replies.
 */
export function classifyPriority(value: string) {
  const content = normalize(value);

  if (
    /\b(urgent|immediately|asap|critical|outage|down|security|breach|cannot login|locked out)\b/.test(
      content,
    )
  ) {
    return "URGENT" as const;
  }

  if (
    /\b(high|error|bug|broken|refund|payment|invoice|unable|failed|cannot access|damaged|missing|not delivered|wrong item)\b/.test(
      content,
    )
  ) {
    return "HIGH" as const;
  }

  if (/\b(question|follow up|clarify|schedule|request|delivery|order)\b/.test(content)) {
    return "MEDIUM" as const;
  }

  return "LOW" as const;
}

/** "Set Tags" automation: tags from keywords in the ticket (rule-based, like Set Priority). */
export function deriveTagNames(value: string) {
  const content = normalize(value);
  const tagMap: Array<{ name: string; pattern: RegExp }> = [
    { name: "billing", pattern: /\b(billing|invoice|payment|refund|charge)\b/ },
    { name: "technical", pattern: /\b(error|bug|issue|technical|broken|failed)\b/ },
    { name: "account", pattern: /\b(account|login|password|access|locked)\b/ },
    { name: "delivery", pattern: /\b(delivery|delivered|deliver|rider|courier|shipping|shipment|parcel|late)\b/ },
    { name: "order", pattern: /\b(order|orders|item|items|product|purchase|cart)\b/ },
    { name: "sales", pattern: /\b(quote|pricing|sales|demo)\b/ },
    { name: "urgent", pattern: /\b(urgent|asap|critical|immediately)\b/ },
  ];

  return tagMap
    .filter((entry) => entry.pattern.test(content))
    .map((entry) => entry.name);
}

async function ensureTagAssignments(workspaceId: string, ticketId: string, names: string[]) {
  if (names.length === 0) {
    return [];
  }

  const uniqueNames = Array.from(new Set(names));

  const tags = await Promise.all(
    uniqueNames.map((name) =>
      prisma.tag.upsert({
        where: {
          workspaceId_name: {
            workspaceId,
            name,
          },
        },
        update: {},
        create: {
          workspaceId,
          name,
          color: "#f59e0b",
        },
      }),
    ),
  );

  await Promise.all(
    tags.map((tag) =>
      prisma.ticketTag.upsert({
        where: {
          ticketId_tagId: {
            ticketId,
            tagId: tag.id,
          },
        },
        update: {},
        create: {
          ticketId,
          tagId: tag.id,
        },
      }),
    ),
  );

  return tags;
}

async function resolveAssignedUser({
  workspaceId,
  currentAssigneeId,
  summary,
}: {
  workspaceId: string;
  currentAssigneeId: string | null;
  summary: string | null;
}) {
  const rawSummary = (summary || "").trim();

  if (rawSummary) {
    const matchingUser = await prisma.user.findFirst({
      where: {
        workspaceId,
        isActive: true,
        OR: [
          { id: rawSummary },
          { email: { equals: rawSummary, mode: "insensitive" } },
          { username: { equals: rawSummary, mode: "insensitive" } },
          { fullName: { equals: rawSummary, mode: "insensitive" } },
        ],
      },
      select: {
        id: true,
      },
    });

    if (matchingUser) {
      return matchingUser.id;
    }
  }

  if (currentAssigneeId) {
    return currentAssigneeId;
  }

  const fallbackUser = await prisma.user.findFirst({
    where: {
      workspaceId,
      isActive: true,
      role: {
        in: ["AGENT", "MANAGER", "ADMIN", "OWNER"],
      },
    },
    orderBy: {
      createdAt: "asc",
    },
    select: {
      id: true,
    },
  });

  return fallbackUser?.id ?? null;
}

export async function createAutomationLog(data: {
  workspaceId: string;
  ticketId: string;
  agentId?: string | null;
  action: string;
  status: string;
  model?: string | null;
  tokens?: number;
  durationMs?: number;
  summary?: string | null;
}) {
  await prisma.automationLog.create({
    data: {
      workspaceId: data.workspaceId,
      ticketId: data.ticketId,
      agentId: data.agentId || null,
      action: data.action,
      status: data.status,
      model: data.model || null,
      tokens: data.tokens ?? 0,
      durationMs: data.durationMs ?? 0,
      summary: data.summary || null,
    },
  });
}

const agentInclude = {
  knowledgeSources: {
    where: { status: { not: "DELETED" as const } },
    orderBy: { createdAt: "desc" as const },
  },
  knowledgeSourceLinks: {
    where: { source: { status: { not: "DELETED" as const } } },
    orderBy: { createdAt: "desc" as const },
    include: { source: true },
  },
};

/** Preferred active agent, else the inbox's active agent, else any active agent of the workspace. */
export async function findTicketAgent(
  ticket: { workspaceId: string; inboxId: string | null },
  preferredAgentId?: string | null,
) {
  const agent =
    (preferredAgentId
      ? await prisma.aIAgent.findFirst({
          where: { id: preferredAgentId, workspaceId: ticket.workspaceId, status: "ACTIVE" },
          omit: { apiKey: false },
          include: agentInclude,
        })
      : null) ||
    (ticket.inboxId
      ? await prisma.aIAgent.findFirst({
          where: { workspaceId: ticket.workspaceId, inboxId: ticket.inboxId, status: "ACTIVE" },
          omit: { apiKey: false },
          include: agentInclude,
        })
      : null) ||
    (await prisma.aIAgent.findFirst({
      where: { workspaceId: ticket.workspaceId, status: "ACTIVE" },
      omit: { apiKey: false },
      include: agentInclude,
    }));

  if (!agent) {
    return null;
  }

  const { knowledgeSourceLinks, ...rest } = agent;
  return {
    ...rest,
    knowledgeSources: mergeAgentKnowledgeSources(agent.knowledgeSources, knowledgeSourceLinks),
  };
}

type TicketAgent = NonNullable<Awaited<ReturnType<typeof findTicketAgent>>>;

type ReplyTicket = {
  id: string;
  workspaceId: string;
  ticketNumber: number;
  subject: string;
  previewText: string | null;
  requesterName: string | null;
  requesterEmail: string | null;
  contactId: string | null;
};

const TICKET_HISTORY_WINDOW = 12;

/**
 * AI answer for the latest customer email of a ticket (Module 5 on email): the
 * earlier emails of the thread are the conversation history, and the customer's
 * memory from chats on other channels is added, like in a chat session.
 */
async function generateTicketAiReply(ticket: ReplyTicket, agent: TicketAgent) {
  const startedAt = Date.now();

  // Module 3: the plan's monthly AI replies.
  if (!(await aiReplyAllowed(ticket.workspaceId))) {
    await createAutomationLog({
      workspaceId: ticket.workspaceId,
      ticketId: ticket.id,
      agentId: agent.id,
      action: "AI_RESPONSE",
      status: "SKIPPED",
      summary: "The plan's AI replies for this month are used up, so the team answers this ticket.",
    });
    return;
  }
  // SYSTEM messages are internal notes and low-confidence drafts: never shown to the model.
  const thread = await prisma.ticketMessage.findMany({
    where: { ticketId: ticket.id, sender: { not: "SYSTEM" } },
    orderBy: { createdAt: "desc" },
    take: TICKET_HISTORY_WINDOW + 1,
    select: { sender: true, content: true },
  });
  thread.reverse();

  const lastCustomerIndex = thread.findLastIndex((message) => message.sender === "USER");
  const question =
    lastCustomerIndex >= 0 ? thread[lastCustomerIndex].content : buildTicketContext(ticket);
  const history: ConversationTurn[] = (lastCustomerIndex >= 0 ? thread.slice(0, lastCustomerIndex) : thread).map(
    (message) => ({
      role: message.sender === "USER" ? ("user" as const) : ("assistant" as const),
      content: message.content,
    }),
  );
  const customer = ticket.contactId
    ? await buildContactContext({
        workspaceId: ticket.workspaceId,
        contactId: ticket.contactId,
        currentChannel: "EMAIL",
        excludeTicketId: ticket.id,
      })
    : null;

  const hydratedSources = await hydrateKnowledgeSources(
    agent.knowledgeSources.map((source) => ({
      id: source.id,
      title: source.title,
      type: source.type,
      status: source.status,
      sourceUrl: source.sourceUrl,
      rawText: source.rawText,
    })),
  );

  const memory = { customerContext: customer?.text ?? null };
  // Module 2: an agent with tools can act on emails too (no chat, so actions that need
  // the customer's confirmation are refused and offered via the team instead).
  const toolset = await loadAgentToolset(ticket.workspaceId, agent.id);
  const settings = toolset.tools.length > 0 ? await prisma.workspaceSetting.findUnique({ where: { workspaceId: ticket.workspaceId }, select: { timezone: true } }) : null;
  const response =
    toolset.tools.length > 0 && toolset.settings
      ? await runAgentReply({
          agent: { ...toRuntimeAgent(agent), id: agent.id },
          workspaceId: ticket.workspaceId,
          channel: "EMAIL",
          source: "EMAIL",
          question,
          history,
          sources: hydratedSources,
          memory,
          tools: toolset.tools,
          settings: toolset.settings,
          ctx: {
            workspaceId: ticket.workspaceId,
            sessionId: null,
            ticketId: ticket.id,
            contactId: ticket.contactId,
            channel: "EMAIL",
            // Replies go to the sender's address, so the requester counts as verified.
            verifiedIdentity: true,
            customer: { name: ticket.requesterName, email: ticket.requesterEmail, phone: null },
            timeZone: safeTimeZone(settings?.timezone ?? "UTC"),
            dryRun: false,
            triggeredBy: "MODEL",
          },
        })
      : await generateAgentReply({
          agent: toRuntimeAgent(agent),
          question,
          sources: hydratedSources,
          history,
          channel: "EMAIL",
          memory,
          workspaceId: ticket.workspaceId,
        });

  // An answer built from successful actions counts as confident even without a knowledge match.
  const agentic = response as Partial<{ toolCalls: number; status: string }>;
  const actedSuccessfully = (agentic.toolCalls ?? 0) > 0 && agentic.status === "COMPLETED";
  const isConfident = response.confidence >= agent.confidenceThreshold || actedSuccessfully;

  // Module 4 analytics store (email channel).
  await prisma.aiInteraction.create({
    data: {
      workspaceId: ticket.workspaceId,
      agentId: agent.id,
      ticketId: ticket.id,
      channel: "EMAIL",
      question: question.slice(0, 1000),
      latencyMs: Math.max(0, Math.round(response.latencyMs)),
      tokens: response.tokens,
      model: response.modelUsed,
      provider: response.providerUsed,
      confidence: response.confidence,
      grounded: response.usedSourceIds.length > 0,
      usedFallback: response.usedFallback,
      sourceIds: response.usedSourceIds,
    },
  });

  const aiMessage = await prisma.ticketMessage.create({
    data: {
      workspaceId: ticket.workspaceId,
      ticketId: ticket.id,
      sender: isConfident ? "AI" : "SYSTEM",
      content: isConfident
        ? response.reply
        : `AI confidence was too low for a full automatic answer.\n\n${response.reply}`,
    },
  });

  // Only confident answers are emailed; low-confidence drafts stay internal for a human.
  if (isConfident && !response.usedFallback) {
    await sendTicketReplyEmail({
      ticketId: ticket.id,
      ticketMessageId: aiMessage.id,
      content: response.reply,
    });
  }

  await createAutomationLog({
    workspaceId: ticket.workspaceId,
    ticketId: ticket.id,
    agentId: agent.id,
    action: "AI_RESPONSE",
    status: response.usedFallback ? "FALLBACK" : isConfident ? "SUCCESS" : "ESCALATED",
    model: agent.model,
    tokens: response.tokens,
    summary: `Confidence ${response.confidence.toFixed(2)} with provider ${agent.provider}${history.length ? `, ${history.length} earlier message(s) in the thread` : ""}${customer?.text ? ", customer memory from other channels" : ""}.`,
    durationMs: Date.now() - startedAt,
  });

  if (customer?.text && ticket.contactId) {
    await recordSessionEvent({
      workspaceId: ticket.workspaceId,
      contactId: ticket.contactId,
      type: "CONTEXT_CARRIED",
      detail: `Email reply on ticket #${ticket.ticketNumber} used the customer's memory${customer.carriedSessions.length ? ` from ${customer.carriedSessions.length} earlier conversation(s)` : ""}.`,
      metadata: {
        ticketId: ticket.id,
        fromSessions: customer.carriedSessions.map((session) => session.id),
        channels: [...new Set(customer.carriedSessions.map((session) => session.channel))],
      },
    });
  }

  if (!isConfident) {
    await createNotification({
      workspaceId: ticket.workspaceId,
      type: "AI_LOW_CONFIDENCE",
      severity: "WARNING",
      title: `Ticket #${ticket.ticketNumber} needs a human answer`,
      body: `The AI was not confident enough to reply to "${ticket.subject}".`,
      link: `/dashboard/tickets/${ticket.id}`,
    });
  }

  return { confident: isConfident };
}

/**
 * A customer replied by email to an existing ticket. If a human has already
 * answered on this ticket, they own it (like a chat in human takeover) and the AI
 * stays quiet; otherwise the AI answers the follow-up with the whole thread in mind.
 */
export async function processTicketFollowUp(ticketId: string, preferredAgentId?: string | null) {
  const ticket = await prisma.ticket.findUnique({ where: { id: ticketId } });

  if (!ticket || ticket.status === "CLOSED") {
    return { processed: false, reason: "Ticket not found or closed." };
  }

  const humanReplies = await prisma.ticketMessage.count({ where: { ticketId, sender: "AGENT" } });

  // Module 9: an upset or sensitive follow-up goes to the team instead of the AI, and
  // while an escalation is open the AI stays out of the ticket.
  if (humanReplies === 0) {
    const latest = await prisma.ticketMessage.findFirst({ where: { ticketId, sender: "USER" }, orderBy: { createdAt: "desc" }, select: { content: true } });
    const trigger = latest ? await checkTicketEscalation({ workspaceId: ticket.workspaceId, ticketId, text: latest.content }) : null;

    if (trigger?.escalated || (await findOpenEscalation(ticket.workspaceId, { ticketId }))) {
      await createAutomationLog({
        workspaceId: ticket.workspaceId,
        ticketId,
        action: "AI_RESPONSE",
        status: "SKIPPED",
        summary: "This ticket is escalated to the team, so the AI did not answer the follow-up.",
      });

      return { processed: false, reason: "Escalated to the team." };
    }
  }

  if (humanReplies > 0) {
    await createAutomationLog({
      workspaceId: ticket.workspaceId,
      ticketId,
      action: "AI_RESPONSE",
      status: "SKIPPED",
      summary: "A support agent is handling this ticket, so the AI did not answer the follow-up.",
    });

    return { processed: false, reason: "Handled by a human." };
  }

  const agent = await findTicketAgent(ticket, preferredAgentId);

  if (!agent) {
    return { processed: false, reason: "No active AI agent found." };
  }

  const automations = await ensureAgentAutomationDefaults(ticket.workspaceId, agent.id);

  if (!automations.some((automation) => automation.key === "ai-response" && automation.isEnabled)) {
    return { processed: false, reason: "AI responses are disabled." };
  }

  await generateTicketAiReply(ticket, agent);
  await prisma.ticket.update({
    where: { id: ticket.id },
    data: { status: "IN_PROGRESS" },
    select: { id: true },
  });

  return { processed: true, agentId: agent.id };
}

/**
 * FR-15.5: the inbox's chosen canned response, sent once to the customer when a new email
 * ticket arrives (for example "We received your request"). Stored as an automated reply
 * on the ticket, so an agent sees what the customer was told.
 */
export async function sendInboxAutoReply(ticket: {
  id: string;
  workspaceId: string;
  ticketNumber: number;
  subject: string;
  status: string;
  priority: string;
  requesterName: string | null;
  requesterEmail: string | null;
  createdAt: Date;
  inbox: { autoReplyEnabled: boolean; autoReplyTemplateId: string | null } | null;
}) {
  if (!ticket.inbox?.autoReplyEnabled || !ticket.inbox.autoReplyTemplateId || !ticket.requesterEmail) {
    return null;
  }

  const template = await prisma.cannedResponse.findFirst({
    where: { id: ticket.inbox.autoReplyTemplateId, workspaceId: ticket.workspaceId },
    select: { title: true, body: true },
  });

  if (!template?.body.trim()) {
    return null;
  }

  const content = applyCannedVariables(template.body, {
    customer_name: ticket.requesterName || "there",
    customer_email: ticket.requesterEmail,
    ticket_number: `#${ticket.ticketNumber}`,
    subject: ticket.subject,
    status: formatTicketLabel(ticket.status),
    priority: formatTicketLabel(ticket.priority),
    agent_name: "the support team",
    created_date: ticket.createdAt.toISOString().slice(0, 10),
  });
  const message = await prisma.ticketMessage.create({
    data: { workspaceId: ticket.workspaceId, ticketId: ticket.id, sender: "AI", authorName: "Auto-reply", content },
    select: { id: true },
  });
  const delivery = await sendTicketReplyEmail({ ticketId: ticket.id, ticketMessageId: message.id, content });

  await createAutomationLog({
    workspaceId: ticket.workspaceId,
    ticketId: ticket.id,
    action: "AUTO_REPLY",
    status: delivery.status === "SENT" ? "SUCCESS" : "FAILED",
    summary:
      delivery.status === "SENT"
        ? `Auto-reply "${template.title}" sent to ${ticket.requesterEmail}.`.slice(0, 500)
        : `Auto-reply "${template.title}" not delivered: ${delivery.error ?? delivery.status}`.slice(0, 500),
  });

  return { messageId: message.id, delivery };
}

type IncomingTicketOptions = {
  /**
   * Generate the AI reply after the response has been sent (dashboard-created tickets), so
   * the agent does not wait for the model. Priority, tags and assignment are rule-based and
   * still run inside the request.
   */
  deferAiReply?: boolean;
  /** Skip sending an automated ticket AI reply (e.g. tickets just created inside a live chat tool). */
  skipAiReply?: boolean;
  /** Prefer automations from the AI agent that created this ticket. */
  preferredAgentId?: string | null;
};

export async function processIncomingTicket(ticketId: string, options: IncomingTicketOptions = {}) {
  const workflowStart = Date.now();

  const ticket = await prisma.ticket.findUnique({
    where: {
      id: ticketId,
    },
    include: {
      inbox: true,
      assignee: true,
      ticketTags: true,
    },
  });

  if (!ticket) {
    return { processed: false, reason: "Ticket not found." };
  }

  // Module 9 FE-1 on email: an upset or sensitive email is escalated to the team, its
  // priority raised and the AI auto-reply skipped.
  const firstMessage = await prisma.ticketMessage.findFirst({ where: { ticketId: ticket.id, sender: "USER" }, orderBy: { createdAt: "asc" }, select: { content: true } });
  const emailBody = (firstMessage?.content ?? ticket.previewText ?? "").trim();
  // The subject counts once: many emails repeat it in the body.
  const escalationText = emailBody.toLowerCase().includes(ticket.subject.trim().toLowerCase()) ? emailBody : `${ticket.subject}. ${emailBody}`;
  const agent = await findTicketAgent(ticket, options.preferredAgentId);
  const automations = agent ? await ensureAgentAutomationDefaults(ticket.workspaceId, agent.id) : [];

  // The block list runs first: a blocked ticket is closed and nothing else happens to it
  // (no escalation, assignment or AI reply), whichever way it arrived (BUG-03).
  const blockRule = automations.find((automation) => automation.key === "block-list" && automation.isEnabled);
  const blocked = blockRule
    ? matchBlockList(parseBlockList(blockRule.summary), {
        email: ticket.requesterEmail,
        subject: ticket.subject,
        body: emailBody,
      })
    : null;

  const escalationCheck = blocked
    ? null
    : await checkTicketEscalation({ workspaceId: ticket.workspaceId, ticketId: ticket.id, text: escalationText });
  const escalated = escalationCheck?.escalated ? escalationCheck.escalation : null;

  // FR-15.5: acknowledge a new email at once, before the AI or a person answers.
  if (!blocked && ticket.source === "EMAIL") {
    await sendInboxAutoReply(ticket).catch((error) => console.warn("[auto-reply]", error));
  }

  if (!agent) {
    if (escalated?.assigneeId && !ticket.assigneeId) {
      await prisma.ticket.update({
        where: { id: ticket.id },
        data: { assigneeId: escalated.assigneeId },
        select: { id: true },
      });
    }

    await createAutomationLog({
      workspaceId: ticket.workspaceId,
      ticketId: ticket.id,
      action: "AGENT_ROUTING",
      status: "SKIPPED",
      summary: "No active AI agent is linked to this workspace or inbox.",
      durationMs: Date.now() - workflowStart,
    });

    return { processed: false, reason: "No active AI agent found." };
  }

  const context = buildTicketContext(ticket);
  const ticketUpdate: {
    priority?: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
    status?: "OPEN" | "IN_PROGRESS" | "RESOLVED" | "CLOSED";
    assigneeId?: string | null;
  } = {};

  // Tickets are assigned only by the "Assign To" automation; with it switched off they
  // stay unassigned for the team to pick up (BUG-05).
  const enabledAutomations = automations.filter(
    (automation) => automation.isEnabled && (!blocked || automation.key === "block-list"),
  );
  let deferredReply = false;

  for (const automation of enabledAutomations) {
    const startedAt = Date.now();

    if (automation.key === "set-priority") {
      const priority = classifyPriority(context);

      if (priority !== ticket.priority) {
        ticketUpdate.priority = priority;
      }

      await createAutomationLog({
        workspaceId: ticket.workspaceId,
        ticketId: ticket.id,
        agentId: agent.id,
        action: "SET_PRIORITY",
        status: "SUCCESS",
        model: agent.model,
        summary: `Priority classified as ${priority}.`,
        durationMs: Date.now() - startedAt,
      });
      continue;
    }

    if (automation.key === "set-tags") {
      const tags = await ensureTagAssignments(
        ticket.workspaceId,
        ticket.id,
        deriveTagNames(context),
      );

      await createAutomationLog({
        workspaceId: ticket.workspaceId,
        ticketId: ticket.id,
        agentId: agent.id,
        action: "SET_TAGS",
        status: tags.length > 0 ? "SUCCESS" : "SKIPPED",
        model: agent.model,
        summary:
          tags.length > 0
            ? `Applied tags: ${tags.map((tag) => tag.name).join(", ")}.`
            : "No matching tags were identified from the ticket content.",
        durationMs: Date.now() - startedAt,
      });
      continue;
    }

    if (automation.key === "assign-to") {
      const assigneeId = await resolveAssignedUser({
        workspaceId: ticket.workspaceId,
        currentAssigneeId:
          ticketUpdate.assigneeId ?? ticket.assigneeId ?? escalated?.assigneeId ?? null,
        summary: automation.summary,
      });

      if (assigneeId) {
        ticketUpdate.assigneeId = assigneeId;
      }

      await createAutomationLog({
        workspaceId: ticket.workspaceId,
        ticketId: ticket.id,
        agentId: agent.id,
        action: "ASSIGN_TO",
        status: assigneeId ? "SUCCESS" : "SKIPPED",
        model: agent.model,
        summary: assigneeId
          ? "Ticket was assigned to an active workspace member."
          : "No eligible assignee could be found.",
        durationMs: Date.now() - startedAt,
      });
      continue;
    }

    if (automation.key === "ai-response") {
      if (options.skipAiReply) {
        continue;
      }

      if (escalated) {
        await createAutomationLog({
          workspaceId: ticket.workspaceId,
          ticketId: ticket.id,
          agentId: agent.id,
          action: "AI_RESPONSE",
          status: "SKIPPED",
          model: agent.model,
          summary: `Escalated to the team instead of an AI reply: ${escalated.reason}`.slice(0, 500),
          durationMs: Date.now() - startedAt,
        });
        continue;
      }

      if (options.deferAiReply) {
        deferredReply = true;
        continue;
      }

      await generateTicketAiReply(ticket, agent);
      ticketUpdate.status = "IN_PROGRESS";
      continue;
    }

    if (automation.key === "block-list") {
      if (blocked) {
        ticketUpdate.status = "CLOSED";
      }

      await createAutomationLog({
        workspaceId: ticket.workspaceId,
        ticketId: ticket.id,
        agentId: agent.id,
        action: "BLOCK_LIST",
        status: blocked ? "SUCCESS" : "SKIPPED",
        model: agent.model,
        summary: blocked
          ? `Ticket closed without a reply: ${describeBlockMatch(blocked)}.`.slice(0, 500)
          : "No block-list rule matched this ticket.",
        durationMs: Date.now() - startedAt,
      });
      continue;
    }
  }

  // The escalation already raised the priority; the classifier must not lower it.
  if (escalated && ticketUpdate.priority) {
    const rank = { LOW: 0, MEDIUM: 1, HIGH: 2, URGENT: 3 } as const;
    if (rank[ticketUpdate.priority] < rank[escalated.priority]) {
      ticketUpdate.priority = escalated.priority;
    }
  }

  // Keep ticket & routed escalation assignees in sync even if assign-to is disabled.
  if (!ticketUpdate.assigneeId && !ticket.assigneeId && escalated?.assigneeId && !blocked) {
    ticketUpdate.assigneeId = escalated.assigneeId;
  }

  await prisma.ticket.update({
    where: {
      id: ticket.id,
    },
    data: ticketUpdate,
  });

  if (ticketUpdate.assigneeId) {
    await syncAssignmentFromTicket({
      workspaceId: ticket.workspaceId,
      ticketId: ticket.id,
      assigneeId: ticketUpdate.assigneeId,
      acceptOnAssign: false,
    }).catch(() => undefined);
  }

  // A blocked sender's ticket is closed and gets no AI reply.
  if (deferredReply && ticketUpdate.status !== "CLOSED") {
    const statusAfterRules = ticketUpdate.status ?? ticket.status;
    const job = () => runDeferredTicketReply(ticket.id, agent, statusAfterRules);

    try {
      after(job);
    } catch {
      // Outside a request scope (scripts, tests): run on the next tick instead.
      setTimeout(() => void job(), 0);
    }
  }

  await createAutomationLog({
    workspaceId: ticket.workspaceId,
    ticketId: ticket.id,
    agentId: agent.id,
    action: "INCOMING_WORKFLOW",
    status: "SUCCESS",
    model: agent.model,
    tokens: estimateTokenUsage(context),
    summary: `${enabledAutomations.length} enabled automation(s) were evaluated for this ticket.`,
    durationMs: Date.now() - workflowStart,
  });

  return {
    processed: true,
    agentId: agent.id,
  };
}

async function runDeferredTicketReply(ticketId: string, agent: TicketAgent, expectedStatus: string) {
  try {
    const ticket = await prisma.ticket.findUnique({
      where: { id: ticketId },
      include: { inbox: true, assignee: true, ticketTags: true },
    });

    // Deleted, or already handled by a person in the meantime.
    if (!ticket || ticket.status !== expectedStatus) {
      return;
    }

    await generateTicketAiReply(ticket, agent);
    // Only move it to In Progress if nobody changed the status while the model was working.
    await prisma.ticket.updateMany({
      where: { id: ticketId, status: expectedStatus as "OPEN" | "IN_PROGRESS" | "RESOLVED" | "CLOSED" },
      data: { status: "IN_PROGRESS" },
    });
  } catch (error) {
    console.error("[tickets] deferred AI reply failed", error);
  }
}
