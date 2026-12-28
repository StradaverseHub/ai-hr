'use server';
/**
 * a32e894e revision 4 — what the two leave type prompts ask the server when they open, for ONE leave type each time. The
 * list never carries these answers, so it costs no read per row. Read-only: nothing is written and no lock is taken; the
 * action behind the prompt asks again.
 *
 * Guard: `requireAdmin()`, the gate of every Leave Configuration screen and action. The reads run under the session's
 * tenant and row security; what the delete rule must know about companies this administrator cannot see comes back as a
 * kind of record only (migration 10540), so the reason never names or counts anything there.
 *
 * b3a88b4c adds the question "Follow RL Credit" asks before it is ticked, with the same rules: numbers for the companies this
 * administrator manages, and nothing written. ea12f4c1 adds the question Entitlement Type asks before No Balance is chosen.
 */
import { getTranslations } from 'next-intl/server';
import { requireAdmin } from '@/lib/authz';
import { leaveTypeArchiveCheck } from '@/core/admin';
import { noBalancePreview } from '@/core/leave-no-balance';
import { leaveTypeDeleteCheck } from '@/core/leave-type-delete';
import { leaveTypeIdFrom } from '@/lib/leave-configuration-tabs';
import { followReplacementCreditPreview, type FollowReplacementCreditPreview } from '@/packs/leave/service';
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
