Use this guide when expected hours, lateness, overtime or attendance status looks wrong. Start with [Employee attendance](/attendance) or [Attendance breakdown](/attendance/breakdown) and open the affected employee and date.

## Check the source schedule

A day's schedule can come from its roster, the employee's assigned backup shift, or the company schedule fallback. A roster entry may explicitly represent a rest day. Review the actual source shown in the day's detail rather than assuming every employee follows the company week.

1. Check [Roster](/roster) for that employee and date.
2. Check the employee's shift arrangement and [Schedule assignment](/admin/attendance/schedule-assignment).
3. Review [Attendance settings](/admin/attendance/settings), including shifts, schedules, breaks and attendance rules.
4. Check holidays and approved leave for the date.
5. Compare raw clock events with the calculated result and its explanation.

Fixed-shift employees normally use their regular assignment; roster exceptions handle days that differ. A holiday changes day classification and can affect overtime treatment. Clock duration alone does not establish payable overtime: breaks, schedules, eligibility, rounding and approval rules also matter.

## Correct the right record

For a missed or incorrect punch, use the attendance request/correction workflow. For incorrect schedule configuration, correct the schedule or assignment with the intended dates. Use [Recompute attendance](/attendance/recompute) when an authorized historical recalculation is needed, and review its affected dates and result. Editing configuration alone is not proof that stored attendance or an existing payroll run has changed.

## Request or approve on behalf

HR administrators, and superiors for people beneath them in their own reporting line, can act for someone else when they hold the matching permission. Open [Request On Behalf](/attendance/on-behalf/request), choose the employee, then file an attendance request or an overtime plan for them; it follows that employee's own approval workflow. Open [Approve On Behalf](/attendance/on-behalf/approve) to see every approver with attendance requests waiting, longest wait first; open an approver to see the requests, choose Review to read one, then approve it or reject it with a remark. A request that waits for two approvers is listed under both. Requests waiting for you, or about you, are not on this page. History keeps both names: the assigned approver and you. Each screen lists only the people you may act for, and every request and decision is checked again when it is saved.

## Import clocking files

Open [File mappings](/admin/attendance/file-mappings) to define the device file's columns, date/time interpretation and employee/card mapping. Then open [Attendance import](/attendance/import), preview the file and resolve errors before committing. [Import logs](/attendance/import/logs) record the outcome. Check card assignments and avoid blindly re-uploading a file after an uncertain result.

## Clocking locations and devices

Open [Attendance settings](/admin/attendance/settings), choose **Locations**, then create or open a [Clocking location](/admin/work-locations/clocking). Set the location, latitude, longitude and geofencing radius in metres. Check the map and coordinates before saving. If the map cannot load, use its Retry action or enter the coordinates directly; a missing map does not establish that the coordinates are correct.

Web/mobile clocking may require location permission, an allowed location and the configured device checks. A denied browser permission or an out-of-range location needs investigation; creating a manual punch is not a substitute for diagnosing the clocking policy.

## Review offline clocking

Open [Offline Clocking](/admin/attendance/settings/offline-clocking) under Attendance settings. Choose the company, review whether offline punches are allowed, and save the limits. Check the company before saving: the policy applies only to that company.

## Set up overtime patterns

Open [Overtime patterns](/admin/attendance/settings/overtime-patterns) from Attendance settings. The setup has four steps: **General Settings**, **Eligibility**, **Calculation Rules** and **Preview**. Enter the pattern label, name, description and day types, define eligibility, then inspect the preview. Resolve validation messages before continuing. A new pattern opens **Calculation Rules** with starting values; they are saved with **Save draft**.

Before creating a new pattern, select one company in the company switcher; the new pattern belongs to that company and uses its currency. Patterns saved here stay as drafts for now: overtime rates and switching a pattern on return in a later update. Editing an existing draft keeps its saved companies, currency, duration settings and rates exactly as they are, and patterns that are already active keep calculating as before. Assigning an active pattern to employees remains a separate action; check the intended assignments. A preview does not activate a pattern or authorize payment for recorded hours.

### How a pattern with ranges counts a day

**General Settings** can list ranges of a day's overtime minutes, each with its own rounding, unit and Pay Item. For a Schedule Group that takes its rules from Overtime Patterns, the minutes of a day are counted in this order:

1. **Approved limit.** Where the approval method uses approved overtime, minutes above it are not counted.
2. **Minimum.** Below the minimum minutes of the day type, nothing is paid.
3. **Maximum.** Minutes above the maximum of the day type are not counted.
4. **Overtime Minute Deduction.** Where the pattern has it, the minutes of a break are taken off the day's total.
5. **Range.** The minutes that are left choose exactly one range.
6. **One rounding.** A range with **Round down** or **Round up** uses its own rounding. A range with **No rounding** uses the **Overtime Rounding** in **Calculation Rules**. The minutes are never rounded twice, and rounding never moves them to another range.

For example, with the ranges 0 to 120 and 121 or more, 200 minutes of overtime and a maximum of 120 minutes give 120 minutes in the first range. Payroll then prices the quantity with the setting of that range's Pay Item.

Leave the end of the last range empty. If a day's minutes lie in no range, they are not paid as zero: payroll processing stops and asks you to review the Attendance day.

### Take a break off a day's overtime

Use **Overtime Minute Deduction** in **Calculation Rules** when employees take a break during overtime and nobody clocks out for it. It is off until you tick **Enable Overtime Minute Deduction**.

1. Choose the **Deduction Condition**. **Deduct only when overtime duration is within the specified limit** stops at the limit; **Always deduct regardless of overtime duration** has no limit.
2. Enter the **Deduction Minutes** and, for the first condition, the **Maximum Applicable Overtime Duration**.
3. Tick **Employees take these minutes as a break and do not work them**. Overtime that is worked must be paid, so the setting cannot be saved without this tick.
4. Save the draft, check the example under **Preview**, then switch the version on.

With 30 minutes and a limit of 180 minutes, before rounding:

| Overtime of the day | Counted with the limit | Counted with always |
| --- | --- | --- |
| 20 minutes | 0 | 0 |
| 120 minutes | 90 | 90 |
| 180 minutes | 150 | 150 |
| 181 minutes | 181 | 151 |
| 240 minutes | 240 | 210 |

How it counts:

- Once a day, from the day's total, on every day type that is ticked in the pattern. Overtime before and after the shift is added first. Overtime that is split at midnight is still one day's total.
- The limit is compared with the overtime after the approved limit, the minimum and the maximum. The range and the rounding follow.
- A break is taken off once. Minutes that the shift's own unpaid break or a clock-out already took out of the overtime count towards the deduction. With 30 minutes, 20 minutes already out leave 10 to deduct. On a rest day, an off day or a public holiday, the scheduled lunch does not count towards it, but a clock-out does.
- Replacement Credit from overtime uses the same minutes, so the break is not taken off there again.
- It starts with the version's **Applies from** date, and only for Schedule Groups that take their rules from Overtime Patterns. Days before that date do not change. It has no effect while the group's **Overtime Approval Method** is **Manual**.

Which overtime requests it reaches:

- **The day of the overtime decides, not the day the request was filed.** A request filed before you switched the version on is counted with the deduction too, for every day from the **Applies from** date. While it waits, the approver sees the rule on it.
- **One exception: requests filed before the Schedule Group had an Overtime Setting.** If a request was filed before the group's first **Overtime Setting** for that day was saved, its day is counted the older way. Nothing is taken off, the request shows no rule, and no deduction comes later, even after it is approved.

Employees see the reason beside their payable overtime in [Self Overtime](/attendance/plan-ot). A person who approves overtime sees the rule before deciding, and [Attendance breakdown](/attendance/breakdown) shows the minutes that were deducted.

**If someone works through the break**, enter those minutes as overtime in Payroll. They are added to the overtime that comes from Attendance and do not replace it. There is one exception: when the employee's Payroll Policy has a maximum of overtime hours a month, the payroll cannot be processed with entered overtime beside overtime from a pattern, because an entered amount has no hours to count. Set the monthly limit in the employee's Schedule Group instead. Payroll then uses that limit and accepts the entered overtime, from the first overtime cut-off period that starts on or after the day the group's limit starts. The group's limit does not count the entered overtime.

Payroll still checks the legal minimum for the minutes that are left. A deduction never makes a Pay Item that pays too little acceptable.

A Schedule Group that still holds its own overtime rules does not pay a pattern with ranges; switch the company over in [Schedule](/admin/attendance/schedule) first.

## Move a public holiday that falls on a rest day

When a public holiday falls on an employee's rest day, the employee gets the next working day as a paid public holiday. This day is called the replacement public holiday. It is not Replacement Credit, which employees earn by working on a rest day or a public holiday.

This is always on, for every company, every employee and every rest day, for public holidays from 01-Nov-2026. If HR had switched the earlier rule on from an earlier date, that date stays. There is nothing to switch on. An off day is not a rest day: a public holiday on an off day stays where it is.

The next working day is a day with a shift, also a half working day, that is not a rest day, an off day, another public holiday or another replacement public holiday. The original public holiday stays in the calendar.

### Which day type is used

Every date has one day type that counts. Attendance, overtime, approval and payroll all use it. What else is true of the date is shown beside it for reference and changes nothing.

| The date | Day type used | Also shown |
| --- | --- | --- |
| Rest day and public holiday, and the replacement date is given | Rest day | Public holiday, and where it moved to |
| The replacement date, a working day | Replacement public holiday | Working day and its shift |
| Rest day and public holiday, without a replacement date | Public holiday | Rest day |
| Working day and public holiday | Public holiday | Working day and its shift |
| Off day and public holiday | Public holiday | Off day |

For example, 08-Nov-2026 is a public holiday and a rest day, and 09-Nov-2026 is given instead. Overtime on 08-Nov-2026 is paid at the rest day rate, and overtime on 09-Nov-2026 at the public holiday rate. The public holiday rate is not paid for both dates.

The [Roster](/roster) shows the day type used as the large label: **RD** for a rest day, **PH** for a public holiday, **RPH** for a replacement public holiday, otherwise the shift. The small label below it is for reference. Downloads and the import template keep the shift code. In attendance, an opened day and the Attendance Breakdown show **Day type used** and **Also on this date**.

When HR corrects the day type of one date for an employee, that correction counts for the date.

Open [Replacement public holidays](/admin/holidays/replacements) from the public holidays page to see every public holiday that falls on a rest day. A line on the page says how far the check of existing records is.

### What the list shows

**Day type used** says what each of the two dates counts as. The results are:

- **Assigned**: the employee has the day. It counts as a public holiday in attendance, overtime and leave, and the original date counts as a rest day.
- **HR decides**: the system does not change a day with recorded attendance or processed payroll. It shows the date it proposes, and the reason. Choose **Adjust** to give another working day, or **No replacement public holiday required**. Both need a reason. Until HR decides, the original date counts as a public holiday.
- **Waiting**: the date of the public holiday is not confirmed yet. It gets its replacement public holiday after you confirm the date. Until then the date counts as a public holiday.
- **Not required**: no day is given, because HR decided so or because the public holiday is before the start date. The row stays with its reason, and the date counts as a public holiday.

To hand a case you adjusted back, choose **Let the system decide again**.

Leave that was sent before the day was given still counts that day. The list says so and links the leave request; the system does not change leave. Leave that is sent afterwards does not count the day. **History** shows every earlier date, who changed it and why.

A public holiday that moves to another date takes its replacement public holidays with it at the next check. A public holiday that no longer applies to an employee, for example because its location changed, takes the replacement public holiday back. Both leave a day alone that attendance or payroll holds. When you clear **Active**, the day stays and the row says **HR decides**. Remove is refused when the public holiday already has a row in this list.

### Days that are already recorded or paid

Recorded attendance and processed payroll never change by themselves. When the day type of a recorded date is not the one the calendar has now, the page names the employee and the date under **Employees to check**. If payroll for the date is not processed yet, use [Recompute attendance](/attendance/recompute) for it: the day then takes the day type used, and its overtime follows. If payroll is processed, correct a difference in pay in a later pay period.

### When you change the roster

In [Roster](/roster), a rest day on a public holiday opens one question before anything is saved. It names the public holiday, the days that are skipped and the replacement public holiday. **Confirm** saves both. **Cancel** saves neither, also not the rest day. For many employees, a copy, a generated month or an uploaded file you get one list and confirm once. If the rest day is taken away later, the replacement public holiday is taken back in the same step and the message says so.

For a public holiday before the start date the rest day is saved as before, and the message says that no replacement public holiday is assigned, and why.

## Decide who may claim overtime pay or replacement leave

Open [OT Claimable Condition](/admin/attendance/settings/ot-claimable) from Attendance settings. Each template names companies, employee filters, Schedule Groups or shifts and a Basic Salary range, and says what the matched employees may claim: **Overtime Pay Only**, **Replacement Leave Only**, **Overtime Pay and Replacement Leave**, or **Not Entitled**. The first active template that matches an employee on the overtime date decides. When no template matches, the employee may apply for both, as before.

1. Choose **Add Template** and fill in the code, the name and the companies you manage. Leave a condition empty when it does not matter; every chosen condition must match.
2. Choose **Check matches**. It counts the employees who match today, those who may have a legal right to overtime pay, those with no salary on record, and the companies where employees cannot request Replacement Credit.
3. For **Replacement Leave Only** and **Not Entitled**, read the legal note, check it with your legal adviser and tick the box. You can save without the tick; the list then says **Legal check not confirmed**.
4. Choose **Save**. A new template starts inactive and last. Use the arrows on the list to set its place, then **Enable** it.

Under **Replacement Leave Only**, Overtime Pay stays open for employees whose recorded wages are at or below the overtime limit or in another currency, and for those with no salary on record. Under **Not Entitled** neither can be requested.

A change adds a version and applies to new applications only; approval and payroll do not judge an application again. The check covers applications from the web, the mobile app, the assistant, a superior or HR on behalf, automatic overtime plans and Replacement Credit requests. It does not cover [Add Replacement Credit](/admin/leave-config/leave-credit/new), and overtime counted from clock times without an application is still paid. It does not switch Replacement Leave on where it is not used.

**Applications** shows which template and version decided each request. **Not recorded** means that it was filed before this check existed. Employees and managers never see the template, its conditions or the salary range. Only an administrator of every company of a template can change it; a template for all companies needs a group-wide HR administrator. Up to 100 templates can be active.

## Deduct pay for Late In, Early Out and Absent

Have these deductions checked against employment law before you switch them on. Nothing is deducted until you save a pay item here.

Open [Schedule](/admin/attendance/schedule), edit a Schedule Group and choose **Attendance**. The settings of the Standard group also apply to every employee who has no Schedule Group.

1. Under **Payroll Deduction**, choose the **Deduction Pay Item** and the **Deduction Method**: **Late In Only**, **Early Out Only** or **Late In + Early Out**. The list has only deduction items that can work out an amount from minutes. Leave it empty for no deduction.
2. Under **Absent Deduction**, tick **Deduct Salary for Absent** and choose the **Absent Deduction Pay Item**. A working day with no clocking and no approved leave counts as one absent day, also when it is a half working day.
3. Set **Applies from**. It is today or later; attendance before it is not deducted by these settings. Then save the section.

The deduction uses the actual late and early minutes after the group's grace, not the minutes of the **Late in and early out** table. When the regular monthly payroll is processed, the minutes and absent days of the attendance period are added up and written as one line for each kind on [Individual Transaction](/payroll/transactions/individual). The pay item works out the amount on the total.

Nobody is charged twice:

- Minutes covered by approved half-day or hourly leave are not deducted, and neither are late minutes that were already taken from overtime.
- Employees exempted by the group's **Exception Setting** are not deducted.
- If the Payroll Policy already deducts absence days, that continues and no Absent line is added.
- Employees paid by the hour get no line. Employees paid by the day get no Absent line.

A change of the setting never changes payroll that is closed or already processed. Processing an open month again uses the setting that was in force on each day.

## Check what attendance gives to Payroll

Open [Attendance Payroll Results](/attendance/payroll-results) before you process a payroll. It lists the employees of the companies you administer with one line for each employee and payroll month: overtime, allowances, Late In and Early Out, absent days and other results. Somebody who moved to another company in the month has one line for each company.

1. Choose the **Payroll cut-off period**. Overtime, attendance and absent days can have their own cut-off dates; the page shows each of them. Allowances follow the calendar month.
2. Narrow the list by company, department, employee or attendance dates. With dates, only those days are counted.
3. Choose an employee, then a date. The panel shows the day type, the clock times and each Pay Item with its quantity or amount and where it comes from. The employee's [Attendance](/attendance) screen and [Attendance breakdown](/attendance/breakdown) show the same table for a date.

The page reads the same records as Payroll and changes nothing. Keep these points in mind:

- **Not sent to Payroll**: the overtime is approved, but nobody has sent it to Payroll yet. Under **Show**, choose **Approved overtime not sent to Payroll** to see only these employees.
- **Priced by Payroll**: older overtime without an Overtime Pattern has no Pay Item. Payroll works out one amount for the month.
- **Not paid by Payroll**: where Payroll pays by Pay Item, older overtime without an Overtime Pattern is not paid. Give the employee an Overtime Pattern, or enter the overtime in Payroll.
- **Cannot be worked out**: leave, overtime or your own access does not give a clear answer. The reason is under **Remarks**. It is never shown as zero.
- **Not calculated yet**: allowances get their amount when they are sent to Payroll.
- Late In and Early Out are shown apart, with one deduction, because they share one Pay Item.
- Pay Items and amounts are hidden for a company whose payroll you do not administer.

**Download Excel** prepares a workbook of the list in the background, with one sheet by date and one by employee. It needs payroll access to every company in the list, and appears under **Prepared files** for one day.

## Close attendance when it has been checked

Closing keeps the results of the chosen employees and dates, and locks those dates. Nobody can change a closed date or decide a request for it until an administrator unlocks it. A company that never closes attendance keeps working as before.

1. Open [Attendance Payroll Results](/attendance/payroll-results) and choose the payroll cut-off period, or the attendance dates. A date can be closed once it is over, and one period can have up to 31 dates.
2. Tick employees to close only them, or tick nobody to take everyone in the list. Choose **Close Attendance**. The check starts and changes nothing.
3. Read the **Result of the check**. Requests that wait and figures that cannot be worked out have to be settled first. You can accept a missing clock in or clock out: choose **Show dates** and write a remark for each date.
4. Choose **Close**. Employees with open items stay open. You can leave the window; you get a notification when it is finished.

**Attendance Status** shows where each employee stands, and you can filter the list by it:

- **Open**: no date is closed yet, or only some are. The line says how many.
- **Pending Closing**: on a date that is over, a request waits for approval, an offline clocking has to be checked, or a clock in or clock out is missing.
- **Closed**: every chosen date that is over is closed.
- **Unlocked**: an administrator has unlocked dates, and they are not closed again yet.

Keep these points in mind:

- If attendance or a setting changed between the check and the closing, the employee stays open and the result says so. Check again, then close.
- Closing waits for attendance that is being saved at that moment. After 15 minutes it stops by itself, and the dates that were not stored are open again.
- Leave can still be approved or cancelled for a closed date. The stored result stays, and the list shows **Leave changed after closing**. Unlock the date and close it again to take the leave in.
- A later change of a shift, a rule, a holiday or a Pay Item does not change a closed date.
- An allowance is kept when the last date of its month, week or day is closed.
- An offline clocking that arrives for a closed date waits until the date is unlocked.

## Unlock attendance

1. In [Attendance Payroll Results](/attendance/payroll-results), tick the employees and choose **Unlock Attendance**, or open one employee and one date. Up to 200 employees can be unlocked at a time.
2. Write the reason. The history of the date keeps who closed and unlocked it, when, why, and what changed between two closings.
3. Correct the attendance, then close it again.

A date cannot be unlocked while its payroll is closed: unlock that payroll first. When the payroll is processed but not closed, the employee is marked **Reprocess Required**.

Two permissions decide who may do this. **Close Attendance** is given to HR Admin and Super Admin, **Unlock Attendance** to Super Admin only. Both work only for the companies where the person is an HR administrator. See [User roles](/admin/users).

## Payroll handoff

Review planned overtime, actual attendance and approval results before consolidating attendance into payroll. Corrected attendance and approved overtime are inputs; payroll processing and review remain explicit actions.
