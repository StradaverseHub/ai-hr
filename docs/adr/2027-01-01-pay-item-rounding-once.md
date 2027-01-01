# A pay item's calculated amount is rounded once, by its own Rounding

Date: 1 January 2027. Status: built on branch `claude/pay-item-rounding-80728604` for review (board 80728604, approved plan
revision 1, decisions D1 to D3). No migration: `pay_component.rounding_method` is text without a check constraint. Not
installed. This record grants no deployment authority.

It replaces the rounding part of [ADR-0035](0035-payroll-config-pay-component-completion.md) (1A, #15).

## Context

Three functions turned a calculation into money and disagreed. Two of them rounded to the nearest sen first and then again by
the method, so Round down paid RM2.00 for 1.99999999 and Nearest RM paid RM101.00 for 100.4996. "Exact (no rounding)" gave the
nearest sen. Overtime posted at an hourly or daily rate ignored the setting, and a transaction priced by the item's own
calculation was saved to the nearest sen and paid by the setting, so the saved and the paid amount could differ.

## Decisions

1. **One function.** `roundPayItemAmount` in `lib/pay-item-rounding.ts` is the only place a pay item calculation becomes ringgit
   and sen: the run, saved formulas, back pay, ORP totals, entered and imported transactions, overtime, attendance deductions,
   the rule preview and the formula test. It works in exact decimals, multiplies by the paid days before it divides by the days
   of the month, settles the noise of a binary number at 8 decimals, and applies the method once.
2. **Six methods, in the order of the list.** Exact cuts after two decimals, toward zero. Nearest cent is what Exact used to do.
   Nearest 5 Cents is new. Nearest RM, Round up and Round down give whole ringgit. Exactly halfway moves away from zero.
3. **An unknown value is refused** (`invalidRounding`, `UnknownRoundingMethodError`). Reading it as Exact would pay another amount.
4. **A saved one-off amount is final.** It is rounded when it is priced and paid as saved (`settled`). An amount a person typed is
   paid as typed, whatever the item's Rounding. Recurring amounts still follow the item in the run.
5. **Changing an item's Rounding re-prices its system-priced rows in an open run.** Each run works the price out again and writes
   the row when the amount differs. The pricing mark (`pricing_ref`) stays the hash of the rule: the amount already shows the
   change, and a new hash would rewrite every marked row once for nothing.
6. **The legal minimum for overtime is compared to the nearest sen under Exact** (`payItemAmountForMinimum`). The minimum is itself a
   rounded figure, so pay at exactly the legal rate would otherwise be refused for the part of a sen that Exact drops. Every
   other method is compared with what it pays.
7. **Closed months keep their amounts.** Back pay and a second run of the month recognise an amount saved under the old rule
   (`payItemAmountBeforeSingleRounding`). That function never decides what is paid.

Basic Salary, EPF, SOCSO, SKBBK, EIS, tax and the company's rounding of total pay keep their own owners.

## Rollback

Code from before this record does not know `nearest_cent` and `nearest_5_cents` and would read them as Exact. Before a rollback,
set items on those two methods to another one.
