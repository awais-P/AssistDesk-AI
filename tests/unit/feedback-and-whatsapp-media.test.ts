import { afterEach, describe, expect, it, vi } from "vitest";
import { rm } from "node:fs/promises";
import path from "node:path";
import { DEFAULT_MANAGED_MODEL } from "@/src/lib/agent-config";
import { generateAgentReply } from "@/src/lib/llm-runtime";
import {
  resetModelFeedbackCacheForTests,
  scoreManagedModelCandidates,
  summarizeModelQuality,
} from "@/src/lib/model-feedback";
import { prisma } from "@/src/lib/prisma";
import {
  audioMimeTypes,
  extractLocalAttachmentFileName,
  isTrustedUploadUrl,
  storeUploadBuffer,
} from "@/src/lib/uploads";
import { synthesizeVoiceNoteBuffer, transcribeAudioBuffer } from "@/src/lib/voice";
import { parseWhatsAppMessages } from "@/src/lib/integrations/whatsapp";
import { deliverWhatsAppAttachments } from "@/src/lib/integrations/whatsapp-media";

const createdFiles: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  resetModelFeedbackCacheForTests();

  while (createdFiles.length > 0) {
    const file = createdFiles.pop();
    if (file) {
      await rm(file, { force: true }).catch(() => undefined);
    }
  }
});

describe("UT-80 M6 feedback loop & M1 bidirectional WhatsApp media", () => {
  it("UT-80.01 scoreManagedModelCandidates prefers better-rated models once minVotes is reached", () => {
    const baseChain = [
      "groq/qwen/qwen3.8-27b",
      "groq/openai/gpt-oss-120b",
      "groq/openai/gpt-oss-20b",
    ];

    // Below minVotes (3): static catalog order is preserved.
    expect(
      scoreManagedModelCandidates(baseChain, [
        { model: "groq/openai/gpt-oss-120b", rating: 1 },
        { model: "groq/openai/gpt-oss-120b", rating: 1 },
      ]),
    ).toEqual(baseChain);

    // Clear positive feedback on gpt-oss-120b and negative feedback on default qwen moves gpt-oss-120b first.
    const ranked = scoreManagedModelCandidates(baseChain, [
      { model: "groq/qwen/qwen3.8-27b", rating: -1 },
      { model: "groq/qwen/qwen3.8-27b", rating: -1 },
      { model: "groq/qwen/qwen3.8-27b", rating: -1 },
      { model: "groq/openai/gpt-oss-120b", rating: 1 },
      { model: "groq/openai/gpt-oss-120b", rating: 1 },
      { model: "groq/openai/gpt-oss-120b", rating: 1 },
    ]);
    expect(ranked[0]).toBe("groq/openai/gpt-oss-120b");
    expect(ranked[ranked.length - 1]).toBe("groq/qwen/qwen3.8-27b");

    const summary = summarizeModelQuality([
      { model: "groq/openai/gpt-oss-120b", rating: 1 },
      { model: "groq/openai/gpt-oss-120b", rating: 1 },
      { model: "groq/openai/gpt-oss-120b", rating: 1 },
    ]);
    expect(summary[0]).toMatchObject({ model: "groq/openai/gpt-oss-120b", up: 3, down: 0, total: 3 });
  });

  it("UT-80.02 generateAgentReply automatically selects the higher-rated managed model", async () => {
    vi.stubEnv("ASSISTDESK_DEFAULT_GROQ_API_KEY", "fake-groq-key-for-tests");
    vi.stubEnv("ASSISTDESK_DEFAULT_OPENROUTER_API_KEY", "");
    vi.stubEnv("ASSISTDESK_DEFAULT_GOOGLE_API_KEY", "");

    vi.spyOn(prisma.messageFeedback, "findMany").mockResolvedValue([
      { messageId: "m1", rating: 1 },
      { messageId: "m2", rating: 1 },
      { messageId: "m3", rating: 1 },
      { messageId: "m4", rating: -1 },
      { messageId: "m5", rating: -1 },
      { messageId: "m6", rating: -1 },
    ] as never);
    vi.spyOn(prisma.aiInteraction, "findMany").mockResolvedValue([
      { messageId: "m1", model: "groq/openai/gpt-oss-120b" },
      { messageId: "m2", model: "groq/openai/gpt-oss-120b" },
      { messageId: "m3", model: "groq/openai/gpt-oss-120b" },
      { messageId: "m4", model: "groq/qwen/qwen3.8-27b" },
      { messageId: "m5", model: "groq/qwen/qwen3.8-27b" },
      { messageId: "m6", model: "groq/qwen/qwen3.8-27b" },
    ] as never);

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json({ choices: [{ message: { content: "Preferred answer." } }] }));

    const result = await generateAgentReply({
      agent: {
        provider: "Default",
        model: DEFAULT_MANAGED_MODEL,
        apiKey: null,
        systemPrompt: null,
        confidenceThreshold: 0.5,
      },
      question: "What is your warranty policy?",
      sources: [],
      workspaceId: "ws-feedback-ut",
    });

    const body = JSON.parse(String((fetchSpy.mock.calls[0] as [string, RequestInit])[1].body));
    expect(body.model).toBe("openai/gpt-oss-120b");
    expect(result.modelUsed).toBe("groq/openai/gpt-oss-120b");
    expect(result.reply).toBe("Preferred answer.");
  });

  it("UT-80.03 parseWhatsAppMessages extracts images, documents, and voice notes with captions", () => {
    const { messages, unsupported } = parseWhatsAppMessages(
      {
        entry: [
          {
            changes: [
              {
                field: "messages",
                value: {
                  metadata: { phone_number_id: "PN1" },
                  contacts: [{ wa_id: "923001112233", profile: { name: "Hira" } }],
                  messages: [
                    {
                      id: "wamid.img",
                      from: "923001112233",
                      type: "image",
                      image: { id: "media-img-1", mime_type: "image/jpeg", caption: "Broken clasp" },
                    },
                    {
                      id: "wamid.doc",
                      from: "923001112233",
                      type: "document",
                      document: {
                        id: "media-doc-1",
                        mime_type: "application/pdf",
                        filename: "receipt.pdf",
                        caption: "My receipt",
                      },
                    },
                    {
                      id: "wamid.aud",
                      from: "923001112233",
                      type: "audio",
                      audio: { id: "media-aud-1", mime_type: "audio/ogg; codecs=opus", voice: true },
                    },
                    {
                      id: "wamid.sticker",
                      from: "923001112233",
                      type: "sticker",
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
      "PN1",
    );

    expect(messages).toHaveLength(3);
    expect(messages[0]).toMatchObject({
      messageId: "wamid.img",
      text: "Broken clasp",
      media: { kind: "image", mediaId: "media-img-1", mimeType: "image/jpeg" },
    });
    expect(messages[1]).toMatchObject({
      messageId: "wamid.doc",
      text: "My receipt",
      media: {
        kind: "document",
        mediaId: "media-doc-1",
        mimeType: "application/pdf",
        fileName: "receipt.pdf",
      },
    });
    expect(messages[2]).toMatchObject({
      messageId: "wamid.aud",
      text: "",
      media: {
        kind: "audio",
        mediaId: "media-aud-1",
        mimeType: "audio/ogg; codecs=opus",
        isVoice: true,
      },
    });
    expect(unsupported.map((item) => item.messageId)).toEqual(["wamid.sticker"]);
  });

  it("UT-80.04 audio uploads, Deepgram voice-note STT/TTS, and native outbound WhatsApp media delivery work", async () => {
    vi.stubEnv("CLOUDINARY_CLOUD_NAME", "");
    vi.stubEnv("DEEPGRAM_API_KEY", "dg-test-key");

    const storedAudio = await storeUploadBuffer({
      bytes: Buffer.from("ID3audio"),
      fileName: "voice.mp3",
      mimeType: "audio/mpeg",
      folder: "attachments",
      allowedMimeTypes: audioMimeTypes,
      maxBytes: 5 * 1024 * 1024,
    });
    const localName = extractLocalAttachmentFileName(storedAudio.url);
    expect(localName).toMatch(/^[a-f0-9]{32}\.mp3$/);
    expect(isTrustedUploadUrl(storedAudio.url)).toBe(true);
    if (localName) {
      createdFiles.push(path.join(process.cwd(), "storage", "uploads", "attachments", localName));
    }

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        Response.json({
          results: { channels: [{ alternatives: [{ transcript: "Where is my refund?" }] }] },
        }),
      )
      .mockResolvedValueOnce(new Response(Buffer.from("FAKE_MP3_BYTES"), { status: 200 }))
      // Outbound media: text first (audio is 1st), then upload local audio, then audio send, then document link send
      .mockResolvedValueOnce(Response.json({ messages: [{ id: "wamid.out.text" }] }))
      .mockResolvedValueOnce(Response.json({ id: "wa-media-audio-1" }))
      .mockResolvedValueOnce(Response.json({ messages: [{ id: "wamid.out.1" }] }))
      .mockResolvedValueOnce(Response.json({ messages: [{ id: "wamid.out.2" }] }));

    expect(await transcribeAudioBuffer(Buffer.from("oggbytes"), "audio/ogg; codecs=opus")).toBe(
      "Where is my refund?",
    );
    const tts = await synthesizeVoiceNoteBuffer("Your refund is **approved**!");
    expect(tts?.mimeType).toBe("audio/mpeg");
    expect(tts?.bytes.toString()).toBe("FAKE_MP3_BYTES");

    await deliverWhatsAppAttachments({
      accessToken: "wa-token",
      phoneNumberId: "PN99",
      to: "923001112233",
      rawContent: "Here is your voice note and invoice.",
      attachments: [
        { url: storedAudio.url, name: "voice.mp3", mimeType: "audio/mpeg" },
        {
          url: "https://res.cloudinary.com/demo/raw/upload/invoice.pdf",
          name: "invoice.pdf",
          mimeType: "application/pdf",
        },
      ],
    });

    // Audio attachment sends text separately first, uploads local mp3, sends audio + document.
    const outboundBodies = fetchSpy.mock.calls.slice(2).map(([, init]) => init?.body);
    expect(JSON.parse(String(outboundBodies[0]))).toMatchObject({
      type: "text",
      text: { body: "Here is your voice note and invoice." },
    });
    expect(outboundBodies[1]).toBeInstanceOf(FormData);
    expect(JSON.parse(String(outboundBodies[2]))).toMatchObject({
      type: "audio",
      audio: { id: "wa-media-audio-1" },
    });
    expect(JSON.parse(String(outboundBodies[3]))).toMatchObject({
      type: "document",
      document: {
        link: "https://res.cloudinary.com/demo/raw/upload/invoice.pdf",
        filename: "invoice.pdf",
      },
    });
  });
});
