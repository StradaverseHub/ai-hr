# HR administrators read only their companies' employee events (board 0bf0b3f9, domain events)

Date: 22 December 2026. Status: built on branch `claude/domain-event-scope-0bf0b3f9` for review, stacked on
`claude/admin-scope-followup-0bf0b3f9` (10380). Not merged, installed or accepted. One migration,
`10390_domain_event_admin_scope` (PROVISIONAL number). Owner decision, 22 December 2026: option (b), "Narrow them (b)",
from [the admin-scope follow-up](2026-12-22-admin-scope-followup.md) ("Owner decisions" 1). This record grants no
deployment authority.

Addendum to [Employee data access panel](2026-12-21-employee-data-access-panel.md) and its follow-up. It is a partial step
of [ADR-0182](0182-audit-trail-company-scope.md) Phase 2: it narrows only events about an employee; events about no
employee stay readable by every HR administrator.

## Decision

`domain_event_read` keeps its tenant conjunct and its visible-employment arm byte for byte. Only the bare
`app.is_admin()` arm changes:

```
(SELECT app.is_group_admin()) OR ((SELECT app.is_admin()) AND (subject_employment_id IS NULL))
```

- A group-wide HR administrator (or super administrator) reads every event, as before.
- A company-scoped HR administrator reads every event about no employee (settings, catalogues, payroll runs, sign-ins,
  AI Centre, imports), and the events about the employments of the companies they administer, their own and their
  team's (`app.visible_employment_ids()`, 7240). Events about another company's employee drop out.
- Employees and line managers are unchanged (they never had the administrator arm).

An employment that moves between companies keeps its id (`core/org.ts` updates `employment.company_id`), so its past
events follow it: the old company's administrator stops seeing them, the new company's administrator starts.

## Consequences handled

1. **Audit Trail anchors (8040).** `app.audit_filter_pins_hold()` compares a digest of every domain_event SELECT policy;
   any change makes the anchors serve legacy. Its definer `app.audit_filter_anchor_set()` also offered record types and
   users of payload-company events "every SELECT policy admits", which assumed the old arm. 10390 restates the anchor set
   with the new arm's condition (`subject_employment_id IS NULL OR = ANY(visible)`), then moves the pin to the digest of
   the restated policies. The pin moves only where the reviewed 8040 digest held before (elsewhere 8040 already serves
   legacy, and keeps doing so). `test/domain-event-admin-scope-10390.test.ts` proves the pins hold, the anchor set is
   `admin`, it no longer offers a record type the caller's read hides, and anchored record types equal legacy ones;
   `test/audit-filter-anchors.test.ts` pins the new digest.
2. **Writers that read their event back.** `INSERT … RETURNING` needs the new row to pass the SELECT policies
   (`appendEvent(..., {returnId:true})` and every AI Centre event). Every such writer was checked:
   - subject-less (bulk jobs, payroll run groups, imports, additional runs, pay components, leave adjustments, drafts,
     knowledge base, team minimums, payroll access log, Rewards, assessment reminders): pass;
   - the caller's own employment (own leave, claims, profile requests, acknowledgements, payslip opened): pass;
   - the target employee's employment, gated by the target's company (`can_admin_employment`, `is_admin_for`,
     `access_workforce_*`, or the target row's own row security: leave, replacement leave, check-ins, claims, hire
     correction, movement history, reporting line, payment method, documents, pay components, schedule group, day
     adjustment, loop-opened reviews, profile decisions): pass;
   - approver decisions: pass through the existing actor-own policies (0818, 0821);
   - Malaysian statutory and TP3 saves pick the subject with `subjectEmploymentForPerson`, which reads `employment`
     under the caller's row security, so a C1 administrator saving for someone now employed in C2 records the C1
     employment they can see (tested);
   - loops and agents: agent sessions hold no grants (not administrators, unchanged); TERAS requests run under a sponsor
     whose companies filter the cases.
   Not reachable from a screen, recorded: a loop undo whose employment moved to a company the sponsor does not
   administer inside the undo window, or a case that moved between detection and apply, would now fail its read-back
   (the action rolls back and can be retried by the new company's administrator); `core/hr-orchestrator.ts` run by a
   company-scoped administrator from a script. Transfers and rehires write without RETURNING.
3. **Delete-safety.** The termination reason and movement type delete checks (and the movement type behaviour lock)
   counted the codes history uses with the caller's own read (`withTenant`, invoker). The codes are tenant-wide, so a
   company-scoped administrator would have seen "not in use" for a code used only by another company and could delete
   it: history would then show a bare code, Employment History would drop custom-type legs, the scheduled-movement sweep
   would skip a pending movement of that type, and correcting such a termination would fail ("Unknown termination
   reason"). Both checks now read `app.catalogue_codes_in_history(text)`, a definer bounded by the current tenant that
   answers HR administrators only and returns codes only; it also counts other companies' `employment` rows, which the
   termination check already missed for a scoped administrator before 10390. Tested end to end.

## Other readers (reliance analysis)

Unaffected (subject-less events): AI Centre inventory and switches, catalogue "Last updated", last sign-in, chat-import
repeat-submit, attendance-workflow save receipt, payroll "processed at", payroll audit verify, preparer and pay component
controls, notification dispatch (group administrators only). Narrowed as intended: AI Centre worker last run and recent
runs (now the administrator's companies' chases, like `teras_loop_run`), the company-scoped assessment-reminder consumer
(skips invisible events, already designed for it), the Audit Trail and personnel History, the payroll individual
transaction creator column after a transfer. Known edge for the owner: payroll audit's bank-change control reads
`employee.bank.updated`, whose subject is the paymaster or `subjectEmploymentForPerson`; for a person employed in two
companies recorded under the other company's employment, a C1 payroll audit run by a C1-only administrator would not see
that bank change. Payroll audit capture also no longer includes events of employees who transferred out of the company.

## Read cost

No per-row authority call; both administrator conditions are InitPlans. `test/domain-event-admin-scope-10390-timing.test.ts`
times old and new text on the 71-company / 1,000-employment / ~30,000-event fixture (lines `POLICY_TIMING_10390`).

Measured in focused run 50972126859 (GitHub-hosted runner, candidate `cff6eabe29`; single EXPLAIN ANALYZE per point, so
expect a few ms of noise; planning was 3.8–4.7 ms throughout):

| Persona | Statement | Rows old → new | Execution ms old → new |
|---|---|---|---|
| Group administrator | ai centre last run | 1 → 1 | 0.2 → 0.17 |
| Group administrator | notification page | 200 → 200 | 1348.43 → 1205.45 |
| Group administrator | payroll audit events | 8,572 → 8,572 | 37.61 → 3.4 |
| Group administrator | audit trail newest page | 50 → 50 | 2.87 → 2.59 |
| Group administrator | whole ledger | 30,034 → 30,034 | 1344.22 → 1203.94 |
| Group administrator | about an employee | 8,570 → 8,570 | 38.92 → 4.58 |
| Administrator of all 71 companies | ai centre last run | 1 → 1 | 0.17 → 0.17 |
| Administrator of all 71 companies | notification page | 200 → 200 | 2517.13 → 1860.63 |
| Administrator of all 71 companies | payroll audit events | 8,572 → 8,572 | 276.38 → 3.77 |
| Administrator of all 71 companies | audit trail newest page | 50 → 50 | 6.73 → 13.34 |
| Administrator of all 71 companies | whole ledger | 21,462 → 21,462 | 2523.66 → 1833.03 |
| Administrator of all 71 companies | about an employee | 8,570 → 8,570 | 278.25 → 29.76 |
| Administrator of one company | ai centre last run | 1 → 1 | 0.18 → 0.19 |
| Administrator of one company | notification page | 200 → 200 | 1320.7 → 1288.56 |
| Administrator of one company | payroll audit events | 8,572 → 8,572 | 37.46 → 3.37 |
| Administrator of one company | audit trail newest page | 50 → 50 | 3.63 → 11.84 |
| Administrator of one company | whole ledger | 21,462 → 13,096 | 1318.11 → 1281.04 |
| Administrator of one company | about an employee | 8,570 → 204 | 48.4 → 60.51 |
| Employee of that company | ai centre last run | 1 → 1 | 0.18 → 0.17 |
| Employee of that company | notification page | 8 → 8 | 1468.4 → 1362.04 |
| Employee of that company | payroll audit events | 0 → 0 | 93.25 → 53.53 |
| Employee of that company | audit trail newest page | 8 → 8 | 1455.57 → 1350.34 |
| Employee of that company | whole ledger | 8 → 8 | 1458.07 → 1365.54 |
| Employee of that company | about an employee | 8 → 8 | 97.46 → 59.1 |

Only the one-company administrator's rows narrow (whole ledger 21,462 → 13,096; events about an employee of another
company 8,570 → 204). Every other count is unchanged, as the test asserts. The ledger-wide and notification statements
are the same or faster under the new text for every persona. The payroll and about-an-employee point reads are faster
because the bare `app.is_admin()` per-row call becomes an InitPlan. The Audit Trail newest page is the only slower point:
6.7 → 13.3 ms for the all-companies administrator and 3.6 → 11.8 ms for the one-company administrator. That is single-digit
milliseconds on a 50-row page. The test's 1.5× + 25 ms bound covers the group, all-companies and employee personas; the
one-company administrator, whose rows change, is checked for counts.
