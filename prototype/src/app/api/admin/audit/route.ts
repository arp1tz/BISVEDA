import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db/client";
import { requireRole } from "@/lib/auth/require-role";
import { ROLES } from "@/lib/auth/session";

export const runtime = "nodejs";

/**
 * Who did what, newest first. ?limit=1..200 (default 50) and ?before=<entry id> for the next page.
 */
export async function GET(req: NextRequest) {
  const user = await requireRole(req, ...ROLES);
  if (user instanceof NextResponse) return user;

  const { searchParams } = new URL(req.url);
  const limit = Number(searchParams.get("limit") ?? 50);
  const before = searchParams.get("before");
  if (!Number.isInteger(limit) || limit < 1 || limit > 200 || (before !== null && !/^\d{1,18}$/.test(before))) {
    return NextResponse.json({ error: "limit must be 1 to 200 and before must be an entry id." }, { status: 400 });
  }

  const rows = await query<{
    id: string;
    at: string;
    username: string | null;
    action: string;
    document_id: string | null;
    version_id: string | null;
    kind: string | null;
    edition_label: string | null;
    edition_year: number | null;
    amendment_no: number | null;
  }>(
    `SELECT a.id, a.at, u.username, a.action, v.document_id, v.id AS version_id, v.kind,
            v.edition_label, v.edition_year, v.amendment_no
       FROM audit_log a
       LEFT JOIN users u ON u.id = a.user_id
       LEFT JOIN document_versions v ON a.target_kind = 'document_version' AND v.id::text = a.target_id
      WHERE $2::bigint IS NULL OR a.id < $2::bigint
      ORDER BY a.id DESC
      LIMIT $1`,
    [limit, before],
  );

  const entries = rows.map((r) => ({
    id: Number(r.id),
    at: new Date(r.at).toISOString(),
    username: r.username,
    action: r.action,
    document_id: r.document_id,
    version_id: r.version_id,
    edition:
      r.kind === "amendment"
        ? `Amendment No. ${r.amendment_no}`
        : r.edition_label ?? (r.edition_year ? String(r.edition_year) : null),
  }));
  return NextResponse.json({ entries, next_before: entries.length === limit ? entries[entries.length - 1].id : null });
}
