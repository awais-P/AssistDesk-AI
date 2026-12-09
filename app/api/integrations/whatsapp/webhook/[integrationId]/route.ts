import { NextResponse, after } from "next/server";
import { handleChannelInbound, reportDeliveryFailure } from "@/src/lib/integrations/channel-inbound";
import { readIntegrationConfig } from "@/src/lib/integrations/config";
import {
  parseWhatsAppMessages,
  sendWhatsAppText,
  verifyWhatsAppSignature,
} from "@/src/lib/integrations/whatsapp";
import {
  maybeSendWhatsAppVoiceNote,
  prepareInboundWhatsAppMessage,
} from "@/src/lib/integrations/whatsapp-media";
import { prisma } from "@/src/lib/prisma";
import { safeEqual } from "@/src/lib/secrets";

type WhatsAppWebhookRouteContext = {
  params: Promise<{
    integrationId: string;
  }>;
};

/** "+92•••••4567": enough to recognise a customer in the logs without printing the number. */
function maskPhone(waId: string) {
  return `+${waId.slice(0, 2)}•••••${waId.slice(-4)}`;
}

/**
 * Phone number IDs of incoming customer messages in this payload. Status updates (sent,
 * delivered, read) carry no messages and are left out.
 */
function inboundPhoneNumberIds(payload: Parameters<typeof parseWhatsAppMessages>[0]) {
  const ids = new Set<string>();

  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field === "messages" && change.value?.messages?.length && change.value.metadata?.phone_number_id) {
        ids.add(change.value.metadata.phone_number_id);
      }
    }
  }

  return ids;
}

async function findWhatsAppIntegration(integrationId: string) {
  return prisma.integration.findFirst({
    where: { id: integrationId, type: "WHATSAPP" },
    select: {
      id: true,
      workspaceId: true,
      agentId: true,
      name: true,
      isActive: true,
      webhookSecret: true,
      config: true,
    },
  });
}

/** Meta webhook verification handshake (hub.challenge). */
export async function GET(request: Request, context: WhatsAppWebhookRouteContext) {
  const { integrationId } = await context.params;
  const url = new URL(request.url);
  const integration = await findWhatsAppIntegration(integrationId);
  const verifyToken = url.searchParams.get("hub.verify_token") || "";

  if (
    !integration?.webhookSecret ||
    url.searchParams.get("hub.mode") !== "subscribe" ||
    !safeEqual(verifyToken, integration.webhookSecret)
  ) {
    return new Response("Verification failed", { status: 403 });
  }

  return new Response(url.searchParams.get("hub.challenge") || "", {
    headers: { "Content-Type": "text/plain" },
  });
}

/** WhatsApp Cloud API message webhook. */
export async function POST(request: Request, context: WhatsAppWebhookRouteContext) {
  const { integrationId } = await context.params;
  const rawBody = await request.text();
  const integration = await findWhatsAppIntegration(integrationId);

  if (!integration) {
    console.warn(
      `[whatsapp] Webhook for an unknown connection (${integrationId.slice(0, 40)}): the callback URL in Meta does not match a WhatsApp connection. Copy it again from Integrations.`,
    );
    return NextResponse.json({ error: "Unknown integration." }, { status: 404 });
  }

  const config = readIntegrationConfig("WHATSAPP", integration.config);

  if (
    !config.appSecret ||
    !verifyWhatsAppSignature({
      appSecret: config.appSecret,
      rawBody,
      signature: request.headers.get("x-hub-signature-256"),
    })
  ) {
    console.warn(
      config.appSecret
        ? `[whatsapp] ${integration.name}: signature check failed. The App Secret saved in AssistDesk is not the Meta app's App Secret (App settings → Basic).`
        : `[whatsapp] ${integration.name}: no App Secret saved, so the message cannot be checked. Add it under Integrations → WhatsApp.`,
    );
    return NextResponse.json({ error: "Invalid signature." }, { status: 401 });
  }

  let payload: Parameters<typeof parseWhatsAppMessages>[0];

  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid payload." }, { status: 400 });
  }

  const incomingFor = inboundPhoneNumberIds(payload);

  if (!integration.isActive || !config.phoneNumberId || !config.accessToken) {
    if (incomingFor.size > 0) {
      console.warn(
        `[whatsapp] ${integration.name}: message ignored because the connection is ${
          !integration.isActive ? "switched off" : !config.phoneNumberId ? "missing its Phone number ID" : "missing its access token"
        }.`,
      );
    }
    return NextResponse.json({ ok: true });
  }

  const { messages, unsupported } = parseWhatsAppMessages(payload, config.phoneNumberId);

  if (incomingFor.size > 0 && !incomingFor.has(config.phoneNumberId)) {
    console.warn(
      `[whatsapp] ${integration.name}: message ignored. It was sent to phone number ID ${[...incomingFor].join(", ")}, but this connection is set to ${config.phoneNumberId}.`,
    );
  }

  for (const message of [...messages, ...unsupported]) {
    console.info(`[whatsapp] ${integration.name}: message from ${maskPhone(message.from)} received.`);
  }

  // Meta retries webhooks that are slow to respond, so replies are sent after the ack.
  after(async () => {
    for (const message of messages) {
      try {
        const prepared = await prepareInboundWhatsAppMessage({
          message,
          accessToken: config.accessToken,
        });

        await handleChannelInbound({
          integration,
          channel: "WHATSAPP",
          conversationKey: message.from,
          externalMessageId: `wa:${message.messageId}`,
          identity: { whatsappId: message.from, name: message.name },
          customerName: message.name,
          customerPhone: `+${message.from}`,
          text: prepared.text,
          attachments: prepared.attachments,
          extraSystemPrompt: prepared.extraSystemPrompt,
          deliver: async (reply) => {
            await sendWhatsAppText({
              accessToken: config.accessToken,
              phoneNumberId: config.phoneNumberId,
              to: message.from,
              text: reply,
            });

            if (prepared.wasVoiceNote) {
              await maybeSendWhatsAppVoiceNote({
                accessToken: config.accessToken,
                phoneNumberId: config.phoneNumberId,
                to: message.from,
                replyText: reply,
              }).catch((error) =>
                console.warn("[whatsapp] Failed to send outbound voice note:", error),
              );
            }
          },
        });
      } catch (error) {
        console.error("[whatsapp] Failed to handle message:", error);
      }
    }

    for (const message of unsupported) {
      await sendWhatsAppText({
        accessToken: config.accessToken,
        phoneNumberId: config.phoneNumberId,
        to: message.from,
        text: "Sorry, I can only read text, images, documents, and voice notes right now.",
      }).catch((error) =>
        reportDeliveryFailure({ integration, channel: "WHATSAPP", error, what: "The unsupported-message notice" }),
      );
    }
  });

  return NextResponse.json({ ok: true });
}
