import { NextResponse } from "next/server";
import { authorizeWidgetRequest } from "@/src/lib/chatbot-widget";
import { prisma } from "@/src/lib/prisma";
import { RATE_LIMITS, consumeRateLimit, getRequestIp, hashClientIp, tooManyRequests } from "@/src/lib/rate-limit";
import { publishConversationEvent } from "@/src/lib/realtime";
import {
  issueVisitorOtpChallenge,
  loadWidgetSession,
  readWidgetSessionToken,
  serializeWidgetSession,
  skipVisitorOtpChallenge,
  verifyVisitorOtpChallenge,
} from "@/src/lib/widget-session";

const NOT_SENT_MESSAGE =
  "We couldn't send a verification code right now, so this chat continues as a new conversation (your earlier conversations aren't linked).";

type VerifyRouteContext = {
  params: Promise<{
    widgetId: string;
  }>;
};

/**
 * SEC-31: Verifies a 6-digit email OTP before linking an unverified website visitor to an
 * existing customer record, resends the code, or lets the visitor go on without verifying.
 */
export async function POST(request: Request, context: VerifyRouteContext) {
  const { widgetId } = await context.params;
  const access = await authorizeWidgetRequest(request, widgetId);

  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status });
  }

  const { chatbot } = access;
  const session = await loadWidgetSession(chatbot, readWidgetSessionToken(request));

  if (!session || session.status === "CLOSED") {
    return NextResponse.json({ error: "No active conversation found." }, { status: 404 });
  }

  const body = ((await request.json().catch(() => null)) ?? {}) as {
    action?: unknown;
    code?: unknown;
  };
  const action = body.action === "resend" || body.action === "skip" ? body.action : "verify";
  const ipHash = hashClientIp(getRequestIp(request));

  if (action === "skip") {
    if (!session.pendingVerifyContactId) {
      return NextResponse.json({ error: "No pending email verification found." }, { status: 400 });
    }

    await skipVisitorOtpChallenge({ workspaceId: chatbot.workspaceId, sessionId: session.id });
    const fresh = await loadWidgetSession(chatbot, readWidgetSessionToken(request));
    publishConversationEvent({ workspaceId: chatbot.workspaceId, sessionId: session.id, type: "session" });

    return NextResponse.json({ skipped: true, session: fresh ? serializeWidgetSession(fresh) : null });
  }

  if (action === "resend") {
    const limit = await consumeRateLimit(
      `widget-otp-resend:${session.id}:${ipHash}`,
      { limit: 3, windowSeconds: 300 },
    );

    if (!limit.allowed) {
      return tooManyRequests(limit, "Please wait before requesting another verification code.");
    }

    if (!session.pendingVerifyContactId || !session.pendingVerifyEmail) {
      return NextResponse.json({ error: "No pending email verification found." }, { status: 400 });
    }

    const verificationRequired = await issueVisitorOtpChallenge({
      sessionId: session.id,
      workspaceId: chatbot.workspaceId,
      targetContact: { id: session.pendingVerifyContactId, email: session.pendingVerifyEmail },
      brandName: chatbot.name,
    });
    const fresh = await loadWidgetSession(chatbot, readWidgetSessionToken(request));
    publishConversationEvent({
      workspaceId: chatbot.workspaceId,
      sessionId: session.id,
      type: "session",
    });

    if (!verificationRequired) {
      return NextResponse.json(
        {
          error: NOT_SENT_MESSAGE,
          session: fresh ? serializeWidgetSession(fresh) : null,
          verificationRequired: null,
        },
        { status: 503 },
      );
    }

    return NextResponse.json({
      resent: true,
      session: fresh ? serializeWidgetSession(fresh) : null,
      verificationRequired,
    });
  }

  const limit = await consumeRateLimit(
    `widget-otp-check:${session.id}:${ipHash}`,
    RATE_LIMITS.widgetLeadPerIp,
  );

  if (!limit.allowed) {
    return tooManyRequests(limit, "Too many verification attempts. Try again shortly.");
  }

  const code = typeof body.code === "string" ? body.code : "";
  const result = await verifyVisitorOtpChallenge({
    workspaceId: chatbot.workspaceId,
    session,
    code,
  });

  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }

  publishConversationEvent({
    workspaceId: chatbot.workspaceId,
    sessionId: result.session.id,
    type: "session",
  });

  // Update Contact's lastSeenAt timestamp cleanly now that verification succeeded.
  if (result.session.contactId) {
    await prisma.contact
      .update({
        where: { id: result.session.contactId },
        data: { lastSeenAt: new Date(), lastChannel: "WEB_WIDGET" },
        select: { id: true },
      })
      .catch(() => undefined);
  }

  return NextResponse.json({
    verified: true,
    session: serializeWidgetSession(result.session),
    ...(result.newToken ? { sessionToken: result.newToken } : {}),
  });
}
