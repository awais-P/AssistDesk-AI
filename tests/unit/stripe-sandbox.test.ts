import { describe, expect, it } from "vitest";
import { isStripeSandbox } from "@/src/lib/billing";

describe("UT-103 Stripe sandbox keys are recognised so the Billing page shows the test card", () => {
  it("UT-103.01 test secret and restricted keys are sandbox", () => {
    expect(isStripeSandbox("sk_test_fake-key-for-tests")).toBe(true);
    expect(isStripeSandbox("  rk_test_fake-key-for-tests ")).toBe(true);
  });

  it("UT-103.02 live keys and a missing key are not sandbox", () => {
    expect(isStripeSandbox("sk_live_fake-key-for-tests")).toBe(false);
    expect(isStripeSandbox("")).toBe(false);
    expect(isStripeSandbox(undefined)).toBe(false);
  });
});
