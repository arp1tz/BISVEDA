/**
 * BISVEDA: lockout after repeated failed sign-ins, per username and per address.
 * Held in memory (the app is a single process) and bounded in size.
 */

const LOCK_MS = 5 * 60 * 1000;
const MAX_ENTRIES = 5000;
export const MAX_PER_USERNAME = 5;
export const MAX_PER_ADDRESS = 20;

interface Entry {
  count: number;
  until: number; // the count is forgotten, and any lock ends, at this time
}

const globalForLock = globalThis as unknown as { __bisvedaLockout?: Map<string, Entry> };
const entries = (globalForLock.__bisvedaLockout ??= new Map<string, Entry>());

function current(key: string): Entry | undefined {
  const e = entries.get(key);
  if (e && e.until <= Date.now()) {
    entries.delete(key);
    return undefined;
  }
  return e;
}

/** Seconds left on a lock, or 0. */
export function lockedFor(key: string, max: number): number {
  const e = current(key);
  return e && e.count >= max ? Math.ceil((e.until - Date.now()) / 1000) : 0;
}

/** Counts an attempt before the password is checked, so that parallel guesses cannot slip past the limit. */
export function countAttempt(key: string): void {
  const count = (current(key)?.count ?? 0) + 1;
  entries.delete(key); // re-insert, so the oldest entry is always first
  if (entries.size >= MAX_ENTRIES) entries.delete(entries.keys().next().value!);
  entries.set(key, { count, until: Date.now() + LOCK_MS });
}

/** Takes back one counted attempt (used when the password turned out to be right). */
export function forgetAttempt(key: string): void {
  const e = current(key);
  if (e && --e.count <= 0) entries.delete(key);
}

export function clearAttempts(key: string): void {
  entries.delete(key);
}
