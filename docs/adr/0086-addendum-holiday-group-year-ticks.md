# ADR-0067 / ADR-0086 addendum: a Holiday Group is the holidays ticked for each year

> Decision record at its recorded date; implementation/status observations are historical. Verify current source and later amendments. [Branch/release policy](../REPOSITORY-AND-ENVIRONMENTS.md) governs operations.

- **Status:** Accepted by the owner on 21 December 2026 (board item `66b9acc6`, Stage 2, decisions D1–D3).
- **Date:** 2026-12-21
- **Amends:** [ADR-0067](0067-location-holiday-calendars.md) §(a) (`holiday_group.archetype`) and the July 2026 Holiday
  Group set-up decision kept by item `66b8f5a8` (Kind, Member States and Parent Group stay on the group so Malaysian
  state holidays apply automatically, with R18 `a519a96e` inheritance). [ADR-0086](0086-retiring-location-holiday-calendars.md)
  is unchanged: a work site is still no input to holiday resolution.
- **Built as:** `core/holidays.ts` (`originalCalendarForYear`, `effectiveHolidayState`, `holidayCalendarCoverage`),
  `core/leave.ts` (`readLeaveHolidayWarningWindows`), migration `10320_holiday_group_year_ticks` (PROVISIONAL number),
  `core/holiday-group-year-ticks.ts`, the read-only rehearsal `core/holiday-group-year-rehearsal.ts` /
  `scripts/rehearse-holiday-group-year-ticks.ts`, the group form and list, and the Holidays dialog's group offer.
  Built is not installed or accepted.

## 1. What is reversed

Until now a Holiday Group's employees received the group's **automatic** holidays — the National gazette plus the
gazette of its Member States (Kind Standard or Extended), nothing automatic for Kind Custom, and a linked group took its
parent's Kind, states and days live — **plus** whatever HR had ticked. HR asked for the group to be a calendar they
pick year by year. The July 2026 decision to keep Kind, Member States and Parent Group on the screen is reversed:

1. **A saved year is its ticks.** For an employee whose calendar is a group, a year in which the group itself has at
   least one ticked holiday of the employee's country is exactly the ticked holidays plus the group's own extra days
   (`holiday.holiday_group_id`). The parent is not read for that year.
2. **A company-wide calendar still comes first.** If the company has company-scoped holidays in the year (Step 1), they
   replace the gazette as before, and the group adds its own extra days and its ticks, as the old rule did. For a group
   whose stored Kind is Standard or Extended only the ticks that are themselves company- or group-scoped count: its
   gazette was written in as ticks by 10320 and must not reach through a company calendar. A stored Custom group never
   had gazette written in, so all its ticks count, exactly as before.
3. **The screen no longer has Kind, Member States or Parent Group.** The columns stay (nothing is deleted) and the
   service still accepts them from other callers; the screen's create and update actions do not pass them.

## 2. Rule 9 (D1): a year the group has not saved

A year with no tick from the group keeps the pre-Stage-2 resolution unchanged: the stored Member States, Kind and
Parent Group. A group created on the new screen stores none (Kind Standard, no states, no parent), so its unsaved years
give National holidays only. The group page says, on each such year, "Not set up yet: employees follow …" with the rule
in words, and the Holiday Groups list counts, per loaded year from this year on, the groups that have not set it up and
the employees whose calendar today is one of them. This keeps employees from silently losing state holidays when a new
year's gazette is loaded and nobody has saved the year yet.

## 3. D2: linked groups

Migration 10320 copies a linked group's current calendar — its parent's gazette states and Kind, the parent's ticks
and extra days, and its own — in as the child's own ticks. From the first saved year on, changing the old parent no
longer changes the child. An unsaved year still follows the parent (rule 9).

## 4. The switch must change nobody's holidays

Migration 10320 writes, for every group and every year whose public holidays are loaded (or that the group already ticks
into), the holidays the group gives today, as ticks: one set-based `INSERT … SELECT … ON CONFLICT DO NOTHING`, with the
0547 `replacement_holiday_dirty` row trigger held for the insert (it would re-queue every employment of the tenant once
per inserted row although no calendar changes; the 10230 precedent). The SELECT lives once, in
`core/holiday-group-year-ticks.ts`, and the migration carries it verbatim (a test pins that).

Before the migration is applied anywhere, the read-only rehearsal resolves every employment's calendar over every year
holding a holiday row twice through the one resolver — as it is, and with the migration's rows overlaid on the tick
reads under the new rule — and reports the differing employment-years. Any difference stops the switch. Known source
of a difference, which the rehearsal would count: an employee of a company with a company-wide calendar whose Standard
or Extended group had a gazette row ticked by hand (before, the tick reached through the company calendar; after, it
cannot be told apart from a written-in one, so it does not).

## 5. The s.60D guard agrees

`effectiveHolidayState` also returns the years the employee's group has saved (`tickedYears`). The leave submit guard
(`readLeaveHolidayWarningWindows`) skips those years: their calendar is not the gazette, so "fewer than 11 gazetted
holidays loaded" no longer describes it. The group page carries the s.60D warning per year instead (fewer than 11
public holiday dates ticked), as a warning, never a refusal. `holidayMemoKey` is unchanged: the new reads depend only on
the group, which it already keys.

## 6. Adding a holiday later

A holiday added to a year that groups have saved reaches their employees only if ticked into them. The Holidays dialog's
Add therefore lists the groups with ticks in that year and country, pre-ticked for a National holiday and for a state
holiday where the group already ticks one of its states that year; HR can change any box. `createHoliday` writes the
ticks in the same transaction through `addGroupHolidaysTx` (`setGroupHolidaysTx`: same locks, checks and event).

## 7. Not decided here

The Malaysia holiday load (`0c726f32`) still ticks its rows into the groups an administrator chooses, by each group's
stored states; saying in its finish message how many groups still need the new year saved is a follow-up.
