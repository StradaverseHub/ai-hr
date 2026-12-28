# API Builder stage 1: sending employee data to another system after a second person's approval (board 4972accf)

Date: 23 December 2026. Status: built on branch `claude/api-builder-4972accf-s1` (PR 683), reviewed and
corrected on `claude/api-builder-683-ready-4972accf` on 24 December 2026. Not merged, installed or
accepted. One migration, `10660_api_builder` (PROVISIONAL number, docs/MIGRATION-ALLOCATION.md). Plan revision 1, stage 1
of 3 ("controlled sending": a person starts every run). Stages 2 and 3 are built only after this stage is released and
checked. This record grants no deployment authority.

## Context

Getting HR data into another system (a payroll vendor, finance, BI, a client system) is a manual export or a custom
integration today. The board item asks for a builder in which an authorised administrator sets up an outbound connection
without code, chooses the companies, employees and fields, and sends them. Every such send is a transfer of personal data
to a third party, to an address a customer types in, so the design is driven by four risks: data reaching the wrong
place (including this installation's own network), a person sending more than they may read, a credential leaking, and
one person approving their own transfer.

## Decisions

1. **Three permissions, held by nobody until granted.** `integration.api_view` (See API Builder), `integration.api_manage`
   (Set up and run API Builder) and `integration.api_approve` (Approve API Builder actions), company scope, granted in Roles
   and User Groups. Manage and Approve require View. No grant row is written for any customer, and
   `app.access_install_defaults` is restated (md5-checked predecessor) so a customer set up later does not give them to its
   System Administrators either.

   **Superseded 28 December 2026 (board 55958aa0, migration 10800).** This left API Builder unreachable: Roles lets a
   person give only a permission they already hold (the grant ceiling), and the System Administrators role cannot be
   edited, so nobody could grant the three permissions. The owner decided that the System Administrators (every company)
   and HR Administrators (their role's companies) roles hold all three, for existing customers by migration and for new
   ones through `app.access_install_defaults`. Others are granted them in Roles by someone who holds them. A customer may
   clear them from HR Administrators or deny one person; System Administrators stays protected. Approval still needs a
   second person: holding Approve never lets anyone approve their own change. No other role changes, and the grant
   ceiling, row security and services are unchanged.
2. **Every company, not any company.** A connection, an action and a run list their companies; a person reaches one only
   with the permission in every listed company (`company_ids <@ app.api_builder_company_ids(...)`, one InitPlan per
   statement). Versions, approvals and batches are reached through their parent. Each service checks the permission again
   inside its own transaction.
3. **One network client.** `lib/outbound/egress.ts` is the only code that opens a connection for API Builder: https only,
   ports 443 and 8443, every resolved address must be public (`isPublicIp`), never this installation's own host names, the
   socket connects to the address that was checked (no second lookup), no redirects, reply and body size caps, connect and
   total time limits, and reserved headers refused. The checks run on every send, not only at save. A source guard
   (test/api-builder-egress.test.ts) fails if any other API Builder file opens a socket, resolves a name or calls fetch.
4. **Secrets have their own key and are never read back.** Sign-in secrets are sealed by the application with AES-256-GCM
   under a key derived (scrypt) from `AI_CONFIG_SECRET` with a purpose salt of its own, separate from the AI keys, and
   bound to tenant, connection, slot and row (`lib/outbound/secret-box.ts`). A stored
   secret never changes: a connection version names the rows it signs in with, and that list is part of the version's
   digest. The application role has no privilege on
   `api_connection_secret`; three SECURITY DEFINER functions reach it: writing and reading for sending require Manage in
   every company of the connection, and listing which slots are set (for the screens) requires View. Secrets are never returned to a screen, an event or a log; a screen
   shows only which slots are set and when. A saved secret is carried to a new version
   only while the address, the token address and the sign-in method stay the same; otherwise it must be entered again, so a
   person who does not know a secret cannot have it sent to an address of their choice. Housekeeping wipes a value once no
   version in use names it. Replacing the installation's secret means entering the secrets again.
5. **Five sign-in methods** (none, fixed key header, user name and password, OAuth 2 client credentials, custom token
   request). With a token method the token is fetched first; with no token, no employee data is sent and the run fails at
   the token step. A 401 discards the token, fetches one new token and tries once more.
6. **Versions and a second person.** Every change to a connection's settings or an action makes an immutable version. An
   approval is bound to a digest of the action version and the connection version. The decider is never the requester nor
   the author of the action version or of the connection version: refused by the service, the row security and a CHECK on
   `api_approval`, whose authors a trigger reads from the versions. A trigger on `api_action` accepts only the pair approved
   last as the pair Run now sends with. A rejection needs a reason. Run now sends
   only the approved action version with the approved connection version; a later change waits for its own approval. A
   connection change while a request is pending voids the request (`approval_changed`).
7. **The person reads what they send.** Fields come from the personnel field catalogue. Saving an action and pressing Run
   now both require the person to read every chosen field in every company. The run reads the data as that person, in the
   worker. Each record carries a `recordId` made from a random salt of the action, so receivers can match updates without
   the Employee ID, and two actions give the same employee different ids.
8. **Run now runs in the background.** Bulk-job kind `api_delivery_run` on a new `integration` worker lane (served by the
   all-lane default worker; `AIHR_WORKER_LANES` may give it its own process), finalize lease 900 s. At most one active run
   per action (unique index). Records go in numbered batches (1 to 1,000 records, default 500, and under 5 MB), each with
   its own delivery id in `X-Delivery-Id` and, in an envelope, `deliveryId`. Batch bodies are held sealed only while the run
   is in progress, at most 24 hours, and deleted when the run ends; an expired body is not sent. Outcomes and the end of a run are recorded through definers
   for its starter, also after that person lost the permission, and `app.api_builder_housekeeping()` (called by the worker's
   owner connection at most once a minute) clears expired bodies, closes runs whose job or starter is gone and wipes unused
   secrets. A run stops at the first
   batch the receiver refuses; accepted batches stay accepted and the run is partial. The history keeps counts, status
   codes and reason codes, never employee data or the receiver's reply text.
9. **Send test and preview use made-up data.** Send test sends three made-up employees, marked `test: true`, to the current
   version through the real address and sign-in, and is recorded as a test run. No employee is read.
10. **The assistant gets no action and no read.** The plan gives the assistant no action. The builder also lists the five
    static pages as private by design in core/improvement/definition-of-done.ts (no semantic entity, read, tool or corpus
    turn), because they hold integration settings and the state of sign-in secrets. The guide is still required and
    present (content/guides/admin-api-builder.md). Builder decision, for the reviewer to confirm.
11. **Audit.** Every write appends a domain event (`api-connection.*`, `api-action.*`), without secrets or employee data.
    The end of every run is an event too (`api-action.run-finished`): state, records, batches, accepted batches, reason.
    They fall in the Audit Trail's "Other" area; no audit-format change.

## Departures from the build notes

- Tokens are cached in the worker's memory only (no token table): a restarted worker fetches a new token.
- An extra page, `/admin/settings/api-builder/connections/new`, rather than creating a connection inside a list.
- Pause and Resume of one action are in stage 1 (the plan lists the administrators' Pause all switch for stage 2).
- A replaced secret needs a new approval (PR 683 first let it take effect at once). It can change where data goes: at a
  receiver shared by many customers the key alone decides whose account the employees arrive in, and an approved version
  signing in with later secrets would have sent a new receiver's key to the old receiver's address.
- The approver must also be able to see the connection (View in its companies). If not, the decision fails closed.

## Not in this stage

Schedules, automatic retries, notifications, pausing when the owner loses access, Send again, attendance data and Pause all
(stage 2). Only changes and removed-record notes (stage 3). Run history has no retention limit yet;
one is to be decided with stage 2. No real receiver has been chosen: stage 1 is tested against the local test receiver
(test/helpers/api-builder-receiver.ts), and one real receiver's test system must be tried before stage 2 is switched on.

## Verification

- test/api-builder-core.test.ts, test/api-builder-egress.test.ts and the outbound unit tests: payload, sign-in, egress
  policy and transport against a local HTTPS receiver, without a database.
- test/api-builder-db.test.ts: permissions held by nobody, every-company access, secrets not readable by the application
  and bound to their row, two-person approval in the service and the database, Run now through the real worker with
  batches, delivery ids and an independent record count, refusal and token failures with no data sent, Send test.
- test/api-builder-10660-timing.test.ts and test/api-builder-read-budget-4972accf.test.ts: access-rule timing and
  measured read budgets on the 71-company group fixture.
- The registry tests (navigation, function access, destinations, read-cost ratchets, agent capability inventory,
  definition of done, i18n coverage in six languages).
