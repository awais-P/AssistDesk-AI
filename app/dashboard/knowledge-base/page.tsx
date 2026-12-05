import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/src/lib/auth";
import { getConfiguredEmbeddingModel } from "@/src/lib/embeddings";
import { knowledgeSourceAgentInclude, withSerializedKnowledgeAgents } from "@/src/lib/knowledge-agents";
import { recoverStaleKnowledgeJobs } from "@/src/lib/knowledge-indexing";
import { can } from "@/src/lib/permissions";
import { prisma } from "@/src/lib/prisma";
import { isPineconeConfigured } from "@/src/lib/vector-store";
import { KnowledgeBaseClient } from "@/src/components/dashboard/knowledge-base-client";
import KnowledgeBaseLoading from "./loading";

async function AsyncKnowledgeBaseContent({
  workspaceId,
  canManage,
}: {
  workspaceId: string;
  canManage: boolean;
}) {
  // Re-queue jobs interrupted by a server restart so the list heals itself.
  try {
    await recoverStaleKnowledgeJobs(workspaceId);
  } catch (error) {
    console.error("[knowledge-base] Unable to recover stale indexing jobs:", error);
  }

  const [sources, agents] = await Promise.all([
    prisma.knowledgeSource.findMany({
      where: {
        workspaceId,
      },
      select: {
        id: true,
        title: true,
        type: true,
        status: true,
        sourceUrl: true,
        fileName: true,
        mimeType: true,
        storagePath: true,
        fileSize: true,
        rawText: true,
        crawlMode: true,
        maxPages: true,
        pageCount: true,
        chunkCount: true,
        embeddingModel: true,
        vectorStore: true,
        vectorIndexedAt: true,
        processingError: true,
        createdAt: true,
        updatedAt: true,
        lastSyncedAt: true,
        agentId: true,
        ...knowledgeSourceAgentInclude,
      },
      orderBy: {
        createdAt: "desc",
      },
      take: 100,
    }),
    prisma.aIAgent.findMany({
      where: { workspaceId },
      orderBy: [{ name: "asc" }],
      select: { id: true, name: true, status: true },
    }),
  ]);

  return (
    <KnowledgeBaseClient
      initialSources={sources.map(withSerializedKnowledgeAgents)}
      workspaceAgents={agents}
      canManage={canManage}
      pineconeConfigured={isPineconeConfigured()}
      embeddingModel={getConfiguredEmbeddingModel()}
    />
  );
}

export default async function KnowledgeBasePage() {
  const session = await getCurrentSession();

  if (!session) {
    redirect("/login");
  }

  return (
    <Suspense fallback={<KnowledgeBaseLoading />}>
      <AsyncKnowledgeBaseContent
        workspaceId={session.user.workspaceId}
        canManage={can(session.user, "knowledge.manage")}
      />
    </Suspense>
  );
}
