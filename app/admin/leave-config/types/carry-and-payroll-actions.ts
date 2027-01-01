'use server';

import { redirect } from 'next/navigation';
import { requireAdmin } from '@/lib/authz';
import { tableCarryCardHref } from '@/lib/leave-configuration-tabs';
import { publicErrorMessage } from '@/lib/public-error';
import { ENTITLEMENT_TEMPLATES } from '@/app/admin/_redirects';
import { cancelTableCarry, confirmTableCarry } from '@/core/table-carry';
import { leaveLockRefusal } from '../leave-busy-text';

/**
 * a32e894e Stage 2 — the two writes of carry forward by table, each behind the Leave Configuration gate every other
 * leave type setting uses (`requireAdmin()`), each validated and audited by its service:
 *  · confirmTableCarryAction — Entitlement tables, after the comparison: carry forward from the tables from the
 *    next leave year that has not opened for the type;
 *  · cancelTableCarryAction — take that back while the year has not opened.
 * (d5444f97: the pay items on Leave Policy are saved by the tab's one Save, `saveLeaveTypeTabAction`.)
 *
 * The leave type id is interpolated only into fixed internal paths after a UUID check, never used as a URL.
 * `redirect()` throws, so every success redirect is outside the try/catch.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idOf = (fd: FormData) => {
  const id = String(fd.get('leaveTypeId') ?? '').trim();
  return UUID.test(id) ? id : '';
};
const tablesBack = (id: string, message: { toast: string } | { error: string }): never =>
  redirect(tableCarryCardHref(id, { carryCompare: '1', ...message }));

export async function confirmTableCarryAction(formData: FormData) {
  const s = await requireAdmin();
  const id = idOf(formData);
  if (!id) redirect(`${ENTITLEMENT_TEMPLATES}?error=${encodeURIComponent('Leave type not found.')}`);
  const fromYear = Number(String(formData.get('fromYear') ?? ''));
  let year = fromYear;
  try {
    year = (await confirmTableCarry(s, { leaveTypeId: id, fromYear })).fromYear;
  } catch (e) {
    tablesBack(id, { error: publicErrorMessage(await leaveLockRefusal(e)) });
  }
  tablesBack(id, { toast: `Carry forward will come from the entitlement tables from leave year ${year}` });
}

export async function cancelTableCarryAction(formData: FormData) {
  const s = await requireAdmin();
  const id = idOf(formData);
  if (!id) redirect(`${ENTITLEMENT_TEMPLATES}?error=${encodeURIComponent('Leave type not found.')}`);
  try {
    await cancelTableCarry(s, { leaveTypeId: id });
  } catch (e) {
    tablesBack(id, { error: publicErrorMessage(await leaveLockRefusal(e)) });
  }
  tablesBack(id, { toast: "Carry forward stays on the leave type's own setting" });
}
