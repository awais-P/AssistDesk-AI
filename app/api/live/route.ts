import { NextResponse } from "next/server";
import { getCurrentSession } from "@/src/lib/auth";
import { liveStamp, parseLiveScope } from "@/src/lib/live-stamp";

/**
 * Live pages: a cheap fingerprint of what a page shows (latest change time and count),
 * so the page refreshes its data only when something changed.
 *   GET /api/live?scope=tickets | ticket:<id> | leads | contacts | appointments | refunds | logs | overview
 * Only counts and change times are returned (no content), for the signed-in workspace.
 */
export async function GET(request: Request) {
  const session = await getCurrentSession();

  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const scope = parseLiveScope(new URL(request.url).searchParams.get("scope"));

  if (!scope) {
    return NextResponse.json({ error: "Unknown scope." }, { status: 400 });
  }

  return NextResponse.json({ stamp: await liveStamp(session.user.workspaceId, scope) }, { headers: { "Cache-Control": "private, no-store" } });
}
