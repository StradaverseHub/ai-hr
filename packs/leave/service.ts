/**
 * Leave service facade (ADR-0080 D11 criterion 3, rung 6 — the second-largest module).
 *
 * The ONE module outside-the-pack callers import for leave services. It re-exports the pack's
 * implementation files in place — physical file moves are explicitly optional per D11; the boundary
 * is import discipline, enforced by test/leave-pack-drift.test.ts: any file outside the pack surface
 * importing `core/leave` / `core/leave-*` / `core/toil` / `core/benefit-scheme` directly (instead of
 * this facade) fails the ratchet unless it is audited kernel-contract debt (the "leave" allowlist in
 * test/pack-drift-allowlist.json — see packs/leave/index.ts for who and why).
 *
 * The pack's boundary modules (the leave engine, its approval/entitlement/encashment/TOIL/import
 * satellites, and the benefit-scheme entitlement-config layer) import EACH OTHER freely and are
 * always-allowed by the guard; this facade is the sanctioned path for everyone ELSE.
 *
 * NOT re-exported here (audited spine, not leave-pack): `core/holidays.ts`. The editable holiday
 * system is shared spine — consumed by attendance (working-day math), leave (span counting) AND
 * payroll (rest-day/OT classification, s.60D completeness) — so it is kernel, not a leave service
 * (ADR-0080 open decision 3; the country pack contributes only SEED calendars via
 * `seedReferenceData`, landed rung 5c). Same disposition the attendance pack already gave it.
 *
 * Server-only in practice (drags in db/client) — never import from client components; the pack's
 * client-safe declaration is `packs/leave/index.ts`. Client widgets that need the pure entitlement
 * math import the client-safe helpers directly (e.g. `core/leave-compute`'s `previewEntitlement`) —
 * they stay on the ratchet allowlist as debt until a client-safe pack entry is cut, exactly like the
 * country pack's `localization/my/client.ts` split (rung 5b).
 */
export * from '../../core/leave';
export * from '../../core/leave-split-review';
export * from '../../core/leave-approval-policy';
// r90 (241817ef) — the approval-rule conversion, exposed here so its operator script consumes it through
// the facade like any other caller. The alternative was a fifth scripts/ entry in the audited debt
// allowlist, which is documented to only ever SHRINK; growing it to silence a guard would be the wrong
// direction. The four scripts already in there are pre-existing debt, not a precedent to extend.
export * from '../../core/leave-approval-consolidation';
export * from '../../core/leave-approval-template';
export * from '../../core/leave-compute';
export * from '../../core/leave-dependency-lock';
export * from '../../core/leave-encashment';
export * from '../../core/leave-escalation';
export * from '../../core/leave-formula';
export * from '../../core/leave-import';
// 3f15ffdb (r362) — LEAVE HISTORY DATA IMPORT, the RECORD half of a migration (the line above is the
// BALANCE half). Re-exported here, and registered in BOTH BOUNDARIES and ALWAYS_ALLOWED in
// test/leave-pack-drift.test.ts, for the reason the 241817ef note above gives: a new leave-pack module
// that is not a BOUNDARY is simply unguarded, and silencing the guard with a pack-drift-allowlist entry
// would grow a list documented to only ever shrink. No allowlist entry is added — its only outside
// consumer is app/admin/leave-config/, which is already always-allowed.
export * from '../../core/leave-history-import';
// db55d08a (r369) — LEAVE B/F DATA IMPORT, the OPENING-FIGURE third of a migration (the two lines above
// are the BALANCE and RECORD halves). Re-exported here, and registered in BOTH BOUNDARIES and
// ALWAYS_ALLOWED in test/leave-pack-drift.test.ts, for the reason the 241817ef note above gives: a new
// leave-pack module that is not a BOUNDARY is simply unguarded, and silencing the guard with a
// pack-drift-allowlist entry would grow a list documented to only ever shrink. No allowlist entry is
// added — its only outside consumer is app/admin/leave-config/, which is already always-allowed.
export * from '../../core/leave-bf-import';
// 56910869 — the Override Leave Application rule vocabulary. Re-exported here (and registered in BOTH
// BOUNDARIES and ALWAYS_ALLOWED in test/leave-pack-drift.test.ts) for the reason the 241817ef note above
// gives: a new leave-pack module that is not a BOUNDARY is simply unguarded, and silencing the guard with
// an allowlist entry would grow a list documented to only ever shrink.
export * from '../../core/leave-override';
// 491c499f — the bulk Leave Adjustments writer (batch apply + reversal + the set resolver). Consumed
// through this facade like every other leave service, never by reaching into core/ directly.
export * from '../../core/leave-adjustment';
// 864b2f2d — what was adjusted, and what would be: the reads behind the Leave Adjustments list, its details drawer and the
// Add Adjustment page. Classified in packs/leave/tools.ts.
export {
  listAdjustmentAudience,
  listLeaveAdjustmentsPage,
  readAdjustmentStart,
  readLeaveAdjustmentDetails,
  reviewAdjustmentBalances,
  type AdjustmentAudience,
  type AdjustmentEmployee,
  type AdjustmentEmployeePage,
  type AdjustmentReviewCursor,
  type AdjustmentReviewLine,
  type AdjustmentReviewPage,
  type LeaveAdjustmentDetails,
  type LeaveAdjustmentDetailsPage,
  type LeaveAdjustmentLine,
  type LeaveAdjustmentListPage,
  type LeaveAdjustmentRow,
} from '../../core/leave-adjustment-reads';
// 7ee0135e revision 3 — the leave benefit date behind Profile > Leave: the comparison, the two saves and View history. In BOTH
// drift lists, no allowlist entry; each function is classified in packs/leave/tools.ts (LEAVE_TOOL_INTERNAL).
export {
  LeaveBenefitDateError,
  clearLeaveBenefitDate,
  leaveBenefitDateHistoryFor,
  leaveBenefitDateInUse,
  previewLeaveBenefitDate,
  setLeaveBenefitDate,
} from '../../core/leave-benefit-date';
export * from '../../core/toil';
// 939767d3 — HR's Replacement Credit screen: whose credits it may show, its employee search, and its Audit History. In BOTH drift
// lists, no allowlist entry.
export { ReplacementCreditAccessError, creditEmployee, searchCreditEmployees } from '../../core/replacement-credit-scope';
export { listLeaveCreditMovements } from '../../core/leave-credit-movements';
// 296fc027 — the replacement-leave request eligibility resolver (the as-of `assignment` join that
// core/leave-org-criteria.ts documents as DEFERRED). In BOTH BOUNDARIES and ALWAYS_ALLOWED in
// test/leave-pack-drift.test.ts for the reason the 241817ef note above gives: a new leave-pack module that
// is not a BOUNDARY is simply unguarded, and silencing the guard with a pack-drift-allowlist entry would
// grow a list documented to only ever shrink.
export * from '../../core/replacement-eligibility';
// b3a88b4c — "Follow RL Credit": the resolver, the audience read and the refusals. In BOTH drift lists, no allowlist entry.
// Each function is classified in packs/leave/tools.ts (LEAVE_TOOL_INTERNAL).
export * from '../../core/replacement-leave-link';
// 296fc027 Step 2 — the employee request path (submit / decide / grant-on-approval). Same reasoning as
// the line above: a BOUNDARY so it is guarded, re-exported here so outside callers reach it through the
// facade rather than adding an entry to the audited debt allowlist.
export * from '../../core/replacement-request';
// cc6006e7 — Replacement Credit Configuration beside its ordinary save: Start and Stop, who may ask (the shared selection
// panel), the counts, the change history, and one credit's details. Same registration discipline (BOUNDARIES +
// ALWAYS_ALLOWED in test/leave-pack-drift.test.ts, no allowlist entry). Named, not `export *`; each function is classified
// in packs/leave/tools.ts (LEAVE_TOOL_INTERNAL).
export {
  HISTORY_PAGE,
  PENDING_COUNT_CAP,
  ReplacementCreditSaveError,
  listReplacementCreditHistory,
  followReplacementCreditPreview,
  listReplacementRequestEmployees,
  replacementCreditCompanies,
  replacementLeaveSetup,
  replacementRequestOverview,
  saveReplacementCreditSettings,
  saveReplacementCreditSettingsForCompanies,
  saveReplacementRequestSelection,
  searchReplacementRequestSelection,
  setReplacementCreditInUse,
  type FollowReplacementCreditPreview,
  type HistoryChoice,
  type ReplacementCreditCompany,
  type ReplacementCreditHistoryEntry,
  type ReplacementLeaveSetup,
  type ReplacementRequestOverview,
  type RequestSelectionView,
  type SavedRequestSelection,
} from '../../core/replacement-credit-settings';
export {
  declaredCreditDayTx,
  grantDeclaredLeaveCredits,
  grantDeclaredLeaveCreditsTx,
  leaveCreditDates,
  replacementCreditDaysFrom,
  type DeclaredLeaveCreditsInput,
  type DeclaredLeaveCreditsResult,
} from '../../core/leave-credit-declared';
export { replacementCreditDetails, type ReplacementCreditDetails, type ReplacementCreditExpiry, type ReplacementCreditRule } from '../../core/replacement-credit-details';
// r343 cbfa8b0b — the SINGLE-TABLE Leave Credit request: the four-option Day Type, the roster adjudication
// that refuses a row whose chosen type is not what the roster holds, and the submit that composes
// `submitReplacementLeaveRequest` rather than replacing it. Same registration discipline as the line above
// (BOUNDARIES + ALWAYS_ALLOWED in test/leave-pack-drift.test.ts, no allowlist entry).
export * from '../../core/leave-credit-request';
// r389 bc3e203d — the employee's own Leave Credit History read (requests, lines, credits and the toil events
// that used or settled them). Same registration discipline as the line above (BOUNDARIES + ALWAYS_ALLOWED in
// test/leave-pack-drift.test.ts, no allowlist entry): its outside callers are app/leave/credit/, which reach
// it through this facade.
export * from '../../core/leave-credit-history';
export * from '../../core/benefit-scheme';
// 6e9a126e RELEASE ONE — the entitlement redesign's new layer (named templates + eligibility rules) and
// the read-only record of what the eventual reset clears. Registered in BOTH BOUNDARIES and ALWAYS_ALLOWED
// in test/leave-pack-drift.test.ts for the reason the notes above give: a new leave-pack module that is not
// a BOUNDARY is simply unguarded, and silencing the guard with an allowlist entry would grow a list
// documented to only ever shrink.
export * from '../../core/entitlement-template';
export * from '../../core/entitlement-archive';
// 864b2f2d / ae9af453 — picking employees one by one, a page at a time: the search and the reading of a pasted list. Named,
// not `export *`: the module's SQL builders stay inside the pack. All are classified in packs/leave/tools.ts.
export {
  readEmployeePicks,
  resolvePastedEmployees,
  searchEmployeePicks,
  searchEmployeesByCriteriaTx,
  type EmployeePick,
  type EmployeePickPage,
  type PastedEmployees,
} from '../../core/employee-selection';
// 16282297 — entitlement tables own their selection: the selection write, the overlap check and the selection panel's
// reads. Same registration discipline (BOUNDARIES + ALWAYS_ALLOWED in test/leave-pack-drift.test.ts, no allowlist entry).
// Named, not `export *`: the module's transaction variants and SQL builders stay inside the pack, and each function
// listed here is classified in packs/leave/tools.ts (LEAVE_TOOL_INTERNAL).
export {
  EntitlementSelectionError,
  OverlappingEntitlementSelectionError,
  OVERLAP_LIST_LIMIT,
  SELECTION_IDS_PER_OP_MAX,
  SELECTION_MATCH_CAP,
  SELECTION_OPS_MAX,
  SELECTION_PAGE,
  checkEntitlementTableOverlap,
  cleanSelectionCriteria,
  listEntitlementSelectionSources,
  listEntitlementTableEmployees,
  saveEntitlementTableSelection,
  searchEntitlementSelection,
  type EntitlementSelectionCheck,
  type EntitlementSelectionPage,
  type GroupChanges,
  type OverlapConflict,
  type OverlapTable,
  type PutBack,
  type SavedSelection,
  type SelectionCandidate,
  type SelectionCheckRow,
  type SelectionCheckTable,
  type SelectionCursor,
  type SelectionFilter,
  type SelectionInput,
  type SelectionMode,
  type SelectionOp,
  type SelectionSearchResult,
  type SelectionSource,
  type SelectionTableRef,
  type SelectionView,
  type TableEmployee,
  type TableOverlapReport,
  type TableSelectionSummary,
} from '../../core/entitlement-selection';
// ef42c78b — the Entitlement Table step's coverage: the counts, one page of employees, one employee. Reads only; the types are
// lib/entitlement-coverage.ts.
export { entitlementCoverageDetail, entitlementCoveragePage, entitlementCoverageSummary } from '../../core/entitlement-coverage';
// 1472380d — the employees in more than one entitlement table of a leave type, and the one confirmed write that settles it. The
// types are lib/entitlement-overlap.ts.
export {
  EntitlementOverlapError,
  entitlementOverlapsAhead,
  entitlementOverlapsToday,
  resolveEntitlementOverlap,
  searchEntitlementOverlap,
  takenOutOfSelections,
} from '../../core/entitlement-overlap';
export type { TakenOutRow } from '../../core/entitlement-rule-people';
// 1472380d — a table created with its employees and the overlaps HR settled, in one transaction. The types are
// lib/entitlement-table-draft.ts.
export { NewEntitlementTableError, checkNewEntitlementTable, createEntitlementTableWithSelection, type CreatedEntitlementTable } from '../../core/entitlement-table-create';
export type { TableCarry } from '../../core/leave-table-carry';
// c8052ae3 — the read-only record of the leave_ledger rows the Medical / Hospitalization reset removes.
// Same registration discipline as the two lines above (BOUNDARIES + ALWAYS_ALLOWED in
// test/leave-pack-drift.test.ts, no allowlist entry): the only outside reader is app/admin/leave/, which
// is already always-allowed, and the correction SCRIPT deliberately imports none of this — it talks to
// db/schema and the SQL capture function directly, so an operator one-off never becomes a pack consumer.
export * from '../../core/leave-ledger-archive';
// 93249794 — the Generate Entitlement service. Outside callers reach it HERE, never through core/,
// which is what keeps it inside the pack boundary declared in test/leave-pack-drift.test.ts.
export * from '../../core/leave-generation';
// fed8129b, 470dbc9d: its employees a page at a time: who a run would be for, everybody of a past one, and whom it failed for.
export {
  leaveGenerationRunEmployees,
  leaveGenerationSelectionPage,
  type LeaveGenerationPeoplePage,
  type LeaveGenerationSelectionPage,
} from '../../core/leave-generation-list';
export {
  leaveGenerationRunAgain,
  leaveGenerationRunFailed,
  type LeaveGenerationAgain,
  type LeaveGenerationFailedPage,
} from '../../core/leave-generation-failed';
// dea9ee30 — what the Automatic Entitlement Scheduler leaves to the monthly run (scripts/accrue-earned.ts). Named: the settings
// themselves are saved and read by the leave type's own page.
export { monthlyRunScope } from '../../core/leave-type-schedule';

// Shared canonical reads, with explicit transaction handles for one read-only report snapshot.
export { leaveBalancesTx, leaveEntitlementBreakdownTx } from '../../core/read';
export type { LeaveBalanceReadOptions, LeaveEntitlementBreakdown } from '../../core/read';
export {myLeaveDashboard,myCurrentLeaveCards,myCurrentLeaveSnapshotCards} from '../../core/my-leave';
export { benefitSchemeViewTx, ownBenefitSchemeViewTx } from '../../core/entitlement-scheme-view';
// 23e87eef: authorized All/single inquiry read contract, registered with the pack drift guard.
export * from '../../core/leave-inquiry';
// 73772a36 — Leave Management workspace reads, under the inquiry snapshot above. In BOTH drift lists.
export * from '../../core/leave-management';
// f03e1456 — Leave Settings > Leave Reasons: the flat reason list and the application's reason decision. In BOTH drift lists.
export * from '../../core/leave-reason';
// 60c7dca0 — Request on Behalf / Approve on Behalf: the permission, picker, queue and acting-label leaf. In BOTH drift
// lists; the decision itself (decideLeaveOnBehalf) is core/leave's, exported above.
export * from '../../core/leave-on-behalf';
// 8c6b510b — what Approve on Behalf shows for the chosen approver, read once through the approvals page's own readers. In BOTH
// drift lists.
export * from '../../core/leave-on-behalf-approvals';
// 40efe4ea — HR > Application History: every leave application in HR's companies and who it waits for, read only. In BOTH
// drift lists.
export * from '../../core/leave-application-status';
// 46df174c — what HR decides on that screen, one application or up to 200 together, through decideLeave and its siblings. Human
// actions only. In BOTH drift lists.
export * from '../../core/leave-application-decisions';
// ff39792c — Leave > Leave Calendar: approved leave by day, inside the one relation that says who sees whom, read only. In BOTH
// drift lists.
export * from '../../core/leave-calendar';
// 10420 — a request that waits for an approver outside the reporting line: its reads and the neutral refusal. In BOTH drift
// lists. The decision turn and the SQL pieces stay inside the pack (core/leave.ts) and the account task statement.
export { LeaveOutsideApproverReviewError, listOutsideLeaveWaiting, outsideLeaveCancellation, outsideLeaveCancellationTx, outsideLeaveFromJson,
  outsideLeaveRequest, outsideLeaveRequestTx, outsideLeaveWaitingJsonSql, type OutsideLeaveCancellation, type OutsideLeaveRequest,
  type OutsideLeaveTask, type OutsideLeaveWaiting } from '../../core/leave-outside-approver';
// c507f512 Stage 2 — Edit & Resubmit: the employee's own rejected or cancelled application sent again as a new one. In
// BOTH drift lists.
export * from '../../core/leave-resubmission';
// a57a182b — approved Sick Leave takes its dates out of approved Annual Leave: what an application says about it afterwards. The
// previews, the refusals and the replacement itself are core/leave's, exported above. In BOTH drift lists.
export { AnnualLeaveDateTakenError, AnnualLeaveFullDayRequiredError, AnnualLeaveReplacementBlockedError, annualReplacementRefusal, storedLeaveNotesTx } from '../../core/leave-annual-replacement';
export { LeaveApprovalNeedsApprovalsPageError } from '../../lib/leave-annual-replacement';
