# Replacement Credit Configuration: one company at a time, and who may ask is a saved selection

Date: 23 December 2026. Status: built on branch `claude/replacement-credit-screen-cc6006e7` for review, on top of the
protection fix (`docs/adr/2026-12-23-replacement-credit-protection-check.md`). Board cc6006e7, plan revision 3, stage 1 (plan
points 3 to 7). Migration: `10570_replacement_request_selection` (journal index 13970). Stage 3 (plan point 10, decisions 10 to
15 below) is built on branch `claude/replacement-credit-fixed-expiry-cc6006e7` on top of it, before stage 2. Migration:
`10590_replacement_credit_fixed_expiry` (journal index 13990). Neither is installed. This record grants no deployment authority.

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
   Since 28 December 2026 (board 4a310717) entitlement tables have a panel of their own on the same engine, because they alone
   have other tables to compare with; this panel is unchanged ([amendment](2026-12-17-entitlement-tables-own-selection.md)).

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

## Consequences

- The page that showed all companies at once is gone. An old link to it opens the first company.
- Rolling the web code back is safe: the previous code ignores the new columns and table and follows `request_eligibility`,
  which is kept. A company that saved a new choice meanwhile would follow its earlier value until the new code returns.
- After a rollback of the web code to a version before stage 3, a company on a fixed date cannot save these settings and gets no
  new credits until the new code returns or its unit is changed in the database; with automatic credits on, approving an
  attendance change that would earn a credit is refused too. That version's own page and Add form can still show a wrong period
  for such a company ("days"); nothing wrong is stored. Companies on days or months notice nothing. Held credits can be used,
  reversed and expired on either version.
- Stage 2 replaces the threshold boxes in Credit Conversion Rules with tables. Board 9f7e15ef, stage 3, adds one switch to
  Employee Request Permission. Both are a change inside one section.

## Addendum, 26 December 2026: hours, Forfeited, no carry forward (board 29246f3d, revision 3, stage 1)

- **Three sections** (decision 1): Credit Conversion Rules, Credit Expiry, Employee Request Permission.
- **Hours on screen, whole minutes in store.** A box takes hours with up to two decimals; the same minutes are saved as before.
  All 1,441 values survive hours and back, and a box HR did not touch sends the stored minutes, never a value worked out
  again. `lib/replacement-credit-settings.ts` holds the one conversion each way (`hoursText`, `minutesFromHours`) and
  `replacementRequest.hours` the one message; the service takes minutes only and refuses text for them.
- **"Forfeited" is a word on screen** (decision 8). The stored `lapse` and the event `toil.lapsed` do not change.
- **No carry forward.** Every credit granted from this release on is stored with `carry_forward_at_year_end = true`, so
  nothing ends it before its own expiry date. The company's stored value stays, is not on the page, is kept by a save that
  leaves it out, and no longer decides anything. To end every credit at year end, HR chooses a fixed calendar date and
  31 December. A credit granted earlier keeps the value it was given with. The year-end close on Leave > Replacement Credit
  is shown while the person has such a credit in their care, and not after. The change history still names the old setting.
- Before a production release, `scripts/count-companies-year-end-close-29246f3d.sql` counts the companies that close their year
  with carry forward off. A rollback of the web code is safe: the previous code reads the same columns.

## Addendum, 26 December 2026: several companies at once (board 29246f3d, revision 3, stage 2)

- **One page, one or more companies.** The address repeats `company=`, or says `company=all` when every company the person
  manages is ticked. The server keeps only companies the person manages within the scope they work in, and drops the rest;
  nothing left opens the first one. One company works as before.
- **A setting shows the value the companies share, or "Different" with what each has.** Only the settings HR changed are sent.
  Every other value stays as it is in each company, so a save can never copy one company's settings to another.
- **One writer.** `saveReplacementCreditSettingsForCompanies` is the save; one company is its smallest case.
  `writeToilPoliciesTx` in `core/toil.ts` is the only place that writes the settings: the two locks once, all rows read in one
  statement, one upsert, one event for each company with its values before and after. Eighty companies take the statements two do.
- **All or none.** The service compares the version of every company, and checks the merged settings of every company with the
  rules a single save uses. A company the person does not manage, one that does not use Replacement Credit, one that somebody
  else changed meanwhile, or one the new value does not suit, refuses the whole save and is named. A company that already holds
  the new values is not written and gets no event.
- **A length of time is one choice.** Changing the unit takes the number along when all the companies store the same one;
  otherwise HR types it. A fixed calendar date needs its day and its month together.
- **Starting several companies is one confirmation that names them**, and says where employee requests come back on at once,
  because Start leaves that switch as it was stored. Replacement Leave that follows this configuration reads the same rows, so
  nothing else is written. Stopping, the change history and who may ask stay with one company at a time: a list of named
  employees belongs to one company.
- Rolling the web code back is safe: nothing new is stored.
