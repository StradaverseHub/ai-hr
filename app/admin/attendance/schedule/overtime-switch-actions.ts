'use server';

/**
 * Board 94b2edd0 — Schedule Group › Overtime › Switch over. The actions behind the panel (./overtime-rules-switch.tsx):
 *  - startOvertimeRulesCheckAction: queues the read-only check (bulk_job_kind 'overtime_rules_comparison', migration 10440).
 *  - acceptOvertimeRulesDifferencesAction: accepts the chosen employees' differences with one reason.
 *  - acceptOvertimeRulesGroupsAction: accepts Schedule Groups whose patterns have other rules and no compared day, with one reason.
 *  - switchOvertimeRulesAction: switches the company from the check's start date.
 * Each answers with a value and the panel draws the page below the frame again (ADR 0181 rule 4): no revalidatePath, no
 * redirect. requireAdmin stays OUTSIDE the try: a caller with no admin role is refused, never painted a message. Which
 * company the person may act on is decided once, in core/overtime-rules-switch.ts overtimeRulesAdministratorTx.
 */
import { requireAdmin } from '@/lib/authz';
import { publicErrorMessage } from '@/lib/public-error';
import { BULK_JOB_ALREADY_RUNNING, BulkJobError } from '@/core/bulk-job';
import {
  OvertimeRulesSwitchRefused,
  acceptOvertimeRulesDifferences,
  acceptOvertimeRulesGroups,
  startOvertimeRulesComparison,
  switchOvertimeRules,
  type OvertimeRulesRefusal,
} from '@/packs/attendance/service';

export type OvertimeRulesActionResult = { ok: true } | { ok: false; code: OvertimeRulesRefusal | 'running' | null; error: string };

async function answer(work: () => Promise<unknown>): Promise<OvertimeRulesActionResult> {
  try {
    await work();
    return { ok: true };
  } catch (e) {
    if (e instanceof OvertimeRulesSwitchRefused) return { ok: false, code: e.code, error: '' };
    if (e instanceof BulkJobError && e.message === BULK_JOB_ALREADY_RUNNING) return { ok: false, code: 'running', error: '' };
    return { ok: false, code: null, error: publicErrorMessage(e) };
  }
}

export async function startOvertimeRulesCheckAction(companyId: string, effectiveFrom: string): Promise<OvertimeRulesActionResult> {
  const s = await requireAdmin();
  return answer(() => startOvertimeRulesComparison(s, { companyId: String(companyId), effectiveFrom: String(effectiveFrom) }));
}

export async function acceptOvertimeRulesDifferencesAction(
  companyId: string, comparisonId: string, employmentIds: string[], reason: string,
): Promise<OvertimeRulesActionResult> {
  const s = await requireAdmin();
  return answer(() => acceptOvertimeRulesDifferences(s, { companyId: String(companyId), comparisonId: String(comparisonId),
    employmentIds: Array.isArray(employmentIds) ? employmentIds.map(String) : [], reason: String(reason ?? '') }));
}

export async function acceptOvertimeRulesGroupsAction(
  companyId: string, comparisonId: string, ruleIds: string[], reason: string,
): Promise<OvertimeRulesActionResult> {
  const s = await requireAdmin();
  return answer(() => acceptOvertimeRulesGroups(s, { companyId: String(companyId), comparisonId: String(comparisonId),
    ruleIds: Array.isArray(ruleIds) ? ruleIds.map(String) : [], reason: String(reason ?? '') }));
}

export async function switchOvertimeRulesAction(companyId: string, comparisonId: string): Promise<OvertimeRulesActionResult> {
  const s = await requireAdmin();
  return answer(() => switchOvertimeRules(s, { companyId: String(companyId), comparisonId: String(comparisonId) }));
}
