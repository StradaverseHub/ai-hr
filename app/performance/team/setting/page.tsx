import { notFound } from 'next/navigation';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { requireModule } from '@/lib/authz';
import { scopedSession } from '@/lib/scope';
import { getOnehrReview, performanceTabAccess } from '@/packs/performance/service';
import { listKpiSettingTeam } from '@/packs/performance/onehr/setting27-team';
import { idp27Cycle, listIdp27Team } from '@/packs/performance/onehr/idp27-team-view';
import { PerformanceTabStrip } from '@/components/performance-tabs';
import { SettingTable } from '../../onehr/setting-table';

/** The line manager's one-way KPI setting: the team on the left with where each stands, one person on the right. */
export default async function TeamKpiSettingPage({ searchParams }: { searchParams: Promise<{ person?: string }> }) {
  await requireModule('performance');
  const { s } = await scopedSession();
  const { mayOpen, facts } = await performanceTabAccess(s, 'pm.team');
  if (!mayOpen) notFound();
  const [{ person }, team, t] = await Promise.all([searchParams, listKpiSettingTeam(s), getTranslations('onehr.setting27')]);
  // Only an id from the viewer's own team opens: nothing else is looked up.
  const picked = team.find(r => r.reviewId === person);
  const view = picked ? await getOnehrReview(s, picked.reviewId) : null;
  // The 70-20-10 page lists the same people under the same right; no list, no link.
  const planCycle = await idp27Cycle(s);
  const hasPlans = !!planCycle && (await listIdp27Team(s, planCycle)).length > 0;
  const doneCount = team.filter(r => r.state === 'done').length;

  return (
    <div className="space-y-3">
      <div className="mx-auto max-w-[100rem]"><PerformanceTabStrip strip="pm" facts={facts} /></div>
      <div className="mx-auto grid max-w-[100rem] items-start gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <aside className="space-y-2 rounded-lg border border-border p-3">
          <h2 className="font-semibold">{t('team')}</h2>
          <p className="text-sm text-muted-foreground">{team.some(r => r.started) ? t('queue', { done: doneCount, total: team.length }) : t('minutes')}</p>
          <ul className="max-h-[70vh] space-y-1 overflow-auto">
            {team.map(r => (
              <li key={r.reviewId}>
                <Link href={`/performance/team/setting?person=${r.reviewId}`} aria-current={r.reviewId === person ? 'page' : undefined}
                  className="flex items-center justify-between gap-2 rounded-md px-2 py-2 hover:bg-muted aria-[current=page]:bg-muted">
                  <span className="min-w-0">
                    <span className="block truncate font-medium" title={r.name}>{r.name}</span>
                    <span className="block text-xs text-muted-foreground">{t(r.state === 'done' ? 'tagDone' : r.started ? 'tagProgress' : 'tagNotStarted')}</span>
                  </span>
                  <span className="shrink-0 text-sm">{t(r.state === 'done' ? 'view' : r.started ? 'continue' : 'start')} ›</span>
                </Link>
              </li>
            ))}
          </ul>
          {hasPlans && <Link href="/performance/team/plan27" className="block text-sm font-medium text-primary">Your people&apos;s 70-20-10</Link>}
        </aside>
        {view && picked
          ? <div className="min-w-0 space-y-2">
            {picked.state === 'done' && <div className="flex justify-end"><Link href={`/performance/my/kpi-plan?person=${picked.reviewId}`} className="text-sm font-medium text-primary">{t('planViewOther')}</Link></div>}
            <SettingTable key={picked.reviewId} reviewId={picked.reviewId} revision={view.revision} name={picked.name} year={picked.year} kpis={view.kpis}
              library={view.kpiLibrary} reviewerEmploymentId={view.reviewerEmploymentId} mechanism={view.mechanism}
              variant={view.policy.bBands.find(b => b.companyId === view.companyId)?.variant ?? 'base'} hasPlan={!!view.policy.modules.idp}
              open={!view.finalized} />
          </div>
          : <p className="rounded-lg border border-border p-6 text-muted-foreground">{t('pick')}</p>}
      </div>
    </div>
  );
}
