/** What a role adds to the dashboard. A role supplies only the slots it changes; the rest keep the employee's cards. */
import { leadRows, teamCalls, teamParts } from '@/packs/performance/onehr/dashboard-leader-model';
import type { PerformanceHomeView } from '@/packs/performance/onehr/performance-home-model';
import { submittedHodLine } from '@/packs/performance/onehr/submitted-model';
import { getPerformanceAreaFactsAndItems } from '@/packs/performance/onehr/tab-service';
import { scopedSession } from '@/lib/scope';
import { NotInCard, StandCard } from './dashboard-cards';
import type { DashboardSlots } from './dashboard-frame';
import { LeadCard } from './dashboard-lead-card';
import { LeaderCard } from './leader-card';

export async function roleCards(view: PerformanceHomeView, unit?: string): Promise<Partial<DashboardSlots>> {
  const leader = view.slot?.kind === 'leader' ? await LeaderCard({ status: view.slot.status, unit, submitted: view.submitted }) : undefined;
  const base: Partial<DashboardSlots> = leader ? { side: leader } : {};
  const hod = submittedHodLine(view.submitted ?? []);
  // Only someone who leads people, by their worklist or as an HOD, has a leader card.
  if (!hod && !view.facts.items.some((i) => i.view !== 'mine')) return base;
  const cycleId = view.slot?.kind === 'leader' ? view.slot.status.cycleId : view.rail?.cycleId;
  const { s } = await scopedSession();
  const { items } = await getPerformanceAreaFactsAndItems(s, { cycleId });
  const rows = leadRows(items);
  const parts = teamParts(items);
  if (!hod && !rows.length && !parts.length) return base;
  const query = new URLSearchParams(cycleId ? { cycle: cycleId, view: 'team' } : { view: 'team' });
  const third = await LeadCard({ rows, parts, hod, calls: teamCalls(parts, cycleId), teamHref: `/performance/workspace?${query}` });
  // A line manager with no sign-off step keeps the employee's layout; any other leader gets the two stacks.
  if (!rows.length && !leader) return { third };
  const own = view.slot?.kind === 'notIn' ? await NotInCard({ view }) : await StandCard({ view, children: null });
  return { side: leader ?? own, third };
}
