# The authorised signatory: searched across administered companies, one shared owner for the forms (board 3c2cbc4e)

Date: 16 December 2026. Status: built on branch `claude/signatory-search-3c2cbc4e` for review. Migration:
`9680_statutory_signatory_officer` (journal index 13080, allocated by the staging release coordinator). Not installed.
The approved plan on board item 3c2cbc4e (revision 1) is the requirement, with the release coordinator's build notes of
16 December 2026. This record grants no deployment authority.

## Context

Every statutory card of People > Organization > Statutory > Edit (EPF, SOCSO, EIS, LHDN, HRD Corp, Zakat, PTPTN,
Tabung Haji) carries an Authorised Signatory box (`company_statutory_authority.signatory_person_id`). Before this
change:

- The box matched client-side over `listSignatoryCandidates`: every active employment of the tenant, loaded on every
  page load, then filtered to the edited company; at most 8 matches showing only "Employee ID · Name".
- A NEWLY chosen signatory had to hold an active employment in the SAME company, so a group director employed by a
  sister company could not be chosen.
- A saved signatory missing from that list (a leaver, or someone employed elsewhere) rendered as "Former employee
  (kept on record)" with no name. Staging held three such rows whose person is an active employee of a sister company.
- Six form readers (Borang A, CP39, Borang 8B, the SIP registration header, CP22A, CP21) and `app.ea_signatory` (EA,
  PCB2(II)) each looked the signatory up on their own, reading the position only from a job in the SAME company and,
  for the TypeScript readers, under the caller's row security: a cross-company signatory printed a blank Jawatan, and
  for an administrator of the filing company only, a blank name.

## Decisions

1. **The search is a bounded server read, not a page-load list** (`core/read.ts` `searchSignatoryCandidates`, action
   `searchStatutorySignatoriesAction`). It is the Employee Profile directory's own read narrowed: name / Employee ID
   ILIKE (LIKE wildcards escaped) with the 7320/7530 trigram narrowing in front for a company-scoped administrator,
   the current assignment's department and position, the derived Employee Status. Only `terminated_on IS NULL`
   employments, in every company the caller administers payroll for, whatever their department, branch or position.
   The edited company's people first, then an exact Employee ID, an ID prefix, a name prefix, the rest; one row per
   person; at most 10 (`SIGNATORY_SEARCH_LIMIT`). One transaction of at most three statements per debounced pause
   (250 ms), recorded in `test/read-cost-ratchets/read-budget-registry.json`. Nothing for a company the caller does
   not administer. `listSignatoryCandidates` (the tenant-wide page-load list) is removed; neither page loader reads a
   candidate list.

2. **"Companies you manage" is `app.payroll_admin_company_ids()`** (8210), read once per statement. It is the set
   `company_statutory_authority`'s own write rule asks (0276, `can_admin_payroll_for`), so the search offers exactly
   the people the save accepts. It includes a company's payroll partner grant, which the row's own rule already
   admits. The plan's build note named `app.is_admin_for`; that per-row access function may not gain new application
   call sites (access-primitive ratchet, ADR 2026-12-14), and the payroll set is the rule the row is written under.

3. **Save rules** (`upsertCompanyStatutoryAuthority`, checked on every save by any route):
   - a NEWLY chosen signatory must hold an active employment in any company the caller administers payroll for,
     read under the caller's row security; otherwise "Choose a signatory who is an active employee of a company you
     manage";
   - an UNCHANGED signatory who no longer holds an active employment is kept only with `keepInactiveSignatory` (the
     card's "Keep this signatory for now" tick, required in the browser and re-checked on the server); the event then
     records `keptInactiveSignatory: true`. The person is never replaced or cleared without the administrator choosing;
   - clearing the box or choosing someone else needs no tick.

4. **One owner of "who signs and what they print"** (migration 9680, `core/statutory-signatory.ts`):
   - `app.statutory_signatory_officer(company, person)` (owner only): name, IC, e-mail and position, the current
     assignment in that company first (0499's rule) and otherwise the person's current active assignment anywhere in
     the tenant, both as of today in Malaysia; plus the employment that describes them and whether they are active.
   - `app.statutory_signatory_officers(company)` (granted to `ai_hr_app`): one row per body with a saved signatory,
     only when the caller administers the company's payroll. The forms already print the name, IC and position to that
     administrator; the projection adds nothing about anyone who is not a saved signatory.
   - `app.ea_signatory` keeps its signature, authorization and paying-company rule; only its officer comes from the
     owner (predecessor body pinned by md5, ACL asserted unchanged).
   - Borang A, CP39, Borang 8B, the SIP registration header, CP22A and CP21 read `statutorySignatoryOfficerTx`; the EA
     and PCB2(II) read through `app.ea_signatory`. They cannot disagree about the person or the position.

5. **The screens show the saved person, never an anonymous placeholder** (`listSavedSignatories`): name, Employee ID,
   position, company, active. The IC and e-mail stay off the browser payload. A saved signatory who has left shows an
   amber "Review signatory" chip, a warning naming them, and the required keep tick; the company's Statutory tab shows
   "Signatory inactive – review" beside the body. A person with no employment at all still shows by name.

## Consequences and limits

- A serving-notice employee with a future `terminated_on` counts as not active, as "active" did before (the save rule
  is unchanged in that respect).
- The form position is now the as-of-today current assignment (same company first). The earlier Borang A / CP39
  readers took the signatory's position from the information-correction period relation of the same company; for a
  same-company signatory with one current job the answer is the same.
- Search matches plain ILIKE text; it does not fold spaces or punctuation inside Employee IDs.
- Whether a person employed by a sister company may sign for this company is a legal and company-secretarial question.
  The system allows it and cannot decide it.
