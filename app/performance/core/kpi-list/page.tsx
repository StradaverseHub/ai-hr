import { requireModule } from '@/lib/authz';
import { scopedSession } from '@/lib/scope';
import { adminKpiList, type PersonView } from '@/packs/performance/onehr/core-read-service';
import { canCorrectKpiRecord } from '@/packs/performance/onehr/core-kpi-record';
import { CoreRefusal } from '../core-views';
import { loadCoreView } from '../load';
import { KpiListScreen, KPI_LIST_LABELS } from './kpi-list-screen';

/** This screen runs in the browser, so it is sent only what it shows: never the Total KPI score or a result's stage. */
const forBrowser = (people: readonly PersonView[]): PersonView[] =>
  people.map((p) => ({ ...p, history: p.history.map((h) => ({ ...h, stage: null, kpiTotal: null })) }));

/**
 * Performance Core slice E — the admin KPI list (OneHR's admin people list with each person's KPI page,
 * `admin_person_kpi`, app.py:141998 at cc994df2). Who reads it is slice C's `adminKpiList` (admin_kpis.view: BU admin
 * at unit, BG admin at business group, super admin at tenant); only the super admin gets the correction form
 * (`kpi_record.correct`, OneHR `_kpi_mod_edit_ok`, app.py:141956). BG and BU admins are view only.
 */
export default async function CoreKpiListPage() {
  await requireModule('performance'); const { s } = await scopedSession();
  const r = await loadCoreView(s, async (rt) => ({
    people: await adminKpiList(rt.store, rt.viewer, rt.options),
    canCorrect: canCorrectKpiRecord(rt.viewer.roles),
  }));
  if ('refused' in r) return <CoreRefusal title={KPI_LIST_LABELS.title} message={r.refused} />;
  return <KpiListScreen people={forBrowser(r.value.people)} canCorrect={r.value.canCorrect} downloadHref="/performance/core/kpi-list/download" />;
}
