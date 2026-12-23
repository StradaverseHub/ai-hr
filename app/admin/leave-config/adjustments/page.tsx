import { requireAdmin } from '@/lib/authz';
import { AdjustmentListScreen, type AdjustmentListSearchParams } from './list-screen';

/**
 * a6fe37fc / 864b2f2d — LEAVE ADJUSTMENTS (`/admin/leave-config/adjustments`): the adjustments of the last 12 months, with
 * Import, View History and Add Adjustment at the top. `/admin/leave/adjustments` is an unguarded redirect stub to here.
 *
 * Making one is its own page (./new), and every one ever made is ./history. An adjustment made or reversed lands here with
 * its result in a toast.
 */
export default async function LeaveConfigAdjustmentsPage({ searchParams }: { searchParams: Promise<AdjustmentListSearchParams> }) {
  const session = await requireAdmin();
  return <AdjustmentListScreen session={session} view="recent" searchParams={searchParams} />;
}
