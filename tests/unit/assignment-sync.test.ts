import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  findActiveSessionEscalationAssignee,
  syncAssignmentFromEscalation,
  syncAssignmentFromLead,
  syncAssignmentFromTicket,
} from "@/src/lib/assignment-sync";
import { assignEscalation } from "@/src/lib/escalation";
import { listEscalations, viewFilter } from "@/src/lib/escalation-queries";
import { prisma } from "@/src/lib/prisma";
import { processIncomingTicket } from "@/src/lib/ticket-workflow";

describe("UT-83 Synced assignment system & automatic ticket assignment", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("UT-83.01 syncAssignmentFromTicket accepts open escalations, backfills session leads, and reverts on unassign", async () => {
    vi.spyOn(prisma.escalation, "findMany").mockResolvedValue([
      {
        id: "esc_1",
        sessionId: "sess_1",
        acceptedAt: null,
      },
    ] as never);
    const escUpdateSpy = vi
      .spyOn(prisma.escalation, "update")
      .mockResolvedValue({ id: "esc_1" } as never);
    const leadUpdateManySpy = vi
      .spyOn(prisma.lead, "updateMany")
      .mockResolvedValue({ count: 1 } as never);

    await syncAssignmentFromTicket({
      workspaceId: "ws_1",
      ticketId: "tkt_1",
      assigneeId: "usr_agent",
      acceptOnAssign: true,
    });

    expect(escUpdateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "esc_1" },
        data: expect.objectContaining({
          assigneeId: "usr_agent",
          status: "ACCEPTED",
        }),
      }),
    );
    expect(leadUpdateManySpy).toHaveBeenCalledWith({
      where: { workspaceId: "ws_1", sessionId: "sess_1", ownerId: null },
      data: { ownerId: "usr_agent" },
    });

    const escUpdateManySpy = vi
      .spyOn(prisma.escalation, "updateMany")
      .mockResolvedValue({ count: 1 } as never);

    await syncAssignmentFromTicket({
      workspaceId: "ws_1",
      ticketId: "tkt_1",
      assigneeId: null,
    });

    expect(escUpdateManySpy).toHaveBeenCalledWith({
      where: { id: { in: ["esc_1"] } },
      data: {
        assigneeId: null,
        assigneeIds: [],
        status: "PENDING",
        acceptedAt: null,
      },
    });
  });

  it("UT-83.02 syncAssignmentFromEscalation syncs direct ticket, unassigned session leads, and session-created tickets", async () => {
    const ticketUpdateManySpy = vi
      .spyOn(prisma.ticket, "updateMany")
      .mockResolvedValue({ count: 1 } as never);
    const leadUpdateManySpy = vi
      .spyOn(prisma.lead, "updateMany")
      .mockResolvedValue({ count: 1 } as never);
    vi.spyOn(prisma.sessionEvent, "findMany").mockResolvedValue([
      { metadata: { ticketId: "tkt_sales_1" } },
    ] as never);

    await syncAssignmentFromEscalation({
      workspaceId: "ws_1",
      ticketId: "tkt_direct",
      sessionId: "sess_chat_1",
      assigneeId: "usr_sara",
    });

    expect(ticketUpdateManySpy).toHaveBeenNthCalledWith(1, {
      where: { id: "tkt_direct", workspaceId: "ws_1" },
      data: { assigneeId: "usr_sara" },
    });
    expect(leadUpdateManySpy).toHaveBeenCalledWith({
      where: { workspaceId: "ws_1", sessionId: "sess_chat_1", ownerId: null },
      data: { ownerId: "usr_sara" },
    });
    expect(ticketUpdateManySpy).toHaveBeenNthCalledWith(2, {
      where: {
        id: { in: ["tkt_sales_1"] },
        workspaceId: "ws_1",
        assigneeId: null,
        status: { in: ["OPEN", "IN_PROGRESS"] },
      },
      data: { assigneeId: "usr_sara" },
    });
  });

  it("UT-83.03 syncAssignmentFromLead backfills unassigned session escalations and tickets without overwriting existing owners", async () => {
    const escUpdateManySpy = vi
      .spyOn(prisma.escalation, "updateMany")
      .mockResolvedValue({ count: 1 } as never);
    vi.spyOn(prisma.sessionEvent, "findMany").mockResolvedValue([
      { metadata: { ticketId: "tkt_sales_2" } },
    ] as never);
    const ticketUpdateManySpy = vi
      .spyOn(prisma.ticket, "updateMany")
      .mockResolvedValue({ count: 1 } as never);

    await syncAssignmentFromLead({
      workspaceId: "ws_1",
      sessionId: "sess_2",
      ownerId: "usr_owner",
    });

    expect(escUpdateManySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workspaceId: "ws_1",
          sessionId: "sess_2",
          status: { in: ["PENDING", "ACCEPTED"] },
          assigneeId: null,
        },
        data: expect.objectContaining({
          assigneeId: "usr_owner",
          status: "ACCEPTED",
        }),
      }),
    );
    expect(ticketUpdateManySpy).toHaveBeenCalledWith({
      where: {
        id: { in: ["tkt_sales_2"] },
        workspaceId: "ws_1",
        assigneeId: null,
        status: { in: ["OPEN", "IN_PROGRESS"] },
      },
      data: { assigneeId: "usr_owner" },
    });
  });

  it("UT-83.04 findActiveSessionEscalationAssignee returns the current open escalation assignee", async () => {
    vi.spyOn(prisma.escalation, "findFirst").mockResolvedValue({
      assigneeId: "usr_live",
    } as never);

    expect(
      await findActiveSessionEscalationAssignee({
        workspaceId: "ws_1",
        sessionId: "sess_live",
      }),
    ).toBe("usr_live");

    expect(
      await findActiveSessionEscalationAssignee({
        workspaceId: "ws_1",
        sessionId: null,
      }),
    ).toBeNull();
  });

  it("UT-83.05 processIncomingTicket assigns ticket via case-insensitive assign-to rule and skips AI reply when skipAiReply=true", async () => {
    vi.spyOn(prisma.ticket, "findUnique").mockResolvedValue({
      id: "tkt_auto_1",
      workspaceId: "ws_1",
      inboxId: "inb_1",
      ticketNumber: 458199,
      subject: "Order help",
      previewText: "Need delivery update",
      requesterName: "Ali",
      requesterEmail: "ali@example.com",
      source: "WEB",
      status: "OPEN",
      priority: "MEDIUM",
      assigneeId: null,
      inbox: null,
      assignee: null,
      ticketTags: [],
    } as never);
    vi.spyOn(prisma.ticketMessage, "findFirst").mockResolvedValue({
      content: "Order details",
    } as never);
    vi.spyOn(prisma.aIAgent, "findFirst").mockResolvedValue({
      id: "agent_preferred",
      workspaceId: "ws_1",
      inboxId: "inb_1",
      name: "Sales Bot",
      provider: "Default",
      model: "groq/llama-3.3-70b-versatile",
      apiKey: null,
      systemPrompt: "Helpful",
      temperature: 0.4,
      confidenceThreshold: 0.65,
      maxTokens: 500,
      tone: "PROFESSIONAL",
      responseLength: "BALANCED",
      status: "ACTIVE",
      knowledgeSources: [],
    } as never);
    vi.spyOn(prisma.workspaceSetting, "findUnique").mockResolvedValue({
      escalationEnabled: false,
    } as never);
    vi.spyOn(prisma, "$transaction").mockResolvedValue([] as never);
    vi.spyOn(prisma.agentAutomation, "findMany").mockResolvedValue([
      {
        id: "auto_assign",
        key: "assign-to",
        isEnabled: true,
        summary: "Sara@Company.com",
      },
      {
        id: "auto_ai",
        key: "ai-response",
        isEnabled: true,
        summary: "First reply",
      },
    ] as never);
    const userFindSpy = vi
      .spyOn(prisma.user, "findFirst")
      .mockResolvedValue({ id: "usr_sara" } as never);
    const ticketUpdateSpy = vi
      .spyOn(prisma.ticket, "update")
      .mockResolvedValue({ id: "tkt_auto_1" } as never);
    vi.spyOn(prisma.escalation, "findMany").mockResolvedValue([] as never);
    const logSpy = vi
      .spyOn(prisma.automationLog, "create")
      .mockResolvedValue({ id: "log_1" } as never);

    const res = await processIncomingTicket("tkt_auto_1", {
      skipAiReply: true,
      preferredAgentId: "agent_preferred",
    });

    expect(res).toEqual({ processed: true, agentId: "agent_preferred" });
    expect(userFindSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: expect.arrayContaining([
            { email: { equals: "Sara@Company.com", mode: "insensitive" } },
          ]),
        }),
      }),
    );
    expect(ticketUpdateSpy).toHaveBeenCalledWith({
      where: { id: "tkt_auto_1" },
      data: expect.objectContaining({ assigneeId: "usr_sara" }),
    });
    expect(
      logSpy.mock.calls.some(
        (call) => (call[0] as { data: { action: string } }).data.action === "AI_RESPONSE",
      ),
    ).toBe(false);
  });

  it("UT-83.06 supports assigning multiple team members to an escalation and querying Mine/serialized assignees", async () => {
    expect(viewFilter("mine", "usr_2")).toEqual({
      status: { in: ["PENDING", "ACCEPTED"] },
      OR: [{ assigneeId: "usr_2" }, { assigneeIds: { has: "usr_2" } }],
    });

    vi.spyOn(prisma.user, "findMany").mockResolvedValue([
      { id: "usr_1", fullName: "Sara Malik" },
      { id: "usr_2", fullName: "Bilal Ahmed" },
    ] as never);

    const txMock = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: "esc_multi" }]),
      escalation: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          id: "esc_multi",
          workspaceId: "ws_1",
          status: "PENDING",
          assigneeId: null,
          assigneeIds: [],
          acceptedAt: null,
          ticketId: "tkt_multi",
          sessionId: "sess_multi",
          assignee: null,
        }),
        update: vi.fn().mockResolvedValue({
          id: "esc_multi",
          workspaceId: "ws_1",
          status: "ACCEPTED",
          assigneeId: "usr_1",
          assigneeIds: ["usr_1", "usr_2"],
          ticketId: "tkt_multi",
          sessionId: "sess_multi",
          contactId: "ct_1",
          reason: "Need billing + tech review",
          assignee: { id: "usr_1", fullName: "Sara Malik" },
        }),
      },
      ticket: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      lead: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      sessionEvent: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    };

    vi.spyOn(prisma, "$transaction").mockImplementation(async (callback: unknown) =>
      (callback as (tx: typeof txMock) => Promise<unknown>)(txMock),
    );
    vi.spyOn(prisma.sessionEvent, "create").mockResolvedValue({ id: "se_1" } as never);
    vi.spyOn(prisma.notification, "create").mockResolvedValue({ id: "n_1" } as never);

    const assigned = await assignEscalation({
      workspaceId: "ws_1",
      escalationId: "esc_multi",
      assigneeIds: ["usr_1", "usr_2"],
      actor: { id: "usr_mgr", fullName: "Manager" },
    });

    expect(txMock.escalation.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "ACCEPTED",
          assigneeId: "usr_1",
          assigneeIds: ["usr_1", "usr_2"],
        }),
      }),
    );
    expect(txMock.ticket.updateMany).toHaveBeenCalledWith({
      where: { id: "tkt_multi", workspaceId: "ws_1" },
      data: { assigneeId: "usr_1" },
    });
    expect(assigned.assigneeIds).toEqual(["usr_1", "usr_2"]);

    vi.spyOn(prisma.escalation, "findMany").mockResolvedValue([
      {
        id: "esc_multi",
        status: "ACCEPTED",
        trigger: "KEYWORD",
        reason: "Need billing + tech review",
        priority: "HIGH",
        channel: "WEB_WIDGET",
        sentimentScore: null,
        summary: null,
        summaryGeneratedAt: null,
        assigneeId: "usr_1",
        assigneeIds: ["usr_1", "usr_2"],
        acceptedAt: new Date(),
        resolvedAt: null,
        resolvedBy: null,
        resolution: null,
        resolutionNote: null,
        slaDueAt: null,
        slaBreachedAt: null,
        createdAt: new Date(),
        sessionId: "sess_multi",
        ticketId: "tkt_multi",
        session: null,
        ticket: null,
        contact: null,
        assignee: { id: "usr_1", fullName: "Sara Malik" },
      },
    ] as never);

    const items = await listEscalations({
      workspaceId: "ws_1",
      userId: "usr_2",
      view: "mine",
    });

    expect(items).toHaveLength(1);
    expect(items[0]?.assignees).toEqual([
      { id: "usr_1", fullName: "Sara Malik" },
      { id: "usr_2", fullName: "Bilal Ahmed" },
    ]);
  });
});
