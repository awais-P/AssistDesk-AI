import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashSessionToken } from "@/src/lib/auth";
import { agentProviderOptions, normalizeCustomBaseUrl, normalizeCustomModel } from "@/src/lib/agent-config";
import { assertCustomProviderUrl } from "@/src/lib/custom-provider";
import { generateCompletion } from "@/src/lib/llm-runtime";
import { prisma } from "@/src/lib/prisma";

const cookieStore = new Map<string, string>();

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = cookieStore.get(name);
      return value ? { value } : undefined;
    },
    set: vi.fn(),
  }),
}));

// IP literals keep these tests off the network: no DNS lookup is needed.
const PUBLIC_BASE = "https://8.8.8.8/v1";

function signInAdmin() {
  return import("@/src/lib/auth").then((auth) => {
    cookieStore.set(auth.AUTH_COOKIE_NAME, "adm-tok-custom");
    vi.spyOn(prisma.session, "findUnique").mockResolvedValue({
      id: "sess_adm_custom",
      token: hashSessionToken("adm-tok-custom"),
      userId: "usr_adm_custom",
      expiresAt: new Date(Date.now() + 60_000),
      user: {
        id: "usr_adm_custom",
        workspaceId: "ws_1",
        fullName: "Admin User",
        email: "admin@example.com",
        role: "ADMIN",
        isActive: true,
        isEmailVerified: true,
        emailVerified: new Date(),
        customRole: null,
      },
    } as never);
  });
}

function postAgentRequest(body: Record<string, unknown>) {
  return new Request("http://localhost/api/ai-agents", { method: "POST", body: JSON.stringify(body) });
}

describe("UT-93 Custom (OpenAI-compatible) AI provider", () => {
  beforeEach(() => {
    cookieStore.clear();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("UT-93.01 Custom is offered as a provider and its base URL and model name are checked", () => {
    expect(agentProviderOptions.some((option) => option.value === "Custom" && !option.managed)).toBe(true);

    expect(normalizeCustomBaseUrl("https://api.together.xyz/v1/")).toEqual({ ok: true, value: "https://api.together.xyz/v1" });
    expect(normalizeCustomBaseUrl("https://api.deepseek.com/v1/chat/completions")).toEqual({
      ok: true,
      value: "https://api.deepseek.com/v1",
    });
    expect(normalizeCustomBaseUrl("http://api.example.com/v1").ok).toBe(false);
    expect(normalizeCustomBaseUrl("https://user:pass@api.example.com/v1").ok).toBe(false);
    expect(normalizeCustomBaseUrl("https://api.example.com/v1?key=1").ok).toBe(false);
    expect(normalizeCustomBaseUrl("").ok).toBe(false);

    expect(normalizeCustomModel("deepseek-chat")).toEqual({ ok: true, value: "deepseek-chat" });
    expect(normalizeCustomModel("meta-llama/Llama-3.3-70B-Instruct-Turbo").ok).toBe(true);
    expect(normalizeCustomModel("two words").ok).toBe(false);
    expect(normalizeCustomModel("").ok).toBe(false);
  });

  it("UT-93.02 the base URL must be a public address (SSRF guard)", async () => {
    await expect(assertCustomProviderUrl(PUBLIC_BASE)).resolves.toBe(PUBLIC_BASE);

    for (const blocked of [
      "https://127.0.0.1/v1",
      "https://localhost/v1",
      "https://10.0.0.5/v1",
      "https://192.168.1.10/v1",
      "https://169.254.169.254/latest",
    ]) {
      await expect(assertCustomProviderUrl(blocked)).rejects.toThrow(/public address/);
    }
  });

  it("UT-93.03 replies are requested from <base URL>/chat/completions with the agent's key and model", async () => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json({ choices: [{ message: { content: "Hello from the custom model." } }] }));

    const reply = await generateCompletion({
      agent: {
        provider: "Custom",
        model: "deepseek-chat",
        baseUrl: PUBLIC_BASE,
        apiKey: "fake-custom-key-for-tests",
        systemPrompt: null,
        confidenceThreshold: 0.5,
      },
      system: "Reply briefly.",
      prompt: "Hi",
    });

    expect(reply).toBe("Hello from the custom model.");
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://8.8.8.8/v1/chat/completions");
    expect(JSON.parse(String(init.body)).model).toBe("deepseek-chat");
    expect(JSON.stringify(init.headers)).toContain("fake-custom-key-for-tests");
  });

  it("UT-93.04 a stored base URL that points at a private network is never called", async () => {
    vi.stubEnv("ASSISTDESK_DEFAULT_GROQ_API_KEY", "");
    vi.stubEnv("ASSISTDESK_DEFAULT_OPENROUTER_API_KEY", "");
    vi.stubEnv("ASSISTDESK_DEFAULT_GOOGLE_API_KEY", "");
    const fetch = vi.spyOn(globalThis, "fetch");

    const reply = await generateCompletion({
      agent: {
        provider: "Custom",
        model: "any-model",
        baseUrl: "https://169.254.169.254/v1",
        apiKey: "fake-custom-key-for-tests",
        systemPrompt: null,
        confidenceThreshold: 0.5,
      },
      system: "Reply briefly.",
      prompt: "Hi",
    });

    expect(reply).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("UT-93.05 the agents API saves a Custom agent with its base URL and rejects bad input", async () => {
    await signInAdmin();
    const { POST: postAgent } = await import("@/app/api/ai-agents/route");
    vi.spyOn(prisma.subscription, "findUnique").mockResolvedValue({
      plan: "GROWTH",
      status: "ACTIVE",
      trialEndsAt: null,
      currentPeriodEnd: new Date(Date.now() + 86_400_000),
    } as never);
    vi.spyOn(prisma.aIAgent, "count").mockResolvedValue(0);
    vi.spyOn(prisma.rateLimitBucket, "upsert").mockResolvedValue({ count: 1 } as never);
    const create = vi.spyOn(prisma.aIAgent, "create").mockImplementation((async (args: { data: Record<string, unknown> }) => ({
      id: "agent_custom",
      ...args.data,
      inbox: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    })) as never);

    const base = { name: "Custom bot", provider: "Custom", model: "deepseek-chat", apiKey: "fake-custom-key-for-tests" };

    const saved = await postAgent(postAgentRequest({ ...base, baseUrl: `${PUBLIC_BASE}/chat/completions` }));
    expect(saved.status).toBe(200);
    const data = (await saved.json()) as { agent: { provider: string; model: string; baseUrl: string; hasApiKey: boolean } };
    expect(data.agent).toMatchObject({ provider: "Custom", model: "deepseek-chat", baseUrl: PUBLIC_BASE, hasApiKey: true });
    const stored = (create.mock.calls[0][0] as { data: { baseUrl: string; apiKey: string } }).data;
    expect(stored.baseUrl).toBe(PUBLIC_BASE);
    expect(stored.apiKey).not.toBe("fake-custom-key-for-tests"); // stored encrypted

    expect((await postAgent(postAgentRequest({ ...base, baseUrl: "https://127.0.0.1/v1" }))).status).toBe(400);
    expect((await postAgent(postAgentRequest({ ...base, baseUrl: "" }))).status).toBe(400);
    expect((await postAgent(postAgentRequest({ ...base, baseUrl: PUBLIC_BASE, model: "" }))).status).toBe(400);
    expect((await postAgent(postAgentRequest({ ...base, baseUrl: PUBLIC_BASE, apiKey: "" }))).status).toBe(400);
    expect(create).toHaveBeenCalledTimes(1);
  }, 15_000);

  it("UT-93.06 editing an existing agent is not blocked by the plan's agent limit", async () => {
    await signInAdmin();
    const { POST: postAgent } = await import("@/app/api/ai-agents/route");
    vi.spyOn(prisma.subscription, "findUnique").mockResolvedValue({
      plan: "STARTER",
      status: "ACTIVE",
      trialEndsAt: null,
      currentPeriodEnd: new Date(Date.now() + 86_400_000),
    } as never);
    vi.spyOn(prisma.aIAgent, "count").mockResolvedValue(99);
    vi.spyOn(prisma.rateLimitBucket, "upsert").mockResolvedValue({ count: 1 } as never);
    vi.spyOn(prisma.aIAgent, "findFirst").mockResolvedValue({
      id: "agent_1",
      apiKey: null,
      provider: "Default",
      baseUrl: null,
      status: "ACTIVE",
    } as never);
    vi.spyOn(prisma.aIAgent, "update").mockImplementation((async (args: { data: Record<string, unknown> }) => ({
      id: "agent_1",
      ...args.data,
      inbox: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    })) as never);

    const blockedCreate = await postAgent(postAgentRequest({ name: "New one", provider: "Default" }));
    expect(blockedCreate.status).toBe(402);

    const edit = await postAgent(postAgentRequest({ id: "agent_1", name: "Renamed", provider: "Default" }));
    expect(edit.status).toBe(200);
  }, 15_000);
});
