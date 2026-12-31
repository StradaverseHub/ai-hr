# Leave: the on-behalf pages show the screens of the person

Date: 31 December 2026. Status: built for review (board 8c6b510b). Not installed. The owner approved the plan with its decisions
D1 to D6, and withdrew D2 the same day (revision 2 of the plan, decision 3 below). Migration: `11090_leave_cancellation_on_behalf`
(journal index 14490, given by the release coordinator); revision 2 has none. This record grants no deployment authority.

## Context

Approve on Behalf (board 60c7dca0) had a short list of its own: fewer columns, no attachment, no earlier application, one reason
field per row, and no cancellations. An application that is decided date by date could only be answered as a whole. Two screens
for one task drift apart, and the person who helps out sees less than the approver would.

## Decisions

1. **One set of tables.** The two leave tables of Approvals and their controls (`app/approvals/leave-tables.tsx`) are drawn by
   both pages. A page hands them its rows, its actions and its hidden fields. Approvals draws what it drew.
2. **Only what waits for the chosen approver by name** (D1). A level that waits for HR is not listed: HR decides it in Approvals.
   `leaveStepApproversSql` (core/leave-on-behalf.ts) stays the one answer to "whom does this wait for"; the rows are read by the
   readers of Approvals, under the caller's own row security.
3. **The reason for acting is not asked** (revision 2 of the plan, 31 December 2026). The first version asked it once, above the
   tables, and refused a decision without it (D2). The owner withdrew that: the page has the fields of the approver's own screen
   and nothing more. The field is removed, not made optional.
   - The record says who decided, for which approver and when. It no longer says why HR decided for the approver.
   - Rejecting an application, or a date of one, still needs its reason, because the employee reads it. Rejecting a cancellation
     asks for none, as in Approvals, so nothing is recorded there but the decision.
   - A page that was open during an installation still posts the note. It is not read: the decision goes through and nothing of the
     note is stored.
   - Notes from before stay in their events (`actingNote`). Leave History and the approver's notice still show them.
4. **Cancellations of approved leave are included** (D3). `decideLeaveCancellationOnBehalf` passes the same checks as the other
   two decisions, in one function (`inLeaveOnBehalfTurn`, core/leave.ts): the key for the employee's company, not one's own
   leave, not an application one filed, still waiting, the step the screen showed, the chosen person still its approver, and not
   oneself. The effect is the ordinary decision's own, so ledger, calendar and payroll cannot differ from it.
5. **How it was decided is a stored fact.** Migration 11090 gives `leave_cancellation_step` and `leave_cancellation_request` the
   three columns that 10140 gave the application's tables. They are empty on every existing row and on every ordinary decision.
   The approver is told, for information, as with an application.
6. **Several at once** goes through one action that decides each row on its own, with all checks, and names the rows that were not
   decided with their reason. An application that is decided date by date cannot be ticked.
7. **No recommendation of the AI on this page** (D6). It is made for the approver.
8. **A working button keeps its width here.** "Processing…" is wider than "Approve", which moved every row of the table. The page
   asks for it (`steady`, `app/approvals/decision-gate.tsx`); Approvals is unchanged.

### Request on Behalf

Request on Behalf had a line of text and the apply form. HR saw neither the balances nor the leave that was already booked.

9. **One screen.** `app/leave/leave-request-screen.tsx` draws the balance cards, Apply Leave with its form and Upcoming Leave for
   both pages, from one loader (`app/leave/my-leave-data.ts`). Leave Request draws what it drew. On behalf, the words name the
   employee where they say "my" and "you", and the Assistant is not offered beside "Why?": it answers a person about themselves.
10. **Never the caller.** The employee in the address is authorised first (`leaveOnBehalfApplicant`), and every read is keyed by
    that employment. Somebody who is missing, has left, is the caller or belongs to a company without the key is not found.
11. **May apply is not may read.** The key `leave.apply_on_behalf` can be given to a role that does not see leave records. Row
    security would answer 0 for every balance, so nothing is read for such a caller and the page says that the balances are not
    visible to them. Who may apply for whom does not change.
12. **What HR hides from the employee is hidden on the cards** (D5), because they are the employee's own cards. The form still
    tells HR the balance of the chosen type, as it did. Nothing is hidden today: bcf3c0ce took HR's control away.
13. **HR's exceptions when applying for others stay** (D4): the submission is `requestLeave`, as before.
14. **Too little notice is said and decided as on the employee's own form.** Where a leave type
    [submits short notice as Emergency Leave](2026-12-30-short-notice-is-emergency-leave.md), the form on behalf shows "Will be
    submitted as", its figures, approvers and button in the same words, and the server decides when it saves.

15. **The form holds still while it is sent.** "Submitting…" is wider than "Submit request" and pushed Cancel aside. On behalf the
    button has the room of both from the start (`steady`, `components/leave/submitted-as.tsx`); the employee's own form is unchanged.

## Read cost

The approval page reads the queue, its rows, their dates and the earlier applications in one read-only transaction, whatever the
number of rows. The recorded budget of the queue went down from 3 transactions with 14 statements to 2 with 11. Several decisions
at once cost one transaction for each ticked row, as on Approvals: each is checked and recorded on its own.

**The budget of the Request on Behalf form was raised for the first version, from 5 transactions with 16 statements to 14 with 60**,
because the approved plan puts the employee's balances, credits and upcoming leave on that page, which had none of them. The
balances were read type by type, as on the employee's own Leave Request. The owner accepted that for the test installation only,
until the balances of both pages are read in one go. They are now, and **the raised limit is withdrawn**: the recorded budget is
what is measured, 6 transactions with 23 statements.

**One read for both pages.** One read-only transaction reads the employee's leave types, ledger, applications, tables, rules and
exclusions once (`core/own-leave-inputs.ts`, the read of Employee Home). The cards, the days beside each type of the apply form,
the shared groups, the years to choose from and the rows after the leave year are all worked out from those rows, by the functions
that worked them out before. Row security answers as the signed-in person, table by table, so nobody sees more than before; for
somebody who may apply but not read, the statement is not sent. The credits join the same transaction. The leave types and the
reasons of the form share a second one. Upcoming Leave is read as before: one transaction for its three reads was measured on 71
companies and gained no time.

**Why no table reaches an employee** (the reasons on a card) is worked out for all such leave types together
(`explainEntitlementEligibilitiesTx`, `core/entitlement-template.ts`): one code path with the single explanation, every question
to the criteria in the table resolver's own statement (`resolveOrgCriteriaTargetsBatch`). The first such type costs four
statements for the page and a further one nothing, however many tables and rules it has. It was ten statements for a type with one
rule and seventeen for one with two tables and three rules, beside the four that every type cost.

The page on behalf may not cost more than the employee's own page for the same employee, and its test holds it to that. Measured
side by side (transactions/statements):

| Employee | Own page, before | Own page, now | On behalf, before | On behalf, now |
|---|---|---|---|---|
| Few records | 20/94 | 9/32 | 17/90 | 6/28 |
| 200 applications and 50 credits | 20/89 | 9/31 | 17/85 | 6/27 |
| The same, and one leave type whose table does not reach them | | 9/35 | | 6/31 |
| The same, with 30 more leave types | 20/209 | 9/35 | 17/205 | 6/31 |
| The same, with tables on those 30 that do not reach them | | 9/35 | | 6/31 |
| Nobody chosen yet | | | 3/11 | 3/11, and no leave record is read |

Who may be applied for is asked once, in one transaction. The number does not grow with leave types, tables, applications, credits
or employees.

## Known limits

- The queue shows the newest 200 of each kind and says how many there are.
- The approver a cancellation was decided for is named only to a reader who may open that person's record. For applications,
  `app.leave_request_approver_names` (10840) also names an approver who works only in another company; for the levels of a
  cancellation it does not say for whom they were decided, and it is unchanged.
- The approval history lists the last decision on a cancellation, not its levels, whoever decides. Application Status names every
  level, with both names.
- "Submitted on behalf by" names the person to HR on this page, also to HR of one company who cannot open that person's record
  (0bf0b3f9 D3, option A, as before). The approver's own screen names only somebody the approver may see; it is unchanged.
