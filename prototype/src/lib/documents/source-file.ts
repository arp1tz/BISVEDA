/**
 * BISVEDA: which stored PDF an id means, and how it is sent (P19.2). Used by the public
 * /api/docs/[docId] route and the admin file route.
 *
 * Public ids: a document id ("is-4151", always the published edition), an amendment id ("is-4151~amd1")
 * or a version uuid (the stable address of one edition, also after it is superseded). Only published and
 * superseded versions are public. A path is only ever built from a database row (or, with KB_SOURCE=json,
 * from data/kb/docs.json), and the real file must be inside the storage or original documents folder.
 */

import { createHash } from "crypto";
import { createReadStream, existsSync } from "fs";
import { open, realpath, stat, type FileHandle } from "fs/promises";
import path from "path";
import { query } from "@/lib/db/client";
import { STORAGE_ROOT } from "@/lib/ingest/upload";
import { getDocById, getKbSource, loadStore } from "@/lib/kb/store";

const DOCS_FOLDER = "example docs uploaded by employees";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DOC_ID_RE = /^[A-Za-z0-9 ()._-]{1,100}$/;
const AMENDMENT_ID_RE = /^(.+)~amd(\d{1,4})$/;

export interface SourceFile {
  /** Real path, already checked to be inside an allowed folder. */
  path: string;
  name: string;
  sha256: string;
  /** True when the id can only ever mean this file (a version uuid). */
  fixed: boolean;
}

interface VersionFile {
  file_path: string;
  file_name: string;
  file_sha256: string;
}

/** The real path of a file if it exists inside the folder, else null. */
async function inside(folder: string, candidate: string): Promise<string | null> {
  try {
    const [root, file] = await Promise.all([realpath(folder), realpath(candidate)]);
    const rel = path.relative(root, file);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
    return (await stat(file)).isFile() ? file : null;
  } catch {
    return null;
  }
}

function docsFolder(): string | null {
  // cwd is prototype/ for the app and the scripts; the second form covers a start from the repo root.
  return [path.resolve(process.cwd(), "..", DOCS_FOLDER), path.resolve(process.cwd(), DOCS_FOLDER)].find((p) => existsSync(p)) ?? null;
}

const hashes = new Map<string, { key: string; sha256: string }>();

async function hashOf(file: string): Promise<string> {
  const s = await stat(file);
  const key = `${s.size}:${s.mtimeMs}`;
  const known = hashes.get(file);
  if (known?.key === key) return known.sha256;
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  const sha256 = hash.digest("hex");
  hashes.set(file, { key, sha256 });
  return sha256;
}

async function inOriginals(fileName: string): Promise<string | null> {
  const folder = docsFolder();
  return folder ? inside(folder, path.join(folder, fileName)) : null;
}

/** The stored copy, or the same file (by hash) in the original documents folder. */
async function locate(row: VersionFile, fixed: boolean): Promise<SourceFile | null> {
  // Uploads store the path relative to the storage folder, db:import relative to prototype/.
  let file =
    (await inside(STORAGE_ROOT, path.resolve(STORAGE_ROOT, row.file_path))) ??
    (await inside(STORAGE_ROOT, path.resolve(process.cwd(), row.file_path)));
  if (!file) {
    const original = await inOriginals(row.file_name);
    if (original && (await hashOf(original)) === row.file_sha256) file = original;
  }
  return file ? { path: file, name: row.file_name, sha256: row.file_sha256, fixed } : null;
}

const SELECT = `SELECT v.file_path, v.file_name, v.file_sha256
                  FROM document_versions v JOIN documents d ON d.id = v.document_id`;

/** The file a public id means, or null for anything a reader may not see. */
export async function publicSource(id: string): Promise<SourceFile | null> {
  if (getKbSource() === "json") {
    await loadStore();
    const doc = getDocById(id);
    const file = doc ? await inOriginals(doc.file) : null;
    return file ? { path: file, name: doc!.file, sha256: await hashOf(file), fixed: false } : null;
  }

  if (UUID_RE.test(id)) {
    const [row] = await query<VersionFile>(`${SELECT} WHERE v.id = $1 AND v.status IN ('published', 'superseded')`, [id]);
    return row ? locate(row, true) : null;
  }

  const amendment = id.match(AMENDMENT_ID_RE);
  const docId = amendment ? amendment[1] : id;
  if (!DOC_ID_RE.test(docId)) return null;
  const [row] = amendment
    ? await query<VersionFile>(
        `${SELECT} JOIN document_versions b ON b.id = v.base_version_id
          WHERE COALESCE(d.legacy_doc_id, d.id) = $1 AND v.kind = 'amendment' AND v.amendment_no = $2
            AND v.status = 'published' AND b.status = 'published'`,
        [docId, Number(amendment[2])],
      )
    : await query<VersionFile>(
        `${SELECT} WHERE COALESCE(d.legacy_doc_id, d.id) = $1 AND v.kind = 'edition' AND v.status = 'published'`,
        [docId],
      );
  return row ? locate(row, false) : null;
}

/** Any version, whatever its status. Callers must have checked the sign-in. */
export async function adminSource(versionId: string): Promise<SourceFile | null> {
  if (!UUID_RE.test(versionId)) return null;
  const [row] = await query<VersionFile>(`${SELECT} WHERE v.id = $1`, [versionId]);
  return row ? locate(row, true) : null;
}

export function pdfNotFound(): Response {
  return Response.json({ error: "Document not found." }, { status: 404, headers: { "Cache-Control": "no-store" } });
}

/** Content-Disposition with a plain ASCII name and the real one encoded as in RFC 5987. */
function disposition(name: string): string {
  const plain = name.replace(/[^\x20-\x7e]|["\\]/g, "_");
  const encoded = encodeURIComponent(Buffer.from(name, "utf8").toString("utf8")).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `inline; filename="${plain}"; filename*=UTF-8''${encoded}`;
}

/** One byte range: null means send the whole file (no range, several ranges or not understood). */
function byteRange(header: string | null, size: number): { start: number; end: number } | "unsatisfiable" | null {
  const m = header?.trim().match(/^bytes=(\d*)-(\d*)$/);
  if (!m || (!m[1] && !m[2])) return null;
  if (!m[1]) {
    const length = Number(m[2]);
    return length === 0 ? "unsatisfiable" : { start: Math.max(0, size - length), end: size - 1 };
  }
  const start = Number(m[1]);
  if (m[2] && Number(m[2]) < start) return null;
  if (start >= size) return "unsatisfiable";
  return { start, end: m[2] ? Math.min(Number(m[2]), size - 1) : size - 1 };
}

function fileStream(handle: FileHandle, start: number, end: number): ReadableStream<Uint8Array> {
  let position = start;
  return new ReadableStream({
    async pull(controller) {
      try {
        const buf = Buffer.alloc(Math.min(64 * 1024, end - position + 1));
        const { bytesRead } = await handle.read(buf, 0, buf.length, position);
        position += bytesRead;
        if (bytesRead > 0) controller.enqueue(buf.subarray(0, bytesRead));
        if (bytesRead === 0 || position > end) {
          await handle.close();
          controller.close();
        }
      } catch (err) {
        await handle.close();
        throw err;
      }
    },
    async cancel() {
      await handle.close();
    },
  });
}

/** Answers GET and HEAD for one PDF, with single byte ranges and revalidation by the file's hash. */
export async function sendPdf(req: Request, file: SourceFile, cacheControl: string): Promise<Response> {
  const etag = `"${file.sha256}"`;
  const headers: Record<string, string> = {
    "Content-Type": "application/pdf",
    "Content-Disposition": disposition(file.name),
    "Cache-Control": cacheControl,
    "Accept-Ranges": "bytes",
    ETag: etag,
  };

  const seen = req.headers.get("if-none-match");
  if (seen && seen.split(",").some((t) => t.trim() === "*" || t.trim().replace(/^W\//, "") === etag)) {
    return new Response(null, { status: 304, headers });
  }

  const { size } = await stat(file.path);
  const head = req.method === "HEAD";
  const ifRange = req.headers.get("if-range");
  // Ranges apply to GET only, and only while the file is still the one the client has part of.
  const range = head || (ifRange && ifRange !== etag) ? null : byteRange(req.headers.get("range"), size);
  if (range === "unsatisfiable") {
    return new Response(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${size}` } });
  }

  const { start, end } = range ?? { start: 0, end: size - 1 };
  headers["Content-Length"] = String(end - start + 1);
  if (range) headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
  const body = head ? null : fileStream(await open(file.path, "r"), start, end);
  return new Response(body, { status: range ? 206 : 200, headers });
}
