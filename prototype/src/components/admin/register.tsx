"use client";

/** The document register (GET /api/admin/documents), loaded once for the tab count, the Documents tab and uploads. */

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { adminFetch } from "./console-session";

export interface PrintedEntry {
  id: string;
  kind: string;
  source: string;
  facts: Record<string, any>;
}

export interface RegisterVersion {
  id: string;
  kind: "edition" | "amendment";
  status: string;
  base_version_id: string | null;
  title: string;
  product_terms: string[];
  edition_label: string | null;
  edition_year: number | null;
  amendment_no: number | null;
  pages: number | null;
  file_name: string;
  file_bytes: number;
  file_url: string;
  uploaded_at: string;
  uploaded_by: string | null;
  published_at: string | null;
  approved_by: string | null;
  superseded_at: string | null;
  clauses_named?: string[];
  clauses_changed?: { number: string; title: string | null }[];
  clauses_not_found?: string[];
  printed_history: PrintedEntry[];
  history_note: string | null;
}

export interface RegisterDocument {
  id: string;
  doc_id: string;
  doc_type: string;
  title: string;
  domain: string;
  product_terms: string[];
  versions: RegisterVersion[];
}

interface Register {
  documents: RegisterDocument[] | null;
  failed: boolean;
  reload: () => Promise<void>;
}

const RegisterContext = createContext<Register | null>(null);

export function RegisterProvider({ children }: { children: React.ReactNode }) {
  const [documents, setDocuments] = useState<RegisterDocument[] | null>(null);
  const [failed, setFailed] = useState(false);

  const reload = useCallback(async () => {
    setFailed(false);
    try {
      const res = await adminFetch("/api/admin/documents", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setDocuments((await res.json()).documents);
    } catch (err) {
      console.error("Failed to load the document register:", err);
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return <RegisterContext.Provider value={{ documents, failed, reload }}>{children}</RegisterContext.Provider>;
}

export function useRegister() {
  return useContext(RegisterContext)!;
}

/** "Edition 2015", "Amendment No. 2" or the label typed at upload. */
export function versionName(v: { kind: string; amendment_no: number | null; edition_label: string | null; edition_year: number | null }) {
  if (v.kind === "amendment") return `Amendment No. ${v.amendment_no}`;
  return v.edition_label || (v.edition_year ? `Edition ${v.edition_year}` : "Edition (year not recorded)");
}
