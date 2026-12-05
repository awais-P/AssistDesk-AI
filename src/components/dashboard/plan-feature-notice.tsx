"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { PlanCapability } from "@/src/lib/billing-plans";

const WHAT: Record<PlanCapability, string> = {
  actions: "AI actions other than tickets (bookings, orders, refunds, store look-ups and your own tools)",
  escalations: "Automatic escalations to your team",
};

/**
 * Module 3: tells the team that their plan leaves a feature out (the Free plan has no AI
 * actions other than tickets from chat, and no escalations), with a link to upgrade. Shows nothing on plans that include it.
 */
export function PlanFeatureNotice({ capability }: { capability: PlanCapability }) {
  const [planName, setPlanName] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void fetch("/api/billing/plan", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { planName: string | null; includes: Record<PlanCapability, boolean> } | null) => {
        if (active && data && data.includes[capability] === false) setPlanName(data.planName ?? "current");
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [capability]);

  if (!planName) {
    return null;
  }

  return (
    <div role="status" className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
      {WHAT[capability]} are not included in the {planName} plan, so the AI won&apos;t use them.
      {capability === "actions" ? " It can still open a ticket from the chat, give the customer its reference and tell them the team's reply." : ""}{" "}
      <Link href="/dashboard/billing" className="font-semibold text-amber-50 underline underline-offset-2 hover:text-white">
        Upgrade to turn them on &rarr;
      </Link>
    </div>
  );
}
