# Leave: Event / Lifetime Quota for Maternity and Paternity Leave, optional resignation pay items, and a day count HR chooses

Date: 2 January 2027. Status: built for review (board 2bea4d8e). Not installed. The owner approved the plan with its decisions D1 to
D6. Migration: `11240_leave_event_quota_maternity_paternity` (journal index 14640). This record grants no deployment authority.

It amends [Event / Lifetime Quota](2026-12-15-leave-event-lifetime-quota.md) (decision 6),
[the leave cycle list](2026-12-17-leave-cycle-and-credit-day.md) (decision 6) and
[the pay items of a resignation](2026-12-21-entitlement-table-carry-forward.md) (amendment of 29 December).

## Context

Three settings of a leave type stood in the way of HR or decided something without HR.

- Maternity and Paternity Leave are given for each birth, but could only be set up by the leave year. The list greyed the other choice
  out and did not say why.
- Once HR touched Leave Encashment or Overtaken Leave, both were needed before anything on the page could be saved.
- A new leave type counted every calendar day, by the default of the column. Nobody was asked.

## Decisions

1. **Maternity and Paternity Leave may be on Event / Lifetime Quota** (D2). `EVENT_CYCLE_REFUSED_ROLES` (core/leave.ts) is Annual Leave
   alone, by role first and by the seeded code for a type without a role, and the check `leave_type_event_quota_statutory_check` asks the
   same. Annual Leave stays closed because its days are given each leave year. Replacement Leave stays closed while it follows
   Replacement Credit, because its days come from approved credits; the service refuses that, as before.
2. **The system informs and does not refuse.** HR enters the days for each event and the limits. One line under them gives the legal
   figure: 98 days for each maternity; 7 days for each paternity, up to 5 times. Nothing is filled in, and a lower figure is saved, as
   it is for a leave type given by the year. The figures belong to the country pack (`entitlementPerEvent`, localization/country-pack.ts),
   which the screen reads; they are not typed into the screen or the messages.
3. **A change of the cycle moves nothing** (D4). No leave type changes by the migration. When HR changes one, its ledger and its
   applications stay as they are: days given earlier stay in the record and are not used for new applications, and earlier applications
   name no event, so they do not count towards the new limits. The page says the first until the change is saved. HR checks
   employees who already took leave for the same event.
4. **What was refused for every other type is refused here too** (D3): a type that shares its balance with another, and one that earns
   its days over the year.
5. **A choice that is closed says why, in the list.** `DescribedSelect` takes a `disabledReason`: the row is grey but readable, the
   arrow keys reach it, and the reason is read with it. A choice that is closed without a reason is passed over, as before.
6. **Leave given per event is applied for on the web** (D5). The phone app does not ask for the date of the event. Both answers of the
   phone service (the preview and the submission) say "{leave type} is given per event. Apply for it on the web, where you can enter
   the date of the event." Before, the submission failed without a reason. The Assistant prepares no application for such a leave type
   and points to the Leave page.
7. **Leave Encashment and Overtaken Leave are optional, each by itself** (D1). An empty one is stored as none and can be emptied
   again. One that is chosen must be active and of the right kind, as before. No pay changes: payroll adds no line for either. The draft
   payroll shows "Not set" with the link, beside the leaver it is for.
8. **How leave days are counted is asked when a leave type is created** (D6). `createLeaveType` requires it and refuses anything but the
   two values; the + Add Leave window has the two choices with an example each, and none is chosen. It can be changed in Application Rules
   until the first application. A duplicate keeps the count of its original. An unknown value is refused on Application Rules as well;
   it used to be saved as calendar days. The column keeps its default for direct inserts and for the release before this one.
9. **A refused + Add Leave keeps what was typed.** The refusal is answered into the window instead of a new page address. The room of the
   message is there from the start, so nothing moves when it comes, and the focus goes to the choice that is missing.

## Together with approved leave that replaces Annual Leave

Maternity Leave may replace approved Annual Leave on the same dates ([board a57a182b](2027-01-02-approved-sick-leave-replaces-annual-leave.md)).
On an event quota the two stay apart: the approval gives the days of the Annual Leave back and charges the Maternity Leave to its event.
A later cancellation gives the event its days back and does not bring the Annual Leave back (decision D3 of that item).

## Consequences

- The database check is replaced under the same name. Every row that met the old one meets the new one, and no row is written.
- **Going back to an older build.** A Maternity or Paternity type on an event quota keeps its quota and can be applied for, but the older
  build refuses every other save of that type. Choose another leave cycle for it first.
- A leave type with the code MATERNITY asks the employee for the date of the event and for the confinement date. Both stay, because the
  second belongs to the rules of the confinement.
- Existing leave types keep their day count. Nobody can tell afterwards which of them were chosen and which were filled in.

## Open

- A legal adviser should confirm, before this is used on production, that the event date may count every case of the Act, for example
  twins or a stillbirth.
- Before HR changes the cycle of a Maternity or Paternity type that is in use, count its balances and applications (decision 3).
