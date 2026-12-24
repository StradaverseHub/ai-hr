Use [Organization](/admin/organization) and [Personnel](/admin/personnel) to maintain the workforce. Select the correct company before making a change.

## Add people and organization data

1. Create the company structure and reference lists before importing people. Review employer statutory identity under the company's statutory page.
2. Configure [Hiring defaults](/admin/settings/hiring-defaults) and [Employee numbering](/admin/settings/employee-id) if needed. Both are cards on [People > Configuration > Settings](/admin/settings/people).
3. Create the employee or open [Personnel import](/admin/personnel/import). Use the current template, preview the mapping and errors, and commit only after reviewing the selected company and records.
4. Open the employee's profile and review personal details, employment, assignment, compensation, bank details and statutory information. Complete the hire workflow; an unfinished hire draft is not an active employment.

For **Bank & Statutory**, upload the current CSV or Excel template and follow its background progress. This section accepts up to 250,000 rows and 128 MiB; other import sections retain their own limits. You can refresh and return to the same import while it validates. The same file cannot start another active import in the tenant. Review the validation results and affected employees before confirming any saves. Processing may retain rows already saved if later rows fail; review Import History and resolve the reported rows before retrying. A stopped or unavailable worker requires administrator attention, rather than repeated uploads.
5. Record reporting lines so the intended supervisor can see their team and receive the workflows that use that relationship.

## Fill in new employees from a template

A Hiring Default Template holds the details that are the same for a group of hires, such as employment type, department, working hours, pay items and statutory choices. HR picks it when creating an employee, and the draft opens already filled in.

1. Open [Hiring defaults](/admin/settings/hiring-defaults) and set **Hiring Default Templates** to On. Only an administrator for all companies can change the switch. It is Off to begin with.
2. Choose [Create Default Template](/admin/settings/hiring-defaults/templates/new). Give it a name, and choose whether it is for one company or for all companies. This cannot be changed after the template is saved. Only an administrator for all companies can create or change a template for all companies.
3. Fill in only what should be the same for these hires. A field you leave empty is not filled in on the employee. Grey fields belong to one person, such as the IC number, date of birth, bank account number, tax number, phone and family, so a template cannot hold them. A template for all companies also leaves out what belongs to one company: business group, department, position, job grade, direct superior, cost centre, payroll policy and pay items.
4. Save. HR now sees **Hiring Default Template** under Company when creating an employee, on the page and in the pop-up. It is optional; with "No template" nothing changes from before.

What HR types always wins over the template. The draft names the template that filled it in, and every field can still be changed or cleared. If something in the template is no longer available, such as an archived department, the draft is still created. That field stays empty and is listed at the top of the draft. The list on Hiring defaults shows such a template as **Needs attention**.

After the draft is created, nothing links it back. Editing or deleting a template never changes an employee or a draft, and saving a draft never changes the template. **Deactivate** hides a template from HR and can be undone. **Delete** removes it for good; employees created with it keep all their information. When the switch is Off, employees are created as before and the saved templates are kept. Imports do not use templates.

A template can hold a salary. Everyone who can manage the templates of that company can see it, and every company's HR administrators can see a template for all companies, so leave the salary out of those.

## Export an organisation report

On [Organization](/admin/organization), apply the search, Status and Statutory filters you want with **Apply filter**, then select **Export report**. The window states the filters it will use and how many companies match across all pages. Changing a filter afterwards needs **Apply filter** again before exporting.

1. Tick the fields to include. They are grouped like a company's Edit page: General, Bank Account and Statutory. Each group has its own **Select all** and **Deselect all** and a count; **Select all fields** and **Deselect all fields** change every group at once. Company code and Legal name are always the first two columns. At least one other field must be ticked.
2. Select **Preview** to see the first 100 rows exactly as the file will hold them, with the total number of rows. While the preview is open it follows every field you tick or untick.
3. Select **Download Excel (.xls)**. The file is an Excel 97-2003 workbook with one sheet and every matching company, not only the current page. Account, registration and employer numbers are kept as text, so leading zeros are not lost, and empty fields stay empty.

A company with several bank accounts appears on one row per account, primary account first, with its General and Statutory columns repeated on each row. A company with no bank account keeps one row with empty bank columns. Each ticked Statutory field becomes one column per statutory body where it applies, for example "EPF (KWSP) - Employer account / reference no."; Filing number exists only for EPF, SOCSO and Income Tax, and HRDF Contribution Rate only for HRD Corp. As on the Edit page, bank and statutory columns are filled only for Malaysian companies. Default payroll cycle is offered only when Payroll is switched on. When Status is left on all statuses, archived companies are included.

An Excel 97-2003 sheet holds at most 65,535 data rows. If the companies and bank accounts that match are more than that, the window says so and the download is refused; narrow the filters and export again. If no company matches, Preview and Download stay unavailable.

Only HR administrators who can open company Edit pages see **Export report**, and the report contains only the companies they may manage. Each download is recorded in the audit trail with who downloaded it, when, which fields and how many companies; the values are not recorded. The file contains bank account and statutory employer numbers, so store and share it with care.

## Changes over time

Use the relevant dated change action for salary and assignment changes. Check the effective date rather than replacing a historical value to make the current screen look right. Payroll resolves compensation for the selected period; a future salary change must not be treated as today's salary. Grade and compensation do not necessarily share the same effective-dating model.

Use the movement or termination workflow for employment changes. A resignation request, an offboarding checklist, an employment end date and account access are separate records; completing one is not proof that the others are complete.

### Employment History

Open the employee's profile, then **Movement**, to review Employment History. The employee's first movement is **First Hired**; its detail shows one **Initial details** column with the starting record. A returning employee's new period starts with **Rehired** instead.

To record a movement in which nothing about the job changes, such as a yearly review, choose **New Movement**, select the movement type and Effective Date, and leave every After value as it is. A box appears above Save: tick **No employment details change. Save this movement as a record only.** Save stays unavailable until you tick it. The movement is listed with a **Record only** badge and changes no department, position, salary, payroll, leave or payment details. Required fields, permissions and Effective Date rules still apply, and you can edit or roll back the movement like any other. Entity Transfer and Contract Renewal always need a change. In the Movement import, a row that matches the employee's current details is shown in Check file as **No change - will be recorded only**; untick that employee before confirming if it was a mistake.

Opening an **Information corrected** line, or a Group Join Date Correction, shows the **Corrected values** first, with the Effective Date, the reason and who recorded it. Choose **Show values before this correction** to see what was there before. The earlier values remain in the audit history.

When a resigned employee returns, record **Rehired** from their previous employment's Movement tab (**New Movement**). It starts a new employment period for the same person; the previous period, its payslips and its history are not changed. Choose **Keep existing Employee ID** (the default, shown read-only) or **Use new Employee ID**. A new ID follows the company's Employee ID numbering: where that numbering does not allow manual entry, the next running number is shown and cannot be edited. An Employee ID belongs to one person. Only the same person returning can keep it, and a new ID already used by another employee or reserved by an unfinished draft is refused. Keep is not offered when the previous period has no Employee ID. With a kept ID, Personnel shows both periods under the same ID. Imports that carry a date (leave, leave brought forward, clocking, payroll history, movements and information corrections) apply each row to the period that covers that date, and undated rows apply to the newest period. A row that could belong to either period is refused, not guessed; review the preview before confirming. Roll Back of a Rehired movement removes only the new period, and the previous period keeps its Employee ID.

### Movement import

Open [Personnel import](/admin/personnel/import) and choose **Movement**. Under **Template**, choose:

- **Movements (one row per movement)** (the default) to record new and historical movements. Its columns are Employee ID, Employee Name, Effective Date, Movement Type and one column for each field; a blank cell means no change. The company is taken from the Employee ID; fill Company only on an Entity Transfer. An Employee ID that matches no employee, or more than one, in the companies you may import for is refused when you check the file. Remarks says why the movement happened.
- **Correct existing movements** to update or roll back movements that are already recorded. It keeps the full layout with Company ID, Before, Action, Movement ID and Reason. Copy the Movement ID from the employee's Employment History download.

Files made from either template, and files made from the earlier templates (including those with the headings Event Type and Movement Event ID), are all accepted.

Where you can import for several companies, open **Companies on the Reference sheet** and tick the companies whose allowed values you need. The Reference sheet lists only those companies. A file can still name employees of any company you may import for. Direct Superior is not listed person by person: enter the superior's Employee ID, and Check file confirms the superior exists and may be chosen. A list that is too long to be useful in a spreadsheet is replaced by a short note saying where the codes are maintained; Check file still accepts every allowed value.

After **Check file**, each movement shows its **Payroll effect**: the Basic Salary or Payment Method it sets and the date it applies from, **None**, or **History only - not used by payroll** for a Record history row. After the import, **Open Payroll** opens the Payroll tab of each employee whose salary or payment method changed.

### Movement import: remove all existing movements

Tick **Remove all existing movements before import** (unticked by default) when a file should become the employees' whole movement history. Unticked, the import adds the file's movements to the existing history, as before. Ticked, for each employee in the file the import:

- withdraws the employee's Information Corrected records and rolls back every existing movement after Hired, newest first;
- sets the hire from the file's **Hired** row, if there is one, through the same Correct hire details the employee's Movement tab uses. The Effective Date is the Group Join Date, and each System Field is a hire detail (company, Join Date, department, position, direct superior, grade, employment type, Basic Salary, Payment Method and so on). Use one Effective Date for an employee's Hired rows. Without a Hired row the hire is kept;
- then imports the file's other rows in Effective Date order.

Nothing is erased. The rolled-back movements stay in the record and in the audit trail. On the Movement tab they are folded into one line, for example "14 movements replaced by movement import on 16-Dec-2026", and **Show** lists them. The corrected Hired row is tagged **Corrected by import**. Profiles, personal, bank and statutory details, payroll transactions and payslips are not touched, and closed payslips stay as issued.

**Check file** shows, for each employee, the movements to remove, the corrections to withdraw, what Hired becomes (or **Hired kept: no Hired row in file**) and the new movements. An employee with a Rehired movement or a Contract Personnel posting, or with a movement that cannot be rolled back, is excluded with the reason and is not changed. Update and Delete rows cannot be used with this option. Hired rows are accepted only with this option ticked; to change only the hire, use **Correct hire details** on the employee's Movement tab.

To save, type **REPLACE** in the confirmation window, and confirm closed payroll when the window lists closed months. If payroll closes for one of an employee's months after the check, that employee is not saved until closed payroll is confirmed. Each employee is done completely or not at all. Reverting the import from Import History rolls back only the movements the import created: it does not bring back the removed movements or the original hire details. If the result says the check did not include the removal, the file was checked without it: check the file again before saving.

## Malaysian tax and payroll details

Review tax circumstances, dependants and the employee's employment-specific statutory selections. Use the structured TP1, TP3 and zakat screens where appropriate. Prior-employer TP3 figures and imported payroll history are different inputs; do not enter the same earnings in both without reviewing the migration treatment. Use payroll's calculation detail to verify the resulting treatment.

Under the employee's bank and statutory details, **Manual (by percentage)** requires both Employee Rate % and Employer Rate %, each from 1 to 100 with up to two decimal places. Payroll uses these chosen rates directly; select them only after confirming the appropriate election. **Auto (statutory)** and the other EPF categories retain their own calculation rules.

An existing two-rate percentage top-up remains **Top-up (existing percentage election)** with its statutory minimum treatment. Converting it to Manual (by percentage) requires explicit confirmation on the form. Review both rates and the explanation before saving; changing the label alone must not be treated as preserving the old calculation.

## Configure personal-information changes

Administrators open [My Profile field permissions](/admin/settings/profile-requests) to review visibility, edit access, whether each editable field requires approval, and whether evidence is required. Requiring approval does not grant someone access to a hidden or restricted field. Review and save the intended settings.

Open [HR Approval Rules](/admin/settings/profile-requests/rules) to configure which eligible HR approvers receive matching requests. Any one assigned approver may decide, subject to their current authority; an employee cannot approve their own request. Saving new rules does not silently change the approvers already assigned to a pending request.

When reviewing a request, inspect the proposed values and its supporting files before deciding. Coupled fields, such as banking details, can remain together for approval even when one field normally permits a direct change. Keep the employee's saved-versus-waiting outcome in view when investigating an apparent missing update.

## Give the employee access

Group administrators open [Users](/admin/users). Eligible employees without an existing login appear under **Pending activation**. An invitation or manual account setup creates the login binding; creating the employee alone does not create credentials. Multiple employments for one person do not require multiple logins. Rehiring does not automatically restore an archived account.

## Troubleshooting

- Missing employee: check company scope, employment status and whether the hire is still a draft.
- Missing approver: review the reporting relationship and the workflow's own approval configuration.
- Duplicate person: investigate using [Duplicate records](/admin/personnel/duplicates) before creating another login.
- Blocked deletion: use the supported archive or correction action; referenced history is retained.


## Review dated Group structure and re-tagging

Open [Organization](/admin/organization#organisation-tagging) and **Group structure and organisation tags**. An authorised HR doer selects explicit Company, independent Business Unit and parent Company identities and an effective date, then prepares a frozen preview. An empty parent is a valid standalone root. The first reviewed mapping activates the feature; deployment does not choose mappings or change employees. Before that publication, legacy stored Business Units remain in use.

The [organisation review page](/admin/organization/organisation-tagging) requires the exact run link issued by the native preview. Share that link with a different authorised HR or eligible Group Rewards checker. Opening a general page address or receiving a link does not grant access. The native owner checks both login and Person independence, current account availability, and the complete affected scope. Check the Company identities, effective date, frozen before/after tags and all report outcomes before approving or rejecting with a reason.

Approval does not execute the run. The original authorised HR doer separately continues the approved staging checkpoints. Publication and native assignment projection commit together only after every frozen row reconciles. A changed source or revoked authority requires a fresh preview; retrying a published run does not apply it twice. Future and backdated changes retain their dated boundaries. Already-entered future assignments are shown with their proven projection date.

**Re-tag all employment records** prepares a run-date report including active, inactive, blacklisted, future and voided records. Inactive classifications do not invent an active assignment interval. Review changed, unchanged, skipped and failed outcomes, and download the complete report from the authorised run. Missing mappings remain explicitly pending; resolve them before affected Rewards or payroll grouping can proceed.

AI guidance explains this process only. It does not inspect private runs, infer Company-to-Business-Unit mappings, decide an approval, continue a run, publish, export employee records or perform a re-tag. Keep those decisions and actions on the native screens. No re-tag is executed by installing or releasing the software.
