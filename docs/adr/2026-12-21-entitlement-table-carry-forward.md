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

## Amendment, 29 December 2026: two pay items for a resignation, one for a negative balance (board d5444f97, revision 2)

Replaces "three more names" above. The owner approved the plan and its decisions D1 to D4. No migration: the three columns stay.

- **When an employee resigns has two items**, Leave Encashment and Overtaken Leave, on Annual Leave only and saved together.
  "Leavers this period" shows Leave Encashment above zero and Overtaken Leave below it. A leaver's balance is what was earned
  less what was taken, so below zero is leave taken beyond what was earned. No figure on the list changes. Where the whole
  year is given on the first day, the list does not cut it back to the last day, as before. Since 2 January 2027 each of the two is
  optional by itself ([decision](2027-01-02-leave-event-quota-maternity-paternity.md)).
- **Negative Leave is a setting of its own**, for a balance that drops below zero while the employee stays. It is optional, and
  taken only on a leave type that allows a negative balance (`leaveTypeAllowsNegativeBalance`, the one reading of Allow Negative
  Balance that leaves out a No Balance type). It has its own writer, `setLeaveTypeNegativePayItem`, audited as
  `leave-type.negative-pay-item-set`. A saved one is kept, greyed out, when the leave type stops allowing a negative balance,
  and holds nothing else back. A copy of the leave type keeps it, like Allow Negative Balance itself. Payroll does not use it.
- **"Send to payroll module" is gone, with the payroll note on `leave-request.approved`.** No code read the note, and no
  published contract carries it (the API Builder sends the employees dataset and refuses leave fields). Payroll reads the
  approved leave itself, and its follow-up on a processed run is a separate, transactional step. This also settles the rule
  that the note is left out for an approver who cannot see the employee (2026-12-22, outside approvers and stand-ins): nobody
  has one. Events already written keep theirs. `leave_type.send_to_payroll` stays, unread and unset, for a later clean-up.
- A page opened before the change that still posts the removed box, or three items for a resignation, is refused with "This page
  has changed since you opened it", and nothing is saved.

## Consequences

- A payslip whose unpaid leave is itemised counts as a part month in payroll learning history (`isPartMonth`), as an
  unpaid-leave stamp already did when absent days were deducted.
- The comparison and the switch are tenant-wide per leave type. They are offered behind the same Leave Configuration
  administrator gate as every other leave type setting.
- Superseding 9816a5ad for carry forward: the leave type's carry columns stay and still govern unswitched types.

## Amendment, 31 December 2026: the pay items are on Leave Policy (board d5444f97, revision 3)

There is no Payroll Impact tab. Each pay item stands beside its setting on Leave Policy. The one for unpaid leave is needed by a
leave type that is unpaid or allows unpaid leave, and is asked for when one of those two settings is saved, no longer by every save
of the tab. See `docs/adr/2026-12-18-leave-configuration-tabs.md`.
