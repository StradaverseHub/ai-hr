# Leave Cycle without "Company default", Yearly Accrual at the start or end of the year, and a Credit on day (board 2e1666ba, revision 4)

Date: 17 December 2026. Status: built on branch `claude/leave-cycle-r4-2e1666ba` for review. Migration:
`10020_leave_type_cycle_from_company` (journal index 13420, allocated by BOARD 3). Not installed. The approved plan on
board item 2e1666ba (revision 4) is the requirement. This record amends the Leave Cycle and Earning Method choices of
Parts 1 and 2 of that item and of [the Event / Lifetime Quota record](2026-12-15-leave-event-lifetime-quota.md). It grants
no deployment authority.

## Context

The Leave Type editor offered:

- a Leave Cycle "Company default", which stores `leave_type.year_cycle_override` NULL; the engine resolves NULL to each
  company's own `company.leave_cycle` (`resolveLeaveYearCycle`, `core/leave.ts`);
- an Earning Method list of Full Entitlement (Upfront), Monthly Accrual, Daily Accrual and Yearly Accrual (Part 2:
  `earned_yearly`, the year credited on each joining anniversary after a full year of service);
- an explanation block (OptionGuide) under each dropdown, with reasons beside disabled choices.

The reporter asked for the cycle to be stated on every type, for the year's leave to be creditable on the first or
the last day of the year, for Monthly Accrual to be creditable on the first or the last day of the month, and for the
descriptions to sit inside the dropdown.

## Decisions

1. **"Company default" is retired from the editor; NULL keeps its meaning in the engine.** The Leave Cycle field offers
   Calendar Year (`c2c`), Anniversary Year (`a2a`), Anniversary to Calendar (`a2c`) and Event / Lifetime Quota
   (`event`). `resolveLeaveYearCycle` is unchanged, so a NULL type still follows each company.
   - Migration 10020 writes the cycle NULL already resolved to wherever the tenant has one: per tenant, when every
     company stores the same `leave_cycle` (`calendar` or `anniversary`), NULL types get `c2c` or `a2a`, archived types
     included. No balance moves. Mixed tenants and tenants with no company keep NULL.
   - A type still on NULL shows a required, unselected "Choose a leave cycle". Other cards of the type still save; the
     Leave Cycle card cannot save blank. `updateLeaveType` refuses a blank from that card (`''`); `null` from any
     other caller still clears.
   - `createLeaveType` stores `c2c`, or `a2a` when every company of the tenant is anniversary (one bounded read).
   - The MY pack's tenant catalogue (`localization/my/provision.ts`) and TOIL's Replacement Leave (`core/toil.ts`)
     still insert NULL. Those types show "Choose a leave cycle" until HR picks one. Changing them is a follow-up.
2. **Earning Method shows Monthly, Daily and Yearly Accrual.** "Full Entitlement (Upfront)" is no longer a separate
   choice: it is Yearly Accrual credited on the 1st day of the year. Saving that choice re-posts the stored up-front
   value verbatim (NULL, `none` or `grant_on_hire_prorated`), so no stored value changes. An unconfigured type still
   shows "Not configured" until HR chooses.
3. **Yearly Accrual credited on the last day of the year is a new earned method, `earned_yearly_end`.** It needs no
   migration: `accrual_method` is open text by contract.
   - Nothing is credited before the last day of the leave-cycle year that holds the run date. On that day the year's
     entitlement is credited. Calendar Year ends 31 December. Anniversary Year ends on the day before the cycle's next
     start; the engine's anniversary cycle opens on the 1st of the hire month, so it ends on the last day of the month
     before.
   - A Calendar Year joiner's first year is the share the up-front path gives (`hireYearGrantDays`): whole months
     remaining for code `ANNUAL`, the Anniversary to Calendar part-year for an `a2c` type, in full for other codes.
     An Anniversary Year opens in the hire month, so its first year is whole.
   - It is an earned method in every respect: Annual Leave only (until 29 December 2026: see
     [Any leave type may earn its days over the year](2026-12-29-leave-earned-over-the-year.md)); credited by Run Earned Accrual (`accrueEarnedLeave`);
     projected by the same kernel (`earnedToDateFor` inside `projectExpectedEntitlement`), so the profile recalculation
     and the a2c correction agree with it; the hire grant and the year-open grant give nothing; the Earned to Date
     rounding (`rounding_*`), carry-forward cap and Maximum Balance apply exactly as for Monthly and Daily Accrual.
   - It declines the Anniversary to Calendar up-front first year (`a2cFirstYearGrantApplies`): the a2c part-year is
     credited on 31 December instead.
4. **The Part 2 method `earned_yearly` stays.** A type that stores it shows "Yearly Accrual (on each joining
   anniversary)" as its own choice, re-posted verbatim until HR picks another method; it is not offered to other types.
   Its engine branch is unchanged. This differs from the plan's wording ("rendered through the legacy read-only
   branch"): the read-only branch offers no way to pick another method, which the plan also requires. `earned_quarterly`
   keeps its r299 display: read-only on Annual Leave, replaceable on a type that is not.
5. **Credit on.** Monthly Accrual offers the 1st day (`accrual_day` 1; a stored NULL is kept) or the last day (31,
   which `effectiveAccrualDay` already clamps to the month's last day). A stored day outside {NULL, 1, 31} shows as
   "Day N (current setting)" and is kept until changed. Yearly Accrual offers the 1st day (up front) or the last day
   (`earned_yearly_end`); the last day is offered only on Annual Leave. Since 29 December 2026 it is offered on every leave type that
   may earn over the year, and leave given up front showed as Full Entitlement until 31 December 2026, when it became Yearly Accrual on
   the 1st day again ([decision and amendment](2026-12-29-leave-earned-over-the-year.md)).
6. **One dropdown component, `DescribedSelect`** (`components/ui/described-select.tsx`), replaces OptionGuide for Leave
   Cycle, Earning Method and both Credit on fields. Each choice carries its description inside the list; disabled
   choices are greyed with no reason text; the chosen description shows under the closed field; a hidden input posts
   the value under the same name, so the save path is unchanged. Since 2 January 2027 a greyed choice may carry its reason, as
   Event / Lifetime Quota does in the Leave Cycle list ([decision](2027-01-02-leave-event-quota-maternity-paternity.md)).

Permissions are unchanged: the Leave Cycle and Earning Method cards save through the existing leave-type settings
actions, and the services decide.

## Consequences

- No balance moves at release: migration 10020 writes the cycle each type already resolved to, and the new method only
  applies once HR chooses it.
- `earned_yearly_end` credits only when Run Earned Accrual runs on or after the year's last day. The managed runner's
  accrual schedule is monthly (the 1st, `deploy/runner-control/catalog.json`); the daily timer in `deploy/systemd` is
  not enabled by `deploy.sh`. A run on 1 January sees the new year, so a Calendar Year credit is posted only by a run
  dated 31 December (manual, or a daily schedule). The same schedule means a Monthly "last day" credit for December is
  never reached by a 1 January run. Choosing a daily accrual schedule, or teaching the engine to settle a just-completed
  year, is an open owner decision.
- A run dated 31 December that executes after a run dated in the new year has already applied that year's carry cap
  posts its credit on 31 December, and the cap is not applied again, so that late credit carries in full. This is the
  existing behaviour of every earned method run out of date order.
- Production counts for migration 10020 (types set, types left NULL) are unknown until the deploy log is read.
