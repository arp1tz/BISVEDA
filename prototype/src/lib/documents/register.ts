/**
 * BISVEDA: the document register (P19.2). Every document with every uploaded edition and amendment, plus
 * what its PDF itself records about earlier editions and bound-in amendments (printed_history).
 */

import { query } from "@/lib/db/client";

interface VersionRow {
  id: string;
  document_id: string;
  kind: "edition" | "amendment";
  base_version_id: string | null;
  edition_label: string | null;
  edition_year: number | null;
  amendment_no: number | null;
  status: string;
  file_name: string;
  file_sha256: string;
  file_bytes: string;
  page_count: number | null;
  uploaded_at: Date;
  published_at: Date | null;
  superseded_at: Date | null;
  uploaded_by: string | null;
  approved_by: string | null;
  submitted_title: string | null;
  submitted_product_terms: string[] | null;
  affected_clauses: string[] | null;
}

/** All documents, or the one whose id or document link id ("is-4151") is given. */
export async function readRegister(id?: string) {
  const documents = await query<{ id: string; legacy_doc_id: string | null; doc_type: string; title: string; domain: string; product_terms: string[] }>(
    `SELECT id, legacy_doc_id, doc_type, title, domain, product_terms FROM documents
      WHERE $1::text IS NULL OR id = $1 OR legacy_doc_id = $1
      ORDER BY display_order, id`,
    [id ?? null],
  );
  const ids = documents.map((d) => d.id);

  const [versions, changed, baseClauses, history] = await Promise.all([
    query<VersionRow>(
      `SELECT v.id, v.document_id, v.kind, v.base_version_id, v.edition_label, v.edition_year, v.amendment_no, v.status,
              v.file_name, v.file_sha256, v.file_bytes, v.page_count, v.uploaded_at, v.published_at, v.superseded_at,
              up.username AS uploaded_by, ap.username AS approved_by,
              v.extracted_meta->>'submitted_title' AS submitted_title,
              v.extracted_meta->'submitted_product_terms' AS submitted_product_terms,
              v.extracted_meta->'affected_clauses' AS affected_clauses
         FROM document_versions v
         LEFT JOIN users up ON up.id = v.uploaded_by
         LEFT JOIN users ap ON ap.id = v.approved_by
        WHERE v.document_id = ANY($1)
        ORDER BY (v.kind = 'amendment'), v.edition_year, v.amendment_no, v.uploaded_at`,
      [ids],
    ),
    // Clauses marked as amended when the amendment was published.
    query<{ version_id: string; number: string; title: string | null }>(
      `SELECT a.id AS version_id, c.number, c.title
         FROM document_versions a
         JOIN clauses c ON c.version_id = a.base_version_id AND a.id = ANY(c.amended_by)
        WHERE a.document_id = ANY($1)
        ORDER BY c.ord`,
      [ids],
    ),
    // Clause numbers of the editions that amendments point at, to tell which named clauses exist.
    query<{ version_id: string; number: string }>(
      `SELECT c.version_id, upper(c.number) AS number FROM clauses c
        WHERE c.number IS NOT NULL
          AND c.version_id IN (SELECT base_version_id FROM document_versions WHERE kind = 'amendment' AND document_id = ANY($1))`,
      [ids],
    ),
    query<{ file_sha256: string; entry_id: string; kind: string; source: string; facts: Record<string, unknown> }>(
      `SELECT file_sha256, entry_id, kind, source, facts FROM printed_history WHERE document_id = ANY($1) ORDER BY ord`,
      [ids],
    ),
  ]);

  const found = new Set(baseClauses.map((c) => `${c.version_id} ${c.number}`));

  return documents.map((d) => ({
    id: d.id,
    doc_id: d.legacy_doc_id ?? d.id,
    doc_type: d.doc_type,
    title: d.title,
    domain: d.domain,
    product_terms: d.product_terms,
    versions: versions
      .filter((v) => v.document_id === d.id)
      .map((v) => {
        const current = v.kind === "edition" && v.status === "published";
        const visible = v.status === "published" || v.status === "superseded";
        const named = v.affected_clauses ?? [];
        const printed = history.filter((h) => h.file_sha256 === v.file_sha256);
        return {
          id: v.id,
          kind: v.kind,
          status: v.status,
          base_version_id: v.base_version_id,
          title: current ? d.title : v.submitted_title ?? d.title,
          product_terms: current ? d.product_terms : v.submitted_product_terms ?? [],
          edition_label: v.edition_label,
          edition_year: v.edition_year,
          amendment_no: v.amendment_no,
          pages: v.page_count,
          file_name: v.file_name,
          file_bytes: Number(v.file_bytes),
          file_url: visible ? `/api/docs/${v.id}` : `/api/admin/ingest/${v.id}/file`,
          uploaded_at: v.uploaded_at,
          uploaded_by: v.uploaded_by,
          published_at: v.published_at,
          approved_by: v.approved_by,
          superseded_at: v.superseded_at,
          ...(v.kind === "amendment" && {
            clauses_named: named,
            clauses_changed: changed.filter((c) => c.version_id === v.id).map((c) => ({ number: c.number, title: c.title })),
            clauses_not_found: named.filter((n) => !found.has(`${v.base_version_id} ${n.toUpperCase()}`)),
          }),
          printed_history: printed.map((h) => ({ id: h.entry_id, kind: h.kind, source: h.source, facts: h.facts })),
          history_note: printed.length ? null : "No earlier history is recorded from this file.",
        };
      }),
  }));
}
