# Background jobs record connection timeouts in a row (stage 1 of a shorter limit)

Date: 20 December 2026

Status: **Stage 1 approved by the owner on 20 December 2026 ("Build stage 1"). Recording only.** Stage 2, which would
end a job after repeated connection timeouts, is not approved and not built.

## Context

A background job that cannot get a database connection waits up to 30 seconds, is refused (`DatabaseAdmissionError`,
code `queue-timeout`) and tries again. All transient refusals share one limit of 600 in a row
(`MAX_TRANSIENT_RETRIES`, `core/bulk-job-worker.ts`), so a job that waits for a connection its own transaction holds
retries for about 5 h 49 min before it fails. The Malaysia holiday load did this on staging (board 0c726f32).

A limit of 20 for this one refusal is proposed. Nothing shows how often healthy jobs time out in a row, because
progress sets `transient_retries` back to 0.

## Decision

1. `retryLater` records connection timeouts in a row on the job's existing `metrics`. No migration is needed.
   - `connectionTimeoutStreak` and `connectionTimeoutAt` are written together. The streak continues only while
     `connectionTimeoutAt` equals the job's current `transient_retries`. Progress resets that number, so an old pair
     stops matching. Any other refusal (a lock, a deadlock, `queue-full`) removes the pair.
   - `connectionTimeoutLongest` keeps the longest streak of the job's life.
2. The worker also counts `secondConnectionRequests`: a unit asks for another background connection while it holds every
   one its pool has (`db/permit-observation.ts`). `secondConnectionTimeouts` counts those that were refused by timeout.
3. Nothing reads these numbers to decide anything. The limit of 600, the per-step limits, the messages and the retry
   delays are unchanged. No job ends sooner.

A second request is a lead, not proof of a fault; `secondConnectionTimeouts` is the signal to act on. The held count is
live, so a unit that finished giving its connection back is not counted. Two healthy cases are: a parallel part of the
same unit that is about to finish, and a shared read that falls back to its own transaction (agent runs do this), which
asks while its shared connection is still being given back. Both succeed. For that reason such requests are not refused
at once.

The records hold counts and retry numbers only, next to the job's kind, state and times: no personal or payroll data. They
are written by updates the worker already makes on its own owner connection (the retry, and the release after each unit),
so recording takes no background connection, adds no statement and cannot refuse a job on its own. They live on the
`bulk_job` row for as long as it does; the product has no process that deletes those rows.

## Not covered

- A `discard` or `settle` that retries has its own counting and is not recorded here.
- Bank import and Individual Transaction jobs outside the bulk-job kernel are not recorded.
- The other job kinds have not been run on the worker's two-connection pool by this change.

## Before stage 2

After one payroll month-end, read the longest streak by kind. Production needs the owner's approval for this read.

```sql
select kind, state, count(*) jobs,
 max((metrics->>'connectionTimeoutLongest')::int) longest_streak,
 sum((metrics->>'secondConnectionRequests')::int) second_requests,
 sum((metrics->>'secondConnectionTimeouts')::int) second_timeouts
from bulk_job
where metrics ?| array['connectionTimeoutLongest', 'secondConnectionRequests']
group by kind, state order by longest_streak desc nulls last;
```

The exact check for "healthy jobs stayed at 10 or fewer" returns no rows when it holds:

```sql
select kind, count(*) jobs, max((metrics->>'connectionTimeoutLongest')::int) longest_streak
from bulk_job
where state = 'completed' and (metrics->>'connectionTimeoutLongest')::int > 10
group by kind order by longest_streak desc;
```

Filter both queries on `created_at` to the month-end being judged, and to jobs created after the worker upgrade. First
confirm that payroll and import jobs ran in that period: no rows because nothing ran is not evidence.

No rows supports a limit of 20. Any row means the limit must be raised and the owner asked again. A kind with a per-step
limit must always have its job limit above that.
