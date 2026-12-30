/**
 * BISVEDA — Text-to-speech (lib/voice/tts.ts, P11.3)
 *
 * Reads answers aloud with a natural Indian voice from /api/tts, and falls back to the voices installed on
 * the device (speechSynthesis) when that service is missing, fails or has no voice for the language. For those:
 *  - waits for the (asynchronously loaded) voice list and picks a real voice for the reply language;
 *  - cleans the text (no [S1], markdown, emoji or URLs read out);
 *  - speaks in sentence-sized chunks, because Chrome silently stops long utterances after ~15 s;
 *  - only one thing speaks at a time, and a new speak() cleanly replaces the previous one.
 *
 * Client-side only. Every function is safe to call during SSR (it just reports "unsupported").
 */

export type SpeakResult =
  | { ok: true; interrupted?: boolean }
  | { ok: false; reason: "unsupported" | "no_voice" | "error"; language?: string };

const BCP47: Record<string, string> = {
  en: "en-IN",
  hi: "hi-IN",
  mr: "mr-IN",
  ta: "ta-IN",
  te: "te-IN",
  bn: "bn-IN",
  gu: "gu-IN",
  kn: "kn-IN",
  ml: "ml-IN",
  pa: "pa-IN",
  or: "or-IN",
  ur: "ur-IN",
  as: "as-IN",
};

/** Languages whose voices are close enough to stand in for one another when the exact voice is missing. */
const VOICE_STAND_INS: Record<string, string[]> = {
  mr: ["hi"],
  as: ["bn"],
  pa: ["hi"],
  gu: ["hi"],
};

const LANGUAGE_LABELS: Record<string, string> = {
  hi: "Hindi",
  mr: "Marathi",
  ta: "Tamil",
  te: "Telugu",
  bn: "Bengali",
  gu: "Gujarati",
  kn: "Kannada",
  ml: "Malayalam",
  pa: "Punjabi",
  or: "Odia",
  ur: "Urdu",
  as: "Assamese",
  en: "English",
};

export function languageLabel(tag: string | undefined): string {
  const base = (tag || "en").split("-")[0].toLowerCase();
  return LANGUAGE_LABELS[base] || base;
}

export function isTtsSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
}

/** Speech language for a reply tag: Roman-letter text is read by an English (India) voice. */
export function speechLangFor(tag: string | undefined): { bcp47: string; base: string; roman: boolean } {
  const [baseRaw, sub] = (tag || "en").split("-");
  const base = (baseRaw || "en").toLowerCase();
  const roman = !!sub && /^latn$/i.test(sub);
  if (roman) return { bcp47: "en-IN", base: "en", roman: true };
  return { bcp47: BCP47[base] || "en-IN", base, roman: false };
}

let voicesPromise: Promise<SpeechSynthesisVoice[]> | null = null;

/** Resolves with the voice list, waiting for `voiceschanged` (Chrome loads voices lazily). */
export function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  if (!isTtsSupported()) return Promise.resolve([]);
  const now = window.speechSynthesis.getVoices();
  if (now.length > 0) return Promise.resolve(now);
  if (voicesPromise) return voicesPromise;
  voicesPromise = new Promise((resolve) => {
    const synth = window.speechSynthesis;
    const done = () => {
      synth.removeEventListener("voiceschanged", done);
      voicesPromise = null;
      resolve(synth.getVoices());
    };
    synth.addEventListener("voiceschanged", done);
    // Some browsers never fire the event when there are genuinely no voices.
    setTimeout(done, 2000);
  });
  return voicesPromise;
}

function normLang(l: string): string {
  return l.replace("_", "-").toLowerCase();
}

function scoreVoice(v: SpeechSynthesisVoice): number {
  let s = 0;
  if (/natural|neural|online/i.test(v.name)) s += 3;
  if (/google/i.test(v.name)) s += 2;
  if (v.localService) s += 1;
  return s;
}

function bestVoiceFor(voices: SpeechSynthesisVoice[], bcp47: string): SpeechSynthesisVoice | null {
  const want = normLang(bcp47);
  const base = want.split("-")[0];
  const exact = voices.filter((v) => normLang(v.lang) === want);
  const sameBase = voices.filter((v) => normLang(v.lang).split("-")[0] === base);
  const pool = exact.length > 0 ? exact : sameBase;
  if (pool.length === 0) return null;
  return [...pool].sort((a, b) => scoreVoice(b) - scoreVoice(a))[0];
}

/** Picks a voice for the reply language, or null if the device has none that can read it. */
export async function pickVoice(tag: string | undefined): Promise<{ voice: SpeechSynthesisVoice | null; bcp47: string }> {
  const { bcp47, base } = speechLangFor(tag);
  const voices = await loadVoices();
  let voice = bestVoiceFor(voices, bcp47);
  if (!voice) {
    for (const alt of VOICE_STAND_INS[base] || []) {
      voice = bestVoiceFor(voices, BCP47[alt]);
      if (voice) break;
    }
  }
  return { voice, bcp47 };
}

/** Removes everything that shouldn't be read aloud. */
export function cleanForSpeech(text: string): string {
  let t = text || "";
  t = t.replace(/\[S\d+\]/g, "");
  t = t.replace(/【S\d+】/g, "");
  t = t.replace(/https?:\/\/\S+/g, "");
  t = t.replace(/```[\s\S]*?```/g, " ");
  t = t.replace(/`([^`]*)`/g, "$1");
  t = t.replace(/^\s{0,3}#{1,6}\s*/gm, "");
  t = t.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/__([^_]+)__/g, "$1");
  t = t.replace(/(^|\s)[*_]([^*_\n]+)[*_](?=\s|[.,;:!?]|$)/g, "$1$2");
  t = t.replace(/^\s*(?:[-*•▪◦]|\d+[.)])\s+/gm, "");
  t = t.replace(/^\s*>\s?/gm, "");
  t = t.replace(/\p{Extended_Pictographic}/gu, "");
  t = t.replace(/[✓✔✅→←•|]/g, " ");
  t = t.replace(/\s*\n+\s*/g, ". ").replace(/\s{2,}/g, " ");
  t = t.replace(/\s+([.,;:!?।॥])/g, "$1").replace(/([.!?:।॥])\s*\./g, "$1").replace(/\.{2,}/g, ".");
  return t.trim();
}

/** Device voices read "IS 4151" as the word "is"; "I S 4151" comes out right. */
function spellStandardIds(text: string): string {
  return text.replace(/\bIS\s+(\d)/g, "I S $1");
}

/** Splits into chunks of at most `maxLen` characters, preferring sentence and then comma boundaries. */
export function splitForSpeech(text: string, maxLen = 180): string[] {
  const sentences = text.split(/(?<=[.!?।॥])\s+/).map((s) => s.trim()).filter(Boolean);
  const chunks: string[] = [];
  for (const sentence of sentences) {
    if (sentence.length <= maxLen) {
      chunks.push(sentence);
      continue;
    }
    let current = "";
    for (const part of sentence.split(/(?<=[,;:])\s+/)) {
      if ((current + " " + part).trim().length > maxLen && current) {
        chunks.push(current.trim());
        current = part;
      } else {
        current = (current + " " + part).trim();
      }
      while (current.length > maxLen) {
        const cut = current.lastIndexOf(" ", maxLen);
        const at = cut > 40 ? cut : maxLen;
        chunks.push(current.slice(0, at).trim());
        current = current.slice(at).trim();
      }
    }
    if (current) chunks.push(current.trim());
  }
  return chunks;
}

let runToken = 0;
const listeners = new Set<(speaking: boolean, owner: string | undefined) => void>();
let speaking = false;
let currentOwner: string | undefined;

function setSpeaking(v: boolean, owner: string | undefined) {
  const prevOwner = currentOwner;
  const nextOwner = v ? owner : undefined;
  if (speaking === v && prevOwner === nextOwner) return;
  speaking = v;
  currentOwner = nextOwner;
  // A stop is reported with the owner who WAS speaking (not undefined), so that owner's own
  // listener (filtering on `owner === myId`) can see it was the one that stopped. If a new
  // speaker displaces a previous one without an explicit stop in between, the previous owner
  // gets an implicit stop notification first, so it doesn't end up stuck showing "speaking".
  if (v && prevOwner && prevOwner !== nextOwner) {
    listeners.forEach((l) => l(false, prevOwner));
  }
  listeners.forEach((l) => l(v, v ? nextOwner : prevOwner));
}

export function isSpeaking(): boolean {
  return speaking;
}

/** Who `speak()` is currently reading for, e.g. an AnswerCard's message id. Undefined when idle. */
export function speakingOwner(): string | undefined {
  return currentOwner;
}

/**
 * Subscribe to speaking start/stop. `owner` identifies which caller's speech is active (e.g. a chat
 * message id) so a UI showing several answers can tell which one is currently talking, instead of
 * every "Read aloud" button reacting to any speech on the page.
 */
export function onSpeakingChange(cb: (speaking: boolean, owner: string | undefined) => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** Stops the audio of whatever is being read now. */
let stopCurrent: (() => void) | undefined;

export function stopSpeaking(): void {
  runToken++;
  stopCurrent?.();
  stopCurrent = undefined;
  if (isTtsSupported()) window.speechSynthesis.cancel();
  setSpeaking(false, undefined);
}

export interface SpeakOptions {
  /** Identifies this call so `onSpeakingChange`/`speakingOwner` can report who is talking. */
  owner?: string;
}

/**
 * The voice service is skipped for a while after it fails, so one outage doesn't add a wait to every sentence.
 * Languages it has no voice for are remembered for the whole visit.
 */
let serviceDownUntil = 0;
const noServiceVoice = new Set<string>();

/** Audio that may still be arriving. */
interface Clip {
  chunks: Uint8Array<ArrayBuffer>[];
  complete: boolean;
  /** Called when a chunk arrives and when the clip is complete. */
  onChange?: () => void;
}

/** Natural voice from /api/tts, or null when the device's own voices should be used instead. */
async function fetchServiceAudio(text: string, tag: string | undefined, signal: AbortSignal): Promise<Clip | null> {
  const key = tag || "en";
  if (Date.now() < serviceDownUntil || noServiceVoice.has(key)) return null;
  try {
    const res = await fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, language: key }),
      signal,
    });
    if (res.status === 503) noServiceVoice.add(key);
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const reader = res.body.getReader();
    const first = await reader.read();
    if (first.done) throw new Error("empty audio");
    const clip: Clip = { chunks: [first.value], complete: false };
    void (async () => {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          clip.chunks.push(value);
          clip.onChange?.();
        }
      } catch {
        // Connection lost or stopped: play what arrived.
      }
      clip.complete = true;
      clip.onChange?.();
    })();
    return clip;
  } catch {
    if (!signal.aborted && !noServiceVoice.has(key)) serviceDownUntil = Date.now() + 60_000;
    return null;
  }
}

/** A URL that can start playing before the clip is complete, where the browser supports that for MP3. */
async function clipUrl(clip: Clip): Promise<string> {
  if (clip.complete || typeof MediaSource === "undefined" || !MediaSource.isTypeSupported("audio/mpeg")) {
    if (!clip.complete) {
      await new Promise<void>((resolve) => {
        clip.onChange = () => clip.complete && resolve();
      });
    }
    return URL.createObjectURL(new Blob(clip.chunks, { type: "audio/mpeg" }));
  }
  const source = new MediaSource();
  source.addEventListener(
    "sourceopen",
    () => {
      const buffer = source.addSourceBuffer("audio/mpeg");
      let sent = 0;
      const pump = () => {
        if (buffer.updating || source.readyState !== "open") return;
        if (sent < clip.chunks.length) buffer.appendBuffer(clip.chunks[sent++]);
        else if (clip.complete) source.endOfStream();
      };
      buffer.addEventListener("updateend", pump);
      clip.onChange = pump;
      pump();
    },
    { once: true }
  );
  return URL.createObjectURL(source);
}

/** One audio element for the page: browsers allow it to keep playing after the first tap. */
let player: HTMLAudioElement | null = null;

type CapturableAudio = HTMLAudioElement & { captureStream?: () => MediaStream };

let meterContext: AudioContext | undefined;
let meter: { analyser: AnalyserNode; samples: Float32Array<ArrayBuffer>; disconnect: () => void } | undefined;

/** Measures what the player is playing, without changing how it sounds. */
function startMeter(audio: CapturableAudio): void {
  stopMeter();
  try {
    const stream = audio.captureStream?.();
    if (!stream?.getAudioTracks().length) return;
    meterContext ??= new AudioContext();
    void meterContext.resume();
    const source = meterContext.createMediaStreamSource(stream);
    const analyser = meterContext.createAnalyser();
    analyser.fftSize = 2048;
    source.connect(analyser);
    meter = { analyser, samples: new Float32Array(analyser.fftSize), disconnect: () => source.disconnect() };
  } catch {
    // Not supported here: the interruption detector then uses a fixed level.
  }
}

function stopMeter(): void {
  meter?.disconnect();
  meter = undefined;
}

/**
 * How loud the answer is playing right now (0 to 1), or null when it can't be measured (device voices, or a
 * browser without captureStream). Lets the mic tell the answer coming back through it from the user talking.
 */
export function playbackLevel(): number | null {
  if (!meter) return typeof window !== "undefined" && window.speechSynthesis?.speaking ? null : player && !player.paused ? null : 0;
  meter.analyser.getFloatTimeDomainData(meter.samples);
  let sum = 0;
  for (const v of meter.samples) sum += v * v;
  // All zeros while playing means the browser is not handing us the sound, not that the answer is silent.
  return sum === 0 && player && !player.paused ? null : Math.sqrt(sum / meter.samples.length);
}

async function playClip(clip: Clip, signal: AbortSignal): Promise<"done" | "error"> {
  player ??= new Audio();
  const audio = player;
  const url = await clipUrl(clip);
  const outcome = await new Promise<"done" | "error">((resolve) => {
    if (signal.aborted) return resolve("done");
    const end = (result: "done" | "error") => {
      audio.onended = audio.onerror = audio.onplaying = null;
      stopMeter();
      signal.removeEventListener("abort", stop);
      resolve(result);
    };
    const stop = () => {
      audio.pause();
      end("done");
    };
    audio.onended = () => end("done");
    audio.onerror = () => end("error");
    audio.onplaying = () => startMeter(audio);
    signal.addEventListener("abort", stop);
    audio.src = url;
    audio.play().catch(() => (signal.aborted ? undefined : end("error")));
  });
  clip.onChange = undefined;
  URL.revokeObjectURL(url);
  return outcome;
}

async function playWithDeviceVoice(text: string, tag: string | undefined, signal: AbortSignal): Promise<SpeakResult> {
  if (!isTtsSupported()) return { ok: false, reason: "unsupported" };
  const { bcp47, base, roman } = speechLangFor(tag);
  const { voice } = await pickVoice(tag);
  if (!voice && base !== "en") return { ok: false, reason: "no_voice", language: base };
  const synth = window.speechSynthesis;
  for (const chunk of splitForSpeech(roman || base === "en" ? spellStandardIds(text) : text)) {
    if (signal.aborted) break;
    const outcome = await new Promise<"done" | "error">((resolve) => {
      const u = new SpeechSynthesisUtterance(chunk);
      u.lang = voice?.lang || bcp47;
      if (voice) u.voice = voice;
      u.rate = base === "en" ? 1 : 0.95;
      u.onend = () => resolve("done");
      u.onerror = (e) => resolve(e.error === "canceled" || e.error === "interrupted" ? "done" : "error");
      synth.speak(u);
    });
    if (outcome === "error") return { ok: false, reason: "error" };
  }
  return { ok: true };
}

/** Longest piece sent to the voice service at once. The first piece is one sentence, so speech starts early. */
const PIECE_CHARS = 280;

export interface LiveSpeech {
  /** Pass the answer so far. Sentences not read yet are added to the queue. */
  update: (textSoFar: string) => void;
  /** Pass the finished answer. Resolves when it has been read, or when it was interrupted. */
  finish: (finalText: string) => Promise<SpeakResult>;
}

/**
 * Reads an answer aloud while it is still being written. The next piece is fetched while the current one plays,
 * so there is no gap between them. A new call replaces whatever was being read.
 */
export function startSpeaking(tag: string | undefined, opts: SpeakOptions = {}): LiveSpeech {
  stopSpeaking();
  const myToken = runToken;
  const abort = new AbortController();
  stopCurrent = () => abort.abort();

  const read = new Set<string>();
  const queue: string[] = [];
  let ended = false;
  let wake: (() => void) | undefined;
  let result: SpeakResult = { ok: true };

  const add = (text: string) => {
    for (const sentence of splitForSpeech(cleanForSpeech(text), PIECE_CHARS)) {
      // The same sentence can arrive first without and later with its full stop.
      const key = sentence.replace(/[\s.,:;।]+$/u, "");
      if (!key || read.has(key)) continue;
      read.add(key);
      queue.push(sentence);
    }
    wake?.();
  };

  /** One sentence at first, then as many as fit. */
  let taken = 0;
  const takePiece = (): string | undefined => {
    let piece = queue.shift();
    if (piece !== undefined && taken++ > 0) {
      while (queue.length > 0 && piece.length + queue[0].length < PIECE_CHARS) piece += ` ${queue.shift()}`;
    }
    return piece;
  };

  const run = async () => {
    type Prepared = { text: string; audio: Promise<Clip | null> };
    const prepare = (): Prepared | undefined => {
      const text = takePiece();
      return text === undefined ? undefined : { text, audio: fetchServiceAudio(text, tag, abort.signal) };
    };
    let next: Prepared | undefined;
    while (myToken === runToken) {
      const current = next ?? prepare();
      next = undefined;
      if (!current) {
        if (ended) break;
        await new Promise<void>((resolve) => (wake = resolve));
        continue;
      }
      setSpeaking(true, opts.owner);
      const clip = await current.audio;
      if (myToken !== runToken) break;
      next = prepare();
      let outcome: SpeakResult = { ok: true };
      if (clip) {
        const played = await playClip(clip, abort.signal);
        if (played === "error") outcome = await playWithDeviceVoice(current.text, tag, abort.signal);
      } else {
        outcome = await playWithDeviceVoice(current.text, tag, abort.signal);
      }
      if (!outcome.ok) {
        result = outcome;
        break;
      }
    }
    if (myToken === runToken) setSpeaking(false, undefined);
    else result = { ok: true, interrupted: true };
  };
  abort.signal.addEventListener("abort", () => wake?.());
  const running = run();

  return {
    update: (text) => {
      if (myToken === runToken) add(text);
    },
    finish: (text) => {
      if (myToken === runToken) add(text);
      ended = true;
      wake?.();
      return running.then(() => result);
    },
  };
}

/** Reads `text` aloud in the reply language. Resolves when finished or interrupted. Never throws. */
export function speak(text: string, tag: string | undefined, opts: SpeakOptions = {}): Promise<SpeakResult> {
  return startSpeaking(tag, opts).finish(text);
}
