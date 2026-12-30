import type { SessionContext } from '@/db/client';
import type { PerformanceWorkspaceItem, ReviewMessage } from '@/packs/performance/service';
import { ownPartsLeft, teamLaterLine, teamReviewOffer, TEAM_YES } from '@/packs/performance/onehr/competency-journey-model';
import { getCompetencySelf } from '@/packs/performance/onehr/competency-self-service';
import type { CompetencyJourneyProps } from '../onehr/competency-journey';

/** What the employee's competency screen opens with, or null when they have no competencies to show. */
export async function ownCompetencyPart(
  s: SessionContext, reviewId: string, mine: readonly PerformanceWorkspaceItem[], hrefOf: (item: PerformanceWorkspaceItem) => string,
  conversation: { revision: number | null; messages: readonly ReviewMessage[] } | null,
  /** What they hold outside their own review, and where its tab is. */
  others: readonly PerformanceWorkspaceItem[], teamHref: (item: PerformanceWorkspaceItem) => string, tabName: (item: PerformanceWorkspaceItem) => string,
): Promise<Omit<CompetencyJourneyProps, 'switcher' | 'header'> | null> {
  const self = await getCompetencySelf(s, reviewId);
  if (!self) return null;
  const { now, after } = ownPartsLeft(mine);
  const team = teamReviewOffer(others);
  const links = Object.fromEntries(after.map((p) => [p.name, hrefOf(p.item)]));
  if (team) links[TEAM_YES] = teamHref(team.item);
  return {
    reviewId, journey: { ...self, partsLeft: now.map((p) => p.name), partsAfterSubmit: after.map((p) => p.name), ...(team && { teamOffer: team.offer, teamLater: teamLaterLine(tabName(team.item)).say }) },
    partLinks: links,
    talk: conversation && {
      revision: conversation.revision,
      earlier: conversation.messages.map((m) => ({ id: m.id, who: m.role === 'user' ? 'user' as const : 'agent' as const, say: m.text, chips: [] })),
    },
  };
}
