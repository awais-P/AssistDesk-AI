import { afterEach, describe, expect, it, vi } from "vitest";

const searched: Array<{ query: string; sourceIds: string[] }> = [];

vi.mock("@/src/lib/knowledge-runtime", async (original) => ({
  ...(await original<typeof import("@/src/lib/knowledge-runtime")>()),
  retrieveKnowledgeMatches: async (query: string, sources: Array<{ id: string }>) => {
    searched.push({ query, sourceIds: sources.map((source) => source.id) });
    return [{ sourceId: "src_shared", title: "Shared guide", excerpt: "Night visits cost Rs. 4,000.", score: 0.8 }];
  },
}));

const { prisma } = await import("@/src/lib/prisma");
const { BUILT_IN_BY_KEY } = await import("@/src/lib/tools/builtin-tools");
type ToolContext = import("@/src/lib/tools/builtin-tools").ToolContext;

const ctx = {
  workspaceId: "ws_1",
  agentId: "agent_1",
  runId: null,
  step: 1,
  sessionId: null,
  ticketId: null,
  contactId: null,
  channel: "WEB_WIDGET",
  verifiedIdentity: false,
  customer: { name: null, email: null, phone: null },
} as unknown as ToolContext;

describe("UT-97 search_knowledge_base tool finds shared sources", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    searched.length = 0;
  });

  it("UT-97.01 searches the agent's own sources and sources shared with it, in its workspace only", async () => {
    const findMany = vi.spyOn(prisma.knowledgeSource, "findMany").mockResolvedValue([
      { id: "src_own", title: "Own", type: "TEXT", status: "SYNCED", sourceUrl: null, rawText: "x" },
      { id: "src_shared", title: "Shared guide", type: "TEXT", status: "SYNCED", sourceUrl: null, rawText: "y" },
    ] as never);
    const tool = BUILT_IN_BY_KEY.get("search_knowledge_base");

    const result = (await tool!.execute({ query: "night visit price" }, ctx)) as { results: Array<{ source: string }> };

    const where = (findMany.mock.calls[0][0] as { where: Record<string, unknown> }).where;
    expect(where).toMatchObject({
      workspaceId: "ws_1",
      status: { not: "DELETED" },
      OR: [{ agentId: "agent_1" }, { agentLinks: { some: { agentId: "agent_1" } } }],
    });
    expect(searched).toEqual([{ query: "night visit price", sourceIds: ["src_own", "src_shared"] }]);
    expect(result.results[0]).toMatchObject({ source: "Shared guide" });
  });

  it("UT-97.02 without an agent it searches nothing", async () => {
    const findMany = vi.spyOn(prisma.knowledgeSource, "findMany");
    const tool = BUILT_IN_BY_KEY.get("search_knowledge_base");

    expect(await tool!.execute({ query: "anything" }, { ...ctx, agentId: null })).toEqual({ results: [] });
    expect(findMany).not.toHaveBeenCalled();
  });
});
