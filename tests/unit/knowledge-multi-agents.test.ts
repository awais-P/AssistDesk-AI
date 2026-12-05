import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashSessionToken } from "@/src/lib/auth";
import {
  loadAgentKnowledgeSources,
  parseFormDataAgentIds,
  parseJsonAgentIds,
  withSerializedKnowledgeAgents,
} from "@/src/lib/knowledge-agents";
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

vi.mock("@/src/lib/knowledge-indexing", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/src/lib/knowledge-indexing")>();
  return {
    ...actual,
    queueKnowledgeSourceProcessing: vi.fn(() => true),
  };
});

async function mockManagerSession() {
  const auth = await import("@/src/lib/auth");
  cookieStore.set(auth.AUTH_COOKIE_NAME, "kb-multi-agent-tok");
  vi.spyOn(prisma.session, "findUnique").mockResolvedValue({
    id: "sess_kb_1",
    token: hashSessionToken("kb-multi-agent-tok"),
    userId: "usr_mgr_1",
    expiresAt: new Date(Date.now() + 60_000),
    user: {
      id: "usr_mgr_1",
      workspaceId: "ws_1",
      fullName: "Manager User",
      email: "manager@example.com",
      role: "MANAGER",
      isActive: true,
      isEmailVerified: true,
      emailVerified: new Date(),
      customRole: null,
    },
  } as never);
}

describe("UT-84 Knowledge source multi-agent attachment", () => {
  beforeEach(() => {
    cookieStore.clear();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("UT-84.01 parses agentIds from JSON arrays, FormData entries, and legacy single agentId", () => {
    expect(parseJsonAgentIds(["ag_1", "ag_2", "ag_1"])).toEqual({
      provided: true,
      agentIds: ["ag_1", "ag_2"],
    });
    expect(() => parseJsonAgentIds(["ag_1", 123])).toThrow(/list of agent ids/i);

    const formJson = new FormData();
    formJson.set("agentIds", JSON.stringify(["ag_1", "ag_2"]));
    expect(parseFormDataAgentIds(formJson)).toEqual({
      provided: true,
      agentIds: ["ag_1", "ag_2"],
    });

    const formMulti = new FormData();
    formMulti.append("agentIds", "ag_1");
    formMulti.append("agentIds", "ag_3");
    expect(parseFormDataAgentIds(formMulti)).toEqual({
      provided: true,
      agentIds: ["ag_1", "ag_3"],
    });

    const formLegacy = new FormData();
    formLegacy.set("agentId", "ag_solo");
    expect(parseFormDataAgentIds(formLegacy)).toEqual({
      provided: true,
      agentIds: ["ag_solo"],
    });
  });

  it("UT-84.02 serializes deduped multi-agent list while keeping legacy fields populated", () => {
    const serialized = withSerializedKnowledgeAgents({
      id: "src_1",
      title: "Refund policy",
      agentId: "ag_1",
      agent: { id: "ag_1", name: "Support Bot" },
      agentLinks: [
        { agent: { id: "ag_1", name: "Support Bot" } },
        { agent: { id: "ag_2", name: "Sales Bot" } },
      ],
    });

    expect(serialized.agents).toEqual([
      { id: "ag_1", name: "Support Bot" },
      { id: "ag_2", name: "Sales Bot" },
    ]);
    expect(serialized.agentIds).toEqual(["ag_1", "ag_2"]);
    expect(serialized.agent).toEqual({ id: "ag_1", name: "Support Bot" });
    expect("agentLinks" in serialized).toBe(false);
  });

  it("UT-84.03 POST /api/knowledge-sources creates a source with multiple agents and rejects invalid agent ids", async () => {
    await mockManagerSession();
    vi.spyOn(prisma.workspace, "findUnique").mockResolvedValue(null);
    vi.spyOn(prisma.subscription, "findUnique").mockResolvedValue(null);
    vi.spyOn(prisma.aIAgent, "findMany").mockImplementation((async (args: {
      where: { id: { in: string[] } };
    }) => {
      const requested = args.where.id.in;
      return requested
        .filter((id) => id === "ag_1" || id === "ag_2")
        .map((id) => ({ id }));
    }) as never);

    const createSpy = vi.spyOn(prisma.knowledgeSource, "create").mockResolvedValue({
      id: "src_new",
      title: "Shipping Policy",
      type: "TEXT",
      status: "PENDING",
      sourceUrl: null,
      fileName: null,
      mimeType: null,
      storagePath: null,
      storageUrl: null,
      fileSize: null,
      rawText: "Ships in 2 business days.",
      crawlMode: "SINGLE",
      maxPages: 1,
      pageCount: 0,
      chunkCount: 0,
      embeddingModel: null,
      vectorStore: null,
      vectorIndexedAt: null,
      processingError: null,
      createdAt: new Date("2026-12-05T10:00:00Z"),
      updatedAt: new Date("2026-12-05T10:00:00Z"),
      lastSyncedAt: null,
      agentId: "ag_1",
      agent: { id: "ag_1", name: "Support Bot" },
      agentLinks: [
        { agent: { id: "ag_1", name: "Support Bot" } },
        { agent: { id: "ag_2", name: "Billing Bot" } },
      ],
    } as never);

    const { POST } = await import("@/app/api/knowledge-sources/route");

    const badRes = await POST(
      new Request("http://localhost:3000/api/knowledge-sources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Shipping Policy",
          type: "TEXT",
          rawText: "Ships in 2 business days.",
          agentIds: ["ag_1", "ag_other_ws"],
        }),
      }),
    );
    expect(badRes.status).toBe(400);

    const okRes = await POST(
      new Request("http://localhost:3000/api/knowledge-sources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Shipping Policy",
          type: "TEXT",
          rawText: "Ships in 2 business days.",
          agentIds: ["ag_1", "ag_2"],
        }),
      }),
    );
    const body = await okRes.json();

    expect(okRes.status).toBe(200);
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          agentId: "ag_1",
          agentLinks: {
            create: [{ agentId: "ag_1" }, { agentId: "ag_2" }],
          },
        }),
      }),
    );
    expect(body.knowledgeSource.agentIds).toEqual(["ag_1", "ag_2"]);
    expect(body.knowledgeSource.agents).toEqual([
      { id: "ag_1", name: "Support Bot" },
      { id: "ag_2", name: "Billing Bot" },
    ]);
  });

  it("UT-84.04 PATCH /api/knowledge-sources/[id] supports multi-agent replace, attachAgentId, and detachAgentId", async () => {
    await mockManagerSession();
    const state = {
      id: "src_1",
      workspaceId: "ws_1",
      title: "Return Guide",
      type: "TEXT" as const,
      status: "SYNCED" as const,
      sourceUrl: null,
      fileName: null,
      mimeType: null,
      storagePath: null,
      storageUrl: null,
      fileSize: null,
      rawText: "30-day returns.",
      crawlMode: "SINGLE",
      maxPages: 1,
      pageCount: 1,
      chunkCount: 1,
      embeddingModel: "lexical-hash-v2",
      vectorStore: "postgres",
      vectorIndexedAt: null,
      processingError: null,
      createdAt: new Date("2026-12-05T10:00:00Z"),
      updatedAt: new Date("2026-12-05T10:00:00Z"),
      lastSyncedAt: null,
      agentId: "ag_1" as string | null,
      linkedIds: ["ag_1"],
    };
    const agentNames: Record<string, string> = {
      ag_1: "Support Bot",
      ag_2: "Sales Bot",
    };

    vi.spyOn(prisma.aIAgent, "findMany").mockImplementation((async (args: {
      where: { id: { in: string[] } };
    }) => args.where.id.in.filter((id) => id in agentNames).map((id) => ({ id }))) as never);

    vi.spyOn(prisma.knowledgeSource, "findFirst").mockImplementation((async () => ({
      ...state,
      agent: state.agentId ? { id: state.agentId, name: agentNames[state.agentId] } : null,
      agentLinks: state.linkedIds.map((agentId) => ({
        agentId,
        agent: { id: agentId, name: agentNames[agentId] },
      })),
    })) as never);

    vi.spyOn(prisma.knowledgeSource, "update").mockImplementation((async (args: {
      data: { agentId?: string | null };
    }) => {
      if (args.data.agentId !== undefined) {
        state.agentId = args.data.agentId;
      }
      return { id: state.id };
    }) as never);

    vi.spyOn(prisma.knowledgeSourceAgent, "deleteMany").mockImplementation((async (args: {
      where?: { agentId?: { notIn?: string[] } };
    }) => {
      const keep = args?.where?.agentId?.notIn;
      state.linkedIds = keep ? state.linkedIds.filter((id) => keep.includes(id)) : [];
      return { count: 1 };
    }) as never);

    vi.spyOn(prisma.knowledgeSourceAgent, "createMany").mockImplementation((async (args: {
      data: Array<{ agentId: string }>;
    }) => {
      for (const item of args.data) {
        if (!state.linkedIds.includes(item.agentId)) {
          state.linkedIds.push(item.agentId);
        }
      }
      return { count: args.data.length };
    }) as never);

    vi.spyOn(prisma, "$transaction").mockImplementation((async (ops: unknown[]) =>
      Promise.all(ops as Array<Promise<unknown>>)) as never);

    const { PATCH } = await import("@/app/api/knowledge-sources/[id]/route");
    const callPatch = (payload: unknown) =>
      PATCH(
        new Request("http://localhost:3000/api/knowledge-sources/src_1", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }),
        { params: Promise.resolve({ id: "src_1" }) },
      );

    // Attach second agent while preserving ag_1.
    const attachRes = await callPatch({ attachAgentId: "ag_2" });
    const attachBody = await attachRes.json();
    expect(attachRes.status).toBe(200);
    expect(attachBody.knowledgeSource.agentIds).toEqual(["ag_1", "ag_2"]);

    // Detach first agent; ag_2 remains attached and becomes primary legacy agentId.
    const detachRes = await callPatch({ detachAgentId: "ag_1" });
    const detachBody = await detachRes.json();
    expect(detachRes.status).toBe(200);
    expect(detachBody.knowledgeSource.agentIds).toEqual(["ag_2"]);
    expect(detachBody.knowledgeSource.agentId).toBe("ag_2");

    // Replace with multiple agents at once.
    const replaceRes = await callPatch({ agentIds: ["ag_1", "ag_2"] });
    const replaceBody = await replaceRes.json();
    expect(replaceRes.status).toBe(200);
    expect([...replaceBody.knowledgeSource.agentIds].sort()).toEqual(["ag_1", "ag_2"]);
  });

  it("UT-84.05 loadAgentKnowledgeSources queries both legacy agentId and KnowledgeSourceAgent links", async () => {
    const findManySpy = vi.spyOn(prisma.knowledgeSource, "findMany").mockResolvedValue([] as never);
    await loadAgentKnowledgeSources("ag_2");

    expect(findManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [{ agentId: "ag_2" }, { agentLinks: { some: { agentId: "ag_2" } } }],
          status: { not: "DELETED" },
        },
      }),
    );
  });
});
