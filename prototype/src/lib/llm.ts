/**
 * BISVEDA — LLM client (P3.1)
 *
 * Model ids come from env only, with defaults that were verified against
 * the providers' real APIs before being hardcoded here (not guessed):
 *  - Groq: `GET https://api.groq.com/openai/v1/models` listed
 *    `openai/gpt-oss-120b` and `openai/gpt-oss-20b`; both were then tested
 *    with a real chat completion (120b plain text, 20b JSON mode) and both
 *    returned 200 with the expected shape.
 *  - Gemini: `GET https://generativelanguage.googleapis.com/v1beta/models`
 *    listed `gemini-3.8-flash` / `gemini-3.6-flash` (both real, current
 *    models on this account — despite an earlier, incorrect note in
 *    TODO.md claiming otherwise) and `gemini-embedding-001`, which was
 *    exercised directly via `embedContent` in P1 and returned real 768-d
 *    vectors.
 */

const GROQ_CHAT_MODEL = process.env.GROQ_CHAT_MODEL || "openai/gpt-oss-120b";
const GROQ_FAST_MODEL = process.env.GROQ_FAST_MODEL || "openai/gpt-oss-20b";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface GroqChatOptions {
  model?: "chat" | "fast";
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  timeoutMs?: number;
  /** Streams the reply: called with all the text so far each time more arrives. */
  onText?: (textSoFar: string) => void;
}

/**
 * Calls Groq's OpenAI-compatible chat completion endpoint. Throws on any
 * failure (missing key, HTTP error, empty response) — callers decide the
 * fallback (evidence-only template, regex-based understanding, etc.).
 */
/** When the main model's daily or hourly allowance is used up, the time it is worth trying again. */
let chatModelBackAt = 0;

/** Reads Groq's "Please try again in 562.5ms / 5.9s / 14m24s". */
function retryDelayMs(errText: string): number | undefined {
  const m = errText.match(/try again in (?:(\d+)h)?(?:(\d+)m(?!s))?(?:([\d.]+)(ms|s))?/i);
  if (!m || !(m[1] || m[2] || m[3])) return undefined;
  const last = parseFloat(m[3] ?? "0") * (m[4]?.toLowerCase() === "ms" ? 1 : 1000);
  return Math.ceil(Number(m[1] ?? 0) * 3_600_000 + Number(m[2] ?? 0) * 60_000 + last) + 250;
}

export async function groqChat(messages: ChatMessage[], opts: GroqChatOptions = {}): Promise<string> {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error("GROQ_API_KEY is not set.");

  const model = opts.model === "fast" || Date.now() < chatModelBackAt ? GROQ_FAST_MODEL : GROQ_CHAT_MODEL;
  const body: Record<string, unknown> = {
    model,
    messages,
    temperature: opts.temperature ?? 0.2,
    max_tokens: opts.maxTokens ?? 600,
  };
  if (opts.jsonMode) body.response_format = { type: "json_object" };
  // Both gpt-oss models "think" before answering, and that reasoning eats
  // into max_tokens — observed: gpt-oss-120b once spent its whole 500-token
  // budget reasoning and returned the single visible word "IS". Capping
  // effort to "low" leaves real budget for the actual answer.
  body.reasoning_effort = "low";
  if (opts.onText) body.stream = true;

  // Free-tier Groq limits tokens per minute; on a 429 the response says how long to wait
  // ("Please try again in 562.5ms" / "5.9s"). Wait that long (capped) and retry, so a busy
  // minute degrades to a slower answer rather than a fallback answer.
  let res: Response | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 12000),
    });
    if (res.status !== 429 || attempt === 2) break;
    const errText = await res.clone().text().catch(() => "");
    const waitMs = retryDelayMs(errText) ?? 2000;
    if (waitMs > 9000) {
      if (body.model === GROQ_FAST_MODEL) break;
      // Each model has its own allowance, and the trust gate checks whichever one answers.
      console.warn(`[llm] ${body.model} is out of quota for ${Math.round(waitMs / 1000)} s; using ${GROQ_FAST_MODEL}.`);
      chatModelBackAt = Date.now() + waitMs;
      body.model = GROQ_FAST_MODEL;
      continue;
    }
    await new Promise((r) => setTimeout(r, waitMs));
  }

  if (!res || !res.ok) {
    const errBody = (await res?.text().catch(() => "")) ?? "";
    throw new Error(`Groq chat HTTP ${res?.status}: ${errBody.slice(0, 300)}`);
  }

  if (opts.onText) return readChatStream(res, opts.onText);

  const data = await res.json();
  const content = data.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) {
    throw new Error("Groq chat returned an empty response.");
  }
  return content;
}

/** Reads an OpenAI-style event stream and returns the whole reply. */
async function readChatStream(res: Response, onText: (textSoFar: string) => void): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) throw new Error("Groq chat returned no stream.");
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  let finished = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    let grew = false;
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") {
        finished = true;
        continue;
      }
      const event = JSON.parse(payload);
      if (event.error) throw new Error(`Groq chat stream error: ${event.error.message ?? "unknown"}`);
      const piece = event.choices?.[0]?.delta?.content;
      if (event.choices?.[0]?.finish_reason) finished = true;
      if (typeof piece === "string" && piece) {
        text += piece;
        grew = true;
      }
    }
    if (grew) onText(text);
  }
  if (!finished) throw new Error("Groq chat stream ended early.");
  if (!text.trim()) throw new Error("Groq chat returned an empty response.");
  return text;
}

/** Convenience: calls groqChat with jsonMode and parses the result. Throws on invalid JSON. */
export async function groqChatJson<T = unknown>(messages: ChatMessage[], opts: GroqChatOptions = {}): Promise<T> {
  const raw = await groqChat(messages, { ...opts, jsonMode: true });
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new Error(`Groq chat JSON mode returned invalid JSON: ${raw.slice(0, 200)}`);
  }
}

const GROQ_STT_MODEL = process.env.GROQ_STT_MODEL || "whisper-large-v3";

export interface TranscriptionResult {
  text: string;
  /** Whisper's language name, lower-case (e.g. "marathi", "hindi", "english"). */
  language?: string;
}

/**
 * Speech-to-text via Groq's Whisper endpoint. No language is forced so Hindi / Marathi / Hinglish
 * and the other Indian languages are auto-detected. Retries once on a 429 like groqChat.
 */
export async function groqTranscribe(audio: Blob, filename = "speech.webm"): Promise<TranscriptionResult> {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error("GROQ_API_KEY is not set.");

  let lastStatus = 0;
  let lastBody = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const form = new FormData();
    form.append("file", audio, filename);
    form.append("model", GROQ_STT_MODEL);
    form.append("response_format", "verbose_json");
    form.append("temperature", "0");
    // Vocabulary hint: keeps BIS terms and standard numbers from being misheard.
    form.append("prompt", "BIS, ISI mark, hallmark, HUID, IS 4151, IS 2925, IS 9873, IS 1417, Form I, Manak Online, BIS Care, QCO, helmet, toys, gold jewellery");

    const res = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      signal: AbortSignal.timeout(25000),
    });
    if (res.ok) {
      const data = await res.json();
      return { text: typeof data.text === "string" ? data.text.trim() : "", language: typeof data.language === "string" ? data.language.toLowerCase() : undefined };
    }
    lastStatus = res.status;
    lastBody = await res.text().catch(() => "");
    if (res.status !== 429) break;
    const m = lastBody.match(/try again in ([\d.]+)\s*(ms|s)\b/i);
    const waitMs = m ? Math.ceil(parseFloat(m[1]) * (m[2].toLowerCase() === "ms" ? 1 : 1000)) + 250 : 2000;
    if (waitMs > 9000) break;
    await new Promise((r) => setTimeout(r, waitMs));
  }
  throw new Error(`Groq transcription HTTP ${lastStatus}: ${lastBody.slice(0, 300)}`);
}
