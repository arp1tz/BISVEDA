import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/auth/require-role";
import { ROLES } from "@/lib/auth/session";
import { adminSource, pdfNotFound, sendPdf } from "@/lib/documents/source-file";

export const runtime = "nodejs";

/** The PDF of any version, including ones not published. Signed-in staff only, never cached. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ versionId: string }> }) {
  const user = await requireRole(req, ...ROLES);
  if (user instanceof NextResponse) return user;

  const file = await adminSource((await params).versionId);
  return file ? sendPdf(req, file, "private, no-store") : pdfNotFound();
}

export const HEAD = GET;
