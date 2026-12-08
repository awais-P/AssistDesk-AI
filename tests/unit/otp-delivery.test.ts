import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const delivery: { status: "SENT" | "NOT_CONFIGURED" | "FAILED"; error: string | null } = { status: "SENT", error: null };
const sentTo: string[] = [];

vi.mock("@/src/lib/mailer", async (original) => ({
  ...(await original<typeof import("@/src/lib/mailer")>()),
  sendVisitorOtpEmail: async ({ email }: { email: string }) => {
    sentTo.push(email);
    return { ...delivery };
  },
}));

const { prisma } = await import("@/src/lib/prisma");
const { issueVisitorOtpChallenge, skipVisitorOtpChallenge } = await import("@/src/lib/widget-session");

const CLEARED = {
  pendingVerifyContactId: null,
  pendingVerifyEmail: null,
  verifyCodeHash: null,
  verifyCodeExpiresAt: null,
  verifyAttempts: 0,
};

function spies({ recentFailure = false } = {}) {
  return {
    findSession: vi
      .spyOn(prisma.chatSession, "findUnique")
      .mockResolvedValue({ workspaceId: "ws_1", visitorId: null, previousSessionId: null } as never),
    findEvent: vi.spyOn(prisma.sessionEvent, "findFirst").mockResolvedValue((recentFailure ? { id: "evt_old" } : null) as never),
    update: vi.spyOn(prisma.chatSession, "update").mockResolvedValue({ id: "sess_otp" } as never),
    createEvent: vi.spyOn(prisma.sessionEvent, "create").mockResolvedValue({ id: "evt_new" } as never),
  };
}

const challenge = {
  sessionId: "sess_otp",
  workspaceId: "ws_1",
  targetContact: { id: "contact_1", email: "otp-test@example.com" },
  brandName: "Test Bot",
};

describe("UT-91 visitor OTP: never claim a code was sent when it was not", () => {
  beforeEach(() => {
    delivery.status = "SENT";
    delivery.error = null;
    sentTo.length = 0;
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("UT-91.01 returns the masked email and records SENT only after the email went out", async () => {
    const { update, createEvent } = spies();

    const result = await issueVisitorOtpChallenge(challenge);

    expect(result).toEqual({ channel: "email", maskedEmail: expect.stringContaining("@example.com") });
    expect(sentTo).toEqual(["otp-test@example.com"]);
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][0]).toMatchObject({ data: { pendingVerifyContactId: "contact_1", verifyAttempts: 0 } });
    const types = createEvent.mock.calls.map(([arg]) => (arg as { data: { type: string } }).data.type);
    expect(types).toEqual(["IDENTITY_VERIFICATION_SENT"]);
  });

  it("UT-91.02 drops the pending verification and returns null when the email fails", async () => {
    delivery.status = "FAILED";
    delivery.error = "401 Unauthorized";
    const { update, createEvent } = spies();

    const result = await issueVisitorOtpChallenge(challenge);

    expect(result).toBeNull();
    expect(update).toHaveBeenCalledTimes(2);
    expect(update.mock.calls[1][0]).toMatchObject({ where: { id: "sess_otp" }, data: CLEARED });
    const types = createEvent.mock.calls.map(([arg]) => (arg as { data: { type: string } }).data.type);
    expect(types).toEqual(["IDENTITY_VERIFICATION_NOT_SENT"]);
    expect(types).not.toContain("IDENTITY_VERIFICATION_SENT");
  });

  it("UT-91.03 treats an unconfigured mailer the same way (no false 'we sent a code')", async () => {
    delivery.status = "NOT_CONFIGURED";
    const { update } = spies();

    expect(await issueVisitorOtpChallenge(challenge)).toBeNull();
    expect(update.mock.calls.at(-1)?.[0]).toMatchObject({ data: CLEARED });
  });

  it("UT-91.04 does not retry on every message after a recent failure", async () => {
    const { update, createEvent } = spies({ recentFailure: true });

    expect(await issueVisitorOtpChallenge(challenge)).toBeNull();
    expect(sentTo).toEqual([]);
    expect(update).not.toHaveBeenCalled();
    expect(createEvent).not.toHaveBeenCalled();
  });

  it("UT-91.05 'Continue without linking' clears the challenge and records SKIPPED", async () => {
    const { update, createEvent } = spies();

    await skipVisitorOtpChallenge({ workspaceId: "ws_1", sessionId: "sess_otp" });

    expect(update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "sess_otp" }, data: CLEARED }));
    expect(createEvent).toHaveBeenCalledWith({
      data: expect.objectContaining({ sessionId: "sess_otp", type: "IDENTITY_VERIFICATION_SKIPPED" }),
    });
  });
});
