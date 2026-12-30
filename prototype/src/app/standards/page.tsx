import { getAllStandards, getLabsForStandard, loadStore } from "@/lib/kb/store";
import { StandardsBrowser, type StandardListItem } from "./StandardsBrowser";

// Reads the published knowledge base, so a standard approved by an officer appears here too.
export const dynamic = "force-dynamic";

/**
 * Plain-English scope and real clause numbers for the standards whose scanned text is hard to read.
 * Every line is checked against the document we hold. A standard without an entry shows its own scope text.
 */
const PLAIN_TEXT: Record<string, { summary: string; clauses: string[] }> = {
  "IS 4151": {
    summary:
      "Material, construction, workmanship, finish, mass and performance of protective helmets for everyday use by motorcycle riders. Not meant for high-speed competitive events.",
    clauses: ["Clause 8: Mass", "Clause 9.1 and Annex C: Impact-absorption test", "Clause 9.2 and Annex D: Resistance to penetration"],
  },
  "IS 2925": {
    summary:
      "Material, construction, workmanship and performance of helmets that protect against falling objects in mining, tunnelling, quarrying, ship building, construction and similar work.",
    clauses: ["Clause 7: Mass", "Clause 8.2: Penetration resistance", "Clause 8.4: Electrical resistance"],
  },
  "IS 15644": {
    summary: "Safety of toys that have at least one function dependent on electricity, including constructional sets, functional toys and video toys.",
    clauses: [],
  },
  "IS 9873 (Part 1)": {
    summary: "Mechanical and physical safety of all toys designed or clearly intended for play by children under 14 years of age.",
    clauses: ["Clause 4.4: Small parts", "Clause 4.7: Points", "Clause 4.18: Projectile toys"],
  },
  "IS 9873 (Part 3)": {
    summary:
      "Maximum acceptable levels, sampling and extraction for the migration of antimony, arsenic, barium, cadmium, chromium, lead, mercury and selenium from toy materials.",
    clauses: ["Clause 4: Maximum acceptable levels", "Clause 7: Selection of test portions", "Clause 8: Preparation and extraction of test portions"],
  },
  "IS 1417": {
    summary: "Grades of gold used in jewellery and artefacts, based on their gold content, with guidelines for marking purity on tested articles.",
    clauses: ["Clause 4: Grades", "Clause 5: Requirements", "Clause 6: Marking"],
  },
  "IS 1418": {
    summary: "The cupellation (fire assay) method for finding the gold content of gold bullion, gold alloys and gold jewellery covered in IS 1417.",
    clauses: ["Clause 4: Principle", "Clause 5: Sampling", "Clause 10: Expression of results"],
  },
  "IS 15820": {
    summary: "General requirements for the competence of centres that assay and hallmark precious metal articles.",
    clauses: ["Clause 4: Management requirements", "Clause 5: Technical requirements", "Clause 5.7: Sampling"],
  },
};

/** Newest edition year that BIS-recognised labs list for this standard, when it is newer than the one we hold. */
function newerEditionInLabs(standardId: string, heldYear?: number): number | undefined {
  if (!heldYear) return undefined;
  const years = getLabsForStandard(standardId)
    .flatMap((lab) => lab.scope || [])
    .filter((s) => s.standard_id === standardId)
    .map((s) => Number(s.is_number_raw.match(/\((\d{4})(?:\.0)?\)\s*$/)?.[1]))
    .filter((y) => y > heldYear);
  return years.length > 0 ? Math.max(...years) : undefined;
}

export default async function StandardsPage() {
  await loadStore();
  const items: StandardListItem[] = getAllStandards().map((s) => {
    const plain = PLAIN_TEXT[s.id];
    return {
      id: s.id,
      title: s.title.replace(/\s*—\s*/g, ", "),
      year: s.year,
      domain: s.domain,
      docId: s.doc_id,
      summary: plain?.summary ?? s.scope_text.replace(/\s+/g, " ").trim().slice(0, 260),
      clauses: plain?.clauses ?? [],
      labEdition: newerEditionInLabs(s.id, s.year),
    };
  });
  return <StandardsBrowser standards={items} />;
}
