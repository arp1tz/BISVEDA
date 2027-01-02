/**
 * BISVEDA: the clause tree of the documents we hold (P19.5).
 *
 * Deterministic answers to: which clause, table, figure or annex does a question name; where is its text in an
 * edition; which text does a passage point to; and what have published amendments done to it. Nothing here
 * ranks or calls a model, and nothing is reworded: every result is stored text.
 */

import { findClauseLinks } from "../ingest/links";
import type { StructNode } from "../ingest/structure";
import { extractCanonicalStandards, toAsciiDigits } from "../pipeline/normalize";
import { getAllStandards, getClauses, getStandardById, getVersions } from "./store";
import type { KbClause, KbVersion } from "./types";

// ── What a question names ────────────────────────────────────────────────────

export interface ClauseRef {
  kind: "clause" | "table" | "figure" | "annex";
  /** As the register writes it: "7.3", "C-4.3", "Table 1", "Figure 7", "ANNEX C". */
  label: string;
  /** The standard the question attaches it to, when it names one. */
  standard?: string;
}

const NUM = String.raw`(?:[A-H]-)?\d{1,2}(?:\.\d{1,2}){0,4}`;
const DOTTED = String.raw`(?:[A-H]-)?\d{1,2}(?:\.\d{1,2}){1,4}`;
/** "5 and 6", "7.1, 7.2". */
const MORE = String.raw`((?:\s*(?:,|and|&|to)\s*${DOTTED})*)`;

const PATTERNS: Array<{ kind: ClauseRef["kind"]; re: RegExp }> = [
  { kind: "clause", re: new RegExp(String.raw`(?:\b(?:sub-?\s*)?(?:clauses?|cl\.?)|धारा|खंड|कलम)\s*(?:no\.?\s*|number\s*)?(${NUM})(?!\d)${MORE}`, "gi") },
  { kind: "clause", re: new RegExp(String.raw`\b(?:section|para(?:graph)?)\s*(${DOTTED})(?!\d)${MORE}`, "gi") },
  // "7.3 of IS 4151" and "IS 4151 7.3" name a clause without the word.
  { kind: "clause", re: new RegExp(String.raw`(?<![\d.:])(${DOTTED})()\s+(?:of|in|from|under)\s+IS\s*[:\-]?\s*\d`, "gi") },
  { kind: "clause", re: new RegExp(String.raw`\bIS\s*[:\-]?\s*\d{1,5}(?:\s*\(\s*(?:part|pt)\s*\d+\s*\))?(?:\s*:\s*\d{4})?[\s,]+(${DOTTED})()(?![\d.])(?!\s*(?:(?:mm|cm|m|kg|g|N|J|s|percent|seconds?|minutes?|hours?)\b|%|°))`, "gi") },
  { kind: "table", re: /(?:\btable|तालिका|सारणी|तक्ता)\s*(?:no\.?\s*|number\s*)?(\d{1,2}[A-Z]?)\b()/gi },
  { kind: "figure", re: /(?:\bfig(?:ure)?\b\.?|चित्र|आकृती)\s*(?:no\.?\s*|number\s*)?(\d{1,2}[A-Z]?)\b()/gi },
  { kind: "annex", re: /(?:\bannex(?:ure)?|अनुलग्नक|परिशिष्ट)[\s-]*([A-H])(?![A-Za-z0-9-])()/gi },
];

const label = (kind: ClauseRef["kind"], n: string) =>
  kind === "table" ? `Table ${n.toUpperCase()}` : kind === "figure" ? `Figure ${n.toUpperCase()}` : kind === "annex" ? `ANNEX ${n.toUpperCase()}` : n.toUpperCase();

/** Digits of any script, and "7 point 3" as a speech service may write it. */
const plain = (text: string) => toAsciiDigits(text || "").replace(/(\d)\s*point\s*(?=\d)/gi, "$1.");

export function parseReferences(text: string): ClauseRef[] {
  const t = plain(text);
  const standards = [...t.matchAll(/\bIS\s*[:\-]?\s*\d{1,5}(?:\s*[\-:]?\s*(?:\(\s*(?:part|pt)\s*\d+\s*\)|(?:part|pt)\s*[\-:]?\s*\d+))?/gi)].map((m) => ({
    at: m.index!,
    id: extractCanonicalStandards(m[0])[0]?.id,
  }));
  const found: Array<ClauseRef & { at: number }> = [];
  for (const { kind, re } of PATTERNS) {
    for (const m of t.matchAll(re)) {
      const numbers = [m[1], ...(m[2]?.match(new RegExp(NUM, "gi")) ?? [])];
      for (const n of numbers) found.push({ kind, label: label(kind, n), at: m.index! });
    }
  }
  const out: ClauseRef[] = [];
  for (const ref of found.sort((a, b) => a.at - b.at)) {
    if (out.some((r) => r.label === ref.label)) continue;
    // "clause 5 of IS 4151" reads forwards; "IS 4151 clause 5" backwards.
    const after = standards.find((s) => s.at >= ref.at);
    const between = after ? t.slice(ref.at, after.at) : "";
    const before = [...standards].reverse().find((s) => s.at < ref.at);
    const standard = (after && /\b(?:of|in|from|under)\s*$/i.test(between) ? after : before ?? after)?.id;
    out.push({ kind: ref.kind, label: ref.label, standard });
  }
  return out;
}

/** The year a question asks for: "IS 4151:2015" or "the 2015 edition of IS 4151". */
export function askedYear(text: string): number | null {
  const t = plain(text);
  const m =
    t.match(/\bIS\s*[:\-]?\s*\d{1,5}(?:\s*\(\s*(?:part|pt)\s*\d+\s*\))?\s*:\s*((?:19|20)\d{2})\b/i) ??
    t.match(/\b((?:19|20)\d{2})\s*(?:edition|version|revision)\b/i) ??
    t.match(/\b(?:edition|version|revision)\s*(?:of|from|dated)?\s*((?:19|20)\d{2})\b/i);
  return m ? Number(m[1]) : null;
}

// ── Editions ─────────────────────────────────────────────────────────────────

export function editionsOf(standardId: string): { current: KbVersion | null; older: KbVersion[] } {
  const editions = getVersions().filter((v) => v.standard_id === standardId && v.kind === "edition");
  return {
    current: editions.find((v) => v.status === "published") ?? null,
    older: editions.filter((v) => v.status === "superseded"),
  };
}

/** The edition or amendment a passage's doc_id belongs to. */
export function versionOfDoc(docId: string): KbVersion | null {
  return getVersions().find((v) => v.link_id === docId) ?? null;
}

export const editionName = (edition: KbVersion) => (edition.year ? `${edition.standard_id}:${edition.year}` : edition.standard_id);

// ── Where a label's text is ──────────────────────────────────────────────────

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const collapse = (s: string) => (s || "").replace(/\s+/g, " ").trim();
const same = (a: string | null, b: string) => (a ?? "").toUpperCase() === b.toUpperCase();

/** Whether the label's own heading or caption is printed inside this text. */
function printsLabel(text: string, want: string): boolean {
  const table = want.match(/^(Table|Figure) (\w+)$/);
  if (table) {
    const word = table[1] === "Table" ? "(?:Table|TABLE)" : "(?:Figure|FIGURE|Fig\\.|FIG\\.)";
    return new RegExp(`^\\s*${word}\\s*${table[2]}\\b(?=\\s*$|\\s+[A-Z(—–-])`, "m").test(text);
  }
  const annex = want.match(/^ANNEX ([A-H])$/);
  if (annex) return new RegExp(`^\\s*(?:ANNEX|Annex)\\s+${annex[1]}\\s*(?:$|\\()`, "m").test(text);
  // A bare "1" starts notes and list items as often as clauses, so only dotted numbers are searched for.
  return want.includes(".") && new RegExp(`^\\s*['‘"“]?${esc(want)}\\.?\\s+['‘"“]?[A-Z(]`, "m").test(text);
}

/** Amendment pages bound into an edition's PDF, and stored with it. */
const isSlipText = (text: string) => /^\s*AMENDMENT NO/i.test(text);
/** Text the edition keeps although an amendment replaced it. */
const isReplacedText = (text: string) => /\[[^\]]{0,40}text, replaced by Amendment/i.test(text);

/** "7.3" → "7"; "C-4.3" → "C-4" → "ANNEX C". */
function parentsOf(want: string): string[] {
  const m = want.match(/^(?:([A-H])-)?(\d+(?:\.\d+)*)$/);
  if (!m) return [];
  const [, annex, numbers] = m;
  const parts = numbers.split(".");
  const out: string[] = [];
  for (let k = parts.length - 1; k >= 1; k--) out.push(`${annex ? `${annex}-` : ""}${parts.slice(0, k).join(".")}`);
  if (annex) out.push(`ANNEX ${annex}`);
  return out;
}

const body = (rows: KbClause[]) => rows.filter((r) => r.kind !== "front_matter");

/** The rows that hold a label's text: its own, else those that print it, else those of its nearest parent. */
function anchorsOf(rows: KbClause[], want: string): KbClause[] {
  const inBody = body(rows);
  const holding = inBody.filter((r) => same(r.number, want) || printsLabel(r.text, want));
  if (holding.length) return holding;
  for (const parent of parentsOf(want)) {
    const found = inBody.filter((r) => same(r.number, parent));
    if (found.length) return found;
  }
  return [];
}

/** Column headings ending in a colon, then short lines ending in figures: a table with no caption. */
function hasUncaptionedTable(text: string): boolean {
  if (/^\s*(?:Table|TABLE)\s*\d/m.test(text)) return false;
  const lines = text.split("\n").map((l) => l.trim());
  return lines.some((l, i) => l.endsWith(":") && lines.slice(i + 1, i + 6).filter((row) => row.length <= 60 && /\d$/.test(row)).length === 5);
}

export interface Located {
  /**
   * own: stored under this label. within: printed inside another passage. unnumbered: not found, but the
   * edition has one table without a number. missing: not found.
   */
  how: "own" | "within" | "unnumbered" | "missing";
  /** Text of the label, the most current first. */
  rows: KbClause[];
  /** Parts below it, in reading order. */
  below: KbClause[];
  /** When missing: the nearest stored parent, which is not the label's text. */
  parent: KbClause[];
}

export function locate(edition: KbVersion, want: string): Located {
  const rows = body(getClauses(edition.id));
  const own = rows.filter((r) => same(r.number, want));
  const covered = changesFor(edition, want).length > 0;
  // With the slips published, their items are the amended text; bound-in amendment pages would say it twice.
  const keep = (r: KbClause) => !covered || !isSlipText(r.text);
  let found = own.filter(keep);
  let how: Located["how"] = "own";
  if (!found.length || found.every((r) => isSlipText(r.text))) {
    const printed = rows.filter((r) => !same(r.number, want) && keep(r) && printsLabel(r.text, want));
    if (printed.length) {
      how = found.length ? "own" : "within";
      found = [...printed, ...found];
    }
  }
  const rank = (r: KbClause) => (isReplacedText(r.text) ? 2 : isSlipText(r.text) ? 1 : 0);
  // Of two rows under one number the fuller one is the clause; the other is usually a stray line.
  found.sort((a, b) => rank(a) - rank(b) || b.text.length - a.text.length);

  const ids = new Set(found.filter((r) => same(r.number, want)).map((r) => r.id));
  const below = rows.filter((r) => {
    const under = (r.parent_id !== null && ids.has(r.parent_id)) || (r.number ?? "").toUpperCase().startsWith(`${want.toUpperCase()}.`);
    if (under) ids.add(r.id);
    return under && keep(r) && !found.includes(r);
  });
  if (found.length || below.length) return { how, rows: found, below, parent: [] };

  if (want.startsWith("Table ") && !covered) {
    const tables = rows.filter((r) => hasUncaptionedTable(r.text));
    if (tables.length === 1) return { how: "unnumbered", rows: tables, below: [], parent: [] };
  }
  let parent: KbClause[] = [];
  for (const p of parentsOf(want)) {
    parent = rows.filter((r) => same(r.number, p) && keep(r));
    if (parent.length) break;
  }
  return { how: "missing", rows: [], below: [], parent };
}

/** The node a stored passage was cut from. */
export function rowOfPassage(version: KbVersion, number: string, text: string): KbClause | null {
  const head = collapse(text).slice(0, 80);
  const rows = getClauses(version.id);
  const numbered = rows.filter((r) => same(r.number, number));
  return numbered.find((r) => collapse(r.text).includes(head)) ?? rows.find((r) => collapse(r.text).includes(head)) ?? numbered[0] ?? null;
}

/** Clauses, tables, figures and annexes of the same edition that a passage points to (links.ts), one step. */
export function linkedRows(edition: KbVersion, passage: string): KbClause[] {
  const rows = body(getClauses(edition.id));
  const captions: Array<{ key: string; number: string }> = [];
  for (const r of rows) {
    for (const m of r.text.matchAll(/^\s*(?:Table|TABLE)\s*(\d{1,2}[A-Z]?)\b(?=\s+[A-Z(—–-])/gm)) captions.push({ key: r.id, number: `Table ${m[1]}` });
  }
  const nodes = [
    ...captions,
    ...rows.filter((r) => r.number && !isSlipText(r.text)).map((r) => ({ key: r.id, number: r.number! })),
    // links.ts skips a node's first line as its heading, so the passage gets an empty one.
    { key: "passage", number: null, searchable: true, text: `\n${passage}` },
  ] as unknown as StructNode[];
  const ids = findClauseLinks(nodes, edition.standard_id)
    .filter((l) => l.srcKey === "passage" && l.dstKey)
    .map((l) => l.dstKey);
  return [...new Set(ids)].map((id) => rows.find((r) => r.id === id)!).filter(Boolean);
}

// ── Amendments ───────────────────────────────────────────────────────────────

export interface Change {
  amendment: KbVersion;
  /** The item of the slip, with its own text. */
  row: KbClause;
  action: "changed" | "added" | "deleted";
  targets: string[];
  /** What it touches, for the reader: "6.2(d)", "6.1 (Note)" or the clause numbers. */
  what: string[];
  /** What later amendments did to this item's own text. */
  later: Array<{ no: number; action: "deleted" | "replaced"; what: string | null }>;
}

const amendmentsOf = (edition: KbVersion) =>
  getVersions()
    .filter((v) => v.kind === "amendment" && v.status === "published" && v.base_id === edition.id)
    .sort((a, b) => (a.amendment_no ?? 0) - (b.amendment_no ?? 0));

/** "September 1998", as printed at the head of the slip. */
export function amendmentDate(amendment: KbVersion): string {
  const head = getClauses(amendment.id).find((r) => r.kind === "front_matter")?.text ?? "";
  const m = head.match(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+((?:19|20)\d{2})\b/i);
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()} ${m[2]}` : "";
}

/** The part of a clause that a heading names in words: "clause 6.1, Note", "clause 4.1, under notes". */
const namedPart = (heading: string) => heading.match(/\d(?:\([a-z]+\))?,?\s+(note|under notes|lines? \d+(?:\s*(?:and|to|,)\s*\d+)*)\b/i)?.[1] ?? null;

function itemsOf(amendment: KbVersion): Change[] {
  const rows = getClauses(amendment.id).filter((r) => r.kind === "clause");
  const affected = amendment.affected?.map((a) => a.toUpperCase());
  const read = new Set((amendment.items ?? []).flatMap((i) => i.changed.map((c) => c.toUpperCase())));
  // A clause the officer added to the list, which no item names: any of the items may be the one that changes it.
  const extra = (amendment.affected ?? []).filter((a) => !read.has(a.toUpperCase()));
  return rows.map((row, i) => {
    const item = amendment.items?.[i];
    const changed = (item?.changed ?? []).filter((c) => !affected || affected.includes(c.toUpperCase()));
    const targets = [...new Set([...changed, ...(item?.added ?? []), ...extra])];
    const action = item?.action === "delete" ? "deleted" : item?.added.length && !changed.length ? "added" : "changed";
    const part = namedPart(item?.heading ?? "");
    const what = item?.parts.length ? item.parts : part ? targets.map((t) => `${t} (${part})`) : targets;
    return { amendment, row, action, targets, what, later: [] };
  });
}

/** Every item of the edition's published amendments, with what later ones did to it. */
export function changesOf(edition: KbVersion): Change[] {
  const all = amendmentsOf(edition).flatMap(itemsOf);
  for (const change of all) {
    const no = change.amendment.amendment_no ?? 0;
    for (const other of all) {
      const laterNo = other.amendment.amendment_no ?? 0;
      if (laterNo <= no) continue;
      // "(Amendment No. 1) Delete." takes the whole earlier slip away.
      const whole = other.action === "deleted" && other.row.title.match(/: Amendment No\.?\s*(\d+)$/i);
      if (whole) {
        if (Number(whole[1]) === no) change.later.push({ no: laterNo, action: "deleted", what: null });
        continue;
      }
      const item = other.amendment.items?.[getClauses(other.amendment.id).filter((r) => r.kind === "clause").indexOf(other.row)];
      if (item?.action !== "delete" && item?.action !== "substitute") continue;
      if (!other.targets.some((t) => change.targets.includes(t))) continue;
      change.later.push({
        no: laterNo,
        action: item.action === "delete" ? "deleted" : "replaced",
        what: item.parts.length || namedPart(item.heading) ? other.what.join(", ") : null,
      });
    }
  }
  return all;
}

/** Changes to one label, e.g. a clause we do not store but an amendment rewrites. */
export function changesFor(edition: KbVersion, want: string): Change[] {
  return changesOf(edition).filter((c) => c.targets.some((t) => t.toUpperCase() === want.toUpperCase()));
}

/** Changes whose text belongs to this node of the edition: it is the clause, prints it, or is its nearest parent. */
export function changesAt(edition: KbVersion, row: KbClause): Change[] {
  const rows = getClauses(edition.id);
  return changesOf(edition).filter((c) => c.targets.some((t) => anchorsOf(rows, t).some((r) => r.id === row.id)));
}

/** Whether most of `part` already stands in `whole`, read as runs of three words. */
export function alreadyIn(part: string, whole: string): boolean {
  const words = (s: string) => s.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const w = words(part);
  if (w.length < 3) return false;
  const joined = ` ${words(whole).join(" ")} `;
  let hit = 0;
  for (let i = 0; i + 2 < w.length; i++) if (joined.includes(` ${w[i]} ${w[i + 1]} ${w[i + 2]} `)) hit++;
  return hit / (w.length - 2) >= 0.6;
}

/** Published standards that hold a label, to ask which one is meant. */
export function standardsHolding(want: string): string[] {
  return getAllStandards()
    .map((s) => s.id)
    .filter((id) => {
      const edition = editionsOf(id).current;
      return edition !== null && (locate(edition, want).how !== "missing" || changesFor(edition, want).length > 0);
    });
}

/** Standards a bare number such as "IS 9873" may mean: one, or each of its parts. */
export function standardsNamed(id: string): string[] {
  const parts = getAllStandards().map((s) => s.id).filter((s) => s.startsWith(`${id} (Part `));
  if (parts.length > 1) return parts;
  const std = getStandardById(id);
  return std ? [std.id] : [];
}
