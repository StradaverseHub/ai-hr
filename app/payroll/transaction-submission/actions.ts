'use server';

import { getSession } from '@/lib/session';
import { isModuleEnabledOrFalse } from '@/core/entitlements';
import {
  SubmissionError,
  addSubmissionAttachment,
  addSubmissionLine,
  addSubmissionReviewer,
  createSubmission,
  decideSubmission,
  grantablePayItems,
  importSubmissionLines,
  removeSubmissionAttachment,
  removeSubmissionLines,
  removeSubmissionReviewer,
  saveSubmissionCutoff,
  saveSubmissionDescription,
  saveSubmitterGrant,
  searchCompanyLogins,
  searchSubmitterEmployees,
  startSubmissionTransfer,
  submitSubmission,
  withdrawSubmission,
  type ImportRowError,
  type LineDraft,
  type OfferedPayItem,
  type SubmitterEmployee,
} from '@/packs/payroll/service';
import type { ActionNavigation } from '@/lib/action-navigation';
import type { LineProblem } from '@/lib/payroll-txn-submission-model';
import { todayInKualaLumpur } from '@/lib/hr-date';

/**
 * Board 6e7d2d2f — Payroll › Transaction Submission. Every write and lookup goes through the ONE owner,
 * core/payroll-txn-submission.ts (through the payroll pack), which re-checks the caller's submitter grant, reviewer row
 * or payroll administration of the company itself; row security and the status guard (migration 10180) refuse again.
 * The Payroll module must be on. VALUE-RETURNING (ADR 0181 decision 4): no revalidatePath, refresh or redirect; the
 * islands redraw the page below the frame themselves. A refusal answers with a stable code the screen translates.
 */
export type SubmissionActionResult =
  | { ok: true; version?: number; navigate?: string; added?: number; errors?: ImportRowError[]; jobId?: string; duplicates?: number; late?: boolean }
  | { ok: false; code: string; problems?: LineProblem[]; columns?: string[] };

const BASE = '/payroll/transaction-submission';

async function payrollSession() {
  const s = await getSession();
  return isModuleEnabledOrFalse(s, 'payroll') ? s : null;
}

function refused(e: unknown): SubmissionActionResult {
  if (e instanceof SubmissionError) return { ok: false, code: e.code, problems: e.detail?.problems, columns: e.detail?.columns ?? (e.detail?.header ? [e.detail.header] : undefined) };
  console.error('transaction submission action failed', e);
  return { ok: false, code: 'unexpected' };
}

/** New submission (a form): one company the caller holds an active grant for and one payroll month. Opens it. */
export async function createSubmissionAction(formData: FormData): Promise<ActionNavigation> {
  const s = await payrollSession();
  if (!s) return { navigate: `${BASE}?error=module` };
  try {
    const { id } = await createSubmission(s, { companyId: formData.get('companyId'), payPeriod: formData.get('payPeriod'),
      description: formData.get('description'), today: todayInKualaLumpur() });
    return { navigate: `${BASE}/${id}` };
  } catch (e) {
    const r = refused(e);
    return { navigate: `${BASE}?error=${r.ok ? 'unexpected' : r.code}` };
  }
}

/** The pickers: the submitter's employee search, the settings login search and a company's grantable Pay Items. */
export async function submissionLookupAction(input: { kind: 'employees'; companyId: string; payPeriod: string; term: string }
  | { kind: 'logins'; companyId: string; term: string } | { kind: 'payItems'; companyId: string }):
  Promise<{ ok: true; employees?: SubmitterEmployee[]; logins?: { appUserId: string; name: string; employeeCode: string | null }[]; payItems?: OfferedPayItem[] } | { ok: false; code: string }> {
  const s = await payrollSession();
  if (!s) return { ok: false, code: 'module' };
  try {
    if (input.kind === 'employees') return { ok: true, employees: await searchSubmitterEmployees(s, input) };
    if (input.kind === 'logins') return { ok: true, logins: await searchCompanyLogins(s, input.companyId, input.term) };
    if (input.kind === 'payItems') return { ok: true, payItems: await grantablePayItems(s, input.companyId) };
    return { ok: false, code: 'invalid' };
  } catch (e) {
    const r = refused(e);
    return { ok: false, code: r.ok ? 'unexpected' : r.code };
  }
}

/** The submitter's edits to a draft or returned submission, and Submit / Withdraw. */
export async function submissionEditAction(input:
  | { op: 'addLine'; id: string; expectedVersion: number; line: LineDraft }
  | { op: 'removeLines'; id: string; expectedVersion: number; lineIds: string[] }
  | { op: 'import'; id: string; expectedVersion: number; csvText: string }
  | { op: 'description'; id: string; expectedVersion: number; description: string }
  | { op: 'submit' | 'withdraw'; id: string; expectedVersion: number }
  | { op: 'removeAttachment'; id: string; attachmentId: string }): Promise<SubmissionActionResult> {
  const s = await payrollSession();
  if (!s) return { ok: false, code: 'module' };
  try {
    switch (input.op) {
      case 'addLine': return { ok: true, ...(await addSubmissionLine(s, input)) };
      case 'removeLines': return { ok: true, ...(await removeSubmissionLines(s, input)) };
      case 'import': return { ok: true, ...(await importSubmissionLines(s, input)) };
      case 'description': await saveSubmissionDescription(s, input); return { ok: true };
      case 'submit': { const r = await submitSubmission(s, { ...input, today: todayInKualaLumpur() }); return { ok: true, version: r.version, late: r.late }; }
      case 'withdraw': await withdrawSubmission(s, input); return { ok: true, navigate: `${BASE}?toast=withdrawn` };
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

/** A reviewer's Start review, Return, Reject, Confirm and Transfer. */
export async function submissionReviewAction(input: { op: 'start' | 'return' | 'reject' | 'confirm' | 'transfer'; id: string; expectedVersion: number; reason?: string }):
  Promise<SubmissionActionResult> {
  const s = await payrollSession();
  if (!s) return { ok: false, code: 'module' };
  try {
    if (input.op === 'transfer') return { ok: true, jobId: (await startSubmissionTransfer(s, input)).jobId };
    if (!['start', 'return', 'reject', 'confirm'].includes(input.op)) return { ok: false, code: 'invalid' };
    const r = await decideSubmission(s, { id: input.id, expectedVersion: input.expectedVersion, decision: input.op as 'start' | 'return' | 'reject' | 'confirm', reason: input.reason });
    return { ok: true, version: r.version };
  } catch (e) {
    return refused(e);
  }
}

/** Settings (payroll administrators of the company): a submitter's grant and Pay Items, reviewers, the monthly cut-off day. */
export async function submissionSettingsAction(input:
  | { op: 'grant'; companyId: string; appUserId: string; active: boolean; componentIds: string[] }
  | { op: 'addReviewer'; companyId: string; appUserId: string }
  | { op: 'removeReviewer'; reviewerId: string }
  | { op: 'cutoff'; companyId: string; cutoffDay: number | null }): Promise<SubmissionActionResult> {
  const s = await payrollSession();
  if (!s) return { ok: false, code: 'module' };
  try {
    if (input.op === 'grant') { await saveSubmitterGrant(s, input); return { ok: true }; }
    if (input.op === 'addReviewer') { await addSubmissionReviewer(s, input); return { ok: true }; }
    if (input.op === 'removeReviewer') { await removeSubmissionReviewer(s, input); return { ok: true }; }
    if (input.op === 'cutoff') { await saveSubmissionCutoff(s, input); return { ok: true }; }
    return { ok: false, code: 'invalid' };
  } catch (e) {
    return refused(e);
  }
}
