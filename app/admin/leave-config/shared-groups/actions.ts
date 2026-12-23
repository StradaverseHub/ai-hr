'use server';

import { getTranslations } from 'next-intl/server';

import { requireAdmin } from '@/lib/authz';
import {
  createLeaveSharedGroup,
  deleteLeaveSharedGroup,
  updateLeaveSharedGroup,
  LeaveSharedGroupInputError,
  LeaveSharedGroupInUseError,
  LeaveSharedGroupNameTakenError,
  LeaveSharedGroupNotFoundError,
  LeaveSharedGroupOtherCompaniesError,
  LeaveTypeAlreadyGroupedError,
} from '@/core/leave-shared-group';
import {
  parseGroupDays,
  SHARED_GROUP_ISSUE_MAX,
  type SharedGroupField,
  type SharedGroupIssueReason,
} from '@/lib/leave-shared-group-rules';
import { publicErrorMessage } from '@/lib/public-error';

/** What the form shows after a refusal: a message per field, `form` for one that belongs to no field. */
export type SharedGroupErrors = Partial<Record<SharedGroupField | 'form', string>>;
export type SaveSharedGroupResult = { ok: true; id: string } | { ok: false; errors: SharedGroupErrors };
export type DeleteSharedGroupResult = { ok: true; name: string } | { ok: false; message: string };

/**
 * 0fad018e — save a shared leave group: create one, or with an `id` save that group as the form has it.
 *
 * It answers with a value and never redirects: a refusal goes beside the field it is about, with everything typed still on
 * screen, and the app frame is not drawn again (lib/action-navigation.ts). Every field is posted every time, the maximum
 * included: an empty one means no limit (parseGroupDays), never a limit of zero days.
 */
export async function saveLeaveSharedGroupAction(fd: FormData): Promise<SaveSharedGroupResult> {
  const s = await requireAdmin();
  const id = String(fd.get('id') ?? '');
  const group = {
    name: String(fd.get('name') ?? ''),
    description: String(fd.get('description') ?? ''),
    totalLimitDays: parseGroupDays(String(fd.get('totalLimitDays') ?? '')),
    maxDaysPerApplication: parseGroupDays(String(fd.get('maxDaysPerApplication') ?? '')),
    essPlacement: String(fd.get('essPlacement') ?? ''),
    leaveTypeIds: fd.getAll('leaveTypeIds').map(String).filter(Boolean),
  };
  try {
    if (!id) return { ok: true, id: (await createLeaveSharedGroup(s, group)).id };
    await updateLeaveSharedGroup(s, { id, ...group });
    return { ok: true, id };
  } catch (e) {
    return { ok: false, errors: await saveRefusal(e) };
  }
}

async function saveRefusal(e: unknown): Promise<SharedGroupErrors> {
  const t = await getTranslations('admin.leave.sharedGroup');
  if (e instanceof LeaveSharedGroupNameTakenError) return { name: t('errorNameTaken', { name: e.groupName }) };
  if (e instanceof LeaveTypeAlreadyGroupedError) {
    return { leaveTypeIds: t('errorAlreadyGrouped', { type: e.leaveTypeName, group: e.groupName }) };
  }
  if (e instanceof LeaveSharedGroupInputError) {
    return { [e.field]: t(`issue.${e.reason}`, { max: SHARED_GROUP_ISSUE_MAX[e.reason as SharedGroupIssueReason] ?? 0 }) };
  }
  if (e instanceof LeaveSharedGroupNotFoundError) return { form: t('errorNotFound') };
  return { form: publicErrorMessage(e) };
}

/** 0fad018e — delete the group with the posted `id`, or say why it is kept. Answers with a value, as the save does. */
export async function deleteLeaveSharedGroupAction(fd: FormData): Promise<DeleteSharedGroupResult> {
  const s = await requireAdmin();
  try {
    return { ok: true, name: (await deleteLeaveSharedGroup(s, { id: String(fd.get('id') ?? '') })).name };
  } catch (e) {
    const t = await getTranslations('admin.leave.sharedGroup');
    if (e instanceof LeaveSharedGroupInUseError) return { ok: false, message: t('deleteInUse', { count: e.applications }) };
    if (e instanceof LeaveSharedGroupOtherCompaniesError) return { ok: false, message: t('deleteOtherCompanies') };
    if (e instanceof LeaveSharedGroupNotFoundError) return { ok: false, message: t('errorNotFound') };
    return { ok: false, message: publicErrorMessage(e) };
  }
}
