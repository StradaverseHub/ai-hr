# A leave type can add its entitlement by itself, and every run of Generate Entitlement is recorded one way

Date: 29 December 2026. Status: built on branch `claude/entitlement-scheduler-dea9ee30` for review (board a90db304, approved
revision 1, decisions D1 to D7; board dea9ee30, approved revision 1, decisions D1 to D10). Migrations 11070 and 11080. They are
released together. Not installed, and nothing is switched on by an installation. This record grants no deployment authority.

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
   on. A line for each employee, leave type and day would be millions a year.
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
    follow Replacement Credit, or is made inactive. It never turns one on.
12. **A month of Daily Accrual is one line in the lists (D5, open: see below),** through `lib/leave-credit-lines.ts`. As built, the ledger
    keeps a row for each day, and every figure is added up from those rows.
13. **An administrator of some companies sees no totals of an automatic run,** which covers every company, and only the lines of the
    employees they manage.

## Switching it on

The job is in the resident scheduler (`scripts/scheduled-jobs.ts`, key `leave-entitlement`) and runs only where an operator adds
`--job leave-entitlement=every-minute` to that service. No unit, timer or installation changes with this release. While it is not
running, the section says so and shows no next execution. An account that uses it also keeps the monthly run for its other leave types.

## Open: how the days of Daily Accrual are added (D5)

As built, Daily Accrual writes a ledger row for each employee and day, about 1.1 million a year for 3,000 employees. The plan keeps this
only while the balance reads stay inside the read budget (1,000 ms for a page, 50 ms for a statement). They do not, so **D5 is open and
goes back to the reporter.** None of the three ways out below is built.

**Measured on 29 Dec 2026** in two runs (52549338947 and 52557206460): 3,000 employees, one daily type, three years, 3.3 million rows
(924 MB), beside the same three years with monthly rows (108,000 rows). HR's own rights, with row security. Large scans ran about 1.6
times slower in the second run than in the first, so compare figures inside one run only.
Bold: over 1,000 ms. The scheduler has no page budget; it works in the background.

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

So not only Analytics misses the budget. HR's screens for one employee hold it in the tabs listed first, but not in Leave History, and
the list of Employee Balances does not. With monthly rows the export (1,083 ms) and the Analytics page (1,005 ms) already sit at the
limit, and the preview for 3,000 employees is over it; that is how they are today.

A night on which 2,943 employees get a row takes about 83 s in short batches (median 114 ms), measured with three years of daily rows.

**The three ways out**

- **A. Add the days once a month** (recommended to the owner, not decided): on the last day of each month and of the leave year, on an
  employee's last day of service, and at once when an application needs them. This is the fallback that the plan named. The ledger stays
  the size it has with Monthly Accrual, so every read stays about where it is with monthly rows. It changes D5: between two month
  ends a balance shows the
  days added so far.
- **B. Keep daily rows and a table of totals beside the ledger.** Not recommended.
  - *Totals for each employee and leave type* (6,021 rows, 1 MB) bring the balances to 40 ms and the Analytics page to 516 ms. They help
    only reads of today's balance. Every read above that needs a date, a year or the rows themselves stays as slow as it is.
  - *Totals for each month* (117,146 rows, 20 MB) answer more of them (balances 345 ms, carry forward 70 ms, the scheduler's question
    1,337 ms), but the Analytics page takes **1,153 ms** and leave liability **2,350 ms**, both over the budget.
  - Keeping them costs little: a night 85.0 and 85.5 s against 83.0 and 84.8 s without, an approval 202 and 199 ms against 199 and 202
    ms, and no difference from the ledger after all writes. But they are a second place for a figure that has one owner. Two writers
    that do not hold the employee's lock wait for each other, and one of them is refused when they touch two employees in opposite
    order.
- **C. Keep daily rows and only write the two Analytics reads better.** Not recommended: it puts the problem off. Added up for each
  employee before the joins, the two reads take 824 and 893 ms after one year, 1,629 and 1,750 ms after two. With an index that also
  holds the days (100 MB for each year) they take 361 and 400 ms, then 688 and 810 ms.
  After three years the first run gave 2.5 s for each read, and 1.0 s with the index. The rest of the page takes about 440 ms, so the
  page passes 1,000 ms after about 9 months with the index and about 4 months without (calculated). The other reads of the table stay.

`test/dea9ee30-daily-rows-balance-scale.test.ts` holds the balance reads to the budget. It fails on Analytics until D5 is decided.

**Found on the way, not part of this item:** an approval looks up ledger rows by leave application without an index. With 3.3 million rows
it takes 202 ms, and 91 ms with one.

## What to watch

- A code rollback leaves the new columns and the table unused. The monthly run of the previous build covers every leave type again,
  also one whose schedule is Disabled.
