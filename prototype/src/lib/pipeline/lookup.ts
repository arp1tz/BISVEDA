/**
 * BISVEDA: answering a question that names a clause, table, figure or annex, or an older edition (P19.5).
 *
 * Runs before ranking and uses no scores: the named text is read from the store (kb/clauses.ts) and always
 * reaches the evidence package. A label we do not hold is said to be not found, and no other clause is put
 * in its place.
 */

import {
  askedYear, changesFor, editionName, editionsOf, locate, parseReferences, standardsHolding, standardsNamed,
  type ClauseRef,
} from "../kb/clauses";
import { getAllStandards, getClauses, getStandardById } from "../kb/store";
import type { KbClause, KbVersion } from "../kb/types";
import { tTemplate, translateTo, type TemplateKey } from "../i18n";
import { chosenChange, chosenRow, withRelated, type Chosen, type EvidencePackage } from "./package";
import { extractCanonicalStandards, toAsciiDigits } from "./normalize";
import { evidenceOnlyAnswer, generateAnswer } from "./answer";
import { runTrustGate } from "./trust";
import { buildFollowUps, type BisvedaResponse } from "./respond";
import type { ConversationTurn } from "./context";

/** Characters of looked-up text in one package; a long clause with its parts is cut after this. */
const LOOKUP_CHARS = 6000;
const LOOKUP_ROWS = 8;

export interface ReferenceQuestion {
  conversationId: string;
  /** The English working text and the user's own words. */
  english: string;
  original: string;
  /** Standards the router resolved from the question and the conversation. */
  resolved: string[];
  history: ConversationTurn[];
  /** The question names another product than the conversation did. */
  topicShift: boolean;
  language: string;
  historyText?: string;
  userProvidedText?: string;
  spoken?: boolean;
  onSearch?: () => void;
  onWrite?: () => void;
}

/** "unknown_standard": the question names a standard we do not hold, so the caller says so. */
export type ReferenceAnswer = BisvedaResponse | { unknownStandard: string } | null;

const display = (ref: ClauseRef) =>
  ref.kind === "clause" ? `Clause ${ref.label}` : ref.kind === "annex" ? `Annex ${ref.label.slice(6)}` : ref.label;

const holderName = (row: KbClause) =>
  !row.number ? "the front matter" : row.kind === "clause" ? `clause ${row.number}` : row.number.replace(/^ANNEX /, "Annex ");

/** The standard the conversation was last about. */
function conversationStandard(history: ConversationTurn[]): string | null {
  for (const turn of [...history].reverse()) {
    const id =
      turn.response?.sources?.[0]?.standard_id ??
      turn.response?.standards?.[0]?.id ??
      extractCanonicalStandards(toAsciiDigits(turn.query || ""))[0]?.id;
    if (id && getStandardById(id)) return id;
  }
  return null;
}

function plainResponse(q: ReferenceQuestion, message: string, nextSteps: Array<{ text: string; url?: string }>): BisvedaResponse {
  return {
    conversation_id: q.conversationId,
    kind: "refusal",
    language: q.language,
    grounding: "none",
    text: "",
    sources: [],
    refusal: { reason: "not_in_sources", message, next_steps: nextSteps },
    follow_ups: [],
  };
}

async function askWhich(q: ReferenceQuestion, ref: ClauseRef, ids: string[]): Promise<BisvedaResponse> {
  const question = await tTemplate("which_standard", q.language, { label: display(ref) });
  return {
    conversation_id: q.conversationId,
    kind: "clarify",
    language: q.language,
    grounding: "none",
    text: question,
    sources: [],
    clarify: { question, options: ids.map((id) => ({ label: id, value: `${display(ref)} of ${id}` })) },
    follow_ups: [],
  };
}

/** Passages of an older edition, which ranking does not search: the nodes sharing most words with the question. */
function olderPassages(edition: KbVersion, question: string): KbClause[] {
  const words = [...new Set(question.toLowerCase().match(/[a-z]{4,}/g) ?? [])];
  const rows = getClauses(edition.id).filter((r) => r.kind !== "front_matter");
  const scored = rows
    .map((r) => ({ r, score: words.filter((w) => r.text.toLowerCase().includes(w)).length }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map((x) => x.r);
  return scored.length ? scored : rows.filter((r) => r.number === "1");
}

export async function answerByReference(q: ReferenceQuestion): Promise<ReferenceAnswer> {
  const refs = parseReferences(q.english);
  if (!refs.length) refs.push(...parseReferences(q.original));
  const year = askedYear(q.original) ?? askedYear(q.english);
  if (!refs.length && year === null) return null;

  const named = extractCanonicalStandards(toAsciiDigits(`${q.original} ${q.english}`)).map((s) => s.id);
  const fallback =
    (named.length ? named[0] : null) ??
    (q.resolved.length === 1 ? q.resolved[0] : null) ??
    (q.topicShift ? null : conversationStandard(q.history));

  // ── The year asked for ─────────────────────────────────────────────────────
  let older: KbVersion | null = null;
  if (year !== null) {
    const id = refs[0]?.standard ?? fallback;
    const std = id ? getStandardById(id) : null;
    if (std) {
      const { current, older: old } = editionsOf(std.id);
      if (current && current.year !== year) {
        older = old.find((v) => v.year === year) ?? null;
        if (!older) {
          const held = [current, ...old].map(editionName).join(", ");
          return plainResponse(q, await tTemplate("year_not_held", q.language, { year, standard: std.id, held }), [
            { text: await tTemplate("open_pdf", q.language, { edition: editionName(current) }), url: `/api/docs/${current.link_id}` },
          ]);
        }
      }
    }
  }
  if (!refs.length && !older) return null;

  // ── Which standard each label belongs to ───────────────────────────────────
  const targets: Array<{ ref: ClauseRef; edition: KbVersion }> = [];
  for (const ref of refs) {
    const id = ref.standard ?? fallback;
    if (!id) {
      const holding = standardsHolding(ref.label);
      if (holding.length === 1) {
        targets.push({ ref, edition: editionsOf(holding[0]).current! });
        continue;
      }
      // With no standard to look in, ranking could answer with some other standard's clause: ask instead.
      return await askWhich(q, ref, holding.length ? holding : getAllStandards().map((s) => s.id));
    }
    const meant = standardsNamed(id);
    if (!meant.length) return { unknownStandard: id };
    if (meant.length > 1) return await askWhich(q, ref, meant);
    const edition = older?.standard_id === meant[0] ? older : editionsOf(meant[0]).current;
    // Documents without a published edition in the register (the JSON fallback has all of them).
    if (!edition) return { unknownStandard: id };
    targets.push({ ref, edition });
  }

  q.onSearch?.();

  // ── The text ───────────────────────────────────────────────────────────────
  const chosen: Chosen[] = [];
  const lead: string[] = [];
  const missing: Array<{ message: string; step: { text: string; url: string } }> = [];
  let budget = LOOKUP_CHARS;
  let cut = false;
  const say = async (key: TemplateKey, vars: Record<string, string | number>) => {
    lead.push(await tTemplate(key, q.language, vars));
  };
  const add = (edition: KbVersion, row: KbClause, note = "") => {
    if (chosen.some((c) => c.row?.id === row.id)) return;
    if (budget < 200 || chosen.length >= LOOKUP_ROWS) {
      cut = true;
      return;
    }
    const item = chosenRow(edition, row, budget, note);
    if (!item.source.text) return;
    cut ||= item.full.length > item.source.text.length;
    budget -= item.source.text.length;
    chosen.push(item);
  };

  if (older) await say("older_edition", { edition: editionName(older) });

  if (!refs.length && older) {
    for (const row of olderPassages(older, q.english)) add(older, row);
  }

  for (const { ref, edition } of targets) {
    const vars = { label: display(ref), edition: editionName(edition) };
    const found = locate(edition, ref.label);
    const changes = changesFor(edition, ref.label);
    if (found.how === "missing") {
      const page = found.parent[0]?.page;
      const pdf = `/api/docs/${edition.link_id}${page ? `#page=${page}` : ""}`;
      if (!changes.length) {
        missing.push({
          message: await tTemplate("clause_missing", q.language, vars),
          step: { text: await tTemplate("open_pdf", q.language, { edition: vars.edition }), url: pdf },
        });
        continue;
      }
      for (const change of changes) chosen.push(chosenChange(edition, change));
      // A label an amendment brought in has no older wording to show beside it.
      const parent = changes.some((c) => c.action === "added") ? [] : found.parent;
      for (const row of parent) add(edition, row, "nearest part we hold");
      if (parent.length) await say("clause_parent", { ...vars, parent: holderName(parent[0]) });
      else await say("clause_by_amendment", vars);
      continue;
    }
    if (found.how === "within") {
      await say("clause_within", { ...vars, holder: holderName(found.rows[0]) });
    }
    if (found.how === "unnumbered") {
      const holder = holderName(found.rows[0]);
      await say("clause_unnumbered", { ...vars, holder: holder[0].toUpperCase() + holder.slice(1) });
    }
    const note = found.how === "within" ? `holds ${display(ref).toLowerCase()}` : found.how === "unnumbered" ? "table without a number" : "";
    for (const row of found.rows) add(edition, row, note);
    for (const row of found.below) add(edition, row);
  }

  if (!chosen.length) {
    if (!missing.length) return null;
    return plainResponse(q, missing.map((m) => m.message).join(" "), missing.map((m) => m.step));
  }
  lead.push(...missing.map((m) => m.message));
  if (cut) await say("longer_than_shown", {});

  const ids = [...new Set(chosen.map((c) => c.source.standard_id))];
  const standards = ids.map((id) => ({ id, title: getStandardById(id)?.title ?? id }));
  const pkg: EvidencePackage = {
    primary_standard: standards[0],
    standards: standards.map((s) => ({ ...s, class: "applies", why: "Named in the question." })),
    sources: withRelated(chosen),
    lookup: true,
  };

  q.onWrite?.();
  const generated = await generateAnswer({
    question: lead.length ? `${q.english}\n(Already told to the reader: ${lead.join(" ")})` : q.english,
    pkg,
    language: q.language,
    historyText: q.historyText,
    userProvidedText: q.userProvidedText,
    spoken: q.spoken,
  });
  let trust = runTrustGate(generated.text, pkg);
  let usedFallback = generated.usedFallback;
  // The asked-for text is in hand, so a dropped model answer gives way to the passages, not to a refusal.
  if (trust.allDropped || !trust.text) {
    trust = runTrustGate(evidenceOnlyAnswer(pkg, q.language), pkg);
    usedFallback = true;
  }

  const first = lead.join(" ");
  return {
    conversation_id: q.conversationId,
    kind: "answer",
    language: q.language,
    grounding: "verified",
    text: first ? `${first}\n\n${trust.text}` : trust.text,
    speech_text:
      q.spoken && usedFallback
        ? [first, await translateTo("I can't write a full answer right now, but the matching passages are on your screen.", q.language, "exact_text_on_screen")].filter(Boolean).join(" ")
        : undefined,
    standards: pkg.standards,
    sources: pkg.sources,
    follow_ups: buildFollowUps(pkg.primary_standard),
  };
}
