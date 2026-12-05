import { detectDocumentKind, extractDocumentText, extractImageText } from "../document-extract";
import { getAppUrl } from "../llm-runtime";
import {
  type StoredUpload,
  attachmentMimeTypes,
  extractLocalAttachmentFileName,
  normalizeMimeType,
  readLocalUpload,
  signUploadUrl,
  storeUploadBuffer,
} from "../uploads";
import { synthesizeVoiceNoteBuffer, transcribeAudioBuffer } from "../voice";
import {
  type WhatsAppInboundMedia,
  type WhatsAppInboundMessage,
  downloadWhatsAppMedia,
  sendWhatsAppMedia,
  sendWhatsAppText,
  uploadWhatsAppMedia,
  whatsAppMediaKindForMime,
} from "./whatsapp";

const MAX_INBOUND_MEDIA_BYTES = 10 * 1024 * 1024;
const MAX_MEDIA_CONTEXT_CHARS = 3000;

function defaultFileNameForMedia(media: WhatsAppInboundMedia, mimeType: string) {
  if (media.fileName) {
    return media.fileName;
  }

  const ext =
    mimeType === "image/png"
      ? "png"
      : mimeType === "image/webp"
        ? "webp"
        : mimeType === "application/pdf"
          ? "pdf"
          : mimeType === "audio/mpeg" || mimeType === "audio/mp3"
            ? "mp3"
            : mimeType === "audio/mp4" || mimeType === "audio/m4a"
              ? "m4a"
              : mimeType === "audio/wav" || mimeType === "audio/x-wav"
                ? "wav"
                : media.kind === "image"
                  ? "jpg"
                  : media.kind === "audio"
                    ? "ogg"
                    : "bin";

  const prefix =
    media.kind === "audio"
      ? media.isVoice
        ? "voice-note"
        : "audio"
      : media.kind === "image"
        ? "image"
        : "document";

  return `${prefix}-${Date.now()}.${ext}`;
}

export type PreparedWhatsAppInbound = {
  text: string;
  attachments: StoredUpload[];
  extraSystemPrompt: string | null;
  wasVoiceNote: boolean;
};

/**
 * Downloads an inbound WhatsApp image, document, or voice note, persists it as a chat
 * attachment for agents, and extracts any text / speech transcript so the AI understands it.
 */
export async function prepareInboundWhatsAppMessage({
  message,
  accessToken,
}: {
  message: WhatsAppInboundMessage;
  accessToken: string;
}): Promise<PreparedWhatsAppInbound> {
  const media = message.media;

  if (!media) {
    return {
      text: message.text,
      attachments: [],
      extraSystemPrompt: null,
      wasVoiceNote: false,
    };
  }

  const wasVoiceNote = media.kind === "audio";
  let attachments: StoredUpload[] = [];
  let extractedText = "";
  let transcript: string | null = null;
  let downloadedFileName = media.fileName || defaultFileNameForMedia(media, media.mimeType || "");

  try {
    const downloaded = await downloadWhatsAppMedia({
      accessToken,
      mediaId: media.mediaId,
      maxBytes: MAX_INBOUND_MEDIA_BYTES,
    });
    const cleanMime = normalizeMimeType(downloaded.mimeType || media.mimeType);
    downloadedFileName = defaultFileNameForMedia(media, cleanMime);

    if (attachmentMimeTypes.includes(cleanMime)) {
      attachments = [
        await storeUploadBuffer({
          bytes: downloaded.bytes,
          fileName: downloadedFileName,
          mimeType: cleanMime,
          folder: "attachments",
          allowedMimeTypes: attachmentMimeTypes,
          maxBytes: MAX_INBOUND_MEDIA_BYTES,
        }),
      ];
    }

    if (media.kind === "audio") {
      transcript = await transcribeAudioBuffer(downloaded.bytes, cleanMime || "audio/ogg").catch(
        () => null,
      );
    } else if (media.kind === "document" && detectDocumentKind(downloadedFileName, cleanMime)) {
      extractedText = await extractDocumentText({
        buffer: downloaded.bytes,
        fileName: downloadedFileName,
        mimeType: cleanMime,
      }).catch(() => "");
    } else if (media.kind === "image") {
      extractedText = await extractImageText(downloaded.bytes, cleanMime || "image/jpeg").catch(
        () => "",
      );
    }
  } catch (error) {
    console.warn(
      "[whatsapp] Failed to process inbound media:",
      error instanceof Error ? error.message : String(error),
    );
  }

  const fallbackLabel =
    media.kind === "audio"
      ? "[Customer sent a voice note]"
      : media.kind === "image"
        ? `[Customer sent an image: ${downloadedFileName}]`
        : `[Customer sent a document: ${downloadedFileName}]`;

  const visibleParts: string[] = [];

  if (message.text) {
    visibleParts.push(message.text);
  }

  if (transcript) {
    visibleParts.push(`[Voice note transcript]: ${transcript}`);
  } else if (visibleParts.length === 0) {
    visibleParts.push(fallbackLabel);
  }

  const trimmedExtract = extractedText.trim().slice(0, MAX_MEDIA_CONTEXT_CHARS);
  const extraSystemPrompt = trimmedExtract
    ? `<attached_media_text file="${downloadedFileName.replace(/"/g, "")}">\n${trimmedExtract}\n</attached_media_text>\n\nThe customer attached ${downloadedFileName} on WhatsApp and the readable text extracted from it is shown above. Use it to answer accurately without inventing missing details.`
    : null;

  return {
    text: visibleParts.join("\n\n").slice(0, 4000),
    attachments,
    extraSystemPrompt,
    wasVoiceNote,
  };
}

export type OutboundAttachmentItem = {
  url: string;
  name: string;
  mimeType?: string;
};

/**
 * Sends a team member's text + attachments natively over WhatsApp Cloud API
 * (image, document, and audio messages). Local files are uploaded via the Graph Media
 * API so private/local deployments deliver real media without exposing disk paths.
 */
export async function deliverWhatsAppAttachments({
  accessToken,
  phoneNumberId,
  to,
  rawContent,
  attachments,
}: {
  accessToken: string;
  phoneNumberId: string;
  to: string;
  rawContent: string;
  attachments: OutboundAttachmentItem[];
}) {
  const base = getAppUrl();
  const text = rawContent.trim();
  const firstAttachment = attachments[0];
  const firstKind = firstAttachment
    ? whatsAppMediaKindForMime(firstAttachment.mimeType)
    : "document";
  const canAttachCaptionToFirst =
    Boolean(text) &&
    text.length <= 1024 &&
    attachments.length > 0 &&
    firstKind !== "audio";
  let captionSent = false;

  if (text && !canAttachCaptionToFirst) {
    await sendWhatsAppText({ accessToken, phoneNumberId, to, text });
    captionSent = true;
  }

  for (const attachment of attachments) {
    const kind = whatsAppMediaKindForMime(attachment.mimeType);
    const caption: string | undefined =
      !captionSent && canAttachCaptionToFirst && kind !== "audio" ? text : undefined;
    const localFileName = extractLocalAttachmentFileName(attachment.url);

    if (localFileName) {
      const localBytes = await readLocalUpload("attachments", localFileName);

      if (localBytes) {
        const uploaded = await uploadWhatsAppMedia({
          accessToken,
          phoneNumberId,
          bytes: localBytes,
          fileName: attachment.name,
          mimeType: attachment.mimeType || "application/octet-stream",
        });

        await sendWhatsAppMedia({
          accessToken,
          phoneNumberId,
          to,
          kind,
          mediaId: uploaded.id,
          fileName: attachment.name,
          caption,
        });
        captionSent = captionSent || Boolean(caption);
        continue;
      }
    }

    const signed = signUploadUrl(attachment.url, 7 * 24 * 60 * 60);
    const publicLink = signed.startsWith("/") ? `${base}${signed}` : signed;

    await sendWhatsAppMedia({
      accessToken,
      phoneNumberId,
      to,
      kind,
      link: publicLink,
      fileName: attachment.name,
      caption,
    });
    captionSent = captionSent || Boolean(caption);
  }
}

/** Synthesizes and delivers an outbound WhatsApp audio voice note for voice-note replies. */
export async function maybeSendWhatsAppVoiceNote({
  accessToken,
  phoneNumberId,
  to,
  replyText,
}: {
  accessToken: string;
  phoneNumberId: string;
  to: string;
  replyText: string;
}) {
  const synthesized = await synthesizeVoiceNoteBuffer(replyText).catch(() => null);

  if (!synthesized) {
    return false;
  }

  const uploaded = await uploadWhatsAppMedia({
    accessToken,
    phoneNumberId,
    bytes: synthesized.bytes,
    fileName: synthesized.fileName,
    mimeType: synthesized.mimeType,
  });

  await sendWhatsAppMedia({
    accessToken,
    phoneNumberId,
    to,
    kind: "audio",
    mediaId: uploaded.id,
  });
  return true;
}
