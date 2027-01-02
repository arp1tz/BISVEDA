/**
 * BISVEDA — Conversational Orchestrator (lib/pipeline/orchestrator.ts, P3.5)
 *
 * runTurn() chains: understand -> (vision) -> retrieve -> fuse -> floor ->
 * adjudicate -> package -> answer -> trust -> respond. Stage events are
 * emitted only for stages that actually ran (A16).
 *
 * `find_labs` / `find_ahc` / `hallmark` / `mark_check` / `form_i` intents
 * fall back to the kb_question path until P5 builds their tools — an
 * honest "search what we have" rather than a broken feature.
 */

import { normalizeQuery } from "./normalize";
import { resolveContext, ConversationContext, ConversationTurn } from "./context";
import { understandTurn, ConversationTurnSummary } from "./understand";
import { retrieveMultiStore } from "./retrieve";
import { answerByReference } from "./lookup";
import { documentNotes } from "./notes";
import { fuseRetrievalResults } from "./fuse";
import { checkRelevanceFloor } from "./floor";
import { adjudicateCandidates } from "./adjudicate";
import { buildEvidencePackage, EvidencePackage, Source } from "./package";
import { generateAnswer, evidenceOnlyAnswer, generateGeneralQueryAnswer } from "./answer";
import { runTrustGate, SENTENCE_BREAK_RE } from "./trust";
import { BisvedaResponse, StageEvent, STAGE_LABELS, PipelineStage, buildFollowUps, ImageReadCard, MarkCard, HallmarkCard, LabsCard, AhcCard, FormICard, HelplineCard } from "./respond";
import type { PartialAnswer } from "./respond";
import { getAllStandards, getChunksByStandard, getStandardById, isScopeChunk, loadStore, matchesProductTerms } from "../kb/store";
import { inspectImage, normalizeCmlNumber, validateHuid, parsePurity, VisionInspectionResult } from "../vision";
import { findLabs } from "../tools/labs";
import { findAhc } from "../tools/ahc";
import { processHallmarkOrMark } from "../tools/hallmark";
import { stepFormI, extractFormFields, wantsFormIFinish } from "../tools/form_i";
import { matchCanonicalFaq } from "./speedgate";
import { isEnglish, tStatic, translateTo, translateMany, translateUiBatch } from "../i18n";

export type { BisvedaResponse, StageEvent, PipelineStage };
export { STAGE_LABELS, buildFollowUps };

export interface PipelineOptions {
  query: string;
  conversation_id?: string;
  sessionId?: string; // backwards compatibility with older callers
  history?: ConversationTurn[];
  userLocation?: { lat: number; lng: number };
  attachment?: { name: string; base64: string; type?: string };
  formState?: Record<string, unknown>;
  /** P12.4: the interface language chosen in the language picker; see understand.ts for how it's applied. */
  preferredLanguage?: string;
  onStageEvent?: (event: StageEvent) => void;
  /** Checked sentences of the answer as they are written. */
  onPartialAnswer?: (partial: PartialAnswer) => void;
  /** Hands-free voice chat: answers are shorter, and long lists get a spoken version. */
  voice?: boolean;
  /** Language the speech service heard ("mr"). It beats guessing from the text: Hindi and Marathi share a script. */
  spokenLanguage?: string;
}

function knownStandardsList(): string {
  return getAllStandards()
    .map((s) => s.id)
    .join(", ");
}

function summarizeHistoryForLLM(history: ConversationTurn[] = [], maxTurns = 3): ConversationTurnSummary[] {
  const recent = history.slice(-maxTurns);
  const out: ConversationTurnSummary[] = [];
  for (const turn of recent) {
    if (turn.query) out.push({ role: "user", text: turn.query });
    const respText = turn.response?.text;
    if (typeof respText === "string" && respText.trim()) {
      out.push({ role: "assistant", text: respText.slice(0, 200) });
    }
  }
  return out;
}

/**
 * P12.2: picks one extra, topic-matched next step for an honest "not in our documents" refusal,
 * on top of the two default links every refusal already gets. Deterministic keyword match on the
 * English query text — no generated facts, just routing to an official page or in-app page.
 */
function guidedRefusalStep(englishQuery: string): { text: string; url: string } | null {
  const q = (englishQuery || "").toLowerCase();
  if (/\b(qco|quality control order|licence|license|certif|scheme|isi mark|cm\/?l)\b/.test(q)) {
    return { text: "Certification schemes on Manak Online", url: "https://www.manakonline.in" };
  }
  if (/\b(complain|counterfeit|fake|bis care|huid|report)\b/.test(q)) {
    return { text: "BIS Care app and complaints", url: "https://www.bis.gov.in/" };
  }
  if (/\b(lab|laboratory|test(?:ing)?|ahc|hallmarking centre|hallmarking center|assaying)\b/.test(q)) {
    return { text: "Find a lab or hallmarking centre", url: "/labs" };
  }
  return null;
}

const DOMAIN_RE =
  /\b(?:helmets?|toys?|khilon\w*|khel\w*|dolls?|games?|gold|silver|sona|sone|sonyach\w*|chandi|jewell?e?ry|jewels?|ornaments?|gahn\w*|gehn\w*|dagin\w*|rings?|chains?|necklaces?|bangles?|earrings?|artefacts?|bullion|hallmark\w*|assay\w*|huid|carat|karat|fineness|purity|cupellation|jeweller)\b/i;

const TOY_RE = /\b(?:toys?|khilon\w*|kheln\w*|khelnya\w*|bomma\w*)\b/i;
const ELECTRIC_TOY_RE = /\b(?:electric\w*|battery|batteries|battery-operated|remote|rechargeable|motori[sz]ed|plug-in|ride-on)\b/i;
const WHICH_STANDARD_RE = /\b(?:which|what|kaun\w*|konte|konta|kuthle)\b[^?]*\b(?:standards?|IS)\b|\bstandards?\b[^?]*\b(?:apply|applies|follow|need|required|lagu)\b/i;

/** Toy standards to answer a "which standard applies to toys" question with, most relevant first. */
function toyStandardsQuestion(text: string): string[] | null {
  if (!TOY_RE.test(text) || !WHICH_STANDARD_RE.test(text)) return null;
  if (/\bIS\s*[:\-]?\s*\d/i.test(text)) return null; // already names a standard: normal retrieval answers it
  return ELECTRIC_TOY_RE.test(text)
    ? ["IS 15644", "IS 9873 (Part 1)", "IS 9873 (Part 3)"]
    : ["IS 9873 (Part 1)", "IS 9873 (Part 3)", "IS 15644"];
}

/** Scope wording for standards whose clause numbers were lost in parsing (see TODO.md P1 known limitations). */
const SCOPE_TEXT_RE: Record<string, RegExp> = {
  "IS 9873 (Part 1)": /\b1\s+Scope\b|This part of ISO 8124 (?:specifies|applies)/i,
  "IS 15644": /\b1\s+Scope\b|deals with the safety of toys|function dependent on electricity/i,
};

/** Wraps checked sentences with what the screen needs to show them: the language and the sources behind [S#]. */
function partialSender(
  send: PipelineOptions["onPartialAnswer"],
  pkg: EvidencePackage,
  language: string,
  grounding: BisvedaResponse["grounding"]
): ((text: string) => void) | undefined {
  if (!send) return undefined;
  return (text) =>
    send({ text: dropUncitedHallmarkClaims(tidyDashes(text)), language, grounding, standards: pkg.standards, sources: pkg.sources });
}

/** Answers from the scope (or title page) of each listed standard, so every one of them can be named and cited. */
async function answerFromScopes(
  conversationId: string,
  question: string,
  standardIds: string[],
  language: string,
  historyText?: string,
  userProvidedText?: string,
  live?: { spoken?: boolean; onPartialAnswer?: PipelineOptions["onPartialAnswer"] }
): Promise<BisvedaResponse | null> {
  const stds = standardIds.map((id) => getStandardById(id)).filter((s): s is NonNullable<typeof s> => Boolean(s));
  if (stds.length === 0) return null;

  const chunks = stds.flatMap((std) => {
    const all = getChunksByStandard(std.id);
    const re = SCOPE_TEXT_RE[std.id];
    const scope = all.find((c) => isScopeChunk(c.clause, c.clause_title)) || (re ? all.find((c) => re.test(c.text)) : undefined);
    return [scope || all[0]].filter(Boolean);
  });
  const evidence = chunks.map((c, i) => ({ ...c, similarity: undefined, rrfScore: 1000 - i })) as any[];

  const pkg = buildEvidencePackage(
    {
      primaryStandard: { id: stds[0].id, title: stds[0].title },
      standards: stds.map((s) => ({ id: s.id, title: s.title, class: "applies" as const, why: `${s.id}: ${s.title}.`, source_url: `/api/docs/${s.doc_id}` })),
      grounding: "verified",
    },
    evidence
  );
  if (pkg.sources.length === 0) return null;

  const generated = await generateAnswer({
    question: `${question}\n(Answer as a bullet list with one bullet per standard in the evidence. Start each bullet with the standard number in bold, then say in a few words what it covers and when it applies to this product. Use each evidence block's standard attribute to name it.)`,
    pkg,
    language,
    historyText,
    userProvidedText,
    onCheckedText: partialSender(live?.onPartialAnswer, pkg, language, "verified"),
  });
  const trust = runTrustGate(generated.text, pkg);
  if (trust.allDropped || !trust.text) return null;

  return {
    conversation_id: conversationId,
    kind: "answer",
    language,
    grounding: "verified",
    text: trust.text,
    standards: pkg.standards,
    sources: pkg.sources,
    follow_ups: buildFollowUps(pkg.primary_standard),
  };
}

/** General BIS words: a question built on these (ISI mark, licence, certification, labs) isn't about a foreign product. */
const GENERIC_BIS_RE = /\b(?:isi|bis|certif\w*|licen[cs]e|standard\s*mark|labs?|laborator\w*|form\s*i|registration|mark(?:ing)?s?)\b/i;

function isOutOfDomainProduct(
  product: string | undefined,
  query: string,
  standards: string[],
  hasActiveContext: boolean,
  routerUnavailable = false
): boolean {
  if (standards.some((s) => getStandardById(s))) return false; // the user named one of our standards
  // Built-in product words, plus the products officers confirmed for standards published through ingestion.
  if (DOMAIN_RE.test(query) || matchesProductTerms(query)) return false;
  if (product && product.trim()) return !(DOMAIN_RE.test(product) || matchesProductTerms(product));
  // Without the router model nothing was translated or classified: a new question with none of our words
  // would only match stray text (a committee list, an address), so refuse instead of guessing.
  if (routerUnavailable && !hasActiveContext && !GENERIC_BIS_RE.test(query)) return true;
  // No product named: only a stand-alone "standard for <something>" question with none of our words is out of domain.
  return !hasActiveContext && !GENERIC_BIS_RE.test(query) && /\b(?:standards?|specification|IS\s*code)\b/i.test(query);
}

/** Tool cards (labs, marks) already carry the directory facts, so drop "the documents don't list labs"-style lines. */
function dropNotCoveredSentences(text: string): string {
  const sentences = text.split(/(?<=[.!?।])(?<!\b(?:No|Nos|Fig|Cl)\.)\s+/);
  const kept = sentences.filter(
    (s) => !/\b(?:do(?:es)?\s*not|don'?t|doesn'?t)\s+(?:contain|cover|list|provide|mention|include|specify)\b|\bnot\s+covered\b|\b(?:could\s*not|couldn'?t|couldn’t)\s+find\b|\bcannot\s+confirm\b/i.test(s)
  );
  return kept.join(" ").trim();
}

async function refusalNotInSources(conversationId: string, language: string, extra?: string, englishQuery?: string): Promise<BisvedaResponse> {
  const [notFound, covers, catalogue, helpline] = await Promise.all([
    tStatic("not_in_sources", language),
    tStatic("covers", language),
    translateTo("Search the official BIS Standards Catalogue", language),
    translateTo("National Consumer Helpline", language),
  ]);
  const guided = englishQuery ? guidedRefusalStep(englishQuery) : null;
  const guidedStep = guided ? { text: await translateTo(guided.text, language), url: guided.url } : null;
  return {
    conversation_id: conversationId,
    kind: "refusal",
    language,
    grounding: "none",
    text: "",
    sources: [],
    refusal: {
      reason: "not_in_sources",
      message: (extra ? `${extra} ` : "") + `${notFound} ${covers} ${knownStandardsList()}.`,
      next_steps: [
        { text: catalogue, url: "https://www.services.bis.gov.in/php/BIS_2.0/bisconnect/knowyourstandards/indian_standards/isdetails" },
        ...(guidedStep ? [guidedStep] : []),
        { text: helpline, url: "https://consumerhelpline.gov.in/" },
      ],
    },
    follow_ups: [],
  };
}

async function answerForStandard(
  conversationId: string,
  question: string,
  standardId: string,
  language: string,
  historyText?: string,
  userProvidedText?: string
): Promise<BisvedaResponse | null> {
  const std = getStandardById(standardId);
  if (!std) return null;

  const chunks = getChunksByStandard(std.id);
  const scopeChunks = chunks.filter((c) => isScopeChunk(c.clause, c.clause_title)).slice(0, 4);
  const evidenceChunks = (scopeChunks.length > 0 ? scopeChunks : chunks.slice(0, 4)).map((c, i) => ({ ...c, similarity: undefined, rrfScore: 1000 - i }));

  const pkg: EvidencePackage = buildEvidencePackage(
    { primaryStandard: { id: std.id, title: std.title }, standards: [{ id: std.id, title: std.title, class: "applies", why: "Exact standard match.", source_url: `/api/docs/${std.doc_id}` }], grounding: "verified" },
    evidenceChunks
  );

  const generated = await generateAnswer({ question, pkg, language, historyText, userProvidedText });
  const trust = runTrustGate(generated.text, pkg);
  const finalText = trust.allDropped ? evidenceOnlyAnswer(pkg, language) : trust.text;

  return {
    conversation_id: conversationId,
    kind: "answer",
    language,
    grounding: "verified",
    text: finalText,
    standards: pkg.standards,
    sources: pkg.sources,
    follow_ups: buildFollowUps({ id: std.id, title: std.title }),
  };
}

/**
 * UX4G wording rule: no em dashes in user-facing text. The system prompts already tell the
 * model not to use them, but this is a punctuation-only safety net over whatever text lands
 * in the response (never touches [S#] labels, IS numbers, or facts). " — " becomes ", " (a
 * clause break); a lone "—" (no surrounding spaces, e.g. a compound like "north—south")
 * becomes "-".
 */
function tidyDashes(s: string): string {
  if (!s || !s.includes("—")) return s;
  return s.replace(/\s*—\s*/g, ", ").replace(/—/g, "-");
}

function tidyResponseDashes(res: BisvedaResponse): BisvedaResponse {
  return {
    ...res,
    text: tidyDashes(res.text),
    follow_ups: (res.follow_ups || []).map(tidyDashes),
    refusal: res.refusal
      ? {
          ...res.refusal,
          message: tidyDashes(res.refusal.message),
          next_steps: res.refusal.next_steps.map((s) => ({ ...s, text: tidyDashes(s.text) })),
        }
      : res.refusal,
    clarify: res.clarify ? { ...res.clarify, question: tidyDashes(res.clarify.question) } : res.clarify,
  };
}

/** Removes uncited closing claims such as "These markings constitute the legal hallmark in India", which an old edition cannot support. */
export function dropUncitedHallmarkClaims(text: string): string {
  const claim = /\b(?:these|those|the above|such)\b.*\b(?:marks?|markings?|elements?)\b.*\b(?:constitutes?|legal(?:ly)?|required|mandatory|compulsory|valid|genuine)\b/i;
  return text
    .split("\n")
    .map((line) =>
      line
        .split(SENTENCE_BREAK_RE)
        .filter((sentence) => /\[S\d+\]/.test(sentence) || !claim.test(sentence))
        .join(" ")
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Our IS 1417 is the 1999 edition with amendments, from before HUID marking. Any answer that quotes it on
 * hallmarks says which edition it is and that the rules have moved on, so the old list of marks is never
 * read as today's rule. Remove once the current edition is published in the knowledge base.
 */
async function withHallmarkEditionNote(res: BisvedaResponse): Promise<BisvedaResponse> {
  if (res.kind !== "answer" || !res.text) return res;
  const std = getStandardById("IS 1417");
  if (!std || std.year !== 1999 || !(res.sources || []).some((s) => s.standard_id === "IS 1417")) return res;
  const isMarkAnswer =
    Boolean(res.cards?.hallmark) || /hall\s?mark|\bmark(?:s|ed|ing|ings)?\b|हॉलमार्क|हालमार्क/i.test(res.text);
  if (!isMarkAnswer) return res;
  return { ...res, text: `${dropUncitedHallmarkClaims(res.text)}\n\n${await tStatic("hallmark_edition_note", res.language)}` };
}

/** Says which amendments changed the quoted text and which edition it is. */
async function withDocumentNotes(res: BisvedaResponse): Promise<BisvedaResponse> {
  if (res.kind !== "answer" || !res.text || !res.sources?.length) return res;
  const { amendments, editions } = await documentNotes(res.text, res.sources, res.language);
  const notes = [...amendments, ...(editions ? [editions] : [])];
  if (!notes.length) return res;
  return {
    ...res,
    text: `${res.text}\n\n${notes.join("\n")}`,
    speech_text: res.speech_text && amendments.length ? `${res.speech_text}\n${amendments.join("\n")}` : res.speech_text,
  };
}

/** A list is easy to skim and tiring to hear: read its first three items and say the rest is on screen. */
async function withSpeechText(res: BisvedaResponse): Promise<BisvedaResponse> {
  const lines = res.text.split("\n");
  const isRow = (l: string) => /^\s*(?:[-*•]\s+|\d{1,2}[.)]\s+|\|)/.test(l);
  if (lines.filter(isRow).length <= 3) return res;
  let rows = 0;
  const kept = lines.filter((l) => !isRow(l) || ++rows <= 3);
  const lastRow = kept.reduce((at, l, i) => (isRow(l) ? i : at), 0);
  kept.splice(lastRow + 1, 0, await tStatic("rest_on_screen", res.language));
  return { ...res, speech_text: kept.join("\n") };
}

/**
 * Public entry point. Runs the pipeline, then makes sure the parts that are built from
 * English templates (follow-up chips, refusal next-step links) come back in the user's
 * language. Answer text is already written in the user's language by each branch.
 */
export async function runPipeline(options: PipelineOptions): Promise<BisvedaResponse> {
  await loadStore(); // snapshot of the published knowledge base (refreshes when index_state changes)
  let res = await withDocumentNotes(await withHallmarkEditionNote(tidyResponseDashes(await runPipelineInner(options))));
  if (options.voice && res.text && !res.speech_text) res = await withSpeechText(res);
  if (isEnglish(res.language)) return res;
  try {
    const [followUps, stepTexts] = await Promise.all([
      translateMany(res.follow_ups || [], res.language),
      translateMany((res.refusal?.next_steps || []).map((s) => s.text), res.language),
    ]);
    return tidyResponseDashes({
      ...res,
      follow_ups: followUps,
      refusal: res.refusal
        ? { ...res.refusal, next_steps: res.refusal.next_steps.map((s, i) => ({ ...s, text: stepTexts[i] || s.text })) }
        : res.refusal,
    });
  } catch {
    return res;
  }
}

async function runPipelineInner(options: PipelineOptions): Promise<BisvedaResponse> {
  const conversationId = options.conversation_id || options.sessionId || `conv-${Date.now()}`;
  const emit = (stage: PipelineStage, status: "active" | "done", duration_ms?: number) => {
    options.onStageEvent?.({ stage, label: STAGE_LABELS[stage], status, duration_ms });
  };

  const t0 = Date.now();
  let effectiveQuery = (options.query || "").trim();
  let imageCard: ImageReadCard | undefined;
  let markCard: MarkCard | undefined;
  let hallmarkCard: HallmarkCard | undefined;
  let ahcCard: AhcCard | undefined;
  let formICard: FormICard | undefined;
  let helplineCard: HelplineCard | undefined;
  let userProvidedText: string | undefined;

  const buildCards = (): BisvedaResponse["cards"] => {
    const cards: Record<string, unknown> = {};
    if (imageCard) cards.image = imageCard;
    if (markCard) cards.mark = markCard;
    if (hallmarkCard) cards.hallmark = hallmarkCard;
    if (ahcCard) cards.ahc = ahcCard;
    if (formICard) cards.form_i = formICard;
    if (helplineCard) cards.helpline = helplineCard;
    return Object.keys(cards).length > 0 ? (cards as BisvedaResponse["cards"]) : undefined;
  };

  // ── Stage 0: Vision (if an image is attached) ───────────────────────────
  if (options.attachment?.base64) {
    emit("understand", "active");
    const vision = await inspectImage(options.attachment.base64, options.attachment.type);

    if (!vision) {
      emit("understand", "done", Date.now() - t0);
      return {
        conversation_id: conversationId,
        kind: "refusal",
        language: "en",
        grounding: "none",
        text: "",
        sources: [],
        refusal: {
          reason: "not_in_sources",
          message: "I couldn't read the uploaded image. Please provide a clear, well-lit photo of the product label, rating plate, or ISI/hallmark.",
          next_steps: [{ text: "Take a clearer photo of the product marking" }],
        },
        follow_ups: [],
      };
    }

    imageCard = {
      category: vision.category,
      product_guess: vision.product_guess,
      description: vision.description,
      label_text: vision.label_text,
      isi_mark_seen: vision.isi_mark_seen,
      bis_hallmark_seen: vision.bis_hallmark_seen,
      purity_mark: vision.purity_mark,
      huid: vision.huid,
      cml_number: vision.cml_number,
      confidence_note: vision.confidence_note,
    };

    // 1. Not a product or unreadable
    if (vision.category === "not_a_product" || vision.category === "unreadable") {
      emit("understand", "done", Date.now() - t0);
      return {
        conversation_id: conversationId,
        kind: "refusal",
        language: "en",
        grounding: "none",
        text: "",
        sources: [],
        cards: buildCards(),
        refusal: {
          reason: "not_in_sources",
          message: `This image appears to be ${vision.product_guess || "an object without commercial product labeling"}. Please provide a clear, well-lit photo of a product label, rating plate, or official BIS certification mark.`,
          next_steps: [{ text: "Upload a clear photo of a product label or BIS mark" }],
        },
        follow_ups: [],
      };
    }

    // 2. Other product (outside our 3 domains)
    if (vision.category === "other_product") {
      emit("understand", "done", Date.now() - t0);
      return {
        conversation_id: conversationId,
        kind: "refusal",
        language: "en",
        grounding: "none",
        text: "",
        sources: [],
        cards: buildCards(),
        refusal: {
          reason: "not_in_sources",
          message: `This looks like ${vision.product_guess}. We currently only hold official BIS standards for helmets (IS 4151, IS 2925), toys (IS 9873 series, IS 15644), and gold hallmarking (IS 1417, IS 1418, IS 15820).`,
          next_steps: [
            { text: "Search the official BIS Standards Catalogue", url: "https://www.services.bis.gov.in/php/BIS_2.0/bisconnect/knowyourstandards/indian_standards/isdetails" },
          ],
        },
        follow_ups: [],
      };
    }

    // 3. Helmet without standard number or mark
    if (
      vision.category === "helmet" &&
      vision.is_numbers.length === 0 &&
      vision.isi_mark_seen !== true &&
      !vision.cml_number &&
      !/\bIS\s?\d/i.test(effectiveQuery)
    ) {
      emit("understand", "done", Date.now() - t0);
      return {
        conversation_id: conversationId,
        kind: "clarify",
        language: "en",
        grounding: "none",
        text: "I see a helmet, but no standard number or ISI mark is clearly legible. Which type is it?",
        sources: [],
        cards: buildCards(),
        clarify: {
          question: "Which type of helmet is this?",
          options: [
            { label: "Motorcycle / Two-Wheeler (IS 4151)", value: "Which standard applies to motorcycle rider helmets?" },
            { label: "Industrial / Construction Safety (IS 2925)", value: "Which standard applies to industrial safety helmets?" },
          ],
        },
        follow_ups: [],
      };
    }

    // 4. Gold jewellery
    if (vision.category === "gold_jewellery") {
      const parsedPurity = parsePurity(vision.purity_mark);
      const huidValid = vision.huid ? validateHuid(vision.huid) : undefined;
      hallmarkCard = {
        purity_karat: parsedPurity?.carat,
        purity_fineness: parsedPurity?.fineness,
        huid: vision.huid || undefined,
        huid_format_valid: huidValid?.valid,
      };

      userProvidedText = [
        vision.description ? `Visual observation: ${vision.description}` : "",
        vision.label_text ? `Markings read from jewellery: ${vision.label_text}` : "",
        vision.purity_mark ? `Purity mark: ${vision.purity_mark}${parsedPurity ? ` (${parsedPurity.standardGrade})` : ""}` : "",
        vision.huid ? `HUID code: ${vision.huid} (format: ${huidValid?.valid ? "valid 6-character alphanumeric" : "invalid format"})` : "",
        vision.bis_hallmark_seen === true ? "BIS hallmark triangular logo visible" : "",
      ]
        .filter(Boolean)
        .join("\n");

      if (!effectiveQuery) {
        effectiveQuery = "What are the BIS gold jewellery hallmarking requirements, purity grades, and marking rules under IS 1417?";
      }
    }

    // 5. Helmet or Toy with mark or CM/L
    if (vision.category === "helmet" || vision.category === "toy") {
      if (vision.cml_number) {
        markCard = {
          cml_number: vision.cml_number,
          note: `Licence number read: ${vision.cml_number}. Verify authenticity on the BIS Care app or Manak Online portal.`,
        };
      }

      userProvidedText = [
        vision.description ? `Visual observation: ${vision.description}` : "",
        vision.label_text ? `Label text read from photo: ${vision.label_text}` : "",
        vision.cml_number ? `Licence number: ${vision.cml_number}` : "",
        vision.isi_mark_seen === true ? "BIS Standard Mark (ISI) visible" : "",
      ]
        .filter(Boolean)
        .join("\n");

      if (!effectiveQuery) {
        const isMatch = vision.is_numbers.find((n) => /\bIS\s?\d/i.test(n));
        if (isMatch) {
          effectiveQuery = `Which standard applies to ${isMatch} and what does it cover?`;
        } else if (vision.category === "helmet") {
          effectiveQuery = `Which standard applies to ${vision.product_guess}?`;
        } else {
          effectiveQuery = `Which standards apply to ${vision.product_guess}?`;
        }
      } else if (vision.is_numbers[0] && !/\bIS\s?\d/i.test(effectiveQuery)) {
        effectiveQuery = `${effectiveQuery} (${vision.is_numbers[0]})`;
      }
    }
  }

  // ── Stage 1: Context (multi-turn) ────────────────────────────────────────
  const context: ConversationContext = resolveContext(conversationId, effectiveQuery, options.history);
  const historyForLLM = summarizeHistoryForLLM(options.history);
  const historyText = historyForLLM.map((h) => `${h.role}: ${h.text}`).join("\n");

  // ── Stage 2: Understand ───────────────────────────────────────────────────
  if (!options.attachment?.base64) emit("understand", "active");
  const understood = await understandTurn({
    message: effectiveQuery,
    history: historyForLLM,
    imageSummary: userProvidedText,
    formState: options.formState,
    preferredLanguage: options.preferredLanguage,
    spokenLanguage: options.spokenLanguage,
  });
  emit("understand", "done", Date.now() - t0);

  const normalized = normalizeQuery(understood.english_query || effectiveQuery);
  // English working text (the translation for non-English turns) — all deterministic matching runs on this.
  const q = understood.english_query || effectiveQuery;
  const both = `${effectiveQuery} ${q}`.toLowerCase();

  // ── Helpline Trigger ("call helpline", "talk on call", "call me") ──────────
  const isHelplineTrigger =
    /\b(?:call\s*helpline|voice\s*call|talk\s*on\s*call|call\s*me|helpline\s*number|phone\s*helpline|call\s*bisveda|helpline\s*call)\b/i.test(
      both
    );

  if (isHelplineTrigger) {
    helplineCard = {
      status: "prompt",
      message: await tStatic("helpline_prompt", understood.language),
    };
    const answerText = await tStatic("helpline_text", understood.language);

    return {
      conversation_id: conversationId,
      kind: "answer",
      language: understood.language,
      grounding: "none",
      text: answerText,
      sources: [],
      cards: buildCards(),
      follow_ups: ["Which standard applies to motorcycle helmets?", "How to check gold HUID?"],
    };
  }

  // ── General Enquiry / Capability Query ("tum kya kar sakte ho", "tu ka karu shaktos", "what can you do", "help") ──
  const isGeneralCapabilityQuery =
    /\b(?:tum\s*kya\s*kar\s*sakte\s*ho|aap\s*kya\s*kar\s*sakte\s*hain|kya\s*kar\s*sakte\s*ho|(?:tu|tumhi|tum|aap)\s+(?:ka|kay|kya)\s+(?:karu|kar)\s+(?:shakt\w+|sakt\w+)|what\s*can\s*you\s*do|what\s*do\s*you\s*do|how\s*can\s*you\s*help|who\s*are\s*you|what\s*is\s*bisveda)\b/i.test(
      both
    ) ||
    // A bare "help" only: "help me fill Form I" is a request for that task, not for a list of features.
    /^\W*(?:please\s+)?(?:(?:can|could)\s+you\s+)?help(?:\s+me)?(?:\s+please)?\W*$/i.test(q) || (understood.intent === "smalltalk" && /\b(?:features|who\s+are|what\s+can|what\s+do\s+you)\b/i.test(q));

  if (isGeneralCapabilityQuery) {
    const rawAnswer = await generateGeneralQueryAnswer({
      question: q,
      language: understood.language,
      historyText,
    });
    const trustReport = runTrustGate(rawAnswer, undefined, { isGeneralQuery: true, language: understood.language });

    return {
      conversation_id: conversationId,
      kind: "answer",
      language: understood.language,
      grounding: "none",
      text: trustReport.text,
      sources: [],
      cards: buildCards(),
      follow_ups: ["Which standard applies to motorcycle helmets?", "What are the gold hallmarking grades?", "Where is the nearest BIS testing lab?"],
    };
  }

  // ── A named clause, table, figure, annex or edition year: looked up, not ranked ──
  if (!["find_labs", "find_ahc", "form_i"].includes(understood.intent)) {
    let tStep = Date.now();
    const referred = await answerByReference({
      conversationId,
      english: q,
      original: effectiveQuery,
      resolved: understood.standards,
      history: options.history ?? [],
      topicShift: context.topicShiftDetected,
      language: understood.language,
      historyText,
      userProvidedText,
      spoken: options.voice,
      onSearch: () => emit("search", "active"),
      onWrite: () => {
        emit("search", "done", Date.now() - tStep);
        tStep = Date.now();
        emit("write", "active");
      },
    });
    if (referred) {
      if ("unknownStandard" in referred) {
        return { ...(await refusalNotInSources(conversationId, understood.language, `"${referred.unknownStandard}" is not one of the standards we hold.`, q)), cards: buildCards() };
      }
      if (referred.kind === "answer") emit("write", "done", Date.now() - tStep);
      return { ...referred, cards: buildCards() };
    }
  }

  // ── Canonical Verified FAQ Match (Speedgate Layer) ───────────────────────
  // Tool intents (directories, mark checks, Form I) must reach their tool: a FAQ on "hallmarking" would
  // otherwise swallow "show hallmarking centres in Jaipur".
  const TOOL_INTENTS = ["smalltalk", "gibberish", "out_of_scope", "form_i", "find_ahc", "find_labs", "hallmark", "mark_check"];
  if (!TOOL_INTENTS.includes(understood.intent)) {
    const canonicalFaqMatch = matchCanonicalFaq(q, understood.language, conversationId);
    if (canonicalFaqMatch) {
      // FAQ answers are hand-verified English text; for other languages translate it (numbers are guarded in translateTo).
      const faqText = isEnglish(understood.language)
        ? canonicalFaqMatch.text
        : await translateTo(canonicalFaqMatch.text, understood.language);
      return {
        ...canonicalFaqMatch,
        text: faqText,
        cards: { ...buildCards(), ...(canonicalFaqMatch.cards || {}) },
      };
    }
  }

  // ── Branch: identifier (exact IS/CM-L/HUID pattern) ──────────────────────
  if (understood.intent === "identifier") {
    const stdId = understood.standards[0];
    const resp = stdId ? await answerForStandard(conversationId, q, stdId, understood.language, historyText, userProvidedText) : null;
    if (resp) return { ...resp, cards: buildCards() };
    return await refusalNotInSources(conversationId, understood.language, `"${stdId}" is not one of the standards we hold.`, q);
  }

  // ── Branch: smalltalk / gibberish / out_of_scope ─────────────────────────
  if (understood.intent === "smalltalk" || understood.intent === "gibberish" || understood.intent === "out_of_scope") {
    let replyText = understood.fastReply || "";

    if (understood.intent === "smalltalk") {
      if (!replyText || replyText.trim().length < 15) {
        const rawAnswer = await generateGeneralQueryAnswer({
          question: q,
          language: understood.language,
          historyText,
        });
        const trustReport = runTrustGate(rawAnswer, undefined, { isGeneralQuery: true, language: understood.language });
        replyText = trustReport.text;
      }
      return {
        conversation_id: conversationId,
        kind: "smalltalk",
        language: understood.language,
        grounding: "none",
        text: replyText,
        sources: [],
        cards: buildCards(),
        follow_ups: ["Which standard applies to motorcycle helmets?", "What are the gold hallmarking grades?", "Where is the nearest BIS testing lab?"],
      };
    }

    const refusalMsg =
      replyText ||
      (await tStatic(understood.intent === "gibberish" ? "gibberish" : "out_of_scope", understood.language));

    // A "product/certification question about something we don't hold" often gets classified
    // out_of_scope rather than reaching refusalNotInSources below, so the same guided-link
    // routing applies here too (never for gibberish, which has no real topic to route on).
    const guided = understood.intent === "out_of_scope" ? guidedRefusalStep(q) : null;
    const guidedStep = guided ? { text: await translateTo(guided.text, understood.language), url: guided.url } : null;

    return {
      conversation_id: conversationId,
      kind: "refusal",
      language: understood.language,
      grounding: "none",
      text: refusalMsg,
      sources: [],
      cards: buildCards(),
      refusal: {
        reason: understood.intent as "out_of_scope" | "gibberish",
        message: refusalMsg,
        next_steps: [
          { text: "Visit the official BIS Portal", url: "https://www.bis.gov.in/" },
          ...(guidedStep ? [guidedStep] : []),
        ],
      },
      follow_ups: [`Which standard applies to helmets?`, `What are the gold hallmarking grades?`],
    };
  }

  // ── Branch: needs clarification ──────────────────────────────────────────
  if (understood.intent === "clarify" && understood.clarify) {
    return {
      conversation_id: conversationId,
      kind: "clarify",
      language: understood.language,
      grounding: "none",
      text: understood.clarify.prompt,
      sources: [],
      clarify: { question: understood.clarify.prompt, options: understood.clarify.options },
      follow_ups: [],
    };
  }

  // ── Branch: find_labs (P5.1) ─────────────────────────────────────────────
  if (understood.intent === "find_labs") {
    let targetStd = understood.standards[0] || context.activeStandards[0];
    if (!targetStd) {
      const productText = `${understood.product || ""} ${q}`;
      if (/industrial|construction|safety\s*helmet/i.test(productText) && /helmet/i.test(productText)) targetStd = "IS 2925";
      else if (/helmet/i.test(productText)) targetStd = "IS 4151";
      else if (/toy/i.test(productText) && /electric|battery|remote|rechargeable/i.test(productText)) targetStd = "IS 15644";
      else if (/toy|khilon/i.test(productText)) targetStd = "IS 9873 (Part 1)";
      else if (/gold|jewel/i.test(productText)) targetStd = "IS 1417";
    }

    const labsResult = findLabs({
      standard: targetStd,
      city: understood.city,
      location: options.userLocation,
    });

    const labsCard: LabsCard = {
      standard_id: labsResult.standardId || targetStd || "General",
      labs: labsResult.labs,
      retrieved_note: labsResult.retrievedNote,
    };

    const labsPrefix = await translateTo(labsResult.textPrefix, understood.language);
    let answerText = labsPrefix;
    const standardsList = targetStd
      ? [{ id: targetStd, title: getStandardById(targetStd)?.title || targetStd, class: "applies", why: "Standard in scope for lab testing." }]
      : undefined;

    // The answer is the directory list itself. Clause text about the tests used to be appended here, but it
    // is not what "where can I test" asks, and it can come from a different edition than the lab's scope.
    if (labsResult.labs.length > 0) {
      const list = labsResult.labs
        .slice(0, 5)
        .map((l, i) => `${i + 1}. **${l.name}**${[l.city, l.state].filter(Boolean).length ? ` (${[l.city, l.state].filter(Boolean).join(", ")})` : ""}`)
        .join("\n");
      answerText = `${labsPrefix}\n\n${list}\n\n${await translateTo(labsResult.retrievedNote, understood.language)}`;
    }

    if (labsResult.labs.length === 0) {
      answerText = await translateTo(
        `No active BIS-recognised laboratories listing ${targetStd || "this product"} in scope were found${understood.city ? ` near ${understood.city}` : ""}.`,
        understood.language
      );
    }

    const allCards = {
      ...buildCards(),
      labs: labsCard,
    };

    return {
      conversation_id: conversationId,
      kind: "answer",
      language: understood.language,
      grounding: "none",
      text: answerText,
      standards: standardsList,
      sources: [],
      cards: allCards,
      follow_ups: targetStd ? [`What tests are required under ${targetStd}?`, `Where else can I test ${targetStd}?`] : [],
    };
  }

  // ── Branch: find_ahc (P5.2) ──────────────────────────────────────────────
  if (understood.intent === "find_ahc") {
    const ahcResult = findAhc({
      city: understood.city,
      location: options.userLocation,
    });

    const ahcCardData: AhcCard = {
      ahcs: ahcResult.ahcs,
    };

    let answerText = `${await translateTo(ahcResult.textPrefix, understood.language)}\n\n`;
    if (ahcResult.ahcs.length > 0) {
      answerText += ahcResult.ahcs
        .slice(0, 5)
        .map((a, i) => `${i + 1}. **${a.name}** — ${a.district || ""}, ${a.state || ""} (Status: ${a.status})`)
        .join("\n");
      answerText += `\n\n${await translateTo(ahcResult.retrievedNote, understood.language)}`;
    } else {
      answerText = await translateTo(
        `No Operative Assaying and Hallmarking Centres (AHCs) were found in the current directory${understood.city ? ` near ${understood.city}` : ""}.`,
        understood.language
      );
    }

    const allCards = {
      ...buildCards(),
      ahc: ahcCardData,
    };

    return {
      conversation_id: conversationId,
      kind: "answer",
      language: understood.language,
      grounding: "none",
      text: answerText,
      sources: [],
      cards: allCards,
      follow_ups: [`What are the hallmarking competence requirements under IS 15820?`, `How do I register my jewellery shop for hallmarking?`],
    };
  }

  // ── Branch: hallmark / mark_check (P5.3) ─────────────────────────────────
  if (understood.intent === "hallmark" || understood.intent === "mark_check") {
    const markResult = processHallmarkOrMark({
      query: q === effectiveQuery ? effectiveQuery : `${effectiveQuery} ${q}`,
      purityRaw: imageCard?.purity_mark,
      huidRaw: imageCard?.huid,
      cmlRaw: imageCard?.cml_number,
    });

    if (markResult) {
      if (markResult.hallmarkCard) hallmarkCard = markResult.hallmarkCard;
      if (markResult.markCard) markCard = markResult.markCard;

      const markText = await translateTo(markResult.text, understood.language);
      let answerText = markText;
      let sources: Source[] = [];
      let standardsList: BisvedaResponse["standards"] = undefined;

      // Only a purity mark has IS 1417 text behind it (grades + required markings). HUID and CM/L are not in
      // the documents we hold, so those answers stay with the format check and the BIS Care / Manak Online route.
      const purity = markResult.hallmarkCard?.purity_fineness;
      const stdObj = purity ? getStandardById("IS 1417") : undefined;
      if (stdObj) {
        // The marks in our edition date from its 2007 amendment, so they are quoted only when the user asks about marks.
        const asksAboutMarks = /\b(?:marks?|markings?|stamps?|logo|symbols?)\b/i.test(q);
        const enrichQuestion =
          `What does gold fineness ${purity} (${markResult.hallmarkCard?.purity_karat || ""}) mean under IS 1417?` +
          (asksAboutMarks ? " Which markings does IS 1417:1999 with Amendment No. 2 (December 2007) list for hallmarked gold jewellery? Name that edition." : "");
        try {
          // The clauses that answer a purity question are known: scope (the grades), the grades table, and the
          // 2007 amendment listing the marks a hallmarked article carries. Retrieval ranks the garbled table low.
          const all = getChunksByStandard(stdObj.id);
          const pick = [
            ...all.filter((c) => /\b4\s+GRADES\b/.test(c.text)),
            ...(asksAboutMarks ? all.filter((c) => /a\)\s*BIS Mark/.test(c.text)) : []),
            ...all.filter((c) => isScopeChunk(c.clause, c.clause_title)).slice(0, 1),
          ];
          const evidenceChunks = pick.map((c, i) => ({ ...c, similarity: undefined, rrfScore: 1000 - i })) as any[];
          {
            const pkg = buildEvidencePackage(
              {
                primaryStandard: { id: stdObj.id, title: stdObj.title },
                standards: [{ id: stdObj.id, title: stdObj.title, class: "applies", why: "Defines gold fineness grades and hallmark markings.", source_url: `/api/docs/${stdObj.doc_id}` }],
                grounding: "verified",
              },
              evidenceChunks
            );
            if (pkg.sources.length > 0) {
              const generated = await generateAnswer({
                question: enrichQuestion,
                pkg,
                language: understood.language,
                historyText,
                userProvidedText: markResult.text,
              });
              const trust = runTrustGate(generated.text, pkg);
              const markExtra = trust.allDropped ? "" : dropNotCoveredSentences(trust.text);
              if (markExtra) {
                answerText = `${markText}\n\n${markExtra}`;
                sources = pkg.sources;
                standardsList = pkg.standards;
              }
            }
          }
        } catch {}
      }

      return {
        conversation_id: conversationId,
        kind: "answer",
        language: understood.language,
        grounding: sources.length > 0 ? "verified" : "none",
        text: answerText,
        standards: standardsList,
        sources,
        cards: buildCards(),
        follow_ups: [`What are the gold purity grades under IS 1417?`, `How to verify HUID in the BIS Care app?`],
      };
    }
  }

  // "What is a hallmark?" carries no purity, HUID or licence number to check: it is a definition question, and
  // the hand-verified definition answers it the same way every time.
  if (understood.intent === "hallmark" && !imageCard) {
    const faq = matchCanonicalFaq(q, understood.language, conversationId);
    if (faq) {
      const faqText = isEnglish(understood.language) ? faq.text : await translateTo(faq.text, understood.language);
      return { ...faq, text: faqText, cards: { ...buildCards(), ...(faq.cards || {}) } };
    }
  }

  // ── Branch: form_i (P5.4) ────────────────────────────────────────────────
  if (understood.intent === "form_i") {
    // The dedicated extractor reads the user's own words (any language); the router's guesses only fill gaps.
    const extracted = await extractFormFields(effectiveQuery, options.formState);
    const combinedUpdates = {
      ...(understood.form_updates || {}),
      ...extracted,
    };
    const stepResult = stepFormI(options.formState, combinedUpdates, { finishNow: wantsFormIFinish(both) });
    formICard = stepResult.card;

    let sources: Source[] = [];
    let standardsList: BisvedaResponse["standards"] = undefined;
    try {
      const rawRetrieval = await retrieveMultiStore(q, [{ id: "Form I" } as any], ["form-i-jeweller"]);
      const fused = fuseRetrievalResults(rawRetrieval, 60);
      const adjudicated = adjudicateCandidates(fused, rawRetrieval);
      if (adjudicated.primaryStandard) {
        const pkg = buildEvidencePackage(adjudicated, fused.rankedChunks);
        if (pkg.sources.length > 0) {
          sources = pkg.sources;
          standardsList = pkg.standards;
        }
      }
    } catch {}

    return {
      conversation_id: conversationId,
      kind: stepResult.isComplete ? "answer" : "form_question",
      language: understood.language,
      grounding: sources.length > 0 ? "verified" : "none",
      // Line by line so the numbered checklist survives translation (a whole-text translation tends to summarize it).
      text: isEnglish(understood.language)
        ? stepResult.text
        : (await translateUiBatch(stepResult.text.split("\n"), understood.language)).join("\n"),
      standards: standardsList,
      sources,
      cards: buildCards(),
      follow_ups: stepResult.isComplete
        ? [`Show hallmarking centres near me`, `What are the gold fineness grades under IS 1417?`]
        : [`That's all, give me the draft`],
    };
  }

  // ── Branch: kb_question ──
  // A named product outside helmets, toys and gold/silver hallmarking has no document here. Retrieval would
  // still find loosely matching words (e.g. "stainless steel" in a toy test method), so refuse honestly.
  if (isOutOfDomainProduct(understood.product, q, understood.standards, context.activeStandards.length > 0, understood.usedFallback)) {
    return { ...(await refusalNotInSources(conversationId, understood.language, undefined, q)), cards: buildCards() };
  }

  // "Which standard applies to toys?" Retrieval favours IS 15644 because its introduction talks about toys for
  // children in general, but its own title limits it to electric toys. Answer from each toy standard's scope.
  const toyStandards = toyStandardsQuestion(`${effectiveQuery} ${q}`);
  if (toyStandards) {
    const resp = await answerFromScopes(conversationId, q, toyStandards, understood.language, historyText, userProvidedText, options);
    if (resp) return { ...resp, cards: buildCards() };
  }

  emit("search", "active");
  const tSearch = Date.now();
  const standardsFromUnderstand = understood.standards.filter((id) => getStandardById(id));
  const canonicalForRetrieval = standardsFromUnderstand.length > 0 ? standardsFromUnderstand.map((id) => ({ id } as any)) : normalized.canonicalStandards;

  // The LLM's rewritten question can score lower than the user's own words (or vice versa), so try each
  // English variant in turn and stop at the first that clears the relevance floor.
  const queryVariants = Array.from(
    new Set([understood.standalone_query, understood.english_query, effectiveQuery].map((s) => (s || "").trim()).filter(Boolean))
  );
  let retrievalQuery = queryVariants[0] || effectiveQuery;
  let rawRetrieval = await retrieveMultiStore(retrievalQuery, canonicalForRetrieval, context.activeStandards);
  let fused = fuseRetrievalResults(rawRetrieval, 60);
  let floorCheck = checkRelevanceFloor(fused, rawRetrieval);
  for (const variant of queryVariants.slice(1)) {
    if (floorCheck.passed) break;
    const rr = await retrieveMultiStore(variant, canonicalForRetrieval, context.activeStandards);
    const ff = fuseRetrievalResults(rr, 60);
    const fc = checkRelevanceFloor(ff, rr);
    if (fc.passed) {
      retrievalQuery = variant;
      rawRetrieval = rr;
      fused = ff;
      floorCheck = fc;
    }
  }
  emit("search", "done", Date.now() - tSearch);

  if (!floorCheck.passed) {
    return {
      ...(await refusalNotInSources(conversationId, understood.language, undefined, retrievalQuery)),
      cards: buildCards(),
    };
  }

  emit("check", "active");
  const tCheck = Date.now();
  const adjudicated = adjudicateCandidates(fused, rawRetrieval);
  emit("check", "done", Date.now() - tCheck);

  if (!adjudicated.primaryStandard) {
    return { ...(await refusalNotInSources(conversationId, understood.language, undefined, retrievalQuery)), cards: buildCards() };
  }

  const pkg = buildEvidencePackage(adjudicated, fused.rankedChunks);
  if (pkg.sources.length === 0) {
    return { ...(await refusalNotInSources(conversationId, understood.language, undefined, retrievalQuery)), cards: buildCards() };
  }

  emit("write", "active");
  const tWrite = Date.now();
  const askFor = (question: string) =>
    generateAnswer({
      question,
      pkg,
      language: understood.language,
      historyText,
      userProvidedText,
      spoken: options.voice,
      onCheckedText: partialSender(options.onPartialAnswer, pkg, understood.language, adjudicated.grounding),
    });
  let generated = await askFor(retrievalQuery);
  let trust = runTrustGate(generated.text, pkg);
  if (trust.allDropped) {
    // The evidence passed the relevance check, so a fully dropped answer usually means the model forgot its
    // [S#] labels. Ask once more before refusing; the second answer goes through the same gate.
    generated = await askFor(`${retrievalQuery}\n(End every sentence that states a fact with its [S#] label, and copy figures exactly as the evidence writes them.)`);
    trust = runTrustGate(generated.text, pkg);
  }
  emit("write", "done", Date.now() - tWrite);

  if (trust.allDropped) {
    return { ...(await refusalNotInSources(conversationId, understood.language, undefined, retrievalQuery)), cards: buildCards() };
  }

  return {
    conversation_id: conversationId,
    kind: "answer",
    language: understood.language,
    grounding: adjudicated.grounding,
    text: trust.text,
    // Without the writing model the answer is raw passages from scanned pages: fine to read, not to listen to.
    speech_text:
      options.voice && generated.usedFallback
        ? `${trust.text.split("\n")[0]}\n${await tStatic("exact_text_on_screen", understood.language)}`
        : undefined,
    standards: pkg.standards,
    sources: pkg.sources,
    cards: buildCards(),
    follow_ups: buildFollowUps(adjudicated.primaryStandard),
  };
}
