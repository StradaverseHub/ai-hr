import { getTranslations } from 'next-intl/server';
import { requireAdmin } from '@/lib/authz';
import { requireConfigSection } from '../guard';
import { Card, ErrorBanner, PageHeader } from '@/components/ui';
import { settingsBack } from '@/app/payroll/setup/back';
import { StatutoryTabs } from '@/components/statutory-tabs';
import { StatutoryComponentForm } from '@/components/statutory-component-form';
import { rm, Row, VersionBadge, OverrideHistoryTable, buildComponentDefaults, buildComponentLabels } from '../shared';

const SELF = '/payroll/configuration/ot';

/** Overtime tab (board a7d320fa): the Employment Act overtime wage ceiling and the rest-day and public-holiday
 * excess-hours multipliers, back beside the other statutory bodies from Attendance › Settings › Work Schedule &
 * Overtime Rates (where e776d17d had put them). The same 'ot' slice, form and setStatutoryComponentAction as before, so
 * every stored value and every reader in payroll is unchanged; only the screen moved. Access is Statutory
 * Configuration's own. */
export default async function OvertimeConfigPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const s = await requireAdmin();
  const t = await getTranslations('payroll.config');
  const { error } = await searchParams;
  const back = await settingsBack();
  const pack = await requireConfigSection('ot');

  const [{ ruleset, components }, componentOverrides] = await Promise.all([
    pack.statutoryConfig.readActive(s),
    pack.statutoryConfig.listComponents(s),
  ]);
  const defaults = buildComponentDefaults(ruleset);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader title={t('body_ot')} description={t('subtitle')} back={back} />
      <StatutoryTabs active="ot" />
      <ErrorBanner message={error} />

      <Card id="overtime-rates" className="scroll-mt-6 p-4">
        <div className="flex items-start justify-between gap-2">
          <h2 className="text-sm font-semibold">{t('secOt')}</h2>
          <VersionBadge version={components.ot.version} source={components.ot.source} label={t(`src_${components.ot.source}`)} />
        </div>
        <p className="mt-1 text-xs text-muted-foreground">{t('otNote')}</p>
        <div className="mt-2 divide-y divide-border">
          <Row label={t('otWageCeiling')} value={rm(defaults.ot.wageCeiling)} />
          <Row label={t('otRestDayExcessMultiplier')} value={`${defaults.ot.restDayExcessMultiplier}×`} />
          <Row label={t('otHolidayExcessMultiplier')} value={`${defaults.ot.holidayExcessMultiplier}×`} />
        </div>
        <p className="mt-2 rounded-lg border border-amber-300/60 bg-amber-50/60 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          {t('otWageCeilingLegalNote')}
        </p>
        <p className="mt-2 text-xs text-muted-foreground">{t('otMultipliersNote')}</p>
      </Card>

      <Card className="p-4">
        <h2 className="text-sm font-semibold">{t('componentTitle')}</h2>
        <p className="mt-1 text-xs text-muted-foreground">{t('componentIntro')}</p>
        <StatutoryComponentForm defaults={defaults} labels={buildComponentLabels(t, SELF)} lockedBody="ot" returnTo={SELF} />
        <OverrideHistoryTable rows={componentOverrides.filter((co) => co.body === 'ot')} t={t} />
      </Card>
    </div>
  );
}
