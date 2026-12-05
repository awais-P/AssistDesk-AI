import { apiRoute, deleteKnowledgeApi, getKnowledgeApi, updateKnowledgeApi } from "@/src/lib/public-api";

export const dynamic = "force-dynamic";

/** GET /api/v1/knowledge/{id}: get one knowledge source. */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return apiRoute("knowledge:read", (api) => getKnowledgeApi(api, id))(request);
}

/** PATCH /api/v1/knowledge/{id}: update content/URL or trigger re-indexing. */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return apiRoute("knowledge:write", (api, req) => updateKnowledgeApi(api, id, req))(request);
}

/** DELETE /api/v1/knowledge/{id}: remove a knowledge source and its vectors. */
export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return apiRoute("knowledge:write", (api, req) => deleteKnowledgeApi(api, id, req))(request);
}
