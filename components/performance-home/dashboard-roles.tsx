/**
 * A role's own cards for the frame. Slice B returns `third` (the line manager's team card); slice C returns
 * `side` / `third` for HOD, CEO and calibrator. Anything left out is the employee's default.
 */
import type { PerformanceHomeView } from '@/packs/performance/onehr/performance-home-model';
import type { DashboardSlots } from './dashboard-frame';
import { LeaderCard } from './leader-card';

export async function roleCards(view: PerformanceHomeView, unit?: string): Promise<Partial<DashboardSlots>> {
  if (view.slot?.kind === 'leader') return { side: await LeaderCard({ status: view.slot.status, unit }) };
  return {};
}
