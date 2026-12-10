# Reward Desk v42: Budgets & limits, Exemptions, Rules, Approval Matrix and Access (boards ce856fee, efe64e48, f156ce40)

Date: 30 November 2026. Status: built on branch `claude/rd42-limits` (stage 2 of the Reward Desk v42 rebuild, base
92ed7f9d7f); not merged, not installed. Owner plans: ce856fee (Budgets & limits, Exemptions), efe64e48 (umbrella page
map: Rules, Approval Matrix, Access) and the Access / Approval Matrix parts of f156ce40.

## Decisions

1. **One owner for limits stays `reward_limit_version`.** Configuration › Budgets & limits (`/admin/rewards/budgets-limits`)
   is v42's cfg 'limits' view over the reward year's Limit Controls version ([2026-11-12 ADR](2026-11-12-rewards-limit-controls.md)).
   It edits only the 13 values v42 shows (`rewardBudgetsLimitsKeys`); every other key and every Block/Warning/Exception
   type keeps its saved setting. "Reset budgets and limits to default" restores the shipped value and type of those 13
   keys as a new version. Both go through the 60f1fdcd seam (server summary, reason, digest when a released review is
   reached, one `reward_config_change` row, area `limit`, actions `saved` / `reset`). `/admin/rewards/limit-controls`
   redirects (keeping `year`); the reviews-in-route panel (explicit re-apply) and the version history stay below v42's
   cards.
2. **Successor grade is a versioned key.** `promotion.successorFrom` (grade, default JG 16, type Block, not editable)
   joins the inventory. Versions saved before it existed omit it and read the baseline (`rewardLimitKeysAddedLater`), so
   every existing version calculates exactly as before. The Team Review lane (6cf6ad1c) enforces it (PRO-04) by reading
   `rewardLimitsForUnitTx(...).values['promotion.successorFrom']`.
3. **Target bonus months stay with company PAT.** The PAT owner (`reward_pat_version`, Organisation & route, ae15b9d4)
   already holds each company's target months; a second copy in the limit version would be two owners of one fact. The
   Bonus budget card shows the group default (2.00 months, the PAT owner's default) and the companies whose active PAT
   for the year differs, read-only with a link to PAT inputs. Deviation from the ce856fee build note ("company target
   months differences as versioned columns"), recorded here; the add button v42 shows is therefore on the PAT page.
4. **Exemptions have their own owner: `reward_budget_exemption` (migration 7980).** One row per company and year-end
   cycle: active flag, reason (10–2,000 characters, required to exempt and to remove), revision, who and when. RLS on
   with no policy and no `ai_hr_app` grant (7600/7630 pattern); reached only through four definers:
   `app.reward_budget_exemption_page(cycle)` (one statement for the page; Limit Controls access),
   `app.reward_save_budget_exemption(...)` (Limit Controls edit authority, never while viewing as, optimistic revision,
   per-company advisory lock), `app.reward_unit_budget_exemption(unit)` (the calculation read, authorized like
   `app.reward_unit_limit_version`: any seat on the review) and `app.reward_rules_page(cycle)` (decision 6). The
   command writes one `reward_config_change` row (area `exemption`, actions `exempted` / `reason-changed` / `removed`).
   `company_id` has no foreign key of its own (core/company-refs.ts unchanged); the save admits only a company with an
   annual review in the cycle.
   - **Earlier exemptions.** The review-level exemption in `reward_governance.state.exemption` (and a legacy
     `policy.exemptReason`) still applies to a company with no row here, so nothing saved changes outcome. A row here,
     active or removed, decides for that company. The page lists earlier exemptions (Group Rewards readers) and
     "Remove" ends them explicitly. The unit page's own exemption form (Team Review lane) should be retired in favour
     of this page.
   - **Reviewers now see the exemption.** Before, a non-Group-Rewards reviewer's calculation ignored a governance
     exemption (`exemptReason:''` on the public projection), so a BU CEO's submission still blocked. The owner's
     definer is readable by every seat on the review, so the BU CEO's checks now match Group Rewards'.
5. **Engine change is the exemption outcome only.** `limits.budgetExemption ?? !!policy.exemptReason` decides
   exemption; an exempt company's pool (POOL-03) and bonus-cap (BUD-01) blocks become CFG-01 notes; every other flag,
   amount and budget is unchanged (test/reward-desk-limits-model.test.ts). A final PAT pool still blocks over the cap
   (2026-11-12 limit-controls ADR, kept). `service.ts` multiplier and lump-sum previews read the same value.
6. **Rules is v42's Rules view on real values.** `/rewards/rules` shows v42's 34 rules in seven categories with the
   cycle's limit values (the year's version, else the baseline) and eligibility dates. Visible to Group Rewards, CTRO,
   EC and the PBP team, each narrowed by the Role permissions row "Rules" on the cycle's reviews; Company CEO, BU CEO,
   Payroll and HR Admin get "You don't have access" (v42 shows Rules to those four roles only). This supersedes, for this
   page, the 2026-11-12 rule that reviewers see rules without values: the PBP team now sees limit values as v42 does.
   No pay figure is read.
7. **Approval Matrix is derived, not stored.** `/admin/rewards/approval-matrix` renders v42's legend, rows and notes from
   `packs/rewards/approval-matrix-model.ts`, which derives each cell from the annual route and `offcycleRoute` (mid-year,
   ad hoc with the JG 22 Executive Chairman threshold, BU CEO-originated requests, budget exceptions). "Can override"
   follows the live grid (CTRO / EC "Change figures at their step"). Nothing on the page is editable: the approval order
   is fixed, and access types are changed on Access › Role permissions. Where AIHR's enforced route differs from v42 the
   page shows AIHR's (a budget exception is raised by the BU CEO; mid-year and ad hoc have no CTRO/EC override). Readers:
   whoever may read the Role permissions grid.
8. **Access is restyled on its existing owners.** Role permissions: v42 column order, role headers with holder counts,
   rows grouped by process (Scope and route, Apps they see, Year-end cycle, Off-cycle reviews, Configuration, Data,
   Governance) with v42 labels and v42 cell colours; catalogue, defaults, options, locks, self rule, two-person custody,
   save bar, versions and requests are unchanged. Users: one line per user and role (scope, extra pages, status, View
   as) from review seats, whole-group grants and personal pages, with the coverage banner; the seat editor, whole-group
   roles and personal pages stay below it unchanged. The old "Approval role coverage" tab is the Users tab's coverage
   detail.

9. **v42's remaining grid rows (migration 8000).** The catalogue gains offcycle.view, budget.view, activity.view,
   datacentre.view, readiness.manage, eligibility.manage, approvalmatrix.view, override.annual and override.midyear, each
   defaulting to v42's level for the role (the ceiling; narrower options only), in TypeScript
   (`packs/rewards/access-policy-model.ts`) and SQL (`app.reward_role_default_level`, `_level_options`,
   `app.reward_role_permission_locked`), with the parity test unchanged in shape. The configuration pages that already
   had a row keep it instead of a duplicate: Organisation & route = plans.manage + pat.manage, Matrices = bonus.view +
   salary.view, Budgets & limits and Exemptions = limits.view, Data check = data.check. Payroll's Activity level shows as
   "Approvals only". Read today: Cycle readiness (`app.reward_cycle_readiness_allowed()` also needs readiness.manage at
   Full; the menu's readiness fact calls that function), the Approval Matrix page (approvalmatrix.view at View only or
   more) and its "Can override" marks (override.annual for year-end; override.midyear for mid-year and, as v42 marks it,
   the Executive Chairman on ad hoc rows). offcycle.view, budget.view, datacentre.view, activity.view and
   eligibility.manage exist in the grid for the Off-Cycle, Budget, Data Centre, Activity and Eligibility & dates pages to
   read; no override command exists yet (the Team Review lane records CTRO overrides). The Approval Matrix page's extra
   level read raised its recorded budget (see test/reward-desk-limits-read-budget.test.ts).

## Not in this change (reported to the integrator)

- f156ce40 standing scope grants (`reward_scope_grant`), the leaver sweep, the immutability triggers and the Activity
  page (Team Review lane).
- Menu lines, Quick actions and `REWARD_READINESS_WHERE_INTERIM` (integrator-owned files).

## Amendment, 2 December 2026: Access › Users finished (boards b47378d2 and 5785648f)

Owner-approved plan b47378d2 (migrations 8100 and 8110). One owner per fact:

- **Company CEO and BU CEO** are owned by Organisation & route (`reward_org_seat`). Their Reward Desk access is a
  projection: `reward_member` rows with `source='org_route'`, written only by `app.reward_access_project` in the same
  transaction as the seat change (`app.reward_org_seat_set`), onto the cycle's open annual reviews (draft and on the
  route; approved, posted and closed reviews keep the people who acted on them). The login is resolved through the
  employment, the person and that person's single unarchived sign-in, never email; none or several is a coverage gap.
  Nobody names themselves (the Access self rule).
- **PBP, Payroll and the BU CEO's authorised proxy** are standing scope grants (`reward_scope_grant`: whole group or
  companies; Business Units for a proxy, who covers the BU CEO named in Organisation & route and needs an end date;
  Active / Inactive / Revoked), saved by `app.reward_scope_grant_save` (authority: full set-up rights for the whole
  group, otherwise access management of a review of every company touched; never one's own access; the last eligible
  holder of a required role on an open review cannot be removed: "Add a replacement first"), projected with
  `source='scope_grant'`, logged in Activity (`reward_config_change`, area `access`, the grant as its item) and
  announced to co-administrators. Nobody gets wider access automatically.
- **Whole-group Group Rewards, CTRO and Executive Chairman** stay in `reward_group_role_grant` (2250), granted by a group
  administrator, never to oneself, from the same table and form; their last-holder guard and their Activity row belong
  to board 44c00a5d inside `app.reward_save_group_role`.
- Old per-review seats (`source='access'`) are history: shown as "one review (old set-up)", removable through the
  reviewed access batch, never edited. Access writers never change a projected row (`reward_member_source_guard`).
- **Leavers**: the nightly maintenance pass (`scripts/review-sweep.ts`, owner connection, no new bulk-job kind) calls
  `app.reward_access_leaver_sweep`: a leaver's scope grant turns Inactive (kept, with a system domain event) and every
  open cycle is re-projected; read-time suspension stays as defence in depth. Whole-group grant holders who leave stop
  counting at read time (`app.reward_group_person_eligible`); their table is not written by the sweep.
- **The move from review-by-review access** is a separate, verified data step (`scripts/rewards-access-backfill.ts`,
  `app.reward_access_backfill`, 8110): dry run by default; applying names a consistent Company CEO / BU CEO in
  Organisation & route, writes PBP / Payroll / proxy grants for the companies held today, records conflicts in
  `reward_access_backfill_conflict` (shown on the Users banner) and re-reads the plan as its verification.
- **Screen**: one user table in route order (revoked last) with an inline Add / Edit form, a coverage banner by company
  and Business Unit (Group Rewards, CTRO, Executive Chairman and Payroll checked once for the group), waiting requests
  only when something waits. Removed: the whole-group roles form, the per-review Add access editor and its coverage
  boxes, the Approval role coverage detail, the Extra page access form (now a field of the user form), the second copy
  button, the Manage setup permissions link and the Review activity tab (Activity is in the menu).

## Amendment, 2 December 2026: one grant store for Group Rewards, HR Admin and CTRO (board df0567ea)

Owner-approved plan df0567ea (migration 8120). Supersedes the "whole-group roles" bullet above.

- **One store.** `reward_group_role_grant` is the only owner of whole-group Group Rewards, HR Admin, CTRO and Executive
  Chairman grants. It gains `valid_from`, `valid_to`, `reason` and `created_by` (NULL on grants that predate them: from
  the start, open-ended) and the role `hr_admin`. A grant counts only while it is active and within its dates on the HR
  date (`app.reward_current_group_roles`, `app.reward_config_group_rewards_reachable`, `app.reward_group_coverage_roles`).
- **HR Admin granted here is Rewards-only.** It feeds `app.reward_current_group_roles()` and so the full set-up rights
  predicate `app.reward_full_config_admin()` (8050) and the HR Admin row of Role permissions; it never writes
  `role_assignment`, login, group administration or HR record access. People who hold HR Admin for the whole group in
  Security Center keep their Rewards rights and are listed read only "from Security Center".
- **The move.** 8120 copies every group-wide `reward_setup_grant` row (Manage setup permissions), active or not, into the
  store in one set-based statement with the same person, role, dates, Active setting, reason and creator; rows of one
  person and role merge (active ones first: earliest start, latest or open end); an existing active whole-group grant
  keeps winning. The moved setup rows turn inactive (history) and one system Activity row per tenant lists the moves
  with their source ids. Company-scoped setup grants are not widened: they are listed "(old set-up)" and can be edited to
  Whole group (`app.reward_group_grant_save` with the old grant's id: the old grant ends in the same transaction) or
  revoked (`app.reward_setup_grant_retire`). The application role keeps only SELECT on `reward_setup_grant`; the
  readers that still union both stores keep working until the old company-scoped rows are gone (follow-up: remove the
  `reward_setup_grant` branch from `app.reward_actor_holds_role` and its siblings).
- **Who grants.** Group Rewards, HR Admin and CTRO: a holder of any of the three for the whole group, or a group
  administrator (`app.reward_full_config_admin()`); Executive Chairman: a group administrator. Never oneself (the same
  login or another login of the same person). Everyone else sees the three roles greyed out.
- **One last-holder guard.** 8070's trigger (`app.reward_full_config_last_holder_guard`) now applies one rule per role and
  to dates: the last current live holder of Group Rewards, CTRO or HR Admin cannot be revoked, switched off, given an end
  date before today or a start date after today ("You are the last active Group Rewards holder. Add another holder
  first."). A live platform group-wide HR Admin counts as an HR Admin holder; a holder whose login already ended is no
  loss. Group administrators and other roles do not count for Group Rewards: review creation needs a current whole-group
  Group Rewards (5785648f).
- **Activity.** Every grant, edit and revoke writes exactly one `reward_config_change` row (area `group_role`; actions
  `granted`, `edited`, `revoked`; before and after; the reason) and the domain event, also through the 8070 writer
  `app.reward_save_group_role`, which now delegates to `app.reward_group_grant_save`. Co-administrators get the notice.
- **Page.** `/admin/rewards/setup-access` (Manage setup permissions) is removed; the address redirects to
  `/admin/rewards/access?tab=users`.
- **b47378d2 follow-ups in the same migration.** Clearing or changing a Company CEO / BU CEO in Organisation & route is
  refused when an open review of that scope would be left without one ("Add a replacement first"), as scope grants are.
  Stale access requests lapse in the nightly pass (`app.reward_access_lapse_sweep`, owner only, from
  `scripts/review-sweep.ts`); the Access page read no longer writes and shows a stale pending request as lapsed.

## Amendment, 8 December 2026: Rewards access has one owner (board 6b85f06a)

Migration 8890; see [2026-12-08-rewards-access-single-owner.md](2026-12-08-rewards-access-single-owner.md). Amends the
df0567ea amendment above:

- **HR Admin granted here is Rewards-only** stays, and is now the only HR Admin in Rewards: people who hold HR Admin in
  Security Center no longer keep Rewards rights and are no longer listed "from Security Center". HR Admin (Rewards) may
  also be given for named companies (`reward_scope_grant`, role `hr_admin`, no cycle).
- **Who grants:** Group Rewards, HR Admin (Rewards), CTRO, Executive Chairman and the Group ER contact are granted by a
  holder of full set-up rights; a group administrator may only name the first Group Rewards person while none exists.
- **One last-holder guard:** a live platform group-wide HR Admin no longer counts as an HR Admin holder.
- Security Center administrators who had Rewards access only through their role are listed once as Pending confirmation;
  Group Rewards keeps (as HR Admin (Rewards)) or revokes each.
