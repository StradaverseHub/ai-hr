# Rewards access has one owner: Access › Users

Date: 8 December 2026. Board item 6b85f06a ("Keep Rewards access separate from Security Center roles", approved plan).
Migration 8890 (`db/migrations/8890_reward_access_single_owner.sql`). Amends
[2026-12-02-rewards-full-config-rights.md](2026-12-02-rewards-full-config-rights.md) (decisions 1 and 4) and the
df0567ea amendment of [2026-11-30-reward-desk-limits-rules-access.md](2026-11-30-reward-desk-limits-rules-access.md).

## Owner decision

Security Center roles (HR Admin, system administrator) no longer give any Rewards access. Every Rewards role — Group
Rewards, HR Admin (Rewards), CTRO, Executive Chairman, Company CEO, BU CEO, PBP, Payroll, the Group ER contact — is
given, changed, given an end date or revoked only on Reward Desk › Access › Users. The people who had Rewards access only
through a Security Center role are listed once as Pending confirmation, with no access until Group Rewards keeps or
revokes it.

## Decisions

1. **One owner of Rewards authority.** The Rewards predicates read only Rewards grants: whole-group grants
   (`reward_group_role_grant`), company-scoped HR Admin (Rewards) grants (`reward_scope_grant`, role `hr_admin`, no
   cycle), review seats (`reward_member`), scope grants and the old company set-up grants (`reward_setup_grant`, kept
   until they are retired). The Security Center branches (`app.is_group_admin()`, `app.is_admin()`,
   `app.has_role_for(...)`, `role_assignment`) are removed from `app.reward_admin`, `app.reward_full_config_admin`,
   `app.reward_config_editor` (and `_anywhere`, `_companies`), `app.reward_actor_holds_role`, `app.reward_er_case_allowed`,
   `app.reward_role_permission_immediate`, the scope-grant and access-scope readers, the change-log recipients and the
   last-holder guard. Every Rewards grant read shares one principal check, `app.reward_grant_principal_current()`: a
   live, current principal, not in a View as session, and a current employee (People Management decides leavers, so a
   leaver's access turns inactive by itself).
2. **HR Admin (Rewards).** "HR Admin of a company" in Rewards (`app.reward_admin(company)`) is a current whole-group HR
   Admin (Rewards) grant, or a company-scoped HR Admin (Rewards) grant naming that company. Company-scoped holders have
   no set-up rights for the group (decision 1 of the full-config ADR still applies only to whole-group holders). A
   Rewards-only whole-group HR Admin grant made under df0567ea now also answers "HR Admin of the company" — the one
   documented widening, proved in `test/reward-access-8890-upgrade.test.ts`; before 8890 only Security Center gave it.
3. **The first set-up door.** While a group has no current Group Rewards person
   (`app.reward_config_group_rewards_reachable()` is false) the Security Center group administrator may name the first
   Group Rewards person, never themself and no other role (`app.reward_access_bootstrap_allowed()`; Activity action
   `bootstrap-granted`). Once a Group Rewards person exists the door is shut.
4. **The one-time carry-over.** 8890 lists every live login that held `hr_admin` or `super_admin` in `role_assignment`
   and no current Rewards grant, seat, scope grant or set-up grant (`reward_access_carryover`, owner only, one row per
   person, populated by the owner-only `app.reward_access_carryover_populate()` inside the migration). The proposed role is
   HR Admin (Rewards); the proposed scope is what the person effectively had: the whole group for a system administrator
   or a group-wide HR Admin, otherwise the assigned companies and their child companies. One system Activity row per
   tenant records the list. Only a current whole-group Group Rewards holder decides (`app.reward_access_carryover_decide`):
   Keep (whole group or chosen companies, a start and optional end date, a reason) writes the grant through the same
   writers Access › Users uses; Revoke gives nothing and leaves the Security Center role untouched. Never one's own row.
   People who held a Rewards grant or seat as well keep exactly that grant's access.
5. **Last holders.** The last-holder guard counts only Rewards grants; platform roles never count as a holder.
6. **Quarterly review.** Group Rewards marks the list reviewed (`app.reward_access_review_mark`, `reward_access_review`,
   owner only, one Activity row). The page shows the last review and a reminder once 90 days have passed. A Today card for
   Group Rewards is not built in this change (the reminder is on the Access page).
7. **Company CEO and BU CEO** rows on Access › Users edit Organisation & route's own seat record (`setRewardOrgSeat`);
   the Organisation & route page remains a second door to the same record.
8. **Data.** New tables have row security on, no policy and no application grant; only the owner definers read and write
   them (as 8410). `reward_scope_grant.cycle_id` is NULL only for HR Admin (Rewards) rows; one live HR Admin (Rewards)
   company grant per person.
9. **Stage restrictions.** The 2250 restrictive policies on `reward_entry` updates and `reward_decision` inserts confine
   holders of GR, CTRO and EC group roles to their stage. HR Admin (Rewards) is an administrator role, not a review stage,
   so holding it alone no longer triggers that confinement. A kept carry-over therefore acts on figures and decisions
   (for example cancelling a started review) as the platform HR Admin did before. A person who also holds GR, CTRO or EC
   stays confined exactly as before.

## Not changed

Security Center itself (roles, groups, data permissions); the purpose-owned objects (`reward_access_policy_event`, the
`reward_cycle_insert` policy); the dispatcher's context gates. Payroll, People and other modules' use of Security Center
roles is unchanged.
