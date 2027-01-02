/**
 * BISVEDA — one document version: inspect it, and the officer's decision (R2.2, R2.5–R2.8; ARCHITECTURE.md §5, §9).
 *
 * GET  → the version, its document, metadata read from the PDF (with mismatches), parse and
 *        structure statistics, the clause tree, link counts and the job log.
 * POST { action: "publish", product_terms?: string[], confirm_older?: boolean }
 *        edition: the previous published edition of the document becomes superseded; this one
 *          becomes searchable; the document's title, scope and product terms are updated; its
 *          part of the knowledge graph is rebuilt (clauses, cited standards, labs that test it).
 *          Publishing an edition older than the published one needs confirm_older.
 *        amendment: needs a published base edition; the clauses it changes are marked as amended.
 * POST { action: "reject", reason?: string }     a staged version is never searchable.
 * POST { action: "reprocess" }                    a failed, staged or rejected version is queued again.
 *        A staged version whose corrected text (see ./text) could not be embedded only has that step
 *        retried, and the corrections stay.
 * Publishing is refused while corrected text is not yet searchable.
 * PATCH { title?, edition_label?, edition_year?, product_terms?, affected_clauses? }   corrects the details of a version.
 *        affected_clauses (officer or admin, an amendment that is processed and not yet published) replaces the
 *        list of clauses it changes; the reply says which labels the base edition has. Reprocessing replaces it.
 *        Not yet published: any role. Published or superseded: officer or admin.
 *        On the published edition, title and product words are the document's, so readers see them.
 * Every decision writes audit_log and publishing bumps index_state, so running stores reload.
 * Any signed-in role may inspect and reprocess. Only an officer or admin may publish or reject, and
 * an officer may not publish their own upload.
 */

import { NextRequest, NextResponse } from "next/server";
import type { PoolClient } from "pg";
import { query, tx } from "@/lib/db/client";
import { invalidateStoreCache } from "@/lib/kb/store";
import { requireRole } from "@/lib/auth/require-role";
import { ROLES } from "@/lib/auth/session";
import { compareMetadata } from "@/lib/ingest/metadata";
import { openFindings, pendingClauseIds } from "@/lib/ingest/corrections";

export const runtime = "nodejs";

class DecisionError extends Error {
  constructor(message: string, public status: number, public extra: Record<string, unknown> = {}) {
    super(message);
  }
}

const UUID_RE = /^[0-9a-f-]{36}$/i;

export async function GET(req: NextRequest, { params }: { params: Promise<{ versionId: string }> }) {
  const user = await requireRole(req, ...ROLES);
  if (user instanceof NextResponse) return user;

  const { versionId } = await params;
  if (!UUID_RE.test(versionId)) return NextResponse.json({ error: "Unknown version." }, { status: 404 });

  const [version] = await query<Record<string, any>>(
    `SELECT v.id, v.document_id, v.kind, v.base_version_id, v.edition_label, v.edition_year, v.amendment_no, v.status,
            v.file_name, v.file_bytes, v.page_count, v.ocr_page_count, v.parse_quality, v.extracted_meta, v.embed_model,
            v.uploaded_at, v.published_at, v.superseded_at,
            d.title AS document_title, d.domain, d.doc_type, d.legacy_doc_id, d.product_terms, d.scope_text
       FROM document_versions v JOIN documents d ON d.id = v.document_id
      WHERE v.id = $1`,
    [versionId],
  );
  if (!version) return NextResponse.json({ error: "Unknown version." }, { status: 404 });

  const [published, clauses, linkCounts, jobs] = await Promise.all([
    query<{ id: string; edition_label: string | null; edition_year: number | null }>(
      `SELECT id, edition_label, edition_year FROM document_versions
        WHERE document_id = $1 AND kind = 'edition' AND status = 'published' AND id <> $2`,
      [version.document_id, versionId],
    ),
    query<Record<string, any>>(
      `SELECT c.id, c.parent_id, c.kind, c.number, c.title, c.depth, c.page_start, c.page_end,
              left(regexp_replace(c.text, '\\s+', ' ', 'g'), 160) AS excerpt,
              cardinality(c.amended_by) AS amended_count,
              (SELECT count(*) FROM chunks k WHERE k.clause_id = c.id)::int AS chunk_count
         FROM clauses c WHERE c.version_id = $1 ORDER BY c.ord`,
      [versionId],
    ),
    query<{ type: string; n: number }>(
      `SELECT type, count(*)::int AS n FROM edges WHERE version_id = $1 GROUP BY type ORDER BY type`,
      [versionId],
    ),
    query<Record<string, any>>(
      `SELECT id, type, state, step, attempts, max_attempts, error, run_after, created_at, started_at, finished_at
         FROM ingestion_jobs WHERE version_id = $1 ORDER BY created_at DESC LIMIT 5`,
      [versionId],
    ),
  ]);
  // The lines of all these jobs, so a correction's small job does not hide how the file was read.
  const logs = await query<Record<string, any>>(
    `SELECT at, level, step, message FROM job_logs WHERE job_id = ANY($1::uuid[]) ORDER BY id DESC LIMIT 200`,
    [jobs.map((j) => j.id)],
  );

  // After text was corrected, a difference that the text no longer shows is not listed (metadata.detected keeps it).
  if (version.extracted_meta?.text_corrections) {
    const texts = await query<{ text: string; page_start: number; page_end: number }>(
      `SELECT text, page_start, page_end FROM clauses WHERE version_id = $1`,
      [versionId],
    );
    version.extracted_meta.mismatches = openFindings(version.extracted_meta, texts).mismatches;
  }

  return NextResponse.json({
    version,
    published_edition: published[0] ?? null,
    clauses,
    link_counts: linkCounts,
    jobs,
    logs: logs.reverse(),
  });
}

async function nextOrd(client: PoolClient): Promise<number> {
  const r = await client.query<{ n: number }>(`SELECT COALESCE(max(ord), 0) + 1 AS n FROM graph_nodes`);
  return Number(r.rows[0].n);
}

async function ensureNode(client: PoolClient, id: string, type: string, label: string, props: Record<string, unknown> | null) {
  await client.query(
    `INSERT INTO graph_nodes (id, ord, type, label, props) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (id) DO NOTHING`,
    [id, await nextOrd(client), type, label, props ? JSON.stringify(props) : null],
  );
}

/** Rebuilds the published standard's part of the knowledge graph from the version's graph fragment. */
async function applyGraph(client: PoolClient, versionId: string, doc: { id: string; slug: string; domain: string; title: string; year: number | null }, fragment: any) {
  const std = `std:${doc.id}`;
  const clausePrefix = `clause:${doc.id}#`;
  await client.query(`DELETE FROM edges WHERE src_id = $1 AND type IN ('HAS_CLAUSE', 'REFERENCES', 'IN_DOMAIN')`, [std]);
  await client.query(`DELETE FROM edges WHERE dst_id = $1 AND type = 'TESTS'`, [std]);
  await client.query(`DELETE FROM graph_nodes WHERE left(id, length($1)) = $1`, [clausePrefix]);

  const chunkCount = await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM chunks WHERE version_id = $1`, [versionId]);
  await client.query(
    `INSERT INTO graph_nodes (id, ord, type, label, props) VALUES ($1, $2, 'standard', $3, $4)
     ON CONFLICT (id) DO UPDATE SET label = EXCLUDED.label, props = EXCLUDED.props`,
    [std, await nextOrd(client), doc.id, JSON.stringify({ title: doc.title, year: doc.year ?? undefined, chunk_count: chunkCount.rows[0].n })],
  );
  // Other standards that cited this one as an outside reference now point at it directly.
  await client.query(`UPDATE edges SET dst_id = $1, dst_kind = 'std' WHERE dst_id = $2`, [std, `ref:${doc.id}`]);
  await client.query(`DELETE FROM graph_nodes WHERE id = $1`, [`ref:${doc.id}`]);

  await ensureNode(client, `domain:${doc.domain}`, "domain", doc.domain, null);
  await client.query(
    `INSERT INTO edges (src_kind, src_id, dst_kind, dst_id, type, version_id, evidence) VALUES ('std', $1, 'domain', $2, 'IN_DOMAIN', $3, $4)`,
    [std, `domain:${doc.domain}`, versionId, doc.slug],
  );

  for (const c of fragment?.clauses ?? []) {
    const id = `${clausePrefix}${c.number}`;
    await client.query(
      `INSERT INTO graph_nodes (id, ord, type, label, props) VALUES ($1, $2, 'clause', $3, $4) ON CONFLICT (id) DO NOTHING`,
      [id, await nextOrd(client), c.label, JSON.stringify({ standard_id: doc.id, page: c.page })],
    );
    await client.query(
      `INSERT INTO edges (src_kind, src_id, dst_kind, dst_id, type, version_id, evidence) VALUES ('std', $1, 'clause', $2, 'HAS_CLAUSE', $3, $4)`,
      [std, id, versionId, `${doc.slug} p.${c.page}`],
    );
  }

  for (const r of fragment?.references ?? []) {
    const internal = await client.query(`SELECT 1 FROM graph_nodes WHERE id = $1`, [`std:${r.id}`]);
    const dst = internal.rowCount ? `std:${r.id}` : `ref:${r.id}`;
    if (!internal.rowCount) await ensureNode(client, dst, "reference", r.id, null);
    await client.query(
      `INSERT INTO edges (src_kind, src_id, dst_kind, dst_id, type, version_id, weight, evidence) VALUES ('std', $1, $2, $3, 'REFERENCES', $4, $5, $6)`,
      [std, internal.rowCount ? "std" : "ref", dst, versionId, r.count, `${doc.slug} p.${r.page}`],
    );
  }

  const labs = await client.query<{ id: string; name: string; city: string | null; state: string | null; source_url: string }>(
    `SELECT id, name, city, state, source_url FROM labs WHERE $1 = ANY(standards_in_scope)`,
    [doc.id],
  );
  for (const lab of labs.rows) {
    await ensureNode(client, `lab:${lab.id}`, "lab", lab.name, { city: lab.city ?? undefined, state: lab.state ?? undefined });
    await client.query(
      `INSERT INTO edges (src_kind, src_id, dst_kind, dst_id, type, version_id, evidence) VALUES ('lab', $1, 'std', $2, 'TESTS', $3, $4)`,
      [`lab:${lab.id}`, std, versionId, lab.source_url || "BIS LIMS"],
    );
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ versionId: string }> }) {
  const user = await requireRole(req, ...ROLES);
  if (user instanceof NextResponse) return user;

  const { versionId } = await params;
  const body = await req.json().catch(() => ({}));
  const action = body?.action;
  const reason = typeof body?.reason === "string" ? body.reason.trim().slice(0, 500) : "";

  if (action !== "publish" && action !== "reject" && action !== "reprocess") {
    return NextResponse.json({ error: 'action must be "publish", "reject" or "reprocess".' }, { status: 400 });
  }
  if (action !== "reprocess" && user.role === "staff") {
    return NextResponse.json({ error: "Only an officer or admin can publish or reject." }, { status: 403 });
  }
  if (!UUID_RE.test(versionId)) return NextResponse.json({ error: "Unknown version." }, { status: 404 });

  try {
    const result = await tx(async (client) => {
      const cur = await client.query<Record<string, any>>(
        `SELECT v.id, v.document_id, v.kind, v.status, v.base_version_id, v.amendment_no, v.edition_year, v.extracted_meta,
                v.uploaded_by, d.legacy_doc_id, d.domain, d.doc_type, d.title AS document_title, d.product_terms
           FROM document_versions v JOIN documents d ON d.id = v.document_id
          WHERE v.id = $1 FOR UPDATE OF v`,
        [versionId],
      );
      const v = cur.rows[0];
      if (!v) throw new DecisionError("Unknown version.", 404);
      const meta = v.extracted_meta ?? {};

      if (action === "reprocess") {
        if (!["failed", "staged", "rejected"].includes(v.status)) {
          throw new DecisionError(`Only a failed, staged or rejected version can be reprocessed (this one is ${v.status}).`, 409);
        }
        const active = await client.query(`SELECT 1 FROM ingestion_jobs WHERE version_id = $1 AND state IN ('queued', 'running')`, [versionId]);
        if (active.rowCount) throw new DecisionError("This version is already queued or being processed.", 409);
        // Corrections still waiting with no job running means embedding them failed: retry only that.
        const retry = v.status === "staged" && pendingClauseIds(meta).length > 0;
        const status = retry ? "staged" : "uploaded";
        const job = await client.query<{ id: string }>(
          `INSERT INTO ingestion_jobs (version_id, type, state) VALUES ($1, $2, 'queued') RETURNING id`,
          [versionId, retry ? "reembed" : "reprocess"],
        );
        await client.query(`UPDATE document_versions SET status = $2 WHERE id = $1`, [versionId, status]);
        await client.query(
          `INSERT INTO audit_log (action, target_kind, target_id, before, after, user_id) VALUES ('version.reprocess', 'document_version', $1, $2, $3, $4)`,
          [versionId, JSON.stringify({ status: v.status }), JSON.stringify({ status, job_id: job.rows[0].id }), user.id],
        );
        return { status, job_id: job.rows[0].id, superseded: [] as string[], publishedChange: false };
      }

      if (v.status !== "staged") {
        throw new DecisionError(`Only a staged version can be ${action === "publish" ? "published" : "rejected"} (this one is ${v.status}).`, 409);
      }

      if (action === "publish" && v.uploaded_by === user.id && user.role !== "admin") {
        throw new DecisionError("You uploaded this file, so another officer or an admin has to publish it.", 403);
      }

      if (action === "reject") {
        await client.query(`UPDATE document_versions SET status = 'rejected' WHERE id = $1`, [versionId]);
        await client.query(
          `INSERT INTO audit_log (action, target_kind, target_id, before, after, user_id) VALUES ('version.reject', 'document_version', $1, $2, $3, $4)`,
          [versionId, JSON.stringify({ status: "staged" }), JSON.stringify({ status: "rejected", reason }), user.id],
        );
        return { status: "rejected", superseded: [] as string[], publishedChange: false };
      }

      // Checked under the version's row lock, which a correction also takes.
      if (pendingClauseIds(meta).length) {
        const job = await client.query<{ state: string }>(
          `SELECT state FROM ingestion_jobs WHERE version_id = $1 AND type = 'reembed' ORDER BY created_at DESC LIMIT 1`,
          [versionId],
        );
        throw new DecisionError(
          job.rows[0]?.state === "failed"
            ? "Corrected text could not be made searchable. Reprocess this version to retry, then publish."
            : "Corrected text is still being made searchable. Publish when the ingestion worker has finished.",
          409,
        );
      }

      const chunkCount = await client.query<{ n: string }>(`SELECT count(*) AS n FROM chunks WHERE version_id = $1`, [versionId]);
      if (Number(chunkCount.rows[0].n) === 0) throw new DecisionError("This version has no chunks; it cannot be published.", 409);

      if (v.kind === "amendment") {
        const base = await client.query<{ status: string }>(`SELECT status FROM document_versions WHERE id = $1`, [v.base_version_id]);
        if (base.rows[0]?.status !== "published") {
          throw new DecisionError("The edition this amendment changes is no longer the published edition; it cannot be published.", 409);
        }
        await client.query(`UPDATE document_versions SET status = 'published', published_at = now(), approved_by = $2 WHERE id = $1`, [versionId, user.id]);
        const affected: string[] = Array.isArray(meta.affected_clauses) ? meta.affected_clauses : [];
        const marked = await client.query<{ id: string; number: string }>(
          `UPDATE clauses SET amended_by = array_append(amended_by, $2::uuid)
            WHERE version_id = $1 AND upper(number) = ANY($3::text[]) AND NOT ($2::uuid = ANY(amended_by))
          RETURNING id, number`,
          [v.base_version_id, versionId, affected.map((a) => a.toUpperCase())],
        );
        for (const c of marked.rows) {
          await client.query(
            `INSERT INTO edges (src_kind, src_id, dst_kind, dst_id, type, version_id, evidence) VALUES ('version', $1, 'clause', $2, 'AMENDS', $4, $3)`,
            [versionId, c.id, `Amendment No. ${v.amendment_no} changes ${c.number}`, versionId],
          );
        }
        await client.query(`UPDATE index_state SET version = version + 1, changed_at = now() WHERE id = 1`);
        await client.query(
          `INSERT INTO audit_log (action, target_kind, target_id, before, after, user_id) VALUES ('version.publish', 'document_version', $1, $2, $3, $4)`,
          [
            versionId,
            JSON.stringify({ status: "staged" }),
            JSON.stringify({ status: "published", kind: "amendment", marked_clauses: marked.rows.map((r) => r.number), unmatched: affected.filter((a) => !marked.rows.some((r) => r.number.toUpperCase() === a.toUpperCase())) }),
            user.id,
          ],
        );
        return {
          status: "published",
          superseded: [] as string[],
          marked_clauses: marked.rows.map((r) => r.number),
          unmatched_targets: affected.filter((a) => !marked.rows.some((r) => r.number.toUpperCase() === a.toUpperCase())),
          publishedChange: true,
        };
      }

      // Edition.
      const current = await client.query<{ id: string; edition_year: number | null }>(
        `SELECT id, edition_year FROM document_versions WHERE document_id = $1 AND kind = 'edition' AND status = 'published' AND id <> $2`,
        [v.document_id, versionId],
      );
      const curYear = current.rows[0]?.edition_year ?? null;
      if (curYear && v.edition_year && v.edition_year < curYear && body?.confirm_older !== true) {
        throw new DecisionError(
          `This edition (${v.edition_year}) is older than the published one (${curYear}). Publishing it replaces the newer edition.`,
          409,
          { needs_confirmation: "older_edition" },
        );
      }

      const prev = await client.query<{ id: string }>(
        `UPDATE document_versions SET status = 'superseded', superseded_at = now()
          WHERE document_id = $1 AND kind = 'edition' AND status = 'published' AND id <> $2
        RETURNING id`,
        [v.document_id, versionId],
      );
      await client.query(`UPDATE document_versions SET status = 'published', published_at = now(), approved_by = $2 WHERE id = $1`, [versionId, user.id]);

      const terms: string[] = Array.isArray(body?.product_terms)
        ? Array.from(new Set(body.product_terms.map((t: unknown) => String(t).trim().toLowerCase()).filter((t: string) => t.length >= 3 && t.length <= 60))).slice(0, 20) as string[]
        : Array.isArray(meta.submitted_product_terms) && meta.submitted_product_terms.length
          ? meta.submitted_product_terms
          : v.product_terms ?? [];
      const title = meta.submitted_title || v.document_title;
      await client.query(
        `UPDATE documents SET title = $2, product_terms = $3, scope_text = COALESCE($4, scope_text), updated_at = now() WHERE id = $1`,
        [v.document_id, title, terms, meta.detected?.scope_excerpt ?? null],
      );

      if (v.doc_type === "standard" && meta.graph) {
        await applyGraph(
          client,
          versionId,
          { id: v.document_id, slug: v.legacy_doc_id || v.document_id, domain: v.domain, title, year: v.edition_year },
          meta.graph,
        );
      }

      await client.query(`UPDATE index_state SET version = version + 1, changed_at = now() WHERE id = 1`);
      await client.query(
        `INSERT INTO audit_log (action, target_kind, target_id, before, after, user_id) VALUES ('version.publish', 'document_version', $1, $2, $3, $4)`,
        [
          versionId,
          JSON.stringify({ status: "staged" }),
          JSON.stringify({ status: "published", superseded: prev.rows.map((r) => r.id), product_terms: terms, reason }),
          user.id,
        ],
      );
      return { status: "published", superseded: prev.rows.map((r) => r.id), product_terms: terms, publishedChange: true };
    });

    if (result.publishedChange) invalidateStoreCache();
    const { publishedChange: _p, ...out } = result as typeof result & { publishedChange: boolean };
    return NextResponse.json({ version_id: versionId, ...out });
  } catch (err: any) {
    if (err instanceof DecisionError) return NextResponse.json({ error: err.message, ...err.extra }, { status: err.status });
    console.error("[ingest] decision failed:", err);
    return NextResponse.json({ error: "The decision could not be saved. Check the server log." }, { status: 500 });
  }
}

interface Details {
  title?: string;
  edition_label?: string | null;
  edition_year?: number | null;
  product_terms?: string[];
  affected_clauses?: string[];
}

/** "6.2", "A-2.1", "Table 1", "Figure 7" or "ANNEX B", in the spelling the register uses; null for anything else. */
function clauseLabel(value: unknown): string | null {
  const text = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  let m: RegExpMatchArray | null;
  if (/^(?:[A-H]-)?\d{1,2}(?:\.\d{1,2}){0,4}$/i.test(text)) return text.toUpperCase();
  if ((m = text.match(/^table (\d{1,2}[A-Z]?)$/i))) return `Table ${m[1].toUpperCase()}`;
  if ((m = text.match(/^figure (\d{1,2}[A-Z]?)$/i))) return `Figure ${m[1].toUpperCase()}`;
  if ((m = text.match(/^annex ([A-H])$/i))) return `ANNEX ${m[1].toUpperCase()}`;
  return null;
}

function readDetails(body: unknown): Details {
  const bad = (message: string) => new DecisionError(message, 400);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw bad("Send the fields to change as JSON.");
  const out: Details = {};
  for (const [key, value] of Object.entries(body)) {
    const text = typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim() : null;
    if (key === "title") {
      if (!text || text.length > 300) throw bad("The title must be 1 to 300 characters.");
      out.title = text;
    } else if (key === "edition_label") {
      if ((value !== null && text === null) || (text?.length ?? 0) > 100) throw bad("The edition label must be up to 100 characters.");
      out.edition_label = text || null;
    } else if (key === "edition_year") {
      if (value !== null && !(Number.isInteger(value) && (value as number) >= 1900 && (value as number) <= 2100)) {
        throw bad("The year must be between 1900 and 2100, or null.");
      }
      out.edition_year = value as number | null;
    } else if (key === "product_terms") {
      if (!Array.isArray(value) || value.some((t) => typeof t !== "string")) throw bad("Product words must be a list of words.");
      const terms = Array.from(new Set((value as string[]).map((t) => t.trim().toLowerCase()).filter(Boolean)));
      if (terms.length > 20 || terms.some((t) => t.length < 3 || t.length > 60)) {
        throw bad("Enter up to 20 product words of 3 to 60 characters each.");
      }
      out.product_terms = terms;
    } else if (key === "affected_clauses") {
      const labels = Array.isArray(value) && value.length <= 50 ? value.map(clauseLabel) : null;
      if (!labels || labels.includes(null)) {
        throw bad('Send up to 50 clause labels such as "6.2", "A-2.1", "Table 1", "Figure 7" or "ANNEX B".');
      }
      out.affected_clauses = Array.from(new Set(labels as string[]));
    } else {
      throw bad(`Only title, edition_label, edition_year, product_terms and affected_clauses can be changed, not "${key}".`);
    }
  }
  if (!Object.keys(out).length) throw bad("Nothing to change.");
  return out;
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ versionId: string }> }) {
  const user = await requireRole(req, ...ROLES);
  if (user instanceof NextResponse) return user;

  const { versionId } = await params;
  if (!UUID_RE.test(versionId)) return NextResponse.json({ error: "Unknown version." }, { status: 404 });

  try {
    const wanted = readDetails(await req.json().catch(() => null));
    const result = await tx(async (client) => {
      const cur = await client.query<Record<string, any>>(
        `SELECT v.document_id, v.kind, v.status, v.amendment_no, v.base_version_id, v.edition_label, v.edition_year,
                v.extracted_meta, d.title, d.product_terms
           FROM document_versions v JOIN documents d ON d.id = v.document_id
          WHERE v.id = $1 FOR UPDATE OF v, d`,
        [versionId],
      );
      const v = cur.rows[0];
      if (!v) throw new DecisionError("Unknown version.", 404);
      const visible = v.status === "published" || v.status === "superseded";
      if (visible && user.role === "staff") {
        throw new DecisionError("Only an officer or admin can change a published version.", 403);
      }
      if (wanted.product_terms && (v.kind !== "edition" || v.status === "superseded")) {
        throw new DecisionError("Product words belong to an edition that is published or waiting to be.", 409);
      }

      const meta = v.extracted_meta ?? {};
      const corrected = wanted.affected_clauses;
      let inBase: string[] = [];
      if (corrected) {
        if (user.role === "staff") throw new DecisionError("Only an officer or admin can correct the changed clauses.", 403);
        if (v.kind !== "amendment") throw new DecisionError("Only an amendment has a list of changed clauses.", 409);
        if (visible) {
          throw new DecisionError("This amendment is published, so its list of changed clauses can no longer be changed.", 409);
        }
        if (v.status !== "staged" && v.status !== "rejected") {
          throw new DecisionError("The changed clauses can be corrected once the amendment has been processed.", 409);
        }
        const found = await client.query<{ number: string }>(
          `SELECT DISTINCT upper(number) AS number FROM clauses WHERE version_id = $1 AND upper(number) = ANY($2::text[])`,
          [v.base_version_id, corrected.map((c) => c.toUpperCase())],
        );
        inBase = corrected.filter((c) => found.rows.some((r) => r.number === c.toUpperCase()));
      }
      const check = corrected && { in_base: inBase, not_in_base: corrected.filter((c) => !inBase.includes(c)) };
      const current = v.kind === "edition" && v.status === "published";
      const now: Required<Details> = {
        affected_clauses: meta.affected_clauses ?? [],
        title: current ? v.title : meta.submitted_title ?? v.title,
        edition_label: v.edition_label,
        edition_year: v.edition_year,
        product_terms: current ? v.product_terms : meta.submitted_product_terms ?? [],
      };
      const changed = (Object.keys(wanted) as (keyof Details)[]).filter((k) => JSON.stringify(wanted[k]) !== JSON.stringify(now[k]));
      if (!changed.length) return { changed, check, publishedChange: false };
      const next = { ...now, ...wanted };

      const patch: Record<string, unknown> = {};
      if (changed.includes("title")) patch.submitted_title = next.title;
      if (changed.includes("product_terms")) patch.submitted_product_terms = next.product_terms;
      if (changed.includes("affected_clauses")) {
        patch.affected_clauses = next.affected_clauses;
        patch.affected_correction = { by: user.username, at: new Date().toISOString(), clauses: next.affected_clauses };
        // The parser's warnings were about its own list; what it could not read stays recorded beside them.
        patch.amendment = {
          ...meta.amendment,
          warnings: next.affected_clauses.length ? [] : ["No changed clause is listed for this slip."],
        };
      }
      // The differences from what the PDF says are shown to the officer, so they follow the correction.
      if (meta.detected) {
        patch.mismatches = compareMetadata(
          { standard_id: v.document_id, title: next.title, edition_year: next.edition_year, kind: v.kind, amendment_no: v.amendment_no },
          meta.detected,
        );
      }
      await client.query(
        `UPDATE document_versions
            SET edition_label = $2, edition_year = $3, extracted_meta = COALESCE(extracted_meta, '{}'::jsonb) || $4::jsonb
          WHERE id = $1`,
        [versionId, next.edition_label, next.edition_year, JSON.stringify(patch)],
      );
      if (current) {
        await client.query(`UPDATE documents SET title = $2, product_terms = $3, updated_at = now() WHERE id = $1`, [
          v.document_id,
          next.title,
          next.product_terms,
        ]);
        await client.query(`UPDATE graph_nodes SET props = jsonb_strip_nulls(COALESCE(props, '{}'::jsonb) || $2::jsonb) WHERE id = $1`, [
          `std:${v.document_id}`,
          JSON.stringify({
            ...(changed.includes("title") && { title: next.title }),
            ...(changed.includes("edition_year") && { year: next.edition_year }),
          }),
        ]);
      }
      if (visible) await client.query(`UPDATE index_state SET version = version + 1, changed_at = now() WHERE id = 1`);
      const pick = (d: Details) => JSON.stringify(Object.fromEntries(changed.map((k) => [k, d[k]])));
      await client.query(
        `INSERT INTO audit_log (action, target_kind, target_id, before, after, user_id) VALUES ('version.edit', 'document_version', $1, $2, $3, $4)`,
        [versionId, pick(now), pick(next), user.id],
      );
      return { changed, check, publishedChange: visible };
    });

    if (result.publishedChange) invalidateStoreCache();
    return NextResponse.json({ version_id: versionId, changed: result.changed, ...result.check });
  } catch (err: any) {
    if (err instanceof DecisionError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("[ingest] edit failed:", err);
    return NextResponse.json({ error: "The change could not be saved. Check the server log." }, { status: 500 });
  }
}
