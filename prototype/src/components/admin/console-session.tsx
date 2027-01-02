"use client";

/**
 * What every staff console screen shares: who is signed in, and the fetch that
 * goes back to the sign-in page when a staff API says the session is over.
 */

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { Role } from "@/lib/auth/session";

export interface ConsoleUser {
  username: string;
  role: Role;
}

export const ROLE_LABELS: Record<Role, string> = {
  staff: "Staff",
  officer: "Officer",
  admin: "Administrator",
};

function goToSignIn() {
  const from = window.location.pathname + window.location.search;
  window.location.assign(`/admin/login?expired=1&from=${encodeURIComponent(from)}`);
}

/** fetch for the staff APIs. On a 401 it leaves the page, so the caller never continues. */
export async function adminFetch(input: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(input, init);
  if (res.status === 401) {
    goToSignIn();
    return new Promise<Response>(() => {});
  }
  return res;
}

const ConsoleUserContext = createContext<ConsoleUser | null>(null);

export function useConsoleUser(): ConsoleUser {
  const user = useContext(ConsoleUserContext);
  if (!user) throw new Error("useConsoleUser needs ConsoleUserGate above it.");
  return user;
}

/** Loads /api/admin/me once and shows the console only when the user is known. */
export function ConsoleUserGate({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<ConsoleUser | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const res = await adminFetch("/api/admin/me", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setUser((await res.json()) as ConsoleUser);
    } catch (err) {
      console.error("Failed to load the signed-in user:", err);
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
    // A page restored by the Back button still shows what was on it before signing out.
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) window.location.reload();
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, [load]);

  if (user) return <ConsoleUserContext.Provider value={user}>{children}</ConsoleUserContext.Provider>;

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-xs text-[#64748B]">
      {failed ? (
        <>
          <p role="alert" className="text-[#bd2f2f]">
            Could not load your account. Check your connection and try again.
          </p>
          <button
            type="button"
            onClick={() => void load()}
            className="px-3 py-1.5 rounded-lg border border-[#E5E7EB] bg-white font-semibold text-[#0B2A4A] hover:bg-slate-50 cursor-pointer"
          >
            Try again
          </button>
        </>
      ) : (
        <p role="status">Checking your sign-in…</p>
      )}
    </div>
  );
}
