import { requireModule } from '@/lib/authz';
import { scopedSession } from '@/lib/scope';
import { leaderView } from '@/packs/performance/onehr/core-read-service';
import { CoreRefusal, CORE_VIEW_LABELS, LeaderScreen } from '../core-views';
import { loadCoreView } from '../load';

/** Performance Core slice D — Leader: each seat's units and, where the seat may read them, its people's 2027 records
 * (OneHR hod/bu/bg.kpi_view app.py:13677/13683/13697; progress counts "never a result"). */
export default async function CoreLeaderPage() {
  await requireModule('performance'); const { s } = await scopedSession();
  const r = await loadCoreView(s, (rt) => leaderView(rt.store, rt.viewer, rt.options));
  if ('refused' in r) return <CoreRefusal title={CORE_VIEW_LABELS.leaderTitle} message={r.refused} />;
  return <LeaderScreen reaches={r.value} />;
}
