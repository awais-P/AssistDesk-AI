"use client";

import { type CSSProperties, useEffect, useRef, useState } from "react";

type Message = { from: "customer" | "ai" | "system"; text: string };

const CONVERSATION: Message[] = [
  { from: "customer", text: "Hi, where is my order #1042?" },
  { from: "ai", text: "It left our warehouse yesterday and should arrive on Thursday. Want the tracking link?" },
  { from: "customer", text: "The kettle in it was broken last time. Can I get a refund?" },
  { from: "system", text: "refund_request · needs your confirmation" },
  { from: "ai", text: "I can request a refund of Rs 6,500 for the kettle. Shall I go ahead?" },
  { from: "customer", text: "Yes please" },
  { from: "ai", text: "Done. Your refund request is with our team for approval. Anything else?" },
];

/** The hero's chat preview: messages appear one by one with a typing indicator, then loop. */
export function ChatPreview() {
  const [count, setCount] = useState(1);
  const [typing, setTyping] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setCount(CONVERSATION.length);
      return;
    }
    let timer: number;
    if (count >= CONVERSATION.length) {
      timer = window.setTimeout(() => setCount(1), 5200);
    } else {
      const next = CONVERSATION[count];
      const wait = next.from === "ai" ? 1500 : next.from === "system" ? 700 : 1300;
      setTyping(next.from === "ai");
      timer = window.setTimeout(() => {
        setTyping(false);
        setCount((value) => value + 1);
      }, wait);
    }
    return () => window.clearTimeout(timer);
  }, [count]);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTo({ top: list.scrollHeight, behavior: "smooth" });
  }, [count, typing]);

  return (
    <div className="relative w-full overflow-hidden rounded-[26px] border border-white/10 bg-black/60 text-white shadow-[0_30px_120px_-30px_rgba(37,99,235,0.45)] backdrop-blur">
      <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
        <div className="flex items-center gap-3">
          <span className="grid h-9 w-9 place-items-center rounded-full bg-white text-sm font-bold text-black">A</span>
          <div>
            <p className="text-sm font-semibold">Demo Kitchen assistant</p>
            <p className="flex items-center gap-2 text-xs text-slate-400">
              <span className="lp-pulse" /> online · replies in seconds
            </p>
          </div>
        </div>
        <span className="rounded-full border border-white/10 px-3 py-1 font-mono text-[11px] text-slate-300">website</span>
      </div>
      <div ref={listRef} className="h-[340px] space-y-3 overflow-y-auto px-5 py-5 text-sm leading-6 [scrollbar-width:none]" aria-live="off">
        {CONVERSATION.slice(0, count).map((message, index) =>
          message.from === "system" ? (
            <div key={index} className="lp-bubble flex justify-center">
              <span className="rounded-full border border-[#2563eb]/40 bg-[#2563eb]/10 px-3 py-1 font-mono text-[11px] text-blue-200">
                ⚡ {message.text}
              </span>
            </div>
          ) : (
            <div
              key={index}
              className={`lp-bubble max-w-[85%] rounded-3xl px-4 py-3 ${
                message.from === "customer" ? "ml-auto rounded-tr-sm bg-white text-black" : "rounded-tl-sm bg-white/10"
              }`}
            >
              {message.text}
            </div>
          ),
        )}
        {typing ? (
          <div className="lp-bubble lp-typing w-fit rounded-3xl rounded-tl-sm bg-white/10 px-4 py-3 text-slate-300" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
        ) : null}
      </div>
      <div className="flex items-center gap-2 border-t border-white/10 px-4 py-3">
        <div className="flex-1 rounded-full border border-white/10 bg-white/5 px-4 py-2 text-xs text-slate-500">Type a message or tap the mic…</div>
        <span className="grid h-9 w-9 place-items-center rounded-full border border-white/10 text-slate-300" aria-hidden="true">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 10a7 7 0 0 0 14 0M12 17v5" /></svg>
        </span>
      </div>
    </div>
  );
}

const STEPS = [
  { title: "Create your workspace", text: "Sign up and a short setup creates your inbox, your first AI agent and a website chatbot. You can change all of it later." },
  { title: "Teach it your business", text: "Upload PDFs and Word files, add website links or paste text. AssistDesk splits, embeds and indexes them, so answers come from your own facts." },
  { title: "Give it tools", text: "Switch on built-in actions such as order tracking, refunds, invoices, bookings and tickets, or connect your own API. Anything that changes data waits for the customer's yes." },
  { title: "Go live everywhere", text: "Paste one script tag on your site, then connect WhatsApp, Slack and email. Conversations that need a person are escalated to your team with a summary." },
];

/** Left column stays put while the steps scroll past; the active step lights up. */
export function StickySteps() {
  const [active, setActive] = useState(0);
  const [progress, setProgress] = useState(0);
  const listRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    const items = Array.from(listRef.current?.querySelectorAll<HTMLElement>("[data-step]") ?? []);
    let frame = 0;
    const update = () => {
      frame = 0;
      const middle = window.innerHeight * 0.5;
      let current = 0;
      items.forEach((item, index) => {
        if (item.getBoundingClientRect().top < middle) current = index;
      });
      setActive(current);
      const list = listRef.current?.getBoundingClientRect();
      if (list) setProgress(Math.min(1, Math.max(0, (middle - list.top) / list.height)));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div className="grid gap-10 lg:grid-cols-[0.9fr_1.1fr] lg:gap-20">
      <div className="lg:sticky lg:top-28 lg:h-fit">
        <p className="lp-kicker">how it works</p>
        <h2 className="lp-display mt-4 text-[2.6rem] text-white md:text-[3.6rem]">From sign-up to live support in four steps.</h2>
        <div className="mt-10 hidden items-end gap-4 lg:flex">
          <span className="lp-display text-[7rem] leading-none text-white tabular-nums">0{active + 1}</span>
          <span className="pb-4 font-mono text-sm text-slate-500">/ 0{STEPS.length}</span>
        </div>
      </div>
      <ol ref={listRef} className="relative space-y-6 pl-8 lg:space-y-28 lg:py-[10vh]">
        <span aria-hidden="true" className="absolute left-0 top-0 h-full w-px bg-white/10" />
        <span
          aria-hidden="true"
          className="lp-step-bar absolute left-0 top-0 h-full w-px bg-white"
          style={{ transform: `scaleY(${progress})` }}
        />
        {STEPS.map((step, index) => (
          <li key={step.title} data-step data-active={index === active} className="lp-step">
            <p className="font-mono text-xs text-[#60a5fa]">step 0{index + 1}</p>
            <h3 className="heading-font mt-3 text-2xl font-bold text-white md:text-3xl">{step.title}</h3>
            <p className="mt-3 max-w-xl text-base leading-7 text-slate-400">{step.text}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}

const CHANNELS = ["Website", "Voice", "WhatsApp", "Slack", "Email", "Public API", "Shopify", "HubSpot"];

/** A ring of channels that turns as the page scrolls. */
export function ChannelWheel() {
  const ref = useRef<HTMLDivElement>(null);
  const [angle, setAngle] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const rect = ref.current?.getBoundingClientRect();
      if (rect) setAngle((window.innerHeight - rect.top) * 0.12);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  return (
    <div ref={ref} className="relative mx-auto aspect-square w-full max-w-[460px]" aria-hidden="true">
      <div className="absolute inset-0 rounded-full border border-white/10" />
      <div className="absolute inset-[16%] rounded-full border border-dashed border-white/10" />
      <div className="absolute inset-[34%] grid place-items-center rounded-full border border-white/15 bg-[radial-gradient(circle,rgba(37,99,235,0.35),transparent_70%)]">
        <span className="heading-font text-center text-sm font-bold leading-tight text-white">
          one
          <br />
          memory
        </span>
      </div>
      <div className="lp-wheel absolute inset-0" style={{ transform: `rotate(${angle}deg)` }}>
        {CHANNELS.map((channel, index) => {
          const turn = (index / CHANNELS.length) * 360;
          return (
            <span
              key={channel}
              className="lp-wheel-item"
              style={{ transform: `translate(-50%, -50%) rotate(${turn}deg) translateY(calc(-1 * min(33vw, 196px))) rotate(${-turn - angle}deg)` }}
            >
              <span className="block whitespace-nowrap rounded-full border border-white/15 bg-black px-3.5 py-1.5 text-xs font-medium text-white">
                {channel}
              </span>
            </span>
          );
        })}
      </div>
    </div>
  );
}

const USE_CASES = [
  { tag: "online store", title: "Orders, returns and refunds without the queue", text: "Customers ask where their parcel is, the assistant checks Shopify and answers. Refund requests are collected with the reason and amount, then wait for your approval." },
  { tag: "clinic and salon", title: "Bookings made in the chat", text: "The assistant checks free slots, proposes a time and books it only once the customer says yes." },
  { tag: "software company", title: "Answers from your docs, tickets for the rest", text: "Questions are answered from your help centre; bugs become tickets with the conversation attached, and replies reach the customer in the same chat." },
  { tag: "sales team", title: "Leads that qualify themselves", text: "Buying intent opens a short form, contacts are scored hot, warm or cold, and new leads go to HubSpot or your own webhook." },
];

/** Use cases with a 01 / 04 counter, previous / next buttons and auto-advance. */
export function UseCases() {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused) return;
    const timer = window.setTimeout(() => setIndex((value) => (value + 1) % USE_CASES.length), 6500);
    return () => window.clearTimeout(timer);
  }, [index, paused]);
  const go = (step: number) => setIndex((value) => (value + step + USE_CASES.length) % USE_CASES.length);
  return (
    <div
      className="rounded-[28px] border border-white/10 bg-white/[0.02] p-6 md:p-10"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      <div className="flex items-center justify-between">
        <p className="font-mono text-sm text-slate-400">
          <span className="text-white">{String(index + 1).padStart(2, "0")}</span> / {String(USE_CASES.length).padStart(2, "0")}
        </p>
        <div className="flex gap-2">
          <button type="button" aria-label="Previous use case" onClick={() => go(-1)} className="lp-btn lp-btn-ghost !h-11 !w-11 !p-0">
            ←
          </button>
          <button type="button" aria-label="Next use case" onClick={() => go(1)} className="lp-btn lp-btn-ghost !h-11 !w-11 !p-0">
            →
          </button>
        </div>
      </div>
      <div className="relative mt-8 grid min-h-[220px] md:min-h-[190px]" aria-live="polite">
        {USE_CASES.map((item, itemIndex) => (
          <article key={item.tag} data-active={itemIndex === index} aria-hidden={itemIndex !== index} className="lp-slide [grid-area:1/1]">
            <p className="lp-kicker">{item.tag}</p>
            <h3 className="lp-display mt-4 max-w-3xl text-3xl text-white md:text-[2.6rem]">{item.title}</h3>
            <p className="mt-4 max-w-2xl text-base leading-7 text-slate-400">{item.text}</p>
          </article>
        ))}
      </div>
      <div className="mt-8 flex gap-2">
        {USE_CASES.map((item, itemIndex) => (
          <button
            key={item.tag}
            type="button"
            aria-label={`Show ${item.tag}`}
            onClick={() => setIndex(itemIndex)}
            className="h-1 flex-1 overflow-hidden rounded-full bg-white/10"
          >
            <span
              key={itemIndex === index ? `on-${index}` : "off"}
              className="lp-progress block h-full bg-white"
              data-state={itemIndex < index ? "done" : itemIndex === index ? "run" : "idle"}
              style={{ animationPlayState: paused ? "paused" : "running" }}
            />
          </button>
        ))}
      </div>
    </div>
  );
}

const FAQS = [
  { q: "Do I need to know how to code?", a: "No. Setup is a short wizard, knowledge is uploaded from the dashboard and the website widget is one line you paste into your site. Custom HTTP tools are optional for teams that want to connect their own systems." },
  { q: "Where do the AI's answers come from?", a: "From the knowledge you add: files, website pages and text. AssistDesk retrieves the most relevant parts for every question and the assistant answers from them. When it is not confident, it says so or hands over to your team." },
  { q: "Can the AI change anything without asking?", a: "No. Actions that change data, such as booking an appointment or requesting a refund, are shown to the customer first and only run after they confirm." },
  { q: "What happens when a customer needs a person?", a: "Requests for a person, angry messages and your own trigger words open an escalation. It is routed to an available team member with an AI summary, and the AI pauses until your team hands the chat back." },
  { q: "Which channels are supported?", a: "Your website (text and voice), WhatsApp, Slack and email, all sharing one customer record and history. WhatsApp and Slack come with the paid plans; the public REST API and the HubSpot and Shopify connectors with Growth and Business." },
  { q: "Is there a free plan?", a: "Yes. The Free plan runs one assistant on your website and can still open tickets from chat. New workspaces also get a 14-day trial of the Growth plan." },
];

/** Accordion; one answer open at a time. */
export function Faq() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <ul className="divide-y divide-white/10 border-y border-white/10">
      {FAQS.map((item, index) => {
        const isOpen = open === index;
        return (
          <li key={item.q} className="lp-faq-item" data-open={isOpen}>
            <h3>
              <button
                type="button"
                aria-expanded={isOpen}
                aria-controls={`lp-faq-${index}`}
                onClick={() => setOpen(isOpen ? null : index)}
                className="group flex w-full items-center justify-between gap-6 py-6 text-left"
              >
                <span className="heading-font text-lg font-semibold text-white transition-colors group-hover:text-blue-200 md:text-xl">{item.q}</span>
                <span className="lp-plus grid h-9 w-9 shrink-0 place-items-center rounded-full border border-white/15 text-lg text-white">+</span>
              </button>
            </h3>
            <div id={`lp-faq-${index}`} className="lp-faq-panel" role="region">
              <div>
                <p className="max-w-3xl pb-6 text-base leading-7 text-slate-400">{item.a}</p>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** Words that cycle in place (used on the login and sign-up pages). */
export function WordRotator({ words, interval = 2400 }: { words: string[]; interval?: number }) {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => setIndex((value) => (value + 1) % words.length), interval);
    return () => window.clearInterval(timer);
  }, [words.length, interval]);
  const previous = (index - 1 + words.length) % words.length;
  return (
    <span className="lp-rotator" aria-live="off">
      {words.map((word, wordIndex) => (
        <span
          key={word}
          aria-hidden={wordIndex !== index}
          data-state={wordIndex === index ? "on" : wordIndex === previous ? "off" : undefined}
          style={{ "--lp-i": wordIndex } as CSSProperties}
        >
          {word}
        </span>
      ))}
    </span>
  );
}
