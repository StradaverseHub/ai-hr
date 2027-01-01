import { getTranslations } from 'next-intl/server';
import { requireAdmin } from '@/lib/authz';
import { Button, Card, ErrorBanner, PageHeader } from '@/components/ui';
import { settingsBack } from '@/app/payroll/setup/back';
import { StatutoryTabs } from '@/components/statutory-tabs';
import { StatutoryConfigForm } from '@/components/statutory-config-form';
import { StatutoryComponentForm } from '@/components/statutory-component-form';
import type { StatutorySource } from '@/localization/my/statutory-config';
import Link from 'next/link';
import {
  pct,
  rm,
  fmtBandRange,
  Row,
  SourceMeta,
  VersionBadge,
  OverrideHistoryTable,
  buildComponentDefaults,
  buildComponentLabels,
} from '../shared';
import { requireConfigSection } from '../guard';
import { setEpfRoundingAction } from '../actions';
import { adminCompanyContextForPage } from '@/lib/scope';
import { EpfRoundingCard } from './rounding-card';

const BASE = '/payroll/configuration';
const SELF = `${BASE}/epf`;

/** EPF / KWSP configuration tab (31646c85 — per-body sub-menu redesign). Shows only EPF: its own built-in
 *  version record (ADR-0037 #6), the scalar rate view + inline scalar override, and an Advanced-edit entry
 *  into the band-table editor (Third Schedule Part A / E). No calculation logic changes here. */
export default async function EpfConfigPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string; error?: string; company?: string }>;
}) {
  const s = await requireAdmin();
  const t = await getTranslations('payroll.config');
  const { edit, error, company } = await searchParams;
  const back = await settingsBack();
  // Rung 5c (D4): resolve the acting company's pack; 404 unless it declares the EPF section.
  const pack = await requireConfigSection('epf');

  const [{ ruleset, components }, componentOverrides] = await Promise.all([
    pack.statutoryConfig.readActive(s),
    pack.statutoryConfig.listComponents(s),
  ]);
  const src = Object.fromEntries(pack.statutoryConfig.sources.map((x) => [x.key, x])) as Record<string, StatutorySource>;

  // ── Advanced edit: scoped band-table editor (EPF slice + shared ceilings). State + hidden payload still
  //    carry the FULL ruleset, so unrendered slices round-trip byte-identically; only EPF/Ceilings render. ──
  if (edit) {
    return (
      <div className="mx-auto max-w-5xl space-y-6">
        <PageHeader
          title={`${t('body_epf')} · ${t('editTitle')}`}
          back={back}
          actions={
            <Link href={SELF}>
              <Button variant="outline" size="sm">
                {t('view')}
              </Button>
            </Link>
          }
        />
        <StatutoryTabs active="epf" />
        <ErrorBanner message={error} />
        <Card className="border-amber-300/60 bg-amber-50/50 p-4 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          {t('safetyNote')}
        </Card>
        <StatutoryConfigForm
          ruleset={ruleset}
          defaultVersion={ruleset.version}
          epfScheduleFallback={pack.payroll.epfThirdSchedule}
          sections={['epf', 'ceilings']}
          cancelHref={SELF}
          returnTo={SELF}
        />
      </div>
    );
  }

  const epfOverrides = componentOverrides.filter((co) => co.body === 'epf');
  // Board db78f269 — the wages each Third Schedule table covers, from the row payroll starts charging at. The full
  // tables stay on Advanced edit. An override saved before these fields existed uses the built-in tables, as payroll does.
  const schedule = pack.payroll.epfThirdSchedule;
  const partA = ruleset.epf.partA ?? schedule.partA;
  const partE = ruleset.epf.partE ?? schedule.partE;

  // Board e742b5d2 — the EPF Contribution Rounding Method card. Its companies are the ones this administrator
  // reaches by a role in the current company selection (the cached company context the frame already read; board
  // 3a58ec92: the admin context, role-covered companies only), narrowed to Malaysian companies with their saved method
  // in ONE statement through the pack.
  const { allowed, scopeIds } = await adminCompanyContextForPage(s);
  const inScope = new Set(scopeIds);
  const roundingCompanies = (await pack.companyStatutory.listEpfRounding?.(
    s, allowed.filter((c) => inScope.has(c.id)).map((c) => c.id),
  )) ?? [];
  const roundingCompany = roundingCompanies.find((c) => c.companyId === company) ?? roundingCompanies[0];

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader
        title={t('body_epf')}
        description={t('subtitle')}
        back={back}
        actions={
          <Link href={`${SELF}?edit=1`}>
            <Button variant="outline" size="sm">
              {t('advancedEdit')}
            </Button>
          </Link>
        }
      />
      <StatutoryTabs active="epf" />
      <ErrorBanner message={error} />

      <Card className="p-4">
        <div className="flex items-start justify-between gap-2">
          <h2 className="text-sm font-semibold">{t('secEpf')}</h2>
          <VersionBadge version={components.epf.version} source={components.epf.source} label={t(`src_${components.epf.source}`)} />
        </div>
        <div className="mt-2 divide-y divide-border">
          <Row label={t('epfEmployeeRate')} value={pct(ruleset.epf.employeeRate)} />
          <Row label={t('epfEmployerRateLow')} value={pct(ruleset.epf.employerRateLow)} />
          <Row label={t('epfEmployerRateHigh')} value={pct(ruleset.epf.employerRateHigh)} />
          <Row label={t('epfEmployerThreshold')} value={rm(ruleset.epf.employerThreshold)} />
          <Row label={t('epfPartA')} value={fmtBandRange(partA, 0, partA.length - 1, t('topBand'))} />
          <Row label={t('epfPartE')} value={fmtBandRange(partE, 0, partE.length - 1, t('topBand'))} />
          {/* contribCeiling is a statutory contribution ceiling shown alongside EPF (feedback e776d17d). */}
          <Row label={t('contribCeiling')} value={rm(ruleset.contribCeiling)} />
        </div>
        <SourceMeta src={src.epf} label={t('verified')} />
      </Card>

      {/* Board e742b5d2 — the company's EPF Contribution Rounding Method for entered-percentage categories. */}
      <EpfRoundingCard
        t={t}
        companies={roundingCompanies}
        selected={roundingCompany}
        href={(companyId) => `${SELF}?company=${companyId}`}
        action={setEpfRoundingAction}
      />

      {/* Inline scalar override — publish an effective-dated EPF rate override that merges onto the current
          EPF slice (Part A / Part E / non-citizen bands survive). Returns to this tab on save. */}
      <Card className="p-4">
        <h2 className="text-sm font-semibold">{t('componentTitle')}</h2>
        <p className="mt-1 text-xs text-muted-foreground">{t('componentIntro')}</p>
        <StatutoryComponentForm
          defaults={buildComponentDefaults(ruleset)}
          labels={buildComponentLabels(t, SELF)}
          lockedBody="epf"
          returnTo={SELF}
        />
        <OverrideHistoryTable rows={epfOverrides} t={t} />
      </Card>
    </div>
  );
}
