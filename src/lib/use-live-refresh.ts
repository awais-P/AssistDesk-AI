"use client";

import { useEffect, useRef } from "react";

/** How often an open page checks for changes. */
export const LIVE_REFRESH_MS = 8_000;

/**
 * Live pages: while the tab is visible, checks every few seconds (and as soon as the tab
 * comes back) whether the data behind `scope` changed, and calls `onChange` only then.
 * Pages pass their own reload (a server refresh or a re-fetch), so what the user is typing
 * or has open stays as it is.
 */
export function useLiveRefresh(scope: string | null, onChange: () => void, intervalMs = LIVE_REFRESH_MS) {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    if (!scope) {
      return;
    }

    let stamp: string | null = null;
    let inFlight = false;
    let stopped = false;

    const check = async () => {
      if (inFlight || stopped || document.visibilityState !== "visible") return;
      inFlight = true;

      try {
        const response = await fetch(`/api/live?scope=${encodeURIComponent(scope)}`, { cache: "no-store" });
        if (!response.ok) return;
        const next = ((await response.json()) as { stamp?: string }).stamp ?? null;

        if (next !== null && stamp !== null && next !== stamp && !stopped) {
          onChangeRef.current();
        }

        stamp = next;
      } catch {
        // Offline for a moment: the next check tries again.
      } finally {
        inFlight = false;
      }
    };

    void check();
    const timer = window.setInterval(() => void check(), intervalMs);
    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);

    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [scope, intervalMs]);
}
