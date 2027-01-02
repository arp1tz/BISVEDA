"use client";

/** Publish or reject one staged version, saying beforehand what will happen. */

import React, { useCallback, useEffect, useState } from "react";
import { useUnsaved } from "../leave-guard";
import { versionName, type RegisterDocument } from "../register";
import { BUTTON, DANGER, Dialog, ErrorNote, FIELD, Loading, PRIMARY, Warning } from "../ui";
import { call, send } from "./api";
import type { Detail, TextData } from "./types";

export type Decision = "publish" | "reject";

interface Facts {
  detail: Detail;
  text: TextData;
  document: RegisterDocument;
}

export function DecisionDialog({
  versionId,
  action,
  onClose,
  onDone,
}: {
  versionId: string;
  action: Decision;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [facts, setFacts] = useState<Facts | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [terms, setTerms] = useState("");
  const [reason, setReason] = useState("");
  const [older, setOlder] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useUnsaved(reason !== "");

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const [detail, text] = await Promise.all([
        call<Detail>(`/api/admin/ingest/${versionId}`),
        call<TextData>(`/api/admin/ingest/${versionId}/text`),
      ]);
      const { document } = await call<{ document: RegisterDocument }>(
        `/api/admin/documents/${encodeURIComponent(detail.version.document_id)}`,
      );
      const meta = detail.version.extracted_meta ?? {};
      setTerms((meta.submitted_product_terms?.length ? meta.submitted_product_terms : detail.version.product_terms ?? []).join(", "));
      setFacts({ detail, text, document });
    } catch (err: any) {
      setLoadError(err.message);
    }
  }, [versionId]);

  useEffect(() => {
    void load();
  }, [load]);

  const version = facts?.detail.version;
  const name = version ? `${version.document_id}, ${versionName(version)}` : "this file";
  const register = facts?.document.versions.find((v) => v.id === versionId);
  const amendment = version?.kind === "amendment";
  const notFound = register?.clauses_not_found ?? [];
  const marked = (register?.clauses_named ?? []).filter((c) => !notFound.includes(c));
  const published = facts?.detail.published_edition;

  // The server refuses these too; saying why beforehand saves a failed attempt.
  const blocked =
    action === "publish" && facts
      ? facts.text.search_data === "waiting"
        ? "Corrected text is still being made searchable. Publish when the ingestion worker has finished."
        : facts.text.search_data === "failed"
          ? "Corrected text could not be made searchable. Retry it from the review, then publish."
          : amendment && published?.id !== version!.base_version_id
            ? "The edition this amendment changes is no longer the published edition, so it cannot be published."
            : null
      : null;

  const submit = async () => {
    if (busy || !facts) return;
    setBusy(true);
    setError(null);
    try {
      const body =
        action === "reject"
          ? { action, reason }
          : {
              action,
              ...(!amendment && { product_terms: terms.split(",").map((t) => t.trim()).filter(Boolean) }),
              ...(older && { confirm_older: true }),
            };
      const res = await send<{ marked_clauses?: string[]; unmatched_targets?: string[] }>(`/api/admin/ingest/${versionId}`, "POST", body);
      const clauses = res.marked_clauses
        ? ` Clauses marked as amended: ${res.marked_clauses.join(", ") || "none"}.${res.unmatched_targets?.length ? ` Not found: ${res.unmatched_targets.join(", ")}.` : ""}`
        : "";
      onDone(action === "publish" ? `${name} is published and searchable.${clauses}` : `${name} was rejected.`);
    } catch (err: any) {
      if (err.data?.needs_confirmation === "older_edition") setOlder(err.message);
      else setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Dialog title={action === "publish" ? `Publish ${name}?` : `Reject ${name}?`} onClose={onClose} busy={busy}>
      {!facts ? (
        loadError ? <ErrorNote onRetry={() => void load()}>{loadError}</ErrorNote> : <Loading what="details" />
      ) : action === "reject" ? (
        <div className="space-y-3">
          <p>A rejected file is never searchable. The reason is kept in the record.</p>
          <label className="block font-semibold">
            Reason
            <textarea autoFocus rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} className={`${FIELD} mt-1 font-normal`} />
          </label>
        </div>
      ) : (
        <div className="space-y-3">
          {amendment ? (
            <>
              <p>The amendment becomes searchable in chat, and the clauses it changes are marked in the published edition.</p>
              <dl className="space-y-1">
                <div>
                  <dt className="inline font-semibold">Will be marked as amended: </dt>
                  <dd className="inline">{marked.join(", ") || "no clause"}</dd>
                </div>
                <div>
                  <dt className="inline font-semibold">Named but not found in the edition: </dt>
                  <dd className="inline">{notFound.join(", ") || "none"}</dd>
                </div>
              </dl>
              {!register?.clauses_named?.length && <Warning>No changed clause is listed for this slip, so nothing will be marked.</Warning>}
            </>
          ) : (
            <>
              <p>
                {published
                  ? `It becomes searchable in chat and replaces the published ${versionName({ kind: "edition", amendment_no: null, ...published })}.`
                  : "It becomes searchable in chat. No edition of this document is published yet."}
              </p>
              <label className="block font-semibold">
                Product words
                <span className="block font-normal text-[#64748B]">Words people use for the product, separated by commas.</span>
                <input value={terms} onChange={(e) => setTerms(e.target.value)} className={`${FIELD} mt-1 font-normal`} />
              </label>
            </>
          )}
          {!!facts.text.ocr_pages.length && (
            <Warning>
              {facts.text.ocr_pages.length === 1 ? "Page" : "Pages"} {facts.text.ocr_pages.join(", ")} {facts.text.ocr_pages.length === 1 ? "was" : "were"} read
              from a scan. Compare the figures there with the PDF before publishing.
            </Warning>
          )}
          {facts.text.open.warnings.map((w) => (
            <Warning key={w}>{w}</Warning>
          ))}
          {blocked && <ErrorNote>{blocked}</ErrorNote>}
          {older && (
            <ErrorNote>
              {older} Choose &quot;Publish the older edition&quot; only if that is what you mean to do.
            </ErrorNote>
          )}
        </div>
      )}

      {error && (
        <div className="mt-3">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}

      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button type="button" onClick={onClose} disabled={busy} className={BUTTON}>
          Cancel
        </button>
        <button
          type="button"
          onClick={() => void submit()}
          disabled={!facts || !!blocked}
          aria-disabled={busy}
          className={action === "reject" || older ? DANGER : PRIMARY}
        >
          {busy ? "Saving…" : action === "reject" ? "Reject" : older ? "Publish the older edition" : "Publish"}
        </button>
      </div>
    </Dialog>
  );
}
