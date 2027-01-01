# Back Pay works a paid month out once, less what was paid for it so far

Date: 1 January 2027. Status: built on branch `claude/back-pay-two-changes-20270101` for review. No migration. Not installed. This record
grants no deployment authority.

## Context

Back Pay finds every salary change keyed after a payroll that it should have reached. It worked each month out from the full salary history,
once for each change, and paid every result. So two changes that reach one paid month were paid twice. A change keyed after an earlier
back pay had paid that month was paid on top of it, and two changes ticked in separate runs were each paid in full.

`back_pay_line.source_compensation_id` is the guard against paying a change again. It stops the same change, not a second change that
works the same month out.

## Decisions

1. **A month owes what it should have paid, less what was paid for it so far.** Paid so far is the payslip and every back pay that is not
   cancelled, for that pay item, whether posted or not. Every order of calculating, posting and cancelling ends at the same total.
2. **A change HR leaves out is not counted.** Its days keep the salary in force without it. It stays on the list, and the run that takes it
   later pays what is then left. Taking the other change along without asking was rejected, because HR may leave a change out on purpose, for
   example because it was keyed wrongly.
3. **Every ticked change has a line.** Basic Salary has one line for each change: `old_amount` (paid so far) and `new_amount` belong to the
   month, and `difference` is that change's share. The shares add up to new less old. A month or item listed for review has one line for each
   change. Any other item has one line, on the last change. The page and the download add the lines of a month.
4. **An item worked out from hours and the salary is listed for review**, with what the payslip paid. Two cases are not listed: a rule that
   does not read the salary, and a month without hours. The payslip shows the second: it paid nothing, and the rule would have paid for one
   hour at the old salary.

## Consequences

- If an earlier back pay paid too much for a month, the next change keyed for that month takes the excess back, because it counts as paid.
- A back pay calculated before this change and not posted keeps its old lines, so it can still hold an amount twice. Cancel it and
  calculate it again.
- Closed payslips are read and never written, as before.
