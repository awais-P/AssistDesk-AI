import { NextResponse } from "next/server";
import { formatAgentRuntimeLabel } from "@/src/lib/agent-config";
import { authorizeWidgetRequest } from "@/src/lib/chatbot-widget";
import { invalidateModelFeedbackCache } from "@/src/lib/model-feedback";
import { createNotification } from "@/src/lib/notifications";
import { prisma } from "@/src/lib/prisma";
import {
  RATE_LIMITS,
  consumeRateLimit,
  getRequestIp,
  hashClientIp,
  tooManyRequests,
} from "@/src/lib/rate-limit";
import { recordSessionEvent } from "@/src/lib/session-lifecycle";
import { loadWidgetSession, readWidgetSessionToken } from "@/src/lib/widget-session";

type WidgetFeedbackRouteContext = {
  params: Promise<{
    widgetId: string;
  }>;
};

/**
 * 👍 / 👎 on an AI reply (Module 6 FE-3 feedback loop, feeds Module 4 FE-5). Only the
 * visitor of the conversation can rate its AI messages; rating again changes the vote,
 * `rating: 0` removes it.
 */
export async function POST(request: Request, context: WidgetFeedbackRouteContext) {
  const { widgetId } = await context.params;
  const access = await authorizeWidgetRequest(request, widgetId);

  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status });
  }

  const limit = await consumeRateLimit(
    `widget-feedback:${hashClientIp(getRequestIp(request))}`,
    RATE_LIMITS.widgetMessagePerIp,
  );

  if (!limit.allowed) {
    return tooManyRequests(limit, "Too many ratings.");
  }

  const session = await loadWidgetSession(access.chatbot, readWidgetSessionToken(request));

  if (!session) {
    return NextResponse.json({ error: "Conversation not found." }, { status: 404 });
  }

  const body = ((await request.json().catch(() => ({}))) ?? {}) as { messageId?: unknown; rating?: unknown; comment?: unknown };
  const messageId = typeof body.messageId === "string" ? body.messageId.slice(0, 40) : "";
  const rating = body.rating === 1 || body.rating === -1 || body.rating === 0 ? body.rating : null;
  const comment = typeof body.comment === "string" ? body.comment.trim().slice(0, 500) || null : null;

  if (!messageId || rating === null) {
    return NextResponse.json({ error: "messageId and a rating of 1, -1 or 0 are required." }, { status: 400 });
  }

  const message = await prisma.chatMessage.findFirst({
    where: { id: messageId, sessionId: session.id, sender: "AI" },
    select: { id: true, content: true },
  });

  if (!message) {
    return NextResponse.json({ error: "Only the assistant's replies in your conversation can be rated." }, { status: 404 });
  }

  if (rating === 0) {
    await prisma.messageFeedback.deleteMany({ where: { messageId } });
    invalidateModelFeedbackCache(access.chatbot.workspaceId);
    return NextResponse.json({ rating: 0 });
  }

  const feedback = await prisma.messageFeedback.upsert({
    where: { messageId },
    update: { rating, comment },
    create: { workspaceId: access.chatbot.workspaceId, messageId, sessionId: session.id, rating, comment },
    select: { rating: true, comment: true },
  });

  invalidateModelFeedbackCache(access.chatbot.workspaceId);

  // Module 6 FE-3: automatically flag weak AI answers for team review & re-open reviewed interactions.
  if (rating === -1) {
    const interaction = await prisma.aiInteraction.findUnique({
      where: { messageId },
      select: { id: true, question: true, model: true, agentId: true, reviewedAt: true },
    });

    if (interaction?.reviewedAt) {
      await prisma.aiInteraction.update({
        where: { id: interaction.id },
        data: { reviewedAt: null, reviewedBy: null },
        select: { id: true },
      });
    }

    const existingFlag = await prisma.sessionEvent.findFirst({
      where: {
        sessionId: session.id,
        type: "WEAK_REPLY_FLAGGED",
        metadata: { path: ["messageId"], equals: messageId },
      },
      select: { id: true },
    });

    if (!existingFlag) {
      const modelLabel = interaction?.model ? formatAgentRuntimeLabel(interaction.model) : null;
      await recordSessionEvent({
        workspaceId: access.chatbot.workspaceId,
        sessionId: session.id,
        contactId: session.contactId,
        type: "WEAK_REPLY_FLAGGED",
        detail: [
          `Customer flagged an AI reply${modelLabel ? ` (${modelLabel})` : ""} as unhelpful.`,
          comment ? `Note: "${comment}"` : null,
        ]
          .filter(Boolean)
          .join(" "),
        metadata: {
          messageId,
          interactionId: interaction?.id ?? null,
          model: interaction?.model ?? null,
          comment,
        },
      });

      const bodyParts = [
        interaction?.question ? `Question: "${interaction.question.slice(0, 140)}"` : null,
        comment ? `Customer note: "${comment.slice(0, 160)}"` : null,
        modelLabel ? `Model: ${modelLabel}` : null,
      ].filter(Boolean);

      await createNotification({
        workspaceId: access.chatbot.workspaceId,
        type: "WEAK_AI_REPLY",
        severity: "WARNING",
        title: "Weak AI reply flagged by customer",
        body:
          bodyParts.join(" · ") ||
          `Reply excerpt: "${message.content.slice(0, 180)}"`,
        link: "/dashboard/analytics/improve#feedback-title",
        dedupeMinutes: 5,
      });
    }
  }

  return NextResponse.json(feedback);
}
