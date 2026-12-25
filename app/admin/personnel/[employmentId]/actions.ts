'use server';

import { MOVEMENT_HISTORY_PAY_FIELDS, type HistoryPayFacts } from '@/lib/movement-history-pay';
import { MOVEMENT_HISTORY_DATE_FIELDS, MOVEMENT_HISTORY_FIELDS } from '@/lib/movement-form-contract';
import {recordPersonnelSalary,type SalaryRecordingChoice} from '@/core/personnel-salary-recording';

import { editEntityHistoryMovement, recordHistoryMovement } from '@/core/movement-history-command';
import { CorrectionCompanyConflictError, MovementHistoryError, type HistoryDateFacts } from '@/core/movement-history';
import { movementImportIssueText } from '@/lib/movement-import-issues';
import {setEmploymentBlacklist,setEmploymentInfo,setReportingLine} from '@/core/workforce-commands';
import { publicErrorMessage } from '@/lib/public-error';
import { amendDirectSuperior, InformationCorrectionError, withdrawInformationCorrection } from '@/core/information-correction';
import { correctDirectSuperiorPeriod } from '@/core/direct-superior-periods';
// 7ee0135e r2 — "Edit start date" on Profile > Leave > Benefit Effective.
import { BenefitStartDateError, correctBenefitStartDate } from '@/core/benefit-start-date';
import { MovementClosedPayrollAcknowledgementError } from '@/core/closed-payroll-correction-authority';
import { DirectSuperiorAlreadySavedError, DirectSuperiorUnchangedError, ReportingCycleError } from '@/core/org';
// Board eb01800b — a refusal that names the later assignment record and links to its line.
import { AssignmentBeforeCurrentStartError, ReportingLineAfterTerminationError } from '@/core/org';
import { assignmentBlockedMessage, correctionCompanyConflictMessage, withMovementRecordMarker, withMovementRefusalLink } from '@/lib/assignment-blocked-message';
import { movementKindLabel } from '@/lib/movement-kind-label';
import { reportingLineBlockedMessage, withReportingLineBlockedLink } from '@/lib/reporting-line-blocked-message';
import { reportingLinesFor } from '@/core/read';
import { isCalendarDate } from '@/lib/calendar-date';
import {movementNeedsEntitlementReprojection} from '@/core/movement-kinds';
import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect,unstable_rethrow } from 'next/navigation';
import {movementPageHref} from '@/lib/personnel-movement-navigation';
import { getTranslations } from 'next-intl/server';
import { setEmploymentCardId } from '@/core/attendance-card';
import { requireAdmin } from '@/lib/authz';
import { changeEmploymentCompany, CompanyLockedError, DestinationCompanyNotAdministered, employmentGradeId, endReportingLine, setEmployeeCode, setEmploymentPaymentMethod, updatePerson, type EmploymentTypeValue, type PaymentMethod, PAYMENT_METHODS } from '@/core/org';
import {
  NegativeSalaryAmountError,
  SalaryBeforeCurrentRecordError,
  NonFiniteSalaryAmountError,
  PayModePeriodBoundaryError,
  SalaryRemarkRequiredError,
  setCompensation,
  supersedeCompensation,
  updateCompensation,
} from '@/core/comp';
import {
  createMovementEvent,
  editMovementEvent,
  MOVEMENT_FLAT_FIELDS,
  MovementNoChangeError,
  reverseMovementEvent,
  type MovementDocumentUpload,
  type MovementKind,
} from '@/core/movement';
import { reprojectEntitlementForEmployment } from '@/core/leave';
// c063eea9 — the hire-details correction. Its form parser lives in core/ (a 'use server' module may only
// export async functions) and reads ONLY the six allow-listed fields.
import { MOVEMENT_EMPLOYMENT_PERIOD_FIELDS } from '@/lib/movement-employment-periods';
import { correctHireDetails, parseHireInformationForm, parseHireCorrectionEndDate, parseHireCorrectionForm } from '@/core/hire-correction';
// r256 420ebab5 — the SERVICE behind the Payroll tab's policy card. The per-card door is
// assignPolicyAction (app/admin/payroll-policy/actions.ts, resolved through getSession); the consolidated
// door reaches the same service directly, under requireAdmin, so both write through one implementation.
import { assignPolicy } from '@/core/payroll-policy';
// 18504ca6 — the Shift arrangement card writes through the DATED ladder now, not the flat in-place update.
import {
  assignEmployeeShiftDated,
  InvalidEffectiveDateError,
  ShiftBackInsertError,
  ShiftEffectiveBeforeStartError,
} from '@/core/shift-arrangement';
// f513ec02 — the Schedule Group card's writer. It carries the REVERSE of the allowed-shift refusal (the
// group moves while the shift stands still), which is why it lives beside that refusal in core/roster.ts.
import { setEmploymentScheduleGroup } from '@/core/roster';
import { setClockingControl, ClockingLocationRequiredError, ClockingLocationNotAvailableError, setAttendancePhotoSetting, type AttendancePhotoSetting } from '@/packs/attendance/service';
import { recordLocationSource } from '@/core/location';
import { FixedTransactionAmountError, FixedTransactionBackwardsError, FixedTransactionDateError, FixedTransactionMidMonthError, FixedTransactionOverlapError, FixedTransactionPaidError, setEmploymentPayComponent, UnsupportedFixedCurrencyError } from '@/core/pay-components';
import { EmployeeDailyRateRecurringError } from '@/core/pay-rule';
import {
  addEmployeeDocument,
  deleteEmployeeDocument,
  replaceEmployeeDocumentContent,
  resolveDocumentUpload,
  updateEmployeeDocumentMeta,
} from '@/core/employee-documents';
import { setPersonComplianceFields } from '@/core/workforce-commands';
import { removePersonPhoto, setPersonPhoto } from '@/core/person-photo';
import { packFor } from '@/localization/registry';
// Item d64d0df4 — the five LHDN s.48 child-relief categories, in the canonical order the grid renders.
// ADR-0080 D1/D7 — the five child-relief categories are read from core/dependents, NOT from the MY pack.
// They are the same five keys, but this is generic admin code: reaching into localization/my directly is
// what test/country-pack-drift.test.ts's ratchet forbids, and the ratchet caught it. The Family register
// stores these on employee_dependent, so core/dependents is their pack-neutral home; the MY pack's
// CHILD_RELIEF_CATEGORY_KEYS is the same list expressed for the ruleset side.
import { CHILD_RELIEF_CATEGORIES } from '@/core/dependents';
import { mapEpfUiMode, retainLegacyTotalTopup } from '@/lib/epf-mode-map';
// 420ebab5 part two — the section contract the consolidated per-tab Save shares with the page and the
// client scope. It lives outside this file because a `'use server'` module may only export async functions.
import {
  ATTENDANCE_TAB_SECTION_ORDER,
  BANK_STATUTORY_TAB_SECTION_ORDER,
  JOB_TAB_SECTION_ORDER,
  PAYROLL_TAB_SECTION_ORDER,
  PROFILE_TAB_SECTION_ORDER,
  SECTION_FIELD_PREFIX,
  SECTIONS_FIELD,
  type TabSaveResult,
} from '@/lib/personnel-tab-sections';

import { todayInKualaLumpur } from '@/lib/hr-date';
import { formatDmy } from '@/lib/date-display';

// Tab retention (feedback bd2f0bb2): the client tab shell (components/personnel-tabs.tsx) injects a hidden
// `tab` field into every submitting form. Each action appends `&tab=<key>` to its post-save redirect so the
// reloaded page lands back on the tab the user was editing instead of resetting to Profile. Absent/empty =
// legacy behaviour (no tab param → first tab). All these URLs already carry a `?`, so we always append `&`.
function withTab(formData: FormData, url: string): string {
  if(formData.get('movementPage')){
    const id=String(formData.get('employmentId')??'');
    const destination=movementPageHref(id,'history',undefined,{showCorrected:String(formData.get('showCorrected')??''),from:String(formData.get('from')??'')});
    const parsed=new URL(url,'https://personnel.invalid'),target=new URL(destination,'https://personnel.invalid');
    if(parsed.searchParams.has('toast'))target.searchParams.set('toast',parsed.searchParams.get('toast')!);
    if(parsed.searchParams.has('error'))target.searchParams.set('error',parsed.searchParams.get('error')!);
    return target.pathname+target.search+target.hash;
  }
  const tab = String(formData.get('tab') ?? '').trim();
  return tab ? `${url}&tab=${encodeURIComponent(tab)}` : url;
}


/**
 * R45 7527ea5f — Automatic Leave Entitlement Recalculation. After a profile change that can move an
 * employee's leave entitlement (grade / grade group / employment type / confirmation status / hire date),
 * re-project their current-cycle entitlement and post a compensating adjustment + audit-history row (see
 * reprojectEntitlementForEmployment). Best-effort: the profile write has already committed, and the recalc
 * is idempotent + self-healing, so a hiccup here must never fail the save the admin just made. `trigger`
 * names the field that moved (recorded on the audit trail).
 */
async function recomputeEntitlement(
  s: Awaited<ReturnType<typeof requireAdmin>>,
  employmentId: string,
  trigger: string,
  /**
   * 9e2a89e9 — THE RECORD THE RECALC CANNOT ASSEMBLE FOR ITSELF.
   *
   * `gradeBefore` must be read BEFORE the write (by then `employment.grade_id` is the new grade), and
   * `changeEffectiveOn` is the movement's own effective date — the reporter's "a promotion effective
   * 1 July entered in September should read 1 July". Both are OPTIONAL and omitted by the callers that
   * genuinely have neither, whose rows then carry no grades, exactly as before this item.
   */
  record: { gradeBefore?: { gradeId: string | null }; changeEffectiveOn?: string | null } = {},
): Promise<void> {
  try {
    await reprojectEntitlementForEmployment(s, { employmentId, trigger, ...record });
  } catch {
    // non-fatal — idempotent, re-runs on the next profile trigger or policy edit.
  }
}

/**
 * 7ee0135e r2 — an Employment History correction, then the entitlement recompute it may call for. ONE owner for both
 * doors to that correction: the Employment History Edit (`editMovementEventAction`) and "Edit start date" on the
 * Benefit Effective card (`correctBenefitStartDateAction`). The grade is read BEFORE the correction writes; a
 * correction can move the grade just as the original did, and it carries its own effective date.
 */
async function saveMovementCorrection(
  s: Awaited<ReturnType<typeof requireAdmin>>,
  employmentId: string,
  correct: () => ReturnType<typeof editMovementEvent>,
): Promise<void> {
  const gradeBefore = { gradeId: await employmentGradeId(s, employmentId) };
  const result = await correct();
  if (movementNeedsEntitlementReprojection(result.behaviourKind) || (result.previousBehaviourKind && movementNeedsEntitlementReprojection(result.previousBehaviourKind)))
    await recomputeEntitlement(s, employmentId, 'movement_recorded', {
      gradeBefore,
      changeEffectiveOn: result.effectiveDate,
    });
}

/** 6522d26a — derive a TRUSTWORTHY mime type from the file's leading bytes (fail-closed: unknown → null).
 *  Same rationale as the claims action: the service allowlist checks what the file IS, not what the
 *  browser claimed. */
function sniffMime(bytes: Buffer): string | null {
  if (bytes.length >= 4 && bytes.toString('ascii', 0, 4) === '%PDF') return 'application/pdf';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  return null;
}

// ── f018ce8d — Employee document store (Documents tab) ─────────────────────────────────────────────
// All admin-only (requireAdmin). Uploads/replacements sniff the file's magic bytes (resolveDocumentUpload)
// and cross-check them against the extension before the service re-validates against the allowlist — the
// browser-declared type is never trusted. The service appends the DomainEvent for every write.

export async function uploadEmployeeDocumentAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  try {
    const title = String(formData.get('title') ?? '');
    if (!title.trim()) throw new Error('Document name / title is required.');
    const file = formData.get('file');
    if (!(file instanceof File) || file.size === 0) throw new Error('Choose a file to upload.');
    const content = Buffer.from(await file.arrayBuffer());
    const { mimeType } = resolveDocumentUpload(file.name, content); // fail-closed sniff + extension cross-check
    await addEmployeeDocument(s, {
      employmentId,
      title,
      category: String(formData.get('category') ?? '') || null,
      description: String(formData.get('description') ?? '') || null,
      fileName: file.name,
      mimeType,
      content,
    });
  } catch (e) {
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(publicErrorMessage(e))}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Document uploaded`));
}

export async function updateEmployeeDocumentMetaAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  try {
    const title = String(formData.get('title') ?? '');
    if (!title.trim()) throw new Error('Document name / title is required.');
    await updateEmployeeDocumentMeta(s, {
      documentId: String(formData.get('documentId')),
      title,
      category: String(formData.get('category') ?? '') || null,
      description: String(formData.get('description') ?? '') || null,
    });
  } catch (e) {
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(publicErrorMessage(e))}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Document updated`));
}

export async function replaceEmployeeDocumentAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  try {
    const file = formData.get('file');
    if (!(file instanceof File) || file.size === 0) throw new Error('Choose a replacement file.');
    const content = Buffer.from(await file.arrayBuffer());
    const { mimeType } = resolveDocumentUpload(file.name, content);
    await replaceEmployeeDocumentContent(s, {
      documentId: String(formData.get('documentId')),
      fileName: file.name,
      mimeType,
      content,
    });
  } catch (e) {
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(publicErrorMessage(e))}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Attachment replaced`));
}

export async function deleteEmployeeDocumentAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  try {
    await deleteEmployeeDocument(s, { documentId: String(formData.get('documentId')) });
  } catch (e) {
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(publicErrorMessage(e))}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Document deleted`));
}

export async function setEmploymentComponentAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  // 1.2.1 Fixed Transaction — the prorate Select maps inherit/yes/no → null/true/false (null = inherit the
  // catalog flag). The effective end-date and remarks are optional; an empty value is normalised to null.
  const prorateRaw = String(formData.get('prorate') ?? 'inherit');
  const prorateOverride = prorateRaw === 'yes' ? true : prorateRaw === 'no' ? false : null;
  const effectiveTo = String(formData.get('effectiveTo') ?? '').trim() || null;
  const remarks = String(formData.get('remarks') ?? '').trim() || null;
  const currency = String(formData.get('currency') ?? 'MYR').trim() || 'MYR';
  try {
    await setEmploymentPayComponent(s, {
      employmentId,
      componentId: String(formData.get('componentId')),
      amount: Number(formData.get('amount')) || 0,
      effectiveFrom: String(formData.get('effectiveFrom')),
      effectiveTo,
      currency,
      prorateOverride,
      remarks,
    });
  } catch (e) {
    // Surface the typed validation errors as localised inline messages (people.detail.dateError /
    // currencyUnsupported / amountError); any other error falls back to its raw message via the same ?error= banner.
    //
    // 2aed39d4 — THIS EDITOR WRITES THE SAME AGGREGATE AS THE FIXED TRANSACTION SCREEN and resolves its
    // OWN `people.detail.*` messages rather than reusing the `payroll.transactions.fixed.*` keys, so the
    // new overlap refusals have to be threaded through here too. Miss this and an operator saving a pay
    // component from the Personnel screen gets the service's raw English ("Pay item "A0027" already has
    // a record covering …") in the URL and on the page.
    const t = await getTranslations('people.detail');
    const msg =
      e instanceof FixedTransactionDateError
        ? t('dateError')
        : e instanceof UnsupportedFixedCurrencyError
          ? t('currencyUnsupported')
          : e instanceof FixedTransactionAmountError
            ? t('amountError')
            : e instanceof FixedTransactionOverlapError
              ? t('payComponentOverlap', { code: e.code, from: e.validFrom, to: e.validTo ?? t('payComponentOpenEnded') })
              : e instanceof FixedTransactionBackwardsError
                ? t('payComponentBackwards', { code: e.code, from: e.validFrom })
                : // a3d485f6 — the mid-month refusal. Same reason this whole ladder exists: this editor
                  // writes the SAME aggregate as the Fixed Transaction screen but resolves its OWN
                  // `people.detail.*` messages, so a refusal added in core and threaded only through
                  // payroll/transactions/fixed puts the service's raw English in the URL here.
                  e instanceof FixedTransactionMidMonthError
                  ? t('payComponentMidMonth', { code: e.code, nextFirst: e.nextFirstOfMonth })
                  : e instanceof FixedTransactionPaidError
                    ? t('payComponentClosedRun', { code: e.code, period: e.payPeriod })
                    : // 7fbcc1e0 — an employee-daily-rate pay item is one-off only; the core write guard
                      // refuses it here as on the Fixed Transaction screen, worded from payRule.errors.
                      e instanceof EmployeeDailyRateRecurringError
                      ? (await getTranslations('payRule.errors'))('EMPLOYEE_DAILY_RATE_RECURRING', { code: e.code })
                      : publicErrorMessage(e);
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(msg)}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Saved`));
}

/* r78c — transferAction (the department-only transfer) was DELETED here.
 *
 * It was an UNREFERENCED `use server` export: the Movement tab redesign (78853b97) folded the Transfer
 * card into New Event, and nothing on any page has posted to this action since. But every exported
 * `use server` function is a live RPC endpoint, and this one called transferEmployee UNTAGGED — writing
 * an `assignment.transferred` event, a MOVEMENT_EVENT_TYPE, with no movement tag, which the Employment
 * History projects as its own "Transfer" row with no movement behind it. That is the same
 * untagged-writer class as the reported Grade Change row, kept alive by an endpoint with no UI.
 *
 * Removed rather than left unreferenced, on the precedent 8ebabbf2 set when it deleted
 * setOrganisationAssignmentAction for exactly this reason. Transfer is recorded through
 * Movement → New Event → Transfer, which drives setEmploymentAssignment (carrying business unit, cost
 * centre and location) with a tagged, grouped write. */

/**
 * ADR-0054: set (or clear) an employee's Work Location, effective-dated (CLOSE+INSERT on assignment).
 *
 * r78c — routed through the MOVEMENT RECORDER. This action used to call transferEmployee directly,
 * emitting an untagged `assignment.transferred`; a Work Location change on the Attendance tab therefore
 * opened its own "Transfer" row on the Employment History with no movement behind it, and — if HR also
 * recorded a real movement that day — a second row beside it. createMovementEvent runs the same audited
 * writer inside the comparison-form dispatcher, so the leg now carries a movement tag and a groupId and
 * projects exactly ONE row.
 *
 * Three consequences of the reroute, all deliberate:
 *  · the write goes through setEmploymentAssignment, not transferEmployee — so it carries the business
 *    unit, cost centre and employment type forward (transferEmployee only ever carried a subset);
 *  · re-saving the SAME location is now a no-op instead of a fresh assignment version + event.
 *    MovementNoChangeError is swallowed to keep the save idempotent rather than surfacing an error the
 *    admin cannot act on;
 *  · an effective date BEFORE the current assignment version's valid-from is rejected by the writer
 *    (it always was on the Movement path; this screen previously bypassed that guard and inverted the
 *    dated range).
 */
export async function setLocationAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  const effectiveDate = String(formData.get('effectiveDate'));
  const locationId = (formData.get('locationId') as string) || null;
  // 1fff489c step 9 — PROVENANCE. The card posts `branch_derived` from the Confirm button on the
  // branch suggestion and `manual` from the hand-picked select. Anything else (an older cached form, a
  // forged field) is read as manual: claiming a change came from the Branch when it may not have is the
  // one direction of this that could mislead a later report.
  const source = formData.get('source') === 'branch_derived' ? 'branch_derived' : 'manual';
  try {
    await createMovementEvent(s, {
      employmentId,
      kind: 'transfer',
      effectiveDate,
      // Present-but-blank clears the location; the field is always rendered by the card.
      locationId,
    });
    // Stamped only AFTER the movement commits, and in its own event — see recordLocationSource for why
    // the provenance is not threaded through the shared assignment writer. A refused movement leaves no
    // claim behind about a change that never happened.
    await recordLocationSource(s, { employmentId, locationId, effectiveDate, source });
  } catch (e) {
    // Choosing the location the employee already has is not an error — nothing to record, nothing to say.
    if (!(e instanceof MovementNoChangeError)) {
      redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(publicErrorMessage(e))}`));
    }
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Saved`));
}

/** R17 3e8350db — set the employee's shift ARRANGEMENT (the reporter's "Shift Type"): Fixed (a default
 *  shift is required and followed every working day) or Roster (scheduled from /roster, with the backup
 *  shift covering any unrostered day). Admin-gated, real actor via the session; the writer enforces the
 *  backup-shift-required / archived-shift / no-working-pattern invariants. Localized toast on success,
 *  service message via ?error= on failure.
 *
 *  18504ca6 — the save is now EFFECTIVE-DATED. It appends a dated period to the shift-arrangement ladder
 *  instead of overwriting the previous shift, so the system can still say which shift the employee was on
 *  last month. The three date refusals carry machine-readable typed errors precisely so this action can put
 *  a LOCALIZED sentence on the screen — core throws in English for the log, the screen speaks the user's
 *  language. `date` is always passed: an ICU placeholder called without its argument throws at render. */
export async function setDefaultShiftAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  const rawType = String(formData.get('shiftType') ?? '').trim();
  const shiftType: 'fixed' | 'roster' = rawType === 'fixed' ? 'fixed' : 'roster';
  const rawShift = String(formData.get('shiftId') ?? '').trim();
  const rawEffective = String(formData.get('effectiveFrom') ?? '').trim();
  try {
    await assignEmployeeShiftDated(s, {
      employmentId,
      shiftType,
      shiftId: rawShift || null,
      effectiveFrom: rawEffective || null,
    });
  } catch (e) {
    const te = await getTranslations('people.detail');
    let message = publicErrorMessage(e);
    if (e instanceof ShiftBackInsertError) message = te('shiftBackInsertRefused', { date: e.lastEffectiveFrom });
    else if (e instanceof ShiftEffectiveBeforeStartError) message = te('shiftEffectiveBeforeStart', { date: e.startDate });
    else if (e instanceof InvalidEffectiveDateError) message = te('shiftEffectiveDateInvalid');
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(message)}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  const t = await getTranslations('people.detail');
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=${encodeURIComponent(t('defaultShiftAssigned'))}`));
}

// ae9350f2 — `terminateAction` DELETED. It was an unreferenced but LIVE `use server` RPC endpoint: no UI
// called it, but an exported server action is callable by anyone who knows its id regardless. It called
// terminateEmployment directly, so it bypassed every rule this item just built — the mandatory last working
// day and coded reason, the "not already terminated" and future-movement checks, the payroll flag, the
// single-history-row tagging, and the deferral of a future-dated termination. Exactly the finding and
// exactly the disposal r78 applied to `transferAction`: the Movement module is the one door.

/**
 * Movement tab redesign (78853b97) — the single "New Event" save. Parses the movement kind + its
 * type-specific fields and hands them to core/movement.ts createMovementEvent, which delegates to the
 * existing audited writers (so DomainEvents, RLS and downstream payroll/leave sync are all inherited).
 * The leave-entitlement recompute mirrors what the existing per-card actions already do after a grade /
 * employment-type / confirmation change (R45 7527ea5f parity — best-effort, never fails the save).
 *
 * 08913328 — the Current/After comparison screen submits the WHOLE right column, so ABSENT and BLANK must
 * stay distinguishable all the way to the dispatcher: absent = the form does not offer the field (leave it
 * alone), blank = HR cleared it. `orNull` collapses both to null, which would read as "clear the Work
 * Location" on an event type that never showed it — hence `optional` below.
 */
function parseMovementForm(formData: FormData, mode: 'create' | 'edit' = 'create') {
  const kindRaw = String(formData.get('kind') ?? '').trim();
  // 476f23ed — the type may be one of the ORGANISATION's own (Movement Settings), so this can no longer be
  // an allowlist of the built-in kinds. It is a shape check only; core/movement.ts resolves the code
  // against the tenant's catalogue inside the transaction and refuses anything unknown or switched off.
  // That keeps ONE authority for what a type means, which is the whole point of the catalogue.
  if (!kindRaw) throw new Error('Select a movement type.');
  /** absent → undefined (untouched); present-but-blank → null (explicit clear). */
  const optional = (name: string): string | null | undefined => {
    const v = formData.get(name);
    if (v == null) return undefined;
    return String(v).trim() || null;
  };
  const rawSalary = String(formData.get('basicSalary') ?? '').trim();
  // Board 3d0e6c77 — the per-day / per-hour rate; blank keeps the current rate.
  const rawRate = String(formData.get('rateAmount') ?? '').trim();
  const rawNoticeDays = String(formData.get('terminationNoticeDays') ?? '').trim();
  // ae9350f2 — the `terminationType` field is no longer parsed. The form does not post it and the
  // dispatcher would ignore it: the classification is derived from the reason code, in one place.
  const rawEmpType = String(formData.get('employmentType') ?? '').trim();
  const employmentType = EMPLOYMENT_TYPES.includes(rawEmpType as EmploymentTypeValue)
    ? (rawEmpType as EmploymentTypeValue)
    : undefined;
  return {
    kind: kindRaw as MovementKind,
    effectiveDate: String(formData.get('effectiveDate') ?? '').trim(),
    endDate: orNull(formData.get('endDate')),
    remarks: orNull(formData.get('remarks')),
    // b7b22514 — the Entity Transfer's destination company. Parsed unconditionally like every other field
    // (the form only renders the control for that one kind), and IGNORED by core/movement.ts for every
    // other kind — the check that matters is the service's, because a form field is not a permission.
    companyId: optional('companyId'),
    departmentId: optional('departmentId'),
    positionId: optional('positionId'),
    businessUnitId: optional('businessUnitId'),
    locationId: optional('locationId'),
    // gradeId: absent field = grade side untouched; present-but-blank = clear.
    gradeId: optional('gradeId'),
    employmentType,
    managerEmploymentId: optional('managerEmploymentId'),
    basicSalary: rawSalary === '' ? undefined : Number(rawSalary),
    currency: optional('currency') ?? undefined,
    payMode: optional('payMode') ?? undefined,
    paymentTerm: optional('paymentTerm') ?? undefined,
    rateAmount: rawRate === '' ? undefined : Number(rawRate.replace(/,/g, '')),
    paymentMethod: optional('paymentMethod'),
    // The flat, non-dated org columns the comparison screen now carries (Division … Category).
    ...Object.fromEntries(MOVEMENT_FLAT_FIELDS.map((f) => [f, optional(f)])),
    ...Object.fromEntries(MOVEMENT_EMPLOYMENT_PERIOD_FIELDS.map(field => [field, optional(field)])),
    // 2260a06b — the end date of the Employee Type the movement leaves the employee with (only that row renders).
    confirmationDate: optional('confirmationDate'),
    contractEndDate: optional('contractEndDate'),
    internshipEndDate: optional('internshipEndDate'),
    // ae9350f2 — the Termination movement's structured exit fields. The reason CODE is the only thing the
    // form posts for classification: core/movement.ts validates it against the built-in catalogue and
    // derives `terminationType` from it, so the two can never be submitted in contradiction.
    terminationReasonCode: optional('terminationReasonCode'),
    // Pending corrections retain omitted inputs. A present blank notice must therefore be an explicit
    // nullable clear; New Event keeps its existing blank-as-unspecified parser contract.
    terminationNoticeDays: rawNoticeDays === ''
      ? mode === 'edit' && formData.has('terminationNoticeDays') ? null : undefined
      : Number(rawNoticeDays),
    resignationDate: optional('resignationDate'),
    tenderResignationDate: optional('tenderResignationDate'),
    resignationEffectiveDate: optional('resignationEffectiveDate'),
    blacklisted: String(formData.get('blacklisted') ?? 'true') !== 'false',
    // Board ba3d0460 — the "Save this event as a record only" tick. The service honours it only when nothing differs.
    recordOnly: formData.get('recordOnly') === '1',
  };
}

/**
 * 1d58019a Step 2 (ADR-0166) — the supporting documents the New Event / Edit form posted, one file input per
 * comparison field (`document.<field>`). Empty inputs are skipped. Everything else — which fields may carry a
 * document, which require one, file type and size — is decided by core/movement.ts, which refuses the
 * movement as a whole rather than saving it without its evidence.
 */
async function parseMovementDocuments(formData: FormData): Promise<MovementDocumentUpload[]> {
  const out: MovementDocumentUpload[] = [];
  for (const [name, value] of formData.entries()) {
    if (!name.startsWith('document.') || typeof value === 'string' || value.size === 0) continue;
    out.push({
      field: name.slice('document.'.length),
      fileName: value.name,
      mimeType: value.type,
      content: Buffer.from(await value.arrayBuffer()),
    });
  }
  return out;
}

/** Board 154511c4 — the Before values of New Event's "Record history" (blank selections are left out). */
function parseHistoryBefore(formData: FormData, editing = false): Record<string, string | null> | null {
  if (!editing && formData.get('recordHistory') !== '1' && formData.get('historicalPageMode') !== '1') return null;
  const before: Record<string, string | null> = {};
  for (const field of MOVEMENT_HISTORY_FIELDS) {
    const value = String(formData.get('history.' + field) ?? '').trim();
    if (value) before[field] = value === '__clear__' && ['businessUnitId', 'positionId', 'locationId'].includes(field) ? null : value;
  }
  return before;
}

function parseHistoryDates(form: FormData): HistoryDateFacts {
  const dates: HistoryDateFacts = {};
  for (const field of MOVEMENT_HISTORY_DATE_FIELDS) {
    const before = String(form.get('historyDate.before.' + field) ?? '').trim();
    const after = String(form.get('historyDate.after.' + field) ?? '').trim();
    if (!before && after) throw new MovementHistoryError('movement_history_before_required');
    if (before) dates[field] = { before, ...(after ? { after } : {}) };
  }
  return dates;
}

function parseHistoryPay(form: FormData): HistoryPayFacts | undefined {
  const pay: HistoryPayFacts = {};
  for (const field of MOVEMENT_HISTORY_PAY_FIELDS) {
    const before = String(form.get('historyPay.before.' + field) ?? '').trim();
    const after = String(form.get('historyPay.after.' + field) ?? '').trim();
    if (!before && after) throw new MovementHistoryError('movement_history_before_required');
    if (before) pay[field] = { before, ...(after ? { after } : {}) };
  }
  return Object.keys(pay).length ? pay : undefined;
}

export async function createMovementEventAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  const historyBefore = parseHistoryBefore(formData);
  if (historyBefore) {
    try {
      await recordHistoryMovement(s, {
        employmentId,
        typeCode: String(formData.get('kind') ?? ''),
        effectiveDate: String(formData.get('effectiveDate') ?? ''),
        before: historyBefore,
        dates: parseHistoryDates(formData),
        pay: parseHistoryPay(formData),
        remarks: String(formData.get('remarks') ?? '').trim() || null,
      });
    } catch (e) {
      const labels = await getTranslations();
      const message = e instanceof MovementHistoryError
        ? movementImportIssueText(e.message, (key, fallback) => (labels.has(key) ? labels(key) : fallback))
        : await compensationErrorMessage(e);
      if (formData.get('movementPage')) throw new Error(message);
      redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(message)}`));
    }
    revalidatePath(`/admin/personnel/${employmentId}`);
    redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Saved`));
  }
  /** ae9350f2 — 'YYYY-MM' payroll periods a backdated termination lands inside. Reported, never adjusted. */
  let payrollFlagged: string[] = [];
  try {
    const p = parseMovementForm(formData);
    const res = await createMovementEvent(s, {
      employmentId, ...p, documents: await parseMovementDocuments(formData),
      // Board 4604dccc r3 — the closed-payroll confirmation box; only the two date movements read it.
      acknowledgeClosedPayroll: formData.get('acknowledgeClosedPayroll') === '1',
    }, {captureGradeBefore:true});
    if (res && 'payrollFlaggedPeriods' in res && Array.isArray(res.payrollFlaggedPeriods)) {
      payrollFlagged = res.payrollFlaggedPeriods as string[];
    }
    // Grade, employment type and the org placement all feed benefit-scheme / grade-scoped entitlement
    // resolution, and any comparison-kind movement can now move them in one submit — so recompute for the
    // whole comparison set rather than the three kinds that used to own those fields.
    // 89ea527b — groupJoinDateCorrection MUST be in this set. The Group Join Date is employment.hired_on,
    // which is what core/leave.ts's service bands and minimum-service gates read, so moving it moves leave
    // entitlement. Before this item that recompute happened because the date was edited through
    // setEmploymentInfoAction (which always recomputes); now the movement is the only writer, and omitting
    // it here would leave the employee on a stale band with no visible symptom. joinDateChange is NOT in
    // the set: join_date feeds no entitlement path (verified — its only consumers are the employeeDetail
    // projection and the Employment tab's current-company service label).
    // ae9350f2 — `termination` MUST be in this set, and the reason is symmetry rather than a new feature.
    // The leave kernel already caps a first-year a2c entitlement at `terminatedOn` (core/leave.ts's
    // serviceEnd), and the SWEEP already recomputes after every scheduled movement it applies — so a
    // termination that took effect via the cron got a recomputed entitlement while one keyed for today did
    // not, until some unrelated trigger happened to fire. Best-effort and idempotent, exactly as the other
    // kinds are. This is NOT the leave PAYOUT, which the approved plan defers to the final-settlement step.
    // 3ced1040 — `confirmation` used to be named here explicitly and is not any more: it is a comparison
    // kind now, so isComparisonKind covers it. The set is otherwise unchanged.
    // Board ba3d0460 — a record-only event changed nothing, so there is nothing to recompute.
    if (!('recordOnly' in res && res.recordOnly === true) && movementNeedsEntitlementReprojection(res.behaviourKind)) {
      // The movement's own effective date, NOT today: a promotion effective 1 July keyed in September is
      // recorded as having taken effect on 1 July. It reaches the AUDIT row only — the ledger row keeps
      // the posting date, because re-dating money is a separate decision (see the migration's header).
      await recomputeEntitlement(s, employmentId, 'movement_recorded', {
        gradeBefore: res.gradeBefore,
        changeEffectiveOn: p.effectiveDate ?? null,
      });
    }
  } catch (e) {
    if(formData.get('movementPage'))throw new Error(withBlockedRecordLink(e, await compensationErrorMessage(e)));
    // r374 (item 7dbaf677) — THROUGH THE ONE TRANSLATOR, because this path reaches `setCompensation`.
    //
    // `core/movement.ts` writes compensation whenever the pay STRUCTURE changed, not only when an amount
    // was typed: `compChanged` is true for a currency, pay-mode or payment-term move on its own, and the
    // amount it then sends is `dSalary ?? Number(cur.basicSalary)`. For an employee with no monthly basic
    // that is 0 — so a currency-only Movement on a Director paid quarterly fees raises
    // `SalaryRemarkRequiredError`, and this catch used to put it on screen as developer English in all six
    // locales. It became reachable BECAUSE this round made a zero basic ordinary.
    //
    // `PayModePeriodBoundaryError` was in the same position here and is fixed by the same line: a
    // movement's pay-mode change inherits that guard from `setCompensation` (see `editMovementEvent`).
    //
    // Everything else this writer refuses — and it refuses a great many things, each with its own
    // sentence — still reaches the screen exactly as before. The translator knows four classes and
    // forwards the rest untouched.
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(await compensationErrorMessage(e))}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  // ae9350f2 — the approved plan's promise about a backdated termination: where a payroll run has already
  // been processed past the termination date we FLAG it rather than silently adjust a completed run. The
  // termination itself is saved and correct; what needs a human is the run.
  if (payrollFlagged.length) {
    const t = await getTranslations('people.detail.movement');
    redirect(
      withTab(
        formData,
        `/admin/personnel/${employmentId}?toast=${encodeURIComponent(
          t('form.terminationPayrollFlag', { periods: payrollFlagged.join(', ') }),
        )}`,
      ),
    );
  }
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Saved`));
}

/**
 * 66a63bd6 — the Employment History Edit save. Same form, same parse; the service rolls the movement back
 * and replays it through the same writers, so the corrected event inherits every guard the New Event path
 * has. The entitlement recompute mirrors the create action: a correction can move grade, employment type
 * or the org placement just as the original did.
 */
export async function editMovementEventAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  if (formData.get('historyEdit') === '1') {
    try {
      await editEntityHistoryMovement(s, {
        employmentId,
        movementId: String(formData.get('movementId') ?? '').trim(),
        revisionId: String(formData.get('revisionId') ?? '').trim(),
        effectiveDate: String(formData.get('effectiveDate') ?? ''),
        before: parseHistoryBefore(formData, true) ?? {},
        dates: parseHistoryDates(formData),
        pay: parseHistoryPay(formData),
        remarks: orNull(formData.get('remarks')),
        reason: String(formData.get('reason') ?? ''),
      });
    } catch (e) {
      const labels = await getTranslations();
      const message = e instanceof MovementHistoryError
        ? movementImportIssueText(e.message, (key, fallback) => (labels.has(key) ? labels(key) : fallback))
        : await compensationErrorMessage(e);
      if (formData.get('movementPage')) throw new Error(message);
      redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(message)}`));
    }
    revalidatePath(`/admin/personnel/${employmentId}`);
    redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Saved`));
  }
  try {
    const p = parseMovementForm(formData, 'edit');
    await saveMovementCorrection(s, employmentId, async () => editMovementEvent(s, {
      employmentId,
      movementId: String(formData.get('movementId') ?? '').trim(),
      reason: orNull(formData.get('reason')),
      ...p,
      documents: await parseMovementDocuments(formData),
      // 646355e5 — the closed-payroll confirmation box; the service decides whether it is needed.
      acknowledgeClosedPayroll: formData.get('acknowledgeClosedPayroll') === '1',
    }));
  } catch (e) {
    if(formData.get('movementPage'))throw new Error(withEditRefusalLink(e, await compensationErrorMessage(e)));
    // r374 — the SAME translator as the create path, for the same reason and not a second one. A
    // correction is a rollback plus a REPLAY through the writer the New Event form uses, so it inherits
    // every refusal that path can raise, this one included (`editMovementEvent`'s own header says so).
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(await compensationErrorMessage(e))}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Saved`));
}

/** 7ee0135e r2 — what "Edit start date" answers. `needsClosedPayrollConfirmation`: ask HR to tick the confirmation. */
export type BenefitStartDateOutcome =
  | { status: 'saved'; message: string }
  | { status: 'refused'; message: string; needsClosedPayrollConfirmation?: true };

/**
 * 7ee0135e r2 — correct the date the CURRENT Job Grade started, from Profile > Leave > Benefit Effective. The form is
 * read for the new date, the reason and the closed-payroll confirmation; the service re-reads the event and every rule
 * (core/benefit-start-date.ts), then the same Employment History correction and entitlement recompute run as for the
 * Edit above. It answers with a value: the pop-up keeps the entries on a refusal and draws the page again itself.
 */
export async function correctBenefitStartDateAction(formData: FormData): Promise<BenefitStartDateOutcome> {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId') ?? '').trim();
  const newStartDate = String(formData.get('effectiveDate') ?? '').trim();
  const t = await getTranslations('people.detail');
  try {
    await saveMovementCorrection(s, employmentId, () => correctBenefitStartDate(s, {
      employmentId,
      movementId: String(formData.get('movementId') ?? '').trim(),
      newStartDate,
      reason: String(formData.get('reason') ?? ''),
      acknowledgeClosedPayroll: formData.get('acknowledgeClosedPayroll') === '1',
    }));
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof BenefitStartDateError) {
      return { status: 'refused', message: t(`benefitEffective.refusal.${e.code}`, { date: e.date ? formatDmy(e.date) : '' }) };
    }
    // Employment History's own closed-payroll words, in the viewer's language.
    if (e instanceof MovementClosedPayrollAcknowledgementError) {
      return {
        status: 'refused',
        message: `${t('movement.form.closedPayrollTitle', { periods: e.periods.join(', ') })} ${t('movement.form.closedPayrollBody')}`,
        needsClosedPayrollConfirmation: true,
      };
    }
    return { status: 'refused', message: withEditRefusalLink(e, await compensationErrorMessage(e)) };
  }
  return { status: 'saved', message: t('benefitEffective.saved', { date: formatDmy(newStartDate) }) };
}

/**
 * 66a63bd6 — the Employment History Delete (Rollback). The event is NOT removed from the ledger: the
 * movement stops applying, the employee's record goes back to the previous valid state, and the row stays
 * on the history marked reversed (the approved shape for decision item 9064cffb).
 */
export async function reverseMovementEventAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  // Board f3d30999 — Delete on an Information corrected line: the same Employment History Delete, behind the same
  // movement delete permission, withdrawing the correction through its owner (core/information-correction.ts).
  const informationCorrectionEventId = String(formData.get('informationCorrectionEventId') ?? '').trim();
  try {
    if (informationCorrectionEventId) {
      // The grade a deleted correction set goes back with it, as an Information-Only Correction's grade does:
      // no entitlement recalculation runs from here (ADR-0163).
      await withdrawInformationCorrection(s, { employmentId, eventId: informationCorrectionEventId, reason: String(formData.get('reason') ?? '') });
    } else {
      const gradeBefore = { gradeId: await employmentGradeId(s, employmentId) };
      const { historicalRecord } = await reverseMovementEvent(s, {
        employmentId,
        movementId: String(formData.get('movementId') ?? '').trim(),
        reason: orNull(formData.get('reason')),
        acknowledgeClosedPayroll: formData.get('acknowledgeClosedPayroll') === '1',
      });
      // A rollback moves the grade BACK, and that is a grade change worth naming. It carries no effective
      // date of its own — the reversal takes effect now — so `changeEffectiveOn` is deliberately omitted
      // and the row falls back to the posting date under the screen's one "Took effect" heading.
      // Board 8753bcbc — deleting a historical record changed no grade and no entitlement: nothing is recomputed.
      if (!historicalRecord) await recomputeEntitlement(s, employmentId, 'movement_recorded', { gradeBefore });
    }
  } catch (e) {
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(e instanceof InformationCorrectionError ? e.message : publicErrorMessage(e))}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Saved`));
}

/**
 * c063eea9 — "Correct hire details" on the Hired row. The form posts only the fields HR CHANGED (absent =
 * untouched, blank = clear) plus a mandatory reason; parseHireCorrectionForm reads the six allow-listed names
 * and nothing else, so a forged company, grade, employment type, date or salary field is never read.
 *
 * The entitlement recompute runs for the same reason a Group Join Date Correction's does: department,
 * position, business unit, cost centre and location all feed entitlement eligibility (core/org-criteria.ts),
 * so correcting them can move which entitlement applies. Best-effort and idempotent like every other caller;
 * `changeEffectiveOn` is the hire date the correction applies from.
 *
 * A refusal returns to the open form (`correctHire=1`) so HR can fix the value without re-keying the rest,
 * and goes through publicErrorMessage like every other action here (r388).
 */
export async function correctHireDetailsAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  try {
    const salary = formData.get('hireBasicSalary');
    const hireMethod=formData.get('hirePaymentMethod');
    if (salary !== null && (typeof salary !== 'string' || !/^\d{1,10}(?:\.\d{1,2})?$/.test(salary.trim()))) {
      throw Error('Enter a valid Basic Salary amount.');
    }
    const res = await correctHireDetails(s, {
      employmentId,
      changes: parseHireCorrectionForm(formData),
      hireInformation:parseHireInformationForm(formData),
      endDates: parseHireCorrectionEndDate(formData),
      basicSalary: salary === null ? undefined : Number(salary),
      paymentMethod:hireMethod===null?undefined:orNull(hireMethod) as import('@/lib/payment-methods').PaymentMethod|null,
      reason: orNull(formData.get('reason')),
    });
    await recomputeEntitlement(s, employmentId, 'hire_corrected', { changeEffectiveOn: res.hiredOn });
  } catch (e) {
    if(formData.get('movementPage'))throw new Error(publicErrorMessage(e));
    redirect(
      withTab(
        formData,
        `/admin/personnel/${employmentId}?correctHire=1&error=${encodeURIComponent(publicErrorMessage(e))}`,
      ),
    );
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Saved`));
}

/** Board 8f959c7a — the Direct Superior card's typed save outcome. The card renders it beside Save; the
 * action never redirects, so a confirmed save does not wait on a re-render of the whole personnel page. */
export type DirectSuperiorSaveOutcome =
  | { status: 'idle' }
  | { status: 'saved' | 'refused'; message: string; submissionId: string;
      current?: { employmentId: string; label: string } | null };

/** Employment delegates dated reassignment and correction to their canonical owners. */
export async function setDirectSuperiorAction(_previous: DirectSuperiorSaveOutcome, formData: FormData): Promise<DirectSuperiorSaveOutcome> {
  const session = await requireAdmin();
  const employmentId = String(formData.get('employmentId') ?? '');
  const submissionId = String(formData.get('submissionId') ?? '');
  const mode = formData.get('superiorChangeMode');
  const superior = formData.get('superiorEmploymentId');
  const reason = String(formData.get('reason') ?? '').trim();
  const t = await getTranslations('people.detail');
  const managerEmploymentId = typeof superior === 'string' ? superior.trim() || null : null;
  const effectiveDate = String(formData.get('effectiveDate') ?? '').trim();
  try {
    if (typeof superior !== 'string' || (mode !== 'amend' && mode !== 'movement')) {
      throw new DirectSuperiorFormRefusal(t('directSuperiorChooseMode'));
    }
    if (!reason || reason.length > 200) throw new DirectSuperiorFormRefusal(t('directSuperiorReasonRequired'));
    if (mode === 'amend') {
      await amendDirectSuperior(session, {
        employmentId, managerEmploymentId, reason,
        expectedLineId: String(formData.get('currentLineId') ?? '').trim() || null,
      });
    } else {
      if (!isCalendarDate(effectiveDate)) throw new DirectSuperiorFormRefusal(t('directSuperiorDateRequired'));
      await createMovementEvent(session, { employmentId, managerEmploymentId, effectiveDate, remarks: reason,
        kind: 'reportingLineChange' });
    }
  } catch (error) {
    unstable_rethrow(error);
    return { status: 'refused', submissionId, message: directSuperiorRefusalText(error, t, managerEmploymentId === employmentId) };
  }
  // The write is committed. Everything below only describes it; a failed read must not turn a saved
  // change into "failed" (which would invite a second save), so it degrades to the plain confirmation.
  let current: { employmentId: string; label: string } | null | undefined;
  try {
    const line = (await reportingLinesFor(session, employmentId)).managers.find(m => m.lineType === 'administrative');
    current = line ? { employmentId: line.employmentId, label: line.employeeCode ? `${line.employeeCode} – ${line.name}` : line.name } : null;
  } catch { current = undefined; }
  const message = mode === 'movement'
    ? t('directSuperiorSavedFrom', { date: formatDmy(effectiveDate) })
    : t('directSuperiorSavedAmend');
  return { status: 'saved', submissionId, message, ...(current !== undefined ? { current } : {}) };
}

class DirectSuperiorFormRefusal extends Error {}

/** Board 8f959c7a r2 — correct one Direct Superior period from the card (Edit, clear its end date, or Remove).
 * Same typed outcome as the card's Save: a refusal is answered beside the button with the entries kept, and the
 * page refreshes in the background after a saved correction. The service owns every rule and permission. */
export async function correctDirectSuperiorPeriodAction(_previous: DirectSuperiorSaveOutcome, formData: FormData): Promise<DirectSuperiorSaveOutcome> {
  const session = await requireAdmin();
  const t = await getTranslations('people.detail');
  const submissionId = String(formData.get('submissionId') ?? '');
  const employmentId = String(formData.get('employmentId') ?? '');
  const operation = formData.get('periodOperation');
  const reason = String(formData.get('reason') ?? '').trim();
  const managerEmploymentId = String(formData.get('superiorEmploymentId') ?? '').trim();
  try {
    if (operation !== 'edit' && operation !== 'remove') throw new DirectSuperiorFormRefusal(t('directSuperiorChooseMode'));
    if (!reason || reason.length > 200) throw new DirectSuperiorFormRefusal(t('directSuperiorReasonRequired'));
    const common = { employmentId, reason, revision: String(formData.get('periodRevision') ?? ''),
      lineId: String(formData.get('periodLineId') ?? '') };
    if (operation === 'remove') {
      await correctDirectSuperiorPeriod(session, { ...common, operation });
    } else {
      const validFrom = String(formData.get('validFrom') ?? '').trim();
      const validToInclusive = String(formData.get('validToInclusive') ?? '').trim() || null;
      if (!managerEmploymentId) throw new DirectSuperiorFormRefusal(t('directSuperiorPeriodSuperiorRequired'));
      if (!isCalendarDate(validFrom) || (validToInclusive !== null && !isCalendarDate(validToInclusive))) {
        throw new DirectSuperiorFormRefusal(t('directSuperiorDateRequired'));
      }
      await correctDirectSuperiorPeriod(session, { ...common, operation, managerEmploymentId, validFrom, validToInclusive });
    }
  } catch (error) {
    unstable_rethrow(error);
    return { status: 'refused', submissionId, message: directSuperiorRefusalText(error, t, managerEmploymentId === employmentId) };
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  return { status: 'saved', submissionId, message: t(operation === 'remove' ? 'directSuperiorPeriodRemoved' : 'directSuperiorPeriodSaved') };
}

/** Plain sentences for the refusals HR can act on; database errors keep their reference sentence. */
function directSuperiorRefusalText(error: unknown, t: (key: string, values?: Record<string, string>) => string, self: boolean): string {
  if (error instanceof DirectSuperiorFormRefusal) return error.message;
  if (error instanceof DirectSuperiorAlreadySavedError) return t('directSuperiorAlreadySaved', { date: formatDmy(error.effectiveDate) });
  if (error instanceof DirectSuperiorUnchangedError || error instanceof MovementNoChangeError) return t('directSuperiorAlreadyCurrent');
  if (error instanceof ReportingCycleError) return t(self ? 'directSuperiorSelf' : 'directSuperiorCycle');
  return publicErrorMessage(error);
}

/** Hierarchy Management (ADR-0052): create an approval delegation FROM this employment (the delegator
 *  going on leave) TO a stand-in delegate, windowed by valid-from/valid-to. Reuses setReportingLine with
 *  lineType 'delegate' — inheriting the bitemporal window, supersede, events, and RLS. */
export async function addDelegationAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  try {
    await setReportingLine(s, {
      subordinateEmploymentId: employmentId, // the delegator
      managerEmploymentId: String(formData.get('delegateEmploymentId')), // the stand-in
      lineType: 'delegate',
      validFrom: String(formData.get('validFrom')),
      validTo: String(formData.get('validTo') ?? '').trim() || null,
    });
  } catch (e) {
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(publicErrorMessage(e))}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Saved`));
}

/** End an active delegation early (ADR-0052) — reuses endReportingLine (events + RLS). */
export async function endDelegationAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  try {
    await endReportingLine(s, {
      reportingLineId: String(formData.get('reportingLineId')),
      endDate: String(formData.get('endDate')),
    });
  } catch (e) {
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(publicErrorMessage(e))}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Saved`));
}

/**
 * EVERY TYPED REFUSAL THE COMPENSATION WRITERS RAISE, AS A SENTENCE HR CAN ACT ON. One translator.
 *
 * ADR-0078 put the first one here: a pay-mode change off a period boundary throws a typed error so the
 * toast is not raw English for the one rule an admin will actually hit.
 *
 * r374 (item 7dbaf677) — THE OTHER THREE, for the same reason. This function used to translate exactly
 * one error and return `(e as Error).message` for everything else, so `SalaryRemarkRequiredError` (live
 * since r369) reached the Personnel screen as a paragraph of English written for a developer, in all six
 * locales. This round makes the amount optional on both salary forms, which turns that refusal from a
 * theoretical one into the one HR will actually meet.
 *
 * ⚠️ IT WAS CALLED `payModeErrorMessage`, AND THE NAME HAD BECOME A LIE — it covers four refusals, not
 * one rule. Renamed rather than left, because the next round reading the old name would add a SECOND
 * mapper beside it, and two translators for one set of errors are two sentences that can disagree
 * (CLAUDE.md §1: one authoritative owner; §8: prose outlives the kernel).
 *
 * WHAT IT DOES NOT CLAIM, so that routing another caller through it is a safe act and not a widening:
 * it translates these five typed classes and NOTHING else. Every other refusal on every path that calls
 * it — and the movement writers raise dozens, each with its own English prose — still falls through to
 * `(e as Error).message` exactly as it does today. Adding a caller adds coverage for these five and
 * changes nothing about the rest.
 *
 * CALLERS (r374): the two salary forms (`setCompensationAction`, `editCompensationAction`) and the two
 * movement writers that reach `setCompensation` (`createMovementEventAction`, `editMovementEventAction`
 * — see the note on the latter). `reverseMovementEventAction` is DELIBERATELY NOT routed: its
 * compensation leg is `supersedeCompensation`, which raises none of these, and wiring it would imply a
 * reachability that does not exist.
 *
 * MATCHED BY `instanceof` **OR** BY `name`. The `name` arm is not belt-and-braces: these classes are
 * declared in `core/comp.ts`, and an error that crosses a module boundary a bundler duplicated fails
 * `instanceof` while keeping its name. The original pay-mode arm already did this.
 */
async function compensationErrorMessage(e: unknown): Promise<string> {
  const name = (e as Error)?.name;
  if (e instanceof PayModePeriodBoundaryError || name === 'PayModePeriodBoundaryError') {
    const t = await getTranslations('people.detail');
    return t('payModeBoundaryError');
  }
  if (e instanceof SalaryRemarkRequiredError || name === 'SalaryRemarkRequiredError') {
    const t = await getTranslations('people.detail');
    return t('salaryRemarkRequiredError');
  }
  if (e instanceof NegativeSalaryAmountError || name === 'NegativeSalaryAmountError') {
    const t = await getTranslations('people.detail');
    return t('salaryNegativeError');
  }
  if (e instanceof NonFiniteSalaryAmountError || name === 'NonFiniteSalaryAmountError') {
    const t = await getTranslations('people.detail');
    return t('salaryNotANumberError');
  }
  // 03877e — the date HR has to move past, in the same DD-Mon-YYYY form the date fields show.
  if (e instanceof SalaryBeforeCurrentRecordError || name === 'SalaryBeforeCurrentRecordError') {
    const t = await getTranslations('people.detail');
    return t('salaryBeforeCurrentRecordError', { date: formatDmy((e as SalaryBeforeCurrentRecordError).currentStart) });
  }
  // Board 43b22d5e — an ACTIVE Information corrected event records another company before its date: name the event,
  // the correction, its date and that company. Deleted corrections never reach here (core/movement-history.ts).
  const conflict = correctionConflictSource(e);
  if (conflict) {
    const t = await getTranslations('people.detail');
    const fields = await getTranslations('people.informationCorrection.fields');
    const event = movementKindLabel(conflict.movementType.code, conflict.movementType.label, t as unknown as Parameters<typeof movementKindLabel>[2]);
    const fieldLabel = (field: string) => typeof fields.has !== 'function' || fields.has(field as 'departmentId') ? fields(field as 'departmentId') : field;
    return correctionCompanyConflictMessage(conflict, event,
      t as unknown as Parameters<typeof correctionCompanyConflictMessage>[2], fieldLabel, (date) => formatDmy(date));
  }
  // Board eb01800b — a later assignment record blocks the date: name it (what, its date, what it changed).
  const blocked = assignmentBlockedSource(e);
  if (blocked) {
    const t = await getTranslations('people.detail');
    const fields = await getTranslations('people.informationCorrection.fields');
    return assignmentBlockedMessage(blocked.source, blocked.date, t as unknown as Parameters<typeof assignmentBlockedMessage>[2],
      (field) => fields(field as 'departmentId'), (date) => formatDmy(date));
  }
  // Board 2f9404ea — a later reporting line blocks the termination: name each record (whose line, what created it,
  // its Effective Date). Another employee's ID and name arrive only when this actor may view them.
  const lines = reportingLineBlockedSource(e);
  if (lines) {
    const t = await getTranslations('people.detail');
    return reportingLineBlockedMessage(lines.blockers, lines.date, t as unknown as Parameters<typeof reportingLineBlockedMessage>[2],
      (date) => formatDmy(date), lines.total);
  }
  // Board 43b22d5e — any other movement-history refusal is a code: show its sentence, never the code.
  // The refusal's message IS its code (core/movement-history.ts); movementImportIssueText turns a known code into its
  // sentence and an unknown one into the generic refusal, so the code itself never reaches HR.
  const historyCode = e instanceof MovementHistoryError ? e.message
    : name === 'MovementHistoryError' ? String((e as { message?: unknown }).message ?? '') : null;
  if (historyCode !== null) {
    const labels = await getTranslations();
    const has = (key: string) => typeof (labels as { has?: (key: string) => boolean }).has !== 'function' || (labels as unknown as { has: (key: string) => boolean }).has(key);
    return movementImportIssueText(historyCode, (key, fallback) => (has(key) ? labels(key as never) : fallback));
  }
  return publicErrorMessage(e);
}
/** Board 43b22d5e — the named correction behind a CorrectionCompanyConflictError. */
function correctionConflictSource(e: unknown) {
  if (!(e instanceof CorrectionCompanyConflictError) && (e as Error)?.name !== 'CorrectionCompanyConflictError') return null;
  const error = e as CorrectionCompanyConflictError;
  return error.correction ? { movementDate: error.movementDate, movementType: error.movementType, correction: error.correction } : null;
}
/** The named lines behind a ReportingLineAfterTerminationError, when the writer resolved them. */
function reportingLineBlockedSource(e: unknown) {
  if (!(e instanceof ReportingLineAfterTerminationError) && (e as Error)?.name !== 'ReportingLineAfterTerminationError') return null;
  const error = e as ReportingLineAfterTerminationError;
  return error.blockers?.length ? { blockers: error.blockers, date: error.terminationDate, total: error.total ?? error.blockers.length } : null;
}
/** The named record behind an AssignmentBeforeCurrentStartError, when the writer resolved one. */
function assignmentBlockedSource(e: unknown) {
  if (!(e instanceof AssignmentBeforeCurrentStartError) && (e as Error)?.name !== 'AssignmentBeforeCurrentStartError') return null;
  const error = e as AssignmentBeforeCurrentStartError;
  return error.source ? { source: error.source, date: error.effectiveDate ?? error.currentStart } : null;
}
/** The inline New Event refusal: the ONE translator's message, plus a link to the line of a named correction,
 *  mapping or untagged record (board eb01800b). Not a second translator — it only marks the translated text. */
function withBlockedRecordLink(e: unknown, message: string): string {
  const conflict = correctionConflictSource(e);
  if (conflict) return withCorrectionConflictLink(conflict, message);
  const blocked = assignmentBlockedSource(e);
  if (blocked) return blocked.source.kind !== 'movement' ? withMovementRecordMarker(message, blocked.source.versionId) : message;
  return withReportingLineLink(e, message);
}
/** Board 2f9404ea — the link to the first blocking reporting line (own Movement row, Direct Superior card, or the
 *  other employee's Employment History when this actor may view them). Used by New Event and by Edit. */
function withReportingLineLink(e: unknown, message: string): string {
  const lines = reportingLineBlockedSource(e);
  return lines ? withReportingLineBlockedLink(message, lines.blockers) : message;
}
/** Board 43b22d5e — "Go to this record" on the conflicting correction's Employment History line, when it has one.
 *  Board 87938611 — the correction's own Edit and Delete instead, when the correction allows either (the refusal
 *  text adds the viewer's permission), so HR can fix it in one step. */
function withCorrectionConflictLink(conflict: NonNullable<ReturnType<typeof correctionConflictSource>>, message: string): string {
  const actions = conflict.correction.actions;
  if (actions && (actions.edit || actions.delete)) return withMovementRefusalLink(message, { kind: 'correction', id: actions.eventId, effectiveOn: actions.effectiveOn, edit: actions.edit, delete: actions.delete, versionId: conflict.correction.versionId });
  return conflict.correction.versionId ? withMovementRecordMarker(message, conflict.correction.versionId) : message;
}
/** Board 43b22d5e — the inline Edit refusal: a conflicting correction's line, else the reporting line (2f9404ea). */
function withEditRefusalLink(e: unknown, message: string): string {
  const conflict = correctionConflictSource(e);
  return conflict ? withCorrectionConflictLink(conflict, message) : withReportingLineLink(e, message);
}

/** Salary Add and Edit share an explicit recording choice. The canonical composite command saves salary,
 * payment method and date atomically. Older posts keep their original native owner for compatibility. */
async function applySalaryRecordingChoice(s:Awaited<ReturnType<typeof requireAdmin>>,formData:FormData){
 const mode=String(formData.get('salaryRecordingChoice')??'') as SalaryRecordingChoice;
 const payMode=String(formData.get('payMode')??'').trim(),rate=String(formData.get('rateAmount')??'').trim();
 return recordPersonnelSalary(s,{
  employmentId:String(formData.get('employmentId')),choice:mode,effectiveDate:String(formData.get('effectiveFrom')??'').trim(),
  basicSalary:Number(String(formData.get('basicSalary')??'').trim()),
  ...(formData.has('paymentMethod')?{paymentMethod:(String(formData.get('paymentMethod')??'').trim()||null) as PaymentMethod|null}:{}),
  eventType:String(formData.get('salaryMovementType')??'').trim()||undefined,movementId:String(formData.get('salaryMovementId')??'').trim()||undefined,
  sourceCompensationId:String(formData.get('compensationId')??'').trim()||undefined,currency:String(formData.get('currency')??'').trim()||undefined,
  payMode:payMode||undefined,paymentTerm:String(formData.get('paymentTerm')??'').trim()||undefined,rateAmount:payMode?(rate?Number(rate):null):undefined,
  remarks:String(formData.get('remarks')??'').trim()||undefined,reason:String(formData.get('salaryRecordingReason')??'').trim()||undefined,
 });
}

export async function setCompensationAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  try {
    if(formData.has('salaryRecordingChoice'))await applySalaryRecordingChoice(s,formData);
    else {
    // ADR-0078 — the salary structure rides the same revision form. The three fields are always posted by
    // the redesigned form; older/partial posts (absent keys) fall through to the service's carry-forward.
    const payModeRaw = String(formData.get('payMode') ?? '').trim();
    const paymentTermRaw = String(formData.get('paymentTerm') ?? '').trim();
    const rateRaw = String(formData.get('rateAmount') ?? '').trim();
    // 297ae65a — the salary currency (ISO 4217 code from the searchable select). An empty/absent value
    // falls through to the service's carry-forward (keeps the prior record's currency; MYR for a first
    // record), so a cleared select can never blank the stored currency.
    const currencyRaw = String(formData.get('currency') ?? '').trim();
    await setCompensation(s, {
      employmentId,
      // r374 (item 7dbaf677) — A BLANK OR ABSENT AMOUNT IS ZERO HERE, and that is already right:
      // `Number(null)` and `Number('')` are both 0, and `setCompensation` ALWAYS writes a new row, so
      // there is no "untouched" case for it to be confused with (unlike the edit action below, which
      // had to be changed). `setCompensation` then requires a remark for a zero. Nothing to do but say
      // so, because dropping `required` from the form made this line load-bearing.
      basicSalary: Number(formData.get('basicSalary')),
      currency: currencyRaw || undefined,
      // Allowance is no longer maintained on the Basic Salary screen (feedback 87c82b18) — allowances
      // belong to Pay Components. Omitting it CARRIES the existing figure forward (never wipes it).
      remarks: String(formData.get('remarks') ?? '').trim() || undefined,
      payMode: payModeRaw || undefined,
      paymentTerm: paymentTermRaw || undefined,
      // A posted-but-empty rate on a non-monthly mode must NOT silently carry the old rate forward — the
      // admin cleared it, so pass null and let the service validate the mode/rate pair.
      rateAmount: payModeRaw ? (rateRaw !== '' ? Number(rateRaw) : null) : undefined,
      effectiveFrom: String(formData.get('effectiveFrom')),
      // r78c — the Basic Salary screen KEEPS its own writer (see the note above the action) but no longer
      // writes an untagged `compensation.set`. The tag names the same kind the projection already fell
      // back to, so the row's label is unchanged; what it adds is a groupId, so the leg is correlated
      // rather than loose, and every projected event this screen emits is accounted for.
      movement: { type: 'salaryAdjustment', groupId: randomUUID() },
    });
    }
  } catch (e) {
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(await compensationErrorMessage(e))}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Saved`));
}

/**
 * Edit Salary Record (feedback 87c82b18, flow #4; widened for 7c7c2f80). Corrects the basic salary,
 * remarks and/or EFFECTIVE DATE of an existing OPEN salary row (latest active or future-effective).
 * The service enforces immutability of historical rows, the no-overlap and closed-payroll-period rules
 * for date moves, and appends the compensation.updated audit event; the screen re-derives
 * increment/status.
 */
export async function editCompensationAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  try {
    if(formData.has('salaryRecordingChoice'))await applySalaryRecordingChoice(s,formData);
    else {
    const rawBasic = formData.get('basicSalary');
    const rawBasicStr = String(rawBasic ?? '').trim();
    const rawFrom = String(formData.get('effectiveFrom') ?? '').trim();
    // ADR-0078 — the edit form posts the pay structure too; the service records only real changes and
    // enforces the period-boundary + processed-period rules on a pay-mode change.
    const payModeRaw = String(formData.get('payMode') ?? '').trim();
    const paymentTermRaw = String(formData.get('paymentTerm') ?? '').trim();
    const rateRaw = String(formData.get('rateAmount') ?? '').trim();
    // 297ae65a — currency rides the edit form too; empty ⇒ untouched (the service records only real changes).
    const currencyRaw = String(formData.get('currency') ?? '').trim();
    await updateCompensation(s, {
      compensationId: String(formData.get('compensationId')),
      employmentId,
      // r374 (item 7dbaf677) — A POSTED-BUT-BLANK AMOUNT IS AN EXPLICIT ZERO, NOT "UNTOUCHED".
      //
      // It used to branch on the trimmed STRING being empty and send `undefined` for a blank, and
      // `undefined` means UNTOUCHED to the service. (The old expression is deliberately not quoted
      // verbatim here: the guard in test/r374-no-basic-salary-forms.test.ts §2 asserts this file does
      // not contain it, and a comment is source too — CLAUDE.md §8.) That was harmless only while the
      // input carried `required`. With
      // `required` dropped from the edit form, clearing the box would have silently kept the old
      // amount here while meaning zero on the Add form — the same gesture, two answers.
      //
      // THE DISCRIMINATOR IS THE KEY'S PRESENCE, NOT THE VALUE'S EMPTINESS (CLAUDE.md §8). The edit
      // form always posts this field (its `defaultValue` is the stored amount), so a blank from it can
      // only be a deliberate clear; an ABSENT key is a different caller entirely and still means
      // untouched. `Number('')` is 0, so a cleared box lands as 0 and `updateCompensation` then
      // requires a remark on the resulting row.
      basicSalary: rawBasic !== null ? Number(rawBasicStr) : undefined,
      currency: currencyRaw || undefined,
      // Remarks always submitted (possibly empty → cleared to NULL).
      remarks: String(formData.get('remarks') ?? '').trim() || null,
      payMode: payModeRaw || undefined,
      paymentTerm: paymentTermRaw || undefined,
      // Cleared rate posts as null (the service rejects a null rate on a daily/hourly row).
      rateAmount: payModeRaw ? (rateRaw !== '' ? Number(rateRaw) : null) : undefined,
      // Effective date (7c7c2f80): submitted by the edit form; the service no-ops when unchanged.
      validFrom: rawFrom !== '' ? rawFrom : undefined,
    });
    }
  } catch (e) {
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(await compensationErrorMessage(e))}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Saved`));
}

/**
 * Delete Salary Record (7c7c2f80) — SOFT delete via supersedeCompensation: the row is hidden from the
 * screen and from payroll resolution (the previous record reopens), never physically erased, so a
 * closed payslip's justification survives for audit. The service (and the 0277 DB trigger) refuse when
 * the record's window overlaps a CLOSED payroll run for this employee. Confirmation-gated in the UI.
 */
export async function supersedeCompensationAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  try {
    await supersedeCompensation(s, {
      compensationId: String(formData.get('compensationId')),
      employmentId,
    });
  } catch (e) {
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(publicErrorMessage(e))}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Saved`));
}

/** Normalise a text form field to `string | null` (empty → null). */
const orNull = (v: FormDataEntryValue | null): string | null => {
  const s = String(v ?? '').trim();
  return s === '' ? null : s;
};

/**
 * 420ebab5 part two — the WRITE half of the Personal Details card, with no session lookup, no
 * `revalidatePath` and no redirect.
 *
 * It exists so that the card's own action (below) and the Profile tab's consolidated "Save Changes"
 * (`saveProfileTabAction`) reach the SAME services with the SAME payload, instead of the consolidated save
 * growing its own copy that could drift. Effective dating (ADR-0001/0003) is why a consolidated save must
 * not become one blanket write: each card still calls its own service, in order, and the services still
 * close-and-insert rather than update in place.
 */
async function applyPersonSection(
  s: Awaited<ReturnType<typeof requireAdmin>>,
  formData: FormData,
): Promise<void> {
  const employmentId = String(formData.get('employmentId'));
  await updatePerson(s, {
    personId: String(formData.get('personId')),
    fullName: String(formData.get('fullName') ?? ''),
    primaryEmail: String(formData.get('primaryEmail') ?? ''),
    phone: (formData.get('phone') as string) || null,
    // b4682879 Personal Details — new independent name parts + PDPA-sensitive demographics.
    // 8c284478 — Salutation (catalog-backed dropdown before Full Name; blank allowed → null).
    salutation: orNull(formData.get('salutation')),
    firstName: orNull(formData.get('firstName')),
    lastName: orNull(formData.get('lastName')),
    preferredName: orNull(formData.get('preferredName')),
    religion: orNull(formData.get('religion')),
    race: orNull(formData.get('race')),
    nationality: orNull(formData.get('nationality')),
  });
  // Employee ID (feedback 38668d9b): HR keys/corrects the company's real staff ID on the identity card.
  // The service validates + tenant-uniqueness-checks and no-ops when unchanged (no spurious event).
  await setEmployeeCode(s, {
    employmentId,
    employeeCode: String(formData.get('employeeCode') ?? ''),
  });
  // Item 52a30630 — Holiday Calendar RELOCATED to the Attendance tab (setEmploymentHolidayCalendarAction)
  // and Grade RELOCATED to the Leave tab (setEmploymentGradeAction). Their selects no longer live on this
  // Personal Details form, so the previously-unconditional writes here are DELETED: keeping them would read
  // the now-absent fields as null/'' and WIPE both employment columns on every Personal Details save. The
  // two target-tab forms own those writes now.
}

export async function setPersonAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  try {
    await applyPersonSection(s, formData);
  } catch (e) {
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(publicErrorMessage(e))}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Saved`));
}

/** Old open tabs must use the dated workflow rather than changing the legacy fallback. */
export async function setEmploymentHolidayCalendarAction(formData: FormData) {
  await requireAdmin();
  const id=encodeURIComponent(String(formData.get('employmentId')??''));
  redirect(`/admin/personnel/${id}?tab=attendance#section-holiday-calendar`);
}

/**
 * f513ec02 — the WRITE half of the Schedule Group card (see `applyStatutorySection` for the pattern).
 *
 * ⚠️ BLANK IS A VALUE HERE, NOT AN ABSENCE, and that distinction is the whole control. The select's first
 * option posts `''`, which means "this employee has NO Schedule Group — resolve their rules from the shift
 * exactly as before"; a named group posts its id. Feedback 57840a6e is the recorded cost of collapsing a
 * tri-state on THIS FILE'S OWN screen: the Others Statutory control was a checkbox, an untouched card
 * saved for some other reason read as an explicit "No", and employees were silently pinned out of the HRD
 * Corp levy. The shape that prevents it is the same one used here — a select whose blank option carries a
 * real meaning, mapped once, at one place, rather than derived from whether a field arrived.
 *
 * `|| null` therefore maps BOTH '' and a missing field to null, which is the same answer for a different
 * reason: the card always mounts the select, so a missing field can only mean a caller that is not this
 * card, and "no group" is the safe reading for it. The service treats null as "take them out of the
 * group", never refuses it, and appends nothing when the value has not moved.
 */
/**
 * 44bc1c33 — the Card / Clocking ID card on the Attendance tab.
 *
 * ABSENT IS NOT BLANK, the same rule every section here follows: a form that does not post the field at
 * all leaves the card alone, while a posted-but-empty field CLEARS it (which returns the employee to being
 * matched by their Employee ID / IC, not to having no attendance). `setEmploymentCardId` owns the
 * collision refusal; nothing is decided here.
 */
async function applyCardIdSection(
  s: Awaited<ReturnType<typeof requireAdmin>>,
  formData: FormData,
): Promise<void> {
  if (!formData.has('cardId')) return;
  const raw = String(formData.get('cardId') ?? '').trim();
  await setEmploymentCardId(s, {
    employmentId: String(formData.get('employmentId')),
    cardId: raw === '' ? null : raw,
  });
}

async function applyScheduleGroupSection(
  s: Awaited<ReturnType<typeof requireAdmin>>,
  formData: FormData,
): Promise<void> {
  await setEmploymentScheduleGroup(s, {
    employmentId: String(formData.get('employmentId')),
    attendanceRuleId: (formData.get('attendanceRuleId') as string) || null,
  });
}

/**
 * f513ec02 — save ONLY the Schedule Group. Its own thin partial-save action beside the Holiday Calendar's,
 * for the same reason that one exists: HTML forms cannot span the tab panels and a card that shares a form
 * with its neighbour can wipe the neighbour's column. The refusal the service can raise
 * (ShiftNotInScheduleGroupError — the group does not allow the shift this employee is already on) reaches
 * the screen through the same `?error=` redirect every sibling action uses, message and allowed-shift list
 * intact.
 */
/**
 * 44bc1c33 — save ONLY the Card / Clocking ID. Its own thin partial-save action beside the Schedule
 * Group's and the Holiday Calendar's, for the same reason those exist: HTML forms cannot span the tab
 * panels, and a card sharing a form with its neighbour can wipe the neighbour's column.
 *
 * The refusal the service can raise (CardIdInUseError — the number already identifies somebody else, by
 * card, employee code or IC) reaches the screen through the same `?error=` redirect every sibling uses,
 * with the holder's NAME intact, because "that card is taken" without saying by whom is unactionable.
 */
export async function saveCardIdFieldAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  try {
    await applyCardIdSection(s, formData);
  } catch (e) {
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(publicErrorMessage(e))}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}`));
}

export async function setEmploymentScheduleGroupAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  try {
    await applyScheduleGroupSection(s, formData);
  } catch (e) {
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(publicErrorMessage(e))}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Saved`));
}

/* r78c — setEmploymentGradeAction (item 52a30630) was DELETED here. This is the writer the reporter's
 * duplicate row came from.
 *
 * It was the Leave tab's one-field Job Grade save, calling setEmploymentGrade directly. That service
 * emits `employment.grade.changed`, a MOVEMENT_EVENT_TYPE, and this caller emitted it with NO movement
 * tag — so core/movement.ts fell back to `kind: 'gradeChange'` and projected a SECOND Employment History
 * row, "Grade Change", beside the Promotion that carried the same grade change as a tagged leg. One
 * movement, two rows. 8ebabbf2 recorded the caveat in-code when it made the Employment tab view-only;
 * this item closes it.
 *
 * Job Grade now changes ONLY through Movement → New Event (Promotion / Demotion / Organisation
 * Assignment Change), whose comparison writer tags the grade leg with the movement's groupId. The Leave
 * tab still SHOWS the grade — it drives grade-scoped leave entitlement, so the number belongs on that
 * screen — but read-only, with a link to Movement.
 *
 * The action is deleted rather than left unreferenced for the reason 8ebabbf2 gave: every exported
 * `use server` function is a live RPC endpoint, so an unreferenced one is still a fully working untagged
 * writer callable by anything that knows its id.
 *
 * R45 7527ea5f parity is preserved: this action's grade-change entitlement recompute is already covered
 * on the Movement path — createMovementEventAction recomputes for every comparison kind, which is every
 * kind that can move a grade. */

/**
 * b4682879 Contact & Address — instant-write of the structured home address + personal email + phone via
 * the same one writer (updatePerson). fullName is carried through as a hidden field (updatePerson keeps
 * name/email notNull), so saving contact info never wipes the identity.
 *
 * 3a25f5ee — the single structured address is now TWO independent blocks: Permanent + Correspondence (7
 * fields each). The legacy addressLine1..country columns are no longer written here (retained for rollback,
 * left unchanged since updatePerson only touches fields present on the payload). `addressCopyVia` is an
 * optional provenance marker set by the "Same as Permanent Address" client island — recorded on the audit
 * event as HOW the save happened, never any address VALUE (PDPA).
 */
async function applyContactAddressSection(
  s: Awaited<ReturnType<typeof requireAdmin>>,
  formData: FormData,
): Promise<void> {
  const via = String(formData.get('addressCopyVia') ?? '') === 'copy-permanent' ? 'copy-permanent' : undefined;
  await updatePerson(s, {
    personId: String(formData.get('personId')),
    fullName: String(formData.get('fullName') ?? ''),
    primaryEmail: String(formData.get('primaryEmail') ?? ''),
    phone: orNull(formData.get('phone')),
    // bf953339 — `phone` IS the Mobile Phone Number (label-only rename); homePhone joins it in Contact &
    // Address, and the Correspondence block carries its OWN mobile/home pair. All three are presence-gated
    // profile fields (like personalEmail), so sibling forms that omit them can never clobber them.
    homePhone: orNull(formData.get('homePhone')),
    correspondenceMobilePhone: orNull(formData.get('correspondenceMobilePhone')),
    correspondenceHomePhone: orNull(formData.get('correspondenceHomePhone')),
    personalEmail: orNull(formData.get('personalEmail')),
    via,
    permanentAddressLine1: orNull(formData.get('permanentAddressLine1')),
    permanentAddressLine2: orNull(formData.get('permanentAddressLine2')),
    permanentAddressLine3: orNull(formData.get('permanentAddressLine3')),
    permanentPostcode: orNull(formData.get('permanentPostcode')),
    permanentCity: orNull(formData.get('permanentCity')),
    permanentState: orNull(formData.get('permanentState')),
    permanentCountry: orNull(formData.get('permanentCountry')),
    correspondenceAddressLine1: orNull(formData.get('correspondenceAddressLine1')),
    correspondenceAddressLine2: orNull(formData.get('correspondenceAddressLine2')),
    correspondenceAddressLine3: orNull(formData.get('correspondenceAddressLine3')),
    correspondencePostcode: orNull(formData.get('correspondencePostcode')),
    correspondenceCity: orNull(formData.get('correspondenceCity')),
    correspondenceState: orNull(formData.get('correspondenceState')),
    correspondenceCountry: orNull(formData.get('correspondenceCountry')),
  });
}

export async function setContactAddressAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  try {
    await applyContactAddressSection(s, formData);
  } catch (e) {
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(publicErrorMessage(e))}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Saved`));
}

/**
 * HR/Admin sets the compliance-sensitive identity fields (gender, marital status, date of birth) that
 * drive leave eligibility (Wave 2A-1) and age-band statutory (EPF/SOCSO). Routed through the audited
 * setPersonComplianceFields path, NOT the instant-write updatePerson — ADR-0012 refinement #24 / b4682879.
 * A blank select or date input ("") is an explicit clear-to-null. Marital status here does NOT change the
 * PCB/tax bracket (a separate statutory field) — surfaced on-screen.
 */
async function applyComplianceSection(
  s: Awaited<ReturnType<typeof requireAdmin>>,
  formData: FormData,
): Promise<void> {
  await setPersonComplianceFields(s, {
    employmentId: String(formData.get('employmentId')),
    gender: (formData.get('gender') as string) || null,
    maritalStatus: (formData.get('maritalStatus') as string) || null,
    dateOfBirth: (formData.get('dateOfBirth') as string) || null,
  });
}

export async function setComplianceFieldsAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  try {
    await applyComplianceSection(s, formData);
  } catch (e) {
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(publicErrorMessage(e))}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Saved`));
}

/**
 * Employment Information enhancement (2323f671) — HR/Admin saves the employment master-data card on the
 * Employment tab (hire date + probation/notice periods, confirmation/resignation dates, org dimensions,
 * category). Mirrors setComplianceFieldsAction: requireAdmin, one audited service writer, ?error redirect
 * on failure, ?toast=Saved on success (landing back on the same tab via withTab). A blank input is an
 * explicit clear-to-null; number inputs come through as strings and are parsed/validated in the service.
 */
/**
 * r255 420ebab5 — the WRITE half of the Employment Dates card (see `applyStatutorySection`).
 *
 * ABSENT IS NOT BLANK, and this is the sharpest case of it on the screen — `str` returns `undefined` for a
 * field the form does not carry ("leave as-is") and `null` for one it carries empty ("clear to NULL"). The
 * consolidated payload is namespaced per section (lib/personnel-tab-sections.ts) precisely so that the
 * fields this card deliberately dropped — the eight flat org columns, the two service dates, the extended
 * confirmation date — stay dropped when it is saved through the tab-wide door.
 */
async function applyEmploymentInfoSection(
  s: Awaited<ReturnType<typeof requireAdmin>>,
  formData: FormData,
): Promise<void> {
  const employmentId = String(formData.get('employmentId'));
  // Helper: a present-but-blank field is an explicit clear (null); an ABSENT field is untouched (undefined).
  //
  // c5ac75fa — the absent → `undefined` leg is load-bearing now. This form used to carry the eight flat org
  // columns (orgDivision … employmentCategory) as well as the dates; the Organisation Assignment merge moved
  // them onto the consolidated assignment form, so they no longer appear in THIS submission. setEmploymentInfo
  // reads `undefined` as "leave as-is" but `null` as "clear to NULL", so returning null for an absent field
  // would make every Employment Dates save silently wipe all eight org values.
  const str = (name: string): string | null | undefined => {
    const v = formData.get(name);
    if (v == null) return undefined;
    const t = String(v).trim();
    return t === '' ? null : t;
  };
  await setEmploymentInfo(s, {
    employmentId,
    // 89ea527b — hiredOn (Group Join Date) and joinDate are deliberately NOT read from this form. Both
    // left the Employment Dates card and are now movement-only: Group Join Date Correction writes
    // hiredOn, Join Date Change writes joinDate, and setEmploymentInfo ignores either field unless the
    // call carries the matching movement tag. Not reading them here means a forged field by that name
    // is dropped twice over — the Employment tab has no path to the two service dates at all.
    probationMonths: str('probationMonths'),
    probationDays: str('probationDays'),
    confirmationDate: str('confirmationDate'),
    resignationNoticeMonths: str('resignationNoticeMonths'),
    resignationNoticeDays: str('resignationNoticeDays'),
    shortNoticeMonths: str('shortNoticeMonths'),
    shortNoticeDays: str('shortNoticeDays'),
    // 955c7de4 — redesigned value+unit periods + new lifecycle dates. finalConfirmationDate is derived
    // server-side, never submitted.
    // d27961e3 — extendedConfirmationDate is deliberately NOT read from the form: Extended/Final
    // Confirmation Date left the Employment Dates card, and probation extensions are managed exclusively
    // through the Movement module (createMovementEventAction → 'probationExtension'). A forged form field
    // by that name is ignored here AND by setEmploymentInfo (movement-tag gated).
    probationValue: str('probationValue'),
    probationUnit: str('probationUnit'),
    extendedProbationValue: str('extendedProbationValue'),
    extendedProbationUnit: str('extendedProbationUnit'),
    noticeBeforeConfirmationValue: str('noticeBeforeConfirmationValue'),
    noticeBeforeConfirmationUnit: str('noticeBeforeConfirmationUnit'),
    noticeAfterConfirmationValue: str('noticeAfterConfirmationValue'),
    noticeAfterConfirmationUnit: str('noticeAfterConfirmationUnit'),
    // 8590615a — the Contract Information block. It is rendered ONLY for an employee whose current open
    // assignment is 'contract', so for everybody else these three are absent from the FormData and `str`
    // maps them to `undefined` (untouched) — which is also what stops setEmploymentInfo's
    // both-dates-required check from firing on a non-contract save. contractEndDate is the pre-existing
    // employment-review column, written here on purpose so the two screens share one date.
    contractStartDate: str('contractStartDate'),
    contractNumber: str('contractNumber'),
    contractEndDate: str('contractEndDate'),
    contractRemark: str('contractRemark'),
    // 2260a06b — the Internship Information block, rendered only for an Intern; absent (undefined) otherwise.
    internshipEndDate: str('internshipEndDate'),
    // c5ac75fa / 8ebabbf2 — the eight flat org columns (orgDivision/orgBranch/orgRegion/orgLine/orgSection/
    // orgTeam/orgBase/employmentCategory) are NOT written here. They were owned by
    // setOrganisationAssignmentAction, which 8ebabbf2 deleted along with the editable Organisation
    // Assignment form; their sole writer is now core/movement.ts's comparison-form leg. This action covers
    // the Employment Dates group only — and, since 89ea527b, not its two join dates either.
  });
  // R45 7527ea5f — confirmation date drives probation-eligibility entitlement; recompute the current cycle
  // when it changes. (The hire date drives service bands but no longer reaches this action — a Group Join
  // Date Correction goes through createMovementEvent → setEmploymentInfo instead.)
  await recomputeEntitlement(s, employmentId, 'employment_info_changed');
}

export async function setEmploymentInfoAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  try {
    await applyEmploymentInfoSection(s, formData);
  } catch (e) {
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(publicErrorMessage(e))}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Saved`));
}

/* 8ebabbf2 — setOrganisationAssignmentAction (c5ac75fa) was DELETED here. It was the single Save behind the editable Organisation Assignment section on the Employment
 * tab, fanning out to setEmploymentAssignment (Business Unit / Department / Position / Employment Type,
 * effective-dated) + setEmploymentGrade (Job Grade) + setEmploymentInfo (the eight flat org columns) in one
 * transaction. That section is now VIEW-ONLY: every one of those fields changes through Movement -> New Event,
 * whose comparison-form writer (core/movement.ts applyComparisonMovementTx) drives the SAME three services,
 * with the same guards, in the same one transaction, and additionally tags the legs with one groupId so the
 * change projects exactly one Employment History row.
 *
 * The action is removed rather than merely unreferenced, for the reason c5ac75fa itself gave when it deleted
 * setEmploymentAssignmentAction: every exported `use server` function is a live RPC endpoint. Leaving this one
 * exported would keep a fully working, untagged, effective-dated assignment writer callable by anything that
 * knows its id -- writing history-visible events with no movement tag, which is precisely the duplicate
 * Employment History row r76 reported. Nothing else referenced it: the only call site was the form on
 * app/admin/personnel/[employmentId]/page.tsx, which this item replaced with read-only fields.
 *
 * EMPLOYMENT_TYPES stays: parseMovementForm (the Movement New Event / Edit parser) uses it to reject a
 * tampered employment-type value, which is now the only remaining submitter of that field. */
const EMPLOYMENT_TYPES: readonly EmploymentTypeValue[] = ['full_time', 'part_time', 'contract', 'intern'];

/**
 * Personnel — Company change before any transaction (feedback 9464bd56). Commits phase 2 of the inline
 * company correction: the destination company (chosen in phase 1, carried as the hidden `newCompanyId`) plus
 * the Department (required) and any position / business unit the admin re-picked, in ONE audited transaction
 * (core changeEmploymentCompany, which re-runs the pre-transaction gate server-side). Follows
 * setOrganisationAssignmentAction: requireAdmin, withTab redirect surfacing the error, revalidatePath,
 * toast=Saved. Two typed errors get their own localized copy: DestinationCompanyNotAdministered (the actor
 * does not manage the destination) and CompanyLockedError (a transaction landed since render → steer to
 * Movement).
 */
export async function changeEmploymentCompanyAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  const t = await getTranslations('people.detail');
  const newCompanyId = String(formData.get('newCompanyId') ?? '').trim();
  const departmentId = String(formData.get('departmentId') ?? '').trim();
  // A present-but-blank value clears; absent maps the same way (these are all rendered on the phase-2 form).
  const optional = (name: string): string | null => {
    const v = formData.get(name);
    const trimmed = v == null ? '' : String(v).trim();
    return trimmed === '' ? null : trimmed;
  };
  if (!newCompanyId || !departmentId) {
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(t('employmentInfo.invalidValue'))}`));
  }
  try {
    await changeEmploymentCompany(s, {
      employmentId,
      newCompanyId,
      departmentId,
      positionId: optional('positionId'),
      businessUnitId: optional('businessUnitId'),
      costCenterId: optional('costCenterId'),
      locationId: optional('locationId'),
    });
    // Company-scoped country pack / leave floor may move the employee's entitlement — best-effort reproject.
    await recomputeEntitlement(s, employmentId, 'company_changed');
  } catch (e) {
    if (e instanceof DestinationCompanyNotAdministered) {
      redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(t('employmentInfo.destinationNotAdministered'))}`));
    }
    if (e instanceof CompanyLockedError) {
      redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(t('employmentInfo.companyLockedNote'))}`));
    }
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(publicErrorMessage(e))}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Saved`));
}

/**
 * Employee Status redesign (R43 c26c3ce5) — set/clear the Blacklist override (the one manual, audited
 * exception status on top of the otherwise date-derived Employee Status). Admin-gated (requireAdmin + the
 * service re-checks the role); routes to setEmploymentBlacklist which emits the audit event.
 */
export async function setEmploymentBlacklistAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  const blacklisted = String(formData.get('blacklisted') ?? '') === 'true';
  const reason = blacklisted ? (String(formData.get('reason') ?? '').trim() || null) : null;
  try {
    await setEmploymentBlacklist(s, { employmentId, blacklisted, reason });
  } catch (e) {
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(publicErrorMessage(e))}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Saved`));
}

/**
 * R46 79eb7151 — set the employee's Payment Method (Bank Transfer / Cheque / Cash) from the Salary section of
 * the Payroll tab. Blank clears it back to "not specified". Admin-gated (requireAdmin + the service re-checks
 * the role); routes to setEmploymentPaymentMethod, which enforces the bank-transfer-needs-bank-details
 * invariant and emits `employment.payment-method.changed`. A MissingBankForTransferError surfaces through the
 * standard ?error= toast, so HR is told exactly what is missing instead of silently saving an unpayable row.
 */
async function applyPaymentMethodSection(
  s: Awaited<ReturnType<typeof requireAdmin>>,
  formData: FormData,
): Promise<void> {
  const raw = String(formData.get('paymentMethod') ?? '').trim();
  // A present-but-unrecognised value is a tampered/stale submit — reject rather than silently ignore
  // (same posture as setEmploymentAssignmentAction's employmentType guard). r256 — this now THROWS rather
  // than redirecting, because the consolidated door has to report WHICH card refused; the per-card action
  // below turns the throw back into the same `?error=` redirect it always produced.
  if (raw !== '' && !(PAYMENT_METHODS as readonly string[]).includes(raw)) {
    throw new Error('Payment method is invalid.');
  }
  await setEmploymentPaymentMethod(s, {
    employmentId: String(formData.get('employmentId')),
    effectiveDate:String(formData.get('paymentMethodEffectiveDate')??'').trim()||undefined,
    paymentMethod: raw === '' ? null : (raw as PaymentMethod),
  });
}

export async function setPaymentMethodAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  try {
    await applyPaymentMethodSection(s, formData);
  } catch (e) {
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(publicErrorMessage(e))}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Saved`));
}

/**
 * r256 420ebab5 — assign (or clear) the employee's payroll policy from the Payroll tab's one Save.
 *
 * The per-card door (`assignPolicyAction`, app/admin/payroll-policy/actions.ts) stays exactly as it is and
 * is still what the form's `action=` points at; it resolves its session through `getSession()` and the
 * service re-checks the role. This helper reaches the SAME `assignPolicy` service under `requireAdmin`,
 * which is the stricter of the two — a consolidated save can never be a looser door than the card it
 * replaces. `assignPolicy` itself validates that the policy belongs to the employment's own company
 * (RLS cannot catch a same-tenant cross-company mis-assignment) and appends
 * `employment.payroll-policy.assigned`.
 */
async function applyPolicySection(
  s: Awaited<ReturnType<typeof requireAdmin>>,
  formData: FormData,
): Promise<void> {
  const raw = String(formData.get('policyId') ?? '').trim();
  await assignPolicy(s, { employmentId: String(formData.get('employmentId')), policyId: raw || null });
}

/**
 * b4682879 §1.5 — upload / replace an employee's profile photo (admin-gated via requireAdmin + RLS
 * person_photo write = is_admin()). The mime is re-derived from the file's leading bytes (sniffMime,
 * accept only jpeg/png here — never trust the browser); size ≤ 2 MB is enforced in the service too.
 */
export async function setPersonPhotoAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  const personId = String(formData.get('personId'));
  try {
    const file = formData.get('photo');
    if (!(file instanceof File) || file.size === 0) throw new Error('Choose an image to upload.');
    const content = Buffer.from(await file.arrayBuffer());
    const mimeType = sniffMime(content);
    if (mimeType !== 'image/jpeg' && mimeType !== 'image/png') {
      throw new Error('Only PNG or JPG images are allowed');
    }
    await setPersonPhoto(s, { personId, content, fileName: file.name, mimeType, sizeBytes: content.byteLength });
  } catch (e) {
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(publicErrorMessage(e))}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Saved`));
}

/** b4682879 §1.5 — remove an employee's profile photo (admin-gated, no-op-safe). */
export async function removePersonPhotoAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  const personId = String(formData.get('personId'));
  try {
    await removePersonPhoto(s, { personId });
  } catch (e) {
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(publicErrorMessage(e))}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Saved`));
}

/**
 * r255 420ebab5 — the WRITE half of the Statutory (Malaysia) card, with no session lookup, no
 * `revalidatePath` and no redirect. Same split as `applyPersonSection` above: the card's own action and the
 * Bank & Statutory tab's consolidated "Save Changes" (`saveBankStatutoryTabAction`) reach the SAME pack
 * setter with the SAME payload, so the consolidated door cannot grow its own copy that drifts.
 *
 * Read `BANK_STATUTORY_TAB_SECTION_ORDER` before changing where this runs in a consolidated save: this is a
 * FULL-ROW overwrite that passes the stored bank/tax/TP3/zakat columns back through, so it goes FIRST and
 * the partial writers (tax, bank, others) land their own values on top of it.
 *
 * r255 fix — IT NO LONGER INVENTS A RESIDENCY. This helper used to read an `isResident` checkbox off the
 * posted form — a control THIS FORM HAS NEVER CARRIED — so every statutory save wrote
 * `is_resident = false`, including a lone one. (The expression itself is not quoted here: a guard in
 * test/personnel-tab-save-tabs.test.ts §1 scans this file for it, and AGENTS 27 — source-scanning guards
 * do not strip comments — means spelling it out would fail the very guard that pins the fix.)
 *
 * IT IS NOT COSMETIC. The payroll kernel takes `resident` separately from `flatTaxRate`
 * (core/payroll.ts), and with `tax_residency` still
 * 'resident' the flat rate is null — so `resident === false` alone charges the flat 30% non-resident PCB
 * with no reliefs (measured: RM8,000/month → 514.20 as a resident, 2,400.00 with the flag off). The
 * residency now comes from the STORED row, derived by the same rule `setTaxProfileMY` syncs it with
 * (`localization/my/statutory.ts` — only 'resident' is a full-MTD resident; the three incentive statuses
 * are not), which also self-heals a row an earlier save had already knocked out of step.
 */
async function applyStatutorySection(
  s: Awaited<ReturnType<typeof requireAdmin>>,
  formData: FormData,
): Promise<void> {
  const personId = String(formData.get('personId'));
  const pack = packFor('MY');
  if (!pack) throw new Error('No localization pack for MY');
  // Zakat election RELOCATED to Payroll > Transaction Entry > Zakat (feedback 58755260): this form no
  // longer carries zakat fields, but the setter is a FULL overwrite of the statutory row — so read
  // the current election and pass it through unchanged. Without this, every Personnel statutory
  // save would silently wipe an existing election (resolveZakatElection treats absent as inactive).
  if(!pack.statutory.withWrite)throw new Error('No protected statutory writer for this country');
  await pack.statutory.withWrite(s,personId,async(tx,current)=>{
  // Item 8b5334db — IC + the tax fields (taxNumber/taxCategory/numChildren/residency) were split out of this
  // full-row statutory form onto the Profile tab (IC → setIcAction) and the dedicated Identification & Tax card
  // (tax → setTaxAction). This form no longer carries those inputs, but setStatutoryProfileMY is a FULL overwrite
  // of the columns it writes — so read the stored values and pass them through unchanged (same pass-through trap
  // the bank/TP3/zakat fields already guard against). The three NEW columns (taxResidency/childReliefMode/
  // employerBearsTax) are NOT in setStatutoryProfileMY's write set, so they are untouched here regardless.
  if (!current) throw new Error('Save the IC number on the Profile tab first, then the EPF / SOCSO details.');
  // Item e3ce0d4d — icNumber is now nullable (non-Malaysian rows are passport-identified). Item 35524d1f —
  // this used to coerce that null to '' on purpose, to make the setter's IC validation fire and refuse the
  // save; that turned "no MyKad" into "cannot record EPF/SOCSO at all" for exactly the passport holders
  // e3ce0d4d set out to support. The setter now accepts a null, so pass the stored value straight through.
  const icNumber = current.icNumber;
  // b6dbadc5 — no adoption confirmation any more: switching a stored top-up to Manual (by percentage) is
  // saved directly (ADR-0158 addendum). The 5e204d56 check of `epfManualPercentageAdoptionConfirmed` is gone.
  await pack.statutory.set(s, {
    personId,
    icNumber,
    epfNumber: (formData.get('epfNumber') as string) || undefined,
    // Item 5a461b99 — "SOCSO & EIS Number". For a Malaysian employee with a blank number, normalise to
    // their IC number server-side (mirrors the form default); non-Malaysians keep manual entry. The
    // `nationality` hidden field is the RSC page's emp.nationality (used only for this convenience default).
    socsoNumber: pack.statutory.defaultSocsoEisNumber({
      socsoNumber: (formData.get('socsoNumber') as string) || null,
      icNumber,
      nationality: (formData.get('nationality') as string) || null,
    }),
    // Tax fields now owned by the Identification & Tax card (setTaxAction) — pass the stored values through so
    // an EPF/SOCSO save never wipes them (this setter is a full overwrite of the columns it writes).
    taxNumber: current.taxNumber ?? undefined,
    taxCategory: current.taxCategory ?? 1,
    numChildren: current.numChildren ?? 0,
    // Item a7271737 — SOCSO & EIS CATEGORY is now the single per-scheme control (consolidation approved). The
    // legacy subject_to_socso / eis_eligible booleans are DERIVED from the category by setStatutoryProfileMY
    // (= category !== 'none'), so this form sends the category and the setter keeps the booleans in sync. The
    // setter defends against an out-of-range value (falls back to the boolean, then 'auto').
    socsoCategory: (() => {
      const c = String(formData.get('socsoCategory') ?? 'auto');
      return c === 'first' || c === 'second' || c === 'none' ? c : 'auto';
    })(),
    eisCategory: String(formData.get('eisCategory') ?? 'auto') === 'none' ? 'none' : 'auto',
    // Board f9b437f4 — "Date first registered with PERKESO" (beside the number). Blank clears it; a form without the
    // input sends nothing, so the stored date is kept. The setter refuses a date that is not real or after today.
    perkesoFirstRegisteredOn: formData.has('perkesoFirstRegisteredOn') ? (String(formData.get('perkesoFirstRegisteredOn') ?? '').trim() || null) : undefined,
    // Board f9b437f4 revision 3 — "Malaysian Permanent Resident". The card renders it (with a `__present` marker) only
    // while the Nationality is filled in and not Malaysian: then an unticked box clears it; without it, the stored tick
    // is kept.
    socsoEisPermanentResident: formData.has('socsoEisPermanentResident__present') ? formData.get('socsoEisPermanentResident') === 'on' : undefined,
    // Item 5a461b99 — "Subject to SKBBK" stays its own switch (SKBBK is not part of the SOCSO category).
    subjectToSkbbk: formData.get('subjectToSkbbk') === 'on',
    employerBearsSocso: formData.get('employerBearsSocso') === 'on',
    employerBearsEis: formData.get('employerBearsEis') === 'on',
    employerBearsSkbbk: formData.get('employerBearsSkbbk') === 'on',
    // Item 0d9bb2da — "Employer bears EPF Contribution" on the EPF card. This full-row setter always sends
    // the checkbox state so the flag round-trips correctly.
    employerBearsEpf: formData.get('employerBearsEpf') === 'on',
    // NOT `formData.get('isResident')` — this form carries no such control, so reading one wrote `false`
    // on every save and moved the employee onto flat-rate PCB (see the header note). `tax_residency` is
    // the column the Income Tax (PCB) card owns and is NOT NULL, so it is the answer; `isResident` is the
    // legacy mirror of it and is only the fallback for a row from before that column existed.
    isResident: current.isResident ?? true,
    epfCitizenship: (() => {
      const c = String(formData.get('epfCitizenship') ?? 'citizen');
      return c === 'pr' || c === 'non_citizen' ? c : 'citizen';
    })(),
    // EPF contribution mode (Wave 2B, ADR-0046; item 70b14723 / ADR-0087 adds the three fixed-amount
    // categories). The UI surfaces named categories; mapEpfUiMode maps them down to the FOUR lawful KWSP
    // enum values plus the rates or amounts to persist HERE (never trust the client to send a clean enum).
    // It also NULLS whatever the chosen category does not use, which is load-bearing on this form: it is a
    // full-row overwrite with every input mounted, so a hidden box still posts whatever the previous
    // category left in it. resolveEpfElection() re-asserts the same nulling server-side and is the only
    // place that validates (blank-for-a-manual-category, negative, missing reason).
    // b6dbadc5 — an unconverted legacy total-rate top-up re-posted with its own figures stays as it is
    // (`retainLegacyTotalTopup`); every other Top-up save is an additive top-up.
    ...retainLegacyTotalTopup(mapEpfUiMode(
      formData.get('epfMode') as string | null,
      formData.get('epfEmployeeRate') as string | null,
      formData.get('epfEmployerRate') as string | null,
      formData.get('epfEmployeeAmount') as string | null,
      formData.get('epfEmployerAmount') as string | null,
      formData.get('epfManualReason') as string | null,
    ), current),
    // Bank fields RELOCATED to their own Bank Information card with a dedicated partial save (setBankAction,
    // item ef720d3a). This form no longer carries them, but setStatutoryProfileMY is a FULL overwrite of the
    // bank columns — so read the stored values and pass them through unchanged. Without this, every statutory
    // save would silently wipe the salary-payment bank details (the same trap the TP3 + zakat pass-throughs
    // guard against). The four custom-holder columns are NOT in setStatutoryProfileMY's write set, so they
    // are untouched here regardless.
    bankName: current?.bankName ?? undefined,
    bankAccountNo: current?.bankAccountNo ?? undefined,
    // TP3 opening balances RELOCATED to the Payroll tab (item a6a47698) with their own partial save
    // (setTp3Action). This form no longer carries the four TP3 columns, but the setter is a FULL
    // overwrite of the statutory row — so read the stored values and pass them through unchanged.
    // Without this, every Personnel statutory save would silently wipe the opening balances the TP3
    // card wrote (exactly the trap the zakat pass-through below already guards against).
    tp3Year: current?.tp3Year ?? null,
    tp3NetRemuneration: current?.tp3NetRemuneration != null ? Number(current.tp3NetRemuneration) : null,
    tp3EpfClaimed: current?.tp3EpfClaimed != null ? Number(current.tp3EpfClaimed) : null,
    tp3PcbPaid: current?.tp3PcbPaid != null ? Number(current.tp3PcbPaid) : null,
    // tp3ZakatPaid is never on this form (it comes from payroll-history import) — pass the stored
    // value through so a statutory save doesn't silently null an imported zakat opening balance.
    tp3ZakatPaid: current?.tp3ZakatPaid != null ? Number(current.tp3ZakatPaid) : null,
    // Zakat election pass-through (owned by Payroll > Transaction Entry > Zakat since 58755260): the
    // stored decimal percent goes back in as-is (it is already ÷100), so the election round-trips
    // bit-for-bit through the full-overwrite setter.
    zakatActive: current?.zakatActive ?? false,
    zakatState: current?.zakatState ?? null,
    zakatMethod: current?.zakatMethod ?? null,
    zakatPercent: current?.zakatPercent != null ? Number(current.zakatPercent) : null,
    zakatFixed: current?.zakatFixed != null ? Number(current.zakatFixed) : null,
    zakatEffectiveFrom: current?.zakatEffectiveFrom ?? null,
    zakatEffectiveTo: current?.zakatEffectiveTo ?? null,
  },tx);
  });
}

export async function setStatutoryAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  try {
    await applyStatutorySection(s, formData);
  } catch (e) {
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(publicErrorMessage(e))}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Saved`));
}

/**
 * Item a6a47698 — save ONLY the four TP3 opening-balance columns. TP3 was relocated from the Bank &
 * Statutory card (a single full-row overwrite form) onto the Payroll tab as its own card, so it needs a
 * dedicated partial-update action that leaves the rest of the statutory row untouched. requireAdmin gates
 * it exactly like setStatutoryAction; the pack setter appends the DomainEvent.
 */
async function applyTp3Section(
  s: Awaited<ReturnType<typeof requireAdmin>>,
  formData: FormData,
): Promise<void> {
  const pack = packFor('MY');
  if (!pack) throw new Error('No localization pack for MY');
  await pack.statutory.setTp3(s, {
    personId: String(formData.get('personId')),
    tp3Year: Number(formData.get('tp3Year')) || null,
    tp3NetRemuneration: formData.get('tp3NetRemuneration') ? Number(formData.get('tp3NetRemuneration')) : null,
    tp3EpfClaimed: formData.get('tp3EpfClaimed') ? Number(formData.get('tp3EpfClaimed')) : null,
    tp3PcbPaid: formData.get('tp3PcbPaid') ? Number(formData.get('tp3PcbPaid')) : null,
  });
}

export async function setTp3Action(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  try {
    await applyTp3Section(s, formData);
  } catch (e) {
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(publicErrorMessage(e))}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Saved`));
}

/**
 * Item ef720d3a — save ONLY the salary-payment bank columns + the custom-payment-holder controls. The Bank
 * Information card was split out of the single full-row statutory form onto its own card, so it needs a
 * dedicated partial-update action that leaves the rest of the statutory row untouched (exactly like
 * setTp3Action). requireAdmin gates it like setStatutoryAction; the pack setter validates require-when-enabled
 * and appends the `employee.bank.updated` DomainEvent.
 */
/**
 * r255 420ebab5 — the WRITE half of the Bank Information card (see `applyStatutorySection`).
 */
async function applyBankSection(
  s: Awaited<ReturnType<typeof requireAdmin>>,
  formData: FormData,
): Promise<void> {
  const personId = String(formData.get('personId'));
  const pack = packFor('MY');
  if (!pack) throw new Error('No localization pack for MY');
  await pack.statutory.setBank(s, {
    personId,
    employmentId:String(formData.get('employmentId')),
    ...(formData.has('bankPayeeResidency')?{bankPayeeResidency:(String(formData.get('bankPayeeResidency')??'')||null) as 'resident'|'non_resident'|null}:{}),
    bankName: (formData.get('bankName') as string) || null,
    bankAccountNo: (formData.get('bankAccountNo') as string) || null,
    enableCustomHolderName: formData.get('enableCustomHolderName') === 'on',
    customHolderName: (formData.get('customHolderName') as string) || null,
    enableCustomHolderId: formData.get('enableCustomHolderId') === 'on',
    customHolderId: (formData.get('customHolderId') as string) || null,
  });
}

export async function setBankAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  try {
    await applyBankSection(s, formData);
  } catch (e) {
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(publicErrorMessage(e))}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Saved`));
}

/**
 * Item 8b5334db — save ONLY the icNumber column. IC was relocated from the Bank & Statutory card to the Profile
 * tab (R34 TP3-split precedent), so it needs its own partial-update action. Unlike setBank/setTp3, the IC setter
 * SEEDS the statutory row (IC is the notNull identity) — setIcProfileMY upserts. requireAdmin gates it; the pack
 * setter validates the IC and appends `employee.ic.updated`.
 */
async function applyIcSection(
  s: Awaited<ReturnType<typeof requireAdmin>>,
  formData: FormData,
): Promise<void> {
  const employmentId = String(formData.get('employmentId'));
  const personId = String(formData.get('personId'));
  const pack = packFor('MY');
  const icRaw = String(formData.get('icNumber') ?? '');
  if (!pack) throw new Error('No localization pack for MY');
  await pack.statutory.setIc(s, {
    personId,
    icNumber: icRaw,
    // e4b541c6 — read by VALUE, not by presence: the field is always submitted, so an untouched blank
    // must clear rather than be read as "keep" (the presence-is-a-value trap, AGENTS 17).
    oldIcNumber: (formData.get('oldIcNumber') as string) ?? '',
  });
  // Item 354a500d — server-side safety net for the IC → Date-of-Birth autofill. When the entered IC yields a
  // valid derived DOB, persist it through the audited setPersonComplianceFields path (fires person.updated) so
  // the derivation holds even if the client wrapper didn't run (JS off / API import). `dobOnlyIfEmpty` guarantees
  // we NEVER overwrite an existing DOB — it fills only when the person has none. Best-effort: the IC is already
  // saved, so a failure here (e.g. DOB already set → no-op) must not fail the IC save.
  const derivedDob = packFor('MY')?.statutory.dobFromIC(icRaw);
  if (derivedDob) {
    try {
      await setPersonComplianceFields(s, { employmentId, dateOfBirth: derivedDob, dobOnlyIfEmpty: true });
    } catch {
      // non-fatal — IC persisted; DOB autofill is a convenience.
    }
  }
}

export async function setIcAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  try {
    await applyIcSection(s, formData);
  } catch (e) {
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(publicErrorMessage(e))}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Saved`));
}

/**
 * Item e3ce0d4d — save ONLY the passport identification columns. The counterpart to setIcAction. Item
 * 55865c32: the Profile-tab identity block now shows BOTH sections for every employee — the pack setter
 * derives requiredness from the person's stored nationality server-side (non-Malaysian → number + issue +
 * expiry mandatory; Malaysian → optional but all-or-nothing). Like setIcAction the pack setter SEEDS the
 * statutory row (UPSERT) — but with NO IC (ic_number stays null) and SKIPS MyKad validation. Remark and
 * issuing country are optional; appends `employee.passport.updated`.
 */
async function applyPassportSection(
  s: Awaited<ReturnType<typeof requireAdmin>>,
  formData: FormData,
): Promise<void> {
  const pack = packFor('MY');
  if (!pack) throw new Error('No localization pack for MY');
  await pack.statutory.setPassport(s, {
    personId: String(formData.get('personId')),
    employmentId:String(formData.get('employmentId')),
    passportNumber: (formData.get('passportNumber') as string) || null,
    passportIssueDate: (formData.get('passportIssueDate') as string) || null,
    passportExpiryDate: (formData.get('passportExpiryDate') as string) || null,
    passportRemark: (formData.get('passportRemark') as string) || null,
    passportIssuingCountry: (formData.get('passportIssuingCountry') as string) || null,
    passportIssuingCountryCode: (formData.get('passportIssuingCountryCode') as string) || null,
  });
}

export async function setPassportAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  try {
    await applyPassportSection(s, formData);
  } catch (e) {
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(publicErrorMessage(e))}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Saved`));
}

/**
 * 420ebab5 part two — ONE "Save Changes" for the whole Profile tab.
 *
 * The mechanics are `runTabSave` below, shared with the other three consolidated tabs; read its note for
 * what a consolidated save is and (more importantly) what it is not. What is specific to THIS tab:
 *
 * ABSENT IS NOT BLANK, so the payload is namespaced rather than flattened. The profile writers read an
 * absent field as "leave as-is" and a present-but-empty one as "clear to NULL", and several cards
 * deliberately carry a sibling's value through as a hidden input. Flattening five forms into one bag of
 * names would collide those (`fullName` is a real input on Personal Details and a hidden carry-through on
 * Contact & Address) and would silently start posting fields a form no longer carries. Each field
 * therefore arrives as `section.<id>.<field>` and is unpacked back into that section's own FormData, byte
 * for byte.
 *
 * BUCKET (b) IS NOT REACHABLE FROM HERE. Emergency contacts, dependants, qualifications, CP38 orders,
 * encashment adjustments, compensation revisions and pay items are discrete acts with their own buttons
 * and their own confirmations. None of them is in PROFILE_TAB_SECTION_ORDER, none of them is inside the
 * client save scope on the page, and a section name this action does not recognise is refused outright.
 */
export async function saveProfileTabAction(formData: FormData): Promise<TabSaveResult> {
  const s = await requireAdmin();
  return runTabSave(s, formData, PROFILE_TAB_SECTION_ORDER, {
    person: applyPersonSection,
    compliance: applyComplianceSection,
    contact: applyContactAddressSection,
    ic: applyIcSection,
    passport: applyPassportSection,
  });
}

/**
 * r255 420ebab5 — ONE "Save Changes" for the Bank & Statutory tab.
 *
 * THIS TAB IS NOT THE MECHANICAL REPEAT OF PROFILE THAT THE WRITE-UP ASSUMED. `setStatutoryProfileMY` is a
 * FULL-ROW overwrite of the columns it writes, and some of those columns belong to cards that are not it:
 *
 *  · `isResident`. The Statutory (Malaysia) form does not carry an `isResident` control at all, and until
 *    r255's fix `applyStatutorySection` read one anyway and therefore sent `false` on EVERY save — a lone
 *    statutory save included, which is how an employee whose `tax_residency` still said 'resident' ended
 *    up charged the flat 30% non-resident PCB. It now derives the flag from the stored `tax_residency`
 *    instead of inventing it, so this card can no longer move a residency in either order. The order
 *    below is still declared and still pinned by test/personnel-tab-save-tabs.test.ts, but it is now a
 *    deterministic-outcome guarantee rather than the only thing standing between an EPF-number edit and
 *    a wrong tax rate.
 *  · the bank / TP3 / zakat pass-throughs, which `applyStatutorySection` reads from the STORED row at the
 *    moment it runs. Statutory going first means it carries the stored values forward and the partial
 *    writers (bank, tax) then land their own on top — so no card can be undone by a sibling in the same
 *    request.
 *
 * A CONSEQUENCE WORTH KNOWING. `applyStatutorySection` refuses outright when the person has no statutory
 * row yet ("Save the IC number on the Profile tab first"). Because it runs FIRST, a request that carries
 * BOTH statutory and bank edits on such an employee saves neither and says so — where today's per-card
 * Bank button would have saved the bank details alone. Editing only the Bank card still writes only the
 * Bank card: an untouched section is never in `sections` and its service is never called.
 */
export async function saveBankStatutoryTabAction(formData: FormData): Promise<TabSaveResult> {
  const s = await requireAdmin();
  return runTabSave(s, formData, BANK_STATUTORY_TAB_SECTION_ORDER, {
    statutory: applyStatutorySection,
    tax: applyTaxSection,
    bank: applyBankSection,
    others: applyOthersStatutorySection,
  });
}

/**
 * r255 420ebab5 — ONE "Save Changes" for the Attendance tab's field-edit cards. f513ec02 (r281) made it
 * FOUR: the Schedule Group card joined them, and it belongs in bucket (a) on the classification's own
 * test — it overwrites one column on the employment record with a value a Discard can put straight back,
 * and it opens no dated record of any kind.
 *
 * Work Location and Shift Arrangement are NOT here and must never be added: each appends a DATED record
 * (a transfer movement event, a shift period the service refuses to back-insert) rather than overwriting
 * a value, so "Discard" could not put anything back. They keep their own buttons and the page renders
 * them outside the scope — see docs/audits/420ebab5-personnel-save-classification.md.
 */
export async function saveAttendanceTabAction(formData: FormData): Promise<TabSaveResult> {
  const s = await requireAdmin();
  return runTabSave(s, formData, ATTENDANCE_TAB_SECTION_ORDER, {
    schedule: applyScheduleGroupSection,
    clocking: applyClockingControlSection,
    photo: applyAttendancePhotoSection,
    card: applyCardIdSection,
  });
}

/**
 * r255 420ebab5 — ONE "Save Changes" for the Employment (job) tab's single field-edit card.
 *
 * One section is not a degenerate case of this pattern, it is the point of it: the tab now behaves like
 * every other consolidated tab (a change summary, a Discard, and a prompt before the reader walks away)
 * instead of like the one card that still had a button. The company transfer, the Direct Superior line
 * and the two delegation forms stay bucket (b) with their own buttons.
 *
 * ABSENT IS NOT BLANK, and `setEmploymentInfo` reads it that way more sharply than anything else on the
 * screen — see `applyEmploymentInfoSection`. The namespaced wire format is what keeps the fields this
 * card deliberately dropped (the eight flat org columns, the two service dates) dropped.
 */
export async function saveJobTabAction(formData: FormData): Promise<TabSaveResult> {
  const s = await requireAdmin();
  return runTabSave(s, formData, JOB_TAB_SECTION_ORDER, {
    employment: applyEmploymentInfoSection,
  });
}

/**
 * r256 420ebab5 — ONE "Save Changes" for the Payroll tab's three field-edit cards, and the last tab the
 * classification says can be consolidated at all.
 *
 * THIS IS THE TAB THE AUDIT HELD BACK TWICE, so what it may reach is worth stating rather than implying.
 * Six of the seven cards on the Payroll tab contain a bucket (b) form, and NONE of them is reachable from
 * here: the effective-dated salary revision (`setCompensationAction` — the classification's own worked
 * example of what a Discard must never appear to cover), the pay-item rows, both CP38 forms and both
 * encashment forms. `PAYROLL_TAB_SECTION_ORDER` is the whole vocabulary this action accepts and
 * `runTabSave` refuses anything else BEFORE writing a byte, so a payload naming `compensation` cannot
 * record a salary revision through this door — pinned by test/personnel-tab-save-tabs.test.ts §5.
 *
 * PAYMENT METHOD IS NESTED INSIDE THE BASIC SALARY CARD and that is fine, because the fence is the
 * MARKER and not the subtree. The revision dialog shares that card and carries no `data-save-section`, so
 * the client never reads, marks, packs or resets it; the same shape the Employment tab already ships,
 * where the audited company transfer sits inside the Employment Dates card. What keeps the BAR honest is
 * separate and is `covers`: it names "How This Employee Is Paid", not "Basic Salary".
 *
 * THE THREE WRITERS ARE INDEPENDENT — `employment.payment_method`, `employment.payroll_policy_id`, four
 * columns on the person's statutory row — with no column in common and no full-row overwrite among them,
 * so unlike Bank & Statutory the declared order is a determinism guarantee rather than a correctness one.
 */
export async function savePayrollTabAction(formData: FormData): Promise<TabSaveResult> {
  const s = await requireAdmin();
  return runTabSave(s, formData, PAYROLL_TAB_SECTION_ORDER, {
    payment: applyPaymentMethodSection,
    policy: applyPolicySection,
    tp3: applyTp3Section,
  });
}

/**
 * The one engine behind every consolidated per-tab Save. Four tabs, one loop — a second copy of this is
 * how the four would drift apart, and the classification's safety rests on all four behaving identically.
 *
 * WHAT IT IS NOT. It is not a blanket write. Effective dating (ADR-0001/0003) means a save CLOSES the
 * current version of a record and INSERTS a new one rather than updating a row in place, and each card
 * reaches a different service that does that its own way. So this does exactly what the separate per-card
 * saves did: it unpacks each card's OWN payload — the same fields, the same hidden inputs, the same
 * absences — and hands it to that card's own service, in the DECLARED order, through the very same
 * `apply*Section` helpers the per-card actions call. Nothing here writes a table.
 *
 * ONLY DIRTY SECTIONS ARE WRITTEN. The client names them in `sections`; a card the admin did not touch is
 * not in the list, its service is never called, and no event is appended for it.
 *
 * A SECTION NAME THE TAB DOES NOT OWN IS REFUSED OUTRIGHT, before anything is written. That is the bucket
 * (b) fence expressed on the server: the tab's order list is the whole vocabulary, so a crafted payload
 * naming `compensation` cannot reach a salary revision through a tab's Save.
 *
 * IT RETURNS RATHER THAN REDIRECTS, unlike every per-card action on this screen — see TabSaveResult
 * (lib/personnel-tab-sections.ts). A redirect cannot say WHICH write failed, and the classification
 * requires a per-section failure rather than one all-or-nothing error. On a failure the sections already
 * committed are named in `saved` so the client can mark exactly those clean and leave the rest edited.
 */
async function runTabSave(
  s: Awaited<ReturnType<typeof requireAdmin>>,
  formData: FormData,
  order: readonly string[],
  writers: Record<string, (s: Awaited<ReturnType<typeof requireAdmin>>, fd: FormData) => Promise<void>>,
): Promise<TabSaveResult> {
  const employmentId = String(formData.get('employmentId'));
  const requested = String(formData.get(SECTIONS_FIELD) ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

  const unknown = requested.filter((x) => !order.includes(x));
  if (unknown.length > 0) {
    return { ok: false, saved: [], failedSection: unknown[0], error: `Unknown section: ${unknown[0]}` };
  }

  const saved: string[] = [];
  // The DECLARED order, never the client's — see lib/personnel-tab-sections.ts for why each is fixed.
  for (const section of order) {
    if (!requested.includes(section)) continue;
    const write = writers[section];
    // Unreachable while the map covers the order list (pinned by test/personnel-tab-save-tabs.test.ts);
    // refusing rather than skipping means a section that lost its writer can never report itself saved.
    if (!write) {
      return { ok: false, saved, failedSection: section, error: `No writer for section: ${section}` };
    }
    try {
      await write(s, sectionFormData(formData, section, employmentId));
      saved.push(section);
    } catch (e) {
      // Best-effort revalidate for whatever DID commit before the failure, then report which card broke.
      if (saved.length > 0) revalidatePath(`/admin/personnel/${employmentId}`);
      return { ok: false, saved, failedSection: section, error: publicErrorMessage(e) };
    }
  }

  revalidatePath(`/admin/personnel/${employmentId}`);
  return { ok: true, saved };
}

/**
 * Rebuild one card's own FormData out of the consolidated payload.
 *
 * `employmentId` is forced to the ONE the request carries at top level rather than trusted per-section:
 * five hidden copies of the same id are five chances for a crafted payload to point one write at another
 * employment. Everything else is taken verbatim, including absences — an unpacked section must be
 * indistinguishable from what that card would have posted alone, or the "absent means leave as-is"
 * contract breaks. `tab` is carried through because the per-card actions' redirect helper reads it.
 */
function sectionFormData(formData: FormData, section: string, employmentId: string): FormData {
  const prefix = `${SECTION_FIELD_PREFIX}.${section}.`;
  const out = new FormData();
  for (const [key, value] of formData.entries()) {
    if (!key.startsWith(prefix)) continue;
    const field = key.slice(prefix.length);
    if (field === 'employmentId') continue;
    out.append(field, value);
  }
  out.set('employmentId', employmentId);
  const tab = formData.get('tab');
  if (tab != null) out.set('tab', String(tab));
  return out;
}

/**
 * Item 8b5334db — save ONLY the tax columns of the Identification & Tax card (taxNumber, taxCategory,
 * taxResidency, numChildren, childReliefMode, employerBearsTax). The card was split out of the single full-row
 * statutory form (like the Bank card), so it needs a dedicated partial-update action that leaves the rest of the
 * statutory row untouched. requireAdmin gates it; the pack setter validates the enums, keeps isResident in sync,
 * and appends `employee.tax.updated`. childReliefMode 'auto' still persists a CONFIRMED numChildren (the client
 * surfaces the family-derived suggestion for the admin to accept) — this action never silently derives tax.
 */
/**
 * Item d64d0df4 — gather the Identity & Tax card's child-relief GRID out of the posted form.
 *
 * The grid is posted as flat scalar fields ("childRelief_under_18_full", "…_half", …) because a form
 * post has no nested shape; this reassembles them into the stored
 * `{ <category>: { full, half } }` document. It does NOT validate — `setTaxProfileMY` owns that
 * (whole numbers ≥ 0, unknown keys dropped, all-zero ⇒ null), so there is exactly one place where an
 * invalid grid can be rejected no matter which door the write comes through.
 */
function collectChildReliefTable(formData: FormData): Record<string, { full: number; half: number }> {
  const out: Record<string, { full: number; half: number }> = {};
  for (const key of CHILD_RELIEF_CATEGORIES) {
    out[key] = {
      full: Number(formData.get(`childRelief_${key}_full`)) || 0,
      half: Number(formData.get(`childRelief_${key}_half`)) || 0,
    };
  }
  return out;
}

/**
 * r255 420ebab5 — the WRITE half of the Income Tax (PCB) card (see `applyStatutorySection`).
 */
async function applyTaxSection(
  s: Awaited<ReturnType<typeof requireAdmin>>,
  formData: FormData,
): Promise<void> {
  const personId = String(formData.get('personId'));
  const pack = packFor('MY');
  if (!pack) throw new Error('No localization pack for MY');
  try { await pack.statutory.setTax(s, {
    personId,
    employmentId:String(formData.get('employmentId')??''),
    expectedCompanyId:String(formData.get('expectedTaxCompanyId')??''),
    expectedSelectionVersion:formData.has('expectedTaxSelectionVersion')?Number(formData.get('expectedTaxSelectionVersion')):undefined,
    expectedApplicabilityEpoch:formData.has('expectedTaxApplicabilityEpoch')?Number(formData.get('expectedTaxApplicabilityEpoch')):undefined,
    taxNumber: (formData.get('taxNumber') as string) || null,
    taxCategory: Number(formData.get('taxCategory')) || 1,
    ...(formData.has('taxCircumstance')&&!['1','2','3'].includes(String(formData.get('taxCircumstance')))?{taxCircumstance:String(formData.get('taxCircumstance'))}:{}),
    taxResidency: String(formData.get('taxResidency')??''),
    // ADR 0183 — the custom PCB number, posted only while a custom Income Tax Resident choice is shown.
    ...(formData.has('customPcbValue')?{customPcbValue:String(formData.get('customPcbValue')??'')}:{}),
    numChildren: Number(formData.get('numChildren')) || 0,
    childReliefMode: (formData.get('childReliefMode') as string) || 'manual',
    employerBearsTax: formData.get('employerBearsTax') === 'on',
    // Item d64d0df4 — Disabled Individual is a Yes/No SELECT, not a checkbox, so read the value rather
    // than `=== 'on'`. Anything other than an explicit 'yes' (including a missing field, which is what a
    // caller predating this control sends) is No — the default that reproduces today's PCB exactly.
    disabledIndividual: formData.get('disabledIndividual') === 'yes',
    // Item d64d0df4 — Disabled Spouse, same Yes/No select shape as the field above. Anything other
    // than an explicit 'yes' (including a missing field) is No.
    disabledSpouse: formData.get('disabledSpouse') === 'yes',
    // Item d64d0df4 — the 'auto_table' category grid, posted as one field per category+share
    // ("childRelief_<category>_full" / "_half"). Collected here into the stored shape and handed to
    // the pack setter, which validates it (whole numbers ≥ 0, unknown keys dropped, empty ⇒ null).
    // NOTE it is sent on EVERY save, not only in auto_table mode: the setter overwrites the whole tax
    // column set, so omitting it in another mode would erase a grid the admin keyed earlier and would
    // silently move their tax the next time they switched back.
    childReliefTable: collectChildReliefTable(formData),
  }); } catch(error){
    if(error instanceof Error&&error.name==='TaxSelectionError'&&'code' in error){
      const t=await getTranslations('payroll.taxConfiguration');
      const code=['confirmation_required','invalid_scheme','citizenship_unknown','not_resident','stale_context','not_found','custom_value_missing','custom_value_invalid'].includes(String(error.code))?String(error.code):'saveFailed';
      throw new Error(t(`error_${code}`));
    }
    throw error;
  }
}

export async function setTaxAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  try {
    await applyTaxSection(s, formData);
  } catch (e) {
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(publicErrorMessage(e))}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Saved`));
}

/**
 * Feedback 0df0c635 — save ONLY the Others Statutory controls (today: "Subject to HRDF").
 * The Others Statutory card is its own partial-save card on the Bank & Statutory tab (like the Bank and
 * Income Tax cards), so it needs a dedicated partial-update action that leaves the rest of the statutory
 * row untouched. requireAdmin gates it like the sibling statutory actions; the pack setter appends
 * `employee.others-statutory.updated` (before/after).
 *
 * Feedback 57840a6e — the control is a THREE-option select, not a checkbox, so the form now carries the
 * full tri-state and this action must stop collapsing it: '' (or a missing field) ⇒ null "follow the
 * company's HRDF registration default", 'yes' ⇒ true, 'no' ⇒ false. The old `=== 'on'` coercion turned
 * every save of an untouched card into an explicit false, permanently excluding that employee from the
 * HRD Corp levy even after the company set a 0.5%/1.0% rate. setOthersStatutoryMY already stores null for
 * any non-boolean, so nothing below the action changes.
 */
export async function setOthersStatutoryAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  try {
    await applyOthersStatutorySection(s, formData);
  } catch (e) {
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(publicErrorMessage(e))}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Saved`));
}

/**
 * r255 420ebab5 — the WRITE half of the Others Statutory card (see `applyStatutorySection`).
 *
 * DECLARED AFTER ITS ACTION ON PURPOSE, unlike its four siblings. Two guards read this file as text and
 * slice it from `export async function setOthersStatutoryAction` — one to the end of the file
 * (test/hrdf-subject.test.ts), one to the next exported action (test/hrdf-registration-visibility.test.ts) —
 * to assert that the "Subject to HRDF" tri-state is still mapped rather than collapsed to a checkbox's 'on'.
 * Moving the mapping ABOVE the action would put it outside both slices and quietly retire two guards that
 * pin a real bug (feedback 57840a6e: a collapsed checkbox pinned employees to an explicit No).
 */
async function applyOthersStatutorySection(
  s: Awaited<ReturnType<typeof requireAdmin>>,
  formData: FormData,
): Promise<void> {
  const personId = String(formData.get('personId'));
  const pack = packFor('MY');
  const hrdfChoice = formData.get('subjectToHrdf');
  if (!pack) throw new Error('No localization pack for MY');
  await pack.statutory.setOthersStatutory(s, {
    personId,
    subjectToHrdf: hrdfChoice === 'yes' ? true : hrdfChoice === 'no' ? false : null,
  });
}

/**
 * r423 (83c0d3c8) — the WRITE half of the Location Assignment card: the "Use Geofencing for Clocking" switch
 * and the clocking locations it needs, as ONE section with ONE writer (`setClockingControl`). It replaced
 * two sections — the site list (`clocking`) and the toggle + radius override (`geofencing`) — which saved
 * independently, so the switch could be saved on with nothing assigned. The radius override is retired.
 *
 * The switch is a checkbox: off posts nothing, which is OFF. The section is only ever applied when the
 * operator touched the card (components/tab-save-scope.tsx), so an absent box is never read as a change
 * nobody made. OFF clears the assignments; ON with no usable location is refused by the service in the
 * plan's words. The multi-select posts one entry per chosen site and nothing when none is chosen.
 */
async function applyClockingControlSection(
  s: Awaited<ReturnType<typeof requireAdmin>>,
  formData: FormData,
): Promise<void> {
  const employmentId = String(formData.get('employmentId'));
  try {
    await setClockingControl(s, {
      employmentId,
      enabled: formData.get('geofencingEnabled') === 'on',
      clockingLocationIds: formData.getAll('clockingLocationIds').map(String),
    });
  } catch (e) {
    // The two refusals this card is designed around, in the reader's language. Anything else passes through.
    if (e instanceof ClockingLocationRequiredError || e instanceof ClockingLocationNotAvailableError) {
      const tc = await getTranslations('people.detail.clocking');
      throw new Error(tc(e instanceof ClockingLocationRequiredError ? 'locationRequired' : 'locationNotAvailable'));
    }
    throw e;
  }
}

export async function setClockingControlAction(formData: FormData) {
  const s = await requireAdmin();
  const employmentId = String(formData.get('employmentId'));
  try {
    await applyClockingControlSection(s, formData);
  } catch (e) {
    redirect(withTab(formData, `/admin/personnel/${employmentId}?error=${encodeURIComponent(publicErrorMessage(e))}`));
  }
  revalidatePath(`/admin/personnel/${employmentId}`);
  redirect(withTab(formData, `/admin/personnel/${employmentId}?toast=Saved`));
}

/**
 * r430 (board item b8ca6efe) — save ONLY the Web Clocking Attendance Photo setting. No standalone per-card
 * action exists for this one (the card has no `action={…}` form, only the Attendance tab's consolidated
 * Save reaches it — see the note on webClockingPhotoCard in page.tsx), so this is reached ONLY through
 * saveAttendanceTabAction → runTabSave, unlike its siblings above which also keep an individually-postable
 * door. An unrecognised value falls back to 'not_required' — the three radios never post anything else, so
 * this only matters against a crafted request, and refusing outright would be reachable from THIS door
 * alone, which is worse than the safe default every employee already starts on.
 */
async function applyAttendancePhotoSection(
  s: Awaited<ReturnType<typeof requireAdmin>>,
  formData: FormData,
): Promise<void> {
  const raw = String(formData.get('attendancePhotoSetting') ?? '');
  const setting: AttendancePhotoSetting = raw === 'required' || raw === 'optional' ? raw : 'not_required';
  await setAttendancePhotoSetting(s, {
    employmentId: String(formData.get('employmentId')),
    setting,
  });
}

/** Inline failures keep standalone form drafts mounted. Redirects remain framework control flow. */
export async function saveMovementPageAction(_state:string|null,data:FormData):Promise<string|null>{
 try{
   const mode=String(data.get('movementPage')??'');
   if(mode==='new')await createMovementEventAction(data);
   else if(mode==='edit')await editMovementEventAction(data);
   else if(mode==='correct-hire')await correctHireDetailsAction(data);
   else throw new Error('Invalid movement action.');
   return null;
 }catch(error){unstable_rethrow(error);return publicErrorMessage(error);}
}
