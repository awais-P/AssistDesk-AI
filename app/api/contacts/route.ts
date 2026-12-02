import { NextResponse } from "next/server";
import { getCurrentSession } from "@/src/lib/auth";
import { loadContactList } from "@/src/lib/contact-list";

/**
 * Customers known to the workspace (Module 5 Unified Memory Buffer): one Contact
 * joins a person's website, WhatsApp, Slack and email identities. `q` searches
 * name, email and phone; `take` up to 100.
 */
export async function GET(request: Request) {
  const session = await getCurrentSession();

  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const params = new URL(request.url).searchParams;
  const page = Number(params.get("page")) || 1;
  const pageSize = Number(params.get("pageSize") || params.get("take")) || 50;
  const hideAnonymous = params.get("hideAnonymous") === "true" || params.get("hideAnonymous") === "1";
  const result = await loadContactList(session.user.workspaceId, {
    query: params.get("q"),
    page,
    pageSize,
    hideAnonymous,
  });

  return NextResponse.json(result);
}
