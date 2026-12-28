# Leave reasons: one HR-kept list, recorded as wording plus id (board f03e1456)

Date: 18 December 2026. Status: built on branch `claude/leave-reasons-f03e1456` for review. Migration:
`10190_leave_reason` (journal index 13590). Not installed. The approved plan on board item f03e1456 (revision 1) is the
requirement. This record grants no deployment authority. Amended 29 December 2026 by
[leave reasons by leave type](2026-12-29-leave-reasons-by-type.md) (board df384f3d): whether a reason is asked, and which ones,
is now a setting of the leave type.

## Context

"Reason (optional)" on a leave application was a free-text box, so HR could neither sort nor report on reasons.
The owner asked for a list HR keeps under Leave Settings: one flat table (no categories), search, Add, Edit,
Activate / Deactivate, never delete, and the application forms picking from it. Whether a reason is required per
leave type belongs to board item 0a9934e0, which is not built; until it is, the reason stays optional. Emergency
Leave's three fixed categories decide which balance pays and are not reasons in this sense; they are unchanged. The
mobile app's picker is a separate mobile release.

## Decisions

1. **One tenant-wide list.** `leave_reason` (id, tenant_id, name, active, created/updated at and by) is shared by
   every company of the tenant, as leave types are. The name is trimmed, inner spaces folded, 1–100 characters
   (`CHECK` in the database, counted in characters by `cleanLeaveReasonName`), and unique ignoring case
   (`leave_reason_name_uq` on `(tenant_id, lower(name))`; the service refuses a clash first and maps a race's 23505
   to the same message). There is no DELETE grant and no delete policy: a reason is deactivated, never deleted.

2. **Who writes it.** Row security: every user of the tenant reads (the application form offers the list); only an
   administrator (`app.is_admin()`) inserts or updates. Each function is wrapped in a sub-select so it runs once per
   statement (timed in `test/leave-reasons-10190-scale.test.ts`). The screen and its three actions use
   `requireAdmin`, as the other Leave Settings screens do (`lib/permissions.ts` lists the route under `leaveConfig`).
   Every create, rename and (de)activation writes a `leave-reason.*` domain event; an unchanged rename or a repeat
   (de)activation writes nothing.

3. **An application records the wording and the id.** `leave_request.leave_reason_id` is a nullable column with a
   composite `(leave_reason_id, tenant_id)` foreign key to `(id, tenant_id)` (the ADR-0174 shape), so a row can never
   point at another tenant's reason. `leave_request.reason` keeps the text as it was at submission: the service
   resolves the chosen id to its CURRENT name inside the application's transaction and writes both. Renaming or
   deactivating a reason later changes no recorded application, and every display, approval, export and AI reader
   keeps reading `reason` unchanged. Existing applications keep their typed text with a NULL id; there is no backfill.
   The column has no index: nothing reads applications by reason yet, and building one would lock `leave_request`.

4. **What a submission may carry** (`resolveLeaveReasonForApplicationTx`, core/leave-reason.ts):
   - an id must be an active reason of the tenant, or the submission is refused (`LeaveReasonUnavailableError`) and
     nothing is written; a typed text sent beside an id is ignored;
   - the web forms (HR applying, an employee applying, either editing a pending application) send
     `listedReasonOnly`. With it, typed text is refused (`LeaveReasonNotListedError`) once the tenant has an active
     reason; before the first reason the form keeps today's typed box and the text is recorded as typed;
   - an edit may keep what is recorded (`keepReason`): a typed reason, or a reason since renamed or deactivated, shows
     in the edit drop-down as "(kept)" and stays exactly as recorded;
   - no reason at all is accepted (optional until 0a9934e0).

5. **Callers that do not offer the list keep typed text (deviation from the plan, for owner review).** The plan
   accepts typed text after the first reason "only from the mobile command path". This build also leaves it open to
   the two other product callers that do not send `listedReasonOnly`: the assistant's own-leave store
   (`core/assistant-actions/own-leave-store.ts`) and the Leave pack's checkpointed apply step
   (`packs/leave/changes.ts`), plus seed and fixture scripts. Refusing them would break the assistant's leave flow on
   the day a tenant adds its first reason, and giving the assistant the list is a change to its tools that the plan
   does not cover. Their text is recorded as typed, with a NULL id, exactly as before this change. Closing this is a
   one-flag change per caller once the assistant can offer the list.

6. **Screen placement.** Leave Settings > Leave Reasons (`/admin/leave-config/reasons`), between Special Setting and
   Leave Management in the Leave Settings map and flyout. It is configuration, so it is not added to the Leave > HR
   workspace (73772a36 moved Leave Management there; this screen stays under Leave Settings).

7. **Definition of done.** The page has a guide step (content/guides/admin-leave-attendance.md). The AI semantic-read
   and corpus coverage is recorded as an owner-accepted gap (owner decision, 18 December 2026), listed beside its
   sibling Leave Settings pages in `core/improvement/definition-of-done-gaps.ts`.

## Consequences

- Reasons become consistent for every application submitted through the web forms once HR adds the first reason.
- Reports can group by `leave_reason_id` later; that read would need an index on `leave_request.leave_reason_id`,
  built through `online_migration.index_or_defer`.
- When 0a9934e0 lands, whichever change lands second makes the reason required per leave type in the same resolver.
- The mobile release adds an additive `reasons` array to the leave options and sends the id.
