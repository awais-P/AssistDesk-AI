import { apiRoute, getTicketApi, updateTicketApi } from "@/src/lib/public-api";

export const dynamic = "force-dynamic";

/** GET /api/v1/tickets/{id}: a ticket with its messages (internal notes left out). */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return apiRoute("tickets:read", (api) => getTicketApi(api, id))(request);
}

/** PATCH /api/v1/tickets/{id}: update ticket status/priority or append a reply. */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return apiRoute("tickets:write", (api, req) => updateTicketApi(api, id, req))(request);
}
