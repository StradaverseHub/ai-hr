# Self Overtime: several dates in one application (board 9f7e15ef, stage 2)

Date: 23 December 2026. Status: built on branch `claude/self-overtime-range-9f7e15ef` for review. Not merged, installed or
accepted. One migration, `10640_overtime_application` (PROVISIONAL number). The approved plan on board item 9f7e15ef, points 6
to 11, is the requirement. Stage 3 (Overtime Pay or Replacement Leave) waits for the owner and is not built. This record
grants no deployment authority.

## Context

An employee who works late for a week files one overtime application per day today: same form, same reason, one approval and
one notice each. HR asked for one application that covers several dates, shows what is possible on each date before anything is
sent, and gives the approver one card.

Payroll, attendance, the phone, the assistant and the background jobs all work on one `attendance_correction` row per employee
and date. Nothing about that may change.

## Decisions

1. **Each date stays its own record; a header holds them together.** `overtime_application` has one row per application
   (employment, first and last date, reason, remark, sender, on behalf or not). `attendance_correction` gains a nullable
   `overtime_application_id`. NULL means "an application of its own": every row before 10640 and every row the phone, the
   assistant, the auto pre-planned job and the previous web version write. There is no backfill. The foreign key carries the
   tenant and the employment. The header is inserted with its dates and never changed: no UPDATE or DELETE grant.
2. **One evaluator for the table and for Submit.** `packs/attendance/overtime-application.ts` reads the facts of every date in
   the range with a fixed number of statements and gives each date one answer (`lib/overtime-application.ts`): can apply, not
   selected (rest day, off day, public holiday, full-day leave), or not available with the reason. The preview runs it in a
   read-only snapshot without any lock. Submit runs the same code again under the locks.
3. **All or nothing.** Submit is one transaction: take the locks once, evaluate every date again, refuse with the list of dates
   that no longer pass and write nothing, or insert the header and every date through the existing insert owner
   (`insertAttendanceCorrectionRequestTx`), so policy binding, backdate limit, workflow freezing and events are those of a
   single request. The unique indexes stay the last word: a violation rolls the whole application back. What the person saw is
   sent with each date (`seen`: day type and shift) and is used only to refuse, never as a source of facts.
4. **The locks are taken once.** The Access lock is the shared one every submission already takes; it is exclusive only while
   the company still has to create its replacement leave type. Then the employee's leave and attendance keys and the attendance
   policy import lock for all dates in one statement. The per-date insert re-takes none of them, reuses one schedule memo and
   one resolved approval route, and all events are appended in one statement. On CI (run 51370891817) 14 dates held the locks
   for 245 ms (median of five; longest 275 ms), on behalf of an employee for 395 ms (longest 412 ms), against the limit of
   1,000 ms that `test/overtime-application-lock-budget-9f7e15ef.test.ts` keeps. Two dates took 93 ms.
5. **One date is an application with one date, and works as today.** From and To on the same day keep the guards of the single
   request, in its own code (`prepareAttendanceCorrectionInputTx`), including the additional positioned plan a dated policy may
   accept. The chosen date is ticked whatever its day type, because the person picked that very date. The phone, the assistant
   and a form posted without JavaScript use the single request path unchanged and write no header.
6. **Warnings do not refuse.** A plan that ends after the next date's shift or plan has started, a past date whose payroll is
   closed, and the monthly total above the overtime limit are shown and may still be sent, as a single application may today.
   The monthly figure adds up the ticked dates of each month.
   Whether payroll is closed comes from `app.overtime_closed_pay_months`, because an employee and a manager cannot read
   payslips or cut-off settings. It answers only for an employment the caller can already see, asks that and which payslips
   an import replaced as sets, once per call (ADR 2026-12-14, Part 3.1), and returns no run and no amount.
7. **The supporting file is stored once**, in the existing file table, on the application's first date and with the
   application's id. A new SELECT policy lets whoever can read one date of the application open it. It opens from each date
   the reader may see and from no other, also not from the date it was sent with, and every list says so for each date. It
   looks up the one application through its index (a scalar lookup with LIMIT 1): written as an EXISTS, PostgreSQL answered
   it by reading every request under the reader's rules, 4.3 s on the group fixture. The previous web version shows the file
   on the first date, where it always looked.
8. **Approvals: one card, decisions per date.** The approvals page groups the rows it already read by application. Dates,
   number of dates and period come from those rows only, never from the header, so an approver who may not see one of the
   dates is not told that it exists. Who may read a request is not changed: a person whom the approval route names on a later
   level is shown the request before their turn, today for each single request and now for each date of an application. The
   list shows the newest 100 requests; when it ends inside an application, the dates of that application which this reader
   may see are read too, so nobody decides a part of an application believing it is all of it. Approve and reject go through
   the existing decision service, one date at a time and each in its own transaction, so some can be approved and others
   rejected.
9. **One notice per application and level.** Every date keeps its own event. The submission notice goes out for the event marked
   as the first of the application and names the period. For an escalation and for an overdue reminder the reader skips a date
   when an earlier date of the same application, still waiting at the same level, already carries the notice.
10. **Withdraw** one date, or every date of the application that can still be withdrawn, each through `cancelPlannedOvertime`.

## Beside the previous web version

The previous version neither reads nor writes the new columns. An application with several dates is, there, that many ordinary
overtime applications: listed, approved, rejected, withdrawn, worked and paid as before, with the file on the first date. If its
process sends the notices, the approver gets one per date. After a rollback every date stays usable, and rows it writes have no
application id, which the new version reads as single applications. The change is additive, so web and database can be installed
in the usual order (database first).

## Not decided here

- Nothing refuses an overtime application because of a monthly or daily overtime limit today, and this change does not either.
- Whether the task list and the count on the Approvals menu should count an application once. They count dates, as the decisions do.
