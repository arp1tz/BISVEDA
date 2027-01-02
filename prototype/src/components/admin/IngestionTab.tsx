"use client";

/** Upload, follow, review and publish documents. */

import React, { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { useRegister } from "./register";
import { BUTTON, CARD } from "./ui";
import { call, usePolling } from "./ingest/api";
import { DecisionDialog, type Decision } from "./ingest/DecisionDialog";
import { JobProgress, WorkerNote } from "./ingest/JobProgress";
import { ReviewPanel } from "./ingest/ReviewPanel";
import { UploadForm, type Prefill } from "./ingest/UploadForm";
import { UploadList } from "./ingest/UploadList";
import { jobActive, type IngestRecord, type WorkerState } from "./ingest/types";

export function IngestionTab({
  reviewId,
  onReview,
  prefill,
  onPrefillUsed,
}: {
  reviewId: string | null;
  onReview: (versionId: string | null) => void;
  prefill: Prefill | null;
  onPrefillUsed: () => void;
}) {
  const { reload: reloadRegister } = useRegister();
  const [records, setRecords] = useState<IngestRecord[] | null>(null);
  const [worker, setWorker] = useState<WorkerState | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [tracked, setTracked] = useState<string | null>(null);
  const [deciding, setDeciding] = useState<{ id: string; action: Decision } | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [decisions, setDecisions] = useState(0);
  const resultRef = useRef<HTMLParagraphElement>(null);
  const progressRef = useRef<HTMLElement>(null);

  const load = useCallback(async () => {
    try {
      const data = await call<{ records: IngestRecord[]; worker: WorkerState }>("/api/admin/ingest");
      setRecords(data.records);
      setWorker(data.worker);
      setFailed(false);
    } catch (err) {
      console.error("Failed to load uploads:", err);
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const onVisible = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [load]);

  usePolling(load, !!records?.some((r) => jobActive(r.job_state)), 3000);

  // After a refresh, follow whatever is still being processed.
  useEffect(() => {
    if (!tracked) {
      const active = records?.find((r) => jobActive(r.job_state));
      if (active) setTracked(active.id);
    }
  }, [records, tracked]);

  // The pressed button goes away with the decision: move focus to the result.
  useEffect(() => {
    if (result) resultRef.current?.focus();
  }, [result, decisions]);

  const changed = useCallback(() => {
    void load();
    void reloadRegister();
  }, [load, reloadRegister]);

  const follow = (id: string) => {
    setTracked(id);
    requestAnimationFrame(() => progressRef.current?.focus());
  };

  const done = (message: string) => {
    setDeciding(null);
    setResult(message);
    setDecisions((n) => n + 1);
    changed();
  };

  return (
    <div className="flex-1 min-w-0 overflow-y-auto bg-[#F7F8FA] p-3 sm:p-6 text-[#0F172A]">
      {result && (
        <p ref={resultRef} tabIndex={-1} role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-[#228f4a]">
          {result}
        </p>
      )}

      {reviewId && (
        <ReviewPanel
          key={reviewId}
          versionId={reviewId}
          record={records?.find((r) => r.id === reviewId) ?? null}
          worker={worker}
          revision={decisions}
          onBack={() => onReview(null)}
          onChanged={changed}
          onDecide={(action) => setDeciding({ id: reviewId, action })}
        />
      )}

      {/* Kept mounted while reviewing, so a half-filled form is not lost. */}
      <div className={reviewId ? "hidden" : "space-y-4"}>
        <div className={`${CARD} p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3`}>
          <div>
            <h1 className="text-lg font-black text-[#0B2A4A]">Document ingestion</h1>
            <p className="text-xs text-[#64748B]">
              Upload an edition or an amendment slip. It is searchable in chat only after an officer or administrator publishes it.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              changed();
            }}
            className={BUTTON}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
            Refresh
          </button>
        </div>

        {worker?.running ? (
          <p className="text-xs text-[#64748B]">The ingestion worker is running.</p>
        ) : (
          <WorkerNote worker={worker} waiting={false} running={records?.some((r) => r.job_state === "running")} />
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <section aria-labelledby="upload-heading" className={`${CARD} p-4 sm:p-5 lg:col-span-7`}>
            <h2 id="upload-heading" className="text-sm font-bold text-[#0B2A4A] border-b border-[#E5E7EB] pb-2 mb-3">
              Upload a PDF
            </h2>
            <UploadForm
              prefill={prefill}
              onPrefillUsed={onPrefillUsed}
              onUploaded={(id) => {
                setTracked(id);
                void load();
              }}
              onOpen={onReview}
            />
          </section>
          <section ref={progressRef} tabIndex={-1} aria-labelledby="progress-heading" className={`${CARD} p-4 sm:p-5 lg:col-span-5 min-w-0`}>
            <h2 id="progress-heading" className="text-sm font-bold text-[#0B2A4A] border-b border-[#E5E7EB] pb-2 mb-3">
              Progress
            </h2>
            {tracked ? (
              <>
                <JobProgress
                  key={tracked}
                  versionId={tracked}
                  worker={worker}
                  onChanged={changed}
                  stamp={records?.find((r) => r.id === tracked)?.job_state}
                />
                {records?.some((r) => r.id === tracked && r.status === "staged") && (
                  <button type="button" onClick={() => onReview(tracked)} className={`${BUTTON} mt-3`}>
                    Review it now
                  </button>
                )}
              </>
            ) : (
              <p className="text-xs text-[#64748B]">Nothing is being processed. The steps and log of an upload appear here.</p>
            )}
          </section>
        </div>

        <section aria-labelledby="uploads-heading" className={`${CARD} p-4 sm:p-5`}>
          <h2 id="uploads-heading" className="text-sm font-bold text-[#0B2A4A] border-b border-[#E5E7EB] pb-2 mb-1">
            Uploads{records ? ` (${records.length})` : ""}
          </h2>
          <UploadList
            records={records}
            failed={failed}
            onRetryLoad={() => void load()}
            onReview={onReview}
            onProgress={follow}
            onDecide={(id, action) => setDeciding({ id, action })}
          />
        </section>
      </div>

      {deciding && <DecisionDialog versionId={deciding.id} action={deciding.action} onClose={() => setDeciding(null)} onDone={done} />}
    </div>
  );
}
