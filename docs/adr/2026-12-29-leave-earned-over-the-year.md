# Any leave type may earn its days over the year (board 54667f1a, first of two parts)

Date: 29 December 2026. Status: built for review. Replaces the "Annual Leave only" rule of board item 3de1453a (r299), which is
repeated in decisions 3 and 5 of [Leave Cycle and Credit on day](2026-12-17-leave-cycle-and-credit-day.md).

## Context

r299 let only Annual Leave earn its days over the year. One question, `isEarnedAccrualType`, answered both "is this the Annual
Leave" and "does the credit run visit this type". The approved plan of 54667f1a reverses the second half (D1) and asks HR to confirm
a warning for four kinds of leave (D2). The rest of that plan (Balance Deduction Source, Duplicate Leave Application, Allowed
Duration, Override, notice, Application Limits, D3 to D8) is a second pull request.

## Decision

1. **Two questions, two owners.** "Is this the Annual Leave" stays `isEarnedAccrualType` (core/leave.ts), role first, seeded code
   for a row without a role. It decides the one Annual Leave, a joiner's share of days given up front, the statutory minimum, carry
   forward by code, encashment and leaver figures. "May this type earn, and does it" is `lib/leave-earning.ts`: `earningRefusedFor`,
   `earnsOverYear`, `earningNotInUse`, `creditRunCovers`, `earningNeedsConfirming`. The screen, the save, activation, the credit run,
   Generate Entitlement and its preview, the recalculation, balances, the leave benefit date, the explanations and the health checks
   all ask it.
2. **Where days are not earned over a year (D1)** Monthly, Daily and last-day Yearly Accrual are refused: Event / Lifetime Quota, No
   Balance, a type that follows Replacement Credit, a type that uses another type's balance. The service refuses in both directions:
   an earned method on such a type, and such a setting on a type that earns. Annual Leave is never refused here.
3. **Medical, Hospitalization, Maternity and Paternity Leave (D2)** need HR's confirmation each time an earned method starts. The
   confirmation names the method, so one given for another method, or an older page that never showed the warning, is refused. The
   change record says that the warning was confirmed.
4. **A method nobody chose does not start.** A type that is not the Annual Leave may hold an earned method from before r299: no run
   ever credited it. Migration 10940 adds `leave_type.earning_changed_at`, the time HR last moved a type between days given up front
   and days earned over the year. It is empty for every existing row, and an earned method on such a type counts only when it is set.
   Until HR chooses a method on the Earning Method card, the type behaves and reports exactly as before ("not in use"). An older page
   or a save that only posts the stored method back does not start it. Annual Leave never reads the column.
5. **Changing the method in mid year.** Days already given in the current leave year count towards the new method.
   - Given up front to earned: the ledger rows created before `earning_changed_at` are the days given ahead. In a leave year that
     starts on 1 January they lie inside it. In one that starts later (Anniversary Year), the part of them that is for the time after
     its start counts there, so nothing is earned on top of it before 31 December, and it is not cut as last year's.
   - Earned to given up front: the next Generate Entitlement adds the rest of the year.
   - Between two earned methods: the run adds only what the new method has earned beyond what was given.
   - Nothing is taken back because a method, a table or a corrected join date has earned less by now. The run waits until the year
     has caught up, and a recalculation corrects only what is above one year's entitlement or dated after the last day of service.
   - Annual Leave keeps the rules it had: a year that is open stays open when it moves to Full Entitlement, and a recalculation after
     a profile change can take back days given ahead.
6. **Saving starts no run.** The next Generate Entitlement, scheduled run or recalculation uses the method. (Run Earned Accrual, which stood
   here too, left the product on 2 January 2027: see the amendment.)
7. **The card.** The four methods of the mock-up are offered on every leave type. Full Entitlement and Yearly Accrual on the 1st day
   of the leave year are the same thing and store the same value, which opens as Full Entitlement (until 31 December 2026, see the amendment). The Annual Leave switch no longer
   decides which methods are offered, and switching it off keeps an earned method where D1 and D2 allow it. The switch left the screen on
   31 December 2026 ([proration ticks](2026-12-31-leave-proration-ticks.md)).
8. **Duplicate** copies the earning method. One that is not in use is left to choose, as before.

## Rules chosen where the plan is silent

These follow Annual Leave unless a line says otherwise.

- Parts and rounding: the same kernel (`earnedToDateFor`) with the type's own Credit on day and Earned to Date rounding.
- Joiner: Monthly counts from the month of joining, Daily from the day. Yearly Accrual on the last day gives a joiner of any type but
  Annual Leave the whole year, because a joiner is given these types in full up front too.
- Leaver: leave other than Annual Leave is earned up to the last day of service and not after it. Annual Leave still counts days
  after it, a known gap that is proposed separately and is not extended to other types.
- Who earns: a type that is not Annual Leave is credited only to employees its "Who is eligible" rules select, as when it is given up
  front.
- Leave cycle: Calendar Year and Anniversary Year as for Annual Leave. The up-front first year of Anniversary to Calendar stays with
  Annual Leave (code `ANNUAL`) and other types earn their part of that year.
- Carry forward and Maximum Balance: the type's own settings, as for days given up front. A type with no carry forward and Yearly
  Accrual on the last day is credited on the last day and cut on the next one, as Annual Leave is.
- Days HR adds by hand, by Leave Adjustments or as brought forward are extra, as they are when the leave is given up front: they are
  not counted as this year's entitlement. The opening days an employee import gives are entitlement and count.
- Legal minimum: not worked out for more types. D2's warning tells HR to check it.

## Consequences

- No balance changes at release, and Annual Leave keeps every figure and the same reads. Generate Entitlement says "earned Annual
  Leave" as before while only Annual Leave earns in the run, and "earned leave" once another type does.
- The credit run reads who a leave type is for only when a type other than Annual Leave earns: one read for the run or batch, none per
  employee.
- The previous build ignores the column. While it runs, a type other than Annual Leave with an earned method is reported and not
  credited, as before; no day is given twice when the new build returns.
- Before release, on staging and on production, count without names the leave types that hold a method nobody chose, active and
  archived apart. The statement only reads, and works before and after the migrations of this release:

  ```sql
  select count(*) filter (where t.archived_at is null)::int as active, count(*) filter (where t.archived_at is not null)::int as archived
  from public.leave_type t
  where t.accrual_method::text like 'earned%'
    and case when coalesce(t.role, '') <> '' then t.role <> 'annual' else upper(coalesce(t.code, '')) <> 'ANNUAL' end
    and coalesce(t.year_cycle_override, '') <> 'event'
    and coalesce(to_jsonb(t) ->> 'entitlement_type', '') <> 'none'
    and coalesce(to_jsonb(t) ->> 'follow_replacement_credit', 'false') <> 'true'
    and t.balance_source_type_id is null
  ```

  Zero asks for nothing more. Otherwise HR is told that these leave types stay "not in use" until HR chooses a method on the Earning
  Method card. Run it as a role that sees every account: under row security it counts one account only.

## Amendment, 31 December 2026 (board 54667f1a, revision 2): three methods

Full Entitlement was a second name for Yearly Accrual on the 1st day of the leave year. The card offers Monthly, Daily and Yearly
Accrual, in that order. Leave given up front opens as Yearly Accrual with Credit on "1st day of the year", and a save re-posts the
stored value verbatim (NULL, `none` or `grant_on_hire_prorated`), so no stored value, calculation or balance changes and there is no
migration. Where days are not earned over a year, Yearly Accrual on the 1st day is the one choice left. The generation lists and the
run log say "Yearly Accrual on the 1st day of the year". "Full Entitlement" on Employee Balances is a figure, not a method, and stays.

## Amendment, 2 January 2027 (board ea0042b0): Run Earned Accrual is removed

Leave Settings > Run Earned Accrual is gone; its address opens Generate Entitlement after the same administrator check. Earned days are
added by Generate Entitlement (by hand, or by the Automatic Entitlement Scheduler), by the monthly run `scripts/accrue-earned.ts` where
an installation has it switched on, and by an application that needs days already earned. All of them call `accrueEarnedLeave`, which
did not change.

What the page did and no screen does now: a preview with its file, days ahead for a whole future year, and days for a past year after
the next one has started.

An employee who joined and left in the same leave year is in neither of the two dated selections of a run, so until now Generate
Entitlement left them out. A run whose employees HR picks by name includes them, and asks the earned accrual for each of them as at
their own last day of service, which is the date their entitlement table is read on. Runs by filters, by entitlement tables and by the
scheduler select as before. Proven in `test/ea0042b0-generate-covers-run-accrual-db.test.ts` (the same rows as the removed run) and
`test/ea0042b0-joined-and-left-db.test.ts`.
