'use server';
/**
 * d2736b4c part 2 — leave type tab 5 "Who approves it": save a leave type's priority rules, convert the current
 * assignments once, test an employee, and search employees for the "Employees" condition. Every action needs an HR
 * administrator (the page's own guard, `requireAdmin`); the services and row security narrow a company-scoped
 * administrator to their companies. Nothing here revalidates: the editor redraws its page below the frame
 * (lib/action-navigation.ts `redrawPageKeepingFrame`), the read-cost standard for an island whose action answers
 * with a value.
 */
import { getTranslations } from 'next-intl/server';
import { requireAdmin } from '@/lib/authz';
import {
  LeaveRuleError,
  convertLeaveApprovalRules,
  saveLeaveApprovalRules,
  searchLeaveRuleEmployees,
  type LeaveRuleBasis,
  type LeaveRuleConversionReport,
  type LeaveRuleEmployee,
} from '@/core/leave-approval-rules';
import { previewLeaveTypeApproval, type LeaveTypeApprovalTest } from '@/core/leave';
import type { LeaveRuleProblemCode } from '@/lib/leave-approval-rules';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export type LeaveRuleActionError = { ok: false; code: LeaveRuleProblemCode | 'failed'; row: number | null; error: string };

async function refusal(e: unknown, where: string): Promise<LeaveRuleActionError> {
  const t = await getTranslations('leaveApprovalRules.errors');
  if (e instanceof LeaveRuleError) return { ok: false, code: e.code, row: e.row, error: t(e.code, { row: e.row ?? 0 }) };
  console.error(`${where} — unexpected failure:`, e);
  return { ok: false, code: 'failed', row: null, error: t('failed') };
}

export async function saveLeaveTypeApprovalRulesAction(input: { leaveTypeId: string; rules: unknown; basis: LeaveRuleBasis; reason?: string | null }):
  Promise<{ ok: true; changed: number } | LeaveRuleActionError> {
  const s = await requireAdmin();
  try {
    const result = await saveLeaveApprovalRules(s, { leaveTypeId: input?.leaveTypeId, rules: input?.rules, basis: input?.basis ?? [], reason: input?.reason ?? null });
    return { ok: true, changed: result.changed };
  } catch (e) {
    return refusal(e, 'saveLeaveTypeApprovalRulesAction');
  }
}

/** Dry run (`apply: false`) or the real conversion; both replay every employee's routing first. */
export async function convertLeaveApprovalAssignmentsAction(input: { apply: boolean }):
  Promise<{ ok: true; report: LeaveRuleConversionReport } | LeaveRuleActionError> {
  const s = await requireAdmin();
  try {
    const report = await convertLeaveApprovalRules(s, { apply: input?.apply === true });
    return { ok: true, report };
  } catch (e) {
    return refusal(e, 'convertLeaveApprovalAssignmentsAction');
  }
}

export async function previewLeaveTypeApprovalAction(input: { employmentId: string; leaveTypeId: string; days: number }):
  Promise<{ ok: true; result: LeaveTypeApprovalTest | null } | LeaveRuleActionError> {
  const s = await requireAdmin();
  const days = Number(input?.days);
  if (!UUID.test(String(input?.employmentId ?? '')) || !UUID.test(String(input?.leaveTypeId ?? '')) || !Number.isFinite(days) || days < 0 || days > 366)
    return refusal(new LeaveRuleError('invalid', 'Choose an employee and a number of days.'), 'previewLeaveTypeApprovalAction');
  try {
    return { ok: true, result: await previewLeaveTypeApproval(s, { employmentId: input.employmentId, leaveTypeId: input.leaveTypeId, days }) };
  } catch (e) {
    return refusal(e, 'previewLeaveTypeApprovalAction');
  }
}

export async function searchLeaveRuleEmployeesAction(input: { companyIds: string[]; query: string; after?: { name: string; id: string } | null }):
  Promise<{ ok: true; value: { rows: LeaveRuleEmployee[]; more: boolean } } | { ok: false; error: string }> {
  const s = await requireAdmin();
  try {
    return { ok: true, value: await searchLeaveRuleEmployees(s, input) };
  } catch (e) {
    const r = await refusal(e, 'searchLeaveRuleEmployeesAction');
    return { ok: false, error: r.error };
  }
}
