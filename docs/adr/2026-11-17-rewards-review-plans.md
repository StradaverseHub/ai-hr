# Annual Review Plans own company coverage and explicit library rebinding

Status: implements approved board item 0c0d8710; verification and installation remain separate.

The annual owner is `reward_plan_year` with one row per tenant/year. `reward_plan_year_company` owns the unique company/year assignment from its first draft, including incomplete choices. The year owns dates, merit matrix and pool settings; a company save reads those stored settings, never accepts a separate company policy. Existing immutable shared versions and their reviews remain intact. Existing multi-company plans are projected to company rows at upgrade.

New-year creation builds every eligible draft in one transaction. The set reader resolves organisation mapping and headcount once, filters before projection, and derives coverage from the same filtered rows. Current dated assignment and future information-correction precedence determine headcount company. Company-scoped HR sees only their rows; Group Rewards, CTRO and HR Admin edit through the configuration authority and Role permissions row; EC reads metadata only. Review creation continues through the existing Group Rewards authority.

A deliberately changed salary structure or bonus matrix creates an immutable plan successor. This refines ADR-0137's rule that a review keeps its original library versions: automatic propagation remains prohibited, while this explicit command may rebind a review before final EC approval. It preserves the review's company, roster, stage, independent historical versions and decisions. The protected owner updates its policy through the existing deterministic library/PAT projection and notifies the current approver for a released review through `reward-unit.plan-rebound`. The existing final-pool-change audience intentionally includes every live approval seat and is preserved; the rebind recipe uses current-stage native membership and whole-group roles instead. Final approved, posted and closed reviews refuse changes.

An exact-revision marker allows the authorized native review command to bind the recalculated digest at its next mutation. It cannot heal any unrelated stale input or change approval stage. A private transaction lease, which the application role cannot write, admits the narrow immutable-binding guard exception; a caller-controlled GUC cannot authorize it.

Bulk creation is a client of the shared bulk-job kernel. A company and its applied checkpoint commit together, and a resumed step skips a company that already has its annual review. Review snapshots hold shared Access mode, allowing ordinary protected reads and Workforce work to overlap; Access configuration changes retain their exclusive owner.

Company creation, classification and published Group structure changes append a durable outbox nomination in their source transaction. The continuous protected import worker rechecks current legal-entity eligibility and open years, inserts at most 100 new company/year drafts per tick, and appends system audit events. Draft rows have no immutable legacy version until choices are saved. No old year is inferred closed; the explicit `is_open` flag owns future closure. Group Rewards holders receive a case-free configuration notice containing company/year identity, never employee pay. The grid includes eligible missing rows as a read-only safety net until the outbox catches up.

## Amendment, 2 December 2026 (board 347ff415): grid membership and the open-year day

Every company in the viewer's Review Plans scope is in exactly one place: the grid, or "Companies left out" with a reason. One internal set reader, `app.reward_review_plan_members` (migration 8060), owns membership. It reads the Group structure mapping once for the day and resolves each statically eligible company against it, without a per-company loop. Static reasons (archived, not paid in MYR, grouping record, test or demo, alias) are unchanged. A statically eligible company the Group structure does not place is now listed with its reason instead of disappearing: the structure is not published yet (resolver `legacy`), the company has no Business Unit, its parent company is unavailable, or the structure loops. Each of these links to People Management's Group structure page, `/admin/organization/organisation-tagging`, where it is fixed. Within the viewer's scope, grid companies plus left-out companies equal every company the viewer may see, with no overlap.

The Business Unit placing a company in a review still comes only from the published, dated Group structure. The System Labels grouping shown on the Organization page is a display label and is not a fallback (one owner per fact).

Day rule. Grid rows, the Business Unit filter, "Companies left out", new-year coverage and saves all read the structure on one day, `app.reward_review_plan_day(year, snapshot)`: for an open year (`reward_plan_year.is_open`) the later of the year's snapshot date and today in the HR day (Asia/Kuala_Lumpur); for a closed year the stored snapshot date; for a year not yet created the later of the proposed snapshot date and today. While a year is open, a company set up in the Group structure after the year was created joins the grid on its own, as the company-change outbox already adds its draft row with today's structure; nobody recreates the year. The snapshot date still fixes each review's roster and eligibility.

Retention. A statically eligible company the year already holds (a company/year row or an annual review) stays in the grid even when it no longer resolves ready on the day. Once it has a review it keeps its review-time Business Unit (the saved plan binding, else the review's); otherwise a ready company takes the day's Business Unit and a held one its saved plan binding. A held company without any Business Unit cannot be saved; the save refuses with "Set up the company's Business Unit in the Group structure first" rather than an internal binding error. A reward year with no ready company can still be created: its companies join as they are set up.

No production deployment is authorized by this decision or by a focused CI pass.

## Amendment, 4 December 2026 (board 3ce28eef): one cycle per reward year

- Starting a reward year records its one cycle (`reward_year_cycle`, migration 8170; "Rewards YYYY", or the year's
  existing cycle when it already holds reviews). Every review of the year is created in it, whichever plan group creates
  it (`app.reward_config_create_planned_unit` and the uploaded-awards branch of the Review Plans job); the per-group
  `reward_setup_cycle` link is still written once and the cycle name is no longer fixed per group.
- The grid's membership is `app.reward_year_companies` behind the 8060 viewer filter, the same list Organisation & route
  and Cycle readiness read. Its held rule is amended (Draft reviews follow the day's structure; reviews past Draft keep
  their Business Unit).
- Reviews of one year created before 8170 in separate cycles are brought into the year's cycle by a separate data step,
  `app.reward_year_cycle_merge` (owner only, `scripts/rewards-year-cycle-merge.ts`, dry run first). It refuses and lists
  each conflict (opened cycle, sign-offs, different settings, different named people or route dates for the same scope,
  rows in any other table referencing the cycle) instead of choosing; deployment does not run it.

## Amendment, 4 December 2026 (board bdaae643): the Business Unit is set on the Organization page

The Group structure page is removed. A company's dated Business Unit is now changed only from the Organization page
(doer and independent checker; [Business Unit owned by the Organization page](2026-12-04-business-unit-owned-by-organization-page.md),
migration 8230). It writes the same mapping record the grid reads and emits the same `organisation-tag-run.published`
event, so membership and the outbox are unchanged. "Companies left out" links its structure reasons to
`/admin/organization?unmapped=1` (`REWARD_GROUP_STRUCTURE_HREF`).

## Amendment reversed, 7 December 2026 (board bdaae643, plan revision 2)

The Group structure page is restored (migration 8450). "Companies left out" links its structure reasons to
`/admin/organization/organisation-tagging` again (`REWARD_GROUP_STRUCTURE_HREF`); the grid reads the same mapping record,
including Business Unit changes confirmed while 8230 was installed.
