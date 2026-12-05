import { apiRoute, createKnowledgeApi, listKnowledgeApi } from "@/src/lib/public-api";

export const dynamic = "force-dynamic";

/** GET /api/v1/knowledge: list knowledge sources in the workspace. */
export const GET = apiRoute("knowledge:read", listKnowledgeApi);

/** POST /api/v1/knowledge: create and queue a TEXT or URL knowledge source. */
export const POST = apiRoute("knowledge:write", createKnowledgeApi);
