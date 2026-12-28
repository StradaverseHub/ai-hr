import { Pager } from '@/components/pager';
import { requireModule } from '@/lib/authz';
import { keysetPageState, parseKeysetPageQuery } from '@/lib/pagination';
import { scopedSession } from '@/lib/scope';
import { kpiListSearch } from '@/packs/performance/onehr/core-kpi-list-store';
import { adminKpiListPage, type PersonView } from '@/packs/performance/onehr/core-read-service';
import { canCorrectKpiRecord } from '@/packs/performance/onehr/core-kpi-record';
import { CoreRefusal } from '../core-views';
import { loadCoreList } from '../load';
import { KPI_LIST_PATH, KpiListScreen } from './kpi-list-screen';

type Search = Record<string, string | string[] | undefined>;
/** The most people one page shows: each brings their whole KPI record. */
const MAX_PAGE = 200;

/** The screen is given only what it shows: never the Total KPI score or a result's stage. */
const shownOnly = (people: readonly PersonView[]): PersonView[] =>
  people.map((p) => ({ ...p, history: p.history.map((h) => ({ ...h, stage: null, kpiTotal: null })) }));

/**
 * Performance Core slice E — the admin KPI list (OneHR's admin people list with each person's KPI page,
 * `admin_person_kpi`, app.py:141998 at cc994df2). Who reads it is slice C's `adminKpiListPage` (admin_kpis.view: BU admin
 * at unit, BG admin at business group, super admin at tenant); only the super admin gets the correction form
 * (`kpi_record.correct`, OneHR `_kpi_mod_edit_ok`, app.py:141956). BG and BU admins are view only.
 * One page of people at a time: `q` searches the whole list, `after` / `before` / `last` step through it (ADR 0181).
 */
export default async function CoreKpiListPage({ searchParams }: { searchParams: Promise<Search> }) {
  await requireModule('performance'); const { s } = await scopedSession();
  const sp = await searchParams;
  const one = (key: string) => (typeof sp[key] === 'string' ? sp[key] : undefined);
  const search = kpiListSearch(one('q'));
  const page = parseKeysetPageQuery({
    page: one('page'), size: one('size') === 'all' ? String(MAX_PAGE) : one('size'),
    after: one('after'), before: one('before'), last: one('last'), count: one('count'),
  });
  const r = await loadCoreList(s, async (rt) => ({
    list: await adminKpiListPage(rt.store, rt.viewer, rt.options, { search, page }),
    canCorrect: canCorrectKpiRecord(rt.viewer.roles),
  }));
  if ('refused' in r) return <CoreRefusal screen="list" message={r.refused} />;
  const { list, canCorrect } = r.value;
  const state = keysetPageState(page, list, list.people.map((p) => p.employmentId));
  return (
    <KpiListScreen
      people={shownOnly(list.people)} showResults={list.showResults} canCorrect={canCorrect}
      search={search} size={page.size} downloadHref={`${KPI_LIST_PATH}/download`}
      pager={<Pager basePath={KPI_LIST_PATH} params={{ q: search }} state={state} maxPageSize={MAX_PAGE} />}
    />
  );
}
