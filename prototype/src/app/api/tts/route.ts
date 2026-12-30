import { NextRequest, NextResponse } from "next/server";
import { isSarvamConfigured, sarvamSpeak, sarvamVoiceFor } from "@/lib/voice/sarvam";

export const runtime = "nodejs";

/** The browser sends an answer a sentence or two at a time. */
const MAX_CHARS = 600;

/**
 * POST { text, language } → MP3 audio. Answers 503 when there is no voice service for that language, and the
 * browser then uses the voices installed on the device.
 */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const text = typeof body.text === "string" ? body.text.trim() : "";
  const language = typeof body.language === "string" ? body.language : "en";

  if (!text) return NextResponse.json({ error: "No text to read." }, { status: 400 });
  if (text.length > MAX_CHARS) return NextResponse.json({ error: "Text is too long to read in one piece." }, { status: 413 });
  if (!isSarvamConfigured() || !sarvamVoiceFor(language)) {
    return NextResponse.json({ error: "No voice service for this language." }, { status: 503 });
  }

  try {
    const audio = await sarvamSpeak(text, language, req.signal);
    return new Response(audio, { headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" } });
  } catch (err) {
    if (!req.signal.aborted) console.warn("[tts] speech failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Couldn't create the audio." }, { status: 502 });
  }
}
