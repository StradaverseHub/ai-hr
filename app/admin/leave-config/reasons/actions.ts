'use server';

import { getTranslations } from 'next-intl/server';

import { LeaveDependencyUnavailable } from '@/core/leave-dependency-lock';
import { LeaveReasonNeededError } from '@/core/leave-type-reasons';
import { requireAdmin } from '@/lib/authz';
import {
  createLeaveReason,
  renameLeaveReason,
  setLeaveReasonActive,
  LeaveReasonNameRequiredError,
  LeaveReasonNameTakenError,
  LeaveReasonNameTooLongError,
  LeaveReasonNotFoundError,
  LEAVE_REASON_NAME_MAX,
} from '@/packs/leave/service';
import { fail, okToast } from '../../_redirects';

/** f03e1456 — the Leave Reasons page. Every save and refusal returns here, so the message lands beside the form. */
const LEAVE_REASONS = '/admin/leave-config/reasons';

async function failure(e: unknown): Promise<never> {
  const t = await getTranslations('admin.leaveReasons');
  if (e instanceof LeaveReasonNameRequiredError) return fail(LEAVE_REASONS, t('errorNameRequired'));
  if (e instanceof LeaveReasonNameTooLongError) return fail(LEAVE_REASONS, t('errorNameTooLong', { max: LEAVE_REASON_NAME_MAX }));
  if (e instanceof LeaveReasonNameTakenError) return fail(LEAVE_REASONS, t('errorNameTaken', { name: e.reasonName }));
  if (e instanceof LeaveReasonNotFoundError) return fail(LEAVE_REASONS, t('errorNotFound'));
  // df384f3d — the last active reason a Required leave type has, and which leave types those are.
  if (e instanceof LeaveReasonNeededError) {
    const names = e.leaveTypes.map((type) => (type.inactive ? t('neededByInactive', { name: type.name }) : type.name));
    return fail(LEAVE_REASONS, t('errorNeeded', { name: e.reasonName, names: names.join(', ') }));
  }
  // Switching a reason off waits its turn with the leave types' own saves (core/leave-dependency-lock.ts).
  if (e instanceof LeaveDependencyUnavailable) return fail(LEAVE_REASONS, (await getTranslations('admin.leaveTypeList.reason'))('busy'));
  return fail(LEAVE_REASONS, e);
}

export async function createLeaveReasonAction(fd: FormData) {
  const s = await requireAdmin();
  try {
    await createLeaveReason(s, { name: String(fd.get('name') ?? '') });
  } catch (e) {
    await failure(e);
  }
  const t = await getTranslations('admin.leaveReasons');
  okToast(LEAVE_REASONS, t('toastCreated'));
}

export async function renameLeaveReasonAction(fd: FormData) {
  const s = await requireAdmin();
  try {
    await renameLeaveReason(s, { id: String(fd.get('id') ?? ''), name: String(fd.get('name') ?? '') });
  } catch (e) {
    await failure(e);
  }
  const t = await getTranslations('admin.leaveReasons');
  okToast(LEAVE_REASONS, t('toastUpdated'));
}

/** Activate or deactivate, read BY VALUE from the always-posted hidden `active` field ('true' / 'false'), never by
 *  presence. The page asks for confirmation before a deactivation. */
export async function setLeaveReasonActiveAction(fd: FormData) {
  const s = await requireAdmin();
  const active = String(fd.get('active') ?? '') === 'true';
  try {
    await setLeaveReasonActive(s, { id: String(fd.get('id') ?? ''), active });
  } catch (e) {
    await failure(e);
  }
  const t = await getTranslations('admin.leaveReasons');
  okToast(LEAVE_REASONS, t(active ? 'toastActivated' : 'toastDeactivated'));
}
