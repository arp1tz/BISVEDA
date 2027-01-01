import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/auth/require-role";
import { ROLES } from "@/lib/auth/session";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const user = await requireRole(req, ...ROLES);
  if (user instanceof NextResponse) return user;
  return NextResponse.json({ username: user.username, role: user.role });
}
