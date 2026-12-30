'use server';
/**
 * 86f2a191 — Settings > Leave > Approval Workflow as one ordered list: its saves and its questions. Every rule is the service's
 * (core/leave-workflow-list.ts, core/leave-workflow-values.ts); this file checks who asks, and words a refusal in the reader's language.
 *
 * Guard: `requireAdmin()`. What an administrator of some companies may change is decided by the service and again by row security.
 *
 * AN EMPLOYEE ID TYPED INTO THE SEARCH IS NOT KEPT ANYWHERE. It arrives in the body of a POST, and a failure is logged by its database
 * state alone: the message of a failed statement carries what was asked.
 *
 * NO ACTION REDRAWS THE APP FRAME (ADR 0181): each answers with a value, and the page redraws itself below the frame.
 */
import { getTranslations } from 'next-intl/server';
import { LeaveDependencyUnavailable } from '@/core/leave-dependency-lock';
import { ApprovalTemplateRefusedError, OlderApprovalSourceError } from '@/core/leave-approval-template-fields';
import { LeaveWorkflowChosenError } from '@/core/leave-type-workflow';
import {
  archiveLeaveWorkflow, deleteLeaveWorkflow, leaveWorkflowArchiveCheck, restoreLeaveWorkflow, saveLeaveWorkflow, saveLeaveWorkflowOrder, searchLeaveWorkflowEmployees,
  type LeaveWorkflowEmployeeAnswer, type LeaveWorkflowInput,
} from '@/core/leave-workflow-list';
import { foreignLeaveWorkflowValues, searchLeaveWorkflowCompanies, searchLeaveWorkflowValues, type LeaveWorkflowValueKey, type LeaveWorkflowValuePage } from '@/core/leave-workflow-values';
import { requireAdmin } from '@/lib/authz';
import { pgErrorDetail } from '@/lib/db-error';
import { LeaveWorkflowError, type LeaveWorkflowForeignValue } from '@/lib/leave-workflow-order';
import { publicErrorMessage } from '@/lib/public-error';
import { olderSourceRefusal } from './labels';
import { choosingLeaveTypeWords } from './page-data';

type Answer<T> = { ok: true; value: T } | { ok: false; error: string };
export type SaveWorkflowAnswer = { ok: true; id: string; name: string; created: boolean } | { ok: false; error: string; foreign?: readonly LeaveWorkflowForeignValue[] };
export type OrderAnswer = { ok: true; version: number } | { ok: false; error: string; stale: boolean };

async function refusal(e: unknown): Promise<string> {
  if (e instanceof LeaveWorkflowError) return (await getTranslations('leaveApprovalTemplates.workflows.refused'))(e.code);
  if (e instanceof OlderApprovalSourceError) return olderSourceRefusal(e.sources);
  // The levels and the CC people are refused in the words the form has always shown.
  if (e instanceof ApprovalTemplateRefusedError) return e.message;
  if (e instanceof LeaveDependencyUnavailable) return (await getTranslations('admin.leaveTypeList.reason'))('busy');
  if (e instanceof LeaveWorkflowChosenError) {
    const t = await getTranslations('leaveApprovalTemplates.chosen');
    return t(e.act, { names: (await choosingLeaveTypeWords()).namesOf(e.leaveTypes) });
  }
  return publicErrorMessage(e);
}
async function answered<T>(act: () => Promise<T>): Promise<Answer<T>> {
  try {
    return { ok: true, value: await act() };
  } catch (e) {
    return { ok: false, error: await refusal(e) };
  }
}

/** Adds a workflow (`id` null) or saves one. `foreign`: the chosen values that no chosen company has, which the form marks. */
export async function saveLeaveWorkflowAction(id: string | null, input: LeaveWorkflowInput): Promise<SaveWorkflowAnswer> {
  const s = await requireAdmin();
  try {
    return { ok: true, ...(await saveLeaveWorkflow(s, id, input)) };
  } catch (e) {
    return { ok: false, error: await refusal(e), ...(e instanceof LeaveWorkflowError && e.values.length ? { foreign: e.values } : {}) };
  }
}

/** Before Archive is confirmed: how many employees no other workflow covers. */
export async function checkLeaveWorkflowArchiveAction(id: string): Promise<Answer<{ uncovered: number }>> {
  const s = await requireAdmin();
  return answered(() => leaveWorkflowArchiveCheck(s, id));
}
export async function archiveLeaveWorkflowAction(id: string): Promise<Answer<{ name: string }>> {
  const s = await requireAdmin();
  return answered(() => archiveLeaveWorkflow(s, id));
}
export async function restoreLeaveWorkflowAction(id: string): Promise<Answer<{ name: string }>> {
  const s = await requireAdmin();
  return answered(() => restoreLeaveWorkflow(s, id));
}
export async function deleteLeaveWorkflowAction(id: string): Promise<Answer<{ name: string }>> {
  const s = await requireAdmin();
  return answered(() => deleteLeaveWorkflow(s, id));
}

/** Save Order: the whole list as it stands on the page, with the version it was read at. */
export async function saveLeaveWorkflowOrderAction(input: { version: number; ids: string[] }): Promise<OrderAnswer> {
  const s = await requireAdmin();
  try {
    return { ok: true, ...(await saveLeaveWorkflowOrder(s, input ?? { version: null, ids: null })) };
  } catch (e) {
    return { ok: false, error: await refusal(e), stale: e instanceof LeaveWorkflowError && e.code === 'stale' };
  }
}

/** Which workflow decides the leave of the employees whose Employee ID holds this text. */
export async function searchLeaveWorkflowEmployeesAction(search: string): Promise<{ ok: true; value: LeaveWorkflowEmployeeAnswer } | { ok: false }> {
  const s = await requireAdmin();
  try {
    return { ok: true, value: await searchLeaveWorkflowEmployees(s, search) };
  } catch (e) {
    console.error('searchLeaveWorkflowEmployeesAction failed; database state:', pgErrorDetail(e).sqlState ?? 'none');
    return { ok: false };
  }
}

type PageInput = { search: string; after: LeaveWorkflowValueKey | null };
export async function searchLeaveWorkflowCompaniesAction(input: PageInput): Promise<Answer<LeaveWorkflowValuePage>> {
  const s = await requireAdmin();
  return answered(() => searchLeaveWorkflowCompanies(s, input ?? {}));
}

/** One page of the values of one field that the chosen companies use. */
export async function searchLeaveWorkflowValuesAction(input: PageInput & { field: string; allCompanies: boolean; companyIds: string[] }): Promise<Answer<LeaveWorkflowValuePage>> {
  const s = await requireAdmin();
  return answered(async () => {
    if (input?.field !== 'employmentTypes') return searchLeaveWorkflowValues(s, { ...input });
    // The database holds a type's key ("full_time"); people search for its name, and there are only a few.
    const t = await getTranslations('org.types');
    const page = await searchLeaveWorkflowValues(s, { ...input, search: '', after: null });
    const typed = String(input.search ?? '').trim().toLowerCase();
    const rows = page.rows.map((row) => ({ ...row, label: t.has(row.value) ? t(row.value) : row.value })).filter((row) => row.label.toLowerCase().includes(typed));
    return { rows, next: null, total: { count: rows.length, capped: false } };
  });
}

/** The chosen values that no chosen company has, asked when HR changes the companies (D5). */
export async function checkLeaveWorkflowValuesAction(input: { allCompanies: boolean; companyIds: string[]; eligibility: unknown }): Promise<Answer<LeaveWorkflowForeignValue[]>> {
  const s = await requireAdmin();
  return answered(() => foreignLeaveWorkflowValues(s, { allCompanies: input?.allCompanies === true, companyIds: Array.isArray(input?.companyIds) ? input.companyIds : [], eligibility: input?.eligibility }));
}
