/**
 * BISVEDA — Stage 9: Evidence Package Builder (lib/pipeline/package.ts)
 *
 * Builds the frozen EvidencePackage of [S#] sources the LLM is allowed to
 * cite. Every source is a real retrieved chunk or stored clause — no templated
 * "catalogue" or "QCO" sources (the old version's S1/S2 boilerplate, which
 * stated claims as if they were sourced, was deleted; we hold no QCO/scheme
 * data to source from in the first place).
 *
 * After the passages are chosen (by ranking, or by clause lookup), the text they
 * point to and what published amendments did to them is added (P19.5). That only
 * ever appends sources: nothing chosen is pushed out or reworded.
 */

import {
  alreadyIn, amendmentDate, changesAt, changesOf, editionName, linkedRows, rowOfPassage, versionOfDoc,
  type Change,
} from "../kb/clauses";
import { getVersions } from "../kb/store";
import type { KbClause, KbVersion } from "../kb/types";
import { AdjudicationPackage } from "./adjudicate";
import { FusedChunk } from "./fuse";

/** What an amendment did to the text of a source. */
export interface Amended {
  amendment_no: number;
  action: Change["action"];
  what: string;
}

export interface Source {
  label: string; // 'S1', 'S2', ...
  standard_id: string;
  title: string;
  clause: string;
  page: number;
  url: string; // /api/docs/{doc_id}#page=N
  text: string; // exact excerpt, never paraphrased
  /** Year and label of the edition, from the register. */
  edition_year?: number;
  edition_label?: string;
  /** Set when the source is an item of an amendment, not the edition's own text. */
  amendment_no?: number;
  /** Amendments that changed the text shown here. */
  amended_by?: Amended[];
}

export interface EvidencePackage {
  primary_standard: { id: string; title: string } | null;
  standards: Array<{ id: string; title: string; class: string; why: string }>;
  sources: Source[];
  /** The text was looked up by its number, not ranked: every source was asked for. */
  lookup?: boolean;
}

/** Characters: a ranked passage, and everything added around the chosen ones. */
const PASSAGE_CHARS = 500;
const LINK_CHARS = 900;
const LINKED_MAX = 3;
const AMENDMENT_CHARS = 1500;
const ADDED_CHARS = 7000;

const collapse = (s: string) => (s || "").replace(/\s+/g, " ").trim();

/** A passage chosen for the package, with the node it came from. */
export interface Chosen {
  source: Omit<Source, "label">;
  /** The edition it belongs to, or the amendment. Null only for a document the register does not know. */
  version: KbVersion | null;
  row: KbClause | null;
  /** Everything the passage says, before it was cut to size. */
  full: string;
}

const heading = (kind: string, number: string, title: string) =>
  kind === "table" || kind === "figure" ? `${number}${title ? `: ${title}` : ""}`
  : kind === "annex" ? `Annex ${number.replace(/^ANNEX /i, "")}${title && title.toUpperCase() !== number.toUpperCase() ? `: ${title}` : ""}`
  : kind === "front_matter" ? "Front matter"
  : `Clause ${number}${title ? `: ${title}` : ""}`;

/** "clause 9.1", "Annex H", "Table 3". */
const shortName = (number: string) => (/^(?:[A-H]-)?\d/.test(number) ? `clause ${number}` : number.replace(/^ANNEX /i, "Annex "));

/** What the register knows about a stored node as a source. `note` says how it relates to the question. */
export function chosenRow(version: KbVersion, row: KbClause, limit: number, note = ""): Chosen {
  const text = collapse(row.text);
  const number = row.number ?? "";
  return {
    source: {
      standard_id: version.standard_id,
      title: `${editionName(version)}, ${heading(row.kind, number, row.title)}${note ? ` (${note})` : textNote(row.text)}`,
      clause: number,
      page: row.page,
      url: `/api/docs/${version.link_id}#page=${row.page}`,
      text: text.slice(0, limit),
      edition_year: version.year,
      edition_label: version.label,
    },
    version,
    row,
    full: text,
  };
}

/** The edition's own notes about amended text, said in the source's title. */
function textNote(text: string): string {
  const replaced = text.match(/text, replaced by (Amendment No\. \d+)/i);
  if (replaced) return ` (earlier text, since replaced by ${replaced[1]})`;
  const slip = text.match(/^\s*AMENDMENT NO\.?\s*(\d+)/i);
  if (slip) return ` (pages of Amendment No. ${slip[1]} printed in our copy)`;
  return /\[[^\]]*Amendment No\./i.test(text) ? " (amended text, see its notes)" : "";
}

/** One item of a slip as its own source, headed with who changed what so the two texts cannot be confused. */
export function chosenChange(edition: KbVersion, change: Change, limit = AMENDMENT_CHARS): Chosen {
  const { amendment, row } = change;
  const no = amendment.amendment_no!;
  const date = amendmentDate(amendment);
  const later = change.later
    .map((l) => `${l.what ? `${l.what} ` : ""}later ${l.action} by Amendment No. ${l.no}`)
    .join("; ");
  const head = `Amendment No. ${no}${date ? ` (${date})` : ""} to ${editionName(edition)}${later ? `, ${later}` : ""}:`;
  const full = collapse(row.text);
  return {
    source: {
      standard_id: edition.standard_id,
      title: `${editionName(edition)}, Amendment No. ${no}${change.targets.length ? `, ${change.targets.map((t) => (/^(?:[A-H]-)?\d/.test(t) ? `clause ${t}` : t)).join(", ")}` : ""}${later ? ` (${later})` : ""}`,
      clause: change.targets[0] ?? "",
      page: row.page,
      url: `/api/docs/${amendment.link_id}#page=${row.page}`,
      text: `${head} ${full.slice(0, limit)}`,
      edition_year: edition.year,
      edition_label: edition.label,
      amendment_no: no,
      amended_by: [amended(change)],
    },
    version: amendment,
    row,
    full,
  };
}

const amended = (c: Change): Amended => ({ amendment_no: c.amendment.amendment_no!, action: c.action, what: c.what.join(", ") });

const editionOfAmendment = (amendment: KbVersion): KbVersion | null =>
  getVersions().find((v) => v.id === amendment.base_id) ?? null;

/**
 * Adds, in this order: the text the chosen passages point to, then the amendment items for anything chosen or
 * added. An item whose words already stand in a passage (amendment pages bound into the edition) is not
 * repeated; that passage is marked as amended instead.
 */
export function withRelated(chosen: Chosen[]): Source[] {
  const all = [...chosen];
  let budget = ADDED_CHARS;
  const has = (row: KbClause) => all.some((c) => c.row?.id === row.id);

  let links = 0;
  for (const c of chosen) {
    if (!c.version || c.version.kind !== "edition") continue;
    // The passage as shown to the reader decides what it points to.
    for (const row of linkedRows(c.version, c.source.text)) {
      if (links >= LINKED_MAX || budget < 200) break;
      if (has(row)) continue;
      const add = chosenRow(c.version, row, Math.min(LINK_CHARS, budget), `referred to by ${c.row?.number ? shortName(c.row.number) : "the passage"}`);
      if (!add.source.text) continue;
      budget -= add.source.text.length;
      links++;
      all.push(add);
    }
  }

  const found: Array<{ edition: KbVersion; change: Change; at: Chosen }> = [];
  for (const c of all) {
    if (!c.version || !c.row) continue;
    if (c.version.kind === "edition") {
      for (const change of changesAt(c.version, c.row)) found.push({ edition: c.version, change, at: c });
    }
  }
  // A slip's item that was itself chosen is headed like the others, and brings the later ones that undo it.
  for (const c of all) {
    if (c.version?.kind !== "amendment" || !c.row) continue;
    const edition = editionOfAmendment(c.version);
    if (!edition) continue;
    const changes = changesOf(edition);
    const own = changes.find((x) => x.row.id === c.row!.id);
    if (!own) continue;
    const again = chosenChange(edition, own);
    c.source = again.source;
    for (const other of changes) {
      const undoes = !other.targets.length || other.targets.some((t) => own.targets.includes(t));
      if (undoes && own.later.some((l) => l.no === other.amendment.amendment_no)) {
        found.push({ edition, change: other, at: c });
      }
    }
  }

  found.sort((a, b) => a.change.amendment.amendment_no! - b.change.amendment.amendment_no! || a.change.row.ord - b.change.row.ord);
  const seen = new Set<string>();
  for (const { edition, change, at } of found) {
    if (seen.has(change.row.id) || has(change.row)) continue;
    seen.add(change.row.id);
    const holder = all.find((c) => c.source.standard_id === edition.standard_id && alreadyIn(change.row.text, c.source.text));
    if (holder) {
      holder.source.amended_by = [...(holder.source.amended_by ?? []), amended(change)];
      continue;
    }
    const add = chosenChange(edition, change, Math.max(300, Math.min(AMENDMENT_CHARS, budget)));
    budget -= add.full.length;
    if (at.source.amendment_no === undefined) at.source.amended_by = [...(at.source.amended_by ?? []), amended(change)];
    all.push(add);
  }

  return all.map((c, i) => ({ label: `S${i + 1}`, ...c.source }));
}

/** A ranked passage as a source. */
function chosenPassage(chunk: FusedChunk): Chosen | null {
  const text = collapse(chunk.text);
  if (!text) return null;
  const version = versionOfDoc(chunk.doc_id);
  const row = version ? rowOfPassage(version, chunk.clause, chunk.text) : null;
  const edition = version?.kind === "amendment" ? editionOfAmendment(version) : version;
  const name = edition ? editionName(edition) : chunk.standard_id;
  return {
    source: {
      standard_id: chunk.standard_id,
      title:
        version?.kind === "amendment"
          ? `${name}, Amendment No. ${version.amendment_no}`
          : `${name}, ${heading(row?.kind ?? "clause", chunk.clause, chunk.clause_title)}${textNote(chunk.text)}`,
      clause: chunk.clause,
      page: chunk.page_start,
      url: `/api/docs/${chunk.doc_id}#page=${chunk.page_start}`,
      text: text.slice(0, PASSAGE_CHARS),
      edition_year: edition?.year,
      edition_label: edition?.label,
      amendment_no: version?.kind === "amendment" ? version.amendment_no : undefined,
    },
    version,
    row,
    full: text,
  };
}

export function buildEvidencePackage(adjudicated: AdjudicationPackage, rankedChunks: FusedChunk[]): EvidencePackage {
  const primaryId = adjudicated.primaryStandard?.id;
  // Other standards whose own scope clause matched also apply (e.g. a battery toy car: IS 15644 and IS 9873
  // Part 1). Give each its top two chunks so the answer can name them, with the primary keeping the most.
  const otherApplies = adjudicated.standards.filter((s) => s.class === "applies" && s.id !== primaryId).slice(0, 2);
  const primaryChunks = primaryId ? rankedChunks.filter((c) => c.standard_id === primaryId) : [];
  const relevantChunks = [
    ...primaryChunks.slice(0, otherApplies.length > 0 ? 4 : 6),
    ...otherApplies.flatMap((s) => rankedChunks.filter((c) => c.standard_id === s.id).slice(0, 2)),
  ];

  return {
    primary_standard: adjudicated.primaryStandard,
    standards: adjudicated.standards.map((s) => ({ id: s.id, title: s.title, class: s.class, why: s.why })),
    sources: withRelated(relevantChunks.map(chosenPassage).filter((c): c is Chosen => c !== null)),
  };
}
