# Leave approval templates: one level enforced as written, CC, and full-page templates (board d2736b4c, part 1)

> Amended 29 December 2026 by [the ordered list of workflows](2026-12-29-leave-approval-workflow-order.md) (board
> 86f2a191): in an account that uses the list there is no organisation default and no assignment, and inactive is called archived.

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

## Addendum: superiors up to the fifth level (28 December 2026)

Board bf9cab9e, stage 1. Leave Approval Workflow follows the attendance one: Direct Superior is one approver source with a
level, first to fifth. This replaces D3 of the addendum of 22 December ("superiors stop at Manager's Manager"). It also
replaces its decision 3 ("no any order") as a direction: the owner approved asking everyone at the same time as **stage 2**.
Until stage 2 was built, decision 3 described what the program did, and the screen said so. Stage 2 is the addendum of 29
December 2026 below.

### Decisions

1. **One source type, five stored kinds.** Levels 1 and 2 stay stored as `direct_manager` and `manager_manager`, so no saved
   workflow and no submitted request is rewritten. Levels 3 to 5 are `third_level_manager`, `fourth_level_manager` and
   `fifth_level_manager`. `SUPERIOR_LEVEL_KINDS` (lib/leave-approval-kinds.ts) is the only list of the order;
   `app.leave_superior_kinds()` holds the same list for the database, and a test compares the two. A saved Manager's Manager
   reads as Second-Level Direct Superior everywhere.
2. **One walk up the reporting line, in the database.** `app.leave_superiors(uuid[])` (migration 10830) answers for a set of
   employees in one statement: at most five steps, each person once, never the applicant. It follows one current
   administrative line per person: valid today, not superseded, the newest first. Submission, the on-behalf queue,
   notification, CC and the decision all read it, and so do the three security functions, so they cannot disagree.
3. **The step belongs to whoever holds that level today.** A level 2 to 5 step is decided by the person at exactly that
   level, by HR, or by a stand-in whose one cover reaches the employee and every superior in between. A superior of another
   level, and a former superior, are refused by the service and see nothing through row security.
4. **Turn access is unchanged in kind.** A superior who has no other access sees the one request while the step waits for them,
   as ADR 2026-12-22-leave-approver-turn-access says for the approvers it covers.
5. **A level can hold several superior levels, each once.** The same level twice would ask one person twice; the form does
   not offer it and the service refuses it.
6. **Everyone Needs to Approve (was All Approvers) accepts one Selected Employees source.** Each person is stored as a
   source of their own, in the order shown. The service accepted that shape already. The consequence recorded on 22 December
   ("cannot be saved") no longer applies.
7. **Employees are searched on the server.** The form, the CC list and the previews ask for a page at a time, within the
   administrator's companies. Only people a template already holds are read with the page, whoever of them has left.

### Consequences

- A level nobody holds is skipped, as before, and Preview names it. A superior who has left keeps their place in the line:
  the step waits for HR rather than moving to somebody else.
- An employee with several current administrative lines has one second superior now, from the newest line. Superseded lines
  no longer give a new request an approver or a CC person; ADR 2026-12-22-leave-stand-in-final-decision (decision 11) said
  the same for stand-ins only.
- Going back to a release before this one while a template or a waiting request uses levels 3 to 5 would leave those steps
  to HR, because that release does not know the kinds. The database functions keep answering that release for levels 1 and 2.

### Verification

- Stored templates unchanged: `test/leave-approval-levels-baseline-fda51b37.test.ts`, untouched.
- The walk, the service and the security functions on the same cases: `test/leave-approval-levels-bf9cab9e-db.test.ts`.
- Time and pages read at scale: `test/leave-approval-levels-10830-timing.test.ts`.
- The form: `test/leave-approval-level-cards-fda51b37.dom.test.tsx`, `test/leave-approval-levels-bf9cab9e.dom.test.tsx` and
  `test/leave-approval-levels-bf9cab9e.browser.test.tsx` (1280 and 375 pixels wide, by keyboard).

## Addendum: the approvers on the leave form (28 December 2026)

Board 4ba2e127. Request and Request on Behalf show who will approve an application before it is submitted: each level in order
with the approver's name, Employee ID and position.

### Decisions

1. **One set of rules.** `leaveSubmissionApprovalFlow` (core/leave.ts) calls what the submission calls: the resolver, the gate
   that decides whether steps are written, the expansion of a level that runs in order, and the drop rule
   (`resolveChainStepsTx`). It holds no rule of its own and stores nothing. An application whose workflow writes no step is shown
   with whoever the decision path accepts: the employee's superior, or HR where no superior is recorded.
2. **The employee on the form, never the person filling it in.** The read authorises its subject as the submission does. An
   employee named and refused gives nothing; it does not fall back to the caller. Refused, unknown and failed look the same.
3. **Names come from one function.** An employee cannot read a superior's record. `app.leave_submission_approvers` (migration
   10870) names an approver to the employee, or to somebody who sees that employee and may apply on behalf, and only where the
   approver can really be asked: one of the five superiors of `app.leave_superiors`, a head, or a person named in a workflow in
   use for the employee's company. It returns the name, the Employee ID and the position, never to an agent, and for at most 500
   ids. A role counts only while the login still holds it. Board 40efe4ea names the approvers of applications that exist, for HR,
   in a function of its own (migration 10840): other people call that one, so the two stay apart.
4. **An approver who cannot act is not explained.** Somebody who left is shown as "not available", without a name or a reason.
   In a level where any one is enough they are left out while another approver remains.
5. **Emergency Leave is split in one place.** `planEmergencyLeavePartsTx` works out the applications an Emergency Leave without a
   balance source is filed as, with the day shares of `planEmergencyPaidParts` (ADR 2026-12-28, half-day shifts). The submission
   writes them; the form asks who approves each, and shows the list once when they agree. The same holds for an application that
   too little notice turns into another leave type.
6. **The section is not a condition.** It stands below the dates, keeps its height while it is refreshed, and never shows an
   answer for another employee or leave type. When it cannot be read, Submit works as before.

### Consequences

- A preview can differ from the application when a workflow, a rule or the reporting line changes in between. The submission
  decides.
- The function's list of approvers is an outer limit and so slightly wider than one application: it also names a person whom
  another leave type's workflow of the same company names.
- The on-behalf check of one chosen employee (`leaveOnBehalfPersonTx`) reads that employee's company alone. It used to work out
  every company the caller may act for, which took about 0.3 seconds for an administrator given 71 companies one by one, and the
  form now asks it again with each change.
- Edit, Edit & Resubmit and the mobile app do not show the section.

### Verification

- What the form shows against the steps that submitting writes, refusals through the database as the restricted role, and the
  statement count: `test/leave-approval-flow-4ba2e127-db.test.ts`.
- The applications Emergency Leave is split into, before and after the change: `test/leave-emergency-split-baseline-4ba2e127.test.ts`.
- The form: `test/leave-approval-flow-4ba2e127.dom.test.tsx` and `test/leave-approval-flow-4ba2e127.browser.test.tsx`.

## Addendum: asking everyone in a level at the same time (29 December 2026)

Board bf9cab9e, stage 2. **This replaces decision 3 of the addendum of 22 December 2026** ("No 'All Approvers in any order' for
leave"). Whether the approvers of a level are asked one after another is now the Sequential Approval box and nothing else, with
either approval mode, as it is for attendance:

| Approval mode | Sequential Approval | Who is asked |
| --- | --- | --- |
| Any One Approver | off | everyone, and the first answer decides |
| Any One Approver | on | one source at a time, in the order shown |
| Everyone Needs to Approve | off | everyone at once, in any order; the level closes when all have approved |
| Everyone Needs to Approve | on | one approver at a time, in the order shown |

### Decisions

1. **The unticked box is what is stored.** `askTogether: true` stands beside `sequentialSources` and `mode: 'all_required'` on the
   level. A workflow saved before has no such key, keeps asking one after another and opens with the box ticked, until HR unticks
   it and saves (D4). With the box ticked the stored bytes are exactly those of before.
2. **One row for each approver, as before, and two new facts on it.** `leave_approval_step` and `leave_cancellation_step` gain
   `level_index` and `open_together` (migration 10920). Both are null on every row written before, which reads as one at a time.
3. **One definition of the open steps.** The first pending step and, when its level is asked at once, the other pending steps of
   that level. `openLeaveSteps` (lib/leave-open-steps.ts) for the application, `app.leave_open_steps` and
   `app.leave_cancellation_open_steps` for the database. Deciding, waiting lists, counts, escalation, stand-ins, turn access,
   Approve on Behalf, cancellations, the phone and every screen ask one of these; the same cases are put to all three.
4. **One decision is one person's answer.** It closes every open step that asks that person, however often the level names them,
   and never the step of somebody else. A person who is an approver and also stands in for another one answers for themselves
   first and is then asked again for the other. HR closes one approver's steps, or one role's step, at a time.
5. **One rejection ends the request at once (D3)**, whoever has already approved. The steps nobody decided stay as they were, and
   the request is no longer waiting, so nobody is asked.
6. **Two decisions at the same moment both count.** A decision holds the request's row before it reads the steps, as every leave
   decision already did, so the second one sees what the first wrote. The last approval closes the level, and the final effects
   (balance, dates, payroll, messages) run once.
7. **A person sees the request only while an open step waits for them**, as ADR 2026-12-22-leave-approver-turn-access says. In a
   level asked at once that is until they have decided; the others in the level do not keep it open for them.
8. **Each open step is late on its own.** Escalation counts from when the level opened and goes to the next level, once for each
   approver who has not answered.
9. **Approval date by date stays for requests with a single approver.** A level that needs everyone has more than one.

### Consequences

- A level that needs everyone and names one person twice has two rows. Lists count rows ("1 of 3 approved"), so one approval can
  move the count by two.
- A release before this one reads a level asked at once as one after another: it asks the first pending row, refuses the others
  until it is their turn, and approves the request only when no row is pending. It cannot approve a request that still waits for
  somebody. A workflow opened and saved in such a release loses `askTogether` and asks one after another again.
- A review an assistant prepared before the migration is prepared again: it carries a digest of the whole step row.
- There is still no message to an approver when a leave request reaches them; the waiting lists and counts show it. A cancellation
  request does send one, and a first level asked at once sends it to each of its approvers.

### Verification

- The definition, deciding in every order, two decisions at once, one person twice, stand-ins, rejection, withdrawal, edit,
  cancellation, turn access and row security: `test/leave-approval-together-bf9cab9e-db.test.ts`.
- Rules, words and the form: `test/leave-approval-together-bf9cab9e.test.ts`, `test/leave-approval-level-cards-fda51b37.dom.test.tsx`
  and `test/leave-approval-levels-bf9cab9e.browser.test.tsx`.
- The real pages in a browser, with the keyboard, at three widths in English and Tamil:
  `test/leave-approval-together-bf9cab9e-rendered.test.ts`.
- Stored templates unchanged: `test/leave-approval-levels-baseline-fda51b37.test.ts`, untouched.

## Addendum: the two approver sources of attendance (31 December 2026)

Board bf9cab9e, revision 3. The approver sources of a leave level are the two of attendance, Direct Superior and Selected Employees, and
"Who it applies to" says its groups in attendance's words. HR, HR Manager, Payroll, Department Head, Business Unit Head and Custom Role
are no longer offered. There is no migration: every shape below could be stored before.

### Decisions

1. **An older source stays where it is stored, and nowhere else.** The card is labelled "Older source"; it can be kept, moved, replaced
   or removed, and once it is changed it is gone from the list. `OLDER_SOURCE_KINDS` (lib/leave-approval-kinds.ts) is the only list of
   the six. `LEVEL_KINDS` and every reader keep them, because stored workflows and submitted requests hold them.
2. **The writers refuse what the form does not offer.** `refuseAddedOlderSources` compares the posted levels with the stored ones, under
   the writer's lock: a workflow may hold as many sources of an older kind as it has stored, and a new workflow or a copy none. It names
   the source and its level. `saveLeaveWorkflow`, `createApprovalTemplate`, `updateApprovalTemplate` and `duplicateApprovalTemplate` ask
   it. Restoring an archived workflow, the change-over to the ordered list and the consolidation carry stored levels and do not.
3. **"HR can approve instead of this superior" is one superior with HR as the only alternate.** That is what "Direct Superior or HR"
   always was in the table, so those levels open with the box ticked and are saved byte for byte. HR listed first, or beside other
   sources, stays a source of its own. The box can be used with Any One Approver and exactly one Direct Superior source, as in
   attendance; other sources take the tick away. It is not ticked on a new level.
4. **A level nobody can decide is still skipped, and a request is never approved by it.** With the box ticked HR remains when there is no
   superior. Not ticked, the level is skipped; when no level is left the request has no steps and waits until the superior or HR
   decides it. The text that said such a request is approved was wrong and is corrected.
5. **Leave stays kinder than attendance.** An employee whom no workflow covers still applies, and the built-in route, Direct Superior then
   HR, stays.

### Consequences

- A level that must end with HR names HR people as Selected Employees. When one of them leaves, somebody has to replace them; HR can act
  on the request meanwhile.
- A workflow that the change-over adds, "Direct Superior, then HR", holds an older source and shows the label.
- Going back to a release before this one changes nothing stored: it offers the older kinds again.

### Verification

- The rules without a database: `test/leave-approval-sources-bf9cab9e.test.ts`.
- Every writer, every stored shape, and what the tick does to a request: `test/leave-approval-sources-bf9cab9e-db.test.ts`.
- The form: `test/leave-approval-sources-bf9cab9e.dom.test.tsx` and `test/leave-approval-sources-bf9cab9e.browser.test.tsx` (1280 and
  390 pixels wide, six languages, and what moves).
