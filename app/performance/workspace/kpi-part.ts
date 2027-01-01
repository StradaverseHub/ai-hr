import type { SessionContext } from '@/db/client';
import type { ReviewMessage } from '@/packs/performance/service';
import { getKpiSelf } from '@/packs/performance/onehr/kpi-self-service';
import type { KpiJourneyProps } from '../onehr/kpi-journey';

/** What the employee's Year-End KPI screen opens with, or null when there is no card to show. */
export async function ownKpiPart(
  s: SessionContext, reviewId: string,
  conversation: { revision: number | null; messages: readonly ReviewMessage[] } | null,
): Promise<Pick<KpiJourneyProps, 'reviewId' | 'self' | 'earlier' | 'talk'> | null> {
  const self = await getKpiSelf(s, reviewId);
  if (!self) return null;
  return { reviewId, self, talk: conversation && { revision: conversation.revision }, earlier: (conversation?.messages ?? []).map((m) => ({ id: m.id, who: m.role === 'user' ? 'user' as const : 'agent' as const, say: m.text, chips: [] })) };
}
