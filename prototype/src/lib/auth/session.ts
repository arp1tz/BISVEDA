/**
 * BISVEDA: signed staff session cookie (ARCHITECTURE.md §11).
 *
 * Value: base64url(JSON payload) + "." + base64url(HMAC-SHA256 of that exact first part).
 * Web Crypto only, because middleware runs this on the Edge runtime.
 * Without a SESSION_SECRET of at least 32 bytes nothing can be signed or accepted.
 */

export const SESSION_COOKIE = "bisveda_admin_auth";
export const SESSION_TTL_SECONDS = 12 * 60 * 60;

export const ROLES = ["staff", "officer", "admin"] as const;
export type Role = (typeof ROLES)[number];

export interface Session {
  uid: string;
  username: string;
  role: Role;
  pwd: string; // passwordFingerprint of the password this session was signed in with
  exp: number; // seconds since 1970
}

const encoder = new TextEncoder();

async function secretKey(): Promise<CryptoKey | null> {
  const secret = encoder.encode(process.env.SESSION_SECRET || "");
  if (secret.length < 32) {
    console.error("[auth] SESSION_SECRET is missing or shorter than 32 bytes. Nobody can sign in until it is set.");
    return null;
  }
  return crypto.subtle.importKey("raw", secret, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function sign(key: CryptoKey, data: string): Promise<string> {
  return toBase64Url(new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(data))));
}

/** Takes the same time wherever the first difference is. */
function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Short fingerprint of a stored password hash. A new password gives a new one, which ends old sessions. */
export async function passwordFingerprint(passwordHash: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(passwordHash)));
  return Array.from(digest.slice(0, 8), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function isSessionConfigured(): Promise<boolean> {
  return (await secretKey()) !== null;
}

export async function createSession(user: Omit<Session, "exp">): Promise<string | null> {
  const key = await secretKey();
  if (!key) return null;
  const payload: Session = { ...user, exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS };
  const body = toBase64Url(encoder.encode(JSON.stringify(payload)));
  return `${body}.${await sign(key, body)}`;
}

/** The session in a cookie value, or null if it is missing, changed, expired or malformed. Never throws. */
export async function verifySession(value: string | undefined): Promise<Session | null> {
  if (!value || value.length > 2048) return null;
  try {
    const parts = value.split(".");
    if (parts.length !== 2) return null;
    const [body, signature] = parts;
    const key = await secretKey();
    if (!key || !sameString(signature, await sign(key, body))) return null;

    const s = JSON.parse(new TextDecoder().decode(fromBase64Url(body))) as Partial<Session> | null;
    if (!s || typeof s.uid !== "string" || typeof s.username !== "string" || !ROLES.includes(s.role as Role)) return null;
    if (typeof s.pwd !== "string" || !/^[0-9a-f]{16}$/.test(s.pwd)) return null;
    if (typeof s.exp !== "number" || s.exp <= Date.now() / 1000) return null;
    return { uid: s.uid, username: s.username, role: s.role as Role, pwd: s.pwd, exp: s.exp };
  } catch {
    return null;
  }
}
