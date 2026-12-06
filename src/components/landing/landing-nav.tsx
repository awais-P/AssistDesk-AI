"use client";

import Link from "next/link";
import { type CSSProperties, useEffect, useState } from "react";
import { BrandIcon } from "../ui/brand-logo";
import { TransitionLink } from "./effects";

const LINKS = [
  { href: "/#features", label: "features" },
  { href: "/#how", label: "how it works" },
  { href: "/#pricing", label: "pricing" },
  { href: "/#faq", label: "faq" },
];

/** Navigation for the landing, login and sign-up pages: transparent at the top, blurred once scrolled. */
export function LandingNav({ current }: { current?: "login" | "signup" }) {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <>
    <header className="lp-nav fixed inset-x-0 top-0 z-50 border-b border-transparent" data-scrolled={scrolled || open}>
      <nav className="section-wrap flex items-center justify-between py-4" aria-label="Main">
        <TransitionLink href="/" className="group flex items-center gap-3" onClick={() => setOpen(false)}>
          <BrandIcon size={36} className="rounded-xl border border-white/10 transition-transform duration-700 group-hover:rotate-[-8deg]" />
          <span className="heading-font text-lg font-bold tracking-tight text-white">AssistDesk</span>
        </TransitionLink>

        <div className="hidden items-center gap-8 lg:flex">
          {LINKS.map((link) => (
            <Link key={link.href} href={link.href} className="lp-link text-sm text-slate-300 transition-colors hover:text-white">
              {link.label}
            </Link>
          ))}
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          <TransitionLink
            href="/login"
            aria-current={current === "login" ? "page" : undefined}
            className="lp-link hidden px-2 text-sm font-medium text-white sm:inline"
          >
            Login
          </TransitionLink>
          <span className="hidden sm:inline-flex">
            <TransitionLink href="/signup" aria-current={current === "signup" ? "page" : undefined} className="lp-btn lp-btn-primary !py-2.5">
              Start free <span className="lp-arrow" aria-hidden="true">→</span>
            </TransitionLink>
          </span>
          <button
            type="button"
            className="lp-burger flex h-10 w-10 flex-col items-center justify-center gap-[5px] rounded-full border border-white/15 lg:hidden"
            aria-expanded={open}
            aria-controls="lp-mobile-menu"
            aria-label={open ? "Close menu" : "Open menu"}
            onClick={() => setOpen((value) => !value)}
          >
            <span />
            <span />
          </button>
        </div>
      </nav>
    </header>

      {/* Outside the header: its backdrop blur would make it the containing block of this fixed panel. */}
      <div
        id="lp-mobile-menu"
        data-open={open}
        aria-hidden={!open}
        inert={!open}
        className="lp-menu fixed inset-x-0 bottom-0 top-[72px] z-40 bg-[#020202] lg:hidden"
      >
        <div className="section-wrap flex h-full flex-col justify-between py-10">
          <ul className="space-y-2">
            {[...LINKS, { href: "/login", label: "login" }].map((link, index) => (
              <li key={link.href} className="lp-menu-item" style={{ "--lp-i": index } as CSSProperties}>
                <Link href={link.href} onClick={() => setOpen(false)} className="lp-display block py-2 text-5xl text-white">
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
          <div className="lp-menu-item" style={{ "--lp-i": LINKS.length + 1 } as CSSProperties}>
            <Link href="/signup" onClick={() => setOpen(false)} className="lp-btn lp-btn-primary w-full">
              Start free <span className="lp-arrow" aria-hidden="true">→</span>
            </Link>
          </div>
        </div>
      </div>
    </>
  );
}
