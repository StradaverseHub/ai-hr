# Reward Desk Home by role: one set-based read of the year-end reviews in scope (board 2a0572ae)

Date: 30 November 2026. Status: built for the board item owner's approved plan (item 2a0572ae, stage 1 of the
Reward Desk v42 rebuild, umbrella efe64e48); source on branch `claude/rd42-home`, not installed.

## Context

Rewards › Home (`/rewards`) showed "Reviewing Team Rewards": budget bars per plan and a short "Waiting on you" list,
read through `rewardDashboard`, which calls `listRewardReviewStatus` and then `reviewProjectionTx` once per review.
The v42 prototype Home is a company table for every role: stage, due date of the current step, headcount, whether
the company waits on the viewer, and the company form, with an off-cycle side of three cards.

## Decision

**One set-based read** (`packs/rewards/home.ts`, `rewardHome`). Two statements in one transaction, whatever the
number of companies: (1) every visible annual review in scope with its company, business unit, stage, calendar
dates, exemption, visible headcount and the viewer's roles; (2) the "being prepared" notices for the viewer, whether
the viewer holds a whole-group grant, and the off-cycle requests at the viewer's step. Visibility is the review
list's: a seat (`app.reward_roles`) and `app.reward_capability(unit,'review.view')`. No review projection, role read
or capability read runs per review. Measured by `test/rewards-home-read-budget.test.ts` on the 71-company fixture
and registered in `test/read-cost-ratchets/read-budget-registry.json` (the page was unbudgeted before).

**Current cycle.** The latest review year in view; older years stay on All reviews. "Data as at" is the latest
snapshot date among the released reviews in view; each company form shows its own.

**Business units.** Rows are grouped and ordered by the review's business unit (`reward_unit.business_unit_id`,
its label), then company, the same unit the earlier Home's picker used. Where a tenant keeps one business-unit label
per company, each company is its own group; no grouping is inferred from label names (ADR 0137). The picker (`bu`
URL parameter) filters on the server. Company CEO and BU CEO see one flat list, as in v42.

**Stage map** (`packs/rewards/home-model.ts`): draft = With Company CEO; a draft whose latest decision is a return =
Returned to Company CEO; bg = With BU CEO; gr = With Group Rewards; ctro = With CTRO; ec = With Executive Chairman;
approved and posted = Approved · to payroll; a review Group Rewards has not released = Being prepared. Colours follow
v42 (grey, amber, accent, purple for the Executive Chairman, green). Withdrawn and rejected reviews are not listed.

**Due chip.** The calendar date of the current step (`rewardStageDue`, the same rule as the review list), counted in
whole days from the HR date (`todayInKualaLumpur`). As v42 `duePill`: red when overdue ("overdue by 3 days"), amber
today or tomorrow, grey otherwise ("in 5 days"). A pack already sent to Payroll shows its payroll date.

**Headcount.** The review's own entry rule (`visibleEntry`) in SQL: never the viewer's own record; unreviewed records
for Group Rewards only; restricted (EC) records and Group EC direct reports for Group Rewards, CTRO and EC with the
restricted row; BG-confidential records not for a viewer who is only Company CEO or PBP. No count before release or
on an uploaded review awaiting its check (except Group Rewards). The DB test checks it equals the All reviews count.

**Waiting on you.** A row waits on the viewer when the viewer holds the seat of its current step (Company CEO for a
draft or returned review) and `review.decide`. The table shows a "Waiting on you" chip. Nothing waits on the PBP.

**Payroll exception (agreed in the item, differs from v42).** A viewer who is only Payroll on a review sees it once
it is approved for payroll, with the payroll date. Payroll has no Year-end / Off-cycle switch and nothing waits on it
on Home (v42), although posting stays on the Approvals board.

**Exempt tag.** The confirmed budget-cap exemption lives in `reward_governance`, readable by Group Rewards only, so
other roles see the tag only for a legacy unit-policy exemption, as on the review itself.

## Deferred and omitted

- **"Blocked · n to clear".** Blocking flags are computed by the engine when a review is read and are not stored, so
  a set-based Home cannot count them without a per-review calculation. Deferred to the Team Review stage (stored
  flags); Home shows "Waiting on you" or a dash.
- **Off-cycle cards.** Built from `rewardOffcycleDashboard` (company balances from `app.reward_offcycle_balances`,
  the viewer's requests) and the waiting read above. Omitted where AIHR has no source: the share of the post-YER
  budget, Approved and In approval amounts per mid-year / ad hoc (balances are per company, not per kind), the
  employee name, type detail and amount on request cards, and "Projected from the year-end recommendation in
  progress" (a balance exists only after posting). The cards show counts by step, the next due date and the
  requests themselves.
- **Single-company layout.** v42 shows budget cards when one company is in view; budgets move to the Budget page
  (efe64e48), so Home keeps the table.
- **Cycle readiness card.** `app/rewards/home/readiness-card.tsx` renders the figures the Cycle readiness owner
  (343ae9cf) supplies; the page passes none until that owner is wired.

## Consequences

- The old dashboard components (`app/rewards/dashboard*.tsx`, `offcycle-dashboard.tsx`) are no longer used by Home and
  remain for the interim Budget and Off-Cycle pages.
- Raising a recorded Home budget needs a note here.

## Amendment, 5 December 2026: reward year and "Data as at" (board 182c7136)

- Home opens on the current reward year (the HR date owner's year when it has reviews in view, else the latest) and
  offers a Reward year filter (`year` URL parameter; picking a year clears the business-unit and company picks).
- The Companies table gains Reward year and Data as at: "31 Dec 2026 · Provisional" with the hover note "Using data as
  at [the review's data date]; final data will be taken as at 31 Dec 2026", and "31 Dec 2026 · Final" once the 31
  December data is taken (`packs/rewards/data-sync-model.ts`, nightly sync in the Data Centre ADR). A year that ended
  before the sync shows the review's own data date. The header reads "Data as at 31 Dec 2026 (provisional until then)".
- The year's state rides on the existing second statement (`app.reward_year_data_states()`), so Home is still two
  statements (`test/rewards-home-read-budget.test.ts` unchanged).
- Every column of the Companies table sorts (`sort` and `dir` in the URL, as Approvals; a sorted table is one flat
  list, empty values last). Export downloads the table in view to Excel (`app/rewards/home/export/route.ts`: the same
  Home read, scope, business unit, year and sort, through `makeWorkbook` as the sibling Rewards exports; no pay figure).
- A review the final data or a late "Refresh 31 Dec data" changed is flagged "Updated to 31 Dec data – N people
  changed" (with "approver to accept" while its approver must accept it), read by `app.reward_data_update_flags` in the
  same second statement. Approvals (List) shows Reward year and Data as at as sortable columns and the same flag (it
  rides the Home read); the Matrix shows the flag under the company. Off-Cycle requests show "Budget year 2027 · Data
  as at 12 Mar 2027" (the request's own data date, read in the existing request statement).
