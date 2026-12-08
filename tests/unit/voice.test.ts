import { afterEach, describe, expect, it, vi } from "vitest";
import { buildPrompt } from "@/src/lib/llm-runtime";
import { VOICE_ACKNOWLEDGEMENTS, isVoiceConfigured, mintVoiceToken, voiceAcknowledgements, voiceConnectionUrls } from "@/src/lib/voice";
import { createCaptionStore, createPhraseChunker, endOfTurnDelayMs, isLikelyEcho, pcm16ToFloat32, speakableText, spokenCaption, voiceWords } from "@/src/lib/voice-text";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("UT-67 voice channel (M6 FE-6..8, FR-16.6)", () => {
  it("UT-67.01 replies are cleaned for speech: no Markdown, links, lists or emojis are read aloud", () => {
    expect(speakableText("**Free delivery** over PKR 10,000 🎉")).toBe("Free delivery over PKR 10,000 ");
    expect(speakableText("See [our policy](https://shop.example.com/returns).")).toBe("See our policy.");
    expect(speakableText("Visit https://shop.example.com now")).toBe("Visit the link in the chat now");
    expect(speakableText("Options:\n- Standard\n- Express")).toBe("Options: Standard Express");
    expect(speakableText("## Hours\nUse `ORDER-1` today")).toBe("Hours Use ORDER-1 today");
  });

  it("UT-67.02 streamed text is spoken phrase by phrase, as soon as a sentence is complete", () => {
    const chunker = createPhraseChunker();

    expect(chunker.push("Orders ship within one ")).toEqual([]); // still mid-sentence
    expect(chunker.push("business day. Delivery takes ")).toEqual(["Orders ship within one business day."]);
    expect(chunker.push("3 to 5 days")).toEqual([]);
    expect(chunker.finish()).toBe("Delivery takes 3 to 5 days");
    expect(chunker.finish()).toBeNull();

    // Very short sentences wait for more, so the voice doesn't sound choppy.
    expect(chunker.push("Hi! Yes. ")).toEqual([]);
    chunker.reset();
    expect(chunker.finish()).toBeNull();

    // A long run-on sentence is cut at a clause instead of waiting for its end.
    const long = `${"We stock kettles, toasters and blenders in many colours, ".repeat(4)}and more`;
    const pieces = chunker.push(long);
    expect(pieces.length).toBeGreaterThan(0);
    expect(pieces.every((piece) => piece.length <= 180)).toBe(true);
  });

  it("UT-67.03 raw 16-bit speech audio becomes Web Audio samples", () => {
    const pcm = new Int16Array([0, 16384, -32768, 32767]);
    const samples = pcm16ToFloat32(pcm.buffer);

    expect(Array.from(samples)).toEqual([0, 0.5, -1, 32767 / 32768]);
    expect(pcm16ToFloat32(new Uint8Array([1, 2, 3]).buffer)).toHaveLength(1); // odd byte ignored
  });

  it("UT-67.04 the browser gets a short-lived token; the API key stays on the server", async () => {
    vi.stubEnv("DEEPGRAM_API_KEY", "");
    expect(isVoiceConfigured()).toBe(false);
    await expect(mintVoiceToken()).rejects.toThrow("DEEPGRAM_API_KEY");

    vi.stubEnv("DEEPGRAM_API_KEY", "fake-deepgram-key-for-tests");
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ access_token: "temporary-jwt", expires_in: 60 }))
      .mockResolvedValueOnce(Response.json({ err_code: "FORBIDDEN", err_msg: "Insufficient permissions." }, { status: 403 }));

    expect(await mintVoiceToken()).toEqual({ accessToken: "temporary-jwt", expiresIn: 60 });
    const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.deepgram.com/v1/auth/grant");
    expect((init.headers as Record<string, string>).Authorization).toBe("Token fake-deepgram-key-for-tests");
    expect(JSON.parse(String(init.body))).toEqual({ ttl_seconds: 60 });
    await expect(mintVoiceToken()).rejects.toThrow("Insufficient permissions");
  });

  it("UT-67.05 speech-to-text ends a turn on a pause (VAD) and speech is raw PCM for instant playback", () => {
    const { listenUrl, speakUrl, sampleRate } = voiceConnectionUrls();
    const listen = new URL(listenUrl);
    const speak = new URL(speakUrl);

    expect(listen.origin + listen.pathname).toBe("wss://api.deepgram.com/v1/listen");
    expect(Object.fromEntries(listen.searchParams)).toMatchObject({
      model: "nova-3",
      interim_results: "true",
      endpointing: "200",
      utterance_end_ms: "1000",
      vad_events: "true",
    });
    expect(speak.origin + speak.pathname).toBe("wss://api.deepgram.com/v1/speak");
    expect(Object.fromEntries(speak.searchParams)).toEqual({ model: "aura-2-thalia-en", encoding: "linear16", sample_rate: "24000" });
    expect(sampleRate).toBe(24_000);
  });

  it("UT-67.06 on a call the AI is told to answer in short spoken sentences", async () => {
    const { prompt } = await buildPrompt({
      agent: { provider: "Default", model: "groq/llama-3.3-70b-versatile", apiKey: null, systemPrompt: "Store bot", confidenceThreshold: 0.5 },
      question: "hello",
      sources: [],
      history: [],
      channel: "VOICE",
    });

    expect(prompt.system).toContain("You are speaking on a voice call");
    expect(prompt.system).toContain("No Markdown");
    // A short first sentence reaches the caller's ear sooner.
    expect(prompt.system).toContain("Start with a short first sentence");
  });

  it("UT-67.07 the first phrase of a reply may be short, so speech starts sooner; later ones wait for a full phrase", () => {
    const quick = createPhraseChunker({ quickStart: true });
    expect(quick.push("Sure, I can help. Your order ")).toEqual(["Sure, I can help."]);
    // After the first phrase, very short sentences wait again (no choppy voice).
    expect(quick.push("shipped. It ")).toEqual([]);
    expect(quick.finish()).toBe("Your order shipped. It");

    // After an interruption the next reply starts quickly again.
    quick.push("Okay. ");
    quick.reset();
    expect(quick.push("Yes, done. Anything else ")).toEqual(["Yes, done."]);

    // Without quickStart (the default) the first phrase also needs a full phrase.
    expect(createPhraseChunker().push("Sure, I can help. Your order ")).toEqual([]);
  });

  it("UT-67.09 the quick acknowledgements are rendered once as raw speech and reused by every call", async () => {
    vi.stubEnv("DEEPGRAM_API_KEY", "");
    expect(await voiceAcknowledgements()).toEqual([]);

    vi.stubEnv("DEEPGRAM_API_KEY", "fake-deepgram-key-for-tests");
    globalThis.assistdeskVoiceAcks = undefined;
    const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("offline"));
    // A failure isn't kept: the next call tries again.
    await expect(voiceAcknowledgements()).rejects.toThrow("offline");
    fetch.mockImplementation(async () => new Response(new Uint8Array([1, 0, 2, 0])));

    const first = await voiceAcknowledgements();
    expect(first.map((clip) => clip.text)).toEqual(VOICE_ACKNOWLEDGEMENTS);
    expect(first[0].audio).toBe(Buffer.from([1, 0, 2, 0]).toString("base64"));
    const [url, init] = fetch.mock.calls.at(-1) as [string, RequestInit];
    expect(new URL(url).searchParams.get("container")).toBe("none"); // raw PCM, played as is
    expect((init.headers as Record<string, string>).Authorization).toBe("Token fake-deepgram-key-for-tests");

    const calls = fetch.mock.calls.length;
    expect(await voiceAcknowledgements()).toBe(first);
    expect(fetch.mock.calls.length).toBe(calls);
    globalThis.assistdeskVoiceAcks = undefined;
  });

  it("UT-67.08 the pause that ends the caller's turn can be tuned, within safe bounds", () => {
    const endpointing = () => new URL(voiceConnectionUrls().listenUrl).searchParams.get("endpointing");
    vi.stubEnv("ASSISTDESK_VOICE_ENDPOINTING_MS", "300");
    expect(endpointing()).toBe("300");
    vi.stubEnv("ASSISTDESK_VOICE_ENDPOINTING_MS", "10");
    expect(endpointing()).toBe("200");
    vi.stubEnv("ASSISTDESK_VOICE_ENDPOINTING_MS", "fast");
    expect(endpointing()).toBe("200");
  });
});

describe("UT-88 voice call turn taking (M6 FE-7, FE-8): echo, pauses and interruptions", () => {
  it("UT-88.01 the agent's own voice picked up by the microphone is recognised as echo", () => {
    const spoken = "Hi there, welcome to Northwind Gadgets. How can I help you today?";
    expect(isLikelyEcho("How can I help you", spoken)).toBe(true);
    expect(isLikelyEcho("welcome to Northwind gadgets", spoken)).toBe(true);
    expect(isLikelyEcho("Okay", "Okay.")).toBe(true);
  });

  it("UT-88.02 the caller's own words are not taken for echo, even while the agent speaks", () => {
    const spoken = "Hi there, welcome to Northwind Gadgets. How can I help you today?";
    expect(isLikelyEcho("I want to know about home nursing prices", spoken)).toBe(false);
    expect(isLikelyEcho("stop, what are your opening hours", spoken)).toBe(false);
    expect(isLikelyEcho("anything", "")).toBe(false);
    expect(isLikelyEcho("", spoken)).toBe(false);
  });

  it("UT-88.03 a greeting or an unfinished phrase waits longer before the turn is sent, so the caller can go on", () => {
    expect(endOfTurnDelayMs("Hello.")).toBeGreaterThanOrEqual(1_000);
    expect(endOfTurnDelayMs("Assalam o alaikum")).toBeGreaterThanOrEqual(1_000);
    expect(endOfTurnDelayMs("I want to know about your service and")).toBeGreaterThanOrEqual(1_000);
    expect(endOfTurnDelayMs("I want to book an appointment for")).toBeGreaterThanOrEqual(1_000);
  });

  it("UT-88.04 a finished question is answered quickly; a full sentence after a short wait", () => {
    expect(endOfTurnDelayMs("How much does it cost per day?")).toBeLessThan(500);
    const sentence = endOfTurnDelayMs("I want to know about your home nursing service.");
    expect(sentence).toBeGreaterThan(endOfTurnDelayMs("How much does it cost per day?"));
    expect(sentence).toBeLessThan(1_000);
    expect(endOfTurnDelayMs("")).toBe(0);
  });

  it("UT-88.05 words are compared without case or punctuation", () => {
    expect(voiceWords("Hi there, HOW can I help?")).toEqual(["hi", "there", "how", "can", "i", "help"]);
    expect(voiceWords("I'm fine — thanks!")).toEqual(["i'm", "fine", "thanks"]);
  });
});

describe("UT-89 voice call captions follow the voice (M6 FE-6)", () => {
  const part = (text: string, startAt: number | null, endAt: number | null, complete: boolean) => ({ text, startAt, endAt, complete });

  it("UT-89.01 nothing is shown before the reply's audio starts", () => {
    expect(spokenCaption([part("We offer two services.", null, null, false)], 5)).toBe("");
    expect(spokenCaption([part("We offer two services.", 6, 8, true)], 5)).toBe("");
  });

  it("UT-89.02 the words of the part being spoken appear in step with its audio", () => {
    const groups = [part("one two three four", 10, 12, true)];
    expect(spokenCaption(groups, 10)).toBe("one");
    expect(spokenCaption(groups, 11)).toBe("one two");
    expect(spokenCaption(groups, 12)).toBe("one two three four");
  });

  it("UT-89.03 a later part waits until the earlier one has been spoken", () => {
    const groups = [part("First part here.", 0, 2, true), part("Second part.", 2, 3, true)];
    expect(spokenCaption(groups, 1.9)).not.toContain("Second");
    expect(spokenCaption(groups, 3)).toBe("First part here. Second part.");
  });

  it("UT-89.04 while a part's audio is still arriving, its words are paced at speaking speed", () => {
    // 56 characters ≈ 4 s of speech, though only 0.5 s of audio has arrived so far.
    const groups = [part("This sentence is long enough to take about four seconds.", 0, 0.5, false)];
    const words = spokenCaption(groups, 1).split(" ");
    expect(words.length).toBeGreaterThan(1);
    expect(words.length).toBeLessThan(10);
  });
});

describe("UT-89 voice call: unfinished sentences and the voice prompt (M6 FE-6)", () => {
  it("UT-89.05 a sentence ending on a word like 'and I' waits longer than a greeting", () => {
    expect(endOfTurnDelayMs("So I use the errand service, and I")).toBe(2_000);
    expect(endOfTurnDelayMs("Hello.")).toBe(1_400);
  });

  it("UT-89.06 the voice prompt greets once and copes with cut-off or misheard words", async () => {
    const { prompt } = await buildPrompt({
      agent: { provider: "Default", model: "groq/llama-3.3-70b-versatile", apiKey: null, systemPrompt: "HomeCare bot", confidenceThreshold: 0.5 },
      question: "So I use the errand service, and I",
      sources: [],
      history: [],
      channel: "VOICE",
    });

    expect(prompt.system).toContain("greet only in your first reply");
    expect(prompt.system).toContain("misheard");
  });
});

describe("UT-89 voice call captions do not re-render the whole widget (M6 FE-6)", () => {
  it("UT-89.07 the caption store tells its subscribers only when the words change", () => {
    const store = createCaptionStore();
    let calls = 0;
    const stop = store.subscribe(() => {
      calls += 1;
    });

    store.set("We offer");
    store.set("We offer");
    store.set("We offer two services.");
    expect(store.get()).toBe("We offer two services.");
    expect(calls).toBe(2);

    stop();
    store.set("");
    expect(calls).toBe(2);
  });
});
