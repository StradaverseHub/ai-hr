import { requireModule } from '@/lib/authz';
import { scopedSession } from '@/lib/scope';
import { myKpis } from '@/packs/performance/onehr/core-read-service';
import { CoreRefusal, CORE_VIEW_LABELS, MyKpisScreen } from '../core-views';
import { loadCoreView } from '../load';

/** Performance Core slice D — My KPIs: the person's own 2027 KPI record (OneHR `_s27_card`, app.py:71360 at cc994df2). */
export default async function CoreMyKpisPage() {
  await requireModule('performance'); const { s } = await scopedSession();
  const r = await loadCoreView(s, (rt) => myKpis(rt.store, rt.viewer, rt.options));
  if ('refused' in r) return <CoreRefusal title={CORE_VIEW_LABELS.myKpisTitle} message={r.refused} />;
  return <MyKpisScreen view={r.value} downloadHref="/performance/core/my-kpis/download" />;
}
