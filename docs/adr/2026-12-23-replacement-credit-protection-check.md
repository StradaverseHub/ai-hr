# Replacement Credit: the overtime-law check answers the same for every approver

Date: 23 December 2026. Status: built on branch `claude/replacement-credit-protection-cc6006e7` for review. Board cc6006e7,
protection fix. Migration: `10550_replacement_credit_protection_check` (journal index 13950, given by the release
coordinator). Not installed. This record grants no deployment authority.

## Context

An employee whose monthly wages are at or below the Employment Act First Schedule ceiling is entitled to overtime pay. A
Replacement Credit may take its place only when the company allows it and the employee has agreed, and an unused credit is
then paid out, never lost (ADR-0033).

Three copies of the check compared the salary with the ceiling: when a credit is banked (`core/toil.ts`), on HR's Add form
(`core/toil.ts`) and when an employee asks (`core/replacement-request.ts`). Each read the salary under the caller's own row
security. A line manager may not read a salary, and a salary that could not be read counted as "above the ceiling". So when
a line manager granted a credit from the roster, approved a request, or approved an attendance correction that grants one
automatically, the company setting, the agreement and the conversion to pay were all skipped. An employee with no salary on
record was treated the same way for every caller, HR included.

`test/replacement-credit-protection-cc6006e7.test.ts` proved this before anything was changed: 8 of its 12 cases failed.

## Decisions

1. **One owner.** `core/first-schedule-protection.ts` answers `protected`, `above_ceiling` or `unknown` for one employee on
   one date. The three copies are gone. No other code compares a salary with the overtime ceiling to decide a credit. (The
   expiry sweep still reads salaries to work out what an unused credit is worth; it runs as HR and is a different question.)

2. **The database answers in one word.** `app.first_schedule_standing(employment, ceiling, date)` runs as its owner and
   returns the word only. No amount leaves the database, so none can reach a result, an error, an event or a log.

3. **Who may ask.** HR for the employee's company, the employee, their current Direct Superior, the superior's active
   stand-in when the cover includes credit requests or attendance corrections, and an attendance approver inside the
   transaction of their final decision for that date. Seeing the employee is not enough. Everyone else gets NULL, the same
   answer as for an employee who does not exist or belongs to another customer, and the service treats it as `unknown`.

4. **The ceiling cannot be used to find the salary.** The country pack decides the ceiling in force on the date and passes it
   in, because the built-in figures live in the pack and not in the database. A caller free to pass any figure could find the
   salary by halving, so the function answers only for a published ceiling: a tenant ruleset or overtime override in effect,
   a signed statutory pack, or the pack's built-in figure. A test compares that figure with the pack. If the pack gains a new
   built-in figure without a migration, credits are held; none is granted by mistake.

5. **`unknown` holds the credit.** The roster, HR's Add, an employee's request and an approval are refused. HR for the
   employee's company reads "No current salary on record. Add it, then try again."; everyone else reads "Credit not
   available. Contact HR." An automatic credit is skipped: the attendance is still approved and its overtime stays payable.
   My Leave no longer offers the request to such an employee. The phone app receives `not_eligible`, because installed
   versions accept only the reasons they already know.

6. **No existing credit is changed.** `scripts/list-credits-without-overtime-check-cc6006e7.sql` lists, read only and for one
   tenant, the credits recorded as not protected although the salary was at or below the ceiling or missing. HR decides each
   case. Nothing runs it automatically.

Unchanged: the company settings, "Lapse", the automatic credit setting, the agreement step, and which salary row counts (the
open one, basic plus fixed allowance).

## Consequences

- A manager now meets the refusal, the agreement question and the compliance warning that HR already met. These say that the
  employee is within the First Schedule, which tells a manager that pay is at or below the ceiling. That is needed to record
  the agreement, and it is the same thing the overtime rules already imply. The amount stays private.
- Employees with no salary on record, for example new joiners, earn no credit until HR adds one.
- An automatic credit skipped this way is not granted later by itself. Once the salary is added, HR or the manager grants it.

## Rollback

`DROP FUNCTION app.first_schedule_standing(uuid,numeric,date);` after the previous application release is back. The previous
release does not call the function, so it can also stay. Rolling back the application brings the fault back.

## Addendum (26 December 2026, board 29246f3d revision 3, point 4, on hold for HR)

`protected` now has one answer in every company: the overtime is paid and no credit is granted instead. The company setting and
the agreement asked at each grant are gone. See section 12 of `docs/adr/0033-leave-in-lieu-toil.md`.
