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

## Amendment, 5 December 2026: the nightly employee-data sync, the 31 December data and one status line (boards 182c7136, 88e26a6f)

Owner decision, 4 December 2026 ("Approve both"), approving exactly two points: (1) a second native worker system job
kind, the Rewards nightly employee-data sync, and (2) raising the Data Centre "Data sets" tab read budget by the one
read the status line needs. Nothing else is approved by it.

1. **Second native system kind.** `reward_data_sync` (migration 8270) joins the Contract kinds of 6380 on the worker's
   fixed list (`core/bulk-job-worker.ts` `SYSTEM_JOB_KINDS`, after the Contract kinds; default lane after
   `reward_cycle_refresh`). It never captures a person: `created_by` is NULL, the context names no user, and
   `app.bulk_job_admit()` (restated from 6380 with one marked branch) admits a NULL creator only with its private run row.
   `app.reward_data_sync_admit()` is called by the physical worker before each claim: from 02:00 Kuala Lumpur it admits
   one run for one tenant and reward year per call (`FOR UPDATE SKIP LOCKED`, never a tenant loop), once per KL day; a
   failed job is admitted again one hour after it ended, up to attempt 4, then the next night. Every step is one short
   owner transaction that passes `app.reward_data_sync_job_held` (live lease capability, tenant active, Rewards on) and
   handles exactly one review, locked `NOWAIT` so a person's edit always wins (a busy review is a transient retry).
2. **What it changes.** A nightly run updates only reviews still being prepared (unreleased drafts, not uploaded
   awards) to the roster as at the run's KL day. The first run after 31 December is the final run: as at 31 December
   it updates the reviews still being prepared and compares every other live annual review (opened, with approvers,
   approved or posted) without changing it (`pending`, listed in the run's review rows). The year is then `final`
   (`reward_year_data`) and is never synced again. Years that ended before 8270 are `legacy`. The roster comes from one
   owner statement per review (`app.reward_data_sync_roster`: the creator's source plus OneHR, architecture and the
   confidentiality floor, through runner-only SELECT policies on the three forced tables it reads); a review whose
   people have an unconfirmed Group structure tag or overlapping assignments keeps its data (`failed`, with the reason)
   and the run is `partial`. The change rule is the manual refresh's (`packs/rewards/source-changes.ts`, now shared;
   new category `exclusion`: a new basic-salary change dated inside the review's exclusion window). Prior sources are
   kept (`reward_entry_source_prior`), the revision and data date move, `approved_digest` is cleared, the review's
   event names the system, and one Activity row per run is written by the system (`reward_config_change`,
   actor_kind `system`, action `data-sync` / `data-final`). No money is calculated or stored by the sync.
3. **Status line.** `app.reward_data_sync_status(cycle)` returns the year's state, the latest run (a failed job is a
   failed run) and the last completed run with the companies not updated (names for whole-group Group Rewards only).
   It is read inside the Data check's existing single statement, so the page reads no more statements; the approved
   raise of one read is therefore not used. The Data sets tab drops the manual cycle-refresh read with the Employee data
   and Company data boxes, so it reads fewer statements than before; the recorded budgets are unchanged ceilings.
4. **Data sets.** The Employee data box (with "Refresh from Employee Core" and its preview) and the Company data box are
   removed; Ratings and reward history sits beside the Salary structure. The cycle-refresh job kind, its actions and
   progress component stay in the source for the later 31 December correction path.
5. **Eligibility & dates.** The snapshot date is fixed at 31 December of the reward year (defaults, the page shows
   "Fixed: 31 Dec 2026", the single-date save no longer accepts it); saved settings are shown with the fixed date.

Still not in this change: the per-review export header, the SQL settings validator and saved-settings revision, and
moving review creation onto the SQL roster (the second amendment adds the first two and records why creation stays).
Tests: `test/reward-data-sync-db.test.ts`, `test/reward-data-sync-model.test.ts`, `test/reward-desk-datacentre-rendered.test.ts`.

## Amendment, 5 December 2026 (second part): the whole approved plan (boards 182c7136, 88e26a6f)

The reporter approved the whole plan, so the rest of it ships with the sync. Migration 8270 had not been applied
anywhere and was edited in place (its pins updated). Supersedes point 2 above where they differ.

1. **Stages.** One rule (`packs/rewards/data-update.ts`, shared by the sync and the late correction) puts every live
   annual, non-uploaded review in a stage: `open` (an unreleased draft still being prepared), `route` (released, or with
   an approver at bg..ec) or `settled` (approved for payroll or posted). Nightly runs update `open` reviews only. The
   final run (and a late correction) updates `open` reviews as before; `route` reviews keep their step, their facts and
   their approval pin: each changed person takes the new source and is marked `facts.dataUpdate` ("Changed in 31 Dec
   data"), the engine's budget snapshot and payroll basis are re-worked in TypeScript and stored by the recorder (so no
   stale-basis block), and the route is told (`reward-unit.data-updated`); `settled` reviews never change and each
   difference is listed (`pending`). `app.reward_data_sync_record` re-checks stage and revision under the review's lock
   (`NOWAIT`); a mismatch writes nothing (`failed`, `review_changed`). Every changed person's earlier source is kept
   (joiners with none).
2. **Accept before approve.** An update applied at bg..ec needs the approver's acceptance (`needs_accept`,
   `revision_after`). `decideRewardUnitTx` refuses Approve while `app.reward_data_update_pending` holds (read in its
   existing preparation statement, no extra read). `acceptRewardDataUpdate` authorizes first
   (`app.reward_data_update_accept`: the person's own seat at the current step with `review.decide`, not viewing as),
   then re-pins `approved_digest` to the updated inputs and stamps `reward-unit.data-update-accepted` (Activity).
   Returning the review works as before. The Team Review shows the banner and the before/after panel
   (`app.reward_data_update_view` rides the review's existing library statement; figures are the engine's, worked out on
   the earlier and current sources; people the viewer may not see are only counted; Senior plan amounts stay hidden).
3. **What changed.** A Data Centre tab for whole-group Group Rewards lists each run's outcomes by company or by person
   (`app.reward_data_changes`: one statement, keyset pages of 50 by row key, a total capped at "1,000+", never the
   viewer's own record, EC-restricted people only with the restricted row; no pay).
4. **Refresh 31 Dec data.** After the final data, whole-group Group Rewards previews one review's late correction in the
   What changed tab and applies it with a reason (10-4,000 characters): `applyRewardDataCorrection` opens the run first
   (`app.reward_data_correction_begin` authorizes: current principal, not viewing as, Cycle readiness authority, final
   year, not uploaded), then plans under the review's lock, compares the preview token, records and finishes, all in the
   person's one transaction; Activity names the person and the reason (`data-refresh`). The status line links to it.
5. **One roster owner for refreshes.** `app.reward_source_roster(unit, as_of)` (renamed from the sync's roster) is
   authorize-first: the held sync, the person's own correction, or Group Rewards / the refresh capability / the
   full-config delegate for that review with a date not after today. The manual per-review refresh
   (`planSourceRefreshTx`) now reads it instead of the per-person `snapshotRoster` (removed with `payChangesTx` and
   `snapshotEmployees`), and once a year is final it points to "Refresh 31 Dec data". Review creation keeps 8170's SQL
   creator: moving it would restate the creator and its lease-bound completion (a large rewrite of applied SQL); the
   DB test still pins that the roster equals the creator's source for an untouched person.
6. **Legacy years.** The install marks `legacy` only years before the KL install year minus one
   (`app.reward_year_data_legacy_before`), so an install on 5 January 2027 still takes 2026's final data in its first
   run.
7. **Notices.** Three kinds in `core/notification-registry.ts`: `reward-unit.data-updated` (everyone on the review's
   route, the pool notice's audience; counts only), `reward-data.final-taken` (one summary to whole-group Group Rewards)
   and `reward-data.sync-failed` (88e26a6f: the night's first failed attempt, to Group Rewards and HR Admin, once per
   night: `failure_noticed_at`; when the night before failed too, that one notice reads "still failing", as the status
   line does after the fourth attempt). Audiences are `app.reward_data_sync_recipients` (employment ids).
8. **Removed.** The manual cycle-refresh actions and `refresh-progress.tsx` (nothing imported them). The
   `reward_cycle_refresh` job kind stays registered so queued or finished jobs still resolve.
9. **Read budgets.** Home, Approvals, the Team Review and the decision read no more statements (each new value rides an
   existing statement). New measured keys: the What changed tab (`changesPage`), `applyDataCorrectionAction` and
   `acceptDataUpdateAction`; the cycle-refresh keys are gone.
10. **Fixed snapshot date, enforced.** 8270 appends one revision (with a system change-log row, before and after) to
    saved cycle settings whose snapshot date is not 31 December of the cycle's year; `app.reward_cycle_setting_valid`
    (the table's CHECK) then takes only a 31 December and an owner-only trigger (`app.reward_cycle_setting_year_fixed`)
    only the cycle's own year. The service refuses another date first (`rewardSettingsIssues`).
11. **Review export header.** The per-review CSV opens with `rewardYear`, `dataAsAt`, `dataState` and, while provisional,
    `usingDataAsAt` (one statement in `exportRewardReview`); the inputs template is unchanged so it still imports.

Review creation stays on its 8170 creator (moving it would restate applied SQL and its lease-bound completion); the
roster parity test keeps both readers equal.

## Amendment, 5 December 2026: Branch performance rating table and YER Branch in Data Centre (boards 36a2e10b + a40dcebd)

Owner plans (board items 36a2e10b and a40dcebd, built together as one release; migration 8290).

1. **One owner per fact.** The Branch performance rating table (Matrices › Branch factors, `reward_branch_rating`) owns
   each YER Branch of a reward year: code, name, company, optional System Labels › Branch link, rating (OU / AE / ME /
   BE / UA or Not rated), who supplied it and when, note, archived. Data Centre › Data sets › YER Branch
   (`reward_yer_branch`) owns each person's YER Branch and bonus segment per reward year (source upload, edited, copied
   or backfill; revision; reason). A review's own branch names, ratings (`governance.inputs.branchRatings`,
   `policy.branchRatings`) and its entries' `facts.branch` / `facts.segment` are no longer read for pricing: the
   per-review rating form, the per-review save action and the "Every PPCH branch needs a rating" submit check are gone
   (PPCH-01 still blocks a person without a rating, YER Branch or segment). The entry page shows the two fields read only
   and points to Data Centre; the facts import keeps the stored values.
2. **Calculation overlay.** `app.reward_unit_merit(unit)` gains `branch`: the year's live ratings by code and each
   entry's `[code, segment]` (`app.reward_unit_branch_facts`). `annualRewardCalculationInputs` applies it with
   `withBranchTable` (`packs/rewards/branch-ratings-model.ts`) to the policy and entries it prices, never to the stored
   review or its digest, as the merit overlay does. **UA means nil** for a review that uses the table: the UA column of
   every segment's factors is 0 (the plan; this amends 5cbc73b6's "UA takes the segment factor", which still applies to a
   review that does not use the table). A review approved or posted when 8290 ran (`reward_branch_legacy`) and a year
   with no table rows get NULL facts and keep their own values, so no released figure moves.
3. **Rights.** Maintainers are `app.reward_merit_matrix_manage()` (8130 over 8050: an active whole-group Group
   Rewards, CTRO or HR Admin grant, a group administrator, or Group Rewards with the Matrices Full right); that is the
   plan's three roles, so no extra role check was added. A company-scoped CTRO, a Matrices viewer, a PBP and an employee
   are refused every save, copy and template (DB test). The rating table is also read by the Matrices viewers and by
   PBP seat holders (read only; a PBP who holds no Matrices right sees the table alone on Matrices). Data Centre's YER
   Branch: the plan allowed PBP reading "if rules allow", and the Data check (7970 `app.reward_data_check`) already lets
   a PBP read their released reviews' people, so a PBP sees a read-only YER Branch section on the Data check tab scoped
   exactly as that check is: annual reviews of the year using branch factors where they hold the PBP seat with
   `review.view` after preparation is released, standard-confidentiality reviewed people, never their own record or the
   Group EC's direct reports, and only those reviews' companies; no previous-year counts, no template, at most 200 rows
   a page. Company CEOs and employees see neither. The tables have row security on and no application grant; every read
   and write goes through the 8290 definers.
4. **Saves.** Every rating-table save (rows, upload, copy) needs a reason and writes Activity (`branch_rating`); a YER
   Branch save writes Activity (`yer_branch`) and needs a reason (10+ characters) once a review it reaches is open to its
   Company CEO (past Draft or Unit set-up released). A change that would move an approved or posted review is refused
   (`locked`). Uploads are previewed first (to add / to update / rejected with the reason) and classified again on the
   server when saved. Copy fills only what is missing: the previous year's live branches without ratings or notes, and
   each person's previous-year YER Branch (by code in this year's table) and segment; for a year before 8290 it falls
   back to that year's branch-factor reviews.
5. **Recalculation and notice.** A save that reaches an open review queues one `reward_branch_recalc` job (default
   lane, one review per step, `exclusive: creator`). Each step marks the review changed (`app.reward_branch_recalc_mark`:
   revision + 1; the approval digest is not cleared, the figures come from the tables on every read) and appends
   `reward-unit.branch-inputs-changed` (private history), whose notice `rewards.branch-inputs-changed` goes to the
   review's current approver through the pool notice's audience; it carries no rating, branch, person or amount. Adding
   a job kind needs the worker upgrade (ADR 0185): while the live worker runs an older release, a save that reaches an
   open review is refused ("the background worker is being updated") and nothing is saved.
6. **Backfill, once.** 8290 copies every open year's branch-factor reviews (not approved, posted, withdrawn or rejected)
   into the two tables: branch names (matched to an active System Labels › Branch value for the code, else the name),
   the review's saved ratings (else its policy's; the most recently changed review wins), and each person's branch and
   segment. Reviews approved or posted at that moment are recorded in `reward_branch_legacy`.

Read budgets: none is raised. The Data Centre Data sets tab reads the YER Branch card (one keyset page) within its
existing budget (measured 5 transactions, 14 statements); the Branch factors tab of Matrices has its own budget (measured
3 transactions, 8 statements with 201 branches). The eight new actions have their own budgets. `saveBranchRatingsAction` (per review) is removed.
Tests: `test/reward-branch-ratings-model.test.ts`, `test/reward-branch-ratings-db.test.ts`,
`test/reward-branch-rating-table.dom.test.tsx`, `test/reward-yer-branch-card.dom.test.tsx`,
`test/reward-cycle-readiness.test.ts` (D05 / M05), `test/reward-data-centre-read-budget.test.ts`, and
`test/reward-branch-ratings-backfill-upgrade.test.ts` (the backfill on a populated baseline: counts, codes, legacy).

## Amendment, 5 December 2026: IR / ER cases applied automatically (boards 5932fc04 and 8144aa3b)

Owner-approved plans (board 5932fc04 rev 1, board 8144aa3b rev 1), migration `8410_reward_er_cases` (first reserved as 8310; renumbered 6 December 2026 to release after 8330 and 8370). Decision 5 (release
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
   and reviews created before 8410 are unchanged.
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
per statement (ADR 0181 per-statement form; `test/reward-er-cases-8410-policy-timing.test.ts`); its library-viewer question goes through `app.reward_config_change_library_reader()`, so `app.reward_config_library_viewer()` stays an application call in no policy (5620). Tests: `test/reward-er-cases-db.test.ts`, `test/reward-er-cases-model.test.ts`.

## Amendment, 8 December 2026: headcount from employee records (board 6035dd7a)

Owner-approved plan (board 6035dd7a, revision 1), migration `8590_reward_branch_headcount`. It amends point 1 of the
5 December amendment (boards 36a2e10b + a40dcebd): Data Centre is no longer the only source of a person's YER Branch.

1. **A person's YER Branch.** Their live Data Centre value for the reward year first; else the live row of their own
   company in that year's Branch performance rating table whose code (or System Labels value) is the Branch on their
   employee record (`employment.org_branch`); a code match wins over a System Labels match. Nothing is stored: the
   default is read at every count and price. Data Centre stays the place to set or override it, and segments stay Data
   Centre's alone. `app.reward_branch_people(year, date)` is the one set-based reader of this rule.
2. **Who is counted.** "Branch-factor companies" are the companies with at least one live row in the year's table.
   Headcount counts, per row, the employments of the row's company that are active on the count date (hired by then, not
   voided or import-pending, no resignation, last working or termination date before it), the company being the one on
   that date (`assignment.company_id`, else `employment.company_id`: the employment-company rule), whose YER Branch is
   the row. The count date is 31 December of the reward year, or today in Kuala Lumpur (the HR date owner) before then,
   shown as "Provisional"; from 31 December it is "Final".
3. **Bonus-eligible** is headcount minus the people outside their company's branch-factor review of the year, or who
   fail its basics (the YER population rule: left, serving notice, not confirmed by the review's cut-off, senior plan,
   EC confidential), or who have an active IR / ER case for the year. It is blank while the company has no branch-factor
   review for the year (the dates come from the review). No second copy of the engine's eligibility is made.
4. **Reconciliation.** Branch headcount + untagged people = every active employee of the branch-factor companies. A
   Data Centre value naming another company's branch counts on neither side, so the line turns red and lists them.
   "Branches with no employees" counts only rows whose computed headcount is 0.
5. **One rule everywhere.** The YER Branch section of Data Centre lists every active employee of the branch-factor
   companies (no review needed to tag people), shows the default from the employee record and counts as missing only a
   person with neither value (or no segment); the review's pricing (`app.reward_unit_branch_facts`) and the Cycle
   readiness D05 and M05 use the same YER Branch.
6. **Names in the side panel** follow the YER Branch section exactly (`app.reward_yer_scope`): maintainers see everyone,
   a PBP only the people of their released reviews' companies (the Data check rule); anyone else who can open the table
   sees the numbers only. No new role or right.
7. **Activity.** A YER Branch save or copy records, with the changed people, each branch whose headcount it moved
   (before and after), read in the same transaction before and after the write.
8. **Accepted gap.** A change of the Branch on an employee record (New Event, Information correction, a scheduled
   movement) is not an Activity event here and does not move an open review's revision: its figures are read from the
   tables each time, so they follow the record, but a form opened before the change is not refused. After 31 December
   such a change can still move a "Final" number unless that person's YER Branch is set in Data Centre, which fixes it
   for the year. Hooking the movement writers is out of scope.

Read budgets: the Branch factors tab stays one read for the table (the count is in the same statement; budget
unchanged). The side panel's action (`branchHeadcountPeopleAction`) has its own budget: one statement after the session.
The YER Branch save and copy read the headcount inside their definer (no extra statement). Tests:
`test/reward-branch-headcount-db.test.ts`, `test/reward-branch-rating-table.dom.test.tsx`,
`test/reward-yer-branch-card.dom.test.tsx`, `test/reward-cycle-readiness.test.ts`, `test/reward-data-centre-read-budget.test.ts`.

## Amendment, 8 December 2026: the sync reaches reviews on the route, Refresh data and corrections before the final data (board fc1ce5ce)

Built with the plan's recommended defaults for three owner decisions, all approved as built by the owner on 10 December 2026:
(a) widening the 4 December approval of the `reward_data_sync` system kind (same kind, lane and worker list; no new kind)
to route-before-Group Rewards nightly runs, post-final catch-up runs and on-request runs; (b) correction authority for
the CTRO and HR Admin (Rewards) besides Group Rewards; (c) the read budgets of the Team Review sync line and its status
poll (below).

1. **Scope of the automatic runs (migration 8860, renumbered from 8560).** Nightly, catch-up and requested runs update annual reviews at draft
   (being prepared or with the Company CEO) or with the BU CEO; Group Rewards, the CTRO, the Executive Chairman and
   approved reviews are never touched automatically (`app.reward_data_sync_record` refuses them as `review_changed`; the
   job skips them). Recommendations and facts already entered are kept; a person whose grade, salary, company or exclusion
   changed after a recommendation is flagged DATA-06 "Data changed since recommendation" (block) until the reviewer
   keeps it ("Checked – keep recommendation", `confirmRewardDataChange`) or edits a recommendation figure. The final run
   is unchanged.
2. **Catch-up.** After the final data, the night's run for a final year is a `catchup` run (data as at 31 December) while
   a live annual review of that year is still at draft or with the BU CEO; it stops by itself when none remain.
3. **Refresh data.** `app.reward_data_sync_request(unit)`: anyone who can view the review (not viewing as someone else),
   at draft or with the BU CEO, not uploaded, not a legacy year. One open request per review
   (`reward_data_sync_request`); within 10 minutes of the review's last check it answers "already up to date". The
   worker admits one pending request per call at any hour, before the nightly admission, as a `request` run for that
   review only, as at today (never after 31 December; 31 December once the year is final), and records it in Activity
   under the person who asked (`data-request`). A failed request ends without a failure notice; the review shows it.
4. **Corrections before the final data.** `app.reward_data_correction_allowed(unit)`: whole-group Group Rewards,
   the Matrices maintainers (HR Admin (Rewards)) or a Group Rewards / CTRO seat on the review. Before the final data the
   correction reads the data as at today; afterwards as at 31 December. A reason of at least 10 characters, as before.
5. **Last check per review.** `reward_unit_data_check` keeps one row per review (mode, data date, outcome, the people
   Employee Core lists and the review's own count) for the Team Review sync line and readiness D01 "Reconcile headcount
   per company" (`app.reward_cycle_headcount_check`, read in the readiness statement). A deleted (voided) employment
   record now leaves the review with reason `deleted`; `reward_entry_source_prior.after_source` keeps the source each
   changed person got.

Read budgets: the review read gains no statement (`app.reward_unit_sync_state` rides in its existing statement); the
four new Team Review actions have their own budgets in `test/reward-desk-team-read-budget.test.ts` (first ceilings,
lowered to the CI measurements).

## Amendment, 14 December 2026: Data sets without a running annual review (board 5932fc04, plan revision 2)

On 7 December the only annual review of the staging installation was withdrawn. `app.reward_data_check` returns NULL
when the viewer can see no live annual review, so Data sets and Data check disappeared and only IR / ER cases remained.
The data Rewards runs on has to be maintained before a review is created, so (owner-approved plan revision 2):

1. **Data sets has its own year-scoped read.** `app.reward_data_sets(year)` (migration 9070) is asked in the Data
   check's existing statement, behind the same `datacentre.view` page row. It admits Cycle readiness, the whole-group
   full set-up authority and the Salary structures row at Manage; no annual review is needed. The reward year comes
   from a year selector (this year and the 2 previous years, Kuala Lumpur); the default is the Data check cycle's year,
   else this year. Ratings are counts over the year's live annual reviews (none: the tab says they come in with the
   year's review).
2. **One writer.** The salary structure upload, edit and versions already write by reward year
   (`app.reward_matrix_save` and the library save); they are unchanged and need no review.
3. **Data check with no review.** It says "No annual review is running for [year]" and, for the Data check's actors,
   links to Review Plans for that year. What changed still needs the Data check's cycle.
4. **Unchanged.** A PBP's Data check access (their seat, inside `app.reward_data_check`) and IR / ER cases.

Read budgets: no new statement (the read rides in the Data check statement). Tests:
`test/reward-data-sets-no-review-5932fc04.test.ts`.
