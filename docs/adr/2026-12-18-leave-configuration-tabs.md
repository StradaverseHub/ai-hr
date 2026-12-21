# Leave Configuration: four tabs over today's owners (board 9fc1a7ab, Stage 1)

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
  card with a new `paidSetting=1` marker (`paid = unpaid !== 'on'`), beside the unchanged `payrollImpact=1` card. Paid
  still drives unpaid-day counting in payroll (core/payroll.ts `unpaidDaysByEmployment`).
- Application Timing lost the two custom message boxes (backdating, advance notice). The submit and edit guards pass no
  custom text to `LeaveBackdatingNotAllowedError` / `LeaveAdvanceNoticeRequiredError`, so employees see the standard
  message; the action forwards those message keys only when a form carries the field, so stored JSONB is kept.
  The minimum-days message and the apply-time notice (F29) are unchanged.
- The entitlement table form hides Effective from behind "Schedule for a later date"; the hidden `validFrom` keeps
  posting today on create and the version's own date on edit.
- Header: Delete and Copy on every type, no Archive button. Delete on a type with records opens the archive pre-check
  worded as a delete and posts the existing archive action (history kept); without records it deletes as before.
