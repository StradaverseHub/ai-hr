import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Card, PageHeader, btnPrimary, inputCls, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { StatCells } from '@/components/ui/stat-cells';
import { requireOnehrAdminAccess } from '@/lib/authz';
import { ROUTE_LABEL } from '@/packs/performance/onehr/gradeh-people-model';
import { ACK_LABEL } from '@/packs/performance/onehr/gradeh-results-model';
import { gradehResultsAction } from './actions';

const COLUMNS = ['employeeNo', 'name', 'company', 'route', 'perf', 'pot', 'talent', 'ack', 'released'] as const;

/** Grade H results: the figures and the people behind them, one read. */
export default async function GradehResultsPage({ searchParams }: { searchParams: Promise<{ group?: string; company?: string }> }) {
  await requireOnehrAdminAccess();
  const v = await gradehResultsAction(await searchParams), t = await getTranslations('gradehResults');
  const picked = new URLSearchParams(Object.entries(v.filter).filter((e): e is [string, string] => typeof e[1] === 'string')).toString();
  const file = `/performance/gradeh/results/download${picked ? `?${picked}` : ''}`;
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader title={t('title')} description={v.cycle ? t('intro', { cycle: v.cycle.name, past: v.past ? 'yes' : 'no' }) : t('noCycle')}
        back={{ href: '/performance/gradeh', label: t('back') }} />
      {v.cycle && (
        <Card className="space-y-4 p-5">
          <form method="get" className="flex flex-wrap items-end gap-3">
            <label className="space-y-1 text-sm">
              <span className="font-medium">{t('group')}</span>
              <select name="group" defaultValue={v.filter.group ?? ''} className={inputCls}>
                <option value="">{t('allGroups')}</option>
                {v.groups.map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-sm">
              <span className="font-medium">{t('company')}</span>
              <select name="company" defaultValue={v.filter.company ?? ''} className={inputCls}>
                <option value="">{t('allCompanies')}</option>
                {v.companies.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            <div className="ml-auto"><button type="submit" className={btnPrimary}>{t('show')}</button></div>
          </form>
          <StatCells cells={(['people', 'submitted', 'released', 'acknowledged'] as const).map((k) => ({ label: t(k), value: v.totals[k] }))} />
          {!v.isSuper && <p className="text-sm text-muted-foreground">{t('scoped')}</p>}
          <div className={tableWrapCls}>
            <table className="w-full text-sm">
              <thead className={theadCls}>
                <tr>{COLUMNS.map((c) => <th key={c} className={thCls}>{t(c)}</th>)}</tr>
              </thead>
              <tbody className={tbodyCls}>
                {v.rows.map((r) => (
                  <tr key={r.employmentId}>
                    <td className="px-3 py-2">{r.employeeNo}</td>
                    <td className="px-3 py-2"><Link href={`/performance/gradeh/${r.employmentId}`} className="text-primary">{r.name}</Link></td>
                    <td className="px-3 py-2">{r.company}</td>
                    <td className="px-3 py-2">{ROUTE_LABEL[r.route]}</td>
                    <td className="px-3 py-2">{r.final.perf ?? t('notYet')}</td>
                    <td className="px-3 py-2">{r.final.pot ?? t('notYet')}</td>
                    <td className="px-3 py-2">{r.talent}</td>
                    <td className="px-3 py-2">{r.ack ? ACK_LABEL[r.ack.state] : t('notYet')}</td>
                    <td className="px-3 py-2">{r.released ?? t('notYet')}</td>
                  </tr>
                ))}
                {!v.rows.length && <tr><td colSpan={COLUMNS.length} className="px-3 py-4 text-muted-foreground">{t('none')}</td></tr>}
              </tbody>
            </table>
          </div>
          {v.canDownload && <div className="flex justify-end"><a href={file} className={btnPrimary}>{t('download')}</a></div>}
        </Card>
      )}
    </div>
  );
}
