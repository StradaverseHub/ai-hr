# Replacement Credit Configuration: one company at a time, and who may ask is a saved selection

Date: 23 December 2026. Status: built on branch `claude/replacement-credit-screen-cc6006e7` for review, on top of the
protection fix (`docs/adr/2026-12-23-replacement-credit-protection-check.md`). Board cc6006e7, plan revision 3, stage 1 (plan
points 3 to 7). Migration: `10570_replacement_request_selection` (journal index 13970). Not installed. This record grants no
deployment authority.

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

## Consequences

- The page that showed all companies at once is gone. An old link to it opens the first company.
- Rolling the web code back is safe: the previous code ignores the new columns and table and follows `request_eligibility`,
  which is kept. A company that saved a new choice meanwhile would follow its earlier value until the new code returns.
- Stage 2 replaces the threshold boxes in Credit Conversion Rules with tables. Board 9f7e15ef, stage 3, adds one switch to
  Employee Request Permission. Both are a change inside one section.
