import { requirePermission } from "@/src/lib/access";
import { auditUser } from "@/src/lib/audit";
import { NextResponse } from "next/server";
import { publicErrorMessage } from "@/src/lib/api-errors";
import { getCurrentSession } from "@/src/lib/auth";
import {
  knowledgeSourceAgentInclude,
  parseFormDataAgentIds,
  parseJsonAgentIds,
  syncKnowledgeSourceAgents,
  validateWorkspaceAgents,
  withSerializedKnowledgeAgents,
} from "@/src/lib/knowledge-agents";
import {
  deleteStoredKnowledgeFile,
  purgeKnowledgeSourceVectors,
  queueKnowledgeSourceProcessing,
  saveKnowledgeSourceFile,
} from "@/src/lib/knowledge-indexing";
import { prisma } from "@/src/lib/prisma";
import { clampMaxPages } from "@/src/lib/web-crawler";

type KnowledgeSourceRouteContext = {
  params: Promise<{
    id: string;
  }>;
};

function isMultipartRequest(request: Request) {
  return (
    request.headers.get("content-type")?.includes("multipart/form-data") ?? false
  );
}

function normalizeTextValue(value: FormDataEntryValue | string | null | undefined) {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

async function getWorkspaceSource(workspaceId: string, id: string) {
  const source = await prisma.knowledgeSource.findFirst({
    where: {
      id,
      workspaceId,
    },
    include: knowledgeSourceAgentInclude,
  });

  return source ? withSerializedKnowledgeAgents(source) : null;
}

export async function GET(
  _request: Request,
  context: KnowledgeSourceRouteContext,
) {
  const session = await getCurrentSession();

  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { id } = await context.params;
  const knowledgeSource = await getWorkspaceSource(session.user.workspaceId, id);

  if (!knowledgeSource) {
    return NextResponse.json(
      { error: "Knowledge source not found in this workspace." },
      { status: 404 },
    );
  }

  return NextResponse.json({ knowledgeSource });
}

export async function DELETE(
  request: Request,
  context: KnowledgeSourceRouteContext,
) {
  const session = await getCurrentSession();

  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }


  const forbidden = requirePermission(session.user, "knowledge.manage", request);


  if (forbidden) {

    return forbidden;

  }

  const { id } = await context.params;
  const knowledgeSource = await prisma.knowledgeSource.findFirst({
    where: {
      id,
      workspaceId: session.user.workspaceId,
    },
    select: {
      id: true,
      workspaceId: true,
      storagePath: true,
      storageUrl: true,
      chunkCount: true,
      vectorStore: true,
    },
  });

  if (!knowledgeSource) {
    return NextResponse.json(
      { error: "Knowledge source not found in this workspace." },
      { status: 404 },
    );
  }

  await purgeKnowledgeSourceVectors(knowledgeSource);
  await deleteStoredKnowledgeFile(knowledgeSource.storagePath, knowledgeSource.storageUrl);
  await prisma.knowledgeSource.delete({
    where: {
      id,
    },
  });

  await auditUser(session.user, {
    action: "knowledge.deleted",
    category: "ai",
    summary: `${session.user.fullName} deleted a knowledge source`,
    targetType: "knowledge_source",
    targetId: id,
    request,
  });

  return NextResponse.json({ success: true });
}

export async function PATCH(
  request: Request,
  context: KnowledgeSourceRouteContext,
) {
  const session = await getCurrentSession();

  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }


  const forbidden = requirePermission(session.user, "knowledge.manage", request);


  if (forbidden) {

    return forbidden;

  }

  const { id } = await context.params;
  const existing = await prisma.knowledgeSource.findFirst({
    where: {
      id,
      workspaceId: session.user.workspaceId,
    },
    select: {
      id: true,
      type: true,
      agentId: true,
      storagePath: true,
      storageUrl: true,
      fileName: true,
      mimeType: true,
      agentLinks: {
        select: {
          agentId: true,
        },
      },
    },
  });

  if (!existing) {
    return NextResponse.json(
      { error: "Knowledge source not found in this workspace." },
      { status: 404 },
    );
  }

  try {
    const data: Record<string, unknown> = {};
    let shouldQueue = false;
    let replacementFile: File | null = null;
    let nextAgentIds: string[] | null = null;
    const currentAgentIds = [
      ...new Set([
        ...existing.agentLinks.map((link) => link.agentId),
        ...(existing.agentId ? [existing.agentId] : []),
      ]),
    ];

    if (isMultipartRequest(request)) {
      const formData = await request.formData();
      const uploadedFile = formData.get("file");

      if (typeof formData.get("title") === "string") {
        data.title = normalizeTextValue(formData.get("title"));
      }

      if (typeof formData.get("sourceUrl") === "string") {
        data.sourceUrl = normalizeTextValue(formData.get("sourceUrl"));
      }

      if (typeof formData.get("rawText") === "string") {
        data.rawText = normalizeTextValue(formData.get("rawText"));
      }

      if (typeof formData.get("fileName") === "string") {
        data.fileName = normalizeTextValue(formData.get("fileName"));
      }

      if (typeof formData.get("mimeType") === "string") {
        data.mimeType = normalizeTextValue(formData.get("mimeType"));
      }

      const parsedAgents = parseFormDataAgentIds(formData);
      if (parsedAgents.provided) {
        nextAgentIds = parsedAgents.agentIds;
      }

      if (typeof formData.get("status") === "string") {
        data.status = normalizeTextValue(formData.get("status"));
      }

      if (typeof formData.get("crawlMode") === "string") {
        data.crawlMode = formData.get("crawlMode") === "CRAWL" ? "CRAWL" : "SINGLE";
      }

      if (typeof formData.get("maxPages") === "string") {
        data.maxPages = Number(formData.get("maxPages"));
      }

      replacementFile = uploadedFile instanceof File ? uploadedFile : null;
    } else {
      const rawBody = (await request.json().catch(() => null)) as unknown;

      if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
        return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
      }

      const body = rawBody as Record<string, unknown>;

      if (typeof body.title === "string") data.title = body.title.trim();
      if (typeof body.sourceUrl === "string") data.sourceUrl = body.sourceUrl.trim() || null;
      if (typeof body.rawText === "string") data.rawText = body.rawText.trim() || null;
      if (typeof body.fileName === "string") data.fileName = body.fileName.trim() || null;
      if (typeof body.mimeType === "string") data.mimeType = body.mimeType.trim() || null;

      if (body.agentIds !== undefined) {
        nextAgentIds = parseJsonAgentIds(body.agentIds).agentIds;
      } else if (body.agentId !== undefined) {
        if (body.agentId !== null && typeof body.agentId !== "string") {
          return NextResponse.json({ error: "agentId must be an agent id or null." }, { status: 400 });
        }
        const trimmed = typeof body.agentId === "string" ? body.agentId.trim() : "";
        nextAgentIds = trimmed ? [trimmed] : [];
      } else if (typeof body.attachAgentId === "string" && body.attachAgentId.trim()) {
        nextAgentIds = [...new Set([...currentAgentIds, body.attachAgentId.trim()])];
      } else if (typeof body.detachAgentId === "string" && body.detachAgentId.trim()) {
        nextAgentIds = currentAgentIds.filter((item) => item !== body.detachAgentId);
      }

      if (typeof body.status === "string") data.status = body.status.trim();
      if (typeof body.crawlMode === "string") {
        data.crawlMode = body.crawlMode === "CRAWL" ? "CRAWL" : "SINGLE";
      }
      if (typeof body.maxPages !== "undefined") data.maxPages = Number(body.maxPages);
    }

    if (typeof data.crawlMode !== "undefined" || typeof data.maxPages !== "undefined") {
      const mode = (data.crawlMode as "SINGLE" | "CRAWL" | undefined) ??
        ((await prisma.knowledgeSource.findUnique({
          where: { id },
          select: { crawlMode: true },
        }))?.crawlMode === "CRAWL"
          ? "CRAWL"
          : "SINGLE");
      data.crawlMode = mode;
      data.maxPages = clampMaxPages(data.maxPages, mode);
    }

    if (typeof data.title !== "undefined" && !data.title) {
      return NextResponse.json(
        { error: "Knowledge source title cannot be empty." },
        { status: 400 },
      );
    }

    if (nextAgentIds !== null) {
      await validateWorkspaceAgents(session.user.workspaceId, nextAgentIds);
      data.agentId = nextAgentIds[0] ?? null;
    }

    if (replacementFile) {
      const storedFile = await saveKnowledgeSourceFile({
        workspaceId: session.user.workspaceId,
        file: replacementFile,
      });

      await deleteStoredKnowledgeFile(existing.storagePath, existing.storageUrl);
      data.fileName = storedFile.fileName;
      data.mimeType = storedFile.mimeType;
      data.fileSize = storedFile.fileSize;
      data.storagePath = storedFile.storagePath;
      data.storageUrl = storedFile.storageUrl;
      shouldQueue = true;
    }

    if (
      typeof data.sourceUrl !== "undefined" ||
      typeof data.crawlMode !== "undefined" ||
      typeof data.maxPages !== "undefined" ||
      typeof data.rawText !== "undefined" ||
      typeof data.fileName !== "undefined" ||
      typeof data.mimeType !== "undefined"
    ) {
      shouldQueue = true;
    }

    if (typeof data.status === "string") {
      // Clients can only request a re-sync; lifecycle states are owned by the indexer.
      if (["PROCESSING", "PENDING", "SYNCED", "FAILED"].includes(data.status)) {
        shouldQueue = true;
      }

      delete data.status;
    }

    if (shouldQueue) {
      data.processingError = null;
      data.status = "PENDING";
    }

    if (Object.keys(data).length > 0) {
      await prisma.knowledgeSource.update({
        where: {
          id,
        },
        data,
        select: { id: true },
      });
    }

    if (nextAgentIds !== null) {
      await syncKnowledgeSourceAgents(id, nextAgentIds);
    }

    const updated = await getWorkspaceSource(session.user.workspaceId, id);

    if (!updated) {
      return NextResponse.json(
        { error: "Knowledge source not found in this workspace." },
        { status: 404 },
      );
    }

    if (shouldQueue) {
      queueKnowledgeSourceProcessing(updated.id);
    }

    return NextResponse.json({ knowledgeSource: updated });
  } catch (error) {
    return NextResponse.json(
      {
        error: publicErrorMessage(error, "Unable to update this knowledge source.", "knowledge-sources"),
      },
      { status: 400 },
    );
  }
}
