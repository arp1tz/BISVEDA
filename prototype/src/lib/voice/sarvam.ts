/**
 * BISVEDA — Sarvam speech services (lib/voice/sarvam.ts, P18)
 *
 * Server-side only: the API key never reaches the browser. Used by /api/stt and /api/tts.
 * Plain fetch, like lib/llm.ts, because both calls are a single request.
 * Docs: https://docs.sarvam.ai/api (checked 2026-12-31).
 */

const BASE_URL = "https://api.sarvam.ai";
const STT_MODEL = process.env.SARVAM_STT_MODEL || "saaras:v4";
const TTS_MODEL = process.env.SARVAM_TTS_MODEL || "bulbul:v4-flash";

/** One native voice per language. `en-Latn`-style tags (Hinglish) use an English-Hindi voice. */
const VOICES: Record<string, { code: string; speaker: string }> = {
  en: { code: "en-IN", speaker: "ishita_en_customer" },
  hi: { code: "hi-IN", speaker: "aparna_hi_customer" },
  mr: { code: "mr-IN", speaker: "ishita_mr_conversational" },
  bn: { code: "bn-IN", speaker: "roopa_bn_conversational" },
  gu: { code: "gu-IN", speaker: "pooja_gu_customer" },
  kn: { code: "kn-IN", speaker: "sahana_kn_customer" },
  ml: { code: "ml-IN", speaker: "sreejith_ml_customer" },
  or: { code: "od-IN", speaker: "ipsita_or_customer" },
  pa: { code: "pa-IN", speaker: "anand_pa_customer" },
  ta: { code: "ta-IN", speaker: "nila_ta_customer" },
  te: { code: "te-IN", speaker: "bindu_te_customer" },
};
const ROMAN_VOICE = { code: "hi-IN", speaker: "ishita_enhi_customer" };

/** Keeps BIS terms and standard numbers from being misheard. */
const KEYTERMS = [
  "BIS", "ISI mark", "hallmark", "hallmarking", "HUID", "Form I", "Manak Online", "BIS Care", "CM/L",
  "IS 4151", "IS 2925", "IS 9873", "IS 15644", "IS 1417", "IS 1418", "IS 15820",
  "motorcycle helmet", "industrial helmet", "impact absorption test", "gold jewellery", "fineness",
];

export function isSarvamConfigured(): boolean {
  return Boolean(process.env.SARVAM_API_KEY);
}

/** The voice for a reply tag such as "mr" or "hi-Latn", or null when Sarvam has none for that language. */
export function sarvamVoiceFor(tag: string | undefined): { code: string; speaker: string } | null {
  const [base, sub] = (tag || "en").toLowerCase().split("-");
  if (sub === "latn" && base !== "en") return ROMAN_VOICE;
  return VOICES[base === "od" ? "or" : base] ?? null;
}

async function failure(what: string, res: Response): Promise<Error> {
  const body = await res.text().catch(() => "");
  return new Error(`Sarvam ${what} HTTP ${res.status}: ${body.slice(0, 200)}`);
}

export async function sarvamTranscribe(audio: Blob, filename: string): Promise<{ text: string; language?: string }> {
  const form = new FormData();
  // Browsers label recordings "audio/webm;codecs=opus"; only the plain type is accepted.
  form.append("file", new Blob([audio], { type: (audio.type || "audio/wav").split(";")[0] }), filename);
  form.append("model", STT_MODEL);
  form.append("mode", "transcribe");
  form.append("keyterms", JSON.stringify(KEYTERMS));
  const res = await fetch(`${BASE_URL}/speech-to-text`, {
    method: "POST",
    headers: { "api-subscription-key": process.env.SARVAM_API_KEY ?? "" },
    body: form,
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw await failure("speech-to-text", res);
  const data = await res.json();
  const code = typeof data.language_code === "string" ? data.language_code.split("-")[0].toLowerCase() : undefined;
  return { text: typeof data.transcript === "string" ? data.transcript.trim() : "", language: code === "od" ? "or" : code };
}

/** Returns the MP3 stream. The caller passes it straight on to the browser. */
export async function sarvamSpeak(text: string, tag: string | undefined, signal?: AbortSignal): Promise<ReadableStream<Uint8Array>> {
  const voice = sarvamVoiceFor(tag);
  if (!voice) throw new Error(`Sarvam has no voice for "${tag}"`);
  const timeout = AbortSignal.timeout(15000);
  const res = await fetch(`${BASE_URL}/text-to-speech/stream`, {
    method: "POST",
    headers: { "api-subscription-key": process.env.SARVAM_API_KEY ?? "", "Content-Type": "application/json" },
    body: JSON.stringify({
      text,
      language_code: voice.code,
      model: TTS_MODEL,
      speaker: voice.speaker,
      output_audio_codec: "mp3",
      output_audio_bitrate: "64k",
      enable_preprocessing: true, // reads numbers, units and dates as words
    }),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!res.ok || !res.body) throw await failure("text-to-speech", res);
  return res.body;
}
