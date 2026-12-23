import { getTranslations } from 'next-intl/server';
import { requireAdmin } from '@/lib/authz';
import { requireConfigSection } from '../guard';
import { Button, Card, ErrorBanner, PageHeader } from '@/components/ui';
import { settingsBack } from '@/app/payroll/setup/back';
import { StatutoryTabs } from '@/components/statutory-tabs';
import { StatutoryConfigForm } from '@/components/statutory-config-form';
import { StatutoryVersionSwitch } from '@/components/statutory-version-switch';
// Item d64d0df4 — the canonical five-category order for the child relief rows.
import { CHILD_RELIEF_CATEGORY_KEYS, type StatutoryRuleset } from '@/localization/my/statutory-tables';
import type { StatutoryTaxYear } from '@/localization/country-pack';
import { todayInKualaLumpur } from '@/lib/hr-date';
import Link from 'next/link';
import { TaxYearHistory } from './history';
import { pcbYearChoice } from './tax-year';
import { PcbTaxYearFigures } from './tax-year-figures';

const BASE = '/payroll/configuration';
const SELF = `${BASE}/pcb`;

/**
 * PCB (MTD) configuration tab, one TAX YEAR at a time (07fa93d7). `?year=` chooses the year among the pack's own sets and
 * the page opens on the current one; the figures, the Advanced edit and the version history all belong to that year. The
 * pay month decides the year payroll uses, so nothing here switches anything on.
 *
 * THE FIGURES ARE THE RESOLVER'S. They come from the same resolution payroll uses, read on a day inside the year, so an
 * admin's own 2026 figures show under 2026 and never under 2027. The year before is read in the same transaction.
 *
 * PENDING SIGN-OFF (d64d0df4) means "no person has signed this", not "we do not know where it came from". Every figure is
 * transcribed from the LHDN specification of its year; an accountant's confirmation is a separate step.
 */
export default async function PcbConfigPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string; error?: string; year?: string }>;
}) {
  const s = await requireAdmin();
  const t = await getTranslations('payroll.config');
  const { edit, error, year: requested } = await searchParams;
  const back = await settingsBack();
  // Rung 5c (D4): resolve the acting company's pack; 404 unless it declares the PCB section.
  const pack = await requireConfigSection('pcb');
  const config = pack.statutoryConfig;
  const { year, previous, next, asOf, firstDay, lastDay } = pcbYearChoice(config.taxYears, requested, todayInKualaLumpur());
  const label = String(year.taxYear);
  const self = `${SELF}?year=${label}`;

  if (edit) {
    const { ruleset } = await config.readActive(s, { asOf });
    return (
      <div className="mx-auto max-w-5xl space-y-6">
        <PageHeader
          title={`${t('pcbTitle')} · ${t('pcbEditTitle', { year: label })}`}
          back={back}
          actions={
            <Link href={self}>
              <Button variant="outline" size="sm">
                {t('view')}
              </Button>
            </Link>
          }
        />
        <StatutoryTabs active="pcb" />
        <ErrorBanner message={error} />
        <Card className="border-amber-300/60 bg-amber-50/50 p-4 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          {t('safetyNote')}
        </Card>
        <StatutoryConfigForm
          ruleset={ruleset}
          defaultVersion={ruleset.version}
          epfScheduleFallback={pack.payroll.epfThirdSchedule}
          sections={['pcb']}
          cancelHref={self}
          returnTo={SELF}
          pcbYear={{ taxYear: year.taxYear, from: year.effectiveFrom, until: year.until, defaultDate: asOf }}
        />
      </div>
    );
  }

  const [resolved, rulesets, componentOverrides] = await Promise.all([
    config.readActiveMany(s, [asOf, firstDay, lastDay, ...(previous?.until ? [previous.until] : [])]),
    config.list(s),
    config.listComponents(s),
  ]);
  const shown = resolved.get(asOf)!;
  const provenance = (day: string) => JSON.stringify(resolved.get(day)!.components.pcb);
  const figures = (y: StatutoryTaxYear, pcb: StatutoryRuleset['pcb']) => ({ year: y, pcb, childPrices: pack.payroll.childReliefPrices?.(pcb.reliefs) ?? [] });
  const history = [
    ...rulesets.map((r) => ({ ...r, scope: 'all' as const, pcb: r.data?.pcb })),
    ...componentOverrides.filter((co) => co.body === 'pcb').map((co) => ({ ...co, scope: 'pcb' as const, pcb: co.data as StatutoryRuleset['pcb'] })),
  ]
    .filter((r) => config.pcbTaxYearOfRow(r) === year.taxYear)
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || b.createdAt.localeCompare(a.createdAt));

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader
        title={t('pcbTitle')}
        back={back}
        actions={
          <>
            <StatutoryVersionSwitch
              action={SELF}
              name="year"
              value={label}
              options={config.taxYears.map((y) => ({ value: String(y.taxYear), label: String(y.taxYear) }))}
              hidden={[]}
              label={t('taxYear')}
              submitLabel={t('taxYearShow')}
              inline
            />
            <Link href={`${self}&edit=1`}>
              <Button variant="outline">{t('pcbAdvancedEdit')}</Button>
            </Link>
          </>
        }
      />
      <StatutoryTabs active="pcb" />
      <ErrorBanner message={error} />

      <PcbTaxYearFigures
        current={figures(year, shown.ruleset.pcb)}
        previous={previous?.until ? figures(previous, resolved.get(previous.until)!.ruleset.pcb) : null}
        otherYear={(previous ?? next)?.taxYear ?? null}
        version={shown.components.pcb}
        severalVersions={provenance(firstDay) !== provenance(lastDay)}
        asOf={asOf}
        childKeys={CHILD_RELIEF_CATEGORY_KEYS}
        t={t}
      />

      <Card className="p-4">
        <h2 className="text-sm font-semibold">{t('pcbHistoryFor', { year: label })}</h2>
        <TaxYearHistory rows={history} empty={t('pcbHistoryNone', { year: label })} t={t} />
      </Card>
    </div>
  );
}
