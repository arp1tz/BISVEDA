/**
 * BISVEDA — Runtime knowledge-base types.
 *
 * These mirror the on-disk shapes written by `scripts/kb/*.ts` and
 * `scripts/directory/*.ts` (see prototype/scripts/kb/types.ts and
 * prototype/scripts/directory/types.ts for the build-time source of truth).
 * Duplicated here rather than imported, because `scripts/` is outside the
 * Next.js build's tsconfig project.
 */

export type Domain = "helmets" | "toys" | "gold" | "forms";

export interface KbChunk {
  chunk_id: string;
  doc_id: string;
  standard_id: string;
  clause: string;
  clause_title: string;
  breadcrumb: string[];
  page_start: number;
  page_end: number;
  text: string;
  tokens: number;
  sha256: string;
  embedding: number[] | null;
  /** Published amendments that change this clause, e.g. ["Amendment No. 1"] (DB source only; R2.8). */
  amended_by?: string[];
}

/** One entry from the closed source registry (scripts/kb/sources.ts), serialized
 * at build time so the runtime (the /api/docs route) can resolve a doc_id to
 * its real PDF filename without importing scripts/ into the Next.js build. */
export interface KbDoc {
  doc_id: string;
  standard_id: string;
  title: string;
  domain: Domain;
  file: string; // filename under "example docs uploaded by employees/"
  source_url?: string;
}

export interface KbStandard {
  id: string;
  title: string;
  year?: number;
  domain: Domain;
  scope_text: string;
  doc_id: string;
  chunk_count: number;
  /** Officer-confirmed products this standard covers (ingested documents only; R2.5). */
  product_terms?: string[];
}

export type GraphNodeType = "domain" | "standard" | "clause" | "reference" | "form" | "lab" | "ahc_region";

export interface GraphNode {
  id: string;
  type: GraphNodeType;
  label: string;
  props?: Record<string, unknown>;
}

export type GraphEdgeType = "IN_DOMAIN" | "HAS_CLAUSE" | "REFERENCES" | "TESTS" | "FORM_FOR" | "HALLMARKS";

export interface GraphEdge {
  src: string;
  dst: string;
  type: GraphEdgeType;
  weight?: number;
  source: string;
}

export interface KbGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface LabScopeEntry {
  standard_id: string;
  is_number_raw: string;
  product: string;
  grade: string;
  charges?: string;
  validity_raw?: string;
  remark?: string;
}

export interface LabRecord {
  id: string;
  name: string;
  city?: string;
  state?: string;
  lat?: number;
  lng?: number;
  geocode: "city-centroid" | "none";
  current_status?: string;
  recognition_valid_upto?: string;
  standards_in_scope: string[];
  scope: LabScopeEntry[];
  source_url: string;
  retrieved_at: string;
}

export interface AhcRecord {
  recognition_no: string;
  name: string;
  address?: string;
  district?: string;
  state?: string;
  pin?: string;
  metals?: string;
  contact?: string;
  status: string;
  validity?: string;
  lat: number | null;
  lng: number | null;
  geocode: "district" | "none";
  source_url: string;
  retrieved_at: string;
}

/** One uploaded edition or amendment that is published or was published (superseded). */
export interface KbVersion {
  id: string;
  standard_id: string;
  kind: "edition" | "amendment";
  status: "published" | "superseded";
  year?: number;
  label?: string;
  amendment_no?: number;
  /** For an amendment: the edition it changes. */
  base_id?: string;
  /** Id its PDF is served under (/api/docs/{link_id}); the published editions' equals their chunks' doc_id. */
  link_id: string;
  /** For an amendment: what each change in it touches, in the order of its clause rows. */
  items?: Array<{ action: string | null; changed: string[]; added: string[]; parts: string[]; heading: string }>;
  /** For an amendment: the officer-checked list of clauses it changes. */
  affected?: string[];
}

/** One node of a version's clause tree, with its whole text. */
export interface KbClause {
  id: string;
  version_id: string;
  parent_id: string | null;
  kind: string;
  number: string | null;
  title: string;
  page: number;
  ord: number;
  text: string;
}
