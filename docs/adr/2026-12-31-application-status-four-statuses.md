# Application Status has four statuses, and its filters are one line that opens on request

Date: 31 December 2026. Status: built on branch `claude/application-status-filters-46df174c` for review (board 46df174c, approved
plan revision 2, decisions D1 to D4). No migration. Not installed. This record grants no deployment authority.

It changes the screen of board 40efe4ea (Leave > HR > Application Status). Who may open it, which companies are in it and the panel
of one application are unchanged.

## Context

The four boxes counted Waiting, Not Started, In Progress and Cancellation Waiting, so one application was counted in two of them,
and decided applications had no box. The filters took ten fields and half of a laptop screen, always open, one choice each.

## Decisions

1. **Four statuses: Pending, Approved, Rejected, Cancelled.** Each is the status of the stored application, so an application is in
   exactly one box and the four numbers together are every row the filters leave. Pending is every application still to be decided;
   its row says "Not started" or "1 of 2 approved". There is no box for all of them (D3).
2. **Leave waiting to be cancelled is approved leave** (D2). It stays under Approved, says "Cancellation waiting" and names who has
   to decide. One tick under More Filters lists only those. The tick is a choice within Approved: asking for it opens Approved, and
   the address of another box leaves it out, so no box opens on a list the tick empties. Each box's number is the number of rows
   that box opens, also while the tick is on. All other filters stay when a box is pressed.
3. **The filters are closed every time the page opens** (D1). Whether they are open is state of the page, never a cookie or part of
   the address. What narrows the list is only the address, so the number on the Filters button is counted from the address and
   stands there open or closed. The companies chosen at the top of the application are no filter of this page; when they are fewer
   than the reader may see, the head of the list names them.
4. **Several companies, departments and leave types.** They are repeated parameters, "any of these". Every id is checked against
   what the reader may choose; one that is not among them refuses the whole address, as a single one did. At most 30 of each: the
   address is sent twice in a request, beside the cookies, inside the 16 KB a server accepts. Choosing every company or every leave
   type is the same as choosing none.
5. **The Leave Type filter finds a row by each name the row shows**: the leave type its days are taken from, and Emergency Leave
   when it was submitted as that (board 559b2b0e).
6. **Old addresses open.** `waiting`, `not_started`, `in_progress` and `all` are Pending; `cancellation` is Approved with the tick.

## Cost

All four statuses are counted on every view, in one statement that stops at 1,001 rows for each. The scale test
(test/leave-application-status-read-budget-40efe4ea.test.ts: 71 companies, 100,000 applications) reads each filter within 2
transactions and 15 statements.
