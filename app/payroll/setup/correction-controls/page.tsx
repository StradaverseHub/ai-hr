import { getTranslations } from 'next-intl/server';
import { scopedAdmin } from '@/lib/scope';
import { isGroupAdmin } from '@/lib/authz-model';
import { settingEnabledOrDefault } from '@/core/entitlements';
import { PageHeader, pageWideCls } from '@/components/ui';
import { PayrollCorrectionsForm } from '../corrections-form';

/** ADR-0162: the reset/removal and unlock switches, one audited writer, group admins only (read-only for others). */
export default async function PayrollCorrectionControlsPage() {
  const { s } = await scopedAdmin();
  const t = await getTranslations('payroll.setup');
  return <div className={pageWideCls}>
    <PageHeader title={t('corrections.title')} back={{ href: '/payroll/setup', label: t('title') }}/>
    <PayrollCorrectionsForm
      resetEnabled={settingEnabledOrDefault(s, 'payroll.reset_enabled')}
      unlockEnabled={settingEnabledOrDefault(s, 'payroll.unlock_enabled')}
      canEdit={isGroupAdmin(s)}
      labels={{
        title: t('corrections.title'), label: t('corrections.label'),
        description: t('corrections.description'),
        unlockLabel: t('corrections.unlockLabel'), unlockDescription: t('corrections.unlockDescription'),
        scope: t('corrections.scope'),
        readOnly: t('corrections.readOnly'), save: t('corrections.save'),
        saving: t('corrections.saving'), saved: t('corrections.saved'),
      }}
    />
  </div>;
}
