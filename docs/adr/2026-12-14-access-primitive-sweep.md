# Access-primitive sweep and installation-scale guardrails (follow-up to ADR 0181)

Date: 14 December 2026

Status: **Direction approved; Phase 0 spike authorised.** The owner asked for this plan on 14 December 2026 ("Yes, plan
the sweep") and approved it the same day ("Approve, start spike"). Parts 1–3 are approved as a direction. Building any
switch step still waits for the spike's findings, and each step needs its own review and owner go per installation.
Owner decisions 2–4 below remain open. Installation measurements behind it are kept in the private review and are not
reproduced here.

Progress, 20 December 2026: Parts 1.1 (9170), 1.2 (9660 and 10010) and 3.1 are built and on staging, where both read
steps are `precomputed`. Neither step is on production. Part 1.3 is built, narrowed to one reader (10240), and is on no
installation yet. Parts 1.4, 2, 3.2 and 3.3 are not built.

This ADR extends [ADR 0181](0181-database-read-cost-architecture.md) and its payroll-read addenda, and follows
`docs/SCALE-AND-RELEASE-RULES.md` and `docs/architecture/FUTURE-BUILD-CONTRACT.md`. Screen findings it closes are
recorded against their IDs in `docs/ARCHITECTURE-PERFORMANCE-REMEDIATION.md`.

## Context

ADR 0181 made the row-security policies of the most expensive table families precomputed behind read switches:
company access (7210), employment visibility (7240), the payroll read steps P1–P4 and F (7460–7500), the
employment and person administration arms (7760, 7910) and the Audit Trail filters (8040). Where an installation
switched them on, the screens they cover became several times faster, and the nightly comparisons have stayed at zero
differences.

Some screens did not change, because their cost is not in those policies. Three causes remain.

**A. The old per-row access functions are still called directly.** The switches restate *policies*. They do not
change the shared access functions those policies used to call, and many other places still call those functions,
once per row. Inventory on the staging schema (identical to the source), 14 December 2026:

| Access function | Functions calling it | of which plpgsql |
|---|---:|---:|
| `app.is_admin_for(uuid)` | 169 | 84 |
| `app.can_admin_payroll_for(uuid)` | 80 | 45 |
| `app.can_see_employment(uuid)` | 43 | 25 |
| `app.access_workforce_company(uuid,text)` | 42 | 25 |
| `app.payroll_history_effective(uuid)` | 18 | 9 |
| `app.has_role_for(text,uuid)` | 17 | 2 |
| `app.visible_employment_ids()` | 14 | 7 |
| `app.can_admin_perfcomp_for(uuid)` | 7 | 4 |
| `app.admin_company_ids()` | 5 | 1 |
| `app.payroll_history_self_issued(uuid)` | 4 | 2 |

In total, 341 functions in `app` and `public` call at least one of them, 265 policies on 174 tables still use them, and
application SQL calls them at 343 sites in 158 files. A typical case is `app.information_payslip_documents`
(Transaction View, Income Tax Recalculation). It is a `SECURITY DEFINER` reader that bypasses row security on purpose.
It then evaluates `can_admin_payroll_for(company)` and `payroll_history_effective(payslip)` for every retained payslip
in scope before `ORDER BY … LIMIT`, so its cost grows with the whole history rather than with the page.

**B. One request repeats a whole-scope statement.** For example, the Reprocess screen builds its eligibility
predicate (`outstandingPaymentPredicate` with `employedByCompanyDuring`) in several sections of one request, and each
one scans every employment of the company.

**C. A request loops over companies or rows.** The New Movement destination lists read four lists per company. Fixed
in PR 414 (`core/organisation-options.ts`).

**Why this keeps recurring.** Nothing measures a screen at installation scale before release. The 25 feature-specific
`*read-budget*` tests guard individual readers, but most screens have none, and the fixtures are small. Any new
function or query may call a per-row access function. So each slow screen is found by users, one at a time.

## Decision (proposed)

### Part 1: make the access functions cheap at their source, so one change reaches every caller

Each function keeps its name, signature, security behaviour and exact answer; only *how* it computes changes. Every
change goes through the existing 7460 read switch as its own step (`legacy` → `shadow` → `precomputed`), with the
existing safety net. The compare function evaluates the legacy and the new form for every user of a tenant and every
distinct input. A difference marks that tenant untrusted, and it falls back to the legacy answer, never to a denial.
Nightly checks run, staging goes first, and an installation switches only after clean nights and the owner's go.
Rollback is `set_mode('legacy')`.

The mechanism is a **fast path inside each function body**. The function stays a function and is called once per
row, as today, so callers, plans and the planner's estimates are unchanged by construction (the function remains
opaque, with the same `COST`). Each call becomes a cheap lookup instead of a re-derivation. The Phase 0 spike
(below) showed that relying on PostgreSQL to fold the function into its caller does not work, so that idea is dropped.
The order follows measured per-call cost:

1. **Workforce company access: `access_workforce_company`** (42 callers; the most expensive per call). Answer from
   7210's `access_effective_company` rows by index lookup when 7210 serves the tenant.
2. **Administration scope: `is_admin_for`, `can_admin_payroll_for`, `can_admin_perfcomp_for`, `has_role_for`,
   `admin_company_ids`** (about 250 callers; expensive only for company-scoped grants, which walk the company tree on
   every call). The set of companies the session administers is built once per transaction and memoised in a
   transaction-local setting. The memo is keyed by the complete session claims (tenant, user, roles, grants, agent) and
   by the access-write generation, so a change of identity or of the company tree within a transaction rebuilds it. A
   whole-group grant is stored as a marker, not a list. Group-wide grants are already cheap and stay on their current
   path.
3. **Payroll history: `payroll_history_effective`, `payroll_history_self_issued`.** Answer from P4's precomputed
   ineffective-payslip set by index lookup when the P4 step serves the tenant; otherwise use legacy.
4. **Employment visibility: `can_see_employment`, `visible_employment_ids`.** Answer from 7240's
   `access_visible_employment` rows by point lookup when 7240 serves the tenant.

#### Phase 0 spike findings (14 December 2026)

Run on a throwaway local PostgreSQL 16.14 cluster with fictional tables, and read-only on the staging demo tenant
(about 3,000 employments, 76 companies, 7,000 payslips) as the group-admin, company-admin and manager personas.

- **Folding into the caller does not work.** PostgreSQL does not inline a SQL function whose body contains a
  sub-query (`hasSubLinks`). Today's `SELECT EXISTS (…)` bodies and the proposed `(SELECT maps())` form both ran
  their inner work once per row: 2,000 calls for 2,000 rows. A body with a plain call of a `STABLE` maps function is
  inlined. Its map was evaluated once only where the planner could use it as an index condition, and once per row in an
  ordinary filter (100,001 builds for 100,000 rows).
- **A per-transaction memo works.** Over 100,000 rows with a tree-walking check: 28.7 s per-row, 24.3 s with a plain
  inlined call, 0.38 s with the memo (one build, identical answer). It rebuilt correctly when the claims changed inside
  the transaction. The memo's own overhead is about 4–20 µs per row (a plpgsql call, reading the setting, parsing).
  So it pays only where the check it replaces costs more than that, and a whole-group scope needs the marker rather
  than a long list.
- **Measured cost per call on staging:**

  | Function | Group admin | Company admin | Manager |
  |---|---:|---:|---:|
  | `access_workforce_company` | 911 µs | 582 µs | 201 µs |
  | `is_admin_for` | 6 µs | 142 µs | 5 µs |
  | `can_admin_payroll_for` | 5 µs | 132 µs | 5 µs |
  | `payroll_history_effective` | 99 µs | 46 µs | 12 µs |
  | `can_see_employment` | 34 µs | 23 µs | 14 µs |

- **This accounts for the slow screens.** A company administrator's retained-document read pays about 130 µs
  (payroll scope) plus 50–100 µs (history) per payslip in scope, before the limit. At thousands of payslips that is
  seconds. With the fast paths it would be about 10–20 µs per payslip. Part 2 then removes the per-payslip work
  before the limit.
- **Still to prove in Phase 1, per step:** equivalence across every role and grant shape; the memo's invalidation on
  in-transaction access writes, by reading the access-write generation; that the setting write is acceptable in every
  context the functions run in (they are already parallel-unsafe); and the cost of a cold call.

**Risk and review.** An access function that answers wrongly exposes data across companies or people. This is the
highest-risk change in the revamp. Each step needs an independent security review (as 8040 had), an equivalence corpus
that covers every role and grant shape (group, company-scoped, partner, manager, employee, agent, archived or blocked
login, company-tree moves), and its own owner go per installation.

### Part 2: rewrite the readers that still scan the whole scope

After Part 1, rank the remaining `SECURITY DEFINER` readers by installation cost (a static inventory plus staging
statement statistics). Rewrite each one so the page's limit or filter is applied before per-row work, and per-row checks
become set lookups. First up is `app.information_payslip_documents`. Answers stay identical, proven by equivalence
tests, and each rewrite gets a deterministic buffer or statement bound.

### Part 3: guardrails, so a new slow path cannot ship

1. **Access-function call ratchet (static, in the gate).** A generated inventory lists every function, policy and
   TypeScript call site that calls a per-row access function. The inventory may only shrink (the repository's allowlist
   rule). New code uses the set-based forms. This is cheap and stops new debt at once, so it can start before Part 1.
2. **Installation-scale screen budgets (in the gate).** A production-shaped *fictional* fixture is built once per gate:
   one large tenant with thousands of employments, dozens of companies, about a thousand payroll runs and a large
   event history. Each screen in the route inventory runs its server reads as representative roles. The test records
   statements, buffers and rows, and holds them to per-route budgets that only ratchet down, reusing the `*read-budget*`
   harness. Budgets are deterministic (statements and buffers), never timing alone. A breach fails the gate like any
   test.
3. **Weekly installation slow-screen report.** The report aggregates request timing (`aihr-timing`) per route: mean,
   share over 2 s and 5 s, and week-on-week change. It covers aggregates only, goes privately to the owner, and new
   entries become board items. Each installation read needs the owner's permission, or a standing approval.

### Part 4: per-screen code fixes continue as normal work

Class B and C findings are small code fixes. Parts 3.2 and 3.3 find them before users do, and they ship through the
normal queue (Reprocess is the current example).

### Amendment, 14 December 2026: Part 1.1's body is PL/pgSQL (migration 9170)

The first build of Part 1.1 (migration 9050, renumbered 9130; neither installed) kept `app.access_workforce_company` a
single SQL statement: `capability check AND CASE WHEN <step serves> THEN <fast> ELSE <previous body> END`. Its full gate
(run 49308204352) and a focused run (49318317760) timed out a 1,000-posting contract test at 135 s; the same test
passes in 14-37 s on the base. Cause: personnel_posting's read rule reaches the function through
`app.personnel_posting_visible` and `app.access_workforce_employment`, whose per-row executor is rebuilt for every row,
so the function's SQL body is planned on every call. One statement holding both branches was planned whole each time.

Fix (approved 14 December 2026 under the owner's standing staging approval, within this direction): the public function
keeps its signature, SECURITY DEFINER, pinned search_path, STABLE, COST, ROWS, owner and grants, and becomes PL/pgSQL
with the same two reviewed branches inline: `IF NOT coalesce(check, true) THEN RETURN false; END IF; IF <step serves>
THEN RETURN check AND (<fast>); END IF; RETURN check AND (<previous body>);` (the first line keeps the previous short
cut for other capabilities; independent security review: pass with notes, all three notes taken). PL/pgSQL plans only the branch it runs and keeps that plan for the session (generic after five
executions, as the application's prepared reads force). Callers cannot tell: the function was never inlinable.

Per call, µs, test fixture (70 companies), PostgreSQL 16. "Cached" is one statement calling the function per row, so
the caller keeps one plan. "Re-planned" is a per-row caller as in the policy path above, 1,400 calls:

| Persona | Previous body (cached / re-planned) | 9130 single statement, step off | 9170 PL/pgSQL, step off | 9170 PL/pgSQL, served |
|---|---|---|---|---|
| Group administrator | 190 / 365 | 213 / 505 | 192 / 194 | 53 / 56 |
| Leaf administrator | 184 / 354 | 196 / 493 | 188 / 182 | 19 / 19 |
| Employee | 99 / 273 | 114 / 424 | 97 / 99 | 16 / 18 |
| Manager | 100 / 274 | 113 / 412 | 102 / 100 | 16 / 18 |

The 25-file test unit around the failed gate chunk, contract test alone, before this fix: 75.7 s on the release
before, 66.5 s on its successor, 61.7 s with 9130 (runs 49314359507, 49314350577, 49314343022), so the regression
showed only under some concurrent loads. `test/access-workforce-company-fast-path.test.ts` now bounds the re-planned
per-row cost against the previous body in both modes and under forced generic plans, with the single-statement body
as its negative control. The bounds are 1.15 times the previous body with the step off and 0.6 times served; over five
repeated CI runs the installed body measured 0.44-0.57 and 0.045-0.20, and the negative control 1.46-1.70.

Forced generic plans are bounded against the previous body, not against the same body under plan_cache_mode=auto.
The first form of the test asserted generic within 1.15 of auto. That ratio is about 1.0 by construction (0.99-1.05
over five runs), so the bound sat inside a shared runner's noise and failed once at 1.21 under a 15-file load. The
application's prepared reads force generic plans, so "forced generic meets the same bound as auto against the previous
body" is the guarantee that matters in production. The generic/auto ratio is still logged.

**Open item before Part 1.1's production rollout (integrator, 17 December 2026).**
- In production, `access_effective_company`'s per-call cost grows with its dead-version backlog between autovacuum
  passes. In this fixture, about 10,800 dead versions (908 live) gave about 1.2× the vacuumed cost: 22.4 against 18
  shared buffers per call for the group administrator. A manual VACUUM (ANALYZE) gave 12.
- Precomputed refreshes are its writers.
- Before rollout, check in the read-only window the table's autovacuum and fillfactor settings, and the churn its
  refreshes produce. Nothing is changed now.
- The 9170 test's per-call bound now vacuums the six tables its reads touch before measuring. It logs the churned
  reading first, as information, not a gate. Combined CI runs had reached the bound of 32 on a dead-version backlog
  left by earlier files.

### Amendment, 16 December 2026: Part 1.2's memo is keyed on the organisation source epoch (migration 9660, first allocated 9620)

Part 1 item 2 keyed the administration-scope memo on "the access-write generation". A source check before building
(16 December 2026) found that the only Access generation, `app.access_profile_write_generation` (0579), is moved only by
writes to `access_configuration` and four ESS profile settings. No company, mapping or run write moves it. A memo keyed
on it would deny a company created under an administered parent, and allow a company moved out of the subtree, until
the transaction ended. Moving it from tree writes would take the tenant's access-configuration advisory lock and a row
lock on every company write. The build coordinator chose instead (16 December 2026; not a new transaction-local
counter, not the Access generation):

- **Key.** The memo is keyed on the tenant, the session's full claims (user, roles, grants, agent principal) and
  `company_organisation_source_epoch.revision`. Each value is written by `quote_nullable` (NULL, or one quoted literal
  with its quotes doubled) and joined by `|`, so the text names one tuple. It is hashed only when it changes. The
  revision is read by primary key on every call. The memo is transaction-local, so the transaction's `now()` (which fixes the mapping's effective
  date) is the same for its whole life.
- **What the memo holds (revised after the security review, 16 December 2026).** Only the walk's own answers. The
  first call for a (company, grant company) pair walks and keeps its true or false; a later call for the same pair
  under the same key reads it back. A raise and NULL arguments are never kept.
  - The memo is split into 256 transaction-local settings by the company id's first two hex digits, so a lookup reads
    one small part.
  - Each part stops growing past 512 bytes: about 7 answers, about 1,700 in all. Beyond that a pair walks every time.
  - The miss path writes the walk out with one query a level, so a pair's first call costs no more than the previous
    walk. Each level's company probe and `app.company_org_parent_for_tenant`'s parent rule are read together, for the
    same companies in the same order, with the same stops (a company outside the tenant, the ancestor, a cycle).
    `app.is_company_descendant`, `app.company_org_descendant_for_tenant` and `app.company_org_parent_for_tenant` are
    md5-pinned by the migration and by the test, and the nightly comparison checks every answer against
    `app.is_company_descendant`.
  - Why the memo changed (the review's scale finding). The first design copied each claimed grant company's whole
    subtree in one set-based read. At 5,000 companies that memo reached 370 KB and was copied on every call: 218 µs a
    call against the walk's 37 µs, so `app.admin_company_ids` went quadratic. It was also rebuilt on every call
    whenever the revision moved between calls, as bulk employment writes move it: 9.3 ms a call.
  - The part size was measured. A transaction-local setting is copied on every write, so 2 KB parts added about 2 µs
    to each miss at 5,000 companies (1.14 times the walk for a root grant). 512-byte parts cost the same as keeping
    nothing.
  - What a transaction pays. A transaction that asks about each company once, such as a screen whose rows spread over
    many companies, pays the walk plus the memo's upkeep on every call. Before the walk was written out, that cost
    about 9-15% more than the previous body (1.08-1.28 times at 70 companies, 1.14-1.2 times at 5,000). With it,
    first calls measure 0.76-0.80 times the previous body at 70 companies and 0.92-1.07 times at 5,000 (direct
    calls, local; CI ranges below).
    The gain comes only from repeated pairs: a per-row reader over 1,000 employments in 70 companies runs in about
    half the time (`POLICY_TIMING_9660` below).
- **Every tree write moves the revision.** It is per tenant. 2126 already moves it on every company insert, update and
  delete (row trigger), and on 2126 and 8630 publications. 9660 adds row triggers:
  - on `company_organisation_mapping`, for writes into a published run or a missing one (prepared runs' mapping rows
    stay out, so preparation and publication freshness are unchanged);
  - on `company_organisation_run`, for a run that is or becomes published, when its state, effective date, publication
    time, id or tenant changes;
  - a revision bump for every tenant on TRUNCATE.

  That covers 8230's Business Unit decision, which published a run and inserted its mapping without a bump.
- **Visible behaviour change (recorded for the release note).** A Business Unit confirm (8230) now makes a waiting
  Group structure preview stale. The checker's decision then marks the run stale, and its page shows "Stale — prepare
  a new preview" with the reason "The population, mapping or source changed. Prepare a fresh preview." A preview
  prepared again is fresh.
  - Nothing is blocked and nothing raises an error. The only reader of the revision is `app.company_org_run_fresh`,
    and only the Group structure run workflow calls it (decide, process, 8630's publication start). Each marks its own
    run stale and returns.
  - Imports and payroll only move the revision; they never read it.
  - Before 9660, the 2126 triggers already moved the same revision on every write to company, role, user, employment,
    assignment, person and Business Unit rows. A confirm joins those writes.
  - No application user can reach this today. 8450 took the Business Unit commands away from the application, and
    before that 8230 had taken the run functions away. So the two flows never meet outside an owner's hand-run SQL.
  - Pinned in `test/group-structure-restore-bdaae643-db.test.ts`.
  - **Owner-confirmed, 16 December 2026** ("Yes, keep it"): a Business Unit confirm that changes no employee may mark
    a pending Group structure preview stale. No application path reaches it today, since 8450 removed the
    application's access to the 8230 commands.
- **No new lock class.** The new bumps take the epoch row lock that `app.company_org_source_changed` takes, in the
  same advisory-then-epoch order.
- **Inside a writing statement nothing is served.** Statement-level BEFORE/AFTER triggers on the three tables hold a
  depth counter in a transaction-local setting. While a write statement runs (its own row triggers and policy checks
  included), the functions walk the tree. A savepoint rolled back reverts the tree, the revision and the memo setting
  together.
- **Serving conditions.** The memo serves only when all of these hold:
  - the step is `precomputed`;
  - the tenant compared clean within two days;
  - a user is present;
  - no tree write is running.

  Otherwise each function runs the previous body's walk. A memo the session wrote itself under another key is
  replaced, never read. Forging one under the right key needs the claims the session already asserts through
  `app.grants`. A memo holds nothing beyond the answers to pairs the session itself asked about.
- **The serve decision is one row (revised 16 December 2026, coordinator's option D).** The first build read the
  decision on every call by joining the tenant's trust row (`payroll_read_access_tenant`) to the step's mode
  (`payroll_read_access_control`), with the epoch revision in a sub-query. On Actions that check was most of what kept
  the 5,000-company first calls for a root grant at 1.08–1.16 times the previous body (repeat 4 failed the 1.15 bound
  at 1.156, run 49750708392, kept failed). Locally, per first call: walk 24.8 µs, serve check 5.8 µs, key and memo
  2.8 µs; previous body 39 µs.
  - Now an owner-only table `admin_scope_serving` holds, per tenant compared for the step, the step's mode, the trust
    and the last comparison time. Row triggers on the two 7460 tables copy them in the writing transaction, and
    TRUNCATE of either is covered. Each call reads that row by primary key and, only when it serves, the revision by
    primary key, in the calling statement's snapshot, and compares the time with `now()`. Freshness is unchanged: a
    rollback to legacy or a withdrawn trust committed by another connection stops serving from the next statement,
    including an inner statement of a running PL/pgSQL job, and a change earlier in the same DO block reaches its next
    call. Both are tested, with a job that waits mid-statement while another connection commits.
  - Not a cache per top-level statement (proposed first, declined): a long batch, import or payroll step runs as one
    top-level statement, so a rollback or a distrust would have waited for it to end.
  - The revision stays on the epoch row and is not copied. That row is locked until commit by every writer of the
    company tree, employment, person and grants (2126's bump triggers, `company_org_lock`), so a mode kept on it, or on
    a row its bump also wrote, would make a rollback to legacy wait for running imports.
  - The trust trigger reads the mode `FOR SHARE`, so a trust write racing a mode change copies the change's result.
    An insert waits anyway (its foreign-key check). An update of the trust does not, so the test races one against a
    rollback: with the lock the copy is `legacy`; without it (negative control) the copy keeps `precomputed`.
  - A change of this step's mode, and a TRUNCATE of either 7460 table, is refused outside READ COMMITTED (SQLSTATE
    `25001`, "Change the admin_scope_memo mode under READ COMMITTED"): under an older snapshot the mode trigger would
    miss a serving row another transaction committed after it began, and that tenant would keep serving. Other steps'
    modes, trust writes and comparisons are never refused. No existing caller runs at a higher level (the nightly
    comparison, the documented `psql` commands, the test helpers). The rollback in `deploy/DEPLOY.md` and in every
    window runbook for this step says to run it at READ COMMITTED (plain `psql` autocommit), and what `25001` means.
    From the security review (16 December 2026, medium, fixed).
  - Measured locally at 5,000 companies, root grant, first calls: 31.9 µs against the previous body's 37.7 µs (0.85),
    from 0.90 before. CI ranges below.
- **Tenant moves and TRUNCATE.** 2126's company trigger moves the revision of the tenant a company joins. 9660 also
  moves the revision of the tenant it leaves (owner only; the application's tenant isolation refuses the write). A
  TRUNCATE of any of the three tables moves every tenant's revision and creates the row of a tenant that has none.
- **What the comparison cannot see.** The comparison runs in one transaction. It checks answers read back from the
  memo against the walk, every claim set's administered-company set (also when one side raised), and, up to 300
  companies, every company of the tenant as a grant company. It cannot see an invalidation defect across writes.
  The tests cover those.
- **The two invokers stay SQL, one inlined call each (revised 16 December 2026).** The first build made
  `app.is_admin_for` and `app.can_admin_payroll_for` PL/pgSQL, as 9170 did for `access_workforce_company`. That added
  every row-security policy calling them to `test/read-cost-policy-authority.test.ts`'s per-row authority calls (focused
  runs 49735090569 and 49738353803; the allowlist only shrinks), because the ratchet lists SECURITY DEFINER and
  procedural functions, and the two were SQL invokers. They stay SQL invokers without settings, and their whole body
  is one call of a PL/pgSQL worker, `app.admin_scope_is_admin_for(uuid)` and
  `app.admin_scope_can_admin_payroll_for(uuid)` (invoker, STABLE, executable as the invokers are). The body has no
  sub-query, so the planner inlines it into the caller.
  - The previous `SELECT EXISTS (…)` bodies were never inlined (`hasSubLinks`). Under a caller that re-plans per row
    they were planned again on every call: the Part 1.1 failure mode (contract-posting-scale-db).
  - The worker keeps its plans for the session, so that caller now plans one function call.
  - `app.has_role_for` was already SECURITY DEFINER (never inlined, already listed by the ratchet) and becomes the
    PL/pgSQL body itself.
  - `function-authority.json`, `policy-authority.json` and `test/helpers/read-cost-ratchet.ts` are unchanged from
    main.
  - The ratchet reads policies as stored, so it lists neither the previous sub-query bodies nor the workers' calls. The
    number of per-row calls per policy row is one before and after.
  - Pinned: each invoker's source is exactly ` SELECT app.admin_scope_<name>(p_company) `, and `EXPLAIN VERBOSE` of a
    per-row call as the application role shows the worker's call. Negative control: the same function with the
    previous `EXISTS` form is not inlined.
- **Tests.** `test/access-admin-scope-fast-path.test.ts` covers:
  - a company move by a second connection, under READ COMMITTED and REPEATABLE READ;
  - a savepoint rollback;
  - 8230's two writes;
  - a grant given and claimed in one transaction;
  - a restructure published for tomorrow, then today;
  - as negative controls, the move and the Business Unit writes with their bumps taken back. The memo then answers
    stale.

Per call, µs, test fixture (70 companies), PostgreSQL 16, local; best of five. "Cached" is a loop calling the function
(the function keeps its plans). "Re-planned" calls it through a SQL function whose executor is rebuilt on every call,
as under the SQL callers. Each memo was built inside the measurement:

| Persona | Previous body (cached / re-planned) | 9660, step off | 9660, served | Memo rebuilt per call (negative control) |
|---|---|---|---|---|
| Company administrator (A1, 8 companies) | 35 / 69 | 35 / 45 | 16 / 19 | 92 / 109 |
| Two-company administrator | 60 / 99 | 64 / 78 | 26 / 29 | 200 / 200 |
| Leaf administrator | 45 / 70 | 44 / 46 | 17 / 19 | 104 / 105 |
| Group administrator | 4 / 28 | 4 / 6 | 4 / 5 | 4 / 6 |
| Employee | 4 / 28 | 4 / 6 | 4 / 6 | 4 / 5 |

Forced generic plans measure the same within 1 µs. On a reader that calls `app.is_admin_for` once per row over 1,000
employments joined to their people (`POLICY_TIMING_9660`):

- A1 administrator: 96 ms (25,421 buffers) before, 42 ms (13,845) served.
- Two-company administrator: 163 ms → 61 ms.
- Group administrator: unchanged, 6 ms.

**Cost bounds.** These are 9170's two ratios, applied to the two kinds of call. Each is checked for both invokers,
`app.is_admin_for` and `app.can_admin_payroll_for`. Each is relative to the function's previous body (its `_legacy`
body restated under its name) on the same calls in the same run, best of five rounds. They hold under
`plan_cache_mode` auto and forced generic plans, called directly and through a re-planned SQL caller (one whose
executor is rebuilt per call, as under RLS):

- Step off: at most 1.15 times (with 0.3 ms allowed for the group-wide and no-grant personas, which cost about 1 ms
  per 280 calls).
- Served, company-scoped personas, 280 calls (70 companies four times):
  - a pair's first call (the first 70, a walk): at most 1.15 times, no absolute allowance;
  - later calls (the other 210, read back): at most 0.6 times;
  - all 280: strictly less than the previous body.
- Served at installation scale: a fictional tenant of 5,000 companies, 1,000 of them each asked once in one
  transaction, every call a first call, for a grant at the root and at one group. At most 1.15 times.
- Negative controls:
  - A memo that keeps nothing fails the later-calls bound when called directly.
  - Through the re-planned caller it cannot. The previous body is re-planned on every call there, and the
    written-out walk alone costs about half of it, so that bound checks cost there, not the memo.
  - For the re-planned path the control is structural, as described under the two invokers above: the `EXISTS`
    form of the same body is not inlined.
  - That form is also measured and logged as `subLink`. It costs about what the previous body costs (1.00–1.11
    locally, step off) because it is the previous form, so no timing bound separates it.
  - The one-call invoker measures 0.70–0.87 there, step off.
  - 9130's single-statement body, which 1.1 measured at 1.46–1.70, was a different, larger body.

The first form bounded the served total at 0.6 times. That bound fitted the whole-subtree memo, which built every
answer in one read. With an answer cache the total depends on how often the workload repeats a pair, so each kind of
call is bounded by what it does instead. Staging measurements per tenant follow the release.

### Amendment, 17 December 2026: the step's mode installs the bodies (migration 10010)

**Why.** On staging (window 2, 16 December 2026, alternating rounds, best of twelve, as the owner role), 9660's bodies
cost more than the previous ones on the employment read rule's two administration checks, both with the step off and
served. The reasons, found locally under the same roles (owner without superuser or BYPASSRLS, forced RLS):

- The one-call invokers add a PL/pgSQL call per row. For a group-wide grant that is about 10% on a check that never
  reaches the tree.
- The serving row and the epoch are read through `app.acting_as_owner()`, a SQL function with a setting. It is never
  inlined, so it runs per row (about 17 µs locally). The CI and local superuser runs skipped RLS, so they did not show it.

Local superuser measurements were the wrong basis, and the 9660 bounds held there.

**Decision (integrator option (a), 17 December 2026).** Keep staging at `shadow` and fix the cost at its source:

- **Off (`legacy`, `shadow`).** `app.is_admin_for` and `app.can_admin_payroll_for` are their previous bodies, byte for
  byte. `app.has_role_for` is its `_fast` source with the previous walk.
- **Served (`precomputed`).** Each function's `_fast` source with `app.admin_scope_descendant` in place of the walk. For
  the two invokers that is the previous SQL text with one function renamed, so the planner sees the same body.
- **How the switch works.** The mode triggers call the owner-only `app.admin_scope_install_bodies(boolean)`, in the
  transaction that sets the mode. A rollback leaves the bodies as they were. The function installs only the reviewed
  `_fast` sources (md5-checked) and refuses otherwise. Attributes, owner and grants are checked to be unchanged.
- **Policies.** The owner policies of `admin_scope_serving` and `company_organisation_source_epoch` state
  `app.acting_as_owner()`'s predicate as a plain qual.
- **Dropped.** 9660's two PL/pgSQL workers.
- **Correctness unchanged.** The memo stays per transaction, with the same invalidation. The 9660 tests still pass
  with the step switched by DDL: the equivalence corpus, same-transaction writes, savepoints, two connections at READ
  COMMITTED, and the comparison.

**Bounds** (`test/access-admin-scope-restricted-cost.test.ts`, `COST_RESTRICTED_10010`; integrator's conditions and
rulings, 17 December 2026; no tolerance fitted to the figures). Measured as staging runs them:

- the restricted owner and forced RLS, and the application role;
- 1,000 employments over 70 companies;
- `count(*) FILTER (WHERE is_admin_for(x) OR can_admin_payroll_for(x))`, the read rule's form;
- 13 alternating rounds, first dropped, minimum kept.

The group administrator's statement asks about every row ten times (about 30 ms). Over the rows once it costs about
3 ms, and identical bodies then measured up to 1.039 from timer noise.

| Bound | Group administrator | Company administrator (two leaf companies) |
|---|---|---|
| Off: at most 1.03 times the previous body | 0.997 | 1.002 |
| Served: less than the previous body (group: at most 1.03, below) | 1.010 | 0.405 (second statement 0.381) |
| Served, later calls through a re-planned caller: less than the previous body | 0.997 (logged) | 0.525 |
| Negative control: 9660's bodies, off, more than 1.03 | 1.117 | 1.108 |
| Negative control: 9660's bodies, served, at least 1 | 1.114 | 1.127 |

Per descendant pair, served and warm, compared with the previous walk: 13.0 µs against 36.9 µs.

- **Group administrator, served: at most 1.03 times** (ruling 1). The grant never reaches the tree, so served runs the
  previous body's plan and there is no walk to save. A strict win is impossible, so the bound is the step-off
  no-regression bound. Staging's served figure for this persona must also come in at or below 1.03 before any
  `precomputed` window.
- **The memo skips the walk, asserted directly** (ruling 2). Served, the company administrator's second statement
  scans none of the walk's relations (`company`, `company_organisation_mapping`, `company_organisation_run`; sequential
  plus index scans in `pg_stat_xact_user_tables`): 0. The first statement does: 754. A memo that keeps nothing scans
  on the second statement too: 21,420.
- **The 9660 later-calls bound of 0.6 times is replaced.** That bound applied through a caller that re-plans per call.
  It was a timing proxy for "a memo hit skips the walk", now asserted by the scan count above. The later calls keep a
  strict no-regression timing bound: less than the previous body, there and in the 9660 test.
  - 9660's PL/pgSQL worker met 0.6 times there (about 0.33), but cost about 10% on the read rule, which is what
    screens pay.
  - The served body is the previous SQL text, planned again per call there like the previous body: 0.51–0.60 in
    the 9660 test.
  - No served shape is chosen for that path at the read rule's expense.
- **Staging.** Staging stays at `shadow` until these are measured again there, with the user's go for each step.
  Measured and switched on 20 December 2026; see the amendment of that date.
- **Deterministic where timing compared identical work** (ruling of 17 December 2026: diagnose, don't rerun; make
  the measurement deterministic where its shape is the problem; never widen a bound).
  - Diagnosis. One focused run measured the 9660 test's employee persona served at 2.24 ms against a bound of
    2.05 ms. The employee's grants never reach the tree, so the served body runs the previous text with one call
    renamed in a branch it never reaches. Counted on Actions, its whole path is 280 calls of the invoker: no served
    path, no walk, no serve-decision read.
  - Distribution on Actions, 30 iterations of best-of-5, rotated in one job (run 49859463509), in ms per 280 calls:
    - previous body: median 1.504 (1.475–1.555);
    - served: 1.519 (1.481–1.582);
    - the identical served text under another route: 1.515 (1.493–1.667).
    None was over the bound. The miss was the runner.
  - The same runs showed the 9660 test's step-off timing between byte-identical bodies anywhere from 0.81 to 1.41
    times, and the 9660 negative control's company step-off ratio 1.06 and then 0.98.
  - So:
    - **Step off.** The 9660 test asserts the body that ran is the previous body, byte for byte, with the same
      attributes. The restricted test asserts that its counted call path (served-path entries, policy-function
      calls, serve-decision reads) equals the previous bodies'.
    - **Group administrator and employee, served.** The 9660 test asserts the counted path is only the invoker.
    - **Negative control.** Counted: 9660's bodies make one PL/pgSQL worker call per row (1,000 of 1,000) and
      enter the served path with a serve-decision read for every pair even with the step off. Served, they call the
      policy function once per serve-decision read (7,804 locally); 10010 calls it 0 times.
    - Timing figures are still logged. The timing bounds that measure a real difference stay: the step-off 1.03
      and the served bounds here, and the 9660 test's served first, later and total bounds for scoped personas.
- **5,000-company first calls, root grant.** One focused run measured 1.157 against the 1.15 bound (run 49865965835,
  kept failed).
  - Diagnosis. 30 rotated iterations of best-of-5 in one job (run 49870000374) measured 0.884–0.941 for 10010's
    served shape and 0.891–0.945 for 9660's, with identical call paths.
  - The 9660 test had measured previous-then-served in the same order every round. On unchanged code that gave
    0.97–1.16 on Actions and 0.90–1.05 locally.
  - Now the two alternate which runs first; locally 0.898. The bound is unchanged.
  - The path is counted:
    - served enters the served path exactly where the previous body walks;
    - it reads the serve decision and the epoch once each per entry;
    - its walk scans no more company and mapping rows than the previous body's (locally 5,976 against 6,966).
  - The 70-company variants are rotated per round too.
- **Owner policies.** `test/access-admin-scope-owner-policy.test.ts` checks the plain qual against the function form.
  - Under both forms the decisions are the same and as expected: `ai_hr_owner`, `ai_hr_app`, a role with no grants,
    a member of the owner role, a member without inheritance, and a definer owned by the owner, in USING and WITH
    CHECK.
  - It fails if 0312's `app.acting_as_owner()` body stops producing the stored qual. A drifted body is the negative
    control.
  - A security review of 10010 (installer, mode triggers, body switch, policies) found no exploitable issue.

**The epoch moves once per writing statement (10010, integrator decision of 17 December 2026).**
- **Why.** A per-row bump left one epoch row version per row written. A 5,000-row statement left about 5,000 versions,
  and the writing transaction cannot prune them. The served path's per-call reads (the serve decision and the
  epoch row by key) then cost 33–36 shared buffers instead of 2–4. That churn caused the 5,000-company timing
  misses.
- **Why not once per transaction.** The revision is also the Group structure runs' freshness stamp: the preparer
  copies it into `source_epoch`, and `app.company_org_run_fresh` compares the two. A run prepared between two writes
  of one transaction would then read fresh.
- **Why per statement keeps the meaning.** Row AFTER triggers already fire at statement end, so the revision only
  ever moved at statement boundaries.
- **Change.** The eleven row triggers (nine source tables, `app_external_identity` and `company_organisation_mapping`)
  are replaced. Each table gets three statement triggers, one per event, `aa_<stem>_epoch_<event>`, over transition
  tables, with the same filters as before:
  - an identity bumps its user's tenant, and only when that user has one;
  - mapping rows bump unless their run exists and is not published.
  Tenants are bumped `ORDER BY` tenant. The `aa_` prefix makes them fire first among their table's AFTER STATEMENT
  triggers, before 9660's `admin_scope_tree_write_end` re-enables serving. A migration check refuses any other
  trigger that would sort ahead of them.
  - The run triggers, the company tenant move and TRUNCATE stay as they were: one row at a time, or every tenant.
  - The serving-trust upsert now rewrites its row only when the copy changes.
  - `company_organisation_source_epoch` and `admin_scope_serving` take fillfactor 50 and prompt autovacuum (scale
    factor 0, threshold 50).
- **Proofs.**
  - `test/access-admin-scope-epoch-statement.test.ts`:
    - **Parity.** For each of the eleven tables, every INSERT, UPDATE and DELETE shape runs over rows of both
      tenants, and over rows the old trigger ignored: an identity of no user, mapping rows of a run being prepared,
      and statements that change no row. The same statements run under the previous row function (reinstalled from
      2126 and 9660's text) and under the statement triggers. The same tenants move, each once per statement.
    - **Order.** Two connections insert one row per tenant in opposite orders, with a test-only per-row sleep. The
      statement bump never deadlocks. The previous row trigger deadlocks every time (negative control).
    - **Churn.** One 5,000-row statement: 1 epoch-row update and a revision move of 1. Per-call reads afterwards:
      serve 4 and epoch 2 buffers, within the bound of 6. The previous trigger gives 5,000 updates and 35/33
      buffers, which fails both.
    - Plus the serving no-op and the storage parameters.
  - `test/group-structure-restore-bdaae643-db.test.ts`: write → prepare run R → write → commit leaves R stale through
    the real `app.company_org_run_fresh`. Write → prepare → commit leaves it fresh. Both are checked for the
    installed preparer and for the 2126 and 5010 texts.
  - The existing correctness tests are unchanged: same transaction, savepoint rollback, two-connection READ
    COMMITTED, BU confirm (still +2), publish, compare and equivalence, and the replay.
- **Writers that issue one statement per row inside one transaction.** The statement bump does not merge their
  statements, so each still leaves one version per statement. Measured: a synchronous employee import leaves 4
  versions per hire (1, 10 and 100 rows gave 4, 40 and 400).
  - **Employee import.**
    - Worker per-row path: `applyStepTx`, up to 64 steps or 100 ms per chunk transaction, up to about 256.
    - Group path: one classification statement per employment, up to 64.
    - Synchronous whole-file import (`commitEmployeeImport`, used by chat import; the only cap is 900 KB of text):
      4 per row, so thousands for a large file.
  - **Group structure.**
    - Publication job: 25 employees per chunk, about 3–5 statements each.
    - Unused in-request `processCompanyOrganisationRun`, with 2126's `finish_company_organisation_publication` loop:
      every changed employee in one transaction.
    - `app.decide_company_business_unit`: one mapping insert per company, tens.
  - **Bulk jobs.**
    - Section import: up to 32 people per group, several statements each.
    - Schedule Group bulk job: 32 per chunk, including rolled-back check steps.
    - Movement import and its revert: 4 per chunk.
  - **Labels.**
    - System label import and the Settings bulk label save: per-label inserts, plus the per-row
      `seed_label_company_criteria` trigger.
    - `setLabelCriteriaBatch`: 2–3 per label.
  - **Small loops:** leave half-day companies and per-role grant changes.
  These counts are the same as under the per-row trigger (single-row statements). 10010 fixes set-based statements
  and does not make these worse.
  - **What that means for serving.** With the step at `precomputed`, every served administration check in a tenant
    walks that tenant's epoch version chain. A synchronous import of thousands of hires, or a worker chunk of about
    256, therefore degrades that tenant's served checks until the chain is pruned or vacuumed.
  - **Hard precondition (integrator decision, 17 December 2026, option (a)).** `precomputed` on production is blocked
    until these writers stop producing hundreds of versions per transaction: the synchronous and chat imports, the
    worker chunk, and `processCompanyOrganisationRun` if it is ever used. The rewrite of those writers is separate
    work, not part of 10010. `precomputed` on staging is allowed for the re-measure. `deploy/DEPLOY.md` records the
    same precondition next to the rollback.
  - **Recorded limit: 7 pairs per memo setting (integrator, 17 December 2026; not a blocker).** The memo holds at most 7
    pairs in each setting named by a company id's first two hex digits. An administrator whose checked companies put
    four or more in one setting (two pairs each) walks the pairs past the seventh on every statement, at the previous
    body's cost and never more (asserted every run in `test/access-admin-scope-restricted-cost.test.ts` on five
    companies with chosen ids sharing one prefix; focused run 49976528766 hit it by chance on the fixture's random ids).
    Staging's shared fictional tenant has about 76 companies, so expect it there occasionally: the staging re-measure
    reports, for each measured administrator, how many settings are over the cap.
  - **Sizing measurement, reported, not gated** (`test/access-admin-scope-import-churn.test.ts`). Served per-call
    buffers in a tenant are read in three places: from another connection every 5 seconds while the import's
    transaction is open, right after a committed 1,000-hire synchronous import before any vacuum, and again after a
    manual VACUUM.
    - Local figures (serve decision / epoch row, in buffers): the import took 96 s and left 4,000 versions.
      - Clean: 2/1.
      - While the import was open: up to 28/27.
      - Right after commit: 3/2. The first read after commit prunes the page's HOT chain.
      - After VACUUM: 3/2.
    - The degradation is therefore confined to the writing transaction's lifetime. For that whole time, every
      served check in the tenant pays it.
- **Amendment, 20 December 2026: the employee import saves its rows in groups (owner approval, 20 December 2026).**
  - **Corrections to the list above.** "Up to about 256" for the worker counts epoch versions (64 rows at 4 each), not
    hires. The Personnel import page and its paste route use the background job; the only product caller of
    `commitEmployeeImport` is the chat import. The rates of 4 per hire are for the plain columns: a row with every
    optional column left 12, and a published Group structure adds 1.
  - **Change.**
    - `core/employee-import-set.ts` takes every new person with an Employee ID in a company whose pack has the group
      writers, with optional columns and family rows. The rows may be of several companies, each checked once.
    - Optional columns run their own owner per person, with its locks, checks, history and event.
      `db/row-write-batch.ts` holds back only the final single-row UPDATE and saves the group's with one statement
      per column block.
    - `commitEmployeeImport` saves up to 1,000 consecutive rows per group (`EMPLOYEE_IMPORT_FILE_GROUP_MAX`; `1`
      restores row by row). A refused group is undone and halved down to 4 rows, which take the per-row path, so
      refusals keep their own words. A group that reaches the statement time limit ends grouping for that file: its
      rows and the rest are saved row by row, and one more timeout stops the file. An operator's cancel, or a 57014
      whose message is not exactly the server's English timeout sentence, stops it at once. The background job keeps its
      groups of at most 64 and gains the wider shape.
    - Migration 10250 records the Group structure tags of a multi-row assignment INSERT in one statement. Single-row
      writes, updates and Contract posting keep the row route. With a published structure, a group's tag events come
      together, in row order, before its hire events (accepted by the owner).
    - The group path now skips Event-cycle leave types at hire, as `hireEmployee` does. Before, it could grant one.
  - **Proof.** `test/employee-import-set-writes.test.ts` counts the epoch's moves in one import transaction. They are the
    same for 12 people and for 48, and the test asserts that the one-by-one form moves it at least 4 times per person:

    | File (12 people) | Row by row | In groups (12 or 48 people) |
    |---|---|---|
    | Plain columns, one company or several | 48 | 4 |
    | Every optional column | 144 | 12 |
    | Published Group structure | 60 | 5 |

    It also compares saved rows, events and refusals between the two forms. The sizing test, on a GitHub runner with
    1,000 hires: 4 versions (4,000 before); served reads stay at 2/1 buffers while the import is open (up to 28/27
    before).
  - **What still writes row by row.**
    - A row with no Employee ID, and a company whose pack has no group writers (every country but Malaysia): as
      before, from 4 versions per person.
    - A row with its own cost allocations: its owner appends its event in the database, so in a group that event
      would come before the row's hire event.
    - A group that is refused. In the synchronous import, only the last few rows around each refusal, and such a file
      is rolled back whole. In the background job, the whole group of up to 64, in that chunk's transaction.
    - `processCompanyOrganisationRun`: unchanged and without a product caller, which a test now enforces.
  - The other writers listed above (section import, Schedule Group and movement jobs, label saves) are unchanged.
  - Whether this lifts the precondition for production `precomputed` is the integrator's and the owner's decision.
- **Security review of the new trigger functions.**
  - All three are SECURITY DEFINER, owned like the tables, with `search_path=pg_catalog,public,pg_temp`. They are
    revoked from PUBLIC and the application, and pinned by the epoch test.
  - They take no argument and build no dynamic SQL. They read only their own statement's transition tables, which
    exist only inside the trigger, plus `app_user` or `company_organisation_run` by key.
  - They write only `company_organisation_source_epoch`.
  - A writer cannot use them to read rows it cannot see. It can only move the epoch of tenants whose rows its own
    statement wrote, as before.
  - Definer rights are kept because the writer may not have rights on the epoch table, which is owner only.
  - No exploitable issue was found.

### Amendment, 20 December 2026: Part 1.2 is `precomputed` on staging

The owner approved the staging re-measure and then the switch, each for staging only. Both ran as config-only windows
under the shared staging lease, with 10010 installed and no code, migration or data change.

Method: the employment read rule's two administration checks over the largest tenant's employment rows, as the storage
owner under forced RLS. Variants alternated within each run and the first round was dropped. Figures are the minimum,
as a ratio to the previous bodies.

| Step | Company administrator | Group administrator | Bound |
|---|---|---|---|
| `shadow` | 0.991 | 0.993 | at most 1.03 |
| `legacy` | 1.001 | 1.012 | at most 1.03 |
| `precomputed`, first statement | 0.486 | 1.014 | company below 1, group at most 1.03 |
| `precomputed`, second statement | 0.472 | 1.015 | company below 1, group at most 1.03 |

- **The 9–12% step-off cost of 9660 is gone.** With the step off, the installed bodies are the previous ones.
- **Decisions are unchanged.** The live functions matched the previous bodies in 40,576 evaluations (every active user
  with a role, every company of the tenant, memo cold and warm). The recorded comparison found 0 differences in 48,029.
- **Rows are unchanged.** In one snapshot, as the application role, every active user saw the same employment, person
  and company ids through the served path and through the previous walk: 25 group administrators, 8 company
  administrators, 51 employees and 3 others. Writes were not exercised on staging; the CI tests cover them.
- **What a screen gains is smaller than the check.** A company administrator's count over the employment read rule took
  the same time on a first statement and about 10% less on a repeated one. The group administrator's did not change.
- **The `_fast` copies understate the served cost.** They measured 0.33–0.34 for the company administrator because they
  skip the serve-decision read. Use the served functions for any later bound.
- **Memo limit.** No measured administrator exceeded 7 pairs in a setting. The most was 4.

Rollback on staging is `select app.payroll_read_access_set_mode('admin_scope_memo', 'shadow')` at READ COMMITTED, under
a staging lease. `precomputed` on production stays blocked by the precondition above: employee import writes must be
set-based first.

### Amendment, 20 December 2026: Part 1.3 is narrowed to the retained document reader

The owner approved building this smaller version. Measured read-only on staging, on the largest tenant.

- **A fast path inside `payroll_history_effective` would save almost nothing.** The function costs about 59 µs a call.
  Asking the read switch costs about 49 µs, and a per-call fast path would ask it on every row. The same holds for any
  per-row function: read the switch once per statement.
- **`payroll_history_self_issued` is left alone.** It runs only for payslips the first function hides.
- **The change (10240).** `app.information_payslip_documents` uses the expression the payslip policy already uses
  (`payroll_history_effective_arm` with P4's state read once per call of the reader, which takes up to 100 companies).
  For a group administrator the old statement asked the history rule for 6,868 payslips to return 2,011 documents: 736 ms,
  against 273 ms now. For a company administrator's 22 documents it took 36 ms against 43 ms, and for one employee's 12
  documents 2.4 ms against 5.8 ms. The documents were identical. No import was in flight when this was measured.
- **No new step.** `p4_history_filter` switches it, with that step's fallbacks: a tenant the step does not serve, a
  transaction with maintenance notes pending, and a payslip touched by a staged import all ask the original function.
- **Accepted risk: drift now reaches these documents.** Where the step serves a tenant, the list trusts P4's stored set,
  as the payslip policy already does. If that set were wrong, the list could show a replaced payslip, or differ from the
  single-document reader (which still asks the original function), until the nightly comparison marks the tenant
  untrusted. On staging the set matched the original function for all 6,943 payslips on 20 December 2026.
- **Open in P4 (7490), found in review.** `payroll_history_ineffective_note` inserts its commit row before it sets the
  pending note, so under `SET CONSTRAINTS ALL IMMEDIATE` the recompute would be skipped. No history writer runs that way
  today. Setting the note first would close it, in a separate change.
- **The other callers of `payroll_history_effective` are unchanged.** Each needs its own measurement first.

### Recorded case for Part 1.4, 15 December 2026: Person writes and `can_see_employment`

The `label_selection_guard` trigger (3400) on `person`, `person_emergency_contact`, `employee_dependent` and
`employee_qualification` calls `app.system_label_person_company` on every insert and update. That function calls
`app.can_see_employment` once for each current employment of the Person. `can_see_employment` tries the administrator
branch first, then the self branch, and stops at the first one that is true. Its manager and department-head branches
call `app.is_admin_report_of` and `app.heads_department_of` once per employment the plan scans.

- **Measured, fixture only.** The 1,000-posting Contract scale test's owner insert set a tenant and no user, and its
  one-statement fixture wrote the employments before the Persons. The two branches ran for every Person:
  - 43,129 nested calls (about 43 per Person) in focused run 49512162242, a 12.7 s insert;
  - 424,269 nested calls (about 424 per Person) in focused run 49512178237, a 31.5 s insert.

  The counts differ tenfold on the same SHA, so the cost depends on the plan, and it grows with the tenant's employment
  count. The test now writes Persons first, as real hires do, and pins zero calls. That gate case timed out at 135 s
  (gate 49489510574).
- **Not affected, by code reading.** Real import hires write the Person before its employment
  (`core/employee-import-set.ts`, `core/org.ts`), so the check is not called. Import release and revert update Persons
  under the creating administrator's session, so the administrator branch answers. Payroll reprocess writes no Person
  rows.
- **Not measured: include in step 1.4.** A single-company administrator writes a Person (any field) who also has an
  employment in a company that administrator does not administer. For that employment the administrator and self
  branches fail, so the manager and department-head branches run, once per Person written. A tenant session with no
  user is the same shape.

  Step 1.4's equivalence corpus and its per-call cost bound should cover both, for `can_see_employment` reached through
  `system_label_person_company`.

## Order

1. Phase 0 spike: done 14 December 2026 (findings above). Part 3.1 (ratchet) can start now.
2. Part 1.1 (`access_workforce_company`), then 1.2 (administration scope memo), 1.3 (payroll history), 1.4 (employment
   visibility), each on staging in shadow before precomputed.
3. Part 2, from the ranked list. Part 3.2 alongside. Part 3.3 from the first approved week.

Each step is its own PR, gate, staging release and, for an installation, its own owner go. Part 1 is several weeks of
work. Its benefit compounds, because it reaches every current and future caller.

## Not doing

- Rewriting the 341 calling functions one by one.
- Changing hardware or the application language. Time is spent in database statements (ADR 0181).
- Changing the 4 December 2026 decision to keep the Audit filter step legacy on production.

## Owner decisions requested

1. ~~Approve the direction (Parts 1–3) and the Phase 0 spike.~~ Approved 14 December 2026. Building Part 1.1 (`access_workforce_company` fast path) and Part 3.1 (call ratchet) approved the same day ("Approve both").
2. A standing approval for the weekly read-only production report (aggregates only), or approval per run.
3. The fixture scale for Part 3.2.
4. Whether the open per-screen tasks for Transaction View and the Audit Trail list wait for Parts 1 and 2. The
   Reprocess fix is independent and can proceed.
