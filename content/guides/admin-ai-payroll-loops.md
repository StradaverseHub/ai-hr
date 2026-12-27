Open [Teams](/control-tower/teams) in AI Centre, under Operations, and choose the Payroll team. Three loops carry each company's payroll from inputs to audit, one month at a time: the Pre-salary loop, the Salary payroll loop and the Audit loop. Choose a month and a company to see the steps of each loop, what is missing, every company you administer and the last three months.

## The three loops

The Pre-salary loop checks every input from the start of the pay period to the company's cut-off: timesheets, overtime, leave and unpaid days, claims, joiners and leavers, bank, EPF, SOCSO and tax numbers, pay changes, payroll set-up, and the checks the Audit loop found something in two months running. Each check links to the page where its items are fixed.

The Salary payroll loop starts at the cut-off and checks each run: the change in each person's net pay against the company's net-swing threshold, explained by cause; the anomaly checks; whether EPF, SOCSO, EIS and PCB used the current rules; and whether the bank file total equals net pay. [Exceptions](/control-tower/exceptions) lists the unusual changes in net pay, where you record whether each was expected or a real problem. Recording it changes no pay.

The Audit loop works after pay day. Open [Audit loop](/control-tower/loops/loop_payroll_audit) for payslips released and opened, each statutory file prepared and filed, bank files, corrections after the run, control findings, and the audit pack for your auditors.

## A person always decides

All three loops stay at Prepare in every company. Pay is calculated only by the payroll service. A person runs, approves and closes payroll, files with EPF, PERKESO and LHDN, and records each receipt.

## Settings

[Payroll check settings](/control-tower/loops/payroll-cycle/settings) shows the standard settings and only the companies that differ from them: how often the Pre-salary loop checks (hourly, twice a day or daily), the net-swing threshold (15% until it is changed) and the cut-off reminders. Choose one company, or every company, change all three and save once. The pay items excluded from the threshold are listed below them. When the recorded flags show the threshold catches too much, the page proposes a change with its evidence. Nothing changes until an administrator approves it, and every change is kept as a new version.

## Asking AI Centre

An administrator can ask AI Centre in chat whether this month's payroll is on track, whether the bank files matched, what the net-swing threshold is, or whether the statutory files are filed. The answer gives states and counts for the companies you administer, never who was flagged, by how much, or any pay figure, and AI Centre never runs, approves or files anything.

## Learning from payroll history

When a payroll administrator switches learning on for a company, AI Centre learns each person's usual pay from the company's closed payroll runs, imported history included: their usual net pay for a regular month, for a whole month and for a bonus run. It learns only from closed runs and only from months before the one being checked, and it leaves out months with a net-swing flag found to be a real problem, an exception fixed at the source, a correction after the run, a statutory figure set by hand, and the months before a salary change. The payroll service works out every range; AI Centre never does the arithmetic.

From 3 clean closed runs, each unusual change in net pay on [Exceptions](/control-tower/exceptions) and each flagged person in a run's exceptions shows a line such as "Usual for this person: above range from 7 runs", with the usual range. The line explains the flag and changes nothing: no figure, check or flag. [Payroll check settings](/control-tower/loops/payroll-cycle/settings) counts how many people's usual pay is settled (6 or more runs), provisional (3 to 5), not yet learned, relearning after a salary change, or has moved. In chat, an administrator can ask for the same counts; a count under 5 is never given, and never a person or an amount.

Learning is off until it is switched on, every change of it is kept as a new version, and a leaver's learned range is deleted 3 months after their final pay closes. Their payslips are kept.

A group administrator switches it on per company in [Payroll check settings](/control-tower/loops/payroll-cycle/settings), which shows the mode and every change; any payroll administrator can switch it off, and each change is captured in the Audit loop's pack. A person's first and last month with the company, and any month with unpaid leave, absence or proration, are never learned from. While AI Centre's stop switch is on, nothing is learned or shown.

## The Payroll team

[Teams](/control-tower/teams), under Operations in AI Centre, shows the Payroll team that works these three loops: where each step of the month stands for each company, the team's people and their duties, and how much the team may do by itself. Every change still waits for a person.

[Efficiency](/control-tower/teams/efficiency) shows the team's people, as a group, beside its agents on the same kinds of work. Only people with the Workforce insights permission can see it; an administrator can grant it in Security Center › Roles.
