# An HR Admin role counts only in the companies it was given for

Date: 22 December 2026. Status: built on branch `claude/hr-admin-company-scope`, on main since batch 27b brought in the leave
approver and stand-in changes it needs (10420, 10430). No migration. Not installed. The owner decided it on 22 December 2026
("Yes, for everyone": stand-ins, and managers who are HR Admin of a different company). This record grants no deployment
authority.

## Context

HR Admin can be given for one company, for a parent company with its subsidiaries, or for the whole group. A session's
`roles` is the union over all of them (`lib/session.ts`), so it does not say which company a role was given for. Several
gates asked only whether `hr_admin` is among the roles, and left the company to row-level security: an HR Admin cannot read
another company's request, so they cannot decide it.

That holds for most people. It does not hold for two, who can read a row of a company they do not administer:

- **a stand-in** of a manager there, who reads the requests of the people they cover;
- **a manager** there, who sees their own team, directly or through another manager.

`test/hr-admin-other-company.test.ts` ran 27 actions for each of them, once without an HR role and once as HR Admin of
another company only. 41 of 194 cases differed. The largest effects:

- a stand-in could cancel approved leave, and the days were not given back, because the ledger is hidden from them;
- a manager could clear the HR level, or the Payroll level, after their own level: one person for both;
- a manager could cancel their team's leave and claims as HR, reject resignations, and give the HR decision on a probation
  review;
- a manager's manager could decide leave, Leave Credit, attendance corrections and claims that wait for the Direct Superior.

## Decisions

1. **The gate asks for the caller's standing for the employee** (`AdminStanding`, `core/approvals.ts`). The role counts for
   employees of the company it was given for, of its subsidiaries, and of every company when it was given group-wide. This is
   the database's own rule (`app.is_admin_for`), asked through `app.can_admin_employment`. Super Admin is always group-wide.

2. **Elsewhere the person is what they are there.** A manager keeps everything a Direct Superior may do, a stand-in everything
   a stand-in may do, a named approver their level. The HR role adds nothing and removes nothing.

3. **An HR role for the manager's company says nothing about the employee.** At the level of the manager's manager, the rule
   asks who may decide about the manager. That question is now asked without the HR role; HR of the employee's own company
   still clears the level, as every other.

4. **One rule, used by every gate that decides about one employee:** leave (whole, by date, from the AI Centre's card),
   leave cancellation, HR's own cancellation of leave, Leave Credit, attendance corrections without a workflow, claims (decide
   and cancel), the manager evaluation, HR decision and letters of an employment review, resignations, and the manager step of
   a performance review. It replaces `chainStepDeciderTx`, which asked the same question on leave levels only.

5. **The lists give the same answer without a question per request.** Every waiting row already carries the employee's current
   company. A list compares it with the role's companies, read once for the statement (`administersCompanySql`,
   `app.employment_admin_maps`). A list read in TypeScript asks once for each 1,000 employees (`adminStandingsTx`), and the
   list of profile changes, which is read on every page, asks inside the statement that reads its rows
   (`administersEmploymentSql`). For a group-wide role, and for people without an HR role, the text of the to-do statement is
   what it was. A list must pass the gate the answer it read: a gate that is not given one asks for itself, which would be one
   more query for every waiting request.

6. **Screens offer what the service accepts.** On the Approvals page a company's HR Admin gets the decide buttons on the
   requests that are theirs to decide; before, on every row. Resignations and HR reviews of another company's employees are not
   listed there. The team calendar offers HR's cancel button only for employees of the role's companies.

7. **How a leave decision was made is recorded the same way.** A decision is labelled `administrator` only where the HR role
   counts for the employee.

## Checked and found safe

Refused for a stand-in, a Direct Superior and a manager's manager alike, before this change, by the database or by a service
that already asks for the company. The tests keep them:

| Action | Why it was refused |
| --- | --- |
| Employment details, payment method, blacklist (`core/org.ts`) | the employee-record service asks for the company |
| Gender, date of birth, marital status (`core/profile.ts`, employee record) | row-level security, and the profile write rule |
| Profile change requests (`core/profile.ts`) | the request is not visible |
| Movements and their documents (`core/movement.ts`) | the movement service asks for the company |
| Accepting a resignation (`core/offboarding.ts`) | the termination function; rejecting one was open and is closed now |
| Employee Leave Records and its cancel button | the page lists only companies the viewer administers |

A stand-in could also not cancel claims or decide resignations and reviews: the rows are not visible to them.

Read in the source, not tested here: Replacement Credits added, reviewed or reversed by HR (`core/toil.ts`, which asks
`app.can_admin_employment` or `app.is_admin_for`) and HR's employee documents (`core/employee-documents.ts`, which asks the
employee-record service).

## Not covered

Two groups of services still ask only whether the caller is an HR Admin. They were not in this task, and what they let through
has not been tested:

- `core/performance.ts`: submitting an employee's self-review for them, and the administration of a performance cycle;
- `core/leave.ts`: the notice, backdating and future-year exceptions for HR when leave is submitted or edited. They would also
  apply to the person's own leave in a company where they are not HR.

## Consequences

- **A manager who holds HR Admin only for a different company loses the HR actions on their own team.** Before an
  installation, count these people and tell the customer; if one of them is meant to be HR for that team, give them the role
  for that company.
- A request that such a person used to clear at the HR level now waits for HR of the employee's company. Where a company has no
  HR Admin of its own, group HR or a Super Admin clears it.
- An HR Admin of named companies pays one short question per decision. Group-wide HR and everyone else pay nothing.
- Home's to-do statement has a third text, for an HR role given for named companies. A web process keeps the plans of the
  first two texts it sends (`PREPARED_READ_TEXT_LIMITS`, a memory limit the owner set), so the third is sent unnamed and is
  planned on every call: it must not take the place of the text every employee sends. Measured on 500 fictional people with
  every module on: about 100 ms to plan and 780 ms to run, where the old text ran in 705 ms. Other people's texts are unchanged.
- `test/hr-admin-company-scope-scale-db.test.ts` holds the lists to one read of the role's companies, on 70 companies and
  1,050 employees. `test/route-read-budget.test.ts` holds every page of such an administrator to the number of queries it sent
  before this change, and `test/hr-admin-other-company.test.ts` and `test/assigned-decision-review-store.test.ts` count the
  questions about the role in the to-do lists and the AI Centre's lists: none about a single request.
- Rollback: the previous release runs unchanged; there is no schema change.
