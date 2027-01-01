import { assertDirectSuperiorCandidateTx, writeDirectSuperiorTx, DirectSuperiorAlreadySavedError, DirectSuperiorUnchangedError } from './org';
import { alignedInformationDateSql, withAlignedInformationDate } from './information-correction-date';
import {readHistoricalPayTx,readMovementHistoryPayTx,storeHistoricalPayTx} from './movement-history-pay';
import {historicalEndDate,historicalGivenOf,historicalImportOf,type HistoricalGiven,type HistoricalImportMark,type HistoricalPay,type HistoricalPayColumn} from '../lib/movement-historical-record';
import type {MovementWideColumn} from '../lib/movement-import-wide';
import {movementGradeEvidence} from '../lib/movement-grade-evidence';
import {recordBenefitPeriodSnapshotTx,replaceBenefitPeriodSnapshotsTx} from './benefit-period-snapshot';
import {keepLeaveBenefitDateAcrossTx} from './leave-benefit-date-keep';
import {movementPayrollWindows} from '../lib/movement-payroll-windows';
import {resolveOrganisationProjectionAssignmentTx} from './organisation-projection-lineage';
import {withMovementPayrollWindowsTx,withContractPostingPayrollDeferralTx,markWorkforcePayrollInputsChangedTx} from './workforce-payroll-invalidation';
import {historyInformationField, isMovementHistoryDateField} from '../lib/movement-form-contract';
import type {HistoryDateFacts} from './movement-history';
import {originalHireDecisionPreimage,movementInformationEvidence,type MovementInformationField,type MovementInformationFact} from '../lib/movement-information-evidence';
import {conflictingMovementFields} from '../lib/movement-sequence-conflict';
import {directSuperiorPeriodOf,type DirectSuperiorLine,type DirectSuperiorPeriod} from '../lib/direct-superior-period';
import {employmentPaymentMethodOnTx} from './employment-payment-method';
import {PAYMENT_METHODS,type PaymentMethod} from '../lib/payment-methods';
import {assertMovementDeleteTx} from './movement-delete-access';
import { lockPayrollInputsTx } from './payroll-inputs-lock';
import { preserveMovementPayrollTx, withProtectedMovementHistoryTx,withContractPostingProtectedHistoryTx,withContractPostingProtectedStepTx } from './movement-payroll-protection';
import {assertContractPostingHistoryWriteTx,hasContractPostingHistorySourceTx,withContractPostingRecordedStepTx,registerContractPostingReplayPlanTx,withContractPostingTargetTx,prepareContractPostingTargetTx,bindContractPostingHistoryIntentTx} from './contract-posting-history-source';
import { normalizedMovementEmploymentPeriods, MOVEMENT_EMPLOYMENT_PERIODS, MOVEMENT_EMPLOYMENT_PERIOD_FIELDS, movementPeriodValue, type MovementEmploymentPeriodField } from '../lib/movement-employment-periods';
import {organisationManagedTx,organisationBusinessUnit} from './organisation-write-policy';
import {deriveCompanyOrganisationTx,recordEmploymentOrganisationTagsTx,employmentOrganisationTagsTx} from './company-organisation';
import {personnelInformationCorrections,type InformationHistoryCorrection} from '../lib/personnel-history';
import {withProbationPersonnelIntentTx,withProbationDateShiftIntentTx,probationMovementAuthorityTx} from './probation-effect-authority';
import {withContractPostingIntentTx,contractPostingMovementAuthorityTx,type ContractPostingIntent} from './contract-posting-authority';
import {isContractPostingMovementKind} from './movement-kinds';
import { withExitDateAuthorityTx } from './exit-date-authority';
import { isDatabaseError } from '../lib/db-error';
import { hasClosedPayrollCorrectionAuthorityTx, withClosedPayrollCorrectionAuthorityTx, MovementClosedPayrollAcknowledgementError } from './closed-payroll-correction-authority';
export { MovementClosedPayrollAcknowledgementError };
import {assertWorkforceCompanyTx,assertWorkforceEmploymentTx,workforceEmploymentPredicate,WorkforceAccessError} from './workforce-access';
import {lockAccessConfigurationTx,withAccessDisplayRead} from './access-configuration-lock';
import {lockLeaveConfigurationForWriterTx} from './workforce-lock-mode';
import {withPersonnelRead} from './personnel-read-bounds';
import {ownPersonPredicate} from './own-person';
/**
 * Employment History — Movement tab redesign (78853b97).
 *
 * ARCHITECTURE: Employment History is a read-model PROJECTION over the existing domain_event ledger
 * (db/events.ts, ADR-0006/0015) — NOT a new table. There is no dual-write, no backfill and no way for
 * the history and the audit log to disagree: every state-changing service already appends its event in
 * the same transaction, so recording is automatic for changes made from ANY screen, and pre-launch
 * events are visible on day one. This module classifies those events into movement rows at read time
 * (per-employee volumes are tiny; payload shapes are heterogeneous, so TypeScript mapping beats SQL).
 *
 * The write half is `createMovementEvent` — ONE dispatcher entry point for the New Event form that
 * delegates to the EXISTING writers (setEmploymentAssignment/Grade/Info, setCompensation,
 * terminateEmployment, setEmploymentBlacklist, setReportingLine), so downstream sync
 * (payroll, leave, attendance, directory, analytics) is inherent. It attaches an optional movement
 * classification tag (db/events.ts MovementTag) that records the INTENT (Promotion vs a plain edit);
 * untagged / historical events keep plain, factual fallback labels.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { todayInKualaLumpur } from '../lib/hr-date';
import { movementExitVersion, type ExitVersion } from '../lib/movement-exit-version';
import {isCalendarDate} from '../lib/calendar-date';
import {payrollLeavingDate} from '../lib/payroll-leaving-date';
import {MOVEMENT_FLAT_FIELDS,MOVEMENT_END_DATE_FIELDS,movementEndDateFieldFor,MOVEMENT_PENDING_COMPARISON_FIELDS,MOVEMENT_PENDING_INPUT_FIELDS,isMovementPayField,movementPendingFormValues,type MovementFlatField,type MovementEndDateField,type MovementPendingFormValues} from '../lib/movement-pending-input';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { lockLeaveDependencyConfigurationTx } from './leave-dependency-lock';
import { appendEvent, actorOf, type MovementTag } from '../db/events';
import {
  appUser,
  assignment,
  businessUnit,
  company,
  compensation,
  department,
  domainEvent,
  employment,
  importAttempt,
  jobGrade,
  location,
  movementEventType,
  person,
  position,
  reportingLine,
} from '../db/schema';
import {
  setEmploymentPaymentMethod as maintainEmploymentPaymentMethod,
  reverseEmploymentPaymentMethodTx as maintainReverseEmploymentPaymentMethodTx,
  setEmploymentAssignment as maintainEmploymentAssignment,
  setEmploymentBlacklist,
  reverseEmploymentBlacklistTx,
  setEmploymentGrade,
  setEmploymentInfo as maintainEmploymentInfo,
  withEndDateRestoreTx,
  setReportingLine as maintainReportingLine,
  terminateEmploymentTx,
  reverseTerminationTx,
  transferEmploymentCompanyTx as maintainTransferEmploymentCompanyTx,
  replayContractPostingAssignmentTx,replayContractPostingInfoTx,replayContractPostingReportingLineTx,replayContractPostingCompanyTx,
  replayContractPostingPaymentMethodTx,reverseContractPostingPaymentMethodTx,
  lockEmploymentStatutoryOwnerTx,
  type EmploymentTypeValue,
  type TerminationType,
} from './org';
import { assertTerminationReasonOfferedTx, resolveTerminationReasonTx } from './termination-reason-catalog';
// Board eb01800b — the named refusal and the Movement tab's record-change rows.
import { AssignmentBeforeCurrentStartError } from './org';
import { ASSIGNMENT_RECORD_FIELDS, assignmentRecordSourcesTx, blockingAssignmentSourceTx, correctionRecordTargetTx, nameActorsTx, type AssignmentRecordSource } from './assignment-record-source';
import { INFORMATION_CORRECTION_WITHDRAWN_EVENT, correctionActionsUnavailable, correctionWithdrawalBlock, editedCorrectionSequences, markWithdrawnCorrections, withdrawnCorrections } from '../lib/information-correction-withdrawal';
import { INFORMATION_SCREEN_FIELDS } from '../lib/information-correction';
import {
  COMPARISON_KINDS,
  INTERCHANGEABLE_COMPARISON_KINDS,
  MOVEMENT_KINDS,
  isComparisonKind,
  movementNeedsEntitlementReprojection,
  recordOnlyMovementKind,
  type ComparisonKind,
  type MovementKind,
} from './movement-kinds';
import { lockMovementTypeCatalogueTx, resolveMovementEventTypeTx, resolveMovementEventTypeRows, movementEventTypeChoices } from './movement-type';
// 1d58019a Step 2 (ADR-0166) — the per-type controls the writer enforces (offered reasons, Field Controls)
// and the movement's supporting documents. Both modules are leaves: neither imports this one.
import { assertTerminationReasonOfferedForTypeTx, movementFieldRulesTx } from './movement-type-controls';
import {
  MovementDocumentError,
  carryMovementAttachmentsTx,
  listMovementAttachmentsTx,
  movementAttachmentFieldsTx,
  readMovementAttachmentRowTx,
  saveMovementAttachmentsTx,
  validateMovementDocuments,
  type MovementAttachmentSummary,
  type MovementDocumentUpload,
} from './movement-attachments';
import { withProfileFollowTx } from '../packs/performance/onehr/profile-change-store';
import { movementFieldRuleViolations, type MovementFieldRule, type MovementFieldRuleViolation } from '../lib/movement-field-rules';
// Board 154511c4 — history recorded backwards from the current record. Its event projects a movement row and
// its row replacements join the hire correction's in the chain Roll Back follows.
import { MOVEMENT_HISTORY_EVENT, MOVEMENT_HISTORY_EDITED_EVENT, MOVEMENT_HISTORY_REVERTED_EVENT, MovementHistoryError, isAssignmentReplacementEvent, alignHistoryToGroupJoinDateTx, reverseHistoryMovementTx, latestHistoryMovementRevisionTx, liftCorrectionBoundariesTx as maintainLiftCorrectionBoundariesTx,reapplyCorrectionBoundariesTx as maintainReapplyCorrectionBoundariesTx,replayContractPostingLiftBoundariesTx,replayContractPostingReapplyBoundariesTx, correctionCompanyRecordOnTx, CorrectionCompanyConflictError } from './movement-history';
// c063eea9 — the hire-details correction. It owns its event and the trace the Hired row wears; this module
// loads the event (it projects no row of its own) and follows its row replacements when rolling back.
import {
  HIRE_CORRECTED_EVENT,
  hireCorrectionTraceTx,
  hireCorrectionViewTx,
  liveIncarnationOf,
  originMapOf,
  replacedReportingLineIds,
  type HireCorrectionHistoryRecord,
  type HireCorrectionTrace,
  type HireCorrectionView,
} from './hire-correction';
import {
  firstOpenDayAfterClosedTx,
  closedPeriodsTx,
  movementPayrollPeriodsTx,
  overlapsClosedPeriod,
  processedPeriodsTx,
  setCompensation as maintainCompensation,
  supersedeCompensation as maintainSupersedeCompensation,
  replayContractPostingCompensationTx,reverseContractPostingCompensationTx,
} from './comp';

// Only this canonical engine selects source-bound internal writers. Public Org/Comp entrypoints retain
// their own maintenance checks. Each internal writer independently verifies the native recorded step.
function setEmploymentAssignment(ctx:SessionContext,p:Parameters<typeof maintainEmploymentAssignment>[1],tx?:Tx){
 return tx&&hasContractPostingHistorySourceTx(tx,p.employmentId)?replayContractPostingAssignmentTx(ctx,p,tx):maintainEmploymentAssignment(ctx,p,tx);
}
function setEmploymentInfo(ctx:SessionContext,p:Parameters<typeof maintainEmploymentInfo>[1],tx?:Tx){
 return tx&&hasContractPostingHistorySourceTx(tx,p.employmentId)?replayContractPostingInfoTx(ctx,p,tx):maintainEmploymentInfo(ctx,p,tx);
}
function setReportingLine(ctx:SessionContext,p:Parameters<typeof maintainReportingLine>[1],tx?:Tx){
 return tx&&hasContractPostingHistorySourceTx(tx,p.subordinateEmploymentId)?replayContractPostingReportingLineTx(ctx,p,tx):maintainReportingLine(ctx,p,tx);
}
function setEmploymentPaymentMethod(ctx:SessionContext,p:Parameters<typeof maintainEmploymentPaymentMethod>[1],tx?:Tx){
 return tx&&hasContractPostingHistorySourceTx(tx,p.employmentId)?replayContractPostingPaymentMethodTx(ctx,p,tx):maintainEmploymentPaymentMethod(ctx,p,tx);
}
function reverseEmploymentPaymentMethodTx(tx:Tx,ctx:SessionContext,p:Parameters<typeof maintainReverseEmploymentPaymentMethodTx>[2]){
 return hasContractPostingHistorySourceTx(tx,p.employmentId)?reverseContractPostingPaymentMethodTx(tx,ctx,p):maintainReverseEmploymentPaymentMethodTx(tx,ctx,p);
}
function transferEmploymentCompanyTx(tx:Tx,ctx:SessionContext,p:Parameters<typeof maintainTransferEmploymentCompanyTx>[2]){
 return hasContractPostingHistorySourceTx(tx,p.employmentId)?replayContractPostingCompanyTx(tx,ctx,p):maintainTransferEmploymentCompanyTx(tx,ctx,p);
}
function setCompensation(ctx:SessionContext,p:Parameters<typeof maintainCompensation>[1],tx?:Tx){
 return tx&&hasContractPostingHistorySourceTx(tx,p.employmentId)?replayContractPostingCompensationTx(ctx,p,tx):maintainCompensation(ctx,p,tx);
}
function supersedeCompensation(ctx:SessionContext,p:Parameters<typeof maintainSupersedeCompensation>[1],tx?:Tx){
 return tx&&hasContractPostingHistorySourceTx(tx,p.employmentId)?reverseContractPostingCompensationTx(ctx,p,tx):maintainSupersedeCompensation(ctx,p,tx);
}
function liftCorrectionBoundariesTx(tx:Tx,ctx:SessionContext,employmentId:string,date:string){
 return hasContractPostingHistorySourceTx(tx,employmentId)?replayContractPostingLiftBoundariesTx(tx,ctx,employmentId,date):maintainLiftCorrectionBoundariesTx(tx,ctx,employmentId,date);
}
function reapplyCorrectionBoundariesTx(tx:Tx,ctx:SessionContext,employmentId:string,lifted:Parameters<typeof maintainReapplyCorrectionBoundariesTx>[3]){
 return hasContractPostingHistorySourceTx(tx,employmentId)?replayContractPostingReapplyBoundariesTx(tx,ctx,employmentId,lifted):maintainReapplyCorrectionBoundariesTx(tx,ctx,employmentId,lifted);
}

/* 476f23ed — MOVEMENT_KINDS / COMPARISON_KINDS moved to core/movement-kinds.ts and are RE-EXPORTED here,
 * so every existing importer of core/movement is untouched. The move exists to break one import cycle:
 * core/movement-type.ts (the configurable catalogue) needs the built-in kind list, and this module needs
 * the catalogue to resolve a tenant's own event type — a leaf module both can import is the whole fix. */
export { COMPARISON_KINDS, INTERCHANGEABLE_COMPARISON_KINDS, MOVEMENT_KINDS, isComparisonKind };
/** 1d58019a Step 2 — re-exported so the server actions and the document route need one import. */
export { MovementDocumentError };
export type { MovementAttachmentSummary, MovementDocumentUpload };
export type { ComparisonKind, MovementKind };

/** Frozen resignation dates for the selected history event, independent of today's master. */
export type MovementRecordedResignation={source:{eventId:string;role:'intent'|'effect'};tenderResignationDate:MovementRecordedValue<string|null>;resignationDate:MovementRecordedValue<string|null>;lastWorkingDate:MovementRecordedValue<string|null>};
export function movementRecordedResignationOf(event:{id:string;eventType:string;payload:unknown}):MovementRecordedResignation|null{
  const object=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
  const payload=object(event.payload),tag=object(payload.movement);
  const intent=event.eventType==='employment.movement.scheduled'&&payload.type==='resignation';
  const effect=event.eventType==='employment.info.updated'&&tag.type==='resignation';
  if(!intent&&!effect)return null;
  const values=object(intent?payload.input:payload.after);
  const recorded=(key:string):MovementRecordedValue<string|null>=>Object.hasOwn(values,key)&&(values[key]===null||typeof values[key]==='string'&&isCalendarDate(values[key] as string))?{known:true,value:values[key] as string|null}:{known:false,value:null};
  return {source:{eventId:event.id,role:intent?'intent':'effect'},tenderResignationDate:recorded('tenderResignationDate'),resignationDate:recorded(intent?'resignationEffectiveDate':'resignationDate'),lastWorkingDate:intent?Object.hasOwn(payload,'endDate')&&(payload.endDate===null||typeof payload.endDate==='string'&&isCalendarDate(payload.endDate))?{known:true,value:payload.endDate as string|null}:{known:false,value:null}:recorded('lastWorkingDate')};
}

/** Recorded absence is distinct from a recorded blank/zero. Never hydrate these from live employment. */
export type MovementRecordedValue<T> = { known: true; value: T } | { known: false; value: null };
export type MovementRecordedExit = {
  source: {
    eventId: string;
    occurredAt: string;
  } & (
    | { eventType: 'employment.terminated'; role: 'effect' }
    | { eventType: 'employment.movement.scheduled'; role: 'intent' }
  );
  terminationReasonCode: MovementRecordedValue<string | null>;
  terminationNoticeDays: MovementRecordedValue<number | null>;
};

/** Pure projection of this row's primary event. A scheduled row continues to describe frozen intent
 * after application/reversal; its separate status describes the outcome. Do not substitute a companion
 * event or today's mutable exit columns. Unknown legacy/malformed values remain explicitly unknown.
 */
export function movementRecordedExitOf(event: {
  id: string; eventType: string; payload: unknown; occurredAt: Date;
}, behaviourOf?: (code: string) => string | null | undefined): MovementRecordedExit | null {
  const object = (value: unknown): Record<string, unknown> =>
    value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const payload = object(event.payload);
  let values: Record<string, unknown>;
  let source: MovementRecordedExit['source'];
  if (event.eventType === 'employment.terminated') {
    values = payload;
    source = { eventId: event.id, occurredAt: event.occurredAt.toISOString(), eventType: 'employment.terminated', role: 'effect' };
  } else if (
    event.eventType === 'employment.movement.scheduled' &&
    typeof payload.type === 'string' &&
    // 1d58019a Step 2 — a tenant's own Termination type schedules under ITS code; the catalogue decides.
    (payload.type === 'termination' || behaviourOf?.(payload.type) === 'termination')
  ) {
    values = object(payload.input);
    source = { eventId: event.id, occurredAt: event.occurredAt.toISOString(), eventType: 'employment.movement.scheduled', role: 'intent' };
  } else return null;
  const reason = values.terminationReasonCode;
  const notice = values.terminationNoticeDays;
  return {
    source,
    terminationReasonCode: Object.hasOwn(values, 'terminationReasonCode') &&
      (reason === null || typeof reason === 'string' && reason.trim() !== '')
      ? { known: true, value: reason as string | null } : { known: false, value: null },
    // A historical integer is a recorded fact, not a fresh notice-policy judgement. Never coerce text.
    terminationNoticeDays: Object.hasOwn(values, 'terminationNoticeDays') &&
      (notice === null || typeof notice === 'number' && Number.isSafeInteger(notice))
      ? { known: true, value: notice as number | null } : { known: false, value: null },
  };
}

/** One row of the Employment History list. `id` is the domain_event id, or the pseudo-id 'hired' when
 *  the Hired row is synthesized from employment.hiredOn (seed/legacy employments with no hired event —
 *  computed each render from the CURRENT hiredOn, so a hire-date correction can never leave a stale row). */
type SuperiorFact = { kind: 'named'; name: string } | { kind: 'none' | 'unrecorded' | 'unavailable' };
type SuperiorChange = { before: SuperiorFact; after: SuperiorFact };

export type MovementHistoryRow = {
  id: string;
  recordedAt?: string | null;
  sortSequence?: number;
  informationCorrections?: InformationHistoryCorrection[];
  /** A shipped kind, plus the display-only kinds 'hired' / 'blacklistCleared' / 'gradeChange', plus any
   *  unknown future kind recorded via employment.movement.recorded (the UI humanizes those). */
  kind: string;
  effectiveDate: string;
  /**
   * 941c9dac — the date the movement was KEYED, as opposed to the date it takes effect. Captured
   * automatically: it is `domain_event.occurred_at`, which HR cannot set and cannot edit, so the pair
   * "chosen effective date + captured entry date" the reporter asked for needs no new column and cannot
   * be back-dated. Null only for the synthesized Hired row, which projects from no event at all.
   */
  entryDate: string | null;
  /** 941c9dac — derived lifecycle (see MovementStatus). Never stored. */
  status: MovementStatus;
  endDate: string | null;
  remarks: string | null;
  /** 66a63bd6 — non-null once the movement has been rolled back. The row STAYS: a history that can be
   *  silently emptied stops being evidence, and payroll + statutory reporting both lean on it. */
  reversed: MovementReversal | null;
  /** Corrections are only offered where this module can actually replay the underlying writes; the UI
   *  reads these flags so the affordance and the service rule cannot drift apart. */
  canEdit: boolean;
  canReverse: boolean;
  orderConflict?:boolean;
  /** The recorded command type; a voluntary termination may display as Resignation. */
  correctionKind?: string;
  /** Board 154511c4 — recorded as history (it rewrote the period before its date, not the period after). */
  history?: boolean;
  /** Board 0eb763ed — on an applied event that did not itself change the Direct Superior: the superior in force on its
   *  date and the date that superior's own record starts (kept with its own date, never merged into this event). */
  superiorOnDate?: { superior: SuperiorFact; since: string | null };
  /** A CLOSED payroll run relied on this movement's window. 646355e5 — corrections are allowed after HR
   *  acknowledges that closed payroll stays as issued; the screen asks for that confirmation. */
  payrollLocked: boolean;
  /** The closed 'YYYY-MM' periods behind `payrollLocked`, named in that confirmation. */
  payrollClosedPeriods: string[];
  /** A PROCESSED (not yet closed) run covered it. Correcting is allowed; payslips are never reprocessed
   *  automatically, so the UI must say so before HR commits. */
  payrollWarning: boolean;
  /**
   * r78c — the placement columns the reporter asked the history to show (Company, Division, Department,
   * Job Title, Basic), reconstructed AS OF this row's effective date, not read live. A row for a movement
   * recorded years ago must show what the employee's placement WAS then; reading today's columns would
   * make every row in the table identical and the history a lie.
   *
   * Reconstruction matches the detail view's After column exactly: the dated tables (assignment,
   * compensation) are resolved by effective date, and `division` — a flat, non-dated `employment` column —
   * is replayed from the ledger the same way the detail view replays job grade.
   *
   * `basic` puts a pay figure on the LIST for the first time. That is not a widening: movementHistory has
   * exactly one caller, the Personnel detail page, which is requireAdmin-gated and already renders the same
   * figure on the row's detail view (movementDetail.after.salary) and on the Basic Salary card.
   */
  company: string | null;
  division: string | null;
  department: string | null;
  jobTitle: string | null;
  basic: string | null;
  /**
   * e6a144d4 — three columns the LIST does not draw, added for the Employment History download
   * (lib/movement-export.ts). Additive only: the r78c eight-column table above is unchanged, and every
   * existing consumer of this row keeps reading exactly what it read before.
   *
   * `section` is the flat `employment.org_section` column replayed as-of, identical in shape and reasoning
   * to `division` above — the column holds only today's value, so an as-of read has to come from the ledger.
   *
   * `currency` / `basicAmount` are the two halves `basic` joins. The export needs the amount BARE: the
   * xlsx writer marks a cell numeric only when it parses as a plain number (lib/report-export.ts), so
   * "MYR 4500.00" lands as text an operator cannot sum. They are returned separately rather than re-split
   * downstream — a formatted string this function assembled is not a parseable source of truth (a null
   * compensation and a currency label containing a space both break the split).
   */
  section: string | null;
  currency: string | null;
  basicAmount: string | null;
  /**
   * c063eea9 — non-null on the HIRED row once its details have been corrected (core/hire-correction.ts):
   * who corrected it, when, why, and each corrected field's originally-recorded and corrected value. It is
   * NOT `reversed`: the Hired row stays live, keeps its place at the top of the history and is never
   * struck through — a correction of the hire is a fact about the hire, not an undoing of it. Null on every
   * other row.
   */
  hireCorrection: HireCorrectionTrace | null;
  /** Primary recorded exit values and effect/intent provenance. Optional for existing typed consumers;
   * canonical movementHistoryTx always supplies it, null for rows without a recorded exit event. */
  recordedExit?: MovementRecordedExit | null;
  recordedResignation?: MovementRecordedResignation | null;
  /** Board 511aa74a — on a Rehired row only: the previous period it started from, as recorded on the event. */
  rehiredFrom?: { employmentId: string; employeeCode: string | null } | null;
  /** Board ba3d0460 — on the Hired row of a period that began with a Rehired event. That row is the returning
   *  employee's hire, not the person's first, so it is labelled Rehired rather than First Hired. */
  rehiredPeriod?: boolean;
  /** Board ba3d0460 — saved as a record only: HR recorded the event on purpose although no employment detail
   *  differed, so it wrote no assignment, pay, payment-method, reporting-line or date change. */
  recordOnly?: boolean;
  /** Board 8753bcbc — a historical record: kept by a "Historical records only" import, it changed nothing and says
   *  nothing about the employee's details on its date, so the placement and pay columns of its row stay empty. */
  historicalImport?: HistoricalImportMark;
  superiorChange?: SuperiorChange;
  /** Board 8f959c7a — applied Direct Superior rows only: From and inclusive To (null = current). */
  superiorPeriod?: DirectSuperiorPeriod;
  /** Board eb01800b — only on a `recordChange` row (see MovementRecordChangeRow). */
  recordChange?: AssignmentRecordSource;
  /** Board 0fa3eb53 step 1 — rolled back by a movement import that removed the employee's existing events
   *  (MOVEMENT_HISTORY_REPLACED_EVENT names this row). Employment History folds that import's rows into one line. */
  replacedBy?: { attemptId: string; at: string };
  /** Board 0fa3eb53 step 1 — on the Hired row: its latest hire correction was made by such an import. */
  correctedByImport?: boolean;
};

/**
 * Board eb01800b — a dated assignment record that no visible movement row owns: an Information-Only Correction of
 * a dated placement field, an organisation-structure (mapping) split, or an untagged assignment change. It is a
 * fact about the record, not a career movement, so it is a distinct kind (rule 30325fc1 still holds: untagged
 * writes are never shown AS movements). It is returned beside the movements, never inside them, so movement
 * replay, the Movement Excel export and every other movementHistory consumer keep exactly the rows they had.
 */
export type MovementRecordChangeRow = MovementHistoryRow & { kind: 'recordChange'; recordChange: AssignmentRecordSource };

/**
 * 941c9dac — the lifecycle of a movement, DERIVED at projection time. Deliberately NOT a stored column:
 * Employment History is a projection over the append-only ledger (see the module header), and a mutable
 * status column is exactly the thing that can drift out of step with the events it is supposed to
 * summarise. Every value here is a pure function of the events already in the ledger plus `today`:
 *
 *   • `applied`    — the movement has taken effect. Either it was dated today/in the past and applied on
 *                    save (the historical behaviour, and every pre-941c9dac movement), or it was scheduled
 *                    and the sweep has since appended its `employment.movement.applied` event.
 *   • `pending`    — recorded, dated in the FUTURE, not yet applied. It has written NOTHING: no dated row,
 *                    no flat column. The Employment tab still shows today's values.
 *   • `superseded` — recorded, never applied, and overtaken by a conflicting movement that has already
 *                    arrived (see supersededScheduledIds). It will never apply. The row STAYS visible —
 *                    "not silently ignored" is the whole point.
 *   • `reversed`   — rolled back (66a63bd6). Takes precedence over the other three.
 */
export type MovementStatus = 'applied' | 'pending' | 'superseded' | 'reversed';

/** 66a63bd6 — the visible trace a correction leaves on the movement it undid. */
export type MovementReversal = {
  at: Date;
  reason: string | null;
  /** true when the rollback was the first half of an EDIT (reverse + re-apply), false for a plain Rollback. */
  corrected: boolean;
  /**
   * bd89ccd8 — true when the movement was still PENDING when it was undone, i.e. it never applied and
   * never will. Derived, never stored: it is `scheduled && !appliedAt` read off the same projection that
   * decides the status. The screen calls that action Cancel rather than Roll Back, so the badge it leaves
   * has to say Cancelled — a confirmation promising "this event will never apply" followed by a row
   * labelled Reversed is the same mismatch between word and deed that 10fcf6df was about.
   */
  cancelled: boolean;
  /**
   * 10fcf6df — WHO rolled it back. The plan promises the movement stays in the history "together with who
   * did it and when"; `at` was already there, this is the other half. Resolved from the reversal event's
   * own actor (domain_event.actor_id → app_user → person), so it cannot be set by the caller and cannot
   * disagree with the audit trail. Null for a SYSTEM/import rollback or an actor whose person row is gone.
   */
  by: string | null;
};

/** Before/After comparison snapshot — ids resolved to labels at read time (stays correct after renames). */
export type MovementSnapshot = {
  company: string | null;
  businessUnit: string | null;
  department: string | null;
  position: string | null;
  grade: string | null;
  employmentType: string | null;
  manager: string | null;
  salary: string | null;
  /** Typed canonical salary for report comparisons; display salary remains unchanged. */
  groupJoinDate?: string | null;
  joinDate?: string | null;
  paymentMethod?:string|null;
  salaryPayrollFrom?:string;
  informationEvidence?:Record<MovementInformationField,MovementInformationFact>;
  salaryAmount?: string | null;
  currency?: string | null;
};

/**
 * 08913328 — the flat `employment` columns the comparison form can move (Division … Category). They are
 * NOT effective-dated, so unlike the MovementSnapshot fields they cannot be reconstructed as-of; their
 * before/after is read back from the movement's own `employment.info.updated` event payload.
 */
export {MOVEMENT_FLAT_FIELDS};
export type {MovementFlatField};

/** 2260a06b — the Employee Type end dates join the flat changes: they are flat employment columns too, recorded
 *  on the same info leg. contractStartDate rides along when a change to Contract starts a new contract. */
export type MovementFlatChange = { field: MovementFlatField | MovementEndDateField | MovementEmploymentPeriodField | 'confirmationDate' | 'contractStartDate' | 'contractNumber'; before: string | null; after: string | null };

/** The identity half of a history row (no correction affordances — the detail view never offers them). */
export type MovementRowSummary = Pick<
  MovementHistoryRow,
  'id' | 'kind' | 'effectiveDate' | 'entryDate' | 'status' | 'endDate' | 'remarks' | 'reversed' | 'rehiredPeriod' | 'recordOnly' | 'historicalImport'
>;

export type MovementIntentField = 'tenderResignationDate' | 'resignationEffectiveDate' | 'company' | 'businessUnit' | 'department' | 'position' | 'location' |
  'confirmationDate' | 'grade' | 'employmentType' | 'manager' | 'basicSalary' | 'currency' | 'payMode' | 'paymentTerm' | 'rateAmount' | 'paymentMethod' | MovementFlatField | MovementEndDateField | MovementEmploymentPeriodField;

/** Saved targets only: not an applied snapshot or an invented historical before-state. */
export type MovementPendingIntent = { values: { field: MovementIntentField; value: string | null }[] };

/** Board 8753bcbc — what a historical record kept from its file row, exactly as written. The system uses none of it.
 *  `pay` null with `payHidden`: pay cells were kept, but the reader has no payroll access to the company. */
export type MovementHistoricalRecord = HistoricalImportMark & {
  given: { column: MovementWideColumn; value: string }[];
  pay: { column: HistoricalPayColumn; value: string }[] | null;
  payHidden: boolean;
  /** The imported file, when the reader may see that import (an employee reading their own record may not). */
  fileName: string | null;
};

export type MovementDetail = {
  /** Board 8753bcbc — only on a historical record: the file's details take the place of a Before and After. */
  historicalRecord?: MovementHistoricalRecord;
  /** Retained organisation facts at an actual exit, never a current assignment. */
  exitInformation?: { effectiveDate: string };
  payrollAdjustmentReview?:{periods:string[]};
  informationCorrections?: InformationHistoryCorrection[];
  historyEdits?: {
    id: string; recordedAt: string; reason: string; previousDate: string; correctedDate: string;
    previousCompany: string | null; correctedCompany: string | null;
  }[];
  row: MovementRowSummary;
  superiorChange?: SuperiorChange;
  superiorPeriod?: DirectSuperiorPeriod;
  recordedResignation?:MovementRecordedResignation|null;
  /** Full name of the user who recorded the change; null for SYSTEM/import writes and the synthesized row. */
  actorName: string | null;
  /** When the change was recorded; null for the synthesized Hired row. */
  occurredAt: Date | null;
  /** null = first record (the Hired row renders an After column only). */
  before: MovementSnapshot | null;
  after: MovementSnapshot;
  /** Pending comparison inputs, kept separate so Reports/ESS retain actual as-of semantics. */
  pendingIntent?: MovementPendingIntent | null;
  /** Flat, non-dated columns THIS movement actually moved. Empty when it moved none — the rows are only
   *  rendered when they carry real evidence, so a historical movement never shows today's value as if it
   *  had been part of the change. */
  flatChanges: MovementFlatChange[];
  /** c063eea9 — the Hired row's correction trace (see MovementHistoryRow). Null on every other row. */
  hireCorrection: HireCorrectionTrace | null;
};

/** Thrown when a New Event would change nothing — surfaced verbatim so remarks are never silently lost. */
export class MovementNoChangeError extends Error {
  constructor(message = 'This movement would not change anything — there are no changes to record.') {
    super(message);
    this.name = 'MovementNoChangeError';
  }
}

/**
 * 1d58019a Step 2 (ADR-0166) — a movement does not meet its event type's Field Controls. `code` and `field`
 * are finite (the import turns them into a row code); the message is the sentence the New Event form shows.
 */
export class MovementFieldRuleError extends Error {
  readonly code: MovementFieldRuleViolation['code'];
  readonly field: string;
  constructor(v: MovementFieldRuleViolation) {
    const what = FIELD_RULE_NAMES[v.field] ?? v.field;
    super(
      v.code === 'field_not_included'
        ? `This movement type does not change ${what}. Leave it as it is, or use another movement type.`
        : v.code === 'field_not_editable'
          ? `${what.charAt(0).toUpperCase()}${what.slice(1)} cannot be edited for this movement type. Leave it as it is.`
          : v.code === 'field_must_change'
            ? `This movement type requires ${what} to change. Enter the new value.`
            : v.code === 'document_required'
              ? `Attach a supporting document for ${what}.`
              : `This movement type does not take a supporting document for ${what}.`,
    );
    this.name = 'MovementFieldRuleError';
    this.code = v.code;
    this.field = v.field;
  }
}
/** English names for the service sentence; the screens and the import translate by field id instead. */
const FIELD_RULE_NAMES: Record<string, string> = {
  companyId: 'the company', businessUnitId: 'the business unit', departmentId: 'the department',
  positionId: 'the position', gradeId: 'the grade', employmentType: 'the employment type',
  locationId: 'the work location', managerEmploymentId: 'the reporting manager', basicSalary: 'the basic salary',
  currency: 'the currency', payMode: 'the pay mode', paymentTerm: 'the payment term', rateAmount: 'the rate', paymentMethod:'the payment method', orgDivision: 'the division',
  employmentCategory: 'the category', orgRegion: 'the region', orgBranch: 'the branch', orgTeam: 'the team',
  orgSection: 'the section', orgLine: 'the line', orgBase: 'the base',
};

// The event-type allowlist the projection reads. compensation.updated (in-place correction) is
// deliberately EXCLUDED: amounts/remarks are reconstructed from the compensation row at read time, so
// corrections never diverge from the history.
// Board f3d30999 — INFORMATION_CORRECTION_WITHDRAWN_EVENT is a deleted (withdrawn) information correction. It projects
// no row; the correction it names is read as WITHDRAWN_CORRECTION_VIEW_TYPE (markWithdrawnCorrections), so no reader
// treats it as controlling. It is not passive Org evidence (test/organisation-projection-lineage-source.test.ts).
/** Board 0fa3eb53 step 1 (ADR 2026-12-16 movement import replace) — a movement import that removed an employee's
 * existing Movement events before importing the file: the import attempt, how many events it rolled back and Information
 * Corrected records it withdrew, the rows it rolled back and the hire correction it made. It projects NO row; Employment
 * History reads it to fold exactly those rows into one line and to tag the corrected Hired row. Appended only by
 * core/movement-import-replace.ts, inside the employee's import savepoint, after the owners' own events. */
export const MOVEMENT_HISTORY_REPLACED_EVENT = 'employment.movement.history-replaced';
const MOVEMENT_EVENT_TYPES = [
  'employment.hired',
  'assignment.transferred',
  // b7b22514 — the Entity Transfer's own leg. NOT `employment.company.changed`, which the pre-transaction
  // hire-time correction appends and which stays off this list on purpose (a mis-picked company corrected
  // on day one is not a career movement). Two acts, two event types; adding the other one here to make this
  // feature work would have retroactively turned every past correction into a movement.
  'employment.company.transferred',
  // b7b22514 — and its rollback. Projects NO row of its own (the reversal already shows on the original
  // row), but it MUST be loaded: the company as-of replay walks both types in sequence order, so a
  // transfer that was later rolled back stops governing the rows after it. Without this the replay would
  // keep reporting the destination company for an employment that has been moved back.
  'employment.company.transfer.reverted',
  'employment.assignment.changed',
  'employment.grade.changed',
  'compensation.set',
  'employment.payment-method.changed',
  'employment.info.updated',
  'employment-review.decided',
  'employment.terminated',
  'employment.blacklisted',
  'employment.blacklist.cleared',
  'reporting-line.superseded',
  'reporting-line.set',
  'reporting-line.ended',
  'employment.movement.recorded',
  // 66a63bd6 — marks an EXISTING row as rolled back; it never projects a row of its own.
  'employment.movement.reversed',
  // 941c9dac — a FUTURE-dated movement's recorded INTENT. It owns the history row from the moment HR keys
  // it; the legs the sweep later writes are all tagged `secondary` under this event's groupId, so the
  // movement has exactly ONE line in the history whose STATUS moves Pending → Applied.
  'employment.movement.scheduled',
  // 941c9dac — the sweep's record that a scheduled movement took effect. Projects no row of its own; it
  // flips the scheduled row's derived status and carries the what-changed-from-what-to-what audit trail.
  'employment.movement.applied',
  // c063eea9 — a correction of the hire's details. Projects NO row of its own (like the reversal event):
  // it decorates the Hired row with its trace, and Roll Back reads its row replacements so a later
  // movement's rollback acts on the corrected row rather than on the superseded original.
  HIRE_CORRECTED_EVENT,
  'employment.information.corrected',
  // Board 154511c4 — a history movement (projects its row) and its rollback (no row; its replacements keep
  // the Roll Back chain whole).
  MOVEMENT_HISTORY_EVENT,
  MOVEMENT_HISTORY_EDITED_EVENT,
  MOVEMENT_HISTORY_REVERTED_EVENT,
  INFORMATION_CORRECTION_WITHDRAWN_EVENT,
  MOVEMENT_HISTORY_REPLACED_EVENT,
];

/* 30325fc1 — EXTENDED_PROBATION_FIELDS / RESIGNATION_FIELDS were DELETED here. They were the field groups
 * the projection used to INFER a movement kind from an untagged `employment.info.updated`: touching
 * extendedConfirmationDate meant "Probation Extension", touching lastWorkingDate meant "Resignation". That
 * inference is precisely the fault the reporter raised — an ordinary Employment Dates save minting a
 * movement of a type nobody chose — so the classification now comes from the movement tag alone (see the
 * block comment above the switch in projectRows). Do not reintroduce a field-group inference: it re-opens
 * this defect for every future field that happens to share a group. */

type RawEvent = {
  id: string;
  eventType: string;
  aggregateId: string;
  payload: unknown;
  occurredAt: Date;
  sequence: number;
  actorId: string | null;
};

type ProjectedRow = Pick<MovementHistoryRow, 'id' | 'kind' | 'effectiveDate' | 'endDate' | 'remarks'> & {
  sequence: number;
  occurredAt: Date | null;
  /** MovementTag.groupId of the event this row projects — correlates the other legs of the same movement. */
  groupId: string | null;
  reversed: MovementReversal | null;
  /** 941c9dac — true when this row projects an `employment.movement.scheduled` event, i.e. it was keyed
   *  with a FUTURE effective date and deferred. False for every movement that applied on save. */
  scheduled: boolean;
  /** 941c9dac — when the sweep applied it (null while still pending / superseded). */
  appliedAt: Date | null;
  /** 941c9dac — the field names a SCHEDULED movement intends to move, computed from the real deltas at
   *  keying time and frozen into the scheduled event. Drives the same-field conflict test. Empty for
   *  movements that were never scheduled (they applied on save; nothing can overtake them). */
  fields: string[];
  /** Board 154511c4 — recorded as history: it rewrote the period before its date. */
  history?: boolean;
  /** Board ba3d0460 — a record-only event (payload.recordOnly): it changed nothing. */
  recordOnly?: boolean;
  /** Board 8753bcbc — a historical record (payload.historicalImport): never evidence of the employee's details. */
  historicalImport?: HistoricalImportMark;
};

/** A movement kind the tag may legitimately name (guards a tampered/unknown tag from becoming a label). */
const isKnownKind = (v: string | undefined): v is MovementKind =>
  !!v && (MOVEMENT_KINDS as readonly string[]).includes(v);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const tagOf = (e: RawEvent): MovementTag | null => (((e.payload ?? {}) as any).movement ?? null);

/**
 * The flat-column deltas an `employment.info.updated` event in this movement actually recorded. Reads the
 * event's own before/after diff (setEmploymentInfo writes both), so it stays truthful for a movement
 * recorded years ago — a live read of the column would show today's value on both sides.
 */
function flatChangesOf(groupEvents: RawEvent[]): MovementFlatChange[] {
  const out: MovementFlatChange[] = [];
  for (const e of groupEvents) {
    if (e.eventType !== 'employment.info.updated') continue;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const p = (e.payload ?? {}) as Record<string, any>;
    const fields: string[] = Array.isArray(p.fields) ? p.fields : [];
    const before = (p.before ?? {}) as Record<string, unknown>;
    const after = (p.after ?? {}) as Record<string, unknown>;
    for (const f of [...MOVEMENT_FLAT_FIELDS, ...MOVEMENT_END_DATE_FIELDS, ...MOVEMENT_EMPLOYMENT_PERIOD_FIELDS, 'confirmationDate', 'contractStartDate', 'contractNumber'] as const) {
      if (!fields.includes(f)) continue;
      out.push({
        field: f,
        before: movementPeriodValue(before[f] as string | number | null),
        after: movementPeriodValue(after[f] as string | number | null),
      });
    }
  }
  return out;
}

/**
 * 941c9dac — the scheduled movements that will NEVER apply because a conflicting one overtook them.
 *
 * This is a PROJECTION-TIME decision, not a write-time one, and that is deliberate: two movements can
 * both be legitimately recorded on different days and only later turn out to conflict. Nothing is stamped
 * on the loser when the winner is keyed — the answer is recomputed from the ledger every read, so it stays
 * correct if either side is subsequently rolled back.
 *
 * A pending movement P loses to Q when ALL of:
 *   • Q has ARRIVED (its effective date is today or earlier) OR Q has already been applied. A Q still in
 *     the future and not yet applied cannot overtake anything — P will reach its own effective date first
 *     and apply normally, and until then nothing is decided. The `already applied` half matters because
 *     the answer must not depend on WHO IS LOOKING: once the sweep has put Q into effect, P is dead for
 *     everyone, including a screen rendered with an earlier notion of today.
 *   • Q moves at least one of the same FIELDS as P. Disjoint movements (a transfer and a raise) are both
 *     legitimate and both apply; only a genuine same-field conflict has a loser.
 *   • Q wins latest-effective-date-wins, ties broken by which was keyed later (ledger sequence). The tie
 *     break is the common real case: HR keys a future promotion, spots a wrong grade, and re-keys it for
 *     the SAME date. Two dated rows cannot both hold that day, so the earlier entry is the loser.
 *
 * P is only a candidate while it has not applied — once a movement has taken effect it is history, and
 * unwinding it is Cancel's job, not supersession's.
 */
function supersededScheduledIds(rows: ProjectedRow[], today: string): Set<string> {
  const out = new Set<string>();
  const live = rows.filter((r) => r.scheduled && !r.reversed);
  for (const p of live) {
    if (p.appliedAt) continue;
    for (const q of live) {
      if (q === p) continue;
      if (q.effectiveDate > today && !q.appliedAt) continue;
      if (!q.fields.some((f) => p.fields.includes(f))) continue;
      const qWins =
        q.effectiveDate > p.effectiveDate ||
        (q.effectiveDate === p.effectiveDate && q.sequence > p.sequence);
      if (qWins) {
        out.add(p.id);
        break;
      }
    }
  }
  return out;
}

/** 941c9dac — the derived lifecycle of one row (see MovementStatus). Reversal wins over everything: a
 *  rolled-back movement reads `reversed` whether it had applied or was still pending. */
function statusOfRow(r: ProjectedRow, superseded: Set<string>): MovementStatus {
  if (r.reversed) return 'reversed';
  // Never scheduled ⇒ it applied on save. That covers every movement recorded before 941c9dac and every
  // movement dated today or in the past, which the reporter explicitly wants applied immediately.
  if (!r.scheduled) return 'applied';
  if (r.appliedAt) return 'applied';
  if (superseded.has(r.id)) return 'superseded';
  return 'pending';
}

/** 'YYYY-MM-DD' minus one day, in pure UTC string math (no TZ drift). */
function dayBefore(d: string): string {
  const ms = Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
  return new Date(ms - 86_400_000).toISOString().slice(0, 10);
}

/**
 * The DATE an instant falls on, in the tenant's timezone — NOT in UTC.
 *
 * This feeds `entryDate`, the date HR keyed a movement, which sits beside `effectiveDate` on Employment
 * History. It used to be `d.toISOString().slice(0, 10)`, and toISOString() is UTC. Malaysia is UTC+8, so
 * between 00:00 and 08:00 local every movement was stamped with YESTERDAY's date — on the very item whose
 * subject is telling entry date and effective date apart (941c9dac, shipped r83).
 *
 * It survived three green gates because the suite only ever ran during the Malaysian working day, when
 * the UTC and local dates agree. It failed the moment a run happened at 01:46 local. A date derived from
 * an instant must go through the tenant timezone; only date-only ARITHMETIC (dayBefore above, and the
 * `${iso}T00:00:00Z` idiom elsewhere) may stay in UTC, because there the UTC-ness is the convention that
 * makes it exact rather than a bug.
 */
const dateOf = (d: Date): string => todayInKualaLumpur(d);

/**
 * Classify the ledger into movement rows. Returns the employment row, the raw events (for the detail's
 * grade replay) and the sorted rows. Sort ascending by (effective date, Hired-first, occurredAt,
 * sequence) — the kind priority guarantees the Hired row renders first even among same-day rows (the
 * hire's own reporting-line.set carries a LOWER sequence than employment.hired, so sequence alone
 * would misorder them).
 */
type MovementProjectionInput = {
  employment: Pick<typeof employment.$inferSelect, 'id' | 'hiredOn' | 'gradeId' | 'companyId' | 'terminatedOn'>;
  events: RawEvent[];
  compRemarks: Map<string, string | null>;
  catalogue: (typeof movementEventType.$inferSelect)[];
  actorNames: Map<string, string>;
};
async function projectRows(tx: Tx, tenantId: string, employmentId: string, today = todayInKualaLumpur(), input?: MovementProjectionInput) {
  const [emp] = input ? [input.employment] : await tx
    .select({
      id: employment.id,
      hiredOn: employment.hiredOn,
      gradeId: employment.gradeId,
      companyId: employment.companyId,
      terminatedOn: employment.terminatedOn,
    })
    .from(employment)
    .where(eq(employment.id, employmentId))
    .limit(1);
  if (!emp) throw new Error('Employment not found');

  const loaded: RawEvent[] = input ? input.events : await tx
    .select({
      id: domainEvent.id,
      eventType: domainEvent.eventType,
      aggregateId: domainEvent.aggregateId,
      payload: domainEvent.payload,
      occurredAt: domainEvent.occurredAt,
      sequence: domainEvent.sequence,
      actorId: domainEvent.actorId,
    })
    .from(domainEvent)
    .where(
      and(
        eq(domainEvent.tenantId, tenantId),
        eq(domainEvent.subjectEmploymentId, employmentId),
        inArray(domainEvent.eventType, MOVEMENT_EVENT_TYPES),
      ),
    )
    .orderBy(asc(domainEvent.sequence));
  const events = markWithdrawnCorrections(loaded);

  // Remarks for salary rows live on the compensation row (ADR-0030 redact-to-reference) — resolve them
  // at read time so an in-place correction (compensation.updated) never diverges from the history.
  const compIds = events.filter((e) => e.eventType === 'compensation.set').map((e) => e.aggregateId);
  const compRows = !input && compIds.length
    ? await tx
        .select({ id: compensation.id, remarks: compensation.remarks })
        .from(compensation)
        .where(inArray(compensation.id, compIds))
    : [];
  const compRemarks = input?.compRemarks ?? new Map(compRows.map((r) => [r.id, r.remarks]));

  /**
   * 476f23ed — the tenant's OWN event-type codes. The projection's rule (30325fc1) is that a generic
   * writer's event needs a movement tag naming a kind this system recognises; a code the organisation
   * configured is exactly that. Read here, once, rather than through core/movement-type.ts, because this
   * function runs inside the caller's transaction and must not open a second one.
   *
   * A tenant with no configured types gets an empty set and the built-in list, i.e. today's behaviour.
   */
  const catalogue = input?.catalogue ?? await tx.select().from(movementEventType).where(eq(movementEventType.tenantId, tenantId))
    .orderBy(asc(movementEventType.sortOrder),asc(movementEventType.code));
  const tenantCodes = new Set(catalogue.map(r=>r.code));
  // Keep recorded codes for identity/projection, and resolve behavior separately for correction.
  // Reuse this existing catalogue read; inactive/custom history must not cause per-row queries.
  const resolvedTypes=resolveMovementEventTypeRows(tenantId,[...MOVEMENT_KINDS,...tenantCodes],catalogue);
  /** A kind the tag may legitimately name: a built-in, or one of this tenant's configured codes. */
  const knownKind = (v: string | undefined): v is string => !!v && (isKnownKind(v) || tenantCodes.has(v));

  // Older comparison tags did not freeze their entered day. A flat/grade primary can recover it
  // only from a uniquely dated companion in its own immutable group, never an unrelated later move.
  const groupDates = new Map<string, Set<string>>();
  for (const event of events) {
    const tag = tagOf(event), payload = event.payload;
    if (!tag?.groupId || !payload || typeof payload !== 'object' || Array.isArray(payload)) continue;
    const dateKey = event.eventType === 'compensation.set' ? 'effectiveFrom'
      : isReportingMovementLeg(event) ? 'validFrom'
      : ['assignment.transferred', 'employment.assignment.changed', 'employment.company.transferred'].includes(event.eventType)
        ? 'effectiveDate' : null;
    if (!dateKey || (event.eventType === 'reporting-line.set' && 'lineType' in payload && payload.lineType === 'delegate')) continue;
    const date: unknown = Reflect.get(payload, dateKey);
    if (typeof date !== 'string' || !isCalendarDate(date)) continue;
    const dates = groupDates.get(tag.groupId) ?? new Set<string>();
    dates.add(date); groupDates.set(tag.groupId, dates);
  }
  const comparisonEffectiveDate = (tag: MovementTag | null, occurrence: string): string => {
    if (typeof tag?.effectiveDate === 'string' && isCalendarDate(tag.effectiveDate)) return tag.effectiveDate;
    const dates = tag?.groupId ? groupDates.get(tag.groupId) : null;
    // Conflicting/missing legacy evidence is unknown: retain its historical occurrence fallback.
    return dates?.size === 1 ? dates.values().next().value ?? occurrence : occurrence;
  };

  let sawHiredEvent = false;
  const rows: ProjectedRow[] = [];
  /** 66a63bd6 — movement id → the rollback that undid it. Applied after the loop: the reversal event is
   *  always later in the ledger than the movement it refers to. */
  const reversals = new Map<string, MovementReversal>();
  /** 10fcf6df — movement id → the actor of its rollback, resolved to a NAME after the loop (one query). */
  const reversalActorIds = new Map<string, string | null>();
  /** 941c9dac — scheduled movement id → when the sweep applied it. Same after-the-loop application as
   *  `reversals`: the applied event is always later in the ledger than the scheduled event it refers to. */
  const applications = new Map<string, Date>();
  const historyEdits = new Map<string, { effectiveDate: string; remarks: string | null }>();
  for (const e of events) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const p = (e.payload ?? {}) as Record<string, any>;
    const mv = (p.movement ?? null) as MovementTag | null;
    // A movement submitted from the comparison form writes several legs (assignment, grade, flat org
    // columns, reporting line, pay). Exactly ONE carries the primary tag; every companion is marked
    // `secondary` so the history renders ONE row per movement. Checked once here rather than per case —
    // the grade half of a Promotion was the only companion before 08913328, now any leg can be one.
    if (mv?.secondary) continue;
    const occDate = dateOf(e.occurredAt);
    const base = {
      id: e.id,
      sequence: e.sequence,
      occurredAt: e.occurredAt,
      groupId: mv?.groupId ?? null,
      reversed: null as MovementReversal | null,
      scheduled: false,
      appliedAt: null as Date | null,
      fields: [] as string[],
    };
    /**
     * 30325fc1 — "movement records auto-generated without HR admin action".
     *
     * Employment History is a projection, so a movement row is never CREATED — it is DECIDED here. Five of
     * the event types below come from GENERIC WRITERS that any screen may drive (assignment, grade, pay,
     * employment info, reporting line). Each of them used to fall back to an invented kind when the event
     * carried no movement tag: an assignment change became `orgAssignmentChange`, a grade edit became
     * `gradeChange`, a pay write became `salaryAdjustment`, a reporting-line write became
     * `reportingLineChange`, and an `employment.info.updated` was classified by which FIELD GROUP it
     * touched (confirmationDate ⇒ Confirmation, and so on). Nobody chose any of those types, and the
     * reporter was right that the resulting rows are not movements.
     *
     * THE RULE NOW: a generic writer's event projects a movement row only if it carries a movement TAG.
     * The tag records HR's INTENT and is written by `createMovementEvent` (and by the two screens r78
     * rerouted through it). Untagged events are NOT deleted, hidden or changed — they stay in the ledger
     * and stay on the admin Audit trail (/admin/audit, core/read.ts auditEvents); they simply stop being
     * reported as career movements.
     *
     * The event types that are NOT generic writers keep projecting unconditionally, because each one IS a
     * deliberate act with its own effective date and its own screen: `employment.hired`,
     * `employment.terminated`, `employment.blacklisted`, `employment.blacklist.cleared`,
     * `employment-review.decided` (the probation approval workflow), `assignment.transferred`
     * (transferEmployee, the sole writer, and inherently a Transfer) and the two movement-native events
     * `employment.movement.recorded` / `.scheduled`.
     *
     * This DEPENDS ON r78 and does not reverse it: r78 (4d391ab7) walked every writer emitting a projected
     * event type and tagged the HR-initiated ones. That work is what makes "tagged" a trustworthy proxy for
     * "HR created this". Nothing here untags anything.
     */
    switch (e.eventType) {
      case 'employment.hired':
        sawHiredEvent = true;
        rows.push({ ...base, kind: 'hired', effectiveDate: p.hiredOn ?? occDate, endDate: null, remarks: null });
        break;
      case 'assignment.transferred':
        rows.push({
          ...base,
          kind: 'transfer',
          effectiveDate: p.effectiveDate ?? occDate,
          endDate: mv?.endDate ?? null,
          remarks: mv?.remarks ?? null,
        });
        break;
      case 'employment.company.transfer.reverted':
        // b7b22514 — loaded for the as-of replay only. Like `employment.movement.reversed`, it projects no
        // row: one movement keeps one line in the history, with its rollback shown ON that line.
        break;
      case 'employment.company.transferred':
        // b7b22514 — the Entity Transfer. TAG REQUIRED even though this writer is not generic: it has
        // exactly one caller, which always tags, so the check costs nothing and keeps "the tag decides"
        // (30325fc1) true without an exception anyone has to remember.
        if (!knownKind(mv?.type)) break;
        rows.push({
          ...base,
          kind: mv.type,
          effectiveDate: p.effectiveDate ?? occDate,
          endDate: mv?.endDate ?? null,
          remarks: mv?.remarks ?? null,
        });
        break;
      case 'employment.assignment.changed':
        // 30325fc1 — GENERIC WRITER, TAG REQUIRED (see the block comment above the switch).
        if (!knownKind(mv?.type)) break;
        rows.push({
          ...base,
          // Any known movement kind may own the assignment leg (a Salary Adjustment that also moves
          // department is one submit on the comparison form).
          kind: mv.type,
          effectiveDate: p.effectiveDate ?? occDate,
          endDate: mv?.endDate ?? null,
          remarks: mv?.remarks ?? null,
        });
        break;
      case 'employment.grade.changed':
        // Only a recorded Movement can project a dated reporting change.
        if (!knownKind(mv?.type)) break;
        rows.push({
          ...base,
          kind: mv.type,
          effectiveDate: comparisonEffectiveDate(mv, occDate),
          endDate: mv?.endDate ?? null,
          remarks: mv?.remarks ?? null,
        });
        break;
      case 'employment.payment-method.changed':
        if(!knownKind(mv?.type))break;
        rows.push({...base,kind:mv.type,effectiveDate:p.effectiveDate??occDate,endDate:null,remarks:mv.remarks??null});
        break;
      case 'compensation.set':
        // Initial salary at hire is part of Hired, not a movement (suppresses the every-new-hire
        // "Salary Adjustment" noise; applies to import and seed too).
        if (p.effectiveFrom === emp.hiredOn) break;
        // 30325fc1 — GENERIC WRITER, TAG REQUIRED. The Basic Salary card routes through the movement
        // recorder (r78), so a real pay movement always carries a tag; an import or a background
        // repricing does not, and is no longer announced as a Salary Adjustment nobody keyed.
        if (!knownKind(mv?.type)) break;
        rows.push({
          ...base,
          // A pay change may be the primary leg of any movement (a Promotion whose only delta is salary).
          kind: mv.type,
          effectiveDate: mv.effectiveDate ?? p.effectiveFrom ?? occDate,
          endDate: null,
          remarks: compRemarks.get(e.aggregateId) ?? null,
        });
        break;
      case 'employment.info.updated': {
        // 30325fc1 — GENERIC WRITER, TAG REQUIRED, and this is the writer the reporter actually hit.
        // The Employment Dates card (setEmploymentInfoAction) saves confirmationDate / tenderResignationDate
        // / lastWorkingDate with no movement tag. The classification used to be INFERRED from the field
        // group — confirmationDate ⇒ Confirmation, EXTENDED_PROBATION_FIELDS ⇒ Probation Extension,
        // RESIGNATION_FIELDS ⇒ Resignation — so an ordinary date edit minted a movement of a type nobody
        // chose. The inference is gone: only the tag decides.
        const kind = knownKind(mv?.type) ? mv.type : null;
        if (!kind) break;
        const after = (p.after ?? {}) as Record<string, unknown>;
        // 89ea527b — for the two date movements the row's Effective Date is the date the movement SET, read
        // back off the event's own after-diff (not the column), so a later correction cannot rewrite the
        // history of the earlier one. Falls back to the occurrence date if the diff is missing.
        const effectiveDate =
          kind === 'confirmation'
            ? ((after.confirmationDate as string | null) ?? occDate)
            : kind === 'resignation'
              ? (mv?.effectiveDate ?? (after.tenderResignationDate as string | null) ?? occDate)
              : kind === 'joinDateChange'
                ? ((after.joinDate as string | null) ?? occDate)
                : kind === 'groupJoinDateCorrection'
                  ? ((after.hiredOn as string | null) ?? occDate)
                  : kind==='probationExtension'&&typeof mv?.effectiveDate==='string'&&isCalendarDate(mv.effectiveDate)
                    ? mv.effectiveDate
                    : comparisonEffectiveDate(mv, occDate);
        const endDate =
          kind === 'probationExtension'
            ? ((after.extendedConfirmationDate as string | null) ?? mv?.endDate ?? null)
            : kind === 'resignation'
              ? ((after.lastWorkingDate as string | null) ?? mv?.endDate ?? null)
              : (mv?.endDate ?? null);
        rows.push({ ...base, kind, effectiveDate, endDate, remarks: mv?.remarks ?? null });
        break;
      }
      case 'employment-review.decided':
        // The real approval workflow (which deliberately does not write back through setEmploymentInfo).
        if (p.decision === 'confirm') {
          rows.push({ ...base, kind: 'confirmation', effectiveDate: occDate, endDate: null, remarks: null });
        } else if (p.decision === 'extend') {
          rows.push({ ...base, kind: 'probationExtension', effectiveDate: occDate, endDate: null, remarks: null });
        }
        break;
      case 'employment.terminated':
        // An accepted employee resignation terminates via terminateEmploymentTx with type 'voluntary' —
        // shown as Resignation, never as a generic Termination.
        // 1d58019a Step 2 (ADR-0166) — a termination recorded under one of the organisation's OWN Termination
        // types carries that code on its tag, and the row is that type (so history reads "Retrenchment" and
        // the row resolves back to the termination behaviour for correction). The built-in rule above is
        // unchanged for the built-in code and for untagged terminations.
        rows.push({
          ...base,
          kind:
            mv?.type && mv.type !== 'termination' && !isKnownKind(mv.type) && tenantCodes.has(mv.type) &&
            resolvedTypes.get(mv.type)?.behaviourKind === 'termination'
              ? mv.type
              : p.terminationType === 'voluntary' ? 'resignation' : 'termination',
          effectiveDate: p.terminationDate ?? occDate,
          // ae9350f2 — the Last Working Day, off the movement tag. Legacy/untagged terminations (the
          // resignation-approval path, imports) carry none and keep the historical null.
          endDate: mv?.endDate ?? null,
          remarks: p.terminationReason ?? null,
        });
        break;
      case 'employment.blacklisted':
        rows.push({
          ...base,
          kind: 'blacklist',
          effectiveDate: (p.after?.blacklistedAt as string | null) ?? occDate,
          endDate: null,
          remarks: (p.after?.reason as string | null) ?? null,
        });
        break;
      case 'employment.blacklist.cleared':
        rows.push({ ...base, kind: 'blacklistCleared', effectiveDate: occDate, endDate: null, remarks: null });
        break;
      case 'reporting-line.set':
      case 'reporting-line.ended':
        // Delegations are approver cover, not employment movement — structural lines only.
        if (p.lineType === 'delegate') break;
        // 30325fc1 — GENERIC WRITER, TAG REQUIRED. Direct Superior stays editable outside Movement (r78's
        // deliberate exemption: the CLEAR path emits `reporting-line.ended`, which is not a movement event
        // type, so routing only the SET path through Movement would leave no way to clear a superior).
        // That writer is now TAGGED at source instead — setDirectSuperiorAction passes a
        // `reportingLineChange` tag — so the row it has always produced is unchanged, and it is now backed
        // by a recorded intent rather than by a fallback label.
        if (!knownKind(mv?.type) || !isReportingMovementLeg(e)) break;
        rows.push({
          ...base,
          kind: mv.type,
          effectiveDate: p.validFrom ?? occDate,
          endDate: null,
          remarks: mv.remarks ?? null,
        });
        break;
      case 'employment.movement.recorded': {
        const historical = historicalImportOf(p);
        // Record-only movements (Secondment / Acting Position today). Unknown future kinds pass through
        // and render via the UI's humanized fallback label — the set is extensible without data repair.
        rows.push({
          ...base,
          kind: String(p.type ?? 'secondment'),
          effectiveDate: p.effectiveDate ?? occDate,
          endDate: historical ? historicalEndDate(p) : p.endDate ?? null,
          remarks: p.remarks ?? null,
          fields:Array.isArray(p.fields)&&!historical?p.fields:[],
          ...(p.recordOnly===true?{recordOnly:true}:{}),
          ...(historical?{historicalImport:historical}:{}),
        });
        break;
      }
      case 'employment.movement.scheduled':
        // 941c9dac — a future-dated movement. This event IS the history row from the moment it is keyed;
        // it changed no state. When the sweep later applies it, every leg it writes is tagged `secondary`
        // under THIS event's groupId, so the movement never grows a second row — only its status moves.
        rows.push({
          ...base,
          scheduled: true,
          kind: knownKind(p.type) ? p.type : 'orgAssignmentChange',
          effectiveDate: String(p.effectiveDate ?? occDate),
          endDate: (p.endDate as string | null) ?? null,
          remarks: (p.remarks as string | null) ?? null,
          fields: Array.isArray(p.fields) ? (p.fields as string[]) : [],
          ...(p.recordOnly===true?{recordOnly:true}:{}),
        });
        break;

      case 'employment.movement.applied':
        // 941c9dac — the sweep's record that a scheduled movement took effect. Like the reversal event it
        // projects NO row of its own; it flips the scheduled row's derived status to `applied`.
        applications.set(String(p.scheduledId), e.occurredAt);
        break;

      case HIRE_CORRECTED_EVENT:
        // c063eea9 — no row: the trace is attached to the Hired row by the callers that render it.
        break;

      case MOVEMENT_HISTORY_REPLACED_EVENT:
        // Board 0fa3eb53 step 1 — no row: Employment History reads it to fold the rows that import rolled back.
        break;

      case MOVEMENT_HISTORY_EVENT:
        // Board 154511c4 — a movement recorded as history: one row on its effective date, marked as history.
        rows.push({
          ...base,
          kind: knownKind(p.type) ? String(p.type) : String(p.kind ?? 'orgAssignmentChange'),
          effectiveDate: String(p.effectiveDate ?? occDate),
          endDate: null,
          remarks: (p.remarks as string | null) ?? null,
          history: true,
        });
        break;

      case MOVEMENT_HISTORY_EDITED_EVENT:
        if (typeof p.movementId === 'string' && typeof p.effectiveDate === 'string') {
          historyEdits.set(p.movementId, { effectiveDate: p.effectiveDate, remarks: p.remarks ?? null });
        }
        break;
      case MOVEMENT_HISTORY_REVERTED_EVENT:
        // No row: the reversal event marks the history row; this one only carries the restored rows.
        break;

      case 'employment.movement.reversed':
        // 66a63bd6 — marks the referenced row as rolled back. Deliberately projects NO row of its own:
        // one movement, one line in the history, with its correction shown on it.
        reversals.set(String(p.movementId), {
          at: e.occurredAt,
          reason: (p.reason as string | null) ?? null,
          corrected: p.corrected === true,
          // bd89ccd8 — filled in after the loop, from the row this reversal refers to: only the projection
          // knows whether that row had applied by then.
          cancelled: false,
          // 10fcf6df — resolved to a name after the loop, in ONE query for every reversal on the page.
          by: null,
        });
        reversalActorIds.set(String(p.movementId), e.actorId);
        break;
    }
  }

  // Seed/legacy employments have no employment.hired event — synthesize the Hired row from the CURRENT
  // hiredOn (matches the Employment tab's Hire Date; joinDate is a different column and is NOT used).
  if (!sawHiredEvent) {
    rows.push({
      id: 'hired',
      kind: 'hired',
      effectiveDate: emp.hiredOn,
      endDate: null,
      remarks: null,
      sequence: -1,
      occurredAt: null,
      groupId: null,
      reversed: null,
      scheduled: false,
      appliedAt: null,
      fields: [],
    });
  }

  // 10fcf6df — resolve every rollback's actor to a display name in ONE query (per-employee volumes are
  // tiny, and a reversal is rare, so this is usually skipped entirely).
  const actorIds = [...new Set([...reversalActorIds.values()].filter((v): v is string => !!v))];
  if (actorIds.length) {
    const names = input ? [] : await tx
      .select({ id: appUser.id, name: person.fullName })
      .from(appUser)
      .innerJoin(person, eq(person.id, appUser.personId))
      .where(inArray(appUser.id, actorIds));
    const byId = input?.actorNames ?? new Map(names.map((n) => [n.id, n.name]));
    for (const [movementId, actorId] of reversalActorIds) {
      const rev = reversals.get(movementId);
      if (rev && actorId) rev.by = byId.get(actorId) ?? null;
    }
  }

  for (const r of rows) {
    const revision = r.history ? historyEdits.get(r.id) : undefined;
    if (revision) {
      r.effectiveDate = revision.effectiveDate;
      r.remarks = revision.remarks;
    }
    r.reversed = reversals.get(r.id) ?? null;
    r.appliedAt = applications.get(r.id) ?? null;
    // bd89ccd8 — a movement that was scheduled and never applied was CANCELLED, not rolled back. Both
    // facts are on the row, so the distinction costs nothing and keeps the badge honest.
    if (r.reversed) r.reversed.cancelled = r.scheduled && !r.appliedAt;
  }

  rows.sort((a, b) => {
    if (a.effectiveDate !== b.effectiveDate) return a.effectiveDate < b.effectiveDate ? -1 : 1;
    const ap = a.kind === 'hired' ? 0 : 1;
    const bp = b.kind === 'hired' ? 0 : 1;
    if (ap !== bp) return ap - bp;
    const at = a.occurredAt?.getTime() ?? 0;
    const bt = b.occurredAt?.getTime() ?? 0;
    if (at !== bt) return at - bt;
    return a.sequence - b.sequence;
  });

  const superseded = supersededScheduledIds(rows, today);
  const statusOf = (r: ProjectedRow): MovementStatus => statusOfRow(r, superseded);
  return { emp, events, rows, statusOf, today, resolvedTypes, catalogue };
}

/** Latest applied row from the same projection as Personnel Movement history. */
export async function latestAppliedMovementForCorrectionDateTx(tx: Tx, tenantId: string, employmentId: string) {
  const { rows, statusOf } = await projectRows(tx, tenantId, employmentId);
  // Board 8753bcbc — a historical record changed nothing, so it never dates a correction.
  const row = rows.filter(candidate => candidate.sequence >= 0 && !candidate.historicalImport && statusOf(candidate) === 'applied').at(-1);
  return row ? { id: row.id, effectiveDate: row.effectiveDate } : null;
}

/** Batched canonical lifecycle projection for an already-authorized report snapshot. All database
 * reads are outside the employment loop; projectRows consumes the same preloaded facts as History.
 * No correction affordances, current compensation or employee names are exposed by this seam. */
export async function movementReportFactsTx(tx: Tx, tenantId: string, employmentIds: readonly string[], asOfDates: readonly string[] = [],
  /** 7ee0135e — also place the grade on the hire date and on every row's own Effective Date, from the same
   * in-memory replay, so a caller that needs grade periods does not have to guess its dates before the read. */
  options: {placeAtRowDates?: boolean} = {}) {
  const ids = [...new Set(employmentIds)];
  if (ids.length > 10000) throw new Error('Movement report scope exceeds 10000 employments.');
  if (!ids.length) return [];
  const employments = await tx.select({id: employment.id, hiredOn: employment.hiredOn,
    gradeId: employment.gradeId, companyId: employment.companyId, terminatedOn: employment.terminatedOn})
    .from(employment).where(and(eq(employment.tenantId, tenantId), inArray(employment.id, ids)));
  const events = await tx.select({id: domainEvent.id, eventType: domainEvent.eventType,
    aggregateId: domainEvent.aggregateId, payload: domainEvent.payload, occurredAt: domainEvent.occurredAt,
    sequence: domainEvent.sequence, actorId: domainEvent.actorId, employmentId: domainEvent.subjectEmploymentId})
    .from(domainEvent).where(and(eq(domainEvent.tenantId, tenantId),
      inArray(domainEvent.subjectEmploymentId, ids), inArray(domainEvent.eventType, MOVEMENT_EVENT_TYPES),
      // Board 8753bcbc — historical records are not facts for a report, a benefit date or a pay formula.
      sql`(${domainEvent.payload}->'historicalImport') is null`))
    .orderBy(asc(domainEvent.sequence)).limit(20001);
  if (events.length > 20000) throw new Error('Movement report history exceeds 20000 movements. Narrow the scope.');
  const compRows = await tx.select({id: compensation.id, employmentId: compensation.employmentId,
    basicSalary: compensation.basicSalary, validFrom: compensation.validFrom, validTo: compensation.validTo,
    supersededAt: compensation.supersededAt, remarks: compensation.remarks})
    .from(compensation).where(inArray(compensation.employmentId, ids)).orderBy(asc(compensation.validFrom),asc(compensation.id)).limit(20001);
  if(compRows.length>20000)throw new Error('Movement report salary history exceeds 20000 revisions. Narrow the scope.');
  const compById=new Map(compRows.map(row=>[row.id,row]));
  const compByEmployment=new Map<string,typeof compRows>();
  for(const row of compRows){const group=compByEmployment.get(row.employmentId)??[];group.push(row);compByEmployment.set(row.employmentId,group);}
  const compRemarks = new Map(compRows.map(r => [r.id, r.remarks]));
  const catalogue = await tx.select().from(movementEventType).where(eq(movementEventType.tenantId, tenantId));
  const byEmployment = new Map<string, RawEvent[]>();
  for (const event of events) {
    if (!event.employmentId) continue;
    const group = byEmployment.get(event.employmentId) ?? [];
    group.push(event); byEmployment.set(event.employmentId, group);
  }
  const today = todayInKualaLumpur();
  const facts = [];
  for (const emp of employments) {
    const projected = await projectRows(tx, tenantId, emp.id, today, {employment: emp,
      events: byEmployment.get(emp.id) ?? [], compRemarks, catalogue, actorNames: new Map()});
    const eventsByGroup = new Map<string, RawEvent[]>();
    for (const event of projected.events) {
      const key = tagOf(event)?.groupId ?? event.id;
      const group = eventsByGroup.get(key) ?? []; group.push(event); eventsByGroup.set(key, group);
    }
    const groupOf=(row:ProjectedRow)=>eventsByGroup.get(row.groupId??row.id)??[];
    const gradeEvidence=movementGradeEvidence(projected.events,projected.rows.map(row=>({...row,status:projected.statusOf(row)})),emp.gradeId);
    const hireCorrections=projected.events.filter(event=>isAssignmentReplacementEvent(event.eventType,HIRE_CORRECTED_EVENT)).map(event=>event.payload);
    const salaryChanged=(row:ProjectedRow)=>groupOf(row).some(event=>{
      if(event.eventType!=='compensation.set')return false;
      const current=compById.get(liveIncarnationOf(event.aggregateId,hireCorrections));
      if(!current||current.supersededAt)return false;
      const previous=(compByEmployment.get(emp.id)??[]).filter(candidate=>!candidate.supersededAt&&candidate.validFrom<current.validFrom&&candidate.validTo===current.validFrom).at(-1);
      return !!previous&&previous.basicSalary!==current.basicSalary;
    });
    facts.push({employmentId: emp.id, hireDate:emp.hiredOn,
      placements:[...new Set([...asOfDates,...(options.placeAtRowDates?[emp.hiredOn,...projected.rows.map(row=>row.effectiveDate)]:[])])].map(date=>{
        return {date,...gradeEvidence.at(date)};
      }),rows: projected.rows.map(row => ({
      id: row.id, kind: row.kind, behaviourKind: projected.resolvedTypes.get(row.kind)?.behaviourKind ?? row.kind,
      effectiveDate: row.effectiveDate, endDate: row.endDate, sequence: row.sequence,
      status: projected.statusOf(row), remarks: row.remarks, salaryChanged:salaryChanged(row),
      // References carry no salary values; consumers can resolve dated compensation through its owner.
      events: (eventsByGroup.get(row.groupId ?? row.id) ?? []).map(event => ({
        id: event.id, eventType: event.eventType, aggregateId: event.aggregateId,
        sequence: event.sequence, payload: event.payload,
      })),
    }))});
  }
  return facts;
}

type ReportingPayload = { lineType?: string; validFrom?: string; endDate?: string; managerEmploymentId?: string | null;
  previousManagerEmploymentId?: string | null; supersededBy?: { lineType?: string; managerEmploymentId?: string };
  input?: { managerEmploymentId?: string | null }; retainedDecision?: boolean };

function isReportingMovementLeg(event: RawEvent): boolean {
  if (event.eventType === 'reporting-line.set') return true;
  return event.eventType === 'reporting-line.ended'
    && (event.payload as ReportingPayload | null)?.lineType === 'administrative'
    && !!tagOf(event);
}

type SuperiorReferences = { before: string | null | undefined; after: string | null | undefined };

function reportingReferencesByEvent(events: RawEvent[]): Map<string, SuperiorReferences> {
  const added = new Map<string, string | null>();
  const references = new Map<string, SuperiorReferences>();
  let previous: RawEvent | undefined;
  for (const event of events) {
    const payload = (event.payload ?? {}) as ReportingPayload;
    if (isReportingMovementLeg(event) && payload.lineType === 'administrative') {
      const closure = previous?.eventType === 'reporting-line.superseded' ? previous : undefined;
      const boundary = closure?.payload as ReportingPayload | undefined;
      const legacyBefore = closure && boundary?.endDate === payload.validFrom &&
        boundary?.supersededBy?.lineType === 'administrative' &&
        boundary.supersededBy.managerEmploymentId === payload.managerEmploymentId
        ? added.get(closure.aggregateId) : undefined;
      references.set(event.id, {
        before: Object.hasOwn(payload, 'previousManagerEmploymentId') ? payload.previousManagerEmploymentId : legacyBefore,
        after: payload.managerEmploymentId,
      });
      if (event.eventType === 'reporting-line.set' && typeof payload.managerEmploymentId === 'string') {
        added.set(event.aggregateId, payload.managerEmploymentId);
      }
    } else if ((event.eventType === 'employment.movement.scheduled' ||
      (event.eventType === 'employment.movement.recorded' && payload.retainedDecision === true)) &&
      payload.input && Object.hasOwn(payload.input, 'managerEmploymentId')) {
      references.set(event.id, { before: payload.previousManagerEmploymentId, after: payload.input.managerEmploymentId });
    }
    previous = event;
  }
  return references;
}

/** Board 8f959c7a — the dated superior timeline (single owner) in one bounded per-employee read. */
/** Board 0eb763ed — bound on the administrative lines one history read resolves for "superior on this date". */
const MOVEMENT_HISTORY_SUPERIOR_LINES = 2000;
async function directSuperiorLinesTx(tx: Tx, tenantId: string, employmentId: string): Promise<DirectSuperiorLine[]> {
  return tx.select({ validFrom: reportingLine.validFrom, validTo: reportingLine.validTo }).from(reportingLine)
    .where(and(eq(reportingLine.tenantId, tenantId), eq(reportingLine.subordinateEmploymentId, employmentId),
      eq(reportingLine.lineType, 'administrative'), isNull(reportingLine.supersededAt)))
    .orderBy(asc(reportingLine.validFrom));
}

/** Resolve historic references in one scoped read. A restricted name is distinct from an absent assignment. */
async function superiorChangeLabelsTx(tx: Tx, tenantId: string, references: SuperiorReferences[]) {
  const ids = [...new Set(references.flatMap(ref => [ref.before, ref.after])
    .filter((id): id is string => typeof id === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)))];
  const names = ids.length ? await tx.select({ id: employment.id, name: person.fullName })
    .from(employment).innerJoin(person, and(eq(person.id, employment.personId), eq(person.tenantId, tenantId)))
    .where(and(eq(employment.tenantId, tenantId), inArray(employment.id, ids),
      workforceEmploymentPredicate(sql`${employment.id}`))) : [];
  const byId = new Map(names.map(({ id, name }) => [id, name]));
  const fact = (id: string | null | undefined): SuperiorFact => {
    if (id === undefined) return { kind: 'unrecorded' };
    if (id === null) return { kind: 'none' };
    const name = byId.get(id);
    return name ? { kind: 'named', name } : { kind: 'unavailable' };
  };
  return (ref: SuperiorReferences): SuperiorChange => ({ before: fact(ref.before), after: fact(ref.after) });
}

/** The ledger events one movement is made of: every leg of a comparison-form submit (they share a
 *  groupId), or the single event a legacy / one-leg movement projects. Empty for the synthesized Hired row. */
const groupEventsOf = (events: RawEvent[], row: ProjectedRow): RawEvent[] =>
  row.groupId ? events.filter((e) => tagOf(e)?.groupId === row.groupId) : events.filter((e) => e.id === row.id);

/**
 * 66a63bd6 — the ledger events a correction knows how to undo. Everything else that can appear on the
 * history (the hire itself, a termination, a blacklist, an approved probation review) has its own
 * lifecycle flow with its own gates and downstream effects; rolling those back from here would be a
 * second, weaker copy of them.
 */
const REVERSIBLE_EVENT_TYPES = new Set([
  // b7b22514 — the Entity Transfer's company leg. reverseLegTx knows how to undo it (put the company back,
  // under the same last-write-wins rule the flat columns get), so it belongs here — and MUST: this set is
  // an allowlist, and an unlisted leg makes the WHOLE movement uncorrectable. A company move with no way
  // to roll it back would be the one comparison movement HR could not take back.
  'employment.company.transferred',
  'assignment.transferred',
  'employment.assignment.changed',
  'employment.grade.changed',
  'compensation.set',
  'employment.payment-method.changed',
  'employment.info.updated',
  'reporting-line.set',
  'reporting-line.ended',
  'employment.movement.recorded',
  // 941c9dac — the scheduling event itself is always "undoable" because it changed nothing. Listing it
  // here is what makes a PENDING movement cancellable (its group is this event alone) and keeps an
  // APPLIED scheduled movement correctable (its group is this event PLUS the legs the sweep wrote, and
  // every one of those was already reversible).
  'employment.movement.scheduled',
  // 646355e5 — an APPLIED termination is correctable too (approved plan). Its inverse is
  // reverseTerminationTx, which restores exactly the columns, assignment version and reporting lines the
  // forward write changed, and refuses when the termination date has since been changed elsewhere.
  'employment.terminated',
  'employment.blacklisted',
  'employment.blacklist.cleared',
  // Board 154511c4 — undone by reverseHistoryMovementTx while every row it inserted is still live.
  MOVEMENT_HISTORY_EVENT,
]);

/**
 * Legs that changed employment/pay STATE — as opposed to the record-only Secondment / Acting Position,
 * which touch nothing and therefore need neither the payroll guard nor the in-place-edit rule.
 *
 * 941c9dac — `employment.movement.scheduled` is excluded for exactly the same reason, and that exclusion
 * is what resolves the in-place-edit interaction (see editMovementEvent). Because a scheduled event is
 * not state-changing, a PENDING movement contributes nothing to latestStateChangingSpanEnd — so keying a
 * future-dated movement does NOT freeze editing of the movement that is genuinely latest in force today.
 */
const STATE_CHANGING_EVENT_TYPES = new Set(
  [...REVERSIBLE_EVENT_TYPES].filter(
    // A history movement rewrites only the period before its date; later movements never replay over it.
    (t) => t !== 'employment.movement.recorded' && t !== 'employment.movement.scheduled' && t !== MOVEMENT_HISTORY_EVENT,
  ),
);

/** A retained later decision is a logical boundary even when an earlier correction made its write redundant. */
function eventChangesMovementState(event:RawEvent){
 return STATE_CHANGING_EVENT_TYPES.has(event.eventType)||event.eventType==='employment.movement.recorded'&&(event.payload as {retainedDecision?:boolean}|null)?.retainedDecision===true;
}

/**
 * 3ced1040 — the LIFECYCLE dates an `employment.info.updated` leg may carry and still be undone from
 * Employment History. Only the confirmation pair, and only because Confirmation is now a comparison kind:
 * a Confirmation that could not be rolled back would be the ONE comparison movement with no way to
 * correct a mistake, which is the opposite of what "behave like Promotion" asked for.
 *
 * `finalConfirmationDate` is here because setEmploymentInfo DERIVES it on the same save and so lists it in
 * the event's own `fields`; it is never restored directly — putting the confirmation date back re-derives
 * it, which is also what keeps it consistent with an extended probation date this movement never touched.
 *
 * Resignation and the date-only movements have their own scoped inverse fields below. Derived dates
 * are recomputed by their existing owner rather than directly overwritten during a correction.
 */
const REVERSIBLE_INFO_DATE_FIELDS: readonly string[] = ['confirmationDate', 'finalConfirmationDate'];
/** 2260a06b — what a comparison movement's info leg writes for the Employee Type end dates. */
const MOVEMENT_INFO_END_DATE_FIELDS: readonly string[] = ['contractStartDate', 'contractEndDate', 'internshipEndDate', 'provisionalEndOn'];

/**
 * b7b22514 — dates that are reversible ONLY on the movement kind that owns them.
 *
 * The current-company Join Date rides on the Entity Transfer's info leg beside the flat columns, and
 * reverseLegTx restores it there — so without it allowed, `infoLegIsFlatOnly` sees a date it does not
 * recognise and quietly makes every Entity Transfer uncorrectable. That is this list's failure mode: not
 * an error, an absent button.
 *
 * BUT IT MUST NOT BE ALLOWED KIND-BLIND. `joinDate` is also what the EXISTING `joinDateChange` movement
 * writes (case 'joinDateChange' calls the same setEmploymentInfo, producing the same
 * `employment.info.updated` with `joinDate` in its fields). Naming it unconditionally above therefore
 * made a movement this item never touched roll-back-able for the first time — precisely what the comment
 * on REVERSIBLE_INFO_DATE_FIELDS says is deliberately out of scope: "the two join dates are moved by
 * kinds that are NOT comparison kinds ... each is maintained on its own screen with its own gates."
 * Widening a correction gate is not a side effect an Entity Transfer gets to have.
 */
const KIND_SCOPED_INFO_DATE_FIELDS: Readonly<Record<string, readonly string[]>> = {
  probationExtension: ['extendedConfirmationDate','finalConfirmationDate'],
  joinDateChange: ['joinDate'],
  // The date owner also moves a company Join Date still synchronised with the Group Join Date.
  groupJoinDateCorrection: ['hiredOn','joinDate'],
  resignation: ['tenderResignationDate','resignationDate','lastWorkingDate'],
  entityTransfer: ['joinDate'],
  // 646355e5 — the exit-dates leg applyTerminationTx writes beside the termination itself. 7da649d3 rev 2 — it
  // also writes the Resignation Date (the termination's effective date, payroll's last day).
  termination: ['lastWorkingDate','tenderResignationDate','resignationDate'],
};

/** A flat-column leg is undone field by field, and since 3ced1040 so is the confirmation date a
 *  Confirmation movement writes alongside it. Any OTHER lifecycle date on the leg puts the whole movement
 *  out of correction's reach (see REVERSIBLE_INFO_DATE_FIELDS) — unless this movement's own kind claims
 *  it (see KIND_SCOPED_INFO_DATE_FIELDS). */
function infoLegIsFlatOnly(e: RawEvent, kind: string): boolean {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const fields: string[] = Array.isArray((e.payload as any)?.fields) ? (e.payload as any).fields : [];
  const kindScoped = KIND_SCOPED_INFO_DATE_FIELDS[kind] ?? [];
  if (['probationExtension','joinDateChange','groupJoinDateCorrection'].includes(kind)) {
    const before=(e.payload as {before?:Record<string,unknown>}|null)?.before;
    const after=(e.payload as {after?:Record<string,unknown>}|null)?.after;
    const owned=KIND_SCOPED_INFO_DATE_FIELDS[kind].filter(field=>field!=='finalConfirmationDate');
    if(!owned.some(field=>fields.includes(field))||!before||!after||owned.some(field=>fields.includes(field)&&(!Object.hasOwn(before,field)||!Object.hasOwn(after,field))))return false;
    if(kind==='groupJoinDateCorrection'&&(typeof before.hiredOn!=='string'||!isCalendarDate(before.hiredOn)))return false;
  }
  return fields.every(
    (f) =>
      (MOVEMENT_FLAT_FIELDS as readonly string[]).includes(f) ||
      (MOVEMENT_EMPLOYMENT_PERIOD_FIELDS as readonly string[]).includes(f) ||
      REVERSIBLE_INFO_DATE_FIELDS.includes(f) ||
      // 2260a06b — the Employee Type end dates only the comparison info leg writes under a movement tag (custom
      // type codes included), restored field by field in reverseLegTx.
      MOVEMENT_INFO_END_DATE_FIELDS.includes(f) ||
      kindScoped.includes(f),
  );
}

/** Presentation of a voluntary exit does not change the writer that owns its inverse. */
function recordedMovementKind(row: ProjectedRow, group: RawEvent[]): string {
  return row.kind === 'resignation' && group.some(event => event.eventType === 'employment.terminated')
    ? 'termination' : row.kind==='blacklistCleared' && group.some(event=>event.eventType==='employment.blacklist.cleared') ? 'blacklist' : row.kind;
}

type Correctability = { canReverse: boolean; canEdit: boolean; stateChanging: boolean };

/** Whether this movement can be rolled back, and whether it can be corrected in place. `isLatest` is the
 *  in-place rule: an edit replays through the SAME writers, and those act on the OPEN dated row, so a
 *  state-changing movement can only be corrected while it is still the most recent one. */
function correctabilityOf(row: ProjectedRow, group: RawEvent[], isLatest: boolean, behaviour:string|null): Correctability {
  // Board 8753bcbc — a historical record of any type (a Termination or an Entity Transfer included) wrote nothing but
  // itself, so it is always deleted on its own and never edited: a wrong one is deleted and imported again.
  if (row.historicalImport) return { canReverse: !row.reversed, canEdit: false, stateChanging: false };
  const stateChanging = group.some((e) => eventChangesMovementState(e));
  if (!group.length || !behaviour) return { canReverse: false, canEdit: false, stateChanging };
  if (row.history) return { canReverse: !row.reversed, canEdit: !row.reversed && behaviour === 'entityTransfer', stateChanging };
  // Board 511aa74a — a Rehired event created an employment; only its own Roll Back (core/rehire.ts) can undo it.
  if (behaviour === 'rehire') return { canReverse: false, canEdit: false, stateChanging };
  if (isContractPostingMovementKind(behaviour)||group.some(event=>!!(event.payload as {movement?:MovementTag}|null)?.movement?.contractPostingId)) return {canReverse:false,canEdit:false,stateChanging};
  // 1d58019a Step 2 (ADR-0166) — a Termination row must BE a termination in the ledger: its own
  // employment.terminated leg, or the scheduled intent. Since a tenant's own type may carry the Termination
  // behaviour, a type re-pointed around the service after use (the service locks a used type's behaviour)
  // would otherwise make, say, a recorded Secondment correctable as an exit. Such a row stays visible and
  // gets no correction authority, exactly as an unresolvable behaviour gets none.
  if (behaviour === 'termination' && !group.some((e) => e.eventType === 'employment.terminated' || e.eventType === 'employment.movement.scheduled')) {
    return { canReverse: false, canEdit: false, stateChanging };
  }
  const ownedDateField:Record<string,string>={probationExtension:'extendedConfirmationDate',joinDateChange:'joinDate',groupJoinDateCorrection:'hiredOn'};
  if(ownedDateField[behaviour]&&!group.some(event=>event.eventType==='employment.info.updated'&&((event.payload as {fields?:string[]}|null)?.fields??[]).includes(ownedDateField[behaviour])))return {canReverse:false,canEdit:false,stateChanging};
  if(behaviour==='blacklist'&&!group.some(event=>['employment.blacklisted','employment.blacklist.cleared'].includes(event.eventType)))return {canReverse:false,canEdit:false,stateChanging};
  const supported = group.every(
    (e) =>
      REVERSIBLE_EVENT_TYPES.has(e.eventType) &&
      (e.eventType !== 'employment.info.updated' || infoLegIsFlatOnly(e, behaviour)),
  );
  const canReverse = supported && !row.reversed;
  const canEdit = canReverse && (!stateChanging || ((isComparisonKind(behaviour) || ['resignation','termination','probationExtension','joinDateChange','groupJoinDateCorrection','blacklist'].includes(behaviour)) && isLatest));
  return { canReverse, canEdit, stateChanging };
}

/** The end of the sequence span of the LAST non-reversed, state-changing movement — the only one an edit
 *  may replay in place. -1 when there is none. */
function latestStateChangingSpanEnd(events: RawEvent[], rows: ProjectedRow[]): number {
  let end = -1;
  for (const r of rows) {
    // 7da649d3 — a pending exit carries its dates leg already, but it is still not in force: an earlier
    // movement stays the one an edit replays in place, as for every other pending movement.
    if (r.scheduled && !r.appliedAt) continue;
    const g = groupEventsOf(events, r);
    if (r.reversed || !g.some((e) => eventChangesMovementState(e))) continue;
    end = Math.max(end, ...g.map((e) => e.sequence));
  }
  return end;
}

/**
 * r78c — the value of a flat (non-effective-dated) `employment` column as of an event, replayed from the
 * `employment.info.updated` before/after diffs. Same shape and same reasoning as gradeIdAtSequence: the
 * column itself holds only TODAY's value, so an as-of read has to come from the ledger. Events that did
 * not write this field are skipped, so an unrelated Employment Dates save never disturbs the replay.
 * Falls back to the earliest recorded `before`, then to the current column (an employment whose division
 * was never edited has held the same value throughout).
 */
function flatValueAtSequence(
  infoEvents: RawEvent[],
  field: MovementFlatField,
  bound: number,
  currentValue: string | null,
): string | null {
  let v: string | null | undefined;
  let firstBefore: string | null | undefined;
  for (const e of infoEvents) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const p = (e.payload ?? {}) as Record<string, any>;
    const fields: string[] = Array.isArray(p.fields) ? p.fields : [];
    if (!fields.includes(field)) continue;
    if (firstBefore === undefined) firstBefore = ((p.before ?? {})[field] as string | null) ?? null;
    if (e.sequence <= bound) v = ((p.after ?? {})[field] as string | null) ?? null;
  }
  if (v !== undefined) return v;
  if (firstBefore !== undefined) return firstBefore;
  return currentValue;
}

/**
 * b7b22514 — the legal entity in force just before/at an event, replayed from
 * `employment.company.transferred` the way `gradeIdAtSequence` replays job grade and for the identical
 * reason: `employment.company_id` is a FLAT column with no dated history, so as-of reconstruction can only
 * come from the ledger.
 *
 * BEFORE THIS, EVERY HISTORY ROW SHOWED TODAY'S COMPANY. That was true while nothing could change it —
 * placementColumnsTx said so in as many words. The moment a company can move, a live read makes the whole
 * Company column a lie in the one case it finally matters: an employee who transferred in March would show
 * the NEW entity against their 2019 promotion, and the transfer row itself would show the same name on both
 * sides of a grid whose entire purpose is to name the two.
 *
 * `bound` is the row's sequence; `inclusive` includes the bound event itself (the After side). An
 * employment that never transferred has no events here and falls through to the current id — byte-identical
 * to the old behaviour for every existing record.
 */
/** Board 154511c4 — the employee's dated company was rewritten in place (a history movement, or a company
 * correction applied from the join date): read the company from the dated version, not the sequence replay. */
// Board 4604dccc — and any correction dated before the day it was made (`dated`): its company holds only over its own period.
const hasDatedCompanyHistory = (events: RawEvent[]): boolean =>
  events.some((e) => e.eventType === MOVEMENT_HISTORY_EVENT || (e.eventType === 'employment.information.corrected' && ((e.payload as { fromJoinDate?: boolean } | null)?.fromJoinDate === true || ((e.payload as { dated?: boolean; source?: string } | null)?.dated === true && (e.payload as { source?: string }).source !== 'direct-superior'))));

const isCompanyReplayEvent = (e: RawEvent): boolean =>
  e.eventType === 'employment.information.corrected' ||
  e.eventType === 'employment.company.transferred' ||
  e.eventType === 'employment.company.transfer.reverted';

function companyIdAtSequence(
  companyEvents: RawEvent[],
  bound: number,
  inclusive: boolean,
  currentCompanyId: string,
): string {
  let c: string | undefined;
  for (const e of companyEvents) {
    if (inclusive ? e.sequence <= bound : e.sequence < bound) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      c = (((e.payload ?? {}) as any).after?.companyId as string | undefined) ?? c;
    }
  }
  if (c !== undefined) return c;
  // Before the FIRST transfer the employee was in that transfer's `before` company — the same
  // walk-back-off-the-earliest-event rule the grade replay uses.
  const first = companyEvents[0];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const beforeId = first ? (((first.payload ?? {}) as any).before?.companyId as string | undefined) : undefined;
  return beforeId ?? currentCompanyId;
}

/** Legal-entity id → name, for every company this employment has ever been in (one query, not one per row). */
async function companyNamesTx(tx: Tx, ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map();
  const rows = await tx
    .select({ id: company.id, name: company.legalName })
    .from(company)
    .where(inArray(company.id, unique));
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** The company ids an employment has ever held: today's, plus both sides of every transfer it recorded. */
function companyIdsInPlay(companyEvents: RawEvent[], currentCompanyId: string): string[] {
  const ids = [currentCompanyId];
  for (const e of companyEvents) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const p = (e.payload ?? {}) as any;
    if (p.before?.companyId) ids.push(p.before.companyId as string);
    if (p.after?.companyId) ids.push(p.after.companyId as string);
  }
  return ids;
}

/** The same starting interval used by hire correction. Same-day replaced rows cover no day. */
function startingAssignment<T extends { validFrom: string; validTo: string | null }>(rows: T[]): T | null {
  return rows.find((row) => row.validTo === null || row.validFrom < row.validTo) ?? null;
}

/** The dated version a history row shows: the one in force on its date, or, for an exit, the one that exit closed. */
function versionShownOn<T extends ExitVersion>(versions: readonly T[], asOf: string, exit?: { sequence: number; events: RawEvent[] }): T | null {
  return exit
    ? movementExitVersion(versions, asOf, exit.sequence, exit.events)
    : versions.filter((v) => v.validFrom <= asOf && (v.validTo == null || v.validTo > asOf)).pop() ?? null;
}

/**
 * r78c — the placement columns every history row shows (Company, Division, Department, Job Title, Basic),
 * loaded ONCE for the whole employment and resolved per row in memory. Deliberately not per-row queries:
 * the history is rendered whole, and one round trip per row per column is how a timeline screen becomes a
 * slow one.
 *
 * b7b22514 — COMPANY IS NOW REPLAYED, not read live. It used to be the one column with no dated history
 * ("an employment holds one company_id"), so every row showed the current legal name. Entity Transfer makes
 * that false: the column is still flat, but the ledger now records its moves, so it is reconstructed from
 * the events exactly as `division` already is (companyIdAtSequence). Employments that never transferred are
 * unaffected — no events, so the replay returns the current id.
 */
async function placementColumnsTx(tx: Tx, employmentId: string, companyId: string, events: RawEvent[]) {
  const companyEvents = events.filter(isCompanyReplayEvent);
  const versionEvents = exitVersionEventsOf(events);
  // Board 154511c4 — a history movement rewrites the dated company of the period before its date, which the
  // sequence replay cannot see (it is recorded later than the movements it precedes). For an employee with one,
  // the company comes from the dated assignment version, like Department and Position already do.
  const datedCompany = hasDatedCompanyHistory(events);

  const asgRows = await tx
    .select({
      id: assignment.id,
      validFrom: assignment.validFrom,
      validTo: assignment.validTo,
      companyId: assignment.companyId,
      department: department.name,
      position: position.title,
    })
    .from(assignment)
    .leftJoin(department, eq(department.id, assignment.departmentId))
    .leftJoin(position, eq(position.id, assignment.positionId))
    .where(and(eq(assignment.employmentId, employmentId), isNull(assignment.supersededAt)))
    .orderBy(asc(assignment.validFrom));

  const compRows = await tx
    .select({
      validFrom: compensation.validFrom,
      validTo: compensation.validTo,
      basicSalary: compensation.basicSalary,
      currency: compensation.currency,
    })
    .from(compensation)
    .where(and(eq(compensation.employmentId, employmentId), isNull(compensation.supersededAt)))
    .orderBy(asc(compensation.validFrom));

  const [empRow] = await tx
    .select({ orgDivision: employment.orgDivision, orgSection: employment.orgSection })
    .from(employment)
    .where(eq(employment.id, employmentId))
    .limit(1);

  const infoEvents = events.filter((e) => e.eventType === 'employment.info.updated');

  const hireAssignment = startingAssignment(asgRows);
  const datedCompanyIds = datedCompany ? asgRows.map((a) => a.companyId) : [hireAssignment?.companyId];
  const companyNames = await companyNamesTx(tx, [
    ...companyIdsInPlay(companyEvents, companyId), ...datedCompanyIds.filter((id): id is string => !!id),
  ]);

  return (eventDate: string, seqBound: number, exitSequence?: number, atHire = false) => {
    const asOf = (atHire ? hireAssignment?.validFrom : undefined) ?? eventDate;
    const asg = atHire ? hireAssignment
      : versionShownOn(asgRows, asOf, exitSequence === undefined ? undefined : { sequence: exitSequence, events: versionEvents });
    const comp = compRows.filter((c) => c.validFrom <= asOf && (c.validTo == null || c.validTo > asOf)).pop() ?? null;
    return {
      company: companyNames.get((atHire || datedCompany ? asg?.companyId : null) ?? companyIdAtSequence(companyEvents, seqBound, true, companyId)) ?? null,
      division: flatValueAtSequence(infoEvents, 'orgDivision', seqBound, empRow?.orgDivision ?? null),
      // e6a144d4 — the same flat-column replay as `division` one line up; `orgSection` is already in
      // MOVEMENT_FLAT_FIELDS, so a movement that moved Section has the before/after in its own event.
      section: flatValueAtSequence(infoEvents, 'orgSection', seqBound, empRow?.orgSection ?? null),
      department: asg?.department ?? null,
      jobTitle: asg?.position ?? null,
      basic: comp ? `${comp.currency} ${comp.basicSalary}` : null,
      // e6a144d4 — the two halves of `basic`, unjoined. See MovementHistoryRow: the export needs the
      // amount bare or the spreadsheet cell is text.
      currency: comp?.currency ?? null,
      basicAmount: comp?.basicSalary ?? null,
    };
  };
}

/**
 * Board 4604dccc — every applied, not rolled-back movement with the values it recorded changing "from" and "to",
 * oldest first. The information-only correction reads it to refuse a correction that contradicts a later
 * movement's recorded Before values, and to list the records its review shows. The caller holds the employee's
 * maintain authority; this reads only the employee's own ledger (one projection, no per-row query).
 */
export type RecordedMovementChange={id:string;kind:string;label:string|null;effectiveDate:string;history:boolean;fields:string[];before:Record<string,string|null|undefined>;after:Record<string,string|null|undefined>};
export async function recordedMovementChangesTx(tx:Tx,tenantId:string,employmentId:string):Promise<RecordedMovementChange[]>{
  const {events,rows,statusOf,resolvedTypes}=await projectRows(tx,tenantId,employmentId);
  const out:RecordedMovementChange[]=[];
  for(const r of rows){
    if(r.reversed||r.historicalImport||statusOf(r)!=='applied')continue;
    const before:Record<string,string|null|undefined>={},after:Record<string,string|null|undefined>={},fields=new Set<string>();
    const set=(f:string,b:unknown,a:unknown,known=true)=>{fields.add(f);if(known)before[f]=(b??null) as string|null;after[f]=(a??null) as string|null;};
    for(const e of [...groupEventsOf(events,r)].sort((x,y)=>x.sequence-y.sequence)){
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const p=(e.payload??{}) as Record<string,any>;
      if(e.eventType==='employment.assignment.changed'&&p.before&&p.after){for(const f of ['companyId','departmentId','positionId','businessUnitId','locationId','employmentType'])if(f in p.after&&p.after[f]!==p.before[f])set(f,p.before[f],p.after[f]);}
      else if(e.eventType==='assignment.transferred'){for(const f of ['departmentId','locationId'])if(p.to?.[f]!==p.from?.[f])set(f,p.from?.[f],p.to?.[f]);}
      else if(e.eventType==='employment.company.transferred'){if(p.after?.companyId!==p.before?.companyId)set('companyId',p.before?.companyId,p.after?.companyId);}
      else if(e.eventType==='employment.info.updated'){for(const f of Array.isArray(p.fields)?p.fields:[])set(f,p.before?.[f],p.after?.[f]);}
      else if(isReportingMovementLeg(e)&&r.kind!=='hired'){
        set('managerEmploymentId',p.previousManagerEmploymentId,p.managerEmploymentId,Object.hasOwn(p,'previousManagerEmploymentId'));
      }
      else if(e.eventType===MOVEMENT_HISTORY_EVENT){for(const f of Array.isArray(p.fields)?p.fields:[])set(f,p.before?.[f],p.after?.[f]);}
    }
    out.push({id:r.id,kind:r.kind,label:resolvedTypes.get(r.kind)?.label??null,effectiveDate:r.effectiveDate,history:!!r.history,fields:[...fields],before,after});
  }
  return out;
}

/** Minimal promotion fact for authorized workflow consumers. Uses the same reversal,
 * scheduling and custom-event classification as Employment History; never returns pay. */
export async function lastAppliedPromotionOnTx(tx: Tx, tenantId: string, employmentId: string): Promise<{known:boolean;date:string|null}> {
  const [access] = await tx.execute<{allowed:boolean}>(sql`select app.can_see_employment(${employmentId}::uuid) as allowed`);
  if (!access?.allowed) return {known:false,date:null};
  const {rows,statusOf} = await projectRows(tx,tenantId,employmentId);
  const custom = await tx.select({code:movementEventType.code}).from(movementEventType)
    .where(and(eq(movementEventType.tenantId,tenantId),eq(movementEventType.behaviourKind,'promotion')));
  const kinds = new Set(['promotion',...custom.map(r=>r.code)]);
  const dates = rows.filter(r=>kinds.has(r.kind)&&statusOf(r)==='applied').map(r=>r.effectiveDate).sort();
  return {known:true,date:dates.at(-1)??null};
}

/** Minimal canonical facts for a real, tenant-bound maintenance worker. A scheduled
 * intent remains pending even after its date arrives if application failed. Advisory
 * review decisions are not effective employment changes and cannot trigger letters. */
export type MovementAutomationFact={
 movementId:string;kind:'confirmation'|'promotion';effectiveDate:string;status:MovementStatus;
 sourceEventId:string|null;sourceSequence:number|null;
};
export async function movementAutomationFactsTx(tx:Tx,input:{tenantId:string;companyId:string;employmentId:string;today?:string}):Promise<MovementAutomationFact[]>{
 const [authority]=await tx.execute<{ok:boolean}>(sql`select app.current_tenant_id()=${input.tenantId}::uuid and app.current_user_id() is null and app.access_workforce_storage_owner() as ok`);
 if(authority?.ok!==true)throw Error('Movement automation facts require a tenant-bound maintenance connection.');
 if(input.today&&!isCalendarDate(input.today))throw Error('Invalid movement automation date.');
 const [subject]=await tx.select({id:employment.id}).from(employment).where(and(eq(employment.id,input.employmentId),eq(employment.tenantId,input.tenantId),eq(employment.companyId,input.companyId)));
 if(!subject)return [];
 const {rows,events,statusOf,resolvedTypes}=await projectRows(tx,input.tenantId,input.employmentId,input.today);
 const eventById=new Map(events.map(event=>[event.id,event])),applications=new Map<string,RawEvent>();
 for(const event of events){if(event.eventType!=='employment.movement.applied'||!event.payload||typeof event.payload!=='object'||Array.isArray(event.payload))continue;const scheduledId=Reflect.get(event.payload,'scheduledId');if(typeof scheduledId==='string')applications.set(scheduledId,event);}
 return rows.flatMap(row=>{
  // Board 8753bcbc — no letter is prepared for a historical record: the promotion or confirmation happened elsewhere.
  if(row.historicalImport)return [];
  const kind=resolvedTypes.get(row.kind)?.behaviourKind,recorded=eventById.get(row.id);
  if((kind!=='confirmation'&&kind!=='promotion')||!recorded||recorded.eventType==='employment-review.decided')return [];
  const source=row.scheduled?applications.get(row.id):recorded;
  return [{movementId:row.id,kind,effectiveDate:row.effectiveDate,status:statusOf(row),sourceEventId:source?.id??null,sourceSequence:source?.sequence??null}];
 });
}

/** Read-side correction overlay only. Existing effective-dated payroll/report reconstruction is untouched. */
async function personnelCorrectionViewTx(tx:Tx,tenantId:string,employmentId:string,events:RawEvent[],allRows:ProjectedRow[]){
 // Board 8753bcbc — a correction of the employee's information never decorates a historical record.
 const rows=allRows.filter(row=>!row.historicalImport);
 const correctionIds=events.filter(event=>event.eventType==='employment.information.corrected').map(event=>event.id);
 const dates=correctionIds.length
  ? await tx.select({id:domainEvent.id,date:alignedInformationDateSql()}).from(domainEvent)
   .where(and(eq(domainEvent.tenantId,tenantId),eq(domainEvent.subjectEmploymentId,employmentId),inArray(domainEvent.id,correctionIds)))
  : [];
 const dateById=new Map(dates.filter(row=>row.date!==null).map(row=>[row.id,row.date]));
 const hasCorrections=correctionIds.length>0;
 const firstSequenceByGroup=new Map<string,number>();
 if(hasCorrections){
  for(const event of events){
   const groupId=tagOf(event)?.groupId;
   if(!groupId)continue;
   const first=firstSequenceByGroup.get(groupId);
   if(first===undefined||event.sequence<first)firstSequenceByGroup.set(groupId,event.sequence);
  }
 }
 const beforeRows=hasCorrections
  ? rows.filter(row=>row.kind!=='hired').map(row=>{
   const first=row.groupId?firstSequenceByGroup.get(row.groupId):undefined;
   const exit = groupEventsOf(events, row).some(event => event.eventType === 'employment.terminated');
   return {...row,id:row.id+':before',effectiveDate:exit?row.effectiveDate:dayBefore(row.effectiveDate),groupId:null,scheduled:false,appliedAt:null,sequence:Math.min(row.sequence,first??row.sequence)-.5};
  })
  : [];
 const effectiveEvents=dateById.size
  ? events.map(event=>dateById.has(event.id)
   ? {...event,payload:withAlignedInformationDate(event.payload,dateById.get(event.id))}
   : event)
  : events;
 const corrections=personnelInformationCorrections(effectiveEvents,[...rows,...beforeRows]);
 const companyIds=new Set<string>(),gradeIds=new Set<string>();
 for(const list of corrections.values())for(const item of list){if(item.values.companyId)companyIds.add(item.values.companyId);if(item.values.gradeId)gradeIds.add(item.values.gradeId);}
 const companies=companyIds.size?await tx.select({id:company.id,name:company.legalName}).from(company).where(inArray(company.id,[...companyIds])):[];
 const grades=gradeIds.size?await tx.select({id:jobGrade.id,name:jobGrade.name}).from(jobGrade).where(inArray(jobGrade.id,[...gradeIds])):[];
 const companyLabels=new Map(companies.map(row=>[row.id,row.name])),gradeLabels=new Map(grades.map(row=>[row.id,row.name]));
 return {corrections,effectiveEvents,apply:(id:string,snapshot:MovementSnapshot)=>{
  const after={...snapshot};
  for(const item of corrections.get(id)??[]){if(item.needsReview)continue;
   if('companyId'in item.values&&!hasDatedCompanyHistory(events))after.company=item.values.companyId?companyLabels.get(item.values.companyId)??null:null;
   if('gradeId'in item.values)after.grade=item.values.gradeId?gradeLabels.get(item.values.gradeId)??null:null;
   if('employmentType'in item.values)after.employmentType=item.values.employmentType??null;
   if('hiredOn'in item.values)after.groupJoinDate=item.values.hiredOn??null;
   if('joinDate'in item.values)after.joinDate=item.values.joinDate??null;
  }return after;
 }};
}

/** Board ba3d0460 — true when this employment period was started by a (live) Rehired event. */
function startedByRehire(rows: readonly Pick<ProjectedRow, 'kind' | 'reversed'>[]): boolean {
  return rows.some(row => row.kind === 'rehire' && !row.reversed);
}

/** Board 511aa74a — the previous period a Rehired event names (core/rehire.ts writes both keys). */
function rehiredFromOf(payload: unknown): { employmentId: string; employeeCode: string | null } | null {
  const p = (payload ?? {}) as { fromEmploymentId?: unknown; previousEmployeeCode?: unknown };
  return typeof p.fromEmploymentId === 'string'
    ? { employmentId: p.fromEmploymentId, employeeCode: typeof p.previousEmployeeCode === 'string' ? p.previousEmployeeCode : null }
    : null;
}

/** The Employment History list — a Hired-first, date-ascending projection over the event ledger. */
export async function movementHistory(ctx: SessionContext, employmentId: string): Promise<MovementHistoryRow[]> {
  return (await readWorkforceMovementHistory(ctx,employmentId)).movements;
}

export async function movementHistoryWithTypes(ctx:SessionContext,employmentId:string,options:{includeResignation?:boolean;includeRecordChanges?:boolean}={}){
  const {movements,catalogue,resignation,recordChanges}=await readWorkforceMovementHistory(ctx,employmentId,options.includeResignation,options.includeRecordChanges);
  return {movements,movementTypes:movementEventTypeChoices(catalogue),resignation,recordChanges};
}

function readWorkforceMovementHistory(ctx:SessionContext,employmentId:string,includeResignation=false,includeRecordChanges=false){
  // Read authority, events and payroll affordances from one Personnel snapshot.
  // Caller-owned transactions still use movementHistoryTx and its command barrier.
  return withPersonnelRead(ctx, async tx => {
    const [row] = await tx.execute<{ allowed: boolean }>(
      sql`select ${workforceEmploymentPredicate(sql`${employmentId}::uuid`)} as allowed`,
    );
    if (!row?.allowed) throw new WorkforceAccessError();
    return projectMovementHistoryTx(tx, ctx, employmentId, includeResignation, includeRecordChanges);
  });
}

/**
 * What the Correct hire details form reads. It names every later record that will show a corrected value: those with job
 * details of their own, and those that show the ones in force on their date. Rolled back and superseded records are left
 * out, and so are historical ones, which show no job details.
 */
export function hireCorrectionFormView(ctx: SessionContext, employmentId: string): Promise<HireCorrectionView> {
  return withTenant(ctx, async (tx) => {
    const { events, rows, statusOf } = await projectRows(tx, ctx.tenantId, employmentId);
    const versionEvents = exitVersionEventsOf(events);
    const records = rows.flatMap((row): HireCorrectionHistoryRecord[] => {
      const status = statusOf(row);
      if (row.kind === 'hired' || row.historicalImport || status === 'reversed' || status === 'superseded') return [];
      const ended = groupEventsOf(events, row).find((event) => event.eventType === 'employment.terminated');
      const exit = ended && { sequence: ended.sequence, events: versionEvents };
      return [{ id: row.id, kind: row.kind, effectiveDate: row.effectiveDate, sets: status === 'pending' ? row.fields : [], reads: (versions) => versionShownOn(versions, row.effectiveDate, exit) }];
    });
    return hireCorrectionViewTx(tx, ctx, employmentId, records);
  });
}

async function assertOwnMovementEmploymentTx(tx:Tx,ctx:SessionContext,employmentId:string){
  const [row]=await tx.select({id:employment.id}).from(employment).where(and(
    eq(employment.id,employmentId),eq(employment.tenantId,ctx.tenantId),isNull(employment.voidedAt),
    eq(employment.personId,ctx.personId??'00000000-0000-0000-0000-000000000000'),ownPersonPredicate(ctx),
  ));
  if(!row)throw new WorkforceAccessError();
}

export function ownMovementHistory(ctx:SessionContext,employmentId:string):Promise<MovementHistoryRow[]>{
  return withTenant(ctx,tx=>ownMovementHistoryTx(tx,ctx,employmentId));
}

export async function ownMovementHistoryTx(tx:Tx,ctx:SessionContext,employmentId:string):Promise<MovementHistoryRow[]>{
  await assertOwnMovementEmploymentTx(tx,ctx,employmentId);
  return (await projectMovementHistoryTx(tx,ctx,employmentId)).movements;
}

/** Explicit owner read seam for a caller-held scoped report snapshot. */
export async function movementHistoryTx(tx: Tx, ctx: SessionContext, employmentId: string): Promise<MovementHistoryRow[]> {
  await assertWorkforceEmploymentTx(tx,ctx,employmentId,'view');
  return (await projectMovementHistoryTx(tx,ctx,employmentId)).movements;
}

/** Board 8753bcbc — one historical record as Employment History lists it: its type, dates and remarks. Every column that
 *  would state the employee's placement or pay on that date is empty, because the record says nothing about them. */
function historicalHistoryRow(r: ProjectedRow, historicalImport: HistoricalImportMark): MovementHistoryRow {
  const { canEdit, canReverse } = correctabilityOf(r, [], false, null);
  return {
    id: r.id, recordedAt: r.occurredAt?.toISOString() ?? null, sortSequence: r.sequence, informationCorrections: [], kind: r.kind,
    effectiveDate: r.effectiveDate, entryDate: r.occurredAt ? dateOf(r.occurredAt) : null, status: r.reversed ? 'reversed' : 'applied',
    endDate: r.endDate, remarks: r.remarks, reversed: r.reversed, correctionKind: r.kind, canEdit, canReverse, orderConflict: false,
    payrollLocked: false, payrollClosedPeriods: [], payrollWarning: false,
    company: null, division: null, department: null, jobTitle: null, basic: null, section: null, currency: null, basicAmount: null,
    hireCorrection: null, recordedExit: null, recordedResignation: null, recordOnly: true, historicalImport,
  };
}

async function projectMovementHistoryTx(tx:Tx,ctx:SessionContext,employmentId:string,includeResignation=false,includeRecordChanges=false){
    const projection = await projectRows(tx, ctx.tenantId, employmentId);
    const { emp, events, rows, statusOf, resolvedTypes, catalogue } = projection;
    // 66a63bd6 — the two payroll period sets come from core/comp.ts, so the per-row affordance runs the
    // SAME rule the service refuses on (the Basic Salary card's precedent).
    const { closed, processed } = await movementPayrollPeriodsTx(tx, employmentId);
    const placementAt = await placementColumnsTx(tx, employmentId, emp.companyId, events);
    // c063eea9 — one trace, resolved once, worn by the Hired row only.
    const hireTrace = await hireCorrectionTraceTx(
      tx,
      events.filter((e) => e.eventType === HIRE_CORRECTED_EVENT),
    );
    const correctionView=await personnelCorrectionViewTx(tx,ctx.tenantId,employmentId,events,rows);
    const eventsById = new Map<string, RawEvent>();
    const eventsByGroup = new Map<string, RawEvent[]>();
    for (const event of events) {
      eventsById.set(event.id, event);
      const groupId = tagOf(event)?.groupId;
      if (!groupId) continue;
      const group = eventsByGroup.get(groupId);
      if (group) group.push(event);
      else eventsByGroup.set(groupId, [event]);
    }
    const latestHireSalary=[...events].reverse().map(event=>event.eventType===HIRE_CORRECTED_EVENT?(event.payload as {salaryCorrection?:{replacementId?:string;validFrom?:string;until?:string|null}})?.salaryCorrection:null).find(value=>typeof value?.replacementId==='string');
    const salaryIds=[...new Set([...events.filter(event=>event.eventType==='compensation.set').map(event=>event.aggregateId),...(latestHireSalary?.replacementId?[latestHireSalary.replacementId]:[])])];
    const salaryValues=salaryIds.length?await tx.select({id:compensation.id,amount:compensation.basicSalary,currency:compensation.currency}).from(compensation).where(inArray(compensation.id,salaryIds)):[];
    const salaryValueById=new Map(salaryValues.map(value=>[value.id,`${value.currency} ${value.amount}`]));
    const dateConflicts=movementDateConflicts(rows,events);
    const reportingReferences = reportingReferencesByEvent(events);
    const superiorByRow = new Map<string, SuperiorReferences>();
    for (const row of rows) {
      const primary = eventsById.get(row.id);
      const group = row.groupId ? eventsByGroup.get(row.groupId) ?? [] : primary ? [primary] : [];
      if (resolvedTypes.get(recordedMovementKind(row, group))?.behaviourKind !== 'reportingLineChange') continue;
      const reference = [...group].reverse().map(event => reportingReferences.get(event.id)).find(Boolean);
      if (reference) superiorByRow.set(row.id, reference);
    }
    // Board 0eb763ed — every other event shows the Direct Superior in force on its date (kept with its own date, never
    // merged into the event): one read of this employee's administrative lines, names resolved with the change labels.
    const managerLines = await tx.select({ managerEmploymentId: reportingLine.managerEmploymentId, validFrom: reportingLine.validFrom, validTo: reportingLine.validTo })
      .from(reportingLine).where(and(eq(reportingLine.tenantId, ctx.tenantId), eq(reportingLine.subordinateEmploymentId, employmentId),
        eq(reportingLine.lineType, 'administrative'), isNull(reportingLine.supersededAt), sql`(${reportingLine.validTo} is null or ${reportingLine.validTo} > ${reportingLine.validFrom})`))
      .orderBy(asc(reportingLine.validFrom)).limit(MOVEMENT_HISTORY_SUPERIOR_LINES);
    const superiorOn = (date: string) => managerLines.find(line => line.validFrom <= date && (!line.validTo || line.validTo > date));
    const superiorLabels = await superiorChangeLabelsTx(tx, ctx.tenantId, [...superiorByRow.values(), ...managerLines.map(line => ({ before: line.managerEmploymentId, after: null }))]);
    const superiorLines = superiorByRow.size ? await directSuperiorLinesTx(tx, ctx.tenantId, employmentId) : [];
    // Board ba3d0460 — a period that began with a Rehired event: its Hired row is not the person's First Hired.
    const rehiredPeriod = startedByRehire(rows);
    const replaced = movementReplacementsOf(events);
    const movements: MovementHistoryRow[] = rows.map((r) => {
      if (r.historicalImport) return { ...historicalHistoryRow(r, r.historicalImport), ...(r.reversed&&replaced.rows.has(r.id)?{replacedBy:replaced.rows.get(r.id)!}:{}) };
      const primaryEvent = eventsById.get(r.id);
      const g = r.groupId ? eventsByGroup.get(r.groupId) ?? [] : primaryEvent ? [primaryEvent] : [];
      const spanEnd = g.length ? Math.max(...g.map((e) => e.sequence)) : -1;
      const status = statusOf(r);
      // 646355e5 — older events are editable too: the correction steps back over the later movements and
      // replays them (editMovementEvent). The service names any later event that blocks the replay.
      const c = correctabilityOf(r, g, true, resolvedTypes.get(recordedMovementKind(r, g))?.behaviourKind??null);
      // 941c9dac — a SUPERSEDED movement is terminal: it never applied and never will, so there is
      // nothing to cancel and nothing to replay. Editing one would also be a trap — the values HR typed
      // are precisely the ones another movement has already overridden.
      const terminal = status === 'superseded';
      const cancellableConflict=terminal&&r.scheduled&&dateConflicts.has(r.id)&&!c.stateChanging;
      // The window a correction disturbs runs from the effective date forward: undoing a raise changes
      // every period after it, not just the one it started in.
      const exitDates=r.kind==='resignation'?resignationFinancialDates(g):[];
      const financial=c.stateChanging&&(r.kind!=='resignation'||exitDates.length>0);
      const payrollFrom=[r.effectiveDate,...exitDates].sort()[0];
      const closedPeriods = financial ? closed.filter((period) => overlapsClosedPeriod([period], payrollFrom, null)).sort() : [];
      const locked = closedPeriods.length > 0;
      const exitEvent = g.find(event => event.eventType === 'employment.terminated');
      const placement=placementAt(r.effectiveDate,spanEnd===-1?r.sequence:spanEnd,exitEvent?.sequence,r.kind==='hired');
      const salaryLeg=[...g].reverse().find(event=>event.eventType==='compensation.set');
      const hireSalaryApplies=latestHireSalary?.replacementId&&(r.kind==='hired'||r.effectiveDate>=(latestHireSalary.validFrom??emp.hiredOn)&&(!latestHireSalary.until||r.effectiveDate<latestHireSalary.until));
      const salaryReference=salaryLeg?.aggregateId??(hireSalaryApplies?latestHireSalary?.replacementId:null);
      const superiorReference = superiorByRow.get(r.id);
      const corrected=correctionView.apply(r.id,{company:placement.company,businessUnit:null,department:null,position:null,grade:null,employmentType:null,manager:null,salary:null});
      return {
        id: r.id,
        recordedAt:r.occurredAt?.toISOString()??null,
        sortSequence:r.sequence,
        informationCorrections:correctionView.corrections.get(r.id)??[],
        kind: r.kind,
        effectiveDate:r.kind==='hired'?corrected.groupJoinDate??r.effectiveDate:r.effectiveDate,
        entryDate: r.occurredAt ? dateOf(r.occurredAt) : null,
        status,
        endDate: r.endDate,
        remarks: r.remarks,
        reversed: r.reversed,
        correctionKind:recordedMovementKind(r,g),
        ...(superiorReference ? { superiorChange: superiorLabels(superiorReference),
          ...(status === 'applied' && !r.reversed ? { superiorPeriod: directSuperiorPeriodOf(superiorLines, r.effectiveDate) } : {}) } : {}),
        ...(!superiorReference && status === 'applied' && !r.reversed ? (() => {
          const line = superiorOn(r.kind === 'hired' ? corrected.groupJoinDate ?? r.effectiveDate : r.effectiveDate);
          return { superiorOnDate: line ? { superior: superiorLabels({ before: line.managerEmploymentId, after: null }).before, since: line.validFrom } : { superior: { kind: 'none' as const }, since: null } };
        })() : {}),
        ...(r.history?{history:true}:{}),
        canEdit: c.canEdit && !terminal,
        canReverse: c.canReverse && (!terminal||cancellableConflict),
        orderConflict:dateConflicts.has(r.id),
        payrollLocked: locked,
        payrollClosedPeriods: closedPeriods,
        payrollWarning: financial && !locked && overlapsClosedPeriod(processed, payrollFrom, null),
        // The flat-column replay bounds on the WHOLE group's last sequence, exactly as the detail view's
        // After column does — the leg that wrote Division can carry a higher sequence than the leg that
        // owns the row, and bounding on the row's own event alone would show the pre-movement value.
        ...placement,
        ...(salaryReference&&salaryValueById.has(salaryReference)?{basic:salaryValueById.get(salaryReference)!}:{}),
        company:corrected.company,
        hireCorrection: r.kind === 'hired' ? hireTrace : null,
        recordedExit: primaryEvent ? movementRecordedExitOf(primaryEvent, (code) => resolvedTypes.get(code)?.behaviourKind) : null,
        recordedResignation:primaryEvent?movementRecordedResignationOf(primaryEvent):null,
        ...(r.kind==='rehire'&&primaryEvent?{rehiredFrom:rehiredFromOf(primaryEvent.payload)}:{}),
        ...(r.kind==='hired'&&rehiredPeriod?{rehiredPeriod:true}:{}),
        ...(r.recordOnly?{recordOnly:true}:{}),
        ...(r.reversed&&replaced.rows.has(r.id)?{replacedBy:replaced.rows.get(r.id)!}:{}),
        ...(r.kind==='hired'&&replaced.hireCorrectedByImport?{correctedByImport:true}:{}),
      };
    });
    const resignation=includeResignation?await resignationInformationFromProjection(tx,employmentId,projection):null;
    // Board eb01800b — every live assignment version whose start no visible movement row owns, built from one read of
    // the versions and one of the ledger (assignmentRecordSourcesTx): no per-row query. Opt-in, for the Movement tab.
    const recordChanges:MovementRecordChangeRow[]=[];
    if(includeRecordChanges){
      // The hire record (the first version) has no source; a version a tagged movement or history movement created
      // is that movement's own row. Corrections and mapping pieces never share a start with either (they split a
      // version only where no boundary exists), so they are never shown twice.
      const {sources}=await assignmentRecordSourcesTx(tx,ctx.tenantId,employmentId);
      const lastSequence=events.at(-1)?.sequence??0;
      // Board f3d30999 — an information correction line is edited and deleted like a movement, unless it was
      // deleted already, a later edit replaced it, another owner recorded it, or the employee has left.
      const correctionsLive=events.filter(event=>event.eventType==='employment.information.corrected');
      const withdrawn=withdrawnCorrections(events),edited=editedCorrectionSequences(correctionsLive,withdrawn);
      const bySequence=new Map(events.map(event=>[event.sequence,event]));
      const leftOn=emp.terminatedOn&&emp.terminatedOn<=todayInKualaLumpur();
      for(const source of sources.values()){
        if(source.kind==='movement')continue;
        const placement=placementAt(source.effectiveDate,source.sequence??lastSequence,undefined,false);
        const correction=source.kind==='correction'&&source.sequence!==null?bySequence.get(source.sequence):undefined;
        const live=!!correction&&correction.eventType==='employment.information.corrected';
        const block=live?correctionWithdrawalBlock(correction!,withdrawn,edited):null;
        const open=live&&!leftOn&&block===null;
        // Edit opens the single-employee correction, which corrects the screen fields only.
        const screen=open&&correctionFieldsOf(correction!.payload).every(field=>(INFORMATION_SCREEN_FIELDS as readonly string[]).includes(field));
        // Board 63a82cd0 — when Edit or Delete is not offered, why (the line explains it and names the right screen).
        const unavailable=live?correctionActionsUnavailable(block,correction!.payload,!!leftOn,INFORMATION_SCREEN_FIELDS):null;
        recordChanges.push({
          id:'record:'+source.versionId,recordedAt:source.recordedAt,sortSequence:source.sequence??lastSequence,kind:'recordChange',
          effectiveDate:source.effectiveDate,entryDate:source.recordedAt?dateOf(new Date(source.recordedAt)):null,status:'applied',
          endDate:null,remarks:null,reversed:null,canEdit:screen,canReverse:open,
          payrollLocked:false,payrollClosedPeriods:[],payrollWarning:false,
          ...placement,hireCorrection:null,recordedExit:null,recordedResignation:null,recordChange:unavailable?{...source,unavailable}:source,
        });
      }
      // Board f3d30999 — a deleted correction leaves the list; "Show corrected entries" shows it, marked Deleted.
      const deleted:AssignmentRecordSource[]=[];const deletedRows:MovementRecordChangeRow[]=[];
      for(const event of events){
        if(event.eventType!==INFORMATION_CORRECTION_WITHDRAWN_EVENT)continue;
        const p=(event.payload??{}) as {withdrawnEventId?:string;reason?:string;effectiveOn?:string};
        const target=events.find(e=>e.id===p.withdrawnEventId);
        if(!target||typeof p.effectiveOn!=='string')continue;
        const tp=(target.payload??{}) as {fields?:unknown;beforeLabels?:Record<string,unknown>;afterLabels?:Record<string,unknown>;reason?:unknown};
        const fields=(Array.isArray(tp.fields)?tp.fields:[]).filter((f):f is AssignmentRecordSource['fields'][number]=>(ASSIGNMENT_RECORD_FIELDS as readonly string[]).includes(f as string));
        if(!fields.length)continue; // a correction with no dated record line is listed in the correction history only
        const label=(v:unknown)=>typeof v==='string'&&v?v:null;
        const source:AssignmentRecordSource={versionId:'withdrawn-'+target.id,kind:'correction',effectiveDate:p.effectiveOn,fields,
          values:fields.map(field=>({field,before:label(tp.beforeLabels?.[field]),after:label(tp.afterLabels?.[field])})),changesValues:true,
          eventId:target.id,sequence:target.sequence,actorId:target.actorId,actorName:null,recordedAt:target.occurredAt.toISOString(),movementType:null,
          reason:typeof tp.reason==='string'&&tp.reason?tp.reason:null,
          withdrawn:{at:event.occurredAt.toISOString(),actorId:event.actorId,actorName:null,reason:p.reason??null}};
        deleted.push(source);
        deletedRows.push({
          id:'record:'+source.versionId,recordedAt:source.recordedAt,sortSequence:target.sequence,kind:'recordChange',
          effectiveDate:source.effectiveDate,entryDate:dateOf(target.occurredAt),status:'reversed',endDate:null,remarks:null,
          reversed:{at:event.occurredAt,reason:p.reason??null,corrected:false,cancelled:false,by:null},canEdit:false,canReverse:false,
          payrollLocked:false,payrollClosedPeriods:[],payrollWarning:false,
          ...placementAt(source.effectiveDate,target.sequence,undefined,false),hireCorrection:null,recordedExit:null,recordedResignation:null,recordChange:source,
        });
      }
      if(deleted.length){
        await nameActorsTx(tx,deleted);
        for(const row of deletedRows)if(row.reversed)row.reversed.by=row.recordChange.withdrawn?.actorName??null;
        recordChanges.push(...deletedRows);
      }
    }
    return {movements,catalogue,resignation,recordChanges};
  }

/** Board f3d30999 — the fields an information correction event recorded. */
const correctionFieldsOf = (payload: unknown): string[] => {
  const fields = (payload as { fields?: unknown } | null)?.fields;
  return Array.isArray(fields) ? fields.filter((f): f is string => typeof f === 'string') : [];
};
/** Full correction snapshots contain unrelated fields; only a changed grade belongs in grade replay. */
function isGradeInformationCorrection(event: RawEvent): boolean {
  if (event.eventType !== 'employment.information.corrected') return false;
  const payload = event.payload as { fields?: unknown } | null;
  return Array.isArray(payload?.fields) && payload.fields.includes('gradeId');
}

/** The grade in force just before/at an event, replayed from employment.grade.changed events (gradeId is
 *  a flat column, so as-of reconstruction must come from the ledger). `bound` is the row's sequence;
 *  `inclusive` includes the bound event itself (the After side). */
function gradeIdAtSequence(
  gradeEvents: RawEvent[],
  bound: number,
  inclusive: boolean,
  currentGradeId: string | null,
): string | null {
  let g: string | null | undefined;
  for (const e of gradeEvents) {
    if (inclusive ? e.sequence <= bound : e.sequence < bound) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      g = ((e.payload ?? {}) as any).after ?? null;
    }
  }
  if (g !== undefined) return g;
  const first = gradeEvents[0];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return first ? (((first.payload ?? {}) as any).before ?? null) : currentGradeId;
}

/** Follow audited information/hire/history replacements without changing their original ledger order. */
function exitVersionEventsOf(events: RawEvent[]): RawEvent[] {
  const replacements = events.filter(event => isAssignmentReplacementEvent(event.eventType, HIRE_CORRECTED_EVENT)).map(event => event.payload);
  return events.map(event => ({ ...event, aggregateId: liveIncarnationOf(event.aggregateId, replacements) }));
}

/** Reconstruct the employee's state as of `asOf` (assignment version, reporting line, compensation) with
 *  every id resolved to its CURRENT label — no stored snapshots, so renames never stale the view. */
async function snapshotAt(
  tx: Tx,
  emp: { id: string; gradeId: string | null; companyId: string },
  asOf: string,
  gradeEvents: RawEvent[],
  seqBound: number,
  inclusive: boolean,
  /**
   * b7b22514 — the employment's `employment.company.transferred` events. Threaded in exactly as
   * `gradeEvents` is, and for the same reason: `company_id` is flat, so the Before column can only know
   * which entity the employee was in by replaying the ledger. THIS IS WHAT MAKES AN ENTITY TRANSFER'S ROW
   * NAME BOTH COMPANIES — without it the grid reads the live column twice and shows the destination on both
   * sides, which is a Before/After view of a company move that omits the company move.
   */
  companyEvents: RawEvent[] = [],
  /** Board 154511c4 — the employee has a history movement: read the company from the dated version (see placementColumnsTx). */
  datedCompany = false,
  exitBoundary?: { sequence: number; events: RawEvent[] },
  atHire = false,
): Promise<MovementSnapshot> {

  const asgRows = await tx
    .select({
      id: assignment.id,
      validFrom: assignment.validFrom,
      validTo: assignment.validTo,
      employmentType: assignment.employmentType,
      department: department.name,
      position: position.title,
      businessUnit: businessUnit.name,
      companyId: assignment.companyId,
    })
    .from(assignment)
    .leftJoin(department, eq(department.id, assignment.departmentId))
    .leftJoin(position, eq(position.id, assignment.positionId))
    .leftJoin(businessUnit, eq(businessUnit.id, assignment.businessUnitId))
    .where(and(eq(assignment.employmentId, emp.id), isNull(assignment.supersededAt)))
    .orderBy(asc(assignment.validFrom));
  const hireAssignment = atHire ? startingAssignment(asgRows) : null;
  const asg = atHire ? hireAssignment : versionShownOn(asgRows, asOf, exitBoundary);
  asOf = hireAssignment?.validFrom ?? asOf;
  const datedCompanyId = atHire || datedCompany ? asg?.companyId ?? null : null;
  const companyNames = await companyNamesTx(tx, [...companyIdsInPlay(companyEvents, emp.companyId), ...(datedCompanyId ? [datedCompanyId] : [])]);
  const companyName =
    companyNames.get(datedCompanyId ?? companyIdAtSequence(companyEvents, seqBound, inclusive, emp.companyId)) ?? null;

  const rlRows = await tx
    .select({
      id: reportingLine.id,
      validFrom: reportingLine.validFrom,
      validTo: reportingLine.validTo,
      managerEmploymentId: reportingLine.managerEmploymentId,
    })
    .from(reportingLine)
    .where(
      and(
        eq(reportingLine.subordinateEmploymentId, emp.id),
        eq(reportingLine.lineType, 'administrative'),
        isNull(reportingLine.supersededAt),
      ),
    )
    .orderBy(asc(reportingLine.validFrom));
  const rl = versionShownOn(rlRows, asOf, exitBoundary);
  let managerName: string | null = null;
  if (rl) {
    const [m] = await tx
      .select({ name: person.fullName })
      .from(employment)
      .innerJoin(person, eq(person.id, employment.personId))
      .where(eq(employment.id, rl.managerEmploymentId))
      .limit(1);
    managerName = m?.name ?? null;
  }

  const compAll = await tx
    .select({
      validFrom: compensation.validFrom,
      validTo: compensation.validTo,
      basicSalary: compensation.basicSalary,
      currency: compensation.currency,
    })
    .from(compensation)
    .where(and(eq(compensation.employmentId, emp.id), isNull(compensation.supersededAt)))
    .orderBy(asc(compensation.validFrom));
  const comp = compAll.filter((c) => c.validFrom <= asOf && (c.validTo == null || c.validTo > asOf)).pop() ?? null;

  const gradeId = gradeIdAtSequence(gradeEvents, seqBound, inclusive, emp.gradeId);
  let gradeName: string | null = null;
  if (gradeId) {
    const [g] = await tx.select({ name: jobGrade.name }).from(jobGrade).where(eq(jobGrade.id, gradeId)).limit(1);
    gradeName = g?.name ?? null;
  }

  return {
    company: companyName,
    businessUnit: asg?.businessUnit ?? null,
    department: asg?.department ?? null,
    position: asg?.position ?? null,
    grade: gradeName,
    employmentType: asg?.employmentType ?? null,
    manager: managerName,
    salary: comp ? `${comp.currency} ${comp.basicSalary}` : null,
    paymentMethod:await employmentPaymentMethodOnTx(tx,emp.id,asOf),
    salaryAmount: comp?.basicSalary ?? null,
    currency: comp?.currency ?? null,
  };
}

/** Resolve only explicitly saved comparison targets under the caller's existing tenant/RLS.
 * No dispatcher, rehearsal, current-state substitution or write is involved in viewing intent. */
async function pendingIntentTx(tx: Tx, tenantId: string, event: RawEvent): Promise<MovementPendingIntent | null> {
  const payload = event.payload;
  if (!payload || typeof payload !== 'object' || !('input' in payload)) return null;
  const input = payload.input;
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const values: MovementPendingIntent['values'] = [];
  const reference = async (key: string, field: MovementIntentField, read: (id: string) => Promise<string | null>) => {
    if (!(key in input)) return;
    const id = Reflect.get(input, key);
    if (id === null) values.push({field, value: null});
    else if (typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      values.push({field, value: await read(id)});
    }
  };
  await reference('companyId', 'company', async id => {
    const [row] = await tx.select({name: company.legalName}).from(company).where(and(eq(company.tenantId, tenantId), eq(company.id, id))).limit(1);
    return row?.name ?? null;
  });
  await reference('businessUnitId', 'businessUnit', async id => {
    const [row] = await tx.select({name: businessUnit.name}).from(businessUnit).where(and(eq(businessUnit.tenantId, tenantId), eq(businessUnit.id, id))).limit(1);
    return row?.name ?? null;
  });
  await reference('departmentId', 'department', async id => {
    const [row] = await tx.select({name: department.name}).from(department).where(and(eq(department.tenantId, tenantId), eq(department.id, id))).limit(1);
    return row?.name ?? null;
  });
  await reference('positionId', 'position', async id => {
    const [row] = await tx.select({name: position.title}).from(position).where(and(eq(position.tenantId, tenantId), eq(position.id, id))).limit(1);
    return row?.name ?? null;
  });
  await reference('locationId', 'location', async id => {
    const [row] = await tx.select({name: location.name}).from(location).where(and(eq(location.tenantId, tenantId), eq(location.id, id))).limit(1);
    return row?.name ?? null;
  });
  await reference('gradeId', 'grade', async id => {
    const [row] = await tx.select({name: jobGrade.name}).from(jobGrade).where(and(eq(jobGrade.tenantId, tenantId), eq(jobGrade.id, id))).limit(1);
    return row?.name ?? null;
  });
  await reference('managerEmploymentId', 'manager', async id => {
    const [row] = await tx.select({name: person.fullName}).from(employment).innerJoin(person, eq(person.id, employment.personId))
      .where(and(eq(employment.tenantId, tenantId), eq(person.tenantId, tenantId), eq(employment.id, id))).limit(1);
    return row?.name ?? null;
  });
  for (const field of ['tenderResignationDate','resignationEffectiveDate','employmentType', 'basicSalary', 'currency', 'payMode', 'paymentTerm', 'rateAmount', 'paymentMethod', ...MOVEMENT_FLAT_FIELDS, ...MOVEMENT_END_DATE_FIELDS, ...MOVEMENT_EMPLOYMENT_PERIOD_FIELDS, 'confirmationDate'] as const) {
    if (!(field in input)) continue; // Omitted is not a clear and not today's value.
    const value: unknown = Reflect.get(input, field);
    if (value === null || typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))) {
      values.push({field, value: value === null ? null : String(value)});
    }
  }
  return values.length ? {values} : null;
}

/**
 * Detail view for one history row: event information plus a side-by-side Before/After comparison built
 * by as-of reconstruction at the effective date. Hired renders After only (before = null → the UI shows
 * a "first record" placeholder). Returns null when the id matches no row for this employment.
 */
export function movementDetail(
  ctx: SessionContext,
  employmentId: string,
  movementId: string,
): Promise<MovementDetail | null> {
  return withAccessDisplayRead(() => withTenant(ctx, tx => movementDetailTx(tx, ctx, employmentId, movementId)));
}

/**
 * 1d58019a Step 2 (ADR-0166) — the supporting documents of one movement, for its detail view.
 *
 * WHO MAY READ THEM is Employment History's own audience, checked three ways: the caller is an admin (the
 * history is an admin screen), holds workforce view of this employee (the same scope check every workforce
 * read uses), and the movement is one this employee's projected history shows. The table's read policy adds
 * the pay rule: a document filed against Basic Salary, Currency, Pay Mode or Payment Term is returned only to
 * a caller who could read the salary itself (the compensation read predicate). Never throws for "not
 * yours": an unknown or invisible movement simply has no documents.
 */
export async function movementAttachments(
  ctx: SessionContext,
  employmentId: string,
  movementId: string,
): Promise<MovementAttachmentSummary[]> {
  assertMovementAdmin(ctx, 'view movement documents');
  // A page read: its Workforce check holds the Access lock shared (withAccessDisplayRead).
  return withAccessDisplayRead(() => withTenant(ctx, async (tx) => {
    await assertWorkforceEmploymentTx(tx, ctx, employmentId, 'view');
    const { rows } = await projectRows(tx, ctx.tenantId, employmentId);
    const row = rows.find((r) => r.id === movementId);
    if (!row?.groupId) return [];
    return (await listMovementAttachmentsTx(tx, ctx.tenantId, employmentId, [row.groupId])).map(
      ({ movementGroupId: _group, ...summary }) => summary,
    );
  }));
}

/** One document's bytes, under the same three checks as movementAttachments. Refuses with one message
 *  whether the document does not exist or the caller may not see it, so the refusal discloses nothing. */
export async function readMovementAttachment(ctx: SessionContext, employmentId: string, attachmentId: string) {
  assertMovementAdmin(ctx, 'view movement documents');
  return withAccessDisplayRead(() => withTenant(ctx, async (tx) => {
    await assertWorkforceEmploymentTx(tx, ctx, employmentId, 'view');
    const file = await readMovementAttachmentRowTx(tx, ctx.tenantId, employmentId, attachmentId);
    if (!file) throw new MovementDocumentError('Document not found.');
    const { rows } = await projectRows(tx, ctx.tenantId, employmentId);
    if (!rows.some((r) => r.groupId === file.movementGroupId)) throw new MovementDocumentError('Document not found.');
    return { fileName: file.fileName, mimeType: file.mimeType, content: file.content };
  }));
}

/** Edit reads recorded picker values under current RLS. Applied movements use their original legs;
 * pending movements use saved intent. Never hydrate an omitted value from today's mutable profile. */
export function movementPendingEditInput(ctx:SessionContext,employmentId:string,movementId:string):Promise<{values?:MovementPendingFormValues;unavailable:boolean}|null>{
  assertMovementAdmin(ctx,'correct a movement');
  return withTenant(ctx,async tx=>{
    const {emp,events,rows,statusOf,resolvedTypes}=await projectRows(tx,ctx.tenantId,employmentId);
    const [scope]=await tx.execute<{ok:boolean}>(sql`select app.is_admin_for(${emp.companyId}::uuid) as ok`);
    if(!scope?.ok)return {unavailable:true};
    const row=rows.find(r=>r.id===movementId);
    if(row && statusOf(row)==='applied'){
      const base=await movementCorrectionBaseTx(tx,ctx,employmentId,movementId);
      return base?.input?{values:movementPendingFormValues(base.input),unavailable:false}:{unavailable:true};
    }
    if(!row?.scheduled||statusOf(row)!=='pending')return null;
    const event=events.find(e=>e.id===row.id),payload=event?.payload;
    const input=payload&&typeof payload==='object'&&'input' in payload?payload.input:undefined;
    if(!event||!input||typeof input!=='object'||Array.isArray(input))return {unavailable:true};
    const values=movementPendingFormValues(input),display=await pendingIntentTx(tx,ctx.tenantId,event);
    const refs={companyId:'company',departmentId:'department',positionId:'position',businessUnitId:'businessUnit',locationId:'location',gradeId:'grade',managerEmploymentId:'manager'} as const;
    for(const [key,field]of Object.entries(refs)){
      const value=Reflect.get(values,key);
      if(value!=null&&!display?.values.some(v=>v.field===field&&v.value!==null))return {unavailable:true};
    }
    if(values.companyId){
      const [destination]=await tx.execute<{ok:boolean}>(sql`select app.is_admin_for(${values.companyId}::uuid) as ok`);
      if(!destination?.ok)return {unavailable:true};
    }
    return {values,unavailable:false};
  },{readOnlySnapshot:true});
}

/** Explicit owner read seam for a caller-held scoped report snapshot. */
export async function movementDetailTx(tx: Tx,
  ctx: SessionContext,
  employmentId: string,
  movementId: string,
): Promise<MovementDetail | null> {
    await assertWorkforceEmploymentTx(tx,ctx,employmentId,'view');
    return projectMovementDetailTx(tx,ctx,employmentId,movementId);
}

export function ownMovementDetail(ctx:SessionContext,employmentId:string,movementId:string):Promise<MovementDetail|null>{
  return withTenant(ctx,async tx=>{
    await assertOwnMovementEmploymentTx(tx,ctx,employmentId);
    return projectMovementDetailTx(tx,ctx,employmentId,movementId);
  });
}

/** Board 8753bcbc — the View of a historical record: who recorded it and the details of its file row. There is no Before
 *  and After. Pay cells come from the protected pay store, whose row security answers for the reader. */
async function historicalDetailTx(tx: Tx, employmentId: string, row: ProjectedRow, mark: HistoricalImportMark, event: RawEvent | undefined): Promise<MovementDetail> {
  const [actor] = event?.actorId ? await tx.select({ name: person.fullName }).from(appUser)
    .innerJoin(person, eq(person.id, appUser.personId)).where(eq(appUser.id, event.actorId)).limit(1) : [];
  const keepsPay = (event?.payload as { hasPayEvidence?: unknown } | null | undefined)?.hasPayEvidence === true;
  const pay = keepsPay ? await readHistoricalPayTx(tx, employmentId, row.id) : null;
  const [attempt] = await tx.select({ sourceName: importAttempt.sourceName }).from(importAttempt).where(eq(importAttempt.id, mark.attemptId)).limit(1);
  return {
    row: { id: row.id, kind: row.kind, effectiveDate: row.effectiveDate, entryDate: row.occurredAt ? dateOf(row.occurredAt) : null,
      status: row.reversed ? 'reversed' : 'applied', endDate: row.endDate, remarks: row.remarks, reversed: row.reversed, recordOnly: true, historicalImport: mark },
    historicalRecord: { ...mark, given: historicalGivenOf(event?.payload), pay, payHidden: keepsPay && !pay, fileName: attempt?.sourceName || null },
    actorName: actor?.name ?? null, occurredAt: row.occurredAt, before: null,
    after: { company: null, businessUnit: null, department: null, position: null, grade: null, employmentType: null, manager: null, salary: null },
    informationCorrections: [], recordedResignation: null, pendingIntent: null, flatChanges: [], hireCorrection: null,
  };
}

async function projectMovementDetailTx(tx:Tx,ctx:SessionContext,employmentId:string,movementId:string):Promise<MovementDetail|null>{
    const { emp, events, rows, statusOf, resolvedTypes } = await projectRows(tx, ctx.tenantId, employmentId);
    const row = rows.find((r) => r.id === movementId);
    if (!row) return null;
    if (row.historicalImport) return historicalDetailTx(tx, employmentId, row, row.historicalImport, events.find((e) => e.id === row.id));
    const gradeEvents = events.filter((e) => e.eventType === 'employment.grade.changed'||isGradeInformationCorrection(e)).map(e=>e.eventType==='employment.information.corrected'?{...e,payload:{before:(e.payload as {before: {gradeId:string|null}}).before.gradeId,after:(e.payload as {after: {gradeId:string|null}}).after.gradeId}}:e);
    // b7b22514 — the company moves this employment recorded (and any that were rolled back), for the
    // as-of replay in snapshotAt.
    const companyEvents = events.filter(isCompanyReplayEvent);

    let actorName: string | null = null;
    const ev = events.find((e) => e.id === row.id);
    if (ev?.actorId) {
      const [a] = await tx
        .select({ name: person.fullName })
        .from(appUser)
        .innerJoin(person, eq(person.id, appUser.personId))
        .where(eq(appUser.id, ev.actorId))
        .limit(1);
      actorName = a?.name ?? null;
    }

    // Every leg of a comparison-form movement shares a groupId. The grade replay must bound on the
    // WHOLE group, not just the primary event: the grade leg can carry a higher sequence than the leg
    // that owns the row, and bounding on the primary alone would drop the grade change from the After
    // column. A legacy/single-leg row has no group, so both bounds collapse to its own sequence.
    const group = groupEventsOf(events,row);
    const references = resolvedTypes.get(recordedMovementKind(row, group))?.behaviourKind === 'reportingLineChange'
      ? reportingReferencesByEvent(events) : null;
    const reference = references && [...group].reverse().map(event => references.get(event.id)).find(Boolean);
    const superiorChange = reference ? (await superiorChangeLabelsTx(tx, ctx.tenantId, [reference]))(reference) : undefined;
    const superiorPeriod = reference && statusOf(row) === 'applied' && !row.reversed
      ? directSuperiorPeriodOf(await directSuperiorLinesTx(tx, ctx.tenantId, employmentId), row.effectiveDate) : undefined;
    const seqs = group.length ? group.map((e) => e.sequence) : [row.sequence];
    const afterBound = Math.max(...seqs);
    const beforeBound = Math.min(...seqs);

    const exitEvent = group.find(event => event.eventType === 'employment.terminated');
    const exitBoundary = exitEvent ? { sequence: exitEvent.sequence, events: exitVersionEventsOf(events) } : undefined;
    const beforeDate = exitBoundary ? row.effectiveDate : dayBefore(row.effectiveDate);
    const correctionView=await personnelCorrectionViewTx(tx,ctx.tenantId,employmentId,events,rows);
    const after = correctionView.apply(row.id,await snapshotAt(tx, emp, row.effectiveDate, gradeEvents, afterBound, true, companyEvents, hasDatedCompanyHistory(events), exitBoundary, row.kind==='hired'));
    // The entered business day and the first open payroll day are distinct after a closed-payroll correction.
    // Resolve this event's own amount by reference; never substitute the amount paid in the protected month.
    const salaryLeg=[...group].reverse().find(event=>event.eventType==='compensation.set');
    const hireSalaryId=row.kind==='hired'?[...events].reverse().map(event=>event.eventType===HIRE_CORRECTED_EVENT?(event.payload as {salaryCorrection?:{replacementId?:string}})?.salaryCorrection?.replacementId:null).find(id=>typeof id==='string'):null;
    const salaryReference=hireSalaryId??salaryLeg?.aggregateId;
    if(salaryReference){
      const [terms]=await tx.select({amount:compensation.basicSalary,currency:compensation.currency,from:compensation.validFrom}).from(compensation).where(eq(compensation.id,salaryReference)).limit(1);
      if(terms){after.salaryAmount=terms.amount;after.currency=terms.currency;after.salary=`${terms.currency} ${terms.amount}`;if(terms.from!==row.effectiveDate)after.salaryPayrollFrom=terms.from;}
    }
    const before =
      row.kind === 'hired'
        ? null
        : correctionView.apply(row.id+':before',await snapshotAt(tx, emp, beforeDate, gradeEvents, beforeBound, false, companyEvents, hasDatedCompanyHistory(events), exitBoundary));

    after.informationEvidence=movementInformationEvidence(correctionView.effectiveEvents,row.effectiveDate,afterBound,true);
    if(row.kind==='hired')for(const event of events){
      const payload=event.payload as {source?:string;fields?:string[];after?:Record<string,unknown>};
      if(event.eventType!=='employment.information.corrected'||payload?.source!=='original-hire')continue;
      for(const field of payload.fields??[])if(field in after.informationEvidence){
        const value=payload.after?.[field];if(value===null||typeof value==='string')after.informationEvidence[field as MovementInformationField]={known:true,value,eventId:event.id};
      }
    }
    if(before)before.informationEvidence=movementInformationEvidence(correctionView.effectiveEvents,beforeDate,beforeBound,false);
    if (row.history && before?.informationEvidence) {
      const revision=await latestHistoryMovementRevisionTx(tx,employmentId,row.id);
      if(revision&&(revision.payload as {hasPayEvidence?:boolean})?.hasPayEvidence){
        const historicalPay=await readMovementHistoryPayTx(tx,employmentId,revision.id);
        if(historicalPay?.basicSalary){
          before.salaryAmount=historicalPay.basicSalary.before;
          before.salary=before.currency ? before.currency+' '+before.salaryAmount : before.salaryAmount;
          if(historicalPay.basicSalary.after!==undefined){
            after.salaryAmount=historicalPay.basicSalary.after;
            after.salary=after.currency ? after.currency+' '+after.salaryAmount : after.salaryAmount;
          }
        }
        if(historicalPay?.paymentMethod){
          before.paymentMethod=historicalPay.paymentMethod.before;
          if(historicalPay.paymentMethod.after!==undefined)after.paymentMethod=historicalPay.paymentMethod.after;
        }
      }
      const dateFacts=(revision?.payload as {dates?: HistoryDateFacts}|undefined)?.dates??{};
      for(const [key,fact] of Object.entries(dateFacts)){
        if(!isMovementHistoryDateField(key))continue;
        const field=historyInformationField(key);
        before.informationEvidence[field]={known:true,value:fact.before,eventId:revision?.id??row.id};
        if(fact.after!==undefined)after.informationEvidence[field]={known:true,value:fact.after,eventId:revision?.id??row.id};
      }
    }
    const revisions = row.history ? events.flatMap((event) => {
      if (event.eventType !== MOVEMENT_HISTORY_EDITED_EVENT) return [];
      const payload = event.payload as {
        movementId: string; effectiveDate: string; reason: string; before: { companyId?: string };
        previous: { effectiveDate: string; before: { companyId?: string } };
      };
      return payload.movementId === row.id ? [{ event, payload }] : [];
    }) : [];
    const revisionCompanies = await companyNamesTx(tx, revisions.flatMap(({ payload }) =>
      [payload.before.companyId, payload.previous.before.companyId].filter((id): id is string => !!id)));
    const historyEdits = revisions.reverse().map(({ event, payload }) => ({
      id: event.id,
      recordedAt: event.occurredAt.toISOString(),
      reason: payload.reason,
      previousDate: payload.previous.effectiveDate,
      correctedDate: payload.effectiveDate,
      previousCompany: revisionCompanies.get(payload.previous.before.companyId ?? '') ?? null,
      correctedCompany: revisionCompanies.get(payload.before.companyId ?? '') ?? null,
    }));
    return {
      row: {
        id: row.id,
        kind: row.kind,
        effectiveDate:row.kind==='hired'?after.groupJoinDate??row.effectiveDate:row.effectiveDate,
        entryDate: row.occurredAt ? dateOf(row.occurredAt) : null,
        status: statusOf(row),
        endDate: row.endDate,
        remarks: row.remarks,
        reversed: row.reversed,
        ...(row.kind==='hired'&&startedByRehire(rows)?{rehiredPeriod:true}:{}),
        ...(row.recordOnly?{recordOnly:true}:{}),
      },
      ...(exitBoundary ? { exitInformation: { effectiveDate: row.effectiveDate } } : {}),
      informationCorrections:correctionView.corrections.get(row.id)??[],
      ...(historyEdits.length ? { historyEdits } : {}),
      ...(row.kind==='hired'?{payrollAdjustmentReview:{periods:[...new Set(events.filter(event=>event.eventType===HIRE_CORRECTED_EVENT).flatMap(event=>{
        const review=(event.payload as {payrollAdjustmentReview?:{periods?:unknown[]}})?.payrollAdjustmentReview;
        return (review?.periods??[]).filter((period):period is string=>typeof period==='string'&&/^\d{4}-\d{2}$/.test(period));
      }))].sort()}}:{}),
      actorName,
      superiorChange,
      ...(superiorPeriod ? { superiorPeriod } : {}),
      recordedResignation:ev?movementRecordedResignationOf(ev):null,
      occurredAt: row.occurredAt,
      before,
      after,
      pendingIntent: row.scheduled && statusOf(row) === 'pending' && ev
        ? await pendingIntentTx(tx, ctx.tenantId, ev)
        : null,
      flatChanges: flatChangesOf(group.length ? group : events.filter((e) => e.id === row.id)),
      hireCorrection:
        row.kind === 'hired'
          ? await hireCorrectionTraceTx(tx, events.filter((e) => e.eventType === HIRE_CORRECTED_EVENT))
          : null,
    };
  }

/**
 * 08913328 — the employee's CURRENT employment + pay values, as raw ids. This is the read behind the left
 * (read-only) column of the redesigned New Event comparison screen, and the baseline the dispatcher diffs
 * the submitted right column against. Ids, not labels: the form already holds the option lists, and the
 * dispatcher must compare like for like.
 */
export type MovementCurrentState = {
  groupJoinDate?:string|null;
  tenderResignationDate?:string|null;
  resignationDate?:string|null;
  lastWorkingDate?:string|null;
  extendedConfirmationDate?:string|null;
  companyName: string | null;
  /** b7b22514 — the raw id, because Entity Transfer is the one kind that DIFFS this field. `companyName`
   *  stays for the read-only left column every other kind renders; the dispatcher compares ids. */
  companyId: string;
  /** b7b22514 — the current legal entity's join date, diffed by Entity Transfer (whose effective date
   *  becomes its new value). NOT `hired_on`: that is the group anchor and no movement here touches it. */
  joinDate: string | null;
  departmentId: string | null;
  positionId: string | null;
  businessUnitId: string | null;
  locationId: string | null;
  employmentType: string | null;
  gradeId: string | null;
  managerEmploymentId: string | null;
  basicSalary: string | null;
  currency: string | null;
  payMode: string | null;
  paymentTerm: string | null;
  /** Board 3d0e6c77 — the per-day / per-hour rate (ADR-0078 compensation.rate_amount) a movement may now set. */
  rateAmount: string | null;
  paymentMethod?: string | null;
  /** 3ced1040 — the date a Confirmation movement moves. Read like every other current value so the delta
   *  rule covers it: re-confirming on the date already stored is a no-op, not a second history row. */
  confirmationDate: string | null;
  /** 2260a06b — the contract period and internship end (flat employment columns) a movement may maintain. */
  contractStartDate: string | null;
  contractNumber?: string | null;
} & Record<MovementFlatField | MovementEndDateField, string | null> & Partial<Record<MovementEmploymentPeriodField, string | null>>;

async function currentStateTx(tx: Tx, employmentId: string,asOf=todayInKualaLumpur()): Promise<MovementCurrentState> {
  const [emp] = await tx
    .select({
      probationValue: sql<string | null>`coalesce(${employment.probationValue}, ${employment.probationMonths})::text`,
      probationUnit: sql<string | null>`case when coalesce(${employment.probationValue}, ${employment.probationMonths}) is not null then coalesce(${employment.probationUnit}, 'month') else ${employment.probationUnit} end`,
      extendedProbationValue: employment.extendedProbationValue,
      extendedProbationUnit: employment.extendedProbationUnit,
      noticeBeforeConfirmationValue: sql<string | null>`coalesce(${employment.noticeBeforeConfirmationValue}, ${employment.resignationNoticeMonths})::text`,
      noticeBeforeConfirmationUnit: sql<string | null>`case when coalesce(${employment.noticeBeforeConfirmationValue}, ${employment.resignationNoticeMonths}) is not null then coalesce(${employment.noticeBeforeConfirmationUnit}, 'month') else ${employment.noticeBeforeConfirmationUnit} end`,
      noticeAfterConfirmationValue: employment.noticeAfterConfirmationValue,
      noticeAfterConfirmationUnit: employment.noticeAfterConfirmationUnit,
      groupJoinDate:employment.hiredOn,
      tenderResignationDate:employment.tenderResignationDate,
      resignationDate:employment.resignationDate,
      lastWorkingDate:employment.lastWorkingDate,
      extendedConfirmationDate:employment.extendedConfirmationDate,
      gradeId: employment.gradeId,
      companyName: company.legalName,
      companyId: employment.companyId,
      joinDate: employment.joinDate,
      confirmationDate: employment.confirmationDate,
      contractStartDate: employment.contractStartDate,
      contractNumber: employment.contractNumber,
      contractEndDate: employment.contractEndDate,
      internshipEndDate: employment.internshipEndDate,
      orgDivision: employment.orgDivision,
      orgRegion: employment.orgRegion,
      orgBranch: employment.orgBranch,
      orgTeam: employment.orgTeam,
      orgSection: employment.orgSection,
      orgLine: employment.orgLine,
      orgBase: employment.orgBase,
      employmentCategory: employment.employmentCategory,
    })
    .from(employment)
    .innerJoin(company, eq(company.id, employment.companyId))
    .where(eq(employment.id, employmentId))
    .limit(1);
  if (!emp) throw new Error('Employment not found');

  // The OPEN rows (validTo null) — the values a movement supersedes, which is what the writers compare
  // against too. An as-of read at the effective date would disagree with them for a back-dated movement.
  const [asg] = await tx
    .select({
      departmentId: assignment.departmentId,
      positionId: assignment.positionId,
      businessUnitId: assignment.businessUnitId,
      locationId: assignment.locationId,
      employmentType: assignment.employmentType,
    })
    .from(assignment)
    .where(
      and(
        eq(assignment.employmentId, employmentId),
        sql`${assignment.validFrom}<=${asOf}::date and (${assignment.validTo} is null or ${assignment.validTo}>${asOf}::date)`,
        isNull(assignment.supersededAt),
      ),
    )
    .limit(1);

  const [rl] = await tx
    .select({ managerEmploymentId: reportingLine.managerEmploymentId })
    .from(reportingLine)
    .where(
      and(
        eq(reportingLine.subordinateEmploymentId, employmentId),
        eq(reportingLine.lineType, 'administrative'),
        sql`${reportingLine.validFrom}<=${asOf}::date and (${reportingLine.validTo} is null or ${reportingLine.validTo}>${asOf}::date)`,
        isNull(reportingLine.supersededAt),
      ),
    )
    .limit(1);

  const [comp] = await tx
    .select({
      basicSalary: compensation.basicSalary,
      currency: compensation.currency,
      payMode: compensation.payMode,
      paymentTerm: compensation.paymentTerm,
      rateAmount: compensation.rateAmount,
    })
    .from(compensation)
    .where(
      and(
        eq(compensation.employmentId, employmentId),
        sql`${compensation.validFrom}<=${asOf}::date and (${compensation.validTo} is null or ${compensation.validTo}>${asOf}::date)`,
        isNull(compensation.supersededAt),
      ),
    )
    .limit(1);

  return {
    ...Object.fromEntries(MOVEMENT_EMPLOYMENT_PERIOD_FIELDS.map(field => [field, movementPeriodValue(emp[field])])) as Record<MovementEmploymentPeriodField, string | null>,
    groupJoinDate:emp.groupJoinDate,
    tenderResignationDate:emp.tenderResignationDate,
    resignationDate:emp.resignationDate,
    lastWorkingDate:emp.lastWorkingDate,
    extendedConfirmationDate:emp.extendedConfirmationDate,
    companyName: emp.companyName,
    companyId: emp.companyId,
    joinDate: emp.joinDate,
    departmentId: asg?.departmentId ?? null,
    positionId: asg?.positionId ?? null,
    businessUnitId: asg?.businessUnitId ?? null,
    locationId: asg?.locationId ?? null,
    employmentType: asg?.employmentType ?? null,
    gradeId: emp.gradeId,
    managerEmploymentId: rl?.managerEmploymentId ?? null,
    basicSalary: comp?.basicSalary ?? null,
    currency: comp?.currency ?? null,
    payMode: comp?.payMode ?? null,
    paymentTerm: comp?.paymentTerm ?? null,
    rateAmount: comp?.rateAmount ?? null,
    paymentMethod:await employmentPaymentMethodOnTx(tx,employmentId,asOf),
    confirmationDate: emp.confirmationDate,
    contractStartDate: emp.contractStartDate,
    contractNumber: emp.contractNumber == null ? null : String(emp.contractNumber),
    contractEndDate: emp.contractEndDate,
    internshipEndDate: emp.internshipEndDate,
    orgDivision: emp.orgDivision,
    employmentCategory: emp.employmentCategory,
    orgRegion: emp.orgRegion,
    orgBranch: emp.orgBranch,
    orgTeam: emp.orgTeam,
    orgSection: emp.orgSection,
    orgLine: emp.orgLine,
    orgBase: emp.orgBase,
  };
}

export function movementCurrentState(
  ctx: SessionContext,
  employmentId: string,
  options?: {asOf:string},
): Promise<MovementCurrentState> {
  if(options&&!isCalendarDate(options.asOf))throw new Error('Enter a valid employment information date.');
  return withAccessDisplayRead(() => withTenant(ctx, async tx => {await assertWorkforceEmploymentTx(tx,ctx,employmentId,'view');return currentStateTx(tx,employmentId,options?.asOf);}));
}

/** Same canonical state read inside a caller-owned movement transaction. */
export function movementCurrentStateTx(tx:Tx,employmentId:string,asOf?:string):Promise<MovementCurrentState>{
  return currentStateTx(tx,employmentId,asOf);
}

export type CreateMovementInput = {
  /** Fixed Contract posting owner only; forged or general New Event inputs cannot exercise this port. */
  contractPostingId?: string;
  contractStartDate?: string | null;
  contractNumber?: string | null;
  employmentId: string;
  /** Board 4604dccc r3 — HR confirmed closed payroll between the old and new date stays as paid (Group Join Date
   *  Correction and Join Date Change only; every other kind ignores it). */
  acknowledgeClosedPayroll?: boolean;
  /**
   * 476f23ed — WIDENED from MovementKind to string. The submitted type may be one of the ORGANISATION's
   * own catalogue codes (Movement Settings), which by definition cannot be enumerated at compile time.
   *
   * The check did not disappear, it moved to where it can actually be made: `resolveInputType` resolves
   * this against the tenant's catalogue inside the request, refuses an unknown or switched-off code, and
   * REPLACES this field with the built-in behaviour kind before any writer sees it. So every branch below
   * still reasons about a built-in kind — it is just resolved at runtime instead of asserted by the type,
   * because "is this a type this tenant configured" is a question only the database can answer.
   */
  kind: string;
  effectiveDate: string;
  confirmationDate?: string | null;
  endDate?: string | null;
  remarks?: string | null;
  /**
   * b7b22514 — the DESTINATION legal entity. Honoured by the `entityTransfer` kind and IGNORED by every
   * other one, deliberately and in the service rather than in the form: `company_id` is the field that
   * re-homes statutory registration, payroll policy, approval routing and every company-scoped org label,
   * so a forged field posted alongside a Promotion must move nothing. The form only renders the control
   * for Entity Transfer; this is what makes that a rule instead of a convention.
   */
  companyId?: string | null;
  /** Assignment-side fields — empty/absent means "keep current" (mapped to the writers' carry-forward). */
  departmentId?: string | null;
  positionId?: string | null;
  businessUnitId?: string | null;
  locationId?: string | null;
  /** Promotion/Demotion: the new grade ('' / null clears). undefined = grade side untouched. */
  gradeId?: string | null;
  employmentType?: EmploymentTypeValue;
  managerEmploymentId?: string | null;
  basicSalary?: number;
  /** 08913328 — the rest of the pay structure the comparison form can move (see core/comp.ts). */
  currency?: string;
  payMode?: string;
  paymentTerm?: string;
  /** Board 3d0e6c77 — the per-day / per-hour rate (RM) the new salary record carries. Omitted keeps the current
   *  rate (setCompensation's carry-forward); null clears it. A daily or hourly pay mode still needs a rate greater
   *  than zero (core/comp.ts assertRateForMode, applied by the salary owner). */
  rateAmount?: number | null;
  paymentMethod?:string|null;
  /**
   * ae9350f2 — `terminationType` is GONE from this input. It is now DERIVED from the reason code below, and
   * an input the dispatcher silently ignores is worse than an absent one — it is a control that saves
   * successfully and does nothing. The enum itself is untouched: core/org.ts still accepts it directly for
   * the resignation-approval path and the importers, which have no reason code to derive from.
   *
   * ae9350f2 — Termination: the coded exit reason (core/termination-reason.ts). MANDATORY for the
   * `termination` kind and the single thing HR picks — it DERIVES `terminationType`, so the coded reason
   * and the turnover classification can never contradict each other.
   */
  terminationReasonCode?: string | null;
  /** ae9350f2 — Termination: notice actually served, in days. Optional. */
  terminationNoticeDays?: number | null;
  /**
   * ae9350f2 — Termination: the date the employee tendered their resignation. Mandatory when the reason is
   * `resignation`, per the reporter's rules. Written to `employment.tender_resignation_date` — the same
   * column the `resignation` movement kind writes, so the two paths agree on where that date lives.
   */
  resignationDate?: string | null;
  /** Resignation's explicit tendered date; old scheduled inputs retain their original effective-date meaning. */
  tenderResignationDate?: string | null;
  /** Actual Employment resignation date. Distinct from the historical termination resignationDate input. */
  resignationEffectiveDate?: string | null;
  /** Blacklist kind: true (default) sets the blacklist, false clears it — the old card's two actions. */
  blacklisted?: boolean;
  /**
   * 476f23ed — the CATALOGUE CODE this movement was recorded as, when it differs from `kind`.
   *
   * `kind` is the BEHAVIOUR (a built-in MovementKind); `typeCode` is what the organisation calls it. For a
   * built-in type the two are the same and this stays undefined. For a tenant's own type — "Redeployment"
   * mapped onto `transfer` — the ledger records the code, so Employment History shows the type HR chose
   * while every writer, guard and rollback path runs the built-in behaviour unchanged.
   *
   * Set by createMovementEvent / editMovementEvent from the catalogue. It is NOT read from a form: a
   * forged field cannot make a movement claim a type this tenant never configured.
   */
  typeCode?: string;
  /**
   * 1d58019a Step 2 (ADR-0166) — supporting documents, one per comparison field, for a type whose Field
   * Controls enable them. Validated and stored in the same transaction as the movement; never part of the
   * scheduled intent (scheduledInputOf ignores it). The movement import never supplies any.
   */
  documents?: MovementDocumentUpload[];
  /**
   * Board ba3d0460 — HR ticked "Save this event as a record only". Honoured only when the submitted values
   * change nothing and the behaviour admits it (recordOnlyMovementKind): the event is then appended as an
   * `employment.movement.recorded` with an empty change set and no owner writer runs. When any value
   * differs the flag is ignored and the event is an ordinary movement; without it, a no-change event is
   * still refused (MovementNoChangeError).
   */
  recordOnly?: boolean;
} & Partial<Record<MovementFlatField | MovementEndDateField | MovementEmploymentPeriodField, string | null>>;

/** 941c9dac — one field a movement moved, resolved to raw values. The audit record the reporter asked
 *  for ("what changed, from what to what") is a list of these, stored on the applied event. */
export type MovementChange = { field: string; before: string | null; after: string | null };

/**
 * 941c9dac — the DELTA computation, lifted out of applyComparisonMovementTx unchanged so that scheduling
 * and applying cannot drift apart. It answers two questions from one pass: which legs must be written,
 * and which FIELD NAMES the movement moves (the input to the same-field conflict test).
 *
 * Deliberately re-run at APPLY time rather than trusting what was computed at keying time: between the
 * two, months can pass and the employee's actual values can move. The stored field list is only ever used
 * for conflict detection; the values written are always diffed against the state that is real on the day.
 */
function movementDeltas(p: CreateMovementInput, cur: MovementCurrentState) {
  // undefined = the form did not carry the field (untouched); otherwise '' means an explicit clear.
  // A value equal to the current one collapses back to undefined — that IS the no-op rule.
  const delta = (v: string | null | undefined, curVal: string | null): string | null | undefined => {
    if (v === undefined) return undefined;
    const next = v === null ? null : v.trim() || null;
    return next === curVal ? undefined : next;
  };

  /**
   * b7b22514 — the ENTITY-TRANSFER deltas. Both are gated on the kind, not merely defaulted by it: on any
   * other kind a submitted companyId is dropped here and never reaches a writer, so the one field that can
   * re-home an employee's legal entity cannot ride in on a Promotion.
   *
   * The join date is not a form field. Like Confirmation's date it IS the movement's effective date, so the
   * history row's Effective Date column and `employment.join_date` can never disagree — and unlike today,
   * where the schema comment calls the auto-sync a documented follow-up, HR no longer has to remember to
   * type it. `hired_on` is not in this function at all: group service is what survives the move.
   */
  const isEntityTransfer = p.kind === 'entityTransfer';
  const dCompany = isEntityTransfer ? delta(p.companyId, cur.companyId) : undefined;
  const dJoinDate = isEntityTransfer ? delta(p.effectiveDate, cur.joinDate) : undefined;

  const dDept = delta(p.departmentId, cur.departmentId);
  const dPos = delta(p.positionId, cur.positionId);
  const dBu = delta(p.businessUnitId, cur.businessUnitId);
  const dLoc = delta(p.locationId, cur.locationId);
  const contractPosting=!!p.contractPostingId&&(p.kind==='contractRenewal'||p.kind==='employmentTypeChange');
  const desiredType = contractPosting&&p.kind==='employmentTypeChange' ? 'full_time' : p.employmentType;
  const dType = desiredType && desiredType !== cur.employmentType ? desiredType : undefined;
  const dGrade = delta(p.gradeId, cur.gradeId);
  const dManager = delta(p.managerEmploymentId, cur.managerEmploymentId);

  // Department is NOT NULL on the assignment — an empty submission means "unchanged", never "clear".
  if (dDept === null) throw new Error('Department is required.');
  // b7b22514 — an Entity Transfer with no destination is not a no-op, it is an unanswered question. Refused
  // by name rather than left to the nothingChanged guard below, whose message ("there are no changes to
  // record") would be true and useless. `dCompany === null` is an explicitly cleared select.
  if (isEntityTransfer && (!p.companyId || dCompany === null)) {
    throw new Error('Select the company this employee is transferring to.');
  }

  const flat: Partial<Record<MovementFlatField, string | null>> = {};
  for (const f of MOVEMENT_FLAT_FIELDS) {
    const d = delta(p[f], cur[f]);
    if (d !== undefined) flat[f] = d;
  }

  /**
   * 2260a06b — the Employee Type END DATES. Only the date of the RESULTING type is read (Contract End Date for a
   * contract, Internship End Date for an intern); a date posted for another type is dropped like a forged
   * company, because the form never offers it. A movement that CHANGES the type into Contract or Intern must
   * carry that type's end date, later than the effective date, and a change into Contract starts the contract
   * on the effective date. Every other rule (end after start/join, the open-renewal refusal) is the
   * setEmploymentInfo owner's, run by the info leg below.
   */
  const resultingType = dType ?? cur.employmentType;
  const endField = movementEndDateFieldFor(resultingType);
  const endDates: Partial<Record<MovementEndDateField | 'contractStartDate' | 'contractNumber', string | null>> = {};
  if (endField) {
    const d = delta(p[endField], cur[endField]);
    if (d !== undefined) endDates[endField] = d;
    if (dType) {
      const typed = p[endField]?.trim() || null;
      const name = endField === 'contractEndDate' ? 'Contract end date' : 'Internship end date';
      if (!typed) throw new Error(`${name} is required when the employment type changes to ${dType === 'contract' ? 'Contract' : 'Intern'}.`);
      if (typed <= p.effectiveDate) throw new Error(`${name} must be later than the effective date.`);
      if (dType === 'contract' && p.effectiveDate !== cur.contractStartDate) endDates.contractStartDate = p.effectiveDate;
    }
  }
  if (contractPosting) {
    if (!p.contractPostingId) throw new Error('An approved Contract posting is required.');
    const start = delta(p.contractStartDate, cur.contractStartDate);
    const end = delta(p.kind === 'employmentTypeChange' ? null : p.endDate, cur.contractEndDate);
    const number = p.kind === 'contractRenewal' ? delta(p.contractNumber, cur.contractNumber ?? null) : undefined;
    if (start !== undefined) endDates.contractStartDate = start;
    if (end !== undefined) endDates.contractEndDate = end;
    if (number !== undefined) endDates.contractNumber = number;
  }
  const periods: Partial<Record<MovementEmploymentPeriodField, string | null>> = {};
  for (const field of MOVEMENT_EMPLOYMENT_PERIOD_FIELDS) {
    const value = delta(p[field], cur[field] ?? null);
    if (value !== undefined) periods[field] = value;
  }
  for (const period of MOVEMENT_EMPLOYMENT_PERIODS) {
    if (!(period.value in periods) && !(period.unit in periods)) continue;
    const value = p[period.value] === undefined ? cur[period.value] : p[period.value];
    const unit = p[period.unit] === undefined ? cur[period.unit] : p[period.unit];
    if (value != null && value !== '' && !unit) throw new Error('Choose Month, Week or Day for the employment period.');
  }
  const periodsChanged = Object.keys(periods).length > 0;
  const endDatesChanged = Object.keys(endDates).length > 0;

  const dSalary =
    p.basicSalary !== undefined && Number(p.basicSalary) !== Number(cur.basicSalary ?? NaN)
      ? p.basicSalary
      : undefined;
  const dCurrency = delta(p.currency, cur.currency);
  const dPayMode = delta(p.payMode, cur.payMode);
  const dPaymentTerm = delta(p.paymentTerm, cur.paymentTerm);
  // Board 3d0e6c77 — the rate is money: compared to the cent, never as text ("150" and "150.00" are the same rate).
  // undefined = not given (the salary record keeps the current rate); null = an explicit clear.
  const dRate: number | null | undefined =
    p.rateAmount === undefined ? undefined
      : p.rateAmount === null ? (cur.rateAmount == null ? undefined : null)
        : cur.rateAmount != null && Math.round(Number(p.rateAmount) * 100) === Math.round(Number(cur.rateAmount) * 100) ? undefined
          : p.rateAmount;
  if (dRate != null && (!Number.isFinite(dRate) || dRate <= 0)) throw new Error('A valid rate greater than zero is required.');
  const dPaymentMethod = delta(p.paymentMethod,cur.paymentMethod??null);
  if(dPaymentMethod!==undefined&&dPaymentMethod!==null&&!(PAYMENT_METHODS as readonly string[]).includes(dPaymentMethod))throw new Error('Payment method is invalid.');

  /**
   * 3ced1040 — the CONFIRMATION delta. The confirmation date is not a field on the form: it IS the
   * movement's effective date, so the delta is that date against the one already stored.
   *
   * Counting it as a delta rather than exempting Confirmation from the nothingChanged guard is the
   * deliberate choice the plan asked to pin. The reporter requires confirming WITHOUT a salary
   * adjustment, and this gives them that — the confirmation is itself the change, so the movement saves
   * with an empty right-hand column — while keeping the guard's real job: re-submitting the same
   * confirmation date on an already-confirmed employee still changes nothing and is still refused.
   */
  if (p.kind === 'confirmation' && p.confirmationDate !== undefined && p.confirmationDate !== p.effectiveDate) {
    throw new Error('For a Confirmation movement, Confirmation Date must match Effective Date.');
  }
  const dConfirmation = delta(p.kind === 'confirmation' ? p.effectiveDate : p.confirmationDate, cur.confirmationDate);

  const assignmentChanged =
    dDept !== undefined || dPos !== undefined || dBu !== undefined || dLoc !== undefined || !!dType;
  const gradeChanged = dGrade !== undefined;
  const flatChanged = Object.keys(flat).length > 0;
  const managerChanged = dManager != null || (p.kind === 'reportingLineChange' && dManager === null);
  // An employee with no salary record yet has null currency / pay mode / payment term, so the form's
  // defaults would read as deltas and demand a salary the movement was never about. Structure-only
  // changes therefore need an existing record; setting the FIRST one stays the Basic Salary screen's job.
  const hasComp = cur.basicSalary != null;
  const compChanged =
    dSalary !== undefined ||
    (hasComp && (dCurrency !== undefined || dPayMode !== undefined || dPaymentTerm !== undefined || dRate !== undefined));

  const confirmationChanged = dConfirmation !== undefined;
  // b7b22514 — the company move is a change in its own right: an Entity Transfer that moves ONLY the
  // company (same department, same pay — the common case for a group restructure) must save. The join date
  // deliberately does NOT count on its own: it is derived from the effective date, so on its own it would
  // let a re-submitted transfer to the same company slip past the no-op guard.
  const companyChanged = dCompany !== undefined;
  const joinDateChanged = dJoinDate !== undefined;

  const nothingChanged =
    !assignmentChanged && !gradeChanged && !flatChanged && !managerChanged && !compChanged &&
    !confirmationChanged && !companyChanged && !endDatesChanged && !periodsChanged && dPaymentMethod===undefined;
  if (dSalary !== undefined && (!Number.isFinite(dSalary) || dSalary < 0)) {
    throw new Error('A valid basic salary amount is required.');
  }

  // The before/after audit list, and (as its field names) the conflict key. Salary is included by name so
  // two future-dated raises on the same day resolve against each other.
  const changes: MovementChange[] = [];
  const add = (field: string, before: string | null, after: string | null | undefined) => {
    if (after === undefined) return;
    changes.push({ field, before, after });
  };
  // b7b22514 — FIRST in the list, and both ids are recorded: this pair IS the audit answer to "which entity
  // did they leave and which did they join", read back years later without depending on today's column.
  add('companyId', cur.companyId, dCompany);
  add('joinDate', cur.joinDate, dJoinDate);
  add('departmentId', cur.departmentId, dDept);
  add('positionId', cur.positionId, dPos);
  add('businessUnitId', cur.businessUnitId, dBu);
  add('locationId', cur.locationId, dLoc);
  add('employmentType', cur.employmentType, dType);
  add('gradeId', cur.gradeId, dGrade);
  if (managerChanged) add('managerEmploymentId', cur.managerEmploymentId, dManager);
  for (const f of MOVEMENT_FLAT_FIELDS) add(f, cur[f], flat[f]);
  add('contractStartDate', cur.contractStartDate, endDates.contractStartDate);
  add('contractNumber', cur.contractNumber ?? null, endDates.contractNumber);
  for (const f of MOVEMENT_END_DATE_FIELDS) add(f, cur[f], endDates[f]);
  for (const field of MOVEMENT_EMPLOYMENT_PERIOD_FIELDS) add(field, cur[field] ?? null, periods[field]);
  if (dSalary !== undefined) add('basicSalary', cur.basicSalary, String(dSalary));
  if (hasComp) {
    add('currency', cur.currency, dCurrency);
    add('payMode', cur.payMode, dPayMode);
    add('paymentTerm', cur.paymentTerm, dPaymentTerm);
    if (dRate !== undefined) add('rateAmount', cur.rateAmount, dRate === null ? null : String(dRate));
  }
  // Named in `fields` too, so two pending confirmations of the same employee resolve against each other
  // through supersededScheduledIds exactly as two pending raises do.
  add('confirmationDate', cur.confirmationDate, dConfirmation);
  add('paymentMethod',cur.paymentMethod??null,dPaymentMethod);

  return {
    cur, periods, periodsChanged,
    dCompany, dJoinDate,
    dDept, dPos, dBu, dLoc, dType, dGrade, dManager, flat, endDates,
    dSalary, dCurrency, dPayMode, dPaymentTerm, dRate, dPaymentMethod, dConfirmation,
    assignmentChanged, gradeChanged, flatChanged, managerChanged, compChanged, hasComp,
    confirmationChanged, companyChanged, joinDateChanged, endDatesChanged,
    nothingChanged,
    changes,
    fields: changes.map((c) => c.field),
  };
}

/**
 * Board 0fa3eb53 — PAYROLL EFFECT: what one movement hands to payroll, and from which date: the Basic Salary record
 * (setCompensation: amount, currency, pay mode, payment term) and the Payment Method (setEmploymentPaymentMethod).
 * Derived from movementDeltas, the very deltas the comparison writer acts on (compChanged decides the salary write,
 * dPaymentMethod the payment-method write), so the movement import's check shows it without a second rule. Pure: no
 * read, no write. `cur` is the state the movement is diffed against (as of its effective date, the baseline
 * createMovementEventTx's own pre-check reads). A movement that is not a comparison kind has no payroll effect (only
 * `from`); null means the writer would refuse the input and reports why itself. A new movement's pay starts on its
 * effective date (the re-dating after closed payroll applies to corrections, never to a new movement).
 */
export type MovementPayrollEffect = { from: string; basicSalary?: string; currency?: string | null; payMode?: string | null; paymentTerm?: string | null; rateAmount?: string | null; paymentMethod?: string | null };
export function movementPayrollEffect(p: CreateMovementInput, cur: MovementCurrentState): MovementPayrollEffect | null {
  if (!isComparisonKind(p.kind)) return { from: p.effectiveDate };
  let d: ReturnType<typeof movementDeltas>;
  try { d = movementDeltas(p, cur); } catch { return null; }
  const effect: MovementPayrollEffect = { from: p.effectiveDate };
  if (d.compChanged) {
    const basicSalary = d.dSalary ?? Number(cur.basicSalary ?? NaN);
    if (!Number.isFinite(basicSalary)) return null;
    effect.basicSalary = String(basicSalary);
    effect.currency = d.dCurrency ?? cur.currency;
    effect.payMode = d.dPayMode ?? cur.payMode;
    effect.paymentTerm = d.dPaymentTerm ?? cur.paymentTerm;
    // Board 3d0e6c77 — the rate the new salary record carries (the given one, else the current one carried forward).
    effect.rateAmount = d.dRate !== undefined ? (d.dRate === null ? null : d.dRate.toFixed(2)) : cur.rateAmount;
  }
  if (d.dPaymentMethod !== undefined) effect.paymentMethod = d.dPaymentMethod;
  return effect;
}
/** The payroll effect of `p` (`kind` the resolved behaviour), its baseline read as of the effective date. Read-only. */
export async function movementPayrollEffectTx(tx: Tx, p: CreateMovementInput): Promise<MovementPayrollEffect | null> {
  if (!isComparisonKind(p.kind)) return { from: p.effectiveDate };
  if (!isCalendarDate(p.effectiveDate)) return null;
  return movementPayrollEffect(p, await currentStateTx(tx, p.employmentId, p.effectiveDate));
}

/**
 * 1d58019a Step 2 (ADR-0166) — the event type's FIELD CONTROLS and supporting documents, for one comparison
 * movement about to be written (a new one, or a correction being re-recorded).
 *
 * `p.kind` is the resolved behaviour and `p.typeCode` the catalogue code whose controls apply. "Changed" is
 * the writer's own delta rule (movementDeltas against `baseline`, the state the write itself will diff
 * against), so Required to Change means exactly "the after value differs from the current value", and a
 * field the form did not post is never mistaken for a change. `carriedFields` are fields a correction
 * already has documents for (copied forward from the movement it corrects).
 *
 * A type with NO stored controls and no documents returns before computing anything: today's behaviour,
 * byte for byte. Returns the validated documents for the caller to store once the write has its group id.
 */
async function assertMovementFieldRulesTx(
  tx: Tx,
  ctx: SessionContext,
  p: CreateMovementInput,
  carriedFields: readonly string[],
  baseline: () => Promise<MovementCurrentState>,
) {
  const documents = validateMovementDocuments(p.documents);
  const { configured, rules } = await movementFieldRulesTx(tx, ctx.tenantId, p.typeCode ?? p.kind, p.kind);
  if (!configured && !documents.length) return documents;
  const current=await baseline();
  // Publication owns manual BU controls globally. A date/pay-only movement needs no
  // company/tag read, including the released fixed Probation date-only port.
  const managed=await organisationManagedTx(tx);
  const activeRules=managed?rules.filter(rule=>rule.field!=='businessUnitId'):rules;
  if(managed&&documents.some(document=>document.field==='businessUnitId'))throw new Error('Business Unit is derived from Group structure and cannot take a manual change document.');
  const changed = new Set(movementDeltas(p,current).changes.map((c) => c.field));
  const supplied = new Set<string>([...documents.map((d) => d.field), ...carriedFields]);
  if(managed)supplied.delete('businessUnitId');
  const violations = movementFieldRuleViolations(activeRules, changed, supplied);
  // Board 3d0e6c77 — the rate has no control of its own (the stored Field Controls vocabulary is unchanged): it is part
  // of the pay structure and follows Pay Mode's. A type that may not change Pay Mode may not change the rate either.
  const payModeRule = activeRules.find((rule) => rule.field === 'payMode');
  if (changed.has('rateAmount') && payModeRule && (!payModeRule.included || !payModeRule.editable)) {
    violations.push({ code: payModeRule.included ? 'field_not_editable' : 'field_not_included', field: 'payMode' });
  }
  if (violations.length) throw new MovementFieldRuleError(violations[0]);
  return documents;
}

/** The fields the movement being corrected has documents for that its (new) type still accepts documents
 *  for — copied to the corrected movement, and counted towards "required". */
async function correctionDocumentFieldsTx(tx: Tx, ctx: SessionContext, p: CreateMovementInput, fromGroupId: string | null) {
  if (!fromGroupId || !isComparisonKind(p.kind)) return [];
  const { rules } = await movementFieldRulesTx(tx, ctx.tenantId, p.typeCode ?? p.kind, p.kind);
  const enabled = new Set<string>(rules.filter((r: MovementFieldRule) => r.document !== 'none').map((r) => r.field));
  return (await movementAttachmentFieldsTx(tx, ctx.tenantId, p.employmentId, fromGroupId)).filter((f) => enabled.has(f));
}

/** Store a correction's documents: the carried copies, then any newly uploaded. */
async function storeCorrectionDocumentsTx(
  tx: Tx,
  ctx: SessionContext,
  employmentId: string,
  fromGroupId: string | null,
  toGroupId: string,
  carriedFields: readonly string[],
  documents: Awaited<ReturnType<typeof assertMovementFieldRulesTx>>,
) {
  if (fromGroupId) await carryMovementAttachmentsTx(tx, ctx, employmentId, fromGroupId, toGroupId, carriedFields);
  if (documents.length) await saveMovementAttachmentsTx(tx, ctx, employmentId, toGroupId, documents);
}

/**
 * The comparison-form writer. HR submits the WHOLE right column, so the deltas — never the submitted
 * values — decide what is written: a field left at its current value must not produce an assignment
 * version, a compensation revision or a history row that says nothing happened.
 *
 * Every leg runs in ONE transaction (each writer's `outerTx`), so a movement that moves department, grade,
 * division and salary either lands whole or not at all. The FIRST leg with a real delta carries the
 * primary movement tag and owns the history row; the rest are tagged `secondary` and share its `groupId`,
 * which is how the detail view finds the flat-column before/after and the full sequence span.
 *
 * 941c9dac — `opts` is how the scheduled-movement sweep re-uses this writer verbatim. It passes the
 * SCHEDULED event's groupId and `allSecondary`, so every leg becomes a companion of the scheduled event
 * that is already on the history: the movement keeps exactly ONE row, whose status simply moves from
 * Pending to Applied. Without `allSecondary` the first leg would take the primary tag and the employee
 * would sprout a second, duplicate history row on the morning the movement took effect.
 */
/**
 * Board 4604dccc (ADR 2026-11-15 dated information corrections) — an information-only correction is a dated boundary, not a wall. A placement
 * movement dated before one lifts the correction-created versions after its date, writes through the ordinary
 * legs below, and puts each correction back on its own Effective Date (core/movement-history.ts). Every caller
 * of the comparison writer gets this: New Event, the import's ordered sequence, the effective-order replay of
 * later movements and an older event's correction.
 */
async function applyComparisonMovementTx(
  tx: Tx,
  ctx: SessionContext,
  p: CreateMovementInput,
  kind: ComparisonKind,
  opts?: { groupId?: string; allSecondary?: boolean },
) {
  const write = async () => {
  // Acquire the person owner before any info/assignment leg can lock employment.
  await lockEmploymentStatutoryOwnerTx(tx,p.employmentId);
  const placement = !contractPostingMovementAuthorityTx(tx,p as unknown as Record<string,unknown>)&&(movementHasOrganisationInput(p) || (p.companyId !== undefined && p.companyId !== null));
  const lifted = placement && isCalendarDate(p.effectiveDate) && p.effectiveDate <= todayInKualaLumpur()
    ? await liftCorrectionBoundariesTx(tx, ctx, p.employmentId, p.effectiveDate)
    : null;
  if (placement) await assertCompanyRecordAgreesTx(tx, ctx, p, lifted?.boundaries.map(boundary => boundary.liftedId) ?? []);
  const written = await applyComparisonLegsTx(tx, ctx, p, kind, opts);
  if (lifted) await reapplyCorrectionBoundariesTx(tx, ctx, p.employmentId, lifted);
  return written;
  };
  if (probationMovementAuthorityTx(tx, p)) return write();
  if(hasContractPostingHistorySourceTx(tx,p.employmentId))return withContractPostingProtectedStepTx(tx,p.employmentId,write);
  return withProtectedMovementHistoryTx(tx, ctx, p.employmentId, write, message => new MovementNotCorrectableError(message));
}

/**
 * The placement legs record the employee's organisation tags as at the movement date, and the tag owner refuses a
 * company that app.company_org_employment_company does not give for that date. That SQL owner answers from the
 * "before" company of the earliest information correction dated after the day and saved after the correction in
 * force on it (ADR-0163's before-image rule, bounded by migration 5696: the latest saved correction controls). Where
 * the two disagree the movement is refused here, typed and naming that correction, instead of a database error (ADR
 * 2026-11-15 dated information corrections, Consequences). Board 43b22d5e (revision 6, migration 8160): a deleted
 * (withdrawn) correction takes no part, here or in the SQL owner; only active records decide.
 */
async function assertCompanyRecordAgreesTx(tx: Tx, ctx: SessionContext, p: CreateMovementInput, liftedVersionIds: readonly string[]) {
  if (!isCalendarDate(p.effectiveDate)) return;
  // Board 4604dccc r4 (5696): only a before-image of a correction saved after the one in force contradicts the
  // movement; without one the owner answers from the dated record, which the movement itself writes.
  const owner = await correctionCompanyRecordOnTx(tx, ctx.tenantId, p.employmentId, p.effectiveDate);
  if (!owner?.companyId) return;
  const [emp] = await tx.select({ companyId: employment.companyId }).from(employment).where(eq(employment.id, p.employmentId)).limit(1);
  const recorded = p.kind === 'entityTransfer' && p.companyId ? p.companyId : emp?.companyId;
  if (!recorded || owner.companyId === recorded) return;
  // The refusal path only: the company's name, the tenant's own name for the event type, and the correction's
  // Employment History line (its live version, or that of the edit that replaced it), so New Event and Edit can name
  // them and link to the line.
  const [named] = await tx.select({ name: company.legalName }).from(company)
    .where(and(eq(company.tenantId, ctx.tenantId), eq(company.id, owner.companyId))).limit(1);
  const type = p.typeCode ?? p.kind;
  const [configured] = await tx.select({ label: movementEventType.label }).from(movementEventType)
    .where(and(eq(movementEventType.tenantId, ctx.tenantId), eq(movementEventType.code, type))).limit(1);
  // Board 87938611 — and the correction's Edit and Delete, so HR can fix it in one step.
  const target = await correctionRecordTargetTx(tx, ctx.tenantId, p.employmentId, owner.eventId, liftedVersionIds);
  throw new CorrectionCompanyConflictError(p.effectiveDate, { code: type, label: configured?.label ?? null }, {
    eventId: owner.eventId, effectiveOn: owner.effectiveOn, fields: owner.fields, companyId: owner.companyId,
    companyName: named?.name ?? null, versionId: target?.versionId ?? null,
    actions: target ? { eventId: target.eventId, effectiveOn: target.effectiveOn, edit: target.edit, delete: target.delete } : null,
  });
}

async function applyComparisonLegsTx(
  tx: Tx,
  ctx: SessionContext,
  p: CreateMovementInput,
  kind: ComparisonKind,
  opts?: { groupId?: string; allSecondary?: boolean },
) {
  const remarks = p.remarks?.trim() || null;
  const endDate = p.endDate?.trim() || null;
  const groupId = opts?.groupId ?? randomUUID();

  {
    const baselineDate = opts?.allSecondary || kind === 'reportingLineChange' ? p.effectiveDate : todayInKualaLumpur();
    const cur = {...await currentStateTx(tx, p.employmentId, baselineDate), paymentMethod: await employmentPaymentMethodOnTx(tx, p.employmentId, p.effectiveDate)};
    const d = movementDeltas(p, cur);
    const {
      periods, periodsChanged,
      dCompany, dJoinDate,
      dDept, dPos, dBu, dLoc, dType, dGrade, dManager, flat, endDates,
      dSalary, dCurrency, dPayMode, dPaymentTerm, dRate, dPaymentMethod, dConfirmation,
      assignmentChanged, gradeChanged, flatChanged, compChanged, confirmationChanged,
      companyChanged, joinDateChanged, endDatesChanged,
    } = d;

    if (d.nothingChanged) {
      throw new MovementNoChangeError();
    }

    // 941c9dac — seeded TRUE by the sweep, which makes EVERY leg secondary because the scheduled event
    // already owns the history row (see the `opts` note in the doc comment).
    let primaryTaken = opts?.allSecondary === true;
    /** Primary for the first leg with a real delta, `secondary` for every leg after it. */
    const tag = (opts: { withRemarks: boolean }): MovementTag => {
      // 476f23ed — the TAG carries the catalogue code (what the organisation calls this event); `kind`
      // carries the behaviour that just ran. They are identical for every built-in type.
      const t: MovementTag = { type: p.typeCode ?? kind, groupId, effectiveDate: p.effectiveDate };
      if(contractPostingMovementAuthorityTx(tx,p as unknown as Record<string,unknown>))t.contractPostingId=p.contractPostingId;
      // ADR-0030 redact-to-reference: comp events never carry remark text — it lives on the comp row.
      if (opts.withRemarks) {
        t.remarks = remarks;
        t.endDate = endDate;
      }
      if (primaryTaken) t.secondary = true;
      primaryTaken = true;
      return t;
    };

    // 3ced1040 — the flat org columns and the CONFIRMATION DATE share one leg, because they share one
    // writer. Confirmation is a comparison kind now, and the date it sets rides on the same
    // setEmploymentInfo call rather than a second one: two calls would be two `employment.info.updated`
    // events for one movement, and the rollback would have to undo them in the right order to be correct.
    // setEmploymentInfo re-derives finalConfirmationDate from it, which is what flips the derived
    // Employee Status from Probation to Confirmed — there is no status column to write.
    const infoLeg = async () => {
      if (!flatChanged && !confirmationChanged && !joinDateChanged && !endDatesChanged && !periodsChanged) return;
      await setEmploymentInfo(
        ctx,
        {
          employmentId: p.employmentId,
          ...flat,
          ...periods,
          // 2260a06b — the type end dates (and a new contract's start) ride on the same info leg, after the
          // assignment leg has written the new type, so the owner validates them for the type they belong to.
          ...endDates,
          ...(confirmationChanged ? { confirmationDate: dConfirmation } : {}),
          // b7b22514 — the Entity Transfer's new current-company Join Date rides on the SAME
          // setEmploymentInfo call as the flat columns, for the reason Confirmation's date does: two calls
          // would be two `employment.info.updated` events for one movement, and the rollback would have to
          // undo them in the right order to be correct. setEmploymentInfo's gate accepts the entityTransfer
          // tag, so this column keeps exactly one writer.
          ...(joinDateChanged ? { joinDate: dJoinDate } : {}),
          movement: tag({ withRemarks: true }),
        },
        tx,
      );
    };

    /**
     * 3ced1040 — a CONFIRMATION runs its info leg FIRST, so that leg (and not whichever other one happens
     * to come first) takes the primary tag and owns the history row.
     *
     * Keep Confirmation's historical primary identity: the info leg owns the confirmation date.
     * Every comparison leg now also freezes the entered effective day in its movement tag, so a grade
     * or flat-column primary no longer substitutes the day HR keyed a backdated movement. The leg
     * ordering and primary/secondary grouping remain unchanged.
     */
    if (confirmationChanged) await infoLeg();

    /**
     * b7b22514 — THE COMPANY LEG RUNS FIRST, and the ordering carries two separate loads.
     *
     * It owns the HISTORY ROW. The primary tag goes to the first leg with a real delta, and for an Entity
     * Transfer that has to be this one: its event is the only one carrying both company ids, and it is the
     * only effective-dated leg of a company-only transfer (a restructure that moves nobody's department
     * writes no assignment version at all, so any other ordering would leave the movement with no row).
     *
     * And it makes every later leg resolve against the DESTINATION. setEmploymentAssignment,
     * setEmploymentGrade and setReportingLine all read `employment.company_id` for their own guards; with
     * the flip already applied in this transaction they validate against the company the employee is
     * moving TO, without any of them learning that a company move exists.
     *
     * What travels to the guard is the DELTAS, not the result. The leg resolves the carry-forwards from the
     * open assignment and reporting line itself, so a field this form cannot move — cost centre — is still
     * checked against the destination. That is the case a caller-assembled placement would have quietly
     * dropped, and it is the one most likely to dangle.
     */
    if (companyChanged && dCompany) {
      await transferEmploymentCompanyTx(tx, ctx, {
        employmentId: p.employmentId,
        newCompanyId: dCompany,
        effectiveDate: p.effectiveDate,
        placement: {
          departmentId: dDept,
          positionId: dPos,
          businessUnitId: dBu,
          locationId: dLoc,
          managerEmploymentId: dManager,
        },
        // 3c88d593 — the type delta travels with the company leg now, because that leg writes the
        // assignment version (see below).
        ...(dType ? { employmentType: dType } : {}),
        movement: tag({ withRemarks: true }),
      });
    }

    /**
     * 3c88d593 — `&& !companyChanged`, and it is not a narrowing: the leg still runs, one call earlier.
     *
     * transferEmploymentCompanyTx now writes the assignment version itself, because the legal entity is
     * an effective-dated dimension OF that version (migration 0440) and there is no way to record a
     * company move without writing one. It is handed the same deltas as this call — department, position,
     * business unit, location, and since this item the employment type — so the version it writes is the
     * version this branch would have written, plus the company.
     *
     * Leaving both to run would close the version the transfer just opened and open a second one on the
     * SAME date, leaving a zero-length row and projecting a movement that moved twice. So on an Entity
     * Transfer the entity leg owns the assignment, and every other kind is untouched.
     */
    if (assignmentChanged && !companyChanged) {
      // ONE assignment writer for every comparison kind, Transfer included. transferEmployee is NOT used
      // here even though Transfer is its historical path: it silently drops business_unit_id on the new
      // version (it predates the column), so a Transfer submitted from a form that also shows Business Unit
      // would wipe it. setEmploymentAssignment carries every dimension forward and, since 08913328, owns
      // Work Location too — so one CLOSE+INSERT covers the whole assignment leg with no zero-length row.
      await setEmploymentAssignment(
        ctx,
        {
          employmentId: p.employmentId,
          effectiveDate: p.effectiveDate,
          departmentId: dDept ?? undefined,
          positionId: dPos,
          businessUnitId: dBu,
          locationId: dLoc,
          employmentType: dType,
          movement: tag({ withRemarks: true }),
        },
        tx,
      );
    }

    if (gradeChanged) {
      // 7ee0135e Stage 2 — record the OUTGOING Job Grade period's entitlement tables while the old grade is still in
      // place (core/benefit-period-snapshot.ts). Write-once audit for the Benefit Effective card; nothing that
      // decides entitlement, balances, approvals or pay reads it.
      await recordBenefitPeriodSnapshotTx(tx, ctx, { employmentId: p.employmentId, movementId: groupId, effectiveDate: p.effectiveDate });
      await setEmploymentGrade(
        ctx,
        { employmentId: p.employmentId, gradeId: dGrade ?? null, movement: tag({ withRemarks: true }) },
        tx,
      );
    }

    // Every other kind keeps the info leg where it always was — after grade, before the reporting line.
    if (!confirmationChanged) await infoLeg();

    // `dManager != null` rather than the equivalent `managerChanged` flag purely so TypeScript keeps the
    // narrowing to a non-null string through the call below (the flag is computed in movementDeltas, so
    // control-flow analysis cannot tie the two together).
    if (dManager !== undefined && kind === 'reportingLineChange') {
      await writeDirectSuperiorTx(tx, ctx, {
        employmentId: p.employmentId, managerEmploymentId: dManager,
        effectiveDate: p.effectiveDate, movement: tag({ withRemarks: true }),
      });
    } else if (dManager != null) {
      await setReportingLine(
        ctx,
        {
          subordinateEmploymentId: p.employmentId,
          managerEmploymentId: dManager,
          lineType: 'administrative',
          validFrom: p.effectiveDate,
          movement: tag({ withRemarks: true }),
        },
        tx,
      );
    }

    if (compChanged) {
      const basicSalary = dSalary ?? Number(cur.basicSalary ?? NaN);
      if (!Number.isFinite(basicSalary)) throw new Error('A valid basic salary amount is required.');
      await setCompensation(
        ctx,
        {
          employmentId: p.employmentId,
          basicSalary,
          ...(dCurrency ? { currency: dCurrency } : {}),
          ...(dPayMode ? { payMode: dPayMode } : {}),
          ...(dPaymentTerm ? { paymentTerm: dPaymentTerm } : {}),
          // Board 3d0e6c77 — a given rate; omitted keeps the current one (the salary owner's carry-forward).
          ...(dRate !== undefined ? { rateAmount: dRate } : {}),
          ...(remarks ? { remarks } : {}),
          // 646355e5 — an acknowledged correction never re-dates a salary into closed months.
          effectiveFrom: hasClosedPayrollCorrectionAuthorityTx(tx, p.employmentId)
            ? await salaryStartAfterClosedPayrollTx(tx, p.employmentId, p.effectiveDate)
            : p.effectiveDate,
          movement: tag({ withRemarks: false }),
        },
        tx,
      );
    }

    if(dPaymentMethod!==undefined)await setEmploymentPaymentMethod(ctx,{employmentId:p.employmentId,paymentMethod:dPaymentMethod as PaymentMethod|null,effectiveDate:p.effectiveDate,movement:tag({withRemarks:false})},tx);

    // 941c9dac — the change list travels back to the sweep, which stores it on the applied event as the
    // permanent "what changed, from what to what" record of the automatic application.
    return { employmentId: p.employmentId, changes: d.changes, groupId };
  }
}

/**
 * 941c9dac — the fields of the submitted right column, frozen onto the scheduled event so the sweep can
 * replay EXACTLY what HR typed months later. `undefined` (the form did not offer the field) is dropped
 * rather than stored as null, because JSON has no `undefined`: round-tripping it as null would turn
 * "leave the Work Location alone" into "clear the Work Location" on the morning the movement applies.
 */
function scheduledInputOf(p: CreateMovementInput): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of MOVEMENT_PENDING_COMPARISON_FIELDS) {
    const v = (p as Record<string, unknown>)[k];
    if (v !== undefined) out[k] = v;
  }
  if(p.contractPostingId){
    out.contractPostingId=p.contractPostingId;
    out.contractStartDate=p.contractStartDate;
    out.contractNumber=p.contractNumber;
  }
  return out;
}

/**
 * 941c9dac — record a FUTURE-dated movement as an INTENT and write nothing else.
 *
 * This is the whole fix. Previously every kind went straight to the writers, which CLOSE the open dated
 * row and INSERT a new one carrying the movement's effective date — leaving the NEW row open. Since the
 * Employment tab (and the ESS profile, the directory, the org chart and analytics) all resolve "current"
 * as the OPEN row rather than as-of today, a promotion keyed today and effective next month became
 * current the instant it was saved. Deferring the WRITE fixes every one of those readers at once, which
 * changing the reads could not have done: the flat `employment` columns (job grade, Division … Category)
 * are not effective-dated at all, so there is no as-of read to switch them to.
 *
 * The deltas are computed and validated HERE, at keying time, so HR finds out immediately that the
 * movement is a no-op or that the department is missing — not silently, months later, inside a cron job.
 * The field list they produce is frozen onto the event as the conflict key; the VALUES are recomputed
 * against live state when the movement actually applies.
 */
async function scheduleMovementTx(
  tx: Tx,
  ctx: SessionContext,
  p: CreateMovementInput,
  kind: ComparisonKind,
  admission?: { baseline?: MovementCurrentState; capture?: (baseline: MovementCurrentState) => void },
) {
  // Always reread the real subject under current RLS. Only the canonical rollback rehearsal below can
  // supply a verified predecessor state for a future sequence; ordinary New Event/Edit use live state.
  await lockMovementSubjectTx(tx,p.employmentId);
  const live = await currentStateTx(tx, p.employmentId,
    admission?.capture || kind === 'reportingLineChange' ? p.effectiveDate : todayInKualaLumpur());
  if (kind === 'reportingLineChange' && p.managerEmploymentId) {
    await assertDirectSuperiorCandidateTx(tx, ctx, {
      employmentId: p.employmentId, managerEmploymentId: p.managerEmploymentId, from: p.effectiveDate,
    });
  }
  const cur = admission?.baseline ?? live;
  const d = movementDeltas(p, cur);
  // Board ba3d0460 — a future record-only event is kept as a pending line with no intended values; the sweep
  // marks it applied on its date and writes nothing (applyDueMovementsTx).
  const recordOnly = d.nothingChanged && recordOnlyRequested(tx, p, kind);
  if (d.nothingChanged && !recordOnly) throw new MovementNoChangeError();
  if (recordOnly) await assertRecordOnlyWithinEmploymentTx(tx, ctx, p, p.typeCode ?? kind);
  await assertMovementDateOrderTx(tx,ctx,p,d.fields);
  admission?.capture?.({...cur});

  const remarks = p.remarks?.trim() || null;
  const endDate = p.endDate?.trim() || null;
  const groupId = randomUUID();
  if (recordOnly) {
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'employment',
      aggregateId: p.employmentId,
      eventType: 'employment.movement.scheduled',
      actor: actorOf(ctx),
      subjectEmploymentId: p.employmentId,
      payload: {
        type: p.typeCode ?? kind, effectiveDate: p.effectiveDate, endDate, remarks,
        recordOnly: true, fields: [], input: {},
        movement: { type: p.typeCode ?? kind, groupId, remarks, endDate } satisfies MovementTag,
      },
    });
    return { employmentId: p.employmentId, scheduled: true as const, effectiveDate: p.effectiveDate, groupId, recordOnly: true as const };
  }
  await appendEvent(tx, {
    tenantId: ctx.tenantId,
    aggregateType: 'employment',
    aggregateId: p.employmentId,
    eventType: 'employment.movement.scheduled',
    actor: actorOf(ctx),
    subjectEmploymentId: p.employmentId,
    payload: {
      // 476f23ed — the catalogue code, so a pending movement reads on the history as the type HR chose.
      // The sweep resolves it back to a behaviour kind when it applies (applyDueMovementsTx).
      type: p.typeCode ?? kind,
      effectiveDate: p.effectiveDate,
      endDate,
      remarks,
      /** The conflict key — the fields this movement intends to move (see supersededScheduledIds). */
      fields: d.fields,
      ...(kind === 'reportingLineChange' ? { previousManagerEmploymentId: cur.managerEmploymentId } : {}),
      /** What HR typed, replayed verbatim by the sweep on the effective date. */
      input: scheduledInputOf(p),
      // The tag is what makes this event the OWNER of the history row: the sweep's legs share this
      // groupId and are all `secondary`, so the movement keeps exactly one line in the history.
      movement: { type: p.typeCode ?? kind, groupId, remarks, endDate,
        ...(contractPostingMovementAuthorityTx(tx,p as unknown as Record<string,unknown>)?{contractPostingId:p.contractPostingId}:{}),
      } satisfies MovementTag,
    },
  });
  return { employmentId: p.employmentId, scheduled: true as const, effectiveDate: p.effectiveDate, groupId };
}

/**
 * Board ba3d0460 — HR asked to keep a no-change event as a record only, and its behaviour admits that
 * (recordOnlyMovementKind: every comparison behaviour except Entity Transfer and the Contract Renewal posting).
 * A Contract Personnel posting never arrives as a record-only event.
 */
function recordOnlyRequested(tx: Tx, p: CreateMovementInput, kind: string): boolean {
  return p.recordOnly === true && recordOnlyMovementKind(kind) && !p.contractPostingId
    && !contractPostingMovementAuthorityTx(tx, p as unknown as Record<string, unknown>);
}

/**
 * Board ba3d0460 — the Effective Date rule a writer would otherwise enforce. A record-only event runs no writer,
 * so it is checked here: on or after the Group Join Date and not after a recorded exit.
 *
 * A record only is also refused when the same event type already stands on the same Effective Date (pending or
 * applied, not rolled back): it would add a second identical line that changes nothing. This keeps a re-run of the
 * same Movement import file a refusal ("would not change the employee") instead of a duplicate line per row.
 */
async function assertRecordOnlyWithinEmploymentTx(tx: Tx, ctx: SessionContext, p: CreateMovementInput, type: string) {
  const [dates] = await tx.select({ hiredOn: employment.hiredOn, terminatedOn: employment.terminatedOn,
    lastWorkingDate: employment.lastWorkingDate, resignationDate: employment.resignationDate })
    .from(employment).where(eq(employment.id, p.employmentId)).limit(1);
  if (!dates) throw new Error('Employment not found');
  if (p.effectiveDate < dates.hiredOn) throw new MovementBeforeGroupJoinDateError(dates.hiredOn);
  const exit = [dates.terminatedOn, dates.lastWorkingDate, dates.resignationDate].filter((date): date is string => !!date).sort()[0];
  if (exit && p.effectiveDate > exit) throw new Error('The Effective Date must fall within the employee’s employment.');
  const { rows, events } = await projectRows(tx, ctx.tenantId, p.employmentId);
  if (rows.some(row => !row.reversed && row.effectiveDate === p.effectiveDate
    && recordedMovementKind(row, groupEventsOf(events, row)) === type)) {
    throw new MovementNoChangeError('This movement is already recorded on this Effective Date and would not change anything — there is nothing new to record.');
  }
}

/**
 * Board ba3d0460 — save a record-only event dated today or earlier: the standard `employment.movement.recorded`
 * event with an empty change set, tagged so it owns its Employment History line (and any supporting documents).
 * No owner writer runs: assignment, grade, pay, payment method, reporting line and employment dates are untouched,
 * so nothing later needs replaying and payroll has nothing to recalculate.
 */
async function recordOnlyMovementTx(tx: Tx, ctx: SessionContext, p: CreateMovementInput, kind: string) {
  await assertRecordOnlyWithinEmploymentTx(tx, ctx, p, p.typeCode ?? kind);
  await assertMovementDateOrderTx(tx, ctx, p, []);
  const remarks = p.remarks?.trim() || null;
  const endDate = p.endDate?.trim() || null;
  const groupId = randomUUID();
  const type = p.typeCode ?? kind;
  await appendEvent(tx, {
    tenantId: ctx.tenantId,
    aggregateType: 'employment',
    aggregateId: p.employmentId,
    eventType: 'employment.movement.recorded',
    actor: actorOf(ctx),
    subjectEmploymentId: p.employmentId,
    payload: {
      type, effectiveDate: p.effectiveDate, endDate, remarks, recordOnly: true, fields: [], changes: [],
      movement: { type, groupId, remarks, endDate } satisfies MovementTag,
    },
  });
  return { employmentId: p.employmentId, groupId, recordOnly: true as const, changes: [] as MovementChange[] };
}

/** Board 8753bcbc — "the same event": the same type on the same Effective Date. */
export const movementEventKey = (type: string, effectiveDate: string) => `${effectiveDate}|${type}`;
/** Board 8753bcbc — every live event of one employee as movementEventKey values, under both the name it is shown with
 *  and the type it was recorded as (a Termination for resignation shows as Resignation). One projection answers for all
 *  the rows of a "Historical records only" import, which skips a row that is already on record. */
export async function movementEventKeysTx(tx: Tx, ctx: SessionContext, employmentId: string): Promise<Set<string>> {
  const { rows, events } = await projectRows(tx, ctx.tenantId, employmentId);
  return new Set(rows.filter(row => !row.reversed).flatMap(row =>
    [row.kind, recordedMovementKind(row, groupEventsOf(events, row))].map(kind => movementEventKey(kind, row.effectiveDate))));
}

/** Board 8753bcbc — the movements of one employee that are already rolled back (one projection). A whole-import revert of
 *  historical records has nothing left to do for one HR deleted on its own, or a replacing import removed. */
export async function reversedMovementIdsTx(tx: Tx, ctx: SessionContext, employmentId: string): Promise<Set<string>> {
  const { rows } = await projectRows(tx, ctx.tenantId, employmentId);
  return new Set(rows.filter(row => row.reversed).map(row => row.id));
}

/**
 * Board 8753bcbc — keep one HISTORICAL RECORD: a single `employment.movement.recorded` event, recorded as a record only
 * and marked with the import and file row it came from. No owner writer runs, for any event type: employment,
 * assignment, pay, reporting line, probation, leave, payroll and letters are untouched, and no later event is replayed.
 *
 * `given` is the row's other details exactly as written. They are kept apart from fields, changes, before, after and
 * input, which describe what an event changed, so no replay or report can read them as facts. Pay cells go to the
 * protected pay store; the event says only that they exist.
 *
 * The import (core/movement-import-historical.ts) has resolved the type, checked the date and the employee, and holds
 * the employee's lock.
 */
export async function recordHistoricalMovementTx(tx: Tx, ctx: SessionContext, p: {
  employmentId: string; companyId: string; type: string; effectiveDate: string; given: HistoricalGiven; pay: HistoricalPay; mark: HistoricalImportMark;
}): Promise<string> {
  assertMovementAdmin(ctx, 'record a movement');
  if (!isCalendarDate(p.effectiveDate) || p.effectiveDate > todayInKualaLumpur()) throw new Error('A historical record needs a past date.');
  const { remarks, ...given } = p.given;
  const keepsPay = Object.keys(p.pay).length > 0;
  const id = await appendEvent(tx, {
    tenantId: ctx.tenantId, aggregateType: 'employment', aggregateId: p.employmentId,
    eventType: 'employment.movement.recorded', actor: actorOf(ctx), subjectEmploymentId: p.employmentId,
    payload: {
      type: p.type, effectiveDate: p.effectiveDate, endDate: null, remarks: remarks ?? null, recordOnly: true,
      historicalImport: { attemptId: p.mark.attemptId, row: p.mark.row }, fields: [], changes: [], given,
      ...(keepsPay ? { hasPayEvidence: true } : {}),
    },
  }, { returnId: true });
  if (keepsPay) await storeHistoricalPayTx(tx, p.employmentId, id, p.companyId, p.pay);
  return id;
}

// Resignation information is a lifecycle effect, not a termination or final-pay command.
const RESIGNATION_INFO_FIELDS=['tenderResignationDate','resignationDate','lastWorkingDate'] as const;
function resignationFinancialDates(group:RawEvent[]):string[]{return group.flatMap(event=>{const payload=event.payload as {before?:Record<string,string|null>;after?:Record<string,string|null>};return ['resignationDate','lastWorkingDate'].flatMap(field=>payload?.before?.[field]===payload?.after?.[field]?[]:[payload?.before?.[field],payload?.after?.[field]]).filter((date):date is string=>!!date);});}
/**
 * 7da649d3 — the exit DATES of a scheduled Termination or Resignation, written when it is saved.
 *
 * Employee Status reads least(resignationDate, lastWorkingDate, terminatedOn) against the HR date, and payroll reads
 * the employment end date (payrollEmploymentEnd: the earlier of terminatedOn and resignationDate; the last working
 * day only when both are empty), so writing the dates now gives Active — Serving Notice and a prorated final month at once, while
 * terminated_on and the assignment/reporting-line closure still wait for the sweep on the effective date.
 * A SECONDARY leg under the scheduled event's groupId: one history row, and a cancel or correction undoes it
 * through the ordinary info-leg inverse. Only changed fields are written. Closed payroll is never rewritten:
 * its issued documents are retained first, and processed (not closed) runs are marked for reprocessing.
 * 7da649d3 (owner decision 2026-11-25) — the threshold is payroll's last day, before and after the write. A last
 * working day that moves while the Resignation Date stays put changes status timing, not pay, so it marks nothing.
 */
async function writeScheduledExitDatesTx(
  tx:Tx,ctx:SessionContext,employmentId:string,
  dates:Partial<Record<typeof RESIGNATION_INFO_FIELDS[number],string|null>>,tag:MovementTag,
){
  const [current]=await tx.select({tenderResignationDate:employment.tenderResignationDate,resignationDate:employment.resignationDate,lastWorkingDate:employment.lastWorkingDate,terminatedOn:employment.terminatedOn}).from(employment).where(eq(employment.id,employmentId));
  if(!current)throw new Error('Employment not found.');
  const set:Partial<Record<typeof RESIGNATION_INFO_FIELDS[number],string|null>>={};
  for(const field of RESIGNATION_INFO_FIELDS)if(dates[field]!==undefined&&(dates[field]??null)!==(current[field]??null))set[field]=dates[field]??null;
  if(!Object.keys(set).length)return;
  // Only payroll's last day moves payroll; the tender date is display information.
  const endBefore=payrollLeavingDate(current),endAfter=payrollLeavingDate({...current,...set});
  const thresholds=endBefore===endAfter?[]:[endBefore,endAfter].filter((date):date is string=>!!date).sort();
  if(thresholds.length&&overlapsClosedPeriod(await closedPeriodsTx(tx,employmentId),thresholds[0],null))await preserveMovementPayrollTx(tx,employmentId,message=>new MovementNotCorrectableError(message));
  await withExitDateAuthorityTx(tx,employmentId,()=>setEmploymentInfo(ctx,{employmentId,...set,movement:{...tag,secondary:true}},tx));
  // A no-op inside a Movement correction/delete plan, which invalidates its own final windows.
  if(thresholds.length)await markWorkforcePayrollInputsChangedTx(tx,ctx,{employmentId,from:thresholds[0]});
}
async function resignationValuesTx(tx:Tx,p:CreateMovementInput){
  await lockEmploymentStatutoryOwnerTx(tx,p.employmentId);
  const [before]=await tx.select({hiredOn:employment.hiredOn,tenderResignationDate:employment.tenderResignationDate,resignationDate:employment.resignationDate,lastWorkingDate:employment.lastWorkingDate}).from(employment).where(eq(employment.id,p.employmentId)).for('update');
  if(!before)throw new Error('Employment not found.');
  if(!isCalendarDate(p.effectiveDate)||p.effectiveDate<before.hiredOn)throw new Error('A valid effective date on or after the hire date is required.');
  const value=(raw:string|null|undefined,current:string|null)=>raw===undefined?current:raw?.trim()||null;
  const next={tenderResignationDate:value(p.tenderResignationDate,p.effectiveDate),resignationDate:value(p.resignationEffectiveDate,before.resignationDate),lastWorkingDate:value(p.endDate,before.lastWorkingDate)};
  for(const date of Object.values(next))if(date!==null&&(!isCalendarDate(date)||date<before.hiredOn))throw new Error('Resignation dates must be valid dates on or after the hire date.');
  // 7da649d3 (owner decision 2026-11-25) — the Last Working Day is the final physical working day and may be earlier
  // than the Resignation Date (annual leave cleared after it); payroll pays to the Resignation Date.
  if(next.tenderResignationDate&&next.resignationDate&&next.tenderResignationDate>next.resignationDate||next.lastWorkingDate&&next.resignationDate&&next.lastWorkingDate>next.resignationDate||next.tenderResignationDate&&next.lastWorkingDate&&next.tenderResignationDate>next.lastWorkingDate)throw new Error('Resignation dates must follow tender date, last working date, then resignation date.');
  const changes=RESIGNATION_INFO_FIELDS.filter(field=>before[field]!==next[field]).map(field=>({field,before:before[field],after:next[field]}));
  const thresholds=changes.filter(change=>change.field!=='tenderResignationDate');
  const from=[p.effectiveDate,...thresholds.flatMap(change=>[change.before,change.after]).filter((date):date is string=>!!date)].sort()[0];
  // 646355e5 — an acknowledged correction owns this window (closed-payroll-correction-authority).
  if(thresholds.length&&!hasClosedPayrollCorrectionAuthorityTx(tx,p.employmentId)&&overlapsClosedPeriod(await closedPeriodsTx(tx,p.employmentId),from,null))throw new Error('A closed payroll run relied on this movement. Reopen that payroll before correcting the movement.');
  return {before,next,changes};
}
async function applyResignationMovementTx(tx:Tx,ctx:SessionContext,p:CreateMovementInput,opts?:{groupId?:string;allSecondary?:boolean}){
  const {next,changes}=await resignationValuesTx(tx,p);if(!changes.length)throw new MovementNoChangeError();
  // Changing exit thresholds can affect any later closed payroll period. Apply and reverse share
  // the existing Movement guard; no final-pay, assignment-end or encashment owner is invoked here.
  const groupId=opts?.groupId??randomUUID();
  await withExitDateAuthorityTx(tx,p.employmentId,()=>setEmploymentInfo(ctx,{employmentId:p.employmentId,...next,movement:{type:'resignation',groupId,effectiveDate:p.effectiveDate,endDate:next.lastWorkingDate,remarks:p.remarks?.trim()||null,secondary:opts?.allSecondary}},tx));
  return {employmentId:p.employmentId,groupId,changes};
}
async function recordResignationMovementTx(tx:Tx,ctx:SessionContext,p:CreateMovementInput){
  const {next,changes}=await resignationValuesTx(tx,p);
  if(!changes.length)throw new MovementNoChangeError();
  if(p.effectiveDate<=todayInKualaLumpur())return applyResignationMovementTx(tx,ctx,p);
  const groupId=randomUUID();
  const tag:MovementTag={type:'resignation',groupId,effectiveDate:p.effectiveDate,endDate:next.lastWorkingDate,remarks:p.remarks?.trim()||null};
  await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'employment',aggregateId:p.employmentId,eventType:'employment.movement.scheduled',actor:actorOf(ctx),subjectEmploymentId:p.employmentId,payload:{type:'resignation',effectiveDate:p.effectiveDate,endDate:next.lastWorkingDate,remarks:p.remarks?.trim()||null,fields:RESIGNATION_INFO_FIELDS,input:{tenderResignationDate:next.tenderResignationDate,resignationEffectiveDate:next.resignationDate},movement:tag}});
  // 7da649d3 — the dates take effect now (Serving Notice, payroll's last day); the sweep then finds nothing left.
  await writeScheduledExitDatesTx(tx,ctx,p.employmentId,next,tag);
  return {employmentId:p.employmentId,scheduled:true as const,effectiveDate:p.effectiveDate,groupId};
}

// ───────────── Termination — ae9350f2 ─────────────
//
// Termination is NOT greenfield: `termination` has been a MOVEMENT_KIND since 78853b97 and the projection
// has rendered Termination/Resignation rows off `employment.terminated` for as long. What this item adds is
// the structured exit — a coded reason, a last working day, notice, a tendered-resignation date — and the
// three properties the reporter asked for and which the old one-line path did not have:
//
//   1. EXACTLY ONE Employment History row. The termination writes TWO legs (the termination itself and the
//      exit dates), and an `employment.info.updated` carrying `lastWorkingDate` used to project a
//      RESIGNATION row of its own off the field-group inference. That is defect 4d391ab7 in miniature — a
//      companion writer giving one movement two lines — so the second leg is tagged `secondary` under the
//      first's groupId. 30325fc1 has since removed the inference as well, but the `secondary` tag stays:
//      it is what makes the leg a companion rather than a movement of its own, and it is also what a
//      rollback follows to undo both legs together.
//   2. A FUTURE-DATED TERMINATION MUST NOT END EMPLOYMENT TODAY. Before this item every termination went
//      straight to terminateEmploymentTx, which CLOSES the open assignment version and the open reporting
//      lines at the termination date. The dates themselves were right, but every reader that resolves
//      "current" as the OPEN row (`isNull(validTo)`) — the Employment tab, the org chart, the directory,
//      movementCurrentState — lost the employee's department, position and manager the INSTANT a future
//      termination was keyed. That is 941c9dac's fault with the sign flipped, and it gets 941c9dac's fix:
//      a future-dated termination records `employment.movement.scheduled` and NOTHING else, and
//      scripts/review-sweep.ts applies it on the morning of its effective date under the same
//      apply-once guarantee (migration 0329's partial unique index on payload->>'scheduledId').
//   3. THE VALIDATION RULES the reporter listed, all of them cheap and all of them here rather than later.
//
// No status column is written or read. Employee Status is DERIVED (migration 0331, core/employment-status.ts)
// from least(resignationDate, lastWorkingDate, terminatedOn) vs today — so recording the DATES is what moves
// the employee to Resigned on the effective date, and to Active — Serving Notice before it. 0331's header
// names this item as the writer of that seam; this is it.

/**
 * The conflict key of a scheduled Termination (see supersededScheduledIds). Deliberately its own pair of
 * names rather than any comparison-kind field: a pending transfer and a pending termination are not in
 * conflict, but two pending terminations are, and the later-dated one must win.
 */
const TERMINATION_FIELDS = ['terminatedOn', 'lastWorkingDate'] as const;

/** The validated, resolved shape of a Termination — computed once and used by both the write and the schedule. */
type TerminationPlan = {
  /** 1d58019a Step 2 — the catalogue code recorded on the ledger: 'termination', or one of the
   *  organisation's own Termination types. The behaviour is the same either way. */
  typeCode: string;
  effectiveDate: string;
  lastWorkingDate: string;
  reasonCode: string;
  terminationType: TerminationType;
  noticeDays: number | null;
  /** The TENDER resignation date (the day notice was given), when the reason is a resignation. Stored in
   *  tender_resignation_date. 7da649d3 — the employee's Resignation Date (resignation_date) is the effective date. */
  resignationDate: string | null;
  remarks: string | null;
  /**
   * 'YYYY-MM' payroll periods that have already been PROCESSED or CLOSED past the termination date. A
   * FLAG, never a refusal: the approved plan says a backdated termination whose period a completed run
   * already covered is surfaced rather than silently adjusted, because reprocessing a closed run from an
   * HR screen is exactly the silent-correction this module refuses everywhere else.
   */
  payrollFlaggedPeriods: string[];
};

const isIsoDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/**
 * Validate a Termination against the reporter's rules and resolve it into a TerminationPlan.
 *
 * `mode` is the one real difference between keying a termination and the sweep applying one months later:
 *  • 'create' — the full rule set, including the two that only make sense at keying time (this employee is
 *    not already leaving, and no future movement is scheduled to land after they have gone).
 *  • 'apply'  — the sweep. The shape and date rules still hold, but the two keying-time rules do not: the
 *    movement being applied IS the pending termination, and a conflicting movement keyed since is resolved
 *    by supersession (projection-time), not by refusing the application forever. If somebody terminated the
 *    employee by hand in the meantime the movement has nothing left to do, which is a MovementNoChangeError
 *    — the sweep records it as applied-with-no-changes so it leaves the due set instead of retrying nightly.
 */
async function planTerminationTx(
  tx: Tx,
  ctx: SessionContext,
  p: CreateMovementInput,
  mode: 'create' | 'apply',
  excludeMovementId?: string,
): Promise<TerminationPlan> {
  const { emp, rows, statusOf, resolvedTypes } = await projectRows(tx, ctx.tenantId, p.employmentId);
  // 1d58019a Step 2 — "is this row a termination" is a question for the catalogue, not for the code: a
  // pending Retrenchment is a pending termination and must block a second exit exactly as one would.
  const isTerminationRow = (r: ProjectedRow) => resolvedTypes.get(r.kind)?.behaviourKind === 'termination';

  if (!isIsoDate(p.effectiveDate)) throw new Error('A valid termination date (YYYY-MM-DD) is required.');

  // Rule: "Termination date cannot be earlier than joining date."
  if (p.effectiveDate < emp.hiredOn) {
    throw new Error('Termination date cannot be earlier than the hire date.');
  }

  // The reporter's mandatory field. `endDate` is the Last Working Day — the same slot the `resignation`
  // kind already uses for it, so Employment History's End Date column means one thing on both.
  const lastWorkingDate = p.endDate?.trim() || null;
  if (!isIsoDate(lastWorkingDate)) throw new Error('A last working day (YYYY-MM-DD) is required.');
  if (lastWorkingDate > p.effectiveDate) {
    throw new Error('Last working day cannot be later than the termination date.');
  }
  if (lastWorkingDate < emp.hiredOn) {
    throw new Error('Last working day cannot be earlier than the hire date.');
  }

  const reasonCode = p.terminationReasonCode?.trim() || null;
  if (!reasonCode) throw new Error('A termination reason is required.');
  // 1d58019a — the TENANT's catalogue (built-ins plus its own reasons; switched-off ones still resolve so a
  // pending termination applies and a correction keeps its reason). A NEW one is refused at the call site.
  const reason = await resolveTerminationReasonTx(tx, ctx.tenantId, reasonCode);
  if (!reason) throw new Error('Unknown termination reason.');
  const terminationType: TerminationType = reason.terminationType;

  // "Resignation Date — mandatory for resignation cases." 7da649d3 — this field is the TENDER resignation date
  // (relabelled on the form); the order is tender <= last working day <= effective date (the Resignation Date).
  const resignationDate = p.resignationDate?.trim() || null;
  if (reasonCode === 'resignation') {
    if (!isIsoDate(resignationDate)) throw new Error('A tender resignation date (YYYY-MM-DD) is required for a resignation.');
    if (resignationDate > lastWorkingDate) {
      throw new Error('Tender resignation date cannot be later than the last working day.');
    }
    if (resignationDate < emp.hiredOn) {
      throw new Error('Tender resignation date cannot be earlier than the hire date.');
    }
  } else if (resignationDate !== null && !isIsoDate(resignationDate)) {
    throw new Error('A valid tender resignation date (YYYY-MM-DD) is required.');
  }

  const rawNotice = p.terminationNoticeDays;
  let noticeDays: number | null = null;
  if (rawNotice !== undefined && rawNotice !== null && String(rawNotice) !== '') {
    const n = Number(rawNotice);
    if (!Number.isInteger(n) || n < 0) throw new Error('Notice period must be a whole number of days.');
    noticeDays = n;
  }

  // "Employee cannot have duplicate termination movement" / "cannot submit resignation if already terminated".
  const pendingTermination = rows.find(
    (r) =>
      r.id !== excludeMovementId &&
      isTerminationRow(r) &&
      r.scheduled &&
      statusOf(r) === 'pending',
  );
  if (mode === 'create') {
    if (emp.terminatedOn) {
      throw new Error('This employee is already terminated. Roll back the existing termination before recording another.');
    }
    if (pendingTermination) {
      throw new Error(
        `A termination is already recorded for ${pendingTermination.effectiveDate}. Cancel or correct it before recording another.`,
      );
    }
    // "Termination effective date must not overlap with future approved movements." A movement scheduled to
    // take effect on or after the day the employee leaves would apply to somebody who is no longer there —
    // and the sweep would apply it, because supersession only resolves SAME-FIELD conflicts and a transfer
    // shares no field with a termination.
    const clashing = rows.find(
      (r) =>
        r.id !== excludeMovementId &&
        r.scheduled &&
        !isTerminationRow(r) &&
        statusOf(r) === 'pending' &&
        r.effectiveDate >= p.effectiveDate,
    );
    if (clashing) {
      throw new Error(
        `A movement is already scheduled for ${clashing.effectiveDate}, on or after this termination date. Cancel that movement first.`,
      );
    }
  } else if (emp.terminatedOn) {
    // The sweep arriving to find the employee already terminated by hand — applied-with-no-changes.
    throw new MovementNoChangeError('This employee has already been terminated, so the scheduled termination has nothing to apply.');
  }

  // "Pending payroll cycle must be checked before termination." FLAG, not refuse (see the field comment).
  // 7da649d3 (owner decision 2026-11-25) — from payroll's last day, which a termination makes its effective date
  // (it writes resignation_date = effective date). The last working day can be earlier without cutting pay short.
  const processed = await processedPeriodsTx(tx, p.employmentId);
  const payrollFlaggedPeriods = processed.filter((period) => overlapsClosedPeriod([period], p.effectiveDate, null));

  return {
    typeCode: p.typeCode ?? 'termination',
    effectiveDate: p.effectiveDate,
    lastWorkingDate,
    reasonCode,
    terminationType,
    noticeDays,
    resignationDate,
    remarks: p.remarks?.trim() || null,
    payrollFlaggedPeriods,
  };
}

/**
 * The Termination writer. Two legs in ONE transaction, sharing one groupId, so Employment History shows
 * exactly ONE row (see the section header — leg 2 would otherwise project its own "Resignation" line).
 *
 * `opts` mirrors applyComparisonMovementTx: the sweep passes the SCHEDULED event's groupId and
 * `allSecondary`, so both legs become companions of the row that is already on the history and the movement
 * never grows a second line on the morning it takes effect.
 */
async function applyTerminationTx(
  tx: Tx,
  ctx: SessionContext,
  employmentId: string,
  plan: TerminationPlan,
  opts?: { groupId?: string; allSecondary?: boolean },
) {
  // Board eb01800b — Decision 5 of the dated-corrections ADR, applied to Termination (it already applied to the
  // comparison writer and contract posting). Correction-created versions after D are lifted. A boundary that changes
  // nothing is dropped and audited through the existing re-application owner (it places nothing, records the lifted
  // ids). A boundary that still changes a value refuses the termination, naming that correction; the throw rolls
  // the lift back with the rest of the transaction. Later values are never folded back to D.
  if (plan.effectiveDate <= todayInKualaLumpur()) {
    const lifted = await liftCorrectionBoundariesTx(tx, ctx, employmentId, plan.effectiveDate);
    if (lifted) {
      const changing = lifted.boundaries.find((boundary) => Object.keys(boundary.values).length > 0);
      if (changing) {
        throw new AssignmentBeforeCurrentStartError(changing.date, plan.effectiveDate,
          await blockingAssignmentSourceTx(tx, ctx.tenantId, employmentId, plan.effectiveDate, { versionId: changing.liftedId }));
      }
      await reapplyCorrectionBoundariesTx(tx, ctx, employmentId, lifted);
    }
  }
  const groupId = opts?.groupId ?? randomUUID();
  let primaryTaken = opts?.allSecondary === true;
  const tag = (): MovementTag => {
    const t: MovementTag = {
      // 1d58019a Step 2 — the CODE HR chose ('termination' or one of the organisation's own Termination types).
      type: plan.typeCode,
      groupId,
      remarks: plan.remarks,
      endDate: plan.lastWorkingDate,
    };
    if (primaryTaken) t.secondary = true;
    primaryTaken = true;
    return t;
  };

  // Leg 1 — PRIMARY. terminateEmploymentTx sets terminated_on + the classification, CLOSES the open
  // assignment version at the termination date and ENDS this employment's open administrative reporting
  // lines in both directions (ADR-0052). That is the reporter's "remove from the current position holder
  // list, the reporting hierarchy and the supervisor listing" — already built, and reached here rather than
  // reimplemented. Nothing is deleted: every closed row keeps its window, so history and reporting are intact.
  await terminateEmploymentTx(tx, ctx, {
    employmentId,
    terminationDate: plan.effectiveDate,
    terminationReason: plan.remarks ?? undefined,
    terminationReasonCode: plan.reasonCode,
    terminationNoticeDays: plan.noticeDays,
    movement: tag(),
  });

  // Leg 2 — SECONDARY. The exit dates. lastWorkingDate is what flips Employee Status to Resigned on the
  // day the person actually stops working when that precedes the termination date
  // (deriveEmploymentStatus reads the EARLIEST of the three end dates).
  // 7da649d3 — a scheduled termination already wrote them when it was saved, so the sweep normally finds
  // them in place: write only what differs, and record what was actually there before.
  // Owner decision 2026-11-25: every termination behaviour (any reason, any tenant type) makes its effective date
  // the employee's Resignation Date, which payroll pays up to; only a resignation reason carries a tender date.
  const [exitBefore] = await tx
    .select({ lastWorkingDate: employment.lastWorkingDate, tenderResignationDate: employment.tenderResignationDate, resignationDate: employment.resignationDate })
    .from(employment)
    .where(eq(employment.id, employmentId));
  const exitDates: { lastWorkingDate?: string; tenderResignationDate?: string; resignationDate?: string } = {
    ...((exitBefore?.lastWorkingDate ?? null) !== plan.lastWorkingDate ? { lastWorkingDate: plan.lastWorkingDate } : {}),
    ...(plan.resignationDate && (exitBefore?.tenderResignationDate ?? null) !== plan.resignationDate
      ? { tenderResignationDate: plan.resignationDate }
      : {}),
    ...((exitBefore?.resignationDate ?? null) !== plan.effectiveDate ? { resignationDate: plan.effectiveDate } : {}),
  };
  if (Object.keys(exitDates).length) {
    await withExitDateAuthorityTx(tx,employmentId,()=>setEmploymentInfo(
      ctx,
      { employmentId, ...exitDates, movement: tag() },
      tx,
    ));
  }

  const changes: MovementChange[] = [
    { field: 'terminatedOn', before: null, after: plan.effectiveDate },
    ...(exitDates.lastWorkingDate !== undefined
      ? [{ field: 'lastWorkingDate', before: exitBefore?.lastWorkingDate ?? null, after: plan.lastWorkingDate }]
      : []),
    ...(exitDates.resignationDate !== undefined
      ? [{ field: 'resignationDate', before: exitBefore?.resignationDate ?? null, after: plan.effectiveDate }]
      : []),
    { field: 'terminationReasonCode', before: null, after: plan.reasonCode },
  ];
  return { employmentId, groupId, changes, payrollFlaggedPeriods: plan.payrollFlaggedPeriods };
}

/**
 * ae9350f2 + 941c9dac — record a FUTURE-dated termination as an INTENT. Nothing that ENDS employment is
 * written today: no terminated_on and no closure of the open assignment or reporting-line rows.
 *
 * See the section header for why this matters more for a termination than for any other kind: the writer
 * closes the open assignment and reporting-line rows, so keying a termination for next month used to blank
 * the employee's department, position and manager on every "current" screen today.
 *
 * 7da649d3 — the exit DATES are the exception (writeScheduledExitDatesTx): they are what makes the employee
 * Serving Notice and what payroll prorates the final month to, so HR can check final pay before the date.
 */
async function scheduleTerminationTx(
  tx: Tx,
  ctx: SessionContext,
  employmentId: string,
  plan: TerminationPlan,
) {
  const groupId = randomUUID();
  await appendEvent(tx, {
    tenantId: ctx.tenantId,
    aggregateType: 'employment',
    aggregateId: employmentId,
    eventType: 'employment.movement.scheduled',
    actor: actorOf(ctx),
    subjectEmploymentId: employmentId,
    payload: {
      // 1d58019a Step 2 — the catalogue code; the sweep resolves it back to the termination behaviour.
      type: plan.typeCode,
      effectiveDate: plan.effectiveDate,
      endDate: plan.lastWorkingDate,
      remarks: plan.remarks,
      fields: [...TERMINATION_FIELDS],
      /** What HR keyed, replayed verbatim by the sweep on the effective date. */
      input: {
        terminationReasonCode: plan.reasonCode,
        terminationNoticeDays: plan.noticeDays,
        resignationDate: plan.resignationDate,
      },
      movement: {
        type: plan.typeCode,
        groupId,
        remarks: plan.remarks,
        endDate: plan.lastWorkingDate,
      } satisfies MovementTag,
    },
  });
  // 7da649d3 — the exit dates are written NOW (Serving Notice until the last working day; payroll prorates to the
  // Resignation Date, which is this termination's effective date — owner decision 2026-11-25); terminated_on and
  // the assignment/reporting-line closure stay with the sweep on the effective date.
  await writeScheduledExitDatesTx(
    tx,
    ctx,
    employmentId,
    { lastWorkingDate: plan.lastWorkingDate, resignationDate: plan.effectiveDate, ...(plan.resignationDate ? { tenderResignationDate: plan.resignationDate } : {}) },
    { type: plan.typeCode, groupId, remarks: plan.remarks, endDate: plan.lastWorkingDate },
  );
  return {
    employmentId,
    scheduled: true as const,
    effectiveDate: plan.effectiveDate,
    payrollFlaggedPeriods: plan.payrollFlaggedPeriods,
  };
}

/**
 * 476f23ed — resolve a submitted event type through the tenant's CATALOGUE, returning the input with
 * `kind` set to the BEHAVIOUR that must run and `typeCode` set to what the organisation calls it.
 *
 * Every write path into this module goes through here, so there is exactly one place that decides what a
 * submitted type means. Three rules, all of them the reason this function exists rather than an inline
 * `MOVEMENT_KINDS.includes`:
 *   • an unknown code is refused — a forged form field cannot invent an event type;
 *   • a type the organisation switched OFF is refused for a NEW movement (`allowInactive: false`) and
 *     allowed for a correction, because a movement already recorded under a since-retired type must stay
 *     correctable;
 *   • the behaviour is never taken from the submission. It comes from the catalogue row, which
 *     core/movement-type.ts will only ever point at a built-in kind — and, for a tenant's own type, only
 *     at one of the consequence-free kinds. That is what stops a renamed type from acting like a
 *     Termination.
 */
async function resolveInputTypeTx<T extends CreateMovementInput>(
  tx: Tx,
  ctx: SessionContext,
  p: T,
  verb: 'record' | 'correct',
  opts?: { allowInactive?: boolean },
): Promise<T> {
  // 1d58019a Step 2 — hold the catalogue's SHARED lock for the rest of this movement write. A type's behaviour
  // is locked once used, and the settings writer checks "used" under the EXCLUSIVE lock: without this, a
  // re-point could commit between this resolution and the write that makes the type used.
  await lockMovementTypeCatalogueTx(tx, ctx.tenantId);
  const resolved = await resolveMovementEventTypeTx(tx, ctx.tenantId, p.kind);
  if (!resolved) throw new Error('Unknown movement type.');
  if (!resolved.active && !opts?.allowInactive) {
    throw new Error(
      `That movement type has been switched off in Movement Settings, so it cannot be used to ${verb} a movement.`,
    );
  }
  return { ...p, ...normalizedMovementEmploymentPeriods(p), kind: resolved.behaviourKind, typeCode: resolved.code };
}

/**
 * The single New Event entry point. Delegates every kind to the existing audited writer, so effective-
 * date semantics deliberately MATCH those writers (e.g. setEmploymentAssignment rejects dates before the
 * current record's validFrom — the error is surfaced verbatim). Admin-gated as defence-in-depth over
 * each writer's own gate/RLS.
 *
 * 08913328 — the COMPARISON kinds branch off to applyComparisonMovement (the Current/After screen);
 * what follows is the lifecycle set, which has no meaningful before/after grid. Effective dating is
 * still the writers': `assignment` and `compensation` are dated, so a future-dated movement leaves an
 * earlier payroll period alone; the flat `employment` columns are not dated and apply on save (a
 * scheduling engine remains out of scope).
 *
 * Secondment / Acting Position are RECORD-ONLY: they append `employment.movement.recorded` and change no
 * state. NOTE (ADR-0015): subject-scoped events are readable by the employee themselves — like the
 * existing termination reason, movement remarks are staff-visible by design.
 */
export function createMovementEvent(ctx: SessionContext, rawInput: CreateMovementInput, options?: {captureGradeBefore?:boolean}) {
  return withTenant(ctx,tx=>createMovementEventSharedTx(tx,ctx,rawInput,options));
}

/**
 * ADR 0181 (write side) — reader/writer Access lock for a New Event save. Taken as the transaction's first lock, the
 * shared Access lock makes the movement a converted writer: its Workforce checks join shared and every leg (assignment,
 * grade, reporting line, salary, employment information, payment method) already runs its converted, mode-aware owner.
 * Before this, the first Workforce check took the EXCLUSIVE Access lock with no bound, so a save waited for every
 * shared holder in the tenant (page reads, other HR saves, payroll jobs) and then blocked them all until it committed
 * (production 24 November 2026: Save movement up to 7.4 s, 9 of 11 over 1 s; Direct Superior movement up to 8.1 s;
 * focused diagnostic: a 1.5 s shared holder delayed a 0.2 s save by the full 1.5 s).
 *
 * Kinds that change the company or end or create an employment keep the exclusive lock exactly as before: their
 * employment writes advance the Access revision and the administrator set only under it. A tenant's own event type
 * resolves only to an interchangeable comparison kind (core/movement-kinds.ts), so it is shared like them.
 * Proven in strict mode for every shared kind by test/access-reader-writer-movement.test.ts.
 */
export const MOVEMENT_EXCLUSIVE_ACCESS_KINDS:ReadonlySet<string>=new Set(MOVEMENT_KINDS.filter(kind=>!isComparisonKind(kind)||kind==='entityTransfer'||kind==='contractRenewal'));
export async function createMovementEventSharedTx(tx:Tx,ctx:SessionContext,rawInput:CreateMovementInput,options?:{captureGradeBefore?:boolean}){
  if(!MOVEMENT_EXCLUSIVE_ACCESS_KINDS.has(rawInput.kind))await lockAccessConfigurationTx(tx,ctx.tenantId);
  return createMovementEventTx(tx,ctx,rawInput,options);
}

/** Canonical dispatcher in a caller-owned transaction; every writer/ledger leg shares this Tx. Performance follows a
 * change of unit, department, grade or title that took effect here, once, after every replayed leg. */
export async function createMovementEventTx(tx:Tx,ctx:SessionContext,rawInput:CreateMovementInput,options?:{captureGradeBefore?:boolean}){
  return withProfileFollowTx(tx,ctx,rawInput.employmentId,()=>recordMovementEventTx(tx,ctx,rawInput,options));
}
async function recordMovementEventTx(tx:Tx,ctx:SessionContext,rawInput:CreateMovementInput,options?:{captureGradeBefore?:boolean}){
  rawInput = { ...rawInput };
  await assertWorkforceEmploymentTx(tx,ctx,rawInput.employmentId,'maintain');
  // Board 8f959c7a — after authorization and before any replay planning: a resubmit of a committed
  // Direct Superior change is refused in plain words, never recorded twice.
  if (rawInput.kind === 'reportingLineChange') await refuseRepeatedDirectSuperiorChangeTx(tx, ctx, rawInput);
  // The tenant catalogue resolves custom codes to their actual effect. Own configuration before
  // that resolution and before current-state planning, not merely when the termination leg writes.
  // A shared Access holder (createMovementEventSharedTx) waits for it with the Access bound; otherwise no-wait as before.
  await lockLeaveConfigurationForWriterTx(tx, ctx.tenantId);
  if (!probationMovementAuthorityTx(tx, rawInput)) assertMovementAdmin(ctx, 'record a movement');
  await lockPayrollInputsTx(tx, { employmentIds: [rawInput.employmentId], companyIds: rawInput.companyId ? [rawInput.companyId] : [] });
  // Board ba3d0460 — a record-only event (nothing differs on its Effective Date) changes no state, so it is
  // neither a Direct Superior change nor an insert that later movements must be replayed over.
  let recordOnly=false;
  if(!probationMovementAuthorityTx(tx,rawInput)&&isCalendarDate(rawInput.effectiveDate)&&rawInput.effectiveDate<=todayInKualaLumpur()){
    const resolved=await resolveInputTypeTx(tx,ctx,rawInput,'record');
    if(isComparisonKind(resolved.kind)){
      await lockMovementSubjectTx(tx,resolved.employmentId);
      const delta=movementDeltas(resolved,await currentStateTx(tx,resolved.employmentId,resolved.effectiveDate));
      recordOnly=delta.nothingChanged&&recordOnlyRequested(tx,resolved,resolved.kind);
      if(resolved.kind==='reportingLineChange'&&!recordOnly&&!delta.fields.includes('managerEmploymentId'))throw new DirectSuperiorUnchangedError();
      await assertMovementDateOrderTx(tx,ctx,resolved,delta.fields);
    }
  }
  if (!recordOnly && !probationMovementAuthorityTx(tx, rawInput) && isCalendarDate(rawInput.effectiveDate) && rawInput.effectiveDate < todayInKualaLumpur()) {
    const input = await resolveInputTypeTx(tx, ctx, rawInput, 'record');
    if (isComparisonKind(input.kind)) {
      return withProtectedMovementHistoryTx(tx, ctx, rawInput.employmentId,
        () => recordComparisonInEffectiveOrderTx(tx, ctx, rawInput, input.kind, options?.captureGradeBefore),
        message => new MovementNotCorrectableError(message));
    }
  }
  return dispatchMovementEventTx(tx,ctx,rawInput,undefined,undefined,options?.captureGradeBefore);
}

/** Board 8f959c7a — the same Direct Superior change, already recorded for the same Effective Date.
 * Applied dates read the single dated owner (reporting_line); future dates read the pending ledger row. */
async function refuseRepeatedDirectSuperiorChangeTx(tx:Tx,ctx:SessionContext,p:CreateMovementInput){
  if(p.managerEmploymentId===undefined||!isCalendarDate(p.effectiveDate))return;
  const manager=p.managerEmploymentId||null,date=p.effectiveDate;
  if(date<=todayInKualaLumpur()){
    const lines=await tx.select({managerEmploymentId:reportingLine.managerEmploymentId,validFrom:reportingLine.validFrom,validTo:reportingLine.validTo})
      .from(reportingLine).where(and(eq(reportingLine.tenantId,ctx.tenantId),eq(reportingLine.subordinateEmploymentId,p.employmentId),
        eq(reportingLine.lineType,'administrative'),isNull(reportingLine.supersededAt),
        sql`(${reportingLine.validFrom}=${date} or ${reportingLine.validTo}=${date})`,
        sql`(${reportingLine.validTo} is null or ${reportingLine.validTo} > ${reportingLine.validFrom})`));
    const starting=lines.find(line=>line.validFrom===date);
    if(manager?starting?.managerEmploymentId===manager:!starting&&lines.some(line=>line.validTo===date))throw new DirectSuperiorAlreadySavedError(date);
    return;
  }
  const {events,rows,statusOf,resolvedTypes}=await projectRows(tx,ctx.tenantId,p.employmentId);
  for(const row of rows){
    if(!row.scheduled||row.effectiveDate!==date||statusOf(row)!=='pending')continue;
    const group=groupEventsOf(events,row);
    if(resolvedTypes.get(recordedMovementKind(row,group))?.behaviourKind!=='reportingLineChange')continue;
    const intent=events.find(event=>event.id===row.id)?.payload as {input?:{managerEmploymentId?:string|null}}|undefined;
    if(intent?.input&&Object.hasOwn(intent.input,'managerEmploymentId')&&(intent.input.managerEmploymentId||null)===manager)throw new DirectSuperiorAlreadySavedError(date);
  }
}

/** Only an assignment/company input can require dated organisation normalization.
 * Date, compensation, grade, flat-information and reporting-only changes do not acquire
 * an assignment effect or broader company authority through a derived Business Unit. */
function movementHasOrganisationInput(p:CreateMovementInput){
 return p.kind==='entityTransfer'||(['departmentId','positionId','businessUnitId','locationId','employmentType'] as const).some(key=>p[key]!==undefined);
}

/** Private admission data never comes from a form or caller-supplied baseline. */
async function dispatchMovementEventTx(tx:Tx,ctx:SessionContext,rawInput:CreateMovementInput,futureAdmission?:{baseline?:MovementCurrentState;capture?:(baseline:MovementCurrentState)=>void;expectedBehaviour?:string},correction?:{fromGroupId:string|null;allowInactive?:boolean},captureGradeBefore=false){
  const historySource=hasContractPostingHistorySourceTx(tx,rawInput.employmentId);
  if(historySource)await assertContractPostingHistoryWriteTx(tx,rawInput.employmentId);
  const contractAuthority = contractPostingMovementAuthorityTx(tx,rawInput as unknown as Record<string,unknown>);
  if ((isContractPostingMovementKind(rawInput.kind)||rawInput.contractPostingId) && !contractAuthority) throw new Error('Record this movement through its approved Contract Personnel posting.');
  const roles = ctx.roles ?? [];
  if (!(roles.includes('super_admin') || roles.includes('hr_admin'))&&!probationMovementAuthorityTx(tx,rawInput)&&!contractAuthority&&!historySource) {
    throw new Error('Only an admin can record a movement.');
  }
  // 476f23ed — resolve the submitted event type through the tenant's CATALOGUE before anything else. A
  // built-in kind resolves to itself; one of the organisation's own types resolves to the behaviour it was
  // mapped to, and its code travels on as `typeCode` so the ledger records what HR chose. A type that was
  // switched off is refused here rather than silently applied — that is the whole point of switching it off.
  const p = await resolveInputTypeTx(tx, ctx, rawInput, 'record', {allowInactive:correction?.allowInactive===true});
  if((isContractPostingMovementKind(p.kind)||p.contractPostingId)&&(!contractAuthority||!contractPostingMovementAuthorityTx(tx,p as unknown as Record<string,unknown>)))throw new Error('Record this movement through its approved Contract Personnel posting.');
  if(isComparisonKind(p.kind)&&!contractAuthority&&movementHasOrganisationInput(p)&&isCalendarDate(p.effectiveDate)){
    const current=await movementCurrentStateTx(tx,p.employmentId);
    const companyId=p.kind==='entityTransfer'&&p.companyId?p.companyId:current.companyId;
    if(!historySource)await assertWorkforceCompanyTx(tx,ctx,companyId,'maintain');
    const tags=await deriveCompanyOrganisationTx(tx,ctx,{companyId,asOf:p.effectiveDate});
    const managed=await organisationManagedTx(tx);
    // Before first publication, omitted input remains omitted in the retained intent;
    // the assignment writer already carries existing facts when it actually writes.
    if(managed||tags.status!=='legacy')p.businessUnitId=organisationBusinessUnit(tags,managed,p.businessUnitId,p.kind==='entityTransfer'&&companyId!==current.companyId?null:current.businessUnitId);
  }
  if(futureAdmission?.expectedBehaviour!==undefined&&p.kind!==futureAdmission.expectedBehaviour)throw new Error('preview_stale_revalidate');
  const needsGradeBefore = captureGradeBefore && movementNeedsEntitlementReprojection(p.kind);
  const [previousGrade] = needsGradeBefore
    ? await tx.select({gradeId:employment.gradeId}).from(employment).where(eq(employment.id,p.employmentId)).limit(1)
    : [];
  const execute=async()=>{
  if (p.kind === 'reportingLineChange' && !isCalendarDate(p.effectiveDate)) throw new Error('Enter a valid Effective Date.');
  if (p.kind !== 'blacklist' && !/^\d{4}-\d{2}-\d{2}$/.test(p.effectiveDate ?? '')) {
    throw new Error('A valid effective date (YYYY-MM-DD) is required.');
  }
  // 08913328 — the comparison kinds all go through ONE diff-driven writer; only genuine deltas are
  // written, so an untouched field can never fabricate an assignment version or a history row.
  if (isComparisonKind(p.kind)) {
    if (p.kind === 'employmentTypeChange' && !p.employmentType) {
      throw new Error('Select the new employment type.');
    }
    // b7b22514 — refused HERE as well as inside movementDeltas, because this is the message HR reads on a
    // FUTURE-dated transfer: scheduleMovementTx and applyComparisonMovementTx both diff, but only one of
    // them runs, and a destination missing at keying time must not be discovered by the sweep in July.
    if (p.kind === 'entityTransfer' && !p.companyId) {
      throw new Error('Select the company this employee is transferring to.');
    }
    // 941c9dac — the effective-date fork. A movement dated TODAY OR IN THE PAST applies immediately on
    // save (the reporter specified this explicitly: it must not wait for the next sweep). A movement
    // dated in the FUTURE is recorded as a pending intent and applies on the morning of its date.
    const today = todayInKualaLumpur();
    // 1d58019a Step 2 (ADR-0166) — the type's Field Controls and its supporting documents, checked HERE, in
    // the writer every create path shares (the New Event form, the import, the rehearsal), against the same
    // baseline the write below diffs against. The sweep and an older correction's replay do not come through
    // here: a rule never re-judges a movement already recorded.
    const future = p.effectiveDate > today;
    const carriedFields = correction ? await correctionDocumentFieldsTx(tx, ctx, p, correction.fromGroupId) : [];
    const documents = await assertMovementFieldRulesTx(tx, ctx, p, carriedFields, () =>
      future && futureAdmission?.baseline ? Promise.resolve(futureAdmission.baseline) : currentStateTx(tx, p.employmentId),
    );
    // Board ba3d0460 — today or earlier, nothing differs on the Effective Date and HR asked for a record only:
    // record the event and run no writer. A future one is kept pending by scheduleMovementTx.
    const recordOnly = !future && recordOnlyRequested(tx, p, p.kind)
      && movementDeltas(p, await currentStateTx(tx, p.employmentId, p.effectiveDate)).nothingChanged;
    const written = recordOnly
      ? await recordOnlyMovementTx(tx, ctx, p, p.kind)
      : future
      ? await scheduleMovementTx(tx, ctx, p, p.kind as ComparisonKind, futureAdmission)
      : await applyComparisonMovementTx(tx, ctx, p, p.kind);
    if (correction) await storeCorrectionDocumentsTx(tx, ctx, p.employmentId, correction.fromGroupId, written.groupId, carriedFields, documents);
    else if (documents.length) await saveMovementAttachmentsTx(tx, ctx, p.employmentId, written.groupId, documents);
    return written;
  }
  // Only comparison types take supporting documents (Field Controls are per comparison field).
  if (p.documents?.length) throw new MovementDocumentError('This movement type does not take supporting documents.');

  const remarks = p.remarks?.trim() || null;
  const endDate = p.endDate?.trim() || null;

  // 3ced1040 — the `confirmation` case that stood here is GONE, not moved. It wrote the date through
  // setEmploymentInfo and nothing else; Confirmation is a comparison kind now, so this switch is never
  // reached for it and leaving the case behind would be a second writer that only a future refactor
  // would discover was dead. The two remaining date movements below keep their cases: neither is a
  // comparison kind, because each moves exactly one date and a Current/After grid would just restate it.
  switch (p.kind) {
    // 89ea527b — Join Date Change: the employee's commencement date with the CURRENT employing company moves
    // (internal company transfer, rehire into another group company, restructure). The effective date IS the
    // new Join Date. The Group Join Date is deliberately untouched — group service continues across the move,
    // which is the whole point of keeping the two dates apart.
    // Board 4604dccc r3 — a closed payroll between the old and new date needs HR's confirmation (acknowledgeClosedPayroll),
    // which enters Movement's correction authority for this writer only; closed payroll stays as paid.
    case 'joinDateChange': {
      const write = () => setEmploymentInfo(ctx, {
        employmentId: p.employmentId,
        joinDate: p.effectiveDate,
        movement: { type: 'joinDateChange', remarks, groupId: randomUUID() },
      },tx);
      return write();
    }

    // 89ea527b — Group Join Date Correction: the authorized historical-data correction of the master service
    // date. This is the ONLY route to hired_on after creation, and it MOVES LEAVE ENTITLEMENT (service bands
    // read hired_on), so it is deliberately its own event type rather than a field on another movement — an
    // entitlement change should never be a side effect of a transfer someone recorded for another reason.
    // Board 4604dccc r2 — the dated records then start on the corrected date, so movements dated between the new and
    // the old Group Join Date can be recorded after it (New Event, or later rows of the same Movement import).
    case 'groupJoinDateCorrection': {
      const write = () => setEmploymentInfo(ctx, {
        employmentId: p.employmentId,
        hiredOn: p.effectiveDate,
        movement: { type: 'groupJoinDateCorrection', remarks, groupId: randomUUID() },
      },tx);
      const saved = await write();
      await alignHistoryToGroupJoinDateTx(tx, ctx, p.employmentId, 'groupJoinDateCorrection', (message) => new Error(message));
      return saved;
    }

    case 'probationExtension':
      if(!isCalendarDate(p.effectiveDate))throw new Error('A valid effective date (YYYY-MM-DD) is required.');
      if (!endDate) throw new Error('An extended confirmation (new probation end) date is required.');
      return setEmploymentInfo(ctx, {
        employmentId: p.employmentId,
        extendedConfirmationDate: endDate,
        movement: { type: 'probationExtension', remarks, endDate, effectiveDate:p.effectiveDate, groupId: randomUUID() },
      },tx);

    case 'resignation':
      return recordResignationMovementTx(tx,ctx,p);

    // ae9350f2 — Termination. Validated once, then either applied now or scheduled for its effective date;
    // see the "Termination" section above for why a future-dated one must not write anything today.
    case 'termination': {
        const plan = await planTerminationTx(tx, ctx, p, 'create');
        await assertTerminationReasonOfferedTx(tx, ctx.tenantId, plan.reasonCode);
        // 1d58019a Step 2 — and the reasons THIS Termination type offers (no list = every active reason).
        await assertTerminationReasonOfferedForTypeTx(tx, ctx.tenantId, plan.typeCode, plan.reasonCode);
        return plan.effectiveDate > todayInKualaLumpur()
          ? scheduleTerminationTx(tx, ctx, p.employmentId, plan)
          : applyTerminationTx(tx, ctx, p.employmentId, plan);
      }

    case 'blacklist':
      return setEmploymentBlacklist(ctx, {
        employmentId: p.employmentId,
        blacklisted: p.blacklisted ?? true,
        reason: remarks,
      },tx);

    case 'historicalHire': {
      if (!isCalendarDate(p.effectiveDate) || !remarks || remarks.length > 200) {
        throw new Error('Enter a valid historical hire date and a reason of up to 200 characters.');
      }
      await lockEmploymentStatutoryOwnerTx(tx, p.employmentId);
      const projected = await projectRows(tx, ctx.tenantId, p.employmentId);
      if (p.effectiveDate > projected.emp.hiredOn) {
        throw new Error('A historical hire must be on or before the recorded Group Join Date.');
      }
      if (projected.rows.some(row => row.kind === 'historicalHire' && !row.reversed && row.effectiveDate === p.effectiveDate)) {
        throw new MovementNoChangeError();
      }
      await appendEvent(tx, {
        tenantId: ctx.tenantId,
        aggregateType: 'employment',
        aggregateId: p.employmentId,
        eventType: 'employment.movement.recorded',
        actor: actorOf(ctx),
        subjectEmploymentId: p.employmentId,
        payload: { type: 'historicalHire', effectiveDate: p.effectiveDate, endDate: null, remarks },
      });
      return { employmentId: p.employmentId };
    }

    case 'secondment':
    case 'actingPosition': {
        const [emp] = await tx
          .select({ id: employment.id })
          .from(employment)
          .where(eq(employment.id, p.employmentId))
          .limit(1);
        if (!emp) throw new Error('Employment not found');
        await appendEvent(tx, {
          tenantId: ctx.tenantId,
          aggregateType: 'employment',
          aggregateId: p.employmentId,
          eventType: 'employment.movement.recorded',
          actor: actorOf(ctx),
          subjectEmploymentId: p.employmentId,
          payload: { type: p.typeCode ?? p.kind, effectiveDate: p.effectiveDate, endDate, remarks },
        });
        return { employmentId: p.employmentId };
      }
  }
  };
  const changesMaster = !['secondment','actingPosition','historicalHire','rehire'].includes(p.kind) &&
    (p.effectiveDate <= todayInKualaLumpur() || ['joinDateChange','groupJoinDateCorrection','probationExtension','blacklist'].includes(p.kind));
  const result = changesMaster && !probationMovementAuthorityTx(tx, p)
    ? historySource?await withContractPostingProtectedStepTx(tx,p.employmentId,execute):await withProtectedMovementHistoryTx(tx, ctx, p.employmentId, execute, message => new MovementNotCorrectableError(message))
    : await execute();
  if(!result)throw new Error('Unsupported movement type.');
  const gradeBefore = needsGradeBefore
    ? {gradeId:previousGrade?.gradeId??null}
    : undefined;
  return {...result,behaviourKind:p.kind,...(gradeBefore?{gradeBefore}:{})};
}

/** A single ordered create function; no caller can pass a comparison baseline or replay token. */
export type MovementSequenceCreate = (input: CreateMovementInput) => ReturnType<typeof createMovementEventTx>;
const MOVEMENT_SEQUENCE_MAX = 20;
const sequenceInputKey = (input: CreateMovementInput) => JSON.stringify(Object.entries(input).filter(([,value])=>value!==undefined).sort(([a],[b])=>a.localeCompare(b)));

/**
 * Rehearse at most twenty events for ONE employee, ALWAYS rolling the nested savepoint back. The caller
 * may advance scheduled intents and required leave effects only through canonical owners on shadowTx.
 * The returned replay function lives only inside this same outer transaction/context. It accepts only
 * the exact immutable inputs, once and in order; failed rehearsal never returns it. Only this owner
 * captures future comparison baselines, and they affect admission/conflict fields, never current masters.
 */
export async function rehearseMovementSequenceTx<T>(tx:Tx,ctx:SessionContext,prepare:(shadowTx:Tx,create:MovementSequenceCreate)=>Promise<T>){
  // Acquire in the OUTER transaction so rehearsal rollback cannot release dependency ownership
  // before the bounded replay. Access precedes configuration, including the callback's source reads.
  // Reader/writer lock: stays exclusive. A sequence composes compensation, statutory and pay owners that still
  // take the exclusive lock, and appends events between legs; exclusivity also covers its administrator effect.
  await tx.execute(sql`select app.access_configuration_write_lock()`);
  await lockLeaveDependencyConfigurationTx(tx, ctx.tenantId);
  const contextKey=()=>JSON.stringify({tenantId:ctx.tenantId,userId:ctx.userId,roles:ctx.roles,grants:ctx.grants});
  const originalContext=contextKey();
  const transactionIdentity=()=>tx.execute<{id:string;session:string}>(sql`select pg_current_xact_id()::text as id, concat_ws('|',current_setting('app.tenant_id',true),current_setting('app.user_id',true),current_setting('app.roles',true),current_setting('app.grants',true)) as session`);
  const [transaction]=await transactionIdentity();
  const plans:{input:CreateMovementInput;key:string;baseline?:MovementCurrentState;behaviour:string}[]=[];
  let subject:string|undefined,previousDate:string|undefined,preparing=false,inFlight=false,failed=false;
  class RehearsalRollback extends Error{constructor(readonly value:T){super('movement_sequence_rehearsal_rollback');}}
  let value:T;
  try{
    await tx.transaction(async shadowTx=>{
      preparing=true;
      const create:MovementSequenceCreate=async input=>{
        if(!preparing)throw new Error('movement_sequence_not_available');
        if(inFlight||failed){failed=true;throw new Error('movement_sequence_not_available');}
        inFlight=true;
        try{
          if(plans.length>=MOVEMENT_SEQUENCE_MAX)throw new Error('too_many_employee_rows');
          if(subject!==undefined&&input.employmentId!==subject)throw new Error('movement_sequence_employee_changed');
          if(previousDate!==undefined&&input.effectiveDate<previousDate)throw new Error('movement_sequence_order_changed');
          const frozen=Object.freeze({...input});let baseline:MovementCurrentState|undefined;
          const result=await dispatchMovementEventTx(shadowTx,ctx,frozen,{capture:current=>{baseline=Object.freeze({...current});}});
          plans.push({input:frozen,key:sequenceInputKey(frozen),baseline,behaviour:result.behaviourKind});subject=frozen.employmentId;previousDate=frozen.effectiveDate;
          return result;
        }catch(error){failed=true;throw error;}finally{inFlight=false;}
      };
      try{
        const prepared=await prepare(shadowTx,create);
        if(failed||inFlight)throw new Error('movement_sequence_rehearsal_failed');
        throw new RehearsalRollback(prepared);
      }finally{preparing=false;}
    });
    throw new Error('movement_rehearsal_did_not_rollback');
  }catch(error){if(!(error instanceof RehearsalRollback))throw error;value=error.value;}
  let next=0,replaying=false,replayFailed=false;
  const replay:MovementSequenceCreate=async input=>{
    if(replaying||replayFailed||next>=plans.length)throw new Error('movement_sequence_not_available');
    replaying=true;
    try{
      const plan=plans[next];
      if(sequenceInputKey(input)!==plan.key)throw new Error('movement_sequence_input_changed');
      if(contextKey()!==originalContext)throw new Error('movement_sequence_context_changed');
      const [current]=await transactionIdentity();
      if(!transaction||current?.id!==transaction.id)throw new Error('movement_sequence_transaction_ended');
      if(current.session!==transaction.session)throw new Error('movement_sequence_context_changed');
      next++; // Once only, even if the writer refuses; caller must abort the outer employee transaction.
      return await dispatchMovementEventTx(tx,ctx,plan.input,{baseline:plan.baseline,expectedBehaviour:plan.behaviour});
    }catch(error){replayFailed=true;throw error;}finally{replaying=false;}
  };
  return {value,replay};
}

/** Raised by applyMovementSequenceTx for an input that would be recorded as a future intent: the caller rolls its
 * savepoint back and rehearses the sequence instead (a future baseline exists only in a rehearsal). */
export class MovementSequenceDeferred extends Error{constructor(){super('movement_sequence_deferred');this.name='MovementSequenceDeferred';}}
/**
 * The same ordered create as rehearseMovementSequenceTx — at most twenty events for ONE employee, in effective-date
 * order, the same writer locks in the caller's transaction — applied for real in one pass instead of rehearsed and
 * then replayed. Only for movements that apply on save: an input dated after today, or any write the owner records as
 * scheduled, raises MovementSequenceDeferred. For those inputs the rehearsal's replay writes exactly what its shadow
 * pass wrote (a captured baseline is used only by a scheduled comparison), so one pass leaves the same rows.
 */
export async function applyMovementSequenceTx<T>(tx:Tx,ctx:SessionContext,run:(create:MovementSequenceCreate)=>Promise<T>):Promise<T>{
  // Exclusive, as rehearseMovementSequenceTx (the reader/writer Access lock): the same ordered create, applied once.
  await tx.execute(sql`select app.access_configuration_write_lock()`);
  await lockLeaveDependencyConfigurationTx(tx, ctx.tenantId);
  let count=0,subject:string|undefined,previousDate:string|undefined,open=true,inFlight=false,failed=false;
  const create:MovementSequenceCreate=async input=>{
    if(!open)throw new Error('movement_sequence_not_available');
    if(inFlight||failed){failed=true;throw new Error('movement_sequence_not_available');}
    inFlight=true;
    try{
      if(count>=MOVEMENT_SEQUENCE_MAX)throw new Error('too_many_employee_rows');
      if(subject!==undefined&&input.employmentId!==subject)throw new Error('movement_sequence_employee_changed');
      if(previousDate!==undefined&&input.effectiveDate<previousDate)throw new Error('movement_sequence_order_changed');
      const frozen=Object.freeze({...input});
      if(!isCalendarDate(frozen.effectiveDate)||frozen.effectiveDate>todayInKualaLumpur())throw new MovementSequenceDeferred();
      const result=await dispatchMovementEventTx(tx,ctx,frozen);
      if('scheduled' in result&&result.scheduled===true)throw new MovementSequenceDeferred();
      count++;subject=frozen.employmentId;previousDate=frozen.effectiveDate;
      return result;
    }catch(error){failed=true;throw error;}finally{inFlight=false;}
  };
  try{
    const value=await run(create);
    if(failed||inFlight)throw new Error('movement_sequence_rehearsal_failed');
    return value;
  }finally{open=false;}
}

// ───────────── Scheduled application — 941c9dac ─────────────

/** What one employment's due-movement pass did. `noop` counts movements that arrived to find their
 *  values already in place — they still get an applied event, so they never retry. */
export type ApplyDueResult = {
  applied: number;
  noop: number;
  /**
   * 9e2a89e9 — the LATEST effective date among the movements this pass actually applied, or null when it
   * applied none. The sweep hands it to the entitlement recalc so a future-dated promotion's history row
   * reads the date it took effect rather than the morning the cron happened to run — which on a job that
   * has not run for a few days are different dates.
   *
   * The MAXIMUM, computed, never "the last row of the loop": several movements can come due together and
   * the one whose date the correction belongs to is the most recent of them.
   */
  appliedEffectiveDate: string | null;
};

/**
 * 941c9dac — apply every PENDING movement of one employment whose effective date has arrived.
 *
 * APPLY-ONCE IS A PROPERTY OF THE DATA, NOT OF THE SCHEDULER. Nothing here counts runs or remembers that
 * it fired. A movement is due iff the ledger says it is: `employment.movement.scheduled` with no
 * `employment.movement.applied` and no `employment.movement.reversed` referring to it, and not superseded
 * by a conflicting arrival. Applying appends the applied event, which removes it from that set forever.
 * So running this twice on the same morning — or five times, or after a crash halfway through — converges
 * on the same state, because the second pass simply finds nothing due. Migration 0329 backs that with a
 * partial UNIQUE INDEX on (tenant_id, payload->>'scheduledId') for applied events, so even two concurrent
 * sweeps cannot both write the application: the loser gets a unique violation and its transaction rolls
 * back whole, legs included.
 *
 * Movements are applied oldest-effective-date first so a backlog (a sweep that did not run for days)
 * lands in the order HR intended.
 */
export async function applyDueMovementsTx(
  tx: Tx,
  ctx: SessionContext,
  employmentId: string,
  today: string,
): Promise<ApplyDueResult> {
  // Performance follows the facts these movements change, on the day they take effect.
  return withProfileFollowTx(tx, ctx, employmentId, () => applyDueMovementLegsTx(tx, ctx, employmentId, today));
}
/** The legs alone, for an import's rehearsal of a later date: it is rolled back, so Performance is not asked yet. */
export async function applyDueMovementLegsTx(
  tx: Tx,
  ctx: SessionContext,
  employmentId: string,
  today: string,
): Promise<ApplyDueResult> {
  await assertWorkforceEmploymentTx(tx,ctx,employmentId,'maintain');
  await lockLeaveDependencyConfigurationTx(tx, ctx.tenantId);
  await lockPayrollInputsTx(tx, { employmentIds: [employmentId] });
  const { events, rows, statusOf } = await projectRows(tx, ctx.tenantId, employmentId, today);
  const due = rows
    .filter((r) => r.scheduled && r.effectiveDate <= today && statusOf(r) === 'pending')
    .sort((a, b) =>
      a.effectiveDate === b.effectiveDate ? a.sequence - b.sequence : a.effectiveDate < b.effectiveDate ? -1 : 1,
    );

  const dateConflicts=movementDateConflicts(rows,events);
  const conflicting=due.find(row=>dateConflicts.has(row.id));
  if(conflicting)throw new MovementNotCorrectableError(`Movements on ${conflicting.effectiveDate} change the same details. Resolve their Effective Dates or cancel a conflicting pending movement before they apply.`);

  let applied = 0;
  let noop = 0;
  let appliedEffectiveDate: string | null = null;
  for (const r of due) {
    const ev = events.find((e) => e.id === r.id);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const payload = (ev?.payload ?? {}) as Record<string, any>;
    // Without the groupId the legs could not be tied back to this row and the movement would sprout a
    // duplicate history line. Refuse rather than corrupt the history.
    if (!r.groupId) continue;
    const groupId=r.groupId;
    // ae9350f2 — Termination is the one scheduled kind that is not a comparison kind. It has its own
    // writer (two legs, no Current/After deltas), so it is dispatched explicitly rather than being let
    // through the comparison path, which would compute deltas for fields a termination never moves.
    // 476f23ed — the scheduled event records the CATALOGUE CODE, which may be one of the organisation's
    // own types. Resolve it back to the behaviour that must run; the code travels on as `typeCode` so the
    // legs the sweep writes stay tagged with the type HR chose. A code that no longer resolves (deleted
    // around the in-use guard) is skipped rather than applied as something else.
    const resolved = await resolveMovementEventTypeTx(tx, ctx.tenantId, r.kind);
    if (!resolved) continue;
    const behaviourKind = resolved.behaviourKind;
    const isTermination = behaviourKind === 'termination';
    const isResignation = behaviourKind === 'resignation';
    if (!isTermination && !isResignation && !isComparisonKind(behaviourKind)) continue;

    const input: CreateMovementInput = {
      ...(payload.input ?? {}),
      employmentId,
      kind: behaviourKind,
      typeCode: resolved.code,
      effectiveDate: r.effectiveDate,
      endDate: r.endDate,
      remarks: r.remarks,
    };

    let changes: MovementChange[] = [];
    // Board ba3d0460 — a record-only event takes effect by being marked applied: it has no values to write.
    if (payload.recordOnly === true) noop += 1;
    else try {
      await withProtectedMovementHistoryTx(tx, ctx, employmentId, async () => {
      const isContractPosting = !!input.contractPostingId;
      const applyContract = () => withContractPostingIntentTx(tx,input.contractPostingId ?? '',async intent=>{
        if(intent.completed)return {changes:[] as MovementChange[]};
        const exact={...input,contractStartDate:intent.kind==='contractRenewal'?intent.effectiveDate:null,contractNumber:intent.contractNumber};
        if(!contractPostingMovementAuthorityTx(tx,exact as unknown as Record<string,unknown>))throw new Error('The scheduled Contract posting differs from its approved intent.');
        const result=await applyComparisonMovementTx(tx,ctx,exact,behaviourKind as ComparisonKind,{groupId,allSecondary:true});
        await appendContractPeriodClosureTx(tx,ctx,intent);
        await tx.execute(sql`select app.contract_shared_posting_applied(${intent.postingId}::uuid,${groupId}::uuid)`);
        return result;
      });
      const res = isContractPosting ? await applyContract() : isResignation
        ? await applyResignationMovementTx(tx,ctx,input,{groupId,allSecondary:true})
        : isTermination
        ? await applyTerminationTx(
            tx,
            ctx,
            employmentId,
            await planTerminationTx(tx, ctx, input, 'apply', r.id),
            { groupId, allSecondary: true },
          )
        : await applyComparisonMovementTx(tx, ctx, input, behaviourKind as ComparisonKind, {
            groupId,
            allSecondary: true,
          });
      changes = res.changes;
      applied += 1;
      // ISO dates compare lexicographically; this is the maximum, not the loop's last iteration.
      if (appliedEffectiveDate == null || r.effectiveDate > appliedEffectiveDate) {
        appliedEffectiveDate = r.effectiveDate;
      }
      }, message => new MovementNotCorrectableError(message));
    } catch (e) {
      // The movement arrived to find its values already in place (someone made the same change by hand in
      // the meantime). That is a legitimate outcome, not a failure: record it as applied-with-no-changes
      // so it leaves the due set instead of being retried every morning forever. Any OTHER error is a real
      // problem — rethrow so this employment's transaction rolls back whole and the sweep reports it.
      if (!(e instanceof MovementNoChangeError)) throw e;
      noop += 1;
    }

    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'employment',
      aggregateId: employmentId,
      eventType: 'employment.movement.applied',
      actor: actorOf(ctx),
      subjectEmploymentId: employmentId,
      payload: {
        scheduledId: r.id,
        kind: r.kind,
        effectiveDate: r.effectiveDate,
        /** The day the sweep actually ran it — equal to the effective date on a healthy schedule, later
         *  when the job had not run for a while. Both are worth keeping; only one is inferable. */
        appliedOn: today,
        /** The permanent record of what changed, from what to what. */
        changes,
      },
    });
  }
  return { applied, noop, appliedEffectiveDate };
}

// ───────────── Corrections: Edit + Rollback — 66a63bd6, renamed by 10fcf6df ─────────────
//
// The reporter's answer to decision item 9064cffb picked option (a): a correction is recorded as a VISIBLE
// REVERSAL, never a hard delete. Employment History is a projection over the append-only domain_event ledger
// (ADR-0006 / ADR-0015), so there is nothing here to DELETE — a rollback is a COMPENSATING write, and the
// corrected movement keeps its line in the history, marked reversed.
//
// Undo rules, one per substrate:
//   • the dated tables (assignment, compensation, reporting_line) — supersede the version the movement
//     inserted and extend its predecessor back over the vacated window, so the timeline stays contiguous
//     even when the corrected movement sits in the middle of the chain;
//   • the flat `employment` columns (job grade, Division … Category) — last-write-wins, so they are restored
//     ONLY while the current value is still the one this movement wrote. If a later movement has since moved
//     them, removing this one changes nothing: that IS the replay result, and it is what stops an earlier
//     correction from clobbering a later movement.
//
// Every compensating write is tagged `secondary` — the same mechanism the comparison form already uses to
// keep companion legs off the history — so a rollback never grows a second, contradictory row, while the
// grade / flat-column replays the detail view depends on stay complete in the ledger.

/** Thrown when a correction is asked of a movement this module cannot replay (see REVERSIBLE_EVENT_TYPES). */
/** Board 4604dccc r2 — a movement dated before the employee's Group Join Date. Names the date and the fix. */
export class MovementBeforeGroupJoinDateError extends Error {
  constructor(public readonly groupJoinDate: string) {
    super(`This date is before the employee's Group Join Date (${groupJoinDate}). If the employee joined earlier, correct the Group Join Date first, or use a later date.`);
    this.name = 'MovementBeforeGroupJoinDateError';
  }
}
export class MovementNotCorrectableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MovementNotCorrectableError';
  }
}

/**
 * bd89ccd8 — a rollback or correction arrived with no reason.
 *
 * THE FIELD WAS ALWAYS THERE AND ALWAYS OPTIONAL, and the measurement is what settles it: of the eleven
 * rollbacks performed on production, TEN recorded no reason at all. `employment.movement.reversed` already
 * carries who and when; without the why it is a record that something was undone by someone, which is not
 * an audit trail — and an audit control nobody fills in is not a control.
 *
 * ENFORCED IN THE SERVICE, not only in the dialog, because the dialog is not the only caller and a UI-only
 * requirement is a suggestion. A CORRECTION is held to the same rule for the same reason: an Edit IS a
 * rollback (reverseMovementTx with `corrected: true`), it appends the identical event with the identical
 * nullable field, and requiring the reason on one but not the other would leave the control routable
 * around by clicking the other button.
 */
export class MovementReasonRequiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MovementReasonRequiredError';
  }
}

/**
 * 646355e5 — a correction would change a movement that a CLOSED payroll run relied on, and the caller has
 * not confirmed that closed payroll stays as issued. Correcting is allowed (the approved plan); doing it
 * without that explicit acknowledgement is not. `periods` are the closed 'YYYY-MM' months involved.
 */

function assertMovementAdmin(ctx: SessionContext, what: string): void {
  const roles = ctx.roles ?? [];
  if (!(roles.includes('super_admin') || roles.includes('hr_admin'))) {
    throw new Error(`Only an admin can ${what}.`);
  }
}

/**
 * 3ced1040 — a correction may re-classify a movement inside its family, never across it (see
 * INTERCHANGEABLE_COMPARISON_KINDS). Confirmation is a comparison kind but its own family of one: turning
 * a Transfer into a Confirmation would move the employee off probation as a side effect of a re-label, and
 * turning a Confirmation into a Transfer would silently drop the date the event exists to record. Same
 * posture, and the same message, as the termination guard.
 *
 * `from` is the row's CATALOGUE CODE and `to` the resolved behaviour kind, which is fine here precisely
 * because Confirmation is not a configurable behaviour: no tenant type can carry it, so its code is always
 * the built-in one.
 */
const crossesConfirmation = (from: string, to: string): boolean =>
  (from === 'confirmation') !== (to === 'confirmation');

/**
 * b7b22514 — the same rule for Entity Transfer, and it needs its own line rather than a widened
 * `crossesConfirmation` because the two exclusions are unrelated facts that happen to share a shape:
 * Confirmation completes probation, Entity Transfer moves a legal entity, and a future third exclusion
 * should read as a third sentence, not as a growing boolean nobody can parse.
 *
 * BOTH DIRECTIONS ARE FAULTS, which is why it is an inequality and not a one-way check. Correcting a plain
 * Transfer INTO an Entity Transfer has no destination company to move to — the form that recorded it never
 * asked for one — so it would either refuse deep inside the writer or, worse, save a company move with no
 * company. Correcting an Entity Transfer OUT of it silently drops the company move the event exists to
 * record, leaving the employee in the destination with a history row that no longer says how they got
 * there. Same posture and same message as the Confirmation and Termination guards beside it.
 */
const crossesEntityTransfer = (from: string, to: string): boolean =>
  (from === 'entityTransfer') !== (to === 'entityTransfer');

/** Undo ONE leg of a movement. `tag` marks every compensating write as a companion of the rollback, so the
 *  projection keeps rendering exactly one row per movement. */
/** 646355e5 — where a corrected salary starts: its own date, or the first day after closed months. */
export async function salaryStartAfterClosedPayrollTx(tx: Tx, employmentId: string, effectiveDate: string): Promise<string> {
  const firstOpen = await firstOpenDayAfterClosedTx(tx, employmentId, effectiveDate, null);
  return firstOpen && firstOpen > effectiveDate ? firstOpen : effectiveDate;
}

/**
 * 646355e5 — undo a movement's salary record when closed payroll relied on it. The record keeps the
 * closed months it paid (it is shortened, never removed); the previous salary is restored from the first
 * open day for the rest of the window. Returns false when no closed month overlaps (the ordinary undo runs).
 */
async function undoSalaryAfterClosedPayrollTx(tx: Tx, ctx: SessionContext, employmentId: string, id: string, tag: MovementTag): Promise<boolean> {
  const [rec] = await tx.select().from(compensation).where(eq(compensation.id, id)).limit(1);
  const firstOpen = await firstOpenDayAfterClosedTx(tx, employmentId, rec.validFrom, rec.validTo);
  if (!firstOpen) return false;
  if (rec.validTo !== null && rec.validTo <= firstOpen) return true; // paid entirely in closed months
  const [prev] = await tx
    .select()
    .from(compensation)
    .where(and(eq(compensation.employmentId, employmentId), isNull(compensation.supersededAt), eq(compensation.validTo, rec.validFrom)))
    .orderBy(desc(compensation.validFrom))
    .limit(1);
  await tx.update(compensation).set({ validTo: firstOpen }).where(eq(compensation.id, rec.id));
  if (!prev) return true;
  const [restored] = await tx
    .insert(compensation)
    .values({
      tenantId: prev.tenantId,
      employmentId,
      basicSalary: prev.basicSalary,
      currency: prev.currency,
      monthlyAllowance: prev.monthlyAllowance,
      payMode: prev.payMode,
      paymentTerm: prev.paymentTerm,
      rateAmount: prev.rateAmount,
      remarks: prev.remarks,
      validFrom: firstOpen,
      validTo: rec.validTo,
    })
    .returning({ id: compensation.id });
  await appendEvent(tx, {
    tenantId: ctx.tenantId,
    aggregateType: 'compensation',
    aggregateId: restored.id,
    eventType: 'compensation.set',
    actor: actorOf(ctx),
    subjectEmploymentId: employmentId,
    // Same redact-to-reference shape as setCompensation: amounts live on the row, never in the ledger.
    payload: {
      employmentId,
      effectiveFrom: firstOpen,
      fieldsChanged: ['basicSalary'],
      restoredFrom: prev.id,
      shortenedRecord: rec.id,
      movement: { type: tag.type, groupId: tag.groupId, secondary: true },
    },
  });
  return true;
}

async function lockMovementSubjectTx(tx:Tx,employmentId:string){
 await lockEmploymentStatutoryOwnerTx(tx,employmentId);
 await tx.select({id:employment.id}).from(employment).where(eq(employment.id,employmentId)).for('update');
}
function changedMovementFields(row:ProjectedRow,events:RawEvent[]):string[]{
 const fields=new Set(row.fields);
 for(const event of groupEventsOf(events,row)){
  const payload=(event.payload??{}) as {fields?:string[];fieldsChanged?:string[];before?:Record<string,unknown>;after?:Record<string,unknown>;from?:Record<string,unknown>;to?:Record<string,unknown>};
  if(event.eventType==='compensation.set')for(const field of payload.fieldsChanged??['basicSalary'])fields.add(field);
  else if(event.eventType==='employment.grade.changed')fields.add('gradeId');
  else if(event.eventType==='employment.payment-method.changed')fields.add('paymentMethod');
  else if(isReportingMovementLeg(event))fields.add('managerEmploymentId');
  else if(event.eventType==='employment.info.updated')for(const field of payload.fields??[])fields.add(field);
  else if(['employment.assignment.changed','employment.company.transferred','assignment.transferred'].includes(event.eventType)){
   const before=payload.before??payload.from??{},after=payload.after??payload.to??{};
   for(const field of Object.keys(after))if(after[field]!==before[field])fields.add(field);
  }
 }
 return [...fields];
}
function movementDateConflicts(rows:ProjectedRow[],events:RawEvent[]):Set<string>{
 const days=new Map<string,ProjectedRow[]>(),conflicts=new Set<string>();
 for(const row of rows){if(row.kind==='hired'||row.reversed)continue;const group=days.get(row.effectiveDate)??[];group.push(row);days.set(row.effectiveDate,group);}
 for(const group of days.values()){
  const fields=new Map(group.map(row=>[row.id,changedMovementFields(row,events)]));
  for(let left=0;left<group.length;left++)for(let right=left+1;right<group.length;right++){
   if(conflictingMovementFields(fields.get(group[left].id)!,fields.get(group[right].id)!).length){conflicts.add(group[left].id);conflicts.add(group[right].id);}
  }
 }
 return conflicts;
}
async function assertMovementDateOrderTx(tx:Tx,ctx:SessionContext,p:CreateMovementInput,fields:readonly string[]){
 const {emp,events,rows,statusOf,resolvedTypes}=await projectRows(tx,ctx.tenantId,p.employmentId);
 if (p.kind === 'reportingLineChange' && (p.effectiveDate < emp.hiredOn ||
   (emp.terminatedOn && p.effectiveDate >= emp.terminatedOn))) {
   throw new Error('The Effective Date must fall within the employee’s employment.');
 }
 for(const row of rows){
  if(row.kind==='hired'||row.reversed||row.effectiveDate!==p.effectiveDate)continue;
  if(statusOf(row)==='superseded'&&!row.scheduled)continue;
  const conflicts=conflictingMovementFields(fields,changedMovementFields(row,events));
  if(!conflicts.length)continue;
  const label=resolvedTypes.get(row.kind)?.label??row.kind;
  throw new MovementNotCorrectableError(`The ${label} movement on ${p.effectiveDate} already changes ${conflicts.map(field=>FIELD_RULE_NAMES[field]??field).join(', ')}. Edit that movement, cancel the conflicting pending movement, or choose a different Effective Date to resolve the order before saving. Movement ID ${row.id}.`);
 }
}

/** Board 0eb763ed — a "Changed Direct Superior" event that changed only the administrative reporting line (an
 * Employment-tab Direct Superior change, or one imported on its own row): its own dated record, independent of the
 * placement, grade and pay movements around it. */
function isStandaloneDirectSuperiorChange(behaviour: string | null, changes: RawEvent[]): boolean {
  return behaviour === 'reportingLineChange' && changes.length > 0 && changes.every(event => isReportingMovementLeg(event) &&
    (event.payload as ReportingPayload | null)?.lineType === 'administrative');
}
/** Board 0eb763ed — the built-in event names refusals use when the catalogue gives no label (never the internal code). */
const BUILT_IN_MOVEMENT_NAMES: Record<string, string> = {
  transfer: 'Transfer', entityTransfer: 'Entity Transfer', promotion: 'Promotion', demotion: 'Demotion', increment: 'Increment',
  salaryAdjustment: 'Salary Adjustment', confirmation: 'Confirmation', probationExtension: 'Probation Extension',
  secondment: 'Secondment', historicalHire: 'Historical Hire', actingPosition: 'Acting Position', resignation: 'Resignation',
  termination: 'Termination', blacklist: 'Blacklist', orgAssignmentChange: 'Organisation Assignment Change',
  reportingLineChange: 'Direct Superior change', employmentTypeChange: 'Employment Type Change', joinDateChange: 'Join Date Change',
  groupJoinDateCorrection: 'Group Join Date Correction', rehire: 'Rehired', contractRenewal: 'Contract Renewal', hired: 'First Hired',
};
export function movementKindName(label: string | null | undefined, kind: string): string {
  return label?.trim() || BUILT_IN_MOVEMENT_NAMES[kind] || kind;
}
const HR_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** YYYY-MM-DD as DD-MMM-YYYY, the date form HR reads on the Movement screens. */
export function movementDay(value: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return m && Number(m[2]) >= 1 && Number(m[2]) <= 12 ? `${m[3]}-${HR_MONTHS[Number(m[2]) - 1]}-${m[1]}` : value;
}

/** 646355e5 — one later movement to put back after an older one is corrected. */
type ReplayStep = { salaryReferenceId?:string;fields?:string[];movementId: string; label: string; effectiveDate: string; sequence: number; behaviour: string; input: CreateMovementInput; terminationType?: TerminationType };

/**
 * 646355e5 — the later applied movements an older correction steps back over, with the values each one
 * set, read from its own recorded legs (never from today's master data). Refuses — naming the event —
 * when a later movement cannot be replayed exactly (an unsupported lifecycle, a company move, or a
 * corrected date that would land after it), so nothing is half-corrected.
 */
async function laterReplayPlanTx(
  tx: Tx,
  events: RawEvent[],
  rows: ProjectedRow[],
  statusOf: Awaited<ReturnType<typeof projectRows>>['statusOf'],
  resolvedTypes: Awaited<ReturnType<typeof projectRows>>['resolvedTypes'],
  target: ProjectedRow | null,
  targetSpanEnd: number,
  correctedDate: string,
  retainIndependentReporting = false,
): Promise<ReplayStep[]> {
  const steps: ReplayStep[] = [];
  for (const r of rows) {
    if (r.id === target?.id || (!target && r.effectiveDate <= correctedDate) || r.reversed || r.scheduled && statusOf(r) !== 'applied') continue;
    const g = groupEventsOf(events, r);
    const changes = g.filter(eventChangesMovementState);
    if (changes.length === 0) continue;
    const end = Math.max(...g.map((e) => e.sequence));
    if (end <= targetSpanEnd) continue;
    const behaviour = resolvedTypes.get(recordedMovementKind(r, g))?.behaviourKind ?? null;
    // Blacklist is an independent present-day access override, not a dated placement/pay predecessor.
    // Preserve it in place while rebuilding employment fields; reversing/replaying it would needlessly
    // change login access and make unrelated earlier corrections depend on that override.
    if(behaviour==='blacklist')continue;
    // Contract posting owns terms and employment type. Leave independent reporting decisions
    // in place under that protected source so its approver never needs Workforce write access.
    if (retainIndependentReporting && isStandaloneDirectSuperiorChange(behaviour, changes)) continue;
    const when = r.effectiveDate;
    // Board 0eb763ed — a Direct Superior change dated BEFORE the corrected date is its own dated record: the
    // Employment tab writes it bounded by the next reporting line (writeDirectSuperiorTx) and never re-applies the
    // movements after it, so "entered later" no longer means "dated later". Undoing or re-dating a later-dated event
    // does not depend on it: a target with no Direct Superior leg leaves reporting lines alone, and a target with one
    // restores the superior in force before it by date (the reporting-line.set inverse). Keep it as it is.
    if (when < correctedDate && isStandaloneDirectSuperiorChange(behaviour, changes)) continue;
    const label = movementKindName(resolvedTypes.get(r.kind)?.label, r.kind);
    const replayable =
      behaviour !== null &&
      (isComparisonKind(behaviour) || ['resignation','termination','probationExtension','joinDateChange','groupJoinDateCorrection'].includes(behaviour)) &&
      correctabilityOf(r, g, true, behaviour).canReverse;
    if (!replayable) {
      throw new MovementNotCorrectableError(
        `The later ${label} movement on ${when} cannot be re-applied automatically. Roll it back first, then correct this movement.`,
      );
    }
    if (correctedDate > when) {
      throw new MovementNotCorrectableError(
        `The corrected Effective Date ${movementDay(correctedDate)} falls after the later ${label} movement on ${movementDay(when)}. Keep the date on or before ${movementDay(when)}, or roll the ${label} movement back first.`,
      );
    }
    const exit = g.find(event => event.eventType === 'employment.terminated')?.payload as {terminationType?:unknown} | undefined;
    const terminationType = typeof exit?.terminationType === 'string' && ['voluntary','involuntary','retired','contract_end','death','other'].includes(exit.terminationType) ? exit.terminationType as TerminationType : undefined;
    if(behaviour==='termination' && !terminationType) throw new MovementNotCorrectableError(`The later ${label} movement on ${when} has no verified exit classification. Review it before correcting this movement.`);
    steps.push({salaryReferenceId:[...g].reverse().find(event=>event.eventType==='compensation.set')?.aggregateId??(g.find(event=>event.eventType==='employment.movement.recorded')?.payload as {salaryReferenceId?:string}|undefined)?.salaryReferenceId,fields:changedMovementFields(r,events), movementId: r.id, label, effectiveDate: when, sequence: r.sequence, behaviour, input: await replayInputOfTx(tx, r, g, behaviour), terminationType });
  }
  return steps.sort((a, b) => (a.effectiveDate === b.effectiveDate ? a.sequence - b.sequence : a.effectiveDate < b.effectiveDate ? -1 : 1));
}

/** Insert before later movements without letting the most recently written row win. */
/** One set of ledger inputs plans the final payroll intervals before any inverse/replay writes. */
async function withMovementRecalcPlanTx<T>(tx:Tx,ctx:SessionContext,employmentId:string,movementId:string|null,input:CreateMovementInput|null,work:()=>Promise<T>){
 const {events,rows,statusOf,resolvedTypes}=await projectRows(tx,ctx.tenantId,employmentId);
 const original=movementId?rows.find(row=>row.id===movementId):null;
 const decisions=rows.filter(row=>statusOf(row)==='applied'&&!row.reversed).map(row=>({id:row.id,date:row.effectiveDate,fields:changedMovementFields(row,events)}));
 let fields=input?MOVEMENT_PENDING_COMPARISON_FIELDS.filter(field=>input[field as keyof CreateMovementInput]!==undefined):[];
 let sourceFields=original?changedMovementFields(original,events):[];
 if(original&&input&&original.effectiveDate===input.effectiveDate){
  const group=groupEventsOf(events,original),type=resolvedTypes.get(recordedMovementKind(original,group));
  if(type&&isComparisonKind(type.behaviourKind)){
   const prior=await replayInputOfTx(tx,original,group,type.behaviourKind);
   const differs=(field:string)=>{const next=input[field as keyof CreateMovementInput];return next!==undefined&&String(next??'')!==String(prior[field as keyof CreateMovementInput]??'');};
   fields=fields.filter(differs);sourceFields=sourceFields.filter(differs);
  }
 }else if(!original&&input&&isComparisonKind(input.kind)){
  const delta=movementDeltas(input,await currentStateTx(tx,employmentId,input.effectiveDate));
  fields=fields.filter(field=>delta.fields.includes(field));
 }
 const changes=[];
 if(original&&statusOf(original)==='applied')changes.push({date:original.effectiveDate,fields:sourceFields});
 if(input&&input.effectiveDate<=todayInKualaLumpur())changes.push({date:input.effectiveDate,fields:[...new Set([...sourceFields,...fields])]});
 // Lifecycle dates can change employment coverage even when their comparison field list is empty.
 // 7da649d3 — an exit's last working / resignation date can precede its effective date (and is written while pending).
 if(input&&['resignation','termination','groupJoinDateCorrection','joinDateChange'].includes(input.kind))changes.push({date:[input.effectiveDate,...(['resignation','termination'].includes(input.kind)?[input.endDate,input.resignationEffectiveDate].filter((date):date is string=>!!date&&isCalendarDate(date)):[])].sort()[0],fields:['employmentCoverage']});
 // A pending exit's dates leg is undone with it; its old last working day moved payroll too.
 const pendingExit=original&&statusOf(original)==='pending'?resignationFinancialDates(groupEventsOf(events,original)).sort()[0]:undefined;
 if(pendingExit)changes.push({date:pendingExit,fields:['employmentCoverage']});
 const windows=movementPayrollWindows(decisions,changes,movementId??undefined);
 // A backdated insertion runs after later decisions are unwound. Its actual changed fields are
 // authoritative: today's flat grade/labels can equal the proposed value while the earlier period
 // still changes. Resolve final windows after the native write, before deferred invalidation commits.
 let insertedFields:string[]|null=null;
 return withMovementPayrollWindowsTx(tx,ctx,employmentId,()=>insertedFields&&input
  ?movementPayrollWindows(decisions,[{date:input.effectiveDate!,fields:insertedFields}])
  :windows,async()=>{
   const result=await work();
   if(!original&&input&&isComparisonKind(input.kind)&&input.effectiveDate<=todayInKualaLumpur()&&result&&typeof result==='object'){
    const actual=(result as {changes?:MovementChange[]}).changes;
    if(Array.isArray(actual))insertedFields=actual.map(change=>change.field);
   }
   return result;
  });
}

async function recordComparisonInEffectiveOrderTx(tx:Tx,ctx:SessionContext,input:CreateMovementInput,behaviour:string,captureGradeBefore?:boolean){
 // 7ee0135e revision 3 — a movement recorded before later ones steps back over them; the leave benefit date is judged once, after.
 return (await keepLeaveBenefitDateAcrossTx(tx,ctx,input.employmentId,()=>
  withMovementRecalcPlanTx(tx,ctx,input.employmentId,null,input,()=>recordComparisonInEffectiveOrderBodyTx(tx,ctx,input,behaviour,captureGradeBefore)))).result;
}
async function recordComparisonInEffectiveOrderBodyTx(tx: Tx, ctx: SessionContext, input: CreateMovementInput, behaviour: string, captureGradeBefore?: boolean,sourceTarget?:()=>ReturnType<typeof dispatchMovementEventTx>) {
  const historySource=hasContractPostingHistorySourceTx(tx,input.employmentId);
  if(!historySource)assertMovementAdmin(ctx, 'record a backdated movement');
  await lockEmploymentStatutoryOwnerTx(tx, input.employmentId);
  const { emp, events, rows, statusOf, resolvedTypes } = await projectRows(tx, ctx.tenantId, input.employmentId);
  if (input.effectiveDate < emp.hiredOn) {
    if (behaviour === 'confirmation') return dispatchMovementEventTx(tx, ctx, input, undefined, undefined, captureGradeBefore);
    throw new MovementBeforeGroupJoinDateError(emp.hiredOn);
  }
  const later = await laterReplayPlanTx(tx, events, rows, statusOf, resolvedTypes, null, -1, input.effectiveDate, historySource);
  const inverse=[...later].sort((a,b)=>b.sequence-a.sequence);
  if(historySource){
   if(!sourceTarget)throw Error('A fixed approved Contract target is required.');
   const fields=new Set(input.kind==='employmentTypeChange'?['employmentType','contractStartDate','contractEndDate']:['contractStartDate','contractEndDate','contractNumber']);
   if(later.some(step=>step.input.contractPostingId||step.fields?.some(field=>fields.has(field))))throw new MovementNotCorrectableError('A later recorded Contract decision conflicts with this signed agreement. Review its effective date before approving.');
   await registerContractPostingReplayPlanTx(tx,[...inverse.map(step=>({eventId:step.movementId,direction:'inverse' as const})),...later.map(step=>({eventId:step.movementId,direction:'replay' as const}))]);
  }
  const target=()=>sourceTarget?withContractPostingTargetTx(tx,sourceTarget):dispatchMovementEventTx(tx,ctx,input,undefined,undefined,captureGradeBefore);
  if (!later.length) return target();

  const reason = input.remarks?.trim();
  if (!reason) throw new MovementReasonRequiredError('Record a reason for inserting this earlier movement.');
  const closed = (await closedPeriodsTx(tx, input.employmentId))
    .filter(period => overlapsClosedPeriod([period], input.effectiveDate, null));
  if (closed.length && !hasClosedPayrollCorrectionAuthorityTx(tx, input.employmentId)) throw new MovementClosedPayrollAcknowledgementError(closed);
  for (const step of inverse) {
    const reverse=()=>reverseMovementTx(tx,ctx,input.employmentId,step.movementId,reason,true);
    if(historySource)await withContractPostingRecordedStepTx(tx,step.movementId,'inverse',reverse);else await reverse();
  }
  const created = await target();
  await replayLaterMovementsTx(tx, ctx, input.employmentId, later);
  return created;
}

/** The movement input one applied movement represents, rebuilt from its legs' recorded after-values. `withoutPay` (board
 * af21d85f) leaves every pay value out and reads no salary record: the caller keeps references to them instead. */
async function replayInputOfTx(tx: Tx, r: ProjectedRow, g: RawEvent[], behaviour: string, withoutPay = false): Promise<CreateMovementInput> {
  const input: CreateMovementInput & Record<string, unknown> = {
    employmentId: '',
    kind: behaviour,
    typeCode: recordedMovementKind(r,g),
    effectiveDate: r.effectiveDate,
    endDate: r.endDate,
    remarks: r.remarks,
  };
  for (const e of [...g].sort((a, b) => a.sequence - b.sequence)) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const p = (e.payload ?? {}) as Record<string, any>;
    switch (e.eventType) {
      case 'employment.movement.recorded':
        if(p.retainedDecision===true){
          for(const field of MOVEMENT_PENDING_COMPARISON_FIELDS)if(Object.hasOwn(p.input??{},field)&&!(withoutPay&&isMovementPayField(field)))input[field]=(p.input??{})[field];
          if(typeof p.salaryReferenceId==='string'&&!withoutPay){
            const [terms]=await tx.select({basicSalary:compensation.basicSalary,currency:compensation.currency,payMode:compensation.payMode,paymentTerm:compensation.paymentTerm,rateAmount:compensation.rateAmount}).from(compensation).where(eq(compensation.id,p.salaryReferenceId));
            if(!terms)throw new MovementNotCorrectableError('The retained salary decision has no readable source record.');
            input.basicSalary=Number(terms.basicSalary);input.currency=terms.currency;input.payMode=terms.payMode;input.paymentTerm=terms.paymentTerm;input.rateAmount=terms.rateAmount==null?null:Number(terms.rateAmount);
          }
        }
        break;
      case 'employment.company.transferred':
        input.companyId=p.after?.companyId??null;
        break;
      case 'employment.assignment.changed':
        for (const f of ['departmentId', 'positionId', 'businessUnitId', 'locationId', 'employmentType'] as const) {
          if (p.after && f in p.after && p.after[f] !== (p.before ?? {})[f]) input[f] = p.after[f];
        }
        break;
      case 'assignment.transferred':
        if (p.to?.departmentId !== p.from?.departmentId) input.departmentId = p.to?.departmentId ?? null;
        if (p.to?.locationId !== p.from?.locationId) input.locationId = p.to?.locationId ?? null;
        break;
      case 'employment.grade.changed':
        input.gradeId = p.after ?? null;
        break;
      case 'reporting-line.set':
      case 'reporting-line.ended':
        input.managerEmploymentId = p.managerEmploymentId ?? null;
        break;
      case 'employment.payment-method.changed':
        if(!withoutPay)input.paymentMethod=p.after??null;
        break;
      case 'compensation.set': {
        if(withoutPay)break;
        const [row] = await tx
          .select({ basicSalary: compensation.basicSalary, currency: compensation.currency, payMode: compensation.payMode, paymentTerm: compensation.paymentTerm, rateAmount: compensation.rateAmount })
          .from(compensation)
          .where(eq(compensation.id, e.aggregateId))
          .limit(1);
        if (!row) throw new MovementNotCorrectableError('A later salary change can no longer be read. Roll it back first, then correct this movement.');
        input.basicSalary = Number(row.basicSalary);
        input.currency = row.currency;
        input.payMode = row.payMode;
        input.paymentTerm = row.paymentTerm;
        // Board 3d0e6c77 — the replayed salary keeps the rate it recorded.
        input.rateAmount = row.rateAmount == null ? null : Number(row.rateAmount);
        break;
      }
      case 'employment.terminated':
        input.terminationReasonCode = p.terminationReasonCode ?? null;
        input.terminationNoticeDays = p.terminationNoticeDays ?? null;
        break;
      case 'employment.info.updated': {
        const fields: string[] = Array.isArray(p.fields) ? p.fields : [];
        for (const f of fields) {
          if ((MOVEMENT_FLAT_FIELDS as readonly string[]).includes(f)) input[f] = p.after?.[f] ?? null;
          if ((MOVEMENT_END_DATE_FIELDS as readonly string[]).includes(f)) input[f] = p.after?.[f] ?? null;
          if ((MOVEMENT_EMPLOYMENT_PERIOD_FIELDS as readonly string[]).includes(f)) input[f] = movementPeriodValue(p.after?.[f]);
          if (f === 'confirmationDate' && behaviour !== 'confirmation') input.confirmationDate = p.after?.[f] ?? null;
          if (f === 'tenderResignationDate') {
            if(behaviour==='termination') input.resignationDate=p.after?.[f] ?? null;
            else input.tenderResignationDate=p.after?.[f] ?? null;
          }
          // 7da649d3 rev 2 — a termination's Resignation Date is its own effective date, not a separate input.
          if (f === 'resignationDate' && behaviour !== 'termination') input.resignationEffectiveDate = p.after?.[f] ?? null;
          if (f === 'lastWorkingDate' && (behaviour === 'resignation' || behaviour === 'termination')) input.endDate = p.after?.[f] ?? null;
        }
        break;
      }
    }
  }
  return input;
}

/** Re-apply the stepped-back movements, oldest first, through the writers that recorded them. A later
 *  redundant decision remains recorded with its original targets; an invalid later write aborts the correction. */
async function replayLaterMovementsTx(tx: Tx, ctx: SessionContext, employmentId: string, steps: ReplayStep[]) {
  for (const step of steps) {
    const replay=()=>replayOneRecordedMovementTx(tx,ctx,employmentId,step);
    if(hasContractPostingHistorySourceTx(tx,employmentId))await withContractPostingRecordedStepTx(tx,step.movementId,'replay',replay);else await replay();
  }
}
async function replayOneRecordedMovementTx(tx:Tx,ctx:SessionContext,employmentId:string,step:ReplayStep){
    const input = { ...step.input, employmentId };
    try {
      if (step.behaviour === 'resignation') await applyResignationMovementTx(tx, ctx, input);
      else if(step.behaviour === 'termination') {
        const plan=await planTerminationTx(tx,ctx,input,'create');
        if(plan.terminationType!==step.terminationType) throw new MovementNotCorrectableError('The recorded exit classification no longer matches its reason. Review that exit before correcting an earlier movement.');
        await applyTerminationTx(tx,ctx,employmentId,plan);
      }
      else if(['probationExtension','joinDateChange','groupJoinDateCorrection'].includes(step.behaviour)) {
        const marker=await movementLedgerMarkerTx(tx,ctx,employmentId);
        await dispatchMovementEventTx(tx,ctx,{...input,kind:input.typeCode??input.kind},undefined,{fromGroupId:null,allowInactive:true});
        if(!(await movementRowsAfterSequenceTx(tx,ctx,employmentId,marker)).length)throw new MovementNoChangeError();
      }
      else await applyComparisonMovementTx(tx, ctx, input, step.behaviour as ComparisonKind);
    } catch (e) {
      if (e instanceof MovementNoChangeError) {
        // Preserve the deliberate later decision, even when its target now equals the inherited value.
        // Its source reference remains available if another older correction makes that target relevant again.
        const {basicSalary:_amount,...retainedInput}=input;
        await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'employment',aggregateId:employmentId,eventType:'employment.movement.recorded',actor:actorOf(ctx),subjectEmploymentId:employmentId,
          payload:{type:input.typeCode??input.kind,effectiveDate:input.effectiveDate,endDate:input.endDate??null,remarks:input.remarks??null,retainedDecision:true,input:retainedInput,salaryReferenceId:step.salaryReferenceId??null,fields:step.fields??[],replayOf:step.movementId}});
        return;
      }
      if (e instanceof Error && !isDatabaseError(e)) {
        throw new MovementNotCorrectableError(`The later ${step.label} movement on ${step.effectiveDate} conflicts with this correction: ${e.message}`);
      }
      throw e;
    }
}

async function reverseLegTx(
  tx: Tx,
  ctx: SessionContext,
  employmentId: string,
  e: RawEvent,
  tag: MovementTag,
  /**
   * c063eea9 — the payloads of this employment's `employment.hire.corrected` events. A hire correction
   * that carried a value forward SUPERSEDED the dated row this movement created and re-inserted it with
   * a new id, so `e.aggregateId` can name a row that is no longer live. `liveIncarnationOf` follows the
   * correction's own recorded replacements to the row that stands in for it now; without this the
   * rollback found a superseded row, returned early, and left the movement's version in force.
   */
  hireCorrections: unknown[],
  correctionReason: string | null,
  correctedHireBefore: Record<string,string|null>,
  sourceEvents:readonly RawEvent[],
): Promise<void> {
  // Restore corrected original facts rather than an obsolete immutable preimage. The original event
  // remains untouched; each inverse still goes through its native owner and appends new evidence.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = {...(e.payload ?? {}) as Record<string, any>};
  if(e.eventType==='employment.grade.changed'&&Object.hasOwn(correctedHireBefore,'gradeId'))p.before=correctedHireBefore.gradeId;
  if(e.eventType==='employment.info.updated'||e.eventType==='employment.company.transferred'){
    const recordedBefore=p.before??{};
    p.before={...recordedBefore,...correctedHireBefore};
    if(e.eventType==='employment.info.updated'){
      const fields=new Set<string>(Array.isArray(p.fields)?p.fields:[]);
      for(const period of MOVEMENT_EMPLOYMENT_PERIODS){
        if(!fields.has(period.value)&&!fields.has(period.unit))continue;
        for(const field of [period.value,period.unit]){
          if(Object.hasOwn(correctedHireBefore,field)){fields.add(field);p.after={...p.after,[field]:Object.hasOwn(p.after??{},field)?p.after[field]:recordedBefore[field]};}
        }
      }
      p.fields=[...fields];
    }
  }
  switch (e.eventType) {
    case 'employment.payment-method.changed': {
      if(typeof p.revisionId==='string'&&Object.hasOwn(p,'previousRevisionId')){
        await reverseEmploymentPaymentMethodTx(tx,ctx,{employmentId,revisionId:p.revisionId,previousRevisionId:p.previousRevisionId??null,eventId:e.id,reason:correctionReason});
        return;
      }
      if(await employmentPaymentMethodOnTx(tx,employmentId,p.effectiveDate)!==(p.after??null))throw new MovementNotCorrectableError('A later payment-method decision must be reviewed before this movement can be changed.');
      await setEmploymentPaymentMethod(ctx,{employmentId,paymentMethod:p.before??null,effectiveDate:p.effectiveDate,movement:tag,reason:correctionReason},tx);
      return;
    }
    case 'assignment.transferred':
    case 'employment.assignment.changed': {
      const assignmentId=await resolveOrganisationProjectionAssignmentTx(tx,ctx.tenantId,employmentId,e.aggregateId,sourceEvents,hireCorrections);
      const [row] = await tx
        .select()
        .from(assignment)
        .where(
          and(
            eq(assignment.id, assignmentId),
            eq(assignment.employmentId, employmentId),
          ),
        )
        .limit(1);
      if (!row || row.supersededAt) return;
      const [prev] = await tx
        .select({ id: assignment.id })
        .from(assignment)
        .where(
          and(
            eq(assignment.employmentId, employmentId),
            isNull(assignment.supersededAt),
            eq(assignment.validTo, row.validFrom),
          ),
        )
        // A movement dated on the day the previous version started leaves a zero-length row, so two
        // versions can share this validTo. The LATEST one is the immediate predecessor.
        .orderBy(desc(assignment.validFrom))
        .limit(1);
      // Without a predecessor the employee would be left with no assignment covering the window — refuse
      // rather than roll back into a state the rest of the system cannot represent.
      if (!prev) {
        throw new MovementNotCorrectableError('There is no earlier organisation assignment to roll back to.');
      }
      await tx.update(assignment).set({ supersededAt: new Date() }).where(eq(assignment.id, row.id));
      await tx.update(assignment).set({ validTo: row.validTo }).where(eq(assignment.id, prev.id));
      await appendEvent(tx, {
        tenantId: ctx.tenantId,
        aggregateType: 'assignment',
        aggregateId: row.id,
        eventType: 'employment.assignment.superseded',
        actor: actorOf(ctx),
        subjectEmploymentId: employmentId,
        payload: { employmentId, restoredAssignmentId: prev.id, effectiveDate: row.validFrom, reversalOf: e.id },
      });
      return;
    }

    /**
     * b7b22514 — undo an Entity Transfer's company move.
     *
     * LAST-WRITE-WINS, exactly as the flat columns below: the company is put back only while the stored
     * value is still the one THIS movement wrote. If a later transfer has since moved the employee on
     * again, that transfer owns the column and rolling this one back must not reach past it — the same
     * rule, for the same reason, as `employment.info.updated`'s per-field check.
     *
     * The reversal restores the company-scoped defaults to null rather than to their pre-transfer values,
     * and that is deliberate: the transfer cleared them because they pointed at the OLD company, and their
     * old values are exactly what the employee is going back to — but they are resolved per-company at
     * render, so null re-resolves correctly and a restored stale id would not. changeEmploymentCompany
     * nulls them on the same reasoning.
     *
     * NOT re-checked for cross-company coherence. Going back is going back to a state that was coherent
     * when it was left, and the assignment / reporting-line legs of the same movement are reversed by their
     * own cases in this switch, from their own stored before-values, inside this transaction.
     *
     * The compensating event is UNTAGGED, like `employment.assignment.superseded` and
     * `reporting-line.reverted` beside it. A movement tag would put it in the reversed movement's own
     * group, and REVERSIBLE_EVENT_TYPES is an allowlist over the whole group — so the movement would
     * become uncorrectable BY BEING CORRECTED. The as-of replay does not need a tag; it walks sequences.
     */
    case 'employment.company.transferred': {
      const before = (p.before ?? {}) as Record<string, unknown>;
      const after = (p.after ?? {}) as Record<string, unknown>;
      const restoreTo = (before.companyId as string | undefined) ?? null;
      if (!restoreTo) return;
      const [emp] = await tx
        .select({ companyId: employment.companyId })
        .from(employment)
        .where(eq(employment.id, employmentId))
        .limit(1);
      if (!emp || emp.companyId !== (after.companyId as string | undefined)) return;
      // The actor must administer the company the employee is going BACK to — the same WITH CHECK the
      // forward move trips, asked in advance so the rollback fails with a sentence rather than an RLS error.
      const historySource=hasContractPostingHistorySourceTx(tx,employmentId);
      if(historySource)await assertContractPostingHistoryWriteTx(tx,employmentId);
      const adminRes = historySource?null:await tx.execute(sql`select app.is_admin_for(${restoreTo}::uuid) as ok`);
      if (!historySource&&!(adminRes as unknown as { ok: boolean }[])[0]?.ok) {
        throw new MovementNotCorrectableError(
          'You can only roll this transfer back if you manage the company the employee came from.',
        );
      }
      await tx
        .update(employment)
        .set({ companyId: restoreTo, payrollPolicyId: null, costAllocation: null })
        .where(eq(employment.id, employmentId));
      await appendEvent(tx, {
        tenantId: ctx.tenantId,
        aggregateType: 'employment',
        aggregateId: employmentId,
        eventType: 'employment.company.transfer.reverted',
        actor: actorOf(ctx),
        subjectEmploymentId: employmentId,
        payload: {
          employmentId,
          before: { companyId: after.companyId ?? null },
          after: { companyId: restoreTo },
          reversalOf: e.id,
        },
      });
      return;
    }

    case 'employment.grade.changed': {
      const [emp] = await tx
        .select({ gradeId: employment.gradeId })
        .from(employment)
        .where(eq(employment.id, employmentId))
        .limit(1);
      if (!emp || (emp.gradeId ?? null) !== ((p.after as string | null) ?? null)) return;
      // 7ee0135e Stage 2 — the movement being undone no longer ends a Job Grade period: retire its recorded tables.
      const undone = tagOf(e)?.groupId;
      if (undone) await replaceBenefitPeriodSnapshotsTx(tx, ctx, { employmentId, movementId: undone });
      await setEmploymentGrade(ctx, { employmentId, gradeId: (p.before as string | null) ?? null, movement: tag, leaveBenefitDateEnds: 'grade_corrected' }, tx);
      return;
    }

    case 'compensation.set': {
      const [row] = await tx
        .select({ id: compensation.id, supersededAt: compensation.supersededAt })
        .from(compensation)
        .where(and(eq(compensation.id, e.aggregateId), eq(compensation.employmentId, employmentId)))
        .limit(1);
      if (!row || row.supersededAt) return;
      // 646355e5 — behind an acknowledged closed payroll the record those months were paid on is never
      // removed (migration 0277 guard). The undo starts on the first day after the closed months instead.
      if (hasClosedPayrollCorrectionAuthorityTx(tx, employmentId) && (await undoSalaryAfterClosedPayrollTx(tx, ctx, employmentId, row.id, tag))) return;
      // The Basic Salary card's own writer: it reopens the previous salary window and re-runs the
      // closed-payroll refusal as a backstop under the guard this module already applied.
      await supersedeCompensation(ctx, { compensationId: row.id, employmentId }, tx);
      return;
    }

    case 'employment.info.updated': {
      const fields: string[] = Array.isArray(p.fields) ? p.fields : [];
      const before = (p.before ?? {}) as Record<string, string | null>;
      const after = (p.after ?? {}) as Record<string, string | null>;
      const [cur] = await tx
        .select({
          orgDivision: employment.orgDivision,
          employmentCategory: employment.employmentCategory,
          orgRegion: employment.orgRegion,
          orgBranch: employment.orgBranch,
          orgTeam: employment.orgTeam,
          orgSection: employment.orgSection,
          orgLine: employment.orgLine,
          orgBase: employment.orgBase,
          confirmationDate: employment.confirmationDate,
          hiredOn: employment.hiredOn,
          extendedConfirmationDate: employment.extendedConfirmationDate,
          // b7b22514 — read so the join-date restore below can apply the same last-write-wins test the
          // flat columns get: put it back only while the stored value is still the one this movement wrote.
          joinDate: employment.joinDate,
          tenderResignationDate: employment.tenderResignationDate,
          resignationDate: employment.resignationDate,
          lastWorkingDate: employment.lastWorkingDate,
          contractStartDate: employment.contractStartDate,
          contractEndDate: employment.contractEndDate,
          internshipEndDate: employment.internshipEndDate,
          provisionalEndOn: employment.provisionalEndOn,
          probationValue: employment.probationValue,
          probationUnit: employment.probationUnit,
          extendedProbationValue: employment.extendedProbationValue,
          extendedProbationUnit: employment.extendedProbationUnit,
          noticeBeforeConfirmationValue: employment.noticeBeforeConfirmationValue,
          noticeBeforeConfirmationUnit: employment.noticeBeforeConfirmationUnit,
          noticeAfterConfirmationValue: employment.noticeAfterConfirmationValue,
          noticeAfterConfirmationUnit: employment.noticeAfterConfirmationUnit,
        })
        .from(employment)
        .where(eq(employment.id, employmentId))
        .limit(1);
      if (!cur) return;
      // 2260a06b — the Employee Type end dates (and the provisional copy setEmploymentInfo kept aligned) are
      // restored on the same last-write-wins rule as the flat columns, under the restore authority that lets
      // the owner put back the empty date of a type this rollback is also undoing.
      const endRestore: Partial<Record<'contractStartDate' | 'contractEndDate' | 'internshipEndDate' | 'provisionalEndOn', string | null>> = {};
      for (const f of ['contractStartDate', 'contractEndDate', 'internshipEndDate', 'provisionalEndOn'] as const) {
        if (fields.includes(f) && (cur[f] ?? null) === (after[f] ?? null)) endRestore[f] = before[f] ?? null;
      }
      const restore: Partial<Record<MovementFlatField | MovementEmploymentPeriodField | 'confirmationDate' | 'joinDate' | 'tenderResignationDate' | 'resignationDate' | 'lastWorkingDate', string | null>> = {};
      for (const f of [...MOVEMENT_FLAT_FIELDS, ...MOVEMENT_EMPLOYMENT_PERIOD_FIELDS]) {
        if (!fields.includes(f)) continue;
        if (movementPeriodValue(cur[f]) !== movementPeriodValue(after[f])) continue; // a later movement owns this column now
        restore[f] = before[f] ?? null;
      }
      // 3ced1040 — the confirmation date a Confirmation movement wrote, undone on exactly the same
      // last-write-wins rule as the flat columns above: restore it only while the stored value is still
      // the one THIS movement put there. Clearing it back to null is the normal case (the employee was on
      // probation before), and setEmploymentInfo re-derives finalConfirmationDate from the result, so the
      // employee returns to Probation without this module ever touching a status.
      if (fields.includes('confirmationDate') && (cur.confirmationDate ?? null) === (after.confirmationDate ?? null)) {
        restore.confirmationDate = before.confirmationDate ?? null;
      }
      // b7b22514 — the current-company Join Date an Entity Transfer moved, undone on the identical
      // last-write-wins rule. Without this the company would roll back and the join date would not, leaving
      // the employee in the company they started in but dated from the transfer that no longer exists.
      // setEmploymentInfo accepts it back under this movement's own tag (the reversal carries the same
      // type), so the column still has exactly one writer.
      if (fields.includes('joinDate') && (cur.joinDate ?? null) === (after.joinDate ?? null)) {
        restore.joinDate = before.joinDate ?? null;
      }
      for(const field of ['tenderResignationDate','resignationDate','lastWorkingDate'] as const) {
        if(fields.includes(field)&&(cur[field]??null)===(after[field]??null))restore[field]=before[field]??null;
      }
      const dates:{hiredOn?:string;extendedConfirmationDate?:string|null}={};
      for(const field of ['hiredOn','extendedConfirmationDate'] as const){
        if(!fields.includes(field))continue;
        if(!Object.hasOwn(before,field)||!Object.hasOwn(after,field)||(cur[field]??null)!==(after[field]??null))throw new MovementNotCorrectableError('A later date correction conflicts with this movement. Review the later movement first.');
        if(field==='hiredOn'){
          if(typeof before.hiredOn!=='string'||!isCalendarDate(before.hiredOn))throw new MovementNotCorrectableError('The original Group Join Date cannot be verified.');
          dates.hiredOn=before.hiredOn;
        }else dates.extendedConfirmationDate=before.extendedConfirmationDate??null;
      }
      if(['joinDateChange','groupJoinDateCorrection'].includes(tag.type)&&fields.includes('joinDate')&&(cur.joinDate??null)!==(after.joinDate??null))throw new MovementNotCorrectableError('A later Join Date change conflicts with this movement. Review it first.');
      if (Object.keys(endRestore).length) {
        await withEndDateRestoreTx(tx, () => withExitDateAuthorityTx(tx,employmentId,()=>setEmploymentInfo(ctx, { employmentId, ...restore, ...dates, ...endRestore, movement: tag }, tx)));
      } else if (Object.keys(restore).length || Object.keys(dates).length) {
        await withExitDateAuthorityTx(tx,employmentId,()=>setEmploymentInfo(ctx, { employmentId, ...restore, ...dates, movement: tag }, tx));
      }
      // Board 4604dccc r2 — rolling back a Group Join Date Correction returns the dated records to the original date.
      if (dates.hiredOn !== undefined) await alignHistoryToGroupJoinDateTx(tx, ctx, employmentId, 'rollback', (message) => new MovementNotCorrectableError(message));
      return;
    }

    case 'reporting-line.ended': {
      if (!isReportingMovementLeg(e)) return;
      const endedOn: unknown = p.validFrom;
      if (typeof endedOn !== 'string' || typeof p.previousReportingLineId !== 'string') {
        throw new MovementNotCorrectableError('The prior Direct Superior assignment was not recorded.');
      }
      const preceding = liveIncarnationOf(p.previousReportingLineId, hireCorrections);
      const [prior] = await tx.select().from(reportingLine).where(and(eq(reportingLine.id, preceding),
        eq(reportingLine.subordinateEmploymentId, employmentId), isNull(reportingLine.supersededAt))).limit(1);
      if (!prior || prior.validTo !== endedOn) throw new MovementNotCorrectableError('The prior Direct Superior assignment changed.');
      const [next] = await tx.select({ date: reportingLine.validFrom }).from(reportingLine)
        .where(and(eq(reportingLine.subordinateEmploymentId, employmentId), eq(reportingLine.lineType, 'administrative'),
          isNull(reportingLine.supersededAt), sql`${reportingLine.validFrom} >= ${endedOn}::date`,
          sql`(${reportingLine.validTo} is null or ${reportingLine.validTo} > ${reportingLine.validFrom})`))
        .orderBy(reportingLine.validFrom).limit(1);
      const until = [p.previousValidTo, next?.date].filter((date): date is string => typeof date === 'string').sort()[0] ?? null;
      if (!until || until > endedOn) {
        await assertDirectSuperiorCandidateTx(tx, ctx, { employmentId, managerEmploymentId: prior.managerEmploymentId,
          from: endedOn, until });
      }
      await tx.update(reportingLine).set({ validTo: until }).where(eq(reportingLine.id, prior.id));
      await appendEvent(tx, {
        tenantId: ctx.tenantId, actor: actorOf(ctx), subjectEmploymentId: employmentId,
        aggregateType: 'reporting-line', aggregateId: prior.id, eventType: 'reporting-line.reverted',
        payload: { subordinateEmploymentId: employmentId, restoredReportingLineId: prior.id, reversalOf: e.id },
      });
      return;
    }

    case 'reporting-line.set': {
      const [row] = await tx
        .select()
        .from(reportingLine)
        .where(
          and(
            eq(reportingLine.id, liveIncarnationOf(e.aggregateId, hireCorrections)),
            eq(reportingLine.subordinateEmploymentId, employmentId),
          ),
        )
        .limit(1);
      if (!row || row.supersededAt) return;
      await tx.update(reportingLine).set({ supersededAt: new Date() }).where(eq(reportingLine.id, row.id));
      const [prev] = await tx
        .select({ id: reportingLine.id })
        .from(reportingLine)
        .where(
          and(
            eq(reportingLine.subordinateEmploymentId, employmentId),
            eq(reportingLine.lineType, row.lineType),
            isNull(reportingLine.supersededAt),
            eq(reportingLine.validTo, row.validFrom),
            typeof p.previousReportingLineId === 'string'
              ? eq(reportingLine.id, liveIncarnationOf(p.previousReportingLineId, hireCorrections))
              : p.previousReportingLineId === null ? sql`false` : undefined,
          ),
        )
        .orderBy(desc(reportingLine.validFrom))
        .limit(1);
      let restored = prev;
      // Board 0eb763ed — a Direct Superior change dated before this event but entered after it split the recorded
      // predecessor (writeDirectSuperiorTx bounds the new line at this event's date). The superior in force just
      // before this event is then the line that ends on its date, inside the recorded predecessor's former period.
      if (!restored && typeof p.previousReportingLineId === 'string') {
        const [recorded] = await tx.select({ validFrom: reportingLine.validFrom, validTo: reportingLine.validTo }).from(reportingLine)
          .where(and(eq(reportingLine.id, liveIncarnationOf(p.previousReportingLineId, hireCorrections)),
            eq(reportingLine.subordinateEmploymentId, employmentId), isNull(reportingLine.supersededAt))).limit(1);
        if (recorded) {
          const [byDate] = await tx.select({ id: reportingLine.id, validFrom: reportingLine.validFrom }).from(reportingLine)
            .where(and(eq(reportingLine.subordinateEmploymentId, employmentId), eq(reportingLine.lineType, row.lineType),
              isNull(reportingLine.supersededAt), eq(reportingLine.validTo, row.validFrom),
              sql`${reportingLine.validFrom} < ${reportingLine.validTo}`))
            .orderBy(desc(reportingLine.validFrom)).limit(1);
          if (!byDate || !recorded.validTo || recorded.validTo > byDate.validFrom) {
            throw new MovementNotCorrectableError(`The Direct Superior in force before ${movementDay(row.validFrom)} cannot be restored exactly: the earlier Direct Superior record from ${movementDay(recorded.validFrom)} now ends on ${recorded.validTo ? movementDay(recorded.validTo) : 'no date'}. Review the Direct Superior history on the Employment tab, or roll back the later-entered Direct Superior change first.`);
          }
          restored = byDate;
        }
      }
      if (restored) await tx.update(reportingLine).set({ validTo: row.validTo }).where(eq(reportingLine.id, restored.id));
      await appendEvent(tx, {
        tenantId: ctx.tenantId,
        aggregateType: 'reporting-line',
        aggregateId: row.id,
        eventType: 'reporting-line.reverted',
        actor: actorOf(ctx),
        subjectEmploymentId: employmentId,
        payload: {
          subordinateEmploymentId: employmentId,
          restoredReportingLineId: restored?.id ?? null,
          reversalOf: e.id,
        },
      });
      return;
    }

    case 'employment.blacklisted':
    case 'employment.blacklist.cleared':
      await reverseEmploymentBlacklistTx(tx,ctx,{employmentId,eventId:e.id,reason:correctionReason ?? ''});
      return;

    case 'employment.terminated': {
      // 646355e5 — undo the termination leg; its exit-dates leg (a higher sequence) was undone first.
      await reverseTerminationTx(tx, ctx, {
        employmentId,
        terminationDate: String(p.terminationDate),
        terminatedAt: e.occurredAt,
        movement: tag,
        reversalOf: e.id,
      });
      return;
    }

    case 'employment.movement.recorded':
      // Record-only (Secondment / Acting Position): it changed no state, so the reversal event alone is
      // the whole rollback.
      return;

    case MOVEMENT_HISTORY_EVENT: {
      // Board 154511c4 — restore the period before the date, refused once a later write replaced it.
      const active = await latestHistoryMovementRevisionTx(tx, employmentId, e.id) ?? e;
      await reverseHistoryMovementTx(tx, ctx, { id: active.id, payload: active.payload, subjectEmploymentId: employmentId });
      return;
    }

    case 'employment.movement.scheduled':
      // 941c9dac — the scheduling event never wrote anything itself. Cancelling a PENDING movement is
      // therefore the reversal event alone, and that is also what stops the sweep picking it up (the
      // sweep skips any scheduled movement carrying a reversal). Cancelling an APPLIED one still undoes
      // real state — through the legs the sweep wrote, which are separate members of this same group and
      // are reversed by the cases above from their own stored before-values.
      return;
  }
}

/** ac6645ec — read-only: why this movement cannot be rolled back right now (null when it can). Runs the
 *  very guards the rollback applies, so an import revert's preview and its commit cannot disagree. */
export async function movementReversalBlockerTx(tx: Tx, ctx: SessionContext, employmentId: string, movementId: string): Promise<string|null> {
  try { await reversalGuardTx(tx, ctx, employmentId, movementId); return null; }
  catch (error) { if (error instanceof Error && !('query' in error) && !('cause' in error) && error.name !== 'DrizzleQueryError') return error.message; throw error; }
}

/** ac6645ec — the ledger position before an import records one movement; with movementRowsAfterSequenceTx
 *  it captures exactly the history rows (movement ids) that movement created. */
export async function movementLedgerMarkerTx(tx: Tx, ctx: SessionContext, employmentId: string): Promise<number> {
  const [row] = await tx.select({ max: sql<string|null>`max(${domainEvent.sequence})` }).from(domainEvent).where(and(eq(domainEvent.tenantId, ctx.tenantId), eq(domainEvent.subjectEmploymentId, employmentId)));
  return Number(row?.max ?? 0);
}
export async function movementRowsAfterSequenceTx(tx: Tx, ctx: SessionContext, employmentId: string, afterSequence: number) {
  const { rows } = await projectRows(tx, ctx.tenantId, employmentId);
  return rows.filter((r) => r.sequence > afterSequence).map((r) => ({ id: r.id, kind: r.kind, effectiveDate: r.effectiveDate, scheduled: r.scheduled }));
}

/** ac6645ec — a whole-import revert rolls each movement back through the one rollback body, with its reason. */
/** Board 0fa3eb53 step 1 — the rows each replacing movement import rolled back (named by its marker event), and whether
 * the hire's latest correction was made by one of those imports. Only the rows a marker names are folded; a row rolled
 * back any other way displays exactly as before. */
function movementReplacementsOf(events: RawEvent[]) {
  const rows = new Map<string, { attemptId: string; at: string }>(), hireIds = new Set<string>();
  for (const event of events) {
    if (event.eventType !== MOVEMENT_HISTORY_REPLACED_EVENT) continue;
    const p = (event.payload ?? {}) as { attemptId?: unknown; reversedMovementIds?: unknown; hireCorrectionEventId?: unknown };
    if (typeof p.attemptId !== 'string') continue;
    for (const id of Array.isArray(p.reversedMovementIds) ? p.reversedMovementIds : []) if (typeof id === 'string') rows.set(id, { attemptId: p.attemptId, at: new Date(event.occurredAt).toISOString() });
    if (typeof p.hireCorrectionEventId === 'string') hireIds.add(p.hireCorrectionEventId);
  }
  const latestHire = [...events].reverse().find((event) => event.eventType === HIRE_CORRECTED_EVENT);
  return { rows, hireCorrectedByImport: !!latestHire && hireIds.has(latestHire.id) };
}

/** Board 0fa3eb53 step 1 — what removing an employee's existing Movement events would roll back, read from the same
 * projection and the same correctability rule Roll Back uses (no second rule):
 *  - `movements`: every live row (not Hired, not already rolled back, not superseded; a pending one is cancelled), newest
 *    first (effective date, then ledger order), so each Roll Back finds no later live movement to replay;
 *  - `corrections`: every Information Corrected record the 8160 withdrawal owner can withdraw (manual or Excel, dated,
 *    not already withdrawn, the latest of its edit chain), newest first;
 *  - `blocker`: the first row the import may not roll back. A Rehired event (only its own Roll Back undoes it), a
 *    Contract Personnel posting, or any other row Roll Back refuses: the employee is excluded and left unchanged.
 * Corrections other owners recorded (hire corrections of the original hire, Direct Superior periods, older processes)
 * are not withdrawn; when one protects a row, that row's Roll Back refuses with its own sentence.
 * Board 0eb763ed — standalone Direct Superior changes are not rolled back: they keep their own Effective Dates. */
export type MovementReplacementPlan = {
  movements: { id: string; kind: string; effectiveDate: string; sequence: number; pending: boolean }[];
  corrections: { id: string; effectiveOn: string; sequence: number }[];
  blocker: { reason: 'rehired' | 'contractPosting' | 'notReversible'; kind: string; effectiveDate: string } | null;
};
export async function movementReplacementPlanTx(tx: Tx, ctx: SessionContext, employmentId: string): Promise<MovementReplacementPlan> {
  return replacementPlanOf(await projectRows(tx, ctx.tenantId, employmentId));
}
/** Board af21d85f — one movement a replacing import rolls back, as it was recorded: `input` holds the values it set (never pay),
 * `given` the cells of a historical record. Pay stays where it is kept: the salary record it set, the event holding the pay a
 * saved intent named, the event holding a payment method, or the protected evidence of a historical row. */
export type MovementReplacedRecord = {
  id: string; kind: string; behaviour: string | null; effectiveDate: string; pending: boolean; actorId: string | null;
  input: Record<string, unknown>; given: { column: MovementWideColumn; value: string }[];
  salaryId: string | null; payInputEventId: string | null; paymentMethodEventId: string | null; payEvidenceEventId: string | null;
};
/** Board af21d85f — the removal plan and the records it removes, from ONE projection (oldest first). */
export async function movementReplacementRecordsTx(tx: Tx, ctx: SessionContext, employmentId: string): Promise<{ plan: MovementReplacementPlan; records: MovementReplacedRecord[] }> {
  const projection = await projectRows(tx, ctx.tenantId, employmentId), plan = replacementPlanOf(projection);
  const { events, rows, statusOf, resolvedTypes } = projection, records: MovementReplacedRecord[] = [];
  for (const planned of [...plan.movements].reverse()) {
    const row = rows.find((candidate) => candidate.id === planned.id)!, group = groupEventsOf(events, row);
    const recordedKind = recordedMovementKind(row, group), behaviour = resolvedTypes.get(recordedKind)?.behaviourKind ?? null, status = statusOf(row);
    const plain: CreateMovementInput = { employmentId, kind: recordedKind, effectiveDate: row.effectiveDate, endDate: row.endDate, remarks: row.remarks };
    const record: MovementReplacedRecord = { id: row.id, kind: recordedKind, behaviour, effectiveDate: row.effectiveDate, pending: planned.pending,
      actorId: (events.find((event) => event.id === row.id) ?? group[0])?.actorId ?? null, input: plain, given: [], salaryId: null, payInputEventId: null, paymentMethodEventId: null, payEvidenceEventId: null };
    if (row.historicalImport) {
      record.given = historicalGivenOf(events.find((event) => event.id === row.id)?.payload);
      record.payEvidenceEventId = row.id;
    } else if (row.history) {
      const revision = await latestHistoryMovementRevisionTx(tx, employmentId, row.id);
      const p = (revision?.payload ?? {}) as { after?: Record<string, unknown>; dates?: HistoryDateFacts; hasPayEvidence?: boolean };
      record.input = { ...Object.fromEntries(Object.entries(p.after ?? {}).filter(([field]) => !isMovementPayField(field))),
        ...Object.fromEntries(Object.entries(p.dates ?? {}).map(([field, fact]) => [field, fact?.after ?? null])), ...plain };
      if (p.hasPayEvidence && revision) record.payEvidenceEventId = revision.id;
    } else if (behaviour) {
      record.input = (await recordedInputOfTx(tx, { events, row, group, recordedKind, behaviour, status, plain }, true)) ?? plain;
      if (planned.pending) record.payInputEventId = row.id;
      for (const event of group) {
        const p = (event.payload ?? {}) as { retainedDecision?: unknown; salaryReferenceId?: unknown };
        if (event.eventType === 'compensation.set') record.salaryId = event.aggregateId;
        else if (event.eventType === 'employment.payment-method.changed') record.paymentMethodEventId = event.id;
        else if (event.eventType === 'employment.movement.recorded' && p.retainedDecision === true) {
          record.payInputEventId = event.id;
          if (typeof p.salaryReferenceId === 'string') record.salaryId = p.salaryReferenceId;
        }
      }
    }
    records.push(record);
  }
  return { plan, records };
}
function replacementPlanOf({ events, rows, statusOf, resolvedTypes }: Awaited<ReturnType<typeof projectRows>>): MovementReplacementPlan {
  const movements: MovementReplacementPlan['movements'] = [];
  let blocker: MovementReplacementPlan['blocker'] = null;
  for (const row of rows) {
    if (row.kind === 'hired' || row.reversed) continue;
    const status = statusOf(row);
    // Board 8753bcbc — a historical record of any type is one deletable row, whatever its type would mean otherwise.
    if (row.historicalImport) { movements.push({ id: row.id, kind: row.kind, effectiveDate: row.effectiveDate, sequence: row.sequence, pending: false }); continue; }
    if (status === 'superseded') continue;
    const group = groupEventsOf(events, row), behaviour = resolvedTypes.get(recordedMovementKind(row, group))?.behaviourKind ?? null;
    // Board 0eb763ed (owner decision in the approved plan) — a Direct Superior change made on its own (the Employment
    // tab, or an earlier import's Changed Direct Superior row) is kept with its own Effective Date: the Direct Superior
    // timeline is maintained independently. A file's Direct Superior value replaces the superior from that row's date;
    // a blank cell leaves it unchanged. An applied one is kept; a pending one has written nothing and stays pending.
    if (status === 'applied' && isStandaloneDirectSuperiorChange(behaviour, group.filter(eventChangesMovementState))) continue;
    if (status === 'pending' && behaviour === 'reportingLineChange') continue;
    const reason = behaviour === 'rehire' || row.kind === 'rehire' ? 'rehired'
      : (behaviour && isContractPostingMovementKind(behaviour)) || group.some((event) => !!(event.payload as { movement?: MovementTag } | null)?.movement?.contractPostingId) ? 'contractPosting'
      : !correctabilityOf(row, group, true, behaviour).canReverse ? 'notReversible' : null;
    if (reason) { blocker ??= { reason, kind: row.kind, effectiveDate: row.effectiveDate }; continue; }
    movements.push({ id: row.id, kind: row.kind, effectiveDate: row.effectiveDate, sequence: row.sequence, pending: status === 'pending' });
  }
  movements.sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate) || b.sequence - a.sequence);
  const live = events.filter((event) => event.eventType === 'employment.information.corrected');
  const withdrawn = withdrawnCorrections(events), edited = editedCorrectionSequences(live, withdrawn);
  const corrections = live.filter((event) => correctionWithdrawalBlock(event, withdrawn, edited) === null)
    .map((event) => ({ id: event.id, effectiveOn: String((event.payload as { effectiveOn?: unknown } | null)?.effectiveOn ?? ''), sequence: event.sequence }))
    .sort((a, b) => b.effectiveOn.localeCompare(a.effectiveOn) || b.sequence - a.sequence);
  return { movements, corrections, blocker };
}

export async function reverseMovementForImportTx(tx: Tx, ctx: SessionContext, employmentId: string, movementId: string, reason: string, opts?: { acknowledgeClosedPayroll?: boolean }) {
  assertMovementAdmin(ctx, 'roll back a movement');
  if (!reason.trim()) throw new MovementReasonRequiredError('A reason is required. Record why this movement is being rolled back.');
  await assertMovementDeleteTx(tx,ctx,employmentId);
  await lockLeaveDependencyConfigurationTx(tx, ctx.tenantId);
  // Manual Delete and whole-import reverts share the same fresh Delete permission and preservation owner.
  const run = () => deleteMovementInEffectiveOrderTx(tx,ctx,employmentId,movementId,reason.trim());
  await lockPayrollInputsTx(tx, { employmentIds: [employmentId] });
  await withProfileFollowTx(tx, ctx, employmentId, () => withClosedPayrollCorrectionAuthorityTx(tx, employmentId, run));
}

/** Delete the selected decision, then restore every later intentional decision in effective order.
 * Internal inverses require no Delete grant; the two public delete doors check it before entering here.
 * Every source event remains in the ledger and each replay links back to the selected event. */
async function deleteMovementInEffectiveOrderTx(tx:Tx,ctx:SessionContext,employmentId:string,movementId:string,reason:string){
 return (await keepLeaveBenefitDateAcrossTx(tx,ctx,employmentId,()=>
  withMovementRecalcPlanTx(tx,ctx,employmentId,movementId,null,()=>deleteMovementInEffectiveOrderBodyTx(tx,ctx,employmentId,movementId,reason)))).result;
}
async function deleteMovementInEffectiveOrderBodyTx(tx:Tx,ctx:SessionContext,employmentId:string,movementId:string,reason:string){
 const {events,rows,statusOf,resolvedTypes}=await projectRows(tx,ctx.tenantId,employmentId);
 const row=rows.find(item=>item.id===movementId);
 if(!row)throw new MovementNotCorrectableError('Movement not found.');
 await reversalGuardTx(tx,ctx,employmentId,movementId);
 const group=groupEventsOf(events,row);
 const spanEnd=Math.max(...group.map(event=>event.sequence));
 // Board ba3d0460 — a record-only event wrote nothing, so deleting it steps back over no later movement.
 const later=row.recordOnly||(row.scheduled&&statusOf(row)==='pending')?[]:
  await laterReplayPlanTx(tx,events,rows,statusOf,resolvedTypes,row,spanEnd,row.effectiveDate);
 for(const step of [...later].sort((a,b)=>b.sequence-a.sequence)){
  await reverseMovementTx(tx,ctx,employmentId,step.movementId,reason,true,{replayOf:movementId});
 }
 await reverseMovementTx(tx,ctx,employmentId,movementId,reason,false);
 await replayLaterMovementsTx(tx,ctx,employmentId,later);
 if(later.length)await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'employment',aggregateId:employmentId,
  eventType:'employment.movement.deletion-replayed',actor:actorOf(ctx),subjectEmploymentId:employmentId,
  payload:{movementId,reason,replayedMovementIds:later.map(step=>step.movementId)}});
}

/** The values one live movement recorded, as the input a form would post again; null when they cannot be rebuilt.
 * `withoutPay` (board af21d85f) leaves the pay values out. */
async function recordedInputOfTx(tx: Tx, p: { events: RawEvent[]; row: ProjectedRow; group: RawEvent[]; recordedKind: string; behaviour: string; status: MovementStatus; plain: CreateMovementInput }, withoutPay = false): Promise<CreateMovementInput | null> {
  const { events, row, group: g, recordedKind, behaviour, status, plain } = p, employmentId = plain.employmentId;
  let input: CreateMovementInput | null = null;
  // A pending movement wrote nothing: its values are the saved intent, read exactly as the Edit retains them.
  if (row.scheduled && status === 'pending') {
    const saved = (events.find((e) => e.id === row.id)?.payload as { input?: unknown } | undefined)?.input;
    const retained: Record<string, unknown> = {};
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) for (const key of MOVEMENT_PENDING_INPUT_FIELDS) {
      if (withoutPay && isMovementPayField(key)) continue;
      const value: unknown = Reflect.get(saved, key);
      if (value === null || typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))) retained[key] = value;
    }
    input = { ...retained, ...plain, ...(row.recordOnly ? { recordOnly: true } : {}) } as CreateMovementInput;
  } else if (['secondment','actingPosition','probationExtension','joinDateChange','groupJoinDateCorrection'].includes(behaviour)) input = plain;
  else if(behaviour==='blacklist'){
    const leg=g.find(event=>['employment.blacklisted','employment.blacklist.cleared'].includes(event.eventType));
    if(leg)input={...plain,blacklisted:leg.eventType==='employment.blacklisted'};
  }
  else if (isComparisonKind(behaviour) || behaviour === 'resignation') {
    const { typeCode: _code, ...replayed } = await replayInputOfTx(tx, row, g, behaviour, withoutPay);
    // Board ba3d0460 — a record-only event re-records (an import revert) as a record only again.
    input = { ...replayed, employmentId, kind: recordedKind, ...(row.recordOnly ? { recordOnly: true } : {}) };
    const moved = g.find((e) => e.eventType === 'employment.company.transferred');
    const to = (moved?.payload as { after?: { companyId?: string } } | undefined)?.after?.companyId;
    if (to) input.companyId = to;
  } else if (behaviour === 'termination') {
    const leg = g.find((e) => e.eventType === 'employment.terminated')?.payload as { terminationReasonCode?: string | null; terminationNoticeDays?: number | null } | undefined;
    const info = g.find((e) => e.eventType === 'employment.info.updated')?.payload as { after?: { tenderResignationDate?: string | null } } | undefined;
    if (leg) input = { ...plain, terminationReasonCode: leg.terminationReasonCode ?? null, terminationNoticeDays: leg.terminationNoticeDays ?? null, resignationDate: info?.after?.tenderResignationDate ?? null };
  }
  return input;
}

/**
 * 646355e5 slice C — read-only: the movement as recorded, for an import Update to overlay only the cells HR
 * filled in. Values come from the movement's own legs (replayInputOfTx), never from today's master data, so a
 * blank cell keeps the event's value rather than clearing it. `input` is null when this module cannot rebuild
 * the movement's values (the caller refuses the row); `kind` is the catalogue code, as a form would post it.
 */
export async function movementCorrectionBaseTx(tx: Tx, ctx: SessionContext, employmentId: string, movementId: string) {
  const { events, rows, statusOf, resolvedTypes } = await projectRows(tx, ctx.tenantId, employmentId);
  const row = rows.find((r) => r.id === movementId);
  if (!row) return null;
  const g = groupEventsOf(events, row);
  const recordedKind = recordedMovementKind(row, g);
  const behaviour = resolvedTypes.get(recordedKind)?.behaviourKind ?? null;
  const status = statusOf(row);
  const plain: CreateMovementInput = { employmentId, kind: recordedKind, effectiveDate: row.effectiveDate, endDate: row.endDate, remarks: row.remarks };
  let input: CreateMovementInput | null = null;
  // Board 8753bcbc — a historical record is deleted and imported again, never corrected: no values to start from.
  if (row.historicalImport) return { id: row.id, kind: recordedKind, displayKind: row.kind, behaviour, effectiveDate: row.effectiveDate, status,
    reversed: !!row.reversed, scheduled: false, input, recorded: plain, history: null, historicalImport: true as const };
  if (row.history) {
    const revision=await latestHistoryMovementRevisionTx(tx,employmentId,row.id);
    const p=(revision?.payload??{}) as {before?:Record<string,string|null>;after?:Record<string,string|null>;dates?:HistoryDateFacts;hasPayEvidence?:boolean};
    return {id:row.id,kind:recordedKind,displayKind:row.kind,behaviour,effectiveDate:row.effectiveDate,status,
      reversed:!!row.reversed,scheduled:row.scheduled,input,recorded:plain,
      history:{ before:p.before??{},after:p.after??{},dates:p.dates,hasPayEvidence:p.hasPayEvidence,revisionId:revision?.id??row.id }};
  }
  if (behaviour && row.kind !== 'hired' && !row.reversed && status !== 'superseded') input = await recordedInputOfTx(tx, { events, row, group: g, recordedKind, behaviour, status, plain });
  // `recorded` is the bare movement (type, dates, remarks) for kinds whose effect IS their date (Join Date
  // Change, Probation Extension …); an import revert re-records a deleted movement from `input ?? recorded`.
  return { id: row.id, kind: recordedKind, displayKind:row.kind, behaviour, effectiveDate: row.effectiveDate, status, reversed: !!row.reversed, scheduled: row.scheduled, input, recorded: plain, history: null };
}

/** Board 8f959c7a r2 — a Direct Superior correction a rollback of this movement can safely act through.
 *
 * Every line the correction replaced is followed by liveIncarnationOf, so the rollback of THIS movement acts on
 * the corrected line rather than the original. What it cannot protect is a LATER movement's line: deleting an
 * older change replays the later ones from their recorded values, which would put a corrected superior back.
 * So a correction is safe when each line it replaced descends from this movement's own legs, or from a line no
 * movement created (hire, import, an earlier amendment). Walked back through the recorded replacements. */
function correctsOwnSuperiorPeriod(correction: RawEvent, group: RawEvent[], events: RawEvent[]): boolean {
  const replaced = replacedReportingLineIds(correction.payload);
  if (!replaced.length) return false;
  const own = new Set(group.filter((event) => event.eventType === 'reporting-line.set').map((event) => event.aggregateId));
  const movementLines = new Set(events.filter((event) => event.eventType === 'reporting-line.set' && !!tagOf(event)).map((event) => event.aggregateId));
  const origin = originMapOf(events.filter((x) => isAssignmentReplacementEvent(x.eventType, HIRE_CORRECTED_EVENT)).map((x) => x.payload));
  return replaced.every((id) => {
    let cur = id;
    const seen = new Set<string>();
    while (origin.has(cur) && !seen.has(cur)) { seen.add(cur); cur = origin.get(cur)!; }
    return own.has(cur) || !movementLines.has(cur);
  });
}

/** Board 8f959c7a r2 — which applied "Changed Direct Superior" row created each live administrative line.
 *
 * A row owns the line its reporting-line.set leg inserted, followed through every later replacement (an
 * amendment, a period correction or a hire correction re-inserts a line under a new id; liveIncarnationOf is
 * the same ledger walk Roll Back uses, so the answer here is exactly the line a Delete would act on). Lines
 * no movement owns (hire, import, amendment-only) are absent. One projection read; command-time only. */
export async function directSuperiorLineOwnersTx(tx: Tx, ctx: SessionContext, employmentId: string) {
  const { events, rows, statusOf, resolvedTypes } = await projectRows(tx, ctx.tenantId, employmentId);
  const corrections = events.filter((x) => isAssignmentReplacementEvent(x.eventType, HIRE_CORRECTED_EVENT)).map((x) => x.payload);
  const owners = new Map<string, { movementId: string; effectiveDate: string }>();
  for (const row of rows) {
    if (row.reversed || statusOf(row) !== 'applied') continue;
    const group = groupEventsOf(events, row);
    if (resolvedTypes.get(recordedMovementKind(row, group))?.behaviourKind !== 'reportingLineChange') continue;
    const leg = [...group].reverse().find((event) => event.eventType === 'reporting-line.set'
      && (event.payload as ReportingPayload | null)?.lineType === 'administrative');
    if (leg) owners.set(liveIncarnationOf(leg.aggregateId, corrections), { movementId: row.id, effectiveDate: row.effectiveDate });
  }
  return owners;
}

/** The rollback guards, shared by the rollback and by read-only eligibility checks. */
async function reversalGuardTx(tx: Tx, ctx: SessionContext, employmentId: string, movementId: string) {
  const { events, rows, statusOf, resolvedTypes } = await projectRows(tx, ctx.tenantId, employmentId);
  const row = rows.find((r) => r.id === movementId);
  if (!row) throw new Error('Movement not found.');
  if (row.reversed) throw new Error('This movement has already been rolled back.');
  // 941c9dac — a superseded movement never took effect and never will; there is nothing to undo. The
  // service refuses it as well as the UI hiding it, so the affordance and the rule cannot drift apart
  // (the same posture as the payroll-lock guard below).
  const group = groupEventsOf(events,row);
  const cancellableConflict=row.scheduled&&movementDateConflicts(rows,events).has(row.id)&&!group.some(event=>eventChangesMovementState(event));
  if (statusOf(row) === 'superseded'&&!cancellableConflict) {
    throw new MovementNotCorrectableError(
      'This movement was overtaken by a later one and never took effect, so there is nothing to roll back.',
    );
  }
  const behaviour = resolvedTypes.get(recordedMovementKind(row, group))?.behaviourKind??null;
  const c = correctabilityOf(row, group, false, behaviour);
  if (!c.canReverse) {
    throw new MovementNotCorrectableError(
      'This movement type cannot be rolled back from Employment History — use the screen that records it.',
    );
  }
  // Information-only corrections are independent audited decisions. An earlier rollback must not undo them.
  const protectedFields=new Set<string>();
  for(const event of group){
    if(event.eventType==='employment.grade.changed')protectedFields.add('gradeId');
    if(event.eventType==='employment.company.transferred'){protectedFields.add('companyId');protectedFields.add('joinDate');}
    if(event.eventType==='assignment.transferred'){protectedFields.add('employmentType');protectedFields.add('companyId');}
    if(event.eventType==='employment.info.updated')for(const field of ((event.payload??{}) as {fields?:string[]}).fields??[])protectedFields.add(field);
    // ccd3a65c — the organisation dimensions and the Direct Superior an information-only correction can now set.
    if(event.eventType==='employment.assignment.changed'){const p=(event.payload??{}) as {before?:Record<string,unknown>;after?:Record<string,unknown>};for(const field of ['departmentId','positionId','businessUnitId'])if(p.before?.[field]!==p.after?.[field])protectedFields.add(field);}
    if(isReportingMovementLeg(event))protectedFields.add('managerEmploymentId');
  }
  const conflictingCorrection=events.find(event=>{
    if(event.eventType!=='employment.information.corrected'||event.sequence<=row.sequence)return false;
    const payload=(event.payload??{}) as {fields?:string[];source?:string;effectiveOn?:string};
    if(payload.source==='original-hire'&&payload.effectiveOn&&payload.effectiveOn<=row.effectiveDate)return false;
    // Board 8f959c7a r2 — a Direct Superior amendment or period correction records the lines it replaced, and the
    // rollback acts on their live incarnation (liveIncarnationOf). Blocking left a superior change that was later
    // amended impossible to fix. A correction of a LATER change's period still blocks (see the helper).
    if(payload.source==='direct-superior'&&correctsOwnSuperiorPeriod(event,group,events))return false;
    return (payload.fields??[]).some(field=>protectedFields.has(field));
  });
  if(conflictingCorrection){
    const payload=(conflictingCorrection.payload??{}) as {fields?:string[];effectiveOn?:string};
    const fields=(payload.fields??[]).filter(field=>protectedFields.has(field));
    throw new MovementNotCorrectableError(`A later information-only correction ${conflictingCorrection.id} (${payload.effectiveOn??todayInKualaLumpur(conflictingCorrection.occurredAt)}) protects ${fields.join(', ')}. Review that correction before changing this movement.`);
  }
  // 7da649d3 — a termination's last working day can sit in an earlier month than its termination date.
  const exitDates=row.kind==='resignation'||behaviour==='termination'?resignationFinancialDates(group):[];
  let closedPayrollPeriods: string[] = [];
  if (c.stateChanging&&(row.kind!=='resignation'||exitDates.length>0)) {
    const closed = await closedPeriodsTx(tx, employmentId);
    const from=[row.effectiveDate,...exitDates].sort()[0];
    // 646355e5 — a closed run no longer blocks the correction; it requires the caller's explicit
    // acknowledgement, which only the service entry points grant (closed-payroll-correction-authority).
    closedPayrollPeriods = closed.filter((period) => overlapsClosedPeriod([period], from, null)).sort();

  }
  return { events, row, group, closedPayrollPeriods };
}

/**
 * 646355e5 — before an acknowledged correction behind closed payroll changes anything, retain the issued
 * payslip document metadata through the ADR-0163 owner. Board 4604dccc r3 (migration 5690): the owner fixes each
 * payslip's details from the recorded history as at its payroll, so payroll history no longer refuses the correction.
 * Payroll transactions and canonical payslip amounts are never touched here.
 */
async function preserveClosedPayrollDocumentsTx(tx: Tx, employmentId: string): Promise<number> {
  return preserveMovementPayrollTx(tx, employmentId, message => new MovementNotCorrectableError(message));
}

/** The shared rollback body. `corrected` distinguishes the first half of an Edit from a plain Rollback —
 *  both leave the same visible trace, and the history says which one happened. */
async function reverseMovementTx(
  tx: Tx,
  ctx: SessionContext,
  employmentId: string,
  movementId: string,
  reason: string | null,
  corrected: boolean,
  /** 646355e5 — set when this rollback only steps back so an earlier movement can be corrected; the
   *  movement is replayed right after, and the history links the two. */
  opts?: { replayOf?: string; additionalClosedPayrollPeriods?: string[] },
): Promise<void> {
  const { events, row, group, closedPayrollPeriods:sourceClosedPeriods } = await reversalGuardTx(tx, ctx, employmentId, movementId);
  const closedPayrollPeriods = [...new Set([...sourceClosedPeriods,...(opts?.additionalClosedPayrollPeriods ?? [])])].sort();
  if(closedPayrollPeriods.length && !hasClosedPayrollCorrectionAuthorityTx(tx,employmentId)) throw new MovementClosedPayrollAcknowledgementError(closedPayrollPeriods);
  const snapshotCount = group.some(event => eventChangesMovementState(event))
    ? await preserveClosedPayrollDocumentsTx(tx, employmentId) : null;
  // Undo the newest leg first: within one movement a later leg can sit on top of an earlier one.
  const tag: MovementTag = { type: row.kind, groupId: randomUUID(), secondary: true };
  const hireCorrections = events.filter((x) => isAssignmentReplacementEvent(x.eventType, HIRE_CORRECTED_EVENT)).map((x) => x.payload);
  // Passive Org lineage is deliberately outside MOVEMENT_EVENT_TYPES: it neither creates a
  // movement nor changes business-event projection/date semantics. Load its actual persisted
  // evidence separately only when the existing inverse owns an Assignment leg.
  const projectionEvents:RawEvent[]=group.some(event=>event.eventType==='assignment.transferred'||event.eventType==='employment.assignment.changed')
    ?await tx.select({id:domainEvent.id,eventType:domainEvent.eventType,aggregateId:domainEvent.aggregateId,payload:domainEvent.payload,occurredAt:domainEvent.occurredAt,sequence:domainEvent.sequence,actorId:domainEvent.actorId})
      .from(domainEvent).where(and(eq(domainEvent.tenantId,ctx.tenantId),eq(domainEvent.subjectEmploymentId,employmentId),eq(domainEvent.eventType,'employment.organisation.projected'))).orderBy(asc(domainEvent.sequence))
    :[];
  const correctedHireBefore=originalHireDecisionPreimage(events,row.effectiveDate);
  for (const e of [...group].sort((a, b) => b.sequence - a.sequence)) {
    await reverseLegTx(tx, ctx, employmentId, e, tag, hireCorrections, reason, correctedHireBefore,projectionEvents);
  }
  // Board 8753bcbc — deleting a historical record is its reversal event and nothing else.
  if (row.kind !== 'historicalHire' && !row.historicalImport) {
    const organisation=await employmentOrganisationTagsTx(tx,ctx,{employmentId,asOf:row.effectiveDate});
    await recordEmploymentOrganisationTagsTx(tx,ctx,{employmentId,companyId:organisation.companyId,asOf:row.effectiveDate,trigger:'movement'});
  }
  await appendEvent(tx, {
    tenantId: ctx.tenantId,
    aggregateType: 'employment',
    aggregateId: employmentId,
    eventType: 'employment.movement.reversed',
    actor: actorOf(ctx),
    subjectEmploymentId: employmentId,
    payload: {
      movementId, reversalGroupId:tag.groupId, kind: row.kind, effectiveDate: row.effectiveDate, reason, corrected,
      ...(opts?.replayOf ? { replayOf: opts.replayOf } : {}),
      // 646355e5 — the audit trail of an acknowledged correction behind closed payroll, and the business
      // day the leave owner treats as the correction boundary (assertInformationLeavePeriodTx).
      ...(closedPayrollPeriods.length
        ? { closedPayrollPeriods, closedPayrollProtected: true, closedPayrollCorrectedOn: todayInKualaLumpur(), snapshotCount }
        : {}),
    },
  });
}

/**
 * Rollback. The movement stops applying and everything it changed goes back to what it was immediately
 * before — but the row STAYS in Employment History, marked reversed, with who did it, when and why. That
 * is the approved shape (9064cffb option a): an employment history that can be silently emptied is no
 * longer evidence, and payroll and statutory reporting both lean on it.
 *
 * 10fcf6df — the screen called this Delete until r88. It never deleted anything: the reporter reasonably
 * expected a deletion to leave the employee's details alone, saw them change, and read that as the record
 * being removed without being undone. The affordance is now labelled Roll Back, which is what it does.
 *
 * bd89ccd8 — and the REASON is now compulsory here rather than optional in the dialog (see
 * MovementReasonRequiredError). This is also the path that CANCELS a pending movement: the scheduling
 * event wrote nothing, so its reversal is the reversal event alone and the sweep then skips it. One
 * reversal path, two labels on the screen — a second writer would grow its own copy of the closed-payroll
 * and superseded guards, which is the bug this shape exists to avoid.
 */
export async function reverseMovementEvent(
  ctx: SessionContext,
  p: { employmentId: string; movementId: string; reason?: string | null; acknowledgeClosedPayroll?: boolean },
) {
  assertMovementAdmin(ctx, 'roll back a movement');
  const reason = p.reason?.trim() || null;
  if (!reason) {
    throw new MovementReasonRequiredError('A reason is required. Record why this movement is being rolled back.');
  }
  return withTenant(ctx, async (tx) => {
    await assertMovementDeleteTx(tx,ctx,p.employmentId);
    await lockLeaveDependencyConfigurationTx(tx, ctx.tenantId);
    const run = () => deleteMovementInEffectiveOrderTx(tx,ctx,p.employmentId,p.movementId,reason);
    await lockPayrollInputsTx(tx, { employmentIds: [p.employmentId] });
    // OneHR follows the facts as they stand after the reversal, never the old values.
    await withProfileFollowTx(tx, ctx, p.employmentId, () => withClosedPayrollCorrectionAuthorityTx(tx, p.employmentId, run));
    // Board 8753bcbc — a deleted historical record changed nothing, so the caller has no entitlement to recompute.
    // Its id is its own event's; another movement may be named by a group instead, and is not one.
    const [deleted] = /^[0-9a-f-]{36}$/i.test(p.movementId) ? await tx.select({ historical: sql<boolean>`(${domainEvent.payload}->'historicalImport') is not null` }).from(domainEvent)
      .where(and(eq(domainEvent.tenantId, ctx.tenantId), eq(domainEvent.id, p.movementId))).limit(1) : [];
    return { employmentId: p.employmentId, historicalRecord: deleted?.historical === true };
  });
}

export type EditMovementInput = CreateMovementInput & {
  movementId: string;
  /** Free-text "reason for the change" (audit-trail requirement 4). bd89ccd8 — MANDATORY since a
   *  correction is a rollback wearing another name; still typed optional so the field can be absent from
   *  the call and refused by the service rather than by the type. */
  reason?: string | null;
  /** Legacy transport compatibility. Closed payroll is protected by the service independently of this flag. */
  acknowledgeClosedPayroll?: boolean;
};

/**
 * Edit. A correction is a REPLAY, not an in-place patch of the ledger: the movement is rolled back exactly
 * as Delete does it, then re-applied through the SAME writer the New Event comparison form uses — so the
 * corrected movement inherits every guard (label/company coherence, business-unit carry-forward, pay-mode
 * period boundary) instead of a second writer growing its own copy of those bugs.
 *
 * Two rules the shape forces:
 *  • Replaying an UNCHANGED movement is a no-op — nothing is written, not the rollback and not the
 *    re-apply, when the submitted values, dates and remarks all match what is already recorded.
 *  • Only the most recent state-changing movement can be corrected in place, because the re-apply runs
 *    through writers that act on the OPEN dated row. Correcting an older one means rolling back the later
 *    movements first; the message says so rather than silently appending the replay at the end of the chain.
 */
export async function editMovementEvent(ctx: SessionContext, rawEdit: EditMovementInput) {
  assertMovementAdmin(ctx, 'correct a movement');
  return withTenant(ctx, (tx) => editMovementEventTx(tx, ctx, rawEdit));
}

/** 646355e5 slice C — the same correction in a caller-owned transaction (a Movement import Update row). */
export async function editMovementEventTx(outerTx: Tx, ctx: SessionContext, rawEdit: EditMovementInput) {
  assertMovementAdmin(ctx, 'correct a movement');
  // 476f23ed — same catalogue resolution as createMovementEvent, and for the same reason: a correction
  // replays through the same writers, so it has to arrive carrying the same behaviour kind + code pair.
  // An INACTIVE type is allowed here — a movement already recorded under a type since switched off must
  // still be correctable, or switching a type off would strand its history.
  rawEdit = { ...rawEdit };
  const edit = async (tx: Tx) => {
    await assertWorkforceEmploymentTx(tx,ctx,rawEdit.employmentId,'maintain');
    await lockLeaveDependencyConfigurationTx(tx, ctx.tenantId);
    await lockPayrollInputsTx(tx, { employmentIds: [rawEdit.employmentId], companyIds: rawEdit.companyId ? [rawEdit.companyId] : [] });
    await lockEmploymentStatutoryOwnerTx(tx, rawEdit.employmentId);
    const resolved = await resolveInputTypeTx(tx, ctx, rawEdit, 'correct', { allowInactive: true });
    const p = resolved.kind === 'blacklist' ? {...resolved,effectiveDate:todayInKualaLumpur()} : resolved;
    if (!isCalendarDate(p.effectiveDate ?? '')) {
      throw new Error('A valid effective date (YYYY-MM-DD) is required.');
    }
    const reason = p.reason?.trim() || null;
    // bd89ccd8 — same rule as a plain rollback, because a correction performs one. Checked before anything
    // is written, alongside the effective-date format, so a half-applied rollback can never commit behind a
    // missing-reason message.
    if (!reason) {
      throw new MovementReasonRequiredError('A reason is required. Record why this movement is being corrected.');
    }
    const remarks = p.remarks?.trim() || null;
    const endDate = p.endDate?.trim() || null;

    let replay: ReplayStep[] = [];
    let previousBehaviourKind: string | null = null;
    let targetClosedPeriods: string[] = [];
    const correct = async () => {
      const { events, rows, statusOf, today, resolvedTypes } = await projectRows(tx, ctx.tenantId, p.employmentId);
      const row = rows.find((r) => r.id === p.movementId);
      if (!row) throw new Error('Movement not found.');
      if (row.reversed) throw new Error('This movement has already been rolled back.');
      if (row.historicalImport) throw new MovementNotCorrectableError('A historical record cannot be edited. Delete it and import the row again.');
      if (!resolvedTypes.get(recordedMovementKind(row,groupEventsOf(events,row)))) throw new MovementNotCorrectableError('This movement type cannot be edited from Employment History — use the screen that records it.');
      const status = statusOf(row);
      // 1d58019a Step 2 — what the RECORDED movement does, from the catalogue. `row.kind` is its code, which
      // for one of the organisation's own Termination types is not the string 'termination'.
      const rowBehaviour = resolvedTypes.get(recordedMovementKind(row, groupEventsOf(events, row)))?.behaviourKind ?? null;
      previousBehaviourKind = rowBehaviour;
      if ((rowBehaviour === 'historicalHire') !== (p.kind === 'historicalHire')) {
        throw new MovementNotCorrectableError('A historical hire must remain a historical hire.');
      }
      const sourceKind=recordedMovementKind(row,groupEventsOf(events,row));
      if((p.typeCode??p.kind)!==sourceKind){
        const destination=await resolveMovementEventTypeTx(tx,ctx.tenantId,p.typeCode??p.kind);
        if(!destination?.active)throw new MovementNotCorrectableError('A switched-off movement type cannot replace this movement. Select an active type.');
      }
      if (p.documents?.length && !isComparisonKind(p.kind)) {
        throw new MovementDocumentError('This movement type does not take supporting documents.');
      }
      // A new type/date can reach closed months the ORIGINAL movement never touched. Preserve
      // the issued baseline before the first inverse, even when the original was record-only.
      if (isComparisonKind(p.kind) || ['resignation','termination','joinDateChange','groupJoinDateCorrection'].includes(p.kind)) {
        const proposedFrom = [p.effectiveDate!, ...(['resignation','termination'].includes(p.kind) ? [p.endDate,p.resignationEffectiveDate].filter((date):date is string => !!date) : [])].sort()[0];
        targetClosedPeriods = (await closedPeriodsTx(tx,p.employmentId)).filter(period => overlapsClosedPeriod([period],proposedFrom,null)).sort();
        if (targetClosedPeriods.length) {
          if (!hasClosedPayrollCorrectionAuthorityTx(tx,p.employmentId)) throw new MovementClosedPayrollAcknowledgementError(targetClosedPeriods);
          await preserveClosedPayrollDocumentsTx(tx,p.employmentId);
        }
      }
      // Revision 2: changing a behaviour is an inverse followed by a NEW validated movement,
      // never a relabel of the old ledger row. The private dispatcher owns destination permissions,
      // required fields, company/date rules, scheduling and document controls. Any failure rolls the
      // inverse back as part of this transaction (including when called by an import).
      const interchangeable = rowBehaviour !== null && isComparisonKind(rowBehaviour) && isComparisonKind(p.kind)
        && !crossesConfirmation(rowBehaviour, p.kind) && !crossesEntityTransfer(rowBehaviour, p.kind);
      // Board ba3d0460 — a record-only event is corrected like a replaced one: its (empty) inverse, then the corrected
      // event through the New Event dispatcher, which records it again as a record only when it still changes
      // nothing and HR ticked that, or applies it as an ordinary movement when values now differ.
      const recordOnlyRow = !!row.recordOnly && isComparisonKind(p.kind);
      const recordOnlyAgain = recordOnlyRow && recordOnlyRequested(tx, p, p.kind)
        && movementDeltas(p, await currentStateTx(tx, p.employmentId, p.effectiveDate)).nothingChanged;
      if (recordOnlyRow && recordOnlyAgain && (p.typeCode ?? p.kind) === recordedMovementKind(row, groupEventsOf(events, row))
        && p.effectiveDate === row.effectiveDate && (rawEdit.endDate === undefined || endDate === row.endDate)
        && (rawEdit.remarks === undefined || remarks === row.remarks)) throw new MovementNoChangeError();
      if (recordOnlyRow || (rowBehaviour !== p.kind && !interchangeable) || ['probationExtension','joinDateChange','groupJoinDateCorrection','blacklist'].includes(rowBehaviour ?? '')) {
        if(!recordOnlyRow && rowBehaviour===p.kind && p.effectiveDate===row.effectiveDate && (rawEdit.endDate===undefined||endDate===row.endDate) && (rawEdit.remarks===undefined||remarks===row.remarks) && p.kind!=='blacklist')throw new MovementNoChangeError();
        const sourceGroup = groupEventsOf(events, row);
        const eligibility = correctabilityOf(row, sourceGroup, true, rowBehaviour);
        if (status === 'superseded' || !eligibility.canReverse) {
          throw new MovementNotCorrectableError('This movement cannot be replaced safely from Movement. Review its recorded history before changing the movement type.');
        }
        // A record-only replacement changes nothing either, so no later movement needs stepping back over.
        if (status === 'applied' && !recordOnlyAgain && (eligibility.stateChanging || !['secondment', 'actingPosition'].includes(p.kind))) {
          const spanEnd = Math.max(...sourceGroup.map(event => event.sequence));
          replay = await laterReplayPlanTx(tx, events, rows, statusOf, resolvedTypes, row, spanEnd, p.effectiveDate!);
          for (const later of [...replay].reverse()) {
            await reverseMovementTx(tx, ctx, p.employmentId, later.movementId, reason, true, {replayOf:p.movementId});
          }
        }
        await reverseMovementTx(tx, ctx, p.employmentId, p.movementId, reason, true, {additionalClosedPayrollPeriods:targetClosedPeriods});
        // Judge the replacement against the state AFTER its inverse, not the mistaken exit.
        const [dates] = await tx.select({hiredOn:employment.hiredOn,terminatedOn:employment.terminatedOn,lastWorkingDate:employment.lastWorkingDate,resignationDate:employment.resignationDate}).from(employment).where(eq(employment.id,p.employmentId));
        if (!dates) throw new Error('Employment not found.');
        if (!['groupJoinDateCorrection','blacklist'].includes(p.kind) && p.effectiveDate! < dates.hiredOn) throw new MovementBeforeGroupJoinDateError(dates.hiredOn);
        const remainingExit = [dates.terminatedOn,dates.lastWorkingDate,dates.resignationDate].filter((date):date is string => !!date).sort()[0];
        if (remainingExit && p.effectiveDate! > remainingExit && (isComparisonKind(p.kind) || ['secondment','actingPosition'].includes(p.kind))) throw new MovementNotCorrectableError('The replacement movement falls after another recorded exit. Review that movement first.');
        const beforeSequence = Math.max(...events.map(event => event.sequence));
        const result = await dispatchMovementEventTx(tx, ctx, {
          ...rawEdit, kind:p.typeCode ?? p.kind,
          remarks:rawEdit.remarks === undefined ? row.remarks : rawEdit.remarks,
          ...(rawEdit.endDate===undefined&&rowBehaviour===p.kind?{endDate:row.endDate}:{}),
          // A replacement has its own required fields; never inherit an unrelated exit/end date.
        }, undefined, {fromGroupId:row.groupId,allowInactive:(p.typeCode??p.kind)===sourceKind});
        const replaced = await projectRows(tx, ctx.tenantId, p.employmentId);
        const replacement = replaced.rows.filter(item => item.sequence > beforeSequence && recordedMovementKind(item, groupEventsOf(replaced.events,item)) === (p.typeCode ?? p.kind) && !item.reversed)
          .sort((a,b) => b.sequence-a.sequence)[0];
        if (!replacement) throw new MovementNotCorrectableError('The replacement movement could not be verified. No correction was saved.');
        await appendEvent(tx, {
          tenantId:ctx.tenantId, aggregateType:'employment', aggregateId:p.employmentId,
          eventType:'employment.movement.corrected', actor:actorOf(ctx), subjectEmploymentId:p.employmentId,
          payload:{movementId:p.movementId,replacementMovementId:replacement.id,fromType:recordedMovementKind(row, sourceGroup),toType:p.typeCode ?? p.kind,reason},
        });
        return result;
      }

      /** A corrected termination's reason must be one its (possibly re-chosen) type offers — checked only
       *  when the reason or the type changes, so correcting the dates of an older exit never re-judges it. */
      const assertCorrectedReasonTx = async (plan: TerminationPlan, recordedReason: unknown) => {
        if (plan.reasonCode !== recordedReason || plan.typeCode !== row.kind) {
          await assertTerminationReasonOfferedForTypeTx(tx, ctx.tenantId, plan.typeCode, plan.reasonCode);
        }
      };

      /**
       * 941c9dac — correcting a movement that has not taken effect yet.
       *
       * THIS IS THE IN-PLACE-EDIT INTERACTION, RESOLVED. The existing rule (only the most recent
       * state-changing movement may be corrected in place) exists because a correction REPLAYS through
       * writers that act on the OPEN dated row — replaying an older one would append its result on top of
       * the chain instead of in its place. A PENDING movement is outside that rule entirely, because it has
       * written nothing: no dated row, no flat column, nothing for a later movement to sit on top of. So it
       * is always correctable, whatever else has happened since, and correcting it is not a reverse-and-
       * replay at all — it is cancelling one intent and recording another. (7da649d3 — a pending Termination
       * or Resignation has written its exit-dates leg; the cancel undoes that leg through the ordinary
       * info-leg inverse and the re-record writes the corrected dates.)
       *
       * The converse half matters just as much and is handled in STATE_CHANGING_EVENT_TYPES: because a
       * scheduled event is not state-changing, a pending movement does not count towards
       * latestStateChangingSpanEnd. Keying a future-dated promotion therefore does NOT freeze editing of
       * the movement that is genuinely latest in force today — "latest movement" and "latest APPLIED
       * movement" diverge, and the in-place rule correctly follows the applied one.
       */
      if (row.scheduled && status === 'pending') {
        // A partial correction retains only explicitly saved inputs. Submitted null/value wins;
        // undefined is omission, not permission to replace a future target with today's baseline.
        const payload=events.find(e=>e.id===row.id)?.payload;
        const saved=payload&&typeof payload==='object'&&'input' in payload?payload.input:undefined;
        const retained:Record<string,unknown>={};
        if(saved&&typeof saved==='object'&&!Array.isArray(saved))for(const key of MOVEMENT_PENDING_INPUT_FIELDS){
          const value:unknown=Reflect.get(saved,key);
          if(value===null||typeof value==='string'||typeof value==='number'&&Number.isFinite(value))retained[key]=value;
        }
        const corrected={...retained,...Object.fromEntries(Object.entries(p).filter(([,value])=>value!==undefined)),
          remarks:rawEdit.remarks===undefined?row.remarks:remarks,endDate:rawEdit.endDate===undefined?row.endDate:endDate} as typeof p;
        if(rowBehaviour==='resignation'||p.kind==='resignation'){
          if(rowBehaviour!=='resignation'||p.kind!=='resignation')throw new MovementNotCorrectableError('A correction cannot turn this movement into that movement type.');
          await reverseMovementTx(tx,ctx,p.employmentId,p.movementId,reason,true,{additionalClosedPayrollPeriods:targetClosedPeriods});
          return recordResignationMovementTx(tx,ctx,corrected);
        }
        // ae9350f2 — a pending TERMINATION is correctable on exactly the same reasoning, and it has to be:
        // scheduling made `canEdit` true for it (a scheduled event is not state-changing), so without this
        // branch the Edit button would render and the service would refuse it — an affordance that lies.
        // Only termination→termination: turning a pending exit into a transfer, or a transfer into an exit,
        // is recording a different movement, not correcting this one.
        if (rowBehaviour === 'termination' || p.kind === 'termination') {
          if (rowBehaviour !== 'termination' || p.kind !== 'termination') {
            throw new MovementNotCorrectableError('A correction cannot turn this movement into that movement type.');
          }
          await reverseMovementTx(tx, ctx, p.employmentId, p.movementId, reason, true, {additionalClosedPayrollPeriods:targetClosedPeriods});
          // Planned AFTER the rollback, so the duplicate-termination rule sees the movement being corrected
          // as already reversed rather than as a second termination competing with itself.
          const plan = await planTerminationTx(tx, ctx, corrected, 'create');
          await assertCorrectedReasonTx(plan, retained.terminationReasonCode);
          return plan.effectiveDate > today
            ? scheduleTerminationTx(tx, ctx, p.employmentId, plan)
            : applyTerminationTx(tx, ctx, p.employmentId, plan);
        }
        if (
          !isComparisonKind(p.kind) ||
          crossesConfirmation(row.kind, p.kind) ||
          crossesEntityTransfer(row.kind, p.kind)
        ) {
          throw new MovementNotCorrectableError('A correction cannot turn this movement into that movement type.');
        }
        if (p.kind === 'employmentTypeChange' && !corrected.employmentType) {
          throw new Error('Select the new employment type.');
        }
        await reverseMovementTx(tx, ctx, p.employmentId, p.movementId, reason, true, {additionalClosedPayrollPeriods:targetClosedPeriods});
        // 1d58019a Step 2 — the corrected intent meets its type's Field Controls (against today's values: a
        // pending movement wrote nothing), and keeps the documents it already had.
        const carried = await correctionDocumentFieldsTx(tx, ctx, corrected, row.groupId);
        const pendingDocuments = await assertMovementFieldRulesTx(tx, ctx, corrected, carried, () => currentStateTx(tx, p.employmentId));
        // A correction may also move the date INTO the past — in which case the movement stops being a
        // schedule and applies at once, exactly as keying it fresh with that date would.
        const rewritten = p.effectiveDate > today
          ? await scheduleMovementTx(tx, ctx, corrected, p.kind)
          : await applyComparisonMovementTx(tx, ctx, corrected, p.kind);
        await storeCorrectionDocumentsTx(tx, ctx, p.employmentId, row.groupId, rewritten.groupId, carried, pendingDocuments);
        return rewritten;
      }
      if (status === 'superseded') {
        throw new MovementNotCorrectableError(
          'This movement was overtaken by a later one and never took effect, so there is nothing to correct.',
        );
      }

      const group = groupEventsOf(events, row);
      const spanEnd = group.length ? Math.max(...group.map((e) => e.sequence)) : -1;
      let isLatest = spanEnd === latestStateChangingSpanEnd(events, rows);
      let c = correctabilityOf(row, group, isLatest, resolvedTypes.get(recordedMovementKind(row, group))?.behaviourKind??null);
      // 646355e5 — an OLDER event is corrected by stepping back to it: every later applied movement is
      // rolled back (newest first), this one is corrected as the latest, and the later ones are replayed
      // afterwards in effective-date order from their own recorded values (replayLaterMovementsTx).
      if (!c.canEdit && c.canReverse && c.stateChanging && !isLatest) {
        const asLatest = correctabilityOf(row, group, true, resolvedTypes.get(recordedMovementKind(row, groupEventsOf(events, row)))?.behaviourKind ?? null);
        if (asLatest.canEdit) {
          replay = await laterReplayPlanTx(tx, events, rows, statusOf, resolvedTypes, row, spanEnd, p.effectiveDate!);
          for (const later of [...replay].reverse()) {
            await reverseMovementTx(tx, ctx, p.employmentId, later.movementId, reason, true, { replayOf: p.movementId });
          }
          isLatest = true;
          c = asLatest;
        }
      }
      if (!c.canEdit) {
        throw new MovementNotCorrectableError(
          c.canReverse && c.stateChanging && !isLatest
            ? 'Only the most recent movement can be edited. Roll back the later movements first, then correct this one.'
            : 'This movement type cannot be edited from Employment History — use the screen that records it.',
        );
      }

      // 646355e5 — an APPLIED termination: roll it back, then record the corrected one through the same
      // planner and writer the New Event form uses (duplicate-exit and date rules included).
      if (rowBehaviour === 'termination' || p.kind === 'termination') {
        if (rowBehaviour !== 'termination' || p.kind !== 'termination') {
          throw new MovementNotCorrectableError('A correction cannot turn this movement into that movement type.');
        }
        const recordedReason = (group.find((e) => e.eventType === 'employment.terminated')?.payload as { terminationReasonCode?: unknown } | undefined)?.terminationReasonCode;
        await reverseMovementTx(tx, ctx, p.employmentId, p.movementId, reason, true, {additionalClosedPayrollPeriods:targetClosedPeriods});
        const plan = await planTerminationTx(tx, ctx, { ...p, remarks: rawEdit.remarks === undefined ? row.remarks : remarks, endDate: rawEdit.endDate === undefined ? row.endDate : endDate }, 'create');
        await assertCorrectedReasonTx(plan, recordedReason);
        return plan.effectiveDate > today
          ? scheduleTerminationTx(tx, ctx, p.employmentId, plan)
          : applyTerminationTx(tx, ctx, p.employmentId, plan);
      }

      if(rowBehaviour==='resignation'||p.kind==='resignation'){
        if(rowBehaviour!=='resignation'||p.kind!=='resignation')throw new MovementNotCorrectableError('A correction cannot turn this movement into that movement type.');
        const original=groupEventsOf(events,row).filter(event=>event.eventType==='employment.info.updated').sort((a,b)=>b.sequence-a.sequence)[0];
        const originalAfter=(original?.payload as {after?:Record<string,unknown>})?.after;
        const submitted={...p,endDate:p.endDate===undefined?row.endDate:p.endDate,remarks:rawEdit.remarks===undefined?row.remarks:p.remarks,tenderResignationDate:p.tenderResignationDate===undefined?originalAfter?.tenderResignationDate as string|null|undefined:p.tenderResignationDate,resignationEffectiveDate:p.resignationEffectiveDate===undefined?originalAfter?.resignationDate as string|null|undefined:p.resignationEffectiveDate};
        if(submitted.effectiveDate===row.effectiveDate&&(submitted.endDate?.trim()||null)===row.endDate&&(submitted.remarks?.trim()||null)===row.remarks&&(submitted.tenderResignationDate??null)===(originalAfter?.tenderResignationDate??null)&&(submitted.resignationEffectiveDate??null)===(originalAfter?.resignationDate??null))throw new MovementNoChangeError();
        await reverseMovementTx(tx,ctx,p.employmentId,p.movementId,reason,true,{additionalClosedPayrollPeriods:targetClosedPeriods});
        return recordResignationMovementTx(tx,ctx,submitted);
      }

      // The unchanged-replay no-op, checked BEFORE anything is written — against the same date/remark fields
      // the history shows and the same current values the comparison form pre-filled from.
      // 476f23ed — compare the CATALOGUE CODE, not the behaviour. `row.kind` is what the projection read off
      // the ledger (the code HR chose); `p.kind` has already been resolved to the built-in behaviour by
      // resolveInputType. For a built-in type the two are equal, but for one of the organisation's own types
      // ('regional_assignment' → secondment) comparing them would ALWAYS differ, so an unchanged re-save
      // would slip past this guard and append a spurious reverse + re-record pair to the history.
      const submittedCode = p.typeCode ?? p.kind;
      const datesUnchanged =
        submittedCode === row.kind &&
        p.effectiveDate === row.effectiveDate &&
        endDate === row.endDate &&
        remarks === row.remarks;

      if (!c.stateChanging) {
        // Record-only movement: the rollback has nothing to undo, so the correction is the reversal plus a
        // fresh record carrying the fixed dates / remarks.
        if (datesUnchanged) throw new MovementNoChangeError();
        await reverseMovementTx(tx, ctx, p.employmentId, p.movementId, reason, true, {additionalClosedPayrollPeriods:targetClosedPeriods});
        if (p.kind === 'historicalHire') {
          return dispatchMovementEventTx(tx, ctx, { ...p, remarks, endDate: null });
        }
        await appendEvent(tx, {
          tenantId: ctx.tenantId,
          aggregateType: 'employment',
          aggregateId: p.employmentId,
          eventType: 'employment.movement.recorded',
          actor: actorOf(ctx),
          subjectEmploymentId: p.employmentId,
          // 476f23ed — record the CATALOGUE CODE, exactly as createMovementEvent does. The projection reads
          // this field straight back as the history row's kind, so writing the behaviour here would silently
          // re-label a corrected "Regional Assignment" as a plain Secondment.
          payload: {
            type: submittedCode,
            effectiveDate: p.effectiveDate,
            endDate,
            remarks,
            correctionOf: p.movementId,
          },
        });
        return { employmentId: p.employmentId };
      }

      if (
        !isComparisonKind(p.kind) ||
        crossesConfirmation(row.kind, p.kind) ||
        crossesEntityTransfer(row.kind, p.kind)
      ) {
        throw new MovementNotCorrectableError('A correction cannot turn this movement into that movement type.');
      }
      if (p.kind === 'employmentTypeChange' && !p.employmentType) {
        throw new Error('Select the new employment type.');
      }
      const cur = await currentStateTx(tx, p.employmentId);
      // Same `undefined = untouched, '' = explicit clear` reading as the dispatcher's delta rule, so the
      // no-op test and the write agree on what "unchanged" means.
      const same = (v: string | null | undefined, curVal: string | null) =>
        v === undefined || (v === null ? null : v.trim() || null) === curVal;
      const valuesUnchanged =
        // b7b22514 — the destination company is part of what a correction can move. Without this line an Edit
        // that changed ONLY the company (the fix for "we transferred them to the wrong entity") would read as
        // an unchanged replay and be refused as a no-op.
        same(p.companyId, cur.companyId) &&
        same(p.departmentId, cur.departmentId) &&
        same(p.positionId, cur.positionId) &&
        same(p.businessUnitId, cur.businessUnitId) &&
        same(p.locationId, cur.locationId) &&
        same(p.gradeId, cur.gradeId) &&
        same(p.managerEmploymentId, cur.managerEmploymentId) &&
        same(p.currency, cur.currency) &&
        same(p.payMode, cur.payMode) &&
        same(p.paymentTerm, cur.paymentTerm) &&
        (p.rateAmount === undefined || (p.rateAmount === null ? cur.rateAmount == null : cur.rateAmount != null && Math.round(Number(p.rateAmount) * 100) === Math.round(Number(cur.rateAmount) * 100))) &&
        same(p.paymentMethod,cur.paymentMethod??null) &&
        same(p.confirmationDate, cur.confirmationDate) &&
        (!p.employmentType || p.employmentType === cur.employmentType) &&
        (p.basicSalary === undefined || Number(p.basicSalary) === Number(cur.basicSalary ?? NaN)) &&
        MOVEMENT_FLAT_FIELDS.every((f) => same(p[f], cur[f])) &&
        MOVEMENT_END_DATE_FIELDS.every((f) => same(p[f], cur[f])) &&
        MOVEMENT_EMPLOYMENT_PERIOD_FIELDS.every(field => same(p[field], cur[field] ?? null));
      // 3ced1040 — a Confirmation's own field, the confirmation date, needs no line here: it IS the
      // effective date, so `datesUnchanged` already covers every way it can move.
      if (datesUnchanged && valuesUnchanged) throw new MovementNoChangeError();

      await reverseMovementTx(tx, ctx, p.employmentId, p.movementId, reason, true, {additionalClosedPayrollPeriods:targetClosedPeriods});
      // 1d58019a Step 2 — the corrected movement meets its type's Field Controls, judged against the state
      // the rollback just restored (the same baseline the re-apply diffs against), and keeps its documents.
      const carried = await correctionDocumentFieldsTx(tx, ctx, p, row.groupId);
      const correctedDocuments = await assertMovementFieldRulesTx(tx, ctx, { ...p, remarks, endDate }, carried, () => currentStateTx(tx, p.employmentId));
      try {
        const rewritten = await applyComparisonMovementTx(tx, ctx, { ...p, remarks, endDate }, p.kind);
        await storeCorrectionDocumentsTx(tx, ctx, p.employmentId, row.groupId, rewritten.groupId, carried, correctedDocuments);
        return rewritten;
      } catch (e) {
        // The corrected movement would now change nothing at all — that is a Delete, not an Edit, and the
        // half-applied rollback must not commit behind a message about "no changes to record".
        if (e instanceof MovementNoChangeError) {
          throw new MovementNoChangeError(
            // Revision 2 names removal from active history Delete; the ledger remains append-only.
            'The corrected movement would leave nothing changed — use Delete to undo the movement instead.',
          );
        }
        throw e;
      }
    };
    // 646355e5 — the acknowledgement covers the rollback AND the replay: the replay writers refuse a closed
    // window on their own (resignation dates, salary supersede), and the corrected values are the point.
    const correctAndReplay = async () => {
      const corrected = await correct();
      await replayLaterMovementsTx(tx, ctx, p.employmentId, replay);
      return corrected;
    };
    // 7ee0135e revision 3 — the same Job Grade from a corrected day keeps the leave benefit date when it can; `leaveBenefitDate` says.
    const {result,leaveBenefitDate} = await keepLeaveBenefitDateAcrossTx(tx,ctx,p.employmentId,()=>
      withMovementRecalcPlanTx(tx,ctx,p.employmentId,p.movementId,p,()=>withClosedPayrollCorrectionAuthorityTx(tx, p.employmentId, correctAndReplay)));
    return {...result,leaveBenefitDate,behaviourKind:p.kind,previousBehaviourKind,effectiveDate:p.effectiveDate,replayed:replay.length};
  };
  // The rollback and the replay are one change to OneHR.
  return withProfileFollowTx(outerTx, ctx, rawEdit.employmentId, () => edit(outerTx));
}

export type ResignationInformation = Record<typeof RESIGNATION_INFO_FIELDS[number],{
  value:string|null;
  /** 7da649d3 — `scheduled`: written by a pending Termination/Resignation that takes effect on effectiveDate. */
  source:{kind:'movement'|'scheduled';movementId:string;effectiveDate:string}|{kind:'legacy'}|{kind:'empty'};
}>;
/** View-only current owner effects with per-field provenance. Reversed rows never win; a pending exit's
 * dates leg (7da649d3) owns its dates as `scheduled`. Untagged imported/history values stay visible as
 * legacy; no event is fabricated for them. */
export function resignationInformation(ctx:SessionContext,employmentId:string):Promise<ResignationInformation>{
  return withAccessDisplayRead(()=>withTenant(ctx,async tx=>{
    await assertWorkforceEmploymentTx(tx,ctx,employmentId,'view');
    return resignationInformationFromProjection(tx,employmentId,await projectRows(tx,ctx.tenantId,employmentId));
  }));
}

async function resignationInformationFromProjection(
  tx:Tx,employmentId:string,{events,rows,statusOf}:Awaited<ReturnType<typeof projectRows>>,
):Promise<ResignationInformation>{
  const [current]=await tx.select({tenderResignationDate:employment.tenderResignationDate,resignationDate:employment.resignationDate,lastWorkingDate:employment.lastWorkingDate}).from(employment).where(eq(employment.id,employmentId));
  if(!current)throw new Error('Employment not found.');
  const eventOwners=new Map<string,ProjectedRow>();
  for(const movement of rows)for(const event of groupEventsOf(events,movement))eventOwners.set(event.id,movement);
  return Object.fromEntries(RESIGNATION_INFO_FIELDS.map(field=>{
    const value=current[field];
    const latest=[...events].reverse().find(event=>{
      if(event.eventType!=='employment.info.updated')return false;
      const payload=event.payload as {fields?:unknown};if(!Array.isArray(payload?.fields)||!payload.fields.includes(field))return false;
      const source=eventOwners.get(event.id),tag=tagOf(event);
      // A compensating companion restores the prior ledger owner; reversed effects do not own today.
      if(tag?.secondary&&!source)return false;
      return !source||statusOf(source)==='applied'||statusOf(source)==='pending';
    });
    const source=latest?eventOwners.get(latest.id):undefined;
    const after=(latest?.payload as {after?:Record<string,unknown>})?.after;
    const owner=source&&after?.[field]===value?source:undefined;
    const kind=owner&&statusOf(owner)==='pending'?'scheduled' as const:'movement' as const;
    return [field,{value,source:owner?{kind,movementId:owner.id,effectiveDate:owner.effectiveDate}:value?{kind:'legacy'}:{kind:'empty'}}];
  })) as ResignationInformation;
}

/** Fixed source port: no arbitrary movement payload, authority role or field set is accepted. */
export function applyReleasedProbationMovementTx(tx:Tx,ctx:SessionContext,outcomeId:string){return withProbationPersonnelIntentTx(tx,outcomeId,async intent=>{
 if(intent.completed)return{alreadyApplied:true};
 await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
 const result=await dispatchMovementEventTx(tx,ctx,{employmentId:intent.employmentId,kind:intent.kind,effectiveDate:intent.effectiveDate,...(intent.endDate?{endDate:intent.endDate}:{}),remarks:intent.sourceKey});
 return{alreadyApplied:false,result};
});}

export function applyApprovedProbationDateShiftTx(tx:Tx,ctx:SessionContext,requestId:string){return withProbationDateShiftIntentTx(tx,requestId,async intent=>{if(intent.completed)return;await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);return dispatchMovementEventTx(tx,ctx,{employmentId:intent.employmentId,kind:intent.kind,effectiveDate:intent.effectiveDate,endDate:intent.endDate,remarks:intent.sourceKey});});}

/** Fixed source port. Dates, counter and employment type come only from the approved posting owner. */
export function applyApprovedContractPostingMovementTx(tx:Tx,ctx:SessionContext,postingId:string){return withContractPostingIntentTx(tx,postingId,async intent=>{
 if(intent.completed)return {alreadyApplied:true as const,groupId:intent.groupId};
 await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
 const input:CreateMovementInput={employmentId:intent.employmentId,kind:intent.movementKind,effectiveDate:intent.effectiveDate,endDate:intent.endDate,...(intent.kind==='contractConversion'?{employmentType:'full_time' as const}:{}),contractPostingId:intent.postingId,contractStartDate:intent.kind==='contractRenewal'?intent.effectiveDate:null,contractNumber:intent.contractNumber,remarks:intent.remarks};
 const result=await dispatchMovementEventTx(tx,ctx,input);
 if(!('groupId' in result)||typeof result.groupId!=='string')throw new Error('The Contract movement did not record a canonical group.');
 const scheduled='scheduled' in result&&result.scheduled===true;
 if(!scheduled)await appendContractPeriodClosureTx(tx,ctx,intent);
 await tx.execute(sql`select app.contract_shared_posting_record_movement(${postingId}::uuid,${result.groupId}::uuid,${scheduled})`);
 return {alreadyApplied:false as const,groupId:result.groupId,scheduled,result};
});}

/** Fixed new approval owner. The canonical planner preserves and replays its own recorded decisions. */
export async function applyProtectedContractPostingMovementTx(tx:Tx,ctx:SessionContext,input:{postingId:string;employmentId:string;eventType:'contractRenewal'|'contractConversion';values:Record<string,unknown>}){
 if(!hasContractPostingHistorySourceTx(tx,input.employmentId))throw Error('The actual Contract posting job is required.');
 await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
 return withContractPostingProtectedHistoryTx(tx,input.employmentId,()=>withContractPostingPayrollDeferralTx(tx,input.employmentId,async()=>{
  const original=await currentStateTx(tx,input.employmentId);
  const originalTerms=await contractPostingProtectedTermsTx(tx,input.employmentId,original.companyId);
  const effectiveDate=String(input.values.effectiveDate??'');
  if(!isCalendarDate(effectiveDate))throw Error('The approved Contract effective date is unavailable.');
  const conversion=input.eventType==='contractConversion';
  const planning:CreateMovementInput={employmentId:input.employmentId,kind:conversion?'employmentTypeChange':'contractRenewal',effectiveDate,
   remarks:'Apply the released Contract Personnel agreement.',contractPostingId:input.postingId,
   contractStartDate:conversion?null:effectiveDate,endDate:conversion?null:String(input.values.endDate??''),
   ...(conversion?{employmentType:'full_time' as const}:{contractNumber:String(input.values.contractNumber??'')})};
  const future=effectiveDate>todayInKualaLumpur();
  const target=async()=>{
   // Information corrections can have dated Assignment boundaries without a Movement replay leg.
   // Lift and restore them through the same canonical owner used by ordinary backdated movements.
   const lifted=future?null:await liftCorrectionBoundariesTx(tx,ctx,input.employmentId,effectiveDate);
   await prepareContractPostingTargetTx(tx);
   const written=await withContractPostingIntentTx(tx,input.postingId,async intent=>{
   if(intent.completed)throw Error('This new approval already has a completed Personnel movement.');
   await bindContractPostingHistoryIntentTx(tx);
   const exact:CreateMovementInput={employmentId:intent.employmentId,kind:intent.movementKind,effectiveDate:intent.effectiveDate,endDate:intent.endDate,
    ...(intent.kind==='contractConversion'?{employmentType:'full_time' as const}:{}),contractPostingId:intent.postingId,
    contractStartDate:intent.kind==='contractRenewal'?intent.effectiveDate:null,contractNumber:intent.contractNumber,remarks:intent.remarks};
   const delta=movementDeltas(exact,await currentStateTx(tx,intent.employmentId,intent.effectiveDate));
   await assertMovementDateOrderTx(tx,ctx,exact,delta.fields);
   const result=await dispatchMovementEventTx(tx,ctx,exact);
   if(!('groupId' in result)||typeof result.groupId!=='string')throw Error('The Contract movement has no canonical group.');
   const scheduled='scheduled' in result&&result.scheduled===true;
   if(!scheduled)await appendContractPeriodClosureTx(tx,ctx,intent);
   await tx.execute(sql`select app.contract_shared_posting_record_movement(${input.postingId}::uuid,${result.groupId}::uuid,${scheduled})`);
   return result;
   });
   if(lifted)await reapplyCorrectionBoundariesTx(tx,ctx,input.employmentId,lifted);
   return written;
  };
  if(future)await registerContractPostingReplayPlanTx(tx,[]);
  const result=future?await withContractPostingTargetTx(tx,target):(await keepLeaveBenefitDateAcrossTx(tx,ctx,input.employmentId,
   ()=>recordComparisonInEffectiveOrderBodyTx(tx,ctx,planning,planning.kind,undefined,target))).result;
  if(!('groupId' in result)||typeof result.groupId!=='string')throw Error('The Contract application has no canonical group.');
  const current=await currentStateTx(tx,input.employmentId);
  const currentTerms=await contractPostingProtectedTermsTx(tx,input.employmentId,current.companyId);
  const expected:MovementCurrentState=future?original:{...original,contractStartDate:conversion?null:effectiveDate,contractEndDate:conversion?null:String(input.values.endDate),
   ...(conversion?{employmentType:'full_time'}:{contractNumber:String(input.values.contractNumber)})};
  if(Object.keys(expected).some(key=>String(current[key as keyof MovementCurrentState]??'')!==String(expected[key as keyof MovementCurrentState]??'')))throw new MovementNotCorrectableError('The recorded later employment decisions could not be restored without changing this signed agreement. Review Employment History before approving.');
  const expectedAssignment=originalTerms.assignment?{...originalTerms.assignment,...(!future&&conversion?{employmentType:'full_time'}:{})}:null;
  if(JSON.stringify(currentTerms.assignment)!==JSON.stringify(expectedAssignment)||JSON.stringify(currentTerms.compensation)!==JSON.stringify(originalTerms.compensation))throw new MovementNotCorrectableError('The existing assignment or pay terms could not be retained. Review the recorded history before approving this agreement.');
  const scheduled='scheduled' in result&&result.scheduled===true;
  if(scheduled!==future)throw Error('The native movement disposition differs from the agreed effective date.');
  return {groupId:result.groupId,scheduled};
 }));
}

/** Confidential comparison stays inside this fixed owner; none of these fields leaves the job result. */
async function contractPostingProtectedTermsTx(tx:Tx,employmentId:string,companyId:string){
 const[[placement],[terms]]=await Promise.all([
  tx.select({companyId:assignment.companyId,departmentId:assignment.departmentId,positionId:assignment.positionId,businessUnitId:assignment.businessUnitId,costCenterId:assignment.costCenterId,locationId:assignment.locationId,employmentType:assignment.employmentType}).from(assignment).where(and(eq(assignment.employmentId,employmentId),isNull(assignment.validTo),isNull(assignment.supersededAt))).limit(1),
  tx.select({basicSalary:compensation.basicSalary,monthlyAllowance:compensation.monthlyAllowance,currency:compensation.currency,payMode:compensation.payMode,paymentTerm:compensation.paymentTerm,rateAmount:compensation.rateAmount}).from(compensation).where(and(eq(compensation.employmentId,employmentId),isNull(compensation.validTo),isNull(compensation.supersededAt))).limit(1),
 ]);
 return {assignment:placement?{...placement,companyId:placement.companyId??companyId}:null,compensation:terms??null};
}

/** Closes only the old fixed-term period in the existing Movement history, never the employment or Payroll. */
async function appendContractPeriodClosureTx(tx:Tx,ctx:SessionContext,intent:Readonly<ContractPostingIntent>){
 await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'employment',aggregateId:intent.employmentId,eventType:'employment.movement.recorded',actor:actorOf(ctx),subjectEmploymentId:intent.employmentId,
  payload:{type:'contractTermination',effectiveDate:intent.previousEndDate,endDate:null,remarks:'Contract expiry before the agreed next employment period',reasonCode:'contract_expiry',contractPeriodOnly:true,sourcePostingId:intent.postingId,movement:{type:'contractTermination',groupId:randomUUID(),effectiveDate:intent.previousEndDate,contractPostingId:intent.postingId}}});
}
