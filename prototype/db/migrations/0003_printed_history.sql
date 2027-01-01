-- P19.2: edition and amendment history that the original PDFs themselves print, or have bound into them.
-- These are facts about one file, so they are keyed by that file's SHA-256: they are not uploads, not
-- document_versions rows, and they never move to a later edition. No foreign key, so this also applies to a
-- fresh database before `npm run db:import`. The wording comes from DocumentsTab.tsx;
-- slip pages, the date of IS 4151 Amendment No. 2 and clause 1.2 of IS 1417 Amendment No. 2 were corrected against the PDFs.
CREATE TABLE printed_history (
  file_sha256 text NOT NULL,
  document_id text NOT NULL,
  ord         int  NOT NULL,
  entry_id    text NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('edition','amendment','earlier_standard')),
  source      text NOT NULL CHECK (source IN ('printed_in_pdf','bound_into_pdf')),
  facts       jsonb NOT NULL,
  PRIMARY KEY (file_sha256, entry_id)
);
INSERT INTO printed_history (file_sha256, document_id, ord, entry_id, kind, source, facts) VALUES
  ('f780b5c3af1aa385d160a684dd43e10f9ec13c5a33f3375cd551c10bf80d3aed', 'IS 4151', 0, 'v-4151-1993', 'edition', 'printed_in_pdf',
   '{"version":"Third Revision","year":1993,"status":"active","effective_date":"Published October 1993, reaffirmed 2008","gazette_notification":"Uploaded PDF: second reprint, January 2006, including Amendments No. 1 and 2","summary":"Edition held in the knowledge base and cited in answers: protective helmets for motorcycle riders."}'),
  ('f780b5c3af1aa385d160a684dd43e10f9ec13c5a33f3375cd551c10bf80d3aed', 'IS 4151', 1, 'amd-4151-1', 'amendment', 'bound_into_pdf',
   '{"amendment_number":1,"date":"September 1998","clause_affected":"Clauses 5.1, 6.3, 6.6","summary":"Helmet sizes matched to headform sizes 500 to 620 mm per IS 7692 : 1993; padding to cover the areas above plane AA; note added to 6.6.","gazette_ref":"Amendment slip in uploaded PDF, p. 4"}'),
  ('f780b5c3af1aa385d160a684dd43e10f9ec13c5a33f3375cd551c10bf80d3aed', 'IS 4151', 2, 'amd-4151-2', 'amendment', 'bound_into_pdf',
   '{"amendment_number":2,"date":"January 1999","clause_affected":"Fig. 7 (page 14)","summary":"Figure 7 substituted.","gazette_ref":"Amendment slip in uploaded PDF, p. 5"}'),
  ('7c48611152f57243d4270a460d6371b98e1661d75292c461ce59e77027602225', 'IS 2925', 0, 'v-2925-1984', 'edition', 'printed_in_pdf',
   '{"version":"Second Revision","year":1984,"status":"active","effective_date":"1984 edition","summary":"Edition held in the knowledge base and cited in answers: industrial safety helmets."}'),
  ('3f36e8f366d92013760abb72e5051d409075db04a4cc48a412226077ef0d03c1', 'IS 1417', 0, 'v-1417-1999', 'edition', 'printed_in_pdf',
   '{"version":"Third Revision","year":1999,"status":"active","effective_date":"Published December 1999, reaffirmed","gazette_notification":"Uploaded PDF, with Amendments No. 1, 2 and 3 bound in","summary":"Edition held in the knowledge base and cited in answers: gold fineness grades and hallmark marking."}'),
  ('3f36e8f366d92013760abb72e5051d409075db04a4cc48a412226077ef0d03c1', 'IS 1417', 1, 'v-8844', 'earlier_standard', 'printed_in_pdf',
   '{"version":"IS 8844 (withdrawn)","year":null,"status":"withdrawn","effective_date":"Superseded by IS 1417 : 1999","summary":"The IS 1417 : 1999 cover states it supersedes IS 8844, which stands withdrawn."}'),
  ('3f36e8f366d92013760abb72e5051d409075db04a4cc48a412226077ef0d03c1', 'IS 1417', 2, 'amd-1417-1', 'amendment', 'bound_into_pdf',
   '{"amendment_number":1,"date":"December 2004","clause_affected":"Clause 4.1 (notes)","summary":"Gold alloys for jewellery/artefacts and gold solders to be free from iridium and ruthenium.","gazette_ref":"Amendment slip in uploaded PDF, p. 6"}'),
  ('3f36e8f366d92013760abb72e5051d409075db04a4cc48a412226077ef0d03c1', 'IS 1417', 3, 'amd-1417-2', 'amendment', 'bound_into_pdf',
   '{"amendment_number":2,"date":"December 2007","clause_affected":"Clauses 1.2, 4.1, 5.2, 6.1, 6.2","summary":"Grade 708 (17 carat) added; hallmarked articles to carry BIS mark, purity grade/fineness, assay centre mark, year letter and jeweller''s mark; clause 6.1.4 added; 6.2 substituted.","gazette_ref":"Amendment slip in uploaded PDF, pp. 7 and 8"}'),
  ('3f36e8f366d92013760abb72e5051d409075db04a4cc48a412226077ef0d03c1', 'IS 1417', 4, 'amd-1417-3', 'amendment', 'bound_into_pdf',
   '{"amendment_number":3,"date":"June 2010","clause_affected":"Clauses 6.1.4, 6.2(d)","summary":"Clause 6.1.4 and item 6.2(d) deleted.","gazette_ref":"Amendment slip in uploaded PDF, p. 9"}'),
  ('d851558dd3b41399b06b10cf9946d10fdb545fd74fbdce300ae3e200b5cdc4be', 'IS 1418', 0, 'v-1418-2009', 'edition', 'printed_in_pdf',
   '{"version":"Current edition in knowledge base","year":2009,"status":"active","effective_date":"2009 edition","summary":"Edition held in the knowledge base and cited in answers: cupellation (fire assay) method for gold."}'),
  ('b378175a47192c5bb14ff0f67607e5247bb668b9206cc396aa36585e17f367fe', 'IS 15820', 0, 'v-15820-2009', 'edition', 'printed_in_pdf',
   '{"version":"Current edition in knowledge base","year":2009,"status":"active","effective_date":"2009 edition","summary":"Edition held in the knowledge base and cited in answers: competence of assaying and hallmarking centres."}'),
  ('da83a7c5475367d03cd7ca5f4ed23ea53bf3a32b785ebfc46fd2275c70a4c401', 'IS 9873 (Part 3)', 0, 'v-9873-3-1999', 'edition', 'printed_in_pdf',
   '{"version":"First Revision","year":1999,"status":"active","effective_date":"1999 edition (adopted from ISO 8124-3 : 1997)","gazette_notification":"Uploaded PDF, with Amendments No. 1, 2 and 3 bound in","summary":"Edition held in the knowledge base and cited in answers: migration of certain elements (and phthalates, per Amendment No. 3)."}'),
  ('da83a7c5475367d03cd7ca5f4ed23ea53bf3a32b785ebfc46fd2275c70a4c401', 'IS 9873 (Part 3)', 1, 'amd-9873-3-1', 'amendment', 'bound_into_pdf',
   '{"amendment_number":1,"date":"August 2009","clause_affected":"See amendment slip","summary":"Later deleted by Amendment No. 2.","gazette_ref":"Amendment slip in uploaded PDF, p. 16"}'),
  ('da83a7c5475367d03cd7ca5f4ed23ea53bf3a32b785ebfc46fd2275c70a4c401', 'IS 9873 (Part 3)', 2, 'amd-9873-3-2', 'amendment', 'bound_into_pdf',
   '{"amendment_number":2,"date":"October 2010","clause_affected":"National Foreword; new National Annex A","summary":"Amendment No. 1 deleted; National Annex A added with BIS certification marking and the details to be marked on each toy and its packing.","gazette_ref":"Amendment slip in uploaded PDF, pp. 14 and 15"}'),
  ('da83a7c5475367d03cd7ca5f4ed23ea53bf3a32b785ebfc46fd2275c70a4c401', 'IS 9873 (Part 3)', 3, 'amd-9873-3-3', 'amendment', 'bound_into_pdf',
   '{"amendment_number":3,"date":"July 2011","clause_affected":"Designation, title, National Foreword","summary":"Title changed to ''Migration of certain elements and phthalates''; designation simplified to IS 9873 (Part 3) : 1999.","gazette_ref":"Amendment slip in uploaded PDF, pp. 6 to 13"}')
ON CONFLICT DO NOTHING;
