import { randomInt } from "node:crypto";
import type { Prisma } from "@/app/generated/prisma/client";
import type { WidgetChatbot } from "./chatbot-widget";
import {
  type ContactIdentity,
  mergeContacts,
  normalizeEmail,
  normalizePhone,
  normalizeVisitorId,
  resolveContact,
} from "./contacts";
import { sendVisitorOtpEmail } from "./mailer";
import { prisma } from "./prisma";
import { RATE_LIMITS, type RateLimitResult, consumeRateLimit } from "./rate-limit";
import { safeEqual, signPayload } from "./secrets";
import {
  closeSession,
  createSessionCredentials,
  getExpiryReason,
  getIdleTimeoutMinutes,
  getSessionExpiresAt,
  hashWidgetSessionToken,
  recordSessionEvent,
  startSession,
} from "./session-lifecycle";
import { maskEmail } from "./session-memory";
import { WIDGET_SESSION_HEADER } from "./widget-constants";

export const VISITOR_OTP_TTL_MS = 10 * 60 * 1000;
export const MAX_VISITOR_OTP_ATTEMPTS = 5;
/** After a code could not be emailed, the chat goes on unlinked; no new attempt for this long. */
export const VISITOR_OTP_RETRY_AFTER_MS = 10 * 60 * 1000;
const OTP_NOT_SENT_EVENT = "IDENTITY_VERIFICATION_NOT_SENT";
const OTP_SKIPPED_EVENT = "IDENTITY_VERIFICATION_SKIPPED";
/** A visitor who chose "continue without linking" is not asked again for this long. */
export const VISITOR_OTP_SKIP_REMEMBER_MS = 24 * 60 * 60 * 1000;
const CLEARED_VERIFICATION = {
  pendingVerifyContactId: null,
  pendingVerifyEmail: null,
  verifyCodeHash: null,
  verifyCodeExpiresAt: null,
  verifyAttempts: 0,
};

export function generateVisitorOtpCode() {
  return String(randomInt(100_000, 1_000_000));
}

export function hashVisitorOtp(sessionId: string, code: string) {
  return signPayload("visitor-otp", `${sessionId}:${code}`);
}

export function verificationPromptForSession(session: {
  pendingVerifyEmail: string | null;
  verifyCodeExpiresAt: Date | null;
}) {
  if (
    !session.pendingVerifyEmail ||
    !session.verifyCodeExpiresAt ||
    session.verifyCodeExpiresAt.getTime() <= Date.now()
  ) {
    return null;
  }

  return {
    channel: "email" as const,
    maskedEmail: maskEmail(session.pendingVerifyEmail),
  };
}

/**
 * Website widget sessions (Module 5 FE-1): the widget holds a secret session token
 * (only its hash is stored). The session id alone gives no access, fixing SEC-18.
 */

const sessionInclude = { chatbot: { select: { sessionTimeoutMinutes: true } } } as const;

export type WidgetSession = Prisma.ChatSessionGetPayload<{ include: typeof sessionInclude }>;

export function readWidgetSessionToken(request: Request) {
  const token =
    request.headers.get(WIDGET_SESSION_HEADER) || new URL(request.url).searchParams.get("session");
  return token && token.length >= 20 && token.length <= 200 ? token : null;
}

/**
 * The session this token belongs to, after applying the expiry policy: an idle or
 * over-long session is closed right here, so every caller sees the true status.
 */
export async function loadWidgetSession(chatbot: WidgetChatbot, token: string | null) {
  if (!token) {
    return null;
  }

  const session = await prisma.chatSession.findFirst({
    where: {
      sessionTokenHash: hashWidgetSessionToken(token),
      chatbotId: chatbot.id,
      workspaceId: chatbot.workspaceId,
    },
    include: sessionInclude,
  });

  if (!session) {
    return null;
  }

  const reason = getExpiryReason(session);

  if (reason) {
    await closeSession(session.id, reason);
    return prisma.chatSession.findUnique({ where: { id: session.id }, include: sessionInclude });
  }

  return session;
}

export function serializeWidgetSession(session: WidgetSession) {
  const expiresAt = getSessionExpiresAt(session);

  return {
    id: session.id,
    status: session.status,
    customerName: session.customerName,
    customerEmail: session.customerEmail,
    customerPhone: session.customerPhone,
    startedAt: session.startedAt.toISOString(),
    lastActivityAt: session.lastActivityAt.toISOString(),
    expiresAt: expiresAt?.toISOString() ?? null,
    idleTimeoutMinutes: getIdleTimeoutMinutes(session),
    closedReason: session.closedReason,
    continuesPrevious: Boolean(session.previousSessionId),
    leadState: session.leadState,
    teamReadAt: session.teamReadAt?.toISOString() ?? null,
    visitorReadAt: session.visitorReadAt?.toISOString() ?? null,
    identityVerified: Boolean(session.identityVerifiedAt),
    verificationRequired: verificationPromptForSession(session),
  };
}

export async function guardWidgetIdentityLinking({
  workspaceId,
  existingSession,
  identity,
}: {
  workspaceId: string;
  existingSession: Pick<WidgetSession, "id" | "contactId" | "identityVerifiedAt"> | null;
  identity: ContactIdentity;
}) {
  const email = normalizeEmail(identity.email);
  const phone = normalizePhone(identity.phone);
  const visitorId = normalizeVisitorId(identity.visitorId);
  const filters: Prisma.ContactWhereInput[] = [];

  if (email) filters.push({ email });
  if (phone) filters.push({ phone });

  if (filters.length > 0 && !existingSession?.identityVerifiedAt) {
    const existingMatch = await prisma.contact.findFirst({
      where: { workspaceId, OR: filters },
      orderBy: { firstSeenAt: "asc" },
    });

    if (
      existingMatch &&
      existingSession?.contactId !== existingMatch.id &&
      (!visitorId || existingMatch.visitorId !== visitorId)
    ) {
      // SEC-31: require email OTP verification before linking to an existing customer record.
      const visitorOnlyContact = visitorId
        ? await resolveContact(workspaceId, { name: identity.name, visitorId }, "WEB_WIDGET")
        : null;

      return {
        contact: visitorOnlyContact,
        deferredVerifyContact: existingMatch,
        submittedEmail: email,
      };
    }
  }

  return {
    contact: await resolveContact(workspaceId, identity, "WEB_WIDGET"),
    deferredVerifyContact: null,
    submittedEmail: email,
  };
}

export async function issueVisitorOtpChallenge({
  sessionId,
  workspaceId,
  targetContact,
  submittedEmail,
  brandName,
}: {
  sessionId: string;
  workspaceId: string;
  targetContact: { id: string; email: string | null };
  submittedEmail?: string | null;
  brandName?: string;
}) {
  const targetEmail = targetContact.email || submittedEmail || null;

  if (!targetEmail) {
    return null;
  }

  // A code that could not be emailed a moment ago would fail again: the chat stays unlinked.
  const recentFailure = await prisma.sessionEvent.findFirst({
    where: { sessionId, type: OTP_NOT_SENT_EVENT, createdAt: { gte: new Date(Date.now() - VISITOR_OTP_RETRY_AFTER_MS) } },
    select: { id: true },
  });

  if (recentFailure) {
    return null;
  }

  // The visitor already said no to linking (in this chat, or earlier from the same browser):
  // asking again on every message would be nagging. They can still verify on a later visit.
  if (await visitorDeclinedVerification(sessionId)) {
    return null;
  }

  const code = generateVisitorOtpCode();
  const verifyCodeHash = hashVisitorOtp(sessionId, code);
  const verifyCodeExpiresAt = new Date(Date.now() + VISITOR_OTP_TTL_MS);

  await prisma.chatSession.update({
    where: { id: sessionId },
    data: {
      pendingVerifyContactId: targetContact.id,
      pendingVerifyEmail: targetEmail,
      verifyCodeHash,
      verifyCodeExpiresAt,
      verifyAttempts: 0,
    },
    select: { id: true },
  });

  const delivery = await sendVisitorOtpEmail({
    workspaceId,
    email: targetEmail,
    code,
    brandName,
  });

  if (delivery.status !== "SENT") {
    // Never tell the customer a code was sent when it wasn't: the verification is dropped and
    // the chat continues as a new conversation, without the earlier history linked.
    console.warn(`[widget-otp] OTP email not sent (${delivery.status}): ${delivery.error ?? "unknown"}`);
    await prisma.chatSession.update({ where: { id: sessionId }, data: CLEARED_VERIFICATION, select: { id: true } });
    await recordSessionEvent({
      workspaceId,
      sessionId,
      type: OTP_NOT_SENT_EVENT,
      detail: `Could not email a verification code to ${maskEmail(targetEmail)} (${delivery.status}); the chat continues without linking earlier history.`,
    });
    return null;
  }

  await recordSessionEvent({
    workspaceId,
    sessionId,
    type: "IDENTITY_VERIFICATION_SENT",
    detail: `Sent a verification code to ${maskEmail(targetEmail)} before linking customer history.`,
  });

  return {
    channel: "email" as const,
    maskedEmail: maskEmail(targetEmail),
  };
}

/**
 * The visitor chose not to verify (no access to that inbox, or the code never came): the
 * conversation goes on as a new one. Nothing from the earlier history is shown or linked.
 */
export async function skipVisitorOtpChallenge({ workspaceId, sessionId }: { workspaceId: string; sessionId: string }) {
  await prisma.chatSession.update({ where: { id: sessionId }, data: CLEARED_VERIFICATION, select: { id: true } });
  await recordSessionEvent({
    workspaceId,
    sessionId,
    type: OTP_SKIPPED_EVENT,
    detail: "The visitor continued without verifying; earlier history was not linked.",
  });
}

/** True when this chat, or the same browser (visitorId) in the last 24 hours, skipped verification. */
export async function visitorDeclinedVerification(sessionId: string) {
  const session = await prisma.chatSession.findUnique({
    where: { id: sessionId },
    select: { workspaceId: true, visitorId: true, previousSessionId: true },
  });

  if (!session) {
    return false;
  }

  const sameVisitor: Prisma.SessionEventWhereInput[] = [{ sessionId }];
  if (session.previousSessionId) sameVisitor.push({ sessionId: session.previousSessionId });
  if (session.visitorId) sameVisitor.push({ session: { visitorId: session.visitorId } });

  const declined = await prisma.sessionEvent.findFirst({
    where: {
      workspaceId: session.workspaceId,
      type: OTP_SKIPPED_EVENT,
      createdAt: { gte: new Date(Date.now() - VISITOR_OTP_SKIP_REMEMBER_MS) },
      OR: sameVisitor,
    },
    select: { id: true },
  });

  return Boolean(declined);
}

export async function verifyVisitorOtpChallenge({
  workspaceId,
  session,
  code,
}: {
  workspaceId: string;
  session: WidgetSession;
  code: string;
}): Promise<
  | { ok: true; session: WidgetSession; newToken: string | null }
  | { ok: false; error: string; status: number }
> {
  if (!session.pendingVerifyContactId || !session.verifyCodeHash || !session.verifyCodeExpiresAt) {
    return { ok: false, error: "No pending email verification found.", status: 400 };
  }

  if (session.verifyCodeExpiresAt.getTime() <= Date.now()) {
    return {
      ok: false,
      error: "This verification code has expired. Request a new code to continue.",
      status: 400,
    };
  }

  if (session.verifyAttempts >= MAX_VISITOR_OTP_ATTEMPTS) {
    return {
      ok: false,
      error: "Too many incorrect codes. Request a new verification code.",
      status: 429,
    };
  }

  const trimmed = code.trim();
  const expected = hashVisitorOtp(session.id, trimmed);

  if (!/^\d{6}$/.test(trimmed) || !safeEqual(expected, session.verifyCodeHash)) {
    const nextAttempts = session.verifyAttempts + 1;
    await prisma.chatSession.update({
      where: { id: session.id },
      data: {
        verifyAttempts: nextAttempts,
        ...(nextAttempts >= MAX_VISITOR_OTP_ATTEMPTS ? { verifyCodeHash: null } : {}),
      },
      select: { id: true },
    });

    return {
      ok: false,
      error:
        nextAttempts >= MAX_VISITOR_OTP_ATTEMPTS
          ? "Too many incorrect codes. Request a new verification code."
          : "The verification code does not match. Check your email and try again.",
      status: nextAttempts >= MAX_VISITOR_OTP_ATTEMPTS ? 429 : 400,
    };
  }

  const targetContact = await prisma.contact.findFirst({
    where: { id: session.pendingVerifyContactId, workspaceId },
  });

  if (!targetContact) {
    return { ok: false, error: "Customer record no longer exists.", status: 404 };
  }

  if (session.contactId && session.contactId !== targetContact.id) {
    await mergeContacts(workspaceId, targetContact.id, session.contactId);
  } else if (session.visitorId && !targetContact.visitorId) {
    await prisma.contact.update({
      where: { id: targetContact.id },
      data: { visitorId: session.visitorId },
      select: { id: true },
    });
  }

  const now = new Date();
  const openCandidates = await prisma.chatSession.findMany({
    where: {
      workspaceId,
      chatbotId: session.chatbotId,
      contactId: targetContact.id,
      id: { not: session.id },
      status: { in: ["ACTIVE", "ESCALATED"] },
    },
    orderBy: { lastActivityAt: "desc" },
    take: 3,
    include: sessionInclude,
  });
  const existingOpen =
    openCandidates.find((candidate) => !getExpiryReason(candidate, now)) ?? null;

  if (existingOpen) {
    const { token: newToken, tokenHash } = createSessionCredentials();

    await prisma.chatMessage
      .updateMany({
        where: { sessionId: session.id },
        data: { sessionId: existingOpen.id },
      })
      .catch(() => undefined);

    const resumed = await prisma.chatSession.update({
      where: { id: existingOpen.id },
      data: {
        sessionTokenHash: tokenHash,
        customerEmail:
          targetContact.email ?? session.pendingVerifyEmail ?? existingOpen.customerEmail,
        customerPhone: targetContact.phone ?? existingOpen.customerPhone,
        visitorId: existingOpen.visitorId ?? session.visitorId,
        identityVerifiedAt: now,
        pendingVerifyContactId: null,
        pendingVerifyEmail: null,
        verifyCodeHash: null,
        verifyCodeExpiresAt: null,
        verifyAttempts: 0,
        lastActivityAt: now,
      },
      include: sessionInclude,
    });

    await prisma.chatSession
      .delete({ where: { id: session.id } })
      .catch(async () => {
        await closeSession(session.id, "CLOSED_BY_CUSTOMER").catch(() => undefined);
      });

    await recordSessionEvent({
      workspaceId,
      sessionId: resumed.id,
      contactId: targetContact.id,
      type: "IDENTITY_LINKED",
      detail:
        "Customer verified email via one-time code and resumed their existing open conversation.",
    });

    return { ok: true, session: resumed, newToken };
  }

  const updated = await prisma.chatSession.update({
    where: { id: session.id },
    data: {
      contactId: targetContact.id,
      customerEmail: targetContact.email ?? session.pendingVerifyEmail ?? session.customerEmail,
      customerPhone: targetContact.phone ?? session.customerPhone,
      identityVerifiedAt: now,
      pendingVerifyContactId: null,
      pendingVerifyEmail: null,
      verifyCodeHash: null,
      verifyCodeExpiresAt: null,
      verifyAttempts: 0,
    },
    include: sessionInclude,
  });

  await recordSessionEvent({
    workspaceId,
    sessionId: updated.id,
    contactId: targetContact.id,
    type: "IDENTITY_LINKED",
    detail: "Customer verified email via one-time code; conversation linked to their customer record.",
  });

  return { ok: true, session: updated, newToken: null };
}

type SessionForMessage =
  | {
      ok: true;
      session: WidgetSession;
      /** Only set when a new session was created: the widget must store it. */
      newToken: string | null;
      started: boolean;
      previous: { id: string; closedReason: string | null } | null;
      verificationRequired: { channel: "email"; maskedEmail: string } | null;
    }
  | { ok: false; rateLimit: RateLimitResult };

/**
 * Returns the session a new customer message belongs to. Continues the open session,
 * or starts a new one (linked to the previous session and the same Contact) when there
 * is none or the old one expired/closed. Existing customer records require email OTP
 * verification (SEC-31) before linking from an unverified browser.
 */
export async function getSessionForMessage({
  chatbot,
  token,
  identity,
  clientIpHash,
  channel = "WEB_WIDGET",
}: {
  chatbot: WidgetChatbot;
  token: string | null;
  identity: ContactIdentity;
  clientIpHash: string;
  /** Channel of a conversation started here: the website chat or a voice call. */
  channel?: "WEB_WIDGET" | "VOICE";
}): Promise<SessionForMessage> {
  const existing = await loadWidgetSession(chatbot, token);
  const { contact, deferredVerifyContact, submittedEmail } = await guardWidgetIdentityLinking({
    workspaceId: chatbot.workspaceId,
    existingSession: existing,
    identity,
  });
  const visitorId = normalizeVisitorId(identity.visitorId);

  if (existing && existing.status !== "CLOSED") {
    const updates: Prisma.ChatSessionUpdateInput = {};

    if (contact && existing.contactId !== contact.id) updates.contact = { connect: { id: contact.id } };
    // Only fill in details immediately when identity linking wasn't held for OTP verification.
    if (identity.name && identity.name !== existing.customerName) updates.customerName = identity.name;
    if (!deferredVerifyContact) {
      if (identity.email && identity.email !== existing.customerEmail) updates.customerEmail = identity.email;
      if (identity.phone && identity.phone !== existing.customerPhone) updates.customerPhone = identity.phone;
    }
    if (visitorId && !existing.visitorId) updates.visitorId = visitorId;

    let session =
      Object.keys(updates).length === 0
        ? existing
        : await prisma.chatSession.update({
            where: { id: existing.id },
            data: updates,
            include: sessionInclude,
          });

    let verificationRequired = verificationPromptForSession(session);

    if (deferredVerifyContact) {
      const alreadyPendingSameContact =
        session.pendingVerifyContactId === deferredVerifyContact.id &&
        verificationRequired !== null;

      if (!alreadyPendingSameContact) {
        await issueVisitorOtpChallenge({
          sessionId: session.id,
          workspaceId: chatbot.workspaceId,
          targetContact: deferredVerifyContact,
          submittedEmail,
          brandName: chatbot.name,
        });
        session = await prisma.chatSession.findUniqueOrThrow({
          where: { id: session.id },
          include: sessionInclude,
        });
        // Read back from the row: a code that could not be emailed leaves nothing pending.
        verificationRequired = verificationPromptForSession(session);
      }
    } else if (contact && existing.contactId !== contact.id) {
      await recordSessionEvent({
        workspaceId: chatbot.workspaceId,
        sessionId: session.id,
        contactId: contact.id,
        type: "IDENTITY_LINKED",
        detail: "Visitor identified; conversation linked to their customer record.",
      });
    }

    return {
      ok: true,
      session,
      newToken: null,
      started: false,
      previous: null,
      verificationRequired,
    };
  }

  // Reuse an existing open conversation for the same trusted contact on this chatbot
  // instead of splitting into duplicate ACTIVE/ESCALATED threads across tabs or devices.
  if (!deferredVerifyContact && contact) {
    const now = new Date();
    const openCandidates = await prisma.chatSession.findMany({
      where: {
        workspaceId: chatbot.workspaceId,
        chatbotId: chatbot.id,
        contactId: contact.id,
        status: { in: ["ACTIVE", "ESCALATED"] },
      },
      orderBy: { lastActivityAt: "desc" },
      take: 3,
      include: sessionInclude,
    });
    const openSession =
      openCandidates.find((candidate) => !getExpiryReason(candidate, now)) ?? null;

    if (openSession) {
      const { token: resumedToken, tokenHash } = createSessionCredentials();
      const updates: Prisma.ChatSessionUpdateInput = {
        sessionTokenHash: tokenHash,
        lastActivityAt: now,
      };
      if (identity.name && identity.name !== openSession.customerName) updates.customerName = identity.name;
      if (identity.email && identity.email !== openSession.customerEmail) updates.customerEmail = identity.email;
      if (identity.phone && identity.phone !== openSession.customerPhone) updates.customerPhone = identity.phone;
      if (visitorId && !openSession.visitorId) updates.visitorId = visitorId;

      const resumed = await prisma.chatSession.update({
        where: { id: openSession.id },
        data: updates,
        include: sessionInclude,
      });

      return {
        ok: true,
        session: resumed,
        newToken: resumedToken,
        started: false,
        previous: null,
        verificationRequired: verificationPromptForSession(resumed),
      };
    }
  }

  const newSessionLimit = await consumeRateLimit(
    `widget-new-session:${chatbot.id}:${clientIpHash}`,
    RATE_LIMITS.widgetNewSessionPerIp,
  );

  if (!newSessionLimit.allowed) {
    return { ok: false, rateLimit: newSessionLimit };
  }

  const { session, token: newToken } = await startSession({
    workspaceId: chatbot.workspaceId,
    channel,
    chatbotId: chatbot.id,
    contactId: contact?.id ?? (!deferredVerifyContact ? existing?.contactId ?? null : null),
    customerName: identity.name ?? existing?.customerName ?? null,
    customerEmail: deferredVerifyContact ? existing?.customerEmail ?? null : identity.email ?? existing?.customerEmail ?? null,
    customerPhone: deferredVerifyContact ? existing?.customerPhone ?? null : identity.phone ?? existing?.customerPhone ?? null,
    previousSessionId: existing?.id ?? null,
    clientIpHash,
    visitorId,
    withToken: true,
  });

  let verificationRequired: { channel: "email"; maskedEmail: string } | null = null;

  if (deferredVerifyContact) {
    verificationRequired = await issueVisitorOtpChallenge({
      sessionId: session.id,
      workspaceId: chatbot.workspaceId,
      targetContact: deferredVerifyContact,
      submittedEmail,
      brandName: chatbot.name,
    });
  }

  const withPolicy = await prisma.chatSession.findUniqueOrThrow({
    where: { id: session.id },
    include: sessionInclude,
  });

  return {
    ok: true,
    session: withPolicy,
    newToken,
    started: true,
    previous: existing ? { id: existing.id, closedReason: existing.closedReason } : null,
    verificationRequired: verificationRequired ?? verificationPromptForSession(withPolicy),
  };
}
