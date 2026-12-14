# Organisation & route: an editable cycle timeline (board 0015f666)

Status: accepted (owner-approved plan, 8 December 2026). Migration `8880_reward_cycle_timeline`.

## Context

The Year-end approval route timeline showed the six approval steps with an end date each, and refused any step that
ended before the one ahead of it. Group Rewards could not plan overlapping work, and had nowhere for the cycle's other
dates (calibration close, PAT sign-off, CEO briefings, payroll cut-off), so nobody was reminded of them.

## Decisions

1. **One owner per date.** The six steps' due (end) dates stay in `reward_cycle_setting.settings.due` (the cycle) and
   `reward_calendar` (one company). Their planned starts are new: `settings.start` (optional, per step, a date or null)
   for the cycle and nullable `reward_calendar.bu_start .. payroll_start` for one company; absent means the previous
   step's due date (the window opening date for the first). Both are saved through the existing owners
   (`app.reward_cycle_setting_save`, `app.reward_route_company_due_save`), which check that a start is on or before its
   end. A cycle save never moves a company's own starts.
2. **Items.** `reward_cycle_timeline_item` holds the cycle's activities and milestones (name, owner role among the
   Reward Desk roles or none, start and end, who it applies to: all companies, Business Units or companies, a note,
   its place, done) and each approval step's display name and place (never its dates). RLS on, no policy, no
   application privilege; reached only through definers that check Group Rewards configuration authority
   (`app.reward_org_edit_allowed`), lock the cycle, check the expected revision, and are written to the change log
   (area preparation) with the old and new values in the same transaction. At most 200 live items per cycle; a delete
   keeps the row (`deleted_at`). The 31 December data snapshot is derived from the reward year, not stored, and cannot
   be moved.
3. **Order is a warning.** The step-to-step order check is removed from `app.reward_cycle_setting_valid` (the settings
   CHECK), `app.reward_cycle_setting_save` and `app.reward_route_company_due_save`. Every date present, the PIP / ER date
   before the Company CEO date and the resubmission after it are still enforced. The timeline shows "ends before the
   step ahead of it" and "ends after the payroll date" warnings; Cycle readiness C01 still counts companies whose route
   is out of order. The steps keep their route order on the timeline (the reorder definer refuses anything else) and
   a review still moves through them one at a time: parallel approval is a separate request.
4. **Renamed steps** show their name on the timeline and its downloads only; Home, Approvals and notifications keep the
   usual step names.
5. **Copy from last year** copies the previous reward year's live items and step names and places (one INSERT ... SELECT
   each, dates one year on, 29 February to 28 February) and its step dates through the cycle settings owner in the same
   transaction. Refused when the cycle already has added items or there is no previous year.
6. **Reads.** Organisation & route and Cycle readiness read `app.reward_timeline_items` in their existing page
   statement. The PDF and Excel downloads use the page read. Rewards Home reads `app.reward_timeline_reminders` in its
   existing second statement: activities and milestones not done, from 7 days before they start, whose owner role the
   viewer holds through a whole-group or set-up grant, or a Reward Desk seat on a review of that year in a company or
   Business Unit the item applies to (at most 50).
7. **Not in this change.** Reminders show on Home only: the notification bell (a new approvals-inbox task kind across
   its registries) is a follow-up, and no email is sent.
