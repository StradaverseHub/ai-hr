# Read-cost ratchets (ADR 0181 standard)

These allowlists record the old read patterns that were in `alpha` at release 9, when the owner made ADR 0181 the
standard for new work (25 November 2026). The rules are in `docs/architecture/FUTURE-BUILD-CONTRACT.md`
("Database read cost"). The checks are `test/read-cost-ratchets.test.ts` (no database),
`test/read-cost-policy-authority.test.ts` and `test/read-cost-function-authority.test.ts` (the migrated test database). The scanners are in
`test/helpers/read-cost-ratchet.ts`.

Every list only shrinks:

- A new use fails. The failure lists each new site with its file and line. Do not add an entry. Change the code to
  the standard pattern instead.
- A removed use also fails, until the list is lowered. The failure prints the replacement JSON. Check it in with the
  conversion, so the win is locked in.

| File | What one entry counts | How to shrink it |
|---|---|---|
| `policy-authority.json` | `schema.table \| policy \| function`: an installed policy that calls a `SECURITY DEFINER` or plpgsql function with a column of the row, so the call runs for every row | Move that table family to precomputed access (7210/7240/7280 pattern) through legacy → shadow → precomputed. Once the old text is gone from the policy, remove the entries. |
| `policy-rewrite-migrations.json` | A migration, already applied, that changed policy text or redefined a function a policy calls, with no registered timing test | Never shrinks in practice, because applied migrations are immutable. New migrations of this kind go in `policy-rewrite-evidence.json` with their timing test. |
| `policy-rewrite-evidence.json` | Not an allowlist. It maps a migration to the test that times its old and new rule text with `EXPLAIN ANALYZE` on a scale fixture | Add one entry per new migration of that kind. |
| `page-by-number.json` | `file \| pattern` → count: `parsePageQuery`, `pageState` (exact total), `paginateRows` (in-memory page) and `OFFSET` | Convert the list to `parseKeysetPageQuery` / `keysetSlice` / `keysetPageState` / `cappedTotal`, as `listEmployeesDirectoryPage` and `auditEventsPage` do. |
| `layout-revalidate.json` | `file` → count of `revalidatePath(…, 'layout')` | Move the form to `ActionNavigateForm` and return the next address (`lib/action-navigation.ts`). |
| `frame-redraw.json` | `file \| pattern` → count: `page revalidatePath` (any other path), `revalidateTag`, `updateTag`, `cache refresh` (`refresh()` from `next/cache`) and `router refresh` (`router.refresh()`, `routerRef.current.refresh()`). Seeded from `main` on 1 December 2026, after the five December conversions (Fixed Transaction pop-up, CP38 delete, activation Resend, Overtime Patterns end/cancel/reload, TP3 and invitation-batch job pages), then lowered for the Rewards Year-end cycle / Off-cycle switches (landing and Home) when the EA candidate was merged. | A form: `ActionNavigateForm` and return the next address. An island whose action answers with a value: `redrawPageKeepingFrame(router)`. A job page: `components/bulk-job-watch.tsx`. Then drop the `revalidatePath` from the action. |
| `request-loops.json` | `file` → count of loops or array callbacks that make a data call for each company or row, in `app/`, `components/` and the mobile API | Read the set once (one statement with an id array) and group it in memory. Hotspots: `app/admin/personnel/import/page.tsx` reads four catalogues once per company on every load. Also in Approvals: `app/approvals/leave-recommendations.tsx` reads one recommendation per pending request (capped by `RECOMMEND_ON_OPEN`), and `app/approvals/page.tsx` reads manager reviews once per own employment. |
| `access-primitive-sql.json` | `file \| function` → count of direct `app.<function>(` calls in application source (SQL template text included) to the shared per-row access functions listed in `ACCESS_PRIMITIVES` (`is_admin_for`, `can_admin_payroll_for`, `can_see_employment`, `payroll_history_effective`, …). Seeded 14 Dec 2026 | Read the caller's scope once per statement (a set-based reader or the 7210/7240/P4 read models) instead of calling the function per row ([access-primitive sweep](../../docs/adr/2026-12-14-access-primitive-sweep.md), Part 3.1). |
| `function-authority.json` | `schema.function(signature) \| function`: a database function whose body calls one of those access functions (checked against the migrated test database by `test/read-cost-function-authority.test.ts`). Seeded 14 Dec 2026. The access functions' own bodies are not listed, nor is an access function's private previous body `app.<access function>_legacy`, kept by a read-switch step as its comparison's reference side, while neither `ai_hr_app` nor `PUBLIC` can execute it, no policy calls it, and its only callers are the access function and owner-only functions that call no access function (`privateLegacyBodies`; [ADR](../../docs/adr/2026-12-14-access-primitive-sweep.md) Part 3.1). A reachable one is listed like any caller | Convert the reader to a set-based scope read and apply its page limit before per-row work, or let the sweep's fast path make the call cheap and then move the caller off it. |
| `unbudgeted-routes.json` | A `page.tsx` path or a server action `file#name` with no measured read budget | Measure it with `observeStatements` on the scale fixture, assert its budget, and register it in `read-budget-registry.json` (remove it from this list in the same PR). |
| `read-budget-registry.json` | Not an allowlist. It maps a page or action to the test that measures it against recorded budgets | Add an entry. Budgets only go down. A raised budget needs an ADR note. |

Regenerating a list from scratch is never the way to make a check pass. The only edits are removals that the
failure message asks for.

## Owner exceptions

Each entry here was added by an explicit owner decision, not by regenerating a list. It stays until the caller is
converted, and is then removed like any other entry.

- `function-authority.json`: `app.account_access_reasons(uuid[],text) | is_admin_for` (board b390f05c, migration 8940,
  PR 467). The function predates this ratchet: it was built on 9 December 2026 and mirrors the scope predicate of
  `app.account_management_subject` (2106, already listed), set-based over the requested logins. Main gained the ratchet
  (PR 475) on 14 December 2026 while it was gated for staging, and no set-based admin-scope reader outside the
  primitive list exists yet (ADR access-primitive sweep, Part 1 point 2). Owner decision, 14 December 2026: "Grant 467
  exception". Convert it with `app.account_management_subject` when the memoised administration scope lands.
- `function-authority.json`: `app.leave_approval_cc_claim(uuid,uuid[]) | admin_company_ids` (board d2736b4c part 1,
  migration 8970, PR 476). The CC delivery sweep reads the dispatcher's administered companies once per call, not
  once per row, and keeps the exact `is_admin_for` answer for the dispatcher session's grants (the 7210 Workforce
  set reader answers a different question). Main gained this ratchet (PR 475) on 14 December 2026 after the function was
  built, and no set-based admin-scope reader outside the primitive list exists yet (access-primitive sweep, Part 1
  point 2). Owner decision, 14 December 2026: "Go with A" (option A of the d2736b4c ratchet fix). Convert it when the
  memoised administration scope lands.

- `function-authority.json`: `app.leave_approval_rule_company_in_use(uuid) | is_admin_for` (board d2736b4c part 2,
  migration 8990, PR 481). The company-reference check of `core/company-refs.ts`, called once for one company by the
  company delete panel, in the same form as the `*_company_in_use` functions already listed (for example
  `app.ai_assistance_company_in_use`). Main gained this ratchet (PR 475) on 14 December 2026 after the function was
  built, and no set-based admin-scope reader outside the primitive list exists yet (access-primitive sweep, Part 1
  point 2). Owner decision, 14 December 2026: "Go with A" (option A of the d2736b4c ratchet fix). Convert it with
  its siblings when the memoised administration scope lands.
