/** The dashboard while a cycle runs: the frame, the employee's cards, then whatever the role supplies. */
import { PerformanceTabStrip } from '@/components/performance-tabs';
import type { PerformanceHomeView } from '@/packs/performance/onehr/performance-home-model';
import { idp27DashboardRows } from '@/packs/performance/onehr/idp27-dashboard-rows';
import { scopedSession } from '@/lib/scope';
import { getTranslations } from 'next-intl/server';
import { CARD, DashboardAgent, HistoryCard, HistoryRows, NextCard, NotInCard, StandCard } from './dashboard-cards';
import { DashboardFrame } from './dashboard-frame';
import { roleCards } from './dashboard-roles';
import { LedCyclesCard } from './led-cycles-card';

export async function DashboardHome({ view, unit }: { view: PerformanceHomeView; unit?: string }) {
  const t = await getTranslations('performanceArea');
  const role = await roleCards(view, unit);
  const led = view.ledCycles?.length ? await LedCyclesCard({ cycles: view.ledCycles, className: CARD }) : null;
  // Past years sit inside Where you stand only when that card is the side card. Cycles you led takes their place, on its own card.
  const layout = view.slot?.kind === 'stand' && !role.side && !led ? 'a3' : 'cols';
  const side = role.side ?? (view.slot?.kind === 'notIn'
    ? await NotInCard({ view })
    : await StandCard({ view, children: layout === 'a3'
      ? <div data-home-card="history" className="flex min-w-0 flex-col gap-3">{await HistoryRows({ view })}</div> : null }));
  return (
    <div data-performance-area-home data-mode={view.mode} className="min-w-0 space-y-4">
      <h1 className="sr-only">{t('home.title')}</h1>
      <PerformanceTabStrip strip="home" facts={view.facts} />
      <DashboardFrame
        agent={await DashboardAgent({ view })}
        layout={layout}
        next={role.next ?? await NextCard({ view, first: view.mode === 'running' ? await idp27DashboardRows((await scopedSession()).s) : [] })}
        side={side}
        third={role.third}
        history={layout === 'cols' ? led ?? role.history ?? await HistoryCard({ view }) : null}
      />
    </div>
  );
}
