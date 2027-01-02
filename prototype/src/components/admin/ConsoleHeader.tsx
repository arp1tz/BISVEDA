"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Building2, ExternalLink, FileText, History, LogOut, Network, UploadCloud, type LucideIcon } from "lucide-react";
import { ROLE_LABELS, useConsoleUser } from "./console-session";
import { useLeave } from "./leave-guard";
import { useRegister } from "./register";

export type ConsoleTab = "graph" | "docs" | "ingest" | "directory" | "activity";

const TABS: { id: ConsoleTab; label: string; icon: LucideIcon }[] = [
  { id: "graph", label: "Knowledge Graph", icon: Network },
  { id: "docs", label: "Documents", icon: FileText },
  { id: "ingest", label: "Document Ingestion", icon: UploadCloud },
  { id: "directory", label: "Directory (Labs & AHC)", icon: Building2 },
  { id: "activity", label: "Activity", icon: History },
];

export function ConsoleHeader({ activeTab, onSelect }: { activeTab: ConsoleTab; onSelect: (tab: ConsoleTab) => void }) {
  const user = useConsoleUser();
  const leave = useLeave();
  const { documents } = useRegister();

  /** Leaving the console by a link does not reload the page, so ask about unsaved typing first. */
  const guardLink = (href: string) => (e: React.MouseEvent) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    leave(() => window.location.assign(href));
  };
  const [signingOut, setSigningOut] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);

  const signOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    setSignOutFailed(false);
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "logout" }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      window.location.assign("/admin/login");
    } catch (err) {
      console.error("Sign-out failed:", err);
      setSignOutFailed(true);
      setSigningOut(false);
    }
  };

  return (
    <header className="border-b border-[#E5E7EB] bg-white px-3 sm:px-4 py-2 shrink-0 z-20 space-y-2">
      <div className="flex items-center justify-between gap-3">
        <Link href="/" onClick={guardLink("/")} className="flex items-center gap-2 font-bold text-sm text-[#0B2A4A] shrink-0">
          <span className="text-[#E8710A] text-lg font-black leading-none">◆</span>
          <span>BISVEDA</span>
          <span className="hidden sm:inline text-[11px] font-semibold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full ml-1">
            Internal Console
          </span>
        </Link>

        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <Link
            href="/chat"
            onClick={guardLink("/chat")}
            className="text-xs font-semibold text-[#0B2A4A] hover:underline flex items-center gap-1 shrink-0"
          >
            <span className="sr-only sm:not-sr-only">Public Assistant</span>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>

          <div className="min-w-0 text-right text-xs leading-tight sm:flex sm:items-center sm:gap-2">
            <span className="block truncate max-w-[16ch] sm:max-w-[28ch] font-semibold text-[#0F172A]" title={user.username}>
              {user.username}
            </span>
            <span className="text-[11px] font-semibold text-[#0B2A4A] sm:bg-slate-100 sm:px-2 sm:py-0.5 sm:rounded-full">
              {ROLE_LABELS[user.role]}
            </span>
          </div>

          <button
            type="button"
            onClick={() => leave(() => void signOut())}
            aria-disabled={signingOut}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:text-[#bd2f2f] hover:bg-red-50 transition-colors cursor-pointer border border-[#E5E7EB] hover:border-red-200 shrink-0 whitespace-nowrap aria-disabled:opacity-50"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{signingOut ? "Signing out…" : "Sign Out"}</span>
          </button>
        </div>
      </div>

      {signOutFailed && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#bd2f2f]">
          Sign-out did not work, so you are still signed in. Check your connection and try again.
        </p>
      )}

      <nav aria-label="Console sections" className="flex flex-wrap items-center gap-1">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => onSelect(id)}
            aria-current={activeTab === id ? "page" : undefined}
            className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
              activeTab === id
                ? "bg-[#0B2A4A] text-white shadow-xs"
                : "text-[#64748B] hover:text-[#0F172A] hover:bg-slate-100"
            }`}
          >
            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {label}
              {id === "docs" && documents ? ` (${documents.length})` : ""}
            </span>
          </button>
        ))}
      </nav>
    </header>
  );
}
