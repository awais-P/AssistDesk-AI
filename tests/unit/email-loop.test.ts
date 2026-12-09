import { beforeEach, describe, expect, it, vi } from "vitest";

const ticketCount = vi.fn<(args: unknown) => Promise<number>>(async () => 0);

vi.mock("@/src/lib/prisma", () => ({ prisma: { ticket: { count: (args: unknown) => ticketCount(args) } } }));

const { automatedEmailReason, isOwnSenderAddress } = await import("@/src/lib/email-mailbox");
const { EMAIL_FLOOD_LIMIT, emailFloodReason, ownSenderAddresses } = await import("@/src/lib/email-ingestion");

const mailbox = "support-team@example.com";
const headers = (entries: Array<[string, unknown]> = []) => new Map<string, unknown>(entries);

describe("UT-105 AssistDesk's own emails coming back into the support mailbox do not start an email loop", () => {
  beforeEach(() => {
    ticketCount.mockReset();
    ticketCount.mockResolvedValue(0);
  });

  it("UT-105.01 Brevo's rewrite of AssistDesk's own sender (name@<account>.brevosend.com) is recognised", () => {
    expect(isOwnSenderAddress("support-team@13069028.brevosend.com", [mailbox])).toBe(true);
    expect(isOwnSenderAddress("Alerts@brevosend.com", ["alerts@example.com"])).toBe(true);
    expect(isOwnSenderAddress("alerts@example.com", ["ALERTS@example.com"])).toBe(true);
    // Someone else's Brevo mail, or a customer, is not AssistDesk.
    expect(isOwnSenderAddress("newsletter@13069028.brevosend.com", [mailbox])).toBe(false);
    expect(isOwnSenderAddress("support-team@gmail.com", [mailbox])).toBe(false);
  });

  it("UT-105.02 the mailbox skips AssistDesk's alerts and ticket replies, but not a customer's email", () => {
    const own = ["notifications@example.com"];

    expect(automatedEmailReason({ fromEmail: "support-team@13069028.brevosend.com", mailbox, headers: headers() })).toMatch(/AssistDesk itself/);
    expect(automatedEmailReason({ fromEmail: "notifications@example.com", mailbox, headers: headers(), ownAddresses: own })).toMatch(/AssistDesk itself/);
    expect(automatedEmailReason({ fromEmail: "ali.raza@gmail.com", mailbox, headers: headers([["x-assistdesk-alert", "1"]]) })).toMatch(/AssistDesk itself/);
    expect(automatedEmailReason({ fromEmail: "ali.raza@gmail.com", mailbox, headers: headers([["x-assistdesk-ticket", "NW-44"]]) })).toMatch(/AssistDesk itself/);
    expect(automatedEmailReason({ fromEmail: "ali.raza@gmail.com", mailbox, headers: headers(), ownAddresses: own })).toBeNull();
  });

  it("UT-105.03 a sender that already opened the limit of email tickets in 15 minutes is skipped (loop breaker)", async () => {
    ticketCount.mockResolvedValue(EMAIL_FLOOD_LIMIT);
    expect(await emailFloodReason("ws_1", "loop@example.com")).toMatch(/email loop/);
    expect(ticketCount.mock.calls[0]?.[0]).toMatchObject({
      where: { workspaceId: "ws_1", source: "EMAIL", requesterEmail: { equals: "loop@example.com", mode: "insensitive" } },
    });

    ticketCount.mockResolvedValue(EMAIL_FLOOD_LIMIT - 1);
    expect(await emailFloodReason("ws_1", "customer@example.com")).toBeNull();
  });

  it("UT-105.04 the integration's own addresses and the platform sender count as AssistDesk", () => {
    vi.stubEnv("ASSISTDESK_SMTP_FROM", "Sender@Example.com");
    const own = ownSenderAddresses({ supportAddress: mailbox, forwardingAddress: null });

    expect(own).toContain("sender@example.com");
    expect(own).toContain(mailbox);
    vi.unstubAllEnvs();
  });
});
