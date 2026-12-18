import { requireAdmin } from '@/lib/authz';
import { listLeaveReasons } from '@/packs/leave/service';
import { ErrorBanner, PageHeader } from '@/components/ui';
import { LeaveReasonsManager } from '@/components/leave/leave-reasons-manager';
import { LeaveConfigMap, leaveConfigPageHeader } from '@/components/leave-config-map';
import { createLeaveReasonAction, renameLeaveReasonAction, setLeaveReasonActiveAction } from './actions';

/**
 * f03e1456 — LEAVE REASONS (`/admin/leave-config/reasons`), a Leave Settings card of its own: the tenant's one flat
 * list of reasons employees pick from when applying for leave (core/leave-reason.ts, migration 10160).
 *
 * WHO CAN OPEN IT. A route on the existing `leaveConfig` screen key behind `requireAdmin`, like every other Leave
 * Settings page, so the people who can open Leave Settings today can open it and no new permission exists. The
 * service checks isAdmin again on every write and the table's row security refuses anyone else's write.
 *
 * WHAT IT SHOWS. Every reason, active and inactive, alphabetically, in one table with a search box and an
 * "Add New Reason" button above it. Saves and refusals return here (`?toast=` / `?error=`).
 *
 * SERVER COMPONENT. The manager is the client island and receives serialisable props only: the rows and three
 * server actions.
 */
export default async function LeaveConfigReasonsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const s = await requireAdmin();
  const header = await leaveConfigPageHeader('leaveReasons');
  const { error } = await searchParams;
  const reasons = await listLeaveReasons(s);

  return (
    <div className="space-y-6">
      <PageHeader title={header.title} description={header.description} />
      {/* One page under this row, so the tab row renders nothing but the "Back to Leave Settings" link. */}
      <LeaveConfigMap current="leaveReasons" />
      <ErrorBanner message={error} />
      {/* Keyed on the rows so a save re-mounts the manager with every form closed; a refusal changes no row, so the
          form stays open under the error banner. */}
      <LeaveReasonsManager
        key={JSON.stringify(reasons)}
        reasons={reasons}
        actions={{
          create: createLeaveReasonAction,
          rename: renameLeaveReasonAction,
          setActive: setLeaveReasonActiveAction,
        }}
      />
    </div>
  );
}
