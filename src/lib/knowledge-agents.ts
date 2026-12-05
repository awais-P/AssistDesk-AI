import type { KnowledgeSourceType, SyncStatus } from "@/app/generated/prisma/client";
import { prisma } from "./prisma";

export type KnowledgeAgentSummary = {
  id: string;
  name: string;
};

export const knowledgeSourceAgentInclude = {
  agent: {
    select: {
      id: true,
      name: true,
    },
  },
  agentLinks: {
    orderBy: { createdAt: "asc" as const },
    select: {
      agent: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  },
} as const;

export function agentKnowledgeSourceWhere(agentId: string) {
  return {
    OR: [{ agentId }, { agentLinks: { some: { agentId } } }],
  };
}

export function mergeAgentKnowledgeSources<
  T extends { id: string },
>(
  directSources: T[],
  linkedSources?: Array<{ source: T | null }>,
): T[] {
  const byId = new Map<string, T>();

  for (const source of directSources) {
    byId.set(source.id, source);
  }

  for (const link of linkedSources ?? []) {
    if (link.source && !byId.has(link.source.id)) {
      byId.set(link.source.id, link.source);
    }
  }

  return Array.from(byId.values());
}

export async function loadAgentKnowledgeSources(
  agentId: string,
  options?: { includeDeleted?: boolean },
) {
  return prisma.knowledgeSource.findMany({
    where: {
      ...agentKnowledgeSourceWhere(agentId),
      ...(options?.includeDeleted ? {} : { status: { not: "DELETED" } }),
    },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      title: true,
      type: true,
      status: true,
      sourceUrl: true,
      fileName: true,
      rawText: true,
      pageCount: true,
      processingError: true,
      lastSyncedAt: true,
    },
  }) as Promise<
    Array<{
      id: string;
      title: string;
      type: KnowledgeSourceType;
      status: SyncStatus;
      sourceUrl: string | null;
      fileName: string | null;
      rawText: string | null;
      pageCount: number;
      processingError: string | null;
      lastSyncedAt: Date | null;
    }>
  >;
}

type SourceWithAgents = {
  agentId?: string | null;
  agent?: KnowledgeAgentSummary | null;
  agentLinks?: Array<{ agent: KnowledgeAgentSummary }>;
};

/**
 * Merges legacy single `agent` and join-table `agentLinks` into a deduped ordered list,
 * keeping legacy `agent` / `agentId` populated for backwards compatibility.
 */
export function extractKnowledgeSourceAgents(source: SourceWithAgents): KnowledgeAgentSummary[] {
  const byId = new Map<string, KnowledgeAgentSummary>();

  for (const link of source.agentLinks ?? []) {
    if (link.agent) {
      byId.set(link.agent.id, link.agent);
    }
  }

  if (source.agent && !byId.has(source.agent.id)) {
    byId.set(source.agent.id, source.agent);
  }

  return Array.from(byId.values());
}

export function withSerializedKnowledgeAgents<T extends SourceWithAgents>(source: T) {
  const agents = extractKnowledgeSourceAgents(source);
  const { agentLinks: _agentLinks, ...rest } = source;
  void _agentLinks;

  return {
    ...rest,
    agentId: rest.agentId ?? agents[0]?.id ?? null,
    agent: rest.agent ?? agents[0] ?? null,
    agentIds: agents.map((item) => item.id),
    agents,
  };
}

export function parseFormDataAgentIds(formData: FormData): {
  provided: boolean;
  agentIds: string[];
} {
  if (formData.has("agentIds")) {
    const entries = formData.getAll("agentIds");

    if (entries.length === 1 && typeof entries[0] === "string") {
      const trimmed = entries[0].trim();

      if (!trimmed) {
        return { provided: true, agentIds: [] };
      }

      if (trimmed.startsWith("[")) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          throw new Error("agentIds must be a valid list of agent ids.");
        }
        return parseJsonAgentIds(parsed);
      }
    }

    const ids = entries
      .map((entry) => (typeof entry === "string" ? entry.trim() : ""))
      .filter(Boolean);

    return { provided: true, agentIds: [...new Set(ids)] };
  }

  if (formData.has("agentId")) {
    const raw = formData.get("agentId");
    const value = typeof raw === "string" ? raw.trim() : "";
    return { provided: true, agentIds: value ? [value] : [] };
  }

  return { provided: false, agentIds: [] };
}

export function parseJsonAgentIds(raw: unknown): {
  provided: boolean;
  agentIds: string[];
} {
  if (!Array.isArray(raw) || raw.some((item) => typeof item !== "string")) {
    throw new Error("agentIds must be a list of agent ids.");
  }

  const normalized = [...new Set(raw.map((item) => item.trim()).filter(Boolean))];
  return { provided: true, agentIds: normalized };
}

export async function validateWorkspaceAgents(workspaceId: string, agentIds: string[]) {
  if (agentIds.length === 0) {
    return;
  }

  const found = await prisma.aIAgent.findMany({
    where: {
      id: { in: agentIds },
      workspaceId,
    },
    select: { id: true },
  });

  if (found.length !== agentIds.length) {
    throw new Error(
      agentIds.length === 1
        ? "Selected AI agent does not exist in this workspace."
        : "One or more selected AI agents do not exist in this workspace.",
    );
  }
}

export async function syncKnowledgeSourceAgents(
  sourceId: string,
  agentIds: string[],
) {
  await prisma.$transaction([
    prisma.knowledgeSourceAgent.deleteMany({
      where: agentIds.length > 0 ? { sourceId, agentId: { notIn: agentIds } } : { sourceId },
    }),
    ...(agentIds.length > 0
      ? [
          prisma.knowledgeSourceAgent.createMany({
            data: agentIds.map((agentId) => ({ sourceId, agentId })),
            skipDuplicates: true,
          }),
        ]
      : []),
    prisma.knowledgeSource.update({
      where: { id: sourceId },
      data: { agentId: agentIds[0] ?? null },
      select: { id: true },
    }),
  ]);
}
