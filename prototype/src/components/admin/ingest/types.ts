/** Shapes of the ingestion APIs, as the console reads them. */

export interface IngestRecord {
  id: string;
  standard_id: string;
  title: string;
  domain: string;
  kind: "edition" | "amendment";
  amendment_no: number | null;
  version: string;
  doc_class: string;
  file_name: string;
  file_size_kb: number;
  chunk_count: number;
  status: string;
  job_state: string | null;
  job_step: string | null;
  error: string | null;
  retry_at: string | null;
  timestamp: string;
  ingested_by: string;
}

export interface WorkerState {
  running: boolean;
  last_seen: string | null;
}

export interface Job {
  id: string;
  type: string;
  state: "queued" | "running" | "succeeded" | "failed";
  step: string | null;
  attempts: number;
  max_attempts: number;
  error: string | null;
  run_after: string;
  created_at: string;
}

export interface LogLine {
  at: string;
  level: "info" | "warn" | "error";
  step: string;
  message: string;
}

export interface Detail {
  version: {
    id: string;
    document_id: string;
    document_title: string;
    kind: "edition" | "amendment";
    base_version_id: string | null;
    edition_label: string | null;
    edition_year: number | null;
    amendment_no: number | null;
    status: string;
    file_name: string;
    file_bytes: string;
    page_count: number | null;
    uploaded_at: string;
    product_terms: string[];
    extracted_meta: Record<string, any> | null;
  };
  published_edition: { id: string; edition_label: string | null; edition_year: number | null } | null;
  clauses: { id: string; depth: number; kind: string }[];
  jobs: Job[];
  logs: LogLine[];
}

export interface Clause {
  id: string;
  kind: string;
  number: string | null;
  title: string | null;
  page_start: number;
  page_end: number;
  text: string;
  title_editable: boolean;
  revision: string;
  check: string[];
  corrected: { by: string; at: string; waiting: boolean; original_text: string; original_title: string | null } | null;
}

export interface TextData {
  status: string;
  kind: string;
  can_correct: boolean;
  search_data: "ready" | "waiting" | "failed";
  search_data_error: string | null;
  ocr_pages: number[];
  open: {
    suspect_numbers: { page: number; values: string[] }[];
    unread_lines: { page: number; lines: number }[];
    unclear: { page: number; text: string }[];
    warnings: string[];
    mismatches: { field: string; uploaded: unknown; detected: unknown }[];
  };
  clauses: Clause[];
}

export const jobActive = (state: string | null | undefined) => state === "queued" || state === "running";
