import { beforeEach, describe, expect, it, vi } from "vitest";
import { encodeRawPixelsToPng, extractDocumentText } from "@/src/lib/document-extract";
import { isVerifiedIdentity } from "@/src/lib/session-memory";
import { deleteCloudUploadByUrl, isCloudStorageConfigured, uploadBufferToCloud } from "@/src/lib/uploads";
import { verificationPromptForSession } from "@/src/lib/widget-session";

/**
 * Builds a minimal valid PDF 1.4 document with zero text operators and one 2x2 RGB
 * embedded image XObject so `unpdf` detects an image-only (scanned) PDF.
 */
function buildImageOnlyPdf(): Buffer {
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
    "4 0 obj\n<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length 12 >>\nstream\n\xff\x00\x00\x00\xff\x00\x00\x00\xff\xff\xff\x00\nendstream\nendobj\n",
    "5 0 obj\n<< /Length 28 >>\nstream\nq 100 0 0 100 0 0 cm /Im0 Do Q\nendstream\nendobj\n",
  ];

  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n", "latin1")];
  const offsets: number[] = [0];
  let offset = chunks[0].length;

  for (const obj of objects) {
    offsets.push(offset);
    const buf = Buffer.from(obj, "latin1");
    chunks.push(buf);
    offset += buf.length;
  }

  const xrefOffset = offset;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;

  for (let i = 1; i < offsets.length; i += 1) {
    xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }

  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(Buffer.from(xref + trailer, "latin1"));
  return Buffer.concat(chunks);
}

describe("UT-78 medium backlog batch 1 (M10 cloud/OCR, M5 SEC-31)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("UT-78.01 encodeRawPixelsToPng encodes valid PNGs and extractDocumentText runs OCR fallback on scanned PDFs", async () => {
    const png = encodeRawPixelsToPng({
      data: new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255]),
      width: 2,
      height: 2,
      channels: 3,
    });
    // Standard 8-byte PNG header + IHDR + IEND trailer
    expect(png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);
    expect(png.toString("ascii", 12, 16)).toBe("IHDR");
    expect(png.subarray(-12).toString("ascii", 4, 8)).toBe("IEND");

    const scannedPdf = buildImageOnlyPdf();
    const seenImages: Buffer[] = [];
    const text = await extractDocumentText({
      buffer: scannedPdf,
      fileName: "scanned-invoice.pdf",
      mimeType: "application/pdf",
      ocrImages: async (images) => {
        seenImages.push(...images);
        return "Invoice #4099\nTotal: $120.00";
      },
    });

    expect(seenImages.length).toBeGreaterThanOrEqual(1);
    expect(seenImages[0].subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);
    expect(text).toBe("Invoice #4099\nTotal: $120.00");

    // Without an OCR provider configured, reports clear configuration guidance.
    vi.stubEnv("OCR_SPACE_API_KEY", "");
    vi.stubEnv("ASSISTDESK_OCR_ENDPOINT", "");
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("ASSISTDESK_DEFAULT_OPENAI_API_KEY", "");
    vi.stubEnv("GROQ_API_KEY", "");
    vi.stubEnv("ASSISTDESK_DEFAULT_GROQ_API_KEY", "");
    vi.stubEnv("OPENROUTER_API_KEY", "");
    vi.stubEnv("ASSISTDESK_DEFAULT_OPENROUTER_API_KEY", "");

    await expect(
      extractDocumentText({
        buffer: scannedPdf,
        fileName: "scanned-invoice.pdf",
        mimeType: "application/pdf",
      }),
    ).rejects.toThrow(/OCR_SPACE_API_KEY|vision key/i);
  });

  it("UT-78.02 uploadBufferToCloud and deleteCloudUploadByUrl manage Cloudinary knowledge assets when configured", async () => {
    expect(isCloudStorageConfigured()).toBe(false);
    expect(
      await uploadBufferToCloud({
        bytes: Buffer.from("hello"),
        fileName: "doc.txt",
        mimeType: "text/plain",
        folder: "knowledge",
      }),
    ).toBeNull();

    vi.stubEnv("CLOUDINARY_CLOUD_NAME", "demo-cloud");
    vi.stubEnv("CLOUDINARY_API_KEY", "key-123");
    vi.stubEnv("CLOUDINARY_API_SECRET", "sec-xyz");

    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/raw/upload")) {
        return new Response(
          JSON.stringify({ secure_url: "https://res.cloudinary.com/demo-cloud/raw/upload/v1/assistdesk/knowledge/doc.txt" }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ result: "ok" }), { status: 200 });
    });

    const uploaded = await uploadBufferToCloud({
      bytes: Buffer.from("Refund policy text"),
      fileName: "doc.txt",
      mimeType: "text/plain",
      folder: "knowledge",
    });
    expect(uploaded).toBe("https://res.cloudinary.com/demo-cloud/raw/upload/v1/assistdesk/knowledge/doc.txt");

    await deleteCloudUploadByUrl(uploaded);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain("/raw/destroy");
  });

  it("UT-78.03 isVerifiedIdentity recognizes OTP-verified widget sessions and verificationPromptForSession masks pending email", () => {
    expect(
      isVerifiedIdentity({
        channel: "WEB_WIDGET",
        visitorId: "vis-new",
        identityVerifiedAt: null,
        contact: { visitorId: "vis-other" },
      }),
    ).toBe(false);

    expect(
      isVerifiedIdentity({
        channel: "WEB_WIDGET",
        visitorId: "vis-new",
        identityVerifiedAt: new Date(),
        contact: { visitorId: "vis-other" },
      }),
    ).toBe(true);

    expect(
      verificationPromptForSession({
        pendingVerifyEmail: "ayesha@example.com",
        verifyCodeExpiresAt: new Date(Date.now() + 60_000),
      }),
    ).toEqual({
      channel: "email",
      maskedEmail: "a***@example.com",
    });

    expect(
      verificationPromptForSession({
        pendingVerifyEmail: "ayesha@example.com",
        verifyCodeExpiresAt: new Date(Date.now() - 1000),
      }),
    ).toBeNull();
  });
});
