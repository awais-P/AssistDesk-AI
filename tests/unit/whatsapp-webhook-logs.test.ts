import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  // The replies run after the response; the tests only check what is logged before that.
  after: () => undefined,
}));

const { prisma } = await import("@/src/lib/prisma");
const { POST } = await import("@/app/api/integrations/whatsapp/webhook/[integrationId]/route");

const APP_SECRET = "fake-app-secret-for-tests";

function connection(overrides: Record<string, unknown> = {}) {
  return {
    id: "wa_1",
    workspaceId: "ws_1",
    agentId: null,
    name: "WhatsApp Business",
    isActive: true,
    webhookSecret: "fake-verify-token",
    config: { appSecret: APP_SECRET, phoneNumberId: "111", accessToken: "fake-wa-token-for-tests" },
    ...overrides,
  };
}

function customerMessage(phoneNumberId: string) {
  return JSON.stringify({
    entry: [
      {
        changes: [
          {
            field: "messages",
            value: {
              metadata: { phone_number_id: phoneNumberId },
              contacts: [{ wa_id: "923001234567", profile: { name: "Test Customer" } }],
              messages: [{ id: "wamid.1", from: "923001234567", type: "text", text: { body: "Hello" } }],
            },
          },
        ],
      },
    ],
  });
}

function webhook(body: string, secret = APP_SECRET) {
  const signature = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  return POST(new Request("http://localhost/api/integrations/whatsapp/webhook/wa_1", {
    method: "POST",
    headers: { "x-hub-signature-256": signature },
    body,
  }), { params: Promise.resolve({ integrationId: "wa_1" }) });
}

describe("UT-95 the WhatsApp webhook says why a message did not reach Chats", () => {
  let warn: ReturnType<typeof vi.spyOn>;
  let info: ReturnType<typeof vi.spyOn>;
  const logged = (spy: ReturnType<typeof vi.spyOn>) => spy.mock.calls.map((call: unknown[]) => String(call[0])).join(" | ");

  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    info = vi.spyOn(console, "info").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("UT-95.01 an unknown connection id (wrong callback URL) is logged", async () => {
    vi.spyOn(prisma.integration, "findFirst").mockResolvedValue(null);

    expect((await webhook(customerMessage("111"))).status).toBe(404);
    expect(logged(warn)).toContain("callback URL");
  });

  it("UT-95.02 a wrong App Secret is logged", async () => {
    vi.spyOn(prisma.integration, "findFirst").mockResolvedValue(connection() as never);

    expect((await webhook(customerMessage("111"), "another-secret")).status).toBe(401);
    expect(logged(warn)).toContain("App Secret");
  });

  it("UT-95.03 a message for another phone number ID is logged; a matching one is received", async () => {
    vi.spyOn(prisma.integration, "findFirst").mockResolvedValue(connection() as never);

    expect((await webhook(customerMessage("999"))).status).toBe(200);
    expect(logged(warn)).toContain("phone number ID 999");

    expect((await webhook(customerMessage("111"))).status).toBe(200);
    expect(logged(info)).toContain("message from +92•••••4567 received");
    expect(logged(info)).not.toContain("923001234567");
  });

  it("UT-95.04 a switched-off connection or a missing token is logged; status updates stay quiet", async () => {
    vi.spyOn(prisma.integration, "findFirst").mockResolvedValue(connection({ isActive: false }) as never);
    await webhook(customerMessage("111"));
    expect(logged(warn)).toContain("switched off");

    warn.mockClear();
    vi.spyOn(prisma.integration, "findFirst").mockResolvedValue(
      connection({ config: { appSecret: APP_SECRET, phoneNumberId: "111" } }) as never,
    );
    await webhook(customerMessage("111"));
    expect(logged(warn)).toContain("access token");

    warn.mockClear();
    const statusOnly = JSON.stringify({
      entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "999" }, statuses: [{ status: "read" }] } }] }],
    });
    await webhook(statusOnly);
    expect(warn).not.toHaveBeenCalled();
  });
});
