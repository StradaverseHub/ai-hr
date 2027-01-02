import { redirect } from 'next/navigation';

import { requireAdmin } from '@/lib/authz';

/**
 * ea0042b0 — Run Earned Accrual is gone: Generate Entitlement adds the same days, for a chosen month too, and the Automatic
 * Entitlement Scheduler adds them by itself. Bookmarks and old notices open Generate Entitlement, after the check this address
 * always had. Nothing of the old address is carried over: the page read no query.
 */
export default async function LeaveConfigEarnedAccrualRedirect() {
  await requireAdmin();
  redirect('/admin/leave-config/generate');
}
