# Leave: an approver outside the reporting line sees and decides the one request that waits for them

Date: 22 December 2026. Status: built on branch `claude/leave-named-approver-access` for review. Migration:
`10420_leave_approver_turn_access` (journal index 13820). Not installed. The owner approved the plan and its seven answers
on 22 December 2026. This record grants no deployment authority.

## Context

An approval template can send a leave request to somebody who is not in the employee's reporting line: a Selected
Employee, the head of the department or business unit, or a superior in another group company. The decision rule let that
person decide, but row security shows a leave request only to the employee, their reporting line, HR and some stand-ins,
so the approver saw nothing and HR had to clear the step (pinned as KNOWN LIMIT in `test/r293-approval-builder.test.ts`).
Separately, the web Approvals page hid the buttons on every step that was not a Direct Superior's, so even an approver who
could see the request could decide it only on the phone.

## Decisions

1. **The buttons follow whose turn it is.** The web Approvals page asks the task owners which requests the viewer decides
   now (`approvalsLeaveTurn`, core/account-task-bundle.ts) instead of looking at the kind of the step. No access changes.

2. **Who gets the request.** Selected Employees, Department Heads, Business Unit Heads, and a Direct Superior or Manager's
   Manager in another group company, as the first approver of a step or as one of its alternates. A Payroll step is left
   out: HR keeps clearing it. HR steps are unchanged. Being a stand-in for the employee's manager is neither a way in nor a
   bar. A stand-in reads some leave requests without seeing the employee (7280), which is not enough to give a final
   decision, so an approver who is also a stand-in still gets their own turn, listed once. What a stand-in may decide as
   a stand-in is not changed here; that is docs/adr/2026-12-22-leave-stand-in-final-decision.md (10430).

3. **One request, for one turn.** The approver gets a request while its lowest pending step waits for them. Before that
   they do not know it exists. When they decide, or the employee withdraws or changes it, or HR decides the step, it is
   gone. A new unit head gains what waits for that head and the former one loses it. A request that was already waiting on
   the day of the installation is covered.

4. **What is shown.** Name, Employee ID, company, dates, days, leave type, the employee's reason and remark, whether a
   document is attached, and which step this is. Not shown: the document itself, the balance, the unpaid split, maternity
   details, other leave, reject reasons, the profile and the rule check. Since 10580 (board c507f512), for an application
   that was sent again: the short Application ID of the earlier one, and nothing about how that one ended.

5. **Narrow readers, not wider policies.** Row security, `can_see_employment` and the visible-employment functions are
   untouched. Being named on a step in a policy would open the whole row, and every table that joins to it, to that person,
   and would cost every leave read a test per row. Instead three functions return the approved fields for the requests that
   wait for the caller (`app.leave_waiting_outside`, `app.leave_requests_waiting_outside`,
   `app.leave_cancellations_waiting_outside`). They start from the caller (steps that name them, units they head, their
   reports in another company), so someone nothing waits for costs a few index probes. Whether the caller already sees
   the employees is read as two sets, once, and only when something waits; no access function runs per employee.

6. **The decision runs the same code.** Approving deducts days, checks the calendar and writes payroll follow-ups, all
   under the caller's row security. `app.open_leave_decision` opens a window for the employee of one waiting request,
   inside the deciding transaction only, and `app.close_leave_decision` ends it. It reuses the hook that Attendance's final
   decision added (5143, 5144). The window is a row in an owner-only table, bound to the transaction, the user and the
   tenant; a session setting on its own opens nothing. Every other approver's decision runs as before, plus one
   short question to the database. A wrong id, somebody else's turn and a request that was just decided all give the same
   answer.

7. **Refusals do not explain.** When the approval is refused for a reason this approver may not see (balance, a limit, a
   closed payroll), they read "This request was not approved. HR needs to check it before it can be approved. Please
   contact HR." The request keeps waiting.

8. **What stays afterwards.** Approval History keeps the approver's own decision: the employee's name, the leave dates and
   the outcome. The decision event records that it was taken from outside the reporting line, and
   `app.approval_history_events` reduces such a row before it leaves the database. An approver who is neither a manager nor
   an administrator can open the page for their own leave decisions only. A date-by-date request is told by its dates
   when some were approved and some rejected. The decision event itself, which a login may read for its own decisions
   (0821), leaves out the advisory payroll note, because that names the leave type; the event policies are not changed,
   since the Audit Trail's fast filter pins them (8040). The bell's History tab is unchanged: it reads the older function
   and does not list these decisions.

9. **People only.** An AI agent working under the approver's login gets none of these requests
   (`app.ai_agent_acting_present`), and the leave decision card in the Assistant does not offer them. The Assistant's and
   the daily digest's counts of waiting approvals include them, as a number only, so a person is never told that nothing
   waits for them when something does. No AI tool changed. An acting session gets no decision window, and
   `app.leave_decision_window` carries 9520's guard as well, so the database refuses such a row whatever asks for it.

10. **An HR Admin role clears a level only in the companies it was given for.** A level accepted the role without asking for
    which company it was given. An HR Admin of another company who stands in here reads the request at this company's HR level,
    so they could clear that level and then, as the last approver, approve the leave alone. For an employee of any other
    company the role is left out (`chainStepDeciderTx`, core/leave.ts), at the cost of one short question per decision by an
    admin. The owner decided on 22 December 2026 that this holds for everyone, managers included ("Yes, for everyone"): a
    manager who is HR Admin elsewhere still approves as the Direct Superior, and no longer clears the HR level of their own
    team. The question is `app.can_admin_employment`, not visibility, because a manager sees their own team; a direct call of
    the visibility function would also add to a list that only shrinks (test/read-cost-ratchets/access-primitive-sql.json).
    HR Admins of the employee's company and of the whole group are unaffected.
    Extended to every other gate by `2026-12-22-hr-role-counts-in-its-own-companies.md`, where the shared
    `adminStandingTx` (core/approvals.ts) replaces `chainStepDeciderTx`.

## Consequences

- HR sees, beside a Selected Employees level, that the person will see the name, leave type, dates and reason.
- The Approvals page reads one more statement, whatever the number of requests: whose turn each leave request is, and
  what waits for the viewer outside their own access. Its recorded read budget rises by one statement for every role
  that has one (administrator of several companies 47 to 48, of one company 35 to 36, manager 31 to 32); the number of
  transactions does not change.
- The phone lists, shows and decides these requests on the server. The wording "Attached. Ask HR to check it." and the
  company line need the next app release; an older app shows its present text for an attached document.
- After deciding, repeating the same command from the phone answers "not assigned", as for an id that does not exist.
- Rollback: restore the 5144 and 7290 bodies of the two replaced functions, then drop the new functions, the table and the
  nine indexes. The previous release runs on this schema unchanged.
