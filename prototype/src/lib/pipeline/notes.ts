/**
 * BISVEDA: the fixed lines under an answer from our documents (P19.5): which amendments changed the text
 * quoted, and which edition it is. Built from the sources' register facts, never from the model's words.
 */

import { tTemplate, type TemplateKey } from "../i18n";
import type { Source } from "./package";

const KEYS = { changed: "amd_changed", added: "amd_added", deleted: "amd_deleted" } satisfies Record<string, TemplateKey>;

const named = (what: string) =>
  what.split(", ").map((w) => (/^(?:[A-H]-)?\d/.test(w) ? `clause ${w}` : w.replace(/^ANNEX /, "Annex "))).join(", ");

/** Notes for the sources the answer cites, or for all of them when it cites none. */
export async function documentNotes(text: string, sources: Source[], language: string): Promise<{ amendments: string[]; editions: string | null }> {
  const cited = new Set([...text.matchAll(/\[S(\d+)\]/g)].map((m) => `S${m[1]}`));
  const used = cited.size ? sources.filter((s) => cited.has(s.label)) : sources;

  const groups = new Map<string, { standard: string; no: number; action: keyof typeof KEYS; what: Set<string>; labels: Set<string> }>();
  for (const source of used) {
    for (const a of source.amended_by ?? []) {
      if (!a.what) continue;
      const key = `${source.standard_id}|${a.amendment_no}|${a.action}`;
      const g = groups.get(key) ?? { standard: source.standard_id, no: a.amendment_no, action: a.action, what: new Set(), labels: new Set() };
      for (const w of a.what.split(", ")) g.what.add(w);
      g.labels.add(source.label);
      // The slip's own text is the evidence for the change, cited or not.
      for (const s of sources) if (s.standard_id === g.standard && s.amendment_no === g.no) g.labels.add(s.label);
      groups.set(key, g);
    }
  }
  const amendments = await Promise.all(
    [...groups.values()]
      .sort((a, b) => a.standard.localeCompare(b.standard) || a.no - b.no)
      .map(async (g) =>
        `${await tTemplate(KEYS[g.action], language, { no: g.no, standard: g.standard, what: named([...g.what].join(", ")) })} ${[...g.labels].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))).map((l) => `[${l}]`).join("")}`
      )
  );

  const editions = [...new Set(used.filter((s) => s.edition_year).map((s) => `${s.standard_id}:${s.edition_year}`))];
  return {
    amendments,
    editions: editions.length ? await tTemplate("editions", language, { list: editions.join("; ") }) : null,
  };
}
