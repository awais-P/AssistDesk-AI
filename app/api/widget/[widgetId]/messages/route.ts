import { NextResponse, after } from "next/server";
import { markVisitorSeen } from "@/src/lib/visitor-presence";
import { notifyNewChatWhileOffline } from "@/src/lib/chat-alerts";
import { authorizeWidgetRequest } from "@/src/lib/chatbot-widget";
import { normalizeEmail, normalizePhone } from "@/src/lib/contacts";
import { extractContactDetails, parseLeadForm, publicLeadForm } from "@/src/lib/lead-form";
import { evaluateLeadCapture } from "@/src/lib/leads";
import { createNotification } from "@/src/lib/notifications";
import { isWorkspaceOnline } from "@/src/lib/presence";
import { prisma } from "@/src/lib/prisma";
import {
  RATE_LIMITS,
  consumeRateLimit,
  getRequestIp,
  hashClientIp,
  tooManyRequests,
} from "@/src/lib/rate-limit";
import { prefetchQuestionEmbedding } from "@/src/lib/knowledge-runtime";
import { forwardReply, replyStreamResponse, wantsReplyStream } from "@/src/lib/reply-stream-response";
import { appendSessionMessage, recordSessionEvent } from "@/src/lib/session-lifecycle";
import { CONFIRMATION_TTL_MS } from "@/src/lib/tools/registry";
import {
  MAX_WIDGET_MESSAGE_LENGTH,
  parseWidgetAttachments,
  respondToVisitor,
  runFallbackIfDue,
  serializeWidgetMessage,
} from "@/src/lib/widget-conversation";
import {
  getSessionForMessage,
  guardWidgetIdentityLinking,
  issueVisitorOtpChallenge,
  loadWidgetSession,
  readWidgetSessionToken,
  serializeWidgetSession,
  verificationPromptForSession,
} from "@/src/lib/widget-session";
import { publishConversationEvent } from "@/src/lib/realtime";

async function loadPendingConfirmation(sessionId: string, workspaceId: string) {
  const pending = await prisma.toolExecution.findFirst({
    where: {
      sessionId,
      workspaceId,
      status: "PENDING_CONFIRMATION",
      createdAt: { gte: new Date(Date.now() - CONFIRMATION_TTL_MS) },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, toolName: true, output: true },
  });

  if (!pending) {
    return null;
  }

  return {
    id: pending.id,
    summary: (pending.output as { awaiting?: string } | null)?.awaiting ?? pending.toolName,
  };
}

type WidgetMessagesRouteContext = {
  params: Promise<{
    widgetId: string;
  }>;
};

type WidgetMessagePayload = {
  message?: unknown;
  customerName?: unknown;
  customerEmail?: unknown;
  customerPhone?: unknown;
  visitorId?: unknown;
  attachments?: unknown;
  /** A turn of a voice call (the transcript of what the caller said). */
  voice?: unknown;
};

function text(value: unknown, maxLength: number) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

/** Work that must not delay the reply runs after the response (or right away outside a request). */
function afterResponse(task: () => Promise<unknown>, label: string) {
  const run = () => task().catch((error) => console.warn(`[${label}]`, error));

  try {
    after(run);
  } catch {
    void run(); // outside a request scope (tests, scripts)
  }
}

/** Current conversation for this visitor (by secret session token). */
export async function GET(request: Request, context: WidgetMessagesRouteContext) {
  const { widgetId } = await context.params;
  const access = await authorizeWidgetRequest(request, widgetId);

  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status });
  }

  const { chatbot } = access;
  const operatorsOnline = await isWorkspaceOnline(chatbot.workspaceId);
  const session = await loadWidgetSession(chatbot, readWidgetSessionToken(request));

  if (!session) {
    return NextResponse.json({ session: null, messages: [], operatorsOnline });
  }

  if (session.status !== "CLOSED") {
    // FR-6.2: polling (no live connection) also counts as having the chat open.
    markVisitorSeen(session.id, chatbot.workspaceId);
    await runFallbackIfDue(chatbot, session.id);
  }

  const [messages, pendingConfirmation] = await Promise.all([
    prisma.chatMessage.findMany({
      where: { sessionId: session.id },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: { feedback: { select: { rating: true } } },
    }),
    // Only while the AI handles the chat (not after a human took over, not once closed).
    session.status === "ACTIVE"
      ? loadPendingConfirmation(session.id, chatbot.workspaceId)
      : Promise.resolve(null),
  ]);

  let currentSession = session;
  const hasUnreadTeamOrAi = messages.some(
    (msg) =>
      msg.sender !== "USER" &&
      (!session.visitorReadAt || msg.createdAt.getTime() > session.visitorReadAt.getTime()),
  );

  if (session.status !== "CLOSED" && hasUnreadTeamOrAi) {
    currentSession = await prisma.chatSession.update({
      where: { id: session.id },
      data: { visitorReadAt: new Date() },
      include: { chatbot: { select: { sessionTimeoutMinutes: true } } },
    });
    publishConversationEvent({
      workspaceId: chatbot.workspaceId,
      sessionId: session.id,
      type: "session",
    });
  }

  const leadForm = currentSession.leadState === "PROMPTED" ? parseLeadForm(chatbot.leadForm) : null;

  return NextResponse.json({
    session: serializeWidgetSession(currentSession),
    messages: messages.reverse().map(serializeWidgetMessage),
    operatorsOnline,
    pendingConfirmation,
    verificationRequired: verificationPromptForSession(currentSession),
    leadPrompt:
      leadForm?.enabled && currentSession.status !== "CLOSED"
        ? {
            form: publicLeadForm(leadForm),
            prefill: {
              name: currentSession.customerName ?? "",
              email: currentSession.customerEmail ?? "",
              phone: currentSession.customerPhone ?? "",
            },
          }
        : null,
  });
}

/** A visitor sends a message: session lifecycle, rate limits, identity, reply. */
export async function POST(request: Request, context: WidgetMessagesRouteContext) {
  const { widgetId } = await context.params;
  const access = await authorizeWidgetRequest(request, widgetId);

  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status });
  }

  const { chatbot } = access;

  if (!chatbot.isActive) {
    return NextResponse.json(
      { error: `${chatbot.name} is paused right now. Please try again later.` },
      { status: 403 },
    );
  }

  const body = (await request.json().catch(() => null)) as WidgetMessagePayload | null;

  if (!body) {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const clientIpHash = hashClientIp(getRequestIp(request));

  // FE-6: abuse protection before any work is done (per IP, then per widget).
  for (const [key, policy, message] of [
    [`widget-ip:${clientIpHash}`, RATE_LIMITS.widgetMessagePerIp, "You're sending messages too quickly."],
    [`widget:${chatbot.id}`, RATE_LIMITS.widgetMessagePerWidget, "This chat is very busy right now."],
  ] as const) {
    const result = await consumeRateLimit(key, policy);

    if (!result.allowed) {
      await recordSessionEvent({
        workspaceId: chatbot.workspaceId,
        type: "RATE_LIMITED",
        detail: `${key.startsWith("widget-ip") ? "Per-visitor" : "Per-widget"} message limit exceeded on ${chatbot.name}.`,
        metadata: { scope: key.split(":")[0], clientIpHash, limit: policy.limit },
      });
      return tooManyRequests(result, message);
    }
  }

  const rawEmail = text(body.customerEmail, 160);
  const rawPhone = text(body.customerPhone, 32);
  const customerEmail = rawEmail ? normalizeEmail(rawEmail) : null;
  const customerPhone = rawPhone ? normalizePhone(rawPhone) : null;
  const customerName = text(body.customerName, 120) || null;
  const content = text(body.message, MAX_WIDGET_MESSAGE_LENGTH + 1);
  const attachments = parseWidgetAttachments(body.attachments);

  if (rawEmail && !customerEmail) {
    return NextResponse.json(
      { error: "Please enter a valid email address, like name@example.com." },
      { status: 400 },
    );
  }

  if (rawPhone && !customerPhone) {
    return NextResponse.json(
      { error: "Please enter a valid phone number, for example +92 300 1234567." },
      { status: 400 },
    );
  }

  if (!attachments) {
    return NextResponse.json(
      { error: "One of the attachments is invalid. Please upload it again." },
      { status: 400 },
    );
  }

  if (!content && attachments.length === 0) {
    return NextResponse.json({ error: "A message is required." }, { status: 400 });
  }

  if (content.length > MAX_WIDGET_MESSAGE_LENGTH) {
    return NextResponse.json(
      { error: `Messages can be up to ${MAX_WIDGET_MESSAGE_LENGTH} characters.` },
      { status: 400 },
    );
  }

  const resolved = await getSessionForMessage({
    chatbot,
    token: readWidgetSessionToken(request),
    identity: {
      name: customerName,
      email: customerEmail,
      phone: customerPhone,
      visitorId: text(body.visitorId, 64) || null,
    },
    clientIpHash,
    channel: body.voice === true ? "VOICE" : "WEB_WIDGET",
  });

  if (!resolved.ok) {
    await recordSessionEvent({
      workspaceId: chatbot.workspaceId,
      type: "RATE_LIMITED",
      detail: `Too many new conversations from one visitor on ${chatbot.name}.`,
      metadata: { scope: "widget-new-session", clientIpHash },
    });
    return tooManyRequests(resolved.rateLimit, "Too many new conversations were started from your connection.");
  }

  const { session } = resolved;

  if (chatbot.requireName && !session.customerName) {
    return NextResponse.json({ error: "Please provide your name before starting the chat." }, { status: 400 });
  }

  // The pre-chat form counts even when SEC-31 holds the typed email back from this chat (an
  // existing customer's email on a new browser, verification skipped or not sent): otherwise
  // the widget, which still has the email, rejects every message without showing the form.
  if (chatbot.requireEmail && !session.customerEmail && !session.pendingVerifyEmail && !customerEmail) {
    return NextResponse.json({ error: "Please provide your email before starting the chat." }, { status: 400 });
  }

  if (chatbot.requirePhone && !session.customerPhone && !customerPhone) {
    return NextResponse.json({ error: "Please provide your phone number before starting the chat." }, { status: 400 });
  }

  // FE-6: the chatbot's own per-conversation limit (Chatbot → AI Responses).
  const perSession = await consumeRateLimit(`widget-session:${session.id}`, {
    limit: chatbot.rateLimitPerMinute,
    windowSeconds: 60,
  });

  if (!perSession.allowed) {
    await recordSessionEvent({
      workspaceId: chatbot.workspaceId,
      sessionId: session.id,
      contactId: session.contactId,
      type: "RATE_LIMITED",
      detail: `More than ${chatbot.rateLimitPerMinute} messages in a minute.`,
      metadata: { scope: "widget-session", limit: chatbot.rateLimitPerMinute, clientIpHash },
    });
    await createNotification({
      workspaceId: chatbot.workspaceId,
      type: "RATE_LIMITED",
      severity: "WARNING",
      title: `A visitor hit the message limit on ${chatbot.name}`,
      body: `More than ${chatbot.rateLimitPerMinute} messages per minute were blocked.`,
      link: "/dashboard/chats",
      dedupeMinutes: 30,
    });
    return tooManyRequests(perSession, "You're sending messages too quickly.");
  }

  markVisitorSeen(session.id, chatbot.workspaceId);
  const userMessage = await appendSessionMessage({
    sessionId: session.id,
    workspaceId: chatbot.workspaceId,
    sender: "USER",
    content,
    attachments: attachments.length > 0 ? attachments : undefined,
    authorName: session.customerName,
  });

  // Latency: the knowledge search's embedding call starts now, alongside the checks below.
  if (attachments.length === 0) {
    prefetchQuestionEmbedding(chatbot.agentId, content, { firstMessage: session.messageCount === 0 });
  }

  if (resolved.started) {
    // Latency: the team notification and the offline email (FR-13.8) wait until the
    // visitor has their reply.
    const previewText = content || "[Customer sent an attachment]";
    const notification = {
      workspaceId: chatbot.workspaceId,
      type: "NEW_CHAT",
      title: `${resolved.previous ? "Returning visitor" : "New chat"}: ${session.customerName || session.customerEmail || "a website visitor"}`,
      body: `${chatbot.name}: ${previewText.slice(0, 140)}`,
      link: "/dashboard/chats",
    };
    const alert = { customerName: session.customerName, customerEmail: session.customerEmail, firstMessage: previewText };
    afterResponse(() => createNotification(notification), "notifications");
    afterResponse(() => notifyNewChatWhileOffline(chatbot, alert), "chat-alerts");
  }

  // Module 8 FE-2: contact details the visitor types in the chat are remembered and
  // linked to their customer record unless they match an existing customer (SEC-31 OTP).
  let current = session;
  const typed = extractContactDetails(content);

  if ((typed.email && !session.customerEmail) || (typed.phone && !session.customerPhone)) {
    const { contact, deferredVerifyContact, submittedEmail } = await guardWidgetIdentityLinking({
      workspaceId: chatbot.workspaceId,
      existingSession: session,
      identity: {
        name: session.customerName,
        email: typed.email,
        phone: typed.phone,
        visitorId: text(body.visitorId, 64) || null,
      },
    });

    if (deferredVerifyContact) {
      const alreadyPendingSameContact =
        session.pendingVerifyContactId === deferredVerifyContact.id &&
        verificationPromptForSession(session) !== null;

      if (!alreadyPendingSameContact) {
        await issueVisitorOtpChallenge({
          sessionId: session.id,
          workspaceId: chatbot.workspaceId,
          targetContact: deferredVerifyContact,
          submittedEmail,
          brandName: chatbot.name,
        });
        current = await prisma.chatSession.findUniqueOrThrow({
          where: { id: session.id },
          include: { chatbot: { select: { sessionTimeoutMinutes: true } } },
        });
      }
    } else {
      current = await prisma.chatSession.update({
        where: { id: session.id },
        data: {
          customerEmail: session.customerEmail ?? typed.email,
          customerPhone: session.customerPhone ?? typed.phone,
          ...(contact ? { contactId: contact.id } : {}),
        },
        include: { chatbot: { select: { sessionTimeoutMinutes: true } } },
      });
    }
  }

  // A visitor who keeps chatting instead of filling in the lead form has skipped it.
  if (current.leadState === "PROMPTED") {
    current = await prisma.chatSession.update({
      where: { id: session.id },
      data: { leadState: "SKIPPED" },
      include: { chatbot: { select: { sessionTimeoutMinutes: true } } },
    });
    await recordSessionEvent({
      workspaceId: chatbot.workspaceId,
      sessionId: session.id,
      contactId: current.contactId,
      type: "LEAD_FORM_SKIPPED",
      detail: "The visitor kept chatting without filling in the lead form.",
    });
  }

  // Module 8 FE-1: show the lead form (and hold the AI) or capture the lead directly.
  const leadDecision = await evaluateLeadCapture({
    session: current,
    message: content,
    chatbotLeadForm: chatbot.leadForm,
    pageHost: access.isPreview ? null : access.host,
    agentId: chatbot.agentId,
  });
  const sessionFields = {
    // Returned only when a new conversation started; the widget stores it.
    sessionToken: resolved.newToken,
    sessionStarted: resolved.started,
    previousSession: resolved.previous,
  };

  const finalPayload = async (
    newMessages: Array<Parameters<typeof serializeWidgetMessage>[0]>,
    waitingForHuman: boolean,
    firstTokenMs: number | null,
  ) => {
    const [fresh, pendingConfirmation] = await Promise.all([
      prisma.chatSession.findUniqueOrThrow({
        where: { id: session.id },
        include: { chatbot: { select: { sessionTimeoutMinutes: true } } },
      }),
      loadPendingConfirmation(session.id, chatbot.workspaceId),
    ]);

    return {
      session: serializeWidgetSession(fresh),
      ...sessionFields,
      messages: newMessages.map(serializeWidgetMessage),
      waitingForHuman,
      pendingConfirmation: fresh.status === "ACTIVE" ? pendingConfirmation : null,
      verificationRequired: verificationPromptForSession(fresh),
      // The AI waits until the visitor submits or skips this form.
      leadPrompt:
        leadDecision.action === "PROMPT"
          ? { form: publicLeadForm(leadDecision.form), prefill: leadDecision.prefill }
          : null,
      leadCaptured: leadDecision.action === "CAPTURED",
      firstTokenMs,
    };
  };

  // Token streaming: the reply is sent piece by piece while the AI writes it.
  if (leadDecision.action !== "PROMPT" && wantsReplyStream(request)) {
    return replyStreamResponse(async (send) => {
      send({
        type: "start",
        session: serializeWidgetSession(current),
        ...sessionFields,
        messages: [serializeWidgetMessage(userMessage)],
      });
      const reply = await respondToVisitor(chatbot, session.id, content, forwardReply(send));
      send({ type: "done", ...(await finalPayload([userMessage, ...reply.messages], reply.waitingForHuman, reply.firstTokenMs)) });
    }, "The assistant could not finish its reply. Please send your message again.");
  }

  const newMessages = [userMessage];
  let waitingForHuman = false;
  let firstTokenMs: number | null = null;

  if (leadDecision.action !== "PROMPT") {
    const reply = await respondToVisitor(chatbot, session.id, content);
    newMessages.push(...reply.messages);
    waitingForHuman = reply.waitingForHuman;
    firstTokenMs = reply.firstTokenMs;
  }

  return NextResponse.json(await finalPayload(newMessages, waitingForHuman, firstTokenMs));
}
