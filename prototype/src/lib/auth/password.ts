/** BISVEDA: password hashing with scrypt. Stored as "scrypt$N$r$p$salt$hash" (base64). */

import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "crypto";

const N = 2 ** 15;
const R = 8;
const P = 1;
const KEY_BYTES = 64;
const MAXMEM = 128 * 1024 * 1024;

export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 1024;

function derive(password: string, salt: Buffer, length: number, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, length, { ...options, maxmem: MAXMEM }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

function encode(salt: Buffer, hash: Buffer): string {
  return ["scrypt", N, R, P, salt.toString("base64"), hash.toString("base64")].join("$");
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return encode(salt, await derive(password, salt, KEY_BYTES, { N, r: R, p: P }));
}

/** Matches no password. Checked for unknown usernames so that they cost the same as a wrong password. */
const DUMMY_HASH = encode(randomBytes(16), randomBytes(KEY_BYTES));

export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  const [scheme, n, r, p, salt, hash] = (stored ?? DUMMY_HASH).split("$");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64");
  if (expected.length === 0) return false;
  const actual = await derive(password, Buffer.from(salt, "base64"), expected.length, { N: Number(n), r: Number(r), p: Number(p) });
  return timingSafeEqual(actual, expected) && stored !== null;
}
