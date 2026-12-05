import { NextResponse } from "next/server";
import { getCurrentSession } from "@/src/lib/auth";
import { loadPlan } from "@/src/lib/billing";
import { PLAN_BY_KEY } from "@/src/lib/billing-plans";

/**
 * Module 3: what the workspace's plan includes, for notices on pages whose feature the
 * plan leaves out (AI actions, escalations on the Free plan). Light: no usage counts.
 */
export async function GET() {
  const session = await getCurrentSession();

  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { effective } = await loadPlan(session.user.workspaceId);
  const plan = effective.limited && effective.plan ? PLAN_BY_KEY.get(effective.plan)! : null;

  return NextResponse.json(
    {
      plan: plan?.key ?? null,
      planName: plan?.name ?? null,
      includes: plan?.includes ?? { actions: true, escalations: true },
      knowledgeWords: plan?.knowledgeWords ?? null,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
