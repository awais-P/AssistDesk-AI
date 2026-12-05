import { requirePermission } from "@/src/lib/access";
import { Prisma } from "@/app/generated/prisma/client";
import { NextResponse } from "next/server";
import { getCurrentSession } from "@/src/lib/auth";
import { verifySmtpSettings } from "@/src/lib/mailer";
import { prisma } from "@/src/lib/prisma";
import { decryptSecret, encryptSecret } from "@/src/lib/secrets";

type InboxPayload = {
  id?: string;
  name?: string;
  emailPrefix?: string;
  senderEmail?: string;
  autoReplyEnabled?: boolean;
  autoReplyTemplateId?: string | null;
  ticketPrefix?: string;
  assignedAgentId?: string | null;
  senderName?: string;
  smtpHost?: string;
  smtpPort?: number;
  smtpUser?: string;
  smtpPassword?: string;
  smtpSecure?: boolean;
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function cleanPrefix(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export async function GET(request: Request) {
  const session = await getCurrentSession();

  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const emailPrefix = searchParams.get("emailPrefix");

  if (emailPrefix) {
    const cleaned = cleanPrefix(emailPrefix);

    if (!cleaned) {
      return NextResponse.json(
        { isAvailable: false, message: "Please enter a valid inbox prefix." },
        { status: 200 },
      );
    }

    const existing = await prisma.inbox.findFirst({
      where: {
        emailPrefix: cleaned,
        workspaceId: {
          not: session.user.workspaceId,
        },
      },
      select: {
        id: true,
      },
    });

    return NextResponse.json({
      isAvailable: !existing,
      message: existing ? "This inbox address is already taken." : "Available.",
    });
  }

  const inboxes = await prisma.inbox.findMany({
    where: {
      workspaceId: session.user.workspaceId,
    },
    orderBy: {
      createdAt: "asc",
    },
  });

  return NextResponse.json({ inboxes });
}

export async function POST(request: Request) {
  const session = await getCurrentSession();

  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }


  const forbidden = requirePermission(session.user, "integrations.manage");


  if (forbidden) {

    return forbidden;

  }

  const body = ((await request.json().catch(() => ({}))) ?? {}) as InboxPayload;
  const name = body.name?.trim();
  const emailPrefix = body.emailPrefix ? cleanPrefix(body.emailPrefix) : "";

  if (!name || !emailPrefix) {
    return NextResponse.json(
      { error: "Inbox name and email address are required." },
      { status: 400 },
    );
  }

  const duplicate = await prisma.inbox.findFirst({
    where: {
      emailPrefix,
      id: body.id
        ? {
            not: body.id,
          }
        : undefined,
    },
    select: {
      id: true,
    },
  });

  if (duplicate) {
    return NextResponse.json(
      { error: "This inbox email address is already in use." },
      { status: 409 },
    );
  }

  const senderEmail = body.senderEmail?.trim().toLowerCase() || session.user.email;

  if (!EMAIL_PATTERN.test(senderEmail)) {
    return NextResponse.json(
      { error: "Sender email must be a valid address, like support@yourcompany.com." },
      { status: 400 },
    );
  }

  const storedInbox = body.id
    ? await prisma.inbox.findFirst({
        where: { id: body.id, workspaceId: session.user.workspaceId },
        select: { smtpPassword: true, smtpHost: true },
      })
    : null;
  const smtpHost = body.smtpHost?.trim() || null;
  const smtpPort = smtpHost ? Math.round(Number(body.smtpPort) || 587) : null;
  const smtpUser = smtpHost ? body.smtpUser?.trim() || null : null;
  const smtpSecure = smtpHost ? (body.smtpSecure ?? smtpPort === 465) : true;
  const submittedPassword = body.smtpPassword?.trim() || "";
  const smtpPassword = smtpHost
    ? submittedPassword
      ? encryptSecret(submittedPassword)
      : storedInbox?.smtpHost
        ? storedInbox.smtpPassword
        : null
    : null;

  if (smtpHost) {
    if (!smtpPort || smtpPort < 1 || smtpPort > 65535) {
      return NextResponse.json({ error: "SMTP port must be between 1 and 65535." }, { status: 400 });
    }

    try {
      await verifySmtpSettings({
        host: smtpHost,
        port: smtpPort,
        secure: smtpSecure,
        user: smtpUser,
        password: decryptSecret(smtpPassword),
      });
    } catch (error) {
      return NextResponse.json(
        {
          error: `Could not connect to ${smtpHost}: ${
            error instanceof Error ? error.message : "connection failed"
          }. Check the host, port, username and password (Gmail and Outlook need an app password).`,
        },
        { status: 400 },
      );
    }
  }

  // FR-15.5: the auto-reply sends a canned response from this workspace.
  const autoReplyTemplateId =
    typeof body.autoReplyTemplateId === "string" && body.autoReplyTemplateId.trim()
      ? body.autoReplyTemplateId.trim()
      : null;
  const autoReplyEnabled = body.autoReplyEnabled === true;

  if (autoReplyTemplateId) {
    const template = await prisma.cannedResponse.findFirst({
      where: { id: autoReplyTemplateId, workspaceId: session.user.workspaceId },
      select: { id: true },
    });

    if (!template) {
      return NextResponse.json({ error: "That canned response doesn't exist in this workspace." }, { status: 400 });
    }
  }

  if (autoReplyEnabled && !autoReplyTemplateId) {
    return NextResponse.json({ error: "Choose the canned response to send as the auto-reply." }, { status: 400 });
  }

  const data = {
    workspaceId: session.user.workspaceId,
    name,
    emailPrefix,
    ticketPrefix:
      body.ticketPrefix?.trim().toUpperCase() ||
      name.slice(0, 2).toUpperCase() ||
      "AD",
    autoReplyEnabled,
    autoReplyTemplateId,
    senderEmail,
    senderName: body.senderName?.trim().slice(0, 80) || null,
    smtpHost,
    smtpPort,
    smtpUser,
    smtpPassword,
    smtpSecure,
  };

  let inbox;

  try {
    // BUG-14: create/update and assign the agent in a transaction and return 409 if a
    // concurrent request claims the same emailPrefix first (P2002).
    inbox = await prisma.$transaction(async (tx) => {
      let saved;

      if (body.id) {
        const existingInbox = await tx.inbox.findFirst({
          where: {
            id: body.id,
            workspaceId: session.user.workspaceId,
          },
          select: {
            id: true,
          },
        });

        if (!existingInbox) {
          return null;
        }

        saved = await tx.inbox.update({
          where: {
            id: body.id,
          },
          data,
        });
      } else {
        saved = await tx.inbox.create({
          data,
        });
      }

      if (body.assignedAgentId) {
        const assignedAgent = await tx.aIAgent.findFirst({
          where: {
            id: body.assignedAgentId,
            workspaceId: session.user.workspaceId,
          },
          select: {
            id: true,
          },
        });

        if (assignedAgent) {
          await tx.aIAgent.updateMany({
            where: {
              workspaceId: session.user.workspaceId,
              inboxId: saved.id,
              id: {
                not: assignedAgent.id,
              },
            },
            data: {
              inboxId: null,
            },
          });

          await tx.aIAgent.update({
            where: {
              id: assignedAgent.id,
            },
            data: {
              inboxId: saved.id,
            },
          });
        }
      } else if (body.id) {
        await tx.aIAgent.updateMany({
          where: {
            workspaceId: session.user.workspaceId,
            inboxId: saved.id,
          },
          data: {
            inboxId: null,
          },
        });
      }

      return saved;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return NextResponse.json(
        { error: "This inbox email address is already in use." },
        { status: 409 },
      );
    }

    throw error;
  }

  if (!inbox) {
    return NextResponse.json(
      { error: "Inbox not found in this workspace." },
      { status: 404 },
    );
  }

  return NextResponse.json({ inbox });
}
