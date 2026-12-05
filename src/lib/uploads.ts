import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { safeEqual, signPayload } from "./secrets";

export type StoredUpload = {
  url: string;
  name: string;
  mimeType: string;
  size: number;
};

const LOCAL_UPLOAD_ROOT = path.join(process.cwd(), "storage", "uploads");
export const LOCAL_UPLOAD_URL_PREFIX = "/api/uploads/";
export const ATTACHMENT_URL_TTL_SECONDS = 24 * 60 * 60;

const extensionByMime: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "application/pdf": "pdf",
  "text/plain": "txt",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "audio/ogg": "ogg",
  "audio/opus": "ogg",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/mp4": "m4a",
  "audio/m4a": "m4a",
  "audio/aac": "aac",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/webm": "webm",
  "audio/amr": "amr",
};

export const imageMimeTypes = ["image/png", "image/jpeg", "image/gif", "image/webp"];
export const audioMimeTypes = Object.keys(extensionByMime).filter((mime) => mime.startsWith("audio/"));
export const attachmentMimeTypes = Object.keys(extensionByMime);

export function normalizeMimeType(mimeType: string | null | undefined) {
  return (mimeType || "").split(";")[0].trim().toLowerCase();
}

export function mimeTypeForStoredFile(fileName: string) {
  const extension = fileName.split(".").pop()?.toLowerCase();
  const match = Object.entries(extensionByMime).find(([, value]) => value === extension);
  return match?.[0] ?? "application/octet-stream";
}

/**
 * Signs local chat attachment URLs with an HMAC and expiration timestamp (SEC-29)
 * so stored attachments are never publicly readable without a valid token.
 */
export function signUploadUrl(rawUrl: string, ttlSeconds = ATTACHMENT_URL_TTL_SECONDS) {
  const match = rawUrl.match(/^(\/api\/uploads\/attachments\/([a-f0-9]{32}\.[a-z0-9]{2,5}))(?:\?.*)?$/);

  if (!match) {
    return rawUrl;
  }

  const [, basePath, fileName] = match;
  const exp = Math.floor(Date.now() / 1000) + Math.max(60, Math.floor(ttlSeconds));
  const sig = signPayload("upload-access", `attachments/${fileName}:${exp}`);

  return `${basePath}?exp=${exp}&sig=${sig}`;
}

export function verifySignedUploadUrl(folder: string, fileName: string, searchParams: URLSearchParams) {
  if (folder !== "attachments") {
    return true;
  }

  if (!/^[a-f0-9]{32}\.[a-z0-9]{2,5}$/.test(fileName)) {
    return false;
  }

  const expRaw = searchParams.get("exp");
  const sig = searchParams.get("sig");

  if (!expRaw || !sig || !/^\d+$/.test(expRaw)) {
    return false;
  }

  const exp = Number(expRaw);

  if (!Number.isSafeInteger(exp) || exp < Math.floor(Date.now() / 1000)) {
    return false;
  }

  const expected = signPayload("upload-access", `attachments/${fileName}:${exp}`);
  return safeEqual(sig, expected);
}

function cloudinaryConfig() {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
  const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();

  return cloudName && apiKey && apiSecret ? { cloudName, apiKey, apiSecret } : null;
}

export function isCloudStorageConfigured() {
  return Boolean(cloudinaryConfig());
}

async function uploadToCloudinary(
  file: File,
  folder: string,
  config: NonNullable<ReturnType<typeof cloudinaryConfig>>,
) {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const cloudFolder = `assistdesk/${folder}`;
  const signature = createHash("sha1")
    .update(`folder=${cloudFolder}&timestamp=${timestamp}${config.apiSecret}`)
    .digest("hex");
  const form = new FormData();
  form.set("file", file);
  form.set("api_key", config.apiKey);
  form.set("timestamp", timestamp);
  form.set("folder", cloudFolder);
  form.set("signature", signature);

  const resourceType = file.type.startsWith("image/") ? "image" : "raw";
  const response = await fetch(
    `https://api.cloudinary.com/v1_1/${config.cloudName}/${resourceType}/upload`,
    { method: "POST", body: form, signal: AbortSignal.timeout(30_000) },
  );
  const data = (await response.json()) as { secure_url?: string; error?: { message?: string } };

  if (!response.ok || !data.secure_url) {
    throw new Error(data.error?.message || "Cloudinary upload failed.");
  }

  return data.secure_url;
}

export async function uploadBufferToCloud({
  bytes,
  fileName,
  mimeType,
  folder,
}: {
  bytes: Buffer | Uint8Array;
  fileName: string;
  mimeType: string;
  folder: "knowledge" | "attachments" | "avatars";
}): Promise<string | null> {
  const config = cloudinaryConfig();

  if (!config) {
    return null;
  }

  const file = new File([new Uint8Array(bytes)], fileName || "file", {
    type: mimeType || "application/octet-stream",
  });
  return uploadToCloudinary(file, folder, config);
}

export async function deleteCloudUploadByUrl(url: string | null | undefined) {
  if (!url) {
    return;
  }

  const config = cloudinaryConfig();

  if (!config) {
    return;
  }

  const match = url.match(
    new RegExp(`^https://res\\.cloudinary\\.com/${config.cloudName}/(image|raw)/upload/(?:v\\d+/)?(.+)$`),
  );

  if (!match) {
    return;
  }

  const [, resourceType, rawPath] = match;
  const publicId = resourceType === "image" ? rawPath.replace(/\.[a-z0-9]+$/i, "") : rawPath;
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = createHash("sha1")
    .update(`public_id=${publicId}&timestamp=${timestamp}${config.apiSecret}`)
    .digest("hex");
  const form = new FormData();
  form.set("public_id", publicId);
  form.set("api_key", config.apiKey);
  form.set("timestamp", timestamp);
  form.set("signature", signature);

  await fetch(`https://api.cloudinary.com/v1_1/${config.cloudName}/${resourceType}/destroy`, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(15_000),
  }).catch(() => undefined);
}

/**
 * Stores an uploaded buffer directly (used for inbound WhatsApp media as well as form uploads).
 */
export async function storeUploadBuffer({
  bytes,
  fileName,
  mimeType: rawMimeType,
  folder,
  allowedMimeTypes = attachmentMimeTypes,
  maxBytes,
}: {
  bytes: Buffer | Uint8Array;
  fileName: string;
  mimeType: string;
  folder: "avatars" | "attachments";
  allowedMimeTypes?: string[];
  maxBytes: number;
}): Promise<StoredUpload> {
  const mimeType = normalizeMimeType(rawMimeType);

  if (!allowedMimeTypes.includes(mimeType)) {
    throw new Error("This file type is not allowed.");
  }

  if (bytes.byteLength > maxBytes) {
    throw new Error(`Files must be ${Math.round(maxBytes / 1024 / 1024)} MB or smaller.`);
  }

  const cloudinary = cloudinaryConfig();
  const name = fileName.slice(0, 120) || "file";

  if (cloudinary) {
    const file = new File([new Uint8Array(bytes)], name, { type: mimeType });
    return {
      url: await uploadToCloudinary(file, folder, cloudinary),
      name,
      mimeType,
      size: bytes.byteLength,
    };
  }

  const storedName = `${randomBytes(16).toString("hex")}.${extensionByMime[mimeType]}`;
  const directory = path.join(LOCAL_UPLOAD_ROOT, folder);
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, storedName), Buffer.from(bytes));

  const basePath = `${LOCAL_UPLOAD_URL_PREFIX}${folder}/${storedName}`;

  return {
    url: folder === "attachments" ? signUploadUrl(basePath) : basePath,
    name,
    mimeType,
    size: bytes.byteLength,
  };
}

/**
 * Stores an uploaded image or attachment. Uses Cloudinary (SRS CON-7) when configured,
 * otherwise saves to local storage and serves it through /api/uploads.
 */
export async function storeUpload({
  file,
  folder,
  allowedMimeTypes,
  maxBytes,
}: {
  file: File;
  folder: "avatars" | "attachments";
  allowedMimeTypes: string[];
  maxBytes: number;
}): Promise<StoredUpload> {
  const normalizedMime = normalizeMimeType(file.type);

  if (!allowedMimeTypes.includes(normalizedMime)) {
    throw new Error("This file type is not allowed.");
  }

  if (file.size > maxBytes) {
    throw new Error(`Files must be ${Math.round(maxBytes / 1024 / 1024)} MB or smaller.`);
  }

  return storeUploadBuffer({
    bytes: Buffer.from(await file.arrayBuffer()),
    fileName: file.name,
    mimeType: normalizedMime,
    folder,
    allowedMimeTypes,
    maxBytes,
  });
}

export async function readLocalUpload(folder: string, fileName: string) {
  if (!["avatars", "attachments"].includes(folder) || !/^[a-f0-9]{32}\.[a-z0-9]{2,5}$/.test(fileName)) {
    return null;
  }

  try {
    return await readFile(path.join(LOCAL_UPLOAD_ROOT, folder, fileName));
  } catch {
    return null;
  }
}

export function extractLocalAttachmentFileName(url: string) {
  if (!url.startsWith(LOCAL_UPLOAD_URL_PREFIX)) {
    return null;
  }

  try {
    const parsed = new URL(url, "http://localhost");
    const match = parsed.pathname.match(/^\/api\/uploads\/attachments\/([a-f0-9]{32}\.[a-z0-9]{2,5})$/);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

/** Only URLs produced by storeUpload (and properly signed for attachments) are accepted. */
export function isTrustedUploadUrl(url: string) {
  if (url.startsWith(LOCAL_UPLOAD_URL_PREFIX)) {
    if (/^\/api\/uploads\/avatars\/[a-f0-9]{32}\.[a-z0-9]{2,5}$/.test(url)) {
      return true;
    }

    try {
      const parsed = new URL(url, "http://localhost");
      const match = parsed.pathname.match(/^\/api\/uploads\/attachments\/([a-f0-9]{32}\.[a-z0-9]{2,5})$/);

      if (!match) {
        return false;
      }

      return verifySignedUploadUrl("attachments", match[1], parsed.searchParams);
    } catch {
      return false;
    }
  }

  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  return Boolean(cloudName && url.startsWith(`https://res.cloudinary.com/${cloudName}/`));
}
