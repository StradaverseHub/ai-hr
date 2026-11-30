# Reward Desk v42 Off-Cycle, Analytics and Budget

Date: 30 November 2026. Status: built for the board item owner's approved plan (umbrella efe64e48, stages 3 and 4 of
the Reward Desk v42 rebuild); source on branches `claude/rd42-offcycle` and `claude/rd42-analytics-budget`, not
installed. Supplements docs/adr/2026-11-30-reward-desk-v42-presentation.md (decision 5: the interim Budget page).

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
