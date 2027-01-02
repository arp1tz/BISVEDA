"use client";

/** The clauses an amendment slip changes, and for officers and admins the correction of that list. */

import React, { useState } from "react";
import { useConsoleUser } from "../console-session";
import { useUnsaved } from "../leave-guard";
import { useRegister } from "../register";
import { BUTTON, ErrorNote, FIELD, PRIMARY } from "../ui";
import { send } from "./api";
import type { Detail } from "./types";

export function ChangedClauses({ detail, onSaved }: { detail: Detail; onSaved: () => Promise<void> }) {
  const user = useConsoleUser();
  const { documents, reload } = useRegister();
  const meta = detail.version.extracted_meta ?? {};
  const listed: string[] = meta.affected_clauses ?? [];
  const added: string[] = meta.amendment?.new_clauses ?? [];
  const entry = documents?.find((d) => d.id === detail.version.document_id)?.versions.find((v) => v.id === detail.version.id);
  const notFound = entry?.clauses_not_found ?? [];
  const canEdit = user.role !== "staff" && ["staged", "rejected"].includes(detail.version.status);

  const [typed, setTyped] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  useUnsaved(typed !== null && typed !== listed.join(", "), "review");

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || typed === null) return;
    setBusy(true);
    setError(null);
    try {
      const res = await send<{ in_base?: string[]; not_in_base?: string[] }>(`/api/admin/ingest/${detail.version.id}`, "PATCH", {
        affected_clauses: typed.split(",").map((t) => t.trim()).filter(Boolean),
      });
      await Promise.all([onSaved(), reload()]);
      setTyped(null);
      setMessage(
        `Saved. Found in the edition: ${res.in_base?.join(", ") || "none"}. Not found: ${res.not_in_base?.join(", ") || "none"}.`,
      );
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="changed-heading" className="rounded-xl border border-[#E5E7EB] p-3 text-xs space-y-2">
      <h2 id="changed-heading" className="font-bold text-[#0B2A4A]">
        Clauses this amendment changes
      </h2>
      {typed === null ? (
        <>
          <p className="font-mono font-semibold break-words">{listed.join(", ") || "None listed"}</p>
          {!!notFound.length && <p className="text-[#B45309] font-semibold">Not found in the edition it amends: {notFound.join(", ")}</p>}
          {!!added.length && <p className="text-[#64748B]">New clauses the slip adds: {added.join(", ")}</p>}
          {canEdit && (
            <button
              type="button"
              onClick={() => {
                setMessage(null);
                setTyped(listed.join(", "));
              }}
              className={BUTTON}
            >
              Correct this list
            </button>
          )}
        </>
      ) : (
        <form onSubmit={save} className="space-y-2">
          <label className="block font-semibold">
            Clause labels, separated by commas
            <span className="block font-normal text-[#64748B]">For example 6.2, A-2.1, Table 1, Figure 7, ANNEX B</span>
            <input autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} className={`${FIELD} mt-1 font-mono font-normal`} />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" aria-disabled={busy} className={PRIMARY}>
              {busy ? "Saving…" : "Save list"}
            </button>
            <button
              type="button"
              onClick={() => {
                setTyped(null);
                setError(null);
              }}
              className={BUTTON}
            >
              Discard
            </button>
          </div>
        </form>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}
      {message && (
        <p role="status" className="text-[#228f4a] font-semibold">
          {message}
        </p>
      )}
    </section>
  );
}
