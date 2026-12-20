# Reward Desk v42 presentation

Status: stage 1 candidate (boards f25224d0, 2a0572ae, 343ae9cf under umbrella efe64e48), pending hosted checks,
rendered acceptance per role and staging. This record grants no deployment authority.

## Context

Reward Desk v42 (`Reward-Desk-offline-v42.html`, attachment 57aeb26c on board efe64e48) is the agreed prototype for the
whole Rewards module. It replaces the presentation decisions of earlier rounds where they conflict. The owner approved
a staged delivery, each stage checked on staging: (1) menu, bell and Quick actions, Home and Cycle readiness; (2) the
Team Review company form with Approvals and Activity; (3) Off-Cycle; (4) Analytics and Budget; (5) the remaining
Configuration pages. Three agreed exceptions to v42: figures are real AIHR data; Payroll's Home lists only packs approved
for payroll; no PIP or ER lines reach the Company CEO.

## Decisions

1. **Supersedes** the presentation parts of `rewards-short-dashboard.md` (the landing page's budget bars and short
   Waiting list), `2026-11-08-rewards-configuration-presentation.md` (menu names and order) and the per-company
   release presentation of `rewards-unit-preparation.md` (replaced by Cycle readiness, `2026-11-30-reward-desk-cycle-readiness.md`).
   Their confidentiality, scope and native-owner rules stay in force.
2. **Names.** The module is displayed as Reward Desk. Stored role codes do not change: `bu` is displayed as Company CEO
   and `bg` as BU CEO, in every Reward Desk namespace and the Rewards assistant workspace, in all six locales, and in the
   two server-side role label lists (`packs/rewards/coverage.ts`, the Access seat summary). Text that earlier migrations
   store or build in SQL (for example configuration change summaries already written) keeps its wording; it is history.
3. **Menu.** `packs/rewards/index.ts` declares the v42 lines in v42 order: Managing rewards (Home, Approvals, Off-Cycle,
   Analytics, Activity) and Configuration (Cycle readiness, Organisation & route, Data Centre, Rules, Matrices,
   Budgets & limits, Access). A v42 line whose own page is built in a later stage opens the current page that does that
   work (Organisation & route: Review Plans, with PAT Inputs as an owned subpath; Data Centre: Salary Structures, with
   history upload and promotion nominations; Matrices: Bonus Matrices; Budgets & limits: Limit Controls; Activity: the
   change log, placed under Managing rewards; Off-Cycle: the existing off-cycle view at `/rewards/offcycle`). Lines
   without any page yet (Eligibility & dates, Exemptions, Approval Matrix) appear with their stage. No page is lost:
   All reviews, Promotion nominations, Reward history upload, PAT Inputs and Review Set-up are owned subpaths of the
   line that will absorb them and are Quick actions entries. *Amended by decision 9 (board ab2ec873).*
4. **Who sees a line** is `rewardMenuDestinations` (pure rule `rewardMenuFromFacts`), read in the same single statement
   as the page-access list. It cuts v42's seats from the pages the viewer may open: a line never appears for a page the
   viewer cannot open, and the page-access list (`rewardNavigation`, used by page guards) is unchanged. Company CEO and
   BU CEO: Home, Off-Cycle, Analytics. Group Rewards, CTRO, Executive Chairman: add Approvals and Activity (Activity
   where the change log already opens for them). PBP team: Home, Approvals, Off-Cycle, Analytics. Payroll: Home,
   Approvals. Configuration: Group Rewards every line it may open; CTRO, Executive Chairman and PBP team Rules only. A
   company-scoped HR administrator, not a v42 seat, keeps the configuration lines it may open. Access edits change the
   menu, Quick actions and bell together because all three follow the same answers.
5. **Quick actions.** Packs may declare `commandEntries` (APPS / RULES); the shell resolver filters them with the
   pack's menu answer and the command bar shows them under v42's headings. Budget ("Pools, bonus budget and multiplier
   by company") is offered to Group Rewards, CTRO, Executive Chairman and the PBP team. Until the v42 Budget page
   (stage 4), `/rewards/budget` shows the year-end pool and bonus budget figures that the earlier landing page carried,
   with the same reader and visibility; that reader still projects each company's review and is replaced in stage 4.
6. **Bell.** Reward Desk tasks in the existing Task tab use v42 wording: "<Company> is waiting on you" or
   "<Company> was returned to you", the review on the second line and the due chip of the step it waits at (from the
   company's reward calendar). Company and due date are added to the owner reads and to the one-statement account task
   bundle identically. Blocking and exception counts ("4 blocking flag(s) to clear first") need stored flags and come
   with the Team Review stage; the engine computes flags at read time today and no per-unit loop is added for them.
7. **Due chip.** `packs/rewards/due-model.ts` (re-exported by the pack index) counts calendar days from the HR date
   owner's Kuala Lumpur day: red once overdue, amber today and tomorrow, grey otherwise (v42 dueInfo).
8. **No link rows under page titles** for the pages rebuilt in this stage; navigation is the menu, Quick actions and the
   bell. Earlier pages keep their own tabs until their stage rebuilds them.

9. **Old pages removed and redirected (board ab2ec873, amends decision 3).** All reviews repeated the Approvals board
   and is removed: `/rewards/reviews` (and the review-list filters on Home) open Approvals in List view with the same
   filters (company → `co`, business unit or business group → `bu`, cycle, stage, waiting, plan). What only All reviews
   did moves into that List view: a cycle picker for earlier cycles, "Show finished, cancelled and unreleased reviews"
   (posted, rejected, cancelled and unreleased drafts, read set-based with keyset paging by
   `rewardApprovalsOther` in `packs/rewards/team-review.ts`; stage and headcount only, no per-review figures), the
   review-plan filter used by Review Plans' "Open created reviews", and Group Rewards' row actions (view settings, edit
   deadlines, cancel, delete an unused draft) gated as before by the companies the viewer maintains. The whole-group
   review plans summary moves beside Organisation & route's Review Plans link, in that page's single statement.
   Promotion nominations becomes the Promotions view of Approvals (`/rewards/approvals?view=promotions`, the same paged
   reader), shown to whoever could open the page (Group Rewards with the Promotion nominations row by default);
   `/rewards/promotions` opens it with company, year and page. The Review Set-up list opens Cycle readiness; each company's
   set-up page stays and the Senior plan card links to each company's Senior step. PAT Inputs keeps what Organisation &
   route does not offer (batch draft and confirm, version history, forecast, target months, import, export) and stays an
   owned subpage opened from Organisation & route, with a link back. Review Plans stays an owned subpage (the owner of
   bonus structure, business unit and senior plan). None of these is a menu line or a Quick actions entry; Reward
   history upload stays a Quick actions shortcut into Data Centre. Every redirect reads nothing; the destination applies
   its own guard, so a viewer without access is refused there and nothing leaks through an old address.
10. **The menu follows five more Access rows (board ab2ec873).** Off-Cycle (`offcycle.view`), Activity (`activity.view`),
   Data Centre (`datacentre.view`), Eligibility & dates (`eligibility.manage`) and Budget (`budget.view`), added to the
   grid by f156ce40 (migration 7730) without a reader, now narrow both the menu facts and the page's own read through
   one fragment, `packs/rewards/page-rows.ts`, inside the statement each already runs (no extra read, no migration). The
   row governs the roles it gives a level to: a viewer holding at least one of them needs View only or Full on the widest;
   a viewer holding none keeps the page's previous access path (a PBP's Data check is its seat; CTRO and the Executive
   Chairman keep reading Eligibility & dates; a configuration editor without a seat keeps Activity). Switching a row off
   hides the line and the page refuses a typed link (Off-Cycle, Activity, Data Centre and Eligibility & dates show their
   "no access" message, Budget returns not found); a save from Eligibility & dates is refused by the same row. Data Centre
   no longer depends on the Cycle readiness row.

## Not in this stage

Count badges on menu lines (they need per-viewer counts outside the cached menu answer), the v42 pages of later stages,
old-route redirects for pages not yet replaced, and SQL-stored wording.
