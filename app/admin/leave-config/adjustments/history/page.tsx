import { requireAdmin } from '@/lib/authz';
import { AdjustmentListScreen, type AdjustmentListSearchParams } from '../list-screen';

/** 864b2f2d — VIEW HISTORY: every leave adjustment ever made, with the filters, details and Reverse of the landing page, and
 *  the link to the records of past resets. */
export default async function LeaveAdjustmentHistoryPage({ searchParams }: { searchParams: Promise<AdjustmentListSearchParams> }) {
  const session = await requireAdmin();
  return <AdjustmentListScreen session={session} view="history" searchParams={searchParams} />;
}
