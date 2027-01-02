/**
 * BISVEDA: corrections an officer makes to misread clause text before publishing (P19.20).
 *
 * Kept on the version as extracted_meta.text_corrections, by clause id, with the original reading. A
 * correction is "pending" until the worker has rebuilt and embedded that clause's passages. Reprocessing
 * reads the file again and drops them.
 */

import { createHash } from "crypto";
import { chunkNode } from "./structure";

export interface TextCorrection {
  number: string | null;
  original_text: string;
  original_title: string | null;
  by: string;
  at: string;
  pending: boolean;
}

export type Corrections = Record<string, TextCorrection>;

export function correctionsOf(meta: Record<string, any> | null | undefined): Corrections {
  return meta?.text_corrections ?? {};
}

export function pendingClauseIds(meta: Record<string, any> | null | undefined): string[] {
  return Object.entries(correctionsOf(meta)).filter(([, c]) => c.pending).map(([id]) => id);
}

/** What the editor saw; an edit made against an older reading is refused. */
export function revisionOf(title: string | null, text: string): string {
  return createHash("sha256").update(`${title ?? ""}\n${text}`).digest("hex").slice(0, 16);
}

export interface CorrectedClause {
  kind: string;
  text: string;
  page_start: number;
  page_end: number;
  has_children: boolean;
}

/**
 * The passages of a corrected clause. Page numbers are not stored per line, so a passage keeps the
 * pages of the one it replaces when the count is the same, and otherwise gets the clause's range.
 */
export function correctedPassages(clause: CorrectedClause, old: Array<{ page_start: number; page_end: number }>) {
  if (clause.kind === "root" || clause.kind === "note") return []; // never searchable (back matter)
  const lines = clause.text.split("\n").map((text) => ({ text, page: clause.page_start }));
  const parts = chunkNode(lines, 1, clause.has_children);
  const same = parts.length === old.length;
  return parts.map((p, i) => ({
    text: p.text,
    page_start: same ? old[i].page_start : clause.page_start,
    page_end: same ? old[i].page_end : clause.page_end,
  }));
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether a doubtful value still stands on its own in the text. */
export function hasReading(text: string, value: string): boolean {
  return new RegExp(`(?<![A-Za-z0-9])${escapeRe(value)}(?![A-Za-z0-9])`).test(text);
}

/**
 * The parser's doubts that are still open. Its own record (extracted_meta) is left as it was; once text
 * has been corrected, a figure, heading or standard number that is no longer in the text is not listed.
 * Missing lines cannot be told from the text, so they stay listed.
 */
export function openFindings(
  meta: Record<string, any> | null | undefined,
  clauses: Array<{ text: string; page_start: number; page_end: number }>,
) {
  const corrected = Object.keys(correctionsOf(meta)).length > 0;
  const all = clauses.map((c) => c.text).join("\n");
  const onPage = (page: number) => clauses.filter((c) => c.page_start <= page && c.page_end >= page).map((c) => c.text).join("\n");

  const suspect = ((meta?.parse?.suspect_numbers ?? []) as Array<{ page: number; values: string[] }>)
    .map((s) => ({ page: s.page, values: corrected ? s.values.filter((v) => hasReading(onPage(s.page), v)) : s.values }))
    .filter((s) => s.values.length);
  const unclear = ((meta?.amendment?.unclear ?? []) as Array<{ page: number; text: string }>).filter(
    (u) => !corrected || all.includes(u.text),
  );
  const warnings = ((meta?.amendment?.warnings ?? []) as string[]).filter(
    (w) => unclear.length || !w.startsWith("Could not read with certainty"),
  );
  const mismatches = ((meta?.mismatches ?? []) as Array<{ field: string; uploaded: unknown; detected: unknown }>).filter((m) => {
    const number = m.field === "standard_id" ? String(m.detected).match(/\d+/)?.[0] : null;
    return !corrected || !number || new RegExp(`IS\\s*${number}(?!\\d)`).test(all);
  });
  return {
    suspect_numbers: suspect,
    unread_lines: (meta?.parse?.unread_lines ?? []) as Array<{ page: number; lines: number }>,
    unclear,
    warnings,
    mismatches,
  };
}
