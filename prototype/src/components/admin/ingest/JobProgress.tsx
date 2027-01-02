"use client";

/** The real steps and log of one version's latest ingestion job. */

import React, { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Circle, Loader2, XCircle } from "lucide-react";
import { BUTTON, ErrorNote, Loading, Warning, formatTime } from "../ui";
import { call, send, usePolling } from "./api";
import { jobActive, type Detail, type LogLine, type WorkerState } from "./types";

const STEPS = [
  { id: "parsing", label: "Reading the pages" },
  { id: "structuring", label: "Finding the clauses" },
  { id: "embedding", label: "Preparing search" },
  { id: "staging", label: "Saving for review" },
];

export function LogList({ logs }: { logs: LogLine[] }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [logs.length]);
  if (!logs.length) return <p className="text-xs text-[#64748B]">No log lines yet.</p>;
  return (
    <div ref={box} tabIndex={0} role="region" aria-label="Processing log" className="max-h-56 overflow-y-auto rounded-xl border border-[#E5E7EB] bg-slate-50 p-3 font-mono text-[11px] leading-relaxed">
      {logs.map((l, i) => (
        <div key={i} className={`whitespace-pre-wrap [overflow-wrap:anywhere] ${l.level === "error" ? "text-[#bd2f2f]" : l.level === "warn" ? "text-[#B45309]" : "text-[#0F172A]"}`}>
          <span className="text-[#64748B]">{formatTime(l.at)}</span> {l.level === "info" ? "" : l.level === "warn" ? "Warning: " : "Error: "}
          {l.message}
        </div>
      ))}
    </div>
  );
}

/** What to say when nothing will pick the file up. A busy worker can be silent for a while on a long scan. */
export function WorkerNote({ worker, waiting, running }: { worker: WorkerState | null; waiting: boolean; running?: boolean }) {
  if (!worker || worker.running) return null;
  return (
    <Warning>
      <strong>The ingestion worker is not running.</strong>{" "}
      {running
        ? "It has not reported for a while. A long scanned page can cause this; if nothing changes, ask for the worker to be checked."
        : waiting
          ? "This file is stored and waits in the queue. Processing starts when the worker is started (npm run worker:ingest)."
          : "Uploads are stored and wait in the queue until it is started (npm run worker:ingest)."}
    </Warning>
  );
}

export function JobProgress({
  versionId,
  worker,
  onChanged,
  stamp,
}: {
  versionId: string;
  worker: WorkerState | null;
  onChanged: () => void;
  /** The job state the list last saw: a change there (a retry elsewhere) reloads this. */
  stamp?: string | null;
}) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const lastState = useRef<string | null>(null);
  const changed = useRef(onChanged);
  changed.current = onChanged;

  const load = useCallback(async () => {
    try {
      const data = await call<Detail>(`/api/admin/ingest/${versionId}`);
      setDetail(data);
      setError(null);
      const state = data.jobs[0]?.state ?? null;
      if (lastState.current && lastState.current !== state) changed.current();
      lastState.current = state;
    } catch (err: any) {
      setError(`Could not load the progress. ${err.message}`);
    }
  }, [versionId]);

  useEffect(() => {
    void load();
  }, [load, stamp]);

  const job = detail?.jobs[0];
  usePolling(load, jobActive(job?.state) || (!detail && !!error), 2000);

  const retry = async () => {
    if (retrying) return;
    setRetrying(true);
    try {
      await send(`/api/admin/ingest/${versionId}`, "POST", { action: "reprocess" });
      await load();
      changed.current();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setRetrying(false);
    }
  };

  if (!detail) return error ? <ErrorNote onRetry={() => void load()}>{error}</ErrorNote> : <Loading what="progress" />;

  const textOnly = job?.type === "reembed";
  const steps = textOnly ? [{ id: "embedding", label: "Preparing search for the corrected text" }] : STEPS;
  const done = job?.state === "succeeded";
  const at = steps.findIndex((s) => s.id === job?.step);

  return (
    <div className="space-y-3 text-xs">
      <p className="font-semibold text-[#0F172A] break-words">
        {detail.version.document_id}
        {detail.version.amendment_no ? ` Amendment No. ${detail.version.amendment_no}` : ""}
        <span className="block font-normal text-[#64748B]">{detail.version.file_name}</span>
      </p>
      <p role="status" className="sr-only">
        {!job ? "" : done ? "Processing finished." : job.state === "failed" ? "Processing failed." : job.state === "queued" ? "Waiting in the queue." : `${steps[at]?.label ?? "Starting"}.`}
      </p>
      {error && <ErrorNote onRetry={() => void load()}>{error}</ErrorNote>}
      <WorkerNote worker={worker} waiting={job?.state === "queued"} running={job?.state === "running"} />
      {!job ? (
        <p className="text-[#64748B]">No processing is recorded for this file.</p>
      ) : (
        <ol className="space-y-1.5">
          {[{ id: "queued", label: "Stored and queued" }, ...steps].map((s, i) => {
            const idx = i - 1;
            const state =
              done || idx < 0 || idx < at
                ? "done"
                : idx === at && job.state === "failed"
                  ? "failed"
                  : idx === at && job.state === "running"
                    ? "in progress"
                    : "waiting";
            const Icon = state === "done" ? CheckCircle2 : state === "failed" ? XCircle : state === "in progress" ? Loader2 : Circle;
            return (
              <li key={s.id} className="flex items-center gap-2">
                <Icon
                  aria-hidden="true"
                  className={`h-4 w-4 shrink-0 ${state === "done" ? "text-[#228f4a]" : state === "failed" ? "text-[#bd2f2f]" : state === "in progress" ? "text-[#E8710A] animate-spin" : "text-[#64748B]"}`}
                />
                <span className={state === "waiting" ? "text-[#64748B]" : "font-semibold"}>{s.label}</span>
                <span className="ml-auto text-[11px] text-[#64748B]">{state}</span>
              </li>
            );
          })}
        </ol>
      )}
      {job?.state === "queued" && job.error && (
        <Warning>
          The last try did not work: {job.error}. It will be tried again at {formatTime(job.run_after)}.
        </Warning>
      )}
      {job?.state === "failed" && (
        <ErrorNote>
          <strong>Processing failed.</strong> {job.error}
        </ErrorNote>
      )}
      {job?.state === "failed" && (
        <button type="button" onClick={() => void retry()} aria-disabled={retrying} className={BUTTON}>
          {retrying ? "Queuing…" : "Retry processing"}
        </button>
      )}
      <LogList logs={detail.logs} />
    </div>
  );
}
