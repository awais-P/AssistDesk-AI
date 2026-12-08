/**
 * Voice channel (Module 6 FE-6..8, FR-16.6, M5 FE-2, M9 FE-2).
 *
 *   browser mic ──audio──▶ Deepgram speech-to-text (endpointing = end of speech, FE-7)
 *        │                       │ final transcript
 *        │                       ▼
 *        │        POST /api/widget/{id}/messages  (token streaming, the same AI pipeline)
 *        │                       │ text pieces
 *        ▼                       ▼
 *   speaker ◀──audio── Deepgram streaming text-to-speech (starts before the reply ends, FE-8)
 *
 * The browser talks to Deepgram directly with a short-lived token from this server
 * (the API key never leaves the server), so no audio passes through AssistDesk and
 * nothing adds a hop. Each call is its own VOICE conversation under the same customer.
 */

import { speakableText } from "./voice-text";

const DEEPGRAM_API = "https://api.deepgram.com/v1";
const DEEPGRAM_WS = "wss://api.deepgram.com/v1";

/** How long the browser's token may be used to open a connection (open ones stay open). */
export const VOICE_TOKEN_TTL_SECONDS = 60;
/** Text-to-speech audio format: raw 16-bit PCM, played directly with Web Audio. */
export const VOICE_SAMPLE_RATE = 24_000;

export function deepgramApiKey() {
  return process.env.DEEPGRAM_API_KEY?.trim() || null;
}

/** Voice calls need a Deepgram key on the server (speech-to-text and text-to-speech). */
export function isVoiceConfigured() {
  return Boolean(deepgramApiKey());
}

export function voiceModels() {
  return {
    speechToText: process.env.ASSISTDESK_VOICE_STT_MODEL?.trim() || "nova-3",
    textToSpeech: process.env.ASSISTDESK_VOICE_TTS_MODEL?.trim() || "aura-2-thalia-en",
  };
}

/** Silence (ms) that ends the caller's turn: 100–1000, default 200. */
export function voiceEndpointingMs() {
  const value = Number(process.env.ASSISTDESK_VOICE_ENDPOINTING_MS);
  return String(Number.isInteger(value) && value >= 100 && value <= 1000 ? value : 200);
}

/** The Deepgram addresses the browser connects to (models and settings chosen here). */
export function voiceConnectionUrls() {
  const models = voiceModels();
  const listen = new URLSearchParams({
    model: models.speechToText,
    smart_format: "true",
    interim_results: "true",
    // End of speech (VAD, FE-7): a short pause ends the caller's turn (Deepgram recommends short
    // values for chatbots; 200 ms keeps natural pauses inside a sentence). 1 s of silence
    // (Deepgram's minimum) is the backstop. Tunable with ASSISTDESK_VOICE_ENDPOINTING_MS.
    endpointing: voiceEndpointingMs(),
    utterance_end_ms: "1000",
    vad_events: "true",
  });
  const speak = new URLSearchParams({
    model: models.textToSpeech,
    encoding: "linear16",
    sample_rate: String(VOICE_SAMPLE_RATE),
  });

  return {
    listenUrl: `${DEEPGRAM_WS}/listen?${listen.toString()}`,
    speakUrl: `${DEEPGRAM_WS}/speak?${speak.toString()}`,
    sampleRate: VOICE_SAMPLE_RATE,
  };
}

/**
 * A short-lived Deepgram token for the browser (POST /v1/auth/grant). The key needs
 * "Member" permission. Throws with Deepgram's reason when refused.
 */
export async function mintVoiceToken() {
  const apiKey = deepgramApiKey();

  if (!apiKey) {
    throw new Error("Voice is not configured (DEEPGRAM_API_KEY).");
  }

  const response = await fetch(`${DEEPGRAM_API}/auth/grant`, {
    method: "POST",
    headers: { Authorization: `Token ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ttl_seconds: VOICE_TOKEN_TTL_SECONDS }),
    signal: AbortSignal.timeout(10_000),
  });
  const data = (await response.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    err_msg?: string;
    message?: string;
  };

  if (!response.ok || !data.access_token) {
    throw new Error(`Deepgram refused the voice token (${response.status}): ${data.err_msg ?? data.message ?? "no token"}`);
  }

  return { accessToken: data.access_token, expiresIn: data.expires_in ?? VOICE_TOKEN_TTL_SECONDS };
}

/**
 * Transcribes a recorded voice note / audio buffer (e.g. WhatsApp inbound voice note)
 * via Deepgram's pre-recorded STT endpoint. Returns null if voice is unconfigured or fails.
 */
export async function transcribeAudioBuffer(
  bytes: Buffer | Uint8Array,
  mimeType = "audio/ogg",
): Promise<string | null> {
  const apiKey = deepgramApiKey();

  if (!apiKey || bytes.byteLength === 0) {
    return null;
  }

  const cleanMime = mimeType.split(";")[0].trim() || "audio/ogg";
  const params = new URLSearchParams({
    model: voiceModels().speechToText,
    smart_format: "true",
  });

  const response = await fetch(`${DEEPGRAM_API}/listen?${params.toString()}`, {
    method: "POST",
    headers: {
      Authorization: `Token ${apiKey}`,
      "Content-Type": cleanMime,
    },
    body: new Uint8Array(bytes),
    signal: AbortSignal.timeout(25_000),
  });

  if (!response.ok) {
    return null;
  }

  const data = (await response.json().catch(() => null)) as {
    results?: {
      channels?: Array<{
        alternatives?: Array<{ transcript?: string }>;
      }>;
    };
  } | null;

  const transcript =
    data?.results?.channels?.[0]?.alternatives?.[0]?.transcript?.trim() || null;
  return transcript;
}

/**
 * Synthesizes an outbound voice note (MP3) via Deepgram TTS so WhatsApp voice-note
 * conversations can reply with playable audio alongside text.
 */
export async function synthesizeVoiceNoteBuffer(text: string): Promise<{
  bytes: Buffer;
  mimeType: string;
  fileName: string;
} | null> {
  const apiKey = deepgramApiKey();
  const cleanText = speakableText(text).trim().slice(0, 1800);

  if (!apiKey || !cleanText) {
    return null;
  }

  const params = new URLSearchParams({
    model: voiceModels().textToSpeech,
    encoding: "mp3",
  });

  const response = await fetch(`${DEEPGRAM_API}/speak?${params.toString()}`, {
    method: "POST",
    headers: {
      Authorization: `Token ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ text: cleanText }),
    signal: AbortSignal.timeout(25_000),
  });

  if (!response.ok) {
    return null;
  }

  const bytes = Buffer.from(await response.arrayBuffer());

  if (bytes.byteLength === 0) {
    return null;
  }

  return {
    bytes,
    mimeType: "audio/mpeg",
    fileName: "reply-voice-note.mp3",
  };
}

/**
 * Short spoken acknowledgements ("Okay.") for a call. If the answer's audio hasn't started
 * shortly after the caller stops, one is played at once, so the caller hears a response
 * while the real answer is on its way (perceived latency). Rendered once per server process
 * with Deepgram's REST speech API and kept in memory, so calls don't pay for them again.
 */
export const VOICE_ACKNOWLEDGEMENTS = ["Okay.", "Sure.", "One moment."];

export type RenderedAck = { text: string; audio: string };

declare global {
  var assistdeskVoiceAcks: Map<string, Promise<RenderedAck[]>> | undefined;
}

async function renderSpeech(text: string, model: string, apiKey: string) {
  const query = new URLSearchParams({ model, encoding: "linear16", sample_rate: String(VOICE_SAMPLE_RATE), container: "none" });
  const response = await fetch(`${DEEPGRAM_API}/speak?${query.toString()}`, {
    method: "POST",
    headers: { Authorization: `Token ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    throw new Error(`Deepgram speech failed (${response.status}).`);
  }

  return Buffer.from(await response.arrayBuffer()).toString("base64");
}

/** The acknowledgements as raw 16-bit PCM (base64), at the call's sample rate. */
export async function voiceAcknowledgements(): Promise<RenderedAck[]> {
  const apiKey = deepgramApiKey();

  if (!apiKey) {
    return [];
  }

  const model = voiceModels().textToSpeech;
  const cache = (globalThis.assistdeskVoiceAcks ??= new Map());
  let rendered = cache.get(model);

  if (!rendered) {
    rendered = Promise.all(VOICE_ACKNOWLEDGEMENTS.map(async (text) => ({ text, audio: await renderSpeech(text, model, apiKey) })));
    cache.set(model, rendered);
    // A failure isn't kept: the next call tries again.
    rendered.catch(() => cache.delete(model));
  }

  return rendered;
}
