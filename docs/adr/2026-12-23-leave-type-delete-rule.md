# Leave Configuration: when a leave type can be deleted, and what inactive means

Date: 23 December 2026. Status: built on branch `claude/leave-type-list-a32e894e` for review (board a32e894e, approved
revision 4). Migration: `10540_leave_type_delete_rule` (journal index 13940). Not installed. This record grants no deployment
authority.

## Context

Delete used to do one of two things under one word: a leave type without records was deleted, and one with records was
archived. Which one HR got was decided per row of the list, from the records the administrator was allowed to see. Records in
another company were invisible to a company administrator, so the check could pass and the database refuse. Approval rules
counted as history, so a leave type with one rule could never be deleted. A balance source was silently set to empty on the
other leave type. An application posted from a form that was open before a type was switched off was still accepted.

## Decisions

1. **One rule, one owner.** `core/leave-type-delete.ts` decides, for the dialog and again inside the delete. A leave type is
   deleted only when nobody uses it and it has no history in any company. The list asks nothing per row.
2. **Reasons, in this order:** records; approval rules of a company the administrator does not administer; Replacement Credit
   switched on and adding to it; another leave type's balance taken from it; employees entitled today. One is shown.
   Entitled today means what the entitlement engine gives: by a table's selection, by the default table, and by the only
   table of a type without selections, which reaches everybody.
3. **Records are asked over every company** by `app.leave_type_record_kinds`, for an administrator only. It returns the kinds,
   never a count, a company or a person. The screen says only that records exist.
4. **Employees of companies the administrator may not view** are answered by `app.leave_type_reaches_unseen`. The conditions
   of a table selection are evaluated by the application under the administrator's own access and cannot be repeated in the
   database without a second copy of them. So for those companies the answer is on the safe side: yes when a table in force
   may reach a company there with working employees. The way out is one step, make the type inactive first, and needs nothing
   the administrator cannot do.
5. **Approval rules go with their leave type, in every version.** This changes the 8990 rule that versions are never deleted.
   Row security allows it for an administrator of every company the version names, and a deferred trigger refuses the commit
   while the leave type still exists. A version still cannot be removed by itself. The deletion event keeps the full rows.
   A definer function that deletes them was considered: it would have to ask the per-company access functions itself, which
   the access-function list no longer admits, and row security already is the owner of that question.
6. **Only an administrator can delete a leave type row**, also in a direct statement (a restrictive DELETE rule). 0002's rule
   asked for one only when writing.
7. **Inactive means not offered to anybody.** `requestLeave` refuses the type for the employee, HR on behalf, the phone and
   the assistant. Waiting applications are still decided, changed in their own type and cancelled. Every record stays.
8. **The type Replacement Credit adds to stays active** while any company has Replacement Credit switched on. Otherwise the
   next approved credit would create a second type.

## Consequences

- A delete and an application at the same moment: the delete is refused as busy, or the application finds the type gone.
  Writers outside that lock are stopped by the foreign keys and read as "This leave type has just been used".
- The record question reads tables that have no index by leave type, once, when Delete is pressed. The foreign keys already
  made the delete itself read them. `test/leave-type-delete-10540-timing.test.ts` holds the figures.
- An approval rule version that names a company since deleted cannot be matched to an administrator, so its leave type cannot
  be deleted. It can be made inactive.
