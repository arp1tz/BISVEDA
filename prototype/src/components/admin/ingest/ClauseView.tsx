"use client";

/** One clause's text: what was read, and for officers and admins the correction of it. */

import React, { useState } from "react";
import { BUTTON, ErrorNote, FIELD, PRIMARY, Warning, formatTime } from "../ui";
import { send } from "./api";
import type { Clause } from "./types";

/** Typed but not saved. `revision` is the saved text it was typed over. */
export interface Draft {
  text: string;
  title: string;
  revision: string;
}

export const clauseName = (c: Clause) => [c.number, c.title].filter(Boolean).join(" ") || c.kind.replace("_", " ");

export function ClauseView({
  versionId,
  clause,
  canCorrect,
  draft,
  onDraft,
  onSaved,
  onRefused,
}: {
  versionId: string;
  clause: Clause;
  canCorrect: boolean;
  draft: Draft | undefined;
  onDraft: (draft: Draft | undefined) => void;
  onSaved: () => Promise<void>;
  onRefused: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const stale = !!draft && draft.revision !== clause.revision;

  const save = async () => {
    if (busy || !draft) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await send<{ changed: boolean }>(`/api/admin/ingest/${versionId}/text`, "PATCH", {
        clause_id: clause.id,
        revision: draft.revision,
        text: draft.text,
        ...(clause.title_editable && draft.title !== (clause.title ?? "") && { title: draft.title }),
      });
      await onSaved();
      onDraft(undefined);
      setMessage(res.changed ? "Saved. The corrected text is being made searchable." : "Nothing was different, so nothing was changed.");
    } catch (err: any) {
      setError(err.message);
      // What was typed stays; the saved text is loaded again so a newer version shows.
      await onRefused();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 text-xs">
      <div>
        <h3 className="text-sm font-bold text-[#0B2A4A] break-words">{clauseName(clause)}</h3>
        <p className="text-[#64748B]">
          {clause.page_end !== clause.page_start ? `Pages ${clause.page_start} to ${clause.page_end}` : `Page ${clause.page_start}`}
        </p>
      </div>

      {!!clause.check.length && <Warning>These figures may be misread: {clause.check.join(", ")}. Check them in the PDF.</Warning>}
      {clause.corrected && (
        <div className="rounded-lg border border-[#E5E7EB] bg-slate-50 px-3 py-2">
          <p>
            Corrected by {clause.corrected.by} on {formatTime(clause.corrected.at)}.
            {clause.corrected.waiting ? " Not searchable yet." : ""}
          </p>
          <details className="mt-1">
            <summary className="cursor-pointer font-semibold text-[#0B2A4A]">Show the original reading</summary>
            {clause.corrected.original_title !== clause.title && <p className="mt-1 font-semibold">{clause.corrected.original_title}</p>}
            <p className="mt-1 whitespace-pre-wrap break-words text-[#64748B]">{clause.corrected.original_text}</p>
          </details>
        </div>
      )}

      {draft ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
          className="space-y-2"
        >
          {stale && (
            <Warning>
              <p className="font-semibold">This clause was changed after you opened it. Your typing is kept below.</p>
              <p className="mt-1">Saved now:</p>
              <p className="whitespace-pre-wrap break-words text-[#0F172A] max-h-40 overflow-y-auto" tabIndex={0}>
                {clause.text}
              </p>
              <button type="button" onClick={() => onDraft({ ...draft, revision: clause.revision })} className={`${BUTTON} mt-2`}>
                I have compared them: let me save my text over it
              </button>
            </Warning>
          )}
          {clause.title_editable && (
            <label className="block font-semibold">
              Title
              <input value={draft.title} onChange={(e) => onDraft({ ...draft, title: e.target.value })} className={`${FIELD} mt-1 font-normal`} />
            </label>
          )}
          <label className="block font-semibold">
            Text of the clause
            <textarea
              autoFocus
              rows={14}
              value={draft.text}
              onChange={(e) => onDraft({ ...draft, text: e.target.value })}
              className={`${FIELD} mt-1 font-normal leading-relaxed`}
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={stale} aria-disabled={busy} className={PRIMARY}>
              {busy ? "Saving…" : "Save correction"}
            </button>
            <button
              type="button"
              onClick={() => {
                setError(null);
                onDraft(undefined);
              }}
              className={BUTTON}
            >
              Discard my typing
            </button>
          </div>
        </form>
      ) : (
        <>
          <p className="whitespace-pre-wrap break-words leading-relaxed">{clause.text || "This clause has no text of its own."}</p>
          {canCorrect && (
            <button
              type="button"
              onClick={() => {
                setMessage(null);
                onDraft({ text: clause.text, title: clause.title ?? "", revision: clause.revision });
              }}
              className={BUTTON}
            >
              Correct this text
            </button>
          )}
        </>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}
      {message && (
        <p role="status" className="text-[#228f4a] font-semibold">
          {message}
        </p>
      )}
    </div>
  );
}
