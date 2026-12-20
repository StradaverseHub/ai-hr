# Error records and one Error ID for the web app (extends ADR-0146)

Date: 14 December 2026

Status: **Built for review (board a8305c22, plan revision 1, Part 1).** Not merged, installed or accepted. The retention
period is an open owner decision (below). Part 2 (support search across customers, sign-in failures) is not built.

## Context

[ADR-0146](0146-private-mobile-failure-diagnostics.md) keeps private values out of mobile failure diagnostics: a fixed
event, a closed stage and a server UUID, never the error object. The web app had three different references (DB- codes
from `lib/public-error.ts`, the framework's digest on error screens, and the mobile UUID), and logged the raw database
error object. Administrators had nowhere to look up what a person saw.

## Decision

1. **One Error ID.** Every unexpected failure gets `ERR-` and eight Crockford base32 characters (no I, L, O or U), shown
   in the person's message or on the error screen. Older DB- references stay in the sentence and are searchable; the
   mobile UUID stays in `x-aihr-support-id` (native clients validate it) and the Error ID is added in `x-aihr-error-id`.
2. **The ID is derived, not random.** It is a hash of the failure's closed values (tenant, account, source, kind, reason,
   route shape, action) and the minute. The ID the person sees is therefore the stored ID even when the write is late or
   fails, and repeats of the same failure in the same minute are one record with a count. The DB- reference's six hex
   characters come from the same ID, so the two always pair. For a page error the framework's digest is part of the
   hash, so the error screen can ask `/api/error-id` for its own ID without knowing anything else.
   *Difference from the plan's wording:* the plan proposed random IDs regenerated on collision. A random ID cannot be
   shown before the write succeeds and still match the record, and the plan also asks for deduplication; derivation
   gives both. Collisions within a tenant need the same failure, account and minute, which is exactly the case that
   should be counted, not separated.
3. **Closed values only** (ADR-0146 extended to the web app). Stored and logged: Error ID, DB- reference, kind, two-letter
   reason, route shape (ids replaced, no query), action name from the build manifest, module, source, digest hash, roles,
   app version, and the account (the database derives person, employment and company). Never the message, stack, SQL,
   parameters, query string or request body. `publicErrorMessage` no longer logs the raw database error object; it logs
   the reference, Error ID, SQLSTATE and constraint name. A non-database unexpected error still goes to the server log
   as before, for support, but is not stored.
4. **Recording never slows or fails the request.** The write runs after the request's own work (detached), in its own
   short tenant transaction, through one definer. Per process: at most 4 writes in flight, 60 records per tenant per
   minute, and a repeat of the same ID within 5 seconds is counted on the next write. A failed write logs one closed
   line (`[error-record ERR-…] not saved`) and nothing else. Sign-in and other signed-out failures are logged only.
5. **Access.** Two owner-only tables (row security on, no policy, no application grant), reached only through definers
   that check the tenant and `app.is_group_admin()`. Search Error ID is a Security Center page for group administrators
   (the same audience as Create a Login Manually and Invite a User); the original record is immutable, notes are
   append-only, and status changes and notes write Audit Trail events without the note text. Who viewed a record is not
   tracked (the audit trail records changes, not reads).
6. **Explanations** are a reviewed catalogue keyed by kind and database reason, with a confidence (confirmed, likely,
   unknown) and who can fix it (HR administrator, system administrator, development team). Unknown causes say so and
   point to support; no model writes or guesses an explanation.

## Open owner decisions

- **Retention.** The plan proposes 12 months, then automatic deletion with the record's notes. No deletion job is built
  until the owner confirms the period.
- **Raw database error object in the log.** Removed per the plan. Confirm no operator procedure relied on it.
- **Definition of done (decided 14 December 2026, "List like siblings").** The page ships with its guide link; its
  semantic read and corpus turn are listed as a gap beside Role / User Groups, so no new AI purpose is added.

## Consequences

Support can correlate a person's Error ID with the server log line carrying the same ID. A database outage still shows
and logs the ID, but the record may not be saved. Bulk-job failures described through `publicErrorMessage` are recorded
against the job's creator with source `job` and route `/jobs/<kind>`.

## Amendment — 16 December 2026: a caller that hangs up is not a failure

Production observation after prod-2026-12-16.1: a second click on Personnel Search dropped the first request before
its body was read. Node destroys such a request with its own reset (ECONNRESET, no syscall), which `isDatabaseError`
reads as a dropped database connection, so the request hook recorded a `system` failure that nobody saw and nothing
caused. The request hook now records nothing (no Error ID, no record) when the error is Node's own reset and the request
it belongs to is destroyed before its body was read to the end, the same as framework control flow. The framework still
logs its own line. A socket reset with a syscall (the database or another service) and any reset after the body was read
are still recorded. The check reads Node's error code and syscall and the request's own state, never the message.

"Before its body was read", not "before it fully arrived": staging and production run behind nginx, which buffers the
whole body before passing the request on, so the request has usually arrived in full when the caller leaves during the
sign-in check, and Node still fails the unread body with its own reset. The first version of this rule tested
"incomplete" and missed that case; a test that reads the body as Next.js does covers both.
