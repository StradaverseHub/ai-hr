import 'server-only';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';

import type { SessionContext } from '@/db/client';
import { leaveSharedGroupForm } from '@/core/leave-shared-group';
import { SHARED_GROUP_DEFAULT_PLACEMENT } from '@/lib/leave-groups';
import { PageHeader, pageWideCls } from '@/components/ui';
import { leaveConfigPageHeader } from '@/components/leave-config-map';
import { saveLeaveSharedGroupAction } from './actions';
import { SharedGroupBreadcrumb } from './breadcrumb';
import { SharedGroupForm } from './group-form';
import { sharedGroupsRoot } from './navigation';

/**
 * 0fad018e — one server renderer for Create (`id` null) and Edit. A new group starts Hidden: a shared balance appears on
 * employees' screens because someone chose it, never as a side effect of creating the group. An id that is not one of the
 * tenant's groups is a page that does not exist.
 */
export async function SharedGroupFormPage({ s, id }: { s: SessionContext; id: string | null }) {
  const [t, header, data] = await Promise.all([
    getTranslations('admin.leave.sharedGroup'),
    leaveConfigPageHeader('sharedGroups'),
    leaveSharedGroupForm(s, id),
  ]);
  if (!data) notFound();
  const { group, leaveTypes, applications } = data;
  return (
    <div className={pageWideCls}>
      <SharedGroupBreadcrumb list={header.title} current={group ? t('pathEdit') : t('pathCreate')} />
      <PageHeader
        title={group ? t('editTitle', { name: group.name }) : t('createTitle')}
        description={header.description}
        back={{ href: sharedGroupsRoot, label: t('back') }}
      />
      <SharedGroupForm
        groupId={group?.id ?? null}
        initial={{
          name: group?.name ?? '',
          description: group?.description ?? '',
          totalLimitDays: group ? String(group.totalLimitDays) : '',
          maxDaysPerApplication: group?.maxDaysPerApplication == null ? '' : String(group.maxDaysPerApplication),
          essPlacement: group?.essPlacement ?? SHARED_GROUP_DEFAULT_PLACEMENT,
          leaveTypeIds: group?.leaveTypeIds ?? [],
        }}
        leaveTypes={leaveTypes}
        applications={applications}
        saveAction={saveLeaveSharedGroupAction}
      />
    </div>
  );
}
