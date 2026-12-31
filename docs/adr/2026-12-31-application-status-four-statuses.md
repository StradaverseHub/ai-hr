# Application Status has four statuses, and its filters are one line that opens on request

Date: 31 December 2026. Status: built on branch `claude/application-status-filters-46df174c` for review (board 46df174c, approved
plan revision 2, decisions D1 to D4). No migration. Not installed. This record grants no deployment authority.

It changes the screen of board 40efe4ea (Leave > HR > Application Status). Who may open it, which companies are in it and the panel
of one application are unchanged.

Revision 3 of the plan (decisions D1 to D6, built on branch `claude/application-history-46df174c` for review, no migration) names the
screen Application History, the words Attendance already uses for the same screen, and lets HR decide on it: decisions 7 to 11. The
address stays `/leave/application-status`.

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
7. **HR decides here, and the screen owns no rule.** Every decision is `decideLeave`, `decideLeaveDates` or `decideLeaveCancellation`:
   the same step, balance, payroll period and notices as in Approvals. `core/leave-application-decisions.ts` only asks first, under
   the locks of that decision, whether this screen may send it: the employee's company is one the screen is open for and one the
   caller was made HR for, it is not the caller's own leave (also for a Super Admin), and the caller did not apply for it on the
   employee's behalf. Approvals keeps its own rules (D3). An application of another company, a hidden one and one that does not
   exist get the same answer.
8. **A decision closes one level** (D1), and HR may decide in another approver's turn (D2); the record then says HR decided for that
   person. The page sends the step it showed, and a step that moved on is refused, never applied to the next one. Where a level asks
   everybody at once, that is the step this HR administrator's decision closes, by the rule of the decision itself
   (`stepsOfOneDecision`), which is not always the first open one.
9. **Up to 200 together, each on its own.** The list is checked whole before anything is decided: 1 to 200, none twice, a reason when
   they are rejected. Then one after another, a transaction each: what is refused stops nothing, and the answer has a line for every
   request. Access that ends on the way ends the rest.
   - **The page sends them in parts of 20**, one part after another, through the same action and the same checks, and counts them:
     "Deciding: 40 of 200". Twenty or fewer are one part, over in about two seconds, and are not counted. So no request to the
     server is long, and nobody looks at a window that says nothing.
   - **When a part gets no answer** (the connection was lost, the server did not answer in time), nothing more is sent. The results keep
     the known lines, say of that part that its result could not be confirmed, and of the later ones that they were not sent. A
     part that is refused whole, or an answer that access has changed, ends it the same way. The page is read again either way.
   - **When the page is closed or loaded again on the way**, the browser asks first, as during a save, until the last part is answered.
     If HR leaves all the same, the server finishes the part it has and the rest stays pending, undecided. Going to another page of the
     application with Back has the same effect, without the question, and does not wait for the selection: the work is
     not a React transition, which would hold back every navigation until it ends.
   - **No lock is held from one request to the next.** Each decision takes the locks of `decideLeave` for its own transaction and
     lets them go. Another approver, or a save of leave settings, comes in after the decision that is being made, not after the
     selection.
   - **A decision that meets a save of leave settings is tried again.** Saving a leave type, an entitlement table or a leave reason holds
     the leave settings lock for the moment it takes, and a decision asks for that lock without waiting, so it was refused as busy.
     `core/leave-busy-retry.ts` runs the whole transaction again after a short pause that grows, up to three seconds for all the
     decisions of one call; then the busy words are the answer. Only this refusal is tried again. Every attempt reads the request, its
     step and the caller's access afresh, so a step that moved on in the pause is refused, and so is a caller who is no longer HR.
     Approvals is unchanged: a decision there that meets such a save is still refused at once, to be pressed again.
10. **Ticks are state of the page.** They ask the server nothing, belong to one address, and go with its box, filters or page and with a
    decision. A row that cannot be ticked says why. Leave decided date by date is decided with Review Dates in View Details (D4), and a
    request to cancel approved leave there too, one at a time (D5).
11. **Human actions only.** No assistant or agent tool may call these services; they are registered beside the decisions of Attendance.

## Cost

All four statuses are counted on every view, in one statement that stops at 1,001 rows for each. The scale test
(test/leave-application-status-read-budget-40efe4ea.test.ts: 71 companies, 100,000 applications) reads each filter within 2
transactions and 15 statements.

A selection is one transaction for who is asking and one for each request, with as many statements for each of 200 as for one: 21 at a
first level, 32 at the last. For the administrator of the same 71 companies with 1,000 people, on the Actions runner
(test/leave-application-history-cost-46df174c-db.test.ts, which fails above a minute):

| Requests | A first level | The last level |
|---|---|---|
| 20, one part | 1 to 2 s | 1 to 2 s |
| 50 | 3 to 4 s | 4 to 5 s |
| 200 | 9 to 14 s | 14 to 18 s |
| 200 in ten parts, as the page sends them | 10 to 12 s | 14 to 18 s |

One decision holds the tenant's Access lock for 50 to 100 ms. While a selection of 40 ran in the same test, another HR administrator decided
other requests as in Approvals and a leave type was saved, four times each: none was told to try again. In the slower of two runs the
longest decision took 224 ms (119 ms with nothing beside it) and the longest save 87 ms (10 ms). Four decisions of the selection met a
save and were tried again; all 40 were made. Beside a save that does not end, a selection of three gave the busy words after 3.0 s and
wrote nothing.

The page is read once after a selection, and never for a tick.
