# P19 tickets: finish the half-built features

Owner decisions (2027-01-02): finish every partial feature end to end; remove nothing; core features first, then fixes; no new test files or invented use cases; the UI redesign is a later phase.

## Rules for every ticket
- **Who:** Opus 5.6 plans and reviews. One Sonnet 5.6 agent builds one ticket. Opus builds only if the owner says so.
- **Where:** tree `D:\PROJECTS\bixbeda-trees\<ticket>`, branch `feat/p19-<ticket>`, cut from `feat/p19-core`. After review it is merged into `feat/p19-core`. `main` changes only when the owner approves.
- **Data:** each tree has its own database copy, set by `DATABASE_URL` in its `.env`. Never touch the database `bisveda` or the folder `D:\PROJECTS\bixbeda`.
- **No paid calls.** Trees have no AI keys. Without keys chat answers with cited passages, which is enough to check evidence and links.
- `node_modules` is a junction to the main checkout: never delete it, never run `npm install`. A ticket that needs a package says so and stops.
- **Read first, always:** `CLAUDE.md` (hard rules, design tokens, banned words). Then only the files the ticket names.
- **Done means:** the acceptance list was checked in the running app, `npm run typecheck` and `npm run build` pass, and the work is committed as `P19.<n>: ...`. Report anything not checked.
- Backend and frontend are separate tickets. A backend ticket is a full slice from request to stored result, checked over HTTP. Frontend tickets follow the current style of the screen they change, using the tokens in `CLAUDE.md`.

## Order
| # | Ticket | Type | Blocked by | Status |
|---|---|---|---|---|
| **Core features** | | | | |
| T01 | Staff accounts, roles and named actions | Backend | none | done, checked in the app |
| T02 | Document register and source PDFs from the database | Backend | T01 | done, checked in the app |
| T03 | Sign-in, roles and activity screens | Frontend | T01 | done, checked in the app |
| T04 | Upload, review and edition history screens | Frontend | T02, T03, T19, T20 | done, checked in the app |
| T19 | Read scanned text and amendment slips correctly (before T04 and T05) | Backend | T02 | done, checked in the app |
| T20 | Correct misread text before publishing (before T04 and T05) | Backend | T19 | done, checked in the app |
| T05 | Clause lookup, clause links and amendment-aware answers | Backend | T02, T19, T20 | done, checked in the app without AI keys |
| T06 | Text positions for citations | Backend | T02 | paused, started on `feat/p19-t06` |
| T07 | Highlighted source viewer | Frontend | T06 | ready |
| T08 | Read PDF and Word attachments in chat | Backend | none | ready |
| T09 | Saved feedback and translation of existing answers | Backend | T01 | ready |
| T10 | Chat controls: translate, feedback, rename, delete | Frontend | T09 | ready |
| T11 | Ready-made answers checked against our documents | Backend | T05 | ready |
| T12 | Phone assistant that uses the checked answers | Backend | T05, T17 | live call needs a provider account |
| **Fixes** | | | | |
| T13 | Evidence ranking and choice of standard | Backend | T05 | ready |
| T14 | Refusing unrelated questions | Backend | T13 | ready |
| T15 | Hallmarking centre validity and directory updates | Backend | T01 | ready |
| T16 | Limited mode | Backend, then a small frontend ticket T16b | none | ready |
| T17 | Usage limits on public APIs | Backend | none | ready |
| T18 | Vulnerable packages | Backend | every open tree merged | ready |

Waiting on official documents, not code: certification steps, mandatory-product (QCO) answers, and the current IS 1417 edition.

---

## T01 Staff accounts, roles and named actions (backend)
**Problem.** `src/middleware.ts` accepts the fixed cookie value `authenticated`; the login route falls back to a password that is public. The `users` table (`db/migrations/0001_init.sql`), `uploaded_by`, `approved_by` and `audit_log.user_id` are never filled.
**Read.** ARCHITECTURE.md §11; `src/middleware.ts`; `src/app/api/admin/login/route.ts`; `src/app/api/admin/ingest/route.ts` and `[versionId]/route.ts`; `src/app/admin/login/page.tsx`; `src/lib/db/client.ts`; `scripts/db/migrate.ts`.
**Build.**
- `src/lib/auth/session.ts` (Web Crypto, works in middleware): signed, expiring session holding user id, username and role, using `SESSION_SECRET` (at least 32 bytes). Missing or short secret: nobody gets in, with a clear server log. Compare signatures in constant time.
- `src/lib/auth/password.ts` (Node scrypt, random salt, constant-time check).
- `npm run user:create -- --username x --role staff|officer|admin`: asks for the password without showing it, or reads one line from stdin when piped. Never takes a password as an argument and never prints it. At least 10 characters. Running it for an existing user changes the password or role.
- Login with `{username, password}`; same error for unknown user and wrong password, and equal work for both. Lock out repeated failures per username and per address for a few minutes. Cookie: HttpOnly, SameSite=Lax, Secure on HTTPS. `GET /api/admin/me` returns username and role. Logout clears the cookie.
- Middleware protects `/admin` and `/api/admin`. One server helper `requireRole(req, ...roles)` re-reads the user from the database in each admin route, so a deleted or demoted user loses access at once. Staff: read, upload, reprocess. Officer and admin: also publish and reject.
- State-changing admin requests must come from the same origin.
- Uploads fill `uploaded_by`, publishing fills `approved_by`, every `audit_log` row has `user_id`; uploading and signing in are also logged. An officer may not approve their own upload unless they are `admin`.
- `GET /api/admin/audit?limit&before`: newest first, with username, action, document, edition and time.
- Minimum login page change so nobody is locked out: a username field and no printed password. The full screen work is T03.
- Remove the old password from `docs/DEMO.md` and `README.md`; document `SESSION_SECRET` and `user:create` there and in `.env.example`.
**Acceptance.** Checked with curl on the running app:
1. Cookie `bisveda_admin_auth=authenticated` gives 401 on the API and a redirect on `/admin`; a changed or expired session too.
2. Staff can upload and reprocess, and get 403 on publish and reject. An officer can publish someone else's upload, and gets 403 on their own.
3. The audit list shows who uploaded and who published.
4. Without `SESSION_SECRET` login fails closed.
5. `bisveda2026` appears nowhere in the code or current guides.

## T02 Document register and source PDFs from the database (backend)
**Problem.** `/api/docs/[docId]` serves only the original folder, so a newly published document's citation opens nothing. Edition and amendment history is typed into `src/components/admin/DocumentsTab.tsx` (`DEFAULT_VERSION_HISTORIES`).
**Read.** `src/app/api/docs/[docId]/route.ts`; `src/lib/kb/store.ts` (doc ids, `~amd`); `src/lib/ingest/upload.ts`; the `[versionId]` route; `DEFAULT_VERSION_HISTORIES`; both migrations; `scripts/db/import-json.ts`.
**Build.**
- Serve the published PDF for any document or amendment id from storage, falling back to the original folder. Never build a path from user input; confirm the result is inside the allowed folder. Unpublished files only through an admin route. Support range requests so long scans open quickly.
- Superseded editions stay readable at a stable address.
- `GET /api/admin/documents` and `/api/admin/documents/[id]`: every edition and amendment with status, year, pages, dates, who uploaded and approved, and the clauses each amendment changes.
- Move the history now typed into the component (facts printed in the PDFs) into a migration or import step, unchanged. Amendments bound inside an original PDF are recorded as part of that edition, not as separate uploads.
- Edit title, edition label, year and product words of a version, role-checked and logged.
**Acceptance.** Upload, process and publish a PDF; its citation link opens it at the page. The old edition still opens. The register matches the database after a restart. A staged PDF is 404 to the public.

## T03 Sign-in, roles and activity screens (frontend)
**Read.** T01; `src/app/admin/page.tsx`; `src/app/admin/login/page.tsx`; the admin tabs' current style.
**Build.** Sign-in screen with clear messages for wrong details, lockout and expired session; name and role with sign-out in the header; an Activity tab from `/api/admin/audit`; actions a role can't use are hidden or explained.
**Acceptance.** In the browser as staff and as officer: sign in, see only allowed actions, see your own action in Activity, sign out. Works by keyboard.

## T04 Upload, review and edition history screens (frontend)
**Read.** T02; `src/components/admin/IngestionTab.tsx`; `src/components/admin/DocumentsTab.tsx`; `src/app/api/admin/ingest/route.ts` and `[versionId]/route.ts`.
**Build.** Upload an edition or an amendment (number, product words); real progress from the job instead of the fixed steps and the outdated "not built yet" line; worker status; retry. A review panel before approval: clause tree, text, metadata mismatches, processing log, PDF. Publish with product words and the older-edition confirmation; reject with a reason. Documents tab shows the register from T02; "Add revision" and "Add amendment" open the real upload, filled in.
**Also, seen while checking T03.** The tab says "Documents (9 PDFs)" whatever the number is; the button says "Publish" while Activity says "Approved" (use one word); dates show as raw timestamps; the table is cut off at 1024 px; the file drop zone can't be used by keyboard; load failures in the Documents, Graph and Directory tabs are silent. Use `adminFetch` and `useConsoleUser` from `src/components/admin/console-session.tsx`.
**Also, from T19 and T20.** Show the amendment warnings, unread lines and doubtful figures beside the page they are on. Whenever a page was read from a scan, ask the officer to compare its figures with the PDF, even without a warning (a figure in IS 4151 Amendment No. 2 reads "800mm" and raises none). Let the officer correct the changed clauses (T19) and the text (T20).
**From T20.** `GET` and `PATCH /api/admin/ingest/{id}/text` (shapes in the route header). Activity needs a name for `version.text_correct`. The list's `mismatch_count` does not follow corrections; the detail route's mismatches do.
**Acceptance.** In the browser: upload a PDF, watch real progress, review, publish, refresh, and still see it. The same for an amendment. A broken PDF shows its reason and can be retried.

## T19 Read scanned text and amendment slips correctly (backend)
**Problem.** Found while checking T02 with the real slip of Amendment No. 1 to IS 4151 (PDF page 4). The PDF has a garbled hidden text layer ("cl4u.se 5.1", "SA.4 and 5.4.5"), the parser trusts it and reports 0 low-quality pages, and the app finds none of the changed clauses 5.1, 6.3 and 6.6. The garbled text would also be quoted in answers. Separately, `AMENDMENT_ITEM_RE` accepts only "(Page N, ...)", not the square brackets and nested parentheses used in IS 1417 Amendments No. 2 and 3.
**Read.** `scripts/parse_pdf_json.py`; `scripts/parse_pdf.py`; `scripts/ingest/parse-original.ts`; `scripts/ingest/worker.ts`; `src/lib/ingest/structure.ts` (`buildAmendmentStructure`, `parseAmendmentTargets`); the PATCH handler in `src/app/api/admin/ingest/[versionId]/route.ts`.
**Build.** Detect a poor text layer and read that page from its image instead, keeping whichever reading is better and logging which was used. Recognise every item form used in the real slips. Lists of several clauses in one item all count. An officer can correct the list of changed clauses before publishing (role-checked, logged); a slip with no clause found carries a clear warning. Never guess a clause number from unclear text.
**Acceptance.** The real slips bound into IS 4151 (pages 4, 5), IS 1417 (6, 7 and 8, 9) and IS 9873 Part 3 (6 to 13, 14 and 15, 16), each uploaded as its own PDF, give the clauses printed on the page, and their stored text is readable. Pages with a good text layer are still read from it, with unchanged text. The nine published documents are not changed; report which of their pages have a poor text layer.

## T20 Correct misread text before publishing (backend)
**Problem.** Found while checking T19. The scan of Amendment No. 1 to IS 4151 is read as "S00, S20" for 500, 520 and "5.A.4" for 5.4.4. The officer is warned, but cannot correct it, and published text is quoted in answers.
**Read.** `src/app/api/admin/ingest/[versionId]/route.ts`; `scripts/ingest/worker.ts` (chunks, embedding, staging); `src/lib/ingest/structure.ts` (`finish`); `src/lib/documents/register.ts`; `db/migrations/*`.
**Build.** An API that lists the text of a processed version clause by clause with pages and the readings to check (`unread_lines`, `suspect_numbers`, pages read by OCR), and lets an officer or admin replace the text of a clause before it is published. The passages and their search data follow the corrected text. The original reading is kept, and who changed what is logged. Publishing waits until corrected text is searchable.
**Acceptance.** In the running app the three misread places in the IS 4151 slip are corrected, published, and found by search with the right figures. Staff are refused, published text can't be changed, and untouched clauses keep identical passages.

## T05 Clause lookup, clause links and amendment-aware answers (backend)
**Read.** ARCHITECTURE.md §7; `src/lib/pipeline/{normalize,retrieve,fuse,package,answer,trust,orchestrator}.ts`; `src/lib/kb/store.ts` (`amended_by`, edges); `src/lib/ingest/links.ts`.
**Build.** "IS 4151 clause 7.3", "Table 1 of IS 1417" and "Annex C" go straight to that text, and a missing clause is said to be missing. When evidence points to another clause or table of the same document, include it. If a cited clause was changed by a published amendment, include the amendment as evidence and say so; name the edition. Older editions are used only when asked for by year.
**From T20.** The stored IS 4151 has clause 5 but no 5.1 (misread as "~.1"), so Amendment No. 1 marks 6.3 and 6.6 only. When an amended clause is missing from the edition, its nearest stored parent must still bring the amendment in.
**Acceptance.** Those questions cite the right clause in the running app. With a published amendment, the answer cites it. `npm run eval:retrieval` is no worse than 56/84 and no passing case fails.

## T06 Text positions for citations (backend)
**Read.** `scripts/parse_pdf.py`; `scripts/parse_pdf_json.py`; `scripts/ingest/worker.ts`; `src/lib/ingest/structure.ts`; `src/lib/pipeline/package.ts`.
**Build.** Keep page size and line boxes when parsing (text and OCR pages), store the boxes of each chunk, fill them in for the nine existing documents without changing their text or embeddings, and return page and boxes with every source. When text was corrected by hand or can't be placed, return the page only and say so.
**Acceptance.** For each of the nine documents, sampled sources drawn on the page image cover the quoted text. Chunk text and search results are unchanged.

## T07 Highlighted source viewer (frontend)
**Read.** T06; `src/components/chat/v9/SourceDrawer.tsx`.
**From T05.** Sources carry `title`, `edition_year`, `amendment_no` and `amended_by`. The source chips and the drawer must show them: today an amendment's chip reads "IS 4151 • Cl. 6.3 (p.1)", the same as the clause it changes.
**Build.** Opening a citation shows the page with the quoted passage highlighted, zoom, next and previous page, and a link to the full PDF. If positions are missing, show the page and say the exact place isn't marked. If this needs a PDF viewer package, stop and ask the owner.
**Acceptance.** In the browser at desktop and phone width, for a text page and a scanned page; keyboard and Escape work.

## T08 Read PDF and Word attachments in chat (backend)
**Problem.** `.pdf`, `.doc` and `.docx` are offered but sent to the photo reader.
**Read.** `src/lib/attachments.ts`; the attachment part of `src/lib/pipeline/orchestrator.ts`; `src/lib/vision.ts`; `scripts/parse_pdf_json.py`.
**Build.** Read the text of an attached PDF (OCR when scanned) or Word file, with size, page and time limits, and pass it as `user_provided`, never as a cited source. Delete temporary files. Old `.doc`, locked or unreadable files get a clear message.
**Acceptance.** In the running app a text PDF, a scanned PDF and a `.docx` each lead to an answer about their content, with rules cited only from our documents.

## T09 Saved feedback and translation of existing answers (backend)
**Read.** `src/lib/i18n.ts`; `src/lib/pipeline/trust.ts`; `src/app/api/translate-ui/route.ts`; `src/app/admin`.
**Build.** Save helpful or not helpful with an optional reason, question, answer and cited sources; no name, phone or address; one vote per answer, changeable. Admin list with filters. An API that translates an existing answer, keeping `[S#]`, standard numbers and figures unchanged, and falls back to the original when the check fails.
**Acceptance.** A vote survives a restart and shows in the admin API. A translation that changes a figure is rejected.

## T10 Chat controls (frontend)
**Read.** T09; `AnswerCard.tsx`, `ChatSidebar.tsx`, `LanguagePicker.tsx` in `src/components/chat/v9`; `src/lib/conversations.ts`.
**Build.** Changing the language offers to translate answers already on screen, with a way back to the original; saved feedback with an optional reason; rename and delete chats, with confirmation for delete.
**Acceptance.** In the browser, including after a refresh and by keyboard.

## T11 Ready-made answers checked against our documents (backend)
**Read.** `src/lib/pipeline/speedgate.ts`; `scripts/faq-verify.ts`.
**Build.** For each of the 14 switched-off answers: rewrite it from our documents with real citations and switch it on, or leave it off and list the official document it needs. Recheck all of them when a document is published, and switch off any that no longer match.
**Acceptance.** Every live answer passes `faq-verify`, and its citations open. No mandatory-product claim without a source.

## T12 Phone assistant that uses the checked answers (backend)
**Problem.** `scripts/voice/bisveda_voice_server.py` answers from a written script, including rules we hold no source for, and calls itself the official BIS assistant.
**Read.** That file; `src/app/api/helpline/**`; `src/lib/voice/sarvam.ts`; `src/app/api/chat/route.ts` (`voice`).
**Build.** The phone assistant sends the caller's question to our chat pipeline and speaks only its checked answer, in the caller's language, and can be interrupted. It introduces itself as a prototype assistant. Calls only to a number confirmed by its owner, with limits, off by default; no phone numbers in logs.
**Acceptance.** A local audio stream gets the same answer as chat. The live call is checked once the owner has a provider account.

## T13 Evidence ranking and choice of standard (backend)
**Facts.** All 84 questions have the right passage in the top 50 and 82 in the top 20, but 56 reach the model: 19 lost to rank, 5 to the wrong standard, 4 to the 500-character cut.
**Read.** ARCHITECTURE.md §7; `retrieve.ts`, `fuse.ts`, `adjudicate.ts`, `package.ts`, `floor.ts`; `scripts/eval-retrieval.ts`.
**Build.** First measure a local reranker on this computer. Stop and report if it adds more than about 1.5 s. Then rerank, choose the standard from the reranked passages, and send whole clauses within a size budget.
**Acceptance.** At least 70/84 and no passing case fails.

## T14 Refusing unrelated questions (backend)
**Build.** Decide from the evidence score, not word lists. **Acceptance.** At least 7 of 8 unrelated questions refused with no valid one refused; a newly published standard is answered without code changes.

## T15 Hallmarking centre validity and directory updates (backend)
**Build.** Centres past their recorded validity date are no longer listed as operative; show the date the list was taken; an officer can start a directory update, which replaces the data only if the new copy is complete. **Acceptance.** None of the 221 expired centres is listed as operative; a failed update keeps the old data.

## T16 Limited mode (backend), T16b (frontend)
**Build.** Every reply says which parts ran in limited mode and why; provider and model are changed by settings only, including a local server. T16b shows it plainly. **Acceptance.** With no key and with an exhausted quota, the reply and the screen both say so.

## T17 Usage limits on public APIs (backend)
**Build.** Limits per visitor and per day for chat, speech, translation, photos and calls; size limits; stop work when the visitor leaves. **Acceptance.** Requests above the limit get a clear 429 with a retry time; normal use is unaffected.

## T18 Vulnerable packages (backend)
**Build.** Clear the critical and high `npm audit` findings (Next.js, sharp, postcss, source-map-js, zod). **Acceptance.** Build passes, and chat, voice, map and admin work in the app.
