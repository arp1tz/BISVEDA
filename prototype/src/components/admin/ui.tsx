"use client";

/** Small pieces the console screens share: buttons, status badges, dates, dialogs, loading and error states. */

import React, { useEffect, useId, useRef } from "react";
import { Ban, CheckCircle2, Clock, History, Loader2, XCircle, type LucideIcon } from "lucide-react";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B2A4A]";
const BASE = `inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer aria-disabled:opacity-50 aria-disabled:cursor-default disabled:opacity-50 disabled:cursor-default ${FOCUS}`;
export const BUTTON = `${BASE} border border-[#E5E7EB] bg-white text-[#0B2A4A] hover:bg-slate-50`;
export const PRIMARY = `${BASE} border border-[#0B2A4A] bg-[#0B2A4A] text-white hover:bg-[#081e36]`;
export const DANGER = `${BASE} border border-[#bd2f2f] bg-white text-[#bd2f2f] hover:bg-red-50`;
export const FIELD = `w-full px-3 py-2 bg-white border border-[#E5E7EB] rounded-lg text-xs text-[#0F172A] ${FOCUS}`;
export const CARD = "bg-white rounded-2xl border border-[#E5E7EB] shadow-2xs";
export { FOCUS };

export const formatTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

export const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });

export const formatSize = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

const STATUS: Record<string, { label: string; cls: string; icon: LucideIcon }> = {
  uploaded: { label: "Queued", cls: "bg-slate-100 text-[#0F172A]", icon: Clock },
  processing: { label: "Processing", cls: "bg-slate-100 text-[#0B2A4A]", icon: Loader2 },
  staged: { label: "Waiting to be published", cls: "bg-amber-50 text-[#B45309]", icon: Clock },
  published: { label: "Published", cls: "bg-emerald-50 text-[#228f4a]", icon: CheckCircle2 },
  superseded: { label: "Replaced", cls: "bg-slate-100 text-[#64748B]", icon: History },
  rejected: { label: "Rejected", cls: "bg-slate-100 text-[#0F172A]", icon: Ban },
  failed: { label: "Failed", cls: "bg-red-50 text-[#bd2f2f]", icon: XCircle },
};

export function StatusBadge({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status, cls: "bg-slate-100 text-[#0F172A]", icon: Clock };
  const Icon = s.icon;
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap ${s.cls}`}>
      <Icon className="h-3 w-3" aria-hidden="true" />
      {s.label}
    </span>
  );
}

export function Loading({ what }: { what: string }) {
  return (
    <p role="status" className="py-8 text-center text-xs text-[#64748B]">
      Loading {what}…
    </p>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="py-8 text-center text-xs text-[#64748B]">{children}</p>;
}

export function ErrorNote({ children, onRetry }: { children: React.ReactNode; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#bd2f2f]">
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
      {onRetry && (
        <button type="button" onClick={onRetry} className={BUTTON}>
          Try again
        </button>
      )}
    </div>
  );
}

export function Warning({ children }: { children: React.ReactNode }) {
  return <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-[#B45309] [overflow-wrap:anywhere]">{children}</div>;
}

/** A modal dialog. The browser keeps focus inside it, closes it on Escape and returns focus afterwards. */
export function Dialog({ title, onClose, busy, children }: { title: string; onClose: () => void; busy?: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    const el = ref.current!;
    const back = document.activeElement as HTMLElement | null;
    el.showModal();
    return () => {
      el.close();
      if (back?.isConnected) back.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={heading}
      onKeyDown={(e) => {
        // Handled here so a dialog cannot be closed while its request is running.
        if (e.key === "Escape") {
          e.preventDefault();
          if (!busy) onClose();
        }
      }}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      className="m-auto w-[min(32rem,calc(100vw-1.5rem))] max-h-[90dvh] overflow-y-auto rounded-2xl border border-[#E5E7EB] bg-white p-5 text-xs text-[#0F172A] shadow-xl backdrop:bg-black/50"
    >
      <h2 id={heading} className="text-sm font-bold text-[#0B2A4A] mb-3">
        {title}
      </h2>
      {children}
    </dialog>
  );
}
