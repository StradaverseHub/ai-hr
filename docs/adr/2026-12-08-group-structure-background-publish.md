# Publish Group structure mapping changes in the background (board 87757bca)

Date: 8 December 2026. Status: built on branch `claude/group-publish-87757bca` (stacked on board bdaae643 revision 2,
migration 8450), migration 8630, not installed. The approved plan on item 87757bca is the requirement. This record grants
no deployment authority and changes no data.

## Context

The restored Group structure page (bdaae643 revision 2) published an approved proposal inside the request: Continue
staged the frozen rows in pages, then one transaction locked every employment and assignment of the run, projected each
employee's assignment and wrote each classification. The request grew with the run and held tenant-wide locks for it.

## Decisions

1. **Publish is one short command.** `app.company_organisation_publication_start` checks what Continue checked (the
   current HR doer, a different person's check, the frozen source still current, else the run goes stale as before),
   inserts the dated mapping set-based, marks the run `published` and records the publication
   (`company_organisation_publication`, owner-only, one unfinished per tenant). The mapping applies from its effective
   date at once; every reader keyed on `state='published'` is unchanged. The command queues a
   `company_organisation_publication` job (shared bulk-job kernel, default lane) in the same transaction.
2. **No job that nothing can run.** Publish and Retry are refused, with nothing changed, when no live worker serves the
   kind ("the background service is not running"), and while a worker of an older release is live (being installed).
3. **The job brings each changed employee in line.** One per-step job, ~100 ms chunks of at most 25 employees, through
   the native owners: `projectEmploymentOrganisationAssignmentTx` (trigger `restructure`) and
   `app.company_organisation_publication_record` (the old finish's per-employee check, one classification keyed
   `organisation-run:<run>:<employment>` and its `employment.organisation-tagged` event). The row's `staged` flag marks an
   employee brought in line, so a re-run or Retry never updates anyone twice.
4. **Failures are per employee.** An employee who moved company or whose employment ended after the check, or whose step
   the database refused, is recorded on the run row as `failed` with the reason; everyone else carries on. The run view
   shows `publishing` with progress, the failures (first 200) and Retry failed employees (the doer only, a new job for
   only the employees left). A stopped job (cancelled or failed) leaves the publication open and blocking other
   publications until Retry finishes it.
5. **One publication at a time per tenant.** While one is updating employees, Publish of another proposal (and the legacy
   `begin_company_organisation_publication`) is refused with nothing changed; the run page says why.
6. **Download complete report reads once.** `app.company_organisation_run_report_rows` returns every frozen row in the
   report's order in one admitted statement, instead of an admission and an OFFSET page per 100 rows.

## Consequences

- The published event is appended when Publish starts (the mapping is effective then); a new
  `organisation-tag-run.employees-updated` event carries the final counts, and `organisation-tag-run.retried` each Retry.
- A proposal prepared before or during a publication will usually go stale when that publication's employees are
  updated (their fingerprints change), as with any source change; prepare it again.
- The start transaction still takes the 2126 organisation lock briefly (set-based, no per-employee locks).
