"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { REPLY_STREAM_ACCEPT, isReplyStream, readReplyStream } from "@/src/lib/reply-stream-client";
import { createPhraseChunker, pcm16ToFloat32, speakableText } from "@/src/lib/voice-text";
import { WIDGET_SESSION_HEADER, WIDGET_TOKEN_HEADER } from "@/src/lib/widget-constants";

/**
 * A voice call in the website widget (Module 6 FE-6..8, FR-16.6).
 *
 *   microphone ─▶ Deepgram speech-to-text (end of speech = VAD/endpointing, FE-7)
 *   final words ─▶ POST /messages (streamed AI reply, same pipeline as the chat)
 *   reply pieces ─▶ phrases ─▶ Deepgram streaming speech (starts before the reply ends, FE-8)
 *   audio ─▶ Web Audio, back to back; the caller can talk over it (barge-in)
 *
 * Latency (FE-6): from the end of the caller's speech to the first audio of the reply,
 * measured here and reported to the server for Analytics.
 */

export type VoiceCallStatus = "idle" | "connecting" | "listening" | "thinking" | "speaking" | "ended" | "error";

export type VoiceTurn = { id: string; role: "caller" | "agent"; text: string };

type DeepgramConnection = { accessToken: string; listenUrl: string; speakUrl: string; sampleRate: number };

type VoiceIdentity = { name: string; email: string; phone: string; visitorId: string | null };

type StartResponse = { error?: string; sessionToken?: string; deepgram?: DeepgramConnection };

/** Words while the agent is talking that count as the caller interrupting it. */
const BARGE_IN_WORDS = 2;
/** Deepgram closes a listening connection after 10 s without audio or a KeepAlive. */
const KEEP_ALIVE_MS = 5_000;
/**
 * Deepgram's streaming speech only makes audio when it gets a Flush, and allows 20 Flushes a
 * minute. Each phrase is flushed as soon as it is sent (so the first sentence is heard while
 * the rest is still being written), keeping a margin under that limit.
 */
const MAX_FLUSHES_PER_MINUTE = 18;
/**
 * If the answer's audio hasn't started this long after the caller stopped, a short spoken
 * acknowledgement ("Okay.") is played at once, so the caller hears a response while the
 * answer is on its way. It is not counted as the answer's first audio.
 */
const ACK_AFTER_MS = 300;

const INPUT_PCM_RATE = 16_000;

function downsampleToPcm16(input: Float32Array, inputSampleRate: number, targetSampleRate = INPUT_PCM_RATE) {
  if (targetSampleRate >= inputSampleRate) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i += 1) {
      const sample = Math.max(-1, Math.min(1, input[i]));
      out[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
    }
    return out.buffer;
  }

  const ratio = inputSampleRate / targetSampleRate;
  const newLength = Math.max(1, Math.round(input.length / ratio));
  const out = new Int16Array(newLength);

  for (let i = 0; i < newLength; i += 1) {
    const idx = Math.min(input.length - 1, Math.floor(i * ratio));
    const sample = Math.max(-1, Math.min(1, input[idx]));
    out[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }

  return out.buffer;
}

function appendPcmQuery(listenUrl: string, sampleRate: number) {
  try {
    const url = new URL(listenUrl);
    url.searchParams.set("encoding", "linear16");
    url.searchParams.set("sample_rate", String(sampleRate));
    url.searchParams.set("channels", "1");
    return url.toString();
  } catch {
    const sep = listenUrl.includes("?") ? "&" : "?";
    return `${listenUrl}${sep}encoding=linear16&sample_rate=${sampleRate}&channels=1`;
  }
}

export function isVoiceSupported() {
  return (
    typeof window !== "undefined" &&
    typeof WebSocket !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) !== "undefined"
  );
}

export function useVoiceCall({
  widgetId,
  widgetToken,
  identity,
  chatSessionToken,
}: {
  widgetId: string;
  widgetToken: string;
  identity: VoiceIdentity;
  chatSessionToken: string | null;
}) {
  const [status, setStatus] = useState<VoiceCallStatus>("idle");
  const [turns, setTurns] = useState<VoiceTurn[]>([]);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState("");
  const [muted, setMuted] = useState(false);
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null);

  // Everything the call needs between events lives in refs (no re-render per audio frame).
  const call = useRef<{
    active: boolean;
    sessionToken: string | null;
    connection: DeepgramConnection | null;
    stream: MediaStream | null;
    recorder: MediaRecorder | null;
    micSource: MediaStreamAudioSourceNode | null;
    micProcessor: ScriptProcessorNode | null;
    micMuteGain: GainNode | null;
    usingRawPcm: boolean;
    /** Audio recorded while the speech-to-text connection was still opening. */
    pendingAudio: Array<Blob | ArrayBuffer>;
    listen: WebSocket | null;
    speak: WebSocket | null;
    speakQueue: string[];
    audio: AudioContext | null;
    sources: Set<AudioBufferSourceNode>;
    nextStart: number;
    leftover: Uint8Array | null;
    discardAudio: boolean;
    keepAlive: number | undefined;
    heard: string;
    turn: number;
    speechEndedAt: number;
    /** When words were last heard from the caller (their speech ended about then). */
    lastSpeechAt: number;
    /** When the end of the caller's turn was confirmed and the question was sent. */
    committedAt: number;
    /** Where Deepgram is in the call's audio (seconds) and when that was reported, to place
     * the caller's last word in time: speech ended `cursor - lastWordEnd` seconds earlier. */
    audioCursor: { seconds: number; at: number } | null;
    lastWordEnd: number | null;
    /** Steps of the current turn, for the latency breakdown. */
    firstTextAt: number | null;
    firstPhraseAt: number | null;
    /** Short spoken acknowledgements, ready to play (see ACK_AFTER_MS). */
    acks: AudioBuffer[];
    lastAck: number;
    ackTimer: number | undefined;
    ackAt: number | null;
    /** When each recent Flush was sent (Deepgram's per-minute limit). */
    flushTimes: number[];
    /** Text was sent to speech since the last Flush. */
    unflushed: boolean;
    firstAudioAt: number | null;
    replyDone: boolean;
    pendingMetric: { firstAudioMs: number | null; messageId: string | null };
  }>({
    active: false,
    sessionToken: null,
    connection: null,
    stream: null,
    recorder: null,
    micSource: null,
    micProcessor: null,
    micMuteGain: null,
    usingRawPcm: false,
    pendingAudio: [],
    listen: null,
    speak: null,
    speakQueue: [],
    audio: null,
    sources: new Set(),
    nextStart: 0,
    leftover: null,
    discardAudio: false,
    keepAlive: undefined,
    heard: "",
    turn: 0,
    speechEndedAt: 0,
    lastSpeechAt: 0,
    committedAt: 0,
    audioCursor: null,
    lastWordEnd: null,
    firstTextAt: null,
    firstPhraseAt: null,
    acks: [],
    lastAck: -1,
    ackTimer: undefined,
    ackAt: null,
    flushTimes: [],
    unflushed: false,
    firstAudioAt: null,
    replyDone: true,
    pendingMetric: { firstAudioMs: null, messageId: null },
  });
  const identityRef = useRef(identity);
  identityRef.current = identity;

  const voiceFetch = useCallback(
    (path: string, init: RequestInit) =>
      fetch(path, {
        ...init,
        headers: {
          ...(init.headers ?? {}),
          "Content-Type": "application/json",
          [WIDGET_TOKEN_HEADER]: widgetToken,
          ...(call.current.sessionToken ? { [WIDGET_SESSION_HEADER]: call.current.sessionToken } : {}),
        },
      }),
    [widgetToken],
  );

  const voiceAction = useCallback(
    (body: Record<string, unknown>) =>
      voiceFetch(`/api/widget/${widgetId}/voice`, { method: "POST", body: JSON.stringify(body) }),
    [voiceFetch, widgetId],
  );

  /** Sends the measured time to the first audio once both it and the reply's id are known. */
  const reportMetric = useCallback(() => {
    const metric = call.current.pendingMetric;

    if (metric.firstAudioMs !== null && metric.messageId) {
      void voiceAction({ action: "metrics", messageId: metric.messageId, firstAudioMs: metric.firstAudioMs }).catch(() => undefined);
      call.current.pendingMetric = { firstAudioMs: null, messageId: null };
    }
  }, [voiceAction]);

  // ------------------------------------------------------------------ speaking

  const stopSpeaking = useCallback(() => {
    const state = call.current;
    window.clearTimeout(state.ackTimer);

    for (const source of state.sources) {
      try {
        source.stop();
      } catch {
        // Already stopped.
      }
    }

    state.sources.clear();
    state.nextStart = 0;
    state.leftover = null;
    state.speakQueue = [];

    if (state.speak?.readyState === WebSocket.OPEN) {
      // Audio still on its way is dropped until Deepgram confirms with "Cleared".
      state.discardAudio = true;
      state.speak.send(JSON.stringify({ type: "Clear" }));
    }
  }, []);

  const playAudio = useCallback(
    (data: ArrayBuffer) => {
      const state = call.current;

      if (!state.audio || state.discardAudio || !state.connection) {
        return;
      }

      // A sample can be split between two frames: keep the odd byte for the next one.
      let bytes = new Uint8Array(data);

      if (state.leftover) {
        const joined = new Uint8Array(state.leftover.length + bytes.length);
        joined.set(state.leftover);
        joined.set(bytes, state.leftover.length);
        bytes = joined;
        state.leftover = null;
      }

      if (bytes.length % 2 === 1) {
        state.leftover = bytes.slice(-1);
        bytes = bytes.slice(0, -1);
      }

      if (bytes.length === 0) {
        return;
      }

      const samples = pcm16ToFloat32(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
      const buffer = state.audio.createBuffer(1, samples.length, state.connection.sampleRate);
      buffer.getChannelData(0).set(samples);
      const source = state.audio.createBufferSource();
      source.buffer = buffer;
      source.connect(state.audio.destination);
      const startAt = Math.max(state.audio.currentTime + 0.01, state.nextStart);
      source.start(startAt);
      state.nextStart = startAt + buffer.duration;
      state.sources.add(source);

      if (state.firstAudioAt === null) {
        // Latency as the caller hears it: until this audio actually starts playing.
        state.firstAudioAt = performance.now() + Math.max(0, startAt - state.audio.currentTime) * 1000;
        const firstAudioMs = Math.round(state.firstAudioAt - state.speechEndedAt);
        const since = (at: number | null) => (at === null ? "?" : Math.round(at - state.committedAt));
        console.info(
          `[voice] first audio ${firstAudioMs} ms after the caller's last word; after the turn ended: first text ${since(state.firstTextAt)} ms, first phrase ${since(state.firstPhraseAt)} ms, first audio ${since(state.firstAudioAt)} ms${state.ackAt === null ? "" : `; acknowledgement played ${Math.round(state.ackAt - state.speechEndedAt)} ms after the last word`}`,
        );
        setLastLatencyMs(firstAudioMs);
        state.pendingMetric.firstAudioMs = firstAudioMs;
        reportMetric();
      }

      setStatus("speaking");
      source.onended = () => {
        state.sources.delete(source);

        if (state.sources.size === 0 && state.replyDone && state.active) {
          setStatus("listening");
        }
      };
    },
    [reportMetric],
  );

  /** Plays a short acknowledgement now, unless the answer has already started. */
  const playAcknowledgement = useCallback(() => {
    const state = call.current;

    if (!state.audio || state.acks.length === 0 || state.firstAudioAt !== null || state.sources.size > 0) {
      return;
    }

    // A different one each time, so it doesn't sound repetitive.
    state.lastAck = (state.lastAck + 1) % state.acks.length;
    const source = state.audio.createBufferSource();
    source.buffer = state.acks[state.lastAck];
    source.connect(state.audio.destination);
    const startAt = state.audio.currentTime + 0.01;
    source.start(startAt);
    // The answer is queued right after it.
    state.nextStart = startAt + source.buffer.duration;
    state.ackAt = performance.now();
    state.sources.add(source);
    setStatus("speaking");
    source.onended = () => {
      state.sources.delete(source);

      if (state.sources.size === 0 && state.replyDone && state.active) {
        setStatus("listening");
      }
    };
  }, []);

  const openSpeech = useCallback(
    (connection: DeepgramConnection) => {
      const state = call.current;
      const socket = new WebSocket(connection.speakUrl, ["bearer", connection.accessToken]);
      socket.binaryType = "arraybuffer";
      socket.onopen = () => {
        for (const message of state.speakQueue.splice(0)) {
          socket.send(message);
        }
      };
      socket.onmessage = (event) => {
        if (typeof event.data !== "string") {
          playAudio(event.data as ArrayBuffer);
          return;
        }

        try {
          const message = JSON.parse(event.data) as { type?: string; description?: string };

          if (message.type === "Cleared") {
            state.discardAudio = false;
          } else if (message.type === "Warning") {
            console.warn("[voice] speech:", message.description);
          }
        } catch {
          // Not JSON: ignored.
        }
      };
      socket.onclose = () => {
        if (state.speak === socket) {
          state.speak = null;
        }
      };
      state.speak = socket;
    },
    [playAudio],
  );

  /**
   * Makes sure the speech connection is open or opening. Idle connections are closed by
   * Deepgram; a new one needs a fresh token, so this is started as soon as a turn begins,
   * in parallel with the AI's reply, instead of when the first phrase is ready.
   */
  const reopening = useRef<Promise<void> | null>(null);
  const ensureSpeech = useCallback(() => {
    const state = call.current;

    if (state.speak?.readyState === WebSocket.OPEN || state.speak?.readyState === WebSocket.CONNECTING) {
      return Promise.resolve();
    }

    reopening.current ??= (async () => {
      try {
        const response = await voiceAction({ action: "token" });
        const data = (await response.json().catch(() => ({}))) as { deepgram?: DeepgramConnection };

        if (data.deepgram && state.active) {
          state.connection = data.deepgram;
          openSpeech(data.deepgram);
        }
      } finally {
        reopening.current = null;
      }
    })();

    return reopening.current;
  }, [openSpeech, voiceAction]);

  /** Sends a message to the speech connection; it is queued while the connection opens. */
  const sendToSpeech = useCallback(
    async (message: Record<string, unknown>) => {
      const state = call.current;
      const payload = JSON.stringify(message);

      if (state.speak?.readyState === WebSocket.OPEN) {
        state.speak.send(payload);
        return;
      }

      state.speakQueue.push(payload);
      await ensureSpeech();
    },
    [ensureSpeech],
  );

  /** Asks Deepgram to speak what it has so far, within its per-minute Flush limit. */
  const flushSpeech = useCallback(
    (force: boolean) => {
      const state = call.current;
      const now = Date.now();
      state.flushTimes = state.flushTimes.filter((at) => now - at < 60_000);

      if (!state.unflushed || (!force && state.flushTimes.length >= MAX_FLUSHES_PER_MINUTE)) {
        return;
      }

      state.flushTimes.push(now);
      state.unflushed = false;
      void sendToSpeech({ type: "Flush" });
    },
    [sendToSpeech],
  );

  // ------------------------------------------------------------------ a turn

  const answer = useCallback(
    async (said: string) => {
      const state = call.current;
      const turn = (state.turn += 1);
      const agentTurnId = `agent-${turn}`;
      const chunker = createPhraseChunker({ quickStart: true });
      let written = "";

      stopSpeaking();
      // Reconnect speech now (if Deepgram closed it) while the AI is still thinking.
      void ensureSpeech();
      state.replyDone = false;
      state.firstAudioAt = null;
      state.firstTextAt = null;
      state.firstPhraseAt = null;
      state.ackAt = null;
      state.pendingMetric = { firstAudioMs: null, messageId: null };
      setStatus("thinking");
      setTurns((current) => [...current, { id: `caller-${turn}`, role: "caller", text: said }]);
      // A slow answer gets a quick "Okay." first (measured from when the caller stopped).
      const ackDelay = Math.max(0, ACK_AFTER_MS - (performance.now() - state.speechEndedAt));
      state.ackTimer = window.setTimeout(() => {
        if (turn === state.turn) playAcknowledgement();
      }, ackDelay);

      const speak = (phrase: string | null) => {
        if (phrase && turn === state.turn) {
          state.firstPhraseAt ??= performance.now();
          state.unflushed = true;
          void sendToSpeech({ type: "Speak", text: phrase });
          flushSpeech(false);
        }
      };
      const showReply = (text: string) =>
        setTurns((current) => [...current.filter((item) => item.id !== agentTurnId), ...(text ? [{ id: agentTurnId, role: "agent" as const, text }] : [])]);

      try {
        const identityNow = identityRef.current;
        const response = await voiceFetch(`/api/widget/${widgetId}/messages`, {
          method: "POST",
          headers: { Accept: REPLY_STREAM_ACCEPT },
          body: JSON.stringify({
            message: said,
            voice: true,
            customerName: identityNow.name,
            customerEmail: identityNow.email,
            customerPhone: identityNow.phone,
            visitorId: identityNow.visitorId,
          }),
        });

        if (!isReplyStream(response) || !response.body) {
          const data = (await response.json().catch(() => ({}))) as { error?: string };
          setError(data.error ?? "The assistant could not answer. Please try again.");
          setStatus("listening");
          return;
        }

        await readReplyStream(response.body, (event) => {
          if (turn !== state.turn) {
            return; // The caller already said something new: this reply is not spoken.
          }

          if (event.type === "start" && typeof event.sessionToken === "string") {
            state.sessionToken = event.sessionToken; // The call had timed out: a new one started.
          } else if (event.type === "delta" && typeof event.text === "string") {
            state.firstTextAt ??= performance.now();
            written += event.text;
            showReply(written);

            for (const phrase of chunker.push(event.text)) {
              speak(phrase);
            }
          } else if (event.type === "reset") {
            written = "";
            chunker.reset();
            showReply("");
            stopSpeaking();
          } else if (event.type === "done") {
            const messages = (event.messages as Array<{ id: string; sender: string; content: string }> | undefined) ?? [];
            const reply = messages.find((message) => message.sender === "AI") ?? messages.find((message) => message.sender === "SYSTEM");

            if (!written && reply) {
              // Not streamed (a notice, or the knowledge-base fallback): speak it whole.
              written = reply.content;
              speak(speakableText(reply.content));
            } else {
              speak(chunker.finish());
            }

            showReply(reply?.content ?? written);
            // Whatever was not flushed yet (over the per-minute limit) is spoken now.
            flushSpeech(true);
            state.pendingMetric.messageId = reply?.sender === "AI" ? reply.id : null;
            reportMetric();
          } else if (event.type === "error") {
            setError(typeof event.error === "string" ? event.error : "The assistant could not answer.");
          }
        });
      } catch {
        setError("The connection dropped. Please try again.");
      } finally {
        if (turn === state.turn) {
          state.replyDone = true;

          if (state.sources.size === 0 && state.active) {
            setStatus("listening");
          }
        }
      }
    },
    [ensureSpeech, flushSpeech, playAcknowledgement, reportMetric, sendToSpeech, stopSpeaking, voiceFetch, widgetId],
  );

  // ------------------------------------------------------------------ listening

  const handleTranscript = useCallback(
    (raw: string) => {
      const state = call.current;
      let message: {
        type?: string;
        is_final?: boolean;
        speech_final?: boolean;
        last_word_end?: number;
        start?: number;
        duration?: number;
        channel?: { alternatives?: Array<{ transcript?: string; words?: Array<{ end?: number }> }> };
      };

      try {
        message = JSON.parse(raw);
      } catch {
        return;
      }

      const commit = () => {
        const said = state.heard.trim();
        state.heard = "";
        setInterim("");

        if (said) {
          // From the caller's last word (not from when the end of speech was confirmed), so
          // the measured latency includes the silence Deepgram waits for. Deepgram's audio
          // timestamps say how far behind the audio processed so far the last word ended.
          state.committedAt = performance.now();
          const cursor = state.audioCursor;
          const gapMs = cursor && state.lastWordEnd !== null ? Math.max(0, (cursor.seconds - state.lastWordEnd) * 1000) : 0;
          state.speechEndedAt = cursor ? Math.min(state.committedAt, cursor.at - gapMs) : state.lastSpeechAt || state.committedAt;
          state.lastWordEnd = null;
          void answer(said);
        }
      };

      if (message.type === "Results") {
        const words = message.channel?.alternatives?.[0]?.transcript?.trim() ?? "";

        if (words) {
          state.lastSpeechAt = performance.now();
        }

        if (typeof message.start === "number" && typeof message.duration === "number") {
          state.audioCursor = { seconds: message.start + message.duration, at: performance.now() };
        }

        const lastWord = message.channel?.alternatives?.[0]?.words?.at(-1);

        if (message.is_final && typeof lastWord?.end === "number") {
          state.lastWordEnd = lastWord.end;
        }

        // The caller talks over the agent: stop speaking at once (barge-in).
        if (words.split(/\s+/).filter(Boolean).length >= BARGE_IN_WORDS && state.sources.size > 0) {
          stopSpeaking();
          state.turn += 1; // The reply being spoken is dropped.
          setStatus("listening");
        }

        if (message.is_final) {
          if (words) {
            state.heard = `${state.heard} ${words}`.trim();
          }

          setInterim(state.heard);

          if (message.speech_final) {
            commit();
          }
        } else {
          setInterim(`${state.heard} ${words}`.trim());
        }
      } else if (message.type === "UtteranceEnd" && message.last_word_end !== -1) {
        if (typeof message.last_word_end === "number") {
          state.lastWordEnd = message.last_word_end;
        }
        commit();
      }
    },
    [answer, stopSpeaking],
  );

  // ------------------------------------------------------------------ start / end

  const cleanUp = useCallback(() => {
    const state = call.current;
    state.active = false;
    window.clearInterval(state.keepAlive);
    window.clearTimeout(state.ackTimer);
    state.acks = [];

    try {
      state.micProcessor?.disconnect();
      state.micSource?.disconnect();
      state.micMuteGain?.disconnect();
    } catch {
      // Already disconnected.
    }

    try {
      if (state.recorder && state.recorder.state !== "inactive") state.recorder.stop();
    } catch {
      // Already stopped.
    }

    state.stream?.getTracks().forEach((track) => track.stop());

    if (state.listen?.readyState === WebSocket.OPEN) {
      state.listen.send(JSON.stringify({ type: "CloseStream" }));
    }

    if (state.speak?.readyState === WebSocket.OPEN) {
      state.speak.send(JSON.stringify({ type: "Close" }));
    }

    state.listen?.close();
    state.speak?.close();

    for (const source of state.sources) {
      try {
        source.stop();
      } catch {
        // Already stopped.
      }
    }

    void state.audio?.close().catch(() => undefined);
    Object.assign(state, { listen: null, speak: null, recorder: null, micSource: null, micProcessor: null, micMuteGain: null, usingRawPcm: false, stream: null, audio: null, speakQueue: [], pendingAudio: [], heard: "" });
    state.sources.clear();
  }, []);

  const end = useCallback(async () => {
    const wasActive = call.current.active;
    cleanUp();
    setInterim("");
    setStatus("ended");

    if (wasActive && call.current.sessionToken) {
      await voiceAction({ action: "end" }).catch(() => undefined);
    }
  }, [cleanUp, voiceAction]);

  const start = useCallback(async () => {
    const state = call.current;

    if (state.active) {
      return;
    }

    setError("");
    setTurns([]);
    setInterim("");
    setLastLatencyMs(null);
    setMuted(false);
    setStatus("connecting");
    state.sessionToken = null;
    state.turn = 0;

    try {
      // Created inside the click, so browsers allow it to play sound.
      const AudioContextClass = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      state.audio = new AudioContextClass();
      state.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });

      // Capture cross-browser uncompressed 16-bit PCM via Web Audio so Firefox/Safari never
      // require container codec downloads or MediaRecorder MIME fallback quirks.
      await state.audio.resume().catch(() => undefined);
      state.pendingAudio = [];
      state.usingRawPcm = false;

      if (typeof state.audio.createMediaStreamSource === "function" && typeof state.audio.createScriptProcessor === "function") {
        const source = state.audio.createMediaStreamSource(state.stream);
        const processor = state.audio.createScriptProcessor(2048, 1, 1);
        const muteGain = state.audio.createGain();
        muteGain.gain.value = 0;

        processor.onaudioprocess = (event) => {
          const channel = event.inputBuffer.getChannelData(0);
          const pcmBuffer = downsampleToPcm16(channel, state.audio?.sampleRate ?? INPUT_PCM_RATE, INPUT_PCM_RATE);

          if (state.listen?.readyState === WebSocket.OPEN) {
            state.listen.send(pcmBuffer);
          } else {
            state.pendingAudio.push(pcmBuffer);
          }
        };

        source.connect(processor);
        processor.connect(muteGain);
        muteGain.connect(state.audio.destination);
        state.micSource = source;
        state.micProcessor = processor;
        state.micMuteGain = muteGain;
        state.usingRawPcm = true;
      } else {
        const recorder = new MediaRecorder(state.stream);
        recorder.ondataavailable = (event) => {
          if (event.data.size === 0) {
            return;
          }

          if (state.listen?.readyState === WebSocket.OPEN) {
            state.listen.send(event.data);
          } else {
            state.pendingAudio.push(event.data);
          }
        };
        recorder.start(100);
        state.recorder = recorder;
      }
    } catch {
      cleanUp();
      setError("Microphone access was blocked. Allow it in your browser to call.");
      setStatus("error");
      return;
    }

    const identityNow = identityRef.current;
    const response = await voiceAction({
      action: "start",
      chatSessionToken,
      customerName: identityNow.name,
      customerEmail: identityNow.email,
      customerPhone: identityNow.phone,
      visitorId: identityNow.visitorId,
    }).catch(() => null);
    const data = (await response?.json().catch(() => ({}))) as StartResponse | undefined;

    if (!response?.ok || !data?.sessionToken || !data.deepgram) {
      cleanUp();
      setError(data?.error ?? "The call could not be connected. Please try again.");
      setStatus("error");
      return;
    }

    state.active = true;
    state.sessionToken = data.sessionToken;
    state.connection = data.deepgram;

    // Speech is opened right away, so the first reply doesn't wait for a connection.
    openSpeech(data.deepgram);

    // The acknowledgements are fetched in the background; the call works without them.
    void voiceAction({ action: "acks" })
      .then((response) => response.json())
      .then((acks: { sampleRate?: number; clips?: Array<{ audio: string }> }) => {
        if (!state.audio || !acks.clips?.length) return;
        const rate = acks.sampleRate ?? data.deepgram!.sampleRate;
        state.acks = acks.clips.map((clip) => {
          const binary = atob(clip.audio);
          const bytes = new Uint8Array(binary.length);
          for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
          const samples = pcm16ToFloat32(bytes.buffer);
          const buffer = state.audio!.createBuffer(1, samples.length, rate);
          buffer.getChannelData(0).set(samples);
          return buffer;
        });
      })
      .catch(() => undefined);

    const listenUrl = state.usingRawPcm
      ? appendPcmQuery(data.deepgram.listenUrl, INPUT_PCM_RATE)
      : data.deepgram.listenUrl;
    const listen = new WebSocket(listenUrl, ["bearer", data.deepgram.accessToken]);
    state.listen = listen;
    listen.onmessage = (event) => {
      if (typeof event.data === "string") handleTranscript(event.data);
    };
    listen.onerror = () => setError("The voice connection had a problem.");
    listen.onclose = () => {
      if (state.active && state.listen === listen) {
        setError("The call was disconnected.");
        void end();
      }
    };
    listen.onopen = () => {
      for (const chunk of state.pendingAudio.splice(0)) {
        listen.send(chunk);
      }

      state.keepAlive = window.setInterval(() => {
        if (listen.readyState === WebSocket.OPEN) listen.send(JSON.stringify({ type: "KeepAlive" }));
      }, KEEP_ALIVE_MS);
      setStatus("listening");
    };
  }, [chatSessionToken, cleanUp, end, handleTranscript, openSpeech, voiceAction]);

  const toggleMute = useCallback(() => {
    setMuted((current) => {
      const next = !current;
      call.current.stream?.getAudioTracks().forEach((track) => {
        track.enabled = !next;
      });
      return next;
    });
  }, []);

  /** Closes the panel of a call that has ended (or failed to start). */
  const dismiss = useCallback(() => {
    if (!call.current.active) {
      setStatus("idle");
      setError("");
    }
  }, []);

  // Leaving the page ends the call.
  useEffect(() => () => cleanUp(), [cleanUp]);

  return { status, turns, interim, error, muted, lastLatencyMs, start, end, toggleMute, dismiss };
}
