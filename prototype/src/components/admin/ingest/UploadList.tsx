"use client";

/** Every uploaded version, newest first. */

import React from "react";
import { BUTTON, Empty, ErrorNote, Loading, StatusBadge, formatSize, formatTime } from "../ui";
import { Decide } from "./Decide";
import type { Decision } from "./DecisionDialog";
import type { IngestRecord } from "./types";

export const recordName = (r: IngestRecord) =>
  `${r.standard_id} ${r.kind === "amendment" ? `Amendment No. ${r.amendment_no}` : r.version || "edition"}`;

export function UploadList({
  records,
  failed,
  onRetryLoad,
  onReview,
  onProgress,
  onDecide,
}: {
  records: IngestRecord[] | null;
  failed: boolean;
  onRetryLoad: () => void;
  onReview: (id: string) => void;
  onProgress: (id: string) => void;
  onDecide: (id: string, action: Decision) => void;
}) {
  return (
    <>
      {failed && (
        <ErrorNote onRetry={onRetryLoad}>
          Could not load the list of uploads.{records ? " What is shown may be out of date." : ""}
        </ErrorNote>
      )}
      {!records ? (
        !failed && <Loading what="uploads" />
      ) : records.length === 0 ? (
        <Empty>Nothing has been uploaded yet.</Empty>
      ) : (
        <ul className="divide-y divide-[#E5E7EB]">
          {records.map((r) => {
            const name = recordName(r);
            const processed = !["uploaded", "processing", "failed"].includes(r.status);
            return (
              <li key={r.id} className="py-3 grid gap-2 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center text-xs">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-[#0B2A4A]">{name}</span>
                    <StatusBadge status={r.status} />
                  </div>
                  <p className="font-medium text-[#0F172A] break-words">{r.title}</p>
                  <p className="text-[#64748B] break-words">
                    {r.file_name} ({formatSize(r.file_size_kb * 1024)}), {r.doc_class || "kind not recorded"}, {r.chunk_count} passages. Uploaded{" "}
                    <time dateTime={r.timestamp}>{formatTime(r.timestamp)}</time>
                    {r.ingested_by ? ` by ${r.ingested_by}` : ""}.
                  </p>
                  {r.error && (r.status === "failed" || r.job_state === "failed") && <p className="text-[#bd2f2f] [overflow-wrap:anywhere]">Reason: {r.error}</p>}
                </div>
                <div className="flex flex-wrap items-center gap-2 lg:justify-end lg:max-w-md">
                  <button
                    type="button"
                    onClick={() => (processed ? onReview(r.id) : onProgress(r.id))}
                    className={BUTTON}
                    aria-label={`${processed ? "Review" : r.status === "failed" ? "See why and retry" : "Progress of"} ${name}`}
                  >
                    {processed ? "Review" : r.status === "failed" ? "See why and retry" : "Progress"}
                  </button>
                  {r.status === "staged" && <Decide uploadedBy={r.ingested_by} name={name} onDecide={(a) => onDecide(r.id, a)} />}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
