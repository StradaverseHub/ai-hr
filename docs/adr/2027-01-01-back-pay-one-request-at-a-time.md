# One company's Back Pay does one thing at a time

Date: 1 January 2027. Status: built on branch `claude/back-pay-overlap-20270101` for review. No migration. Not installed. This record
grants no deployment authority. It follows `2027-01-01-back-pay-works-a-paid-month-out-once.md`.

## Context

A paid month owes what it should have paid, less what was paid for it so far. That rule needs every request to see the runs before it.
Nothing made sure of that. Two Calculates at the same moment both saw the same salary changes as waiting, and each saved a full run.
Verify and Cancel read the status of a run first and wrote a new one later, over an approval made in between: the run could be approved
a second time, or stand as cancelled with its money still in the payroll month.

`back_pay_line_source_idx` is not unique, and cannot be: one change has many lines, and a cancelled run keeps its lines.

## Decisions

1. **Calculate, Verify, Approve and Cancel take one lock for each company before they read what the other runs say.** The second of two
   requests starts when the first one is saved. Other companies are not held back. Pages and downloads take no lock.
2. **The lock comes before the Access lock.** An approval takes the Access lock exclusively, because it may add the two Back Pay items to
   the pay item list. It must not hold that lock while it waits for a Calculate. Nothing that holds the Access lock may ask for this one.
3. **The wait has the same limit as the Access lock, 5 seconds,** and ends with the same "busy, try again" error. Nothing is saved then.
4. **Cancel also takes the payroll lock of the month the money was posted to,** before it checks that this month's run is still a draft.
   Otherwise payroll could be processed between the check and the removal, and the payslip kept the back pay of a cancelled run. The wait
   has the same limit. Approve needs no such step: it holds the Access lock exclusively, and every payroll step takes it shared.
5. **A lock on the run's own row was rejected.** It does not help two Calculates, which have no run yet, and its wait has no limit.

## Consequences

- The second of two equal Calculates answers that there is nothing to calculate. One that asked for more takes what is left.
- A Cancel that meets the month's payroll run waits for it, and is refused once the run is no longer a draft.
- Any new code that changes a Back Pay run takes this lock first, then the Access lock, then the payroll lock of the month.
