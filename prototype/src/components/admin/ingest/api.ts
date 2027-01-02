"use client";

import { useEffect, useRef } from "react";
import { adminFetch } from "../console-session";

/** JSON from a staff API; a refusal is thrown with the server's own words. */
export async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await adminFetch(url, { cache: "no-store", ...init });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `The request failed (HTTP ${res.status}).`), { status: res.status, data });
  return data as T;
}

export const send = <T,>(url: string, method: "POST" | "PATCH", body: unknown) =>
  call<T>(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** Calls `refresh` every few seconds, only while `active` and the tab is visible. */
export function usePolling(refresh: () => unknown, active: boolean, ms = 2000) {
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    if (!active) return;
    let timer: number | undefined;
    const stop = () => window.clearInterval(timer);
    const start = () => {
      stop();
      if (document.visibilityState === "visible") timer = window.setInterval(() => void latest.current(), ms);
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") void latest.current();
      start();
    };
    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [active, ms]);
}
