# Reward Desk Configuration: Organisation & route and Eligibility & dates (boards ae15b9d4 and 08405a0f)

Date: 30 November 2026. Status: built on branch `claude/rd42-orgdates` (stage 2 of the Reward Desk v42 rebuild, umbrella
efe64e48), migration 7960, not installed. The approved plans on items ae15b9d4 and 08405a0f are the requirement; v42's
cfg `org` and `dates` views are the source for words, order and layout. This record grants no deployment authority.

## Decisions

1. **One owner per fact.**
   - Named people: `reward_org_seat` (new, per cycle): Company CEO and PBP per company, BU CEO per business unit (v42
     "applies to all of [business unit]"; the business unit is the review's `reward_unit.business_unit_id`). A seat
     names an active employment. It never creates, links or changes a sign-in account or a Reward Desk Access seat
     (`reward_member`, owned by Access); the page shows "Access: name" from `reward_member` seats valid today. People
     are never matched to accounts by email.
   - Cycle settings: `reward_cycle_setting` (new, one revisioned row per cycle): joiner, confirmation and
     confirmation-with-pay-change cut-offs, the salary increase exclusion window, the off-cycle blocked window, the
     performance year, the review snapshot date, the PIP / ER decision date, the cycle default of the route due dates
     and the off-cycle Executive Chairman threshold grade.
   - Per-company route dates and PIP / ER dates stay in `reward_calendar`. A cycle save moves every company's dates that
     still equal the previous cycle value (the first save sets every company); a date changed for one company (the
     timeline with a company picked) is kept by later cycle changes. This is the "cycle default plus per-company
     override" of the plan without a new override column.
   - Each review's applied dates stay in its policy. A save re-projects the cut-offs, exclusion window,
     confirmation-with-pay-change date and performance year into every review **not yet finally approved** (draft, BU
     CEO, Group Rewards, CTRO, Executive Chairman) in the same transaction, set-wise, and moves its revision on; the
     engine works the figures out again on the next read. A review already submitted carries the old digest and must
     return to draft before it moves on, as for any input change (`decideRewardUnit`). Approved, posted, withdrawn and
     rejected reviews keep the dates they were approved with.
   - PAT: `reward_pat_version` through the PAT Inputs owner (`saveRewardPatBatch`, mode active): the same versions,
     locks, recalculation notices and change log. "PAT achieved" is the Actual PAT (the 9+3 forecast is shown until an
     actual exists and is kept unchanged); a change reaching a review beyond the BU CEO is high impact and asks for the
     reviewed digest and a reason, as on PAT Inputs.
   - Bonus structure: the review policy's `bonusStructure`, set from the bonus library of the company's review plan
     (Review Plans). AIHR never recognised companies by the name "PPCH"; there is no name rule to replace. The page shows
     it read only, because a consumed library is immutable on a review (`saveRewardPolicy`) and the plan flow belongs to
     Review Plans (another session, board 9f987772). The engine and the Matrices lane keep reading `policy.bonusStructure`.
   - Business unit mapping: the review's business unit, compared with Employee Core's dated Group structure
     (`app.company_org_tags_unchecked`). The page shows a mismatch or "Not in the Group structure" and links to the
     Group structure page; it does not write the mapping (a second writer of the Group structure would break its owner).
   - Senior leadership bonus plan: the named membership already saved on each review (`reward_entry.facts.seniorPlan`),
     listed read only with a link to Review Set-up, where membership is previewed and confirmed per review today.

2. **Engine.** `RewardPolicy` gains three optional dates: `confirmationPayChangeFrom` (absent: `blockedFrom`, today's
   rule) and `performanceYearFrom` / `performanceYearTo` (absent: the calendar year, today's proration). They are written
   only when a cycle's settings differ from those defaults, so a cycle saved with today's dates leaves every policy byte
   for byte unchanged (tested). `blockedFrom` / `blockedTo` keep their meaning as the salary increase exclusion window
   (shown with that name, the row added to v42). No figure is computed outside `packs/rewards/engine.ts`.

3. **Checks in the service and the database.** `rewardSettingsIssues` (all three cut-offs; every window set and not
   reversed; PIP / ER before the Company CEO due date; the six route dates strictly ordered, ending on the payroll date;
   the resubmission date after the Company CEO date) runs before any write and returns the field and the reason the page
   shows; `app.reward_cycle_setting_valid` re-checks the same rules (a table CHECK and the save definer) and the save
   refuses when any company's calendar would end out of order or with its PIP / ER date on or after its Company CEO date.
   Nothing is saved while a check fails.

4. **Authority.** Viewing either page: whole-group Group Rewards configuration (`app.reward_cycle_readiness_allowed`) or
   the CTRO or Executive Chairman role (`app.reward_actor_holds_role`); PAT reaches only these three. Every command:
   Group Rewards configuration and not viewing as someone else (`app.reward_org_edit_allowed`), re-checked by each
   definer. PAT saves keep the PAT Inputs owner's own authority (its Role permissions row), so whoever may change PAT on
   PAT Inputs today may change it here; the page offers the cells to Group Rewards. Both tables have row security with no policy and no application grant (the 7630 pattern), reached only
   through the 7960 definers, so no access-rule text changes. Screen registry entry `rewardDeskOrganisation`
   (`lib/permissions.ts`).

5. **Audit.** Every change appends one Rewards change-log row (`reward_config_change`, area `preparation`, item = the
   cycle) with the field-level before and after and the reviews reached, shown in Activity; PAT changes keep area `pat`.
   v42 has no reason field on these pages, so the reason recorded is the page's fixed sentence, except for high-impact PAT.

6. **Reads.** Each page is one statement for the cycle (`app.reward_org_route`), whatever the number of companies;
   every save is one definer call plus the change-log row. Budgets in
   `test/reward-organisation-eligibility-read-budget.test.ts` on the 71-company / 1,000-employment fixture, measured on
   the CI runner: each page 1 transaction / 2 statements (60 companies = 1 company); each settings, route, grade and seat
   save 1 / 5 (a save that moves 60 calendars and re-projects 60 reviews costs the same as one); the employee search 1 / 2;
   PAT through the PAT Inputs owner 2 / 35.

## Integration notes (not done here, by boundary)

- Cycle readiness (`packs/rewards/readiness*.ts`, migration 7630): C01, C02, E01 and B02 already read the owners these
  pages write (reward_calendar, unit policies, reward_pat_version) and now reflect them. `app.reward_org_readiness_facts`
  returns O01 (business unit mapping vs Employee Core, null without a published Group structure), O02 (all three named
  and holding their seats) and E02 (exclusion window, performance year and off-cycle window); the readiness read should
  take O02 and E02 from it and add O01 as a live check. O04 keeps reading `facts.seniorPlan`.
- Where links: C01, O01, O02, O03, O04, O05, B02 → `/admin/rewards/organisation`; C02, E01, E02 →
  `/admin/rewards/eligibility`.
- Off-cycle (`packs/rewards/offcycle.ts`): `packs/rewards/organisation-offcycle.ts` provides the blocked window,
  year-end exclusion and Executive Chairman threshold readers that take the cycle settings and fall back to today's
  fixed rules; the off-cycle owner wires them.
- Reviews created from a plan after a cycle save start from the plan's year settings (Review Plans); saving the page
  again re-projects them. Review Plans may later read `reward_cycle_setting` at creation.
- Old routes: `/admin/rewards/review-plans`, `/plans`, `/shared` and `/earlier-plans` stay (plan creation, approval,
  library choice and version history are not in v42); the page links to Review Plans. `/admin/rewards/pat-inputs` stays
  (forecast 9+3, target months, Draft / Active history and export are not on v42's page).

## Amendment, 2 December 2026 (board b47378d2): named seats are the Company CEO / BU CEO's access

Decision 1 said a seat never creates or changes an Access seat. Owner-approved plan b47378d2 reverses that for the
Company CEO (`bu`) and BU CEO (`bg`) seats: Organisation & route becomes the one owner of who they are, and naming,
changing or clearing one projects their Reward Desk access onto the cycle's open reviews in the same transaction
(`app.reward_access_project`, migration 8100; `reward_member.source='org_route'`). The seat still never creates or links a
sign-in: the access is projected only when the person has exactly one unarchived sign-in. Nobody names themselves.
The PBP seat is not projected (PBP access is an Access scope grant). See the amendment of
`2026-11-30-reward-desk-limits-rules-access.md`.

## Amendment, 4 December 2026 (board 3ce28eef): year list and organisation changes

- Organisation & route, Cycle readiness (o01, o02, e02) and Review Plans read one company list per reward year,
  `app.reward_year_companies(year, day)` (migration 8170), with or without a review; Review Plans keeps only its viewer
  filter. The company → Business Unit fact comes from one organisation-domain owner, `app.company_business_unit_facts(day)`
  (core/company-organisation's mapping and resolve, computed once per day); Rewards never reads the Group-structure
  proposal tables or the parent-company layer directly (constraint from board bdaae643, which may change that owner's
  body without touching Rewards).
- Held rule, amended: a Draft review follows the day's Group structure; a review past Draft keeps its Business Unit; a
  company without a review takes the structure's Business Unit when ready, else its saved plan binding.
- Rows are grouped under their Business Unit. A company without a review is listed (flagged "No review yet"); a company
  left out (archived, test, grouping, not in the structure, …) shows under "Not listed" with its reason and date. Its
  review is never withdrawn automatically.
- Changes are detected by the background organisation sync (`app.reward_org_sync`, run by the Review Plans company tick
  on company, Business Unit, System Labels and Group-structure events; at most 100 companies per call, set-based, against
  the last seen list `reward_org_seen`). One `reward_org_change` row per change (new, moved, renamed, bu_renamed,
  not_listed), one system Activity row (area preparation, action `org-changes`) and one `rewards-config.changed` notice
  per batch (recipients as for a person's configuration change). A move dated later waits for its date (the outbox item's
  `not_before`) and shows meanwhile as "Moves to [BU] on [date]".
- A Draft review of a moved company moves to the new Business Unit at once, its BU CEO access re-projected
  (`app.reward_access_project`), unless that Business Unit is not usable for the company ("blocked", shown on the row).
  A review past Draft waits: Group Rewards applies or keeps the move with a reason of 10+ characters
  (`app.reward_org_change_decide`; Activity `org-applied` / `org-kept`). A newer move supersedes an undecided older one.
- "Since" in the notice is shared by the team: the oldest change nobody marked reviewed (`app.reward_org_changes_reviewed`,
  Group Rewards only; Activity `org-reviewed`).
- A named Company CEO, BU CEO or PBP is flagged when no longer active (7960) or when their position changed after they
  were named (an assignment dated after the seat was saved).

## Amendment, 4 December 2026 (board bdaae643): writer and link target

The company-to-Business-Unit record Organisation & route reads is now written only from the Organization page
([Business Unit owned by the Organization page](2026-12-04-business-unit-owned-by-organization-page.md), migration
8230); the Group structure page is removed. The page's "Not in the Group structure" marker reads "No Business Unit set"
and its link opens the Organization page with Unmapped only. Nothing else in this record changes.

## Amendment reversed, 7 December 2026 (board bdaae643, plan revision 2)

The company-to-Business-Unit record is again written by the reviewed Group structure page (migration 8450). Organisation
& route's "Not in the Group structure" marker and its link to Configure mappings (`/admin/organization/organisation-tagging`)
are restored. The constraint on reading the structure only through `app.company_business_unit_facts` stays.
