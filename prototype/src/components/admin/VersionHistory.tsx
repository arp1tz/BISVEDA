"use client";

/** One document's editions and amendments from the register, and what its PDFs print about earlier ones. */

import React from "react";
import { ExternalLink } from "lucide-react";
import { versionName, type PrintedEntry, type RegisterDocument, type RegisterVersion } from "./register";
import { BUTTON, Empty, StatusBadge, formatDate, formatSize } from "./ui";

const words = (key: string) => key.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

function Version({ v, onReview }: { v: RegisterVersion; onReview: (id: string) => void }) {
  const name = versionName(v);
  const events = [
    `Uploaded ${formatDate(v.uploaded_at)}${v.uploaded_by ? ` by ${v.uploaded_by}` : ""}`,
    v.published_at && (v.status === "published" || v.status === "superseded") && `Published ${formatDate(v.published_at)}${v.approved_by ? ` by ${v.approved_by}` : ""}`,
    v.superseded_at && `Replaced ${formatDate(v.superseded_at)}`,
  ].filter(Boolean);
  return (
    <li className="rounded-xl border border-[#E5E7EB] bg-white p-3 text-xs space-y-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <h4 className="font-bold text-[#0B2A4A] break-words">
            {name}
            {v.kind === "edition" && v.edition_year && v.edition_label && !v.edition_label.includes(String(v.edition_year)) ? ` (${v.edition_year})` : ""}
          </h4>
          <StatusBadge status={v.status} />
        </div>
        <div className="flex flex-wrap gap-2">
          <a href={v.file_url} target="_blank" rel="noreferrer" className={BUTTON} aria-label={`Open the PDF of ${name}`}>
            PDF
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
          <button type="button" onClick={() => onReview(v.id)} className={BUTTON} aria-label={`Review ${name}`}>
            Review
          </button>
        </div>
      </div>
      <p className="text-[#64748B] break-words">
        {v.file_name} ({formatSize(v.file_bytes)}
        {v.pages ? `, ${v.pages} ${v.pages === 1 ? "page" : "pages"}` : ""}). {events.join(". ")}.
      </p>
      {v.kind === "amendment" && (
        <p className="break-words">
          {v.status === "published" ? "Clauses marked as amended: " : "Clauses the slip changes: "}
          <span className="font-mono font-semibold">
            {[...new Set(v.status === "published" ? v.clauses_changed?.map((c) => c.number) : v.clauses_named)].join(", ") || "none"}
          </span>
          {!!v.clauses_not_found?.length && <span className="text-[#B45309] font-semibold">. Not found in the edition: {v.clauses_not_found.join(", ")}</span>}
        </p>
      )}
    </li>
  );
}

function Printed({ entry }: { entry: PrintedEntry }) {
  const f = entry.facts;
  const amendment = entry.kind === "amendment";
  const title = amendment ? `Amendment No. ${f.amendment_number}` : [f.version, f.year].filter(Boolean).join(", ");
  const rest = Object.entries(f).filter(([k, val]) => val && !["version", "year", "summary", "status", "amendment_number"].includes(k));
  return (
    <li className="rounded-xl border border-[#E5E7EB] bg-slate-50 p-3 text-xs space-y-1">
      <h4 className="font-bold text-[#0B2A4A]">{title}</h4>
      {f.summary && <p className="break-words">{f.summary}</p>}
      <dl className="text-[#64748B]">
        {rest.map(([k, val]) => (
          <div key={k} className="break-words">
            <dt className="inline font-semibold">{words(k)}: </dt>
            <dd className="inline">{String(val)}</dd>
          </div>
        ))}
      </dl>
    </li>
  );
}

export function VersionHistory({ doc, onReview }: { doc: RegisterDocument; onReview: (id: string) => void }) {
  const editions = doc.versions.filter((v) => v.kind === "edition").reverse();
  const amendments = doc.versions.filter((v) => v.kind === "amendment").reverse();
  const current = editions.find((v) => v.status === "published");
  const printed = current?.printed_history ?? doc.versions.flatMap((v) => v.printed_history);
  const group = (title: string, list: RegisterVersion[], none: string) => (
    <section>
      <h3 className="text-xs font-bold uppercase tracking-wider text-[#64748B] mb-2">
        {title} ({list.length})
      </h3>
      {list.length ? (
        <ul className="space-y-2">
          {list.map((v) => (
            <Version key={v.id} v={v} onReview={onReview} />
          ))}
        </ul>
      ) : (
        <Empty>{none}</Empty>
      )}
    </section>
  );

  return (
    <div className="space-y-5">
      {group("Uploaded editions", editions, "No edition has been uploaded.")}
      {group("Uploaded amendments", amendments, "No amendment slip has been uploaded for this document.")}
      <section>
        <h3 className="text-xs font-bold uppercase tracking-wider text-[#64748B] mb-2">Printed in the {current ? "published" : "uploaded"} PDF</h3>
        {printed.length ? (
          <ul className="space-y-2">
            {printed.map((e) => (
              <Printed key={e.id} entry={e} />
            ))}
          </ul>
        ) : (
          <Empty>No earlier history is recorded from this file.</Empty>
        )}
      </section>
    </div>
  );
}
