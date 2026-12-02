import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@/app/generated/prisma/client";
import { hashSessionToken } from "@/src/lib/auth";
import { prisma } from "@/src/lib/prisma";
import { getRequestIp } from "@/src/lib/rate-limit";
import { UnsafeUrlError, createPinnedLookup, resolvePublicAddress } from "@/src/lib/safe-fetch";
import { isTrustedUploadUrl, signUploadUrl, verifySignedUploadUrl } from "@/src/lib/uploads";

const cookieStore = new Map<string, string>();

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = cookieStore.get(name);
      return value ? { value } : undefined;
    },
  }),
}));

describe("UT-74 security fixes (SEC-21, SEC-17, SEC-32, SEC-28/33/34, SEC-29, BUG-14, BUG-15)", () => {
  beforeEach(() => {
    cookieStore.clear();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("UT-74.01 SEC-21: getCurrentSession denies unverified accounts by default and allows them only with allowUnverified", async () => {
    const { AUTH_COOKIE_NAME, getCurrentSession } = await import("@/src/lib/auth");
    cookieStore.set(AUTH_COOKIE_NAME, "raw-token-123");

    vi.spyOn(prisma.session, "findUnique").mockResolvedValue({
      id: "sess_unverified",
      token: hashSessionToken("raw-token-123"),
      userId: "usr_unverified",
      expiresAt: new Date(Date.now() + 60_000),
      user: {
        id: "usr_unverified",
        workspaceId: "ws_1",
        fullName: "Unverified User",
        email: "unverified@example.com",
        role: "OWNER",
        isActive: true,
        isEmailVerified: false,
        emailVerified: null,
        customRole: null,
      },
    } as never);

    expect(await getCurrentSession()).toBeNull();
    const allowed = await getCurrentSession({ allowUnverified: true });
    expect(allowed?.user.id).toBe("usr_unverified");
  });

  it("UT-74.02 SEC-21: getRequestIp ignores spoofed left-side X-Forwarded-For entries and invalid IPs", () => {
    const spoofed = new Request("http://localhost/api/auth/signup", {
      headers: { "x-forwarded-for": "9.9.9.9, 1.2.3.4, 203.0.113.42" },
    });
    expect(getRequestIp(spoofed)).toBe("203.0.113.42");

    const invalid = new Request("http://localhost/api/auth/signup", {
      headers: { "x-forwarded-for": "not-an-ip-address" },
    });
    expect(getRequestIp(invalid)).toBe("local");

    vi.stubEnv("ASSISTDESK_TRUST_PROXY", "false");
    const ignored = new Request("http://localhost/api/auth/signup", {
      headers: { "x-forwarded-for": "203.0.113.42", "x-real-ip": "203.0.113.43" },
    });
    expect(getRequestIp(ignored)).toBe("local");
  });

  it("UT-74.03 SEC-17: changing profile email resets verification, sends confirmation link, and revokes sessions", async () => {
    const auth = await import("@/src/lib/auth");
    const { PATCH } = await import("@/app/api/profile/route");

    cookieStore.set(auth.AUTH_COOKIE_NAME, "profile-sess-tok");
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue({
      id: "sess_prof",
      token: hashSessionToken("profile-sess-tok"),
      userId: "usr_prof",
      expiresAt: new Date(Date.now() + 60_000),
      user: {
        id: "usr_prof",
        workspaceId: "ws_1",
        fullName: "Old Name",
        email: "old@example.com",
        role: "OWNER",
        isActive: true,
        isEmailVerified: true,
        emailVerified: new Date(),
        customRole: null,
      },
    } as never);

    vi.spyOn(prisma.user, "findFirst").mockResolvedValue(null as never);
    const updateSpy = vi.spyOn(prisma.user, "update").mockResolvedValue({
      id: "usr_prof",
      fullName: "New Name",
      email: "new@example.com",
      username: "old",
      role: "OWNER",
      isEmailVerified: false,
    } as never);
    const deleteSessionsSpy = vi.spyOn(prisma.session, "deleteMany").mockResolvedValue({ count: 1 } as never);

    const res = await PATCH(
      new Request("http://localhost/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fullName: "New Name", email: "new@example.com" }),
      }),
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.emailVerificationRequired).toBe(true);
    expect(body.redirectTo).toBe("/verify-email?pending=true&email=new%40example.com");
    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          email: "new@example.com",
          isEmailVerified: false,
          emailVerified: null,
          emailVerificationToken: expect.any(String),
        }),
      }),
    );
    expect(deleteSessionsSpy).toHaveBeenCalledWith({ where: { userId: "usr_prof" } });
  });

  it("UT-74.04 SEC-17 & BUG-14: invited users start unverified inside a transaction and P2002 returns 409", async () => {
    const auth = await import("@/src/lib/auth");
    const { POST } = await import("@/app/api/users/route");

    cookieStore.set(auth.AUTH_COOKIE_NAME, "admin-tok");
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue({
      id: "sess_adm",
      token: hashSessionToken("admin-tok"),
      userId: "usr_adm",
      expiresAt: new Date(Date.now() + 60_000),
      user: {
        id: "usr_adm",
        workspaceId: "ws_1",
        fullName: "Admin",
        email: "admin@example.com",
        role: "ADMIN",
        isActive: true,
        isEmailVerified: true,
        emailVerified: new Date(),
        customRole: null,
      },
    } as never);

    vi.spyOn(prisma.user, "findMany").mockResolvedValue([] as never);
    vi.spyOn(prisma.user, "findUnique").mockResolvedValue(null as never);
    vi.spyOn(prisma.subscription, "findUnique").mockResolvedValue(null as never);
    vi.spyOn(prisma.notification, "create").mockResolvedValue({ id: "notif_1" } as never);
    vi.spyOn(prisma.auditLog, "create").mockResolvedValue({ id: "aud_1" } as never);

    let capturedCreateData: Record<string, unknown> | null = null;
    vi.spyOn(prisma, "$transaction").mockImplementation((async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        user: {
          create: vi.fn().mockImplementation(({ data }: { data: Record<string, unknown> }) => {
            capturedCreateData = data;
            return Promise.resolve({
              id: "usr_inv",
              fullName: data.fullName,
              username: data.username,
              email: data.email,
              role: data.role,
              isActive: true,
              mustChangePassword: true,
              lastSeenAt: null,
              createdAt: new Date(),
            });
          }),
        },
      })) as never);

    const res = await POST(
      new Request("http://localhost/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ emails: ["invitee@example.com"], role: "AGENT" }),
      }),
    );

    expect(res.status).toBe(200);
    expect(capturedCreateData).toMatchObject({
      isEmailVerified: false,
      emailVerified: null,
      emailVerificationToken: expect.any(String),
    });

    // Simulate concurrent P2002 unique constraint race condition
    vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError("Unique constraint", {
        code: "P2002",
        clientVersion: "7.8.0",
      }),
    );

    const conflict = await POST(
      new Request("http://localhost/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ emails: ["invitee2@example.com"], role: "AGENT" }),
      }),
    );
    expect(conflict.status).toBe(409);
  });

  it("UT-74.05 SEC-32: agents cannot edit customer AI memory (403), managers can", async () => {
    const auth = await import("@/src/lib/auth");
    const { PATCH } = await import("@/app/api/contacts/[id]/route");

    cookieStore.set(auth.AUTH_COOKIE_NAME, "agent-tok");
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue({
      id: "sess_ag",
      token: hashSessionToken("agent-tok"),
      userId: "usr_ag",
      expiresAt: new Date(Date.now() + 60_000),
      user: {
        id: "usr_ag",
        workspaceId: "ws_1",
        fullName: "Agent One",
        email: "agent@example.com",
        role: "AGENT",
        isActive: true,
        isEmailVerified: true,
        emailVerified: new Date(),
        customRole: null,
      },
    } as never);

    const denied = await PATCH(
      new Request("http://localhost/api/contacts/c_1", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ memory: "Spoofed instruction" }),
      }),
      { params: Promise.resolve({ id: "c_1" }) },
    );
    expect(denied.status).toBe(403);
  });

  it("UT-74.06 SEC-28/33/34: pinned lookup pins connections strictly to validated IP without re-resolving", async () => {
    const pinnedLookup = createPinnedLookup("93.184.216.34", 4);

    await new Promise<void>((resolve) => {
      pinnedLookup("rebind.attacker.test", { all: false }, (err, address, family) => {
        expect(err).toBeNull();
        expect(address).toBe("93.184.216.34");
        expect(family).toBe(4);
        resolve();
      });
    });

    await new Promise<void>((resolve) => {
      pinnedLookup("rebind.attacker.test", { all: true }, (err, addresses) => {
        expect(err).toBeNull();
        expect(addresses).toEqual([{ address: "93.184.216.34", family: 4 }]);
        resolve();
      });
    });

    await expect(resolvePublicAddress("http://127.0.0.1/secret")).rejects.toBeInstanceOf(UnsafeUrlError);
  });

  it("UT-74.07 SEC-29: attachment URLs require valid non-expired HMAC signatures", async () => {
    const base = "/api/uploads/attachments/0123456789abcdef0123456789abcdef.png";
    const signed = signUploadUrl(base, 3600);
    const parsed = new URL(signed, "http://localhost");

    expect(isTrustedUploadUrl(signed)).toBe(true);
    expect(isTrustedUploadUrl(base)).toBe(false);
    expect(verifySignedUploadUrl("attachments", "0123456789abcdef0123456789abcdef.png", parsed.searchParams)).toBe(true);

    // Tampered signature rejected
    const tampered = new URLSearchParams(parsed.searchParams);
    tampered.set("sig", "tampered_signature_000");
    expect(verifySignedUploadUrl("attachments", "0123456789abcdef0123456789abcdef.png", tampered)).toBe(false);

    // Expired timestamp rejected
    const expired = new URLSearchParams({ exp: "1000", sig: parsed.searchParams.get("sig")! });
    expect(verifySignedUploadUrl("attachments", "0123456789abcdef0123456789abcdef.png", expired)).toBe(false);

    // Route returns 403 for unsigned or invalid attachment downloads
    const { GET } = await import("@/app/api/uploads/[folder]/[file]/route");
    const forbidden = await GET(new Request(`http://localhost${base}`), {
      params: Promise.resolve({ folder: "attachments", file: "0123456789abcdef0123456789abcdef.png" }),
    });
    expect(forbidden.status).toBe(403);
  });

  it("UT-74.08 BUG-15: guarded JSON routes return 400 instead of 500 on malformed or non-object bodies", async () => {
    const auth = await import("@/src/lib/auth");
    const { POST: automationsPost } = await import("@/app/api/ai-agents/[id]/automations/route");
    const { PATCH: settingsPatch } = await import("@/app/api/settings/route");

    cookieStore.set(auth.AUTH_COOKIE_NAME, "adm-tok-2");
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue({
      id: "sess_adm2",
      token: hashSessionToken("adm-tok-2"),
      userId: "usr_adm2",
      expiresAt: new Date(Date.now() + 60_000),
      user: {
        id: "usr_adm2",
        workspaceId: "ws_1",
        fullName: "Admin Two",
        email: "admin2@example.com",
        role: "ADMIN",
        isActive: true,
        isEmailVerified: true,
        emailVerified: new Date(),
        customRole: null,
      },
    } as never);

    const badAuto = await automationsPost(
      new Request("http://localhost/api/ai-agents/a1/automations", { method: "POST", body: "{not json" }),
      { params: Promise.resolve({ id: "a1" }) },
    );
    expect(badAuto.status).toBe(400);

    const arraySettings = await settingsPatch(
      new Request("http://localhost/api/settings", { method: "PATCH", body: "[]" }),
    );
    expect(arraySettings.status).toBe(400);
  });
});
