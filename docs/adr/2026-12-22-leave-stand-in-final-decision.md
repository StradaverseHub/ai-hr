# Leave: a stand-in gives the final decision, and decides leave cancellations

Date: 22 December 2026. Status: built on branch `claude/leave-stand-in-final-decision` for review, on top of
`claude/leave-named-approver-access`. Migration: `10500_leave_stand_in_final_decision` (journal index 13900, provisional).
Not installed. The owner approved both changes on 22 December 2026 ("Yes, both"). This record grants no deployment authority.

## Context

A Direct Superior can name a stand-in for the time they are away (ADR-0052). The decision rule lets that stand-in decide the
superior's leave approvals, and a stand-in reads the leave requests of the people they cover (0109, 0818, 7280). They do not
see the employee, the balance or the leave ledger. That was enough while HR was always the last level. It is not enough for
a last level:

- approving the only level, or the last one, was refused with "insufficient balance" (the balance read as zero) or, for a
  type that may go below zero, by row security on the ledger;
- a cancellation of approved leave was announced to the stand-in but neither listed nor found when they opened it.

`test/leave-stand-in-final-decision.test.ts` proved both before anything was changed.

## Decisions

1. **A stand-in's leave approval is final.** Where the superior could give the last approval, so can their stand-in, for a
   whole request or date by date. The record keeps the stand-in as the person who decided and, for a whole request, `delegate`
   as how, whatever other role they hold. (A date-by-date decision and a cancellation record who decided and no "how", for
   every approver, as before.)

2. **A stand-in sees and decides waiting leave cancellations** of the people they cover: the employee's name and ID, company,
   leave type, leave dates, the dates to cancel, days and reason. The fields are those of the reader in 10480.

3. **The one-time window of 10480, with its own question.** `app.open_leave_stand_in_decision` opens the same window, for the
   same single employee and only inside the deciding transaction. It opens only when the lowest pending step is one the
   caller decides as somebody's stand-in and they cannot see the employee. The rule asks the existing authority functions
   (`app.can_decide_via_delegation`, `app.can_decide_via_delegation_from`), so the period, module, task and company of the
   cover count exactly as before. No row-security policy and no shared visibility function changes. Before and after the
   decision the stand-in still sees no balance, ledger, employment or profile.

4. **One statement asks both questions.** `inLeaveDecisionTurnTx` (core/leave-outside-approver.ts) asks first whether the
   request waits for the caller themselves (10480) and only then whether it waits for them as a stand-in. A person who is both
   gets their own turn, listed once.

5. **Refusals do not explain.** A stand-in who cannot see the employee reads the neutral sentence of 10480 when the leave
   cannot be approved because of a balance, a limit or a payroll period. The request keeps waiting for HR.

6. **Approval History is unchanged for stand-ins.** The marker that keeps an outside approver's own decision in Approval
   History is not written for a stand-in. It was not part of the decision.

7. **People only.** An AI agent working under the stand-in's login gets none of this, as in 10480.

8. **An HR Admin role counts only for employees its holder can see.** The level gate accepts the HR Admin role without asking
   for which company it was given. An HR Admin of another company who stands in here reads the request, so they could already
   clear this company's HR level; with decision 1 they could then give the last approval too, alone. While a level is being
   decided, the role is now left out for an employee the caller cannot see (`chainStepDeciderTx`, core/leave.ts). They still
   decide as the stand-in, or as the approver named on the level. HR Admins of the employee's company are unaffected.

9. **The approval event of an unseen employee carries no payroll note.** A login may read the events of its own decisions, so
   the leave type sent to Payroll is left out for a stand-in as it is for an outside approver (10480).

## Not covered

- **The stand-in of a department head, a business unit head or a manager's manager who does not also cover the employee's
  Direct Superior.** They cannot read the request today (7280 lists only the people who report to the person they stand in
  for), so they are not offered it. Showing it to them is new read access and needs its own decision. Where the head is
  also the Direct Superior, their stand-in gives the final decision on the head's step too.
- **A decision confirmed from the AI Centre's reviewed decision card** (`decideReviewedLeaveTx`). It does not run inside the
  window, for outside approvers or stand-ins, and behaves as before.
- **The lists.** The person of decision 8 is still offered a request that waits at this company's HR level, and is refused when
  they decide it. The lists ask the same role question in SQL for every pending request; changing it belongs with the other
  places that accept an HR Admin role without its company (`assertCanDecide`, `adminCancelLeave`), as separate work.

## Consequences

- The Approvals page, Home, the bell and the phone show a stand-in's cancellations without a screen change: they already
  read `app.leave_waiting_outside` and `app.leave_cancellations_waiting_outside`. No statement is added to any page.
- Somebody who stands in for nobody pays one more set read, the one each leave read already makes. The cost for a stand-in
  grows with the size of the teams they cover once something waits there, because the cover is asked about each person: about
  106 ms for 105 cancellations waiting in a team of 150 (`test/leave-stand-in-timing.test.ts`).
- An HR Admin's decision on a level asks the database one more short question.
- Cancellations that were already waiting on the day of the installation appear to current stand-ins.
- Rollback: restore the 10480 bodies of the two replaced readers, then drop the four new functions. The previous release
  runs on this schema unchanged.
