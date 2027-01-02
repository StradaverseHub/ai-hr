This guide covers leave setup and its attendance/payroll dependencies. Work within the selected company and review the effective policy dates before generating balances.

## Configure leave

1. Open [Leave Settings](/admin/leave-config/settings), then [Leave Configuration](/admin/leave-config/types). It lists every leave type with its status. Search by name or code, or show only the active or the inactive ones. Click a leave type to open its steps: Basic Information, Leave Policy, Application Rules and Entitlement Table. A leave type whose Entitlement Type is No Balance has three: Basic Information, Leave Policy and Application Rules. You can open any step at any time: the open one is blue, a completed one is green with a tick, and one that is not completed yet is grey. Click a step to move to it. Moving between the steps keeps what you typed. At the top of every step, "← Back to Leave Settings" opens Leave Settings, and Save saves the changes of all steps together; pressing Enter in a field does the same. The steps with changes that are not saved yet are named beside Save, and each has a dot. If something cannot be saved, nothing is saved: the step with the problem opens and shows what to correct. "Discard Changes" puts back what was saved. If another administrator changed the same section while you were working, Save says so and does not write over it. "Leave Configuration" above the name goes back to the list. If something is not saved yet, the page asks before you leave the leave type: Stay, Leave without saving or Save. To add a leave type, use "+ Add Leave" at the top right: enter the code and the name, and choose how leave days are counted. It opens on the same steps.
2. Use [Shared Leave Groups](/admin/leave-config/shared-groups), also under Leave Settings, when several leave types draw on one pooled allowance — for example a yearly limit shared by compassionate and marriage leave. A group combines leave types, not employees, and a leave type belongs to at most one group. The page lists the groups; open a row to see its leave types. Use [Create group](/admin/leave-config/shared-groups/new) or Edit for the full page: a name, the shared allowance in days for each employee, an optional maximum for one application, at least two leave types, and where employees see the group. The allowance counts from 1 January to 31 December, and the maximum counts calendar days, weekends included. Changing a group never recalculates approved leave; pending applications are checked against the new limits when they are approved. A group cannot be deleted while pending or approved leave of this year or later counts towards it. Deleting a group never deletes its leave types.
3. Use [Leave Reasons](/admin/leave-config/reasons), also under Leave Settings, to keep one list of reasons employees choose from when they apply for leave. Add a reason, rename it or deactivate it; a reason is never deleted. Deactivating takes it off new applications, and an application keeps the reason wording it was submitted with. Until the first reason is added, employees type their reason as before. Which reasons a leave type offers, and whether one is required, is set on the leave type: see "The Reason field" below. The last active reason ticked for a leave type cannot be deactivated; the message names the leave types.
4. Review [Approval workflow](/admin/leave-config/approval-chains). It lists the approval workflows in priority order; the first active one, from the top, that fits an employee decides who approves. Use [Add Workflow](/admin/leave-config/approval-chains/new) to set one up: its code and name, who it applies to, its approval levels and who is copied (CC) on each decision. See "The order of approval workflows" below. To make one leave type follow one workflow, open the leave type in [Leave Configuration](/admin/leave-config/types) and choose it in Approval Workflow, under Approval on Basic Information. See "Approval workflow of a leave type" below.
5. Maintain [Holidays](/admin/holidays) and the employee's work schedule. Non-working days and holidays affect deductions; a date range is not necessarily the number of days deducted.
6. Use [Generate entitlements](/admin/leave-config/generate) and [Earned accrual](/admin/leave-config/earned-accrual) for the relevant cycle. Generate Entitlement can be run again at any time: an employee who already has the entitlement is skipped, and one who needs a review is left out without stopping the others.
7. Use the two import cards at the end of Leave Settings: Import Leave History loads leave already taken, and Import Carry Forward loads the brought-forward days a leave year opens with. Each card has its own template and import log, and refuses the other card's file. Imported usage and opening entitlement represent different facts.
8. Review the balances in [Leave Management](/admin/leave-config/leave-management), one employee at a time or with Export Balances for everyone, and [Balance health](/admin/leave-config/balance-health). Investigate unexpected figures through their ledger entries.

## Active, inactive, duplicate and delete

These controls are on every row of [Leave Configuration](/admin/leave-config/types).

- **Status.** An inactive leave type is not offered: employees cannot see it or apply for it, and HR cannot apply for them. Applications already waiting can still be approved, rejected, changed or cancelled, and past leave, balances, reports and payslips stay. Switch it back to Active at any time; it is checked first, and if something must be fixed first it stays inactive and the message says what. A leave type can be made active even when no employee is in an entitlement table, so check its Entitlement Table step first. The leave type that receives Replacement Credit cannot be made inactive while a company has Replacement Credit switched on.
- **Duplicate.** Creates a new, inactive leave type with the same settings, approval workflow and entitlement tables, under its own name and code. Employees, balances and history are not copied.
- **Delete.** Only for a leave type nobody uses and that has no records in any company. It is removed with its settings and cannot be brought back. Otherwise the reason is shown. If employees can get the leave now but have no records yet, make it inactive first, then delete it. If it has records, make it inactive instead.

## Entitlement Type

Entitlement Type, on Basic Information, says whether employees are given days.

- **Balance-Based.** Employees are given days, and each application uses them. Leave Policy and Entitlement Table say how many and how.
- **No Balance.** No days are given, and no balance is checked. Entitlement Table is not a step of such a leave type. Leave Policy has Unpaid Leave only: tick Allow Unpaid Leave and every day is unpaid, and you choose its pay item there. Leave it unticked and every day is paid. Its application rules, such as advance notice, supporting document, maximum consecutive days and the yearly limit, still apply, and so does its approval.

The steps change once you save. Annual, Medical, Hospitalization, Maternity, Paternity, Emergency and Replacement Leave are always Balance-Based, and so is a leave type another leave type takes its days from. If employees still have a balance when you choose No Balance, the page tells you how many and asks you to confirm. Their days stay on record, but are not used while the leave type is No Balance. If payroll for the dates is being processed or is closed, the change is refused and nothing is saved.

If Leave Policy or Entitlement Table has changes you have not saved and that a No Balance leave type does not use, the page names them first: they will not be saved. Choose Balance-Based again before you save, and they are there again.

When you choose Balance-Based again, the settings and tables from before are used again. Allow Unpaid Leave stays as you set it when you change the Entitlement Type, and before you save, the page says whether the leave will be paid or unpaid.

Who may take a leave type is no longer set on Basic Information. Conditions set there before, such as gender or minimum service, still decide who may take it. Read them at the top of the Entitlement Table step, or on Basic Information for a No Balance leave type. They can no longer be changed on screen. To choose who receives days, use the entitlement tables' own employee selection.

## The order of approval workflows

[Approval workflow](/admin/leave-config/approval-chains) reads its list from the top. A workflow fits an employee when it covers their company and the employee matches any one of its groups. Inside a group every chosen field has to match, and any value chosen in a field is enough. A workflow without a chosen field covers everyone in its companies.

- **Changing the order.** Drag the six dots of a row up or down. With the keyboard, move to the dots, press Space, use the up and down arrow keys, and press Space again; Escape puts the row back. Nothing changes until you choose Save Order. If somebody else changed the list meanwhile, the save is refused; reload the list and change the order again.
- **Not reached.** A workflow that says this can never be used, because one above it already covers everyone. Drag it above that one.
- **Nobody fits.** Leave of an employee whom no workflow covers goes to the Direct Superior, then HR.
- **Searching.** Type part of a workflow's name or code, or at least three characters of an Employee ID to see which workflow decides that employee's leave. The order cannot be changed while the list is searched.
- **Who it applies to.** Choose the companies first: several, or All companies. The filters below stay grey until then, and their lists show only what the chosen companies use. The line at the end of each group says whom it matches. Use + Add OR group for other employees who should follow the same workflow. If you take a company away and a chosen value belongs to none of the others, it is marked and has to be removed before saving.
- **Archive and Restore.** An archived workflow is not used for new applications and keeps its history. The question before it says how many employees no other workflow covers. A restored workflow goes to the bottom of the list. Only a workflow that no application has used can be deleted.
- **Who can change what.** An administrator of some companies can change and move only workflows that are for those companies alone. All companies can be chosen only by an administrator of every company.

Applications already submitted keep their approvers after any of these changes. If the page shows Assign Template instead of a list with priorities, your workflows have not been moved to the ordered list yet, and the assignments and the organisation default on that page still decide.

## Approval workflow of a leave type

Basic Information has one Approval Workflow field under Approval. Select it, search by name and choose a workflow. Its steps are shown under the field. Save applies it to new applications for this leave type in every company. Applications already submitted keep their approvers. One that is edited while it waits is sent to the approvers that apply on that day.

- **Before it is saved.** If the choice changes who approves, you see the companies it changes, with who approves now and after, and confirm first.
- **Which one decides.** For the employees it covers, the workflow chosen here decides before the order of the list does. An employee it does not cover follows the list.
- **Not chosen.** Applications follow the order in Settings > Approval Workflow. Use the X in the field to go back to this.
- **Who can change it.** Only an administrator who looks after every company. Other administrators can read it.
- **Adding or changing a workflow.** This is done in [Approval workflow](/admin/leave-config/approval-chains), not on the leave type. A workflow that a leave type has chosen cannot be archived or deleted until another one is chosen for that leave type; the message names the leave types.
- **Assignments marked "Not used".** The leave type of that assignment has its own workflow. The assignment applies again if the choice is cleared.
- **Emergency Leave.** Its applications are recorded as sick, annual or unpaid leave, and follow the approval of those leave types.

Per-date approval is below the field and works as before.

## Several approvers in one approval level

In [Approval workflow](/admin/leave-config/approval-chains), each level has an Approval Mode, its approver sources and, below them, two boxes: one that lets HR approve instead of a superior, and Sequential Approval.

An approver source is a Direct Superior, from the first to the fifth level, or Selected Employees.

- **HR can approve instead of this superior.** For a level with one Direct Superior source and Any One Approver. It is not ticked at first. Ticked, the superior or HR can approve, and the request goes to HR when the employee has no superior at that level. Not ticked, a level without a superior is skipped. If every level is skipped, the request waits until the Direct Superior or HR decides it.
- **Older source.** A workflow saved earlier can hold HR, HR Manager, Payroll, Department Head, Business Unit Head or Custom Role. It keeps working and can be saved with it. Once you change or remove the source it cannot be chosen again. A copy of the workflow can be saved only after the older source is replaced.
- **HR as the last approval.** Add a last level and name the HR people as Selected Employees. The workflow marks somebody who has left; HR can still act on the request meanwhile.

What the Approval Mode and Sequential Approval do:

- **Any One Approver.** One approval is enough. With Sequential Approval ticked, the sources are asked one by one in the order shown, and one person of each source approves.
- **Everyone Needs to Approve, box not ticked.** Everyone in the level is asked at once and can approve in any order. The request moves on when all have approved.
- **Everyone Needs to Approve, box ticked.** The approvers are asked one after another, in the order shown. The next one is asked when the one before has approved.

One rejection ends the request, also when others in the level have already approved. The others are no longer asked. A person who appears more than once in a level decides once. Somebody who stands in for one approver decides for that approver only; if they are also an approver themselves, they decide twice, once for each.

A workflow saved earlier with Everyone Needs to Approve keeps asking one after another, and the box is ticked when you open it. Untick it and save to ask everyone at once. The change applies to new applications; those already submitted keep the way they were sent. Editing an application starts its approval again from the first level.

## Leave Policy

The Leave Policy step says how a leave type works: its leave cycle, earning method, entitlement rounding, negative balance and unpaid leave (UPL). The Save at the top saves it with the changes of the other steps. The small "i" beside a setting explains it further.

How much leave employees receive, with carry forward, the maximum balance and the default table, is set on the Entitlement Table step. What an application must meet is set on the Application Rules step.

## Application Rules

The Application Rules step says what an employee's application must meet. Three sections are open: Application Limits, Minimum Advance Notice and Leave Duration Calculation. The others, Backdated leave, Application Fields and Cancel Approved Leave, show what is set and open when you select them. A setting that belongs to a choice is shown when the choice needs it. If you switch a choice off and on again before you save, what was there comes back. The Save at the top saves it with the changes of the other steps.

### Application Limits

- **Minimum days per application.** The shortest application an employee may send. It also decides what employees can choose: 1 day or more allows full days only; 0.5 day allows full days and half days; no minimum allows full days, half days and hours. The table marks the line that applies as you type. Leave the field blank for no minimum. While a minimum is filled in, you can write the message an employee sees when an application is too short. A new leave type starts with 1 day.
- **Maximum consecutive leave.** The longest one application may be, in calendar days or working days.
- **Maximum days per leave year.** The most days an employee may apply for in one leave year, calendar year or employment.

Each maximum is Unlimited or Limited. Limited asks for the maximum and what it counts. When you save Unlimited, a maximum that was there is removed. A minimum that is higher than the maximum consecutive leave must be corrected here before the leave type can be made active. When the minimum is 1 day or less, a full day of leave on a half-day shift counts as 1 day for it, also when only 0.5 day is deducted. Emergency Leave is never refused for being shorter than the minimum; there the minimum only decides what employees can choose. A change applies to new applications and to applications that are edited; applications already submitted stay as they are.

Some older leave types allowed a mix that no minimum stands for, such as the first half of the day only. They keep it, the page says so above the table, and it changes when you save another minimum.

### Replace approved Annual Leave on the same dates

This tick, at the end of Application Limits, decides what happens when an employee falls ill during approved Annual Leave. It is on for Medical, Hospitalization and Maternity Leave, and you can change it for each leave type. Annual Leave, Emergency Leave and No Balance leave types do not have it.

- **When.** Nothing changes while the leave is only submitted, waiting, rejected or withdrawn. The last approval takes the same dates out of the approved Annual Leave, returns those days and deducts the new leave, in one step. Each date is charged once. The form and the approver see beforehand which dates are replaced and how many days go back.
- **Annual Leave afterwards.** When all its dates are replaced, it becomes Cancelled, with the reason "Automatically replaced by approved Sick Leave". When some are left, it stays Approved with the label Adjusted. Both applications show the change in their history and link to each other, and the leave calendar follows at once.
- **Full days only.** Half a day of Sick Leave cannot replace a full day of Annual Leave. The employee must apply for the full day.
- **Unpaid days.** If part of the Annual Leave was unpaid, the replaced days reduce the unpaid part first. Only what is left goes back to the balance.
- **When it is refused.** The leave cannot be approved when the Annual Leave is part of an Emergency Leave application, or when the replaced days were unpaid in a payroll that is closed. Nothing is changed, and the message says what to do: HR cancels the Annual Leave first, or Payroll HR reviews the unpaid days first.
- **Annual Leave that is still waiting** cannot be approved for a date on which the employee already has approved leave of a ticked type.
- **Cancelling the Sick Leave later** does not bring the Annual Leave back. The employee applies for it again.
- **Days of an earlier leave year** go back to that year. The carry forward rule of Annual Leave may then take them away. The form says so, and HR gets a notification.

Approving Sick Leave without a medical certificate also returns the Annual Leave. Check the document rule under Application Fields if you want a certificate first. Leave approved before this was added stays as it is.

### Minimum Advance Notice

Set how many days before the leave an employee must apply, and whether calendar days or working days count. Leave the days blank for no requirement.

Tick "When the minimum advance notice is not met, submit as Emergency Leave" to accept applications that come too late as Emergency Leave. The form then says "Will be submitted as Emergency Leave" before anything is sent, with the notice the leave type needs and the notice given. This applies to everyone, also when HR or a Super Admin applies, for themselves or for an employee, and a start date that has passed counts as too little notice. Everything after that is Emergency Leave's own: the balance, the reasons, the document rule, the durations and the approval. If Emergency Leave cannot be used, for example because no days are left or it does not allow half days, nothing is sent and the form says why. To keep the original leave type, choose a start date with enough notice.

With the box ticked, an application that is still waiting cannot be moved to a date with too little notice either, HR included. Without the tick, an application that is too late is refused, and HR can still enter it. The box is not shown on Emergency Leave itself, nor while your organisation has no active Emergency Leave type. If Emergency Leave is made inactive later while the box is ticked, an application with too little notice is refused for everyone, with a message that names this setting, until Emergency Leave is active again.

### Settings that are no longer on these pages

Balance Deduction Source, Duplicate Leave Application and the other override rules are no longer set on screen. A leave type that has one of them keeps it, also when you save this page or duplicate the leave type, and a refused application still names the reason. A new leave type uses its own balance and does not check for duplicate applications.

### The attachment

Application Fields says whether an employee must attach a file.

- **Required.** Set under the choice after how many days a file is needed, how large it may be and which file types are accepted.
- **Optional.** Employees may still add a file. The page says how large it may be and which file types are accepted, because those two apply to every file. To change them, choose Required, change them and save; then choose Optional and save again.

### A message on the application form

Tick "Enable custom message" on Application Fields and write the message employees see when they apply for this leave type. When you save with the tick removed, the message is removed too.

### The Reason field

Application Fields has one choice for Reason. It applies to the leave type in every company.

- **Required.** Employees must choose one of the reasons you tick. Tick at least one.
- **Optional.** Employees see the reasons you tick and may leave the field empty. Tick none, and they see all active reasons.

For both, search the list under the choice and tick the reasons. Each ticked reason is shown as a tag below the box, and the X takes it off. The list holds the active reasons of [Leave Reasons](/admin/leave-config/reasons), where they are added, renamed and deactivated. The ticked reasons stay when you change between Required and Optional. A leave type that was Required before any reason was ticked offers all active reasons until you tick some.

The choice applies when an employee applies, edits or resubmits, and when HR applies for someone. Applications already submitted keep the reason they recorded. The Employee Remark is always optional on these forms. The mobile app and the assistant take a typed reason, and there a remark also counts when Reason is Required.

### How leave days are counted

Leave Duration Calculation says which days inside an application are counted: every calendar day, or only working days. Friday to Monday is 4 days when every calendar day counts, and 2 days when only working days count and Saturday and Sunday are not worked. "+ Add Leave" asks for it, and nothing is chosen for you. You can change it on Application Rules until the leave type has its first application; after that it is fixed. A duplicated leave type keeps the choice of its original.

### Full-day leave on a half-day shift

A full day of leave on a half-day shift deducts 0.5 day. To deduct 1 day for one leave type, go to Leave Duration Calculation on Application Rules, tick "Allow Full-Day Deduction for Half-Day Shifts" and save. The full day is then deducted automatically, in every company. Each leave type has its own tick; a new leave type starts without it. First Half, Second Half and Hourly leave deduct what they did before.

The box is there only while the leave type counts working days. When every calendar day counts, each date already deducts 1 day, so the box is not shown; the tick is kept and comes back when you change to working days again. Emergency Leave follows the box of the leave type its days are taken from, such as Annual Leave.

The choice applies to new applications and to waiting applications that are edited afterwards. Leave already submitted keeps the days shown when it was submitted, and a cancellation gives back the days that were deducted. The company setting that did the same for all leave types is gone. Only applications made before each leave type had its own tick still follow it when they are cancelled.

## Leave cycle and earning method

Each leave type on [Leave Configuration](/admin/leave-config/types) states its own Leave Cycle: Calendar Year, Anniversary Year, Anniversary to Calendar or Event / Lifetime Quota. Where a group's companies use different cycles, an older type may show "Choose a leave cycle"; until you choose, it keeps following each company's cycle.

**Event / Lifetime Quota** gives days for each event, not for each year: a marriage, a bereavement, a birth. Enter the days per event and, if you wish, the most events and the most days over the employee's service. Employees enter the date of the event when they apply. They apply on the web; the phone app does not ask for the date yet and tells them so. Maternity and Paternity Leave can use it too. One line under their fields shows what the Employment Act gives: 98 days for each maternity, and 7 days for each paternity, up to 5 times. You enter the figures yourself, and the system does not refuse lower ones.

When you change a leave type to Event / Lifetime Quota, days given earlier stay in the record and are not used for new applications, and leave taken earlier does not count towards the new limits. Nothing changes until you choose it and save. Annual Leave cannot use it, because its days are given each leave year, and neither can Replacement Leave while Follow RL Credit is ticked; the list says why.

The Earning Method, on Leave Policy, says how employees get the days of a leave type. Any leave type can use any of the three:

- **Monthly Accrual.** One twelfth each month, on the 1st or the last day of the month (Credit on). A joiner earns from the month they join.
- **Daily Accrual.** A part of the days every day, from the day an employee joins. The earned days are added to the balance together, once a month.
- **Yearly Accrual.** All days on the 1st day of the leave year, or on its last day, once the leave year is completed (Credit on). The 1st day is what Full Entitlement was called before. Whether someone who joins or leaves during the year gets all of them is set under Allow proration, below.

One sentence under the title says when employees receive the leave with the method you chose. Employees read the same on Leave › Leave Details › View Details.

Monthly, Daily and last-day Yearly Accrual cannot be chosen where days are not earned over a year: Event / Lifetime Quota, No Balance, leave that follows Replacement Credit, and leave that uses another leave type's balance. For Medical, Hospitalization, Maternity and Paternity Leave the page shows a warning first: earning month by month gives fewer days early in the year. Check the legal minimum with your employment law adviser, then tick the box to confirm.

Earned days are added when Generate Entitlement, [Earned accrual](/admin/leave-config/earned-accrual) or the Automatic Entitlement Scheduler of the leave type runs on or after the credit day. Leave other than Annual Leave is earned up to the last day of service.

You can change the method during the year. Days already given in the current leave year count towards the new method: they are not given again, and for leave types other than Annual Leave they are not taken back. Saving starts no run; the new method counts from the next one. When you change such a leave type to Yearly Accrual on the 1st day of the year, the next Generate Entitlement adds the rest of the year.

A leave type may show its method as "not in use". It was stored before other leave types could earn over the year, and no run gives days from it. It stays like that until you choose a method.

## Entitlement tables

The Entitlement Table step of a leave type says how many days employees get and which table each of them receives. Four figures stand at the top: today's active employees in the companies you manage who are Covered, Uncovered or Requires Review, and Total Tables in use. Select a figure to see its records below.

- **Tables.** Each row shows who is eligible, how many employees the table reaches today, its days, carry forward and maximum balance. Open the arrow for the days of every service range. Choose Select Eligible Employees to change who a table selects. An employee several tables select gets the more specific one, until you choose the table they follow.
- **Overlapped Tables.** This label stands on every table that shares employees with another table of the same leave type, with their number. It also says when the overlap starts on a later day. The default table never counts. Choose "View and resolve overlaps", choose the table the employees should follow, tick them or "Select all", and press Follow This Table. You confirm the numbers first; then they are taken out of the other tables and nobody else changes. If the overlap starts on a later day, their leave follows the chosen table from that day, but days already given for the year are not changed by themselves on it: on or after that day, open Select Eligible Employees of the table they follow and press Save Selection. A table chosen by group keeps its group and shows "except 5 employees". Taken out stays out, even if the employee's details change later. To put somebody back, open Select Eligible Employees of that table and choose Put back or Put all back, then save. You can move employees only out of tables whose companies you manage, and a table chosen by name must keep at least one employee.
- **Default table.** It goes to employees not in another table. Without one, and with more than one table, those employees receive no table. The Save at the top saves your choice.
- **Create a table.** Choose "+ Add Entitlement Table". Enter the name and the effective date, then the tiers: From, To less than and Entitled Days. A tier starts in the year the tier above ends, and the last tier has no upper limit. A problem is shown under the tier it belongs to. Choose Select Eligible Employees; the page then shows how many employees match, how many of them are also in another table, and how many are only in this one. Employees of another table do not stop you: choose View and resolve, and decide which table they follow. Carry Forward and Maximum Balance start with the leave type's own settings, in a closed section you can open. Choose Review and Create, check the numbers, and press Create Table. The table, its employees and your choices are saved together, or not at all. If something cannot be saved, the page says why and keeps what you entered. You can also create a table without employees; the page says what such a table does.
- **Edit a table.** The form has six parts: the table and its name, who is eligible, the service ranges with their days, carry forward, maximum balance, and the effective date. A change applies from the date shown. Use "Schedule for a later date" to keep today's version until then. The Save at the top saves the open table with your other changes. On [Entitlement Tables](/admin/leave-config/entitlement-tables), opened without a leave type, the form has its own Save.
- **Actions that ask on their own.** Creating a table, choosing its employees, stopping or deleting a table, and switching carry forward to the tables are not part of the Save at the top. If other changes are not saved yet, the page asks you to save them first. A new table you have not created yet stays as you left it when you press Save.
- **Select Eligible Employees.** By group takes everyone who matches the filters, and new joiners who match are added automatically. By name takes only the employees you tick. "Copy from another table" fills the panel from any other table. Before you save, five figures show who is chosen, who is already in another table, who joins, who leaves and who would have no table; select a figure to see the names. You cannot save while nobody is chosen or an employee is in two tables: narrow the group, or open the other table from the message and change it first. To choose everybody, tick All active employees. A hire date or years of service limit a table already has is shown under the group and stays until you remove it. If the save moves anybody, you confirm the numbers first. While leave balances are being worked out, Save Selection waits a few seconds for its turn. If it still cannot save, the panel says what is going on and keeps the employees you chose: press Save Selection again in about a minute. After saving, a green message says how many employees are in the table. An administrator of some companies must choose the company, and sees names and figures of those companies only.
- **Employee Coverage.** Search, or filter by company, job grade, employment type, table and status. View Details shows one employee's table, their days for their years of service, and why. Requires Review means several tables select the employee, or the employee gets the default table while a detail a table asks for, such as the job grade, is empty. Nothing is assigned here: change the table's eligible employees or the employee's record.
- **Look up an employee.** On [Entitlement Tables](/admin/leave-config/entitlement-tables), opened without a leave type, this shows which table one employee receives for every leave type.

## Generate Entitlement

[Generate Entitlement](/admin/leave-config/generate) gives employees their leave for a leave year in three steps. You can go to any step at any time, and nothing is written until you press Generate Entitlement on the last one.

1. Leave Selection. Choose the leave year, then the leave types. With no leave type chosen, the run covers every leave type that has entitlement set up. When a leave type in the run uses Monthly Accrual, choose Generate Entitlement Until Month: the run then gives the days earned up to the end of that month, or up to today for the current month. A month that has not started cannot be chosen, and other leave types are not affected by the month.
2. Employee Selection. Choose the employees in one of three ways:
   - All employees in the entitlement tables: everyone who is in an entitlement table of the chosen leave types on 1 January or on the later date shown. The number of employees who are in none of them stands beside the list, with a link that shows who they are. They are not in the run.
   - By filters: everyone who matches the filters on one of the same two dates. With no filter chosen, the run covers every employee.
   - Pick employees one by one: search for employees and add them, or paste their Employee IDs. Correct or remove an Employee ID that is not recognised before you go on.

   The list below shows who is selected, with their number, and follows every change you make. Search it by name or Employee ID. It does not say what the run will do for each of them: that is in the result.
3. Process. Read the leave year, the leave types and the number of employees, then press Generate Entitlement. The run continues in the background. Who is in the entitlement tables or matches the filters is worked out again when it starts. An employee who already has the leave is not given it again, so running it again is safe. With Monthly Accrual, a later month adds only the months in between, and an earlier month adds nothing and takes nothing away. When the employee already has leave for the next leave year, no more days are added to the old one.

You can press Generate Entitlement when at least one employee is selected and every pasted Employee ID is recognised. An employee with a problem does not stop the others. If everyone already has the leave, the run adds nothing, is kept in the records, and is not an error. Only one run can go at a time. If one is going with other choices, a message says that yours did not start: wait until it ends, then press the button again.

When the run ends, the page shows three figures. Each employee is counted once:

- **Total Processed.** Everyone the run was for.
- **Successful.** The employee has the leave: given now, or already there. Both numbers are shown.
- **Failed.** The employee received nothing for at least one leave type, and you can correct the reason.

Below them you see how many employees nothing is due to by the rules or the dates, if there are any: the leave type is not for them, the part of the year they work comes to 0 days, or the balance is frozen. There is nothing to correct for them.

Failed employees lists them by reason, with what to do and a link to the place where you do it. Choose one reason or search by name or Employee ID to shorten the list. The reasons you meet most:

- **Not in an entitlement table.** Add the employee to a table. The table covers them from the day you add them, so generating again for this year does not give days for the time before. Add those days in [Leave Adjustments](/admin/leave-config/adjustments).
- **Leave type without an entitlement table.** Create one, then generate again.
- **Too few years of service, or a table that gives 0 days.** Check the years and the days of the table, then generate again.
- **Record corrected during the year.** Check the days, then add them in Leave Adjustments. Generating again leaves the employee out again.

Generate Again for Failed Employees opens the steps with the same leave year, month and leave types, and with the failed employees picked. It leaves out the ones generating again does not help, and shows how many it takes.

[History Log](/admin/leave-config/generate/history), the button at the top right of Generate Entitlement, opens a page that keeps every run, the ones you start and the ones the [automatic scheduler](/admin/leave-config/types) makes, in one list. Filter it by Execution Type or Status. A run you have just started shows its progress, and then its result, on Generate Entitlement too. Each run shows who ran it, its leave year, month and leave types, its employee group, how many employees were selected and got new entitlement, and how it ended. A run made before a count was kept says "Not recorded for earlier runs". The other counts are:

- **Successful.** The employee has the leave: added by this run, or already there.
- **Not granted.** Nothing is due to the employee by the rules or the dates. This is not a failure.
- **Failed.** The employee received nothing for a leave type, and you can correct the reason. When a calculation went wrong, the run is Partially completed, and the other employees keep what they got.

A run that could not process anybody is in the list as Failed, with the reason. A run you cancel is not listed. While a run is going its line says Running and fills in when it ends.

View Results shows the same three figures and the failed employees first, then every employee of the run with the status and the reason, which you can filter and search, and what the run came to for each leave type. The statuses are New Entitlement Given, Already Granted, Not Eligible (a rule leaves the employee out) and Needs Review (something must be put right first). Download Log has the same results and reasons in a file. For an automatic run, it lists the employees with leave added and the ones whose calculation failed, and counts the others by reason. After you correct the cause, the next automatic run adds the missing leave, or you use Generate Again for Failed Employees. The counts are the ones at the time of the run. An automatic run covers every company, so an administrator of some companies sees the employees of those companies and no totals. For a run you start, you select, generate and see only the companies you look after.

Download Log saves the full log. After the columns it always had, each line gives the reason of a failure, the execution type, date and time, the employee group, the status and the counts of the run, and whether the employee was successful, failed or not applicable.

## Automatic Entitlement Scheduler

Every leave type can have its leave added by itself, every day at a time you choose. Open the leave type from the list of [leave types](/admin/leave-config/types); the Automatic Entitlement Scheduler is on its Leave Policy step, beside the Earning Method, and it is saved with the other changes of the leave type. It is optional: you can leave it off and use Generate Entitlement.

1. Turn on Enable scheduler.
2. Choose the Execution Time. It is Malaysian time, on the hour.
3. Tick the employee groups. With no group ticked the scheduler is saved as off, and a line says so; the rest of the page is saved as usual. New Joiners are the employees who joined on or after 1 January of the current year; Existing Employees joined before that. On the next 1 January, this year's New Joiners become Existing Employees by themselves.
4. Save. The first run adds everything this leave type still owes for the current year, so it can be a lot of leave at once. To see who is in the entitlement tables of the leave type first, open step 2 of Generate Entitlement and choose All employees in the entitlement tables.

The scheduler uses the same calculation as Generate Entitlement: the earning method, the entitlement tables, Allow proration and the carry forward limits all apply as they do there. Leave already given is never given again, whether you or the scheduler gave it. When a day was missed, the next run adds what is still due.

**Before you save the section for the first time,** nothing changes: a leave type whose section was never saved keeps the monthly run it has today, where that run is in use. Once you save the section, the monthly run leaves this leave type alone. Disabled then means that nothing is added by itself; use Generate Entitlement when leave is due.

Under Status you see the last execution with its result, and the next one. "The scheduler is not running. Contact support." means that no automatic run will start until that is put right; your settings are kept. View Execution Records opens the automatic runs of this leave type in the History Log.

The section is grey for Event / Lifetime Quota, and not shown for No Balance and for leave that follows Replacement Credit, because there is no yearly leave to add. If you change a leave type to one of these, or make it inactive, its scheduler is turned off and the section says when and why. It stays off until you turn it on again.

**With Daily Accrual,** employees earn every day, and the scheduler adds the earned days together: on the last day of each month and on an employee's last day of service. When an employee applies earlier and needs days already earned, they are added at once, so a month can have more than one line in the lists of leave given. The total for the year stays the same. The details of an employee show what is earned and when it is added next; lists and reports show the days added so far.

When you import a balance or make a manual adjustment during a month, count the days not added yet: what was earned since the last month end is not in the balance, and is added on top later. Before you change Annual Leave from Daily Accrual to Yearly Accrual on the 1st day of the year during a month, run Generate Entitlement first, or those days are not added.

## Who gets only a part of the year

Allow proration, under the Automatic Entitlement Scheduler on Leave Policy, has two ticks. They count for Generate Entitlement and for the days given when you add an employee too, also while the scheduler is off.

- **New Joiners.** Ticked, someone who joins during the year receives the part of the year from the joining date to 31 December. Not ticked, they receive the full year's days.
- **Resignees.** Ticked, someone whose employment ends during the year keeps the part of the year up to the last day. This covers a resignation, the end of a contract and a termination. The last day is the one payroll pays up to: the Resignation Date or the termination date, whichever is earlier. Not ticked, they keep the full year's days.

The calculation is the year's days, divided by 365, times the days employed in the year. The Entitlement Rounding of the leave type is applied last. With 12 days a year, joining on 1 October gives 3.02 days, and a last day of 30 June keeps 5.95 days. Employees who work the whole year always get all of it. Days brought forward and days you added by hand are not prorated.

**When a last day is recorded,** the days are taken off at once. If the date changes, or the resignation is taken back, they are worked out again. Someone who already took more than they keep has a balance below zero. Payroll deducts nothing for it by itself, so check the balance before the last pay. If the days could not be worked out at that moment, the system does it during the following night. A leave year that has already ended is not changed.

**A tick is grey** where it would decide nothing, and one line says why:

- Anniversary Year: every leave year starts on the joining date.
- Event / Lifetime Quota: the leave is given for each event.
- Monthly and Daily Accrual: employees earn only while they work here. With Yearly Accrual on the last day of the year, only New Joiners can be used.
- Medical, Hospitalization, Maternity and Paternity Leave, and other leave the system treats as a legal minimum: everyone receives these days in full. If you want them prorated, ask your employment law adviser first.

Both ticks are on for every leave type to start with. When you change a tick or the Leave Cycle, the new rule counts for people who join after the change and for last days recorded after it. Nobody's balance changes because of the change itself. Only a change of Annual Leave to Anniversary to Calendar works out this year's joiners again.

Which leave type is your Annual Leave can no longer be changed on this page. Ask support if it must change.

## Requests, corrections and replacement credit

Employees apply from [Leave Request](/leave). Review the deduction preview, duration and any unpaid portion before submission. The form shows Approval Flow, below the dates: the approvers of that application, by the workflow set for the leave type. Under Request on Behalf it shows the chosen employee's approvers, not yours. If it says a level is skipped, nobody is recorded for that level: add the employee's Direct Superior, or the head of the department, in their records. Half-day or hourly choices depend on the selected type and rules. Approval, rejection, withdrawal and cancellation are separate states. Cancelling an approved request may require approval and can cover selected dates; use the action offered by that record.

[Application History](/leave/application-status), under Leave › HR, shows where every leave application stands and who it is waiting for. It opens on the pending applications, oldest first. The four boxes at the top count what is pending, approved, rejected and cancelled; select one to list only those. A pending application says how far it is: not started, or how many of its approvals are done. Approved leave the employee asked to cancel stays under Approved and says Cancellation waiting. Select Filters to open one line of filters above the list: leave date, company, department, leave type, and the employee's name or ID or the reference of the application. You can choose several companies, departments and leave types at once. More Filters holds the application date, the current approver, and Only leave waiting to be cancelled. Then choose Apply. The current approver filter finds everything one person, or one role such as HR, still has to decide. The filters are closed each time you open the screen; the number on the Filters button says how many are in use, and Clear All returns to the pending applications. View Details opens one application beside the list, with each approval level, who decided it and when. A level that asks everyone at once shows each of its approvers with their own answer. It lists only the employees of the companies you look after. Employees follow their own applications on Leave › Mine › Approval Status, which is a different screen.

You can decide pending applications on the same screen. Tick them, or tick the box at the top of the list for the whole page, and choose Approve Selected or Reject Selected. A window lists the applications first; to reject, give a reason, which every employee listed sees. Decision Results then says for each one whether it was approved, sent to the next approver, rejected, or not decided and why: one that is refused does not stop the others. With more than 20, the window counts how many are decided; if you leave the page before the end, the ones not reached yet stay pending. An approval clears the current level only, so an application with two levels stays under Pending until the second is approved. When you decide in the turn of a Direct Superior or another approver, the window says so, and the record shows that HR decided for that person. Three kinds of application cannot be ticked, and the list says which: your own leave, leave you applied for on an employee's behalf, and leave that is approved date by date. Decide the last one with Review dates in View Details. View Details also has Approve and Reject for one application, and Approve Cancellation and Reject Cancellation for approved leave the employee asked to cancel.

To cancel pending or approved leave for an employee, open View Details on Application History and choose Cancel Leave, at the end. It says how many days go back to which balance. When the leave replaced approved Annual Leave, it also says that the Annual Leave does not come back. A reason is optional, and the employee is informed. Your own leave cannot be cancelled there. If payroll for the dates is closed, the cancellation is refused and nothing changes. To find one application, type its reference, such as #3F9A1C2B, or at least its first four characters, in the employee box of Filters.

Export, above the list of Application History, downloads the applications as CSV or Excel. Choose the status the list shows, for example Approved only, or All statuses; the filters in use also apply to the file. A file holds up to 10,000 applications. If there are more, a message asks you to narrow the filters.

[Leave Management](/admin/leave-config/leave-management), also under Leave › HR, shows one employee at a time in three tabs: Leave Entitlement, Leave History and Adjustment History. Search by Employee ID or name, then choose the employee from the list. The list stays open beside the details, so you can go from one employee to the next. Select Hide employee list, to the left of the employee's name, to give the details the full width; select Show employee list to bring it back, with your search, filters and page as you left them. Your choice is kept the next time you open the screen. On a phone the list closes after each choice. Leave Entitlement has a line for each leave type that applies to the employee in the leave year you choose: the annual entitlement, what is earned to date, brought forward, adjusted, taken and pending, and the available balance. Open a leave type's details to see how its balance adds up. Adjustment History lists the adjustments made by hand, with the date each takes effect, who made it, the reason, and the balance before and after it. Entitlement recalculation history, below that list, says when an employee's entitlement was worked out again and why. If your company uses Replacement Leave and the employee cannot ask for it today, Leave Entitlement says why.

Export Balances, at the top right of Leave Management, downloads the balances of every employee you look after in the companies chosen at the top of the screen. Choose the date the balances are for, and departments or leave types if you need only some, then CSV or Excel. It does not depend on the employee that is open.

Leave History is the one place for an employee's leave. It opens on the current year with every leave type, newest application first. Choose another year or a leave type, then Apply; Reset goes back to how it opened. The year follows the dates of the leave, not the day it was applied for. Leave that runs over the end of a year is listed in both years, and each year counts only its own days. Under Duration, a small line says how much was really taken. Pending, rejected, withdrawn and cancelled leave is not counted as taken. Approved Annual Leave that lost some of its dates to approved Sick Leave has the label Adjusted, and its approval history says which dates and links to the other leave. View Details opens a panel with the days taken and the balance they were deducted from, the balance of that leave type for the leave year of the application, each approval level with the approver and their remark, and the reason and attachments. An approval has no remark, so that level says "No remark recorded". A decision taken on behalf of an approver names both the person who took it and the approver, and when it was taken; it does not say why. Some earlier ones also show a note of that person, from the time when Approve on Behalf asked for one. Where the system has no record of who decided, it says "Not recorded".

Use [Leave Adjustments](/admin/leave-config/adjustments) for an authorized balance correction with a reason. Do not invent a leave request to correct an opening balance. The page lists the adjustments of the last 12 months, newest first. Select Filters to narrow them by company, leave type, adjustment type, date or employee, then choose Apply Filters. The button shows how many filters are in use, also while they are closed. View Details shows one adjustment and each employee's balance before and after it. Reverse takes an adjustment back for every employee it changed. It is refused when the adjustment also covers employees outside your access; an administrator of every company can reverse it. [View History](/admin/leave-config/adjustments/history) has every adjustment, older ones included.

[Add Adjustment](/admin/leave-config/adjustments/new) has four steps:

1. Leave type. Choose one or more; each is adjusted by the same number of days.
2. Employee Selection. By Criteria covers everyone who matches the filters on the effective date, and with no filter it covers every employee. Pick Individually takes the people you search for or paste by Employee ID. View Employees lists who is covered before you go on.
3. Adjustment Details. Choose Add leave or Deduct leave, the number of days in halves, the effective date and the reason. Employees see the reason on their leave record.
4. Review & Process. Check each employee's previous balance, the adjustment and the new balance. A balance frozen for encashment is skipped. Nothing changes until you choose Apply adjustment.

[Replacement credit](/admin/leave-config/leave-credit) and employees' replacement-leave requests follow their own eligibility and approval rules; working extra hours is not automatically a credited balance.

[Replacement credit](/admin/leave-config/leave-credit) starts with the balances of everyone you look after: Available Balance, Used, Expired, Paid Out and Next Expiry. Below them is the list of credits, 50 at a time. Find an employee by name or Employee ID, or narrow the list by status or date worked, then choose Apply; the balances follow the same filters. A credit past its expiry date counts as Expired from that day, also before you process expirations.

Audit History, beside Add Replacement Credit, opens a panel with every movement: when credit was earned, added, used, returned, reversed, expired or paid out, by whom, and the balance before and after. Filter it by employee, movement or date. It is for looking only; Reverse is on the list of credits.

[OT Claimable Condition](/admin/attendance/settings/ot-claimable) can close Replacement Credit requests for some employees; the request is then refused for that date. HR's own Add Replacement Credit is not affected.

[Add Replacement Credit](/admin/leave-config/leave-credit/new) credits days an employee worked, without a request. Choose the employee, enter each date, and give a reason. The day type comes from the roster or the public holiday calendar. If the form shows a Credited Days box, enter the number of days, half a day at a time; the start and end times come from attendance, for reference only. If it does not, enter each date's start and end time; the credit comes from the times and the company's rule. A credit entered in days says "Entered by HR" in its Details and on the employee's Replacement Leave card. View Attendance Records shows that day's clock-ins and clock-outs without leaving the page. If attendance cannot be loaded you can still add the credit; its Details then say that attendance could not be checked. It is refused when that day's overtime cannot be checked and payroll for the month has already been started. A refusal keeps everything you typed.

[Replacement Credit Configuration](/admin/leave-config/leave-credit/rules) decides how long a credit lasts. Under Credit Expiry, choose a number of days, a number of months, or a fixed calendar date such as 31 December. Days and months are counted from the Expiry Date Basis. A fixed date is the next such date on or after that basis, so a credit granted just before it may last only a day, and one whose basis date is the date itself expires that same day. For 29 February, a year without that date uses 28 February. With Overtime Date or Submitted Date, an approval that comes after the date gives no credit, because the credit would already have expired. The expiry date is set when a credit is granted. A later change of these settings applies to new credits only. To see why a credit expires on its date, open Details beside it on [Replacement credit](/admin/leave-config/leave-credit).

To let Replacement Leave follow this configuration, open Replacement Leave from the list of [leave types](/admin/leave-config/types), choose Leave Policy and tick Follow RL Credit under Where the days come from. The box is offered when your account has Replacement Credit. Before it is ticked, the page tells you how many employees are eligible, how many keep Replacement Leave because they hold days or have an application, how many will no longer see it, and how many hold days that did not come from a credit; then choose Save. While it is ticked:

- Replacement Leave days come only from approved Replacement Credits. Generate Entitlement leaves this leave type alone, and an entitlement table, a leave adjustment or an import for it is refused.
- An employee sees and can apply for Replacement Leave when their company selects them under Select Eligible Employees, or when they already hold days. If a company does not let employees ask for a credit, its employees see Replacement Leave once HR adds a credit for them. A company that does not use Replacement Credit gives no days.
- The Entitlement Table step lists who each company selects. To change the choice, open that company in Replacement Credit Configuration.
- The conditions already set on Replacement Leave are kept but not used. They count again when you untick the box.

The box cannot be ticked while an entitlement table for Replacement Leave is in force or starts later. The page names the table; end it first. Ticking or unticking the box never removes days an employee holds.

## Attendance and payroll

Check schedules and attendance records when leave deductions look surprising. Approved unpaid leave can affect payroll, but a processed run is not evidence that a later leave change has been incorporated. Review and use the payroll correction/reprocess workflow for the affected run.

### Pay items for leave

Open a leave type from the list of [leave types](/admin/leave-config/types) and go to Leave Policy. Each pay item stands with the setting it belongs to, and shows when that setting is on. The lists offer only active pay items of the right kind, and you can search them by name or code.

- **Unpaid Leave** has one setting, Allow Unpaid Leave.
  - On a Balance-Based leave type, tick it to let an application go above the balance. Only the days above the balance are unpaid.
  - On a No Balance leave type, tick it to make every day unpaid. Leave it unticked and every day is paid. Set a yearly limit under Application Rules for a paid one, because no balance stops an employee.
  - While it is ticked, choose a deduction pay item. Payslips and reports show the deduction under that name. The amount, and how EPF, SOCSO, EIS and PCB treat it, do not change. A leave type that has no pay item yet shows a reminder; you can still save its other settings.
  - On a No Balance leave type, a change counts for applications sent after it. Applications already sent stay paid or unpaid, as they were when the employee sent them. If an employee edits an application that is still waiting, it follows the setting as it is then.
  - Some older leave types keep a balance and are unpaid for every day. They stay that way, and one line under the tick says so.
- **When an employee resigns** is on Annual Leave only. Choose Leave Encashment (an earning pay item, for days earned but not taken) and Overtaken Leave (a deduction pay item, for days taken beyond what the employee has earned). Both are optional: choose one, both or none, and choose the first line of the list to take one away again. Leavers this period shows an empty one as Not set.
- **Negative Balance**: when you allow it, enter the maximum and, if you wish, choose a deduction pay item for a balance that drops below zero, for example -2.0 days. The choice is saved and shown, but payroll does not use it yet.

On a draft payroll, **Leavers this period** then shows which pay item to use beside each leaver: Leave Encashment when days are left, Overtaken Leave when more days were taken than earned (the balance is below zero). Payroll does not add the amount by itself. The suggested amount is advisory, and you add the line yourself.

If a company gives the whole year's days on the first day of the year, the list does not reduce them to the last working day. Days taken too early do not show there, so check them yourself.

If a pay item is switched off in Payroll later, both pages say so. Choose another one on Leave Policy.

Whether leave may be deducted from an employee's final pay depends on the employment contract and on employment law. Ask your HR lead or a legal adviser before you use the two deduction pay items.

## Troubleshooting

A zero or masked balance can reflect eligibility, a shared pool, cycle setup or visibility. Inspect the explanatory text and ledger before regenerating or importing again. Check the selected employment when someone has more than one. Use the team tracker for availability and the employee inquiry for an authorized balance investigation.
