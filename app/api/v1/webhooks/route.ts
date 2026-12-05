import { apiRoute, createWebhookApi, listWebhooksApi } from "@/src/lib/public-api";

export const dynamic = "force-dynamic";

/** GET /api/v1/webhooks: list outgoing webhook endpoints and 30-day delivery stats. */
export const GET = apiRoute("webhooks:read", listWebhooksApi);

/** POST /api/v1/webhooks: register a new outgoing webhook endpoint. */
export const POST = apiRoute("webhooks:write", createWebhookApi);
