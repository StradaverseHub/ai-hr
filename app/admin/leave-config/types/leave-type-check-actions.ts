'use server';
/**
 * a32e894e revision 4 — what the two leave type prompts ask the server when they open, for ONE leave type each time. The
 * list never carries these answers, so it costs no read per row. Read-only: nothing is written and no lock is taken; the
 * action behind the prompt asks again.
 *
 * Guard: `requireAdmin()`, the gate of every Leave Configuration screen and action. The reads run under the session's
 * tenant and row security; what the delete rule must know about companies this administrator cannot see comes back as a
 * kind of record only (migration 10540), so the reason never names or counts anything there.
 */
import { getTranslations } from 'next-intl/server';
import { requireAdmin } from '@/lib/authz';
import { leaveTypeArchiveCheck } from '@/core/admin';
import { leaveTypeDeleteCheck } from '@/core/leave-type-delete';
import { leaveTypeIdFrom } from '@/lib/leave-configuration-tabs';
import { leaveTypeDeleteReason } from './leave-type-refusals';

/** "Make {name} inactive?": how many applications still wait for a decision. */
export async function leaveTypeInactiveCheckAction(
  leaveTypeId: string,
): Promise<{ ok: true; pendingApplications: number } | { ok: false; error: string }> {
  const s = await requireAdmin();
  const id = leaveTypeIdFrom(leaveTypeId);
  const check = id ? await leaveTypeArchiveCheck(s, { leaveTypeId: id }) : null;
  if (!check) return { ok: false, error: (await getTranslations('admin.leaveTypeList.reason'))('gone') };
  return { ok: true, pendingApplications: check.pendingApplications };
}

/** "Delete {name}?": the one reason it cannot be deleted, or none. */
export async function leaveTypeDeleteCheckAction(leaveTypeId: string): Promise<{ allowed: true } | { allowed: false; reason: string }> {
  const s = await requireAdmin();
  const id = leaveTypeIdFrom(leaveTypeId);
  const verdict = id ? await leaveTypeDeleteCheck(s, { leaveTypeId: id }) : null;
  if (!verdict) return { allowed: false, reason: (await getTranslations('admin.leaveTypeList.reason'))('gone') };
  const reason = await leaveTypeDeleteReason(verdict);
  return reason == null ? { allowed: true } : { allowed: false, reason };
}
