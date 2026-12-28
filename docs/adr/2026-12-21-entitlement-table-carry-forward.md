# Carry forward per entitlement table, and the unpaid-leave pay item (board a32e894e Stages 2 and 3)

Date: 21 December 2026. Status: built on branch `claude/leave-config-s23-a32e894e` (stacked on PR 619, Stage 1),
migration 10370 (provisional number), not installed. The owner's decisions of 21 December 2026 on item a32e894e are the
requirement. This record grants no deployment authority and changes no balance, payslip or role assignment.

## Context

Carry forward was a setting of the leave type (9816a5ad: `leave_type.carry_forward_*`), with an optional Carry Forward
Days figure per service range that applied only to leave types with no rule of their own. HR asked to set carry forward
per entitlement table so two groups under one leave type can carry differently. The Payroll Impact tab (Stage 1) showed
unpaid leave as one switch; HR asked for the deduction to print under one of their own pay items.

## Decisions

1. **Each entitlement table owns its carry forward.** `entitlement_template` gains a method (No Carry Forward, Fixed Days,
   Percentage of Leave Balance), a table limit, a percentage and an expiry ("X months after the year ends" or a fixed
   date). Each range's Carry Forward Days still caps or replaces the table figure for that range
   (`core/leave-table-carry.ts tableCarryPolicy`). Versions carry it: a successor inherits it unless a new one is posted;
   copying tables copies it. Two tables of one type are independent. The leave type's own Carry Forward form left the
   screen; its stored setting is kept and still applies until the switch below.
2. **Nothing changes on day one.** Migration 10370 seeds every table version, in one set-based statement, with the carry
   its leave type resolves to today (`tableCarryFromRules` is the same rule in TypeScript). New tables are seeded the same
   way when no carry is posted.
3. **The switch is per leave type, HR-confirmed, from the next leave year.** `leave_type.carry_by_table_from_year` (with
   who confirmed and when, audited as `leave-type.table-carry-confirmed`) is set only after HR has seen a read-only
   comparison (`core/table-carry.ts compareTableCarry`: per table, counts of same / more / less, day totals, differing
   expiries and at most three anonymised examples; set-based, one resolver and one grouped balance read). The year must
   be the next one that has not opened. HR may take it back while that year has not opened. An operator CLI
   (`scripts/table-carry-compare.ts`) prints the same comparison and writes nothing.
4. **One switch every reader asks.** `carryPolicyForOpening(policy, band, rules, openingDate)` returns the leave type's
   policy object unchanged unless the type is switched and the opening's year is at or after the switch year, in which
   case the table's carry replaces it. Year opening, earned accrual, the carried-leave expiry sweep, the balance breakdown,
   the carry forward report and the carry-forward import limit (PR 613 follow-up) all call it. Posted carry forward is
   never rewritten: a switch only reaches leave years that open after it.
5. **Unpaid leave can name a deduction pay item; it is a label only.** `leave_type.unpaid_pay_item_id` (non-archived,
   non-statutory `kind = 'deduction'` items only; audited as `leave-type.unpaid-pay-item-set`). Payroll computes the
   unpaid-leave deduction exactly as before (same days, divisor, amount, before EPF, SOCSO, EIS and PCB) and then shares
   it by days among the named items (`unpaidLeavePayItemParts`), recorded on the payslip's `statutory.unpaidLeave.parts`.
   Payslips, the PDF, Transaction View and its export show those parts under the item's code and name; no item means
   today's output. The pay item's own statutory flags are not applied.
6. **Taken Leave and Negative Leave: nothing** (replaced by the amendment below). The tab says "Not used by payroll today" with no choice. No deduction
   rule is built for a negative balance (Employment Act deductions need the payroll adviser's view first).

## Amendment, 28 December 2026: pay items when an employee resigns (board d5444f97, migration 10820)

Replaces decision 6, and adds a requirement to decision 5. The owner approved the plan and its decisions D1 to D5.

- **Three more names, still names only.** `leave_type.encashment_pay_item_id` (an earning item, for unused days),
  `overtaken_pay_item_id` (a deduction item, for days taken beyond what was earned) and `negative_pay_item_id` (a deduction
  item, for a balance below zero), each an active item of the tenant and no code payroll keeps for itself (statutory codes
  and BASIC). They are on the one leave type that is Annual Leave (`annualLeaveTypeOf`), are saved all three together
  (audited as `leave-type.resignation-pay-items-set`), and are left out of a copy of the leave type.
- **"Leavers this period" shows the one that fits**, by the sign of the balance it already shows. Its days, divisor and
  suggested amount do not depend on them, and payroll adds no line: HR does. Overtaken Leave is stored and read by nothing
  yet. A figure frozen at the resignation (ADR-0069) is never below zero, so a leaver with a frozen balance is never shown
  Negative Leave.
- **A leave type marked as unpaid needs its pay item**, asked by the next save on its Payroll Impact tab. Until then it
  prints as before.
- Whether leave may be deducted from final pay is a question for the contract and employment law. No rule decides it, and
  the Help guide tells HR to ask.

## Consequences

- A payslip whose unpaid leave is itemised counts as a part month in payroll learning history (`isPartMonth`), as an
  unpaid-leave stamp already did when absent days were deducted.
- The comparison and the switch are tenant-wide per leave type. They are offered behind the same Leave Configuration
  administrator gate as every other leave type setting.
- Superseding 9816a5ad for carry forward: the leave type's carry columns stay and still govern unswitched types.
