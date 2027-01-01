import { redirect } from 'next/navigation';
import { listKpiSettingTeam } from '@/packs/performance/onehr/setting27-team';
import { performanceTabAccess } from '@/packs/performance/service';
import { requireModule } from '@/lib/authz';
import { scopedSession } from '@/lib/scope';
import type { WorkspaceQuery } from '@/app/performance/workspace/workspace-screen';
import { workspaceTabRoute } from '@/app/performance/workspace/tab-route';

/** D-P1-32 PT-X2 — Team PM. The workspace narrowed to the `pm.team` tab; 404 when that tab is hidden. */
export default async function TeamPmPage({searchParams}:{searchParams:Promise<WorkspaceQuery>}) {
 await requireModule('performance');const {s}=await scopedSession();
 if((await performanceTabAccess(s,'pm.team')).mayOpen&&(await listKpiSettingTeam(s)).length)redirect('/performance/team/setting');
 return workspaceTabRoute(s,'pm.team',await searchParams);
}
