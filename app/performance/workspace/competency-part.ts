import type { SessionContext } from '@/db/client';
import type { PerformanceWorkspaceItem, ReviewMessage } from '@/packs/performance/service';
import { getCompetencySelf } from '@/packs/performance/onehr/competency-self-service';
import type { CompetencyJourneyProps } from '../onehr/competency-journey';

/** The parts of their own review, in the order and by the names the agent uses. */
const PARTS = [
  { name: 'KPI check-in', is: (i: PerformanceWorkspaceItem) => i.module === 'pm' },
  { name: '360 Feedback', is: (i: PerformanceWorkspaceItem) => i.stage === 'feedback' },
  { name: 'Career Plan', is: (i: PerformanceWorkspaceItem) => i.module === 'idp' },
];

/** What the employee's competency screen opens with, or null when they have no competencies to show. */
export async function ownCompetencyPart(
  s: SessionContext, reviewId: string, mine: readonly PerformanceWorkspaceItem[], hrefOf: (item: PerformanceWorkspaceItem) => string,
  conversation: { revision: number | null; messages: readonly ReviewMessage[] } | null,
): Promise<Omit<CompetencyJourneyProps, 'switcher' | 'header'> | null> {
  const self = await getCompetencySelf(s, reviewId);
  if (!self) return null;
  const left = PARTS.flatMap(({ name, is }) => {
    const item = mine.find((i) => is(i) && !i.locked && (i.state === 'open' || i.state === 'waiting'));
    return item ? [{ name, href: hrefOf(item) }] : [];
  });
  return {
    reviewId, journey: { ...self, partsLeft: left.map((p) => p.name) },
    partLinks: Object.fromEntries(left.map((p) => [p.name, p.href])),
    talk: conversation && {
      revision: conversation.revision,
      earlier: conversation.messages.map((m) => ({ id: m.id, who: m.role === 'user' ? 'user' as const : 'agent' as const, say: m.text, chips: [] })),
    },
  };
}
