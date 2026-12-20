import Link from 'next/link';
import { getLocale, getTranslations } from 'next-intl/server';
import { Button, Card } from '@/components/ui';
import { analyticsBreakdowns, analyticsSlice, parseAnalyticsDrill, type AnalyticsSlice } from '@/packs/rewards/analytics-model';
import { RewardDeskScopeBar } from '../budget/scope-bar';
import { BreakdownFigures, BonusFigures, SalaryFigures } from './figures';
import { analyticsQuery, loadRewardsAnalytics, type RewardsAnalyticsFilters } from './report';

const route = '/rewards/analytics';
const drillPageSize = 50;

/** Reward Desk › Analytics (board efe64e48, stage 4): v42 analytics(), Salary before and after and Bonus payout, with
 * the v42 frame head (business unit, company chips, "Showing"). Every figure comes from the analytics owner
 * (packs/rewards/analytics.ts, the review engine per company review) with its visibility and protected totals;
 * docs/adr/2026-11-30-reward-desk-offcycle-analytics-budget.md. */
export default async function RewardsAnalytics({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) if (typeof value === 'string') params.set(key, value);
  const [report, locale, t, nav] = await Promise.all([
    loadRewardsAnalytics(params), getLocale(), getTranslations('rewardDeskAnalytics'), getTranslations('nav'),
  ]);
  const { filters } = report;
  const tag = locale === 'en' ? 'en-GB' : locale;
  const currency = new Intl.NumberFormat(tag, { style: 'currency', currency: 'MYR', currencyDisplay: 'code' });
  const percent = new Intl.NumberFormat(tag, { style: 'percent', maximumFractionDigits: 1 });
  const precise = new Intl.NumberFormat(tag, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const money = (cents: number | null, annualize = false) => cents === null ? '—' : currency.format(cents / 100 * (annualize && filters.basis === 'annual' ? 12 : 1));
  const pct = (value: number | null) => value === null ? '—' : percent.format(value);
  const decimal = (value: number | null) => value === null ? '—' : precise.format(value);
  const url = (changes: Partial<RewardsAnalyticsFilters>) => `${route}?${analyticsQuery({ ...filters, ...changes })}`;
  const drillHref = (clauses: readonly AnalyticsSlice[], page = 1) => {
    const query = analyticsQuery(filters);
    query.set('drill', JSON.stringify(clauses));
    if (page > 1) query.set('drillPage', String(page));
    return `${route}?${query}#analytics-drill`;
  };
  const exportHref = (format: 'pdf' | 'xlsx') => {
    const query = analyticsQuery(filters);
    query.set('format', format);
    query.set('digest', report.digest);
    return `${route}/export?${query}`;
  };
  // v42 frame head: the reviews of the cycle in view, by business unit and company.
  const inCycle = report.units.filter(unit => filters.cycleId ? filters.cycleId === 'all' || unit.cycleId === filters.cycleId : unit.year === report.latestYear);
  const businessUnits = [...new Map(inCycle.map(unit => [unit.businessUnitId, {
    id: unit.businessUnitId, label: unit.unit, companies: new Set(inCycle.filter(other => other.businessUnitId === unit.businessUnitId).map(other => other.companyId)).size,
  }])).values()].sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
  const inUnit = inCycle.filter(unit => !filters.businessUnitId || unit.businessUnitId === filters.businessUnitId);
  const companies = [...new Map(inUnit.map(unit => [unit.companyId, {
    id: unit.companyId, label: unit.company, people: inUnit.filter(other => other.companyId === unit.companyId).reduce((sum, other) => sum + other.people, 0),
  }])).values()].sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
  const picked = filters.businessUnitId ? businessUnits.find(unit => unit.id === filters.businessUnitId)?.label ?? null : null;
  const cycles = [...new Set(report.selected.map(unit => unit.cycle))];
  const showing = [t('showing', { scope: picked ?? (businessUnits.length === 1 ? businessUnits[0].label : t('allBusinessUnits')) }),
    t('companyCount', { count: new Set(report.selected.map(unit => unit.companyId)).size }),
    cycles.length === 1 ? t('yearEndReview', { cycle: cycles[0] }) : null].filter(Boolean).join(' · ');
  const scopeQuery = Object.fromEntries(analyticsQuery({ ...filters, groupId: null, unitId: null }));
  const rawDrill = params.get('drill');
  const clauses = parseAnalyticsDrill(rawDrill);
  const showDrill = rawDrill === '[]' || clauses.length > 0;
  const authorized = new Map(report.selected.map(unit => [unit.id, unit]));
  const drillRows = showDrill ? clauses.reduce((rows, [dimension, value]) => analyticsSlice(rows, dimension, value), report.rows) : [];
  const requestedPage = Math.max(1, Number(params.get('drillPage')) || 1);
  const pageCount = Math.max(1, Math.ceil(drillRows.length / drillPageSize));
  const page = Math.min(pageCount, Math.floor(requestedPage));
  const downloadReady = report.reconciled && report.selected.length > 0 && report.rows.length > 0;
  const figures = { report, t, money, pct, decimal, drill: drillHref };
  return <div className="w-full space-y-5">
    <header className="space-y-3 border-b border-border pb-4">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{nav('rewardDeskAnalytics')}</h1>
        <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav role="tablist" aria-label={t('view')} className="inline-flex rounded-lg border border-border bg-card p-0.5 text-sm">
          {(['salary', 'bonus'] as const).map(view => <Link key={view} role="tab" aria-selected={filters.view === view} href={url({ view })} prefetch={false}
            aria-current={filters.view === view ? 'page' : undefined}
            className={`inline-flex min-h-9 items-center rounded-md px-3 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 ${filters.view === view ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'}`}>{t(view)}</Link>)}
        </nav>
        {downloadReady && <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm"><a href={exportHref('pdf')}>{t('pdf')}</a></Button>
          <Button asChild variant="outline" size="sm"><a href={exportHref('xlsx')}>{t('excel')}</a></Button>
        </div>}
      </div>
    </header>

    <RewardDeskScopeBar path={route} query={scopeQuery} keys={{ unit: 'unit', company: 'company' }} units={businessUnits} unit={filters.businessUnitId}
      companies={companies} company={filters.companyId} showing={showing}
      labels={{ businessUnit: t('businessUnit'), allBusinessUnits: t('allBusinessUnits'), allCompanies: t('allCompanies'), companies: t('companies'),
        options: businessUnits.map(unit => t('businessUnitOption', { label: unit.label, count: unit.companies })),
        people: companies.map(company => t('companyPeople', { count: company.people })) }} />

    {!report.reconciled && <p role="status" className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm">{t('figuresRefreshing')}</p>}
    {report.protectedIncluded && <p className="text-xs text-muted-foreground">{t('protectedIncluded')}</p>}
    {report.protectedWithheld && <p className="text-xs text-muted-foreground">{t('protectedWithheld')}</p>}

    {showDrill && <Card id="analytics-drill" className="scroll-mt-4 space-y-3 rounded-xl p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{t('drillTitle')}</h2>
        <Button asChild variant="outline" size="sm"><Link href={url({})}>{t('closeDrill')}</Link></Button>
      </div>
      {drillRows.length ? <>
        <p className="text-sm text-muted-foreground">{t('peopleScope', { count: drillRows.length })}</p>
        <ul className="divide-y">
          {drillRows.slice((page - 1) * drillPageSize, page * drillPageSize).map(row => {
            const unit = authorized.get(row.unitId);
            return <li key={row.id} className="py-2 text-sm">
              {unit?.canOpenReview ? <Link href={`/rewards/${row.unitId}?person=${encodeURIComponent(row.id)}`} prefetch={false} className="font-medium text-primary hover:underline">{row.name}</Link> : <span className="font-medium">{row.name}</span>}
              <span className="ml-2 text-muted-foreground">{row.employeeCode} · {unit?.company}</span>
              {row.excludedByPayWindow && <span className="ml-2 rounded-full bg-muted px-2 py-1 text-xs">{t('excludedByPayWindow')}</span>}
            </li>;
          })}
        </ul>
        {pageCount > 1 && <nav className="flex items-center gap-2" aria-label={t('drillPages')}>
          {page > 1 && <Button asChild size="sm" variant="outline"><Link href={drillHref(clauses, page - 1)}>{t('previous')}</Link></Button>}
          <span className="text-sm tabular-nums">{page} / {pageCount}</span>
          {page < pageCount && <Button asChild size="sm" variant="outline"><Link href={drillHref(clauses, page + 1)}>{t('next')}</Link></Button>}
        </nav>}
      </> : <p className="text-sm text-muted-foreground">{t('noDrillRows')}</p>}
    </Card>}

    {report.totals.people ? <>
      {filters.view === 'salary' ? <SalaryFigures {...figures} /> : <BonusFigures {...figures} />}
      <BreakdownFigures {...figures} breakdownLinks={<nav role="tablist" className="inline-flex flex-wrap rounded-lg border border-border bg-card p-0.5 text-sm" aria-label={t('breakBy')}>
        {analyticsBreakdowns.map(breakdown => <Link key={breakdown} role="tab" aria-selected={filters.breakdown === breakdown} href={url({ breakdown })} prefetch={false}
          aria-current={filters.breakdown === breakdown ? 'true' : undefined}
          className={`inline-flex min-h-8 items-center rounded-md px-3 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 ${filters.breakdown === breakdown ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'}`}>{t(breakdown)}</Link>)}
      </nav>} />
    </> : <Card className="p-5 text-sm text-muted-foreground">{t('empty')}</Card>}
  </div>;
}
