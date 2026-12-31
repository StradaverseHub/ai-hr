# Attendance: Approve On Behalf opens with everything that is waiting

Date: 31 December 2026. Status: built on branch `claude/attendance-approve-on-behalf-1d8bcf8e` for review (board 1d8bcf8e, plan
approved on the board). Migration 11130, an index only. Not installed. This record grants no deployment authority.

## Context

Attendance > Approve On Behalf (board 96a54ed2, 2026-11-12) asked for an approver first: a search over everyone the
signed-in person may act for, then a second page with that one approver's requests. Nobody could see who had requests
waiting, or for how long, without opening each person in turn.

## Decisions

1. **One page, grouped by approver.** It opens with every approver who has requests waiting that this person may decide,
   longest wait first, with the number of requests. An approver opens to their requests, a request to its details and the
   decision, in place. A request that asks two people is listed under both, counted once, and says who else it waits for.

2. **The rule of who may act is unchanged, and has one owner.** `app.attendance_workflow_on_behalf_slot` answers for one
   request and one approver, and stays the authority of every decision. `core/attendance-on-behalf-pending.ts` states the
   same rule once over all waiting requests, in one statement under the caller's own rights, because asking the function
   request by request and person by person does not fit in a page load. `test/attendance-on-behalf-pending-1d8bcf8e.test.ts`
   compares the two, pair by pair, over every mode, routing version, decision and reassignment, for five kinds of caller.
   A change to the function needs the same change in the reader, and that test fails until it has it.

3. **The waiting requests have an index of their own (11130).** Decided requests stay in `attendance_workflow_request` for good, and
   without it every one of them was read, and asked the read rules, before the page knew that it was decided: 2.7 s for 2,000 waiting
   among 22,000 on the release runner, 0.7 s with it. The index holds only requests with a level left, so it does not grow with history.

4. **The rule on the visible people is asked first (11130).** Most of what was left was row security. PostgreSQL asks the read rules of a
   table in reverse order of their names, and on `attendance_workflow_request` and `attendance_correction` that put a function for every
   row (`app.attendance_workflow_v3_read`) before the list of visible people that is made once and says yes for nearly all of them: 1.5 s
   of database time on a busy runner for an administrator given 71 companies one by one. The migration adds that same rule once more under
   a name that is asked first (`zz_attendance_visible_first`). Its condition is the existing one and a condition more, so nobody can read
   anything new; the test compares the text of the two, and the rows of five kinds of callers, a stand-in among them. It speaks only in a
   transaction that sets `app.attendance_visible_first`, as `app.bank_import_point_read` does since 0691: a read of one request would pay
   for the whole list. That PostgreSQL asks the last name first is how it works, not a promise. Only the time depends on it, never who
   reads what, and the test of the time fails if it changes. Only this page sets it. Other attendance lists can, each with a measurement
   of its own.

   **Against the targets of ADR 0181.** With 2,000 requests waiting among 22,000, on shared release runners, the slowest of three runs, each
   the best of three measurements: the list, or one approver opened, takes up to 0.11 s of database time for the group administrator,
   0.18 s for an administrator given 71 companies one by one, and 0.08 s for one company. That is inside the 300 ms of a search or filter.
   A page opened with a request under review takes up to 0.33 s, inside the 1 s of a page. On the same runner the list alone took 0.77 s
   without the rule and 0.11 s with it for the administrator of 71 companies. The test holds the number of statements, the pages read, and
   1 s as the best of three measurements.

5. **The address is the view.** Filters, page, the opened approver and the reviewed request are in the address
   (`lib/attendance-on-behalf-query.ts`). A decision posts the address back, the server rebuilds it through the same parser,
   and the person returns to the same place with the numbers read again. A malformed filter is refused, never dropped.

6. **One remarks box.** Needed to reject, optional to approve; on a rejection it is stored as the reason, as before.

7. **The earlier address still works.** `/attendance/on-behalf/approve/<approver>` opens the new page with that approver open.

8. **The assistant's read is unchanged.** It still lists the people this person may decide for, with the same fields. Only its
   description changed: it no longer says that the page lists the same people. The waiting requests are not offered to it.
