# The minimum days per application decides which durations a leave type allows, and three settings leave the screen

Date: 29 December 2026. Status: built on branch `claude/leave-policy-screens-54667f1a` for review (board 54667f1a, approved
revision 1, decisions D3 to D8; the second of two parts, the first being the earning methods, D1 and D2). Migration 10950.
Not installed. This record grants no deployment authority.

## Context

Two settings said how short an application may be: the ticks under Allowed Durations and "Minimum days per application". They
could disagree, for example half days ticked beside a minimum of 1 day, and then an employee could choose a half day that was
always refused. Leave Policy and Application Rules also held three settings the reporter found hard to explain and asked to
remove: Balance Deduction Source, Duplicate Leave Application and Override Leave Application. One rule of the last one is in
real use: offering Emergency Leave when an application comes too late.

## Decisions

1. **The minimum says it alone.** A minimum above 0.5 day allows full days; 0.5 day allows full days and half days; no minimum
   allows full days, half days and hours. `lib/leave-durations.ts` is the one place that turns a minimum into durations. The
   form, the preview, submission, edit, resubmission, applying on behalf, the half day on the first or last date, the assistant
   and the mobile app all ask it. No statement was added to any of them: the minimum is read where the durations were.
2. **A minimum between two steps cannot be stored.** Migration 10170 takes steps of 0.5 from 0.5 up. Should one arrive all the
   same, up to 0.5 answers as 0.5 and above 0.5 answers as 1, so nobody is offered a choice that is then refused.
3. **A full day on a half-day shift counts as 1 day against a minimum of 1 or less.** It may be charged 0.5 day, but it is the
   shortest full-day application there is, and such a minimum only says "full days". A minimum above 1 compares the days
   charged. Emergency Leave is never refused for the minimum, as before; there it only decides what is offered.
4. **`leave_type.durations` is no longer a setting.** Every save of the minimum writes the durations it stands for into the
   column, so that the previous build offers the same choices after a code rollback. It is read in that one file, for the one
   purpose of decision 5.
5. **A leave type that no minimum describes keeps what it has.** Only one half of the day, hours without both halves, or a
   minimum that already disagreed with the ticks: the conversion does not guess. Such a leave type keeps its own durations and
   compares its minimum with the days charged, as today. The page says so and marks no line of the table; saving another
   minimum brings it onto the table. The migration names each by its id in a warning.
6. **Migration 10950 gives every other leave type the minimum its durations stand for,** for every tenant and archived types
   too. No durations becomes 1, both halves become 0.5, both halves and hours stay without a minimum. A maximum consecutive
   leave below the minimum a type would get also leaves the type alone, because the services refuse that pair.
   `scripts/count-leave-durations-54667f1a.sql` reads the same facts beforehand and returns counts only.
   It runs `DISCARD PLANS` first. The version trigger of `leave_type` rewrites a row through `jsonb_populate_record`, which keeps
   the table's columns as it first saw them until the transaction ends, and an installation applies all its waiting migrations in
   one transaction. Without it, a migration that changed leave types before another added a column would make this one empty that
   column. A later migration that updates a table with `app.teras_bump_version` needs the same line.
7. **A new leave type starts with a minimum of 1 day (D8), stated by the code that creates it.** The column has no default. The
   previous build reads the two columns as two settings, and with a default it would create leave types during an installation or
   after a rollback whose half days it then refuses. A duplicate copies both columns.
8. **"Offer Emergency Leave when the notice is too short" is a box in Minimum Advance Notice.** It is the stored override rule
   `advance_notice_not_met` with `convert_to_emergency`, unchanged, and the organisation's active Emergency Leave as its target.
   The question the employee is asked, the answer they must give and the approval that follows are those of the rule. The box is
   not drawn on Emergency Leave or while there is no active Emergency Leave type, and the service refuses it there too. If
   Emergency Leave is made inactive later, the rule stays stored and does nothing: no offer is made and an application with too
   little notice is refused in the ordinary words. It works again when Emergency Leave is active again.
   **Superseded 30 December 2026 (board 559b2b0e)** by
   [Short notice is submitted as Emergency Leave](2026-12-30-short-notice-is-emergency-leave.md): nobody is asked, HR logins
   follow the box, and the box has a new name. Where it is drawn and what it stores are unchanged.
9. **Three settings leave the screen and stay in force (D3).** Balance Deduction Source, Duplicate Leave Application and the other
   override rules go on deciding for a leave type that has them. Saving either step, duplicating a type and importing keep them,
   and a refusal still names its reason. A new leave type has its own balance and no duplicate check (D4). The services still
   accept these fields; no screen sends them. HR cannot clear a stored Balance Deduction Source any more, so no refusal tells HR
   to change it: what is refused because of it (Event / Lifetime Quota, No Balance, deleting or duplicating) says so and names
   what HR can still do.
10. **One stored rule is dropped.** An enabled "refuse when the balance is not enough" changes nothing where negative balance and
    unpaid leave are both off, because the application is refused all the same. Migration 10950 removes it there, so that it
    cannot beat a setting HR can still see if one of the two is switched on later. An enabled "refuse" for too little notice is
    the same as no rule and is left stored. Any other enabled rule stays and is counted before a release.
11. **A page opened before the change is refused, not half saved.** It still posts the fields that are gone, or a minimum that
    does not say it decides the durations. Nothing on it is saved and the message asks for a reload.
12. **The two half-day shift settings stand in Leave Duration Calculation (D7),** with their names, defaults and rules. Since
    31 December 2026 there is one, the tick on the leave type ([amendment](2026-12-28-half-day-shift-full-deduction.md)). "Maximum
    consecutive leave" and "Maximum days per leave year" are new names (D5, D6); what they count is unchanged.

## The build before this one, on a converted database

It runs during an installation, and again after a code rollback. It offers the same durations, because the column is in step, and
it compares the new minimum with the days charged.

- A minimum of 0.5, and no minimum: every application it accepted before is still accepted.
- A minimum of 1: a full-day application that is charged 0.5 day in all is refused, which it accepted before. That is a full day
  on a half-day shift, alone, where neither half-day shift setting is on. Every other application behaves as before.

## What does not change

Applications already submitted, balances and histories. A waiting application keeps the days it was sent with, and editing it is
checked against the same choices as before. No permission, approval rule or statement count changes, and no field is added to an
assistant tool or to the mobile app: the list of durations they receive keeps its shape and its meaning.

## What this replaces

- The place of the half-day shift box and of the company line in `2026-12-28-half-day-shift-full-deduction.md`: Leave Duration
  Calculation instead of Allowed Durations.
- The sections of Application Rules and Leave Policy listed in `2026-12-18-leave-configuration-tabs.md`.

## Consequences

- A leave type that had no durations and already a minimum of 1 or less refused a full day on a half-day shift. It accepts it now,
  under decision 3. The count statement reports how many leave types this may concern (`of_these_minimum_1`).
- Hours can no longer be allowed without half days, nor one half of the day without the other, on a leave type HR saves from now on.
- The hidden settings can only be changed by an operator's data change. The list of leave types still marks a type that shares
  another type's balance.
