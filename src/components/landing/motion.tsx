"use client";

import { type CSSProperties, type ElementType, type ReactNode, useEffect, useRef, useState } from "react";

/** Sets data-shown="true" on the element once it scrolls into view (once). */
export function useInView<T extends Element>(threshold = 0.2) {
  const ref = useRef<T>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element || shown) return;
    if (typeof IntersectionObserver === "undefined") {
      setShown(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShown(true);
          observer.disconnect();
        }
      },
      { threshold, rootMargin: "0px 0px -8% 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [shown, threshold]);
  return { ref, shown };
}

export function Reveal({
  children,
  as: Tag = "div",
  delay = 0,
  className = "",
  style,
  id,
}: {
  children: ReactNode;
  as?: ElementType;
  delay?: number;
  className?: string;
  style?: CSSProperties;
  id?: string;
}) {
  const { ref, shown } = useInView<HTMLElement>(0.15);
  return (
    <Tag
      ref={ref}
      id={id}
      data-shown={shown}
      className={`lp-reveal ${className}`}
      style={{ ...style, "--lp-delay": `${delay}ms` } as CSSProperties}
    >
      {children}
    </Tag>
  );
}

/** A heading whose words rise one after another. Screen readers get the plain text. */
export function SplitWords({
  text,
  as: Tag = "span",
  className = "",
  delay = 0,
  onLoad = false,
}: {
  text: string;
  as?: ElementType;
  className?: string;
  delay?: number;
  /** Animate on page load instead of on scroll. */
  onLoad?: boolean;
}) {
  const { ref, shown } = useInView<HTMLElement>(0.2);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!onLoad) return;
    const frame = requestAnimationFrame(() => setLoaded(true));
    return () => cancelAnimationFrame(frame);
  }, [onLoad]);
  const words = text.split(" ");
  return (
    <Tag
      ref={ref}
      data-shown={onLoad ? loaded : shown}
      className={`lp-split ${className}`}
      style={{ "--lp-base": `${delay}ms` } as CSSProperties}
    >
      <span className="sr-only">{text}</span>
      {words.map((word, index) => (
        <span key={`${word}-${index}`} aria-hidden="true">
          <span className="lp-word">
            <span style={{ "--lp-i": index } as CSSProperties}>{word}</span>
          </span>
          {index < words.length - 1 ? " " : null}
        </span>
      ))}
    </Tag>
  );
}

/** A paragraph whose words turn from dim to white as it scrolls through the screen. */
export function ScrollWords({ text, className = "" }: { text: string; className?: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [progress, setProgress] = useState(0);
  const words = text.split(" ");
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const element = ref.current;
      if (!element) return;
      const rect = element.getBoundingClientRect();
      const view = window.innerHeight;
      // 0 when the top reaches 85% of the screen, 1 when the bottom reaches 45%.
      const start = view * 0.85;
      const end = view * 0.45;
      const value = (start - rect.top) / (start - end + rect.height);
      setProgress(Math.min(1, Math.max(0, value)));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  const lit = Math.round(progress * words.length);
  return (
    <p ref={ref} className={`lp-scrollwords ${className}`}>
      <span className="sr-only">{text}</span>
      {words.map((word, index) => (
        <span key={`${word}-${index}`} aria-hidden="true" data-on={index < lit}>
          {word}{" "}
        </span>
      ))}
    </p>
  );
}

/** Counts up to a number when it scrolls into view. */
export function CountUp({ to, suffix = "", prefix = "", duration = 1400 }: { to: number; suffix?: string; prefix?: string; duration?: number }) {
  const { ref, shown } = useInView<HTMLSpanElement>(0.4);
  const [value, setValue] = useState(0);
  useEffect(() => {
    if (!shown) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setValue(to);
      return;
    }
    let frame = 0;
    const startedAt = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - startedAt) / duration);
      setValue(Math.round(to * (1 - Math.pow(1 - t, 3))));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [shown, to, duration]);
  return (
    <span ref={ref}>
      {prefix}
      {value}
      {suffix}
    </span>
  );
}

/** Local time in Islamabad, updated every second. */
export function LiveClock({ className = "" }: { className?: string }) {
  const [time, setTime] = useState("");
  useEffect(() => {
    const format = () =>
      new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Asia/Karachi" }).format(new Date());
    setTime(format());
    const timer = window.setInterval(() => setTime(format()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <span className={`tabular-nums ${className}`} suppressHydrationWarning>
      {time || "--:--:--"}
    </span>
  );
}

/** Moves a soft light with the pointer inside the parent (sets --lp-x / --lp-y on it). */
export function PointerLight({ className = "lp-spotlight" }: { className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const parent = ref.current?.parentElement;
    if (!parent) return;
    const move = (event: PointerEvent) => {
      const rect = parent.getBoundingClientRect();
      parent.style.setProperty("--lp-x", `${event.clientX - rect.left}px`);
      parent.style.setProperty("--lp-y", `${event.clientY - rect.top}px`);
    };
    parent.addEventListener("pointermove", move);
    return () => parent.removeEventListener("pointermove", move);
  }, []);
  return <div ref={ref} aria-hidden="true" className={className} />;
}

/** Lets every .lp-glow card inside follow the pointer with a light on its border. */
export function GlowGroup({ children, className = "" }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const move = (event: PointerEvent) => {
      root.querySelectorAll<HTMLElement>(".lp-glow").forEach((card) => {
        const rect = card.getBoundingClientRect();
        card.style.setProperty("--lp-x", `${event.clientX - rect.left}px`);
        card.style.setProperty("--lp-y", `${event.clientY - rect.top}px`);
      });
    };
    root.addEventListener("pointermove", move);
    return () => root.removeEventListener("pointermove", move);
  }, []);
  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}

/** Hero line drawing: thin strokes that draw themselves on load. */
export function LineArt({ className = "" }: { className?: string }) {
  const paths = [
    "M-50 620 C 220 520, 380 700, 640 560 S 1080 380, 1500 470",
    "M-50 680 C 260 600, 420 760, 700 620 S 1120 460, 1500 540",
    "M-50 740 C 300 680, 460 820, 760 690 S 1160 540, 1500 610",
    "M980 -40 C 900 160, 1120 260, 1040 420 S 1180 700, 1100 900",
    "M1060 -40 C 980 180, 1200 280, 1120 440 S 1260 720, 1180 900",
  ];
  return (
    <svg className={`lp-lines ${className}`} viewBox="0 0 1440 860" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {paths.map((d, index) => (
        <path key={d} d={d} pathLength={1} className={index === 1 ? "lp-accent" : undefined} style={{ "--lp-i": index } as CSSProperties} />
      ))}
      <circle cx="1080" cy="300" r="190" pathLength={1} style={{ "--lp-i": 5 } as CSSProperties} />
      <circle cx="1080" cy="300" r="120" pathLength={1} className="lp-accent" style={{ "--lp-i": 6 } as CSSProperties} />
      <circle cx="1080" cy="300" r="250" pathLength={1} style={{ "--lp-i": 7 } as CSSProperties} />
    </svg>
  );
}
