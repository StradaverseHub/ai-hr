# Leave: approved Sick Leave takes its dates out of approved Annual Leave

Date: 2 January 2027. Status: built for review (board a57a182b). Not installed. The owner approved the plan with its decisions D1 to
D5. Migration: `11220_leave_replaces_annual_leave` (journal index 14620). This record grants no deployment authority.

## Context

An employee with approved Annual Leave falls ill. The Sick Leave was refused, or approved on top of the Annual Leave, and then both
were charged for the same date. HR cancelled the Annual Leave by hand.

## Decisions

1. **The last approval moves the dates.** `finalizeLeaveApproval` (core/leave.ts) calls `replaceAnnualLeaveTx` in its own
   transaction, so the replacement and the approval are saved together or not at all. Every way to approve ends there: one level or
   several, date by date, on behalf, by a stand-in, several at once, and the phone. Nothing happens while the leave is submitted,
   waiting, rejected or withdrawn.
2. **Each leave type says whether it replaces** (D1): "Replace approved Annual Leave on the same dates", in Application Rules. It is
   on for Medical, Hospitalization and Maternity Leave, by role or code and never by name. Annual Leave, Emergency Leave and a No
   Balance leave type cannot have it. `leaveTypeReplacesAnnualLeave` (lib/leave-annual-replacement.ts) is the one question.
3. **Whatever is charged on the same date is replaced**, in every application of the employee's Annual Leave. `annualLeavePlan`
   works out which dates and how many days, for the approval and for both previews. What a date charges is asked as the approval and
   the cancellation ask it, by the rule each application recorded.
4. **One split of approved leave.** `splitApprovedLeaveTx` is now the only code that reverses the charge of an approved application
   and charges the parts that stay. A cancellation (ADR-0065) and a replacement both call it. Dates that are replaced together stay
   one part; a cancelled date stays a part of its own, as before.
5. **Only a full day replaces** (D2). Half a day of Sick Leave on a full day of Annual Leave is refused, at the submission and at
   the approval, and the message asks for the full day. The two halves of one day stand side by side.
6. **The unpaid days go first** (D4). What stays of the Annual Leave uses the days that were already charged. Only the rest goes back.
   A part that stays and is unpaid as a whole took nothing from the balance, so it gets no ledger row; its unpaid days are on the
   leave itself, where payroll reads them. The one exception is Annual Leave that was imported and settled here without a balance:
   for imported leave payroll asks whether the leave has a debit row (core/leave-charge.ts), and the import wrote one of 0.00 days.
   A part cut from it gets the same row, or its unpaid days would stay in the pay.
7. **Where it cannot be done safely, the Sick Leave is not approved** (D5): the Annual Leave is part of an Emergency Leave
   application, or the replaced days were unpaid in a payroll that is closed. The message says why and who has to act first.
   Paid Annual Leave in a closed payroll is replaced, because the pay of the month does not change.
8. **The replacement comes before the checks of the Sick Leave's own balance and limits**, so a leave type that shares its balance
   or a limit with Annual Leave is judged with the days that come back. Each of those checks refuses the whole approval, and a
   refusal takes the replacement back with it.
9. **The approver's rights do not grow.** An approver who can decide the leave may not be able to read the Annual Leave. The
   decision reads and writes under the decision window of 10420 and 10430, for that employee and that transaction only. If the
   charge of an approved application cannot be read, the approval stops; it is never taken as 0 days. Whether it can be read is
   asked of row security itself: a row of the employee's ledger or job records proves it, and no row proves nothing. Before the decision, an
   approver from outside the reporting line gets the dates of this application that are replaced and the number of days through
   `app.leave_replacement_waiting_outside`, which answers only for the applications that wait for them. They are not told the
   other dates of the Annual Leave and, where working days count, get neither dates nor a number. Nobody is told a balance. A refusal that would name the Annual Leave is
   given to them without its details.
10. **Once.** The approval takes the tenant, configuration and employment locks that every leave decision takes. A second
    approval, or a cancellation at the same moment, finds the leave decided, and writes nothing. A request to cancel the
    same Annual Leave dates that still waits is closed by the replacement (`leave-cancellation.overtaken`), and its other dates are
    asked for again by the employee.
11. **The link is stored.** A replaced part carries `replaced_by_request_id`. Its history, the calendar and the lists read that and
    never compare dates again. Only a cancelled row can carry it, for the same employment.
12. **Annual Leave that still waits** is not approved for a date the employee has approved leave of a ticked type on (plan item 7).
    Date by date, the other dates can still be approved.
13. **Cancelling the Sick Leave later does not bring the Annual Leave back** (D3). The employee applies again. HR reads it
    beside Cancel Leave, in View Details of Application History.
14. **Old records stay as they are.** The migration changes no application and no balance.
15. **A card of the Assistant does not take this approval.** A card names one leave and does not show the Annual Leave. Approving
    there is refused with "open Approvals, because it also replaces approved Annual Leave"; nothing is saved, and the same card still
    takes a rejection, which changes no Annual Leave. For that, a refused preview may say that it refuses only the answer the person
    gave (`answerOnly`), and the confirmation then ends as `answer_refused`, which is not recorded. The older review on the page of
    the Assistant answers `open_approvals` for the same reason (`LeaveApprovalNeedsApprovalsPageError`).

## A leave year that is over

The days go back to the leave year in which the Annual Leave started, as with a cancellation. The carry forward of that year was
worked out when the new year was opened and is not worked out again, so the days are in the balance at once. A later carry-forward
expiry or a later run of the earning engine can take them away by the ordinary rule. The preview says so, and HR gets a notice of
its own (`leave-request.returned-to-closed-year`).

## Events

`leave-request.replaced` on the Annual Leave (the dates, the days that went back, the reason as a code, the other application),
`replacedAnnualLeave` in the payload of the Sick Leave's `leave-request.approved`, and the two events named above. The reason is
"Automatically replaced by approved Sick Leave" or the same with Maternity Leave. Nothing about the illness is recorded.

## Consequences

- A customer that approves Sick Leave without a certificate now also gives Annual Leave back. HR should check the document rule.
- Annual Leave that was approved and then replaced is Cancelled, or Approved with the label "Adjusted" when some of it stays.
- The build before this one does not know the setting. During the installation its approvals replace nothing.
