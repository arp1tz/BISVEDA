"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { History, RefreshCw } from "lucide-react";
import { adminFetch } from "./console-session";

interface ActivityEntry {
  id: number;
  at: string;
  username: string | null;
  action: string;
  document_id: string | null;
  edition: string | null;
}

interface ActivityPage {
  entries: ActivityEntry[];
  next_before: number | null;
}

const ACTION_LABELS: Record<string, string> = {
  "version.upload": "Uploaded",
  "version.publish": "Approved",
  "version.reject": "Rejected",
  "version.reprocess": "Sent for processing again",
  "version.edit": "Edited details",
  "auth.login": "Signed in",
};

const formatTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

const BUTTON =
  "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E5E7EB] bg-white hover:bg-slate-50 text-xs font-semibold text-[#0B2A4A] shadow-2xs cursor-pointer shrink-0 aria-disabled:opacity-50";

export function ActivityTab() {
  const [entries, setEntries] = useState<ActivityEntry[]>([]);
  const [nextBefore, setNextBefore] = useState<number | null>(null);
  const [loading, setLoading] = useState<"first" | "older" | null>("first");
  const [error, setError] = useState<string | null>(null);
  const [askedForOlder, setAskedForOlder] = useState(false);
  const endRef = useRef<HTMLParagraphElement>(null);

  /** With no `before`, starts again from the newest entry. */
  const load = useCallback(async (before: number | null) => {
    setLoading(before === null ? "first" : "older");
    setError(null);
    try {
      const res = await adminFetch(`/api/admin/audit?limit=50${before === null ? "" : `&before=${before}`}`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const page = (await res.json()) as ActivityPage;
      setEntries((prev) => (before === null ? page.entries : [...prev, ...page.entries]));
      setNextBefore(page.next_before);
      setAskedForOlder(before !== null);
    } catch (err) {
      console.error("Failed to load activity:", err);
      setError(before === null ? "Could not load the activity list." : "Could not load older entries.");
    } finally {
      setLoading(null);
    }
  }, []);

  useEffect(() => {
    void load(null);
  }, [load]);

  // The "Show older" button goes away on the last page: keep keyboard focus in the list.
  useEffect(() => {
    if (askedForOlder && nextBefore === null) endRef.current?.focus();
  }, [askedForOlder, nextBefore]);

  return (
    <div className="flex-1 min-w-0 flex flex-col overflow-y-auto bg-[#F7F8FA] p-3 sm:p-6 text-[#0F172A]">
      <div className="bg-white rounded-2xl border border-[#E5E7EB] p-4 sm:p-5 shadow-2xs">
        <div className="flex items-center justify-between gap-3 border-b border-[#E5E7EB] pb-3 mb-3">
          <div>
            <h1 className="text-sm font-bold text-[#0B2A4A] flex items-center gap-2">
              <History className="h-4 w-4" aria-hidden="true" />
              <span>Activity</span>
            </h1>
            <p className="text-xs text-[#64748B]">Who did what, newest first. Times are in your local time.</p>
          </div>
          <button
            type="button"
            onClick={() => {
              if (!loading) void load(null);
            }}
            aria-disabled={loading !== null}
            className={BUTTON}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading === "first" ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>

        {error && (
          <p role="alert" className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#bd2f2f]">
            {error} Check your connection, then use {entries.length && nextBefore !== null ? "Show older or Refresh" : "Refresh"}.
          </p>
        )}

        {loading === "first" && entries.length === 0 ? (
          <p role="status" className="py-12 text-center text-xs text-[#64748B]">
            Loading activity…
          </p>
        ) : entries.length === 0 ? (
          !error && <p className="py-12 text-center text-xs text-[#64748B]">No activity recorded yet.</p>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="hidden md:table-header-group bg-slate-50 text-[#64748B] border-b border-[#E5E7EB]">
              <tr>
                <th scope="col" className="py-2.5 px-3 font-semibold">Who</th>
                <th scope="col" className="py-2.5 px-3 font-semibold">What</th>
                <th scope="col" className="py-2.5 px-3 font-semibold">Document</th>
                <th scope="col" className="py-2.5 px-3 font-semibold">Edition</th>
                <th scope="col" className="py-2.5 px-3 font-semibold">Date and time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {entries.map((e) => (
                // On a phone each entry wraps into a short block instead of five narrow columns.
                <tr key={e.id} className="flex flex-wrap gap-x-2 gap-y-0.5 py-2 md:table-row md:py-0 hover:bg-slate-50/70">
                  <td className="md:py-2.5 md:px-3 font-semibold break-all">{e.username ?? "Unknown"}</td>
                  <td className="md:py-2.5 md:px-3">{ACTION_LABELS[e.action] ?? e.action}</td>
                  <td className={`md:py-2.5 md:px-3 font-mono font-bold text-[#0B2A4A] ${e.document_id ? "" : "hidden md:table-cell"}`}>
                    {e.document_id ?? "-"}
                  </td>
                  <td className={`md:py-2.5 md:px-3 text-slate-600 ${e.edition ? "" : "hidden md:table-cell"}`}>{e.edition ?? "-"}</td>
                  <td className="basis-full md:py-2.5 md:px-3 text-[#64748B] md:whitespace-nowrap">
                    <time dateTime={e.at}>{formatTime(e.at)}</time>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {entries.length > 0 && (
          <div className="pt-3 text-center">
            {nextBefore !== null ? (
              <button
                type="button"
                onClick={() => {
                  if (!loading) void load(nextBefore);
                }}
                aria-disabled={loading !== null}
                className={BUTTON}
              >
                {loading === "older" ? "Loading…" : "Show older"}
              </button>
            ) : (
              askedForOlder && (
                <p ref={endRef} tabIndex={-1} className="text-xs text-[#64748B]">
                  No older entries.
                </p>
              )
            )}
          </div>
        )}
      </div>
    </div>
  );
}
