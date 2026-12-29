# Leave approval workflows are one ordered list (board 86f2a191)

Date: 29 December 2026. Status: built on branch `claude/leave-workflow-priority-86f2a191` for review. Migration 11060. Not
installed. The approved plan (revision 3) on item 86f2a191 is the requirement. This record grants no deployment authority.

It amends [the templates and CC record](2026-12-09-leave-approval-templates-cc.md) and
[the priority rules record](2026-12-14-leave-type-approval-priority-rules.md): in an account that uses the list, assignments,
priority rules and the organisation default decide nothing any more. It keeps
[a leave type's own workflow](2026-12-28-leave-type-approval-workflow.md).

## Context

Who approves leave was decided by assignments per company and leave type, then an organisation default. HR could not see which
workflow an employee follows without knowing both. Attendance already has one list that is read from the top.

## Decisions

1. **A workflow says itself who it applies to**: all companies or chosen ones (`leave_approval_template_company`), and up to ten
   eligibility groups in Attendance's shape and with Attendance's matching (`eligibility`). An empty eligibility is everyone.
2. **The first active workflow, by `priority`, that covers the employee decides.** None: Direct Superior, then HR. A leave type
   that chose its own workflow (10880) is asked first, and its choice counts for the employees that workflow covers
   (`leaveWorkflowCoversEmployee`, which 10880 left as the one place to answer this).
3. **One resolver**, core/leave-workflow-order.ts, in sets: submission, per-date decisions, CC, on behalf, edit, previews, the
   read-outs, the Employee ID search, the archive question and the conversion's replay all use its matching. The database function
   behind the leave form's Approval Flow (`app.leave_submission_approvers`) matches the same way.
4. **`priority` is a sort number, and the screen shows the rank.** An administrator of some companies may move only their own
   workflows, and row security refuses a write on the others, so a moved workflow takes a number between its neighbours'.
   A save by an administrator of every company numbers the list 1, 2, 3 again.
5. **One row per account says that the list is in use** (`leave_approval_workflow_order`), with the version that Save Order posts.
   Adding, archiving, restoring, deleting and reordering move the version; editing does not. Save Order with an old version is
   refused.
6. **An account changes over by an operator's script, not by the migration.** `scripts/convert-leave-workflow-order.ts` plans the
   list from the assignments or rules, writes it, sends every employee whose employment has not ended, leave type and day count
   through the real resolver, compares with the old lookups, and rolls everything back on one difference or without `--apply`.
   Somebody hired who has not started is judged on their own first day, as their application would be. A rule for a leave type
   or a number of days that the list cannot express is refused. The migration itself starts the list only where there is no
   assignment and no rule.
7. **Permission.** The service checks that every company of a workflow is the administrator's own; restrictive row policies on the
   workflow and its companies refuse the same writes that go round the service. `All companies` needs an administrator of every
   company.
8. **A value no chosen company has is refused, never dropped**, because an empty field means everyone. What a workflow already
   holds stays while every company it had is still chosen: a grade or a branch is stored only as it is today, so one promotion
   would otherwise stop HR from renaming the workflow.
9. **Archive replaces inactive.** The stored `active` flag stays. A workflow that an application followed
   (`leave_workflow_use`), or that an assignment or a rule names, cannot be deleted.
10. **Dragging, by pointer, touch or keyboard, is the only way to change the order** (owner, plan revision 3). WCAG 2.2 success
    criterion 2.5.7 asks for a way without dragging for people who use a pointer; there is none. This is recorded as an open risk.

## What means something else after the change-over

**A business unit is the one on the employee's own record.** An assignment for a business unit reached an employee through the unit
of their department. A workflow for a business unit asks for the unit on the employee's own placement, as Attendance workflows and
the priority rules do. The two can differ, and the employee's own unit can be empty. The conversion refuses while anybody who is
employed, or hired and not started, would get other approvers because of it, and names them; their unit has to be entered first.
It cannot see who comes later: after the change-over, somebody hired, or moved, without a business unit on their own record is not
covered by a workflow for a business unit, although their department belongs to it, and the next workflow that covers them decides.

## What stays

- The old tables and the default flag are kept unread after the change-over, and nothing writes them. After a code rollback
  the previous build routes by them again.
- Applications already submitted keep their approvers and CC people.
- Attendance and its workflows are unchanged.

## Evidence

- `test/leave-workflow-order-86f2a191.test.ts`: the order, unreachable workflows, eligibility, codes and search, without a database.
- `test/leave-workflow-order-86f2a191-db.test.ts` and `test/leave-workflow-list-86f2a191-db.test.ts`: the resolver on every path,
  and the service with its permissions, stale orders and simultaneous administrators.
- `test/leave-workflow-conversion-86f2a191.test.ts` and `-db.test.ts`: the plan, the replay with people who have not started, the
  refusals and a second run.
- `test/leave-workflow-order-11060-upgrade.test.ts` and `-policy-timing.test.ts`: the migration on a populated account and its
  cost at scale.
- `test/leave-workflow-order-read-budget-86f2a191.test.ts`: the reads of the pages and actions at group scale.
- `test/leave-workflow-list-86f2a191.dom.test.tsx`, `test/leave-workflow-form-86f2a191.dom.test.tsx` and
  `test/leave-workflow-list-86f2a191.browser.test.tsx`: the screens, keyboard, touch, widths and languages.
- `test/leave-workflow-reach-86f2a191.dom.test.tsx`: the list and the View page say the same of a workflow that is not reached.
