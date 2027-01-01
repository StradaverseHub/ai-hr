/**
 * What the person types to the agent on their own Year-End KPI part. The review conversation screens and reads the words
 * and saves a confirmed reading into the same private draft the card writes. No reply submits. D7 does the same for
 * competencies in competency-self-chat.ts; a new command is added to the review command model, not here.
 */
import { randomUUID } from 'node:crypto';
import type { SessionContext } from '../../../db/client';
import { sendReviewMessage } from './conversation';
import { kpiSignOff } from './kpi-journey-model';
import { getKpiSelf, type KpiSelf } from './kpi-self-service';

export type KpiAgentReply = { ok: true; revision: number; say: string; data: KpiSelf; /** They typed the sign-off: open the card's own confirmation. */ openSignOff?: boolean } | { ok: false; error: string };

/** What is saved, and what is still open, in the server's words. */
export function kpiSavedLine(data: KpiSelf): string {
  const { ready, blockers } = kpiSignOff(data);
  return `Saved as your private draft. ${ready ? 'Use Save & submit to check it and send it.' : blockers.join(' ')}`.trim();
}

export async function askKpiAgent(ctx: SessionContext, reviewId: string, revision: number | null, words: string): Promise<KpiAgentReply> {
  const before = await getKpiSelf(ctx, reviewId);
  if (!before) return { ok: false, error: 'An approved scorecard awaiting your results is required.' };
  if (before.window) return { ok: false, error: before.window.note };
  const sent = await sendReviewMessage(ctx, reviewId, 'results', revision, randomUUID(), words, 'guide');
  const data = (await getKpiSelf(ctx, reviewId)) ?? before;
  const last = sent.messages.at(-1);
  return { ok: true, revision: sent.revision!, say: sent.draftUpdated ? kpiSavedLine(data) : last?.role === 'assistant' ? last.text : kpiSignOff(data).blockers.join(' '), data, openSignOff: 'openSignOff' in sent };
}
