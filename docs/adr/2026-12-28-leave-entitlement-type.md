# A leave type says whether it has a balance: Entitlement Type, and "Who is eligible" leaves Basic Information

Date: 28 December 2026. Status: built on branch `claude/leave-entitlement-type-ea12f4c1` for review (board ea12f4c1,
approved revision 1). Migration 10910. Not installed. This record grants no deployment authority.

## Context

Unpaid Leave gives nobody days, yet its setup had the same five steps as Annual Leave, two of them about days nobody
receives. That a type has no balance was only implied, by several settings that happened to agree: unpaid, "allow unpaid
leave" and no entitlement table. HR also asked for the conditions of "Who is eligible" to leave Basic Information.

## Decisions

1. **One column says it.** `leave_type.entitlement_type` is `balance` or `none`, never null, `balance` by default. One
   helper reads it, `leaveTypeHasNoBalance` in `lib/leave-entitlement-type.ts`. No other code decides it.
2. **No Balance always means unpaid (D1).** Every day charged is an unpaid day. The ledger is not read, no question about
   unpaid days is asked and no event quota applies. Eligibility, notice, backdating, documents, maximum consecutive days,
   the yearly limit, duplicates and approval run as for any type. Entitlement tables, balances, negative balance and
   override rules that such a type still has are kept and not used; choosing Balance-Based again uses them again.
3. **Saving No Balance marks the type unpaid in the same transaction**, through the existing setting and its payroll lock
   check. A refusal saves nothing. Choosing Balance-Based again leaves the type unpaid until HR changes Payroll Impact.
4. **Seven kinds of leave are always Balance-Based (D5):** Annual, Medical, Hospitalization, Maternity, Paternity,
   Emergency and Replacement Leave, by their role (`lib/leave-type-role.ts`; the seeded code only where no role is
   recorded). So is a type whose days another type uses, and a type that follows Replacement Credit. If employees hold
   days, HR is told how many and confirms; the ledger is not changed. A copy keeps its source's Entitlement Type, except a
   copy given the seeded code of one of the seven, which starts Balance-Based.
5. **The steps follow the saved value.** A No Balance type has Basic Information, Application Rules and Payroll Impact.
   The addresses of its two hidden steps open Basic Information. The step bar changes after Save, not while choosing.
6. **"Who is eligible" is not on screen any more (D3, D4).** The columns `eligibility` and `probation_eligibility` stay
   and every check still reads them. HR reads saved conditions on the Entitlement Table step, or on Basic Information for
   a No Balance type. A page opened before the update that still posts the old section is refused with a message, and
   nothing on it is saved: answering "Saved" while leaving the conditions out would be untrue.
7. **The backfill changes no result.** Migration 10910 marks a type No Balance only when it is unpaid, allows unpaid
   leave, has no entitlement table, no override rule in use and no balance source, lends its balance to no type, holds no
   balance for any employee, does not follow Replacement Credit, is not an Event / Lifetime Quota type and is not one of
   the seven kinds above. Such a type already charged every day as unpaid. Everything else stays Balance-Based.
8. **Imported leave history moves no balance of such a type.** The record is loaded as for any type; a balance source stored
   from before is not followed, and the preview lists no balance for it. It is written as an approval writes the same leave:
   its days in `unpaid_days`, which keeps them in Taken, and a ledger row of 0.00 days, whose existence tells payroll that
   the days are deducted here (`core/leave-charge.ts`). Payroll counts them once, as before. Like any leave with unpaid days
   it can be cancelled as a whole and not in part. With balances already net, neither is written. Leave Adjustments, the
   opening balance import and the ledger import are unchanged: HR enters those days by hand, and they count again when the
   type is Balance-Based.

## What this replaces

- The "Who is eligible" section of Basic Information described in `2026-12-18-leave-configuration-tabs.md`, for editing.
  The rule that conditions decide who may take a leave type is unchanged.
- "Five steps" in the 28 December 2026 amendment of the same record: five for Balance-Based, three for No Balance.

## Consequences

- Emergency Leave whose days beyond the balance go to an unpaid type can now be approved for that part when the unpaid
  type is No Balance. Before, approval of that part was refused for insufficient balance.
- Code from before this migration does not know the column. For a type the migration marked it gives the same results. A
  type HR switches to No Balance after installation is unpaid for that code too, but its balance is checked again there.
- A new account's Unpaid Leave is created Balance-Based, as its seeded settings say; HR chooses No Balance.
- Conditions can only be corrected by an operator's data change; no screen offers it.

## Amendment, 31 December 2026: Leave Policy again, for Unpaid Leave alone (board d5444f97, revision 3)

This replaces decision 5 for Leave Policy, and the name Payroll Impact above. That step is removed: a No Balance type has Basic
Information, Leave Policy and Application Rules, and its Leave Policy shows Unpaid Leave alone, ticked and locked, with its pay
item. The type's address on Leave Policy opens that page; only its Entitlement Table address still opens Basic Information. See
`docs/adr/2026-12-18-leave-configuration-tabs.md`.
