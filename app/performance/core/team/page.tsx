import { requireModule } from '@/lib/authz';
import { scopedSession } from '@/lib/scope';
import { myTeam } from '@/packs/performance/onehr/core-read-service';
import { CoreRefusal, CORE_VIEW_LABELS, MyTeamScreen } from '../core-views';
import { loadCoreView } from '../load';

/** Performance Core slice D — My team: a line manager's reports and their 2027 records (OneHR `leader_role_of` 'lm'). */
export default async function CoreMyTeamPage() {
  await requireModule('performance'); const { s } = await scopedSession();
  const r = await loadCoreView(s, (rt) => myTeam(rt.store, rt.viewer, rt.options));
  if ('refused' in r) return <CoreRefusal title={CORE_VIEW_LABELS.myTeamTitle} message={r.refused} />;
  return <MyTeamScreen people={r.value} downloadHref="/performance/core/team/download" />;
}
