import { getTranslations } from 'next-intl/server';

import { requireAdmin } from '@/lib/authz';
import { leaveSharedGroupName, leaveSharedGroupsPage, SHARED_GROUP_SORTS } from '@/core/leave-shared-group';
import { ErrorBanner, PageHeader, btnPrimary } from '@/components/ui';
import Link from '@/components/intent-link';
import { LeaveSharedGroupConfig } from '@/components/leave-shared-group-config';
import { LeaveConfigMap, leaveConfigPageHeader } from '@/components/leave-config-map';
import { deleteLeaveSharedGroupAction } from './actions';
import { newSharedGroupHref } from './navigation';

/**
 * 50d9b809, 0fad018e — SHARED LEAVE GROUPS (`/admin/leave-config/shared-groups`), a Leave Settings page of its own.
 *
 * THE LIST ONLY. Creating and editing a group each have the full page beside this one (`new`, `[id]/edit`), so the list
 * stays short enough to scan. Search, sort and page are in the address, so Back returns to the same view.
 *
 * WHO CAN OPEN IT. A route on the existing `leaveConfig` screen key behind `requireAdmin`, as are the two form pages.
 *
 * WHAT A GROUP IS. Several LEAVE TYPES drawing on one shared allowance, across every company. It holds no employees; they
 * are covered through the leave types they are entitled to, so there is no employee or company choice here.
 *
 * SERVER COMPONENT. The list is the client island and receives serialisable props only: one page of rows, the view they
 * belong to and the delete action (test/server-client-boundary.test.ts pins the class).
 */
export default async function LeaveConfigSharedGroupsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; q?: string; sort?: string; dir?: string; after?: string; before?: string; saved?: string }>;
}) {
  const s = await requireAdmin();
  const params = await searchParams;
  const search = String(params.q ?? '').trim().slice(0, 100);
  const sort = SHARED_GROUP_SORTS.find((key) => key === params.sort) ?? 'name';
  const descending = params.dir === 'desc';

  const [t, header, page, savedName] = await Promise.all([
    getTranslations('admin.leave.sharedGroup'),
    leaveConfigPageHeader('sharedGroups'),
    leaveSharedGroupsPage(s, { search, sort, descending, after: params.after, before: params.before }),
    // The address says which group was saved; its name is read, never taken from the address.
    params.saved ? leaveSharedGroupName(s, params.saved) : null,
  ]);

  return (
    <div className="space-y-6">
      {/* One page under this row, so the tab row renders nothing but the "Back to Leave Settings" link.
          `current="sharedGroups"` because this IS that screen. */}
      <LeaveConfigMap current="sharedGroups" />
      <PageHeader
        title={header.title}
        description={header.description}
        actions={
          <Link href={newSharedGroupHref} className={btnPrimary}>
            + {t('create')}
          </Link>
        }
      />
      <ErrorBanner message={params.error} />
      <LeaveSharedGroupConfig
        page={page}
        view={{ search, sort, descending }}
        savedName={savedName}
        removeAction={deleteLeaveSharedGroupAction}
      />
    </div>
  );
}
