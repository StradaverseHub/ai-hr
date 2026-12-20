# Business Unit owned by the Organization page (board bdaae643)

Date: 4 December 2026. Status: built on branch `claude/org-business-unit-bdaae643`, migration 8230, not installed. The
approved plan on item bdaae643 is the requirement. Supersedes the workflow of
[ADR-0179](0179-reviewed-company-organisation-tagging.md) (the Group structure and organisation tags page); its stored
mapping, dated readers, assignment guards and audit owner stay. This record grants no deployment authority.

## Context

A company's Business Unit was set on a separate "Group structure and organisation tags" page with a frozen employee
preview. Every HR edit to company, employment, assignment, person, account or label rows bumped a tenant source epoch,
so almost every waiting proposal went "Stale" before a checker opened it. The checker needed the exact run link. The
page also asked for a parent company, showed internal identifiers, and listed only companies that passed a second,
stricter workforce check. Publication projected every employee in one request transaction (scale rule: no per-row loop
in a request).

## Decisions

1. **One owner, no new table.** The Organization page is the one place to set a company's Business Unit. A change is a
   `company_organisation_run` of the new kind `business_unit` (one run per company, grouped by `batch_id`; 1 to 500
   companies per request) plus a `company_organisation_mapping` row on confirmation. No employee rows are frozen and no
   source epoch applies. Each mapping row copies the parent company and business group from
   `app.company_org_mapping_at(effective_on)`, so parents, ancestry and access are unchanged. Every existing reader of
   the mapping (`app.company_business_unit_facts`, the dated tag readers, Review Plans, Organisation & route, Reward
   Desk, personnel facts, imports, letters, contract posting, access, retention) keeps reading the same record.
2. **Doer and checker in SQL.** `app.request_company_business_unit`, `app.decide_company_business_unit` and
   `app.withdraw_company_business_unit` are owner-checked security definers; each is one transaction of authorisation,
   transition and audit. The doer is an HR Admin with authority over every company in the change. The checker is a
   different user and a different Person: an HR Admin with authority over the companies, or a whole-group Group
   Rewards user (`'gr'` in `app.reward_current_group_roles()`, not a company-scoped reward member, not View As).
   Sending back needs a reason of at least 5 characters; the confirmation note is optional (the approved dialog). Only
   one change per company can wait (a unique partial index). The doer may withdraw a waiting change.
3. **Out of date only for real conflicts.** On confirmation each company is re-checked under row locks: the Business
   Unit on the effective date still equals the one recorded at request time, the chosen Business Unit is still usable
   for the company, and the doer is still authorised. Otherwise that company's change goes out of date. Ordinary HR
   edits elsewhere never make a change out of date.
4. **Events.** Confirmation emits `organisation-tag-run.published` with the existing payload keys plus `kind`,
   `batchId`, `companyId`, `beforeBusinessUnitId`, `afterBusinessUnitId` and `reason`, so the Review Plans outbox
   (6100/8170) and the Organisation & route sync consume it unchanged. Audit events
   `business-unit-change.requested`, `.confirmed`, `.sent-back`, `.withdrawn`, `.out-of-date` and
   `organisation-tag-run.closed` go through the existing `company_org_append_event` and its audit permit. Checkers get
   one bell notification per batch.
5. **Background re-tag.** Derived reads are right from the effective date as soon as a change is confirmed. A bulk job
   `company_business_unit_retag` (default lane, per step, at most 25 employments per short chunk transaction) aligns
   each employment's stored assignment Business Unit through `projectEmploymentOrganisationAssignmentTx` (trigger
   `restructure`, which splits the assignment at the effective date and keeps earlier history) and records its tags.
   It is idempotent; the company row shows its progress. **Deviation from the plan:** the plan queued the job in the
   confirming transaction for every checker. The projection runs under the job creator's session and needs workforce
   maintain authority, which a Group Rewards checker does not hold. So the job is queued at confirmation only when the
   checker is an HR Admin; when a Group Rewards user confirms, the tagging is "owed" and an HR Admin starts it from the
   company row. Reads are already correct in between.
6. **Legacy first batch.** Until Business Units are switched on (no published non-retag mapping), the first change
   must cover every active, non-test company with one effective date (the existing full-footprint rule). Afterwards
   companies change one at a time.
7. **Parent company.** The parent pickers leave the UI (list column, sort, edit and view pages, new-company form) and
   `createCompany` no longer accepts a parent. `company.parent_company_id`, the 2126 parent guard and every reader
   (`is_company_descendant`, role scope coverage, company RLS, attendance mail, Review Plans canEdit, business group)
   are unchanged, so nobody gains or loses access. Because the company insert policy checks
   `is_admin_for(coalesce(parent, id))`, only group-wide HR Admins can create a company.
8. **Old page withdrawn.** The page, its actions, controls and export route are deleted; its route permanently
   redirects to `/admin/organization?unmapped=1` and ignores any run id. The application loses EXECUTE on
   `prepare/decide/process_company_organisation_run`, `begin/finish_company_organisation_publication`,
   `company_organisation_projection_rows`, `company_organisation_options` and the run view and report (history stays
   owner-only).
9. **Old proposals closed by a data step.** `app.company_organisation_close_open_runs(tenant, apply)` (owner only,
   `scripts/company-organisation-close-open-runs.ts`, dry run by default) closes every non-`business_unit` run in
   prepared, approved, staging or stale with reason `page-removed`, drops its lease and records
   `organisation-tag-run.closed`. Nothing they proposed is applied; published runs stay as history. Deployment does not
   run it; it is verified separately on each installation.
10. **People wording.** On the employee record and in Personnel filters, "Group structure" becomes "Business Unit
    (from the company)". The Parent company and Business group lines and filters are removed; the
    `company_not_in_structure` quality value is kept (shared links) and reads "Company has no Business Unit".
11. **AI guidance.** The existing `organisation_tagging` guidance topic and `organisation_tagging_guidance` read keep
    their identity and fields and now point to the Organization page with new wording. No AI action or AI purpose is
    added; the new server actions are listed as backlog entry points in the capability inventory.

## Consequences

- Rewards › Organisation & route and Review Plans "Companies left out" link to the Organization page with Unmapped only.
- A company-scoped HR Admin who used to create companies under a parent can no longer do so (open risk; the plan said
  to keep it if the owner reported such users).
- Each re-tag chunk still takes the Access configuration write lock inside the projection owner (short, bounded
  chunks; not a read).

## Verification

Hosted only (alpha-focused-checks): doer/checker independence including a second login of the same Person, HR and
whole-group Group Rewards checkers, a company-scoped Group Rewards member refused, unrelated edits not making a change
out of date, competing changes and archived Business Units, future and backdated changes with history kept, the bulk
job's bounded chunks and idempotent retry, the legacy full footprint, the outbox event, the old route redirect, the
close step's dry run and events, unchanged ancestry, tenant isolation and the import preview.

## Reversed, 7 December 2026 (board bdaae643, plan revision 2)

The owner reversed this decision. The Group structure and organisation tags page (Configure mappings) is again where a
company's Business Unit and parent company are prepared, checked by a different person and published:
[ADR-0179](0179-reviewed-company-organisation-tagging.md) governs again. Built on branch
`claude/group-structure-restore-bdaae643`, migration 8450 (`8450_group_structure_restore`), not installed. This
reversal grants no deployment authority.

- **Code.** The Organization page's Business Unit column, change, check, bulk and import screens, its review page and
  its owner `core/company-business-unit.ts` are removed; the previous Organization company list and settings (including
  the Parent company field), People labels and filters, the Group structure page and its export, and the Rewards links
  to it are restored. Later work is kept (Rewards organisation sync and membership, cycle readiness, everything after
  8230).
- **Database (8450).** Grants only. The 2126 run functions get back their application grant with their installed bodies
  and authorization checks; the 8230 commands, readers and re-tag entry points lose theirs. Nothing is dropped: the
  columns, the `business_unit` and `closed` run kinds and states, the confirmed changes (published runs and their dated
  mapping rows), the proposals 8230's data step closed, their events and notices stay as history. Every organisation
  reader still orders all published runs by effective date, publication time and id, so a confirmed change keeps its
  place and a later reviewed proposal on the same date takes precedence.
- **Cutover fence.** 8450 refuses to install while any 8230 change waits for its check, any confirmed change still owes
  or failed its employee re-tag, or any re-tag job is queued or running. These are reconciled on the 8230 release first.
- **Retired re-tag kind.** `company_business_unit_retag` stays installed (bulk_job_kind row, lane, notices) because the
  worker readiness check requires every installed kind to be served; its handler now finishes with nothing to do. Its
  SQL entry points have no application grant, so nothing can queue one.
- **Closed proposals** stay closed: the legacy decide requires a prepared run and process an approved or staging one.
  The page shows them as "Closed — not published" with a plain explanation.
- **Owner exception, 7 December 2026 ("Restore as-is").** Restoring the page restores three allowlist entries the
  4 December change had removed, and the owner accepted them as they were before rather than rebuilding the page first:
  the Group structure export's request loop (`test/read-cost-ratchets/request-loops.json`,
  `app/admin/organization/organisation-tagging/export/route.ts`: 1), the unbudgeted mapping action
  (`test/read-cost-ratchets/unbudgeted-routes.json`,
  `organisation-tagging-actions.ts#processOrganisationAction`), and the definition-of-done gap
  `page:/admin/organization` (semantic, corpus), with the registry ceiling back to 362/351/232/4/345. These are the
  pre-8230 values, not new debt; the allowlists still only shrink from here. Follow-up raised to the board: move mapping
  publication into a background job so the action no longer needs the unbudgeted entry.
