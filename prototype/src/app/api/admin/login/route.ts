import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db/client";
import {
  MAX_PER_ADDRESS,
  MAX_PER_USERNAME,
  clearAttempts,
  countAttempt,
  forgetAttempt,
  lockedFor,
} from "@/lib/auth/lockout";
import { MAX_PASSWORD_LENGTH, verifyPassword } from "@/lib/auth/password";
import { SESSION_COOKIE, SESSION_TTL_SECONDS, createSession, isSessionConfigured, passwordFingerprint, type Role } from "@/lib/auth/session";

export const runtime = "nodejs";

const WRONG = "Wrong username or password.";

function cookieOptions(req: NextRequest) {
  const https = req.nextUrl.protocol === "https:" || req.headers.get("x-forwarded-proto") === "https";
  return { httpOnly: true, sameSite: "lax" as const, path: "/", secure: https };
}

/**
 * The caller's address, for the lockout only. We take the LAST X-Forwarded-For entry: a reverse
 * proxy appends the real client there, and with no proxy Next.js fills the header from the socket.
 * With no proxy a caller can still send their own header and dodge the per-address limit, so the
 * per-username limit is the one that protects an account.
 */
function addressOf(req: NextRequest): string {
  return req.headers.get("x-forwarded-for")?.split(",").pop()?.trim().slice(0, 64) || "unknown";
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);

  if (body?.action === "logout") {
    const res = NextResponse.json({ ok: true, message: "Logged out" });
    res.cookies.set(SESSION_COOKIE, "", { ...cookieOptions(req), maxAge: 0 });
    return res;
  }

  if (!(await isSessionConfigured())) {
    return NextResponse.json({ ok: false, error: "Sign-in is not set up on this server." }, { status: 503 });
  }

  const username = typeof body?.username === "string" ? body.username.trim().toLowerCase() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!username || !password || username.length > 64 || password.length > MAX_PASSWORD_LENGTH) {
    return NextResponse.json({ ok: false, error: WRONG }, { status: 401 });
  }

  const userKey = `user:${username}`;
  const addressKey = `address:${addressOf(req)}`;
  const wait = Math.max(lockedFor(userKey, MAX_PER_USERNAME), lockedFor(addressKey, MAX_PER_ADDRESS));
  if (wait > 0) {
    return NextResponse.json(
      { ok: false, error: "Too many failed attempts. Try again in a few minutes." },
      { status: 429, headers: { "Retry-After": String(wait) } },
    );
  }
  countAttempt(userKey);
  countAttempt(addressKey);

  try {
    const [user] = await query<{ id: string; username: string; role: Role; password_hash: string }>(
      `SELECT id, username, role, password_hash FROM users WHERE username = $1`,
      [username],
    );
    const ok = await verifyPassword(password, user?.password_hash ?? null);
    if (!user || !ok) return NextResponse.json({ ok: false, error: WRONG }, { status: 401 });

    clearAttempts(userKey);
    forgetAttempt(addressKey);

    const pwd = await passwordFingerprint(user.password_hash);
    const token = await createSession({ uid: user.id, username: user.username, role: user.role, pwd });
    if (!token) return NextResponse.json({ ok: false, error: "Sign-in is not set up on this server." }, { status: 503 });
    await query(`INSERT INTO audit_log (user_id, action, target_kind, target_id) VALUES ($1, 'auth.login', 'user', $2)`, [
      user.id,
      user.id,
    ]);

    const res = NextResponse.json({ ok: true, username: user.username, role: user.role });
    res.cookies.set(SESSION_COOKIE, token, { ...cookieOptions(req), maxAge: SESSION_TTL_SECONDS });
    return res;
  } catch (err) {
    console.error("[auth] sign-in failed:", err);
    return NextResponse.json({ ok: false, error: "Sign-in failed. Check the server log." }, { status: 500 });
  }
}
