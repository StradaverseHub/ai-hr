import { requireAdmin } from '@/lib/authz';
import { PageHeader } from '@/components/ui';
import { LeaveConfigMap, leaveConfigPageHeader } from '@/components/leave-config-map';
import { listLeaveBfImportRuns } from '@/core/leave-bf-import';
import { LeaveBfImport } from './leave-bf-import';

/**
 * 623cd002 — IMPORT CARRY FORWARD (`/admin/leave-config/bf-import`), its own Leave > Settings card again.
 *
 * The 1 October 2026 consolidation (8fcf22cd, commit 2c66762ace) turned this route into a redirect to the
 * combined Leave Data Import screen. The owner asked for the two imports to be separate, so this is the real
 * page once more: the existing carry-forward importer (core/leave-bf-import.ts, unchanged), its six steps
 * and its OWN import log — Details, error report and the one-time Roll back. Every batch made through the
 * combined screen is a row of the same run table, so it appears here with its batch number and can still be
 * rolled back once.
 *
 * Same layout as Import Leave History (91a2a986): heading and description through `leaveConfigPageHeader`,
 * the map (a group of one, so only the Back to Leave Settings link), then the island.
 *
 * TRUSTED-HR-ADMIN ONLY: `requireAdmin()` here and on all three server actions; the run log is admin-only at
 * the row level by the RLS policy in migration 0497, and the importer checks each row against the acting
 * admin's companies at preview time.
 *
 * SERVER COMPONENT. The run log is read here so it is RLS-scoped; commit and rollback revalidate this path.
 */
export default async function LeaveBfImportPage() {
  const s = await requireAdmin();
  const header = await leaveConfigPageHeader('leaveBfImport');
  const runs = await listLeaveBfImportRuns(s);

  return (
    <div className="space-y-6">
      <PageHeader title={header.title} description={header.description} />
      <LeaveConfigMap current="leaveBfImport" />
      <LeaveBfImport runs={runs} />
    </div>
  );
}
