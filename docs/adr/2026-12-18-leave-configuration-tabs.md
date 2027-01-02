# Leave Configuration: four tabs over today's owners (board 9fc1a7ab, Stage 1)

> Employee Assignment (decisions 1, 2 and 7) was folded into Entitlement Table on 26 December 2026: see the last amendment.
> "Who approves it" is called Approval since 28 December 2026 and holds
> [the leave type's own approval workflow](2026-12-28-leave-type-approval-workflow.md).

Date: 18 December 2026. Status: built on branch `claude/leave-config-tabs-9fc1a7ab` for review. No migration. Not
installed. The approved plan on board item 9fc1a7ab (revision 2, Stage 1) is the requirement. This record grants no
deployment authority. Stages 2 and 3 (dated policy versions, custom application fields, expiry in days) are not built.

## Context

Leave > Settings > Entitlements had two tabs (Leave types, Entitlement tables). The leave type workspace held five
steps — identity, who is eligible, what they are entitled to, how it is applied for, who approves it — and the
"who gets which table" answers (the selection cards, the named-employee explain panel, the uncovered-employees list)
were spread over the leave type's entitlement step and the Entitlement tables tab. The owner asked for one Leave
Configuration area with four tabs: Leave Type, Leave Policy, Entitlement Table and Employee Assignment, a review before
a leave type is used, a safer archive and a way to start a new type from an existing one.

## Decisions

1. **A presentation over today's owners, not a second store.** The row is renamed Leave Configuration and gets two
   more tabs (`/admin/leave-config/policy`, `/admin/leave-config/assignment`) under the existing `leaveConfig`
   permission and `requireAdmin`. Leave Type and Leave Policy are one page component (`types/page.tsx`) drawn in two
   views (lib/leave-configuration-tabs.ts): Leave Type = identity, who is eligible, who approves it; Leave Policy =
   the entitlement step (now opening with the Leave Cycle, ahead of earning, proration and rounding, carry forward and
   balance), the application rules and Review & Activate. Every card still saves through `saveLeaveTypeTabAction`,
   `setLeaveTypeRules` and the entitlement table/eligibility writers, so a value saved on Leave Policy is the column
   the engine reads. No calculation changed.
2. **Employee Assignment composes existing surfaces.** The table selection cards (16282297) for a chosen leave type,
   the explain panel (r212) and the uncovered-employees card (9e2a89e9) moved here; the employee look-up adds one
   set-based read, `employeeAssignmentOverviewFor` (core/read.ts): one catalogue read, one employee read and one
   batched resolver over every active leave type, the same answer `resolveEntitlementForEmployment` gives per type.
   The legacy benefit-scheme editor stays on the Leave Policy entitlement step, inside the shared tables block, in
   Stage 1.
3. **Review & Activate blocks only what the engine cannot act on.** core/leave-policy-review.ts: blocking = an
   Event / Lifetime Quota cycle with no days per event, or a custom rounding table the editor's own validator rejects;
   warnings = no cycle of its own, no earning method, no table in force, employees no table reaches, employees in two
   tables, a negative balance without a limit. The guard runs in `archiveLeaveType` when an inactive type is restored,
   so a new type created inactive stays inactive until it passes. An Earned Accrual method on a type that is not the
   Annual Leave is also blocking (the refusal `setLeaveTypeRules` makes). Warnings never refuse, because seeded types have no
   cycle of their own and unpaid leave has no table, and both work today.
4. **Status is Active / Inactive.** `leave_type` has one status column (`archived_at`). A distinct Archived state
   (and Draft) needs a schema change and is left for a later decision; Inactive here is today's archived.
5. **Archive pre-check, read on demand.** Archive on a leave type in use opens a card counting employees a table
   reaches, future-dated table versions, pending applications and employees with a balance (the last two capped at
   1,000), for that one type, then posts the existing archive action. Archiving keeps every record.
6. **Duplicate copies settings and tables in force, never what the writers refuse.** `duplicateLeaveType` copies every
   leave type column except identity, role, status, creation time, a pending cycle job and the default table
   (re-pointed at its copy). Tables: every version in force on the HR day or scheduled after it, with their dates, as
   one new lineage per table, in one set-based insert after `validateServiceBands`, with one audit event
   (`entitlement-template.copied`) listing the copies. The copy is never the Annual Leave (no role, new code), so an
   Earned Accrual method is not carried over: its earning method is left "not configured", and Review & Activate
   blocks an earned method on any non-Annual type (`earnedMethodNotAnnual`, the refusal `setLeaveTypeRules` makes).
   A balance deduction source is re-checked as `setLeaveTypeRules` checks it (it must exist, not be archived, not be
   an Event / Lifetime Quota type, not itself borrow); the confirmation says the copy deducts from the same shared
   balance. It never copies balances, ledger rows, applications, assignment rules or approval rules. The copy starts
   inactive; one transaction, audited as `leave-type.created` with `duplicatedFrom`.
7. **Old addresses redirect.** `types?editTemplate=` → the Entitlement Table tab on that table; `types?editRule=` →
   Leave Policy with the same parameter; the explain parameters on the Entitlement Table tab → Employee Assignment.

## Amendment, 19 December 2026: merged with staging batch10c

5bd47b9c and 0a9934e0 (shipped on main in batch10a/10c) put the Leave Cycle, carry forward and the application limits,
duration calculation, timing and fields in Step 1 of the leave type, each with one form. Step 1 (`identity`) is drawn on
the Leave Type tab, so those settings are edited there, not on Leave Policy as decision 1 first said; the Leave Policy
steps show them read-only, and their "Edit in Step 1" opens Step 1 of the same leave type on the Leave Type tab
(`leaveTypeStepHref`). Review & Activate's cycle and carry forward links go there too. Nothing else changed: each setting
still has one form, one marker and one writer. `duplicateLeaveType` copies `min_days_per_application` (migration 10170)
with every other leave type column.

## Amendment, 19 December 2026: Review & Activate reads the Minimum days per application

Review & Activate's Application rules summary shows the Minimum days per application (0a9934e0, migration 10170) beside
the maximum consecutive days, and checks it against the rules that already use it. Blocking: a Maximum consecutive leave
below the minimum, the pair `updateLeaveType` refuses to save (same wording; the activation guard reads both columns
from the row it already reads). Warnings, which never refuse: a maximum application per leave year below the minimum
(`enforceLeaveYearApplicationLimit` then refuses every application the minimum lets through), and half days allowed with
a minimum above half a day (Step 1's own warning). Emergency Leave is exempt from the minimum, so the warnings skip it.
Each links to Step 1 of the Leave Type tab, where the minimum and the maximums are edited. No figure or rule is added.

## Amendment, 19 December 2026: the open questions on the minimum, answered (PR 575)

Three more warnings, which never refuse and never block activation, because each case has a legitimate way through:

- Hourly applications allowed with a minimum above one day. An hourly application counts its hours over the standard
  8-hour day (`hourlyLeaveDays`) on one date, so it would have to be longer than a working day. Up to one day, the
  minimum is only a lower bound on the hours (half a day is 4 hours) and is not flagged. Links to Step 1.
- An Event / Lifetime Quota type whose days per event are fewer than the minimum, with neither Allow Unpaid Leave nor an
  enabled "Override Leave Application" rule that splits a short balance: the quota is a ceiling a negative balance never
  passes (`assertEventQuotaCovers`), so every application is refused. Links to the cycle in Step 1.
- Every band of every entitlement table in force giving fewer days a year than the minimum, on a type measured against
  its own balance (no `balanceSourceTypeId`), with nothing that lets a short balance through, in the submit guard's
  order: an enabled splitting Override rule, else Allow Unpaid Leave, else (when no block rule is enabled) a negative
  balance. An employee can then apply only with days carried forward, adjusted or overridden, which the warning names. The
  highest yearly days come from the tables the page already reads (`serviceBands[].days`), so no read is added; per-
  employee carry forward, adjustments and overrides are deliberately not predicted. Links to the Entitlement Table tab.

Emergency Leave stays exempt. The Leave Policy tab's application step, which the Application rules "Edit" opens, now
shows the minimum beside the maximum consecutive leave with its "Edit in Step 1" link, like the other moved settings.

## Amendment 2026-12-21 — five tabs, no step buttons on the first (board a32e894e, Stage 1)

Owner-approved plan, screens only (no figure changes, no migration):

- The tabs are 1 Basic Information (was Leave Type), 2 Leave Policy, 3 Entitlement Table, 4 Employee Assignment,
  5 Payroll Impact. Payroll Impact is NOT a new route: it is the leave types page drawn with `?view=payroll`
  (`LEAVE_PAYROLL_IMPACT_HREF`), so it shares the page's guard, reads and writers and needs no new read budget or
  route registration. Its map id is `leavePayrollImpact` (the retired `payrollImpact` id stays Company rules' section).
- Basic Information has no step buttons: its three steps (identity, eligibility, approvers) are drawn one after another
  inside ONE save panel with one Save. The step keys stay (storage keys, `openStep` deep links scroll to the section).
  Every sub-form keeps its own marker; only changed cards are sent.
- Description and Paid left the details card. `identity=1` no longer forwards `paid`, and forwards `description` only
  when the form carries it (saved descriptions are kept). Paid is the Payroll Impact tab's "Unpaid leave" on its own
  card with a new `paidSetting=1` marker (`paid = unpaid !== 'on'`), beside the unchanged `payrollImpact=1` card (removed
  on 29 December 2026, board d5444f97: 2026-12-21-entitlement-table-carry-forward.md). Paid
  still drives unpaid-day counting in payroll (core/payroll.ts `unpaidDaysByEmployment`).
- Application Timing lost the two custom message boxes (backdating, advance notice). The submit and edit guards pass no
  custom text to `LeaveBackdatingNotAllowedError` / `LeaveAdvanceNoticeRequiredError`, so employees see the standard
  message; the action forwards those message keys only when a form carries the field, so stored JSONB is kept.
  The minimum-days message and the apply-time notice (F29) are unchanged.
- The entitlement table form hides Effective from behind "Schedule for a later date"; the hidden `validFrom` keeps
  posting today on create and the version's own date on edit.
- Header: Delete and Copy on every type, no Archive button. Delete on a type with records opens the archive pre-check
  worded as a delete and posts the existing archive action (history kept); without records it deletes as before.

## Amendment 2026-12-23 — no steps inside any tab; rules edited on Leave Policy (board 69d66f90, Stage 1)

Owner-approved plan revision 2, with the owner's decisions D1–D4: screens only (no figure changes, no migration, no
setting added, removed, duplicated or stored differently; none of the moved settings is dated).

- No tab has step buttons. Leave Type and Leave Policy are each one scrolling page, their sections one below the other
  under plain headings. Leave Type: Basic Information (Name, Code, and the "Keep this type's name from the AI" line under
  Name, D1), Visual Appearance, Who is eligible, Who approves it (D2). Leave Policy: Leave Cycle, Earning Method with
  Entitlement Rounding, Carry Forward, the entitlement tables, the balance rules, the application rules (Application
  Limits, Duration Calculation, Application Timing, Application Fields, then the others), and Review & Activate last.
  Payroll Impact keeps its own tab as a32e894e built it (D3); the "+ Add New Leave" set-up keeps its three steps (D4).
  *Amended 28 December 2026 (board e0a606e2):* the "Keep this type's name from the AI" line is removed from Basic
  Information; see [the leave type AI name mark record](2026-12-28-leave-type-ai-name-mark-no-box.md).
- The Leave Cycle and the rule sections are edited on Leave Policy (they had moved to the Leave Type tab's first step in
  0a9934e0 / 5bd47b9c). Every card kept its form, tri-state marker and writer; the read-only copies on Leave Policy and
  their "Edit in Step 1" links are gone.
- One Save per tab. The tab's bar sends every changed card on the tab to `saveLeaveTypeTabAction` in one call and
  `saveLeaveTypeTab` applies them through the same services in ONE transaction: if any card is refused nothing on the tab
  is saved and that card is outlined. Leave Policy's Save is `tab: 'policy'`; the entitlement table overlap check runs
  when its batch holds an earning (rules) or default-table card (`'entitlement'` is still accepted from an old page). The
  card bound `LEAVE_TYPE_TAB_MAX_CARDS` is 20, the number of card forms the Leave Policy page draws. Name and Code (and
  Unpaid leave on Payroll Impact) still ask "Save changes?"; Discard asks "Discard your changes on this tab?".
- The unsaved and failed dots moved from the step buttons to the section headings (the panel works out the section of
  each changed or refused card from `data-step-section`).
- Links: the step keys remain as section keys (`identity`, `eligibility`, `approvers`, `entitlement`, `application`,
  `review`) plus the places inside Leave Policy a Fix link opens (`cycle`, `earning`, `carry`, `tables`, `balance`,
  `applicationLimits`), each an anchor `section-<key>-<leaveTypeId>`. Review & Activate's Fix and Edit links open their
  place on the same page without reloading and unfold it; tables and assignment findings keep their tab links. An old
  `?openStep=` address on the tab that no longer draws that section is redirected to the tab that does (same leave type)
  and scrolls there. The remembered step (`leaveTypeCards:<id>` activeTab / policyTab) is no longer read or written.
- Permissions unchanged: both pages and the save action run `requireAdmin()` as before; no route was added.

## Amendment 2026-12-23 — a list, and one screen per leave type (board a32e894e, revision 4)

Owner-approved plan revision 4. What is inside the five tabs did not change. The delete rule behind the new Delete button
is its own decision: [2026-12-23-leave-type-delete-rule](2026-12-23-leave-type-delete-rule.md).

- One address, two screens. `/admin/leave-config/types` without a leave type is the full-page list: active leave types
  A–Z, then inactive ones A–Z, each with its Status switch, Edit, Duplicate and Delete. The rail beside the tabs, its
  fold, its separate removed list and the panels of every other leave type are gone (`components/leave-type-workspace.tsx`).
- `?leaveType=<id>` names the leave type on all five tabs. Basic Information, Leave Policy and Payroll Impact draw that
  one leave type; Entitlement Table and Employee Assignment keep their all-types view when the address names none. One
  server component draws the header on every tab (`types/leave-type-screen-header.tsx`), with the leave type's name as
  the heading. An id that no longer exists is the list with one line that says so.
- Older addresses keep working. `#type-<id>` never reaches the server, so the list reads it in the browser and replaces
  the address once (`leaveTypeForwardHref`); `?openType=`, `?duplicate=`, `?editRule=` and `?openStep=` are answered on
  the server. Every save returns to the leave type by its id in the query.
- The list reads its own rows only. What a prompt needs (waiting applications, the delete rule) is asked for one leave
  type when the prompt opens (`types/leave-type-check-actions.ts`). The budgets are in
  `test/a32e894e-leave-type-screens-read-budget.test.ts`.
- One read budget goes up. Employee Assignment opened for one leave type now draws the shared header, which reads that
  leave type by its id (one transaction, also used for the browser title): 18 transactions and 48 statements become 19 and
  51 (`test/leave-configuration-9fc1a7ab.test.ts`). The read does not grow with companies or employees.
- One set of controls is drawn in both places (`types/leave-type-controls.tsx`). A row that was switched stays where it
  is until the list is filtered or opened again, so nothing moves under the pointer. `DeleteConfirm` and `NoticeDialog`
  are shared parts, used by this delete only for now.
- The unsaved-changes question moved from the workspace to the screen (`components/leave-type-unsaved-guard.tsx`) and now
  also covers the back link and the browser's Back button.
- Permissions unchanged: `requireAdmin()` on both screens, the two checks and every action. No route was added.

## Amendment 2026-12-26 — four steps; Employee Assignment is part of Entitlement Table (board ef42c78b)

Owner-approved plan. Screens only: no figure, rule, stored row or migration changes.

- **Four numbered steps**: 1 Basic Information, 2 Leave Policy, 3 Entitlement Table, 4 Payroll Impact, drawn by the leave
  type's header as a step bar (`types/leave-type-steps.tsx`, `components/ui/step-progress.tsx`) with Back and Next at the
  foot of each page. A step's state is a word: Current, Completed, Not completed or Upcoming, read from what is saved
  (`leaveTypeScreenIdentity.completedSteps`) in the one statement the header already ran. Every step opens at any time.
  Review & Activate stays a section of Leave Policy; the header and the last step link to it.
- **Employee Assignment is gone as a page.** Who a table selects and the default table are on the table's own row. The
  question "which table does this employee get, and why" is Employee Coverage: the employees counted as covered, uncovered
  or to review, a list with filters, and a panel for one employee that also lists every rule checked. "Look up an
  employee" answers for every leave type at once. `/admin/leave-config/assignment` is a redirect that is never deleted
  (`leaveAssignmentForwardHref`): it keeps the leave type, the employee, the search and the day. It is on no permission
  screen, because it reads nothing.
- **The counts come from the resolver's own order** (`entitlementCoverageSummary`, `entitlementCoveragePage`,
  `entitlementCoverageDetail`, core/entitlement-coverage.ts): a matching rule, else the only table, else the default table
  in force, else nothing. So an employee the default table reaches is covered. Review & Activate's "employees no table
  reaches" follows the same order now; it used to leave the default table out.
- **The table form is six sections** (table, eligible employees, ranges and days, carry forward, maximum balance, effective
  date) over the same fields, posts and actions. Carry forward days and maximum balance of a range stay editable for every
  carry method, because both are stored and still read.
- **A new leave type has the same screens.** The three-step set-up of 16282297 (`?setup=<id>&step=…`) is retired; "+ Add
  Leave" opens the new type on Basic Information, and the set-up's addresses open the screen that does the same work
  (`leaveTypeSetupMovedHref`).
- **Follow RL Credit** (b3a88b4c): while Replacement Leave follows Replacement Credit, its Entitlement Table step shows the
  one sentence, the companies' own selections for reading, and the link to their configuration. An event cycle has no
  coverage and no form, because its days are per event.
- The Entitlement Table page for one leave type stays within the ceiling Employee Assignment had (19 transactions, 51
  statements: `test/leave-configuration-9fc1a7ab.test.ts`). The list, the panel and the look-up are read when they are
  opened (`test/entitlement-coverage-read-budget-ef42c78b.test.ts`).

## Amendment 2026-12-28 — Leave Policy says how the leave type works; Review & Activate is a page (board 4a310717, B to D)

Owner-approved plan, revision 2. Screens, addresses and wording only: no calculation, rule, stored row, posted field name or
migration changes.

- **Leave Policy holds no entitlement.** The tables, the employees they reach, the default table and carry forward were drawn
  there as well as on Entitlement Table. They are on the Entitlement Table step alone now. Leave Policy is one card: six
  boxes (Leave Cycle, Earning Method, Entitlement Rounding, Balance Deduction Source, Negative Balance, UPL Rules), then the
  folded Application Rules, each with one line that says what is set. It no longer reads the tables.
- **One Save is unchanged.** The page draws 19 cards where it drew 20 (the default table's card left; the server still accepts
  it from a page that was open before). A card that is not drawn posts nothing, and an absent marker leaves its columns alone,
  so a save keeps carry forward, the default table and the tables as stored (`test/69d66f90-leave-policy-tab-save.test.ts`).
  The guard against overlapping tables stays in `core/leave-type-tab-save.ts`, and its refusal links to the step that fixes it.
- **Review & Activate is `/admin/leave-config/types?view=review&leaveType=<id>`** (`LEAVE_REVIEW_HREF`), a view of the leave
  types page like Payroll Impact: the same `requireAdmin()` and the same permission, no route added. It is no fifth step: the
  bar shows the four steps with none of them current. It draws one summary per step with one Edit link, and each open check
  under the step that fixes it. The checks, their severities and `leavePolicyMayActivate` are unchanged; employees without a
  table are a warning.
- **The warnings about the tables moved with the checks.** Leave Policy drew the leave type's health above its tables, among it
  an employee selection that ended, the state that once read 0.00 for a whole organisation. Review & Activate shows them under
  Entitlement Table, for an inactive leave type too, from the one derivation behind Leave Balance Health
  (`leaveTypeConfigHealth`): `app/admin/leave-config/policy/review-health.ts` names the findings the page shows and those its
  own checks say already, and a new finding does not compile until it is placed. They are shown and counted as warnings and
  never reach `leavePolicyMayActivate` or the guard in `archiveLeaveType`. A table's maximum balance of 0 is shown only while
  the leave type has no rule of its own, because the engine reads the table's maximum only then. `leaveTypeHealthRows` reads
  the rows in one transaction and three statements, whatever the number of tables, selections and job grades.
- **One owner of the employee figures.** The page asks `entitlementCoverageSummary`, which Employee Coverage draws. The summary
  also says how many employees several tables select (`severalTables`) and which table is the default, in the statement it
  already ran.
- **Older addresses keep working.** `?openStep=tables`, `?openStep=carry` and `?editTemplate=` open the Entitlement Table step;
  `?editRule=` opens the employee selection of the table that benefit scheme gives; `?openStep=review` opens the new page.
- **Long help is behind an "i".** A setting shows one sentence; the rest is in `components/leave/inquiry-note.tsx`. Statutory
  notes and the notes that a leave type earns nothing stay on the page. The switch "This is our Annual Leave" is called
  "Annual Leave" and does what it did (owner decision D4).
- Read budget of the Leave Policy view: lower (`test/a32e894e-leave-type-screens-read-budget.test.ts`), which also holds the new
  page's own.

## Amendment 2026-12-28 — five tabs: Application Rules is its own; Review & Activate is removed (board 565e61c4)

Owner-approved plan, decisions D1 to D4. It replaces the parts of the amendment above about Review & Activate and about where
the application rules are. Screens, addresses and wording only: no check, calculation, stored row, posted field name,
permission or migration changes.

- **Five tabs.** 1 Basic Information, 2 Leave Policy, 3 Application Rules, 4 Entitlement Table, 5 Payroll Impact. Replacement
  Leave without Replacement Credit has no Entitlement Table, so four, numbered 1 to 4.
- **Application Rules is `/admin/leave-config/types?view=application&leaveType=<id>`** (`LEAVE_APPLICATION_RULES_HREF`), a view
  of the leave types page like Payroll Impact: the same `requireAdmin()` and the same permission, no route added. The eight
  sections moved as they are, with their forms, markers and services. Each section holds everything about its rule.
- **Two Saves over the same writer.** Leave Policy sends 5 cards under the tab name `policy`, Application Rules 14 under
  `application`. `saveLeaveTypeTab` applies a card whichever tab names it, so a page opened before the update, which sends all
  of them under `policy`, saves as it did. The overlap guard still runs only for the earning method and the default table, and
  an `application` save holds neither.
- **Step states.** Application Rules is Completed unless its own blocking check fails (minimum days above maximum
  consecutive); that check no longer counts against Leave Policy. The checks are unchanged.
- **Review & Activate is removed** (D2), with its reader `leaveTypeHealthRows`. A leave type is made active with the
  Active/Inactive control at the top of its screen or on the list, which still refuses each blocking check and says what to
  fix. The page's warnings are not shown elsewhere (D3), so a leave type that gives nobody any days can be made active with no
  warning. `core/leave-policy-review.ts` stays: activation and the step states use it. `lib/leave-config-health.ts` stays:
  Leave Balance Health uses it.
- **Older addresses keep working** (D4). `?view=review`, `?openStep=review` and the retired set-up's `?step=review` open Basic
  Information; `?openStep=application` and `?openStep=applicationLimits` open the new tab. "Make active" posted from a review
  page that was still open is served and lands on Basic Information; `returnTo` in `archiveLeaveTypeAction` can go once no open
  page sends it.
- **The step bar reads in full.** Names and descriptions wrap instead of being cut; the steps share their rows, so the states
  stand in one line and the bar is as tall on one step as on another (`components/ui/step-progress.tsx`). A bar whose steps have
  no description is drawn as before.
- *Amended 28 December 2026 (board ea12f4c1):* five steps for a Balance-Based leave type; three (Basic Information,
  Application Rules, Payroll Impact) for one whose Entitlement Type is No Balance. "Who is eligible" is no longer a section
  of Basic Information; its saved conditions stay in force. See [the Entitlement Type record](2026-12-28-leave-entitlement-type.md).
- *Amended 29 December 2026 (board 54667f1a):* Leave Policy sends 4 cards and Application Rules 10. Balance Deduction Source,
  Allowed Durations, Duplicate Leave Application and Override Leave Application are no longer sections; Application Limits, Minimum
  Advance Notice and Leave Duration Calculation stand open and the other four are folded. See
  [the minimum decides the durations](2026-12-29-leave-minimum-decides-durations.md).

## Amendment 2026-12-29 — one frame on all the steps (board 10581fd1)

Owner-approved plan. Screen only: no rule, stored row, posted field name, action, permission or migration changes. It replaces
what is said above about the header of a leave type's screen, about Back and Next at the foot of a page and about the Save bar at
the bottom of a tab.

- **One frame** (`types/leave-type-workspace.ts`): the way back and the name, one bar with the buttons, the steps, and the part
  that scrolls. From 640 px on the screen is as tall as the window and only that last part scrolls, on Entitlement Table too. On a
  phone the page scrolls and the bar stays at the top.
- **One bar on every step** (`TopBar` in `types/tab-save.tsx`): Previous Step and Next Step (Back to Leave Settings since
  revision 4, below), what there is to say, Discard Changes, Save. The tab's Save is the same Save; only its bar moved. On Entitlement Table each table is saved in its own form, so the two
  stand greyed out with "Each table has its own Save". What the bar says stands in a place of fixed height, so no message moves a
  button; `test/leave-config-workspace-10581fd1.browser.test.tsx` measures that. A refused Save scrolls to the card only when it is
  not wholly on the screen.
- **The steps are boxes** with a description; the states and where they come from are unchanged (`leave-type-steps.tsx`). Steps
  without a description (Generate, Leave Adjustments) are drawn as before.
- **Status, Duplicate and Delete are on the list alone.** An older `?duplicate=<id>` address opens the list with that prompt
  open.
- **Room for the form.** On these pages the left menu opens as icons and remembers its own choice (cookie
  `rail_collapsed_leave_config`; `rail_collapsed`, every other page's, is neither read nor written there), and the round
  AI Centre button is not shown. A question typed in the search bar still opens AI Centre.

## Amendment 2026-12-30 — a setting is shown when a choice needs it (board acf8325b)

Owner-approved plan. Screen only: no rule, stored row, posted field name, action, permission or migration changes. It replaces what
54667f1a says about the blank "No limit" fields and the Supporting Document section. Leave Duration Calculation, Minimum Advance
Notice and Backdated leave are drawn as before, greyed-out settings included.

- **One drawing** (`types/dependent-settings.tsx`): the choice, and its settings under it along one line at the left. Off, they stay in
  the page, `hidden` and `disabled`: what was typed is there again when the choice is switched back, and it can neither be saved nor
  stop a save. When a save changes what is stored for settings that are hidden, they are drawn afresh from it, and a choice nobody
  has changed on the page follows what is stored.
- **What a hidden setting posts did not change, and differs by card.** The two maximums post a blank maximum, which clears them with
  their unit or period. The apply message posts its marker alone, which removes the text. Cancel Approved Leave posts the switch alone,
  which keeps the three settings. The message for a short application is not posted, which keeps it.
- **The document rules are a card that can be out of use** (`TabCardForm` `outOfUse`). While Attachment is Optional the card holds no
  change and is not sent, whatever was typed in it. The size and the file types apply to every file, also then, so one line says what is
  stored; to change them HR chooses Required, saves, and chooses Optional again.
- **Application Rules sends up to 11 cards.** Attachment and Reason are two, because the document rules stand between them and a form
  cannot stand in a form; changing both in one Save writes two `leave-type.updated` events. A page from before posts them as one card
  and is saved whole.
- **An empty maximum under Limited is refused on the page**, at the field, so nobody saves "no limit" by mistake. The action still
  reads a blank maximum as no limit.
- **The choice stays where it is.** Only what is below it moves, and only when its settings open or close. When they close at the end of
  the page, the room that is missing is kept below the cards until it is off the screen (`HoldStill`).

## Amendment 2026-12-31 — the pay items are on Leave Policy (board d5444f97, revision 3)

Owner-approved plan. The Payroll Impact step is removed and its pay items stand on Leave Policy, each with the setting it belongs to.
No migration. No amount, deduction or payroll step changes: a pay item is the name payroll shows for a deduction it already makes.
This replaces what is said above about a Payroll Impact tab and about a No Balance leave type having no Leave Policy. Revision 5 of the
plan, of the same day, made the Paid setting and Allow Unpaid Leave one box: what is said below about two of them, about a locked box
and about a page opened before is replaced by the second amendment of `2026-12-28-leave-entitlement-type.md`.

- **Unpaid Leave is one card** (`types/pay-item-cards.tsx`): the Paid setting, Allow Unpaid Leave and the pay item, saved together. The
  item shows while either setting is on, and payroll already names those days by it, whichever of the two makes them unpaid.
- **It is asked for by the card that needs it** (`assertUnpaidPayItemTx`): a save that changes Unpaid Leave, or any card that turns one of
  the two on, needs a pay item. A leave type saved without one shows a reminder, its Leave Policy step is not completed, and no other
  setting is held back. Activating a leave type does not ask for it.
- **Allow Unpaid Leave stays on the page of an unpaid leave type that has a balance.** It decides there whether an application above the
  balance is refused (`core/leave.ts`, `lib/leave-type-offer.ts`), so hiding it would hide a setting that is in force. It is not drawn for
  a No Balance type, where nothing reads it. The plan's D5 hides it for every unpaid type; the owner decided on 31 December 2026: "Keep it visible".
- **Negative Balance is one card**: allowed, the maximum and the optional pay item. The item's writer reads what the same save leaves.
- **A No Balance leave type has Leave Policy again, with Unpaid Leave alone**; its box is ticked and locked. It has three steps, every
  other type four. The step is completed once the pay item is chosen.
- **What belongs to a setting that is off stays as saved** and is not on the page. It is not posted, and the save leaves it.
- **Earlier addresses and pages.** `?view=payroll` and `?openStep=payroll` open Unpaid Leave on Leave Policy, and the draft payroll's link
  opens the resignation section. A page opened before the release still saves its Payroll Impact cards, with the same checks. Its
  separate Allow Unpaid Leave card is refused when it says yes, with "reload the page": it has no field for the pay item.
- **Read budget** (ADR 0181). Leave Policy reads the pay items, the one statement Payroll Impact made for them, so its ceiling goes from
  5 transactions and 10 statements to the 6 and 12 that tab had, and that tab's ceiling is gone. For Replacement Leave that follows
  Replacement Credit it goes from 6 and 16 to 7 and 18, by the same read. The number of statements does not depend on how many pay
  items, employees or companies there are (`test/a32e894e-leave-type-screens-read-budget.test.ts`,
  `test/follow-rl-credit-read-budget-b3a88b4c.test.ts`).

## Amendment 2026-12-31 — Back to Leave Settings on every step (board 10581fd1, revision 4, part 1)

Owner-approved plan. Screen only: what a Save sends, and when, does not change. Part 2, one Save for the changes of all the steps, is
the next amendment.

- **Previous Step and Next Step are gone.** Every step in the bar below is a link already. In their place, at the left end of the top
  bar on every step, stands Back to Leave Settings. It opens the Leave Settings page (`LEAVE_SETTINGS_HREF`); "Leave Configuration"
  above the name still leads to the list of leave types. `TopBar` draws it, so no step can leave it out.
- **A bar as narrow as a phone's shows the arrow alone.** The words stay in the link for a screen reader. The bar's own width decides,
  not the window's, because Monolith's side menu takes room on a tablet.
- **It is a way out, so the unsaved-changes question stands before it** (`components/leave-type-unsaved-guard.tsx`), as before every
  other link. Entitlement Table had no such question: its page now has the same guard, and the default table and the form of a table
  report a change that is not saved (`entitlement-tables/report-unsaved-form.tsx`). They keep their own Save. The figures above the
  table list only change what the page lists, so they are let through (`data-unsaved-guard="ignore"`).
- **A new table that is not created yet keeps its own question** (`entitlement-tables/create-table.tsx`, board 1472380d), so with
  nothing else changed it is asked once. With an unsaved default table as well, both ask; one question for the step is part 2's.
- **The browser's Back button is not asked about on Entitlement Table.** (Superseded twice: part 2 below asks for every step, and since
  45febbb2 Back closes the drawer of a table and asks first.) That step keeps the filter, the page and the open panel of
  its employee list in the address, so Back there is mostly a step inside the page. On the other steps it is asked about, as before.

## Amendment 2026-12-31 — one Save for all the steps (board 10581fd1, revision 4, part 2)

Owner-approved plan, with its decisions D1 to D6. No migration, permission or business rule changes. It replaces what is said above
about a Save for each step, about the tables' own Save buttons and "Each table has its own Save", about the question between two
steps, and about the separate addresses of Leave Policy and Entitlement Table.

**One screen.** The four steps of a leave type are one page, `/admin/leave-config/types?leaveType=<id>`, with `view=policy`,
`application` or `tables`. A step is read when it is opened, stays on the page after that, and is `hidden` and `inert` while another
one is shown, so what HR typed is still there and the browser's own field checks never stop on a field nobody sees. Moving to a step
that was opened before asks the server for nothing. The first load reads one step and the settings, within the read ceilings each step
had. `/admin/leave-config/policy` and `/admin/leave-config/entitlement-tables` with a leave type lead to the new address, `#` part
included, after their permission check; without one, the first leads to the list and the second still lists all tables.

**One Save** (`core/leave-type-tab-save.ts`, `types/tab-save.tsx`). It sends every changed card of every step in one request, saved in
one transaction with one event for each card, or not at all. A leave type has at most 23 cards with every step open
(`LEAVE_TYPE_TAB_MAX_CARDS`); `test/leave-one-save-10581fd1-cards.dom.test.tsx` counts them on the screens, so that a new card fails a
test and not a Save. The default table and the table open for editing are two of them (D1). Enter in a field does the same as Save (D5).

- **What depends on each other is judged as the Save leaves it**, never on a state between two cards. Entitlement Type and Allow Unpaid
  Leave are one write. Earning method, Leave Cycle and Follow RL Credit know each other's new value. The Automatic Entitlement
  Scheduler is saved last, and a schedule nobody touched is asked once, at the end, whether the leave type can still be on it. The ticks
  of Allow proration (80f9d462) are a card of their own on Leave Policy, compared by the two ticks alone: a new Leave Cycle writes a
  row with the ticks as they are, so it is no change of them. Saved together, the last row has the new cycle and the new ticks.
- **A card that is not on the page says nothing.** A step that was never opened has no cards, and half a card is refused. So a tick that was
  not posted is never read as taken off.
- **Nobody's work is written over (D4).** Each card sends what it was drawn with (`core/leave-type-drawn.ts`). All of them are compared
  under the configuration lock before the first write, and a card that somebody else changed meanwhile is refused. Different cards of
  two administrators are both saved. A page opened before this release sends nothing to compare and is saved as before.
- **An answer that is lost.** A Save can be saved and its answer never arrive. Then nobody on the page can know, so it says that it is
  not known, keeps the changes and asks HR to press Save again. If that Save is refused because one of those sections was changed, the
  section says that it may have been HR's own last Save, and not that somebody else did it. The page remembers this until a Save is
  answered or the changes are discarded. A signed-out Save is refused before anything is read, so there nothing was saved for certain.
- **Discard Changes right after a Save.** Discard starts the fields again from the page, and the page can still be the one from before HR's own
  Save. They would show the older value, and a change beside it would be refused as somebody else's. So the question "Discard your changes?"
  then stays, with its button busy, until the page is there, and the field goes from what was typed straight to what is saved. Keep editing
  and Escape give the wait up, with everything typed still there. Discard has the page read itself and does not rely on the read after the
  Save, which may have failed, so it can always be pressed again; where the server cannot be reached the question closes and the bar says why.
  Only what is on the screen is read: a hidden step that holds such a change is opened for it, and HR is brought back. A step
  with nothing unsaved is left as it is, since it shows what was saved. The browser's Back can ask its own question on top of the one that
  waits: it stays as it was asked also when the page arrives under it, Stay gives the focus back to the one that waits, and the page is never
  left blocked. After a Save whose answer was lost the page does not know what it
  saved, so there the older value can still show for a moment until the page is read (`test/leave-discard-after-save-10581fd1.dom.test.tsx`).
- **The recalculation of leave balances is started once, after the commit**, also when an entitlement table, the default table and the
  first earning method were changed together. It never runs inside the Save.
- **The overlap check did not become wider.** (45febbb2 adds one card that asks: the employees of a table. Last amendment.) A Save asks whether two tables select the same employee when it holds a card that asked
  before: the earning method on Leave Policy (or, from an older page, the entitlement tab). A changed default table or an edited table alone is not
  refused for an overlap that is there already. Neither decides who is in which table, and the refusal would keep HR from correcting a
  table's days.
- **How long the lock is held.** The Save holds the leave configuration lock for its whole transaction, as each step's Save did.
  Measured on a hosted runner with 16 tables and 1,000 employees: 0.24 to 0.30 seconds for all 23 cards (120 to 125 statements), against
  0.03 to 0.17 seconds for one step alone. Accepted in the review of this build, not an owner decision. The number of statements depends on
  the cards and not on employees (`test/leave-one-save-lock-10581fd1.test.ts`).

**What HR sees.** The top bar names the steps with changes ("Not saved yet: Leave Policy, Application Rules"), and each has a dot in the
steps bar. A refused Save says how many fields to correct and on which step, opens that step at the field, and its dot is red. Leaving
the leave type with changes asks once, for all steps, with Stay, Leave without saving and Save; a Save that is refused there keeps HR on
the page. The browser's Back asks the same (below). Closing or reloading the tab asks in the browser's own words. Moving between steps
never asks.

**The browser's Back.** The screen hears it before the router does (`lib/back-gate.ts`, started in `instrumentation-client.ts`), since the
router's own listener is there first and would already be on its way to the other page. But a page hears of Back only while it stays in the
same document. Where the leave type was opened by its own address (a bookmark, a link on another site, a click on a list that is still
loading), the page before is another document: the browser may ask in its own words, and Safari on an iPhone asks nothing. So with something
unsaved the guard puts one more entry with the same address on top of such an entry (`components/leave-type-unsaved-guard.tsx`). Back then
lands on the same address in the same document, and asks our question.

- **Only where it is needed.** The Navigation API says whether the entry below is of this document. It does not name a page of another
  site, so where it names fewer entries than the history has, what is below counts as another document.
- **HR does not notice it.** Nothing is added without a change. After Save or Discard it stays, and the next Back passes it: one press
  leaves. It cuts off Forward to another document, which would leave without a question too.
- **HR's answer stands until the page they go to is there.** After Leave the browser has the other page's address at once, and this screen
  stays up until the server has answered, which can take seconds. Nothing is asked meanwhile, and the guard never adds an entry to another
  page's address, which would be a Back that seems to do nothing. If HR turns back to this leave type, they are asked again.
- **After a Back the guard returns to the entry HR was on and adds none.** Chromium passes over entries that a page added since HR last
  touched it, and WebKit's source does the same on Apple's systems, so an entry added then does not hold the next Back.
- **Older browsers** (Safari before 26.2, Firefox before 147) have no Navigation API. There the entry always comes with the first change,
  and Back from a step to the one before asks once too often. Nothing is lost by either answer: Leave goes back one step, with everything
  still on the screen and still guarded.
- **What was typed a moment ago** counts at once: the guard asks the cards themselves, and not only what was last drawn. That can only add
  a question. So its listener for closing the tab stands all the time; without a change it does nothing. Firefox keeps such a page for Back
  all the same, by its source (`docshell.shistory.bfcache.ship_allow_beforeunload_listeners`).

Where the leave type is the first page of a tab and a page of another site comes after it, the browser does not tell that nothing is below.
The entry is added there too, and after a Save one Back seems to do nothing.

What stays open, where the page before is another document: a Back within milliseconds of the first keystroke is asked about by the browser
alone, as the entry is not there yet. So is another Back in the few milliseconds of the return, and then not by every browser. Measured
with Backs made by a script, 25 times for each case: three of them 3 to 15 ms apart were always asked about in Chromium and Firefox, by our
question or the browser's, and WebKit left without one in 5 of 25 at 8 ms. From 22 ms on our question came every time (524 tries in the three
engines). On an iPhone nothing asks in these cases. None of this was tried on a real iPhone or in Safari itself: a browser whose own question
was switched off stood for it.
`test/leave-type-back-10581fd1.browser.test.tsx` (Chromium, Firefox, WebKit) and `test/leave-type-back-10581fd1-rendered.test.ts` hold it.

**Four actions keep their own confirmation (D2)** (three since 45febbb2: choosing a table's employees is part of the one Save, last
amendment)**:** creating a table, choosing its employees, stopping or deleting a table, and switching
carry forward to the tables. While other changes are unsaved they ask HR to save first. A new table that is not created yet is not such
a change: no Save sends, empties or closes it, and leaving asks about it. Its "same as the leave type" carry forward follows what a Save
stored meanwhile, and Create is refused with `carry_changed` when the page showed older settings.

**No Balance (D6).** Choosing it while Leave Policy or Entitlement Table hold changes that such a leave type does not use names them
first. They are then not sent, and on Leave Policy the Leave Cycle, Earning Method, scheduler, Allow proration and Negative Balance are grey
although nothing is saved yet. Choosing Balance-Based again before saving brings them back.

**Entitlement Tables without a leave type** lists the tables of all leave types. It has no top bar, so each table keeps its own Save there.
(Since 45febbb2 no table is edited there: Edit opens the leave type's own step with the table's drawer.)

## Amendment 2027-01-02 — the Entitlement Table step is a list, and a table opens in a drawer (board 45febbb2)

Owner-approved plan, decisions D1 to D6. No migration, permission or business rule changes. It replaces what is said above about the four
figures and the permanent Employee Coverage on the step, the form that stood under the list, the panel for a table's employees, and the
page for a new table. What the choice of employees means is in
[Entitlement tables own their selection](2026-12-17-entitlement-tables-own-selection.md), last amendment.

**The step** shows the leave type's conditions, one line when somebody needs attention, the default table and the list. The line counts the
employees no table reaches. Where a default table reaches everybody, it counts those who receive only that table while a detail of their
profile a table asks for is missing. Otherwise there is no line (D1). The figures come from `entitlementCoverageSummary`, as before.

**Employee Coverage opens when it is asked for**, in a wide drawer: from the line, from a table's number of employees and from links on other
pages. Its filters, its page and the employee it shows stay in the address (`coverage=1`), and nothing is read before it is open. One
employee is a view of the same drawer. Addresses with the old `#employee-coverage` open it too, and lose the anchor.

**One drawer for a table** (`entitlement-tables/table-drawer.tsx`), from the right with the list in sight beside it, over the whole screen
below 1024 pixels. The address says what it holds (`editTemplate=<table>` or `newTable=1`), so a link opens it, Back closes it, and opening it
asks the server for no page. It has four parts: Basic Information, Entitlement Tiers, Carry Forward and Maximum Balance, Employee
Selection. No setting was removed. What needs an answer (the numbers before employees move, the overlap of a new table, its review) stands
in the place of the form in the same drawer (`drawer-view.tsx`); no drawer opens over a drawer.

- **Its Save is the leave type's one Save.** The table and its employees are two cards of it, so a leave type has at most 24 cards. The
  drawer is drawn outside the step's box, and says itself which step its cards belong to (`data-leave-step`). Saved, it closes, and the
  message stands on the page. Refused, it stays open with the reason at the field and in its foot.
- **Two things are never unsaved behind one another (D5).** While another change of the leave type is not saved, opening a table or a new
  one asks HR to save that first. An address that opens one over such a change asks the same way.
- **Closing asks.** Cancel, X, Escape, a click beside it and the browser's Back ask first while something in it is not saved. A new table
  that is not created yet is asked about in its own words, and no Save sends it (D6: it is created from Review and Create).
- **The overlap check** is asked by one more card: a Save that holds the employees of a table asks whether two tables select the same
  employee, as the panel's own save did. A changed default table, or an edited table alone, still does not.
- **Three actions keep their own confirmation:** creating a table, stopping or deleting one, and switching carry forward to the tables.

**The list of every leave type's tables** edits nothing itself any more. Edit, and the choice of a leave type for a new table, open the step
of that leave type with the drawer open.

**It holds still.** Every part has its place before the figures come, the foot keeps its buttons where they are whatever it says, and the
drawers keep the place of their scroll bar. Measured at 1440, 1280, 768 and 390 pixels in six languages
(`test/entitlement-table-drawer-45febbb2.browser.test.tsx`, `test/entitlement-selection-panel-4a310717.browser.test.tsx`,
`test/entitlement-tables-page-ef42c78b.browser.test.tsx`).
