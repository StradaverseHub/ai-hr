# Reward Desk Data Centre, PIP / ER decisions before release, and Matrices (boards e19d105a, 112d05a0, 5cbc73b6)

Date: 30 November 2026. Status: built on branch `claude/rd42-datacentre` (stage 2 of the Reward Desk v42 rebuild, umbrella
efe64e48), migration 7660, not installed. The approved plans on the three items are the requirement; Reward Desk v42
(`datacentre()` Data sets and Data check, `cfgMatrices()`, `branchPop()`) is the source of words, order and calculations.

## Decisions

1. **One Data check for the whole cycle, one statement.** `app.reward_data_check` (SECURITY DEFINER, 7660) returns the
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
   are revisions of `reward_matrix_version` (append-only, 7660). Library kinds were not added for them: a new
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
