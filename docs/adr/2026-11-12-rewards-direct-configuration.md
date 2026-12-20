# Rewards configuration is saved directly by its accountable editors (board 60f1fdcd)

Date: 12 November 2026. Status: accepted by the board item owner (plan approved on item 60f1fdcd); source on branches
`claude/board-rewards-governance-20261112` and `claude/board-rewards-governance-owner-fns-20261112` (migration 5580), not
installed. Applies with board item 2103041d (PAT Inputs grid).

## Decision

Rewards configuration is changed directly by the person accountable for it. The second-person confirmation is retired
for salary structures, bonus matrices, company PAT, the Shared Rewards Configuration plan, Senior plan selection and
amounts, budget-cap exemptions and the unit set-up release to the BU CEO. Each item is either **Draft** (optional work
in progress) or **Active**. A legacy item waiting for a second person reads as Draft, keeps its content, and can be made
active in one step by an editor.

Control comes from three things instead of a second person:

1. **Review before saving.** Each command computes one server summary (`packs/rewards/config-change-model.ts`): the
   changed values, the reviews the change reaches and what happens to them. High-impact changes show it to the editor
   and need a reason: changing PAT, a salary structure, a bonus matrix or a budget limit once a review using it has
   been released; releasing a review to the BU CEO; removing someone's access. The save carries the summary digest and
   is refused ("This changed. Review the summary again") when the recomputed summary differs.
2. **The change log.** `reward_config_change` is append-only. Every command writes exactly one row (who, when, area,
   item, companies, version, reason, bounded old/new values, high impact) in its own transaction through
   `app.reward_config_change_record`, so a failed command leaves no row. Rows never carry an individual's pay; rows about
   named reviewees record their entries and row security never returns a row about the reader's own entry. The page
   `/admin/rewards/change-log` filters and exports it to Excel (formula-safe cells, bounded, audited).
3. **A notice to co-administrators.** Each save emits one `rewards-config.changed` event; the recipients are the other
   current Group Rewards, CTRO and HR Admin holders for the change's companies, never the editor's own person.

Versions are never overwritten. Restoring a salary structure or bonus matrix version copies its values into a new
draft; restoring PAT figures loads an earlier version into the grid as edits that save as a new version. Reviews that
consumed a version keep it (ADR-0137 lineage).

## What stays exactly as it was

- The approval route (BU CEO, BG CEO, Group Rewards, CTRO, EC, Payroll) with a different signer at each stage
  (ADR-0099). Nobody sees or sets their own reward. No salary reduction (Senior and upload). A change to a released
  review recalculates it and tells the current approver (the existing final-pool-changed notice).
- ADR-0137 shared-policy versions, immutability and lineage.
- Basis and stale refusals, locked set-up after release with a controlled change and reason, source invalidation and
  legacy markers from `docs/adr/rewards-unit-preparation.md`.
- Access requests from CEO proxies and PBPs keep their pending route and independent decider (0947).
- **Self rule.** Nobody changes their own access: an immediate access change may remove the editor's own seat but may
  not add, re-role or lengthen a seat for the editor's login or another login of the same person
  (`app.reward_access_self_change_guard`). Nobody changes the permission switches for a role they hold
  (`app.reward_actor_holds_role` restrictive policies on `reward_role_permission`).

## Decisions this supersedes

- `docs/adr/rewards-unit-preparation.md` (board a24cb308): "requires a second Group Rewards person to release",
  "checker must differ from every step's doer" — superseded for release independence. The step proofs (current doer
  at confirm), basis, expected release and reopen reason stay.
- The library / PAT / plan maker-checker introduced by commit f77557e00 (5 Nov 2026, "add checked libraries PAT and
  approved plan creation", migrations 2203/2204/2205); the Senior and exemption checks of a85d56b89 (29 Oct 2026,
  migration 0689); the creator-independence rule of 9fc296278 (9 Nov 2026, migration 4100) and the uploaded-award
  checker of cc9599a4a (5 Nov 2026, migration 2208). The board items that approved those features are not re-read
  here; the commits name the behaviour.
- 51f45fb0's second approval for access changes was already narrowed by a988d4503 (3 Nov 2026, migration 0947: Group
  Rewards, CTRO and HR Admin apply immediately). That is now the rule for all Rewards configuration.

## Database boundary and the parts not yet in effect

Migration 5400 (draft block 5400–5419) applies as the restricted `ai_hr_owner` and replaces **no purpose-owned
object** (docs/SCALE-AND-RELEASE-RULES.md rule 9). The 2205 identity guard `app.reward_setup_identity_guard`
(owned by `ai_hr_reward_setup_reader`) carried the "a different person must confirm" refusals; its three triggers are
re-pointed at the owner function `app.reward_config_identity_guard` with the same PERSON stamping and lineage. The
dropped CHECKs, the PAT update policy and `app.reward_setup_immutable` / `app.reward_plan_setup_immutable` /
`app.reward_preparation_check_guard` are owner objects. The installed PAT confirmation trigger
(`app.reward_pat_confirm_apply`) is unchanged: a PAT Draft is stored as the existing `pending` working version and
"make active" is its pending→confirmed transition, so repricing is byte-identical.

Three rules sat inside purpose-owned definers the migration owner cannot replace. On 12 November 2026 the owner chose
**option 2** for them: new functions owned by the migration owner, with their own row-security policies and grants,
replace the application paths; the purpose-owned functions stay installed byte for byte and are no longer called by
those paths. Migration 5580 (draft block 5580–5599, branch `claude/board-rewards-governance-owner-fns-20261112`):

1. **CTRO and HR Admin edit Salary Structures, Bonus Matrices and company PAT.** `app.reward_config_editor(company)` is
   Group Rewards (the unchanged `app.reward_setup_allowed`), CTRO (whole-group grant, setup grant, or a review seat in
   the company) or HR Admin over the company (`role_assignment` checked against the session grants). A null company is
   a group-wide item and needs group-wide authority, so a company-scoped HR Admin is refused on structures and
   matrices but edits PAT for the companies they look after. Viewing as someone never edits. Permissive policies on
   `reward_library`, `reward_library_version`, `reward_pat_version` and the library revision audit admit the editor;
   the four write triggers that called purpose-owned guards (`reward_library_input_guard`,
   `reward_library_capture_revision`, `reward_pat_input_guard`, `reward_pat_confirm_apply`) are re-pointed at owner
   copies with the editor predicate. The PAT repricing chain (`app.reward_config_pat_affected_units`,
   `…_apply_confirmed_pat`, `…_reprice_draft_pat`) is the installed body with only the authority test and names
   changed. The page readers (grade choices, companies, company structure, PAT history, library usage and lock) have
   owner copies too, used through `packs/rewards/setup-config-query-port.ts`. The Rewards Access grid shows Group
   Rewards, CTRO and HR Admin as Full on these three rows only.
2. **Reviews from an active plan, by whoever made it active.** `app.reward_config_create_planned_unit` is the 2205
   creator with the 4100 lock order and without the activator exclusion. Its authority stays **Group Rewards**: the
   creator takes the review's Group Rewards seat, which also sees EC-confidential people, so CTRO and HR Admin do not
   create reviews. As the owner of `employment` and `person` it reads only committed rows (`import_pending_attempt_id IS
   NULL`), as the staged-import policies do for the purpose reader. The annual-admission guard
   (`app.reward_policy_binding_guard`, owner-owned) admits this owner writer only while the call runs (its transaction
   id in a local setting, and the owner role, which the application role cannot assume); every snapshot and binding
   check is unchanged.
3. **The uploader makes their own uploaded awards active.** The 2208 binding triggers are re-pointed at
   `app.reward_config_uploaded_binding` (runs as the writer, so the purpose-owned validation and editable-lines checks
   keep their callers' rights) and `app.reward_config_uploaded_binding_check` (owner; reads the whole-file rows and
   computes the same digest). Only the uploader-versus-checker rule is gone: the unchanged current upload, valid awards,
   refresh and BU-stage rules stay, and the review route still needs the current version to be active.

Owner copies read forced tables through row security. Where the purpose reader had its own policy, an owner policy with
the same predicate and the editor in place of Group Rewards is added; none is wider than the caller's own
configuration authority. The change-log writer and reader and the notice recipients use the editor predicate; notices
also reach HR Admins over the change's companies (group-wide HR Admins for group-wide items), never the editor.

Still not in this change, and still Group Rewards only: the Shared Rewards Configuration plan (its commit definer
`app.reward_setup_policy_commit` and the plan tables), Senior plan and budget-cap exemption (`reward_governance`
policies), Review Set-up release (`app.reward_preparation_view` names a Group Rewards doer), uploaded-award uploads
themselves and Limit Controls. Each would need the same treatment.

**Composition with the Role permissions grid (board db14e49c, migration 5520).** That migration is not on this branch
and installs before this one. Its owner `app.reward_setup_page_allowed` overlaps `app.reward_config_editor`; this
migration keeps its `role_permission` branch of `app.reward_config_change_record` (behind `to_regprocedure`). Its
restrictive application-role policies on `reward_library`, `reward_library_version`, `reward_pat_version` and
`reward_plan_setup` read `app.reward_actor_page_level`, which considers only Group Rewards, CTRO and EC and whose
catalogue gives CTRO View only on structures and matrices and HR Admin nothing. When both are installed the integrator
must give CTRO and HR Admin Full on `salary.view`, `bonus.view` and `pat.manage` in `packs/rewards/access-policy-model.ts`
and `app.reward_role_default_level`, and include `hr_admin` in `app.reward_actor_page_level`; otherwise those
restrictive policies refuse what this migration admits.

**Composed at the board release integration (migration 5600, 13 November 2026).** Both are installed in journal order
(5520, then 5580, then 5600). `5600_rewards_config_editor_role_levels` replaces only owner-owned functions from 5520:
`app.reward_role_default_level` gives Group Rewards, CTRO and HR Admin Full on `salary.view`, `bonus.view` and
`pat.manage` (mirrored in `packs/rewards/access-policy-model.ts`; options unchanged, so structures and matrices offer
Full / View only / — and PAT offers Full / —), and `app.reward_actor_page_level` also counts `hr_admin`. It adds
`app.reward_config_page_allowed(company,page,operation)`: the configuration editor (manage) or viewer (library_view)
of the company and the page's row (Full = manage, View only = library_view), used by the library page, the library
save and preview, each PAT row save, and the Rewards menu. The grid still only narrows: CTRO or HR Admin at View only
read structures or matrices and cannot write them (the 5520 restrictive policies refuse the write); at — the page,
its rows and its menu entry are gone; a company-scoped HR Admin holding Full is still refused on group-wide items,
because `app.reward_config_editor(NULL)` stays the outer limit.

**Restricted-owner audit (13 November 2026, also in 5600).** On an installation the migrations run as the restricted
`ai_hr_owner`, which owns the owner-owned definers and the forced tables they read, and is not a superuser; CI builds
every database as a superuser, which bypasses row security and EXECUTE checks alike.
`test/restricted-owner-release-upgrade.test.ts` applies the release as the owner and compares catalogues but runs no
application path, so the audit was done from the policies. For every owner definer in 5400, 5500, 5520, 5540, 5560,
5580 and 5600:

| Definer | Forced table or callee | Owner admitted by |
| --- | --- | --- |
| `reward_config_identity_guard` (5400) | `reward_policy_group_version` S; `reward_plan_setup` S | `reward_policy_group_version_owner` (0580, `app.acting_as_owner()`); `reward_plan_setup_read` (2204) / `reward_plan_whole_group_catalogue` (2250): plan saves need Group Rewards with group authority, so both hold |
| `reward_actor_holds_role`, `reward_config_editor` and its viewers (5400, 5580) | `reward_setup_grant` S (own rows); group grants | `reward_setup_grant_read` (2203); `reward_group_role_owner` (2250) |
| `reward_config_change_record` (5400/5520/5580) | `reward_access_request` S; `reward_config_change` I | `reward_access_request_owner` (0681); `reward_config_change_owner` (5400) |
| `reward_config_change_recipients` (5580) | `reward_config_change` S; `reward_group_role_grant` S; `reward_setup_grant` S (all holders) | 5400; 2250; **gap: only the caller's own grant was visible**, fixed by `reward_setup_grant_config_owner` (5600) |
| Limit Controls definers (5500) | `reward_limit_version`, `reward_unit_limit_pin` | their `_owner` policies (5500) |
| Off-cycle definers (5540) | `reward_offcycle_year`; limit tables | `reward_offcycle_year_owner` (5540); 5500 |
| `reward_config_company_eligible` / `_companies` (5580) | exclusion, classification, registration | 0680 / 2108 (`current_user<>'ai_hr_app'`); `company_registration_config_owner` (5580) |
| `reward_config_policy_source` (5580) | policy group, version, target | 0580 owner policies |
| `reward_config_library_used_by` (5580) | `reward_plan_company` S | **gap: native library-view predicate only, so CTRO / HR Admin editors saw an empty list**, fixed by `reward_plan_company_config_owner` (5600) |
| `reward_config_library_locked`, PAT input guard and affected units (5580) | `reward_unit_setup` S | `reward_unit_setup_pat_config_owner` (5580) |
| `reward_config_library_capture_revision` (5580) | `reward_library_revision_audit` I | `reward_library_revision_audit_config_owner` (5580) |
| PAT history and repricing chain (5580) | `reward_pat_version`, `reward_pat_basis`, `reward_governance`, `_public`, `_history`, `reward_unit_setup` | the 5580 `_config_` policies (editor of the company; draft units for governance) |
| `reward_config_uploaded_binding_check` (5580) | `reward_uploaded_version`, `_review`, `_award` S | `reward_uploaded_version_read`, `reward_uploaded_review_read` (2208); `reward_uploaded_award_config_owner` (5580) |
| `reward_config_create_planned_unit` (5580) | plan company, company-year review, PAT, unit setup, classification tables | 2203 / 2204 / 0680 / 2108 / 2126 / 5580 policies |
| | **EXECUTE on `app.reward_architecture_for_source` and `app.reward_snapshot_pay_change_kind`** (owned by `ai_hr_reward_setup_reader`; granted only to `ai_hr_app`, and to nobody) | **gap: creating a review from a plan failed with "permission denied" on every installation.** 5600 adds owner copies (`app.reward_config_architecture_for_source`, `app.reward_config_snapshot_pay_change_kind`, installed bodies; the purpose org-tags call becomes the 5580 owner copy) and owner SELECT policies on `job_architecture_position_revision`, `job_architecture_catalogue_revision` and `reward_snapshot_comp_movement` with the purpose reader's predicates, and re-creates the creator calling them |

Tables that are not forced (`reward_unit`, `reward_cycle`, `reward_member`, `reward_entry`, `employment`, `person`,
`assignment`, `compensation`, `company`, `app_user`, `role_assignment`, `domain_event`, `movement_event_type`) are
read by their owner without row security. `test/rewards-config-owner-paths.test.ts` now checks that `ai_hr_owner` may
execute every function the board owner definers call.

**Loose ends closed in 5620 (13 November 2026).** `5620_rewards_config_grants_creator_lock` replaces only the
owner-owned creator and changes grants:

- EXECUTE on `app.reward_config_editor`, `app.reward_config_viewer`, `app.reward_config_library_viewer`,
  `app.reward_config_editor_anywhere` (granted to PUBLIC by 5580) and `app.reward_config_creating` (PUBLIC by default)
  is revoked from PUBLIC. `app.reward_config_editor` is granted to `ai_hr_app`, `ai_hr_reward_setup_reader` and
  `ai_hr_reward_preparation_reader`, the non-owner roles that reach the 5580 permissive policies on `reward_library`,
  `reward_library_version` and `reward_pat_version`; the viewer, library viewer and editor-anywhere predicates to
  `ai_hr_app` (application calls only); `app.reward_config_creating` to `ai_hr_app` and `ai_hr_reward_setup_reader`,
  the roles besides the owner that insert reviews and so run the SECURITY INVOKER annual-admission guard.
  `test/rewards-config-grants-lock.test.ts` derives the needing roles from the catalogue.
- The creating flag is not a bypass: `app.reward_config_creating()` is true only when the setting holds this
  transaction's id **and** the current role holds the owner of `app_user`; the guard evaluates it as the inserting role,
  so the application role that forges the setting still gets "Use approved Rewards annual admission" (tested with a
  Group Rewards administrator copying a real annual review).
- `app.reward_config_create_planned_unit` hashed the company-year lock key from a plan-year subquery taken before any
  check, so a caller whose plan the function cannot see locked on NULL (no lock). It now checks authority, reads the
  year itself under its own row security, refuses an invisible or non-active plan before that lock, and confirms the
  locked plan still has that year. Lock order and every other line of the 5600 body are unchanged.

**Owner decision of 13 November 2026 (CTRO and HR Admin create unit reviews): not yet built.** Review creation still
needs Group Rewards. Two things in the code stand in the way and need an owner ruling first (see the board release
report). New annual reviews start in set-up, and `reward_preparation_unit_withholding` hides them from anyone without a
Group Rewards, CTRO or Executive Chairman seat, so an HR Admin without a seat would never see the review they created.
Creation also runs the snapshot and budget steps in the creator's own session (`createRewardUnitTx`): the governance
rows, the budget basis (`app.reward_record_pat_basis`), OneHR sources and job architecture all require a Group Rewards
seat. A CTRO seat does not satisfy them.

Left as it was (it predates this release; the purpose creator had the same predicates): a Group Rewards user whose
setup authority covers only some companies cannot create a review from a plan that spans other companies, because
`reward_plan_setup`, `reward_library(_version)` and `reward_setup_cycle` admit the creator only with group-wide or
all-company authority.

Version restore for the Shared Rewards Configuration and the Rewards Access permission grid is also not in this change
(the permission grid is rebuilt by board item db14e49c, which builds on this module).

## CTRO and HR Admin create unit reviews from an active plan (board 9f987772, migration 7710)

Built 30 November 2026 on main 414bf08 plus the grid completion fix (Part A, found during this item). It supersedes the
paragraph above, "Owner decision of 13 November 2026 ... not yet built". Creation now runs from the Review Plans grid
(board 0c0d8710, `/admin/rewards/review-plans`): "Create reviews" queues the `reward_plan_reviews` bulk job, and each
company's worker step makes the ready plan active and calls `app.reward_config_create_planned_unit`, then the shared
completion `completePlannedRewardUnitTx` (`packs/rewards/service.ts`). The plan page `/admin/rewards/plans` remains only
as a redirect; its unreachable preview-then-create path (`previewRewardPlanCreation`, `createRewardPlanReviews`,
`app/admin/rewards/plans/actions.ts`, `creation-preview.tsx`, `new-plan.tsx`, `uniform-choice.tsx`) was removed.

**The four owner decisions of 13 November 2026, as built:**

1. **Seat: none.** A CTRO or HR Admin creator gets no `reward_member` row. Only a creator who passes
   `app.reward_setup_allowed(company,'manage')` (Group Rewards) is seated, as before. Creating a review never widens
   anyone's access to pay or EC-confidential people. Seats are still given out through Rewards Access, and the self rule
   still applies there.
2. **Set-up steps stay with Group Rewards.** They reach a seatless review only through an active, eligible whole-group
   Group Rewards grant (`app.reward_config_group_rewards_reachable`). If none exists, the grid row reads
   "No Group Rewards person can reach this review" (`no-group-rewards`), the worker skips that company and the creator
   refuses it.
3. **Own pay is refused for CTRO and HR Admin.** After the roster loop the creator refuses when any entry's employment
   belongs to the creator's PERSON. Every login of that person is caught, and the company's transaction rolls back.
   The grid shows "Includes your own pay - another administrator must create this review" (`own-pay`). It is
   computed once per statement from the viewer's own employments, with the roster's org-tag and Business unit rule at
   the year's snapshot date. Group Rewards keep creating reviews that include themselves, seated.
4. **Plan page.** It is already visible to CTRO and HR Admin through board 0c0d8710 (`plans.manage` Full by default,
   Full / View only / —). The create step and the creator need Full (`app.reward_config_page_allowed(company,
   'plans.manage','manage')`). At View only the page is read-only without the create step. At — the page, its menu
   line, the create step and the creator are refused.

**Owner answers of 30 November 2026:**

- The Review Plans files and functions may change: `packs/rewards/review-plans*.ts`,
  `app/admin/rewards/review-plans/*`, and `app.reward_review_plan_metadata`, `_activate` and `_rows`. Each is restated
  from its 6100 body with only the marked changes.
- CTRO and HR Admin with Full on the plan page may make a ready plan active as part of creating its reviews
  (`app.reward_review_plan_activate` now needs Full on the plan page, not Group Rewards). The own-pay and
  no-Group-Rewards refusals still apply and are re-checked at creation.
- The two refusals show as grid row statuses (computed set-based inside `app.reward_review_plan_rows`) and as worker
  skip reasons, in all six locales.
- The missing governance and confidentiality completion of grid-created reviews was fixed separately (Part A,
  `completePlannedRewardUnitTx`), and this change builds on it.
- The leftover plan-page files and paths were deleted, together with the tests that only exercised them
  (`test/rewards-plan-review-creation-chunked.test.ts`, and parts of `rewards-config-list.dom`,
  `rewards-setup-owner` and `rewards-setup-presentation-snapshot`).

**How a seatless creator is admitted (migration 7710, owner-owned only).** The creator writes one
`app.reward_config_creation_lease` row (tenant, transaction id, actor, company, plan group, unit, seated) after its
authority and plan checks. The table is FORCE row security, owner-only (`app.acting_as_owner()`), and has no grants.
`app.reward_config_created_unit_complete` deletes the row in the same transaction. Owner policies admit only what the
lease names, through once-per-statement answers (ADR 0181 form): `reward_setup_cycle` read and insert for the lease's
plan group, and `reward_company_year_review` insert for the lease's company. The annual-admission guard
(`app.reward_policy_binding_guard`) admits the owner creator, inside `app.reward_config_creating()` only, for the
lease's company. The completion reads through `app.reward_config_created_unit_source`: entries, binding,
confidentiality floors, OneHR results through the owner copy `app.reward_config_onehr_source`, and architecture
through `app.reward_config_architecture_for_source`, which now also admits the leased unit. The engine runs in
TypeScript. `app.reward_config_created_unit_complete` stores the result. It accepts only the enrichment keys of the
review's own entries, a first governance row with the bound PAT inputs, no Senior awards and a 64-hex basis. It
computes the PAT basis fingerprint as the installed recorder does, without that recorder's Group Rewards seat test.
Group Rewards use the same functions, so there is one code path.

**Creator view.** `app.reward_config_creator_unit_ids()` lists the annual planned reviews created by any login of the
viewer's person whose company they still edit. `app.reward_config_creator_setup_rows()` projects only unit-level
set-up progress: company, Business unit, cycle, snapshot, each step's confirming person and time, expected release,
release status and history. It never returns entries, checks or budget inputs. Owner SELECT policies on
`reward_governance` and `reward_governance_history` admit those units. Review Set-up lists them view only, the detail
page falls back to this view, and the Review Set-up menu line (a Quick actions entry after PR 366) appears when the
viewer has any.

**Change log and notice.** Each run in which reviews were created without a seat writes one `plan` / `reviews-created`
change row for all of the run's companies. It sends one `rewards-config.changed` notice, "Reviews created by [name]
from Review Plans [year] - set-up waiting", to the co-administrators, Group Rewards included. Both are written in the
job's finalize, fenced on its lease and recorded once through the job plan. Group Rewards runs are unchanged, with
no notice. Each company keeps its `reward-plan.review-created` audit event, written in its own step transaction.

**Restricted-owner audit for 7710** (the table format above):

| Definer | Forced table or callee | Owner admitted by |
| --- | --- | --- |
| `reward_config_create_planned_unit` (7710) | `reward_plan_setup` S (per-company 0c0d8710 plans), `reward_plan_company` S, `reward_library(_version)` S, `reward_pat_version` S, `reward_unit_setup` I | 6100 `reward_year_*_owner` (plan page view), 5600 `reward_plan_company_config_owner`, 5580 `reward_pat_config_read`, 5580 `reward_unit_setup_pat_config_owner` (editor) |
| | `reward_setup_cycle` S/I; `reward_company_year_review` I | **gap for a seatless creator (Group Rewards only, and group-wide only)**, admitted by `reward_config_creation_cycle_read` / `_insert` (lease group) and `reward_config_creation_year_insert` (lease company) |
| | `reward_group_role_grant` S (reachability); `app.reward_config_creation_lease` I | 2250 `reward_group_role_owner`; `reward_config_creation_lease_owner` |
| `reward_config_architecture_for_source` (7710) | as 5600 | as 5600; the gate also admits the leased unit |
| `reward_config_onehr_source` (7710) | `performance_onehr_result`, `review_cycle`, `employment`, `reward_unit`, `app_user` (not forced) | owner; callees `login_blocked`, `is_self_person`, `reward_config_created_unit` owner-owned |
| `reward_config_created_unit_source` (7710) | `reward_unit_setup` S, `reward_pat_version` S; `reward_member`, `reporting_line`, `reward_entry` (not forced) | 5580 config owner policies (editor) |
| `reward_config_created_unit_complete` (7710) | `reward_governance` I/S, `reward_governance_public` I, `reward_pat_basis` I, `reward_unit_setup` S; triggers `reward_bound_pat_inputs` (setup reader), `reward_preparation_check_guard` (invoker) | 5580 `reward_pat_draft_governance_config_owner`, `reward_pat_draft_public_config_owner`, `reward_pat_basis_config_owner` (editor, draft review); `reward_pat_basis_fingerprint` owner-owned (2205, never re-owned) |
| `reward_config_creator_setup_rows`, `reward_config_creator_unit_ids` (7710) | `reward_governance` S, `reward_governance_history` S; `reward_unit_setup` S | `reward_config_creator_governance_read`, `reward_config_creator_history_read` (creator units, once per statement); 5580 unit setup config owner |
| `reward_review_plan_rows` / `_metadata` / `_activate` (7710) | as 6100 | as 6100; `reward_config_group_rewards_reachable` owner-owned |

The one callee `ai_hr_owner` does not own is `app.reward_setup_allowed`, which is purpose-owned
(`ai_hr_reward_setup_reader`, 2204) and which 7710's `reward_review_plan_rows`, `reward_config_review_creation_allowed`
and the creator call, as the 5620 creator already did. A migration cannot grant it (rule 9). Installations hold the
grant as the DBA prerequisite `deploy/runner-control/rewards-deletion-role-prerequisite.sql`, and `deploy/deploy.sh`
refuses activation without it, so this is not a new installation dependency. `test/rewards-config-owner-paths.test.ts`
lists it as that prerequisite and, since 7710, also audits the `reward_review_plan_*` definers.
`test/rewards-config-editor-review-creation-db.test.ts` runs the CTRO worker step with the migration owner's tables
and functions given to the NOSUPERUSER / NOBYPASSRLS `ai_hr_owner`, plus the same prerequisite grant, then rolls back. `test/rewards-config-grants-lock.test.ts` checks
the 7710 grants: no PUBLIC EXECUTE, the application role only on its five entry points, and owner-only policies.

**Uploaded awards (owner answer of 30 November 2026).** An uploaded-awards company stays with Group Rewards, because
`app.reward_create_uploaded_unit` is purpose-owned and seats its creator. For a CTRO or HR Admin creator its grid row
reads "Uploaded awards - Group Rewards creates this review" (`uploaded-group-rewards`, set-based in
`app.reward_review_plan_rows`), and the worker skips it with the same reason.

## Interface for other Rewards configuration pages

`packs/rewards/config-change.ts` is the reusable seam (Limit Controls fc804e8c and the Role permissions grid db14e49c
build on it):

- `rewardConfigSummary({area,itemLabel,lines,affected,highImpact})` and `rewardConfigLines(before,after,label)` build a
  bounded summary; `rewardConfigSummaryDigest(summary)` is its digest.
- A page's preview action returns `{summary,digest}` computed in a read transaction; the command recomputes the same
  summary in its write transaction and calls `assertRewardConfigReviewed(summary,{reason,digest})`.
- After applying the change the command calls `recordRewardConfigChangeTx(tx,ctx,{area,action,itemId,itemLabel,
  companyIds,versionRef,reason,summary,subjectUnitId?,subjectEntryIds?,restoredFrom?})`.
- `app/admin/rewards/review-before-saving.tsx` renders the dialog (`ReviewBeforeSaving` for server forms,
  `ReviewBeforeSavingDialog` for client pages).

## Amendment, 2 December 2026: Group Rewards, CTRO and Executive Chairman are whole-group roles (board 5785648f)

Owner-approved plan 5785648f. Group Rewards, CTRO and Executive Chairman cover the whole group through
`reward_group_role_grant`, with no scope assignment:

- An active, eligible whole-group holder counts as covering that role on every company and review
  (`app.reward_group_coverage_roles`), on the Access Users count, the coverage views and the removal guard
  (`packs/rewards/maintenance.ts` `applyAccess`, matching the database guard in `app.reward_access_request_apply`).
  `app.reward_access_group_holders()` (migration 8090) returns the holders to the people who administer Rewards access.
- **Group Rewards cannot be per-review.** The access writers refuse a per-review Group Rewards seat
  (`wholeGroupOnly`); old per-review seats stay as history, show as "one review (old set-up)" and may be removed while a
  whole-group Group Rewards covers the review. Copying an earlier cycle never copies them.
- **Creating a review seats nobody.** Migration 8090 restates `app.reward_config_create_planned_unit` without the
  creator's Group Rewards seat; every creation needs an active, eligible whole-group Group Rewards holder (previously
  only creators without set-up authority did). The creation lease still admits the completion in the creating
  transaction. The uploaded-awards creator `app.reward_create_uploaded_unit` is purpose-owned (scale rule 9) and still
  seats its uploader; that seat is an old-set-up seat like any other.
- The section above that lets Group Rewards act "seated" on the reviews it creates is superseded by this amendment.
