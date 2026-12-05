import { describe, expect, it } from "vitest";
import { PLAN_BY_KEY, countWords } from "@/src/lib/billing-plans";
import { cleanTopic, parseTopicAnswer, topicFromQuestion } from "@/src/lib/conversation-topic";
import { parseLiveScope } from "@/src/lib/live-stamp";
import { formatLeadDetectionSummary, matchCustomKeyword, parseLeadDetectionSummary } from "@/src/lib/lead-detection-settings";
import { parseBuyingAnswer } from "@/src/lib/lead-detection";
import { DEFAULT_LEAD_FORM, shouldPromptLead } from "@/src/lib/lead-form";
import { ticketReferenceOf, ticketReplyChatText } from "@/src/lib/ticket-chat";
import { parseTicketNumber } from "@/src/lib/tools/builtin-tools";

const NL = String.fromCharCode(10);

/** The six "required missing features" of 6 Dec 2026 (see CHANGELOG). */
describe("UT-87 required features: free tier, chat avatars, live pages, topics, AI lead detection, tickets from chat", () => {
  it("UT-87.01 the Free plan is one assistant, one knowledge source of up to 2,000 words, tickets from chat but no other actions, and no escalations", () => {
    const free = PLAN_BY_KEY.get("FREE")!;
    expect(free.limits).toMatchObject({ agents: 1, chatbots: 1, knowledgeSources: 1 });
    expect(free.knowledgeWords).toBe(2000);
    expect(free.includes).toEqual({ actions: false, escalations: false });
    expect(free.features).toEqual(expect.arrayContaining(["AI opens tickets from chat", "No other AI actions, no escalations"]));

    for (const key of ["STARTER", "GROWTH", "BUSINESS"] as const) {
      const plan = PLAN_BY_KEY.get(key)!;
      expect(plan.includes).toEqual({ actions: true, escalations: true });
      expect(plan.knowledgeWords).toBeNull();
    }
  });

  it("UT-87.02 words are counted the way the knowledge-base limit counts them", () => {
    expect(countWords("  Our store opens at 9 am.\n\nDelivery takes 3-5 days. ")).toBe(10);
    expect(countWords("")).toBe(0);
    expect(countWords(null)).toBe(0);
  });

  it("UT-87.03 live pages ask only about known areas (one ticket by its id)", () => {
    expect(parseLiveScope("tickets")).toEqual({ kind: "tickets" });
    expect(parseLiveScope("logs")).toEqual({ kind: "logs" });
    expect(parseLiveScope("ticket:cmx123abc")).toEqual({ kind: "ticket", id: "cmx123abc" });
    for (const bad of [null, "", "users", "ticket:", "ticket:../../etc", "tickets;drop"]) {
      expect(parseLiveScope(bad)).toBeNull();
    }
  });

  it("UT-87.04 a conversation topic is a short clean line; without AI the first question names it", () => {
    expect(cleanTopic('  "Refund for a damaged kettle."' + String.fromCharCode(10))).toBe("Refund for a damaged kettle");
    expect(cleanTopic("")).toBeNull();
    expect(cleanTopic("x".repeat(80))?.length).toBe(60);
    expect(topicFromQuestion("Hi, where is my order 1042? It was supposed to arrive yesterday")).toBe("Hi, where is my order 1042? It was…");
    expect(topicFromQuestion("Shipping times")).toBe("Shipping times");
  });

  it("UT-87.05 the AI's topic answer is read from its tags; anything else is ignored", () => {
    expect(parseTopicAnswer("<changed>yes</changed><topic>Bulk pricing for 50 toasters</topic>")).toEqual({ topic: "Bulk pricing for 50 toasters", changed: true });
    expect(parseTopicAnswer("<think>hmm</think><changed>no</changed><topic>Order #1042 delivery delay</topic>")).toEqual({ topic: "Order #1042 delivery delay", changed: false });
    expect(parseTopicAnswer(null)).toBeNull();
    expect(parseTopicAnswer("<changed>yes</changed>")).toBeNull();
  });
  it("UT-87.06 the Lead detection setting is read and written in one form; AI is on unless switched off", () => {
    expect(parseLeadDetectionSummary(null)).toEqual({ enabled: true, ai: true, keywords: [] });
    expect(parseLeadDetectionSummary("AI: off" + NL + "Keywords: Franchise, franchise ; bulk   order", false)).toEqual({ enabled: false, ai: false, keywords: ["Franchise", "bulk order"] });
    expect(formatLeadDetectionSummary({ ai: true, keywords: ["price list", "wholesale"] })).toBe("AI: on" + NL + "Keywords: price list, wholesale");
    expect(parseLeadDetectionSummary("Keywords: " + Array.from({ length: 80 }, (_, i) => `k${i}`).join(",")).keywords).toHaveLength(50);
  });

  it("UT-87.07 the team's keywords match whole words in any case, including phrases and Urdu", () => {
    expect(matchCustomKeyword("Tell me about the FRANCHISE please", ["franchise"])).toBe("franchise");
    expect(matchCustomKeyword("a franchised shop", ["franchise"])).toBeNull();
    expect(matchCustomKeyword("Do you have a price list?", ["price list"])).toBe("price list");
    expect(matchCustomKeyword("mujhe yeh \u0686\u0627\u06c1\u06cc\u06d2", ["\u0686\u0627\u06c1\u06cc\u06d2"])).toBe("\u0686\u0627\u06c1\u06cc\u06d2");
    expect(matchCustomKeyword("anything", [])).toBeNull();
  });

  it("UT-87.08 the AI's buying answer is read from its tags, and a decided intent drives the lead form", () => {
    expect(parseBuyingAnswer("<buying>yes</buying><interest>40 toasters before Friday</interest>")).toEqual({ buying: true, interest: "40 toasters before Friday" });
    expect(parseBuyingAnswer("<think>hmm</think><buying>no</buying><interest></interest>")).toEqual({ buying: false, interest: null });
    expect(parseBuyingAnswer("yes")).toBeNull();

    const form = { ...DEFAULT_LEAD_FORM, enabled: true, trigger: "ON_INTENT" as const };
    const base = { form, leadState: null, customerMessageCount: 1, alreadyLead: false };
    expect(shouldPromptLead({ ...base, message: "I need 40 of these", intent: "AI: 40 units" })).toBe(true);
    expect(shouldPromptLead({ ...base, message: "What is the price?", intent: null })).toBe(false);
    expect(shouldPromptLead({ ...base, message: "What is the price?" })).toBe(true); // keywords when not decided
  });
  it("UT-87.09 a team reply on a ticket from chat is shown to the customer with the ticket reference", () => {
    expect(ticketReferenceOf(null, 458103)).toBe("AD-458103");
    expect(ticketReferenceOf("SHOP", 12)).toBe("SHOP-12");
    expect(ticketReplyChatText("AD-458103", "  Your order ships today.  ")).toBe("Update on your ticket AD-458103:" + NL + NL + "Your order ships today.");
    // The customer can quote the reference however they like.
    for (const said of ["AD-458103", "#458103", "ticket 458103"]) {
      expect(parseTicketNumber(said)).toBe(458103);
    }
  });
});
