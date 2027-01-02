# Leave given per event or once in a working life: the Event / Lifetime Quota leave cycle (board 2e1666ba, Part 3)

Date: 15 December 2026. Status: built on branch `claude/leave-cycle-2e1666ba` for review. Migration:
`9600_leave_event_quota` (journal index 13000, allocated by the staging release coordinator). Not installed. The approved
plan on board item 2e1666ba (rev 1) is the requirement. Parts 1 and 2 of that item (the Leave Cycle wording and Yearly
Accrual) need no migration and are not covered here. This record grants no deployment authority.

## Context

Every leave type ran on a leave year: the company cycle, or a per-type override (`a2a`, `c2c`, `a2c`, ADR notes in
`core/leave.ts` `resolveLeaveYearCycle`). Some leave is not yearly. Marriage leave is given once per employment, and
compassionate leave is given per bereavement. HR could only approximate this with a yearly entitlement table, which
re-granted the days every year and had no notion of "this event".

## Decisions

1. **A fifth Leave Cycle value, `event`.** It is stored in `leave_type.year_cycle_override`, whose CHECK migration 9600
   widens. HR sets three numbers on the type (new nullable `leave_type` columns):
   - days per event (required, more than 0, half days);
   - the most events over the employment (optional; blank means no limit);
   - the most days over the employment (optional; blank means no limit).

   They are saved with the Leave Cycle sub-step, under the existing leave-type settings permission. Saving any other
   cycle clears them.
2. **The employee names the event.** An application for an event-cycle type must carry `leave_request.event_date`
   (new nullable column), and requestLeave refuses one without it. It is entered on the Apply form under the existing
   leave-apply permission. Applications that name the same date are one event and share its days.
3. **One kernel counts the quota** (`eventQuotaStatus`, `core/leave-compute.ts`). It reads the employment's own
   pending and approved applications of the type that name an event date, in one statement (`readEventQuotaTx`).
   - A pending application counts its charged days (days less any unpaid part).
   - An approved application counts what its approval debited, so a per-date partial approval or a part-cancellation
     counts only the days kept.
   - Rejected and cancelled applications count nothing, so a cancellation gives the quota back.

   The days left for an event are the smaller of what the event has left and what the employment has left. A new event
   gets nothing once the most events is reached. Every refusal names its rule (`EventLeaveQuotaExceededError`):
   per event, maximum events, or maximum days over service.
4. **The same check everywhere an application is judged.** Submission, edit, the deduction preview and the Apply
   summary all use the kernel. In each, the quota left for the event takes the place of the ledger balance. So an
   Override Leave Application rule or Allow Unpaid Leave splits against the quota as it would against a balance.
   Without either, the quota is a ceiling. Allow Negative Balance never lets an event type past it.
5. **No yearly grant, and the ledger never shows a debt.** Nothing grants an event type by year:
   - openLeaveYear filters event types out;
   - the hire grant skips them;
   - the entitlement re-projection skips them.

   Approval re-checks the quota with the request excluded, then credits exactly the days it debits. The credit is an
   adjustment with reason `sys:event_quota:<event date>`. A cancellation that gives days back releases as much of that
   event's credit (`releaseEventQuotaCreditTx`). The type's ledger therefore records the leave as taken and returns to
   where it stood. The Leave Summary classifies these rows as automatic (`systemCorrectionKind` → `event_quota`).
6. **Statutory leave keeps its own rules.** The cycle is refused for the annual, maternity and paternity roles: role
   first, and the seeded code for an unclassified type.
   - The service refuses it with a reason. This includes a later Annual Leave switch that would make an event type
     annual (off the screen since 31 December 2026, [proration ticks](2026-12-31-leave-proration-ticks.md); support uses the service).
   - The settings screen shows the option disabled.
   - A DB CHECK (`leave_type_event_quota_statutory_check`) is defence in depth.

   *Amended 2 January 2027 (board 2bea4d8e):* for Annual Leave only. Maternity and Paternity Leave may be on the cycle, the option
   says why it is closed, and the phone app points to the web ([decision](2027-01-02-leave-event-quota-maternity-paternity.md)).
7. **No balance sharing.** An event type has no balance to lend or borrow. The service refuses three things:
   - an event type with a Balance Deduction Source;
   - a type that deducts from an event type;
   - moving a type that others deduct from onto the event cycle.

## Consequences

- Every new column is nullable, and every existing row keeps NULL, so existing figures are unchanged (populated
  upgrade pins in `test/helpers/approved-upgrade.ts`). No table, policy, grant or function is added: the tenant RLS
  policies and the table grants of both tables already cover the new columns.
- The per-employee balance list (`leaveBalancesTx`, used by My Leave's balance table and the Personnel record) is
  unchanged. For an event type it shows the ledger: taken days, a balance of 0, and pending days as negative
  Available. The Apply form and the My Leave cards (`leaveTypeApplySummary` / `leaveTypeApplySummaries`) show the
  quota.
- Applications filed before a type moved to the event cycle name no event. They do not count against the quota, and
  their approval is decided on the ledger as before.
- The quota is per employment. A rehire starts a new employment and so starts with a fresh quota.
- Mobile apply does not send an event date yet, so an event-cycle type refuses a mobile application with the
  event-date message.

## Open questions for the owner

- Should applications for the type made before it moved to the event cycle count against the lifetime figures? The
  current answer is no, because they name no event date.
- Should the event date be limited relative to the leave dates or the join date, for example "leave must start within
  N days of the event"? Nothing limits it today.
