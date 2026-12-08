import { describe, expect, it } from "vitest";
import { defaultAgentAutomations } from "@/src/lib/agent-automations";
import { classifyPriority, deriveTagNames } from "@/src/lib/ticket-workflow";

describe("UT-90 ticket automations: Set Priority and Set Tags (M2 automations, M9)", () => {
  it("UT-90.01 delivery and order problems get the delivery and order tags", () => {
    expect(deriveTagNames("The rider did not deliver my order")).toEqual(expect.arrayContaining(["delivery", "order"]));
    expect(deriveTagNames("Refund for the damaged item")).toEqual(expect.arrayContaining(["billing", "order"]));
  });

  it("UT-90.02 no HR tags (leave, payroll) are given to customer tickets", () => {
    const tags = deriveTagNames("I am on leave, please send my payroll slip and salary details");
    expect(tags).not.toContain("leave");
    expect(tags).not.toContain("payroll");
  });

  it("UT-90.03 a missing, damaged or undelivered order is high priority; a delivery question is medium", () => {
    expect(classifyPriority("My parcel was not delivered")).toBe("HIGH");
    expect(classifyPriority("The kettle arrived damaged")).toBe("HIGH");
    expect(classifyPriority("When is the delivery window on Sunday?")).toBe("MEDIUM");
    expect(classifyPriority("Thanks, all good")).toBe("LOW");
  });

  it("UT-90.04 the automations say they are keyword rules, not AI", () => {
    for (const key of ["set-priority", "set-tags"]) {
      const automation = defaultAgentAutomations.find((item) => item.key === key)!;
      expect(automation.description).toContain("keywords");
      expect(automation.description).not.toMatch(/\bAI\b/);
    }
  });
});
