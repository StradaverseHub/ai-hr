# Cancel and restore a Rewards review; remove a review plan with its reviews (board 6ea6a6fc)

Date: 7 December 2026. Status: built on branch `claude/review-cancel-6ea6a6fc`, migration 8430, not installed. The
approved plan (revision 1) on item 6ea6a6fc is the requirement. Amends the cancellation of board 62e743ed and the
removal command of migration 8080 ([ADR 2026-12-02 full set-up rights](2026-12-02-rewards-full-config-rights.md)).
This record grants no deployment authority and changes no data: the staging review d6c2c3f0 is cancelled, if the owner
confirms, through the product action like any other review.

## Context

Removing a review plan left the reviews created from it live, without warning: they stayed on Home, Team Review,
Approvals, Cycle readiness and the notices. Cancel review existed only in Approvals > List, for the company HR Admin or a
Group Rewards seat on the review, so a whole-group Group Rewards user without HR Admin never saw it. A cancelled review
still held its company's reward year.

## Decisions

1. **One decider.** `app.reward_review_cancel_allowed(unit)` decides cancel and restore: the whole-group full set-up
   authority (`app.reward_full_config_admin()`: whole-group Group Rewards, CTRO or HR Admin, or a group administrator),
   the company's HR Admin, or a Group Rewards or CTRO seat (or whole-group grant) on the review. Not while viewing as
   someone else. Every surface projects the same predicate as `canCancel`; the services still decide.
2. **Cancel before Approved only.** `app.reward_review_cancel_apply` refuses Approved and Posted (on the way to payroll;
   corrections go through an off-cycle change) and any closed state. Status stays `withdrawn`, shown as Cancelled.
   The cancel writes Activity's change-log row (`reward_config_change`, area `plan`, action `review-cancelled`) and the
   service stamps `reward-unit.cancelled` (fromStage, reason, revision, before/after, priorDigest, company, year, role,
   source) in the same transaction. It no longer writes a `reward_decision` withdraw row: the route history keeps only
   route decisions.
3. **Hidden surfaces.** A cancelled (or rejected) review is excluded from Home, Team Review tabs, Approvals board and
   list, Waiting on you, the preparation notices (`app.reward_preparation_notices_v2`), Cycle readiness, Analytics and
   the dashboard. `reward_funding` already excluded withdrawn reservations.
4. **Notice.** `reward-unit.cancelled` drives a native recipe (`rewards.review-cancelled`) to the seat holders of the
   step the review was at (Company CEO for a Draft; the BU CEO and its proxy at the BU CEO step) and that step's
   whole-group grant holders, never the canceller (`app.reward_review_cancel_recipients`). Title: "[Company] [year]
   review cancelled by [Group Rewards | CTRO | HR Admin]", translated from the stored company · year · role.
5. **Archived reviews.** Approvals > Archived reviews lists cancelled reviews read-only for Group Rewards, CTRO and EC
   (whole-group grant or that seat), with who, when, why and the step (`app.reward_review_archive`, one statement, at
   most 200). View opens the existing read-only review.
6. **Restore.** `app.reward_review_restore_apply` returns a cancelled review to the step its latest cancellation
   recorded, with the approval digest it had, and logs `review-restored`; the service stamps `reward-unit.restored`.
   Refused when its review plan was removed, when another live annual review holds the company's year, or (an off-cycle
   request past Draft) when the company's posted funding less other open reservations no longer covers it or another
   open request covers one of its people. An uploaded review is not restored. Restoring a plan never restores its
   reviews.
7. **The company's year.** The one-review-per-company-year rule ignores cancelled reviews: the unique index
   `reward_annual_unit_live_unique` excludes `withdrawn`, the 8170 creator skips a withdrawn holder and takes over its
   `reward_company_year_review` row (owner-only UPDATE policy `reward_config_creation_year_repoint`, bounded by the
   creation lease's company as 7710's INSERT rule).
8. **Removing a review plan.** `app.reward_config_item_reviews` previews the reviews created from a plan: those that
   will be cancelled (Draft to EC, Drafts included) and those that stay (Approved, Posted).
   `app.reward_config_item_remove_reviews` refuses (`reviews`) while live reviews exist unless the remover asks to cancel
   them; then they are cancelled set-based with the one reason (source `plan-removed`) and the plan is removed through
   8080's command, in one transaction. The 8080 outcome is unchanged when nothing is cancelled.
9. **Data check.** Archived reviews also lists live reviews whose review plan was removed, with Cancel for those who
   may cancel. This covers reviews left by plans removed before this release.

## Consequences

- Notices already delivered before a cancellation stay in the recipient's list; new reminders stop.
- A restore past Draft can still be refused by the planned-progression guard if the PAT or pools changed since.
- Activity's change-log rows are read by its existing configuration readers.
- The data check sits in Approvals > Archived reviews rather than the Data Centre.
