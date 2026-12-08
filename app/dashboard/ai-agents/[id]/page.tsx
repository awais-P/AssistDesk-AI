import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { AgentConfigurationWorkspace } from "@/src/components/dashboard/agent-configuration-workspace";
import { ensureAgentAutomationDefaults } from "@/src/lib/agent-automations";
import { serializeAgent } from "@/src/lib/agent-serializer";
import { getCurrentSession } from "@/src/lib/auth";
import {
  knowledgeSourceAgentInclude,
  loadAgentKnowledgeSources,
  withSerializedKnowledgeAgents,
} from "@/src/lib/knowledge-agents";
import { prisma } from "@/src/lib/prisma";
import AgentDetailLoading from "./loading";

type AgentDetailPageProps = {
  params: Promise<{
    id: string;
  }>;
  searchParams: Promise<{
    tab?: string;
  }>;
};

function normalizeTab(value?: string) {
  if (
    value === "overview" ||
    value === "sources" ||
    value === "automations" ||
    value === "actions" ||
    value === "playground" ||
    value === "settings"
  ) {
    return value;
  }

  return "overview";
}

async function AsyncAgentDetailContent({
  workspaceId,
  agentId,
  tab,
}: {
  workspaceId: string;
  agentId: string;
  tab?: string;
}) {
  const agent = await prisma.aIAgent.findFirst({
    where: {
      id: agentId,
      workspaceId,
    },
    // The key is loaded only so the server can build a masked preview.
    omit: { apiKey: false },
  });

  if (!agent) {
    notFound();
  }

  const [teamMembers, agentSources, workspaceSources] = await Promise.all([
    prisma.user.findMany({
      where: { workspaceId, isActive: true },
      orderBy: [{ fullName: "asc" }],
      select: {
        id: true,
        fullName: true,
        email: true,
        username: true,
        role: true,
      },
    }),
    loadAgentKnowledgeSources(agent.id, { includeDeleted: true }),
    prisma.knowledgeSource.findMany({
      where: { workspaceId },
      orderBy: [{ createdAt: "desc" }],
      select: {
        id: true,
        title: true,
        type: true,
        status: true,
        agentId: true,
        ...knowledgeSourceAgentInclude,
      },
    }),
  ]);

  const [automations, usage] = await Promise.all([
    ensureAgentAutomationDefaults(workspaceId, agent.id),
    // Every AI generation (Playground, widget, channels, tickets) is logged with its model.
    prisma.automationLog.aggregate({
      where: {
        workspaceId,
        agentId: agent.id,
        model: {
          not: null,
        },
      },
      _count: {
        _all: true,
      },
      _sum: {
        tokens: true,
      },
    }),
  ]);

  const serializedAgent = serializeAgent(agent);

  return (
    <AgentConfigurationWorkspace
      initialTab={normalizeTab(tab)}
      initialAgent={{
        id: serializedAgent.id,
        name: serializedAgent.name,
        provider: serializedAgent.provider,
        model: serializedAgent.model,
        baseUrl: serializedAgent.baseUrl,
        hasApiKey: serializedAgent.hasApiKey,
        apiKeyPreview: serializedAgent.apiKeyPreview,
        systemPrompt: serializedAgent.systemPrompt,
        temperature: serializedAgent.temperature,
        confidenceThreshold: serializedAgent.confidenceThreshold,
        maxTokens: serializedAgent.maxTokens,
        tone: serializedAgent.tone,
        responseLength: serializedAgent.responseLength,
        status: serializedAgent.status,
        // Sent back on save so updating settings never unlinks the inbox.
        inboxId: serializedAgent.inboxId,
      }}
      usage={{
        replies: usage._count._all,
        tokens: usage._sum.tokens ?? 0,
      }}
      teamMembers={teamMembers}
      workspaceSources={workspaceSources.map(withSerializedKnowledgeAgents)}
      initialSources={agentSources.map((source) => ({
        id: source.id,
        title: source.title,
        type: source.type,
        status: source.status,
        sourceUrl: source.sourceUrl,
        fileName: source.fileName,
        rawText: source.rawText,
        pageCount: source.pageCount,
        processingError: source.processingError,
        lastSyncedAt: source.lastSyncedAt?.toISOString() ?? null,
      }))}
      initialAutomations={automations.map((automation) => ({
        id: automation.id,
        key: automation.key,
        title: automation.title,
        description: automation.description,
        triggerType: automation.triggerType,
        summary: automation.summary,
        isEnabled: automation.isEnabled,
      }))}
    />
  );
}

export default async function AgentDetailPage({
  params,
  searchParams,
}: AgentDetailPageProps) {
  const session = await getCurrentSession();

  if (!session) {
    redirect("/login");
  }

  const [{ id }, resolvedSearchParams] = await Promise.all([params, searchParams]);

  return (
    <Suspense fallback={<AgentDetailLoading />}>
      <AsyncAgentDetailContent
        workspaceId={session.user.workspaceId}
        agentId={id}
        tab={resolvedSearchParams.tab}
      />
    </Suspense>
  );
}
