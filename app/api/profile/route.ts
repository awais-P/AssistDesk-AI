import { NextResponse } from "next/server";
import {
  generateEmailVerificationToken,
  getCurrentSession,
  isValidEmail,
  revokeUserSessions,
} from "@/src/lib/auth";
import { sendVerificationEmail } from "@/src/lib/mailer";
import { prisma } from "@/src/lib/prisma";

type UpdateProfilePayload = {
  fullName?: unknown;
  email?: unknown;
};

export async function PATCH(request: Request) {
  const session = await getCurrentSession();

  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as UpdateProfilePayload | null;

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const fullName = typeof body.fullName === "string" ? body.fullName.trim().slice(0, 80) : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";

  if (!fullName || !email) {
    return NextResponse.json(
      { error: "Full name and email are required." },
      { status: 400 },
    );
  }

  if (!isValidEmail(email)) {
    return NextResponse.json(
      { error: "Please enter a valid email address, like name@company.com." },
      { status: 400 },
    );
  }

  const existingUser = await prisma.user.findFirst({
    where: {
      OR: [{ email }, { username: email }],
      id: { not: session.user.id },
    },
    select: { id: true },
  });

  if (existingUser) {
    return NextResponse.json(
      { error: "This email is already used by another account." },
      { status: 409 },
    );
  }

  // SEC-17: changing the profile email resets verification and sends a new confirmation link.
  const emailChanged = email !== session.user.email.toLowerCase();
  const verificationToken = emailChanged ? generateEmailVerificationToken() : null;
  const verificationExpiresAt = emailChanged ? new Date(Date.now() + 24 * 60 * 60 * 1000) : null;

  const user = await prisma.user.update({
    where: { id: session.user.id },
    data: {
      fullName,
      email,
      ...(emailChanged
        ? {
            isEmailVerified: false,
            emailVerified: null,
            emailVerificationToken: verificationToken,
            emailVerificationExpiresAt: verificationExpiresAt,
          }
        : {}),
    },
    select: { id: true, fullName: true, email: true, username: true, role: true, isEmailVerified: true },
  });

  if (emailChanged && verificationToken) {
    await sendVerificationEmail({
      email,
      fullName,
      verificationToken,
    }).catch((err) => {
      console.error("[profile] Failed to send email verification link:", err);
    });
    await revokeUserSessions(session.user.id);

    return NextResponse.json({
      user,
      emailVerificationRequired: true,
      redirectTo: `/verify-email?pending=true&email=${encodeURIComponent(email)}`,
    });
  }

  return NextResponse.json({ user, emailVerificationRequired: false });
}
