import { NextResponse } from "next/server";
import {
  AUTH_COOKIE_NAME,
  checkLoginRateLimit,
  clearFailedLogins,
  createSession,
  hashPassword,
  recordFailedLogin,
  sessionCookieOptions,
  verifyPassword,
} from "@/src/lib/auth";
import { recordAudit } from "@/src/lib/audit";
import { ensureDemoData } from "@/src/lib/demo-data";
import { prisma } from "@/src/lib/prisma";
import { getWorkspaceSetupRedirect, getWorkspaceSetupState } from "@/src/lib/setup";

type LoginPayload = {
  email?: unknown;
  password?: unknown;
};

export async function POST(request: Request) {
  const body = ((await request.json().catch(() => ({}))) ?? {}) as LoginPayload;
  const identifier = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!identifier || !password) {
    return NextResponse.json(
      { error: "Please enter both your email (or username) and password." },
      { status: 400 },
    );
  }

  const retryAfter = await checkLoginRateLimit(identifier, request);

  if (retryAfter > 0) {
    return NextResponse.json(
      {
        error: `Too many failed sign-in attempts. Try again in ${Math.ceil(retryAfter / 60)} minute(s).`,
        retryAfterSeconds: retryAfter,
      },
      { status: 429, headers: { "Retry-After": String(retryAfter) } },
    );
  }

  // Demo data is only for local development and must be switched on explicitly.
  await ensureDemoData();

  const user = await prisma.user.findFirst({
    where: {
      isActive: true,
      ...(identifier.includes("@") ? { email: identifier } : { username: identifier }),
    },
    omit: { passwordHash: false },
  });
  const verification = user
    ? await verifyPassword(password, user.passwordHash)
    : { valid: false, needsRehash: false };

  if (!user || !verification.valid) {
    await recordFailedLogin(identifier, request);

    // Module 11 FE-5: a wrong password for a real account is logged in its workspace.
    if (user) {
      await recordAudit({
        workspaceId: user.workspaceId,
        actor: { type: "USER", id: user.id, name: user.fullName },
        action: "auth.login_failed",
        category: "auth",
        outcome: "FAILED",
        summary: `Failed sign-in for ${user.email} (wrong password)`,
        targetType: "user",
        targetId: user.id,
        request,
      });
    }

    return NextResponse.json(
      { error: "Invalid email/username or password." },
      { status: 401 },
    );
  }

  if (!user.isEmailVerified && !user.emailVerified) {
    return NextResponse.json(
      {
        error: "Your email is not verified. Please check your inbox for the confirmation email before logging in.",
        unverified: true,
        email: user.email,
      },
      { status: 403 },
    );
  }

  await clearFailedLogins(identifier, request);

  if (verification.needsRehash) {
    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await hashPassword(password) },
      select: { id: true },
    });
  }

  const isWorkspaceAdmin = user.role === "OWNER" || user.role === "ADMIN";
  const workspaceState = isWorkspaceAdmin ? await getWorkspaceSetupState(user.workspaceId) : null;
  const redirectTo = user.mustChangePassword
    ? "/dashboard/profile?changePassword=1"
    : isWorkspaceAdmin
      ? getWorkspaceSetupRedirect(workspaceState)
      : "/dashboard";
  const session = await createSession(user.id);
  await recordAudit({
    workspaceId: user.workspaceId,
    actor: { type: "USER", id: user.id, name: user.fullName },
    action: "auth.login",
    category: "auth",
    summary: `${user.fullName} signed in`,
    targetType: "user",
    targetId: user.id,
    request,
  });
  const response = NextResponse.json({ success: true, redirectTo });

  response.cookies.set(AUTH_COOKIE_NAME, session.token, sessionCookieOptions(session.expiresAt));

  return response;
}
