# Reward Desk Team Review company form, Approvals and Activity (boards 6cf6ad1c, efe64e48, f156ce40, 112d05a0)

Date: 30 November 2026. Status: built for the board item owners' approved plans (6cf6ad1c Team Review; the Approvals and
Activity parts of umbrella efe64e48; the Activity part of f156ce40; the Team Review part of 112d05a0), stage 2 of the
Reward Desk v42 rebuild. Source on branch `claude/rd42-team`, not installed. Builds on
[Reward Desk v42 presentation](2026-11-30-reward-desk-v42-presentation.md) and [Home](2026-11-30-reward-desk-home.md).

## Context

The annual review page (`/rewards/[unitId]`, the 37f82412 desk) already held the review's rules: the route Company CEO →
BU CEO → Group Rewards → CTRO → Executive Chairman, blocking flags that disable Submit and Approve, a 10-character return
reason, no own line, no salary reduction, EC direct reports for Group Rewards / CTRO / EC only and BU CEO direct reports
hidden from Company CEOs and PBPs. v42 changes the page itself (header, company tabs, Sections 1–3, a Flags panel, the
person card) and adds promotion rules (successor, business case only outside calibration), Group Rewards' return to the BU
CEO, CTRO overrides, an Approvals view and an Activity trail.

## Decisions

1. **One owner per rule, the look changes.** The review projection (`getRewardUnit` / `reviewProjectionTx`), the engine and
   `saveRewardEntry` / `decideRewardUnit` keep every figure and rule. The page (`app/rewards/[unitId]/team/*`) reuses the
   desk state (`ReviewDeskProvider`), its cells and panels; no figure is calculated on the page. Edits to `service.ts`,
   `engine.ts` and `model.ts` are marked `6cf6ad1c` and kept to the lines below.

2. **Successor (PRO-04).** `Recommendation.successorEmploymentId` (optional jsonb field; older entries and digests are
   unchanged). Required when the current grade is numeric and 16 or above (JG H and other non-numeric grades count as
   below 16); missing is a blocking flag PRO-04. The picker and the save check use one definer,
   `app.reward_successor_candidates`: active employments whose assignment at the review's snapshot date is in the
   review's business unit, other than the nominee; name, job title, grade and company only, never pay. Clearing the new
   grade clears the successor. Interim: the business unit comes from the assignment's `business_unit_id` (the legacy
   placement), not the organisation tags owner; the in-row picker is on the person card (the table shows the name).

3. **Business case (PRO-02) only outside talent calibration.** "Nominated in calibration" is the review's frozen calibrated
   result from Performance & Talent (`source.onehr.promotion`), so no new read is needed. A nominee may leave it empty.

4. **Return targets.** `transition(stage, roles, 'return', returnTo)`: Group Rewards, CTRO and EC may return to the BU CEO
   (`bg`) or the Company CEO (draft); the BU CEO returns to the Company CEO only. A return to the BU CEO keeps the submitted
   inputs pinned (`approved_digest`), so the BU CEO can change figures and approve again. Uploaded reviews keep the draft
   return only (their route guard owns the sequence). The 10-character reason stays in the service.

5. **CTRO overrides.** At the CTRO step the CTRO's seat may change figures (as the BU CEO at theirs); every change of a
   figure field (merit, promotion grade and %, special, multiplier, bonus, lump sum, withholding, successor) needs a reason
   of at least 10 characters and writes a `reward_decision` row (`action 'override'`, from and to `ctro`) plus its detail
   (field, before, after) in the new append-only `reward_decision_override` (migration 7950), through
   `app.reward_override_record`, which accepts only the caller's own override of the same transaction at the CTRO step.
   Override rows are ignored by the "different reviewer must sign" check. After the EC's final approval the pack is locked
   (`approved`), so no override is possible. Interim: v42 also lets the CTRO override while the pack is with the EC; the
   capability grid gives the CTRO figures only at their step, and the override switch per cycle is the Approval Matrix's
   (f156ce40, Budgets & limits lane).

6. **PIP / ER on the form (112d05a0).** Case decisions are Group Rewards' (`saveRewardEntry` case fields: Group Rewards
   only); the Company CEO and BU CEO see the outcome read-only, without the reason, and no PIP / ER lines in their Flags
   panel (an undecided case shows as one line without the person). The pre-cycle decision recording and its data-blocker
   gate are the Data Centre lane's; `reward_entry.facts` stays the owner.

7. **Company tabs.** The Home read (`rewardHome`, two set-based statements) lists the viewer's reviews of the same cycle
   year; whole-group viewers see the tabs of the open review's business unit. Blocking flags are computed at read time and
   not stored, so tabs show the headcount only; the open company shows its own red dot.

8. **People facts.** `app.reward_team_people(unit)` returns, in one statement, job title, department, location, cost centre,
   the two earlier years' calibrated ratings (reward_person_history) and the named successor for every entry the viewer may
   see (the review's entry rule, as `app.reward_person_history`).

9. **Approvals, on set-based engine figures (option C; owner decision "Until C", 1 December 2026).** The v42 Approvals
   table shows, on every company row, Stage, Due, People, Salary increase (amount and % of pool, red over a limit), Bonus
   (amount and % of budget), Exceptions and Blocking; every column sorts (`sort` / `dir` in the address), in the Matrix and
   the List view, and Approve is disabled while a row has blocking flags. Stage, due dates, headcount and whose step it is
   come from the Home read; the route's Done dates and the Approvals capability from one set-based statement.
   - History. The first build ran the review list's summary once per listed review: on the 71-company / 1,000-employment
     fixture (alpha-focused-checks run 46378445468) 4 transactions, 34 statements for one review and 1,474 for 61, that is
     10 + 24 per review, a per-review loop in a request (docs/SCALE-AND-RELEASE-RULES.md rule 2). The owner chose C (batch
     the engine inputs) over dropping, capping or excepting the columns, and stages 2–5 shipped without the page.
   - Option C (`packs/rewards/service.ts`). The engine's figures are worked out at read time and not stored; C keeps that and
     reads their inputs set-based. `calculateUnit` is split into its reads (`calculateUnitFactsTx`) and one pure calculation
     (`calculateUnitFrom`); the review projection likewise (`financialProjectionFrom`). `reviewFinancialProjectionsTx` reads,
     for all review ids at once, exactly what the per-review path reads (`load`'s preparation, seats, capability, Group EC
     direct reports and restricted / Senior levels; the capability grid facts; upload state, awards and validation;
     governance state, public snapshot and Senior plan awards; Limit Controls or off-cycle limits and company funding; the
     posting administrator check) in five statements (the fifth, the uploaded grade list, only when a review has an
     upload), then runs the same pure code per review in memory. The engine stays the money owner; nothing is stored or
     cached. Functions that refuse a viewer without a seat run only where the per-review path calls them, and a review the
     per-review path refuses throws the same error. The per-row SQL functions run inside one statement per concern, as the
     v42 Budget reader (`packs/rewards/budget.ts`) does.
   - Users of C: the v42 Approvals page (`rewardApprovalsV42` through `reviewListSummariesTx`), the old board
     (`rewardApprovalsBoard`, still behind "Send all ready", with set-based business unit names, seats, decisions and
     calendars) and All reviews' reader (`listRewardReviewStatus`, seats and capability in one statement).
   - Proof. `test/reward-desk-batched-projection-db.test.ts`: for every persona (Group Rewards, Company CEO, BU CEO, CTRO,
     EC, Payroll, an own-person PBP, a seatless administrator) the set-based board rows and list summaries equal the
     per-review path (`rewardPerReviewParityReference`, the review page's own projection; `reviewListSummaryTx`) field for
     field, over annual reviews at every route stage with configured budgets and three confidentiality levels, a posted
     review and an off-cycle request against it; refusals match; and each list costs the same number of statements for N
     and 2N reviews. `test/reward-desk-team-read-budget.test.ts` records the page's budget and that 61 listed reviews cost
     no more than one; `test/rewards-review-list-profile.test.ts` records one roster and one governance read for the list.
   - Measured (alpha-focused-checks run 46748541891). The Approvals page: 4 transactions and 14 statements for Group
     Rewards, the BU CEO of every company and one company's PBP alike, 61 listed reviews against one (3.3 s, 21.4 s and
     0.3 s; before C 1,474 statements and 7.9 s, 45.1 s and 0.4 s). Approvals › List: 5 and 17. On the parity fixture,
     N = 6 and 2N = 12 reviews cost the same: old board 12 statements, All reviews 10, the v42 reader 10. The BU CEO's time
     on the scale fixture (a seat on 71 companies) is dominated by per-review seat functions inside the set statements,
     as on the Team Review form (14 s for that persona before C); it is recorded, not changed here.
   - Decisions open the company form (`?decide=approve|return`), where the actions and their rules live; "Send all" is not
     offered in v42's Approvals view.

10. **Activity.** `app.reward_activity_page` merges the existing owners only (no copy table): `reward_decision` with the
    override detail, the review owner's `reward-unit.recommendation-updated` events (figures edited; text fields named,
    values not shown) and `reward_config_change` (configuration and access). Group Rewards, CTRO and EC see the reviews they
    hold; PBP sees their companies; Payroll sees only approvals of packs approved for payroll; Company CEO and BU CEO
    seats give no Activity. Entries about the reader's own record and restricted (EC) records outside Group Rewards / CTRO
    / EC are never returned; configuration rows keep the change log's visibility. Each source is ordered and limited before
    the merge; pages are keyset (time, id), 50 newest first; the counts per kind read at most 1,001 entries and show "1,000+"
    when capped (a kind count is then a lower bound). `/admin/rewards/change-log` redirects to Activity with its filters;
    the change log's own audited Excel export stays and is linked from Activity.

## Not done here (reported to the integrator)

- Immutability triggers on `reward_decision` and `reward_config_change` (f156ce40): the test harness truncates every table
  between files, and a statement-level TRUNCATE guard would break it; the application role already has no UPDATE / DELETE
  path on either table (no policy). The new override table refuses UPDATE and DELETE for every role.
- Senior leadership plan "JG 21–23 plus named": membership stays the existing owner's rule (`isSeniorPlanMember`); combining
  grade and named membership is the Organisation & route lane's (ae15b9d4) list.
- Activity export to Excel for review decisions; the Approval Matrix's override switch; v42's "Send all".
- Menu wiring: Approvals and Activity entries and their access predicates are the integrator's.

## Amendment, 2 December 2026 (board e87723c4)

Team Review pre-fills each person's merit % from the Matrices merit version the review is bound to (talent rating ×
the person's position in their own salary range); a different % stays a POOL-05 exception. STAR and SSTAR below the CR
floor are flagged as catch-up candidates (`CATCHUP-01`, shown in the Flags drawer) and no catch-up amount is added; the
top-up to the range minimum is unchanged. Reviews released before this change keep their earlier catch-up amounts. See
`docs/adr/2026-11-30-reward-desk-data-centre-matrices.md`, amendment of 2 December 2026.

## Amendment, 8 December 2026 (board 251eb59b rev 2, layout and lump-sum plans)

- Salary increase detail and Bonus detail live inside their budget tiles, closed by default ("+" / "−"); an opened tile
  takes the full width. The section ids (`salary-increase`, `bonus`), the `?open=salary,bonus` links and the hash links
  are kept. The detail block below People is gone. One "Bonus budget" frame holds the Bonus and Lump sum tiles.
- Utilisation by type has three rows: Standard bonus (the calculated standard bonus plus individual increases less
  reductions, so the rows add up), Lump sum and Total. Individual changes are still flagged on the person.
- Lump-sum plan switches: `policy.lumpPlans {standard?, h?}` on the review (absent = on, no migration). A plan that is off
  pays no lump sum: the engine makes nobody in it eligible, leaves it out of the suggestion and the pool use, and keeps
  typed amounts stored so they return when the plan is switched on. `setRewardLumpPlan` (Team Review
  `lumpPlanAction`) is allowed for Group Rewards or the CTRO on the review, or HR Admin (Rewards) for the company, who must
  also edit that company's Rewards configuration; annual reviews from draft until approved, never uploaded ones. After
  submission it re-pins the submitted inputs as an approval-step figure change does. Each switch writes one Rewards
  configuration change row (area `plan`, action `lump-plan`, shown in Activity › Configuration with the plan and on / off)
  and one `reward-unit.lump-plan-updated` event in the same transaction. The switches are unit-owned, so they leave the
  set-up basis digest alone. Read budget: `lumpPlanAction` 1 transaction (test/reward-desk-team-read-budget.test.ts); the
  review read gains no statement (the HR Admin and configuration-editor answers ride in its existing statement).
- People: Lump sum is its own optional column (Columns menu) while a plan pays one and someone qualifies; the Bonus
  column shows the bonus only.

## Amendment, 8 December 2026 (board fc1ce5ce, Employee Core sync on Team Review)

Owner decisions (a)-(c) of the plan were approved as built on 10 December 2026 (the recommended defaults) (see the Data Centre ADR's
fc1ce5ce amendment for the sync itself).

- **Sync line** in the People toolbar: "Last synced: … (Malaysia time)", "Provisional (as at …)" before the final data or
  "Final snapshot – 31 Dec", and one Refresh action: "Refresh data" (`requestDataRefreshAction`, queues the worker run;
  never runs it in the request) at draft or with the BU CEO, or, past the BU CEO, a correction with a reason for Group
  Rewards, the CTRO and HR Admin (Rewards) (`?refresh=correct` opens the preview on the page;
  `applyTeamDataCorrectionAction`). While a request is open the line polls `dataRefreshStatusAction` every 5 seconds
  (one statement) and redraws the page below the frame when it ends.
- **Left the review**: people who left, moved to another company or whose record was deleted are listed below the table
  (date and reason) and are out of the table, its chips and filters; nothing is paid or pooled for them (DATA-07 is a
  review note). Their released amount is not shown.
- **Tags**: "Data changed since recommendation" (DATA-06), else "New" (joined in an update), else "Updated from Employee
  Core". The person card shows the before and after grade, basic and new basic with "Checked – keep recommendation" for
  the reviewer at draft or the BU CEO at their step (`confirmDataChangeAction`; at the BU CEO the approval pin follows).
- **Banner**: nightly, requested and catch-up updates use their own lines; the 31 December wording is kept for the final
  data and corrections as at 31 December.
- **Read budgets** (decision (c)): the review read gains no statement; `requestDataRefreshAction`,
  `dataRefreshStatusAction`, `confirmDataChangeAction` and `applyTeamDataCorrectionAction` have their own budgets in
  `test/reward-desk-team-read-budget.test.ts`.
- **Not built**: per-person Activity lines for each sync change (plan item 9). The before and after source is stored
  (`after_source`) and shown in the Team Review banner and Data Centre › What changed.
