import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const smtpSends: Array<Record<string, unknown>> = [];
const smtp = { fail: true };

vi.mock("nodemailer", () => ({
  default: {
    createTransport: () => ({
      sendMail: async (message: Record<string, unknown>) => {
        if (smtp.fail) {
          throw new Error("Connection timeout");
        }
        smtpSends.push(message);
        return { messageId: "fake" };
      },
    }),
  },
}));

const { prisma } = await import("@/src/lib/prisma");
const { sendTicketReplyEmail } = await import("@/src/lib/mailer");

function ticketWithGmail() {
  return {
    workspaceId: "ws_1",
    subject: "Where is my order",
    ticketNumber: 7,
    requesterEmail: "customer-test@example.com",
    requesterName: "Test Customer",
    workspace: { name: "Test Store", settings: null },
    inbox: {
      name: "Support",
      emailPrefix: "support",
      ticketPrefix: "AD",
      smtpHost: null,
      senderEmail: null,
      senderName: null,
      integrations: [
        {
          supportAddress: "support-box@example.com",
          provider: "Gmail",
          config: { mailboxUser: "support-box@example.com", mailboxPassword: "fake-app-password-for-tests" },
        },
      ],
    },
  };
}

describe("UT-92 ticket replies fall back to the platform sender when SMTP is blocked", () => {
  let fetchSpy: ReturnType<typeof vi.fn>;
  let messageUpdate: ReturnType<typeof vi.spyOn>;
  let info: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    smtp.fail = true;
    smtpSends.length = 0;
    vi.stubEnv("BREVO_API_KEY", "fake-brevo-key-for-tests");
    vi.stubEnv("ASSISTDESK_SMTP_FROM", "verified-sender@example.com");
    fetchSpy = vi.fn(async () => new Response(JSON.stringify({ messageId: "<brevo-test-id@smtp-relay.mailin.fr>" }), { status: 201 }));
    vi.stubGlobal("fetch", fetchSpy);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(prisma.ticket, "findUnique").mockResolvedValue(ticketWithGmail() as never);
    messageUpdate = vi.spyOn(prisma.ticketMessage, "update").mockResolvedValue({ id: "msg_1" } as never);
    vi.spyOn(prisma.notification, "create").mockResolvedValue({ id: "n_1" } as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("UT-92.01 sends through Brevo from the verified sender, with Reply-To on the Gmail mailbox", async () => {
    const result = await sendTicketReplyEmail({ ticketId: "t_1", ticketMessageId: "msg_1", content: "It ships today." });

    expect(result).toEqual({ status: "SENT", error: null });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const body = JSON.parse((fetchSpy.mock.calls[0][1] as RequestInit).body as string);
    expect(body.sender.email).toBe("verified-sender@example.com");
    expect(body.replyTo).toEqual({ email: "support-box@example.com" });
    expect(body.to).toEqual([{ email: "customer-test@example.com" }]);
    expect(body.subject).toBe("Re: Where is my order [AD-7]");
    expect(messageUpdate).toHaveBeenCalledWith(expect.objectContaining({ data: { deliveryStatus: "SENT", deliveryError: null } }));
    // Brevo's message id is logged (recipient masked) so the email can be found in Brevo's logs.
    const logged = info.mock.calls.map((call: unknown[]) => String(call[0])).join(" | ");
    expect(logged).toContain("Brevo accepted");
    expect(logged).toContain("<brevo-test-id@smtp-relay.mailin.fr>");
    expect(logged).toContain("cu***@example.com");
    expect(logged).not.toContain("customer-test@example.com");
  });

  it("UT-92.02 uses the Gmail mailbox itself when SMTP works (no Brevo call)", async () => {
    smtp.fail = false;

    const result = await sendTicketReplyEmail({ ticketId: "t_1", ticketMessageId: "msg_1", content: "It ships today." });

    expect(result.status).toBe("SENT");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(smtpSends[0]).toMatchObject({ from: { address: "support-box@example.com" }, to: "customer-test@example.com" });
  });

  it("UT-92.03 still reports FAILED when SMTP fails and no platform sender is set", async () => {
    vi.stubEnv("BREVO_API_KEY", "");
    vi.stubEnv("ASSISTDESK_SMTP_HOST", "");

    const result = await sendTicketReplyEmail({ ticketId: "t_1", ticketMessageId: "msg_1", content: "It ships today." });

    expect(result).toEqual({ status: "FAILED", error: "Connection timeout" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
