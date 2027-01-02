Use this guide to run payroll with the appropriate company access and enabled payroll modules. The selected company, period, cycle and employee population define the run.

## Prepare the run

1. Open [Payroll setup](/payroll/setup). Check company configuration, payment dates, cycles, components and statutory settings.
2. Review employment dates, period-effective salary, pay mode, bank details and statutory selections for the employees included.
3. Open [Payroll transactions](/payroll/transactions) for fixed and individual items, adjustments, TP1, TP3 and zakat. Use the current import templates where offered. Use [Payroll history import](/payroll/history-import) for historical payroll; it is not the TP3 prior-employer form.
4. Review attendance, leave, approved claims, loans and any other sources being consolidated. A source approval does not by itself prove it has reached the selected payroll batch.

## Enter individual transactions

On [Individual Transaction](/payroll/transactions/individual), select the employee and **+ Add new transaction**. **Lump Sum** records one entry for the month; **Day by day** records one line per date in a single save.

For an employee whose pay mode is Daily, Input type **Days** on a pay item that has no calculation of its own is priced automatically at the daily rate in the employee's profile. A Lump Sum uses the rate in force on the last day of the pay month; each Day by day line uses the rate in force on its own date. The amount is shown with the daily rate and the days, and cannot be typed over; to pay a different sum, choose **Amount** as the Input type. The screen also shows the working days the payroll already pays the employee automatically, because days entered here are paid in addition. A daily-paid employee with no daily rate saved is refused before anything is saved. Pay items with their own calculation, and monthly-paid and hourly-paid employees, are unchanged.

Input type **Minutes** records the quantity in minutes exactly as typed: 90 stays 90 minutes and is never turned into hours. It is offered on a pay item calculated by Pay Formula Builder, whose formula receives the minutes as its Input (a formula that needs hours divides by 60 itself), and on a pay item whose amount you type, where the minutes are kept as the record. A pay item paid per hour, per day or by its own formula keeps its Input type fixed, so Minutes is not offered for it.

### Totals for unpaid leave and overtime rates

On [Pay Items](/admin/pay-components), each pay item has two boxes under **Ordinary Rate of Pay (ORP) Calculation**. They decide which total the item is part of: **Unpaid Leave ORP (with Basic Salary)**, **Overtime ORP (with Basic Salary)**, both or neither.

- Each total is Basic Salary plus the amounts the ticked pay items have in that payroll: fixed transactions, individual transactions (typed or imported) and items worked out by a formula. An item with nothing entered adds RM 0.00.
- Only entries of the same payroll month and payroll cycle count.
- Deductions, benefits that are not paid in cash, EPF, SOCSO, EIS and PCB are never counted, even when ticked.
- An item that is itself worked out from a total is not counted in that total. The page says so when you tick it.

Payroll uses the Unpaid Leave ORP for its own unpaid leave and absence deduction. A ticked amount entered for one month raises the daily rate for that month only, which also lowers the EPF, SOCSO, EIS, PCB and HRDF wages. Review the ticks with that in mind; which pay items belong in each rate is your company's decision.

To use a total in overtime, open the overtime pay item, choose **Calculated by Formula** and pick **Overtime ORP (with Basic Salary)**. Formulas that use Basic salary and **All fixed allowances** keep working as before: they leave out amounts entered for one month. Both totals are also in the variable list of [Pay Formula Builder](/payroll/formula-builder). The page lists the pay items the total counts, and **Check against an employee** shows how the total was reached.

An overtime entry shows an amount from what is entered so far. Processing works it out again from everything entered for the month. When you change a tick, an entry, a Basic Salary or a pay item, process an open payroll again. Closed payrolls do not change.

### Lines from attendance

A line with the badge **Attendance** was written by payroll from the Late In, Early Out and Absent settings of the employee's Schedule Group (see [Schedule](/admin/attendance/schedule)). Choose **View** to see each date, its minutes and what was not counted. These lines are read-only. Correct the attendance record or the leave, then process the employee again: the line is replaced, or removed when nothing is left to deduct.

Attendance recorded after payroll was processed is not included until the payroll is processed again. If processing stops because of such a deduction, the message names the employee and the pay item or the date to correct. Closed payroll never changes; when leave is approved later for a date that closed payroll already deducted, it is listed for follow-up with the payroll run.

Before a regular payroll is processed or closed, a message names the companies with approved overtime that was not sent to Payroll. It does not stop you. **Open the list** shows the employees in [Attendance Payroll Results](/attendance/payroll-results).

## Import individual transactions

Open [Individual Transaction](/payroll/transactions/individual), then **Import Excel**.
This imports current transactions; it does not replace historical payslips.

1. Select **Download template**. One template, the **Lump Sum** layout, serves both monthly totals and day-by-day entries. Fill in its first worksheet; the other worksheets contain instructions and the current employee, pay item, pay cycle and input type references.
2. The template contains Employee ID, Employee Name (Optional), Month with Year, Pay Cycle, Pay Item, Effective Date, Input Type, Quantity, Amount and Remark, in that order. Files already prepared on the former Day by Day template can still be uploaded; they are recognised from their column headings and processed with the Day by Day rules.
3. Keep Month with Year separate from Effective Date: one selects the payroll period and the other records when the transaction took effect. Use the employee ID and a configured pay cycle from the references. A name that does not match the employee ID produces a warning.
4. For a Lump Sum (one total for the month), enter one row for the month. For day-by-day input, enter each date on its own row with its own Effective Date; each row becomes a separate transaction and is never combined with another. A row is refused as an exact duplicate only when Employee ID, Month with Year, Pay Cycle, Pay Item, Effective Date, Input Type, Quantity and Amount all match another row of the file or a saved transaction. A row that matches a saved transaction in every field except the Effective Date is imported with a warning, so check that the file has not been imported before.
   Input Type `minutes` is accepted on the same pay items as on the screen and is saved as minutes, never converted to hours. A pay item paid per hour, per day or by its own formula refuses it by row.
   For an employee whose pay mode is Daily, a row with Input Type `days` on a pay item that has no calculation of its own is priced at the daily rate in the employee's profile, in force on the last day of the Month with Year: days × daily rate. Any Amount typed on that row is replaced by the calculated figure, and a daily-paid employee with no daily rate saved is refused by row. Monthly-paid and hourly-paid employees' rows, and pay items with their own calculation, are unchanged.
5. Upload the completed `.xlsx` file and select **Validate file**. Review the amounts, warnings and Excel row errors before confirming. Invalid rows do not create transactions. Each file supports up to 2,000 transaction rows; split larger imports into separate batches.
6. Confirm the valid rows, then review the imported and unsuccessful counts. Use the downloadable errors to correct refused rows. Payroll controls and calculation rules are the same as for manual entry.

Open **Import log** to find a batch by its reference, file, user and time. **View Details** retains the original row outcomes and later actions. New batches are tracked from this feature onward; earlier imports are not assigned to batches by guessing.

To undo an eligible batch, select **Revert Import** and check the batch named in the confirmation. The action reverses only transactions created by that batch. If an affected transaction has changed or payroll controls prohibit reversal, the whole reversal is refused. Where processed payroll may be changed, acknowledge the recalculation warning and reprocess the affected payroll before relying on its results. Manual transactions and other batches are unaffected, and the import log remains available after reversal.

## Transactions sent in by people outside HR

People you name can key or import payroll transactions for the employees and Pay Items you choose. Nothing they send reaches payroll until a payroll administrator confirms and transfers it.

1. Open [Payroll > Settings > Transaction Submission Settings](/payroll/setup/transaction-submission) and select **Create Configuration**. One form holds everything: the name, companies and status, the Master Employees, which employees they may submit for, the allowed Pay Items and the monthly cut-off day. You can add only companies whose payroll you administer; a configuration that also holds another company opens for viewing only.
2. **Master Employees** enter and submit the transactions under **Payroll > Management Transaction Submission**. Each gets every company of the configuration and sees only what they entered. Working for a company gives no access by itself.
3. **Employee Eligibility** limits the employees by employment information, for example department, employment type or job grade. An empty field means no limit, and more than one choice in a field means any of them. The form shows how many employees match today, with a list. When a transaction is entered and again when it is submitted, the employee's details in the payroll month decide. An employee who is leaving has the status Active — Serving Notice, so choose it beside Active to include them.
4. **Monthly Cut-off Day**: after this day of the payroll month, new submissions are either not accepted or accepted and marked Late, as you choose. A submission you returned can still be corrected and sent again; it is marked Late. In a shorter month the last day counts.
5. A submission belongs to one configuration. Someone named in several chooses one for each submission; two configurations are never combined.
6. Below the list, choose per company who is told about new submissions. If nobody chosen can be told, all payroll administrators of that company are.
7. Open [Transaction Submission](/payroll/transaction-submission) to review what was sent. Any payroll administrator of the company can return it with a reason, reject it, or confirm it. A confirmed submission can still be returned while none of its rows has been transferred. Rows are not edited during review; return the submission to have a row changed. If the submitter has left and cannot correct a returned submission, reject it with a reason so that someone else can key it again. You cannot review a submission you sent, or one that holds your own pay.
8. Once it is confirmed, choose the **Payroll cycle** that takes the rows, then select **Check before transfer**. The people who submit do not see or choose a payroll cycle. The list says **Not chosen yet** until you do, and its filter offers the same. With several cycles nothing is filled in; a cycle that is closed or being processed is shown but cannot be chosen. Every row is tested as Individual Transaction would test it, and nothing is sent. The page shows the number of employees and rows, the total, which rows have a problem and why, and rows that look the same as a transaction already keyed for the month. A row whose typed amount is not the amount Payroll calculates for it, for example days at the employee's daily rate, is a problem: both amounts are shown and neither is used until the row is corrected.
9. Then transfer all rows, or, if some have a problem, choose to transfer only the valid rows. This creates them in Individual Transaction for the payroll month and the payroll cycle you chose, with a link back to the submission. Until the rows are sent you can choose another cycle and check again. A closed or processing payroll is refused at every step. A payroll that is processed but still open accepts the rows and is marked for reprocessing. Payroll is never processed automatically.
10. If only some rows went through, the submission is Partly transferred. Correct the cause, check again and transfer the rest, if needed in another payroll cycle, or select **Close the remaining rows** with a reason when they will not be transferred. **Transfer Failed** means that no row went through; check it again or return it. If a price changed after the check, the row is not transferred until you check again. If the page says that a transfer stopped before its result was recorded, select **Record as Transferred**. A row whose transaction is later deleted in Individual Transaction says so, and is never sent again.

Switch a configuration off to stop new submissions under it. Drafts and returned submissions can then no longer be sent; what was already submitted stays with HR. A configuration can be deleted only if no submission, not even a draft, belongs to it.

## Create, process and review

1. Open [Payroll](/payroll), start the process, and choose the company, period, cycle and payment date.
2. Review employee selection, including joiners and leavers active during the period. Confirm the population before continuing. A leaver's overtime, shift differential, worked hours and attendance allowance count only the days up to their last paid day (the earlier of the Resignation Date and the termination date), and a joiner's only from their join date; attendance recorded outside those days stays on record but is not paid.
3. Review the draft and its warnings. Use the offered consolidation actions for attendance, claims, loans and other configured sources. Inspect existing inputs before repeating an action or overriding an amount.
4. Process payroll. Review individual results, gross-to-net totals and warnings. Use [PCB detail](/payroll/pcb-detail), [Statutory detail](/payroll/statutory-detail), [Transaction view](/payroll/transaction-view) and the run's employee detail to investigate differences.
5. Correct issues using the supported draft, reset or reprocess action for the run's current state. Review its scope and consequences before confirming. A closed run must not be silently edited.
6. Close the reviewed run when your payroll process permits it. Then complete the payment and statutory submission workflow.

In Transaction View's **Transaction Detail**, **Total Overtime** appears in **Summary**. It is already included in gross pay. Individual overtime rate lines remain in the detail area; do not add the summary total to those lines as another payment. The displayed-grid export follows the same placement and retains the same amounts.

Employee Management's **Bank & Statutory → EPF Contribution** preserves the percentage shown after save and reopen, including decimal rates such as 14.5. The selected EPF category continues to determine which fields are editable and which validation and contribution rules apply.

## Reconcile payroll periods

Open [Payroll Reconciliation](/payroll/reconciliation) to review a processed month against the preceding month. Check the comparison status and source version before using the figures. Reprocessing records a new source version when the required payroll results are ready.

Select **New comparison** for different periods or pay cycles. Filter by the employee or employment details and choose how to group the rows. Pay items are compared from recorded payroll figures; any item the records cannot substantiate is listed separately. Add an HR remark where a difference needs a follow-up, or save the selected settings as a template for reuse.

## Check the PCB figures of a tax year

The tax agency publishes PCB (monthly tax deduction) figures for each tax year. Payroll uses the figures of the pay month's own year: a December run keeps December's figures even when it is processed, reopened or recalculated in January, and a January run uses the new year's figures. Nobody has to switch anything on.

1. Open [Statutory Configuration, PCB](/payroll/configuration/pcb). The page opens on the current tax year. Choose another year in **Tax Year** to see it beside the year before it. Changed reliefs are marked, and tax table rows that differ from the year before are shaded.
2. Figures marked **Pending sign-off** are copied from the official publication named under them. Have your tax adviser or accountant confirm them.
3. To use your own figures, choose the year, then **Advanced edit**. The effective date must be inside that tax year; another date is refused. The save changes PCB only. EPF, SOCSO and EIS stay as they are on that date.
4. The history at the bottom lists the saved versions of the year on screen. If your company saved its own PCB figures for an earlier year, they stop applying when the next tax year starts, while the EPF, SOCSO and EIS figures saved with them go on. Save your own figures again for the new year if you still need them.

## Enter TP1 and TP3 on the form of their tax year

The tax agency also changes the numbered lists on Form TP1 and Form TP3. A claim always uses the list of its own tax year: a claim for a 2027 pay month uses the 2027 list of 16 items, and a claim for 2026 stays on the 2026 list of 17 items. The same number can be another relief. C7 is breastfeeding equipment in 2026 and childcare fees in 2027, so check the item's name, not only its number.

1. Open [TP1](/payroll/transactions/tp1) or [TP3](/payroll/transactions/tp3) and choose the year. On a 2027 TP1, new and changed items are marked **New** or **Changed**, a changed limit shows the 2026 limit, and an item that moved shows the number it had in 2026.
2. Print the form from the same screen. A 2026 record prints on the 2026 form and a 2027 record on the 2027 form.
3. To import TP3 records, download the template of the year you need. A 2026 template takes no 2027 rows, and a 2027 template takes no 2026 rows. The import names the row and says which template to use.
4. If a 2027 record was already entered on the 2026 form, it is shown on that form and its total still counts. To correct it, enter the reliefs again on the 2027 form. TP3 also asks you to confirm that you have done so. Nothing is copied from one list to the other.
5. Pay items for optional deductions (LP) can use four codes that start in 2027: technical and vocational skills, postnatal care, sports footwear, and SOCSO outside work. The list marks them. They give no relief in a 2026 pay month.

## Review statutory filing history

Open [Filing History](/payroll/statutory-forms/filing-history) under Statutory Forms to review filed reports and filing reversals. Check the company, period and filing record before recording or reversing a filing. Use the current statutory screen to generate or download a form.

## Review payroll correction controls

From [Payroll setup](/payroll/setup), open [Correction controls](/payroll/setup/correction-controls). The separate page contains the existing correction control; it does not introduce a new payroll calculation or grant additional access.

1. Use an authorized administrator account with the required payroll module and company scope. A group administrator can change the control; a company-scoped administrator can inspect the read-only view where their existing access permits it.
2. Review the current setting and its explanation before deciding whether to change it. The saved setting governs the tenant, not only the company currently selected. Select **Save** only after reviewing that scope, and wait for the saved confirmation. If saving is refused, resolve the displayed access or validation problem rather than switching identities or repeating a payroll action.
3. Return to the intended payroll run and review its company, period, state and affected employees. Choose any reset, correction or reprocess through the run's existing native action and confirmation. Enabling the control does not itself reset a run, change results or reopen closed payroll; the action's own permissions and state checks still apply.

Assistant correction-controls guidance explains this route and the human decision boundary. It does not inspect payroll amounts or change settings, reset, reopen or reprocess a run. Keep the payroll administrator's decision separate from viewing guidance.

## Maintain CP38 deductions

Open [CP38 Deduction](/payroll/transactions/cp38) from Payroll transactions to see every employee's LHDN CP38 instalment for the companies in scope. Filter by company and status, or choose an employee on the left to narrow the list. Choose an active employee to add a record. The records are the same ones shown on the employee's Payroll tab, so a change in either place appears in both. **Export to Excel** downloads every record the current filters select, across all pages. **Cancel** or the close button shuts a pop-up without saving; if you changed something, you are asked to keep editing or discard the changes first.

**Start Date** is the first month deducted and **End Date (Last Date to Pay)** the last; leave the end empty for an instalment with no end. Tick **Last month amount** when the final instalment differs, and enter that month's amount. Edit and Delete remain available after payroll has used a record. A closed payroll keeps what it deducted. A processed payroll that is not closed marks the employee **Reprocess Required**, and the corrected CP38 applies only when you reprocess. **History** shows each edit and delete with the values before and after, who made it and when. Only a payroll administrator of the employee's company can change their CP38.

## Exclude employees from payroll

Open [Payroll Exclusion](/payroll/exclusion), right after Payroll Settings, to list the employees a company keeps in Personnel but does not pay through payroll, such as directors on record only. **Add Employee** adds one or many employees at once. Choose one or more companies (only those where you may add exclusions are listed), then narrow the list with **+ Add filter** (business unit, department, position, job grade, employment type, division, branch, region, line, section, team, base, category or nationality; each offers only the choices that apply to the chosen companies) or search by name or Employee ID. Tick employees 25 a page, or use **Select all results** for every match (up to 2,000); the selection is kept when you search or change page, and someone the filters no longer match stays selected with a **No longer matches the filters** marker until you remove them. Taking a company away drops its employees and says how many. One **Effective From**, optional **Effective To** (blank means until removed) and reason apply to everyone selected. **Review** checks each employee: they must be in their company on the start date, and a new exclusion may not overlap or run straight on from one they already have (extend that one instead). It lists anyone who cannot be excluded and why, and counts how many have an active loan, a CP38 order, zakat, a fixed item or an approved claim, because those wait while they are excluded. **Exclude** saves all the ready employees together; if anything changed since your review, nothing is saved and the review is refreshed. Edit and Remove still work one row at a time.

A payroll run leaves out anyone excluded for the whole month: no payslip, no statutory contribution and no bank payment. An exclusion that starts or ends part-way through a month pays only the days outside it, with your usual proration. One that starts and ends inside the same month with paid days on both sides is refused; record unpaid leave instead. One-off transactions cannot be keyed for a month the employee is excluded from. Adding or changing an exclusion over a processed month that is not closed marks the run **Reprocess Required**; an employee now excluded for that month is labelled **Excluded from payroll for this month**, and reprocessing or **Remove from run** takes their payslip off the run. Closed months never change; the save names them instead. **Remove** keeps the record, with who removed it, under the **Removed** filter. Adding, editing and removing are separate payroll permissions.

## Corrections and special cases

[Back pay](/payroll/back-pay), [Statutory adjustment](/payroll/statutory-adjustment) and the multi-cycle worksheet serve different correction jobs. Review the period, existing runs and signed adjustments before committing. Final pay, leave encashment, taxable benefits and special incentives need their own configured treatment; do not put every exceptional payment into Bonus.

Statutory calculations depend on the effective country configuration, employee circumstances and component treatment. Read the calculation breakdown rather than applying a single rate to gross pay or copying figures from an old guide.

## Finish payment and reporting

Use [Payment submission](/payroll/payment-submission) and [Statutory forms](/payroll/statutory-forms). A downloaded file is not evidence that a bank or agency accepted a submission. Keep the external acknowledgement and use available receipt/status fields.

### Authorised signatory

Each statutory body's card on the company's Statutory page in [Organization](/admin/organization) names the authorised signatory whose name, identity number and position print on that body's forms. Type part of a name or Employee ID in **Authorised signatory**: the list shows up to ten active employees of the companies whose payroll you manage, this company's employees first, each with position, department, company and Employee Status. A person employed by another company carries an **Other company** tag. Choose a person from the list, then save the card.

If the saved signatory is no longer an active employee, the card shows **Review signatory** and the company's Statutory tab shows **Signatory inactive – review**. Nothing is changed for you. Choose a new signatory, or tick **Keep this signatory for now** to save the card while keeping them; the card cannot be saved without one or the other. Forms keep printing the saved signatory's name until you change it.

### PERKESO forms and their Detail Listings

Under Statutory forms, the SOCSO / EIS (PERKESO) shelf opens each form after you choose the company, year and month (and, for Borang 8A and the EIS (SIP) schedule, the payroll cycles). Every form preview has **Back** at the top left, which returns to that selection with your choices kept.

[Borang SIP 2](/payroll/sip-2/preview) (Borang Pendaftaran Pekerja) lists the employees who joined in the chosen month. [Borang SIP 2A](/payroll/sip-2a/preview) (Borang Pemberitahuan Pekerja) lists the employees in employment during that month. They are two separate forms. Their details come from People; a box the records cannot fill prints blank, and the preview names the employee and the missing detail. Fix the record in People, or complete the box by hand.

The employee table is not repeated under the form. Use **Detail Listing** on the preview: [Borang 8A](/payroll/borang-8a/listing), [EIS (SIP) schedule](/payroll/sip-contribution/listing), [Borang SIP 2](/payroll/sip-2/listing) and [Borang SIP 2A](/payroll/sip-2a/listing). Each listing pages through every employee on the form, searches by name, identity number or Employee ID across the whole form, and shows the form's totals. Type Borang 8A's S or T statuses on its Detail Listing and select **Apply statuses**; they appear on the form and in every download. **Back to the form** returns to the preview with the same selection.

### Generate an OCBC payment file

With the required payroll access, open Payment submission and choose the OCBC Salary, KWSP, SOCSO, LHDN or Zakat card. These bank-upload files are separate from government-portal forms.

1. Choose the company, year, contribution/payroll month, bank account, payment date and reference. Salary also requires one ready payroll run; statutory files use the ready saved runs for the selected month. If no eligible account or run appears, resolve its setup or payroll readiness before continuing.
2. Where File mode is offered, check whether you need a test or live file.
3. Select **Preview** and review the company, period, payment date, record count and total. Correct missing or invalid information and preview again. Changing a selection invalidates the previous preview.
4. Select **Download** to generate the file. Generation records the artifact; it does not send it to OCBC or mark payroll paid or statutory contributions filed. If payroll changes after preview, obtain a fresh preview before generating.

The initial LHDN and Zakat layouts leave the reserved Hash Total field blank. Bank acceptance of these layouts remains unverified; arrange a bank test before operational use. The LHDN Wife Code is taken from a Tax Number ending in 0 or 1 without changing the stored Tax Number. Resolve validation errors in the underlying employee details rather than editing generated bytes.

### Generate an Alliance Bank payment file

First set up the account: on the company's **Bank Account** tab, open the Alliance Bank account and complete **Alliance Bank file settings**. Choose the salary payment file type (Payroll / Bulk Payment, or Bulk Single Payment) and, for each category, **Text**, **Excel** or **Not produced**: Salary, KWSP / EPF, SOCSO / PERKESO (with SKBBK, November 2026 layout), SOCSO EIS / SIP, LHDN / PCB and Zakat. Each category is set separately; changing one never changes another. Excel files follow the bank's own templates. The KWSP file uses the contact name and phone on this tab as the officer in charge. Optionally enter a salary payment description of up to 20 characters; if you leave it blank, the file uses SALARY and the paid month, for example SALARY JAN 2027. Tick the ID check only if your BizSmart arrangement asks the bank to check each employee's IC or passport number.

Then open Payment submission and choose the Alliance card, and follow the same steps as for an OCBC file. The statutory payment type list includes SOCSO EIS / SIP, which only an Alliance account produces. Salary records to an Alliance account are intrabank payments; records to other banks go by IBG and are limited to RM500,000 each. Before any file is made, every employee is checked for what that file needs, and each problem is listed with the Employee ID: for example the EPF member number or IC number for KWSP, a Malaysian IC number for SOCSO and EIS (the bank's layouts have no passport field), the tax number for LHDN, and the home address (permanent address) and mobile phone number for Zakat. Correct the employee details and preview again. A refused attempt is recorded without a file.

The Zakat file pays Lembaga Zakat Selangor only. Employees whose zakat state is another state, or is not recorded, are listed by name in the preview as not in this file; pay their zakat through that state's own channel. The LHDN Excel file holds at most 1,905 employees, as the template does; use the Text file for a larger month. Do a test upload of each file in Alliance BizSmart before live use.

## Maintain imported payroll history

Open [Imported history records](/payroll/history-import/records) from Payroll history import. Filter by the original company and month, then open a record to review its retained item breakdown and audit history. Current Payroll administration and the appropriate original-company history import or revert permission are still required after an employee transfers. Missing historical breakdowns remain unavailable; today’s employee data is not a substitute.

For uploads, **Replace** replaces the reviewed aggregate; **Update listed** updates the listed totals and preserves unlisted items. Repeated aliases for the same line form one aggregate; they are not added again on confirmation. For item edits, item removal or batch removal, enter a reason, review the exact revision and impact preview, then confirm the offered background job. A changed revision requires a fresh preview, and later corrections remain protected. History maintenance does not automatically reprocess payroll, release payslips or make a payment. Use [Payroll setup](/payroll/setup) for the existing company readiness checks; a ready setup does not approve a history change.
