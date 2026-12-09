import { createHmac } from "node:crypto";
import { safeEqual } from "../secrets";

export type WhatsAppConfig = {
  accessToken: string;
  phoneNumberId: string;
  appSecret: string;
  displayPhoneNumber?: string;
  verifiedName?: string;
};

function graphUrl(path: string) {
  const version = process.env.WHATSAPP_GRAPH_VERSION?.trim() || "v23.0";
  return `https://graph.facebook.com/${version}/${path}`;
}

/**
 * Verifies the X-Hub-Signature-256 header Meta sends with every webhook
 * (HMAC-SHA256 of the raw body using the app secret).
 */
export function verifyWhatsAppSignature({
  appSecret,
  rawBody,
  signature,
}: {
  appSecret: string;
  rawBody: string;
  signature: string | null;
}) {
  if (!signature) {
    return false;
  }

  const expected = `sha256=${createHmac("sha256", appSecret).update(rawBody).digest("hex")}`;
  return safeEqual(expected, signature);
}

export type WhatsAppMediaKind = "image" | "document" | "audio";

export type WhatsAppInboundMedia = {
  kind: WhatsAppMediaKind;
  mediaId: string;
  mimeType: string | null;
  fileName: string | null;
  caption: string | null;
  isVoice?: boolean;
};

const WHATSAPP_MAX_MEDIA_BYTES = 10 * 1024 * 1024;

export function whatsAppMediaKindForMime(mimeType: string | null | undefined): WhatsAppMediaKind {
  const normalized = (mimeType || "").split(";")[0].trim().toLowerCase();

  if (normalized.startsWith("image/")) {
    return "image";
  }

  if (normalized.startsWith("audio/")) {
    return "audio";
  }

  return "document";
}

/** A Graph API error with Meta's error code (190: the access token expired or was revoked). */
export class WhatsAppApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: number | null,
  ) {
    super(message);
    this.name = "WhatsAppApiError";
  }
}

/** Meta rejected the access token: expired (e.g. a temporary or 60-day token), revoked or wrong. */
export function isWhatsAppTokenError(error: unknown) {
  return error instanceof WhatsAppApiError && (error.code === 190 || error.status === 401);
}

async function graphRequest<T>(path: string, accessToken: string, init?: RequestInit) {
  const response = await fetch(graphUrl(path), {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await response.json().catch(() => ({}))) as T & {
    error?: { message?: string; code?: number };
  };

  if (!response.ok) {
    throw new WhatsAppApiError(
      `WhatsApp API error: ${data.error?.message ?? response.status}`,
      response.status,
      typeof data.error?.code === "number" ? data.error.code : null,
    );
  }

  return data;
}

export async function testWhatsAppConnection(accessToken: string, phoneNumberId: string) {
  const data = await graphRequest<{ display_phone_number?: string; verified_name?: string }>(
    `${encodeURIComponent(phoneNumberId)}?fields=display_phone_number,verified_name`,
    accessToken,
  );

  return {
    displayPhoneNumber: data.display_phone_number ?? null,
    verifiedName: data.verified_name ?? null,
  };
}

export async function sendWhatsAppText({
  accessToken,
  phoneNumberId,
  to,
  text,
}: {
  accessToken: string;
  phoneNumberId: string;
  to: string;
  text: string;
}) {
  await graphRequest(`${encodeURIComponent(phoneNumberId)}/messages`, accessToken, {
    method: "POST",
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to,
      type: "text",
      text: { preview_url: false, body: text.slice(0, 4096) },
    }),
  });
}

/** Downloads an inbound WhatsApp media asset by media ID (metadata lookup -> binary fetch). */
export async function downloadWhatsAppMedia({
  accessToken,
  mediaId,
  maxBytes = WHATSAPP_MAX_MEDIA_BYTES,
}: {
  accessToken: string;
  mediaId: string;
  maxBytes?: number;
}) {
  const metadata = await graphRequest<{
    url?: string;
    mime_type?: string;
    file_size?: number;
  }>(encodeURIComponent(mediaId), accessToken);

  if (!metadata.url) {
    throw new Error("WhatsApp media lookup did not return a download URL.");
  }

  if (typeof metadata.file_size === "number" && metadata.file_size > maxBytes) {
    throw new Error(`WhatsApp media exceeds ${Math.round(maxBytes / 1024 / 1024)} MB limit.`);
  }

  const response = await fetch(metadata.url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(25_000),
  });

  if (!response.ok) {
    throw new Error(`WhatsApp media download failed (${response.status}).`);
  }

  const bytes = Buffer.from(await response.arrayBuffer());

  if (bytes.byteLength > maxBytes) {
    throw new Error(`WhatsApp media exceeds ${Math.round(maxBytes / 1024 / 1024)} MB limit.`);
  }

  return {
    bytes,
    mimeType:
      metadata.mime_type ||
      response.headers.get("content-type") ||
      "application/octet-stream",
  };
}

/** Uploads bytes directly to the WhatsApp Cloud API so local/private files can be sent cleanly. */
export async function uploadWhatsAppMedia({
  accessToken,
  phoneNumberId,
  bytes,
  fileName,
  mimeType,
}: {
  accessToken: string;
  phoneNumberId: string;
  bytes: Buffer | Uint8Array;
  fileName: string;
  mimeType: string;
}) {
  const cleanMime = mimeType.split(";")[0].trim() || "application/octet-stream";
  const form = new FormData();
  form.set("messaging_product", "whatsapp");
  form.set("type", cleanMime);
  form.set("file", new File([new Uint8Array(bytes)], fileName || "attachment", { type: cleanMime }));

  const response = await fetch(graphUrl(`${encodeURIComponent(phoneNumberId)}/media`), {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}` },
    body: form,
    signal: AbortSignal.timeout(25_000),
  });
  const data = (await response.json().catch(() => ({}))) as {
    id?: string;
    error?: { message?: string };
  };

  if (!response.ok || !data.id) {
    throw new Error(`WhatsApp media upload error: ${data.error?.message ?? response.status}`);
  }

  return { id: data.id };
}

/** Sends a native WhatsApp image, document, or audio/voice-note message (by mediaId or HTTPS link). */
export async function sendWhatsAppMedia({
  accessToken,
  phoneNumberId,
  to,
  kind,
  mediaId,
  link,
  fileName,
  caption,
}: {
  accessToken: string;
  phoneNumberId: string;
  to: string;
  kind: WhatsAppMediaKind;
  mediaId?: string;
  link?: string;
  fileName?: string;
  caption?: string;
}) {
  if (!mediaId && !link) {
    throw new Error("WhatsApp media message requires a mediaId or link.");
  }

  const mediaPayload: Record<string, string> = mediaId ? { id: mediaId } : { link: link! };

  if (kind === "document" && fileName) {
    mediaPayload.filename = fileName.slice(0, 120);
  }

  // WhatsApp Cloud API supports captions on image and document messages, not audio messages.
  if ((kind === "image" || kind === "document") && caption?.trim()) {
    mediaPayload.caption = caption.trim().slice(0, 1024);
  }

  await graphRequest(`${encodeURIComponent(phoneNumberId)}/messages`, accessToken, {
    method: "POST",
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to,
      type: kind,
      [kind]: mediaPayload,
    }),
  });
}

type WhatsAppWebhookMessage = {
  id?: string;
  from?: string;
  type?: string;
  text?: { body?: string };
  button?: { text?: string };
  interactive?: {
    button_reply?: { title?: string };
    list_reply?: { title?: string };
  };
  image?: { id?: string; mime_type?: string; caption?: string };
  document?: { id?: string; mime_type?: string; filename?: string; caption?: string };
  audio?: { id?: string; mime_type?: string; voice?: boolean };
};

type WhatsAppWebhookPayload = {
  object?: string;
  entry?: Array<{
    changes?: Array<{
      field?: string;
      value?: {
        metadata?: { phone_number_id?: string };
        contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>;
        messages?: WhatsAppWebhookMessage[];
      };
    }>;
  }>;
};

export type WhatsAppInboundMessage = {
  messageId: string;
  from: string;
  name: string | null;
  text: string;
  media?: WhatsAppInboundMedia;
};

function messageText(message: WhatsAppWebhookMessage) {
  if (message.type === "text") {
    return message.text?.body ?? "";
  }

  if (message.type === "button") {
    return message.button?.text ?? "";
  }

  if (message.type === "interactive") {
    return (
      message.interactive?.button_reply?.title ?? message.interactive?.list_reply?.title ?? ""
    );
  }

  if (message.type === "image") {
    return message.image?.caption ?? "";
  }

  if (message.type === "document") {
    return message.document?.caption ?? "";
  }

  return "";
}

function messageMedia(message: WhatsAppWebhookMessage): WhatsAppInboundMedia | undefined {
  if (message.type === "image" && message.image?.id) {
    return {
      kind: "image",
      mediaId: message.image.id,
      mimeType: message.image.mime_type ?? null,
      fileName: null,
      caption: message.image.caption?.trim() || null,
    };
  }

  if (message.type === "document" && message.document?.id) {
    return {
      kind: "document",
      mediaId: message.document.id,
      mimeType: message.document.mime_type ?? null,
      fileName: message.document.filename?.trim() || null,
      caption: message.document.caption?.trim() || null,
    };
  }

  if (message.type === "audio" && message.audio?.id) {
    return {
      kind: "audio",
      mediaId: message.audio.id,
      mimeType: message.audio.mime_type ?? null,
      fileName: null,
      caption: null,
      isVoice: Boolean(message.audio.voice),
    };
  }

  return undefined;
}

/**
 * Extracts customer text, button, image, document and voice-note messages for one phone
 * number from a webhook payload. Status updates and unsupported types are skipped/noted.
 */
export function parseWhatsAppMessages(
  payload: WhatsAppWebhookPayload,
  phoneNumberId: string,
): { messages: WhatsAppInboundMessage[]; unsupported: WhatsAppInboundMessage[] } {
  const messages: WhatsAppInboundMessage[] = [];
  const unsupported: WhatsAppInboundMessage[] = [];

  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value;

      if (change.field !== "messages" || value?.metadata?.phone_number_id !== phoneNumberId) {
        continue;
      }

      for (const message of value.messages ?? []) {
        if (!message.id || !message.from) {
          continue;
        }

        const contact = value.contacts?.find((item) => item.wa_id === message.from);
        const media = messageMedia(message);
        const parsed: WhatsAppInboundMessage = {
          messageId: message.id,
          from: message.from,
          name: contact?.profile?.name ?? null,
          text: messageText(message).trim(),
          ...(media ? { media } : {}),
        };

        if (parsed.text || parsed.media) {
          messages.push(parsed);
        } else {
          unsupported.push(parsed);
        }
      }
    }
  }

  return { messages, unsupported };
}
