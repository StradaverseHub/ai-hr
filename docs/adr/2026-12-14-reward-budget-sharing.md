# Budget sharing within a Business Unit (POOL-11)

Status: implementation candidate for approved board item 189d139a (plan revision 1). Verification and release are
separate. Migration `9110_reward_budget_sharing`.

Amends [Rewards Limit Controls](2026-11-12-rewards-limit-controls.md) (the fixed `pool.separate` invariant) and
[ADR 0137](0137-shared-rewards-policy-versions.md) ("does not share a company's monetary budget with another company").

## Context

Every year-end review prices one company's merit, promotion and special adjustment pools (Standard and JG H) and its
bonus pool. Rule POOL-03 and the fixed Limit Controls invariant `pool.separate` keep each pool, plan and company
separate, so a Business Unit whose companies under-spend and over-spend cannot balance across them, even with the
Group's approval. The board item asks for a narrow exception: a Business Unit with special approval may move surplus
budget between its own companies, each move approved by Group Rewards.

## Decision

1. **The invariant.** `pool.separate` becomes "separate, except an approved POOL-11 transfer". POOL-03 now reads: "Money
   cannot move between the three pools, between the Standard and JG H plans, or from one company to another, except
   within a Business Unit that holds a budget-sharing exemption (POOL-11)." POOL-11 is a new rule. CFG-01 mentions the
   second exemption. 0137's sentence stays true of shared policy versions: a version still shares no money.
2. **The exemption.** A second exemption type, "Budget sharing within Business Unit", one row per tenant, year-end cycle
   and Business Unit (`reward_budget_sharing`), with the companies included (all ticked by default, at least two), the
   budgets covered (salary increase, bonus or both), approved by, approval date, approval reference, optional
   attachments (PDF, PNG or JPEG, at most five) and a reason. The Business Unit is the global `business_unit` that the
   companies' year-end reviews share (`reward_unit.business_unit_id`). Limit Controls edit authority edits it (Group
   Rewards, CTRO and HR Admin (Rewards) with whole-group full set-up); Limit Controls view authority reads it. Every
   change goes through the configuration change seam (area `exemption`, Activity › Configuration). Removing it keeps
   the row inactive: no new transfer can be raised or approved; approved transfers stay until reversed.
3. **A transfer.** One amount, in whole ringgit, from one included company's review to another's, within one budget,
   plan and (salary only) pool. The BU CEO, Group Rewards or the CTRO raises it, holding that seat on both reviews, while
   both reviews are in Draft or with the BU CEO and neither is an uploaded review. Group Rewards approves or returns it,
   holding the Group Rewards seat on both reviews, until either review passes Group Rewards; a review cannot pass Group
   Rewards while one of its transfers waits. The raiser's seats reverse a waiting or approved transfer, with a reason,
   while both reviews are before Group Rewards. Group Executive Chairman direct reports and the EC plan are outside
   sharing.
4. **Surplus.** Surplus = pool after approved transfers − amount recommended − transfers out still waiting. A raise or
   an approval above the giving company's surplus is refused. The command first takes the Business Unit's transfer lock
   (`pg_advisory_xact_lock` on tenant, cycle and Business Unit) and share-locks both reviews, then works out both
   companies' budgets with the deterministic engine (the set-based financial reader), then calls the definer, which
   rechecks every non-money rule. Two transfers can therefore never spend the same surplus, and a figure edit (which
   updates the review row) waits for the check. No model and no browser value takes part.
5. **Calculation.** An approved transfer adjusts both reviews' pools before every check (`rewardPoolAdjustments`): the
   giver's pool falls and the receiver's rises by the same amount, so the Business Unit's total never exceeds the sum
   of its companies' own pools. Pool checks and BUD-01 then run per company as today; a giver that goes over its reduced
   pool (for example after more recommendations) is flagged and blocked as any overspend. Bonus transfers adjust the
   bonus pool everywhere the engine uses it, including the suggested multiplier and lump sum. Per-person limits do not
   change. The off-cycle remainder is worked out from the review's pools after transfers. Each approved transfer is a
   POOL-11 exception on both reviews (reason required at submission and approval, as every exception).
6. **Audit.** Every step (raised, approved, returned, reversed) is a row of `reward_budget_transfer_event` with the actor,
   time, reason and both companies' pool, used and available amounts before and after; Activity shows it as kind
   `transfer` to readers with the full view of either review.
7. **Display.** Each Team Review budget box shows "Own pool · Transferred in / out · Available" per plan, the transfers on
   hover and in a list, and the Transfer budget form for those who may raise. The BU CEO's Home shows, per Business
   Unit sharing budget, the total pool, used and balance for salary increase and bonus across its companies.

## Permissions

| Action | Who | Where enforced |
| --- | --- | --- |
| Edit the exemption, add attachments | Group Rewards, CTRO, HR Admin (Rewards) with whole-group full set-up | `app.reward_limit_controls_access()='edit'` in the 9110 definers |
| Read the exemption and attachments | Limit Controls readers (also EC) | `app.reward_budget_exemption_page`, `app.reward_budget_sharing_evidence_read` |
| Raise or reverse a transfer | BU CEO, Group Rewards or CTRO on both reviews, acting (not viewing as) | `app.reward_budget_transfer_pair` |
| Approve or return a transfer | Group Rewards on both reviews | `app.reward_budget_transfer_pair` |
| See transfers on a review | Any seat that may read the review's budget | `app.reward_unit_budget_transfers` (the review's exemption rule) |
| Home Business Unit line | BU CEO on two or more of the Business Unit's reviews | `rewardBusinessUnitLines` (review seats, then the review reader) |

HR Admin (Rewards) is not given approve or return: without a review seat it cannot read either review's figures, so the
server could not work out the surplus under its own authority. This narrows the plan's build notes; the owner can widen
it later with a review read for that role.

## Owner-confirmed rules (14 December 2026)

The plan left four transfer rules open. The owner confirmed all four as built (recorded on PR 487):

1. Only Group Rewards approves or returns a transfer. HR Admin (Rewards) is excluded because it has no review read.
2. A reversal takes effect at once, needs a reason, and is allowed only while both reviews are Draft or with the BU CEO.
3. After the exemption is removed, waiting transfers can no longer be approved; approved transfers stay.
4. A bonus transfer moves the bonus pool, so the multiplier and lump-sum suggestions follow it. Adjusted pools are not
   clamped at zero; a negative balance shows as over budget.

## Consequences

- Five new tables, row security on, no policy and no application grant; reached only through definers.
- Two restated readers: `app.reward_budget_exemption_page` (adds the `sharing` section) and `app.reward_activity_page`
  (adds the `transfers` branch). Their read budgets do not grow: the new values travel in existing statements.
- A review's limits read (`rewardLimitsForUnitTx`, the set-based financial reader and the Budget reader) also returns
  the review's transfers, so every calculation path uses the same adjusted pools.
- Reward Desk Home reads the BU CEO's Business Unit line only for reviews that `rewardHome` flags as included in an
  active exemption (`app.reward_unit_shares_budget`, evaluated inside the existing Home read for BU CEO rows only), so a
  Home without sharing costs no extra transaction. The six exemption and transfer server actions carry measured read
  budgets in `test/reward-budget-sharing-db.test.ts`.
