import { requireOnehrAdminAccess } from '@/lib/authz';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Card, PageHeader, btnGhost, btnPrimary, inputCls, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { ROUTE_LABEL, SEARCH_FIELDS, routeWords } from '@/packs/performance/onehr/gradeh-people-model';
import { heldPeopleAction, listGradehAction, offlineResultsAction } from './actions';
import { AddGradehPerson } from './add-person';
import { HeldPeople } from './held-people';
import { GradehPeopleTable } from './people-table';

type Query = { q?: string; in?: string; route?: string; company?: string };

/** Grade H people: the list with Search in and filters, and "Add a person". With no year-end running, the last released people, read only. */
export default async function GradehPeoplePage({ searchParams }: { searchParams: Promise<Query> }) {
  await requireOnehrAdminAccess();
  const q = await searchParams;
  const v = await listGradehAction(q), offline = await offlineResultsAction(), held = await heldPeopleAction();
  const t = await getTranslations('gradehOffline'), tr = await getTranslations('gradehResults'), th = await getTranslations('gradehHeld');
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader title="Grade H people" description={v.cycle ? `${v.cycle.name}${v.past ? ' · read only' : ''}` : 'No year-end cycle is running.'} />
      {v.cycle && v.canRead && (
        <Card className="space-y-4 p-5">
          <form method="get" className="flex flex-wrap items-end gap-3">
            <label className="space-y-1 text-sm">
              <span className="font-medium">Search in</span>
              <select name="in" defaultValue={q.in ?? 'all'} className={inputCls}>
                <option value="all">All</option>
                {Object.entries(SEARCH_FIELDS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
            <label className="min-w-40 flex-1 space-y-1 text-sm">
              <span className="font-medium">Search</span>
              <input name="q" defaultValue={q.q ?? ''} className={inputCls} />
            </label>
            <label className="space-y-1 text-sm">
              <span className="font-medium">Route</span>
              <select name="route" defaultValue={q.route ?? ''} className={inputCls}>
                <option value="">All routes</option>
                {Object.entries(ROUTE_LABEL).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                {v.isSuper && <option value="offline">{routeWords(null)}</option>}
              </select>
            </label>
            <label className="space-y-1 text-sm">
              <span className="font-medium">Company</span>
              <select name="company" defaultValue={q.company ?? ''} className={inputCls}>
                <option value="">All companies</option>
                {v.companies.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            <div className="ml-auto"><button type="submit" className={btnPrimary}>Search</button></div>
          </form>
          <div className="flex items-center justify-between gap-3 text-sm">
            <p className="text-muted-foreground">{v.rows.length} of {v.total}
              {v.isSuper && v.offline > 0 && (
                <> · <Link className="text-primary" href={`/performance/gradeh?${new URLSearchParams({ ...q, route: 'offline' })}`}>{t('count', { count: v.offline })}</Link></>
              )}
              {!!held?.rows.length && <> · <a className="text-primary" href="#held">{th('count', { count: held.rows.length, day: held.cutoff })}</a></>}
            </p>
            <div className="flex flex-wrap items-center justify-end gap-3">
              <Link href="/performance/gradeh/results" className="text-primary">{tr('link')}</Link>
              {!v.past && <a className={btnGhost} href={`/performance/gradeh/list/download?${new URLSearchParams(q)}`}>{tr('listDownload')}</a>}
            </div>
          </div>
          <GradehPeopleTable key={`${q.in}|${q.q}|${q.route}|${q.company}`} cycleId={v.cycle.id} rows={v.rows}
            options={v.hodOptions} canSet={!v.past && v.canAdd} />
        </Card>
      )}
      {v.cycle && v.canDownload && !v.canRead && (
        <Card className="flex flex-wrap items-center gap-3 p-5">
          <h2 className="text-base font-semibold">{tr('link')}</h2>
          <a className={`${btnPrimary} ml-auto`} href="/performance/gradeh/results/download">{tr('download')}</a>
        </Card>
      )}
      {v.cycle && !v.past && v.canDownload && (
        <Card className="flex flex-wrap items-center gap-3 p-5">
          <h2 className="text-base font-semibold">Who is missing</h2>
          <div className="ml-auto flex flex-wrap gap-2">
            <a className={btnGhost} href="/performance/onehr/imports/gradeh_kpi_lines/download?what=missing">No KPI lines</a>
            <a className={btnGhost} href="/performance/onehr/imports/gradeh_list/download?what=missing">Not on the list</a>
          </div>
        </Card>
      )}
      {held && <HeldPeople list={held} />}
      {!!offline?.length && (
        <Card className="space-y-4 p-5">
          <h2 className="text-base font-semibold">{t('list')}</h2>
          <div className={tableWrapCls}>
            <table className="w-full text-sm">
              <thead className={theadCls}>
                <tr>{[t('eid'), t('name'), t('result'), t('ratedBy'), t('ratedOn')].map((c) => <th key={c} className={thCls}>{c}</th>)}</tr>
              </thead>
              <tbody className={tbodyCls}>
                {offline.map((r) => (
                  <tr key={r.employmentId}>
                    <td className="px-3 py-2">{r.eid}</td>
                    <td className="px-3 py-2"><Link href={`/performance/gradeh/${r.employmentId}`} className="text-primary">{r.name}</Link></td>
                    <td className="px-3 py-2">{r.result}</td>
                    <td className="px-3 py-2">{r.ratedBy ?? t('notSet')}</td>
                    <td className="px-3 py-2">{r.ratedOn ?? t('notSet')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {v.cycle && v.canAdd && (
        <Card className="space-y-3 p-5">
          <h2 className="text-base font-semibold">Add a person</h2>
          <AddGradehPerson cycleId={v.cycle.id} cycleName={v.cycle.name} isSuper={v.isSuper}
            people={v.candidates.map((c) => ({ value: c.employmentId, label: c.label }))} />
        </Card>
      )}
    </div>
  );
}
