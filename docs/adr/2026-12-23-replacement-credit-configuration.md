# Replacement Credit Configuration: one company at a time, and who may ask is a saved selection

Date: 23 December 2026. Status: built on branch `claude/replacement-credit-screen-cc6006e7` for review, on top of the
protection fix (`docs/adr/2026-12-23-replacement-credit-protection-check.md`). Board cc6006e7, plan revision 3, stage 1 (plan
points 3 to 7). Migration: `10570_replacement_request_selection` (journal index 13970). Stage 3 (plan point 10, decisions 10 to
15 below) is built on branch `claude/replacement-credit-fixed-expiry-cc6006e7` on top of it, before stage 2. Migration:
`10590_replacement_credit_fixed_expiry` (journal index 13990). Stage 2 (plan points 8 and 9, decisions 16 to 26) is built last, on
branch `claude/replacement-credit-conversion-cc6006e7`. Migration: `10610_replacement_credit_conversion` (journal index 14010).
None of the three is installed. This record grants no deployment authority. The approved plan asks for a review by an
employment-law specialist before stage 2 goes live.

## Context

The settings of every company were stacked on one page, each with its own form. The main switch mixed two questions, whether
the company uses Replacement Credit and which ways there are to earn one, and any save could change it. "Who may ask" was a
list of eight criteria with a list of names beside it; it had no preview, no number, and left out an employee without a
division or a grade without saying so.

## Decisions

1. **One company, four sections, one Save.** Credit Conversion Rules, Credit Expiry, Carry Forward, Employee Request
   Permission. Every save sends all the settings of the company, closed sections too, with the version it was read at. A save
   on an older version is refused; nothing is merged silently.

2. **`toil_policy.enabled` stays the one gate** for the roster and HR's Add, and `employee_request_enabled` for requests.
   No column is added for the ways to earn. Start and Stop are their own actions with their own events
   (`toil-policy.started`, `toil-policy.stopped`) and change `enabled` only. An ordinary save never changes it, so a company
   that is off stays off and a company that is on stays on. Stop leaves held credits alone; a request that is waiting can
   then only be rejected or cancelled, and the confirmation says how many there are.

3. **`setToilPolicy` stays the one writer of the settings.** For `enabled`, `autoAccrueOnApproval` and `requestEligibility`,
   leaving the value out now means "keep what is stored".

4. **Who may ask is a saved selection.** `request_selection_mode` is `criteria` (everyone matching the filters on the day the
   request is sent, later joiners included) or `named` (the employees in `toil_request_member`, nobody else). The company is
   not a filter: a selection belongs to one company's policy and never reaches outside it. Gender, nationality, religion and
   race are not offered, and the service refuses them.

5. **NULL means the earlier value decides.** No row is converted. Until HR saves a choice, `request_eligibility` is read by
   the same matcher as before, including that somebody without a division or a grade is left out when those lists are used.
   The page shows the earlier value in words with the number it covers now. Two earlier shapes cannot be held by the two new
   options: filters together with names, and a list naming only other companies. Both stay in force with a note until HR
   saves a new choice.

6. **One condition, one owner.** `mayAskCondition` in `core/replacement-eligibility.ts` is the SQL behind the number, the
   list and both gates (submission and My Leave's button). The gate runs it for one employee on the day of the request. The
   number covers the selection only: overtime pay protection and a missing salary are checked again for each request.

7. **One selection engine and one panel.** `core/employee-selection.ts` and `components/employee-selection-drawer.tsx` were
   taken out of the entitlement tables' code; each owner supplies its title, filters, search and save. Entitlement tables keep
   their ten filters and their columns. Section and Employee Category are offered to the replacement owner only.

8. **Automatic credits on approval lose their switch.** The stored value stays and keeps working. The function, "Lapse" and
   the First Schedule setting are not removed here: board 75bdb706, stage 2, owns that and is on hold with the owner. Before a
   release, `scripts/count-companies-automatic-replacement-credit-cc6006e7.sql` counts the companies that have it on.

9. **Events keep the values before the change.** An older event has none; the history shows "Not recorded" for it.
   `toil.accrued` also records the conversion rule used, for the details panel on HR > Replacement Credit. It is a record
   only: no calculation reads it, and no credit figure changes in this stage.

10. **A credit can expire on a fixed calendar date (stage 3).** `expiry_unit` gains `fixed_date` with a month and a day. The
    credit expires on the next such date on or after the basis date, the same basis as for days and months. A basis date equal
    to the fixed date gives that same day. The date is worked out once, by `resolveExpiry` in `lib/replacement-credit-expiry.ts`,
    and kept in `expires_on`; the expiry and year-end runs read nothing else. No credit already held changes.

11. **29 February is 28 February in a year without one.** The last real day of the month is what months ("31 January and one
    month") and leave carry forward already use. It is decided year by year, so a leap year keeps its 29 February. The page says
    so when that date is chosen. Any other day a month does not have, such as 31 April, is refused on the page, by the service
    and by the table.

12. **The refusal of an already expired credit is unchanged.** It cannot happen on Approval Date. On Overtime Date or Submitted
    Date, an approval after the fixed date gives no credit, and the page says so beside the choice, together with the shortest
    life a credit can have. HR's Add still warns and gives it, as for days and months.

13. **An unknown unit is refused, never read as days.** The versions before stage 3 read "months, otherwise
    days" in the calculation and "days, otherwise months" on the page. This version names each unit in both places.

14. **The database stops the earlier versions from giving a wrong date.** Two rules in migration 10590. The month and the day are
    set exactly when the unit is `fixed_date`, so an earlier version's save, which does not know them, is refused instead of
    turning a fixed date into days. And every new credit names the rule its date came from (`toil_accrual.expiry_rule`); a
    credit that does not, under a policy on a fixed date, is refused. The guard is a trigger whose condition is false for this
    version's credits.

15. **The details panel says why a credit expires on its day**, from the credit's own event: the rule and the date it was counted
    from. A credit granted before this says "Not recorded".

16. **Hours become days in one function (stage 2).** `replacementCreditFor` in `lib/replacement-credit-conversion.ts` takes the
    minutes of a day, its date and its kind, takes off the company's break and grace, and reads the credit from the table. It is
    pure and is handed the tables, so the browser, the approver's list and the grant run the same code on the same rows. There were
    two calculations: half and whole days for requests and HR's Add, and minutes over eight hours, times a premium where chosen,
    for roster and automatic credits on rest days and holidays. The second one is gone.

17. **Four tables, one version.** Normal working day, off day, rest day, public holiday; a replacement holiday reads the public
    holiday table. The build note said "per day type and start date"; the screen has one start date for the four, so one row of
    `toil_conversion_version` holds all four and a change of one table is a new version of the set. The steps are checked by the
    service and again by a trigger: ascending unique starts above zero and within a day, a credit from 0 to 1.00 with two
    decimals, the last step open-ended.

18. **The first version comes from the database.** The migration writes one for every settings row, from its half-day and
    full-day minutes, with no start date: it covers every day worked before a later version starts. A trigger does the same for
    every settings row created afterwards, whoever creates it: module activation, Start, a script, or the web version before this
    one. A company without a settings row has no version. Its forms read 4 and 8 hours from code, as before, and nothing can be
    granted, because a grant has always needed the row.

19. **The worked date chooses the version**, never the day of the request, the approval or the grant: the latest version that
    started on or before it. A request sent before a version starts and approved after it gives the figure the employee saw. Work
    over midnight reads each date's own table and version. One query brings every version of every company a page needs.

20. **A version that has started is never changed.** A change needs a start date from today on, later than any version that has
    started. At most one change waits. Saving another replaces it, and saving today's tables withdraws it; the row stays, marked,
    because history points at it. The database refuses any other update, and a withdrawal once a credit was granted under the
    version, and the application may not delete one at all. Two consequences. A company that has just started using credits cannot give different tables to days already worked.
    A mistake in rules that started today can be corrected from tomorrow.

21. **Each credit keeps where its days came from.** `toil_accrual` gains the version, the step and the minutes it was read at, and
    `conversion_basis`: `table`, `dated` (each date's version and step are in the dated evidence) or `declared` (a person gave the
    days, or the request was in hours). Credits granted before have none of the four and are not touched. The version is checked by
    a trigger and not by a foreign key: the trigger also requires that it belongs to the credit's own company, had started on the
    worked date and was not taken back, and a version is deleted only with its company's settings. `ot_minutes` keeps the
    meaning it has on each route. On a roster or automatic credit for one rest day or holiday it is the day's whole overtime,
    because a protected employee's unused credit is paid from it. On a request, on HR's Add and on a dated credit it is the counted
    minutes, and on a declared one the minutes behind the figure. The limit of 1.00 is per worked date: a dated credit can add up
    to more, and a declared one has no such limit.

22. **`accrual_basis` is evidence only.** It stays on the policy and is still copied to each credit; nothing computes from it, so
    its choice left the page. The two minute columns are frozen: they made the first version. A save that sends other figures is
    refused, by the service and by a trigger, because the only way to say another rule is a table with a start date.

23. **A credit below the first step is refused, not banked as zero.** The refusal names the day, what it counted and where its own
    table starts to earn, or that no hours on such a day earn a credit. On the automatic route the attendance approval goes on and
    the overtime stays payable. One credit settles a whole attendance record, so on work over midnight a rest day or holiday below
    its first step, beside a date that earns, would be neither credited nor paid. The old calculation gave it a fraction. The
    roster and automatic credit is therefore refused as a whole and all of that overtime stays payable. The plan does not name
    this case; it is reported to the owner. A normal working day below its first step beside a date that earns, and a request or an
    Add, are settled as they were before.

24. **The event says which table.** `toil.accrued` records `conversionRule` with `v: 2`: the version, its start date, the kind of day,
    the step, break and grace. The details panel reads version 1 as it did and names nothing for an event it does not know. In the
    dated evidence the new rule names are `tableRestDay` and `tableHoliday`; the old names keep meaning the old calculation.

25. **Two web versions at once, and a rollback.** During a release, and after a rollback, the version before this one runs on the new
    database. It knows two minute columns and no tables, so it must not bank where the two differ. A trigger on `toil_accrual`
    acts only on a credit that does not name its basis, which is every credit of that version and none of this one, and refuses it
    in three cases: a rest day or holiday from the roster or an automatic credit (its proportional calculation), the same inside a
    dated credit, and a worked date on or after the start of a later version. What is left is a request or an Add on a date of the
    first version, where the two columns and the first version are the same figures, because the columns are frozen. That credit is
    right and is accepted. A refused credit is the acceptable outcome; a wrong one is not.
    A request which that version stored for a date under a later version carries its own figure. This version works the line out
    again from the stored window, in the approver's list and at approval, so both show and bank the table's figure.

26. **What an installed phone shows.** The phone's answer keeps `tiers`, the half-day and the full-day figure, and gains `tables`. `tiers` is
    sent while it is the whole truth: every version that can apply says the same two steps, half a day and a day, for every kind of
    day. Otherwise it is null, which the installed app already accepts, and its line about the rule is not shown. The credit it shows
    for a date, and the one a request stores, have always come from the server.

## Consequences

- The page that showed all companies at once is gone. An old link to it opens the first company.
- Rolling the web code back is safe: the previous code ignores the new columns and table and follows `request_eligibility`,
  which is kept. A company that saved a new choice meanwhile would follow its earlier value until the new code returns.
- After a rollback of the web code to a version before stage 3, a company on a fixed date cannot save these settings and gets no
  new credits until the new code returns or its unit is changed in the database; with automatic credits on, approving an
  attendance change that would earn a credit is refused too. That version's own page and Add form can still show a wrong period
  for such a company ("days"); nothing wrong is stored. Companies on days or months notice nothing. Held credits can be used,
  reversed and expired on either version.
- New credits from the roster and from an approved attendance change, on a rest day or a holiday, change with stage 2. With the
  first version of a company on 4 and 8 hours: 3 hours was 0.38 day and is no credit, so the overtime is paid; 5 hours was 0.63
  and is 0.50; 10 hours was 1.25 and is 1.00. A company on the premium basis loses the multiplier. The company's break and grace
  now come off these hours too, as they always did on a request. Employee requests and HR's Add give what they gave.
- Until this version is on every server, or after a rollback, the version before it cannot bank a rest day or a holiday from the
  roster, and an attendance approval that would bank one automatically is refused. It cannot grant anything on a date under a
  later version, and its save of changed threshold boxes is refused. Its expiry run stops at a dated credit with the new rule names
  and leaves that batch for this version. Its page and forms can still show the old two steps; nothing wrong is stored.
- A request in hours, which only an older form and the assistant's own-time request can send, keeps its proportional figure (hours
  over eight) and is recorded as declared. The plan does not name it. It is reported to the owner, not decided here.
- Board 9f7e15ef, stage 3, adds one switch to Employee Request Permission.
