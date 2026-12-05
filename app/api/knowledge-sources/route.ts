import { requirePermission } from "@/src/lib/access";
import { checkLimit, limitMessage } from "@/src/lib/billing";
import { NextResponse } from "next/server";
import { publicErrorMessage } from "@/src/lib/api-errors";
import { getCurrentSession } from "@/src/lib/auth";
import {
  knowledgeSourceAgentInclude,
  parseFormDataAgentIds,
  parseJsonAgentIds,
  validateWorkspaceAgents,
  withSerializedKnowledgeAgents,
} from "@/src/lib/knowledge-agents";
import {
  queueKnowledgeSourceProcessing,
  saveKnowledgeSourceFile,
  validateKnowledgeUpload,
} from "@/src/lib/knowledge-indexing";
import { prisma } from "@/src/lib/prisma";
import { assertPublicUrl } from "@/src/lib/safe-fetch";
import { type CrawlMode, clampMaxPages } from "@/src/lib/web-crawler";

type KnowledgeSourceType = "URL" | "TEXT" | "FILE";

type JsonKnowledgeSourcePayload = {
  title?: string;
  type?: KnowledgeSourceType;
  sourceUrl?: string;
  rawText?: string;
  fileName?: string;
  mimeType?: string;
  agentId?: string | null;
  agentIds?: unknown;
  crawlMode?: string;
  maxPages?: number;
};

type ParsedKnowledgeSourcePayload = {
  title: string;
  type: KnowledgeSourceType;
  sourceUrl: string | null;
  rawText: string | null;
  fileName: string | null;
  mimeType: string | null;
  agentIds: string[];
  crawlMode: CrawlMode;
  maxPages: number;
  uploadedFile: File | null;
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

async function parseKnowledgeSourcePayload(
  request: Request,
): Promise<ParsedKnowledgeSourcePayload> {
  if (isMultipartRequest(request)) {
    const formData = await request.formData();
    const uploadedFile = formData.get("file");

    const parsedAgents = parseFormDataAgentIds(formData);

    return {
      title: normalizeTextValue(formData.get("title")) || "",
      type: (normalizeTextValue(formData.get("type")) || "URL") as KnowledgeSourceType,
      sourceUrl: normalizeTextValue(formData.get("sourceUrl")),
      rawText: normalizeTextValue(formData.get("rawText")),
      fileName: normalizeTextValue(formData.get("fileName")),
      mimeType: normalizeTextValue(formData.get("mimeType")),
      agentIds: parsedAgents.agentIds,
      crawlMode: formData.get("crawlMode") === "CRAWL" ? "CRAWL" : "SINGLE",
      maxPages: Number(formData.get("maxPages") || 1),
      uploadedFile: uploadedFile instanceof File ? uploadedFile : null,
    };
  }

  const rawBody = (await request.json().catch(() => null)) as unknown;

  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    throw new Error("Invalid request body.");
  }

  const body = rawBody as JsonKnowledgeSourcePayload;
  let agentIds: string[] = [];
  if (body.agentIds !== undefined) {
    agentIds = parseJsonAgentIds(body.agentIds).agentIds;
  } else if (typeof body.agentId === "string" && body.agentId.trim()) {
    agentIds = [body.agentId.trim()];
  } else if (body.agentId !== undefined && body.agentId !== null && typeof body.agentId !== "string") {
    throw new Error("agentId must be an agent id or null.");
  }

  return {
    title: typeof body.title === "string" ? body.title.trim() : "",
    type: (typeof body.type === "string" ? body.type : "URL") as KnowledgeSourceType,
    sourceUrl: typeof body.sourceUrl === "string" ? body.sourceUrl.trim() || null : null,
    rawText: typeof body.rawText === "string" ? body.rawText.trim() || null : null,
    fileName: typeof body.fileName === "string" ? body.fileName.trim() || null : null,
    mimeType: typeof body.mimeType === "string" ? body.mimeType.trim() || null : null,
    agentIds,
    crawlMode: body.crawlMode === "CRAWL" ? "CRAWL" : "SINGLE",
    maxPages: Number(body.maxPages || 1),
    uploadedFile: null,
  };
}

export async function GET() {
  const session = await getCurrentSession();

  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const [knowledgeSources, agents] = await Promise.all([
    prisma.knowledgeSource.findMany({
      where: {
        workspaceId: session.user.workspaceId,
      },
      include: knowledgeSourceAgentInclude,
      orderBy: {
        createdAt: "desc",
      },
    }),
    prisma.aIAgent.findMany({
      where: { workspaceId: session.user.workspaceId },
      orderBy: [{ name: "asc" }],
      select: { id: true, name: true, status: true },
    }),
  ]);

  return NextResponse.json({
    knowledgeSources: knowledgeSources.map(withSerializedKnowledgeAgents),
    agents,
  });
}

export async function POST(request: Request) {
  const session = await getCurrentSession();

  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }


  const forbidden = requirePermission(session.user, "knowledge.manage", request);


  if (forbidden) {

    return forbidden;

  }

  // Module 3: plan limit.
  const planCheck = await checkLimit(session.user.workspaceId, "knowledgeSources");

  if (!planCheck.allowed) {
    return NextResponse.json({ error: limitMessage("knowledgeSources", planCheck), code: "plan_limit" }, { status: 402 });
  }

  try {
    const payload = await parseKnowledgeSourcePayload(request);

    if (!["URL", "TEXT", "FILE"].includes(payload.type)) {
      return NextResponse.json(
        { error: "Knowledge source type must be URL, TEXT or FILE." },
        { status: 400 },
      );
    }

    if (!payload.title || !payload.type) {
      return NextResponse.json(
        { error: "Knowledge source title and type are required." },
        { status: 400 },
      );
    }

    await validateWorkspaceAgents(session.user.workspaceId, payload.agentIds);

    if (payload.type === "URL" && !payload.sourceUrl) {
      return NextResponse.json(
        { error: "Please enter a website URL." },
        { status: 400 },
      );
    }

    if (payload.type === "TEXT" && !payload.rawText) {
      return NextResponse.json(
        { error: "Please enter the text content for this source." },
        { status: 400 },
      );
    }

    if (payload.type === "FILE" && !payload.uploadedFile && !payload.fileName) {
      return NextResponse.json(
        { error: "Please upload a file for this knowledge source." },
        { status: 400 },
      );
    }

    if (payload.type === "URL" && payload.sourceUrl) {
      // Fail fast on invalid or internal URLs; the page itself is fetched by the indexer.
      await assertPublicUrl(payload.sourceUrl);
    }

    if (payload.uploadedFile) {
      validateKnowledgeUpload(payload.uploadedFile);
    }

    const created = await prisma.knowledgeSource.create({
      data: {
        workspaceId: session.user.workspaceId,
        agentId: payload.agentIds[0] ?? null,
        title: payload.title,
        type: payload.type,
        status: "PENDING",
        sourceUrl: payload.sourceUrl,
        rawText: payload.type === "TEXT" ? payload.rawText : null,
        crawlMode: payload.type === "URL" ? payload.crawlMode : "SINGLE",
        maxPages:
          payload.type === "URL" ? clampMaxPages(payload.maxPages, payload.crawlMode) : 1,
        fileName: payload.fileName,
        mimeType: payload.mimeType,
        processingError: null,
        ...(payload.agentIds.length > 0
          ? {
              agentLinks: {
                create: payload.agentIds.map((agentId) => ({ agentId })),
              },
            }
          : {}),
      },
      include: knowledgeSourceAgentInclude,
    });

    let knowledgeSource = created;

    if (payload.type === "FILE" && payload.uploadedFile) {
      const storedFile = await saveKnowledgeSourceFile({
        workspaceId: session.user.workspaceId,
        file: payload.uploadedFile,
      });

      knowledgeSource = await prisma.knowledgeSource.update({
        where: {
          id: created.id,
        },
        data: {
          fileName: storedFile.fileName,
          mimeType: storedFile.mimeType,
          fileSize: storedFile.fileSize,
          storagePath: storedFile.storagePath,
          storageUrl: storedFile.storageUrl,
        },
        include: knowledgeSourceAgentInclude,
      });
    }

    queueKnowledgeSourceProcessing(knowledgeSource.id);

    return NextResponse.json({
      knowledgeSource: withSerializedKnowledgeAgents(knowledgeSource),
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: publicErrorMessage(error, "Unable to create this knowledge source.", "knowledge-sources"),
      },
      { status: 400 },
    );
  }
}
