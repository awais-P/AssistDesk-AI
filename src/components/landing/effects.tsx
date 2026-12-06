"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ComponentProps, type CSSProperties, type MouseEvent, useEffect } from "react";
import { useInView } from "./motion";

type Bar = { x: string; y: string; w: string; h: string; color: string; flip?: boolean; delay?: number; depth?: number };

/** Gradient blocks made of thin lines that fade out on one side; they drift with the pointer and the scroll. */
export function ScanBars({ bars, className = "" }: { bars: Bar[]; className?: string }) {
  const { ref, shown } = useInView<HTMLDivElement>(0.1);
  useEffect(() => {
    const root = ref.current;
    if (!root || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let pointerX = 0;
    let pointerY = 0;
    let frame = 0;
    const apply = () => {
      frame = 0;
      const rect = root.getBoundingClientRect();
      const scroll = Math.max(-1, Math.min(1, rect.top / window.innerHeight));
      root.querySelectorAll<HTMLElement>("[data-depth]").forEach((element) => {
        const depth = Number(element.dataset.depth || 1);
        element.style.transform = `translate3d(${pointerX * 18 * depth}px, ${pointerY * 12 * depth + scroll * -60 * depth}px, 0)`;
      });
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(apply);
    };
    const onPointer = (event: PointerEvent) => {
      pointerX = event.clientX / window.innerWidth - 0.5;
      pointerY = event.clientY / window.innerHeight - 0.5;
      schedule();
    };
    window.addEventListener("pointermove", onPointer, { passive: true });
    window.addEventListener("scroll", schedule, { passive: true });
    apply();
    return () => {
      window.removeEventListener("pointermove", onPointer);
      window.removeEventListener("scroll", schedule);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [ref]);
  return (
    <div ref={ref} aria-hidden="true" data-shown={shown} className={`lp-bars ${className}`}>
      {bars.map((bar, index) => (
        <div key={index} className="lp-drift absolute inset-0" data-depth={bar.depth ?? 1}>
          <div
            className={`lp-bar ${bar.flip ? "lp-bar-flip" : ""}`}
            style={
              {
                left: bar.x,
                top: bar.y,
                width: bar.w,
                height: bar.h,
                "--lp-fill": bar.color,
                "--lp-end": bar.color,
                "--lp-delay": `${bar.delay ?? 0}ms`,
              } as CSSProperties
            }
          >
            <span className="lp-bar-lines" />
            <span className="lp-bar-solid" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** A small grid of squares fading from one colour into the background; appears square by square. */
export function PixelBlock({ color, seed = 1 }: { color: string; seed?: number }) {
  const { ref, shown } = useInView<HTMLDivElement>(0.3);
  const cells = Array.from({ length: 24 }, (_, index) => {
    const column = index % 6;
    const row = Math.floor(index / 6);
    // Deterministic "random" holes so the server and the browser render the same grid.
    const noise = ((index + 1) * 9301 * seed + 49297) % 233280;
    const visible = noise / 233280 > 0.18 + (5 - column) * 0.11;
    const opacity = visible ? 0.25 + (column / 5) * 0.75 - row * 0.04 : 0;
    return { index, opacity: Math.max(0, opacity) };
  });
  return (
    <div ref={ref} data-shown={shown} aria-hidden="true">
      <div className="lp-pixels">
        {cells.map((cell) => (
          <i key={cell.index} style={{ background: color, "--lp-o": cell.opacity, "--lp-i": cell.index } as CSSProperties} />
        ))}
      </div>
    </div>
  );
}

/**
 * Inertia scrolling for mouse wheels (like Lenis): the page eases toward the wheel's target.
 * Touch, keyboard, scrollbars and scrollable boxes keep the browser's own scrolling.
 */
export function SmoothScroll() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || window.matchMedia("(pointer: coarse)").matches) return;
    const root = document.documentElement;
    root.classList.add("lp-smooth");
    let target = window.scrollY;
    let current = window.scrollY;
    let frame = 0;
    const max = () => root.scrollHeight - window.innerHeight;

    const canScrollInside = (element: Element | null, deltaY: number) => {
      while (element && element !== document.body) {
        const style = getComputedStyle(element);
        if (/(auto|scroll)/.test(style.overflowY) && element.scrollHeight > element.clientHeight) {
          if (deltaY < 0 ? element.scrollTop > 0 : element.scrollTop + element.clientHeight < element.scrollHeight - 1) return true;
        }
        element = element.parentElement;
      }
      return false;
    };

    const step = () => {
      current += (target - current) * 0.11;
      if (Math.abs(target - current) < 0.5) current = target;
      window.scrollTo(0, current);
      frame = current === target ? 0 : requestAnimationFrame(step);
    };

    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.defaultPrevented || document.body.style.overflow === "hidden") return;
      if (canScrollInside(event.target as Element, event.deltaY)) return;
      event.preventDefault();
      if (!frame) current = window.scrollY;
      const delta = event.deltaMode === 1 ? event.deltaY * 40 : event.deltaMode === 2 ? event.deltaY * window.innerHeight : event.deltaY;
      target = Math.max(0, Math.min(max(), target + delta));
      if (!frame) frame = requestAnimationFrame(step);
    };
    // Anything else that scrolls (keyboard, anchors, scrollbar) resets the target.
    const onScroll = () => {
      if (!frame) target = current = window.scrollY;
    };

    window.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      root.classList.remove("lp-smooth");
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  return null;
}

/** Full-screen curtain: lifts when the page opens, drops before TransitionLink navigates. */
export function Curtain() {
  useEffect(() => {
    // The previous page dropped the curtain; lifting it again plays the reveal.
    const lift = () => document.documentElement.removeAttribute("data-lp-leaving");
    lift();
    window.addEventListener("pageshow", lift);
    return () => window.removeEventListener("pageshow", lift);
  }, []);
  return <div className="lp-curtain" aria-hidden="true" />;
}

/** A link that drops the curtain, then navigates (for moving between landing, login and sign-up). */
export function TransitionLink({ href, onClick, ...props }: ComponentProps<typeof Link> & { href: string }) {
  const router = useRouter();
  const handle = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      href.startsWith("#") ||
      href.startsWith("/#") ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    event.preventDefault();
    // Same page (e.g. the logo on the landing page): no navigation would follow to lift the
    // curtain again, so just go back to the top.
    if (new URL(href, window.location.href).pathname === window.location.pathname) {
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    const root = document.documentElement;
    root.setAttribute("data-lp-leaving", "true");
    window.setTimeout(() => router.push(href), 480);
    // Safety net: never leave the page covered if the navigation is slow or fails.
    window.setTimeout(() => root.removeAttribute("data-lp-leaving"), 3000);
  };
  return <Link href={href} onClick={handle} {...props} />;
}
