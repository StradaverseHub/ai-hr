# Leave type approval priority rules on tab 5 "Who approves it" (board d2736b4c, part 2)

> Amended 28 December 2026 by [the leave type's own approval workflow](2026-12-28-leave-type-approval-workflow.md) (board
> ba72bef2): the section is called Approval and holds one field. The rules editor, "Test an employee" and the conversion card
> described below are no longer on the screen. Amended 29 December 2026 by
> [the ordered list of workflows](2026-12-29-leave-approval-workflow-order.md) (board 86f2a191): an account that uses the list
> no longer reads these rules.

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
   and the scope list leave the Approval Workflow screen; only escalation stays there (amended by the addendum of
   23 December 2026: escalation is gone too).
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
- The read budget of the four actions and the test of the rendered tab 5 editor and conversion card left with that screen
  (board ba72bef2).
- `test/leave-approval-rules-8990-policy-timing.test.ts` times the 8990 policies.

## Addendum, 23 December 2026 (board d8f83691): escalation leaves the screen, Assignment Template goes when it decides nothing

Built on branch `claude/leave-approval-screen-d8f83691`. No migration. The approved plan (revision 2) on item d8f83691
is the requirement. This addendum amends decision 1, which ended "only escalation stays there". It grants no deployment
authority.

### What changed

1. **Approval Escalation Settings is gone for every company**, on the Approval Workflow screen and in the read-out of
   each leave type's "Who approves it", before and after the conversion. Its form, its action
   (`saveLeaveEscalationPolicyAction`) and its messages are removed.
2. **Leave escalation cannot be switched on.** `setLeaveEscalationPolicy` accepts only `enabled: false` and refuses
   anything else before it reads or writes. Switching off still works and still writes its audit event.
3. **The columns, the nightly sweep and past history stay.** `company.escalation_*`, `core/leave-escalation.ts`, the
   `leave-request.escalation-due` notification and the "Escalated" line of old approval histories are unchanged. A
   company that still has escalation on would therefore keep sending alerts that no screen shows. That is why step 1
   of the release counts them first.
4. **Assignment Template shows only while assignments decide.** The condition is: the tenant is not converted, and at
   least one active template assignment exists anywhere in the tenant. It counts the whole tenant, not the companies in
   view. `leave_approval_policy` is readable tenant-wide, so a company-scoped administrator with none of their own
   still sees the section, empty, and no other company's row reaches their page.
5. **"Rules with their own scope or chain" keeps its own condition** (not converted). A rule with its own steps and no
   template was never listed or editable in Assignment Template, so such a rule alone does not show the section. It is
   still listed read-only and becomes a priority rule at the conversion.
6. **The texts name a place that can change the answer.** The sentence above the templates points to the leave type's
   "Who approves it". The read-out and the read-only list point to Assignment Template while it is shown, and to the
   move to priority rules when it is not.
7. The page and the read-out no longer read each company's escalation settings in a transaction of its own, so the
   Approval Workflow page costs a group no more statements than one company. It has a read budget now
   (`test/leave-approval-workflow-read-budget-d8f83691.test.ts`).

### Release steps

Every count is read-only. Reading production needs the owner's permission, and so does installing there.

1. **Count, before the release is installed.** On the target database, as the owner role:

   ```sql
   begin transaction read only;
   -- a. Companies that still have leave escalation on. Must be 0 rows before installing.
   select tenant_id, id, legal_name, escalate_after_days, escalation_target, escalation_target_role
     from company where escalation_enabled order by tenant_id, legal_name;
   -- b. Per tenant: converted or not, active template assignments, and active rules with their own steps.
   select t.id as tenant_id, c.converted_at,
          count(p.id) filter (where p.template_id is not null) as template_assignments,
          count(p.id) filter (where p.template_id is null) as own_step_rules
     from tenant t
     left join leave_approval_rule_cutover c on c.tenant_id = t.id
     left join leave_approval_policy p on p.tenant_id = t.id and p.active
    group by t.id, c.converted_at order by t.id;
   rollback;
   ```

2. **If (a) returns any company, stop.** An HR administrator of that company switches it off on the screen that is
   installed today: Leave > Settings > Approval Workflow > Approval Escalation Settings. Then count again. Do not
   install while (a) returns a row: this release removes the only screen that can switch it off.
3. **Install.** Nothing converts by itself. A tenant with template assignments keeps Assignment Template.
4. **Check the conversion.** For each tenant that (b) shows as not converted and with assignments, an HR administrator
   **of every company** opens any leave type, goes to "Who approves it" and presses "Check the conversion". It writes
   nothing. It replays every current employee, leave type and length of leave through the old assignments and the new
   rules.
5. **Convert now**, only when the check says nobody's approver changes. The same administrator presses it once. It
   covers every leave type of the tenant and **cannot be undone or run twice**. If the check finds a difference, nothing
   converts, Assignment Template stays and keeps deciding, and the differences go to HR to correct first. The known
   cause is an employee whose own business unit is not their department's (see the open points above).
6. **Confirm the screen.** Approval Workflow shows the templates, their preview and nothing below. Each leave type's
   "Who approves it" shows the priority rules, and "Test an employee" gives the expected approvers for a few employees.
   Count (b) again: the tenant has a `converted_at` and no active assignment.

After the conversion a leave type that has ever had an approval rule can be archived but not deleted (decision 7).

### Later clean-up, a separate item

When every installation has converted: remove the assignment manager, its two actions and the old assignment writers.
Once no company has escalation on, remove the nightly sweep and the `company.escalation_*` columns. Past history stays.

### Evidence

- `test/leave-approval-workflow-sections-d8f83691.test.ts` renders the page and the leave type with the real English
  words, in every state, with companies that still have escalation on. It compares approvers and copies before and after
  the conversion for every employee, company, leave type and length, and in the requests they file.
- `test/leave-approval-escalation.test.ts` covers the refusal to switch on, switching off, and the unchanged sweep.
- `test/leave-approval-workflow-read-budget-d8f83691.test.ts` measures the page at 71 companies.
