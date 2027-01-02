/**
 * BISVEDA: the text of a processed version, clause by clause, and corrections to misread text (P19.20).
 *
 * GET   → every clause in order with its pages, text and readings to check, what is still open from
 *         parsing, and the original reading of corrected clauses. Any signed-in role.
 * PATCH { clause_id, revision, text, title? }   officer or admin, a version that is processed and not yet
 *         published. `revision` is the one GET gave; an edit made against older text is refused. The
 *         clause number never changes. A title can be changed only on a clause with none under it.
 *         The worker then rebuilds that clause's passages; publishing waits until it has.
 */

import { NextRequest, NextResponse } from "next/server";
import { query, tx } from "@/lib/db/client";
import { requireRole } from "@/lib/auth/require-role";
import { ROLES } from "@/lib/auth/session";
import {
  correctedPassages, correctionsOf, hasReading, openFindings, pendingClauseIds, revisionOf,
} from "@/lib/ingest/corrections";
import { STRUCT_PATH_SEP } from "@/lib/ingest/structure";

export const runtime = "nodejs";

const UUID_RE = /^[0-9a-f-]{36}$/i;
const MAX_TEXT = 50_000;
const EDITABLE = ["staged", "rejected"];

const unknown = () => NextResponse.json({ error: "Unknown version." }, { status: 404 });

export async function GET(req: NextRequest, { params }: { params: Promise<{ versionId: string }> }) {
  const user = await requireRole(req, ...ROLES);
  if (user instanceof NextResponse) return user;

  const { versionId } = await params;
  if (!UUID_RE.test(versionId)) return unknown();
  const [version] = await query<{ status: string; kind: string; extracted_meta: Record<string, any> | null }>(
    `SELECT status, kind, extracted_meta FROM document_versions WHERE id = $1`,
    [versionId],
  );
  if (!version) return unknown();

  const [clauses, jobs] = await Promise.all([
    query<{ id: string; kind: string; number: string | null; title: string | null; page_start: number; page_end: number; text: string; has_children: boolean }>(
      `SELECT c.id, c.kind, c.number, c.title, c.page_start, c.page_end, c.text,
              EXISTS (SELECT 1 FROM clauses k WHERE k.parent_id = c.id) AS has_children
         FROM clauses c WHERE c.version_id = $1 AND c.kind <> 'root' ORDER BY c.ord`,
      [versionId],
    ),
    query<{ state: string; error: string | null }>(
      `SELECT state, error FROM ingestion_jobs WHERE version_id = $1 AND type = 'reembed' ORDER BY created_at DESC LIMIT 1`,
      [versionId],
    ),
  ]);

  const meta = version.extracted_meta;
  const open = openFindings(meta, clauses);
  const corrections = correctionsOf(meta);
  const waiting = pendingClauseIds(meta).length > 0;
  const failed = waiting && jobs[0]?.state === "failed";

  return NextResponse.json({
    version_id: versionId,
    status: version.status,
    kind: version.kind,
    can_correct: user.role !== "staff" && EDITABLE.includes(version.status),
    search_data: failed ? "failed" : waiting ? "waiting" : "ready",
    search_data_error: failed ? jobs[0].error : null,
    ocr_pages: meta?.parse?.ocr_pages ?? [],
    open,
    clauses: clauses.map(({ has_children, ...c }) => {
      const fix = corrections[c.id];
      return {
        ...c,
        title_editable: !has_children,
        revision: revisionOf(c.title, c.text),
        check: open.suspect_numbers
          .filter((s) => s.page >= c.page_start && s.page <= c.page_end)
          .flatMap((s) => s.values)
          .filter((value) => hasReading(c.text, value)),
        corrected: fix
          ? { by: fix.by, at: fix.at, waiting: fix.pending, original_text: fix.original_text, original_title: fix.original_title }
          : null,
      };
    }),
  });
}

const clean = (s: string) =>
  s.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").replace(/[ \t]+$/gm, "").trim();

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ versionId: string }> }) {
  const user = await requireRole(req, ...ROLES);
  if (user instanceof NextResponse) return user;
  const refuse = (error: string, status: number) => NextResponse.json({ error }, { status });
  if (user.role === "staff") return refuse("Only an officer or admin can correct text.", 403);

  const { versionId } = await params;
  if (!UUID_RE.test(versionId)) return unknown();

  const body = await req.json().catch(() => null);
  const { clause_id: clauseId, revision } = body ?? {};
  if (typeof clauseId !== "string" || !UUID_RE.test(clauseId) || typeof revision !== "string" || typeof body.text !== "string") {
    return refuse("Send clause_id, revision and text.", 400);
  }
  const text = clean(body.text);
  if (!text) return refuse("The text cannot be empty.", 400);
  if (text.length > MAX_TEXT) return refuse(`The text cannot be longer than ${MAX_TEXT} characters.`, 400);
  let newTitle: string | null = null;
  if (body.title !== undefined) {
    newTitle = typeof body.title === "string" ? clean(body.title).replace(/\s+/g, " ") : "";
    if (!newTitle || newTitle.length > 300) return refuse("The title must be 1 to 300 characters.", 400);
  }

  try {
    const result = await tx(async (client) => {
      // The same row lock publishing takes, so a correction and a publish cannot cross.
      const version = (
        await client.query<{ status: string; extracted_meta: Record<string, any> | null }>(
          `SELECT status, extracted_meta FROM document_versions WHERE id = $1 FOR UPDATE`,
          [versionId],
        )
      ).rows[0];
      if (!version) return { error: "Unknown version.", status: 404 };
      if (version.status === "published" || version.status === "superseded") {
        return { error: "This version is published, so its text can no longer be changed.", status: 409 };
      }
      if (!EDITABLE.includes(version.status)) {
        return { error: "Text can be corrected once the file has been processed.", status: 409 };
      }

      const clause = (
        await client.query<{ kind: string; number: string | null; title: string | null; path: string; page_start: number; page_end: number; text: string; has_children: boolean }>(
          `SELECT c.kind, c.number, c.title, c.path, c.page_start, c.page_end, c.text,
                  EXISTS (SELECT 1 FROM clauses k WHERE k.parent_id = c.id) AS has_children
             FROM clauses c WHERE c.id = $1 AND c.version_id = $2 AND c.kind <> 'root'`,
          [clauseId, versionId],
        )
      ).rows[0];
      if (!clause) return { error: "This version has no such clause.", status: 404 };
      if (revision !== revisionOf(clause.title, clause.text)) {
        return { error: "This clause was changed after you opened it. Load it again and redo your correction.", status: 409 };
      }
      const title = newTitle ?? clause.title;
      const retitled = title !== clause.title;
      if (retitled && clause.has_children) {
        return { error: "The title of a clause with clauses under it cannot be changed.", status: 409 };
      }
      if (text === clause.text && !retitled) return { changed: false, revision };

      const passages = await client.query<{ page_start: number; page_end: number }>(
        `SELECT page_start, page_end FROM chunks WHERE clause_id = $1`,
        [clauseId],
      );
      if (passages.rowCount && !correctedPassages({ ...clause, text }, passages.rows).length) {
        return { error: "This text is too short to be searched.", status: 400 };
      }

      // The path ends with the clause's own label; only that part follows a new title.
      const parts = clause.path.split(STRUCT_PATH_SEP);
      if (retitled) {
        const label = clause.kind === "front_matter" || clause.kind === "note" ? title : `${clause.number ?? ""} ${title}`.trim();
        parts[parts.length - 1] = label!;
      }
      await client.query(`UPDATE clauses SET text = $2, title = $3, path = $4 WHERE id = $1`, [
        clauseId, text, title, parts.join(STRUCT_PATH_SEP),
      ]);

      const corrections = correctionsOf(version.extracted_meta);
      const first = corrections[clauseId];
      corrections[clauseId] = {
        number: clause.number,
        original_text: first?.original_text ?? clause.text,
        original_title: first ? first.original_title : clause.title,
        by: user.username,
        at: new Date().toISOString(),
        pending: true,
      };
      await client.query(`UPDATE document_versions SET extracted_meta = COALESCE(extracted_meta, '{}'::jsonb) || $2::jsonb WHERE id = $1`, [
        versionId, JSON.stringify({ text_corrections: corrections }),
      ]);
      // A queued job takes every waiting correction; a running one may already have read the old text.
      await client.query(
        `INSERT INTO ingestion_jobs (version_id, type, state)
         SELECT $1, 'reembed', 'queued'
          WHERE NOT EXISTS (SELECT 1 FROM ingestion_jobs WHERE version_id = $1 AND type = 'reembed' AND state = 'queued')`,
        [versionId],
      );
      const record = (t: string | null, body: string) => JSON.stringify({ clause_id: clauseId, number: clause.number, title: t, text: body });
      await client.query(
        `INSERT INTO audit_log (action, target_kind, target_id, before, after, user_id) VALUES ('version.text_correct', 'document_version', $1, $2, $3, $4)`,
        [versionId, record(clause.title, clause.text), record(title, text), user.id],
      );
      return { changed: true, revision: revisionOf(title, text) };
    });

    if ("error" in result) return refuse(result.error!, result.status!);
    return NextResponse.json({ version_id: versionId, clause_id: clauseId, ...result });
  } catch (err) {
    console.error("[ingest] text correction failed:", err);
    return refuse("The correction could not be saved. Check the server log.", 500);
  }
}
