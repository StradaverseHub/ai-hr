import { redirect } from 'next/navigation';
import { requireAdmin } from '@/lib/authz';
import { PageHeader } from '@/components/ui';
import { LeaveConfigMap, leaveConfigPageHeader } from '@/components/leave-config-map';
import { listLeaveHistoryImportRuns } from '@/core/leave-history-import';
import { LeaveHistoryImport } from '../history-import/leave-history-import';

/**
 * 91a2a986 — IMPORT LEAVE HISTORY (`/admin/leave-config/data-import`). Same route, key and permission as the
 * combined Leave Data Import screen it was; only its values changed. Carry forward has its own card again
 * (623cd002), so this page opens straight on the leave history steps — no Import Type to choose — and its
 * import log lists leave history imports only.
 *
 * Old bookmarks: `?type=bf` (the combined screen's carry-forward choice) goes to Import Carry Forward;
 * `?type=history`, no type, and the retired /history-import address all land here.
 */
export default async function LeaveHistoryImportPage({ searchParams }: { searchParams: Promise<{ type?: string | string[] }> }) {
  const s = await requireAdmin();
  if ((await searchParams).type === 'bf') redirect('/admin/leave-config/bf-import');
  const header = await leaveConfigPageHeader('leaveDataImport');
  const runs = await listLeaveHistoryImportRuns(s);
  return <div className="space-y-6"><PageHeader title={header.title} description={header.description} /><LeaveConfigMap current="leaveDataImport" /><LeaveHistoryImport runs={runs} /></div>;
}
