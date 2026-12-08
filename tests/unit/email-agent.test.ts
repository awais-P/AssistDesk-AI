import { afterEach, describe, expect, it, vi } from "vitest";

const calls: Array<{ fn: string; ticketId: string; agentId: unknown }> = [];

vi.mock("@/src/lib/ticket-workflow", async (original) => ({
  ...(await original<typeof import("@/src/lib/ticket-workflow")>()),
  processIncomingTicket: async (ticketId: string, options: { preferredAgentId?: string | null } = {}) => {
    calls.push({ fn: "incoming", ticketId, agentId: options.preferredAgentId });
    return { processed: true };
  },
  processTicketFollowUp: async (ticketId: string, preferredAgentId?: string | null) => {
    calls.push({ fn: "followUp", ticketId, agentId: preferredAgentId });
    return { processed: true };
  },
}));

const { runEmailAutomation } = await import("@/src/lib/email-ingestion");
const { prisma } = await import("@/src/lib/prisma");
const { findTicketAgent } = await import("@/src/lib/ticket-workflow");

describe("UT-94 email tickets are answered by the email connection's own AI agent", () => {
  afterEach(() => {
    calls.length = 0;
    vi.restoreAllMocks();
  });

  it("UT-94.01 a new email and a reply both pass the connection's agent to the AI workflow", async () => {
    await runEmailAutomation({ ticket: { id: "t_new", ticketNumber: 6 }, outcome: "created" }, "agent_homecare");
    await runEmailAutomation({ ticket: { id: "t_old", ticketNumber: 5 }, outcome: "threaded" }, "agent_homecare");
    await runEmailAutomation({ ticket: { id: "t_dup", ticketNumber: 5 }, outcome: "duplicate" }, "agent_homecare");

    expect(calls).toEqual([
      { fn: "incoming", ticketId: "t_new", agentId: "agent_homecare" },
      { fn: "followUp", ticketId: "t_old", agentId: "agent_homecare" },
    ]);
  });

  it("UT-94.02 the preferred agent wins over the inbox's agent; without one the inbox's agent is used", async () => {
    const findFirst = vi.spyOn(prisma.aIAgent, "findFirst").mockImplementation((async (args: { where: Record<string, unknown> }) =>
      args.where.id === "agent_homecare"
        ? { id: "agent_homecare", knowledgeSources: [], knowledgeSourceLinks: [] }
        : args.where.inboxId === "inbox_support"
          ? { id: "agent_store", knowledgeSources: [], knowledgeSourceLinks: [] }
          : null) as never);
    const ticket = { workspaceId: "ws_1", inboxId: "inbox_support" };

    expect((await findTicketAgent(ticket, "agent_homecare"))?.id).toBe("agent_homecare");
    expect((await findTicketAgent(ticket))?.id).toBe("agent_store");
    expect(findFirst).toHaveBeenCalled();
  });
});
