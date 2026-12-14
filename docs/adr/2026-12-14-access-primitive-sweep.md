# Access-primitive sweep and installation-scale guardrails (follow-up to ADR 0181)

Date: 14 December 2026

Status: **Direction approved; Phase 0 spike authorised.** The owner asked for this plan on 14 December 2026 ("Yes, plan
the sweep") and approved it the same day ("Approve, start spike"). Parts 1–3 are approved as a direction. Building any
switch step still waits for the spike's findings, and each step needs its own review and owner go per installation.
Owner decisions 2–4 below remain open. Nothing here is built, merged, installed or accepted. Installation measurements
behind it are kept in the private review and are not reproduced here.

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

1. **Administration scope: `is_admin_for`, `can_admin_payroll_for`, `can_admin_perfcomp_for`, `has_role_for`,
   `admin_company_ids`.** `is_admin_for` and `can_admin_payroll_for` are already inlinable `STABLE` SQL functions. Their
   bodies become a test against a once-per-statement map, the pattern 7760 proved for `employment_rls`:
   `app.admin_arm(p_company, (SELECT app.session_admin_maps(<step on>)))`. When PostgreSQL inlines the function into
   its caller's statement, the uncorrelated sub-select becomes an InitPlan. The grant walk and company tree then run
   once per statement instead of once per row, in policies, views and every plpgsql statement alike. `has_role_for`
   (a `SECURITY DEFINER` function today) is restated the same way, or its callers are moved to the inlinable form.
   **Phase 0 spike, before any build:** prove on PostgreSQL 16 that the new bodies inline in policy, view, SQL and
   plpgsql contexts (EXPLAIN shows one InitPlan), that the planner keeps the predecessor's row estimates (the
   7240/7760/7910 estimate lessons), and that a non-inlined call still answers correctly. If inlining fails in a
   context, that context gets an explicit set-based form instead.
2. **Payroll history: `payroll_history_effective`, `payroll_history_self_issued`.** Answer from P4's precomputed
   ineffective-payslip set by index lookup when the P4 step serves the tenant; otherwise use legacy.
3. **Employment visibility: `can_see_employment`, `visible_employment_ids`.** Answer from 7240's
   `access_visible_employment` rows by point lookup when 7240 serves the tenant.
4. **Workforce company access: `access_workforce_company`.** Answer from 7210's `access_effective_company` rows when
   7210 serves the tenant.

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

## Order

1. Phase 0 spike (inlining and estimates), and Part 3.1 (ratchet) in parallel.
2. Part 1.1 (widest reach), then 1.3, 1.4 and 1.2, each on staging in shadow before precomputed.
3. Part 2, from the ranked list. Part 3.2 alongside. Part 3.3 from the first approved week.

Each step is its own PR, gate, staging release and, for an installation, its own owner go. Part 1 is several weeks of
work. Its benefit compounds, because it reaches every current and future caller.

## Not doing

- Rewriting the 341 calling functions one by one.
- Changing hardware or the application language. Time is spent in database statements (ADR 0181).
- Changing the 4 December 2026 decision to keep the Audit filter step legacy on production.

## Owner decisions requested

1. Approve the direction (Parts 1–3) and the Phase 0 spike.
2. A standing approval for the weekly read-only production report (aggregates only), or approval per run.
3. The fixture scale for Part 3.2.
4. Whether the open per-screen tasks for Transaction View and the Audit Trail list wait for Parts 1 and 2. The
   Reprocess fix is independent and can proceed.
