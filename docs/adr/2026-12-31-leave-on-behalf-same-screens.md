# Leave: Approve on Behalf shows the approver's own screen

Date: 31 December 2026. Status: built for review (board 8c6b510b). Not installed. The owner approved the plan with its decisions
D1 to D6. Migration: `11090_leave_cancellation_on_behalf` (journal index 14490, given by the release coordinator). This record
grants no deployment authority.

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
3. **The reason for acting is asked once, above the tables** (D2), and goes with every decision of the page. It is the one field
   the approver's own screen does not have. A decision without it is not sent.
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

## Read cost

The page reads the queue, its rows, their dates and the earlier applications in one read-only transaction, whatever the number of
rows. The recorded budget of the queue went down from 3 transactions with 14 statements to 2 with 11. Several decisions at once cost
one transaction for each ticked row, as on Approvals: each is checked and recorded on its own.

## Known limits

- The queue shows the newest 200 of each kind and says how many there are.
- The approver a cancellation was decided for is named only to a reader who may open that person's record. For applications,
  `app.leave_request_approver_names` (10840) also names an approver who works only in another company; for the levels of a
  cancellation it does not say for whom they were decided, and it is unchanged.
- The approval history lists the last decision on a cancellation, not its levels, whoever decides. Application Status names every
  level, with both names.
- "Submitted on behalf by" names the person to HR on this page, also to HR of one company who cannot open that person's record
  (0bf0b3f9 D3, option A, as before). The approver's own screen names only somebody the approver may see; it is unchanged.
