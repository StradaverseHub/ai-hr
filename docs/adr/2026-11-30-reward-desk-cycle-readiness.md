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
