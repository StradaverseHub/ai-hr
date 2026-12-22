# Leave approval templates: one level enforced as written, CC, and full-page templates (board d2736b4c, part 1)

Date: 9 December 2026. Status: built on branch `claude/leave-approval-templates-d2736b4c`, migration
`8970_leave_approval_cc`, not installed. The approved plan on item d2736b4c is the requirement; this is its part 1
(part 2 moves template assignment to the leave type). This record grants no deployment authority.

## Context

Leave Settings > Approval Workflow kept reusable approval templates in a side drawer, beside the assignment card. Three
problems were reported and confirmed in code:

- A one-level template wrote no `leave_approval_step` row. The request was then decided through the generic gate, so
  the applicant's Direct Superior could approve a level configured for a named employee or for HR.
- Templates had no CC. Attendance approval workflows already copy people on each decision (migrations 0592/2126).
- The page did not match the Attendance workflow layout the reporter uses: there was no list with View, Edit, Copy and
  Preview, and the organisation default could be made inactive or deleted. That left every unassigned leave type with
  no template.

## Decisions

1. **One level is enforced as written.** `requiresApprovalSteps` (core/leave.ts) is false only for a single plain
   Direct Superior level with no alternates, the shape a request has always had when no template applies. Every other
   chain, one level or more, writes its steps. The steps' own approver decides, and HR administrators can still clear
   any step, as before. Per-date decisions check the pending step's approver too (`assertCanDecidePerDateTx`) and close
   the step. Requests already pending keep the shape they were submitted with.
2. **CC is part of the template and is frozen on the request.** `leave_approval_template.cc` holds the sources: the
   applicant's Direct Superior and/or named employees, at most 20, validated by `lib/leave-approval-cc.ts`. A named
   employee must be one the administrator can read. At submission the sources resolve to employments, and those are
   stored on `leave_request.approval_cc` (at most 50), like the approval steps. A later template edit never re-routes a
   pending request. The applicant is never copied. Editing a pending request re-resolves the CC with its chain, and a
   split copies it.
3. **Delivery mirrors Attendance CC.** An AFTER INSERT trigger on `domain_event` queues one
   `leave_approval_cc_delivery` row per frozen recipient for six events: level approved, approved, rejected,
   withdrawn (self-cancelled), cancelled by HR, and a cancellation approved. The message is a fixed allowlist:
   reference, employee, leave type, dates, level, action, decided by, time. Reasons, remarks and attachments are never
   copied. A recipient with no login or no email is not queued. Immediately before sending, the relay re-reads:
   - that leave email is on for the tenant;
   - the recipient's own leave email consent;
   - an active login whose email still matches;
   - an active employment in the request's company tree, with a role covering it;
   - that the recipient is still frozen on the request.
   The sweep claims rows through `app.leave_approval_cc_claim` only when the relay reports the `leaveCc` capability. CC
   grants no approval right and no access to the request.
4. **Two relays.** The embedded HR login relay (`lib/internal-auth/notification-mail.ts`) uses the `internal_auth_*`
   wrappers granted to the application role, so it works on deploy. The standalone identity-email agent needs its
   installation grant step (`workflowEmailDatabaseGrants`) re-run and the new agent bundle installed. Until then it does
   not report the capability, and rows stay pending rather than failing.
5. **The read rule is set-based (ADR 0181).** The delivery table's administrator read rule calls
   `app.principal_snapshot_current()` and `app.admin_company_ids()` once per statement (InitPlans), never once per row.
   The claim function reads the administrator's companies once. `test/leave-approval-cc-8970-policy-timing.test.ts`
   times it on the 71-company fixture. It is also the timing evidence for 7360, which defines `admin_company_ids()`,
   because this is the first rule to call it.
6. **Templates are full pages.** The template list shows Name, Approval levels, CC, Used by, Status and the actions
   View, Edit, Copy, Preview, Make inactive and Delete. Add, Edit and Copy are pages under the route, with numbered
   sections: details, levels, CC, Preview, Save. Copy opens Add prefilled, and nothing is created until Save. The
   drawer (`ApprovalTemplateManager`) and `duplicateApprovalTemplateAction` are removed, so there is still one save
   path, `saveApprovalTemplateAction`. Preview resolves the draft for one real employee through the same facts and drop
   rule as submission (`previewApprovalTemplate`, `previewApprovalTemplateAction`). It is read-only and admin-only.
7. **Guards.** The screen key `leaveApproval` moves from `scopedSession` to `scopedAdmin`, and its new routes are
   registered. Every write already needed an HR administrator, and the new pages read employees, so non-administrators
   no longer open the screen. `scopedAdmin` keeps the company scope the key exists for. Make inactive and Delete are
   refused for the organisation default (as they already were while any rule uses the template), and the list says
   why instead of offering the action.

## Consequences

- An organisation whose templates have a single HR or named-employee level gets the routing it configured. Direct
  Superiors who used to approve those requests no longer can. Requests already pending are unaffected.
- Assignment stays on this page until part 2, so assigning keeps working between the two releases.
- The organisation's standalone email agent sends no leave CC until its operator re-runs the workflow-email upgrade.
  Queued rows wait; nothing is lost.
- The page and form still load the full scoped employee list for the pickers, as the drawer did. The list and View
  pages no longer read employment status. Budgets are registered in
  `test/leave-approval-template-read-budget-d2736b4c.test.ts`. A server-side employee search, like Attendance's, is
  the next step if the budget run shows the list is too large.

## Verification

- Focused behaviour: `test/leave-approval-one-level-d2736b4c.test.ts` and `test/leave-approval-cc-d2736b4c.test.ts`
  (database).
- Rendered form: `test/d2736b4c-approval-template-form.dom.test.tsx`.
- Read budgets and rule timing: the two evidence files above.
- Migration 8970 (first reserved as 8810) was dry-run on a populated local database in a rolled-back transaction. One row was queued for a
  named recipient, none for the applicant, and the reason was absent. There was no target without consent, and
  `finish('skipped')` was accepted.
- The database tests run only in the focused GitHub workflow.

## Addendum, 22 December 2026: a mode per level and sources in order (board fda51b37, stage 1)

Status: built on branch `claude/leave-approval-levels-fda51b37`, no migration, not installed. The approved plan on item
fda51b37 is the requirement. Stage 2 is not part of it.

Until now a level with several approvers always meant "any one of these", and the form had one mode for the whole
template. The owner asked for the Attendance arrangement: each level has its own approval mode and may ask its approver
sources one after another.

### Decisions

1. **Two optional keys on a stored level.** `sequentialSources: true` asks the level's sources in the order listed, and
   `mode: 'all_required'` asks every approver. Each approver of such a level carries a `source` number. The keys are
   written only when they change the routing. The sanitizer drops them from a level with fewer than two sources, and
   drops `mode` without `sequentialSources`. Every level stored before this is read and written byte for byte as it was.
2. **A sequential level is compiled to consecutive steps.** `expandLevelToSteps` (lib/leave-approval-kinds.ts) is the
   only place that says what the two settings mean:

   | Approval mode | Sequential Approval | Steps |
   | --- | --- | --- |
   | Any One Approver | off | one step that any of the approvers clears (as before) |
   | Any One Approver | on | one step per source; any one person of the source clears it |
   | All Approvers | on | one step per approver, in the listed order |

   The compiled steps are ordinary levels. The drop rule, `leave_approval_step`, escalation, the decision gate and
   per-date approval work on them without a change. Compiling comes before the drop rule, so somebody missing skips their
   own source only. Per-date approval counts steps, so a one-level template that needs two decisions is not decided date
   by date.
3. **No "All Approvers in any order" for leave (D1).** It would need several people deciding one step at the same time.
   With two or more sources, All Approvers ticks and locks Sequential Approval. The service refuses a post that asks for
   anything else, rather than cleaning it into a different routing.
4. **No typed-in CC addresses (D2), and superiors stop at Manager's Manager (D3).** The CC sources keep their stored
   shape. The form shows them as cards whose order is the stored order.
5. **Chains are compared by `approvalChainKey`.** It includes the mode, the order and the grouping, and separates levels
   from approvers. Rule conversion and "everyone else" templates used one separator for both, so a single level "Direct
   Superior or HR" compared equal to Direct Superior and then HR. They no longer do.
6. **A level that runs in order may add at most 20 steps to a request.** The CC message refuses a step number above 20.

### Consequences

- A request can have more steps than its template has levels. Lists, escalation and CC email number the steps.
- All Approvers over one Selected Employees source with several people cannot be saved: with one source there is no
  order to run by, and any one of them could approve alone. Each person is added as a source instead.
- Named employees in neighbouring sources of a level that does not run in order reopen as one source. The routing is
  the same.
- A role source counts as one approver, whoever holds the role, and an HR administrator can still clear any step.
- Going back to a release before this one while a sequential level is stored would read that level as "any one of these".

### Verification

- Stored templates unchanged: `test/leave-approval-levels-baseline-fda51b37.test.ts`, first run against the code before
  this change.
- Rules, database behaviour and the rendered form: `test/leave-approval-level-modes-fda51b37.test.ts`,
  `test/leave-approval-level-modes-db-fda51b37.test.ts` and `test/leave-approval-level-cards-fda51b37.dom.test.tsx`.
