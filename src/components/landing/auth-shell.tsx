import type { CSSProperties, ReactNode } from "react";
import { Curtain } from "./effects";
import { LandingNav } from "./landing-nav";
import { LineArt, LiveClock, PointerLight } from "./motion";
import { WordRotator } from "./sections";

/**
 * Split layout for the login and sign-up pages: a statement panel with the landing page's
 * line art on the left, the form on the right.
 */
export function AuthShell({
  current,
  kicker,
  lead,
  words,
  points,
  children,
}: {
  current: "login" | "signup";
  kicker: string;
  lead: string;
  words: string[];
  points: { title: string; text: string }[];
  children: ReactNode;
}) {
  return (
    <div className="lp page-shell flex min-h-screen flex-col">
      <Curtain />
      <LandingNav current={current} />
      <div className="grid flex-1 pt-[72px] lg:grid-cols-[1.05fr_0.95fr]">
        <aside className="relative isolate hidden overflow-hidden border-r border-white/10 lg:flex lg:flex-col lg:justify-between">
          <LineArt className="absolute inset-0 -z-10 h-full w-full" />
          <PointerLight />
          <div className="px-12 pt-16 xl:px-16">
            <p className="lp-kicker lp-enter" style={{ "--lp-delay": "100ms" } as CSSProperties}>
              {kicker}
            </p>
            <p className="lp-display lp-enter mt-6 text-[3.4rem] text-white xl:text-[4.4rem]" style={{ "--lp-delay": "250ms" } as CSSProperties}>
              {lead}
              <br />
              <span className="text-[#60a5fa]">
                <WordRotator words={words} />
              </span>
            </p>
          </div>
          <ul className="space-y-0 border-t border-white/10">
            {points.map((point, index) => (
              <li
                key={point.title}
                className="lp-enter flex gap-6 border-b border-white/10 px-12 py-5 xl:px-16"
                style={{ "--lp-delay": `${500 + index * 120}ms` } as CSSProperties}
              >
                <span className="font-mono text-xs text-slate-500">0{index + 1}</span>
                <div>
                  <p className="heading-font font-semibold text-white">{point.title}</p>
                  <p className="mt-1 text-sm leading-6 text-slate-400">{point.text}</p>
                </div>
              </li>
            ))}
          </ul>
          <div className="flex justify-between px-12 py-5 font-mono text-xs text-slate-500 xl:px-16">
            <span>made in islamabad, pk</span>
            <span>
              <LiveClock /> pkt
            </span>
          </div>
        </aside>
        <main className="relative flex items-center justify-center px-5 py-12 sm:px-10">
          <div className="lp-enter w-full max-w-md" style={{ "--lp-delay": "200ms" } as CSSProperties}>
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}

/** Input styling shared by the two forms. */
export const authInput =
  "w-full rounded-2xl border bg-white/[0.03] px-4 py-3.5 text-white outline-none transition duration-300 placeholder:text-slate-600 hover:border-white/25 focus:border-white focus:bg-black focus:shadow-[0_0_0_4px_rgba(37,99,235,0.18)] disabled:opacity-60";
