import { apiRoute, deleteWebhookApi, updateWebhookApi } from "@/src/lib/public-api";

export const dynamic = "force-dynamic";

/** PATCH /api/v1/webhooks/{id}: update a webhook endpoint's URL, events, or status. */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return apiRoute("webhooks:write", (api, req) => updateWebhookApi(api, id, req))(request);
}

/** DELETE /api/v1/webhooks/{id}: delete an outgoing webhook endpoint. */
export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return apiRoute("webhooks:write", (api, req) => deleteWebhookApi(api, id, req))(request);
}
