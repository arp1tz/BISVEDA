/**
 * BISVEDA: source PDF server (P6.3, P19.2)
 *
 * Serves the PDF a citation's `url` points to (`/api/docs/{doc_id}#page=N`, built in
 * pipeline/package.ts). Which ids are public and how files are found: lib/documents/source-file.ts.
 */

import { NextRequest } from "next/server";
import { pdfNotFound, publicSource, sendPdf } from "@/lib/documents/source-file";

export const runtime = "nodejs";

export async function GET(req: NextRequest, { params }: { params: Promise<{ docId: string }> }) {
  const file = await publicSource((await params).docId);
  if (!file) return pdfNotFound();
  // A document id moves to the new edition on publish, so it is checked again on every use.
  return sendPdf(req, file, file.fixed ? "public, max-age=3600" : "public, no-cache");
}

export const HEAD = GET;
