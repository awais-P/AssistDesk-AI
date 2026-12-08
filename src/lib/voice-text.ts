/**
 * Voice calls (Module 6 FE-6..8): turning a streamed text reply into speech.
 * Pure functions, used in the browser and covered by unit tests.
 */

/** Text for the speech engine: Markdown, links, emojis and symbols are not read aloud. */
export function speakableText(text: string) {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "the link in the chat")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, "")
    .replace(/\*\*|__|\*|_|~~/g, "")
    .replace(/\p{Extended_Pictographic}️?/gu, "")
    .replace(/\s*\n+\s*/g, " ")
    .replace(/\s{2,}/g, " ");
}

/** Shortest phrase sent on its own: very short pieces make the voice sound choppy. */
const MIN_PHRASE = 24;
/**
 * The first phrase of a reply may be shorter: "Sure, I can help." is spoken at once instead
 * of waiting for more text, which is what the caller notices most (time to first audio).
 */
const MIN_FIRST_PHRASE = 8;
/** Longest wait for a sentence end before sending anyway (long run-on sentences). */
const MAX_PHRASE = 180;

/**
 * Collects streamed text and hands out speakable phrases as soon as a sentence or clause
 * is complete, so speech starts before the model has finished (FE-8). Phrases end at
 * ". ! ?" (or ", ; :" once long enough); `finish()` returns whatever is left.
 * With `quickStart`, the first phrase may be as short as a few words.
 */
export function createPhraseChunker({ quickStart = false }: { quickStart?: boolean } = {}) {
  let pending = "";
  let sentAny = false;

  const take = (end: number) => {
    const phrase = pending.slice(0, end);
    pending = pending.slice(end);
    return speakableText(phrase).trim();
  };

  return {
    push(text: string): string[] {
      pending += text;
      const phrases: string[] = [];

      while (pending.length > 0) {
        const min = quickStart && !sentAny ? MIN_FIRST_PHRASE : MIN_PHRASE;
        // A sentence end followed by a space (the next sentence has started).
        const sentence = /[.!?…](?=\s)/.exec(pending.slice(min - 1));
        let end = sentence ? sentence.index + min : -1;

        if (end === -1 && pending.length > MAX_PHRASE) {
          // No sentence end yet: cut after the last clause mark, or the last space.
          const window = pending.slice(0, MAX_PHRASE);
          const clause = Math.max(window.lastIndexOf(", "), window.lastIndexOf("; "), window.lastIndexOf(": "));
          end = clause > MIN_PHRASE ? clause + 1 : window.lastIndexOf(" ") > MIN_PHRASE ? window.lastIndexOf(" ") : MAX_PHRASE;
        }

        if (end === -1) {
          break;
        }

        const phrase = take(end);

        if (phrase) {
          phrases.push(phrase);
          sentAny = true;
        }
      }

      return phrases;
    },
    /** The rest of the reply, once the model has finished. */
    finish(): string | null {
      const phrase = take(pending.length);
      return phrase || null;
    },
    /** Forget everything (the caller interrupted). */
    reset() {
      pending = "";
      sentAny = false;
    },
  };
}

// ------------------------------------------------------------------ turn taking

/** Lower-case words without punctuation, for comparing what was heard with what was said. */
export function voiceWords(text: string) {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}'\s]/gu, " ")
    .split(/\s+/)
    .map((word) => word.replace(/^'+|'+$/g, ""))
    .filter(Boolean);
}

/**
 * True when what the microphone picked up is (mostly) the agent's own voice coming back
 * from the speakers: most of the heard words are words the agent has just said. Browsers'
 * echo cancellation does not reliably remove audio played with Web Audio, so without this
 * the agent "hears" itself, stops mid-sentence (barge-in) and answers its own words.
 */
export function isLikelyEcho(heard: string, spoken: string) {
  const heardWords = voiceWords(heard);
  const spokenWords = new Set(voiceWords(spoken));

  if (heardWords.length === 0 || spokenWords.size === 0) {
    return false;
  }

  const matching = heardWords.filter((word) => spokenWords.has(word)).length;
  return matching / heardWords.length >= 0.6;
}

/** A greeting on its own ("Hello.", "Hi there", "Assalam o alaikum"): the caller usually goes on. */
const OPENING_ONLY = /^(?:hi+|hello+|hey+|hiya|yo|good\s+(?:morning|afternoon|evening)|(?:as+alam+u?\s*o?\s*alaikum|as+alam+|salam+|aoa))(?:\s+(?:there|team|everyone|sir|ji))?$/;
/** Fillers that start a sentence rather than finish one. */
const TRAILING_FILLER = /(?:^|\s)(?:and|but|so|because|or|um+|uh+|er+|like|the|a|an|to|of|for|with|my|i|i'm|is|are|if|then)$/;

/**
 * How long to wait after the speech engine reports a pause before treating the caller's turn
 * as finished. People pause inside a sentence ("Hello… I want to ask about…"); answering at
 * the first short pause cut their question into pieces, each answered separately and each
 * interrupting the previous answer. New words during the wait cancel it.
 */
export function endOfTurnDelayMs(text: string) {
  const words = voiceWords(text);
  const joined = words.join(" ");

  if (words.length === 0) {
    return 0;
  }

  if (OPENING_ONLY.test(joined) || TRAILING_FILLER.test(joined)) {
    return 1_400;
  }

  if (/\?\s*$/.test(text.trim())) {
    return 350;
  }

  return words.length <= 2 ? 900 : 650;
}

/** Raw 16-bit little-endian PCM (Deepgram's linear16) to the -1..1 floats Web Audio plays. */
export function pcm16ToFloat32(buffer: ArrayBuffer) {
  const samples = new Int16Array(buffer, 0, Math.floor(buffer.byteLength / 2));
  const output = new Float32Array(samples.length);

  for (let index = 0; index < samples.length; index += 1) {
    output[index] = samples[index] / 0x8000;
  }

  return output;
}
