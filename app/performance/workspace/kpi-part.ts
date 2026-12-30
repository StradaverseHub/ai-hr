import type { SessionContext } from '@/db/client';
import type { ReviewMessage } from '@/packs/performance/service';
import { getKpiSelf } from '@/packs/performance/onehr/kpi-self-service';
import type { KpiJourneyProps } from '../onehr/kpi-journey';

/** What the employee's Year-End KPI screen opens with, or null when there is no card to show. */
export async function ownKpiPart(
  s: SessionContext, reviewId: string, messages: readonly ReviewMessage[],
): Promise<Pick<KpiJourneyProps, 'reviewId' | 'self' | 'earlier'> | null> {
  const self = await getKpiSelf(s, reviewId);
  if (!self) return null;
  return { reviewId, self, earlier: messages.map((m) => ({ id: m.id, who: m.role === 'user' ? 'user' as const : 'agent' as const, say: m.text, chips: [] })) };
}
