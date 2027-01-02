# What attendance gives to Payroll is read by one reader, from the owners Payroll asks

Date: 2 January 2027. Status: step 1 of board 77cc26d7, built on branch `claude/attendance-payroll-results-77cc26d7` for review. No
migration. Not installed. This record grants no deployment authority.

## Context

Overtime, allowances, shift premium, Late In, Early Out and Absent reach Payroll by different ways, at different moments and from different
cut-off periods. HR could see each of them for one employee (Attendance Breakdown), or only after Payroll was processed. Approved overtime
that nobody sent to Payroll showed nowhere. The next steps, closing attendance and Retrieve Closed Attendance Results, need the same figures
stored and read back.

## Decisions

1. **One reader, `attendancePayResultsTx` (`packs/attendance/pay-results.ts`), for many employees at once.** Attendance Payroll Results, the
   daily table on an employee's Attendance screen and Attendance Breakdown show its lines. It has no rule of its own: each part comes from
   the owner that the payroll run asks. Where the run had a rule inside it, the rule moved to an owner that both call (cut-off periods and paid
   days of many employees: `packs/payroll/paid-days.ts`; the amount of a shift premium: `lib/shift-premium.ts`).
2. **The result is plain data, line by line** (`lib/attendance-pay-results.ts`): date, Payroll Category, Pay Item, quantity and unit or amount,
   source with its identifiers, and whether Payroll has it. Totals are added from the lines by one function. Closing can store the lines
   and read them back without working anything out again.
3. **A figure that an owner refuses is a reason, never a zero.** Unclear leave, overtime that is not settled, leave or pay that the reader may
   not see: the row says which date and why. Late In and Early Out are shown apart, with one deduction, because they share one Pay Item.
   Lateness, leaving early or an absence that nobody deducts has no line, and is said all the same: in the list, when the date is opened, and on
   the two attendance screens, by one component (`components/attendance-pay-figures.tsx`), with the reason where the result has one.
4. **One row for an employee and a company.** Somebody who moved company in the month has two, because each payroll pays its own days. Overtime
   and attendance can have different cut-off periods: both are shown.
5. **Who sees it: HR Admins, in the companies their role was given for**, with their subsidiaries
   ([22 December 2026](2026-12-22-hr-role-counts-in-its-own-companies.md)). A role of manager or payroll partner brings no company, also not
   for somebody who is HR in another one. They cannot read its cut-off days, and the page would count the calendar month instead. Other admin
   screens take every company that any role covers, so this page can offer fewer companies than they do. The service keeps to this set by
   itself, once for each read: the list with its filters and its count, one employee, the results of a date on the other attendance screens,
   the file, the warning, and the closing of attendance. The file is a payroll workbook. HR Admins have payroll rights in their companies.
6. **The warning before processing and closing stops nothing.** It counts approved Overtime Pattern days of the overtime period that are in no
   payroll. On the screen of a payroll run it is asked when Close is pressed, and stands in the question before that question opens, so that
   looking at the run costs nothing and nothing moves. A screen waits four seconds for the answer. An answer that fails or comes too late is
   said in words, never shown as "nothing is missing", and HR can go on.

## Consequences

- A list page reads results for the employees on it only, in a fixed number of statements (`test/77cc26d7-attendance-pay-scale.test.ts`:
  5,000 employees, 31 days). The list, its filters and its count are SQL. The file is a background job.
- The monthly overtime maximum moves hours to another Pay Item while Payroll is processed, and counts day by day from the start of the overtime
  cut-off. The page shows the hours under the Pay Item they were recorded with and says so. A change on an earlier day moves the split of
  the later days of that period, so closing must store the whole period, not one day.
- Payroll prices older overtime (without a Pay Item) from the month's minutes, but only while typed Pay Items are off: with them on, the payslip's
  overtime comes from Pay Items alone and that amount is never paid. The page shows the hours with "Priced by Payroll" in the first case and "Not
  paid by Payroll", with the reason, in the second. A processed run is read by how it was paid, not by today's setting.
- A company's cut-off days are readable by its HR Admins only. Somebody who only runs its payroll is told that the check before processing could
  not be made, instead of an answer for the wrong dates.

- **Open in this step, changed by step 2 (migration 11230): the row rule of `attendance_overtime_source` is asked once for every date.** `overtime_source_subject` (migration 0551) calls
  `app.overtime_attendance_visible`, which reads `attendance` under its own row rule, which works out everybody the reader may see. The rules of
  the calculation and the settlement ask for the source, so they repeat it. Measured with 5,000 employees who all work by an Overtime Pattern and
  165,000 overtime dates, 7 to 10 milliseconds for each date read: 1.5 to 2.1 seconds for a page of 50 employees, 5.0 to 7.4 for 200, 125 to 185
  for the whole file (two runners).
  Who has overtime that was not sent is asked about the whole company, which would take minutes, so there the screens say that they could not
  tell. Attendance Breakdown reads the same table in the same way. A rule that asks once for a statement (`employment_id = any((select
  app.visible_employment_ids())::uuid[]) or app.can_admin_payroll_employment(employment_id) or app.can_admin_payroll_for(company_id)`, as
  migration 0515 did for `attendance`) gave 0.3 and 0.5 seconds for the pages, 14 for the file, and 0.4 for the warning with the right counts. It
  was tried in a test database only. It needs a migration, which this step does not have:
  step 2 of this board carries it, with a test that compares who sees which rows under both rules, for every kind of reader.
  The rule that was built asks for the payroll companies once and for the attendance row by its key, so that a record without an attendance row
  keeps today's answer ([closing attendance](2027-01-02-attendance-close.md), decision 10). The times above are those of the old rule.

## Rejected

- **Reading payslips.** They have no dates, and nothing before Payroll is processed.
- **A table of results in this step.** Nothing closes attendance yet, so a stored copy could only go out of date.
- **Adding the download to the attendance export job.** Its database rule accepts only the inputs it knows, and a payroll workbook is already
  prepared, protected and listed by the payroll export.

Evidence: `test/77cc26d7-attendance-pay-results-db.test.ts` (the page's figures equal the payroll lines, by route),
`test/77cc26d7-attendance-pay-screens-db.test.ts`, `test/77cc26d7-attendance-pay-scale.test.ts`, `test/77cc26d7-attendance-pay-text.test.ts`,
`test/77cc26d7-attendance-pay-results.browser.test.tsx` and `test/77cc26d7-attendance-pay-results-rendered.test.ts`.
