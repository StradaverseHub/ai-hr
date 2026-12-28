# A leave type chooses its own approval workflow (board ba72bef2)

Date: 28 December 2026. Status: built on branch `claude/leave-type-workflow-ba72bef2` for review. Migration 10880. Not
installed. The approved plan (revision 2) on item ba72bef2 is the requirement. This record grants no deployment authority.

It amends the leave type half of
[the priority rules record](2026-12-14-leave-type-approval-priority-rules.md): the rules editor, the conversion card and the
read-out of every company's steps leave the leave type's screen.

## Context

Basic Information answered "who approves it" with a table of every company's steps and a card that moved the assignments to
priority rules. HR asked for one field: which approval workflow does this leave type follow.

## Decisions

1. **One nullable column, `leave_type.approval_template_id`.** Its foreign key includes the tenant and has no cascade, so the
   database refuses to delete a chosen workflow by any path. No row is filled in: every leave type starts with no choice and
   routes as before.
2. **One routing point.** `resolveRequestApprovalChain` (core/leave.ts) asks the leave type's own workflow first, then the
   existing lookup. The choice is read in the same statement as the requester's facts, so no request path gains a query.
   Submission, on behalf, edit, resubmit, the per-date gate, CC, the previews, mobile, the assistant and the leave form's
   approval flow all resolve through it. Only an active workflow with at least one level is followed.
3. **"Does this workflow cover this employee" is one function**, `leaveWorkflowCoversEmployee`
   (core/leave-workflow-coverage.ts).
   A workflow has no scope today, so it answers yes. The routing and the confirmation both ask it.
4. **The screen can only choose.** The card posts the workflow's id. The service refuses an unknown id, another tenant's id,
   an inactive workflow and one without levels. Workflows are added, changed and copied in Settings > Approval Workflow.
5. **Only an administrator of every company may change it**, because a workflow covers every company. The service checks it
   (`isGroupAdmin`); others read the field, and their other changes on the tab still save.
6. **A chosen workflow stays available.** Making it inactive or deleting it is refused while a leave type has chosen it, and
   the message names the leave types, active or not. The choice and both guards hold the leave configuration lock, so two
   administrators saving together cannot leave a leave type on an unavailable workflow.
7. **HR confirms a change of approvers.** `previewLeaveTypeWorkflowChange` compares what each company follows now and after,
   from the assignments and workflows read once. It does not go through employees: where an assignment depends on the
   employee or the number of days, the confirmation lists each possible workflow. Nothing changes, nothing is asked.
8. **Emergency Leave.** Its applications are recorded as sick, annual or unpaid leave, each approved as that leave type
   (unchanged), so a workflow chosen on Emergency Leave itself decides nothing. Its screen says so.
9. **Duplicate copies the choice.** The new leave type is inactive until HR makes it active.

## What stays

- Assignments, priority rules of an account that already moved to them, the organisation default and the built-in steps keep
  deciding for a leave type with no choice. An assignment for a leave type with its own choice is listed as "Not used".
- `saveLeaveApprovalRules` and `convertLeaveApprovalRules` stay in core/leave-approval-rules.ts without a screen: they are
  what writes the rules the matcher still reads. An account that already moved has no editor for those rules now; it chooses
  a workflow on the leave type, or keeps its rules as they are.
- Per-date approval is unchanged and stands below the field.
- Requests already submitted keep the approvers and CC people frozen on them. One that is edited while it waits is routed again,
  as before this change, and then follows the choice.

## Evidence

- `test/leave-type-workflow-ba72bef2-db.test.ts`: routing on every path, no choice gives the same approvers and CC, refusals,
  permission, simultaneous saves, Duplicate, per-date, Emergency Leave and the comparison.
- `test/leave-type-workflow-read-budget-ba72bef2.test.ts`: the confirmation's reads at group scale.
- `test/leave-type-workflow-ba72bef2.dom.test.tsx` and `.browser.test.tsx`: every state of the field, keyboard, phone width.
