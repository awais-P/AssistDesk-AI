import { afterEach, describe, expect, it, vi } from "vitest";
import { voiceUnsupportedReason } from "@/src/components/widget/use-voice-call";

class FakeAudioContext {}

function browser({ secure, microphone }: { secure: boolean; microphone: boolean }) {
  vi.stubGlobal("window", { isSecureContext: secure, AudioContext: FakeAudioContext });
  vi.stubGlobal("navigator", { mediaDevices: microphone ? { getUserMedia: async () => null } : undefined });
  vi.stubGlobal("WebSocket", class {});
}

describe("UT-104 the call button explains why a phone cannot call instead of disappearing", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("UT-104.01 a browser with a microphone on a secure page can call", () => {
    browser({ secure: true, microphone: true });
    expect(voiceUnsupportedReason()).toBeNull();
  });

  it("UT-104.02 a site opened over http (no microphone) is told to use https", () => {
    browser({ secure: false, microphone: false });
    expect(voiceUnsupportedReason()).toMatch(/https:\/\//);
  });

  it("UT-104.03 an in-app browser without a microphone is told to open Chrome or Safari", () => {
    browser({ secure: true, microphone: false });
    expect(voiceUnsupportedReason()).toMatch(/Chrome or Safari/);
  });
});
