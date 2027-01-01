import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/auth/require-role";
import { ROLES } from "@/lib/auth/session";
import { readRegister } from "@/lib/documents/register";

export const runtime = "nodejs";

/** One document, by its id ("IS 4151", URL-encoded) or its link id ("is-4151"). */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireRole(req, ...ROLES);
  if (user instanceof NextResponse) return user;

  const { id } = await params;
  const [document] = id.includes("\0") ? [] : await readRegister(id);
  if (!document) return NextResponse.json({ error: "Unknown document." }, { status: 404 });
  return NextResponse.json({ document });
}
