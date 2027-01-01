# A leave type can add its entitlement by itself, and every run of Generate Entitlement is recorded one way

Date: 29 December 2026, D5 decided on 30 December 2026. Status: built on branch `claude/entitlement-scheduler-dea9ee30` for review (board a90db304, approved
revision 1, decisions D1 to D7; board dea9ee30, approved revision 1, decisions D1 to D10). Migrations 11070 and 11080. They are
released together. Not installed, and nothing is switched on by an installation. This record grants no deployment authority.

**Amended on 31 December 2026** by [the proration ticks](2026-12-31-leave-proration-ticks.md) (board 80f9d462): the section is on Leave Policy, beside
Earning Method, and turning it on without an employee group is saved as off instead of being refused.

## Context

Leave given up front was added only when somebody pressed Generate Entitlement. Annual Leave earned over the year was added on the 1st
of each month by `scripts/accrue-earned.ts`, for every account alike, and a day earned on 31 December could be missed. Recent
Generation Records listed only runs that finished, and called an employee who is not due anything "failed".

## Decisions

1. **One record for both kinds of run.** `leave_generation_run` says how a run was started, for which group and hour, and how it ended.
   `employees_failed` keeps its meaning (reached, nothing due) and is shown as Not Granted; `employees_errored` is new and is shown as
   Failed. Processed is always the three counts together. `lib/leave-generation-status.ts` is the one place that decides Completed,
   Partially Completed or Failed.
2. **A reason is a code.** `core/leave-generation-failure.ts` turns an error into one of four codes; the database takes a short word
   only. The error itself goes to the server log beside the run's reference, without its text where that may name somebody.
3. **An automatic run writes a line for a failure only.** Who got days is read from the ledger, whose rows carry the run's id from now
   on. A line for each employee, leave type and day would be millions a year. The index of those rows holds the employee too, so row
   security is answered inside it: with tenant and run alone, a page of 50 employees read the index entries of the whole ledger (66 ms
   with 1.4 million rows, 25 ms now). A run that writes 3,000 rows pays about 2 ms for it.
4. **The record is the claim.** It is inserted first, as Running, under a unique key of tenant, hour and employee group. Every batch
   checks in its own transaction that the claim is still its own. After ten minutes without a sign of life the next look takes the
   run over and finishes it.
5. **Nothing calculates leave but the two engines.** `core/leave-entitlement-scheduler.ts` plans with `planLeaveGeneration`, hands over
   with `leaveGenerationHandover`, and calls `openLeaveYear` and `accrueEarnedLeave`. It first asks both without writing, in set reads,
   and then writes only for employees with something due, five to a transaction. The engines answer such a question for an employee
   under review too (`prePass`); the write still refuses that employee, who is left out and recorded.
6. **Which leave types earn over the year is one question,** answered by `lib/leave-earning.ts` since board 54667f1a. The plan named
   `isEarnedAccrualType`; that now only means "is this Annual Leave".
7. **No row means never saved (D4).** `leave_type_schedule` is a table of its own, because a running generation compares the row of
   `leave_type`. Every leave type starts without a row and keeps the monthly run. After the first save, on or off, the monthly run
   leaves it alone. Duplicating a leave type does not copy the row. Until then the section says that the monthly run goes on.
8. **The scheduler looks every minute, not every hour.** The hour is still what HR chooses; a look with nothing to do is three small
   reads for all accounts together. It starts a run within a minute of the hour and after a restart.
9. **After downtime one run is made up: the latest hour, for its own date.** When a leave year ended meanwhile, its last day is added
   first, for leave types that earn over the year. A year end is looked for since the last complete run, at most 35 days before the last
   finished one. An hour that had passed when HR saved the settings is not made up. Whose last day is made up is judged **as of that
   day** (D3): who had joined that year by the New Joiners setting, its start and its runs, the others by the Existing Employees ones. So
   a missed night gives nobody more, or less, than the night itself would have. Last year's joiners are looked at in the Existing
   Employees run, before it opens the new year for them, or in the New Joiners run where Existing Employees is off.
10. **One employee never stops the others.** A refused batch is tried employee by employee, then leave type by leave type. When 25
    employees in a row are refused and nobody has been written, the fault is not theirs, and the rest are recorded without being tried.
11. **The system turns a schedule off, and says why,** when the leave type becomes Event / Lifetime Quota or No Balance, starts to
    follow Replacement Credit, or is made inactive. It never turns one on. Such a save of a leave type without
    a schedule costs no statement more than before: a statement it sends anyway answers whether there is one, and a save of the section
    shares the lock that those saves hold alone.
12. **The days of Daily Accrual are added at month end, and when somebody needs them (D5, decided on 30 December 2026: see below).**
    Leave is still earned every day. The run is nightly and asks both engines as always, but for a daily type it writes only on the last
    day of a month, on an employee's last day of service, on the first run after the schedule was turned on, and where a carry is to be
    cut to its limit. Missed month ends are made up like missed year ends, dated that month end. Somebody whose last day was recorded
    late is asked for as of that day, and nothing is added for a date after it. Only last days since the schedule was turned on count:
    whoever had left before gets nothing from it, as Generate Entitlement gives them nothing.
13. **An administrator of some companies sees no totals of an automatic run,** which covers every company, and only the lines of the
    employees they manage.

## Switching it on

The job is in the resident scheduler (`scripts/scheduled-jobs.ts`, key `leave-entitlement`) and runs only where an operator adds
`--job leave-entitlement=every-minute` to that service. No unit, timer or installation changes with this release. While it is not
running, the section says so and shows no next execution. An account that uses it also keeps the monthly run for its other leave types.

## How the days of Daily Accrual are added (D5)

**Decided on 30 December 2026: at month end, and when someone needs them for an application, instead of every day.** The approved plan
kept a ledger row for each day only while the balance reads stay inside the read budget (1,000 ms for a page, 50 ms for a statement),
and named adding once a month as the way out if they do not. They did not, so the plan's own fallback is used. The owner agreed to it,
also for the reporter.

**What was measured** on 29 Dec 2026, in two runs (52549338947 and 52557206460): 3,000 employees, one daily type, three years, 3.3 million
daily rows (924 MB, 1.1 million more each year), beside the same three years with monthly rows (108,000 rows). HR's own rights, with
row security. Large scans ran about 1.6 times slower in the second run than in the first, so compare figures inside one run only. Bold:
over 1,000 ms. The scheduler has no page budget; it works in the background.

| Read | Monthly rows | Daily rows |
| --- | --- | --- |
| Leave Details of one employee, one leave type open | 63 to 71 ms | 74 to 86 ms |
| Leave Management, one leave type open | 305 to 336 ms | 321 to 347 ms |
| Balances of one employee on the application form | 17 to 18 ms | 17 to 22 ms |
| Slowest ledger statement on those screens | 18 ms | 19 ms |
| Leave Management, Leave History of one employee | 334 ms | **1,940 ms** |
| Analytics, leave balances of everybody | 325 ms | **15,796 ms** |
| Analytics, used and granted | 327 ms | **16,074 ms** |
| Analytics, whole page (first run) | **1,005 ms** | **18,971 ms** |
| Analytics export, carry forward of everybody | **1,083 ms** | **4,362 ms** |
| Leave liability | 690 ms | **1,904 ms** |
| Employee Balances, the list of all companies | 944 ms | **7,822 ms** |
| Entitlement table, days given in its time | 465 ms | **15,716 ms** |
| Entitlement table, carry compared | 400 ms | **3,626 ms** |
| A leave type changed to No Balance, who has a balance | 442 ms | **8,354 ms** |
| Leave B/F import, preview of 1,000 lines | 226 ms, 18 MB | **3,058 ms, 402 MB** |
| Leave Balance Import, preview of one line | 446 ms, 99 MB | **4,735 ms, 1,031 MB after one year**; three years not run |
| Generate Entitlement, preview for 3,000 employees | **2,646 ms** | **14,927 ms** |
| Generate Entitlement, release check of 3,000 employees | 196 ms | **10,486 ms** |
| Scheduler, who has something due (background, first run) | 1.0 to 1.2 s | 7.1 to 8.3 s |

HR's screens for one employee hold the budget in the tabs listed first. Leave History, the list of Employee Balances and Analytics do
not. The Analytics export and page sit at the limit with monthly rows already, and the preview for 3,000 employees is over it; that is
how they are today.

**Rejected**

- **A ledger row for each day,** as first built: the figures above.
- **Daily rows and a table of totals beside the ledger.** Totals for each employee and leave type help only reads of today's balance.
  Totals for each month (117,146 rows) answer more, but the Analytics page still takes **1,153 ms** and leave liability **2,350 ms**. And
  they are a second place for a figure that has one owner: two writers that do not hold the employee's lock wait for each other, and one
  of them is refused when they touch two employees in opposite order.
- **Daily rows and an index that also holds the days** (100 MB a year), with the two Analytics reads written better. The page passes 1,000
  ms after about 9 months with the index and about 4 months without (calculated), and the other reads of the table stay as slow.

**What follows from it**

- **An application that needs the days gets them.** `daysNotAddedTx` (core/leave.ts) is asked by the submission, an edited application,
  Emergency Leave, the final approval and, without writing, by the preview. It runs only when the balance does not cover the days and the
  type is daily with its schedule on: the engine, for this employee and type, as of today. It stands before days beyond the balance become
  unpaid. A refused application takes its row with it. Everybody else pays nothing: whether the schedule is on is a column of the
  statement that reads the leave type anyway.
- **The engine can run inside its caller's locks,** for this one question. The accrual takes the exclusive Access lock; an application
  holds the shared one, and two applications asking for more would wait for each other. The option is not exported, and before it writes the
  engine checks that this very transaction took the employee's lock (`assertLeaveDependenciesOwnedTx`).
- **Reading never writes.** Every balance and list shows the days added so far, up to one month's share low. HR's details of an employee
  name the next credit date, and the employee's own view of a leave type says how much was earned since and when it is added.
  The employee group that decides it is the one on the day of the credit: a joiner of this year is an Existing Employee from 1 January on,
  so with only New Joiners ticked no credit follows 31 December.
- **Generate Entitlement is as it was** and adds up to its own day. The engine adds what is earned to a date less what the leave year
  holds, so the year comes to the same whoever adds, and however often: with 16 days a year 7.93 on 30 June and 9.29 on 31 July, with or
  without Generate or an application in between. On a day the scheduler adds something, it adds what Generate would.
- **A table or grade change** brings the employee up to that day through the recalculation of today. **Annual Leave moved to Full
  Entitlement during a month** counts as opened, so the days since the last month end would be lost: the card tells HR to run Generate
  Entitlement first. **A balance import or a manual adjustment** adds what HR types: during a month HR counts the days not added yet.

**Known gap, not part of this item:** the unused leave that payroll suggests for a month's leavers is read from the balance. A draft made
before somebody's last day is up to one month's share low, as it is with the monthly run today.

`test/dea9ee30-daily-accrual-balance-scale.test.ts` holds the balance reads to the budget with monthly rows and the parts added for
applications: three years for 3,000 employees, with a row for each month end and, in every second month, a second row for an
application. Analytics, leave balances of everybody, then takes 296 ms (193 ms with month ends only), and Leave Management of one employee
stays at the same statements. An application whose balance covers it takes 21 ms and 21 statements, one that needs the days 45 ms and 38.

**Found on the way, not part of this item:** an approval looks up ledger rows by leave application without an index. With 3.3 million rows
it takes 202 ms, and 91 ms with one.

## What to watch

- A code rollback leaves the new columns and the table unused. The monthly run of the previous build covers every leave type again,
  also one whose schedule is Disabled.
