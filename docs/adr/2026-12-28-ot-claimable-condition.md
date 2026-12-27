# OT Claimable Condition: who may claim Overtime Pay, Replacement Leave, both or neither (board b0cdd1da, stage 1)

Date: 28 December 2026. Status: stage 1 on branch `claude/ot-claimable-b0cdd1da`, for review. One migration, `10780_overtime_claim_condition`.
Stage 2 (the Employees tab) and stage 3 (a choice of pay or leave on Apply Overtime, which waits for a legal confirmation) are not
built and nothing on a page announces them. This record grants no deployment authority.

## Context

Whether an employee may ask for overtime was decided by dates only: too late, already filed, on leave. Who may be paid for overtime and who
receives Replacement Leave instead was a rule HR kept outside the system, and applied after the application by rejecting it. A
Replacement Credit request had its own settings, with no relation to overtime.

## Decisions

1. **One ordered list of templates per tenant; the first active template that matches decides.** HR sets the order. An inactive template
   keeps its place and is skipped. When no template matches, both are allowed, so a tenant without a template sees no change.
   `test/overtime-claim-doors-b0cdd1da.test.ts` files the same requests with no template and with only inactive ones.
2. **The check is asked in the transaction that files, by the two functions every door already shares.** `packs/attendance/overtime-claim.ts`
   is the matcher. `packs/attendance/overtime-application.ts` calls it for the web form (one date and several), on behalf, mobile, the
   assistant, HR's day screen and the automatic plans; `core/replacement-request.ts` calls it for a Replacement Credit request and for what
   My Leave offers. HR's Add Replacement Credit and the roster election are HR's own decisions and are not checked. Approval,
   cancellation and payroll do not judge again.
3. **The facts are those of the overtime date** (company, assignment, salary, shift, Schedule Group). A field without dates, such as the
   Job Grade, has today's value. On a rest or off day the usual shift counts. HR who apply meet the same rule.
4. **It fails closed.** The database readers raise an error for somebody who may not ask, and for a company the employee was not in; an
   assignment or template that cannot be read is an error too. None of them becomes "no template, both allowed". The applicant reads that
   the check could not be done.
5. **A later rule can only take an option away.** The order is: today's date checks, OT Claimable Condition, then the Replacement Credit
   settings and the overtime law check.
6. **Except that Replacement Leave Only never removes Overtime Pay from somebody the overtime law may protect.** Pay stays open unless
   both the salary of the date and the current one are on record, in the currency of a published ceiling, and above it. No salary, a salary
   in another currency, or no ceiling, keeps the pay. The ceilings are Malaysian law, so their currency is ringgit, whatever currency the
   company or the salary is kept in: the function holds it beside the built-in ceiling and accepts only ceilings published for Malaysia,
   and the country pack states the same currency for the page. No amount is converted. The older check of a Replacement Credit,
   `app.first_schedule_standing` (10550), is unchanged and compares amounts only. The answer comes from a database function that may be asked by whoever may file, so an indirect superior who
   cannot read the salary receives the same decision and not an unknown one. The record says "pay kept".
7. **The D4 note warns and does not refuse.** For Replacement Leave Only and Not Entitled the page counts the matched employees with
   recorded wages at or below the ceiling or in another currency, and HR ticks that this was checked. Name and date are kept with the version. A version without
   the tick can be used; the list says so. Every changed version needs the tick again. **The wording is provisional until the owner's legal
   check, and no production package may carry it before that.**
8. **A salary range cannot be probed.** The range has a table of its own that only HR who may change the version can read. The salary
   reader takes no amount: it answers for a saved version in force. Employees, managers and the audit trail never carry the range, the
   template's name or the reason. A manager who applies for somebody still learns yes or no.
9. **Versions, not edits.** Every save of changed content adds a version, append only. `overtime_claim_decision` keeps, for each overtime
   request and each worked date of a Replacement Credit request, the version, the result, and the shift and Schedule Group when a template asked
   for them. Older requests have no row and read "Not recorded".
10. **Only HR who administer every company of the template, as it was and as it becomes, can write it.** All Companies needs a group-wide
    administrator. Row security and the service both ask. Moving a template asks for the right over the one that moves.
11. **An acting AI agent run writes no template and no decision.** The three template tables carry `a_ai_agent_person_only`, the decisions
    `a_ai_agent_no_decision`. A person who submits through the assistant is a person.
12. **No lock on the templates.** A submission reads the version in force in its own snapshot. At most 100 templates can be active; the
    submit lock budget test runs with 100 of them and its limits are unchanged.

## Consequences

- Submitting reads two statements more, for 1 to 14 dates together. When Replacement Leave Only decides, the overtime law is asked as
  well: the country pack's own reads of its rulesets (four for Malaysia) and one function, once for all those dates.
- The matcher reads the employee's assignments once per statement, not once per template: with 100 templates the row rule of that table
  took about 100 ms to plan. What a submission gains is measured by `test/overtime-application-lock-budget-9f7e15ef.test.ts`.
- The Applications tab asks `app.overtime_claim_application_keys` which requests come next (ids and dates, of companies the caller
  administers) and reads only the rows it shows under their own rules. The row rule of `attendance_correction` asks three functions per
  row; asked for a month of a whole group's requests it took more than six seconds, now about 50 ms (`test/overtime-claim-10780-timing.test.ts`).
- Overtime counted from clock times without an application is still paid. "Both" does not switch Replacement Leave on where it is unused.
  An employee with no salary on record never matches a template that has a salary range. The page and the guide say all three.
- An automatic plan that is refused is not filed, and the run's result counts it. Plans already filed stay.
- A review card the assistant prepared before the release must be prepared again, because the claim is part of what was reviewed.
- Rollback: switch the templates off. The previous web version keeps working on the new schema; requests it files have no record.
