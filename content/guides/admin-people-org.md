Use [Organization](/admin/organization) and [Personnel](/admin/personnel) to maintain the workforce. Select the correct company before making a change.

## Add people and organization data

1. Create the company structure and reference lists before importing people. Review employer statutory identity under the company's statutory page.
2. Configure [Hiring defaults](/admin/settings/hiring-defaults) and [Employee numbering](/admin/settings/employee-id) if needed. Both are cards on [People > Configuration > Settings](/admin/settings/people).
3. Create the employee or open [Personnel import](/admin/personnel/import). Use the current template, preview the mapping and errors, and commit only after reviewing the selected company and records.
4. Open the employee's profile and review personal details, employment, assignment, compensation, bank details and statutory information. Complete the hire workflow; an unfinished hire draft is not an active employment.

For **Bank & Statutory**, upload the current CSV or Excel template and follow its background progress. This section accepts up to 250,000 rows and 128 MiB; other import sections retain their own limits. You can refresh and return to the same import while it validates. The same file cannot start another active import in the tenant. Review the validation results and affected employees before confirming any saves. Processing may retain rows already saved if later rows fail; review Import History and resolve the reported rows before retrying. A stopped or unavailable worker requires administrator attention, rather than repeated uploads.
5. Record reporting lines so the intended supervisor can see their team and receive the workflows that use that relationship.

## Changes over time

Use the relevant dated change action for salary and assignment changes. Check the effective date rather than replacing a historical value to make the current screen look right. Payroll resolves compensation for the selected period; a future salary change must not be treated as today's salary. Grade and compensation do not necessarily share the same effective-dating model.

Use the movement or termination workflow for employment changes. A resignation request, an offboarding checklist, an employment end date and account access are separate records; completing one is not proof that the others are complete.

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


## Set a company's Business Unit

A company's Business Unit is set on [Organization](/admin/organization). Its employees follow their company: from the effective date they carry the company's Business Unit, and their earlier records keep the old one. Business Units themselves are listed under System Labels › Business Units; only ones available to the company can be chosen.

The company list shows each company's Business Unit, **Not set**, **Waiting for check**, or **Moves to [Business Unit] on [date]** for a change dated in the future. Use the **Business Unit** filter, or **Unmapped only** to list companies with no Business Unit yet.

1. To change one company, choose **Change Business Unit** on its row or on its Edit page. Pick the Business Unit, an effective date and a reason. Before you send it, the dialog shows how many employees will be re-tagged and from which date. A backdated date re-tags employees from that past date; closed payslips are not changed.
2. To change several companies, tick them and choose **Bulk assign**. Pick one Business Unit and an effective date, check the preview, then send it for checking. Where a company's Display group names a Business Unit, Bulk assign suggests it for that unmapped company; you still confirm it.
3. To change many companies from a file, choose **Import from Excel**. Download the template (company code, Business Unit code, effective date), fill it in and upload it, up to 500 rows. The preview marks each row **Will change**, **No change** or the problem, such as an unknown company or a Business Unit that isn't available to that company. Then send the changes for checking.

If Business Units have never been switched on for your group, the first change must cover every active company. Use **Unmapped only** with **Import from Excel** to do that in one step. Until it is confirmed, employees keep the Business Unit already on their own records. After that, companies can be changed one at a time.

### Check a Business Unit change

An HR Admin makes the change; it waits until a different person checks it. The checker is a second HR Admin with authority over the companies, or a Group Rewards user for the whole group, and must be a different person, not only a different login. Checkers get a notification, and the Organization page shows **Business Unit changes waiting for your check** at the top. Open the change, review each company's old and new Business Unit and the effective date, then **Confirm** it or **Send back** with a reason. The person who made a change can withdraw it while it is waiting. Only one change per company can wait at a time.

A waiting change goes out of date only if that company's Business Unit was changed by someone else in the meantime, or if the chosen Business Unit was archived. Ordinary HR edits elsewhere do not affect it. Make a new change if it goes out of date.

### Employee tagging

After a change is confirmed, the company's employees are re-tagged in the background in small steps, so nobody waits and other work isn't slowed down. The company row shows progress, for example **Tagging employees: 340 of 1,200**, until it finishes. Running it again never tags anyone twice. If a Group Rewards user confirmed the change, an HR Admin starts the tagging from the company row (**Start tagging**). Reports that read the company's Business Unit, such as Rewards › Organisation & route and Review Plans, follow the change from its effective date as soon as it is confirmed.

Every change is recorded with the company, old and new Business Unit, effective date, reason, who made it and who confirmed it; sent-back, withdrawn and out-of-date changes are recorded too. Find them in the Audit Trail and in the company's history on its View page.

Parent companies are no longer shown or edited. Links recorded earlier are kept and still decide which companies an HR Admin limited to a parent company can reach. Only group-wide HR Admins can add a new company.

AI guidance explains this process only. It does not choose Business Units, read a waiting change, confirm or send it back, withdraw it, or start employee tagging. Keep those decisions on the Organization page. Installing or releasing the software never re-tags employees.
