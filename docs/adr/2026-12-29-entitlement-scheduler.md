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
12. **A month of Daily Accrual is one line in the lists (D5),** through `lib/leave-credit-lines.ts`. The ledger keeps a row for each day,
    and every figure is added up from those rows.
13. **An administrator of some companies sees no totals of an automatic run,** which covers every company, and only the lines of the
    employees they manage.

## Switching it on

The job is in the resident scheduler (`scripts/scheduled-jobs.ts`, key `leave-entitlement`) and runs only where an operator adds
`--job leave-entitlement=every-minute` to that service. No unit, timer or installation changes with this release. While it is not
running, the section says so and shows no next execution. An account that uses it also keeps the monthly run for its other leave types.

## What to watch

- Daily Accrual writes a ledger row for each employee and day, about 1.1 million a year for 3,000 employees.
  `test/dea9ee30-daily-rows-balance-scale.test.ts` measures the balance reads with three years of them. If they miss the read budget, the
  days are added on the last day of each month instead, and when an application or a balance needs them; that changes D5 and goes back to
  the reporter first.
  **Measured on 29 Dec 2026** (3,000 employees, one daily type, 3.3 million rows; the same three years with monthly rows first):

  | Read | Monthly rows | Daily rows | Budget |
  | --- | --- | --- | --- |
  | Leave Details of one employee, one leave type open | 63 to 71 ms | 74 to 86 ms | 1,000 ms |
  | Leave Management, one leave type open | 305 to 336 ms | 321 to 347 ms | 1,000 ms |
  | Balances of one employee on the application form | 17 to 18 ms | 17 to 22 ms | 1,000 ms |
  | Slowest ledger statement on those screens | 18 ms | 19 ms | 50 ms |
  | **Analytics, leave balances of everybody** | 331 to 375 ms | **9,129 to 10,362 ms** | 1,000 ms, **missed** |
  | Scheduler, who has something due (background) | 1.0 to 1.2 s | 7.1 to 8.3 s | none |

  Analytics adds up every ledger row of everybody, twice on its page (balances, and granted and taken). The page's reads take 1.0 s with
  monthly rows and 19.0 s with daily rows. With 90 days of daily rows the balances take 0.8 s, with one year 3.2 s. Adding up each
  employee's days before the joins gives 2.5 s for three years, and an index that also holds the days 1.0 s, for each of the two reads.
  Neither meets the budget with room, so D5 is **open**: see the choice above.
- A code rollback leaves the new columns and the table unused. The monthly run of the previous build covers every leave type again,
  also one whose schedule is Disabled.
