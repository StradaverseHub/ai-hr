This guide covers leave setup and its attendance/payroll dependencies. Work within the selected company and review the effective policy dates before generating balances.

## Configure leave

1. Open [Leave Settings](/admin/leave-config/settings), then [Leave entitlements](/admin/leave-config/types). Review leave types, eligibility and entitlement tables. The left panel groups leave types into four categories: Statutory, Operational, Special / Event-Based and Extended. Each category heading shows how many active types it holds and can be folded. To add a leave type, use "+ Add New Leave" under the category it belongs to; on a phone, Add first asks for the category. The category is set when the type is created and only organises this panel. It does not change entitlements, eligibility, approvals, applications or payroll, and it cannot be changed afterwards on screen. Ask support if a type is in the wrong category. Archived types are listed in the folded Archived group at the bottom; open it to select one and use Unarchive.
2. Use [Shared Leave Groups](/admin/leave-config/shared-groups), also under Leave Settings, when several leave types draw on one pooled allowance — for example a yearly limit shared by compassionate and marriage leave. A group combines leave types, not employees, and a leave type belongs to at most one group. Create, edit and delete groups on that page.
3. Use [Leave Reasons](/admin/leave-config/reasons), also under Leave Settings, to keep one list of reasons employees choose from when they apply for leave. Add a reason, rename it or deactivate it; a reason is never deleted. Deactivating takes it off new applications, and an application keeps the reason wording it was submitted with. Until the first reason is added, employees type their reason as before.
4. Review [Company rules](/admin/leave-config/company-rules) and [Approval workflow](/admin/leave-config/approval-chains). Check who approves, which cases route to HR, and the applicable rules for each company. Use [New template](/admin/leave-config/approval-chains/new) to set up an approval workflow template: its approval levels and who is copied (CC) on each decision.
5. Maintain [Holidays](/admin/holidays) and the employee's work schedule. Non-working days and holidays affect deductions; a date range is not necessarily the number of days deducted.
6. Use [Generate entitlements](/admin/leave-config/generate) and [Earned accrual](/admin/leave-config/earned-accrual) for the relevant cycle. Review previews and results before repeating an operation.
7. Use the two import cards at the end of Leave Settings: Import Leave History loads leave already taken, and Import Carry Forward loads the brought-forward days a leave year opens with. Each card has its own template and import log, and refuses the other card's file. Imported usage and opening entitlement represent different facts.
8. Review [Employee balances](/leave/employee-balances) and [Balance health](/admin/leave-config/balance-health). Investigate unexpected figures through their ledger entries.

## Leave cycle and earning method

Each leave type on [Leave entitlements](/admin/leave-config/types) states its own Leave Cycle: Calendar Year, Anniversary Year, Anniversary to Calendar or Event / Lifetime Quota. Where a group's companies use different cycles, an older type may show "Choose a leave cycle"; until you choose, it keeps following each company's cycle.

The Earning Method is Monthly Accrual, Daily Accrual or Yearly Accrual. Monthly and Yearly Accrual have a Credit on choice: the 1st day or the last day of the month or of the leave year. Yearly Accrual on the 1st day gives the year's leave up front. On the last day it credits the year once the leave year is completed, with a joiner's share for their first year. Monthly Accrual, Daily Accrual and Yearly Accrual on the last day apply only to Annual Leave, and their days are added when [Earned accrual](/admin/leave-config/earned-accrual) runs on or after the credit day.

## Requests, corrections and replacement credit

Employees apply from [My Leave](/leave). Review the deduction preview, duration and any unpaid portion before submission. Half-day or hourly choices depend on the selected type and rules. Approval, rejection, withdrawal and cancellation are separate states. Cancelling an approved request may require approval and can cover selected dates; use the action offered by that record.

Use [Adjustments](/admin/leave-config/adjustments) for an authorized balance correction with a reason. Do not invent a leave request to correct an opening balance. [Replacement credit](/admin/leave-config/leave-credit) and employees' replacement-leave requests follow their own eligibility and approval rules; working extra hours is not automatically a credited balance.

[Replacement Credit Configuration](/admin/leave-config/leave-credit/rules) decides how long a credit lasts. Under Credit Expiry, choose a number of days, a number of months, or a fixed calendar date such as 31 December. Days and months are counted from the Expiry Date Basis. A fixed date is the next such date on or after that basis, so a credit granted just before it may last only a day, and one whose basis date is the date itself expires that same day. For 29 February, a year without that date uses 28 February. With Overtime Date or Submitted Date, an approval that comes after the date gives no credit, because the credit would already have expired. The expiry date is set when a credit is granted. A later change of these settings applies to new credits only. To see why a credit expires on its date, open Details beside it on [Replacement credit](/admin/leave-config/leave-credit).

## Attendance and payroll

Check schedules and attendance records when leave deductions look surprising. Approved unpaid leave can affect payroll, but a processed run is not evidence that a later leave change has been incorporated. Review and use the payroll correction/reprocess workflow for the affected run.

## Troubleshooting

A zero or masked balance can reflect eligibility, a shared pool, cycle setup or visibility. Inspect the explanatory text and ledger before regenerating or importing again. Check the selected employment when someone has more than one. Use the team tracker for availability and the employee inquiry for an authorized balance investigation.
