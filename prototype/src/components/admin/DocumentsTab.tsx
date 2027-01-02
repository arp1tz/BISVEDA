"use client";

/** The document register: every document with its editions, amendments, printed history and passages. */

import React, { useState } from "react";
import { ExternalLink, GitBranch, Plus } from "lucide-react";
import { PassageViewer } from "./PassageViewer";
import { useRegister, type RegisterDocument } from "./register";
import type { Prefill } from "./ingest/UploadForm";
import { BUTTON, Empty, ErrorNote, FOCUS, Loading, PRIMARY, StatusBadge } from "./ui";
import { VersionHistory } from "./VersionHistory";

/** The published edition's state, else that of the latest edition. */
const documentStatus = (d: RegisterDocument) => {
  const editions = d.versions.filter((v) => v.kind === "edition");
  return (editions.find((v) => v.status === "published") ?? editions[editions.length - 1])?.status ?? "uploaded";
};

export function DocumentsTab({
  selected,
  onSelect,
  onReview,
  onAdd,
}: {
  selected: string | null;
  onSelect: (id: string) => void;
  onReview: (versionId: string) => void;
  onAdd: (prefill: Prefill) => void;
}) {
  const { documents, failed, reload } = useRegister();
  const [view, setView] = useState<"versions" | "passages">("versions");
  const doc = documents?.find((d) => d.id === selected) ?? documents?.[0];
  const published = !!doc?.versions.some((v) => v.kind === "edition" && v.status === "published");

  React.useEffect(() => {
    void reload();
  }, [reload]);

  return (
    <div className="flex-1 min-w-0 flex flex-col md:flex-row overflow-y-auto md:overflow-hidden bg-[#F7F8FA] text-[#0F172A]">
      <div className="md:w-[300px] xl:w-[380px] shrink-0 border-b md:border-b-0 md:border-r border-[#E5E7EB] bg-white flex flex-col md:min-h-0">
        <div className="p-3 border-b border-[#E5E7EB]">
          <h1 className="text-sm font-bold text-[#0B2A4A]">Documents{documents ? ` (${documents.length})` : ""}</h1>
          <p className="text-xs text-[#64748B]">Standards and forms with their editions and amendments.</p>
        </div>
        {failed && (
          <div className="p-3">
            <ErrorNote onRetry={() => void reload()}>Could not load the documents.</ErrorNote>
          </div>
        )}
        {!documents ? (
          !failed && <Loading what="documents" />
        ) : !documents.length ? (
          <Empty>No document has been uploaded yet.</Empty>
        ) : (
          <ul className="max-h-64 md:max-h-none md:flex-1 overflow-y-auto divide-y divide-[#E5E7EB]">
            {documents.map((d) => (
              <li key={d.id}>
                <button
                  type="button"
                  onClick={() => onSelect(d.id)}
                  aria-current={d.id === doc?.id ? "true" : undefined}
                  className={`w-full text-left p-3 border-l-4 cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#0B2A4A] ${
                    d.id === doc?.id ? "bg-slate-100 border-l-[#0B2A4A]" : "border-l-transparent hover:bg-slate-50"
                  }`}
                >
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-xs text-[#0B2A4A]">{d.id}</span>
                    <StatusBadge status={documentStatus(d)} />
                  </span>
                  <span className="block text-xs text-[#0F172A] line-clamp-2 mt-1">{d.title}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex-1 min-w-0 md:overflow-y-auto p-3 sm:p-5 space-y-4">
        {doc && (
          <>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-[#0B2A4A]">{doc.id}</h2>
                <p className="text-xs text-[#0F172A] break-words">{doc.title}</p>
                {!!doc.product_terms.length && <p className="text-xs text-[#64748B] break-words">Product words: {doc.product_terms.join(", ")}</p>}
              </div>
              <div className="flex flex-wrap gap-2">
                {published && (
                  <>
                    <a href={`/api/docs/${doc.doc_id}`} target="_blank" rel="noreferrer" className={BUTTON}>
                      Open full PDF
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                    <button type="button" onClick={() => onAdd({ kind: "amendment", documentId: doc.id })} className={BUTTON}>
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      Add amendment
                    </button>
                  </>
                )}
                <button type="button" onClick={() => onAdd({ kind: "edition", documentId: doc.id })} className={PRIMARY}>
                  <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
                  Add revision
                </button>
              </div>
            </div>

            <div role="group" aria-label="What to show" className="flex flex-wrap gap-1 border-b border-[#E5E7EB] pb-2">
              {(["versions", "passages"] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={view === key}
                  onClick={() => setView(key)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${FOCUS} ${
                    view === key ? "bg-[#0B2A4A] text-white" : "text-[#64748B] hover:bg-slate-100"
                  }`}
                >
                  {key === "versions" ? "Editions and amendments" : "Clauses and passages"}
                </button>
              ))}
            </div>

            {view === "versions" ? (
              <VersionHistory doc={doc} onReview={onReview} />
            ) : published ? (
              <PassageViewer key={doc.doc_id} docId={doc.doc_id} />
            ) : (
              <Empty>Passages appear after an edition is published.</Empty>
            )}
          </>
        )}
      </div>
    </div>
  );
}
