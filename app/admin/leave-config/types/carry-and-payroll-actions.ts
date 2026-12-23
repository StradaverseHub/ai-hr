'use server';

import { redirect } from 'next/navigation';
import { requireAdmin } from '@/lib/authz';
import { publicErrorMessage } from '@/lib/public-error';
import { ENTITLEMENT_TEMPLATES } from '@/app/admin/_redirects';
import { LEAVE_PAYROLL_IMPACT_HREF, leaveTypeScreenHref } from '@/lib/leave-configuration-tabs';
import { setLeaveTypeUnpaidPayItem } from '@/core/leave-unpaid-pay-item';
import { cancelTableCarry, confirmTableCarry } from '@/core/table-carry';

/**
 * a32e894e Stages 2 and 3 — the three writes the item adds, each behind the Leave Configuration gate every other
 * leave type setting uses (`requireAdmin()`), each validated and audited by its service:
 *  · setLeaveTypeUnpaidPayItemAction — Payroll Impact › Unpaid Leave: name (or clear) the deduction pay item;
 *  · confirmTableCarryAction — Entitlement tables, after the comparison: carry forward from the tables from the
 *    next leave year that has not opened for the type;
 *  · cancelTableCarryAction — take that back while the year has not opened.
 *
 * The leave type id is interpolated only into fixed internal paths after a UUID check, never used as a URL.
 * `redirect()` throws, so every success redirect is outside the try/catch.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idOf = (fd: FormData) => {
  const id = String(fd.get('leaveTypeId') ?? '').trim();
  return UUID.test(id) ? id : '';
};
const payrollBack = (id: string, message: { toast?: string; error?: string }): never => redirect(leaveTypeScreenHref(id, 'payroll', message));
const tablesBack = (id: string, q: string): never =>
  redirect(`${ENTITLEMENT_TEMPLATES}?leaveType=${id}&carryCompare=1&${q}#table-carry-compare`);

export async function setLeaveTypeUnpaidPayItemAction(formData: FormData) {
  const s = await requireAdmin();
  const id = idOf(formData);
  if (!id) redirect(`${LEAVE_PAYROLL_IMPACT_HREF}&error=${encodeURIComponent('Leave type not found.')}`);
  const payItemId = String(formData.get('unpaidPayItemId') ?? '').trim() || null;
  try {
    await setLeaveTypeUnpaidPayItem(s, { leaveTypeId: id, payItemId });
  } catch (e) {
    payrollBack(id, { error: publicErrorMessage(e) });
  }
  payrollBack(id, { toast: payItemId ? 'Saved the unpaid leave pay item' : 'Cleared the unpaid leave pay item' });
}

export async function confirmTableCarryAction(formData: FormData) {
  const s = await requireAdmin();
  const id = idOf(formData);
  if (!id) redirect(`${ENTITLEMENT_TEMPLATES}?error=${encodeURIComponent('Leave type not found.')}`);
  const fromYear = Number(String(formData.get('fromYear') ?? ''));
  let year = fromYear;
  try {
    year = (await confirmTableCarry(s, { leaveTypeId: id, fromYear })).fromYear;
  } catch (e) {
    tablesBack(id, `error=${encodeURIComponent(publicErrorMessage(e))}`);
  }
  tablesBack(id, `toast=${encodeURIComponent(`Carry forward will come from the entitlement tables from leave year ${year}`)}`);
}

export async function cancelTableCarryAction(formData: FormData) {
  const s = await requireAdmin();
  const id = idOf(formData);
  if (!id) redirect(`${ENTITLEMENT_TEMPLATES}?error=${encodeURIComponent('Leave type not found.')}`);
  try {
    await cancelTableCarry(s, { leaveTypeId: id });
  } catch (e) {
    tablesBack(id, `error=${encodeURIComponent(publicErrorMessage(e))}`);
  }
  tablesBack(id, `toast=${encodeURIComponent("Carry forward stays on the leave type's own setting")}`);
}
