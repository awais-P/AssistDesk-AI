import type { NextResponse } from "next/server";
import { type ApiContext, type ApiScope, apiError, authenticateApi, ok, pageResult, parsePage } from "./api-keys";
import { recordAudit } from "./audit";
import { isValidEmail } from "./auth";
import { checkLimit, limitMessage } from "./billing";
import { resolveContact } from "./contacts";
import { listEscalations } from "./escalation-queries";
import {
  extractKnowledgeSourceAgents,
  knowledgeSourceAgentInclude,
  parseJsonAgentIds,
  syncKnowledgeSourceAgents,
  validateWorkspaceAgents,
} from "./knowledge-agents";
import {
  deleteStoredKnowledgeFile,
  purgeKnowledgeSourceVectors,
  queueKnowledgeSourceProcessing,
} from "./knowledge-indexing";
import { captureLead } from "./leads";
import { prisma } from "./prisma";
import { assertPublicUrl } from "./safe-fetch";
import { TicketNumberConflictError, createTicketWithMessage } from "./ticket-create";
import { processIncomingTicket } from "./ticket-workflow";
import { clampMaxPages } from "./web-crawler";
import { MAX_WEBHOOKS_PER_WORKSPACE, loadEndpoint, loadEndpoints, parseEvents, serializeEndpoint } from "./webhook-admin";
import { generateWebhookSecret, storeWebhookSecret, validateWebhookUrl } from "./webhooks";

/**
 * Module 11 FE-2: the public REST API (/api/v1), for CRMs, help desks, e-commerce
 * back-ends and the business's own scripts. Every call is authenticated by an API key
 * with the right scope, rate limited per key, scoped to the key's workspace, and every
 * write is recorded in the audit log under the key's name.
 */

type Handler = (context: ApiContext, request: Request) => Promise<NextResponse>;

/** Wraps a handler with authentication, the scope check and JSON error handling. */
export function apiRoute(scope: ApiScope | null, handler: Handler) {
  return async (request: Request) => {
    const context = await authenticateApi(request, scope);

    if (!("keyId" in context)) {
      return context;
    }

    try {
      return await handler(context, request);
    } catch (error) {
      console.error("[api/v1] Request failed:", error);
      return apiError(500, "server_error", "Something went wrong on our side. Try again.");
    }
  };
}

async function readJson(request: Request) {
  try {
    const body = (await request.json()) as unknown;
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const cursorArgs = (cursor: string | null): { cursor?: { id: string }; skip?: number } => (cursor ? { cursor: { id: cursor }, skip: 1 } : {});

function audit(context: ApiContext, request: Request, action: string, summary: string, targetType: string, targetId: string) {
  return recordAudit({ workspaceId: context.workspaceId, actor: context.actor, action, category: "api", summary, targetType, targetId, request });
}

// ------------------------------------------------------------------ workspace

export async function describeKey(context: ApiContext) {
  const workspace = await prisma.workspace.findUnique({ where: { id: context.workspaceId }, select: { id: true, name: true } });
  return ok(context, { workspace, key: { name: context.keyName, scopes: context.scopes } });
}

// -------------------------------------------------------------------- tickets

const TICKET_STATUSES = ["OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED"];
const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"];

const ticketSelect = {
  id: true,
  ticketNumber: true,
  subject: true,
  status: true,
  priority: true,
  source: true,
  requesterName: true,
  requesterEmail: true,
  contactId: true,
  createdAt: true,
  updatedAt: true,
  inbox: { select: { ticketPrefix: true } },
  assignee: { select: { fullName: true } },
} as const;

function serializeTicket(ticket: { ticketNumber: number; inbox: { ticketPrefix: string | null } | null; assignee: { fullName: string } | null } & Record<string, unknown>) {
  const { inbox, assignee, ...rest } = ticket;
  return { ...rest, reference: `${inbox?.ticketPrefix ?? "T"}-${ticket.ticketNumber}`, assignee: assignee?.fullName ?? null };
}

export async function listTicketsApi(context: ApiContext, request: Request) {
  const url = new URL(request.url);
  const { limit, cursor } = parsePage(url);
  const status = url.searchParams.get("status");
  const email = url.searchParams.get("requester_email")?.toLowerCase();

  if (status && !TICKET_STATUSES.includes(status)) {
    return apiError(400, "invalid_status", `status must be one of ${TICKET_STATUSES.join(", ")}.`);
  }

  const rows = await prisma.ticket.findMany({
    where: { workspaceId: context.workspaceId, ...(status ? { status: status as never } : {}), ...(email ? { requesterEmail: email } : {}) },
    select: ticketSelect,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    ...cursorArgs(cursor),
  });
  const page = pageResult(rows, limit);
  return ok(context, { data: page.data.map(serializeTicket), nextCursor: page.nextCursor });
}

export async function getTicketApi(context: ApiContext, id: string) {
  const ticket = await prisma.ticket.findFirst({
    where: { id, workspaceId: context.workspaceId },
    select: {
      ...ticketSelect,
      messages: { orderBy: { createdAt: "asc" }, select: { id: true, sender: true, authorName: true, content: true, createdAt: true } },
    },
  });

  if (!ticket) {
    return apiError(404, "not_found", "No ticket with this id in your workspace.");
  }

  const { messages, ...rest } = ticket;
  return ok(context, {
    data: {
      ...serializeTicket(rest),
      // Internal team notes are never exposed.
      messages: messages.filter((message) => !message.content.startsWith("[[INTERNAL_NOTE]]")),
    },
  });
}

export async function createTicketApi(context: ApiContext, request: Request) {
  const body = await readJson(request);

  if (!body) {
    return apiError(400, "invalid_json", "Send a JSON object.");
  }

  const subject = text(body.subject, 200);
  const message = text(body.message, 10_000);
  const requesterEmail = text(body.requester_email, 254).toLowerCase();
  const requesterName = text(body.requester_name, 120) || null;
  const priority = body.priority === undefined ? "MEDIUM" : String(body.priority);

  if (!subject || !message) {
    return apiError(400, "missing_fields", "subject and message are required.");
  }

  if (requesterEmail && !isValidEmail(requesterEmail)) {
    return apiError(400, "invalid_email", "requester_email is not a valid email address.");
  }

  if (!PRIORITIES.includes(priority)) {
    return apiError(400, "invalid_priority", `priority must be one of ${PRIORITIES.join(", ")}.`);
  }

  let ticketId: string;

  try {
    ticketId = await createTicketWithMessage({
      workspaceId: context.workspaceId,
      subject,
      previewText: message.slice(0, 300),
      message,
      requesterEmail: requesterEmail || null,
      requesterName,
      priority: priority as never,
      source: "MANUAL",
    });
  } catch (error) {
    if (error instanceof TicketNumberConflictError) {
      return apiError(409, "conflict", error.message);
    }
    throw error;
  }

  // Same automations as any new ticket (priority, tags, escalation check, AI reply in the background).
  await processIncomingTicket(ticketId, { deferAiReply: true });
  await audit(context, request, "api.ticket_created", `${context.actor.name} created a ticket: ${subject}`, "ticket", ticketId);
  return getTicketApi(context, ticketId).then(async (response) => ok(context, await response.json(), 201));
}

export async function updateTicketApi(context: ApiContext, id: string, request: Request) {
  const body = await readJson(request);

  if (!body) {
    return apiError(400, "invalid_json", "Send a JSON object.");
  }

  const existing = await prisma.ticket.findFirst({
    where: { id, workspaceId: context.workspaceId },
    select: { id: true, status: true, priority: true },
  });

  if (!existing) {
    return apiError(404, "not_found", "No ticket with this id in your workspace.");
  }

  const data: Record<string, unknown> = {};

  if (body.status !== undefined) {
    const status = String(body.status);

    if (!TICKET_STATUSES.includes(status)) {
      return apiError(400, "invalid_status", `status must be one of ${TICKET_STATUSES.join(", ")}.`);
    }

    data.status = status;
  }

  if (body.priority !== undefined) {
    const priority = String(body.priority);

    if (!PRIORITIES.includes(priority)) {
      return apiError(400, "invalid_priority", `priority must be one of ${PRIORITIES.join(", ")}.`);
    }

    data.priority = priority;
  }

  const reply = text(body.reply, 10_000);

  if (body.reply !== undefined && !reply) {
    return apiError(400, "invalid_reply", "reply cannot be empty when provided.");
  }

  if (Object.keys(data).length === 0 && !reply) {
    return apiError(400, "missing_fields", "Provide status, priority, or reply.");
  }

  await prisma.$transaction(async (tx) => {
    if (reply) {
      await tx.ticketMessage.create({
        data: {
          ticketId: existing.id,
          workspaceId: context.workspaceId,
          sender: "AGENT",
          content: reply,
          authorName: context.actor.name,
        },
      });
      data.previewText = reply.slice(0, 300);
    }

    if (Object.keys(data).length > 0) {
      await tx.ticket.update({
        where: { id: existing.id },
        data: data as never,
        select: { id: true },
      });
    }
  });

  await audit(context, request, "api.ticket_updated", `${context.actor.name} updated ticket ${existing.id}`, "ticket", existing.id);
  return getTicketApi(context, existing.id);
}

// ------------------------------------------------------------------- contacts

const contactSelect = { id: true, name: true, email: true, phone: true, lastChannel: true, firstSeenAt: true, lastSeenAt: true } as const;

export async function listContactsApi(context: ApiContext, request: Request) {
  const url = new URL(request.url);
  const { limit, cursor } = parsePage(url);
  const email = url.searchParams.get("email")?.toLowerCase();
  const rows = await prisma.contact.findMany({
    where: { workspaceId: context.workspaceId, ...(email ? { email } : {}) },
    select: contactSelect,
    orderBy: [{ lastSeenAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    ...cursorArgs(cursor),
  });
  return ok(context, pageResult(rows, limit));
}

export async function upsertContactApi(context: ApiContext, request: Request) {
  const body = await readJson(request);

  if (!body) {
    return apiError(400, "invalid_json", "Send a JSON object.");
  }

  const email = text(body.email, 254).toLowerCase();
  const phone = text(body.phone, 40);
  const name = text(body.name, 120) || null;

  if (!email && !phone) {
    return apiError(400, "missing_fields", "email or phone is required.");
  }

  if (email && !isValidEmail(email)) {
    return apiError(400, "invalid_email", "email is not a valid email address.");
  }

  const contact = await resolveContact(context.workspaceId, { name, email: email || null, phone: phone || null }, "EMAIL");

  if (!contact) {
    return apiError(400, "invalid_contact", "These details could not be saved as a customer.");
  }

  await audit(context, request, "api.contact_saved", `${context.actor.name} saved the customer ${email || phone}`, "contact", contact.id);
  const saved = await prisma.contact.findUniqueOrThrow({ where: { id: contact.id }, select: contactSelect });
  return ok(context, { data: saved }, 201);
}

// ---------------------------------------------------------------------- leads

const leadSelect = { id: true, name: true, email: true, phone: true, company: true, status: true, source: true, score: true, intent: true, contactId: true, crmId: true, createdAt: true, lastActivityAt: true } as const;

export async function listLeadsApi(context: ApiContext, request: Request) {
  const url = new URL(request.url);
  const { limit, cursor } = parsePage(url);
  const status = url.searchParams.get("status");
  const rows = await prisma.lead.findMany({
    where: { workspaceId: context.workspaceId, ...(status ? { status: status as never } : {}) },
    select: leadSelect,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    ...cursorArgs(cursor),
  });
  return ok(context, pageResult(rows, limit));
}

export async function createLeadApi(context: ApiContext, request: Request) {
  const body = await readJson(request);

  if (!body) {
    return apiError(400, "invalid_json", "Send a JSON object.");
  }

  const email = text(body.email, 254).toLowerCase() || null;
  const phone = text(body.phone, 40) || null;

  if (!email && !phone) {
    return apiError(400, "missing_fields", "email or phone is required.");
  }

  if (email && !isValidEmail(email)) {
    return apiError(400, "invalid_email", "email is not a valid email address.");
  }

  const { lead, created } = await captureLead({
    workspaceId: context.workspaceId,
    channel: "EMAIL",
    source: "API",
    values: { name: text(body.name, 120) || null, email, phone, company: text(body.company, 120) || null, fields: [] },
    intentHint: text(body.interest, 400) || null,
    actorName: context.actor.name,
  });

  await audit(context, request, created ? "api.lead_created" : "api.lead_updated", `${context.actor.name} ${created ? "created" : "updated"} a lead for ${email ?? phone}`, "lead", lead.id);
  const saved = await prisma.lead.findUniqueOrThrow({ where: { id: lead.id }, select: leadSelect });
  return ok(context, { data: saved, created }, created ? 201 : 200);
}

// -------------------------------------------------------------- conversations

const conversationSelect = {
  id: true,
  channel: true,
  status: true,
  customerName: true,
  customerEmail: true,
  contactId: true,
  summary: true,
  resolution: true,
  messageCount: true,
  startedAt: true,
  lastActivityAt: true,
  endedAt: true,
} as const;

export async function listConversationsApi(context: ApiContext, request: Request) {
  const url = new URL(request.url);
  const { limit, cursor } = parsePage(url);
  const status = url.searchParams.get("status");
  const channel = url.searchParams.get("channel");
  const rows = await prisma.chatSession.findMany({
    where: { workspaceId: context.workspaceId, ...(status ? { status: status as never } : {}), ...(channel ? { channel: channel as never } : {}) },
    select: conversationSelect,
    orderBy: [{ lastActivityAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    ...cursorArgs(cursor),
  });
  return ok(context, pageResult(rows, limit));
}

export async function getConversationApi(context: ApiContext, id: string) {
  const conversation = await prisma.chatSession.findFirst({
    where: { id, workspaceId: context.workspaceId },
    select: { ...conversationSelect, messages: { orderBy: { createdAt: "asc" }, select: { id: true, sender: true, authorName: true, content: true, createdAt: true } } },
  });

  return conversation ? ok(context, { data: conversation }) : apiError(404, "not_found", "No conversation with this id in your workspace.");
}

// ---------------------------------------------------------------- escalations

export async function listEscalationsApi(context: ApiContext, request: Request) {
  const url = new URL(request.url);
  const requested = url.searchParams.get("status") ?? "all";
  const view = requested === "PENDING" ? "queue" : requested === "ACCEPTED" ? "in_progress" : requested === "RESOLVED" ? "resolved" : "all";
  const items = await listEscalations({ workspaceId: context.workspaceId, userId: "", view, take: parsePage(url).limit });
  return ok(context, {
    data: items.map((item) => ({
      id: item.id,
      status: item.status,
      trigger: item.trigger,
      reason: item.reason,
      priority: item.priority,
      channel: item.channel,
      customer: item.customer,
      summary: item.summary,
      assignee: item.assignee?.fullName ?? null,
      conversationId: item.session?.id ?? null,
      ticketId: item.ticket?.id ?? null,
      slaBreached: item.slaBreached,
      createdAt: item.createdAt,
      resolvedAt: item.resolvedAt,
      resolution: item.resolution,
    })),
  });
}

// ------------------------------------------------------------------ knowledge

const knowledgeSelect = {
  id: true,
  title: true,
  type: true,
  status: true,
  sourceUrl: true,
  fileName: true,
  crawlMode: true,
  maxPages: true,
  pageCount: true,
  chunkCount: true,
  agentId: true,
  agentLinks: knowledgeSourceAgentInclude.agentLinks,
  createdAt: true,
  updatedAt: true,
  lastSyncedAt: true,
} as const;

function formatPublicKnowledge<
  T extends {
    agentId: string | null;
    agentLinks: Array<{ agent: { id: string; name: string } }>;
  },
>(row: T) {
  const agents = extractKnowledgeSourceAgents({
    agentId: row.agentId,
    agentLinks: row.agentLinks,
  });
  const { agentLinks: _links, ...rest } = row;
  void _links;
  return {
    ...rest,
    agentId: row.agentId ?? agents[0]?.id ?? null,
    agentIds: agents.map((agent) => agent.id),
    agents,
  };
}

export async function listKnowledgeApi(context: ApiContext, request: Request) {
  const url = new URL(request.url);
  const { limit, cursor } = parsePage(url);
  const rows = await prisma.knowledgeSource.findMany({
    where: { workspaceId: context.workspaceId, status: { not: "DELETED" } },
    select: knowledgeSelect,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    ...cursorArgs(cursor),
  });
  return ok(context, pageResult(rows.map(formatPublicKnowledge), limit));
}

export async function getKnowledgeApi(context: ApiContext, id: string) {
  const source = await prisma.knowledgeSource.findFirst({
    where: { id, workspaceId: context.workspaceId, status: { not: "DELETED" } },
    select: { ...knowledgeSelect, rawText: true, processingError: true },
  });
  return source ? ok(context, { data: formatPublicKnowledge(source) }) : apiError(404, "not_found", "Knowledge source not found.");
}

export async function createKnowledgeApi(context: ApiContext, request: Request) {
  const body = await readJson(request);

  if (!body) {
    return apiError(400, "invalid_json", "Send a JSON object.");
  }

  const planCheck = await checkLimit(context.workspaceId, "knowledgeSources");

  if (!planCheck.allowed) {
    return apiError(402, "plan_limit", limitMessage("knowledgeSources", planCheck));
  }

  const title = text(body.title, 160);
  const type = String(body.type ?? (body.url || body.sourceUrl ? "URL" : "TEXT"));
  const rawText = text(body.content ?? body.rawText, 100_000) || null;
  const sourceUrl = text(body.url ?? body.sourceUrl, 2000) || null;
  const crawlMode = body.crawl_mode === "CRAWL" || body.crawlMode === "CRAWL" ? "CRAWL" : "SINGLE";
  const maxPages = clampMaxPages(Number(body.max_pages ?? body.maxPages ?? 1), crawlMode);
  const rawAgentIds = body.agent_ids ?? body.agentIds;
  let agentIds: string[] = [];
  if (rawAgentIds !== undefined) {
    try {
      agentIds = parseJsonAgentIds(rawAgentIds).agentIds;
    } catch {
      return apiError(400, "invalid_agent_ids", "agent_ids must be a list of agent ids.");
    }
  } else {
    const singleAgentId = text(body.agent_id ?? body.agentId, 64) || null;
    if (singleAgentId) agentIds = [singleAgentId];
  }

  if (!title) {
    return apiError(400, "missing_fields", "title is required.");
  }

  if (type !== "TEXT" && type !== "URL") {
    return apiError(400, "invalid_type", "type must be TEXT or URL.");
  }

  if (type === "TEXT" && !rawText) {
    return apiError(400, "missing_fields", "content is required for TEXT knowledge sources.");
  }

  if (type === "URL") {
    if (!sourceUrl) {
      return apiError(400, "missing_fields", "url is required for URL knowledge sources.");
    }

    try {
      await assertPublicUrl(sourceUrl);
    } catch {
      return apiError(400, "invalid_url", "Provide a valid public http(s) URL.");
    }
  }

  if (agentIds.length > 0) {
    try {
      await validateWorkspaceAgents(context.workspaceId, agentIds);
    } catch {
      return apiError(404, "not_found", "One or more agent_ids were not found in this workspace.");
    }
  }

  const created = await prisma.knowledgeSource.create({
    data: {
      workspaceId: context.workspaceId,
      agentId: agentIds[0] ?? null,
      title,
      type,
      status: "PENDING",
      sourceUrl: type === "URL" ? sourceUrl : null,
      rawText: type === "TEXT" ? rawText : null,
      crawlMode: type === "URL" ? crawlMode : "SINGLE",
      maxPages: type === "URL" ? maxPages : 1,
      ...(agentIds.length > 0
        ? { agentLinks: { create: agentIds.map((agentId) => ({ agentId })) } }
        : {}),
    },
    select: knowledgeSelect,
  });

  queueKnowledgeSourceProcessing(created.id);
  await audit(context, request, "api.knowledge_created", `${context.actor.name} added knowledge source: ${title}`, "knowledge_source", created.id);
  return ok(context, { data: formatPublicKnowledge(created) }, 201);
}

export async function updateKnowledgeApi(context: ApiContext, id: string, request: Request) {
  const body = await readJson(request);

  if (!body) {
    return apiError(400, "invalid_json", "Send a JSON object.");
  }

  const existing = await prisma.knowledgeSource.findFirst({
    where: { id, workspaceId: context.workspaceId, status: { not: "DELETED" } },
    select: { id: true, type: true, crawlMode: true },
  });

  if (!existing) {
    return apiError(404, "not_found", "Knowledge source not found.");
  }

  const data: Record<string, unknown> = {};
  let shouldReindex = body.reindex === true;

  if (body.title !== undefined) {
    const title = text(body.title, 160);
    if (!title) return apiError(400, "invalid_title", "title cannot be empty.");
    data.title = title;
  }

  if (body.content !== undefined || body.rawText !== undefined) {
    const content = text(body.content ?? body.rawText, 100_000);
    if (!content) return apiError(400, "invalid_content", "content cannot be empty.");
    data.rawText = content;
    shouldReindex = true;
  }

  if (body.url !== undefined || body.sourceUrl !== undefined) {
    const sourceUrl = text(body.url ?? body.sourceUrl, 2000);

    try {
      await assertPublicUrl(sourceUrl);
    } catch {
      return apiError(400, "invalid_url", "Provide a valid public http(s) URL.");
    }

    data.sourceUrl = sourceUrl;
    shouldReindex = true;
  }

  let nextAgentIds: string[] | null = null;
  const rawUpdateAgentIds = body.agent_ids ?? body.agentIds;
  if (rawUpdateAgentIds !== undefined) {
    try {
      nextAgentIds = parseJsonAgentIds(rawUpdateAgentIds).agentIds;
    } catch {
      return apiError(400, "invalid_agent_ids", "agent_ids must be a list of agent ids.");
    }
  } else if (body.agent_id !== undefined || body.agentId !== undefined) {
    const rawSingle = body.agent_id ?? body.agentId;
    if (rawSingle !== null && typeof rawSingle !== "string") {
      return apiError(400, "invalid_agent_id", "agent_id must be an agent id or null.");
    }
    const trimmed = typeof rawSingle === "string" ? rawSingle.trim() : "";
    nextAgentIds = trimmed ? [trimmed] : [];
  }

  if (nextAgentIds !== null) {
    try {
      await validateWorkspaceAgents(context.workspaceId, nextAgentIds);
    } catch {
      return apiError(404, "not_found", "One or more agent_ids were not found in this workspace.");
    }
    data.agentId = nextAgentIds[0] ?? null;
  }

  if (Object.keys(data).length === 0 && !shouldReindex && nextAgentIds === null) {
    return apiError(400, "missing_fields", "Provide title, content, url, agent_ids, or reindex: true.");
  }

  if (shouldReindex) {
    data.status = "PENDING";
    data.processingError = null;
  }

  if (Object.keys(data).length > 0) {
    await prisma.knowledgeSource.update({
      where: { id: existing.id },
      data: data as never,
      select: { id: true },
    });
  }

  if (nextAgentIds !== null) {
    await syncKnowledgeSourceAgents(existing.id, nextAgentIds);
  }

  const updated = await prisma.knowledgeSource.findUniqueOrThrow({
    where: { id: existing.id },
    select: knowledgeSelect,
  });

  if (shouldReindex) {
    queueKnowledgeSourceProcessing(updated.id);
  }

  await audit(context, request, "api.knowledge_updated", `${context.actor.name} updated knowledge source ${updated.title}`, "knowledge_source", updated.id);
  return ok(context, { data: formatPublicKnowledge(updated) });
}

export async function deleteKnowledgeApi(context: ApiContext, id: string, request: Request) {
  const source = await prisma.knowledgeSource.findFirst({
    where: { id, workspaceId: context.workspaceId },
    select: { id: true, workspaceId: true, title: true, storagePath: true, storageUrl: true, chunkCount: true, vectorStore: true },
  });

  if (!source) {
    return apiError(404, "not_found", "Knowledge source not found.");
  }

  await purgeKnowledgeSourceVectors(source);
  await deleteStoredKnowledgeFile(source.storagePath, source.storageUrl);
  await prisma.knowledgeSource.delete({ where: { id: source.id } });
  await audit(context, request, "api.knowledge_deleted", `${context.actor.name} deleted knowledge source: ${source.title}`, "knowledge_source", source.id);
  return ok(context, { deleted: true });
}

// ------------------------------------------------------------------- webhooks

export async function listWebhooksApi(context: ApiContext) {
  return ok(context, { data: await loadEndpoints(context.workspaceId) });
}

export async function createWebhookApi(context: ApiContext, request: Request) {
  const body = await readJson(request);

  if (!body) {
    return apiError(400, "invalid_json", "Send a JSON object.");
  }

  const count = await prisma.webhookEndpoint.count({ where: { workspaceId: context.workspaceId } });

  if (count >= MAX_WEBHOOKS_PER_WORKSPACE) {
    return apiError(400, "limit_reached", `You can create up to ${MAX_WEBHOOKS_PER_WORKSPACE} webhooks.`);
  }

  const name = text(body.name, 80);
  const urlCheck = await validateWebhookUrl(text(body.url, 500));
  const events = parseEvents(body.events);

  if (!name) {
    return apiError(400, "missing_fields", "name is required.");
  }

  if (!urlCheck.ok) {
    return apiError(400, "invalid_url", urlCheck.error);
  }

  if (!events) {
    return apiError(400, "invalid_events", "Provide at least one valid webhook event.");
  }

  const secret = generateWebhookSecret();
  const created = await prisma.webhookEndpoint.create({
    data: {
      workspaceId: context.workspaceId,
      name,
      url: urlCheck.url,
      secret: storeWebhookSecret(secret),
      events,
    },
  });
  const saved = (await loadEndpoint(context.workspaceId, created.id))!;

  await audit(context, request, "api.webhook_created", `${context.actor.name} created webhook: ${name}`, "webhook", created.id);
  return ok(context, { data: serializeEndpoint(saved), secret }, 201);
}

export async function updateWebhookApi(context: ApiContext, id: string, request: Request) {
  const body = await readJson(request);

  if (!body) {
    return apiError(400, "invalid_json", "Send a JSON object.");
  }

  const existing = await loadEndpoint(context.workspaceId, id);

  if (!existing) {
    return apiError(404, "not_found", "Webhook not found.");
  }

  const data: Record<string, unknown> = {};

  if (body.name !== undefined) {
    const name = text(body.name, 80);
    if (!name) return apiError(400, "invalid_name", "name cannot be empty.");
    data.name = name;
  }

  if (body.url !== undefined) {
    const check = await validateWebhookUrl(text(body.url, 500));
    if (!check.ok) return apiError(400, "invalid_url", check.error);
    data.url = check.url;
  }

  if (body.events !== undefined) {
    const events = parseEvents(body.events);
    if (!events) return apiError(400, "invalid_events", "Provide at least one valid webhook event.");
    data.events = events;
  }

  if (body.is_active !== undefined || body.isActive !== undefined) {
    const active = body.is_active ?? body.isActive;
    if (typeof active !== "boolean") return apiError(400, "invalid_flag", "is_active must be boolean.");
    data.isActive = active;
  }

  if (Object.keys(data).length === 0) {
    return apiError(400, "missing_fields", "Provide name, url, events, or is_active.");
  }

  await prisma.webhookEndpoint.update({ where: { id: existing.id }, data: data as never, select: { id: true } });
  const saved = (await loadEndpoint(context.workspaceId, existing.id))!;
  await audit(context, request, "api.webhook_updated", `${context.actor.name} updated webhook ${saved.name}`, "webhook", saved.id);
  return ok(context, { data: serializeEndpoint(saved) });
}

export async function deleteWebhookApi(context: ApiContext, id: string, request: Request) {
  const existing = await loadEndpoint(context.workspaceId, id);

  if (!existing) {
    return apiError(404, "not_found", "Webhook not found.");
  }

  await prisma.webhookEndpoint.delete({ where: { id: existing.id } });
  await audit(context, request, "api.webhook_deleted", `${context.actor.name} deleted webhook: ${existing.name}`, "webhook", existing.id);
  return ok(context, { deleted: true });
}
