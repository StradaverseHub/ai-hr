'use server';

/**
 * 16282297 phase B — COMPLETE, the last step of the new leave type's set-up.
 *
 * The steps before have already saved the leave type and its tables; Complete writes nothing. It asks
 * `completeLeaveTypeSetup` (core/entitlement-selection.ts) to re-read the Review on the server and refuse while a table
 * has no name, a tier has no days, a selecting table holds nobody, or anybody is in two tables — so a post that skips
 * the greyed-out button finishes nothing. A refusal returns to the Review with the reason; success opens the leave type
 * on its tabs (`?leaveType=<id>`), where the other settings are.
 *
 * Behind `requireAdmin()`, the leave configuration administrator, as every other step. Measured with
 * `observeStatements` (test/leave-type-setup-read-budget-16282297.test.ts). Both returns go through the shared helpers
 * in app/admin/_redirects.ts, so this file adds no revalidation of its own.
 */
import { getTranslations } from 'next-intl/server';
import { requireAdmin } from '@/lib/authz';
import { ENTITLEMENTS, fail, failSetup, okEntitlements } from '@/app/admin/_redirects';
import {
  LeaveTypeSetupIncompleteError,
  OverlappingEntitlementSelectionError,
  completeLeaveTypeSetup,
} from '@/packs/leave/service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function completeLeaveTypeSetupAction(formData: FormData): Promise<void> {
  const s = await requireAdmin();
  const leaveTypeId = String(formData.get('leaveTypeId') ?? '').trim();
  const t = await getTranslations('admin.leaveTypeSetup');
  if (!UUID.test(leaveTypeId)) fail(ENTITLEMENTS, new Error(t('notFound')));
  let message: string;
  try {
    const review = await completeLeaveTypeSetup(s, { leaveTypeId });
    message = t('completed', { name: review.leaveType.name });
  } catch (e) {
    // The refusal is worded for the Review it returns to; anything else keeps the service's own public message.
    failSetup(
      e instanceof OverlappingEntitlementSelectionError
        ? new Error(t('completeRefusedOverlap', { count: e.conflictCount }))
        : e instanceof LeaveTypeSetupIncompleteError
          ? new Error(t('completeRefusedIncomplete'))
          : e,
      leaveTypeId,
      'review',
    );
  }
  okEntitlements(message, leaveTypeId);
}
