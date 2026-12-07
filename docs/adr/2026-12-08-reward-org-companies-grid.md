# Organisation & route Companies grid: one list, one save, the company bonus structure (board 27025296)

Status: accepted (owner-approved plan, 8 December 2026). Migration `8570_reward_org_companies_grid`.

## Context

Organisation & route listed only companies that already had a published Business Unit, so a tenant whose Organization
page had not yet published one showed "0 companies" and nothing could be set up. Each cell saved on its own, PAT took
whole ringgit only, the bonus structure could not be chosen per company, and a PBP column duplicated Access › Users.

## Decisions

1. **Listing.** Organisation & route, its seat writer, its readiness facts and Cycle readiness list every company of
   the reward year whose only reason to be left out is the Business Unit structure (`app.reward_org_listed`: not yet
   published, no Business Unit, parent unavailable, structure cycle). Those companies show under "Not assigned" with a
   link to the Organization page, which stays the only owner of Business Unit (ADR 2026-12-04). Archived, grouping and
   test records are not shown at all; "Not listed" keeps only the currency and Group Rewards disposition reasons.

   `app.reward_year_companies` itself is **not** changed. It also feeds Review Plans, whose year save requires every
   member to have a Business Unit; widening it would block creating a reward year. Review Plans therefore keeps leaving
   those companies out until they have a Business Unit, and a review still cannot be created or routed to a BU CEO
   without one.

2. **One save.** `app.reward_org_grid_save` writes every Company CEO, BU CEO and bonus structure change of the grid
   set-wise in one transaction: Group Rewards configuration authority, optimistic revisions (a stale cell refuses the
   whole save), an active employment only, never the editor themselves, the last-holder rule and one access projection.
   PAT goes through the PAT Inputs owner in the same transaction; its preview digest drives the confirmation (with a
   reason) when a change reaches a review already on its approval route. Seat and structure lines go in one
   preparation change-log row; PAT lines stay in the PAT owner's own row.

3. **Bonus structure owner.** `reward_company_bonus_structure` (tenant, year, company; Standard matrix or PPCH
   structure; revision) is the company's structure for the year; absent means Standard. A company's live review is
   priced on its bound bonus library's structure, so the grid refuses a structure that differs from a live review's,
   and creating a review refuses a library whose structure differs from the recorded one. The two therefore never
   disagree and the engine keeps reading the review's own structure. PPCH companies make the YER Branch upload and rated
   branches required; Cycle readiness (D05) flags a PPCH company missing either, review or not.

4. **PBP.** The PBP column is removed. PBPs come from Access › Users (`reward_scope_grant` role `pbp`) for readiness
   and branch ratings; existing `reward_org_seat` PBP rows are kept as history.

5. **PAT.** Ringgit and sen (2 decimals) are entered; the achievement % is shown to 2 decimals using integer arithmetic
   on sen. The bonus pool keeps using the exact ratio.
