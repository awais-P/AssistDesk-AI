import { NextResponse } from "next/server";
import { markVisitorSeen } from "@/src/lib/visitor-presence";
import { authorizeWidgetRequest } from "@/src/lib/chatbot-widget";
import { isWorkspaceOnline } from "@/src/lib/presence";
import { prisma } from "@/src/lib/prisma";
import { createEventStream, subscribeToSession } from "@/src/lib/realtime";
import { runFallbackIfDue, serializeWidgetMessage } from "@/src/lib/widget-conversation";
import {
  loadWidgetSession,
  readWidgetSessionToken,
  serializeWidgetSession,
} from "@/src/lib/widget-session";

export const dynamic = "force-dynamic";

type WidgetStreamRouteContext = {
  params: Promise<{
    widgetId: string;
  }>;
};

/**
 * Live conversation stream for the widget (Server-Sent Events). EventSource cannot
 * send headers, so the embed token and session token come as `?token=` / `?session=`.
 * Emits `message` (new messages) and `session` (status, expiry, operators online).
 */
export async function GET(request: Request, context: WidgetStreamRouteContext) {
  const { widgetId } = await context.params;
  const access = await authorizeWidgetRequest(request, widgetId);

  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status });
  }

  const { chatbot } = access;
  const token = readWidgetSessionToken(request);
  const initial = await loadWidgetSession(chatbot, token);

  if (!initial) {
    return NextResponse.json({ error: "No conversation to follow yet." }, { status: 404 });
  }

  const after = new URL(request.url).searchParams.get("after");
  let cursor = after && !Number.isNaN(Date.parse(after)) ? new Date(after) : new Date(0);
  let lastSessionState = "";

  return createEventStream({
    request,
    subscribe: (wake) => subscribeToSession(initial.id, wake),
    poll: async () => {
      const session = await loadWidgetSession(chatbot, token);

      if (!session) {
        return [];
      }

      if (session.status !== "CLOSED") {
        // FR-6.2: the visitor has the chat open (the green dot in Chats).
        markVisitorSeen(session.id, chatbot.workspaceId);
        await runFallbackIfDue(chatbot, session.id);
      }

      const messages = await prisma.chatMessage.findMany({
        where: { sessionId: session.id, createdAt: { gt: cursor } },
        orderBy: { createdAt: "asc" },
        take: 50,
      });
      const payloads: Array<{ event: string; data: unknown }> = [];
      let currentSession = session;

      if (messages.length > 0) {
        cursor = messages[messages.length - 1].createdAt;
        payloads.push({ event: "message", data: messages.map(serializeWidgetMessage) });

        if (
          session.status !== "CLOSED" &&
          messages.some(
            (msg) =>
              msg.sender !== "USER" &&
              (!session.visitorReadAt || msg.createdAt.getTime() > session.visitorReadAt.getTime()),
          )
        ) {
          currentSession = await prisma.chatSession.update({
            where: { id: session.id },
            data: { visitorReadAt: new Date() },
            include: { chatbot: { select: { sessionTimeoutMinutes: true } } },
          });
        }
      }

      const state = {
        session: serializeWidgetSession(currentSession),
        operatorsOnline: await isWorkspaceOnline(chatbot.workspaceId),
      };
      const stateKey = `${state.session.status}|${state.session.expiresAt}|${state.operatorsOnline}|${state.session.teamReadAt ?? ""}|${state.session.identityVerified}|${state.session.verificationRequired?.maskedEmail ?? ""}`;

      if (stateKey !== lastSessionState) {
        lastSessionState = stateKey;
        payloads.push({ event: "session", data: state });
      }

      return payloads;
    },
  });
}
