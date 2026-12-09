"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { REPLY_STREAM_ACCEPT, isReplyStream, readReplyStream } from "@/src/lib/reply-stream-client";
import { type CaptionGroup, createCaptionStore, createPhraseChunker, endOfTurnDelayMs, isLikelyEcho, pcm16ToFloat32, speakableText, spokenCaption, voiceWords } from "@/src/lib/voice-text";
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

/**
 * Words (not the agent's own, see isLikelyEcho) heard while the agent is talking that count
 * as the caller interrupting it. Two was too few: a cough, "mm-hmm" or the agent's own voice
 * from the speakers stopped it after every few words.
 */
const BARGE_IN_WORDS = 3;
/**
 * After the agent's audio stops, the microphone can still deliver its echo: speech-to-text
 * results arrive a few hundred ms after the sound. Until then, heard words that match what
 * the agent said are ignored.
 */
const ECHO_TAIL_MS = 1_200;
/**
 * Audio is scheduled this far ahead when playback starts, so later pieces queue up without
 * gaps. If the audio still runs dry in the middle of a reply (a slow or busy computer or
 * network), the lead grows for the rest of the call, up to MAX_PLAYBACK_LEAD_S: a slightly
 * later start sounds far better than a voice that stops after every few words.
 */
const PLAYBACK_LEAD_S = 0.1;
/** Longest wait for Deepgram's "Cleared" after an interruption before audio is played again. */
const CLEAR_TIMEOUT_MS = 2_000;
const PLAYBACK_LEAD_STEP_S = 0.15;
const MAX_PLAYBACK_LEAD_S = 0.7;
/** Deepgram closes a listening connection after 10 s without audio or a KeepAlive. */
const KEEP_ALIVE_MS = 5_000;
/**
 * Deepgram's streaming speech only makes audio when it gets a Flush, and allows 20 Flushes a
 * minute. Each phrase is flushed as soon as it is sent (so the first sentence is heard while
 * the rest is still being written), keeping a margin under that limit.
 */
const MAX_FLUSHES_PER_MINUTE = 18;
/**
 * If the answer's audio hasn't started this long after the caller's turn ended, a short
 * spoken acknowledgement ("Okay.") is played, so the caller hears a response while a slow
 * answer is on its way. Never on two turns in a row. It is not counted as the answer's first
 * audio. (It used to be measured from the caller's last word, which had always passed by the
 * time the turn ended, so it played on every turn.)
 */
const ACK_AFTER_MS = 1_100;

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

/**
 * Why this browser cannot call, or null when it can. Browsers switch the microphone off
 * on a page opened over plain http (an https chat inside an http site counts too), and
 * some in-app browsers (links opened inside WhatsApp, Instagram…) have no microphone at all.
 */
export function voiceUnsupportedReason() {
  if (isVoiceSupported()) {
    return null;
  }

  if (typeof window !== "undefined" && window.isSecureContext === false) {
    return "Calls only work on a secure page. Open this website with https:// at the start of the address and try again.";
  }

  return "This browser cannot make calls. Open this website in Chrome or Safari and try again.";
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
  /**
   * A voice turn whose reply is being spoken (null otherwise): the chat holds that reply back
   * and shows the words in `captionStore` instead, so the text follows the voice. It changes
   * only when a reply starts and ends; each word goes to the store, which re-renders just the
   * caption (re-rendering the whole widget per word made the audio choppy).
   */
  const [captionTurn, setCaptionTurn] = useState<{ said: string } | null>(null);
  const [captionStore] = useState(createCaptionStore);
  const captionRef = useRef<{
    turnId: string | null;
    said: string;
    /** Parts of the reply in the order they were sent to speech (one per Flush). */
    groups: CaptionGroup[];
    /** Parts already flushed: new text starts a new part. */
    sealed: number;
    /** Parts whose audio has fully arrived ("Flushed"). */
    flushed: number;
    /** The saved reply, shown whole when it has been spoken. */
    final: string | null;
    shown: string;
    doneAt: number | null;
    timer: number | undefined;
  }>({ turnId: null, said: "", groups: [], sealed: 0, flushed: 0, final: null, shown: "", doneAt: null, timer: undefined });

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
    /** Current playback lead (seconds), see PLAYBACK_LEAD_S. */
    playbackLead: number;
    leftover: Uint8Array | null;
    discardAudio: boolean;
    discardTimer: number | undefined;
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
    /** Short spoken acknowledgements, ready to play (see ACK_AFTER_MS), and their words. */
    acks: AudioBuffer[];
    ackTexts: string[];
    lastAck: number;
    ackTimer: number | undefined;
    ackAt: number | null;
    /** An acknowledgement was played in the previous turn (never two in a row). */
    ackedLastTurn: boolean;
    /** When each recent Flush was sent (Deepgram's per-minute limit). */
    flushTimes: number[];
    /** Text was sent to speech since the last Flush. */
    unflushed: boolean;
    /** Flushes whose audio hasn't fully arrived yet ("Flushed" not received). */
    pendingFlushes: number;
    /** What the agent said recently, to recognise its own voice in the microphone. */
    recentSpoken: string;
    /** Until when heard words are checked against the agent's words (see ECHO_TAIL_MS). */
    echoTailUntil: number;
    /** Final words heard while the agent was talking, not yet enough to interrupt it. */
    overlap: string;
    /** The caller interrupted the agent in this turn: what follows is their new turn. */
    bargedIn: boolean;
    /** Waits a moment after a pause before the turn is sent (see endOfTurnDelayMs). */
    commitTimer: number | undefined;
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
    playbackLead: PLAYBACK_LEAD_S,
    leftover: null,
    discardAudio: false,
    discardTimer: undefined,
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
    ackTexts: [],
    lastAck: -1,
    ackTimer: undefined,
    ackAt: null,
    ackedLastTurn: false,
    flushTimes: [],
    unflushed: false,
    pendingFlushes: 0,
    recentSpoken: "",
    echoTailUntil: 0,
    overlap: "",
    bargedIn: false,
    commitTimer: undefined,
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

  /** Remembers what the agent says, so its echo in the microphone isn't taken for the caller. */
  const rememberSpoken = useCallback((text: string) => {
    const state = call.current;
    state.recentSpoken = `${state.recentSpoken} ${text}`.slice(-1_200);
  }, []);

  const showAgentTurn = useCallback((id: string, text: string) => {
    setTurns((current) => [...current.filter((item) => item.id !== id), ...(text ? [{ id, role: "agent" as const, text }] : [])]);
  }, []);

  /** Shows the whole reply and stops following the voice. */
  const finishCaption = useCallback(() => {
    const captions = captionRef.current;
    window.clearInterval(captions.timer);
    captions.timer = undefined;

    if (captions.turnId) {
      const whole = captions.final ?? captions.groups.map((group) => group.text).join(" ");
      showAgentTurn(captions.turnId, whole);
    }

    captions.turnId = null;
    setCaptionTurn(null);
    captionStore.set("");
  }, [captionStore, showAgentTurn]);

  /** Shows as much of the reply as has been spoken (runs every 100 ms during a reply). */
  const tickCaption = useCallback(() => {
    const captions = captionRef.current;
    const state = call.current;

    if (!captions.turnId || !state.audio) {
      return;
    }

    // No audio at all for a finished reply (speech failed): show the text anyway.
    if (
      captions.doneAt !== null &&
      state.sources.size === 0 &&
      !captions.groups.some((group) => group.startAt !== null) &&
      performance.now() - captions.doneAt > 4_000
    ) {
      finishCaption();
      return;
    }

    const text = spokenCaption(captions.groups, state.audio.currentTime);

    if (text !== captions.shown) {
      captions.shown = text;
      captionStore.set(text);
    }
  }, [captionStore, finishCaption]);

  /** Starts following the voice for a new reply. */
  const beginCaption = useCallback(
    (turnId: string, said: string) => {
      const captions = captionRef.current;
      window.clearInterval(captions.timer);
      Object.assign(captions, { turnId, said, groups: [], sealed: 0, flushed: 0, final: null, shown: "", doneAt: null });
      captions.timer = window.setInterval(tickCaption, 100);
      captionStore.set("");
      setCaptionTurn({ said });
    },
    [captionStore, tickCaption],
  );

  /** Back to "listening" only when the reply is complete and all of its audio has played. */
  const settleStatus = useCallback(() => {
    const state = call.current;

    if (state.sources.size === 0) {
      state.echoTailUntil = Math.max(state.echoTailUntil, performance.now() + ECHO_TAIL_MS);
    }

    if (state.replyDone && state.sources.size === 0 && state.pendingFlushes === 0) {
      finishCaption();

      if (state.active) {
        setStatus("listening");
      }
    }
  }, [finishCaption]);

  const stopSpeaking = useCallback(() => {
    const state = call.current;
    window.clearTimeout(state.ackTimer);
    finishCaption();

    if (state.sources.size > 0) {
      // What already came out of the speakers can still reach the microphone.
      state.echoTailUntil = performance.now() + ECHO_TAIL_MS;
    }

    state.pendingFlushes = 0;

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
      // Audio still on its way is dropped until Deepgram confirms with "Cleared". If that
      // confirmation is lost (the connection closes), the agent must not stay silent for the
      // rest of the call: the speech connection's close and a time limit end the wait too.
      state.discardAudio = true;
      state.speak.send(JSON.stringify({ type: "Clear" }));
      window.clearTimeout(state.discardTimer);
      state.discardTimer = window.setTimeout(() => {
        state.discardAudio = false;
      }, CLEAR_TIMEOUT_MS);
    }
  }, [finishCaption]);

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
      // Starting from silence, a small lead lets the next pieces arrive before this one ends
      // (otherwise each 40 ms piece could start late and the voice sounds choppy).
      let startAt = state.nextStart;

      if (startAt <= state.audio.currentTime) {
        if (state.nextStart > 0 && state.firstAudioAt !== null) {
          // Ran dry in the middle of a reply: buffer more from now on.
          state.playbackLead = Math.min(MAX_PLAYBACK_LEAD_S, state.playbackLead + PLAYBACK_LEAD_STEP_S);
        }

        startAt = state.audio.currentTime + state.playbackLead;
      }

      source.start(startAt);
      state.nextStart = startAt + buffer.duration;
      state.sources.add(source);
      // This audio belongs to the first part of the reply whose audio hasn't fully arrived.
      const captions = captionRef.current;
      const group = captions.turnId ? captions.groups[captions.flushed] : undefined;

      if (group) {
        group.startAt ??= startAt;
        group.endAt = startAt + buffer.duration;
      }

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
        settleStatus();
      };
    },
    [reportMetric, settleStatus],
  );

  /** Plays a short acknowledgement now, unless the answer has already started. */
  const playAcknowledgement = useCallback(() => {
    const state = call.current;

    if (!state.audio || state.acks.length === 0 || state.firstAudioAt !== null || state.sources.size > 0) {
      return;
    }

    // A different one each time, so it doesn't sound repetitive.
    state.lastAck = (state.lastAck + 1) % state.acks.length;
    rememberSpoken(state.ackTexts[state.lastAck] ?? "");
    const source = state.audio.createBufferSource();
    source.buffer = state.acks[state.lastAck];
    source.connect(state.audio.destination);
    const startAt = state.audio.currentTime + 0.01;
    source.start(startAt);
    // The answer is queued right after it.
    state.nextStart = startAt + source.buffer.duration;
    state.ackAt = performance.now();
    state.ackedLastTurn = true;
    state.sources.add(source);
    setStatus("speaking");
    source.onended = () => {
      state.sources.delete(source);
      settleStatus();
    };
  }, [rememberSpoken, settleStatus]);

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
            window.clearTimeout(state.discardTimer);
            state.pendingFlushes = 0;
          } else if (message.type === "Flushed") {
            // All audio for one Flush has arrived (it may still be playing).
            state.pendingFlushes = Math.max(0, state.pendingFlushes - 1);
            const captions = captionRef.current;

            if (!state.discardAudio && captions.groups[captions.flushed]) {
              captions.groups[captions.flushed].complete = true;
              captions.flushed += 1;
            }
            settleStatus();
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
          // No more audio will arrive for what was flushed (or cleared) on this connection.
          state.pendingFlushes = 0;
          state.discardAudio = false;
          settleStatus();
        }
      };
      state.speak = socket;
    },
    [playAudio, settleStatus],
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
      captionRef.current.sealed = captionRef.current.groups.length;
      state.pendingFlushes += 1;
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
      state.bargedIn = false;
      state.overlap = "";
      state.firstAudioAt = null;
      state.firstTextAt = null;
      state.firstPhraseAt = null;
      state.ackAt = null;
      state.pendingMetric = { firstAudioMs: null, messageId: null };
      setStatus("thinking");
      setTurns((current) => [...current, { id: `caller-${turn}`, role: "caller", text: said }]);
      beginCaption(agentTurnId, said);
      // Only a slow answer gets a quick "Okay." first, and never on two turns in a row.
      const ackAllowed = !state.ackedLastTurn;
      state.ackedLastTurn = false;

      if (ackAllowed) {
        state.ackTimer = window.setTimeout(() => {
          if (turn === state.turn) playAcknowledgement();
        }, ACK_AFTER_MS);
      }

      const speak = (phrase: string | null) => {
        if (phrase && turn === state.turn) {
          state.firstPhraseAt ??= performance.now();
          rememberSpoken(phrase);
          const captions = captionRef.current;

          if (captions.groups.length > captions.sealed) {
            captions.groups[captions.groups.length - 1].text += ` ${phrase}`;
          } else {
            captions.groups.push({ text: phrase, startAt: null, endAt: null, complete: false });
          }

          state.unflushed = true;
          void sendToSpeech({ type: "Speak", text: phrase });
          flushSpeech(false);
        }
      };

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

            for (const phrase of chunker.push(event.text)) {
              speak(phrase);
            }
          } else if (event.type === "reset") {
            written = "";
            chunker.reset();
            stopSpeaking();
            beginCaption(agentTurnId, said);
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

            // The text appears as it is spoken; the saved reply is shown whole at the end.
            captionRef.current.final = reply?.content ?? written;
            captionRef.current.doneAt = performance.now();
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
          settleStatus();
        }
      }
    },
    [beginCaption, ensureSpeech, flushSpeech, playAcknowledgement, rememberSpoken, reportMetric, sendToSpeech, settleStatus, stopSpeaking, voiceFetch, widgetId],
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
        window.clearTimeout(state.commitTimer);
        state.commitTimer = undefined;
        const said = state.heard.trim();
        state.heard = "";
        setInterim("");

        if (said) {
          // From the caller's last word (not from when the end of speech was confirmed), so
          // the measured latency includes the silence waited for. Deepgram's audio timestamps
          // say how far behind the audio processed so far the last word ended.
          state.committedAt = performance.now();
          const cursor = state.audioCursor;
          const gapMs = cursor && state.lastWordEnd !== null ? Math.max(0, (cursor.seconds - state.lastWordEnd) * 1000) : 0;
          state.speechEndedAt = cursor ? Math.min(state.committedAt, cursor.at - gapMs) : state.lastSpeechAt || state.committedAt;
          state.lastWordEnd = null;
          void answer(said);
        }
      };

      /** A pause was detected: the turn is sent unless the caller goes on within the delay. */
      const commitAfterPause = (alreadySilentMs: number) => {
        window.clearTimeout(state.commitTimer);

        if (!state.heard.trim()) {
          return;
        }

        const wait = Math.max(0, endOfTurnDelayMs(state.heard) - alreadySilentMs);
        state.commitTimer = window.setTimeout(commit, wait);
      };

      if (message.type === "Results") {
        const now = performance.now();
        let words = message.channel?.alternatives?.[0]?.transcript?.trim() ?? "";

        if (typeof message.start === "number" && typeof message.duration === "number") {
          state.audioCursor = { seconds: message.start + message.duration, at: now };
        }

        const playing = state.sources.size > 0;

        if (words && !state.bargedIn && (playing || now < state.echoTailUntil)) {
          // The agent's own voice from the speakers: not the caller.
          if (isLikelyEcho(words, state.recentSpoken)) {
            return;
          }

          if (playing) {
            // The caller talks over the agent. Only several real words interrupt it (barge-in);
            // a cough or "mm-hmm" doesn't.
            const overlap = `${state.overlap} ${words}`.trim();

            if (message.is_final) {
              state.overlap = overlap;
            }

            if (voiceWords(overlap).length < BARGE_IN_WORDS) {
              return;
            }

            stopSpeaking();
            state.turn += 1; // The reply being spoken is dropped.
            state.replyDone = true;
            state.bargedIn = true;
            // Words already final are part of the caller's new turn; this result's words are too.
            state.heard = `${state.heard} ${state.overlap}`.trim();
            state.overlap = "";
            words = message.is_final ? "" : words;
            setStatus("listening");
          }
        }

        if (words) {
          state.lastSpeechAt = now;
          // The caller is still talking: no end of turn yet.
          window.clearTimeout(state.commitTimer);
          state.commitTimer = undefined;
        }

        const lastWord = message.channel?.alternatives?.[0]?.words?.at(-1);

        if (message.is_final && typeof lastWord?.end === "number") {
          state.lastWordEnd = lastWord.end;
        }

        if (message.is_final) {
          if (words) {
            state.heard = `${state.heard} ${words}`.trim();
          }

          setInterim(state.heard);

          if (message.speech_final) {
            commitAfterPause(0);
          }
        } else {
          setInterim(`${state.heard} ${words}`.trim());
        }
      } else if (message.type === "UtteranceEnd" && message.last_word_end !== -1) {
        if (typeof message.last_word_end === "number") {
          state.lastWordEnd = message.last_word_end;
        }
        // About a second of silence has already passed (utterance_end_ms).
        commitAfterPause(1_000);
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
    window.clearTimeout(state.commitTimer);
    window.clearTimeout(state.discardTimer);
    state.commitTimer = undefined;
    state.discardAudio = false;
    state.acks = [];
    state.ackTexts = [];
    Object.assign(state, { recentSpoken: "", overlap: "", bargedIn: false, pendingFlushes: 0, ackedLastTurn: false, echoTailUntil: 0 });
    window.clearInterval(captionRef.current.timer);
    captionRef.current.turnId = null;
    setCaptionTurn(null);
    captionStore.set("");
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
  }, [captionStore]);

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

    const unsupported = voiceUnsupportedReason();
    if (unsupported) {
      setError(unsupported);
      setStatus("error");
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
    state.playbackLead = PLAYBACK_LEAD_S;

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
      .then((acks: { sampleRate?: number; clips?: Array<{ audio: string; text?: string }> }) => {
        if (!state.audio || !acks.clips?.length) return;
        const rate = acks.sampleRate ?? data.deepgram!.sampleRate;
        state.ackTexts = acks.clips.map((clip) => clip.text ?? "");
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

  return { status, turns, captionTurn, captionStore, interim, error, muted, lastLatencyMs, start, end, toggleMute, dismiss };
}
