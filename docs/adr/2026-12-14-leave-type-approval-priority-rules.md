# Leave type approval priority rules on tab 5 "Who approves it" (board d2736b4c, part 2)

Date: 14 December 2026. Status: built on branch `claude/leave-approval-rules-d2736b4c` (stacked on part 1,
`claude/leave-approval-templates-d2736b4c`). Migration: `8990_leave_approval_rules`. Not installed. The approved plan on
item d2736b4c is the requirement. Part 1 is recorded in
[2026-12-09-leave-approval-templates-cc](2026-12-09-leave-approval-templates-cc.md). This record grants no deployment
authority.

## Context

Templates were assigned to leave types on the Approval Workflow screen through an assignment manager. Each assignment
(`leave_approval_policy`) named one company, an optional leave type, one organisation dimension and a day range. Its
rank came from how specific it was, not from an order the administrator could see. The plan moves the assignment onto
each leave type. Tab 5 becomes an ordered list: Priority | Who it applies to | Days | Template. The conditions are the
same criteria picker Attendance approval workflows use, plus Grade Group. The first rule that fits decides.

## Decisions

1. **One owner per phase.** `leave_approval_rule` is versioned: a change supersedes the current row and inserts the
   next version. Nothing is ever deleted. It owns routing once the tenant has a `leave_approval_rule_cutover` row.
   Before that, `leave_approval_policy` routes exactly as before, and tab 5 shows the old read-out with the conversion
   card. After the cutover, every old assignment writer refuses (`refuseOldAssignmentWriteTx`). The assignment manager
   and the scope list leave the Approval Workflow screen; only escalation stays there.
2. **First match by priority.** Only rules that name the request's company are checked, from the lowest priority up.
   A rule fits when the employee matches one of its OR groups and the day count is inside its range. An empty group
   list means everyone in its companies. A rule with a day range never fits an unknown day count. When no rule fits,
   "Everyone else" applies: the organisation default template, then the built-in Direct Superior → HR Admin chain. The
   decision source stays `rule | tenant-default | fallback`.
3. **Attendance's matching, resolved in one statement.** Criteria are resolved by `core/org-criteria.ts`, the
   predicate Attendance uses. A grade group is translated to its member grades. All candidate rules of a request are
   resolved together (`resolveOrgCriteriaTargetsBatch`), never one query per rule.
4. **Save checks are shared by the client and the service** (`lib/leave-approval-rules.ts`):
   - priorities are unique whole numbers from 1 to 9999;
   - a template is required and must be active;
   - every condition group has at least one condition;
   - days are 0 to 366, with From no more than To;
   - at most 500 rules;
   - a rule for everyone in a company must come after every other rule of that company (`hidesRulesBelow`).

   The save sends the whole list with the versions it was loaded at. A list changed by someone else since is refused
   as stale.
5. **Company scope.** A company-scoped administrator may add, change or remove only rules whose companies are all
   theirs. Other rules are shown locked and must come back unchanged. Row security enforces the same rule:
   - insert needs every company in `app.admin_company_ids()`;
   - supersede needs the same;
   - read is tenant-wide, because a requester resolves their own chain (as with `leave_approval_policy`). A
     company-scoped administrator therefore sees every rule, so priorities stay unique across the leave type.

   The policies call `(select app.is_admin())` and `(select app.admin_company_ids())` as InitPlans (ADR 0181). Timing is
   in `test/leave-approval-rules-8990-policy-timing.test.ts`.

   **Owner decision, 14 December 2026 ("Go with A").** Main's read-cost ratchet (PR 475) refuses direct application
   calls of the per-row access functions, `admin_company_ids` included, and main has no set-based administration-scope
   reader outside that list yet. So:
   - The save reads no scope of its own; row security decides. A rule of another administrator's companies is invisible
     to the supersede, so fewer rows change than were asked for; a new version naming such a company fails the insert's
     WITH CHECK (42501). Both are the same 'scope' refusal, and the whole save rolls back. The conversion asks the
     cutover insert policy first, in a savepoint that is always rolled back, so a dry run is refused like a real one.
   - The employee search, the picker's labels and which rows show as locked read
     `(select app.access_workforce_companies('workforce.view'))` once per statement: the companies whose staff the
     administrator may view. An administrator with a Workforce view deny override sees none of that company's staff or
     labels, and its rows show as locked (row security would still accept their edit). The 7210 reader needs a real
     role assignment: a session whose administrator grants are claims only (no role assignment) gets an empty set, so
     it finds no staff and every row shows as locked.
   - `app.leave_approval_rule_company_in_use` (below) and part 1's `app.leave_approval_cc_claim` keep their exact
     administration checks and are recorded owner exceptions in `test/read-cost-ratchets/README.md`.
6. **The conversion proves itself first.** The conversion is an in-app command: Check (a dry run), then Convert now. It
   replays every current employment × leave type × day probe through the old ranking and through the new rules. Convert
   now is offered, and the cutover row is written, only when there are zero differences. How old rules become new ones:
   - Identical old rules of several companies merge into one line.
   - A rule that can never win today is not carried over and is counted as unreachable.
   - A rule with its own levels is carried over through a new template with those levels.
   - The conversion needs an administrator of every company, and can run only once.
7. **Retention.** A company named by a current rule cannot be deleted (`leave_approval_rule_company_delete_guard`,
   23503). `app.leave_approval_rule_company_in_use` reports it to the company-reference registry. A template used by a
   current rule cannot be made inactive. A leave type that has ever had a rule is leave type history
   (`core/leave-type-refs.ts`): every rule version is kept and the application cannot delete one, so the type shows
   Archive and Delete refuses with the reason. `leave_approval_rule(leave_type_id)` is indexed over every version for
   that check and for the foreign key.
8. **Test an employee.** Tab 5 tests a chosen employee and day count against the saved rules. It shows the rule that
   decides (or the default or built-in chain) and the resolved levels and CC, using part 1's preview.

## Open points for the owner

- Business unit matching follows Attendance: the assignment's business unit. The old rules used the department's
  business unit. If that moves anyone's approver, the dry run reports it and the conversion is refused. The data then
  has to be corrected, or the rule rewritten, before converting.
- Conversion is not automatic on deployment: an administrator of every company runs it from tab 5.
- New events use aggregate types `leave-type` (rule saves) and `tenant` (the conversion). Whether company-scoped
  administrators should see them in the audit view follows the existing audit rules and is not changed here.
- A company named by a rule now blocks the company's deletion. Old assignments were deleted with the company.
- The conversion's replay is built in memory: one matcher statement over lines × employees. At very large tenants it may
  have to become a bulk job. The read-budget test measures it at 3,000 employments and 71 companies.

## Evidence

- `test/leave-approval-rules-d2736b4c.test.ts` covers: conversion and replay, first match, the default and built-in
  chains, request steps, the list checks, scope, the template and company retention.
- `test/leave-approval-rules-read-budget-d2736b4c.test.ts` measures the four actions at group scale.
- `test/d2736b4c-leave-approval-rules.dom.test.tsx` covers the rendered tab 5 editor and the conversion card.
- `test/leave-approval-rules-8990-policy-timing.test.ts` times the 8990 policies.
