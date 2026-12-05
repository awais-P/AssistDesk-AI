import { can } from "@/src/lib/permissions";
import { requirePermission } from "@/src/lib/access";
import { auditUser } from "@/src/lib/audit";
import { createNotification } from "@/src/lib/notifications";
import { NextResponse } from "next/server";
import { getCurrentSession } from "@/src/lib/auth";
import { prisma } from "@/src/lib/prisma";
import { Prisma } from "@/app/generated/prisma/client";
import {
  integrationInclude,
  serializeIntegration,
} from "@/src/lib/integrations/serialize";
import {
  mergeIntegrationConfig,
  missingSecretFields,
  readIntegrationConfig,
} from "@/src/lib/integrations/config";
import { describeMailboxError, testMailbox } from "@/src/lib/email-mailbox";
import { isMailboxProvider, mailboxSettings } from "@/src/lib/email-mailbox-settings";
import { testSlackConnection } from "@/src/lib/integrations/slack";
import { testWhatsAppConnection } from "@/src/lib/integrations/whatsapp";
import { generateToken } from "@/src/lib/secrets";

type IntegrationTypeValue = "EMAIL" | "WHATSAPP" | "SLACK" | "VOICE";

type IntegrationPayload = {
  id?: string;
  type?: string;
  name?: string;
  provider?: string;
  supportAddress?: string | null;
  forwardingAddress?: string | null;
  inboxId?: string | null;
  agentId?: string | null;
  isActive?: boolean;
  config?: Record<string, unknown> | null;
};

const supportedTypes = new Set<IntegrationTypeValue>(["EMAIL", "WHATSAPP", "SLACK"]);

async function testConnection(
  type: IntegrationTypeValue,
  config: Record<string, unknown>,
  provider: string,
): Promise<{
  status: "CONNECTED" | "ERROR";
  statusMessage: string;
  externalId: string | null;
  discovered: Record<string, string>;
}> {
  const plain = readIntegrationConfig(type, config as Prisma.JsonValue);

  if (type === "EMAIL") {
    // Forwarded email needs no login; a mailbox connection (Gmail) is tested by logging in.
    if (!isMailboxProvider(provider)) {
      return { status: "CONNECTED", statusMessage: "Ready to receive email.", externalId: null, discovered: {} };
    }

    const settings = mailboxSettings(provider, plain);

    if (!settings) {
      return {
        status: "ERROR",
        statusMessage: `Enter the ${provider} address and its app password.`,
        externalId: null,
        discovered: {},
      };
    }

    try {
      await testMailbox(settings);
    } catch (error) {
      return { status: "ERROR", statusMessage: describeMailboxError(error), externalId: null, discovered: {} };
    }

    return {
      status: "CONNECTED",
      statusMessage: `Connected to ${settings.user}. New emails become tickets within about 30 seconds.`,
      externalId: `mailbox:${settings.user}`,
      discovered: {},
    };
  }

  const missing = missingSecretFields(type, plain);

  if (missing.length > 0) {
    return {
      status: "ERROR",
      statusMessage: `Missing ${missing.join(", ")}.`,
      externalId: null,
      discovered: {},
    };
  }

  try {
    if (type === "SLACK") {
      const result = await testSlackConnection(plain.botToken);

      return {
        status: "CONNECTED",
        statusMessage: `Connected to Slack workspace ${result.teamName}.`,
        externalId: result.teamId,
        discovered: { botUserId: result.botUserId, teamName: result.teamName },
      };
    }

    if (type === "WHATSAPP") {
      if (!plain.phoneNumberId) {
        return {
          status: "ERROR",
          statusMessage: "Missing phoneNumberId.",
          externalId: null,
          discovered: {},
        };
      }

      const result = await testWhatsAppConnection(plain.accessToken, plain.phoneNumberId);

      return {
        status: "CONNECTED",
        statusMessage: `Connected to WhatsApp number ${result.displayPhoneNumber ?? plain.phoneNumberId}.`,
        externalId: plain.phoneNumberId,
        discovered: {
          ...(result.displayPhoneNumber ? { displayPhoneNumber: result.displayPhoneNumber } : {}),
          ...(result.verifiedName ? { verifiedName: result.verifiedName } : {}),
        },
      };
    }
  } catch (error) {
    return {
      status: "ERROR",
      statusMessage:
        error instanceof Error
          ? `${error.message}. Check the token and try again.`
          : "Connection test failed.",
      externalId: null,
      discovered: {},
    };
  }

  return { status: "CONNECTED", statusMessage: "Ready to receive email.", externalId: null, discovered: {} };
}

export async function GET() {
  const session = await getCurrentSession();

  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const integrations = await prisma.integration.findMany({
    where: {
      workspaceId: session.user.workspaceId,
    },
    include: integrationInclude,
    orderBy: {
      createdAt: "asc",
    },
  });

  const includeSecrets = can(session.user, "integrations.manage");
  return NextResponse.json({
    integrations: integrations.map((integration) =>
      serializeIntegration(integration, { includeSecrets }),
    ),
  });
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

  const body = ((await request.json().catch(() => ({}))) ?? {}) as IntegrationPayload;
  const type = (body.type || "EMAIL") as IntegrationTypeValue;
  const name = body.name?.trim();

  if (!supportedTypes.has(type)) {
    return NextResponse.json(
      { error: "Selected integration type is not supported yet." },
      { status: 400 },
    );
  }

  if (!name) {
    return NextResponse.json(
      { error: "Integration name is required." },
      { status: 400 },
    );
  }

  if (body.inboxId) {
    const inbox = await prisma.inbox.findFirst({
      where: {
        id: body.inboxId,
        workspaceId: session.user.workspaceId,
      },
      select: { id: true },
    });

    if (!inbox) {
      return NextResponse.json(
        { error: "Selected inbox was not found for this workspace." },
        { status: 404 },
      );
    }
  }

  if (body.agentId) {
    const agent = await prisma.aIAgent.findFirst({
      where: {
        id: body.agentId,
        workspaceId: session.user.workspaceId,
      },
      select: { id: true },
    });

    if (!agent) {
      return NextResponse.json(
        { error: "Selected AI agent was not found for this workspace." },
        { status: 404 },
      );
    }
  }

  if (type !== "EMAIL" && !body.agentId) {
    return NextResponse.json(
      { error: "Choose the AI agent that should answer this channel." },
      { status: 400 },
    );
  }

  const existing = body.id
    ? await prisma.integration.findFirst({
        where: {
          id: body.id,
          workspaceId: session.user.workspaceId,
        },
        select: {
          id: true,
          type: true,
          webhookSecret: true,
          config: true,
        },
      })
    : null;

  if (body.id && !existing) {
    return NextResponse.json(
      { error: "Integration not found." },
      { status: 404 },
    );
  }

  if (existing && existing.type !== type) {
    return NextResponse.json(
      { error: "The integration type cannot be changed. Create a new integration instead." },
      { status: 400 },
    );
  }

  const mergedConfig = mergeIntegrationConfig(type, body.config, existing?.config);
  const provider =
    body.provider?.trim() || (type === "SLACK" ? "Slack" : type === "WHATSAPP" ? "Meta Cloud API" : "Custom");
  const connection = await testConnection(type, mergedConfig, provider);
  // A mailbox connection receives at its own address; customer replies must go back to it.
  const mailboxAddress =
    type === "EMAIL" && isMailboxProvider(provider)
      ? readIntegrationConfig(type, mergedConfig as Prisma.JsonValue).mailboxUser?.trim().toLowerCase() || null
      : null;

  const data = {
    workspaceId: session.user.workspaceId,
    type,
    name: name.slice(0, 80),
    provider,
    status: connection.status,
    statusMessage: connection.statusMessage,
    externalId: connection.externalId,
    supportAddress:
      type === "EMAIL" ? mailboxAddress || body.supportAddress?.trim().toLowerCase() || null : null,
    forwardingAddress:
      type === "EMAIL" ? body.forwardingAddress?.trim().toLowerCase() || null : null,
    inboxId: body.inboxId || null,
    agentId: body.agentId || null,
    isActive: body.isActive ?? true,
    config: { ...mergedConfig, ...connection.discovered } as Prisma.InputJsonValue,
    webhookSecret: existing?.webhookSecret || generateToken(24),
  };

  try {
    const integration = existing
      ? await prisma.integration.update({
          where: { id: existing.id },
          data,
          include: integrationInclude,
        })
      : await prisma.integration.create({
          data,
          include: integrationInclude,
        });

    if (integration.agentId && integration.inboxId && type === "EMAIL") {
      await prisma.aIAgent.update({
        where: {
          id: integration.agentId,
        },
        data: {
          inboxId: integration.inboxId,
        },
      });
    }

    if (connection.status === "ERROR") {
      await createNotification({
        workspaceId: session.user.workspaceId,
        type: "INTEGRATION_ERROR",
        severity: "ERROR",
        title: `${integration.name} could not connect`,
        body: connection.statusMessage,
        link: "/dashboard/integrations",
        dedupeMinutes: 5,
      });
    }

    await auditUser(session.user, {
      action: existing ? "integration.updated" : "integration.created",
      category: "integrations",
      summary: `${session.user.fullName} ${existing ? "updated" : "connected"} ${integration.name} (${type.toLowerCase()})`,
      targetType: "integration",
      targetId: integration.id,
      metadata: { type, provider: integration.provider, status: integration.status },
      request,
    });

    return NextResponse.json({ integration: serializeIntegration(integration, { includeSecrets: true }) });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return NextResponse.json(
        {
          error:
            type === "SLACK"
              ? "This Slack workspace is already connected to AssistDesk."
              : type === "EMAIL"
                ? "This mailbox is already connected to AssistDesk."
                : "This WhatsApp number is already connected to AssistDesk.",
        },
        { status: 409 },
      );
    }

    throw error;
  }
}
