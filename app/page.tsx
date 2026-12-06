import type { Metadata } from "next";
import type { CSSProperties } from "react";
import "./landing.css";
import { Curtain, PixelBlock, ScanBars, SmoothScroll, TransitionLink } from "../src/components/landing/effects";
import { LandingNav } from "../src/components/landing/landing-nav";
import { CountUp, GlowGroup, LiveClock, Reveal, ScrollWords, SplitWords } from "../src/components/landing/motion";
import { ChannelWheel, ChatPreview, Faq, StickySteps, UseCases } from "../src/components/landing/sections";
import { PLANS, TRIAL_DAYS } from "../src/lib/billing-plans";

export const metadata: Metadata = {
  alternates: { canonical: "/" },
};

const delay = (ms: number) => ({ "--lp-delay": `${ms}ms` }) as CSSProperties;

const MARQUEE = ["Website widget", "Voice calls", "WhatsApp", "Slack", "Email", "Stripe billing", "Shopify", "HubSpot", "Public REST API"];

const WORKS_WITH = ["WhatsApp", "Slack", "Email", "Stripe", "Shopify", "HubSpot", "Groq", "Gemini", "Deepgram", "PostgreSQL", "Cloudinary", "REST API"];

const FEATURES = [
  {
    name: "Agentic actions",
    tags: "orders, refunds, invoices, bookings",
    text: "The assistant does the task instead of describing it. It plans the steps, calls your tools and asks the customer before anything changes.",
    chat: true,
    visual: [] as string[][],
  },
  {
    name: "Grounded knowledge",
    tags: "pdf, word, websites, text",
    text: "Answers come from your own documents. Sources are split, embedded and searched by meaning and keywords, with a confidence threshold.",
    visual: [
      ["warranty-policy.pdf", "3 matching passages"],
      ["shipping-times.docx", "2 matching passages"],
      ["help centre page", "1 matching passage"],
      ["confidence", "above threshold, answer"],
    ],
  },
  {
    name: "Escalation to people",
    tags: "sentiment, requests, keywords, sla",
    text: "Angry messages, requests for a person and your trigger words open an escalation with a summary, routed to the next free team member.",
    visual: [
      ["HUMAN_REQUEST", "high · accept within 9 min"],
      ["SENTIMENT −0.82", "urgent · assigned"],
      ["KEYWORD “chargeback”", "accepted by the team"],
      ["AI hand-over brief", "written for every case"],
    ],
  },
  {
    name: "Leads and analytics",
    tags: "scoring, crm, reports, faq",
    text: "Buying intent becomes a scored lead that reaches your CRM; reports show response times, automation and the questions you can't answer yet.",
    visual: [
      ["new lead", "hot · sent to HubSpot"],
      ["response time", "average and p95"],
      ["top questions", "grouped by meaning"],
      ["knowledge gaps", "unanswered topics"],
    ],
  },
];

const SERVICES = [
  { title: "Automate", text: "Routine questions and tasks are handled end to end, on every channel, day and night.", list: ["answers from your knowledge", "orders and refunds", "bookings and invoices", "tickets from chat"], color: "#2563eb" },
  { title: "Assist", text: "Your team takes over a chat at any moment and sees the history, the AI's summary and the customer's details.", list: ["live takeover", "escalation queue and SLA", "ticket replies in the chat", "AI reply drafts"], color: "#60a5fa" },
  { title: "Analyse", text: "See what customers ask, how fast they get answers and where the knowledge base has gaps.", list: ["kpis and latency", "faq clusters", "improvement areas", "csv exports"], color: "#e2e8f0" },
];

const price = (cents: number) => (cents === 0 ? "$0" : `$${cents / 100}`);

export default function Home() {
  return (
    <div id="top" className="lp page-shell">
      <Curtain />
      <SmoothScroll />
      <LandingNav />

      <main>
        {/* Hero: blocks above, statement bottom-left, intro bottom-right */}
        <section className="relative isolate flex min-h-[100svh] flex-col overflow-hidden pt-24">
          <ScanBars
            className="absolute inset-x-0 top-[9%] bottom-[62%] -z-10 md:bottom-[36%]"
            bars={[
              { x: "34%", y: "4%", w: "40%", h: "44%", color: "#2563eb", delay: 250, depth: 1.2 },
              { x: "14%", y: "40%", w: "30%", h: "40%", color: "#93c5fd", flip: true, delay: 500, depth: 0.7 },
              { x: "66%", y: "52%", w: "18%", h: "22%", color: "rgba(255,255,255,0.85)", delay: 750, depth: 1.6 },
            ]}
          />
          <div className="mt-auto">
          <div className="section-wrap grid items-end gap-10 pb-10 lg:grid-cols-[1.4fr_0.6fr] lg:gap-16">
            <h1 className="lp-display text-[3.1rem] text-white sm:text-[4.6rem] xl:text-[6.4rem]">
              <SplitWords text="Support that answers, acts and" onLoad delay={150} />{" "}
              <span className="text-[#60a5fa]">
                <SplitWords text="calls you in." onLoad delay={520} />
              </span>
            </h1>
            <div className="lp-enter pb-2" style={delay(900)}>
              <p className="text-base leading-7 text-slate-300">
                An AI agent for your business that answers from your own knowledge, completes tasks after the customer confirms and hands over to
                your team, on your website, WhatsApp, Slack, email and voice.
              </p>
              <div className="mt-7 flex flex-wrap gap-3">
                <TransitionLink href="/signup" className="lp-btn lp-btn-primary">
                  Start Free <span className="lp-arrow" aria-hidden="true">→</span>
                </TransitionLink>
                <TransitionLink href="/login" className="lp-btn lp-btn-ghost">
                  Log In
                </TransitionLink>
              </div>
            </div>
          </div>
          </div>
          <div className="border-t border-white/10">
            <div className="section-wrap flex items-center justify-between py-4 font-mono text-xs text-slate-500">
              <span>made in islamabad, pk<span className="hidden sm:inline"> · free plan · {TRIAL_DAYS}-day growth trial</span></span>
              <a href="#intro" className="lp-link text-slate-400 hover:text-white">
                <span className="text-[#2563eb]">{"//"}</span> scroll to explore
              </a>
            </div>
          </div>
        </section>

        {/* Intro statement */}
        <section id="intro" className="section-wrap grid gap-10 py-28 md:py-40 lg:grid-cols-[0.3fr_1fr]">
          <p className="lp-kicker pt-3">the idea</p>
          <ScrollWords
            className="lp-display text-[2rem] !leading-[1.08] md:text-[3.3rem]"
            text="Most chatbots answer questions. AssistDesk finishes the job: it tracks the order, books the slot, collects the refund and opens the ticket, and brings in a person the moment one is needed."
          />
        </section>

        {/* Features as large rows */}
        <section id="features" className="scroll-mt-24 pb-24 md:pb-36">
          <div className="section-wrap flex items-end justify-between border-b border-white/10 pb-5">
            <h2 className="lp-display text-[2.6rem] text-white md:text-[4.2rem]">
              <SplitWords text="What it does" />
            </h2>
            <p className="lp-kicker pb-2">features</p>
          </div>
          <div className="section-wrap">
            {FEATURES.map((feature, index) => (
              <Reveal key={feature.name} as="article" className="lp-row grid gap-8 border-b border-white/10 py-10 md:py-14 lg:grid-cols-[0.8fr_1.2fr] lg:gap-14">
                <div className="flex flex-col">
                  <div className="flex items-baseline justify-between gap-4">
                    <h3 className="lp-display text-3xl text-white md:text-[2.4rem]">{feature.name}</h3>
                    <span className="lp-row-index font-mono text-xs text-slate-500">0{index + 1}</span>
                  </div>
                  <p className="mt-2 font-mono text-xs text-slate-500">{feature.tags}</p>
                  <p className="mt-6 max-w-md text-base leading-7 text-slate-400">{feature.text}</p>
                  <TransitionLink
                    href="/signup"
                    className="group mt-auto flex items-center justify-between border-b border-white/15 pb-3 pt-10 text-sm font-semibold text-white"
                  >
                    try it free
                    <span aria-hidden="true" className="transition-transform duration-500 group-hover:-translate-y-1 group-hover:translate-x-1">
                      ↗
                    </span>
                  </TransitionLink>
                </div>
                {feature.chat ? (
                  <div className="lp-row-visual">
                    <ChatPreview />
                  </div>
                ) : (
                  <div className="lp-row-visual relative overflow-hidden rounded-[22px] border border-white/10 bg-[#070b14] p-6 md:p-8">
                    <ScanBars
                      className="absolute inset-0 opacity-60"
                      bars={[{ x: "45%", y: "8%", w: "55%", h: "30%", color: "rgba(37,99,235,0.7)", delay: 200, depth: 0.5 }]}
                    />
                    <ul className="relative space-y-2.5">
                      {feature.visual.map(([left, right]) => (
                        <li key={left} className="flex items-center justify-between gap-4 rounded-xl border border-white/10 bg-black/70 px-4 py-3.5 backdrop-blur">
                          <span className="font-mono text-xs text-blue-200">{left}</span>
                          <span className="text-right text-xs text-slate-300">{right}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </Reveal>
            ))}
          </div>
        </section>

        {/* Marquee */}
        <section aria-label="Channels and integrations" className="lp-marquee border-y border-white/10 py-7">
          <div className="lp-marquee-track">
            {[...MARQUEE, ...MARQUEE].map((item, index) => (
              <span key={`${item}-${index}`} aria-hidden={index >= MARQUEE.length} className="lp-display flex items-center gap-10 pr-10 text-3xl text-white/80 md:text-5xl">
                {item}
                <span className="text-xl text-[#2563eb]">✦</span>
              </span>
            ))}
          </div>
        </section>

        {/* How it works */}
        <section id="how" className="section-wrap scroll-mt-24 py-24 md:py-36">
          <StickySteps />
        </section>

        {/* Services-style rows */}
        <section className="pb-24 md:pb-36">
          <div className="section-wrap flex items-end justify-between border-b border-white/10 pb-5">
            <h2 className="lp-display text-[3rem] text-white md:text-[5.5rem]">
              <SplitWords text="Your team, amplified" />
            </h2>
            <p className="lp-kicker hidden pb-3 sm:block">what you get</p>
          </div>
          <div className="section-wrap">
            {SERVICES.map((service) => (
              <Reveal key={service.title} className="grid items-start gap-8 border-b border-white/10 py-12 md:grid-cols-[0.8fr_1fr_0.7fr] md:gap-10">
                <PixelBlock color={service.color} seed={service.title.length} />
                <div>
                  <h3 className="lp-display text-3xl text-white md:text-[2.6rem]">{service.title}</h3>
                  <p className="mt-4 max-w-md text-base leading-7 text-slate-400">{service.text}</p>
                </div>
                <ul className="space-y-1.5 font-mono text-xs text-slate-300 md:pt-3">
                  {service.list.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </Reveal>
            ))}
          </div>
        </section>

        {/* Channels wheel + numbers */}
        <section className="border-y border-white/10 bg-white/[0.015] py-24 md:py-32">
          <div className="section-wrap grid items-center gap-16 lg:grid-cols-2">
            <div>
              <Reveal>
                <p className="lp-kicker">channels</p>
                <h2 className="lp-display mt-4 text-[2.4rem] text-white md:text-[3.6rem]">Every channel, one conversation.</h2>
                <p className="mt-5 max-w-lg text-base leading-7 text-slate-400">
                  A customer who starts on your website and continues on WhatsApp is the same contact, with the same history and memory.
                </p>
              </Reveal>
              <div className="mt-12 grid grid-cols-2 border-t border-white/10">
                {[
                  { value: 5, suffix: "", label: "channels in one inbox" },
                  { value: 3, suffix: "", label: "languages: English, Roman Urdu, Urdu" },
                  { value: TRIAL_DAYS, suffix: " days", label: "of Growth for new workspaces" },
                  { value: 24, suffix: "/7", label: "answers, even when you're offline" },
                ].map((item, index) => (
                  <Reveal key={item.label} delay={index * 90} className={`border-b border-white/10 py-6 ${index % 2 ? "pl-6" : "border-r pr-6"}`}>
                    <p className="lp-display text-4xl text-white md:text-5xl">
                      <CountUp to={item.value} suffix={item.suffix} />
                    </p>
                    <p className="mt-2 text-sm leading-6 text-slate-400">{item.label}</p>
                  </Reveal>
                ))}
              </div>
            </div>
            <Reveal delay={150}>
              <ChannelWheel />
            </Reveal>
          </div>
        </section>

        {/* Use cases */}
        <section id="about" className="section-wrap scroll-mt-24 py-24 md:py-36">
          <Reveal className="mb-10 flex items-end justify-between gap-6">
            <h2 className="lp-display max-w-3xl text-[2.4rem] text-white md:text-[3.6rem]">Built for teams that talk to customers all day.</h2>
            <p className="lp-kicker hidden pb-2 sm:block">use cases</p>
          </Reveal>
          <Reveal>
            <UseCases />
          </Reveal>
        </section>

        {/* Works with */}
        <section className="section-wrap pb-24 md:pb-36">
          <Reveal>
            <h2 className="lp-display text-[2.2rem] text-white md:text-[3.2rem]">Works with the tools you already use</h2>
          </Reveal>
          <Reveal delay={100} className="mt-10 grid grid-cols-2 gap-px overflow-hidden rounded-[18px] border border-white/10 bg-white/10 sm:grid-cols-3 lg:grid-cols-6">
            {WORKS_WITH.map((name) => (
              <div key={name} className="lp-tile grid aspect-[4/3] place-items-center bg-[#050505] px-3 text-center">
                <span className="heading-font text-base font-bold text-slate-300 md:text-lg">{name}</span>
              </div>
            ))}
          </Reveal>
        </section>

        {/* Pricing */}
        <section id="pricing" className="section-wrap scroll-mt-24 pb-24 md:pb-36">
          <div className="flex flex-col gap-4 border-b border-white/10 pb-5 md:flex-row md:items-end md:justify-between">
            <h2 className="lp-display text-[2.6rem] text-white md:text-[4.2rem]">
              <SplitWords text="Simple pricing" />
            </h2>
            <p className="max-w-sm pb-2 text-sm leading-6 text-slate-400">Per month, in US dollars. Pay yearly and get two months free.</p>
          </div>
          <GlowGroup className="mt-10 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            {PLANS.map((plan, index) => {
              const featured = plan.key === "GROWTH";
              return (
                <Reveal key={plan.key} delay={index * 90} className="h-full">
                  <div className={`lp-glow flex h-full flex-col rounded-[22px] border p-6 ${featured ? "border-white/25 bg-white/[0.06]" : "border-white/10 bg-white/[0.02]"}`}>
                    <div className="flex items-center justify-between">
                      <h3 className="heading-font text-xl font-bold text-white">{plan.name}</h3>
                      {featured ? <span className="rounded-md bg-white px-2 py-1 font-mono text-[11px] text-black">trial plan</span> : null}
                    </div>
                    <p className="mt-2 text-sm text-slate-400">{plan.tagline}</p>
                    <p className="mt-6">
                      <span className="lp-display text-5xl text-white">{price(plan.price.MONTH)}</span>
                      <span className="text-sm text-slate-500"> /month</span>
                    </p>
                    <ul className="mt-6 flex-1 space-y-2.5 text-sm text-slate-300">
                      {plan.features.map((feature) => (
                        <li key={feature} className="flex gap-2.5">
                          <span className="text-[#60a5fa]" aria-hidden="true">
                            ✓
                          </span>
                          {feature}
                        </li>
                      ))}
                    </ul>
                    <TransitionLink href="/signup" className={`lp-btn mt-8 w-full ${featured ? "lp-btn-primary" : "lp-btn-ghost"}`}>
                      {plan.price.MONTH === 0 ? "Start free" : `Choose ${plan.name}`}
                    </TransitionLink>
                  </div>
                </Reveal>
              );
            })}
          </GlowGroup>
        </section>

        {/* FAQ */}
        <section id="faq" className="section-wrap grid scroll-mt-24 gap-12 pb-24 md:pb-36 lg:grid-cols-[0.8fr_1.2fr] lg:gap-20">
          <Reveal className="lg:sticky lg:top-28 lg:h-fit">
            <p className="lp-kicker">faq</p>
            <h2 className="lp-display mt-4 text-[2.4rem] text-white md:text-[3.6rem]">Questions, answered.</h2>
            <p className="mt-5 max-w-sm text-base leading-7 text-slate-400">Something else on your mind? Start a free workspace and ask the assistant itself.</p>
          </Reveal>
          <Reveal delay={120}>
            <Faq />
          </Reveal>
        </section>

        {/* Closing question */}
        <section className="section-wrap py-24 text-center md:py-36">
          <h2 className="lp-display mx-auto max-w-5xl text-[2.9rem] text-white md:text-[5.4rem]">
            <SplitWords text="Is your support team" /> <span className="text-[#60a5fa]"><SplitWords text="always busy?" delay={250} /></span>
          </h2>
          <Reveal delay={200} className="mt-8 flex flex-wrap items-center justify-center gap-x-3 gap-y-2 font-mono text-xs text-slate-400">
            <span className="flex -space-x-2" aria-hidden="true">
              {["W", "S", "@", "V"].map((letter) => (
                <span key={letter} className="grid h-7 w-7 place-items-center rounded-full border border-black bg-white text-[11px] font-bold text-black">
                  {letter}
                </span>
              ))}
            </span>
            <span>website, slack, email and voice</span>
            <span className="text-[#2563eb]">{"//"}</span>
            <span>
              <span className="lp-pulse mr-2 align-middle" /> live now
            </span>
          </Reveal>
          <Reveal delay={300} className="mt-10">
            <TransitionLink href="/signup" className="lp-btn lp-btn-primary">
              Create your workspace <span className="lp-arrow" aria-hidden="true">→</span>
            </TransitionLink>
          </Reveal>
        </section>
      </main>

      <footer className="relative overflow-hidden border-t border-white/10">
        <div className="section-wrap grid gap-10 py-14 md:grid-cols-3">
          <div className="text-sm text-slate-400">
            <p className="heading-font text-lg font-bold text-white">AssistDesk</p>
            <p className="mt-2">islamabad, pk</p>
            <p className="mt-1 font-mono text-xs">
              <LiveClock /> (utc+5)
            </p>
          </div>
          <ul className="space-y-1.5 text-sm text-slate-300">
            <li><a className="lp-link" href="#features">features</a></li>
            <li><a className="lp-link" href="#how">how it works</a></li>
            <li><a className="lp-link" href="#pricing">pricing</a></li>
            <li><a className="lp-link" href="#faq">faq</a></li>
          </ul>
          <ul className="space-y-1.5 text-sm text-slate-300 md:text-right">
            <li><TransitionLink className="lp-link" href="/signup">sign up</TransitionLink></li>
            <li><TransitionLink className="lp-link" href="/login">log in</TransitionLink></li>
            <li><TransitionLink className="lp-link" href="/forgot-password">reset password</TransitionLink></li>
          </ul>
        </div>
        <ScanBars
          className="relative h-[38vw] max-h-[420px] min-h-[220px] overflow-hidden"
          bars={[
            { x: "16%", y: "6%", w: "42%", h: "44%", color: "#60a5fa", delay: 0, depth: 0.6 },
            { x: "44%", y: "50%", w: "40%", h: "44%", color: "#2563eb", flip: true, delay: 200, depth: 1 },
          ]}
        />
        <div className="section-wrap flex justify-between py-6 font-mono text-xs text-slate-500">
          <span>© {new Date().getFullYear()} AssistDesk</span>
          <a href="#top" className="lp-link text-slate-400 hover:text-white">
            back to top ↑
          </a>
        </div>
      </footer>
    </div>
  );
}
