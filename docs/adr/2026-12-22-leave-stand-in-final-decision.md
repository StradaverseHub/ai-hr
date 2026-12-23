# Leave: a stand-in gives the final decision, and decides leave cancellations

Date: 22 December 2026. Status: built on branch `claude/leave-stand-in-final-decision` for review, on top of
`claude/leave-named-approver-access`. Migration: `10430_leave_stand_in_final_decision` (journal index 13830, given by the release coordinator).
Not installed. The owner approved both changes on 22 December 2026 ("Yes, both"), and the stand-ins of heads the same day
("Yes, add it", decision 10). This record grants no deployment authority.

## Context

A Direct Superior can name a stand-in for the time they are away (ADR-0052). The decision rule lets that stand-in decide the
superior's leave approvals, and a stand-in reads the leave requests of the people they cover (0109, 0818, 7280). They do not
see the employee, the balance or the leave ledger. That was enough while HR was always the last level. It is not enough for
a last level:

- approving the only level, or the last one, was refused with "insufficient balance" (the balance read as zero) or, for a
  type that may go below zero, by row security on the ledger;
- a cancellation of approved leave was announced to the stand-in but neither listed nor found when they opened it.

The stand-in of a department head, a business unit head or a manager's manager had the same authority (0286) and could read
nothing at all unless they also covered the employee's Direct Superior, so HR had to clear that level.

`test/leave-stand-in-final-decision.test.ts` proved both before anything was changed.

## Decisions

1. **A stand-in's leave approval is final.** Where the superior could give the last approval, so can their stand-in, for a
   whole request or date by date. The record keeps the stand-in as the person who decided and, for a whole request, `delegate`
   as how, whatever other role they hold. (A date-by-date decision and a cancellation record who decided and no "how", for
   every approver, as before.)

2. **A stand-in sees and decides waiting leave cancellations** of the people they cover: the employee's name and ID, company,
   leave type, leave dates, the dates to cancel, days and reason. The fields are those of the reader in 10420.

3. **The one-time window of 10420, with its own question.** `app.open_leave_stand_in_decision` opens the same window, for the
   same single employee and only inside the deciding transaction. It opens only when the lowest pending step is one the
   caller decides as somebody's stand-in and they cannot see the employee. Whom a cover reaches is asked of the existing rule
   (`app.delegation_line_covers`), so the period, module, task and company of the cover count exactly as before. No
   row-security policy and no shared visibility function changes. Before and after the decision the stand-in still sees no
   balance, ledger, employment or profile.

4. **One statement asks both questions.** `inLeaveDecisionTurnTx` (core/leave-outside-approver.ts) asks first whether the
   request waits for the caller themselves (10420) and only then whether it waits for them as a stand-in. A person who is both
   gets their own turn, listed once.

5. **Refusals do not explain.** A stand-in who cannot see the employee reads the neutral sentence of 10420 when the leave
   cannot be approved because of a balance, a limit or a payroll period. The request keeps waiting for HR.

6. **Approval History is unchanged for stand-ins.** The marker that keeps an outside approver's own decision in Approval
   History is not written for a stand-in. It was not part of the decision.

7. **People only.** An AI agent working under the stand-in's login gets none of this, as in 10420.

8. **An HR Admin role clears a level only in the companies it was given for.** The level gate accepts the HR Admin role
   without asking for which company it was given. An HR Admin of another company who stands in here reads the request, so they could already
   clear this company's HR level; with decision 1 they could then give the last approval too, alone. While a level is being
   decided, whole or date by date, the role is now left out for an employee of any other company (`chainStepDeciderTx`,
   core/leave.ts). They still decide as the superior, the stand-in or the approver named on the level. HR Admins of the
   employee's company and of the whole group are unaffected. The owner decided on 22 December 2026 that this holds for
   everyone, managers included ("Yes, for everyone"). The question asked is `app.can_admin_employment`: visibility would let
   a manager who is HR elsewhere clear both levels of their own team, and adds a call that the read-cost list only lets shrink.
   *Extended the same day by* `2026-12-22-hr-role-counts-in-its-own-companies.md`: the same rule on every other gate and in the
   lists. `chainStepDeciderTx` is replaced by the shared `adminStandingTx` (core/approvals.ts), which asks the same question.

9. **The approval event of an unseen employee carries no payroll note.** A login may read the events of its own decisions, so
   the leave type sent to Payroll is left out for a stand-in as it is for an outside approver (10420).

10. **The stand-in of a department head, a business unit head or a manager's manager** sees and decides a leave request or a
    cancellation while it waits at that person's level: not before, not after, and with the same reduced fields. It appears
    in the same lists as an outside approver's (10420). Where their cover for leave reaches the employee's Direct Superior
    too, the request is in their ordinary list already and is not repeated. Three limits, each on the safe side:
    - a manager's manager is somebody else than the manager: not the same person through a second employment, as in 10420;
    - for a manager's manager, the cover must reach the employee as well as the manager between them. The decision rule asks
      about the manager only, so where the cover stops at the manager's company, HR clears the level as before;
    - a cover never reaches the leave of the person it covers. (Somebody who also covers that person's own superior decides it
      as the superior's stand-in.)

11. **A replaced superior names nobody.** When HR corrects a Direct Superior, the old line is superseded and keeps its dates.
    The manager's manager level could still be judged by the old line, for the superior themselves and for their stand-in. The
    decision and the lists now read current lines only. Which levels a new request gets, its CC people and the overdue
    reminder still read the old line, as before: separate work.

## Not covered

- **The stand-in of a Selected Employee, of Payroll or of HR.** These levels name a person or a role; a cover has never
  carried them, and that is unchanged.
- **Notices.** A new leave request notifies the Direct Superior and HR, as before: no stand-in, and no head. A stand-in finds
  it on Home, in the bell's list of waiting items and on the Approvals page. A cancellation does notify the first level's
  approvers and their stand-ins, heads' included, and what that notice opens now exists.
- **A decision confirmed from the AI Centre's reviewed decision card** (`decideReviewedLeaveTx`). It does not run inside the
  window, for outside approvers or stand-ins, and behaves as before.
- **The lists** still offered the person of decision 8 a request that waits at this company's HR level. Closed by
  `2026-12-22-hr-role-counts-in-its-own-companies.md`.

## Consequences

- The Approvals page, Home, the bell and the phone show a stand-in's cancellations without a screen change: they already
  read `app.leave_waiting_outside` and `app.leave_cancellations_waiting_outside`. No statement is added to any page.
- One stand-in who covers two approvers of the same request gives both approvals, as one person who holds both posts does. HR
  avoids it by naming different stand-ins.
- Somebody who stands in for nobody pays one short lookup of their own cover lines. For a stand-in, the cover is asked once
  for each company and set of units of the people concerned, never once per person or request
  (`test/leave-stand-in-timing.test.ts`).
  Measured on 71 companies and 1,000 employees: 1 to 4 ms for nobody, 18 ms for 103 cancellations in a team of 150, 29 ms for
  700 requests at a business unit head's level, the same on the eighth read of a session.
- An HR Admin's decision on a level asks the database one more short question.
- Cancellations, and requests at a head's level, that were already waiting on the day of the installation appear to current
  stand-ins.
- Rollback: restore the 10420 bodies of the three replaced readers, then drop the four new functions. The previous release
  runs on this schema unchanged.
