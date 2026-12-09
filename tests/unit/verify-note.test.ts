import { describe, expect, it, vi } from "vitest";

const { identityVerificationNote, VERIFY_PENDING_NOTE, VERIFY_SKIPPED_NOTE } = await import("@/src/lib/conversation-runtime");

const base = { channel: "WEB_WIDGET", identityVerifiedAt: null, pendingVerifyContactId: null, customerEmail: null };

describe("UT-102 a website visitor who has not entered the email code is asked for it instead of being told the AI has no access", () => {
  it("UT-102.01 code sent but not entered: the AI asks for the code", async () => {
    const declined = vi.fn(async () => false);
    const note = await identityVerificationNote({ ...base, pendingVerifyContactId: "contact_1" }, declined);

    expect(note).toBe(VERIFY_PENDING_NOTE);
    expect(note).toMatch(/enter the code shown in this chat/);
    expect(declined).not.toHaveBeenCalled();
  });

  it("UT-102.02 the visitor skipped the code: the AI explains it is for their privacy", async () => {
    expect(await identityVerificationNote(base, async () => true)).toBe(VERIFY_SKIPPED_NOTE);
  });

  it("UT-102.03 verified visitors, new visitors and other channels get no note", async () => {
    const declined = vi.fn(async () => true);

    expect(await identityVerificationNote({ ...base, identityVerifiedAt: new Date() }, declined)).toBeNull();
    expect(await identityVerificationNote({ ...base, channel: "WHATSAPP", pendingVerifyContactId: "contact_1" }, declined)).toBeNull();
    expect(await identityVerificationNote({ ...base, customerEmail: "new-visitor@example.com" }, declined)).toBeNull();
    expect(await identityVerificationNote(base, async () => false)).toBeNull();
  });
});
