/**
 * BISVEDA: reading the items of an amendment slip (T19).
 *
 * A slip is a list of changes, each headed like "(Page 2, clause 5.1) - Substitute ...". The brackets may be
 * square and may hold others: "[Page 2, clause 6.2(d) (see also Amendment No. 2)] - Delete." What a change
 * touches is read from its heading only, never from the replacement text. The one exception is the number of a
 * new clause, which is only printed at the start of the inserted text. A number that does not read cleanly is
 * reported as unclear and never repaired.
 */

export type AmendmentAction = "substitute" | "insert" | "delete" | "add";

export interface AmendmentItem {
  /** Index of the heading's first line, and its page. */
  line: number;
  page: number;
  heading: string;
  action: AmendmentAction | null;
  /** Clause, table, figure and annex labels that exist already and are changed. */
  changed: string[];
  /** Labels this item newly inserts. */
  added: string[];
  /** The parts named inside a changed clause, e.g. "6.2(d)". */
  parts: string[];
  unclear: boolean;
}

const HEADING_START_RE =
  /^\s*[([]\s*(pages?|first|second|third|back|cover|national|foreword|amendment\s*no|(?:sub-?)?clauses?|tables?|fig|annex)/i;
// Tolerant of a misread letter or two ("Subatitute", "Insen"): the word gives the kind of change, never a number.
const VERB_RE = /^\s*[-–—―~:.]*\s*(su[a-z]{1,3}t[a-z]{0,2}tute|ins[a-z]{2,3}|delete|omit|add)/i;
const ACTIONS: Record<string, AmendmentAction> = { sub: "substitute", ins: "insert", del: "delete", omi: "delete", add: "add" };

const CLAUSE = String.raw`(?:[A-H]-)?\d{1,2}(?:\.\d{1,2}){0,4}`;
const TARGETS: { word: RegExp; label: string; name: (n: string) => string }[] = [
  { word: /(?:sub-?\s*)?cl[a-z]{2}ses?/gi, label: CLAUSE, name: (n) => n.toUpperCase() },
  { word: /\btables?/gi, label: String.raw`\d{1,2}[A-Z]?`, name: (n) => `Table ${n}` },
  { word: /\bfig(?:ures?|s)?\b\.?/gi, label: String.raw`\d{1,2}[A-Z]?`, name: (n) => `Figure ${n}` },
  { word: /\bannex/gi, label: String.raw`[A-H]\b`, name: (n) => `ANNEX ${n.toUpperCase()}` },
];

const add = (list: string[], value: string) => {
  if (!list.includes(value)) list.push(value);
};

/** Reads the labels named in a heading. `unclear` is set when one cannot be read with certainty. */
function readTargets(heading: string) {
  const changed: string[] = [];
  const parts: string[] = [];
  let unclear = false;
  // "see also Amendment No. 1" names no target; OCR may put spaces inside a number ("6 . 1").
  const text = heading
    .replace(/[([]\s*see\b[^()[\]]*[)\]]/gi, " ")
    .replace(/(\d)\s*\.\s*(?=\d)/g, "$1.")
    .replace(/\s+/g, " ");
  let rest = text;
  for (const { word, label, name } of TARGETS) {
    for (const m of text.matchAll(word)) {
      let at = m.index! + m[0].length;
      for (;;) {
        const hit = text.slice(at).match(new RegExp(`^\\s*(${label})(?=$|[\\s,;:&()\\[\\]])`, "i"));
        if (!hit) {
          unclear = true;
          break;
        }
        const target = name(hit[1]);
        add(changed, target);
        rest = rest.replace(hit[1], " ");
        at += hit[0].length;
        const part = text.slice(at).match(/^\s?\([a-z]{1,4}\)(?:\s*(?:to|and|,)\s*\([a-z]{1,4}\))*/i);
        if (part) {
          add(parts, `${target}${part[0].trim()}`);
          at += part[0].length;
        }
        const next = text.slice(at).match(/^\s*(,|and\b|&|to\b)\s*(?=(?:[A-H]-)?\d)/i);
        if (!next) break;
        // The clauses inside a range are not printed, and "6,3" may be a misread "6.3".
        if (next[1].toLowerCase() === "to" || /^,\d+(?![.\d])/.test(text.slice(at))) unclear = true;
        at += next[0].length;
      }
    }
  }
  // A clause number that no target word led to ("cl4use 5.1").
  if (/\d\.\d/.test(rest)) unclear = true;
  return { changed, parts, unclear };
}

/** Labels of newly inserted text: the number it starts with, and any following numbers at the same level. */
function readNewLabels(body: string[]): string[] {
  const lines = body.map((l) => l.replace(/^[\s'‘"“]+/, "")).filter(Boolean);
  const named = lines[0]?.match(/^(table|fig(?:ure)?\.?|annex)\s*(\d{1,2}[A-Z]?|[A-H])\b/i);
  if (named) {
    const kind = named[1].toLowerCase();
    return [kind === "table" ? `Table ${named[2]}` : kind === "annex" ? `ANNEX ${named[2].toUpperCase()}` : `Figure ${named[2]}`];
  }
  const first = lines[0]?.match(new RegExp(`^(${CLAUSE})\\s+\\S`));
  if (!first) return [];
  const out = [first[1]];
  const parts = first[1].split(".");
  for (const line of lines.slice(1)) {
    const last = Number(parts[parts.length - 1].replace(/^[A-H]-/, ""));
    const sibling = [...parts.slice(0, -1), parts[parts.length - 1].replace(/\d+$/, String(last + 1))].join(".");
    if (line.startsWith(`${sibling} `) && /^\S+\s+[A-Z]/.test(line)) {
      out.push(sibling);
      parts[parts.length - 1] = sibling.split(".").pop()!;
    }
  }
  return out;
}

export function parseAmendmentItems(lines: { text: string; page: number }[]): AmendmentItem[] {
  const heads: (AmendmentItem & { tail: string; end: number })[] = [];
  for (let i = 0; i < lines.length; i++) {
    const start = lines[i].text.match(HEADING_START_RE);
    if (!start) continue;
    // A heading can run over several lines: join a few and find the matching bracket.
    let joined = "";
    const lineEnds: number[] = [];
    for (let j = i; j < Math.min(lines.length, i + 5); j++) {
      joined += `${lines[j].text.trim()} `;
      lineEnds.push(joined.length);
    }
    let depth = 0;
    let close = -1;
    for (let k = 0; k < Math.min(joined.length, 300) && close < 0; k++) {
      if (joined[k] === "(" || joined[k] === "[") depth++;
      else if ((joined[k] === ")" || joined[k] === "]") && --depth === 0) close = k;
    }
    const after = close < 0 ? "" : joined.slice(close + 1);
    const verb = after.match(VERB_RE);
    // "(Page ..." always heads a change; other openings count only when a verb follows.
    if (!verb && !/^pages?$/i.test(start[1])) continue;
    const heading = (close < 0 ? lines[i].text : joined.slice(joined.search(/[([]/) + 1, close)).replace(/\s+/g, " ").trim();
    const end = close < 0 ? i : i + lineEnds.findIndex((n) => n > close);
    const action = verb ? ACTIONS[verb[1].slice(0, 3).toLowerCase()] : null;
    const read = close < 0 ? { changed: [], parts: [], unclear: true } : readTargets(heading);
    heads.push({ line: i, page: lines[i].page, heading, action, added: [], ...read, tail: after, end });
    i = end;
  }

  return heads.map(({ tail, end, ...item }, n) => {
    // The instruction runs up to its colon; what follows is the new text.
    const colon = tail.indexOf(":");
    const instruction = colon < 0 ? tail : tail.slice(0, colon);
    if (item.action === "substitute" || item.action === "delete") return item;
    const annex = instruction.match(/following\s*(?:new\s*)?national\s*annex\s*([A-H])\b/i);
    if (annex) return { ...item, changed: [], parts: [], added: [`NATIONAL ANNEX ${annex[1].toUpperCase()}`] };
    if (!/\bnew\s*(?:sub-?\s*)?(?:clause|table|figure|fig\b|annex)/i.test(instruction)) return item;
    // The end of the heading's last line, then the lines up to the next heading.
    const following = lines.slice(end + 1, heads[n + 1]?.line ?? lines.length).map((l) => l.text);
    const added = readNewLabels(colon < 0 ? following : [tail.slice(colon + 1), ...following]);
    // The heading only says where the new text goes, so nothing there is changed.
    return { ...item, changed: [], parts: [], added, unclear: item.unclear || !added.length };
  });
}
