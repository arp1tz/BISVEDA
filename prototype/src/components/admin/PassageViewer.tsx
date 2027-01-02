"use client";

/** The searchable passages of a published document, as chat cites them. */

import React, { useCallback, useEffect, useState } from "react";
import { ExternalLink, Search } from "lucide-react";
import { adminFetch } from "./console-session";
import { Empty, ErrorNote, FIELD, FOCUS, Loading } from "./ui";

interface ChunkItem {
  chunk_id: string;
  clause: string;
  clause_title: string;
  page_start: number;
  page_end: number;
  text: string;
  tokens: number;
}

export function PassageViewer({ docId }: { docId: string }) {
  const [chunks, setChunks] = useState<ChunkItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const res = await adminFetch(`/api/admin/docs?doc_id=${encodeURIComponent(docId)}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setChunks((await res.json()).chunks ?? []);
    } catch (err) {
      console.error("Failed to load passages:", err);
      setFailed(true);
    }
  }, [docId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (failed) return <ErrorNote onRetry={() => void load()}>Could not load the passages of this document.</ErrorNote>;
  if (!chunks) return <Loading what="passages" />;

  const q = query.trim().toLowerCase();
  const shown = chunks.filter((c) => !q || [c.clause, c.clause_title ?? "", c.text].some((s) => s.toLowerCase().includes(q)));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative flex-1 min-w-[12rem] max-w-md">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-[#64748B]" aria-hidden="true" />
          <input
            type="search"
            aria-label="Search the passages by clause number, title or words"
            placeholder="Search passages"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className={`${FIELD} pl-9`}
          />
        </div>
        <p role="status" className="text-xs text-[#64748B]">
          Showing {shown.length} of {chunks.length} passages
        </p>
      </div>
      {!shown.length && <Empty>{chunks.length ? "No passage matches." : "This document has no passages."}</Empty>}
      {shown.map((c) => {
        const open = expanded === c.chunk_id;
        return (
          <article key={c.chunk_id} className="rounded-xl border border-[#E5E7EB] bg-white p-3 text-xs">
            <div className="flex flex-wrap items-start justify-between gap-2 mb-2">
              <div className="min-w-0">
                <h3 className="font-bold text-[#0B2A4A] break-words">
                  Clause {c.clause}
                  {c.clause_title && <span className="font-medium text-[#0F172A]">: {c.clause_title}</span>}
                </h3>
                <p className="text-[#64748B]">
                  {c.page_end !== c.page_start ? `Pages ${c.page_start} to ${c.page_end}` : `Page ${c.page_start}`}, {c.tokens} tokens
                </p>
              </div>
              <a
                href={`/api/docs/${docId}#page=${c.page_start}`}
                target="_blank"
                rel="noreferrer"
                className={`inline-flex items-center gap-1 font-semibold text-[#0B2A4A] hover:underline ${FOCUS}`}
              >
                Page {c.page_start} of the PDF
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            </div>
            <p className={`text-[#0F172A] leading-relaxed whitespace-pre-wrap break-words ${open ? "" : "line-clamp-3"}`}>{c.text}</p>
            {c.text.length > 220 && (
              <button
                type="button"
                onClick={() => setExpanded(open ? null : c.chunk_id)}
                aria-expanded={open}
                className={`mt-2 font-semibold text-[#0B2A4A] hover:underline cursor-pointer ${FOCUS}`}
              >
                {open ? "Show less" : "Show the full passage"}
              </button>
            )}
          </article>
        );
      })}
    </div>
  );
}
