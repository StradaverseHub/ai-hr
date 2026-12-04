# Reward Desk Data Centre, PIP / ER decisions before release, and Matrices (boards e19d105a, 112d05a0, 5cbc73b6)

Date: 30 November 2026. Status: built on branch `claude/rd42-datacentre` (stage 2 of the Reward Desk v42 rebuild, umbrella
efe64e48), migration 7970, not installed. The approved plans on the three items are the requirement; Reward Desk v42
(`datacentre()` Data sets and Data check, `cfgMatrices()`, `branchPop()`) is the source of words, order and calculations.

## Decisions

1. **One Data check for the whole cycle, one statement.** `app.reward_data_check` (SECURITY DEFINER, 7970) returns the
   cycles, the companies with headcounts and blocker counts, the tiles, the PIP / ER decision strip, one page of people
   (filters, search and paging in SQL) and up to 200 blockers, whatever the number of companies or people. It selects no
   salary, budget, award or recommendation value: basic pay is tested for presence only (asserted in
   `test/reward-data-centre.test.ts`). Viewers are the existing `rewardPrelaunchDataCheck` audience: Group Rewards with
   `data.check`, or the PBP seat, with `review.view`; for anyone but Group Rewards only validated standard-confidentiality
   people outside the EC direct reports, never the viewer's own record. A PBP is in a review's audience only once it is
   released (the 3701 withholding of preparing reviews is unchanged), so before release the Data check is Group Rewards'.

2. **Eligibility tags mirror the engine.** The increment and bonus reasons are the engine's (`packs/rewards/engine.ts`),
   written once more in SQL as stable codes so filters and paging stay in the database. `REWARD_INCREMENT_REASON_TEXT` /
   `REWARD_BONUS_REASON_TEXT` hold the engine's wording for each code and the DB test compares the SQL tag with
   `calculateRewards` row by row on the same entries. Any change to an engine reason must change both.

3. **Data blockers have one owner.** `app.reward_data_issues(units)` (internal, no application grant) lists, per person
   still in the review: missing grade, basic salary record (presence only), hire date, confirmation date (not while the
   employment's probation end date is on or after the snapshot), department, branch (org branch or assignment location)
   and cost centre; a grade, department, cost centre or branch that is not an active System Label available to the
   employee's company (job_grade, department / cost_center with `is_global` or `label_company_assignment`, the `branch`
   profile option); suspected duplicates (the same person twice in the cycle, or two people with the same normalised
   full name and date of birth, compared inside the function and never shown or merged); and an undecided PIP / ER case.
   Identity-document matching is not used: the IC and passport numbers belong to the localization pack
   (`employee_statutory_my`), outside Rewards. "Not validated" (engine DATA-01) stays a preparation step, not a blocker.
   The Data check, the release gate (`app.reward_unit_data_blockers`) and readiness D07 all read this function.

4. **Certification.** `reward_data_certification` is append-only (RLS on, no policy, no application grant): Certify
   (`app.reward_data_certify`, whole-group Group Rewards, serialised on the cycle row) is refused while any blocker exists
   or when the page's digest is stale, and records who, when and the cycle's data digest (md5 over every live annual
   review entry's source and facts). A certification is current only while its digest equals the live digest, so any
   later change of data clears it without a writer; an applied cycle refresh also stamps it cleared. Each certification
   writes one `reward_config_change` row (area preparation, item the cycle). Readiness D07 now reads the Data check owner
   (blockers, then certification) in the same statement as the readiness page (`readiness.ts` readTx); without it the old
   DATA-01/02/ELIG-02 count remains the fallback. There is no separate `data.certify` capability: the role default
   functions are being changed by another session (item 9f987772), so Certify uses the whole-group Group Rewards
   configuration predicate (`app.reward_cycle_readiness_allowed`), the same as Cycle readiness.

5. **Release gate.** Release to the Company CEO (`changeRewardPreparation` kind release) keeps the 7630 cycle-open gate
   and adds: refused while `app.reward_unit_data_blockers(unit)` is above zero. The preparation `data` step also requires
   every PIP / ER case decided (`rewardCaseUndecided`).

6. **Cycle refresh as one background job.** "Refresh from Employee Core" runs the existing per-review refresh plan for
   every live annual review not yet open to its Company CEO, through the bulk-job kernel (kind `reward_cycle_refresh`,
   default lane, one review per step): `preview` records each review's digest and names by category (no pay figure);
   `apply` applies exactly the reviews and digests of the creator's completed preview, each refusing on its own step if
   its sources changed. A review already open is refreshed from its own review, as before. `previewRewardSourceRefreshTx`
   / `saveRewardSourceRefreshTx` are the transaction-scoped forms of the existing commands.

7. **PIP and ER decided before release (112d05a0).** The decision stays on `reward_entry.facts` (`erCase`, `pipCase`,
   `erDecision`, `pipDecision`, `caseReason`), the shape the engine already reads, with the new optional facts
   `caseDecidedBy`, `caseDecidedAt`, `caseAgreedWithUserId` and `caseAgreedWithName`. `recordRewardCaseDecision`:
   Group Rewards only (`cases.decide` and the whole-group predicate), reason of at least 10 characters, the PBP being one
   of the company's PBP seats or, before Organisation & route names one, a typed name; refused once the review is open to
   its Company CEO ("Reopen the company to change a decision"). Marking or unmarking an ER case uses the same command.
   The audit event `case-decided` carries the outcome, actor and PBP, never the reason; `recommendation-updated` no longer
   copies `caseReason` (ADR-0099). `saveRewardEntry` refuses case changes from anyone but Group Rewards, including a
   Company CEO with a stored `cases.decide` override (service guard). Not done here, by instruction: redefining
   `app.reward_role_default_level` for `cases.decide` (another session owns it), the Team Review person-card display
   (Team Review lane), the Rules ELIG-02 sentence (an existing message key; the integrator should add the new wording),
   and the engine's ELIG-02 message text (the desk's flag-text map keys on it).

8. **Matrices.** Bonus months (grade × performance) and branch factors (segment × branch rating) stay library versions
   (`reward_library_version`, ADR 0137): a save makes a new active version of the year's group-default standard bonus
   library or of its branch-factor library (created on first save), reviews released with an earlier version keep it,
   and a reset saves the shipped default as a new version; a version used by a released review is high impact and asks
   for confirmation of its summary. The group merit matrix and the company / business-unit salary-structure overrides
   are revisions of `reward_matrix_version` (append-only, 7970). Library kinds were not added for them: a new
   `reward_library.kind` would ripple through every library reader and the plan-configuration binding, which another
   session is changing. Validation lives in the library service (`matrices-model.ts`, `setup-model.ts`): merit 0–100 %
   with two decimals; months UA = 0, rising to OU, two decimals, JG H to 22; factors 0–10, two decimals; ranges
   min < mid < max with midpoints rising. Every save and reset writes `reward_config_change`.

9. **Salary range resolution.** `resolveRewardSalaryRange` is the one rule (v42 `rgOf`): the company's range, else the
   business unit's, else the group's. The Data Centre editor and template use it. **Interim:** reviews take their ranges
   and merit matrix from their bound plan at creation (`app.reward_config_create_planned_unit`, owned by another
   session); feeding the resolved ranges and the Matrices merit matrix into new reviews is the integration step left for
   that owner (`resolvedRewardRanges` gives the engine's `policy.ranges` shape).

10. **Branch factors by flag, and a v42 parity fix.** The engine reads the bonus structure through
    `rewardBonusStructure(policy, companyStructure)`. The company's Bonus structure flag (Organisation & route,
    ae15b9d4) is not on this base, so callers pass nothing and the review's own structure (its bound library's type) is
    used, as today; no name matching exists. PPCH-01 and DATA-03/04 are unchanged. Parity with v42 (`calcUnit`, PPF0)
    changed one rule: a branch rated UA now prices with the segment's UA factor (v42 gives Non-sales 0.25 and Non-exec
    0.40) instead of zero, and an individual multiplier is no longer forced to zero at branch UA; the bonus library
    accepts a non-zero UA factor. The owner confirmed this v42 rule on 30 November 2026 in the Reward Desk session
    (asked whether a UA-rated branch keeps a zero factor or follows v42, answered "Follow v42").

11. **Pages and permissions.** `/admin/rewards/data-centre` (Data sets for whole-group Group Rewards; Data check for
    Group Rewards and released-review PBPs), `/admin/rewards/matrices` (Salary Structures / Bonus Matrices viewers; edits
    need the page's Full right and Group Rewards), `/admin/rewards/matrices/branch-ratings?unit=` (the review's audience
    reads; Group Rewards of a draft review edits; PBP editing needs a governance write path for PBPs and is left for
    the Organisation & route / Team Review lanes). Old routes redirect: `/admin/rewards/salary-structures` and
    `/admin/rewards/bonus-matrices` (plain links; the version, copy, compare and reconciliation views stay with any other
    parameter or `view=versions`), `/rewards/history-upload` (into Data sets; `?view=page` keeps the page) and
    `/rewards/[unitId]/data-check` (the cycle and company on the Data check).

## Read budgets

`test/reward-data-centre-read-budget.test.ts` measures every page and action on the 1,000-employment scale fixture; the
Data check for 60 companies costs the statements of one. Budgets only go down; raising one needs a note here.

## Amendment, 2 December 2026: versioned merit matrix and catch-up candidates (board e87723c4)

Owner-approved plan rev 1 (board e87723c4), migration `8130_reward_merit_matrix_versions`. Decision 8 (merit matrix as
plain revisions) and the merit half of the interim note in decision 9 are replaced as follows.

1. **One versioned merit matrix per reward year, group-wide.** `reward_matrix_version` rows of kind `merit` carry a
   `state`: `draft` (at most one per year: the working copy, edited in place under `lock_version`), `active` (exactly
   one per year at most, partial unique index) or `superseded`. Active and superseded data never change. "Save and make
   active" turns the draft (or a new version) active and supersedes the previous one; "Discard" deletes the draft,
   which no review ever binds. The 7970 revisions were mapped once: the latest of each year active, the rest
   superseded. Values are 0 or more (up to 100 %) to one decimal place (basis points in steps of 10, checked again in
   SQL by `app.reward_merit_matrix_valid`); a row that does not run Below Min ≥ In Range ≥ Above Max is a warning on the
   page, never a refusal. Copy from the previous year, the Excel template and Import from Excel only fill the page;
   nothing is stored until a save, and the Activity row records how the values were filled in
   (`activated-copied`, `drafted-imported`, …).
2. **Who maintains it.** `app.reward_merit_matrix_manage()`: the full set-up admins of 8050
   (`app.reward_full_config_admin()`: whole-group Group Rewards, CTRO, HR Admin, group administrator) or, as before,
   Group Rewards with the page's Full right. `app.reward_matrix_save` (7970) gets the same OR for salary overrides and
   routes a merit save through the new owner, so one active version per year holds for every caller. Company-scoped
   roles keep their earlier rights. Every save writes one `reward_config_change` row (area `bonus`, which the change-log
   CHECK already allows) with the cells before and after.
3. **Binding without restating review creation.** `reward_unit.merit_version_id` is set by a BEFORE INSERT trigger
   (`app.reward_unit_merit_bind`) to the year's active version for an annual review admitted from a plan; any supplied
   value is ignored and the application role cannot change it (`app.reward_unit_merit_guard`). The column lives on
   `reward_unit`, not on `reward_unit_setup` as the plan sketched: `reward_unit_setup` forces row security for its owner,
   so a definer could neither count the reviews that use a version nor move a binding regardless of the caller's seats;
   `reward_unit` does not force it. Activation moves every draft review of the year that is not yet released
   (`app.reward_preparation_released`) onto the new version; a released review keeps the version it started with, and
   the version history shows how many released reviews use each version ("locked"). Reviews created before 8130, or
   while the year had no active version, keep the matrix in their own policy and are never moved.
4. **Calculation.** `app.reward_unit_merit(unit)` (the audience of `app.reward_unit_limit_version`) returns the bound
   version and the catch-up mode. `annualRewardCalculationInputs` (the one owner of annual engine inputs: the
   per-review read, the set-based reader, Budget and the Advisor) prices merit from the bound version; review settings
   show it read-only ("From Matrices · 2026 version 2") and the policy save keeps the stored matrix. The overlay never
   touches the stored policy, so approval digests are unchanged. No new statement on the review pages: the facts ride on
   existing statements.
5. **Catch-up (amends the engine, `packs/rewards/engine.ts`, and the Team Review ADR).** STAR / SSTAR below the Limit
   Controls CR floor are flagged `CATCHUP-01` (severity `review`, non-blocking) and no catch-up amount is added; the
   Company CEO keys any catch-up as a special adjustment (POOL-05 as before). The top-up to the range minimum is
   unchanged. The engine reruns on every read, posted reviews included (`calculateUnitFrom` in
   `packs/rewards/service.ts`), so the earlier special-pool cohort catch-up (`catchUp: 'cohort'`) is kept for every
   review recorded in `reward_catch_up_legacy`: the annual reviews released when 8130 ran (past Draft, without a
   preparation step, or with Unit set-up released; read once with `reward_governance` row security lifted, the 8020
   pattern). Their amounts never move; every other review flags. A reader outside a review's audience also gets the
   earlier mode, so no figure can move for lack of facts.

Read budgets: the Matrices page is still one statement; the merit save drops two statements (the page-right check and the
before-read now happen inside the definer). `test/reward-data-centre-read-budget.test.ts` keeps its recorded budgets.
Tests: `test/reward-merit-matrix-engine.test.ts`, `test/reward-merit-matrix-model.test.ts`,
`test/reward-merit-matrix-db.test.ts`.

## Amendment, 5 December 2026: IR / ER cases applied automatically (boards 5932fc04 and 8144aa3b)

Owner-approved plans (board 5932fc04 rev 1, board 8144aa3b rev 1), migration `8310_reward_er_cases`. Decision 5 (release
gate) and decision 7 (PIP and ER decided before release) are amended as follows; everything else in them stands.

1. **IR and ER are one case type, "IR / ER case", with one owner.** `public.reward_er_case` holds every case: the
   employment, the reward year, the case reference, the date recorded, the three effects (no promotion, no year-end
   bonus, no salary increment; all three by default), Active or Closed (a reason and who closed it), an optional note
   and its source (`manual`, `upload`, `data_check` for the backfill). RLS is enabled without a policy and the
   application role has no table grant: every read and write goes through definer functions
   (`app.reward_er_case_list`, `_employees`, `_save`, `_close`, `_upload_check`, `_upload_apply`, `_upload_logged`).
2. **Who.** Whole-group Group Rewards, whole-group HR Admin (or a platform HR Admin without a company) and the new
   **Group ER contact** (`reward_group_role_grant` role `er_contact`, assigned at group scope on Access › Users), through
   `app.reward_er_case_allowed()`; a viewer who is viewing as another person is refused. The Group ER contact is never
   one of `app.reward_current_group_roles()`, so it reaches no review, pay figure or configuration; its only Role
   permissions row is `ercases.manage` (fixed Full for the three roles, `—` for everyone else). Its menu shows Data Centre
   (the IR / ER cases tab only) and Activity (the IR / ER case change log only).
3. **Applied automatically; nobody decides an IR / ER case.** The engine reads `reward_entry.case_effects`
   (`{promotion, bonus, increment}`), the database's projection of the person's cases for the review's year. With an
   active case: no merit, promotion or special adjustment and the salary is out of the salary-increase pool base (the
   increment effect); no bonus, no lump sum and the salary is out of the eligible bonus payroll (the bonus effect); no
   promotion options and any calibration nomination removed, flagged `IRER-01` "Nomination removed – IR / ER case" (the
   promotion effect). Every affected person carries `IRER-01` "Not eligible – IR / ER case": the only words the Company
   CEO and BU CEO see (never the reference, date or note). Review details show "Excluded from pool base: n people,
   amount (IR / ER)" per plan. Closing a case restores eligibility from that point; nothing approved reopens.
4. **Projection, not facts.** `case_effects` is its own nullable column, so the review digest, the approval digest and
   the preparation reset trigger (3701, owned by its purpose role and not replaced) are untouched. A BEFORE INSERT
   trigger stamps it for entries of open annual reviews (Draft to Executive Chairman); `app.reward_er_case_project`
   rewrites it in one set-based UPDATE whenever a case changes. Posted and approved reviews keep the value they had.
   NULL means "no case on the list": the earlier `erCase` / `erDecision` facts then read exactly as before, so history
   and reviews created before 8310 are unchanged.
5. **Notice in the same transaction.** When a case change touches a review whose form has opened (released, or in the
   route), the command appends `reward-unit.eligibility-changed` (payload: the count only) in the same transaction; the
   notification kind `rewards.eligibility-changed` goes to the review's current pool recipients and says only that
   eligibility changed for n people and the figures were recalculated.
6. **PIP stays a decision (amends decision 7).** Group Rewards decides each PIP with the PBP before the cycle opens; an
   undecided PIP still blocks the company form from opening (`rewardCaseUndecided`, the 7630 gate of decision 5). The
   Data check no longer offers "Mark as an ER case"; its ER decision remains only for an Employee Core ER mark with no
   case on the list (`case_effects` NULL), so such a review never stalls, and the Data check flags that mark as
   "ER mark (not on the case list)".
7. **Backfill.** Every `erCase` mark on an annual review became one case per employment and year (reference
   `DATA-CHECK-<year>`, source `data_check`): held out or undecided marks revoke promotion and increment, plus bonus
   unless the review's policy kept ER cases in the bonus run; a mark that "goes ahead" revokes the bonus only (active)
   or, where ER cases stayed in the bonus run, is recorded Closed. Counts are reported by NOTICE and one system
   change-log row per tenant (area `er_case`). The NOTICE also counts the reviews already in the approval route (past
   draft) whose figures the backfill recalculates, so the operator sees them at install; the backfill sends no notice.
8. **Audit and readiness.** Every add, edit, close and upload writes one Rewards change-log row (area `er_case`) that only
   the three roles see on Activity. Cycle readiness D04 is live: the year's active cases and those recorded after the
   PIP / IR / ER decision date. The Rules page (8144aa3b) states the rules the system applies: ELIG-02 IR / ER cases (rule,
   applied automatically), ELIG-06 PIP cases (hard), ELIG-07 Bonus eligibility (ELIG-05 stays the off-cycle Year-end
   review row), and the IR / ER sentences on the pool, bonus budget, lump sum and promotion rows.
9. **AI.** No case detail reaches an AI provider: the Advisor sends only its closed reason references (an active case is
   `ineligible`, as an ER mark already was); no new outbound field or purpose.
10. **"New".** The list marks a case **New** when it was added or changed in the last 7 days. The plan's "since your
   last visit" needs a per-user visit marker, which does not exist; a fixed 7-day window is used instead, and the
   summary says "in the last 7 days". A visit marker can replace it later without changing the case list.
11. **Upload through the bulk-job kernel.** The preview stays in the request (one set-based statement, at most 2,000
   rows). Save admits one `reward_er_case_upload` job (default lane, one per tenant at a time) with the file as its
   source and the preview token and reason as its input. The worker repeats the preview as the uploader and refuses if
   the token no longer matches; each step applies up to 50 accepted rows in its own short transaction
   (`app.reward_er_case_upload_apply`: the cases, their projection and the approver notices), rechecking the uploader's
   case-list authority; rows that changed since the preview are rejected again and counted. Finalize writes the
   upload's one change-log row, keyed by the job so it is written once. The tab shows the uploader's latest job and the
   bell says when it has finished.
12. **Wording (8144aa3b).** Every screen says "IR / ER case"; the date by which PIP and IR / ER cases are settled is the
   "PIP / IR / ER decision date". The earlier Employee Core mark keeps its own name, "ER mark", on the Data check.

Read budgets: the IR / ER cases tab is one statement (`app.reward_er_case_list`) plus the viewer's latest upload job; a
save or close is one statement after the writable check; the upload preview is one statement for up to 2,000 rows; the
upload's Save admits a job (the writes run in the worker's chunk transactions). Recorded in
`test/reward-data-centre-read-budget.test.ts`. The change-log read rule asks the case-list question for `er_case` rows once
per statement (ADR 0181 per-statement form; `test/reward-er-cases-8310-policy-timing.test.ts`). Tests: `test/reward-er-cases-db.test.ts`, `test/reward-er-cases-model.test.ts`.
