'use server';
/**
 * a32e894e revision 4 — what the leave type prompts ask the server when they open, for ONE leave type each time. The
 * list never carries these answers, so it costs no read per row. Read-only: nothing is written and no lock is taken; the
 * action behind the prompt asks again.
 *
 * Guard: `requireAdmin()`, the gate of every Leave Configuration screen and action. The reads run under the session's
 * tenant and row security; what the delete rule must know about companies this administrator cannot see comes back as a
 * kind of record only (migration 10540), so the reason never names or counts anything there.
 *
 * b3a88b4c adds the question "Follow RL Credit" asks before it is ticked, with the same rules: numbers for the companies this
 * administrator manages, and nothing written. ea12f4c1 adds the question Entitlement Type asks before No Balance is chosen.
 *
 * ba72bef2 adds the question the Approval Workflow field asks when HR saves a new choice: who approves now and who would after
 * it, by company. Asked only of an administrator of every company, who is the only one who can save the choice.
 */
import { getTranslations } from 'next-intl/server';
import { requireAdmin } from '@/lib/authz';
import { leaveTypeArchiveCheck } from '@/core/admin';
import { noBalancePreview } from '@/core/leave-no-balance';
import { leaveTypeDeleteCheck } from '@/core/leave-type-delete';
import { leaveTypeIdFrom } from '@/lib/leave-configuration-tabs';
import { previewLeaveTypeWorkflowChange, type LeaveWorkflowOutcome } from '@/core/leave-type-workflow-change';
import { followReplacementCreditPreview, readEmployeePicks, type FollowReplacementCreditPreview } from '@/packs/leave/service';
import { approvalTemplateLabels } from '../approval-chains/labels';
import { levelInWords } from '../approval-chains/level-words';
import { namedInTemplates } from '../approval-chains/page-data';
import { leaveTypeDeleteReason, leaveTypeRefusalText } from './leave-type-refusals';

/** "Make {name} inactive?": how many applications still wait for a decision. */
export async function checkLeaveTypeInactiveAction(
  leaveTypeId: string,
): Promise<{ ok: true; pendingApplications: number } | { ok: false; error: string }> {
  const s = await requireAdmin();
  const id = leaveTypeIdFrom(leaveTypeId);
  const check = id ? await leaveTypeArchiveCheck(s, { leaveTypeId: id }) : null;
  if (!check) return { ok: false, error: (await getTranslations('admin.leaveTypeList.reason'))('gone') };
  return { ok: true, pendingApplications: check.pendingApplications };
}

/** "Delete {name}?": the one reason it cannot be deleted, or none. */
export async function checkLeaveTypeDeleteAction(leaveTypeId: string): Promise<{ allowed: true } | { allowed: false; reason: string }> {
  const s = await requireAdmin();
  const id = leaveTypeIdFrom(leaveTypeId);
  const verdict = id ? await leaveTypeDeleteCheck(s, { leaveTypeId: id }) : null;
  if (!verdict) return { allowed: false, reason: (await getTranslations('admin.leaveTypeList.reason'))('gone') };
  const reason = await leaveTypeDeleteReason(verdict);
  return reason == null ? { allowed: true } : { allowed: false, reason };
}

export type FollowReplacementCreditCheck =
  | { ok: true; counts: NonNullable<FollowReplacementCreditPreview['counts']> }
  | { ok: false; error: string };

/** "Follow RL Credit?": what ticking the box means today, in numbers, or why it cannot be ticked. */
export async function checkFollowReplacementCreditAction(leaveTypeId: string): Promise<FollowReplacementCreditCheck> {
  const s = await requireAdmin();
  const id = leaveTypeIdFrom(leaveTypeId);
  if (!id) return { ok: false, error: (await getTranslations('admin.leaveTypeList.reason'))('gone') };
  try {
    const preview = await followReplacementCreditPreview(s, { leaveTypeId: id });
    if (preview.counts) return { ok: true, counts: preview.counts };
    const t = await getTranslations('admin.followReplacementCredit');
    return { ok: false, error: t('refused.entitlement_table', { count: preview.tables.length, tables: preview.tables.map((x) => `“${x.name}”`).join(', ') }) };
  } catch (e) {
    return { ok: false, error: await leaveTypeRefusalText(e) };
  }
}

/** One way applications are approved, in words: the workflow's name (null: the built-in steps, or steps an assignment holds
 *  itself), its steps in order, and who is copied. */
export type WorkflowOutcomeWords = { workflow: string | null; steps: string; cc: string | null };
export type LeaveTypeWorkflowCheck =
  | {
      ok: true;
      /** Companies that change in the same way are one entry, named in full. */
      changed: { companies: string[]; now: WorkflowOutcomeWords[]; after: WorkflowOutcomeWords[] }[];
      unchanged: number;
    }
  | { ok: false; error: string };

/** "Change who approves?": what the chosen approval workflow (or none) would change today, or why it cannot be chosen. */
export async function checkLeaveTypeWorkflowAction(leaveTypeId: string, approvalTemplateId: string | null): Promise<LeaveTypeWorkflowCheck> {
  const s = await requireAdmin();
  const id = leaveTypeIdFrom(leaveTypeId);
  const gone = async () => ({ ok: false as const, error: (await getTranslations('admin.leaveTypeList.reason'))('gone') });
  if (!id) return gone();
  try {
    const change = await previewLeaveTypeWorkflowChange(s, { leaveTypeId: id, approvalTemplateId: approvalTemplateId ? String(approvalTemplateId) : null });
    if (!change) return gone();
    if (change.changed.length === 0) return { ok: true, changed: [], unchanged: change.unchanged };
    const outcomes = change.changed.flatMap((c) => [...c.now, ...c.after]);
    const people = new Map((await readEmployeePicks(s, namedInTemplates(outcomes))).map((p) => [p.id, p.name]));
    const nameOf = (employmentId: string) => people.get(employmentId) ?? null;
    const { kindLabels, words } = await approvalTemplateLabels();
    const list = await getTranslations('leaveApprovalTemplates.list');
    const inWords = ({ workflow, levels, cc }: LeaveWorkflowOutcome): WorkflowOutcomeWords => {
      const chosen = cc.flatMap((c) => (c.kind === 'specific_employee' ? [nameOf(c.employmentId)] : []));
      const named = chosen.filter((name): name is string => name !== null);
      const copied = [
        ...(cc.some((c) => c.kind === 'direct_manager') ? [list('ccSuperior')] : []),
        ...named,
        ...(chosen.length > named.length ? [list('ccEmployees', { count: chosen.length - named.length })] : []),
      ];
      return { workflow, steps: levels.map((level) => levelInWords(level, words, kindLabels, nameOf)).join(' → '), cc: copied.length ? copied.join(', ') : null };
    };
    const rows = new Map<string, { companies: string[]; now: WorkflowOutcomeWords[]; after: WorkflowOutcomeWords[] }>();
    for (const { company, ...sides } of change.changed) {
      const now = sides.now.map(inWords);
      const after = sides.after.map(inWords);
      const key = JSON.stringify([now, after]);
      const row = rows.get(key);
      if (row) row.companies.push(company);
      else rows.set(key, { companies: [company], now, after });
    }
    return { ok: true, changed: [...rows.values()], unchanged: change.unchanged };
  } catch (e) {
    return { ok: false, error: await leaveTypeRefusalText(e) };
  }
}

export type NoBalanceCheck = { ok: true; employees: number } | { ok: false; error: string };

/** ea12f4c1 — "No Balance": how many employees still have a balance of this leave type, or why it cannot be chosen. */
export async function checkNoBalanceAction(leaveTypeId: string): Promise<NoBalanceCheck> {
  const s = await requireAdmin();
  const id = leaveTypeIdFrom(leaveTypeId);
  if (!id) return { ok: false, error: (await getTranslations('admin.leaveTypeList.reason'))('gone') };
  try {
    return { ok: true, employees: (await noBalancePreview(s, { leaveTypeId: id })).employees };
  } catch (e) {
    return { ok: false, error: await leaveTypeRefusalText(e) };
  }
}
