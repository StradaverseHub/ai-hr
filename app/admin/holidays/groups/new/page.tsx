import { getTranslations } from 'next-intl/server';
import { requireAdmin } from '@/lib/authz';
import { listHolidays } from '@/core/admin';
import { PageHeader, ErrorBanner, pageWideCls } from '@/components/ui';
import { HolidayGroupForm } from '@/components/holiday-group-form';
import { createHolidayGroupAction } from '../../../actions';

/** 66b9acc6 (stage 1): full width (pageWideCls), like the Holiday Groups list.
 *  66b8f5a8 — dedicated "Add New" holiday-group page (not a popup). Group info section + holiday tick-list. */
export default async function NewHolidayGroupPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const s = await requireAdmin();
  const t = await getTranslations('admin.holidayGroups');
  const { error } = await searchParams;
  const holidays = await listHolidays(s, {});

  return (
    <div className={pageWideCls}>
      <PageHeader title={t('newTitle')} back={{ href: '/admin/holidays/groups', label: t('back') }} />
      <ErrorBanner message={error} />
      <HolidayGroupForm
        action={createHolidayGroupAction}
        value={{ name: '', code: null, description: null, active: true }}
        holidays={holidays}
        selectedIds={[]}
        // 66b9acc6 (stage 2) — a new group stores no automatic rule: until a year is ticked it gives National only (D1).
        automaticRule={{ archetype: 'standard', states: [], parentName: null }}
      />
    </div>
  );
}
