/**
 * BISVEDA: the worker's "reembed" job (P19.20). Rebuilds the passages of clauses whose text an officer
 * corrected. Only those clauses are touched; the version stays as it is (staged or rejected).
 */

import { query, tx } from "../../src/lib/db/client";
import { generateEmbedding } from "../../src/lib/embeddings";
import { correctedPassages, correctionsOf, pendingClauseIds } from "../../src/lib/ingest/corrections";
import { buildGraphFragment, findClauseLinks } from "../../src/lib/ingest/links";
import { STRUCT_PATH_SEP, type StructNode } from "../../src/lib/ingest/structure";
import { slugForId } from "../../src/lib/ingest/ids";

type Log = (message: string) => Promise<void>;

export async function reembedCorrections(versionId: string, log: Log): Promise<void> {
  const [v] = await query<{ document_id: string; legacy_doc_id: string | null; extracted_meta: Record<string, any> | null }>(
    `SELECT v.document_id, d.legacy_doc_id, v.extracted_meta
       FROM document_versions v JOIN documents d ON d.id = v.document_id WHERE v.id = $1`,
    [versionId],
  );
  const ids = pendingClauseIds(v?.extracted_meta);
  if (!ids.length) return log("No corrected text is waiting.");

  const clauses = await query<{
    id: string; number: string | null; kind: string; path: string; ord: number;
    page_start: number; page_end: number; text: string; has_children: boolean;
  }>(
    `SELECT c.id, c.number, c.kind, c.path, c.ord, c.page_start, c.page_end, c.text,
            EXISTS (SELECT 1 FROM clauses k WHERE k.parent_id = c.id) AS has_children
       FROM clauses c WHERE c.version_id = $1 AND c.id = ANY($2::uuid[]) ORDER BY c.ord`,
    [versionId, ids],
  );

  const built = [];
  for (const c of clauses) {
    const old = await query<{ legacy_id: string; seq: number; page_start: number; page_end: number }>(
      `SELECT legacy_id, seq, page_start, page_end FROM chunks WHERE clause_id = $1 ORDER BY seq, length(legacy_id), legacy_id`,
      [c.id],
    );
    const header = `${v.document_id} ${c.path.split(STRUCT_PATH_SEP).slice(1).join(STRUCT_PATH_SEP)}`;
    const prefix = old[0]?.legacy_id.replace(/-\d+$/, "") ?? `${v.legacy_doc_id || slugForId(v.document_id)}-clause-${c.ord}`;
    const passages = [];
    for (const [i, p] of correctedPassages(c, old).entries()) {
      const embedText = `${header}\n${p.text}`;
      passages.push({
        ...p,
        legacy_id: old[i]?.legacy_id ?? `${prefix}-${i}`,
        seq: old[i]?.seq ?? old[old.length - 1]?.seq ?? c.ord,
        embedText,
        vector: await generateEmbedding(embedText, "RETRIEVAL_DOCUMENT"),
      });
    }
    built.push({ clause: c, passages });
  }

  const done = await tx(async (client) => {
    const cur = await client.query<{ kind: string; extracted_meta: Record<string, any> }>(
      `SELECT kind, extracted_meta FROM document_versions WHERE id = $1 FOR UPDATE`,
      [versionId],
    );
    const corrections = correctionsOf(cur.rows[0].extracted_meta);
    const done: string[] = [];
    for (const { clause, passages } of built) {
      // Text corrected again while it was being embedded stays pending for the job queued by that edit.
      const now = await client.query<{ text: string; path: string }>(`SELECT text, path FROM clauses WHERE id = $1`, [clause.id]);
      if (now.rows[0]?.text !== clause.text || now.rows[0]?.path !== clause.path || !corrections[clause.id]) continue;
      await client.query(`DELETE FROM chunks WHERE clause_id = $1`, [clause.id]);
      for (const p of passages) {
        await client.query(
          `INSERT INTO chunks (legacy_id, version_id, clause_id, seq, page_start, page_end, text, embed_text, tokens, sha256, embedding)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, encode(sha256(convert_to($7, 'UTF8')), 'hex'), $10::vector)`,
          [p.legacy_id, versionId, clause.id, p.seq, p.page_start, p.page_end, p.text, p.embedText, Math.ceil(p.text.length / 4), `[${p.vector.join(",")}]`],
        );
      }
      corrections[clause.id].pending = false;
      done.push(`${clause.number ?? clause.kind} (${passages.length} ${passages.length === 1 ? "passage" : "passages"})`);
    }

    const patch: Record<string, unknown> = { text_corrections: corrections };
    // An edition's clause links and graph entries are read from the text, so they follow it.
    if (cur.rows[0].kind === "edition" && done.length) Object.assign(patch, await relink(client, versionId, v.document_id));
    await client.query(`UPDATE document_versions SET extracted_meta = extracted_meta || $2::jsonb WHERE id = $1`, [versionId, JSON.stringify(patch)]);
    return done;
  });

  await log(done.length ? `Rebuilt the passages of corrected text: ${done.join(", ")}.` : "The text changed again while it was read; the next job rebuilds it.");
}

async function relink(client: import("pg").PoolClient, versionId: string, documentId: string) {
  const rows = await client.query<{ id: string; kind: StructNode["kind"]; number: string | null; title: string | null; page_start: number; text: string }>(
    `SELECT id, kind, number, title, page_start, text FROM clauses WHERE version_id = $1 ORDER BY ord`,
    [versionId],
  );
  const nodes = rows.rows.map((r) => ({
    key: r.id, kind: r.kind, number: r.number, title: r.title ?? "", text: r.text, pageStart: r.page_start,
    searchable: r.kind !== "root" && r.kind !== "note",
  })) as StructNode[];
  const links = findClauseLinks(nodes, documentId);
  await client.query(`DELETE FROM edges WHERE version_id = $1 AND src_kind = 'clause'`, [versionId]);
  for (const l of links) {
    await client.query(
      `INSERT INTO edges (src_kind, src_id, dst_kind, dst_id, type, version_id, evidence) VALUES ('clause', $1, $2, $3, $4, $5, $6)`,
      [l.srcKey, l.dstKey ? "clause" : "standard", l.dstKey ?? l.dstStandard, l.type, versionId, l.evidence],
    );
  }
  return {
    graph: buildGraphFragment(nodes, documentId),
    link_counts: links.reduce<Record<string, number>>((acc, l) => ((acc[l.type] = (acc[l.type] ?? 0) + 1), acc), {}),
  };
}
