import { requirePermission } from "@/src/lib/access";
import { canAssignRole } from "@/src/lib/rbac";
import { NextResponse } from "next/server";
import { Prisma } from "@/app/generated/prisma/client";
import {
  createUniqueUsername,
  generateEmailVerificationToken,
  generateTemporaryPassword,
  getCurrentSession,
  hashPassword,
  isValidEmail,
} from "@/src/lib/auth";
import { auditUser } from "@/src/lib/audit";
import { checkLimit, limitMessage } from "@/src/lib/billing";
import { sendVerificationEmail } from "@/src/lib/mailer";
import { createNotification } from "@/src/lib/notifications";
import { prisma } from "@/src/lib/prisma";

type CreateUsersPayload = {
  emails?: unknown;
  role?: unknown;
};

const publicUserSelect = {
  id: true,
  fullName: true,
  username: true,
  email: true,
  role: true,
  isActive: true,
  mustChangePassword: true,
  lastSeenAt: true,
  createdAt: true,
} as const;

function createNameFromEmail(email: string) {
  const localPart = email.split("@")[0] || "user";

  return localPart
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export async function POST(request: Request) {
  const session = await getCurrentSession();

  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const forbidden = requirePermission(session.user, "team.manage");

  if (forbidden) {
    return forbidden;
  }

  const body = ((await request.json().catch(() => ({}))) ?? {}) as CreateUsersPayload;
  const role = typeof body.role === "string" ? body.role : "AGENT";

  if (!canAssignRole(session.user, role)) {
    return NextResponse.json(
      { error: "You can only invite members with a role below your own (Admin, Manager or Agent)." },
      { status: 403 },
    );
  }

  const emails = (Array.isArray(body.emails) ? body.emails : [])
    .filter((email): email is string => typeof email === "string")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);

  if (emails.length === 0) {
    return NextResponse.json(
      { error: "Please enter at least one email address." },
      { status: 400 },
    );
  }

  const invalid = emails.find((email) => !isValidEmail(email));

  if (invalid) {
    return NextResponse.json(
      { error: `"${invalid}" is not a valid email address.` },
      { status: 400 },
    );
  }

  const uniqueEmails = [...new Set(emails)].slice(0, 20);
  const existingUsers = await prisma.user.findMany({
    where: { email: { in: uniqueEmails } },
    select: { email: true },
  });
  const existingEmailSet = new Set(existingUsers.map((user) => user.email));
  const newEmails = uniqueEmails.filter((email) => !existingEmailSet.has(email));

  if (newEmails.length === 0) {
    return NextResponse.json(
      { error: "All provided email addresses already have an AssistDesk account." },
      { status: 409 },
    );
  }

  // Module 3: the plan's team size.
  const planCheck = await checkLimit(session.user.workspaceId, "seats", newEmails.length);

  if (!planCheck.allowed) {
    return NextResponse.json({ error: limitMessage("seats", planCheck), code: "plan_limit" }, { status: 402 });
  }

  const prepared = await Promise.all(
    newEmails.map(async (email) => ({
      email,
      fullName: createNameFromEmail(email),
      username: await createUniqueUsername(email.split("@")[0] || "user"),
      temporaryPassword: generateTemporaryPassword(),
      verificationToken: generateEmailVerificationToken(),
      verificationExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    })),
  );

  let created: Array<{
    id: string;
    fullName: string;
    username: string;
    email: string;
    role: string;
    isActive: boolean;
    mustChangePassword: boolean;
    lastSeenAt: Date | null;
    createdAt: Date;
    temporaryPassword: string;
    verificationToken: string;
  }>;

  try {
    // BUG-14: create all invited members inside one transaction so concurrent duplicates return 409 instead of partial writes or 500.
    created = await prisma.$transaction(async (tx) => {
      const results = [];

      for (const item of prepared) {
        const user = await tx.user.create({
          data: {
            workspaceId: session.user.workspaceId,
            fullName: item.fullName,
            username: item.username,
            email: item.email,
            passwordHash: await hashPassword(item.temporaryPassword),
            role: role as "ADMIN" | "MANAGER" | "AGENT",
            isActive: true,
            // SEC-17: invited users must confirm their email via the verification link.
            isEmailVerified: false,
            emailVerified: null,
            emailVerificationToken: item.verificationToken,
            emailVerificationExpiresAt: item.verificationExpiresAt,
            mustChangePassword: true,
          },
          select: publicUserSelect,
        });

        // Returned once so the admin can share it; only the bcrypt hash is stored.
        results.push({
          ...user,
          temporaryPassword: item.temporaryPassword,
          verificationToken: item.verificationToken,
        });
      }

      return results;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return NextResponse.json(
        { error: "One or more provided email addresses already have an AssistDesk account." },
        { status: 409 },
      );
    }

    throw error;
  }

  for (const user of created) {
    await sendVerificationEmail({
      email: user.email,
      fullName: user.fullName,
      verificationToken: user.verificationToken,
    }).catch((err) => {
      console.error("[users] Failed to send verification email:", err);
    });
  }

  await createNotification({
    workspaceId: session.user.workspaceId,
    type: "TEAM_INVITE",
    title: `${session.user.fullName} added ${created.length} team member(s)`,
    body: created.map((user) => user.email).join(", "),
    link: "/dashboard/users",
  });

  for (const user of created) {
    await auditUser(session.user, {
      action: "user.created",
      category: "users",
      summary: `${session.user.fullName} added ${user.email} as ${String(user.role).toLowerCase()}`,
      targetType: "user",
      targetId: user.id,
      metadata: { email: user.email, role: user.role },
      request,
    });
  }

  return NextResponse.json({
    users: created.map(({ verificationToken: _verificationToken, ...user }) => user),
    skipped: uniqueEmails.filter((email) => existingEmailSet.has(email)),
  });
}
