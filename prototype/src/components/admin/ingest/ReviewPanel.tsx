"use client";

/** Everything an officer looks at before publishing one version: text beside the PDF, what to check, details and log. */

import React, { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { useLeave, useUnsaved } from "../leave-guard";
import { versionName } from "../register";
import { BUTTON, ErrorNote, FIELD, FOCUS, CARD, Loading, StatusBadge, Warning, formatTime } from "../ui";
import { call, send, usePolling } from "./api";
import { ChangedClauses } from "./ChangedClauses";
import { ClauseView, clauseName, type Draft } from "./ClauseView";
import { Decide } from "./Decide";
import type { Decision } from "./DecisionDialog";
import { JobProgress, LogList, WorkerNote } from "./JobProgress";
import type { Detail, IngestRecord, TextData, WorkerState } from "./types";

const VIEWS = { text: "Text and PDF", details: "Details", log: "Processing log" };
const FIELDS: Record<string, string> = {
  standard_id: "Standard number",
  title: "Title",
  edition_year: "Year",
  amendment_no: "Amendment number",
  kind: "Edition or amendment",
};

interface Note {
  page: number;
  text: string;
}

/** What has to be looked at, each tied to its page. */
function findings(detail: Detail, text: TextData): Note[] {
  const poor: { page: number; used: string }[] = detail.version.extracted_meta?.parse?.poor_text_pages ?? [];
  return [
    ...text.open.unclear.map((u) => ({ page: u.page, text: `Could not be read with certainty: "${u.text}"` })),
    ...text.open.unread_lines.map((u) => ({
      page: u.page,
      text: `${u.lines} ${u.lines === 1 ? "line is" : "lines are"} missing: the page image could not be read there.`,
    })),
    ...text.open.suspect_numbers.map((s) => ({ page: s.page, text: `These figures may be misread: ${s.values.join(", ")}` })),
    ...poor
      .filter((p) => p.used !== "ocr")
      .map((p) => ({ page: p.page, text: "The text of this page reads badly and the page image did not read better." })),
  ].sort((a, b) => a.page - b.page);
}

export function ReviewPanel({
  versionId,
  record,
  worker,
  revision,
  onBack,
  onChanged,
  onDecide,
}: {
  versionId: string;
  record: IngestRecord | null;
  worker: WorkerState | null;
  /** Goes up after a decision, to load this version again. */
  revision: number;
  onBack: () => void;
  onChanged: () => void;
  onDecide: (action: Decision) => void;
}) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [text, setText] = useState<TextData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<keyof typeof VIEWS>("text");
  const [selected, setSelected] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState("");
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [retryError, setRetryError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const leave = useLeave();

  const load = useCallback(async () => {
    try {
      const [d, t] = await Promise.all([
        call<Detail>(`/api/admin/ingest/${versionId}`),
        call<TextData>(`/api/admin/ingest/${versionId}/text`),
      ]);
      setDetail(d);
      setText(t);
      setError(null);
    } catch (err: any) {
      setError(`Could not load this file. ${err.message}`);
    }
  }, [versionId]);

  useEffect(() => {
    void load();
  }, [load, revision, record?.status, record?.job_state]);

  const loaded = !!detail;
  useEffect(() => {
    if (loaded) headingRef.current?.focus();
  }, [loaded]);

  const waiting = text?.search_data === "waiting";
  usePolling(load, waiting, 3000);
  const wasWaiting = useRef(false);
  useEffect(() => {
    if (wasWaiting.current && !waiting) onChanged();
    wasWaiting.current = !!waiting;
  }, [waiting, onChanged]);

  const changed = (c: TextData["clauses"][number]) => {
    const d = drafts[c.id];
    return !!d && (d.text !== c.text || d.title !== (c.title ?? ""));
  };
  const dirty = !!text?.clauses.some(changed);
  useUnsaved(dirty, "review");

  const back = (
    <button type="button" onClick={() => leave(onBack, "review")} className={BUTTON}>
      <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
      Back to uploads
    </button>
  );

  if (!detail || !text) {
    return (
      <div className="space-y-3">
        {back}
        {error ? <ErrorNote onRetry={() => void load()}>{error}</ErrorNote> : <Loading what="the review" />}
      </div>
    );
  }

  const v = detail.version;
  const meta = v.extracted_meta ?? {};
  const uploadedBy: string = meta.uploaded_by_label ?? "";
  const name = `${v.document_id} ${versionName(v)}`;
  const processed = !["uploaded", "processing", "failed"].includes(v.status);
  const notes = findings(detail, text);
  const depth = new Map(detail.clauses.map((c) => [c.id, c.depth]));
  const q = filter.trim().toLowerCase();
  const shown = text.clauses.filter((c) => !q || clauseName(c).toLowerCase().includes(q) || c.text.toLowerCase().includes(q));
  const clause = text.clauses.find((c) => c.id === selected) ?? text.clauses[0];
  const pages = v.page_count ?? 1;
  const pdf = `/api/admin/ingest/${v.id}/file`;
  const items: { page: number; action?: string; heading: string }[] = meta.amendment?.items ?? [];
  const scanned = text.ocr_pages.includes(page);
  const pageNotes = notes.filter((n) => n.page === page);

  const select = (id: string, at: number) => {
    setSelected(id);
    setPage(at);
  };
  const goToPage = (at: number) => {
    setPage(at);
    const on = text.clauses.filter((c) => c.page_start <= at && c.page_end >= at);
    const first = on.find((c) => c.check.length) ?? on[0];
    if (first) setSelected(first.id);
  };

  const retry = async () => {
    if (retrying) return;
    setRetrying(true);
    setRetryError(null);
    try {
      await send(`/api/admin/ingest/${versionId}`, "POST", { action: "reprocess" });
      onChanged();
      await load();
    } catch (err: any) {
      setRetryError(err.message);
    } finally {
      setRetrying(false);
    }
  };

  return (
    <div className="space-y-3">
      {back}
      <div className={`${CARD} p-4 sm:p-5 space-y-3`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 ref={headingRef} tabIndex={-1} className="text-lg font-black text-[#0B2A4A] break-words">
                {name}
              </h1>
              <StatusBadge status={v.status} />
            </div>
            <p className="text-xs text-[#0F172A] break-words">{meta.submitted_title ?? v.document_title}</p>
            <p className="text-xs text-[#64748B] break-words">
              {v.file_name}. Uploaded {formatTime(v.uploaded_at)}
              {uploadedBy ? ` by ${uploadedBy}` : ""}.
            </p>
          </div>
          {v.status === "staged" && <Decide uploadedBy={uploadedBy} name={name} onDecide={(action) => leave(() => onDecide(action), "review")} />}
        </div>

        {error && <ErrorNote onRetry={() => void load()}>{error} What is shown may be out of date.</ErrorNote>}

        {!processed ? (
          <JobProgress versionId={versionId} worker={worker} onChanged={onChanged} stamp={record?.job_state} />
        ) : (
          <>
            {!!text.ocr_pages.length && (
              <Warning>
                <strong>
                  {text.ocr_pages.length === 1 ? "Page" : "Pages"} {text.ocr_pages.join(", ")} {text.ocr_pages.length === 1 ? "was" : "were"} read from a
                  scan.
                </strong>{" "}
                Compare every figure with the PDF, even where nothing is marked.
              </Warning>
            )}
            {text.open.warnings.map((w) => (
              <Warning key={w}>{w}</Warning>
            ))}
            {!!text.open.mismatches.length && (
              <Warning>
                The PDF says something different from what was typed at upload.{" "}
                <button type="button" onClick={() => setView("details")} className={`underline font-semibold cursor-pointer ${FOCUS}`}>
                  See the differences
                </button>
              </Warning>
            )}
            {waiting && (
              <div role="status" className="space-y-2">
                <Warning>Corrected text is being made searchable. It can be published when that has finished.</Warning>
                <WorkerNote worker={worker} waiting />
              </div>
            )}
            {text.search_data === "failed" && (
              <ErrorNote>
                Corrected text could not be made searchable. {text.search_data_error}{" "}
                <button type="button" onClick={() => void retry()} aria-disabled={retrying} className={BUTTON}>
                  {retrying ? "Queuing…" : "Retry"}
                </button>
              </ErrorNote>
            )}
            {retryError && <ErrorNote>{retryError}</ErrorNote>}
            {(v.status === "published" || v.status === "superseded") && (
              <p className="text-xs text-[#64748B]">This version has been published, so its text can no longer be changed.</p>
            )}

            {v.kind === "amendment" && <ChangedClauses detail={detail} onSaved={load} />}

            <div role="group" aria-label="What to show" className="flex flex-wrap gap-1 border-b border-[#E5E7EB] pb-2">
              {(Object.keys(VIEWS) as (keyof typeof VIEWS)[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={view === key}
                  onClick={() => setView(key)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${FOCUS} ${
                    view === key ? "bg-[#0B2A4A] text-white" : "text-[#64748B] hover:bg-slate-100"
                  }`}
                >
                  {VIEWS[key]}
                </button>
              ))}
            </div>

            {view === "log" && <LogList logs={detail.logs} />}

            {view === "details" && (
              <div className="space-y-4 text-xs">
                <div>
                  <h2 className="font-bold text-[#0B2A4A] mb-1">Differences between the upload and the PDF</h2>
                  {!text.open.mismatches.length ? (
                    <p className="text-[#64748B]">No differences were found.</p>
                  ) : (
                    <ul className="space-y-1">
                      {text.open.mismatches.map((m) => (
                        <li key={m.field} className="break-words">
                          <strong>{FIELDS[m.field] ?? m.field}:</strong> typed at upload &quot;{String(m.uploaded ?? "nothing")}&quot;, the PDF says &quot;
                          {String(m.detected ?? "nothing")}&quot;
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div>
                  <h2 className="font-bold text-[#0B2A4A] mb-1">What was read</h2>
                  <p>
                    {v.page_count ?? 0} pages, {text.ocr_pages.length} read from a scan. {meta.structure?.clauses ?? 0} clauses,{" "}
                    {meta.structure?.annexes ?? 0} annexes, {meta.structure?.tables ?? 0} tables, {meta.structure?.figures ?? 0} figures.
                  </p>
                </div>
                {!!items.length && (
                  <div>
                    <h2 className="font-bold text-[#0B2A4A] mb-1">Items in the slip</h2>
                    <ul className="space-y-1">
                      {items.map((item, i) => (
                        <li key={i} className="break-words">
                          Page {item.page}: {item.heading}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {view === "text" && (
              <div className="space-y-3">
                {!!notes.length && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs">
                    <h2 className="font-bold text-[#B45309] mb-1">To check ({notes.length})</h2>
                    <ul className="space-y-1 max-h-32 overflow-y-auto">
                      {notes.map((n, i) => (
                        <li key={i}>
                          <button type="button" onClick={() => goToPage(n.page)} className={`text-left cursor-pointer underline-offset-2 hover:underline ${FOCUS}`}>
                            <strong>Page {n.page}:</strong> {n.text}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-[minmax(14rem,18rem)_minmax(0,1fr)_minmax(0,1fr)] gap-3 items-start">
                  <div className="space-y-3 min-w-0 2xl:contents">
                    <nav aria-label="Clauses" className="rounded-xl border border-[#E5E7EB] p-2 min-w-0">
                      <input
                        type="search"
                        value={filter}
                        onChange={(e) => setFilter(e.target.value)}
                        aria-label="Find a clause by number, title or words"
                        placeholder="Find a clause"
                        className={`${FIELD} mb-2`}
                      />
                      {!shown.length ? (
                        <p className="p-2 text-xs text-[#64748B]">{text.clauses.length ? "No clause matches." : "No clauses were read."}</p>
                      ) : (
                        <ul className="max-h-56 2xl:max-h-[70vh] overflow-y-auto">
                          {shown.map((c) => {
                            const flags = [
                              c.check.length ? "check figures" : "",
                              c.corrected ? "corrected" : "",
                              changed(c) ? "not saved" : "",
                            ].filter(Boolean);
                            return (
                              <li key={c.id}>
                                <button
                                  type="button"
                                  onClick={() => select(c.id, c.page_start)}
                                  aria-current={clause?.id === c.id ? "true" : undefined}
                                  style={{ paddingLeft: `${Math.min(Math.max((depth.get(c.id) ?? 1) - 1, 0), 5) * 0.75 + 0.5}rem` }}
                                  className={`w-full text-left rounded-md py-1 pr-2 text-xs cursor-pointer break-words focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#0B2A4A] ${
                                    clause?.id === c.id ? "bg-[#0B2A4A] text-white font-semibold" : "hover:bg-slate-100"
                                  }`}
                                >
                                  {clauseName(c)}
                                  <span className={clause?.id === c.id ? "opacity-80" : "text-[#64748B]"}> p. {c.page_start}</span>
                                  {!!flags.length && (
                                    <span className={`ml-1 font-semibold ${clause?.id === c.id ? "" : "text-[#B45309]"}`}>({flags.join(", ")})</span>
                                  )}
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </nav>

                    <div className="rounded-xl border border-[#E5E7EB] p-3 min-w-0">
                      {clause ? (
                        <ClauseView
                          key={clause.id}
                          versionId={v.id}
                          clause={clause}
                          canCorrect={text.can_correct}
                          draft={drafts[clause.id]}
                          onDraft={(d) =>
                            setDrafts((all) => {
                              const next = { ...all };
                              if (d) next[clause.id] = d;
                              else delete next[clause.id];
                              return next;
                            })
                          }
                          onSaved={async () => {
                            await load();
                            onChanged();
                          }}
                          onRefused={load}
                        />
                      ) : (
                        <p className="text-xs text-[#64748B]">There is no text to show.</p>
                      )}
                    </div>
                  </div>

                  <div className="rounded-xl border border-[#E5E7EB] p-3 min-w-0 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <button type="button" onClick={() => goToPage(page - 1)} disabled={page <= 1} className={BUTTON}>
                          Previous page
                        </button>
                        <span role="status" className="font-semibold whitespace-nowrap">
                          Page {page} of {pages}
                        </span>
                        <button type="button" onClick={() => goToPage(page + 1)} disabled={page >= pages} className={BUTTON}>
                          Next page
                        </button>
                      </div>
                      <a href={`${pdf}#page=${page}`} target="_blank" rel="noreferrer" className={BUTTON}>
                        Open PDF in a new tab
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      </a>
                    </div>
                    {scanned && <Warning>Read from a scan: compare the figures on this page with the PDF.</Warning>}
                    {pageNotes.map((n, i) => (
                      <Warning key={i}>{n.text}</Warning>
                    ))}
                    {/* A new frame per page: the browser's PDF viewer ignores a changed #page on the same one. */}
                    <iframe key={page} src={`${pdf}#page=${page}&view=FitH`} title={`PDF of ${name}, page ${page}`} className="w-full h-[70vh] rounded-lg border border-[#E5E7EB]" />
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
