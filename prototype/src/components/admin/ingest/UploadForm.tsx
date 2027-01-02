"use client";

/** Upload of one edition or amendment PDF. */

import React, { useEffect, useRef, useState } from "react";
import { UploadCloud } from "lucide-react";
import { useUnsaved } from "../leave-guard";
import { useRegister } from "../register";
import { BUTTON, ErrorNote, FIELD, PRIMARY, formatSize } from "../ui";
import { call } from "./api";

const DOMAINS = [
  "Helmets & Head Protection",
  "Toys & Child Safety",
  "Gold & Precious Metals Hallmarking",
  "Application / Forms",
  "Steel & Construction Products",
  "Electrical & Electronics",
  "Food & Agricultural Products",
  "Chemicals & Fertilizers",
  "Other / General",
];
const DOMAIN_KEY_LABELS: Record<string, string> = {
  helmets: DOMAINS[0],
  toys: DOMAINS[1],
  gold: DOMAINS[2],
  forms: DOMAINS[3],
  steel: DOMAINS[4],
  electrical: DOMAINS[5],
  food: DOMAINS[6],
  chemicals: DOMAINS[7],
  other: DOMAINS[8],
};
const DOC_CLASSES = [
  "Standard Specification",
  "Mandatory QCO Order",
  "Gazette Notification",
  "Test Method / Protocol",
  "Application / Form Guideline",
];
const MAX_BYTES = 50 * 1024 * 1024;

/** What "Add revision" or "Add amendment" on the Documents tab fills in. */
export interface Prefill {
  kind: "edition" | "amendment";
  documentId: string;
}

const empty = {
  kind: "edition" as "edition" | "amendment",
  standardId: "",
  title: "",
  domain: DOMAINS[0],
  docClass: DOC_CLASSES[0],
  label: "",
  amendmentNo: "",
  terms: "",
};

function Label({ id, children, hint }: { id: string; children: React.ReactNode; hint?: string }) {
  return (
    <label htmlFor={id} className="block font-semibold text-[#0F172A] mb-1">
      {children}
      {hint && <span className="block font-normal text-[#64748B]">{hint}</span>}
    </label>
  );
}

export function UploadForm({
  prefill,
  onPrefillUsed,
  onUploaded,
  onOpen,
}: {
  prefill: Prefill | null;
  onPrefillUsed: () => void;
  onUploaded: (versionId: string) => void;
  onOpen: (versionId: string) => void;
}) {
  const { documents, failed, reload } = useRegister();
  const [form, setForm] = useState(empty);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; existing?: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useUnsaved(!!file || form.title !== "" || form.standardId !== "" || form.label !== "" || form.terms !== "");

  const amendable = (documents ?? []).filter((d) => d.versions.some((v) => v.kind === "edition" && v.status === "published"));

  /** Everything the register already knows about a document. */
  const fromDocument = (id: string, kind: "edition" | "amendment") => {
    const doc = documents?.find((d) => d.id === id);
    if (!doc) return { standardId: id, kind };
    const numbers = doc.versions
      .filter((v) => v.kind === "amendment" && v.status !== "rejected" && v.status !== "failed")
      .map((v) => v.amendment_no ?? 0);
    return {
      kind,
      standardId: doc.id,
      title: doc.title,
      domain: DOMAIN_KEY_LABELS[doc.domain] ?? DOMAINS[8],
      docClass: doc.doc_type === "form" ? DOC_CLASSES[4] : DOC_CLASSES[0],
      amendmentNo: kind === "amendment" ? String(Math.max(0, ...numbers) + 1) : "",
      terms: kind === "edition" ? doc.product_terms.join(", ") : "",
    };
  };

  useEffect(() => {
    if (!prefill || !documents) return;
    setForm({ ...empty, ...fromDocument(prefill.documentId, prefill.kind) });
    setFile(null);
    setError(null);
    setMessage(null);
    onPrefillUsed();
    fileRef.current?.focus();
    fileRef.current?.scrollIntoView({ block: "center" });
  }, [prefill, documents]);

  const set = (key: keyof typeof empty) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));

  const choose = (next: File | undefined) => {
    if (!next) return;
    setError(null);
    setMessage(null);
    if (!/\.pdf$/i.test(next.name)) return setError({ text: "Only PDF files can be uploaded." });
    if (next.size > MAX_BYTES) return setError({ text: "The file is larger than 50 MB." });
    setFile(next);
    const name = next.name.replace(/\.[^.]+$/, "");
    const id = name.match(/^IS[_ ]?(\d{1,5})/i);
    setForm((f) => ({ ...f, standardId: f.standardId || (id && f.kind === "edition" ? `IS ${id[1]}` : "") }));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setMessage(null);
    const amendment = form.kind === "amendment";
    if (!file) return setError({ text: "Choose a PDF file to upload." });
    if (!form.standardId.trim() || !form.title.trim()) {
      return setError({ text: amendment ? "Choose the standard this amendment changes." : "Enter both the standard number and the title." });
    }
    if (amendment && !/^[1-9]\d{0,3}$/.test(form.amendmentNo.trim())) return setError({ text: "Enter the amendment number, for example 1." });

    const body = new FormData();
    body.append("file", file);
    body.append("kind", form.kind);
    body.append("standard_id", form.standardId);
    body.append("title", form.title);
    body.append("domain", form.domain);
    body.append("doc_class", form.docClass);
    body.append("version", form.label);
    if (amendment) body.append("amendment_no", form.amendmentNo.trim());
    else body.append("product_terms", form.terms);

    setBusy(true);
    try {
      const data = await call<{ version_id: string; message: string }>("/api/admin/ingest", { method: "POST", body });
      setMessage(data.message);
      setForm(empty);
      setFile(null);
      if (fileRef.current) fileRef.current.value = "";
      onUploaded(data.version_id);
      void reload();
    } catch (err: any) {
      setError({ text: err.message, existing: err.data?.existing_version_id });
    } finally {
      setBusy(false);
    }
  };

  const amendment = form.kind === "amendment";

  return (
    <form onSubmit={submit} noValidate className="space-y-4 text-xs">
      <fieldset className="flex flex-wrap gap-4">
        <legend className="font-semibold text-[#0F172A] mb-1">What are you uploading?</legend>
        {(["edition", "amendment"] as const).map((k) => (
          <label key={k} className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="radio"
              name="kind"
              checked={form.kind === k}
              onChange={() => setForm((f) => ({ ...f, kind: k, standardId: "", title: "", amendmentNo: "", terms: "" }))}
              className="accent-[#0B2A4A]"
            />
            {k === "edition" ? "An edition (the full document)" : "An amendment slip"}
          </label>
        ))}
      </fieldset>

      <label
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          choose(e.dataTransfer.files[0]);
        }}
        className={`block cursor-pointer rounded-xl border-2 border-dashed p-5 text-center hover:border-[#0B2A4A] focus-within:border-[#0B2A4A] focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[#0B2A4A] ${
          dragging ? "border-[#0B2A4A] bg-slate-100" : "border-[#E5E7EB] bg-slate-50"
        }`}
      >
        <input ref={fileRef} type="file" accept=".pdf,application/pdf" onChange={(e) => choose(e.target.files?.[0])} className="sr-only" />
        <UploadCloud className="h-7 w-7 text-[#0B2A4A] mx-auto mb-1" aria-hidden="true" />
        <span className="block font-bold text-[#0B2A4A] break-all">{file ? file.name : "Choose a PDF, or drop it here"}</span>
        <span className="text-[#64748B]">{file ? `${formatSize(file.size)}, ready to upload` : "PDF only, up to 50 MB"}</span>
      </label>

      {amendment ? (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-2">
            <Label id="up-standard">Standard it amends</Label>
            <select
              id="up-standard"
              value={form.standardId}
              onChange={(e) => setForm((f) => ({ ...f, ...fromDocument(e.target.value, "amendment") }))}
              className={FIELD}
              disabled={!documents}
            >
              <option value="">{documents ? "Choose a published standard" : "Loading standards…"}</option>
              {amendable.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.id}: {d.title.slice(0, 70)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label id="up-amendment">Amendment number</Label>
            <input id="up-amendment" inputMode="numeric" value={form.amendmentNo} onChange={set("amendmentNo")} placeholder="e.g. 2" className={FIELD} />
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <Label id="up-id">Standard number</Label>
              <input id="up-id" value={form.standardId} onChange={set("standardId")} placeholder="e.g. IS 4151" className={`${FIELD} font-mono`} required />
            </div>
            <div className="sm:col-span-2">
              <Label id="up-title">Title</Label>
              <input id="up-title" value={form.title} onChange={set("title")} placeholder="e.g. Protective Helmets for Motorcycle Riders" className={FIELD} required />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label id="up-domain">Subject area</Label>
              <select id="up-domain" value={form.domain} onChange={set("domain")} className={FIELD}>
                {DOMAINS.map((d) => (
                  <option key={d}>{d}</option>
                ))}
              </select>
            </div>
            <div>
              <Label id="up-class">Kind of document</Label>
              <select id="up-class" value={form.docClass} onChange={set("docClass")} className={FIELD}>
                {DOC_CLASSES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </div>
          </div>
        </>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <Label id="up-label" hint={amendment ? "Optional" : "Include the year"}>
            {amendment ? "Label" : "Edition or revision"}
          </Label>
          <input id="up-label" value={form.label} onChange={set("label")} placeholder={amendment ? "e.g. December 2004" : "e.g. Fourth Revision (2015)"} className={FIELD} />
        </div>
        {!amendment && (
          <div>
            <Label id="up-terms" hint="Optional, separated by commas">
              Product words
            </Label>
            <input id="up-terms" value={form.terms} onChange={set("terms")} placeholder="e.g. helmet, motorcycle helmet" className={FIELD} />
          </div>
        )}
      </div>

      {failed && <ErrorNote onRetry={() => void reload()}>Could not load the list of standards.</ErrorNote>}
      {error && (
        <ErrorNote>
          {error.text}{" "}
          {error.existing && (
            <button type="button" onClick={() => onOpen(error.existing!)} className={BUTTON}>
              Open it
            </button>
          )}
        </ErrorNote>
      )}
      {message && (
        <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[#228f4a]">
          {message}
        </p>
      )}

      <button type="submit" aria-disabled={busy} className={`${PRIMARY} w-full py-2.5`}>
        <UploadCloud className="h-4 w-4" aria-hidden="true" />
        {busy ? "Uploading…" : "Upload"}
      </button>
    </form>
  );
}
