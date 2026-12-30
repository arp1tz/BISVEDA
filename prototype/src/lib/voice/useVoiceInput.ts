"use client";

/**
 * BISVEDA — Voice input hook (lib/voice/useVoiceInput.ts, P11.4, reworked in P18)
 *
 * Captures the microphone as plain samples, notices by itself when the speaker starts and stops, and sends a
 * 16 kHz WAV to /api/stt. It keeps the last moment of sound before speech was noticed, so first words are not
 * cut off. `listenForInterruption` keeps the mic open while an answer is read aloud: when the user talks over
 * it, the reading stops and what they are saying is recorded from its beginning.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { playbackLevel } from "./tts";

export type VoiceInputState = "idle" | "listening" | "transcribing";

/** Why a recording ended without words. `silence`: nobody spoke. `unclear`: sound, but no words in it. */
export type VoiceInputIssue = "silence" | "unclear" | "failed";

interface Options {
  onTranscript: (text: string, language?: string) => void;
  onError?: (message: string, issue: VoiceInputIssue) => void;
  /** Stop this long after the speaker last spoke. */
  silenceMs?: number;
  /** Give up if nothing is said within this time after the mic opens. */
  noSpeechMs?: number;
  /** Hard cap on one recording. The speech service accepts 30 s. */
  maxMs?: number;
}

const TARGET_RATE = 16000;
/** Sound kept from before speech was noticed. */
const PRE_ROLL_MS = 600;
/** Talking over an answer must last this long, so a cough or a click doesn't stop it. */
const INTERRUPT_MS = 280;

/**
 * Decides when the user is talking over an answer. The answer also reaches the mic through the speakers, so
 * the first half second of it is used to learn how much comes back; after that, only sound clearly louder than
 * the answer could cause counts. Call the result once per ~30 ms with the mic level and the playback level.
 */
function interruptionDetector(): (level: number, playing: number | null, frameMs: number) => boolean {
  let leak = 0; // share of the played level that comes back through the mic
  let playedMs = 0;
  let loudMs = 0;
  const recent: number[] = []; // playback levels of the last ~300 ms, since the echo arrives late
  return (level, playing, frameMs) => {
    recent.push(playing ?? 0);
    if (recent.length > 10) recent.shift();
    const loudest = Math.max(...recent);
    const threshold = playing === null ? 0.06 : Math.max(0.02, leak * loudest * 1.5);
    const learning = loudest > 0.05 && playedMs < 500;
    if (loudest > 0.05) {
      playedMs += frameMs;
      const share = Math.min(1, level / loudest);
      if (learning) leak = Math.max(leak, share);
      else if (level <= threshold && share > leak) leak += 0.1 * (share - leak);
    }
    if (!learning) loudMs = level > threshold ? loudMs + frameMs : Math.max(0, loudMs - frameMs / 2);
    return loudMs >= INTERRUPT_MS;
  };
}

const WORKLET = `registerProcessor("mic-tap", class extends AudioWorkletProcessor {
  process(inputs) { const c = inputs[0][0]; if (c) this.port.postMessage(c.slice(0)); return true; }
});`;

export function isVoiceInputSupported(): boolean {
  return typeof window !== "undefined" && typeof AudioWorkletNode !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
}

/** Joins the samples, brings them down to 16 kHz by averaging, and wraps them as a mono 16-bit WAV. */
function toWav(blocks: Float32Array[], rate: number): Blob {
  const total = blocks.reduce((n, b) => n + b.length, 0);
  const all = new Float32Array(total);
  let at = 0;
  for (const b of blocks) {
    all.set(b, at);
    at += b.length;
  }
  const ratio = Math.max(1, rate / TARGET_RATE);
  const outRate = Math.round(rate / ratio);
  const length = Math.floor(total / ratio);
  const view = new DataView(new ArrayBuffer(44 + length * 2));
  const ascii = (offset: number, s: string) => [...s].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
  ascii(0, "RIFF");
  view.setUint32(4, 36 + length * 2, true);
  ascii(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, outRate, true);
  view.setUint32(28, outRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, length * 2, true);
  for (let i = 0; i < length; i++) {
    const from = Math.floor(i * ratio);
    const to = Math.max(from + 1, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = from; j < to; j++) sum += all[j];
    const v = Math.max(-1, Math.min(1, sum / (to - from)));
    view.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
  }
  return new Blob([view], { type: "audio/wav" });
}

function micErrorMessage(err: unknown): string {
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "Microphone access was blocked. Allow the microphone in your browser and try again.";
  if (name === "NotReadableError") return "Another app is using the microphone. Close it and try again.";
  if (name === "NotFoundError") return "No microphone was found.";
  return "The microphone couldn't be started. Please try again.";
}

interface Session {
  mode: "listen" | "guard";
  close: () => void;
  /** Ends the recording and transcribes it, or throws it away. */
  finish: (discard: boolean) => void;
}

export function useVoiceInput({ onTranscript, onError, silenceMs = 1100, noSpeechMs = 8000, maxMs = 28000 }: Options) {
  const [state, setState] = useState<VoiceInputState>("idle");
  const stateRef = useRef<VoiceInputState>("idle");
  const cbRef = useRef({ onTranscript, onError });
  cbRef.current = { onTranscript, onError };
  const sessionRef = useRef<Session | null>(null);
  /** Goes up on every start and stop, so a mic that opens late can tell it is no longer wanted. */
  const turnRef = useRef(0);

  const update = (s: VoiceInputState) => {
    stateRef.current = s;
    setState(s);
  };

  const transcribe = useCallback(async (blocks: Float32Array[], rate: number, turn: number) => {
    update("transcribing");
    let done: (() => void) | undefined;
    try {
      const form = new FormData();
      form.append("audio", toWav(blocks, rate), "speech.wav");
      const res = await fetch("/api/stt", { method: "POST", body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't understand the audio. Please try again.");
      done = data.text
        ? () => cbRef.current.onTranscript(data.text, data.language)
        : () => cbRef.current.onError?.("I couldn't make out any words. Please try again.", "unclear");
    } catch (err) {
      // fetch() rejects with a TypeError when the network is down.
      const message = err instanceof TypeError ? "No internet connection. Check it and try again." : err instanceof Error ? err.message : "Voice input failed.";
      done = () => cbRef.current.onError?.(message, "failed");
    }
    if (turn !== turnRef.current) return; // the user ended voice chat meanwhile
    update("idle");
    done();
  }, []);

  const open = useCallback(
    async (mode: "listen" | "guard", onInterrupt?: () => void) => {
      if (stateRef.current !== "idle") return;
      if (!isVoiceInputSupported()) {
        if (mode === "listen") cbRef.current.onError?.("Voice input isn't supported in this browser.", "failed");
        return;
      }
      sessionRef.current?.close();
      const turn = ++turnRef.current;

      let stream: MediaStream | undefined;
      let ctx: AudioContext | undefined;
      const release = () => {
        stream?.getTracks().forEach((t) => t.stop());
        ctx?.close().catch(() => {});
      };
      let node: AudioWorkletNode;
      try {
        // Echo cancellation is what lets us listen while an answer is playing on the speakers.
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        ctx = new AudioContext();
        const url = URL.createObjectURL(new Blob([WORKLET], { type: "application/javascript" }));
        await ctx.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
        await ctx.resume();
        node = new AudioWorkletNode(ctx, "mic-tap");
        ctx.createMediaStreamSource(stream).connect(node);
      } catch (err) {
        release();
        // Without a mic the answer still plays; it just can't be interrupted by talking.
        if (turn === turnRef.current && mode === "listen") cbRef.current.onError?.(micErrorMessage(err), "failed");
        return;
      }
      if (turn !== turnRef.current) return release();

      const rate = ctx.sampleRate;
      let blocks: Float32Array[] = [];
      let kept = 0; // samples in `blocks`
      let elapsed = 0; // ms since the mic opened, counted in samples so a busy page can't skew it
      let recordedMs = 0;
      let lastVoiceAt = 0;
      let heardSpeech = false;
      let floor = Infinity;
      const interrupted = interruptionDetector();
      let levelSum = 0;
      let levelCount = 0;
      const frame = Math.round(rate * 0.03);

      const session: Session = {
        mode,
        close: () => {
          node.port.onmessage = null;
          release();
          if (sessionRef.current === session) sessionRef.current = null;
        },
        finish: (discard) => {
          session.close();
          if (discard) return update("idle");
          if (!heardSpeech) {
            update("idle");
            cbRef.current.onError?.("I didn't hear anything. Tap the mic and try again.", "silence");
            return;
          }
          void transcribe(blocks, rate, turn);
        },
      };
      sessionRef.current = session;

      node.port.onmessage = (e: MessageEvent<Float32Array>) => {
        blocks.push(e.data);
        kept += e.data.length;
        elapsed += (e.data.length / rate) * 1000;
        if (session.mode === "listen") recordedMs += (e.data.length / rate) * 1000;
        if (session.mode === "guard" || !heardSpeech) {
          while (blocks.length > 1 && kept - blocks[0].length > (rate * PRE_ROLL_MS) / 1000) kept -= blocks.shift()!.length;
        }

        for (let i = 0; i < e.data.length; i++) levelSum += e.data[i] * e.data[i];
        levelCount += e.data.length;
        if (levelCount < frame) return;
        const level = Math.sqrt(levelSum / levelCount);
        const frameMs = (levelCount / rate) * 1000;
        levelSum = 0;
        levelCount = 0;

        if (session.mode === "guard") {
          if (!interrupted(level, playbackLevel(), frameMs)) return;
          session.mode = "listen";
          heardSpeech = true;
          lastVoiceAt = elapsed;
          floor = 0.01;
          update("listening");
          onInterrupt?.();
          return;
        }

        // First ~500 ms: learn the room's background level (the quietest sample, so a speaker who starts
        // talking immediately doesn't raise the bar above their own voice).
        if (elapsed < 500) floor = Math.min(floor, level);
        const threshold = Math.min(0.05, Math.max(0.015, floor * 3));
        if (elapsed >= 500 && level > threshold) {
          heardSpeech = true;
          lastVoiceAt = elapsed;
        }
        if (heardSpeech ? elapsed - lastVoiceAt > silenceMs : elapsed > noSpeechMs) session.finish(false);
        else if (recordedMs > maxMs) session.finish(false);
      };
      if (mode === "listen") update("listening");
    },
    [maxMs, noSpeechMs, silenceMs, transcribe]
  );

  /** Opens the mic and records one question. */
  const start = useCallback(() => open("listen"), [open]);

  /** Listens while an answer plays. `onInterrupt` fires when the user talks over it. */
  const listenForInterruption = useCallback((onInterrupt: () => void) => open("guard", onInterrupt), [open]);

  /** Stops waiting for an interruption, unless one has already begun. */
  const stopListeningForInterruption = useCallback(() => {
    if (stateRef.current !== "idle") return;
    turnRef.current++;
    sessionRef.current?.close();
  }, []);

  /** Ends the recording. `discard` throws the audio away instead of transcribing it. */
  const stop = useCallback((discard = false) => {
    if (discard) turnRef.current++;
    const session = sessionRef.current;
    if (session?.mode === "listen") session.finish(discard);
    else {
      session?.close();
      if (discard) update("idle");
    }
  }, []);

  useEffect(
    () => () => {
      turnRef.current++;
      sessionRef.current?.close();
    },
    []
  );

  return {
    state,
    start,
    stop,
    listenForInterruption,
    stopListeningForInterruption,
    supported: typeof window !== "undefined" ? isVoiceInputSupported() : true,
  };
}
