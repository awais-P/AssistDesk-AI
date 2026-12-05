import { rm } from "node:fs/promises";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Prisma } from "@/app/generated/prisma/client";
import { DEFAULT_MANAGED_MODEL } from "@/src/lib/agent-config";
import { loadImprovementAreas, parseAnalyticsRange } from "@/src/lib/analytics";
import { getWidgetChatbot } from "@/src/lib/chatbot-widget";
import { mergeIntegrationConfig } from "@/src/lib/integrations/config";
import { handleChannelInbound } from "@/src/lib/integrations/channel-inbound";
import { prepareInboundWhatsAppMessage } from "@/src/lib/integrations/whatsapp-media";
import {
  getPreferredManagedModels,
  resetModelFeedbackCacheForTests,
} from "@/src/lib/model-feedback";
import { prisma } from "@/src/lib/prisma";
import { appendSessionMessage } from "@/src/lib/session-lifecycle";
import { extractLocalAttachmentFileName } from "@/src/lib/uploads";
import { WIDGET_SESSION_HEADER, WIDGET_TOKEN_HEADER } from "@/src/lib/widget-constants";
import { getSessionForMessage } from "@/src/lib/widget-session";
import { createWidgetToken } from "@/src/lib/widget-token";

type SignedIn = {
  user: {
    id: string;
    role: string;
    workspaceId: string;
    fullName: string;
    email: string;
    customRole: null;
  };
};
const signedIn: { current: SignedIn | null } = { current: null };

vi.mock("@/src/lib/auth", async (original) => ({
  ...(await original<typeof import("@/src/lib/auth")>()),
  getCurrentSession: async () => signedIn.current,
}));

const feedbackRoute = await import("@/app/api/widget/[widgetId]/feedback/route");
const chatReplyRoute = await import("@/app/api/chat-sessions/[id]/messages/route");

const suffix = Date.now().toString(36);
let workspaceId = "";
let agentId = "";
let widgetId = "";
let embedToken = "";
let integrationId = "";
const createdFiles: string[] = [];

describe("IT-40 M6 feedback loop & M1 bidirectional WhatsApp media", () => {
  beforeAll(async () => {
    const workspace = await prisma.workspace.create({
      data: { name: `FB-WA ${suffix}`, slug: `fb-wa-${suffix}` },
    });
    workspaceId = workspace.id;

    const [admin, agent] = await Promise.all([
      prisma.user.create({
        data: {
          workspaceId,
          fullName: "Admin User",
          username: `fb-adm-${suffix}`,
          email: `fb-adm-${suffix}@example.com`,
          role: "ADMIN",
          isEmailVerified: true,
          emailVerified: new Date(),
        },
      }),
      prisma.aIAgent.create({
        data: {
          workspaceId,
          name: "Support Assistant",
          provider: "Default",
          model: DEFAULT_MANAGED_MODEL,
          status: "ACTIVE",
        },
      }),
    ]);
    agentId = agent.id;
    signedIn.current = {
      user: {
        id: admin.id,
        role: admin.role,
        workspaceId,
        fullName: admin.fullName,
        email: admin.email,
        customRole: null,
      },
    };

    const chatbot = await prisma.chatbot.create({
      data: {
        workspaceId,
        agentId: agent.id,
        name: "Feedback Widget",
        widgetId: `wid-fb-${suffix}`,
        isActive: true,
        allowedDomains: ["chat.example.com"],
      },
    });
    widgetId = chatbot.widgetId;
    embedToken = createWidgetToken(chatbot.widgetId, "chat.example.com");

    const integration = await prisma.integration.create({
      data: {
        workspaceId,
        agentId: agent.id,
        type: "WHATSAPP",
        provider: "Meta Cloud",
        name: "WhatsApp Support",
        isActive: true,
        webhookSecret: "verify-secret",
        config: mergeIntegrationConfig(
          "WHATSAPP",
          {
            accessToken: "wa-access-token",
            phoneNumberId: "PN12345",
            appSecret: "wa-app-secret",
          },
          null,
        ) as Prisma.InputJsonValue,
      },
    });
    integrationId = integration.id;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    resetModelFeedbackCacheForTests();
  });

  afterAll(async () => {
    while (createdFiles.length > 0) {
      const file = createdFiles.pop();
      if (file) {
        await rm(file, { force: true }).catch(() => undefined);
      }
    }

    await prisma.workspace.deleteMany({ where: { id: workspaceId } });
    await prisma.$disconnect();
  });

  it("IT-40.01 thumbs-down auto-flags weak answers for review & ratings steer preferred model", async () => {
    const chatbot = await getWidgetChatbot(widgetId);
    expect(chatbot).not.toBeNull();

    const started = await getSessionForMessage({
      chatbot: chatbot!,
      token: null,
      identity: { visitorId: `vis-${suffix}` },
      clientIpHash: `ip-${suffix}`,
    });
    expect(started.ok).toBe(true);
    if (!started.ok) return;

    const aiMsg = await appendSessionMessage({
      sessionId: started.session.id,
      workspaceId,
      sender: "AI",
      content: "Maybe try restarting.",
      authorName: "Support Assistant",
    });

    const interaction = await prisma.aiInteraction.create({
      data: {
        workspaceId,
        agentId,
        chatbotId: chatbot!.id,
        sessionId: started.session.id,
        messageId: aiMsg.id,
        channel: "WEB_WIDGET",
        question: "How do I cancel my subscription?",
        latencyMs: 120,
        tokens: 25,
        model: "groq/qwen/qwen3.8-27b",
        provider: "Default",
        confidence: 0.85,
        grounded: true,
        usedFallback: false,
        reviewedAt: new Date(),
        reviewedBy: "Old Reviewer",
      },
    });

    const rateRes = await feedbackRoute.POST(
      new Request(`http://localhost/api/widget/${widgetId}/feedback`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.77",
          [WIDGET_TOKEN_HEADER]: embedToken,
          [WIDGET_SESSION_HEADER]: started.newToken!,
        },
        body: JSON.stringify({
          messageId: aiMsg.id,
          rating: -1,
          comment: "Did not explain how to cancel.",
        }),
      }),
      { params: Promise.resolve({ widgetId }) },
    );
    expect(rateRes.status).toBe(200);

    // 1. Previously reviewed interaction is re-opened automatically for team review.
    const refreshed = await prisma.aiInteraction.findUniqueOrThrow({ where: { id: interaction.id } });
    expect(refreshed.reviewedAt).toBeNull();

    // 2. Session timeline event and dashboard notification are raised once.
    const flags = await prisma.sessionEvent.findMany({
      where: { sessionId: started.session.id, type: "WEAK_REPLY_FLAGGED" },
    });
    expect(flags).toHaveLength(1);
    const notif = await prisma.notification.findFirst({
      where: { workspaceId, type: "WEAK_AI_REPLY" },
    });
    expect(notif).not.toBeNull();

    // 3. Improvement areas includes model, interactionId, and unreviewed state.
    const improvements = await loadImprovementAreas(
      workspaceId,
      parseAnalyticsRange(new URLSearchParams("range=7d"), "UTC"),
    );
    const entry = improvements.negativeFeedback.find((item) => item.interactionId === interaction.id);
    expect(entry).toMatchObject({
      model: "groq/qwen/qwen3.8-27b",
      reviewedAt: null,
      comment: "Did not explain how to cancel.",
    });

    // 4. Add positive ratings for groq/openai/gpt-oss-120b + negative for default -> ranking updates.
    for (let i = 0; i < 3; i += 1) {
      const m = await appendSessionMessage({
        sessionId: started.session.id,
        workspaceId,
        sender: "AI",
        content: `Strong answer ${i}`,
      });
      await prisma.aiInteraction.create({
        data: {
          workspaceId,
          agentId,
          sessionId: started.session.id,
          messageId: m.id,
          channel: "WEB_WIDGET",
          question: `Q${i}`,
          latencyMs: 100,
          tokens: 20,
          model: "groq/openai/gpt-oss-120b",
          provider: "Default",
          confidence: 0.9,
          grounded: true,
        },
      });
      await prisma.messageFeedback.create({
        data: { workspaceId, messageId: m.id, sessionId: started.session.id, rating: 1 },
      });
    }
    for (let i = 0; i < 2; i += 1) {
      const m = await appendSessionMessage({
        sessionId: started.session.id,
        workspaceId,
        sender: "AI",
        content: `Weak answer ${i}`,
      });
      await prisma.aiInteraction.create({
        data: {
          workspaceId,
          agentId,
          sessionId: started.session.id,
          messageId: m.id,
          channel: "WEB_WIDGET",
          question: `BadQ${i}`,
          latencyMs: 100,
          tokens: 20,
          model: "groq/qwen/qwen3.8-27b",
          provider: "Default",
          confidence: 0.9,
          grounded: true,
        },
      });
      await prisma.messageFeedback.create({
        data: { workspaceId, messageId: m.id, sessionId: started.session.id, rating: -1 },
      });
    }

    resetModelFeedbackCacheForTests();
    const ranked = await getPreferredManagedModels(DEFAULT_MANAGED_MODEL, { workspaceId });
    expect(ranked[0]).toBe("groq/openai/gpt-oss-120b");
  });

  it("IT-40.02 handles inbound WhatsApp document + voice note and sends native outbound media back", async () => {
    vi.stubEnv("CLOUDINARY_CLOUD_NAME", "");
    vi.stubEnv("DEEPGRAM_API_KEY", "dg-int-key");
    vi.stubEnv("ASSISTDESK_DEFAULT_GROQ_API_KEY", "");
    vi.stubEnv("ASSISTDESK_DEFAULT_GOOGLE_API_KEY", "");
    vi.stubEnv("ASSISTDESK_DEFAULT_OPENROUTER_API_KEY", "");

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      // 1) Download inbound WhatsApp document (.txt)
      .mockResolvedValueOnce(
        Response.json({
          url: "https://lookaside.fbsbx.com/doc-1",
          mime_type: "text/plain",
          file_size: 42,
        }),
      )
      .mockResolvedValueOnce(new Response("Refund warranty covers 30 days.", { status: 200 }))
      // 2) Download inbound WhatsApp voice note (.ogg) + Deepgram STT
      .mockResolvedValueOnce(
        Response.json({
          url: "https://lookaside.fbsbx.com/audio-1",
          mime_type: "audio/ogg; codecs=opus",
          file_size: 100,
        }),
      )
      .mockResolvedValueOnce(new Response(Buffer.from("OGGDATA"), { status: 200 }))
      .mockResolvedValueOnce(
        Response.json({
          results: { channels: [{ alternatives: [{ transcript: "Please send my receipt." }] }] },
        }),
      )
      // 3) Outbound WhatsApp local document upload + media send
      .mockResolvedValueOnce(Response.json({ id: "wa-uploaded-doc-1" }))
      .mockResolvedValueOnce(Response.json({ messages: [{ id: "wamid.out.media.1" }] }));

    const docInbound = await prepareInboundWhatsAppMessage({
      accessToken: "wa-access-token",
      message: {
        messageId: "wamid.doc.in.1",
        from: "923009998877",
        name: "Zain",
        text: "Check this policy doc",
        media: {
          kind: "document",
          mediaId: "doc-media-1",
          mimeType: "text/plain",
          fileName: "policy.txt",
          caption: "Check this policy doc",
        },
      },
    });
    expect(docInbound.attachments).toHaveLength(1);
    expect(docInbound.extraSystemPrompt).toContain("Refund warranty covers 30 days.");
    const docLocal = extractLocalAttachmentFileName(docInbound.attachments[0].url);
    expect(docLocal).toBeTruthy();
    if (docLocal) {
      createdFiles.push(path.join(process.cwd(), "storage", "uploads", "attachments", docLocal));
    }

    const audioInbound = await prepareInboundWhatsAppMessage({
      accessToken: "wa-access-token",
      message: {
        messageId: "wamid.aud.in.1",
        from: "923009998877",
        name: "Zain",
        text: "",
        media: {
          kind: "audio",
          mediaId: "aud-media-1",
          mimeType: "audio/ogg; codecs=opus",
          fileName: null,
          caption: null,
          isVoice: true,
        },
      },
    });
    expect(audioInbound.wasVoiceNote).toBe(true);
    expect(audioInbound.text).toContain("[Voice note transcript]: Please send my receipt.");
    expect(audioInbound.attachments).toHaveLength(1);
    const audLocal = extractLocalAttachmentFileName(audioInbound.attachments[0].url);
    if (audLocal) {
      createdFiles.push(path.join(process.cwd(), "storage", "uploads", "attachments", audLocal));
    }

    const deliveredTexts: string[] = [];
    await handleChannelInbound({
      integration: {
        id: integrationId,
        workspaceId,
        agentId: null,
        name: "WhatsApp Support",
      },
      channel: "WHATSAPP",
      conversationKey: "923009998877",
      externalMessageId: "wa:wamid.aud.in.1",
      identity: { whatsappId: "923009998877", name: "Zain" },
      customerName: "Zain",
      customerPhone: "+923009998877",
      text: audioInbound.text,
      attachments: audioInbound.attachments,
      deliver: async (reply) => {
        deliveredTexts.push(reply);
      },
    });
    expect(deliveredTexts).toHaveLength(0);

    const waSession = await prisma.chatSession.findFirstOrThrow({
      where: { workspaceId, channel: "WHATSAPP", externalId: "923009998877" },
    });
    const storedMsg = await prisma.chatMessage.findFirstOrThrow({
      where: { sessionId: waSession.id, sender: "USER" },
    });
    expect(Array.isArray(storedMsg.attachments)).toBe(true);

    // Team agent replies from dashboard with the stored local document attachment -> native WhatsApp media!
    const agentReply = await chatReplyRoute.POST(
      new Request(`http://localhost/api/chat-sessions/${waSession.id}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          content: "Here is your policy file.",
          attachments: docInbound.attachments,
        }),
      }),
      { params: Promise.resolve({ id: waSession.id }) },
    );
    expect(agentReply.status).toBe(200);
    const payload = (await agentReply.json()) as { delivery?: { status: string } };
    expect(payload.delivery?.status).toBe("SENT");

    const uploadCall = fetchMock.mock.calls[5];
    expect(String(uploadCall[0])).toContain("/PN12345/media");
    const sendCall = fetchMock.mock.calls[6];
    expect(JSON.parse(String(sendCall[1]?.body))).toMatchObject({
      type: "document",
      to: "923009998877",
      document: {
        id: "wa-uploaded-doc-1",
        filename: "policy.txt",
        caption: "Here is your policy file.",
      },
    });
  });
});
