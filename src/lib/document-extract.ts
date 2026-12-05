import { deflateSync } from "node:zlib";
import { htmlToText } from "./html-text";
import {
  MAX_KNOWLEDGE_FILE_MB,
  knowledgeFileTypesLabel,
} from "./knowledge-file-types";

export const MAX_KNOWLEDGE_FILE_BYTES = MAX_KNOWLEDGE_FILE_MB * 1024 * 1024;
const MAX_OCR_PAGES = 10;

type DocumentKind = "pdf" | "docx" | "doc" | "html" | "text";

const textExtensions = [".txt", ".md", ".markdown", ".csv", ".json", ".xml", ".log"];

export function detectDocumentKind(
  fileName: string | null,
  mimeType: string | null,
): DocumentKind | null {
  const name = (fileName || "").toLowerCase();
  const mime = (mimeType || "").toLowerCase();

  if (mime === "application/pdf" || name.endsWith(".pdf")) {
    return "pdf";
  }

  if (
    mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    name.endsWith(".docx")
  ) {
    return "docx";
  }

  // FR-10.2: legacy Word 97-2003 documents (binary .doc).
  if (mime === "application/msword" || name.endsWith(".doc")) {
    return "doc";
  }

  if (mime.includes("html") || name.endsWith(".html") || name.endsWith(".htm")) {
    return "html";
  }

  if (
    mime.startsWith("text/") ||
    mime.includes("json") ||
    mime.includes("xml") ||
    textExtensions.some((extension) => name.endsWith(extension))
  ) {
    return "text";
  }

  return null;
}

export function describeUnsupportedFile(fileName: string | null) {
  return `${fileName || "This file"} is not supported. Upload a ${knowledgeFileTypesLabel} file.`;
}

function normalizeExtractedText(value: string) {
  return value
    .replace(/\r/g, "")
    .replace(/\u0000/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const crcTable = (() => {
  const table = new Uint32Array(256);

  for (let n = 0; n < 256; n += 1) {
    let c = n;

    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }

    table[n] = c >>> 0;
  }

  return table;
})();

function crc32(buffer: Buffer) {
  let c = 0xffffffff;

  for (let i = 0; i < buffer.length; i += 1) {
    c = crcTable[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  }

  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBytes = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])), 0);
  return Buffer.concat([length, typeBytes, data, crc]);
}

/**
 * Encodes raw decoded PDF image samples into a standard 8-bit PNG buffer so scanned
 * PDF pages can be passed to OCR or vision APIs without native canvas binaries.
 */
export function encodeRawPixelsToPng({
  data,
  width,
  height,
  channels,
}: {
  data: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
  channels: 1 | 3 | 4;
}): Buffer {
  const colorType = channels === 1 ? 0 : channels === 3 ? 2 : 6;
  const rowBytes = width * channels;
  const scanlines = Buffer.alloc(height * (rowBytes + 1));

  for (let y = 0; y < height; y += 1) {
    const destOffset = y * (rowBytes + 1);
    scanlines[destOffset] = 0;
    const srcOffset = y * rowBytes;
    scanlines.set(data.subarray(srcOffset, srcOffset + rowBytes), destOffset + 1);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = colorType;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(scanlines)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

type VisionOcrConfig = {
  endpoint: string;
  apiKey: string;
  model: string;
  headers?: Record<string, string>;
};

function visionOcrConfig(): VisionOcrConfig | null {
  const openaiKey =
    process.env.OPENAI_API_KEY?.trim() || process.env.ASSISTDESK_DEFAULT_OPENAI_API_KEY?.trim();

  if (openaiKey) {
    return {
      endpoint: "https://api.openai.com/v1/chat/completions",
      apiKey: openaiKey,
      model: process.env.ASSISTDESK_OCR_MODEL?.trim() || "gpt-4o-mini",
    };
  }

  const groqKey =
    process.env.ASSISTDESK_DEFAULT_GROQ_API_KEY?.trim() || process.env.GROQ_API_KEY?.trim();

  if (groqKey) {
    return {
      endpoint: "https://api.groq.com/openai/v1/chat/completions",
      apiKey: groqKey,
      model: process.env.ASSISTDESK_OCR_MODEL?.trim() || "meta-llama/llama-4-scout-17b-16e-instruct",
    };
  }

  const openrouterKey =
    process.env.ASSISTDESK_DEFAULT_OPENROUTER_API_KEY?.trim() || process.env.OPENROUTER_API_KEY?.trim();

  if (openrouterKey) {
    return {
      endpoint: "https://openrouter.ai/api/v1/chat/completions",
      apiKey: openrouterKey,
      model: process.env.ASSISTDESK_OCR_MODEL?.trim() || "google/gemma-3-27b-it:free",
    };
  }

  return null;
}

export function isPdfOcrConfigured() {
  return Boolean(
    process.env.ASSISTDESK_OCR_ENDPOINT?.trim() ||
      process.env.OCR_SPACE_API_KEY?.trim() ||
      visionOcrConfig(),
  );
}

async function runOcrOnImages(
  images: Array<{ bytes: Buffer; mimeType?: string }>,
): Promise<string> {
  const customEndpoint = process.env.ASSISTDESK_OCR_ENDPOINT?.trim();

  if (customEndpoint) {
    const apiKey = process.env.ASSISTDESK_OCR_API_KEY?.trim();
    const response = await fetch(customEndpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({ images: images.map((img) => img.bytes.toString("base64")) }),
      signal: AbortSignal.timeout(45_000),
    });

    if (!response.ok) {
      throw new Error(`OCR service failed (${response.status}).`);
    }

    const body = (await response.json()) as { text?: string; pages?: string[] };
    return body.pages?.join("\n\n") || body.text || "";
  }

  const ocrSpaceKey = process.env.OCR_SPACE_API_KEY?.trim();

  if (ocrSpaceKey) {
    const chunks: string[] = [];

    for (const img of images) {
      const mimeType = img.mimeType || "image/png";
      const ext = mimeType === "image/jpeg" ? "jpg" : mimeType === "image/webp" ? "webp" : "png";
      const form = new FormData();
      form.set("apikey", ocrSpaceKey);
      form.set("OCREngine", "2");
      form.set("file", new File([new Uint8Array(img.bytes)], `page.${ext}`, { type: mimeType }));
      const response = await fetch("https://api.ocr.space/parse/image", {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(45_000),
      });

      if (!response.ok) {
        throw new Error(`OCR.space request failed (${response.status}).`);
      }

      const data = (await response.json()) as { ParsedResults?: Array<{ ParsedText?: string }> };
      const text = (data.ParsedResults ?? [])
        .map((item) => item.ParsedText?.trim() || "")
        .filter(Boolean)
        .join("\n");

      if (text) {
        chunks.push(text);
      }
    }

    return chunks.join("\n\n");
  }

  const vision = visionOcrConfig();

  if (!vision) {
    return "";
  }

  const chunks: string[] = [];

  for (let i = 0; i < images.length; i += 4) {
    const batch = images.slice(i, i + 4);
    const response = await fetch(vision.endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${vision.apiKey}`,
        ...(vision.headers ?? {}),
      },
      body: JSON.stringify({
        model: vision.model,
        temperature: 0,
        max_tokens: 4000,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text: "Transcribe all readable text from these scanned document page images verbatim in reading order. Return only the extracted text without commentary.",
              },
              ...batch.map((img) => ({
                type: "image_url",
                image_url: {
                  url: `data:${img.mimeType || "image/png"};base64,${img.bytes.toString("base64")}`,
                },
              })),
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(45_000),
    });

    if (!response.ok) {
      throw new Error(`Vision OCR request failed (${response.status}).`);
    }

    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    const content = data.choices?.[0]?.message?.content?.trim();

    if (content) {
      chunks.push(content);
    }
  }

  return chunks.join("\n\n");
}

async function runOcrOnPngBuffers(images: Buffer[]): Promise<string> {
  return runOcrOnImages(images.map((bytes) => ({ bytes, mimeType: "image/png" })));
}

/**
 * Extracts readable text from an uploaded image (e.g. inbound WhatsApp screenshot/photo)
 * using the configured OCR / Vision provider, returning "" if none is configured.
 */
export async function extractImageText(bytes: Buffer, mimeType = "image/png"): Promise<string> {
  if (!isPdfOcrConfigured() || bytes.byteLength === 0) {
    return "";
  }

  const cleanMime = mimeType.split(";")[0].trim().toLowerCase();
  const text = await runOcrOnImages([{ bytes, mimeType: cleanMime || "image/png" }]);
  return normalizeExtractedText(text);
}

async function extractScannedPdfText(
  pdf: Awaited<ReturnType<typeof import("unpdf")["getDocumentProxy"]>>,
  extractImages: typeof import("unpdf")["extractImages"],
  ocrRunner?: (images: Buffer[]) => Promise<string>,
) {
  const numPages = Math.min(pdf.numPages || 0, MAX_OCR_PAGES);
  const pngBuffers: Buffer[] = [];

  for (let page = 1; page <= numPages; page += 1) {
    const extracted = await extractImages(pdf, page).catch(() => []);

    for (const img of extracted) {
      if (img.width > 0 && img.height > 0 && img.data.length > 0) {
        pngBuffers.push(
          encodeRawPixelsToPng({
            data: img.data,
            width: img.width,
            height: img.height,
            channels: img.channels,
          }),
        );
      }
    }
  }

  if (pngBuffers.length === 0) {
    throw new Error("No readable text or scanned page images were found in this PDF.");
  }

  if (!ocrRunner && !isPdfOcrConfigured()) {
    throw new Error(
      "This PDF contains scanned images without a text layer. Configure OCR_SPACE_API_KEY, ASSISTDESK_OCR_ENDPOINT, or an AI vision key to extract scanned text.",
    );
  }

  return (ocrRunner ?? runOcrOnPngBuffers)(pngBuffers);
}

/**
 * Extracts plain text from an uploaded knowledge document (PDF including OCR fallback for
 * scanned PDFs, Word .docx/.doc, HTML or text).
 */
export async function extractDocumentText({
  buffer,
  fileName,
  mimeType,
  ocrImages,
}: {
  buffer: Buffer;
  fileName: string | null;
  mimeType: string | null;
  ocrImages?: (images: Buffer[]) => Promise<string>;
}) {
  const kind = detectDocumentKind(fileName, mimeType);

  if (!kind) {
    throw new Error(describeUnsupportedFile(fileName));
  }

  let text = "";

  if (kind === "pdf") {
    const { extractImages, extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(buffer));
    const result = await extractText(pdf, { mergePages: true });
    text = normalizeExtractedText(result.text);

    if (!text) {
      text = normalizeExtractedText(await extractScannedPdfText(pdf, extractImages, ocrImages));
    }
  } else if (kind === "docx") {
    const mammoth = await import("mammoth");
    const result = await mammoth.extractRawText({ buffer });
    text = result.value;
  } else if (kind === "doc") {
    const { default: WordExtractor } = await import("word-extractor");
    const document = await new WordExtractor().extract(buffer);
    text = document.getBody();
  } else if (kind === "html") {
    text = htmlToText(buffer.toString("utf8"));
  } else {
    text = buffer.toString("utf8");
  }

  const normalized = normalizeExtractedText(text);

  if (!normalized) {
    throw new Error(
      kind === "pdf"
        ? "No readable text was extracted from this scanned PDF."
        : "The uploaded file did not contain readable text.",
    );
  }

  return normalized;
}
