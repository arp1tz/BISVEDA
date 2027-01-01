/**
 * BISVEDA: the check every admin route makes. Middleware only checks the cookie's signature and
 * expiry; this re-reads the user, so a deleted or demoted user, or a changed password, ends access at once.
 */

import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db/client";
import { SESSION_COOKIE, passwordFingerprint, verifySession, type Role } from "./session";

export interface AdminUser {
  id: string;
  username: string;
  role: Role;
}

/** Returns the signed-in user, or the 401/403 response to send back. */
export async function requireRole(req: NextRequest, ...roles: Role[]): Promise<AdminUser | NextResponse> {
  const session = await verifySession(req.cookies.get(SESSION_COOKIE)?.value);
  const [row] = session
    ? await query<AdminUser & { password_hash: string }>(
        `SELECT id, username, role, password_hash FROM users WHERE id::text = $1`,
        [session.uid],
      )
    : [];
  const current = row && (await passwordFingerprint(row.password_hash)) === session!.pwd;
  const user: AdminUser | null = current ? { id: row.id, username: row.username, role: row.role } : null;
  if (!user) return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  if (!roles.includes(user.role)) {
    return NextResponse.json({ error: "Your role does not allow this." }, { status: 403 });
  }
  return user;
}
