# Reward Desk v42 Off-Cycle, Analytics and Budget

Date: 30 November 2026. Status: built for the board item owner's approved plan (umbrella efe64e48, stages 3 and 4 of
the Reward Desk v42 rebuild); source on branches `claude/rd42-offcycle` and `claude/rd42-analytics-budget`, not
installed. Supplements docs/adr/2026-11-30-reward-desk-v42-presentation.md (decision 5: the interim Budget page).

## Off-Cycle (board 606b13aa, stage 3)

Amends [the off-cycle company balance ADR](2026-11-12-rewards-offcycle-company-balance.md) (b945f0cc). Its money rules
are unchanged: one balance per company and cycle computed by the database, drafts hold nothing, OC-11 blocks a request
above the available balance unless it is a budget exception (ad hoc only, reason of at least 30 characters, route BU CEO
→ Group Rewards → CTRO → Executive Chairman, returned to the BU CEO), the 1 October – 31 January freeze for submission
and approval, the 10% / 30% limits and the promotion increment from the year's Limit Controls, no salary reduction.

**Page.** `/rewards/offcycle` is v42 `offcycle()` with the approved mockup: "Off-Cycle Reviews", the v42 description,
company chips, "Add mid-year recommendation" (Company CEO) and "New ad hoc request" (Company CEO and BU CEO), the
off-cycle balance card (post year-end budget, approved and in approval, balance left, % committed, a line per company),
then Waiting on you, Mid-year sets (one row per company, "Not started" for the Company CEO's companies without one) and
Ad hoc requests grouped by business unit, each with type, route strip, effective date, amount, status, due chip and
"holds MYR x" / "holds nothing" / "MYR x over balance". Sheets open in place from the URL: `?request=` (ocSheetView),
`?set=` (mySheetView), `?new=adhoc|midyear` and `?edit=` (the raise sheet). Group Rewards opens Off-Cycle and sets the
mid-year window on this page (the year form moved from `/rewards/offcycle/settings`, unchanged: Review before saving,
reason, one change-log row). `/rewards/offcycle/settings` and `/rewards/offcycle/new` redirect to the page. Strings are
the new `rewardDeskOffcycle` namespace in all six locales.

**Read.** `packs/rewards/offcycle-desk.ts` reads in three statements whatever the number of companies: the open
off-cycle year with the viewer's configure and raise facts; `app.reward_offcycle_balances`; every off-cycle request of
the year in scope that the viewer holds a seat on (`app.reward_roles`, `review.view`), with its entries, the
`visibleEntry` facts, its latest decision and its company's off-cycle SLA days. The subject of a request is excluded in
SQL. Amounts come from `calculateOffcycle` in memory; "over balance" is the engine's `remainingCents`. Drafts are listed
to the seat that prepares them, Group Rewards and the creator; a viewer who is only Payroll lists nothing (v42); the PBP
reads requests past draft. Waiting on you: the request is at a step the viewer holds with `offcycle.decide`, or returned
to the viewer's seat with `offcycle.raise`. Due dates follow v42's SLA (BU CEO 5 days, Group Rewards, CTRO and EC 3,
returned 5) from the step's decision date, or the company calendar's `offcycle_*_days` when set. Measured by
`test/reward-desk-offcycle-read-budget.test.ts` on the 71-company fixture (alpha-focused-checks runs 46385903228 and
46389240831): 3 transactions and 8 statements for every persona and scope, the same for 71 companies as for one; Group
Rewards 4 and 11 (its own off-cycle settings read). The raise sheet's figures cost 1 transaction and 3 statements, its
person list 1 and 2. A
sheet reads its one request through the review owner (`getRewardUnit`).

**One sheet raises a request** (`createOffcycleRequest`). The service resolves the person's posted annual review of the
open off-cycle year for the company (no review chooser) and reuses every `createOffcycleReview` check. An increment is
`meritBp` with a reason category (v42 OC_REASONS stored as codes: retention, market, role, equity, other); a promotion is
the new grade with `promotionBp` and the role change summary. The raise sheet's live figures (`previewOffcycleRequest`)
are the off-cycle engine's against the database balance, read-only: new monthly salary, compa-ratio and range position,
cost for the rest of the year (monthly increase × calendar months from the effective month to December, integer cents,
`offcycleCostRestOfYear`), balance before and after, checks and route. Group Rewards' preview uses the year's Limit
Controls; other seats cannot read `reward_limit_version`, so their preview uses the baseline and says the request is
checked again; the saved request and its submission use the year's version through `app.reward_offcycle_limit_version`.

**One mid-year set per company and cycle.** "Add mid-year recommendation" appends to the company's set (created on the
first recommendation) under the company lock (the posted annual reviews in id order). Migration 7820 adds a BEFORE INSERT
trigger refusing a second mid-year set that is not withdrawn or rejected, serialized by a transaction advisory lock; it
checks new rows only, so a company that already holds more than one set keeps them and new recommendations join the most
recent. The staging/production count of existing sets was not run by this lane (no installation access); the trigger was
chosen because it is safe either way. Only a set being prepared takes additions (Company CEO or Group Rewards); "Remove
from set" goes through the definer `app.reward_midyear_remove_entry` because `ai_hr_app` holds no DELETE on
`reward_entry`. Each addition and removal is a `reward-unit.recommendation-added` / `-removed` event.

**Per-recommendation effective dates.** `reward_entry.recommendation.effectiveFrom` (optional; absent = the request's
`policy.effectiveFrom`, so existing rows are unchanged). The year-end exclusion is evaluated per recommendation. Posting
a mid-year set posts each salary row on its own date; a promotion (Job Grade is undated) posts only on its own day, so
it waits, the set stays approved and a `reward-unit.posted-partial` event lists what was posted; a later posting skips
recommendations already enacted (`enactedCompensationId`) and marks the set posted with the last one.

**Route fixed at submission.** Submission pins the Executive Chairman threshold in `reward_unit.offcycle.ecFromGrade`
(kept out of the approval digest, like `yearEndExclusion`); `offcycleRoute` uses it for submitted requests and
`OFFCYCLE_EC_GRADE` (22) for drafts until Organisation & route (ae15b9d4) owns the setting. A return clears the pin.

**Role change summary.** One summary per promotion (`recommendation.roleChange`: current role, new role, what changes,
new in the role), written by the requester. The raise sheet can compare two pasted job descriptions with the
deterministic `compareRoleDescriptions` in the browser to pick out the changed lines; the text is never sent or stored
(ADR 0099) and no model drafts the summary (no provider contract exists for job descriptions). OC-07 accepts the summary
(new role and at least 30 characters of change) or, for older requests, the two legacy summaries.

**Acknowledgement record.** The approve-time gate is unchanged; an approval that confirmed reading the role change
summary is kept on the decision (`reward_decision.role_summary_confirmed`, migration 7820, NULL on every existing row)
and in the routed event payload, and the sheet's history shows "confirmed reading the role change summary".

**Not built in this stage.** The BU CEO adding direct reports to a mid-year set while it is with them (v42 "Add direct
report"): the existing rule keeps BU CEO-originated requests ad hoc only. Changing a draft's budget-exception reason after
it was saved (raise a new request instead). The successor box (year-end only, 6cf6ad1c). The JG 22 threshold and the
blocked window as settings (ae15b9d4, 08405a0f): constants until those owners ship. `/rewards/[unitId]` for an off-cycle
request still opens the earlier review page (another lane owns that file): the integrator should redirect
`unit.kind!=='annual'` to `/rewards/offcycle?request=<id>`, and the Approvals board should link there.

## Analytics

**Page.** `/rewards/analytics` is v42 `analytics()`: title Analytics and the v42 description, the tabs "Salary before
and after" and "Bonus payout", the v42 frame head (Business unit picker, company chips with the visible headcount,
"Showing: … · n companies · Year-end review …"), the KPI cards, "Range position, before and after", the pay-positioning
tables by job grade and by talent rating (headcount pre → post, average increase and compa-ratio after by starting
position, promotion and non-promotion), the bonus grid by job grade × performance rating (average months, exception
practices, blockers, pay mix), the four bonus charts (months by performance rating, spread of months, pool utilisation
by company, months by grade band) and the Breakdown table with "Break down by" Company / Grade band / Talent rating /
Performance rating / Department. Strings are the new `rewardDeskAnalytics` namespace in all six locales.

**Figures.** Unchanged owner: `packs/rewards/analytics.ts` and `analytics-model.ts`, which take every figure from the
review engine through `rewardAnalyticsProjection`, with the same visibility (analytics.view per review, uploaded reviews
in their own check state, protected BU CEO direct-report totals in the headline only). Two presentation rules follow
v42: grade bands are H (non-exec), JG 12–15, 16–19, 20–21 and 22+ (JG 22 and 23 were separate bands), and the Company
breakdown names the company (with the business unit only when a company has more than one review in view). The PDF and
Excel exports keep working from the same report and digest.

**Removed chrome** (v42 has none): the business-group and review-unit chip rows, the review-cycle and uploaded-awards
selectors (the URL parameters still work; the default is the latest review year with uploads included), the
Monthly/Annual switch (the `basis` parameter still works) and the 45-second auto-refresh.

**Read cost (honest).** The analytics owner still projects every review in view (one review projection per company
review, through the engine), so Analytics is not flat in the number of companies. On the 71-company scale fixture it
costs 4 transactions and 2,269 statements (40 for one company; CI run 46375726089), recorded in
`test/reward-desk-interim-pages-read-budget.test.ts` and the read-budget registry; no "no wider than one company" claim
is made. Making Analytics set-based needs the same batching as Budget below for the
analytics rows (department, protected totals) and is left for a later change.

## Budget

**Page.** `/rewards/budget` (Quick actions only, as v42) is v42 `budAll()`: the frame head, three KPI cards (Salary
increase · standard plan, Bonus · standard plan, JG H plan · own budget), the Salary increase / Bonus switch and the
per-company tables with Standard plan and JG H plan blocks and totals. Salary: eligible payroll, then merit, promotion,
special adjustment and total, each as % of eligible payroll with the monthly MYR amount, red when over that pool; the
plan heading names the pool percentages when every company in view uses the same ones. Bonus: bonus pool, standard
bonus, individual adjustment (increases − reductions), lump sum, utilised and % of pool, banded as v42 (amber under the
under-use line, green to the pool cap, purple when over but exempt, red otherwise) with each review's own Limit Controls
values. A company name opens its review. Strings are the new `rewardDeskBudget` namespace in all six locales.

**Who.** Group Rewards, CTRO, Executive Chairman and the PBP team (v42's Quick actions entry; the menu answer already
offers it only to them). Server check: the first statement of `rewardBudget` reads
`app.reward_actor_holds_role('gr') or …('ctro') or …('ec') or …('pbp')`; anyone else gets Not found. The companies
listed are the annual reviews in scope where the viewer holds one of those four seats and `review.view`; a person who is
Company CEO in one company and PBP in another sees only the second.

**Set-based read** (`packs/rewards/budget.ts`, replacing the interim `rewardDashboard` reader that projected each
company's review: 2,328 statements at 71 companies). A fixed number of bounded statements in one transaction:
(1) the seat check and the "being prepared" notices; (2) the annual reviews in scope with roles, release and upload
state; (3) for the released reviews of the year in view: governance state (Group Rewards' row security) and public
snapshot, the confirmed Limit Controls version (`app.reward_unit_limit_version`), Group EC direct reports and the
viewer's restricted and Senior levels; (4) their entries; (5) their Senior plan awards. The deterministic engine
(`calculateRewards`) then runs in memory per review. **Choice:** the engine runs per review in memory rather than
reading stored budget columns, because AIHR stores no per-review salary-pool usage or bonus utilisation (only
`reward_unit.funding_cents` after posting and the governance pool inputs); the in-memory run uses exactly the inputs
`annualRewardCalculationTx` builds, now through one shared pure function `annualRewardCalculationInputs` in
`packs/rewards/service.ts`, so the figures equal the review's own (asserted against `getRewardUnit` for Group Rewards,
CTRO, Executive Chairman and PBP in `test/reward-desk-budget-db.test.ts`). No database statement runs per company.

**Visibility.** As the earlier Budget reader: released reviews only (a review Group Rewards has not released is listed
as being prepared); a review with an uploaded award file, or holding a record the viewer may not see other than a BU
CEO direct report counted in aggregate (for example the viewer's own record, an EC-plan record, or a concealed Senior
plan record), is withheld whole with a one-line note. Budget shows no person.

**Read budget.** 3 transactions and 10 statements for every persona on the 71-company scale fixture (CI run
46375726089), recorded in `test/reward-desk-interim-pages-read-budget.test.ts` (lowered from 5 and 2,328), with the same
person measured over 71 companies and over one company and asserted no wider.

**Not built from v42.** The single-company Budget detail in v42 reuses the Team Review salary and bonus sections (owned
by the Team Review stage); with one company in view this page shows the same tables for that company. The "Bonus budget
by company" PAT table is part of v42's company form, not of `budAll`, and is not on this page.
