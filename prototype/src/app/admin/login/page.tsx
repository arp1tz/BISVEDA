"use client";

import React, { useEffect, useRef, useState, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { ShieldCheck, Lock, User, ArrowRight, AlertCircle, Eye, EyeOff } from "lucide-react";
import { AppHeader } from "@/components/chat/v9/AppHeader";
import { AppFooter } from "@/components/chat/v9/AppFooter";

/** Only a path on this site may be opened after signing in. */
function localPath(from: string | null): string {
  if (!from) return "/admin";
  try {
    const url = new URL(from, window.location.origin);
    if (url.origin !== window.location.origin || url.pathname.startsWith("//")) return "/admin";
    return url.pathname + url.search;
  } catch {
    return "/admin"; // not an address at all
  }
}

const NO_CONNECTION = "Could not reach the server. Check your connection and try again.";

function failureMessage(res: Response): string {
  if (res.status === 401) return "Wrong username or password.";
  if (res.status === 429) {
    const seconds = Number(res.headers.get("retry-after"));
    if (!(seconds > 0)) return "Too many failed attempts. Try again in a few minutes.";
    const minutes = Math.ceil(seconds / 60);
    return `Too many failed attempts. Try again in about ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
  }
  if (res.status === 503) return "Sign-in is not set up on this server. Ask your administrator.";
  return "Sign-in failed. Try again, and tell your administrator if it keeps happening.";
}

function AdminLoginForm() {
  const searchParams = useSearchParams();
  const from = searchParams.get("from");
  const expired = searchParams.get("expired") === "1";
  const passwordRef = useRef<HTMLInputElement>(null);

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Set after mount so that screen readers hear it arrive in the alert region.
  useEffect(() => {
    if (expired) setError("Your session has ended. Sign in again.");
  }, [expired]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username || !password) return;
    setError(null);
    setLoading(true);

    const fail = (message: string) => {
      setError(message);
      setLoading(false);
      passwordRef.current?.focus();
    };

    let res: Response;
    try {
      res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
    } catch {
      fail(NO_CONNECTION);
      return;
    }

    if (!res.ok) {
      if (res.status === 401) setPassword("");
      fail(failureMessage(res));
      return;
    }

    // A full page load: the footer link preloads /admin while signed out, and the router would
    // reuse that remembered redirect back to this page.
    window.location.assign(localPath(from));
  };

  return (
    <div className="w-full max-w-md bg-white border border-[#E5E7EB] rounded-2xl shadow-sm p-8 space-y-6">
      <div className="text-center space-y-2">
        <div className="inline-flex items-center justify-center h-12 w-12 rounded-2xl bg-[#0B2A4A] text-white shadow-xs mb-2">
          <ShieldCheck className="h-6 w-6 text-[#E8710A]" />
        </div>
        <h1 className="text-xl font-bold text-[#0B2A4A]">Employee Console</h1>
        <p className="text-xs text-[#64748B] leading-relaxed">
          Knowledge Base Graph, Standards Registry &amp; Directory Operations
        </p>
      </div>

      {/* Always present, so a message put into it is announced. */}
      <div role="alert">
        {error && (
          <div className="flex items-center gap-2 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label
            htmlFor="admin-username"
            className="block text-xs font-semibold text-[#0F172A] mb-1.5 uppercase tracking-wider"
          >
            Username
          </label>
          <div className="relative">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-[#64748B]">
              <User className="h-4 w-4" />
            </div>
            <input
              id="admin-username"
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              autoCapitalize="none"
              required
              autoFocus
              className="w-full pl-9 pr-3 py-2.5 bg-[#F7F8FA] border border-[#E5E7EB] rounded-xl text-sm text-[#0F172A] focus:outline-hidden focus:border-[#0B2A4A] focus:ring-2 focus:ring-[#0B2A4A]/10 transition-all"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="admin-password"
            className="block text-xs font-semibold text-[#0F172A] mb-1.5 uppercase tracking-wider"
          >
            Password
          </label>
          <div className="relative">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-[#64748B]">
              <Lock className="h-4 w-4" />
            </div>
            <input
              id="admin-password"
              ref={passwordRef}
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
              className="w-full pl-9 pr-10 py-2.5 bg-[#F7F8FA] border border-[#E5E7EB] rounded-xl text-sm text-[#0F172A] placeholder-[#64748B] focus:outline-hidden focus:border-[#0B2A4A] focus:ring-2 focus:ring-[#0B2A4A]/10 transition-all"
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="absolute inset-y-0 right-0 pr-3 flex items-center text-[#64748B] hover:text-[#0F172A] cursor-pointer"
              title={showPassword ? "Hide password" : "Show password"}
              aria-label={showPassword ? "Hide password" : "Show password"}
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>

        <button
          type="submit"
          disabled={loading || !username || !password}
          className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#0B2A4A] text-white hover:bg-[#081e36] text-sm font-semibold shadow-xs disabled:opacity-40 transition-colors cursor-pointer"
        >
          <span>{loading ? "Signing in…" : "Sign In to Console"}</span>
          <ArrowRight className="h-4 w-4" />
        </button>
      </form>

      <div className="pt-3 border-t border-[#E5E7EB] text-center text-[11px] text-[#64748B]">
        <span>Bureau of Indian Standards · Internal Administrative Access</span>
      </div>
    </div>
  );
}

export default function AdminLoginPage() {
  return (
    <div className="flex flex-col min-h-screen bg-[#F7F8FA] text-[#0F172A] font-sans justify-between">
      <AppHeader />

      <main className="flex-1 flex items-center justify-center p-4">
        <Suspense fallback={<div className="text-xs text-slate-500">Loading console…</div>}>
          <AdminLoginForm />
        </Suspense>
      </main>

      <AppFooter />
    </div>
  );
}
