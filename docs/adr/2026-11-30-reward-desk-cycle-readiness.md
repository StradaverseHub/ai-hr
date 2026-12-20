# Reward Desk Cycle readiness: catalogue, live checks, sign-off and the cycle open gate (board 343ae9cf)

Date: 30 November 2026. Status: built on branch `claude/rd42-readiness` (stage 1 of the Reward Desk v42 rebuild, umbrella
efe64e48), migration 7630, not installed. The plan on item 343ae9cf is the approved requirement.

## Decisions

1. **The catalogue is code.** The 34 v42 items (RD_ITEMS: code, section, task, "Done when", where, doer, checker,
   timing) and the seven sections with their timing (RD_SEC) live in `packs/rewards/readiness-model.ts`, versioned with
   the page and copied word for word (the prototype's year in D03 is the cycle's year). The English text there is the
   catalogue of record and is what the change log stores; the page shows the `rewardReadiness` messages in six locales,
   and `test/reward-cycle-readiness-model.test.ts` holds the English messages equal to the catalogue. The database stores
   only item codes. Doer and checker are labels for who does the work outside the system: only Group Rewards ticks.

2. **Live checks are read once for the whole cycle.** `app.reward_cycle_readiness(cycle, today)` (SECURITY DEFINER,
   migration 7630) returns the cycles, the open stamp, the sign-offs and the counted facts of v42's 17 live checks in
   one statement, whatever the number of companies or people; `rewardReadinessChecks` turns the facts into statuses. Each
   check reads its existing owner, set-wise over the cycle's live annual reviews (the source table is in
   `packs/rewards/readiness.ts`): reward_calendar (C01, C02), reward_member seats with active users plus the whole-group
   role grants (C04, O02), reward_entry facts, source and recommendation with the employment and dated assignment (O04,
   D02, D03, D05, D06, D07, M01), the review policy (M01 ranges, E01 cut-offs, E02 window), the governance inputs (M05
   branch ratings, B06 exemptions, G01 budgets), reward_pat_version (B02) and reward_unit_setup (G01). The engine's
   blocking flags are not stored anywhere, so D06, D07 and M01 apply the engine's own rules (PRO-02, DATA-01/02,
   ELIG-02, DATA-03) in SQL rather than running the engine per review. A check whose fact is absent reads "Manual check",
   never a guessed result. Partial sources today: D06 checks the business case only (AIHR has no successor field yet);
   C04 checks Group Rewards, CTRO and EC (the payroll seat is checked at posting); E02's performance year is the review
   year (AIHR has no separate setting). The Eligibility & dates and Organisation & route settings of efe64e48 will
   replace these sources in later stages.

3. **Sign-off and its log.** `reward_cycle_readiness_signoff` holds one row per signed-off item; unticking deletes it.
   `reward_cycle_readiness_history` is append-only: every tick, untick and opening with the actor and time. Each change
   also writes one row of the Rewards change log (`reward_config_change`, area "preparation", item = the cycle), shown on
   Configuration › Change log ("Activity" in v42), with its co-administrator notice. Both tables have row security with no
   policy and no application grant (the 7600 pattern); the application reaches them only through the 7630 definers, so
   no access-rule text changes.

4. **The cycle open gate.** `reward_cycle.opened_at`, `opened_by`, `open_reason` (nullable). "Open the cycle"
   (`app.reward_cycle_open`) opens a cycle once: with all 34 items signed off no reason is needed; with any item open a
   written reason of 10 to 2,000 characters is required and recorded. Releasing an annual review to its first stage
   (Configuration › Review Set-up › Release to BU CEO, `changeRewardPreparation`) is refused until the cycle is opened.
   **Already-released exemption:** a cycle with another annual review already released (out of draft, a legacy review
   without checked preparation, or a released checked preparation) is treated as opened, so cycles in flight before the
   gate keep working with no data backfill. Review Set-up keeps hosting per-company preparation until the Data Centre
   stage; it is not redirected yet.

5. **Interim "Where" map.** v42's Organisation & route, Eligibility & dates, Data Centre, Matrices, Approval Matrix and
   the other target pages are built in later stages. Until then each item links, under its v42 label, to the AIHR page
   that does that work today (`REWARD_READINESS_WHERE_INTERIM`, one constant that later stages swap).

6. **Authority pending a Role permissions row.** Viewing the page, the Home card, ticking and opening require whole-group
   Group Rewards configuration: `app.reward_setup_allowed(NULL,'manage') and app.reward_actor_holds_role('gr')`
   (`app.reward_cycle_readiness_allowed`), the predicate the Rewards menu uses for Group Rewards configuration. The plan
   names a `readiness.manage` capability (default Group Rewards full); it is added with the Role permissions row in the
   Access stage, which then replaces this predicate.

## Read cost

The page and the Home card cost one transaction with one read statement; a tick or an opening costs one transaction.
Budgets are recorded in `test/reward-cycle-readiness-read-budget.test.ts` on the 71-company / 1,000-employment fixture,
where the 60-company cycle costs exactly the statements of a one-company cycle.

## Amendment, 1 December 2026: Companies tab and opening per company (boards 3d3b46d4 and 7662ab33)

Approved by the reporter on 1 December 2026 (plan revision 1 of both items). Migrations `8010_reward_company_readiness`
and `8020_reward_review_7662ab33_correction`.

**Context.** Readiness lived in two places: this Checklist (cycle-wide counts) and Review Set-up (six manual steps per
review). They could disagree, and every review created before checked preparation (`reward_unit.preparation_required`
false, migration 3701) showed "Released" with "Done before tracking began" whatever its state; on staging that was
every review. Release to BU CEO did not check approval-role coverage or PAT.

**Decision.**

1. **One per-company readiness owner.** `app.reward_cycle_company_facts` (internal, no application grant) returns one row
   per live annual review of a cycle with nine checks: PAT (confirmed for the cycle year, as B02), salary structure and
   bonus matrix (chosen and reviewed in Review Plans for the cycle year; uploaded and no-award plans need neither),
   Company CEO, BU CEO and PBP (active seats, as O02 and C04), approval roles (Group Rewards, CTRO, Executive Chairman
   and Payroll: a seat on the review, or for the first three an active whole-group or set-up grant, as C04), data
   certified (the cycle's certification is current) and data blockers (the Data check owner, `app.reward_data_issues`).
   It is set-based over the cycle: no per-company loop and no lock. The Checklist's B02, O02 and C04 review-seat counts
   are its counts (`app.reward_cycle_readiness` restated), so the two tabs cannot disagree.
2. **Companies tab.** Cycle readiness has two tabs, Checklist (unchanged) and Companies (`?tab=companies`,
   `app.reward_cycle_companies`, one statement). Columns: company, Business Unit code with its name, plan type, snapshot,
   the nine checks (a cross links to the page that fixes it and names what is missing), status (Not ready, Ready, Opened
   to Company CEO), opened on and by. Filters (Business Unit, status, company name) apply as chosen; there is no Filter
   button.
3. **Opening per company replaces the six-step release.** `app.reward_companies_open` (Open selected / Open all Ready)
   opens chosen reviews of a cycle that is open: a review whose nine checks pass opens without a reason; one with a
   failing check opens only with a reason of 10 to 2,000 characters, otherwise it is refused for that company with its
   failing checks listed. The whole request is refused only for authority or an unopened cycle. Opening sets the
   review's checked preparation to released (the gate every Company CEO reader already uses), makes a legacy review a
   tracked one, and appends a `reward_company_opening` row (who, when, reason, failing checks; no application grant). The
   command also appends each review's `reward-unit.preparation-released` notice and one Activity row naming every company
   opened. `app.reward_preparation_check_guard` admits this release only when written by the owner definer
   (`app.acting_as_owner()`); every other release path is refused. `changeRewardPreparation` kind `release` is refused
   and points to the Companies tab. The six manual confirmations and the expected release date no longer gate anything;
   saved ones stay in each review's history.
4. **Who may open.** Group Rewards, CTRO or HR Admin with Rewards configuration authority over each chosen company
   (`app.reward_config_editor`, the predicate the PAT, plan and library writes use). Whole-group Group Rewards sees every
   company beside the Checklist; any other configuration editor sees the Companies tab for the companies they configure
   (the Rewards menu shows Cycle readiness to CTRO and HR Admin holders of that authority). Company CEOs, BU CEOs and PBPs
   cannot read or open.
5. **Released means released.** A review counts as opened only when it was really opened (checked preparation released)
   or is past draft. A past-draft review with no opening record shows Opened with "Not recorded" for date and name. The
   legacy-as-released rule is removed from the Checklist's `releasedReview`, from `app.reward_cycle_release_admitted`
   and from the new opening gate. "Done before tracking began" is removed.
6. **Business Unit code.** Reward Desk readers show the Business Unit's code (for example CHCE) rather than its short
   label (GCHCE); the Companies tab shows the name below the code. The label stays on the Business Unit record.

**Deliberately unchanged.** The per-review set-up page (`/admin/rewards/review-setup/[unitId]`) still hosts the snapshot
refresh, data import, pay-window exclusions, senior plan selection (linked from Organisation & route) and budget inputs;
only its step confirmations, expected date, release and "before tracking" wording are removed, and it links to the
Companies tab. Redirecting it would have removed those editors. A draft legacy review that has not been opened keeps the
Company CEO visibility it had (`reward_unit.preparation_required` false); it reads Not ready or Ready, and opening it from
Companies makes it a tracked review. Changing that visibility for every legacy review is a separate decision that needs
a read of production first.

**Data correction (7662ab33).** Migration 8020 corrects staging review `d6c2c3f0` (2025 cycle, legacy, draft, no
decisions, one entry, the only review in its cycle): its cycle moves to 2026 and is renamed "2026 Annual Compensation
Review", its policy year becomes 2026 and it becomes a tracked review, with one system Activity row. Every precondition
is re-read with the rows locked; if any fails nothing changes, and a rerun changes nothing. On an installation without
that review it is a no-op. Read the review back after deployment.

**Owner notice before any production release.** Migration 8020 is a data correction aimed at one staging review
(`d6c2c3f0-3780-49e2-a6ba-177834d2dd0c`, tenant `11111111-1111-1111-1111-111111111111`). It ships in every package that
contains this change, so it also runs on production. There it finds no such review and changes nothing, unless a
production review with that exact id meets every precondition. Production was not read for this build; reading it
needs the owner's permission. The owner should know the correction exists, and confirm it, before any production
release that carries it.

**Read cost.** The Companies tab is one statement for the cycle; opening any number of companies is one bounded command.
Both cost the same for 60 companies as for one (`test/reward-cycle-readiness-read-budget.test.ts`).

## Amendment, 4 December 2026: the whole reward year, counted results and the window opening date (board c0d8f827)

Migration 8190 (functions only) and the Cycle readiness page.

1. **One reward year, every listed company.** The Checklist and the Companies tab read the reward year, not one cycle,
   on board 3ce28eef's year model (migration 8170): every live annual review of the year plus every company of the
   year's one company list (`app.reward_year_companies` on the Review Plans day, the companies not left out), read
   unscoped as `app.reward_org_readiness_facts` reads it, with each caller applying its own authority. The picker has
   one entry per reward year (the Review Plans years and the years with an annual review), each the year's one cycle as
   8170 owns it (`app.reward_year_cycle_of`: its recorded row, else the earliest cycle of the year holding a live annual
   review), so Cycle readiness, Eligibility & dates and Organisation & route open the same cycle with the same settings,
   seats and sign-offs; it is always shown and the page opens on the latest year. A company without a review is listed
   as "Review not created" with a link to Review Plans and only the checks that need no review (PAT, salary structure,
   bonus matrix and the three named people, from Organisation & route); it cannot be opened from Companies. Until a
   year's older per-company cycles are merged into its cycle (`app.reward_year_cycle_merge`, the separate 8170 data
   step), a review still held in another cycle of the year is counted and listed, and opened from its own cycle.
2. **Counted results.** Every live check carries its denominator: "x of n" on an issue, "n of n" when in place. With
   nothing to count it is Not applicable (grey), neither in place nor an issue, and the summary ignores it; D05 and M05
   say "no PPCH companies in this cycle". Checks on staff data (D02, D03, D05, D06, D07, M01) read each review's own staff
   list and say how many companies they covered while some have no review. There is no second copy of those rules.
3. **Ratings year.** D03 names the end of the performance year saved in Eligibility & dates, else the reward year.
4. **Window opens.** An optional `windowOpens` date in the cycle settings (`app.reward_cycle_setting_valid`: absent stays
   valid; present, before the Company CEO due date), set and cleared on Eligibility & dates. It is the one owner of the
   window opening date: the retired Review Set-up `expectedRelease` is no longer read. The Timing column counts each
   item's weeks back from it (T-0 is the day it opens) and shows the date; an item past its date (before today's Kuala
   Lumpur date) and not signed off is red. Without it the card says to set it, with a link. C01 counts companies whose
   Company CEO due date is on or before it; route dates for a company without its own calendar are the cycle's saved
   defaults. Organisation & route's timeline starts at it when set.
5. **Opening early.** "Open the cycle anyway" is a button that opens a confirmation with the number of open items and
   each live issue, and requires the reason (10+ characters) before posting. `app.reward_cycle_open`, the reason rule and
   who may open are unchanged.

**Read cost.** Still one statement for the Checklist and one for the Companies tab, the same for 72 companies (36 without
a review) as for one review (`test/reward-cycle-readiness-year.test.ts`); no budget changes.

## Amendment, 5 December 2026: D05 and M05 read the YER Branch and the rating table (boards 36a2e10b + a40dcebd)

Migration 8290 restates 8190's `app.reward_cycle_readiness` starting from its body; only D05 and M05 change.

- **D05** is now "Set the YER Branch and bonus segment for PPCH staff" (where: Data Centre · YER Branch). It counts the
  eligible people of the year's branch-factor reviews without a Data Centre YER Branch on a live (not archived) row of
  the rating table and a segment (`reward_yer_branch`). A review's own `facts.segment` no longer counts.
- **M05** counts live rows of the year's Branch performance rating table with people assigned in Data Centre and no
  rating; its total is the live rows with people. It links to Matrices › Branch factors.
- Both stay Not applicable when no review of the year is on branch factors and nothing is counted.

Read cost: still one statement for the Checklist.
