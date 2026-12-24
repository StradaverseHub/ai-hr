'use server';

import { getSession } from '@/lib/session';
import { isModuleEnabledOrFalse } from '@/core/entitlements';
import {
  SubmissionError,
  addSubmissionAttachment,
  addSubmissionLine,
  addSubmissionReviewer,
  closeRemainingLines,
  createSubmission,
  decideSubmission,
  deleteSubmissionConfig,
  importSubmissionLines,
  removeSubmissionAttachment,
  removeSubmissionLines,
  removeSubmissionReviewer,
  saveSubmissionConfig,
  saveSubmissionHeader,
  searchSubmissionPeople,
  searchSubmitterEmployees,
  setSubmissionConfigActive,
  startSubmissionCheck,
  startSubmissionTransfer,
  submissionEligibility,
  submissionPeriodChoices,
  submitSubmission,
  updateSubmissionLine,
  withdrawSubmission,
  type BlockedRow,
  type ConfigPerson,
  type EligibleEmployee,
  type ImportRowError,
  type LineDraft,
  type SubmissionPeriodChoices,
  type SubmitterEmployee,
} from '@/packs/payroll/service';
import type { ActionNavigation } from '@/lib/action-navigation';
import type { AfterCutoff, LineProblem } from '@/lib/payroll-txn-submission-model';
import { todayInKualaLumpur } from '@/lib/hr-date';

/**
 * Board 6e7d2d2f — the server actions of Payroll > My Payroll Transaction Submission, Payroll > Transaction Submission (HR
 * review) and Payroll > Settings > Transaction Submission Settings. Every write and lookup goes through its ONE owner
 * (core/payroll-txn-submission.ts and core/payroll-txn-submission-config.ts, through the payroll pack), which re-checks
 * the caller's own access itself: the one configuration of a submission for its submitter, payroll administration of the
 * company for a reviewer, and of every company in a configuration. Row security and the status guard (10690) refuse again.
 * The Payroll module must be on. VALUE-RETURNING (ADR 0181 decision 4): no revalidatePath, refresh or redirect; the
 * islands redraw the page below the frame themselves. A refusal answers with a stable code the screen translates.
 */
export type SubmissionActionResult =
  | { ok: true; version?: number; navigate?: string; added?: number; errors?: ImportRowError[]; jobId?: string; duplicates?: number; late?: boolean }
  | { ok: false; code: string; problems?: LineProblem[]; columns?: string[]; rows?: BlockedRow[]; cutoffOn?: string };

/** A submitter's own page, and the settings page (payroll administrators). */
const MINE = '/payroll/my-transaction-submission';
const SETTINGS = '/payroll/setup/transaction-submission';

async function payrollSession() {
  const s = await getSession();
  return isModuleEnabledOrFalse(s, 'payroll') ? s : null;
}

function refused(e: unknown): SubmissionActionResult {
  if (e instanceof SubmissionError) return { ok: false, code: e.code, problems: e.detail?.problems, rows: e.detail?.rows, cutoffOn: e.detail?.cutoffOn,
    columns: e.detail?.columns ?? (e.detail?.header ? [e.detail.header] : undefined) };
  console.error('transaction submission action failed', e);
  return { ok: false, code: 'unexpected' };
}

/** Create submission (a form): one of the caller's configurations, a company of it, a payroll month and a payroll cycle. Opens it. */
export async function createSubmissionAction(formData: FormData): Promise<ActionNavigation> {
  const s = await payrollSession();
  if (!s) return { navigate: `${MINE}?error=module` };
  try {
    const { id } = await createSubmission(s, { configId: formData.get('configId'), companyId: formData.get('companyId'), payPeriod: formData.get('payPeriod'),
      payrollCycleId: formData.get('payrollCycleId'), description: formData.get('description'), today: todayInKualaLumpur() });
    return { navigate: `${MINE}/${id}` };
  } catch (e) {
    const r = refused(e);
    return { navigate: `${MINE}?create=1&error=${r.ok ? 'unexpected' : r.code}` };
  }
}

/** The pickers: the submitter's employee search in one configuration, the payroll cycles of a company and month with whether
 *  each still takes transactions, and on the settings page the search for people to name and who matches the chosen fields. */
export async function submissionLookupAction(input: { kind: 'employees'; configId: string; companyId: string; payPeriod: string; term: string }
  | { kind: 'periods'; companyId: string; payPeriod: string } | { kind: 'people'; term: string } | { kind: 'eligible'; companyIds: string[]; criteria: unknown }):
  Promise<{ ok: true; employees?: SubmitterEmployee[]; periods?: SubmissionPeriodChoices | null; people?: ConfigPerson[]; eligible?: { count: number; employees: EligibleEmployee[] } }
    | { ok: false; code: string }> {
  const s = await payrollSession();
  if (!s) return { ok: false, code: 'module' };
  try {
    if (input.kind === 'employees') return { ok: true, employees: await searchSubmitterEmployees(s, input) };
    if (input.kind === 'periods') return { ok: true, periods: await submissionPeriodChoices(s, input) };
    if (input.kind === 'people') return { ok: true, people: await searchSubmissionPeople(s, String(input.term ?? '')) };
    if (input.kind === 'eligible' && Array.isArray(input.companyIds)) return { ok: true, eligible: await submissionEligibility(s, { companyIds: input.companyIds, criteria: input.criteria, today: todayInKualaLumpur() }) };
    return { ok: false, code: 'invalid' };
  } catch (e) {
    const r = refused(e);
    return { ok: false, code: r.ok ? 'unexpected' : r.code };
  }
}

/** The submitter's edits to a draft or returned submission (its rows, configuration, month, cycle and description), and Submit /
 *  Withdraw. */
export async function submissionEditAction(input:
  | { op: 'addLine'; id: string; expectedVersion: number; line: LineDraft }
  | { op: 'updateLine'; id: string; expectedVersion: number; lineId: string; line: LineDraft }
  | { op: 'removeLines'; id: string; expectedVersion: number; lineIds: string[] }
  | { op: 'import'; id: string; expectedVersion: number; csvText: string }
  | { op: 'header'; id: string; expectedVersion: number; configId?: string; payPeriod: string; payrollCycleId: string | null; description: string }
  | { op: 'submit' | 'withdraw'; id: string; expectedVersion: number }
  | { op: 'removeAttachment'; id: string; attachmentId: string }): Promise<SubmissionActionResult> {
  const s = await payrollSession();
  if (!s) return { ok: false, code: 'module' };
  try {
    switch (input.op) {
      case 'addLine': return { ok: true, ...(await addSubmissionLine(s, input)) };
      case 'updateLine': return { ok: true, ...(await updateSubmissionLine(s, input)) };
      case 'removeLines': return { ok: true, ...(await removeSubmissionLines(s, input)) };
      case 'import': return { ok: true, ...(await importSubmissionLines(s, input)) };
      case 'header': return { ok: true, ...(await saveSubmissionHeader(s, input)) };
      case 'submit': { const r = await submitSubmission(s, { ...input, today: todayInKualaLumpur() }); return { ok: true, version: r.version, late: r.late }; }
      case 'withdraw': await withdrawSubmission(s, input); return { ok: true, navigate: MINE };
      case 'removeAttachment': await removeSubmissionAttachment(s, input); return { ok: true };
      default: return { ok: false, code: 'invalid' };
    }
  } catch (e) {
    return refused(e);
  }
}

/** A supporting file (multipart form: id, file). */
export async function submissionAttachmentAction(formData: FormData): Promise<SubmissionActionResult> {
  const s = await payrollSession();
  if (!s) return { ok: false, code: 'module' };
  const file = formData.get('file');
  if (!(file instanceof File)) return { ok: false, code: 'attachment' };
  try {
    await addSubmissionAttachment(s, { id: formData.get('id'), fileName: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
    return { ok: true };
  } catch (e) {
    return refused(e);
  }
}

/** A payroll administrator's Start review, Return, Reject and Confirm, then Check before transfer, Transfer (every row, or
 *  knowingly only the valid ones) and Close the remaining rows. */
export async function submissionReviewAction(input: { op: 'start' | 'return' | 'reject' | 'confirm' | 'check' | 'transfer' | 'closeRest'; id: string; expectedVersion: number; reason?: string;
  checkId?: string; validOnly?: boolean }):
  Promise<SubmissionActionResult> {
  const s = await payrollSession();
  if (!s) return { ok: false, code: 'module' };
  try {
    if (input.op === 'check') return { ok: true, jobId: (await startSubmissionCheck(s, input)).jobId };
    if (input.op === 'transfer') return { ok: true, jobId: (await startSubmissionTransfer(s, { id: input.id, expectedVersion: input.expectedVersion, checkId: input.checkId, validOnly: input.validOnly === true })).jobId };
    if (input.op === 'closeRest') {
      const r = await closeRemainingLines(s, { id: input.id, expectedVersion: input.expectedVersion, reason: input.reason });
      return r.closed ? { ok: true, version: r.version } : { ok: false, code: 'noLines' };
    }
    if (!['start', 'return', 'reject', 'confirm'].includes(input.op)) return { ok: false, code: 'invalid' };
    const r = await decideSubmission(s, { id: input.id, expectedVersion: input.expectedVersion, decision: input.op as 'start' | 'return' | 'reject' | 'confirm', reason: input.reason });
    // Every row was in Individual Transaction already: that was recorded instead of what was pressed.
    if (r.status === 'transferred') return { ok: false, code: 'alreadyTransferred' };
    return { ok: true, version: r.version };
  } catch (e) {
    return refused(e);
  }
}

/** Settings: configurations (payroll administrators of every company in one), and per company who is told about its
 *  submissions. */
export async function submissionSettingsAction(input:
  | { op: 'saveConfig'; id?: string; expectedVersion?: number; name: string; description?: string; active: boolean; masterEmployeeIds: string[]; companyIds: string[];
      criteria: Record<string, string[] | string>; componentIds: string[]; cutoffDay: string | number | null; afterCutoff: AfterCutoff }
  | { op: 'setConfigActive'; id: string; expectedVersion: number; active: boolean }
  | { op: 'deleteConfig'; id: string; expectedVersion: number }
  | { op: 'addReviewer'; companyId: string; appUserId: string }
  | { op: 'removeReviewer'; reviewerId: string }): Promise<SubmissionActionResult> {
  const s = await payrollSession();
  if (!s) return { ok: false, code: 'module' };
  try {
    switch (input.op) {
      case 'saveConfig': {
        if (!Array.isArray(input.masterEmployeeIds) || !Array.isArray(input.companyIds) || !Array.isArray(input.componentIds)) return { ok: false, code: 'invalid' };
        const saved = await saveSubmissionConfig(s, { ...input, active: input.active === true });
        return { ok: true, version: saved.version, navigate: SETTINGS };
      }
      case 'setConfigActive': return { ok: true, ...(await setSubmissionConfigActive(s, { ...input, active: input.active === true })) };
      case 'deleteConfig': await deleteSubmissionConfig(s, input); return { ok: true, navigate: SETTINGS };
      case 'addReviewer': await addSubmissionReviewer(s, input); return { ok: true };
      case 'removeReviewer': await removeSubmissionReviewer(s, input); return { ok: true };
      default: return { ok: false, code: 'invalid' };
    }
  } catch (e) {
    return refused(e);
  }
}
