# Any benefit effective date, for every current employee (board 52307561)

Date: 28 December 2026. Status: on branch `claude/benefit-date-any-date-52307561`, for review. One migration,
`10810_leave_benefit_date_any_date`. The approved plan's decisions D1 to D6 are used as written. This record grants no deployment
authority.

It amends [Leave can follow a benefit effective date of its own](2026-12-26-leave-benefit-date.md): it replaces decision 14 (the last
date is the end of the next leave year), the condition in decision 7 (a corrected start ends a date that is now before it), and the
consequence that the rule needs the earlier grade. Everything else there stands, the unticked rule first of all.

## Context

The box refused a date before the current Job Grade started and one after the next leave year. It was off for an employee with one Job
Grade, with none, or whose earlier grade was not recorded. HR enters the date that is in the employee's letter, and a letter may name
any of these. The card then had no way to hold what was agreed, and no clear way to say that it makes no difference.

## Decisions

1. **Any calendar date is accepted, and only an employee who has left is refused.** From year 0001 to 9999, which is what a date in this
   product can be. The date decides which table counts on which days. It never changes years of service, which count from the Group Join
   Date, and it never brings back an old version of a table: the earlier grade's table is the one in force now.
2. **The kept grade follows the date** (`leaveBenefitDatePeriodTx`). A date in the current Job Grade period keeps the grade of the period
   before it, as it always has. An earlier date keeps the grade the employee was in on the day before the date, so with several past
   grades the date decides which one. Away and back to the same grade keeps that same grade, and the two tables give the same days.
3. **A date that keeps nothing is a row of its own kind, and no engine sees it.** One Job Grade, none, an earlier grade that was not
   recorded, or a date on or before the day the employee joined: `kept_grade_id` is null. The row is *in use*, so the card shows the
   tick, the date and the history. It never *counts*. Without that rule it would not be harmless: the kept side of the rules, asked with
   no grade, answers with a leave type's default table. So `kept_grade_id is not null` is part of what counting means in all four places
   that read the live rows for days (`countsForEmployment`, `core/own-leave-inputs.ts`, `core/entitlement-coverage.ts`,
   `core/leave-benefit-date-reached.ts`), and `test/leave-benefit-date-no-effect-52307561.test.ts` compares every reader of the table with
   an employee who has no row. A database rule refuses a kept grade without a current one.
4. **Such a save posts nothing.** It neither gives nor corrects a day, and it does not repair a balance that differs for another reason.
   Replacing a date that did count, or taking it away, puts the balance back to the ordinary rule as before.
5. **The service says why nothing differs** (`noDifference`), in this order: no Job Grade; one Job Grade; the date is on or before the
   first day of the leave year; on or before the Group Join Date; the earlier grade was not recorded; both tables give the same. The card
   puts it into words. Each box also names the date it follows.
6. **Two dates never share a fingerprint**, whether or not they keep a grade: the date itself is in it. Ticked or not is what the row
   says and no longer depends on a kept grade.
7. **A correction of Employment History keeps the date**, also when it is now before the start of the Job Grade, with the start and the
   kept grade of the corrected history. Another current Job Grade still ends it.

## Consequences

- Nobody's leave changes on release. The migration drops one condition and two NOT NULLs and adds one condition, without a backfill:
  every existing row has both grades and goes on counting.
- Before a rollback of the web code, live rows without a kept grade have to be ended (`ended_kind = 'unticked'`): the code before this
  change reads them as rows that count. The note is in the migration as well.
- A date years ahead leaves the earlier table in force until then. The nightly step corrects the balance on the day, as for any date to
  come, and leave years opened in between are opened on the earlier table.
- The parts of the card that scroll have a wider, darker bar for as long as there is more to read, and can be reached and scrolled with
  the keyboard (`components/ui/scroll-region.tsx`). No other screen changed.
