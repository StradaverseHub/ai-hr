# One leave rounding setting: Entitlement rounding, with Earned to Date keeping its own (board a76bbe93)

Date: 16 December 2026. Status: built on branch `claude/leave-rounding-a76bbe93` for review. Migration:
`9640_leave_entitlement_rounding_one_setting` (journal index 13040, allocated by the staging release coordinator).
Not installed. The approved plan on board item a76bbe93 (revision 1) is the requirement, with the release coordinator's
two rulings of 16 December 2026 (decisions 3 and 5 below). This record grants no deployment authority.

## Context

Tab 3 of a leave type ("What they are entitled to") carried two rounding settings, each "No rounding" or "Custom
rounding" with its own From / To / Round To table:

- "Rounding method" (`leave_type.rounding_*`, 0325, 0335, 0358, 0473). It rounded every credited figure: the hire
  grant, the year-open grant, the entitlement re-projection, Monthly / Daily / Yearly Accrual, and the Earned to Date
  figure and Explain line shown for every type.
- "Entitlement rounding" (`leave_type.entitlement_rounding_*`, 845903a3, 0475). It rounded only the Entitlement
  figure shown after proration (`displayEntitlementFor`).

The reporter asked for one rounding setting, Entitlement rounding, without changing any existing entitlement, balance,
proration, tier, eligibility or the Earned to Date calculation.

## Decisions

1. **One owner per credited figure, decided by the earning method** (`creditRoundingFor`, `core/leave.ts`):
   - `rounding_*` = Earned to Date of earned (accrual) types only: the accrual cumulative, the projection kernel's
     earned branch, and the Earned to Date column and Explain line of those types.
   - `entitlement_rounding_*` = the Entitlement shown, the up-front credit, and the up-front types' Earned to Date and
     Explain rounding. Up front means every method that is not earned (`isEarnedMethod`): the hire grant, the year-open
     grant and the projection kernel's up-front branches.

   `displayEntitlementFor` is unchanged. Proration, tiers, eligibility and the Earned to Date calculation are unchanged.
2. **The entitlement trio becomes an engine rule.** It joins `leaveTypeRuleColumns` and is resolved by
   `applyLeaveTypeRules` through the same three filters as `rounding_*`, so the granting engines and the projection
   kernel read the identical rule (the 7cd914b1 oscillating-delta rule). It is deliberately not part of
   `hasAnyLeaveTypeRule`: a type whose only stored rule is its Entitlement rounding keeps resolving as before.
3. **The Earned to Date column and the Explain line follow the owner of the credited figure** (coordinator ruling,
   "alt 1"). They show what was credited, so for an up-front type they name and apply the Entitlement rounding.
4. **The data copy** (migration 9640). Every up-front type whose Entitlement rounding is unset and whose Rounding
   method is set gets `rounding_method`, `rounding_threshold` and `rounding_bands` copied into the entitlement columns.
   `rounding_*` is not touched. One set-based statement, idempotent, archived types included. On staging this is the
   two `grant_on_hire_prorated` types (CPL, CGL); the two earned Annual Leave types keep their own rule.

   One displayed figure moves, by decision (coordinator ruling, option A, 16 December 2026). On a copied type that is
   Annual Leave (`isEarnedAccrualType`: role `annual`, or no role and code `ANNUAL`) and whose rule rounds, the
   Entitlement shown to an employee who joined during the current leave year was unrounded, because it reads the
   entitlement columns, which were unset, while the days credited were rounded. After the copy that Entitlement is
   rounded by the same rule as the credited days. This is what the reporter asked for: rounding applied to the
   Entitlement after proration. One setting cannot keep both figures as they were. The credited days were chosen
   because they are the balance. No balance moves. The migration names each such type (tenant, leave type id and
   code) in a NOTICE in the deploy log. No staging type is in this case.
5. **A read-only guard** (coordinator ruling). After the copy, the migration refuses if any up-front type carrying a
   rule would round differently under its two rules, naming each tenant, leave type and both rules. It adds no
   constraint and updates nothing. The production upgrade rehearsal must run it against populated data.
6. **The screen.** The earning form no longer shows "Rounding method", its table or its `roundingMethodRendered`
   marker, so no save writes `rounding_*` (the action leaves the columns untouched when the marker is absent).
   "Entitlement rounding" is the one rounding setting. For an earned type that has a stored rule, a read-only line says
   "Earned to Date keeps its own rounding: 0.00–0.24 → 0.00, …", with the Daily Accrual warning beside it. New strings
   in the six catalogues; `roundingMethodLabel` and `roundingHelp` are retired with their only caller.

## Consequences

- No employee's balance moves on release: the copied rule is the rule the credits were rounded by, and the guard
  refuses where that is not so. Golden tests pin these before and after: the hire grant, year-open, re-projection,
  Earned to Date column and Explain line of an up-front type with a custom table; the Daily Accrual Earned to Date; and
  the displayed Entitlement. The one exception is the Entitlement shown to current-year joiners of an up-front Annual
  Leave type copied by 9640 (decision 4). A test pins that it moves to the rounded figure and that the NOTICE names the
  type. The production upgrade rehearsal must read the deploy log for that NOTICE.
- `rule_version` moves on each copied row (the 0925 trigger), as for any change of the stored rules.
- New Monthly, Daily or Yearly Accrual types have no Earned to Date rounding, as the screen already recommends for
  Daily Accrual. An existing earned rule can be changed or removed only by an administrator outside the screen.
- `rounding_*` stored on an up-front type is no longer read by any engine. It stays as stored, and the read-only line
  appears if the type is later moved to an earned method.
- The audit event of a rules save now records the Entitlement rounding on both sides.
- For Annual Leave given up front, the Entitlement shown and the days credited are still prorated differently
  (cancelled request 07dd6ef6); this item does not change proration.
