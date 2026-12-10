# Rewards full set-up rights for Group Rewards, CTRO and HR Admin (whole group)

Date: 2 December 2026. Board item 44c00a5d (approved plan rev 1). Migrations 8050 (shared predicate, coordinator),
8070 and 8080.

## Owner decision

Group Rewards, CTRO and HR Admin own and oversee the Rewards set-up, so they create, edit and delete everything in the
Rewards module, for every company and Business Unit, with no scope assignment, and changes apply directly (no second
approval). The owner approved the plan's reading of the three roles:

- **HR Admin** means an HR Admin for the **whole group** (a group administrator: `super_admin`, or `hr_admin` with no
  company scope; or, once board df0567ea adds it, a Rewards-only whole-group HR Admin grant). An HR Admin who looks after
  only some companies keeps today's rights for those companies: full group rights would let them see and change other
  companies' profit figures, budgets, individual awards and the confidential Senior plan list.
- **Group Rewards** and **CTRO** mean people who hold the role for the whole group (`reward_group_role_grant`, as in
  board 5785648f). Someone set up as CTRO for only some companies, or holding a review seat, keeps that scope.

What stays fixed for everyone, the three roles included: nobody sees or sets their own reward line; the approval route
does not change (Group Rewards and CTRO approve only at their own step, HR Admin has no approval step); the
no-salary-reduction rule cannot be switched off.

## Decisions

1. **One authority predicate.** `app.reward_full_config_admin()` (8050) is the only "full set-up authority" check: a live,
   not-viewing-as user with an active whole-group Group Rewards / CTRO / Rewards-only HR Admin grant, or a group
   administrator. 8070 ORs it into the owner-owned authority functions (configuration editor, configuration page levels,
   Cycle readiness and everything that calls it — Organisation & route, Eligibility & dates, route dates, the Data Centre
   data check and certification —, Limit Controls / Budgets & limits / Exemptions, reward history upload, the Role
   permissions grid's immediate writers, extra page access, the Rules page). Purpose-owned objects
   (`app.reward_setup_allowed`, `app.reward_maintenance_delete`, rule 9) are not replaced: the predicate reaches them through
   owner functions and one once-per-statement permissive policy (`reward_page_grant`). TypeScript reads it through
   `rewardFullConfigAdminTx(tx)` (`packs/rewards/full-config.ts`).
2. **Role permissions grid.** The Group Rewards, CTRO and HR Admin columns are Full, and locked with the tooltip "This
   role always has full rights", on every configuration, data and access row (`REWARD_FULL_CONFIG_ROWS` /
   `app.reward_full_config_rows()`): Organisation & route (plans), PAT, salary structures, Matrices, Budgets & limits and
   Exemptions, Access, Cycle readiness, Eligibility & dates, Approval Matrix, Rules, Data Centre, data check, snapshot
   refresh and Senior plan amounts. 8070 removed saved cells that narrowed those cells and wrote one system change-log row
   per affected tenant. The HR Admin column is the role; a company-scoped HR Admin stays bounded by the outer predicates.
   CTRO review seats gain the data check and snapshot refresh on the reviews they hold (native capability parity).
3. **Deleting safely.** One owner of "this set-up item is removed": `reward_config_item_state` (owner-only). An item no
   review past Draft uses is deleted; one used by such reviews is archived ("Used by 3 released reviews – archived, not
   deleted") and those reviews keep the version they used. Nothing is hard-deleted. Both can be restored from the item's
   history. A removed item cannot be bound again (plan company bindings and review set-up). Every delete, archive and
   restore needs a reason and writes the Rewards change log in the same transaction. Covered kinds: salary structure and
   bonus matrix libraries, Rewards plans (policy groups) and PAT versions; the screens are the library pages, Earlier
   plans and PAT inputs. A draft review may also be deleted by the three roles (`app.reward_full_config_unit_delete`), with a reason,
   under the existing deletion checks.
4. **Lock-out protection.** A whole-group grant cannot be switched off when no other live holder of Group Rewards, CTRO
   or whole-group HR Admin rights (grant or group administrator) would remain (`reward_full_config_last_holder` trigger).
   Nobody changes their own whole-group role (unchanged rule of `app.reward_save_group_role`).
5. **Activity and notification.** Whole-group role changes are now written to the Rewards change log (area
   `group_role`) with who, when, before/after and the reason. Change-log recipients include the holders of the other
   set-up roles (whole-group grants including the future Rewards-only HR Admin grant, setup grants, seats and group HR
   Admins), never the actor.
6. **Data operations without a review seat.** A group HR Admin or `super_admin` holds no review seat, yet the plan gives
   the three roles snapshot refresh, the data check, reward history upload and the Senior plan list for every company.
   Each such command opts in per review and per operation (`load(..., delegate)` in `packs/rewards/service.ts`;
   `app.reward_full_config_delegate_begin`, 8080): the definer proves the authority and marks the transaction, and
   once-per-statement policies then admit exactly that review, as a Group Rewards seat reads it; the actor's own line is
   withheld from every output by the service (`visibleEntry`), as for a Group Rewards seat holder. The actor acts with
   Group Rewards' set-up view for that command only; decisions and figure edits never opt in, and the approval route
   still reads the seats, so HR Admin gains no approval step. The Data Centre data check (`app.reward_data_check`) and
   cycle refresh cover every review for the authority. Uploaded-award reviews are not delegated: their creation is a
   purpose-owned function that seats the creator as Group Rewards, and their commands run through purpose-owned upload
   functions (rule 9).
7. **Rules and Approval Matrix.** Their editable parts keep one owner each: the limit values on Budgets & limits, the
   dates on Eligibility & dates, the override switches and access types on Role permissions. The pages lead the full
   set-up authority there; the no-salary-reduction rule and the approval order stay fixed.

## Not in this decision (other lanes)

Matrices saves (`app.reward_matrix_save`, board e87723c4), off-cycle settings (board c0085e6b), review creation and the
Access › Users screens (boards 5785648f, b47378d2, df0567ea) and Review Plans population (board 347ff415) adopt the
predicate in their own lanes.

## Amendment, 8 December 2026: Security Center roles give no Rewards access (board 6b85f06a)

Migration 8890; see [2026-12-08-rewards-access-single-owner.md](2026-12-08-rewards-access-single-owner.md).

- **Decision 1** now reads: `app.reward_full_config_admin()` is a live, not-viewing-as, currently employed user with an
  active whole-group Group Rewards, CTRO or HR Admin (Rewards) grant. The group administrator branch (`super_admin`,
  `hr_admin` with no company scope) is removed; "HR Admin" in this ADR means HR Admin (Rewards), granted on Access ›
  Users. Group administrators who had these rights only through Security Center are listed once as Pending confirmation
  for Group Rewards to keep or revoke.
- **Decision 4** now reads: the last-holder guard counts only Rewards grants; a group administrator is never counted as a
  holder.
- **Decisions 5 and 6:** "group HR Admins" as change-log recipients and as data-operation actors means whole-group HR
  Admin (Rewards) holders.
