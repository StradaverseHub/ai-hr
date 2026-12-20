/**
 * The Payroll module pack (ADR-0080 D8/D9/D10/D11 — retrofit ladder rung 7, THE FINAL RETROFIT).
 *
 * The money path, the deepest entanglement — it goes last on purpose so it inherits every settled
 * pattern: the `PayrollInputContributor` kernel contract from rung 3, the country calculators from
 * rung 5 (payroll consumes country vocabulary through the registry, NOT via direct localization/my
 * imports — all such imports were removed at 5a), and the golden-test discipline throughout. THE
 * BAR IS BYTE-IDENTICAL PAYROLL OUTPUT: every payslip figure, statutory contribution and net-pay
 * number is unchanged by this rung; any diff is a bug. The retrofit is boundary-only (facade +
 * registry nav + ratchet) — no payroll math moved.
 *
 * This file is the pack's DECLARATION + registry wiring and is deliberately client-safe (the sidebar
 * imports it to mount the nav row): a lucide icon ref and flat data only. The pack's service surface
 * lives in `./service` (the facade over the twenty implementation files); importing it here would
 * drag db/client into the client bundle.
 *
 * ## Pack surface (audited 2026-07-24; physical file moves are OPTIONAL per D11 and not done here)
 *
 * - Services (implementation files, reachable from outside ONLY via `packs/payroll/service`):
 *   `core/payroll.ts` (THE ENGINE — `generatePayslips`, batch draft/process/reprocess/unlock, the
 *   `payroll_input` write surface, statutory folding, EA/CP39 completeness, the leaver advisory),
 *   `core/payroll-cycle.ts` (pay-cycle calendar + batch-window resolution),
 *   `core/payroll-attendance-allowance.ts` (source-owned attendance allowance projection),
 *   `core/payroll-config.ts` (per-company payroll config), `core/payroll-policy.ts` +
 *   `core/payroll-policy-config.ts` (payroll policy CRUD + the pay-frequency/pay-mode vocabulary,
 *   `calendarWindowFor`, `payslipReleaseAt`), `core/payroll-individual-txn.ts` (one-off individual
 *   transactions), `core/back-pay.ts` (2ef69d1e — arrears detection plus the READ-ONLY difference
 *   engine; it never recomputes a closed payslip and posts through the one-off ledger),
 *   `core/payroll-run-group.ts` (multi-company run groups),
 *   `core/payroll-view.ts` (processed-payslip read models + cross-company listings),
 *   History maintenance and tax-source implementations remain private Payroll owners:
 *   `core/payroll-history-maintenance-plan.ts` (canonical Payroll implementation),
 *   `core/payroll-history-maintenance-read.ts` (canonical Payroll implementation),
 *   `core/payroll-history-maintenance-state.ts` (canonical Payroll implementation),
 *   `core/payroll-history-maintenance.ts` (canonical Payroll implementation),
 *   `core/payroll-history-native-baseline.ts` (canonical Payroll implementation),
 *   `core/payroll-import-tax-source.ts` (canonical Payroll implementation),
 *   `core/payroll-tax-basis-read.ts` (canonical Payroll implementation),
 *   `core/payroll-tax-basis.ts` (canonical Payroll implementation),
 *   `core/payroll-readiness.ts` (pre-run readiness checks), `core/payroll-history-import.ts`
 *   (historical payslip analysis), `core/payroll-history-revisions.ts` (immutable multi-company import,
 *   correction and guarded recovery), `core/payroll-permissions-admin.ts` (payroll permission grants +
 *   step-up), `core/pay-components.ts` (the pay-component catalog + statutory allowlist resolution
 *   via the active country pack — the D6 vocabulary consumer), `core/pay-rule.ts` +
 *   `core/pay-rule-ai.ts` (pay-rule library + AI drafting), `core/pay-formula.ts` (immutable formula lifecycle),
 *   `core/pay-formula-personnel.ts` (permission-bound Personnel formula catalogue and snapshots; private Payroll implementation),
 *   `core/pay-formula-runtime.ts` (authorized source snapshots), `core/payroll-formula-inputs.ts` (shared Native input owners), `core/cp38.ts` (CP38/CP39 IRB deduction
 *   orders), `core/ea-override.ts` (EA-statement field overrides, consuming `pack.eaFields`),
 *   `core/tax-relief.ts` (TP1 tax-relief declarations), `core/loans.ts` + `core/loans-compute.ts`
 *   (staff loans + repayment schedule, deducted through payroll), and `core/statutory-authority.ts`
 *   (per-company statutory-body registration/payment references).
 * - Routes: `app/payroll/**` (the batch workbench, process wizard, transactions, transaction-view,
 *   reports, EA/CP39/zakat/TP1 surfaces, history-import, the country-admin configuration
 *   screens whose MOUNTING is registry-driven since 5c), `app/admin/pay-components/**`,
 *   `app/admin/payroll-config/**`, `app/admin/payroll-cycle/**`, `app/admin/payroll-policy/**`,
 *   `app/admin/payroll-permissions/**`, `app/admin/loans/**`, `app/api/payroll/**` (the reprocess
 *   job runner), and the employee-self-service payroll screens `app/me/payslip/**` +
 *   `app/me/tax-relief/**` (kept under /me for the employee, like leave's `app/me/leave`).
 * - The boundary is enforced by test/payroll-pack-drift.test.ts (D11 criterion 4, shrink-only
 *   ratchet seeded in test/pack-drift-allowlist.json under "payroll").
 *
 * ## comp.ts is SPINE (kernel), NOT this pack — audited decision (the rung-4/rung-6 analogue)
 *
 * `core/comp.ts` (compensation) is jurisdiction-neutral, effective-dated EMPLOYMENT history (ADR-0008
 * #5): it is set on hire/promote/movement (`core/movement.ts`, `core/org.ts`, `core/import.ts`, the
 * personnel-admin actions), the `compensation` table is read by TEN+ modules (payroll, performance,
 * analytics, reporting, movement, toil, read, import, pay-components, payroll-readiness), and it even
 * houses `nextEmployeeCode` (pure employment-spine). A table that many modules read is shared spine
 * by definition (the same test that made holidays spine at rung 6). Payroll READS comp; it does not
 * own it. So `compensation` is a spine table (no declaring pack), `core/comp.ts` is absent from the
 * facade, and packing it would mint kernel→pack debt on day one (personnel admin, movement, org,
 * import, analytics, reporting all touch it).
 *
 * ## The country statutory surface is NOT this pack (the D5 spine/satellite line)
 *
 * The MY statutory PROFILE + RULE tables (`employee_statutory_my`, `company_statutory_my`) and the
 * ADR-0020/0037 statutory-pack DISTRIBUTION tables (`statutory_ruleset`, `statutory_component_override`,
 * `statutory_pack`, `statutory_signing_key`, `statutory_pack_sync_log`) are the COUNTRY axis, not the
 * payroll MODULE (D5: shared spine keeps `payslip`; per-country satellites hold statutory profiles).
 * They are declared by the `country-<cc>` pack when its module row lands (5d, deferred to the ADR-0077
 * join point). This pack claims only the jurisdiction-neutral payroll PROCESSING tables plus the
 * generic statutory-registration (`company_statutory_authority`, a jurisdiction-neutral payment-
 * reference table managed by `core/statutory-authority.ts`) and report-run (`statutory_report`, a
 * generic report-generation record; jurisdiction is a column, not the table shape) tables its own
 * boundary files own.
 *
 * ## The pay seams (D9) — dispositions this rung, per the one-correct-partial rule
 *
 * Payroll is the CONSUMER of `PayrollInputContributor` (packs/contracts.ts). Three producer seams
 * feed the draft batch; their dispositions:
 *
 * 1. **Claims taxable payout — RESOLVED-INTO-CONTRACT (rung 3, unchanged here).** The batch page's
 *    "queue claims" action resolves `payrollInputContributorById('claims')` and calls `contribute`;
 *    the payroll surface does not import `core/claims`. Byte-identical, proven by the payout goldens.
 * 2. **Leave — LEFT INLINE by shape+risk choice (the rung-6 debt disposition).** Both named
 *    leave→payroll effects produce NO `payroll_input` row, so the contributor contract (which models
 *    payroll_input row PRODUCERS queued onto a draft batch) is the wrong shape for them, and
 *    extracting the money path to invent a new contract kind cannot be proven byte-identical:
 *      - **Unpaid leave reduces pay** — `generatePayslips`'s `unpaidDaysByEmployment` reads
 *        `leave_request` / `leave_type` / `leave_request_date` DIRECTLY (schema-table access, the
 *        single source of truth — no double entry). It is an inline generation-time reduction, not a
 *        queued row; below the ratchet radar (no module import). Stays inline; documented debt.
 *      - **Encashment pays out** — `core/payroll.ts` imports `encashableDaysForEmployment` from
 *        `core/leave-encashment` and uses it INLINE in `leaverAdvisory` (a read-only final-pay
 *        ADVISORY; EA s.60E pay-in-lieu is deliberately never auto-paid, so it queues no
 *        `payroll_input` row). This IS a module import, so `core/payroll.ts` STAYS on the "leave"
 *        ratchet allowlist as encashment-advisory debt. A correct partial beats a risky rewrite of
 *        payroll math (ADR risk note: "any diff in output is a bug by definition").
 *    The consumer side of the contract is thus established (claims) and the leave side remains inline
 *    by risk choice — the honest resolution of the rung-6 seam.
 * 3. **Attendance-derived allowances — LEFT ON THE ATTENDANCE RATCHET (unchanged).** The batch page's
 *    "transfer allowances" action calls `transferAllowancesToBatch` (core/attendance-allowance, the
 *    attendance pack) directly; `app/payroll/actions.ts` is on the ATTENDANCE ratchet allowlist for
 *    it. Its richer return shape ({applied, ineligible, reversed, gated}) and distinct per-policy
 *    action do not fit the flat contributor contract without a UI/behaviour change; it stays a
 *    documented attendance→payroll seam (candidate for the contract when a second such producer with
 *    the same shape appears — resist speculative generality).
 *
 * ## comp-enactment seam (rung-4 debt) — disposition
 *
 * `core/performance.ts`'s `enactCompAction`/`declineCompAction` write a finalized review's
 * recommendation through the KERNEL engines: merit rides `setCompensation` (comp.ts, now confirmed
 * SPINE — a legal pack→spine call, needs no contract), and bonus rides `setPayrollInput` (core/payroll,
 * this pack). Since payroll is now a pack, `core/performance.ts` importing `setPayrollInput` is a
 * cross-pack edge — allowlisted under "payroll" as the comp-enactment bonus seam. It is a genuine
 * `PayrollInputContributor` candidate, but its call site is a per-review server action (not a batch
 * prefill button) with different ergonomics; migrating it is a later rung's work once a second
 * batch-writing consumer justifies generalizing the contract. Left as documented debt.
 *
 * ## Audited kernel-contract debt (D9) — who reads the pack's core directly and why (allowlisted)
 *
 * Every "payroll" allowlist entry is a legitimate cross-module consumer that gets a narrow kernel
 * contract, a client-safe pack entry, or a spine-vocabulary move at a later rung; the list only
 * shrinks. Grouped by kind:
 *
 * - **Cross-PACK edges (D9 — a pack importing payroll; the strict violations):**
 *   - `core/performance.ts` + `app/performance/[cycleId]/page.tsx` (the PERFORMANCE pack) — the
 *     comp-enactment bonus seam above (`setPayrollInput`) + a payroll read on the cycle detail page.
 *   - Attendance allowance configuration and transfer now consume this pack's facade (ADR-0106);
 *     their two direct-import debt entries were removed. Payroll owns the source projection.
 *   - `core/claims.ts` (the CLAIMS pack) — reads payroll batch-window VOCABULARY the other way
 *     (`resolveBatchScopeFilter`, `resolveBatchCutOffWindow`, `BatchScope` from core/payroll;
 *     `calendarWindowFor` from core/payroll-policy-config) to scope claims to a batch. The
 *     mirror-image of the claims→payroll payout (which rides the contract); this read is pay-window
 *     vocabulary whose future home is shared batch-window spine.
 * - **Spine vocabulary** (pay date-math / release timing that happens to live in the payroll engine —
 *   the D6 pattern, like attendance's `isoWeekday`): `core/comp.ts` (SPINE) imports `PAYROLL_FREQUENCIES`
 *   from `core/payroll-policy-config`; `core/reporting.ts` + `core/read.ts` import `daysInMonth` from
 *   `core/payroll` (and `core/read.ts` `payslipReleaseAt` from `core/payroll-policy-config`).
 * - **Cross-module spine readers** (reporting / ESS / offboarding / admin — stay kernel per open
 *   decision 6, consume pack contracts/descriptors later): `core/report-registry.ts`
 *   (`listProcessedPayslipsAcross` from payroll-view); the personal TP1 action now consumes the facade,
 *   `app/me/page.tsx` (loans), `app/admin/actions.ts`, `app/admin/organization/page.tsx`.
 * - **Personnel-admin profile surfaces** (payroll config/statutory read on the employment profile):
 *   `app/admin/personnel/{page.tsx,actions.ts}`, `app/admin/personnel/[employmentId]/{page.tsx,actions.ts,cp38-actions.ts}`.
 * - **Client widgets** (cannot use the SERVER facade — it drags db/client into the client bundle;
 *   they import payroll TYPES / client helpers): `components/loan-list.tsx`, `components/loan-new-form.tsx`,
 *   `components/tp1-declaration-form.tsx`. Migrate to a client-safe pack entry (the 5b pattern).
 * - **Provisioning / seed / scripts:** `db/provision.ts`, `db/seed.ts`, `scripts/backfill-basic-components.ts`.
 *
 * ## Entitlement hook (D11 criterion 5 — NOT wired)
 *
 * ADR-0077's `tenant_module` / `isModuleEnabled()` primitives do not exist yet. The hook point is
 * `id: 'payroll'` below matching the future catalog row: when 0077 lands, the gate resolves this pack
 * via `modulePackById('payroll')` and fails closed (D3) — and the country calculators already fail
 * closed on an unresolvable pack (D3, `countryPackInactive`). No entitlement machinery is built here.
 */
import { ArrowLeftRight, Banknote, FileUp, History, Landmark, ReceiptText, Settings2, SlidersHorizontal, Table2, UserMinus, Wallet } from 'lucide-react';
import { registerPack, type ModulePack, type NavNodeGroupDescriptor } from '../registry';
import { payrollNavRank } from './phases';

/**
 * The payroll sidebar presence. At rung 7 this was a SINGLE flat row (`navLinks`) pointing at the
 * workbench landing, because every payroll sub-screen was reached from the module's own horizontal
 * tab strip (components/payroll-tabs.tsx) instead of the sidebar.
 *
 * 1459e116 retires that tab strip: the reporter's complaint is that the strip crowds as payroll
 * grows and eats screen space, and the fix is to put payroll on the fly-out every other multi-screen
 * module already uses. So the pack now contributes a NODE in the same Administration group — the row
 * is unchanged in placement (still between Claims config and Analytics, still relying on the group's
 * wholesale adminOnly gate), it just opens a panel instead of navigating.
 *
 * The children are the retired tab strip's six destinations, hrefs VERBATIM so existing bookmarks
 * keep working. 1459e116 originally opened the panel with the Workflow Guide ("read the guide, then
 * run the payroll"); efe1d230 retires that row and its page, and the panel now opens on Payroll
 * Process — which is what the reporter asked for both times, once the guide stopped being read.
 *
 * a1d82340 STEP 3 — the ORDER of those rows is no longer written out here. It is derived from
 * `payrollNavRank` (packs/payroll/phases.ts), the single declaration of the payroll sequence that
 * the Process wizard also reads, so the menu cannot drift away from the order the module teaches.
 * Settings is not stranded at the end; it sits second, immediately after the workbench you open on.
 *
 * WHY NO SECOND LEVEL. The reporter's tree nests Fixed/Individual under Transactions and the five
 * config screens under Settings. The sidebar fly-out is deliberately ONE level deep
 * (components/nav-flyout.tsx; NavChildDescriptor has no `children`), and deepening a nav contract
 * shared by six modules is not this item's to make. The second tier is not lost — it already lives
 * on the hub pages these rows lead to (/payroll/transactions renders the Fixed/Individual/TP1/zakat
 * cards, /payroll/setup the config cards, /payroll/transaction-view its own sub-tabs), which is also
 * where future payroll functions slot in without touching the sidebar at all.
 *
 * DELIBERATELY ABSENT: a Payroll Dashboard, Transaction Templates and Year-to-Date row. Those
 * screens do not exist; the approved plan promises no menu entries that lead nowhere.
 */
const PAYROLL_ADMIN_NAV: NavNodeGroupDescriptor = {
  labelKey: 'payroll',
  icon: Wallet,
  group: 'admin',
  children: [
    // The batch workbench — the pack's landing route, and what "/payroll" meant as a flat row.
    // efe1d230: ranked 0 in phases.ts, so this is the row the fly-out opens on and focuses. The
    // Workflow Guide row that used to sit above it is retired with its page (see phases.ts).
    { href: '/payroll', labelKey: 'payrollProcess', icon: Banknote },
    { href: '/payroll/transactions', labelKey: 'payrollTransactions', icon: ArrowLeftRight, ownedSubpaths: ['/admin/loans','/payroll/history-import'] },
    // 4df29517 — THE LOANS ROW IS GONE, AND THIS IS 6d72816e REVERSED ON THE REPORTER'S OWN REQUEST.
    // 6d72816e added a menu row for /admin/loans because the screen was reachable only from a card on
    // the Transactions hub and the reporter concluded loans were not in Payroll. Having both, they now
    // report the opposite complaint: the same screen offered twice in one menu. There was never a second
    // Loans screen — the row and the hub card were two doors onto /admin/loans — so removing the row
    // loses no destination. The card (app/payroll/transactions/page.tsx) is the surviving door, and a
    // staff loan belongs there: it is a payroll INPUT, keyed before a run like the other transactions.
    // The SCREEN, its three routes and its lib/permissions.ts entry are untouched and still grantable.
    // 2ef69d1e — Back Pay (Arrears). Ranked into the same TRANSACTIONS phase as the keying screens
    // (phases.ts rank 2) and written literally here after Loans, so it lands between Transactions and
    // Transaction View — which is where the approved plan puts it. `sort` is stable, so its literal
    // position is what decides it within the rank, not a guessed splice point.
    { href: '/payroll/back-pay', labelKey: 'payrollBackPay', icon: History },
    // ADR-0083 r233 — the Control Tower ROW LEFT THIS MENU. It is a control plane for operational HR of
    // which payroll is the first domain, not a payroll screen, so it is now its own top-level section
    // (components/sidebar.tsx, AI_CONTROL_TOWER_NODE). /payroll/control-tower still forwards, so nothing
    // that pointed at it breaks. Removed here rather than left as a duplicate: two menu paths to one
    // screen is how a menu stops telling you where things live.
    { href: '/payroll/transaction-view', labelKey: 'payrollTransactionView', icon: Table2 },
    // 169e3c24 — the admin payslip review screen. The itemised breakdown it renders already existed on
    // Transaction View → History; what was missing was a menu row that says "payslip", which is why the
    // reporter concluded the screen did not exist. Ranked into the same REVIEW phase, beside it.
    { href: '/payroll/individual-payslip', labelKey: 'payrollIndividualPayslip', icon: ReceiptText },
    // 2961a7ae — Statutory Adjustment. Same REVIEW rank as the payslip screen above and written
    // literally after it, so it lands beside the result it corrects. `sort` is stable, so its literal
    // position is what decides it within the rank.
    { href: '/payroll/statutory-adjustment', labelKey: 'payrollStatutoryAdjustment', icon: SlidersHorizontal },
    // 956cec85 — the reporter asked for "a centralized location" for the statutory forms. The forms
    // themselves already existed on Reports; this row is the home they were missing.
    { href: '/payroll/reconciliation', labelKey: 'payrollReconciliation', icon: ArrowLeftRight },
    { href: '/payroll/statutory-forms', labelKey: 'payrollStatutoryForms', icon: Landmark },
    // 20f6c6a8 — Payment Submission. The reporter asked for one place to generate the files a month is
    // filed and paid with, grouped by who receives them. The FILES already existed, scattered: the KWSP
    // and PERKESO uploads behind their review screens, the LHDN e-Data file behind a link on Reports.
    // This row is the home they were missing — the same complaint, and the same answer, as 956cec85's
    // Statutory Forms row. Ranked 9 in phases.ts, so it lands last; it is not spliced by hand here.
    { href: '/payroll/payment-submission', labelKey: 'payrollPaymentSubmission', icon: FileUp },
    { href: '/payroll/setup', labelKey: 'payrollSettings', icon: Settings2, ownedSubpaths: ['/admin/payroll-config','/admin/payroll-cycle','/admin/pay-components','/admin/payroll-policy','/payroll/formula-builder','/payroll/income-tax-recalculation','/payroll/configuration','/payroll/payslip-information'] },
    // Board 6c833a14 — Payroll Exclusion: who a run does NOT pay. Rank 1 like Settings (phases.ts), written after it.
    { href: '/payroll/exclusion', labelKey: 'payrollExclusion', icon: UserMinus },
    // Sorted by the canonical sequence, NOT by the literal order above. Written declaratively so a
    // future row is placed by giving it a rank in phases.ts rather than by guessing where to splice
    // it in here. `sort` is stable, so two rows sharing a rank keep their literal order.
  ].sort((a, b) => payrollNavRank(a.href) - payrollNavRank(b.href)),
};

export const payrollPack: ModulePack = {
  id: 'payroll',
  kind: 'module',
  navNodes: [PAYROLL_ADMIN_NAV],
  // Pack-owned satellite tables (D5/D11 criterion 2 — documentation, not DDL). Audited from
  // db/schema.ts 2026-07-24. The jurisdiction-neutral payroll PROCESSING tables + the generic
  // statutory-registration/report-run tables this pack's boundary files own. NOT here (see the
  // header): `compensation` (employment SPINE), the MY statutory profile/rule tables + the ADR-0020
  // statutory-pack distribution tables (the COUNTRY axis, declared by country-<cc> at 5d). The
  // `payroll_input` rows written by the leave/attendance/claims/comp seams are THIS pack's table
  // (the contract write target), not the producing packs' satellites.
  satelliteTables: [
    {table:'payroll_tax_basis_replacement',note:'immutable exact-source custody when a corrected native payslip is reprocessed'},
    { table: 'payroll_policy', note: 'per-company payroll policy (frequency, pay modes, proration, release timing)' },
    { table: 'company_payroll_config', note: 'per-company payroll configuration (rounding, run defaults)' },
    { table: 'payroll_cycle', note: 'the pay-cycle calendar: periods, cut-offs, pay dates' },
    { table: 'payroll_batch', note: 'a payroll run: draft → processing → processed/unlocked, per company/period' },
    { table: 'payslip', note: 'the per-employee processed result: earnings, deductions, statutory, net pay' },
    { table: 'payroll_status_history', note: 'batch status-transition audit trail' },
    // Board 6c833a14 (migration 8210) — written by core/payroll-exclusion.ts, read by the payroll population.
    { table: 'payroll_exclusion', note: 'effective-dated employees not paid through payroll, per employment and company (soft removal)' },
    { table: 'payroll_employee_result_history', note: 'per-employee reprocess/result history within a batch' },
    { table: 'payroll_reprocess_job', note: 'async reprocess job state (app/api/payroll/reprocess-job)' },
    // a1a80747 (migration 7450) — written by core/payroll-run-outstanding.ts, read by the Payroll Process list.
    { table: 'payroll_run_outstanding', note: 'per processed run: the stored close-pending employees the Payroll Process list counts' },
    { table: 'payroll_permission_grant', note: 'per-user payroll operation grants (payroll-permissions-admin)' },
    { table: 'payroll_step_up_challenge', note: 'step-up re-auth challenges guarding sensitive payroll ops' },
    { table: 'payroll_input', note: 'draft-batch input rows: OT/bonus/deductions/claim/allowance/zakat — the PayrollInputContributor write target' },
    { table: 'pay_component', note: 'the tenant pay-component catalog (earning/deduction, taxability, statutory flags)' },
    { table: 'pay_formula', note: 'stable reusable formula identities' },
    { table: 'pay_formula_revision', note: 'immutable typed source/program revisions and dependency snapshots' },
    { table: 'pay_formula_test', note: 'private immutable source-authorized simulation receipts' },
    { table: 'pay_formula_event', note: 'append-only formula lifecycle and usage decisions' },
    { table: 'pay_formula_evaluation', note: 'private historical payroll calculation evidence' },
    { table: 'pay_formula_accumulation', note: 'immutable configured source-group versions' },
    // 4157a498 (migration 0427). Declared rather than left undeclared because a satellite table with no
    // owner is exactly what D5 exists to prevent: it is read only by core/payroll-history-import.ts.
    { table: 'payroll_import_code', note: 'the DOE-code catalog the payroll-history importer validates against, and where each code lands on the folded month' },
    { table: 'payroll_history_import_attempt', note: 'immutable source file, scoped validation plan and upload identity' },
    { table: 'payroll_history_import_record', note: 'canonical imported company/employment/period/cycle identity' },
    { table: 'payroll_history_import_snapshot', note: 'immutable provenance bound to the canonical payslip money' },
    { table: 'payroll_history_import_revision', note: 'append-only effective-version selection and compensating recovery' },
    { table: 'payroll_history_import_event', note: 'immutable confirmation, failure and recovery audit' },
    { table: 'employment_pay_component', note: 'per-employment recurring pay-component assignments (fixed txns)' },
    { table: 'payroll_batch_component', note: 'per-batch per-employee resolved component amounts' },
    { table: 'payroll_attendance_allowance_source', note: 'attendance allowance contribution identities' },
    { table: 'payroll_individual_txn', note: 'one-off individual payroll transactions applied to a batch' },
    // 2ef69d1e — the arrears deliberation. Both tables RECORD; neither decides anything the payroll
    // engine reads. The money leaves through payroll_individual_txn above, like any other one-off.
    { table: 'back_pay_run', note: 'a back pay (arrears) deliberation: draft → verified → posted/cancelled, per company/target period' },
    { table: 'back_pay_line', note: 'per-employee/per-month/per-pay-item arrears evidence, keyed by the compensation row that caused it' },
    { table: 'company_statutory_authority', note: 'per-company statutory-body registration/payment references (jurisdiction-neutral shape; statutory-authority.ts)' },
    { table: 'statutory_report', note: 'generated statutory report-run record (jurisdiction is a column; report generation is payroll output)' },
    { table: 'employee_loan', note: 'staff loans deducted through payroll (principal, schedule, status)' },
    { table: 'loan_repayment', note: 'per-instalment loan repayment rows (loans-compute schedule)' },
  ],
  serviceFacade: 'packs/payroll/service',
};

// Static module-load registration (ADR-0080 D8 wiring convention). Idempotent under dev HMR.
registerPack(payrollPack);
