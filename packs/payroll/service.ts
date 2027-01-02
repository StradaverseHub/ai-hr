/**
 * Payroll service facade (ADR-0080 D11 criterion 3, rung 7 — the money path, the final retrofit).
 *
 * The ONE module outside-the-pack callers import for payroll services. It re-exports the pack's
 * twenty implementation files in place — physical file moves are explicitly optional per D11; the
 * boundary is import discipline, enforced by test/payroll-pack-drift.test.ts: any file outside the
 * pack surface importing `core/payroll` / `core/payroll-*` / `core/pay-*` / `core/cp38` /
 * `core/ea-override` / `core/tax-relief` / `core/loans` / `core/loans-compute` /
 * `core/statutory-authority` directly (instead of this facade) fails the ratchet unless it is
 * audited kernel-contract debt (the "payroll" allowlist in test/pack-drift-allowlist.json — see
 * packs/payroll/index.ts for who and why).
 *
 * The pack's boundary modules import EACH OTHER freely and are always-allowed by the guard; this
 * facade is the sanctioned path for everyone ELSE. Cross-module WRITES into payroll ride kernel
 * contracts, not this facade: claims' taxable-payout prefill already rides the
 * `PayrollInputContributor` contract (packs/contracts.ts + packs/claims/payroll.ts, rung 3), which
 * the batch action consumes by id. The leave→payroll effects (unpaid-leave reduction, encashment
 * advisory) remain in the payroll kernel. Leave decisions notify the payroll-owned follow-up service
 * atomically; they create no contributor input and never rewrite closed pay.
 *
 * NOT re-exported here (audited spine / country, not payroll-module):
 *   - `core/comp.ts` — compensation is jurisdiction-neutral, effective-dated EMPLOYMENT-SPINE (set
 *     on hire/promote/movement; the `compensation` table is read by 10+ modules; it even houses
 *     `nextEmployeeCode`). Payroll READS comp, it does not own it — the rung-4 analogue of the
 *     employment-review / holidays spine calls. Stays kernel; `compensation` is a spine table.
 *   - the country statutory surface (`localization/my/**`, the MY statutory profile/rule tables and
 *     ADR-0020 statutory-pack distribution) — the COUNTRY axis, resolved through the registry.
 *
 * Server-only in practice (drags in db/client) — never import from client components; the pack's
 * client-safe declaration is `packs/payroll/index.ts`, and `packs/payroll/client.ts` exposes the
 * pure pay-rule display formatter. Client widgets that need another payroll type
 * (e.g. `Tp1Row`, `LoanRow`) import the type directly and stay on the ratchet allowlist as debt
 * until a client-safe pack entry is cut, exactly like the country pack's `localization/my/client.ts`
 * split (rung 5b).
 */
export * from '../../core/payroll';
export * from '../../core/payroll-tax-basis-notices';
export * from '../../core/payroll-closed-runs';
export * from '../../core/payroll-leave';
export * from '../../core/payroll-cycle';
export {lockPayrollPeriodsTx} from '../../core/payroll-period-lock';
export {assertReviewedPayrollScopeCompanyTx} from '../../core/payroll-run-selection';
export * from '../../core/payroll-config';
export * from '../../core/payroll-policy';
export * from '../../core/payroll-policy-config';
export * from '../../core/payroll-individual-txn';
export * from '../../core/payroll-run-group';
export * from '../../core/payroll-view';
export * from '../../core/payroll-run-outstanding';
export * from '../../core/payroll-self-metadata';
export * from '../../core/payroll-readiness';
export * from '../../core/payroll-history-import';
export * from '../../core/payroll-history-revisions';
export {requestPayrollHistoryConfirm,requestPayrollHistoryRevert,payrollHistoryJobStatus} from '../../core/payroll-history-job';
export * from '../../core/payroll-permissions-admin';
export * from '../../core/pay-components';
export * from '../../core/pay-rule';
export * from '../../core/overtime-pattern-pay-item';
export * from '../../core/pay-rule-ai';
export * from '../../core/cp38';
export * from '../../core/ea-override';
export * from '../../core/tax-relief';
// df35d60d — LHDN TP3, the PREVIOUS-employment record. Beside tax-relief on purpose: its Section D is
// the SAME relief schedule `tax-relief` exposes for that year's TP1, read for a different employer.
export * from '../../core/tp3';
export * from '../../core/loans';
export * from '../../core/loans-compute';
export * from '../../core/statutory-authority';
// 2ef69d1e — Back Pay (Arrears): detection, the read-only difference engine, verify/approve/post/cancel.
export * from '../../core/back-pay';

export * from '../../core/payroll-attendance-allowance';

export * from '../../core/payroll-overtime-pattern';

// Board 6c833a14 — Payroll Exclusion: employees kept in Personnel but not paid through payroll for an effective period.
export * from '../../core/payroll-exclusion';
// Board 34beedcd — Payroll Exclusion's Add Employee window: candidates, filter choices, Review and Exclude for many.
export * from '../../core/payroll-exclusion-bulk';

// Own-profile read surfaces; no administrative mutations are re-exported here.
export {listEmploymentPayComponents} from '../../core/pay-components';
export {listCp38} from '../../core/cp38';

// Shared personal/admin document vocabulary; these owners derive only saved snapshots.
export { selectPayslipInformation, payslipInformationData } from '../../core/payslip-information';
export { payslipSegmentOf } from '../../core/payslip-segment';
export * from '../../core/individual-txn-import';
export * from '../../core/individual-import-job';

export {lockNativePayrollPeriodsTx} from '../../core/payroll-period-lock';
export {rewardPayrollProvenance} from './reward-provenance';
// AI Centre issue 13b — headcount, average and median basic pay per company/department, small groups suppressed.
export * from './pay-averages';

export * from '../../core/pay-formula';

export * from '../../core/pay-formula-runtime';
export * from '../../core/payroll-formula-inputs';
export * from '../../core/payroll-tax-basis';
export {requestTaxBasisGroupPreview,requestTaxBasisGroupConfirmation,readTaxBasisGroupProgress,listQueuedTaxBasisRuns,listTaxBasisJobs,readTaxBasisJobRefresh} from '../../core/payroll-tax-basis-group';

export * from '../../core/payroll-employment-eligibility';
export {draftPayFormula} from '../../core/pay-formula-ai';
export {startPayFormulaDraftJob,readPayFormulaDraftJob,discardPayFormulaDraftJob} from '../../core/pay-formula-ai-job';

export {tryLockPayrollHistoryReadTx} from '../../core/payroll-history-lock';

export {payFormulaPermittedDraftFieldsTx} from '../../core/pay-formula-personnel';

export {previewIndividualTxnInput,priceIndividualTxnInputTx} from './individual-calculation';
// Board e51a0471 — the one owner of which Pay Items may take the overtime above a Schedule Group's monthly maximum.
export {overtimeExcessPayItemsTx,type OvertimeExcessPayItem} from './overtime-excess-pay-items';
// Board 9f9e4adb — the one owner of which Pay Items may take the Late In / Early Out and the Absent deduction.
export {attendanceDeductionItemsTx,type AttendanceDeductionItem} from './attendance-deduction-items';
export {attendanceDeductionLines} from './attendance-deduction-evidence';
// Board 77cc26d7 — the cut-off period of each type and the dates a company pays an employee for, as the payroll run takes them.
export {employmentCutOffPeriodsTx,companyCutOffPeriodsTx,companyPaidDaysTx,payrollPairKey,type PayrollPair,type PaidPeriod,type PaidDaysEmployee,type CompanyPaidDays} from './paid-days';
export { payComponentCompanyChoices, PayComponentCompanyError } from '../../core/pay-component-company';

export {payrollHistoryMaintenanceRecords,payrollHistoryMaintenanceRecord} from '../../core/payroll-history-maintenance-read';
export {previewPayrollHistoryMaintenance} from '../../core/payroll-history-maintenance';
export type {PayrollHistoryUploadMaintenance,PayrollHistoryMaintenanceRecord,PayrollHistoryMaintenanceDetail,PayrollHistoryMaintenancePage,PayrollHistoryMaintenanceQuery,PayrollHistoryMaintenanceRequest,PayrollHistoryMaintenancePreview,PayrollHistoryRevertScope} from '../../lib/payroll-history-maintenance';

/** Correction-aware read contract for country report producers; callers retain their tenant transaction. */
export {readEffectiveTaxBasesTx,type TaxBasisCorrectionRef} from '../../core/payroll-tax-basis-read';

export {readDraftTaxReadiness,requestDraftTaxReadiness} from '../../core/payroll-draft-tax-readiness';

// 6e7d2d2f (migration 10180) — Payroll › Transaction Submission, stage 1: submitter grants, submissions, review and the
// transfer into Individual Transaction (bulk-job kind payroll_txn_submission_transfer).
export * from '../../core/payroll-txn-submission';
// 10480 — Payroll > Settings > Transaction Submission Settings: the configurations that give access.
export * from '../../core/payroll-txn-submission-config';
// 6e7d2d2f (10210): a file of more than 2,000 rows is added by the background import job, kept beside the transfer; (10490)
// the check before a transfer too.
export {payrollTxnSubmissionCheckJobHandler,payrollTxnSubmissionImportJobHandler,payrollTxnSubmissionTransferJobHandler,transferErrorCode} from '../../core/payroll-txn-submission-transfer';
