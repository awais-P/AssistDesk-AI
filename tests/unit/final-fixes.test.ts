import { afterEach, describe, expect, it, vi } from "vitest";
import { getRequestIp } from "@/src/lib/rate-limit";

const request = (headers: Record<string, string>) => new Request("http://localhost/api/auth/signup", { headers });

describe("UT-77 final-check fixes - SEC-21 client address", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("UT-77.01 a client-sent CDN header can't choose the rate-limit bucket", () => {
    // Railway forwards the real address in X-Forwarded-For; anyone can add CF-Connecting-IP.
    const spoofed = request({ "cf-connecting-ip": "1.2.3.4", "fly-client-ip": "5.6.7.8", "x-forwarded-for": "9.9.9.9, 203.0.113.7" });
    expect(getRequestIp(spoofed)).toBe("203.0.113.7");
  });

  it("UT-77.02 the CDN header is used when the deployment names it", () => {
    vi.stubEnv("ASSISTDESK_CLIENT_IP_HEADER", "CF-Connecting-IP");
    expect(getRequestIp(request({ "cf-connecting-ip": "198.51.100.20", "x-forwarded-for": "203.0.113.7" }))).toBe("198.51.100.20");
    // A value that isn't an IP address is ignored.
    expect(getRequestIp(request({ "cf-connecting-ip": "not-an-ip", "x-forwarded-for": "203.0.113.7" }))).toBe("203.0.113.7");
  });
});
