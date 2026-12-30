/**
 * What the person types to the agent on their own competency part. The review conversation reads their words and may set
 * answers or the remark; here those go to the saved answers through the same writer as the card, so the card and the
 * chat can never differ. No reply submits.
 */
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { SessionContext } from '../../../db/client';
import { assessmentDraft } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import type { CompetencyCardData } from './competency-card-model';
import { hereLine, savedLine } from './competency-journey-model';
import { getCompetencySelf, saveCompetencyAnswers, saveCompetencyRemark } from './competency-self-service';
import { sendReviewMessage } from './conversation';
import { assessmentDraftSchema } from './journey-model';

export type AgentReply = { ok: true; revision: number; say: string; card: CompetencyCardData } | { ok: false; error: string };

/** The answers the conversation read out of their words, taken off its private draft so nothing is kept twice. */
async function takeDraft(ctx: SessionContext, reviewId: string) {
  return withPerformanceTenant(ctx, async (tx) => {
    const [row] = await tx.delete(assessmentDraft)
      .where(and(eq(assessmentDraft.reviewId, reviewId), eq(assessmentDraft.actorUserId, ctx.userId!), eq(assessmentDraft.kind, 'competency_self')))
      .returning({ payload: assessmentDraft.payload });
    const draft = row && assessmentDraftSchema.parse(row.payload);
    return draft?.kind === 'competency_self' ? draft : null;
  });
}

export async function askCompetencyAgent(ctx: SessionContext, reviewId: string, revision: number | null, words: string): Promise<AgentReply> {
  const before = await getCompetencySelf(ctx, reviewId);
  if (!before) return { ok: false, error: 'You have no competencies assigned this cycle.' };
  if (before.window) return { ok: false, error: before.window.note };
  // A private draft from the older form would be read as their latest answers: the saved ones are.
  if (before.card.editable) await takeDraft(ctx, reviewId);
  const sent = await sendReviewMessage(ctx, reviewId, 'competency', revision, randomUUID(), words, 'guide');
  const last = sent.messages.at(-1);
  if (sent.draftUpdated) {
    const draft = await takeDraft(ctx, reviewId);
    const now = new Map(before.card.groups.flatMap((g) => g.items.map((i) => [i.assignmentId, i.answer])));
    const changed = Object.entries(draft?.answers ?? {}).flatMap(([id, a]) => (a.answer && a.answer !== now.get(id) ? [[id, a.answer] as const] : []));
    const kept = changed.length ? await saveCompetencyAnswers(ctx, reviewId, Object.fromEntries(changed)) : null;
    if (kept && !kept.ok) return kept;
    if (draft && draft.remark.trim() !== before.card.overallRemark) {
      const saved = await saveCompetencyRemark(ctx, reviewId, draft.remark);
      if (!saved.ok) return saved;
    }
  }
  const after = (await getCompetencySelf(ctx, reviewId)) ?? before;
  const steps = !last || last.role !== 'assistant' || last.guidance || last.kind === 'update';
  const next = after.card.editable ? savedLine(after.card) : hereLine({ ...after, partsLeft: [] });
  return { ok: true, revision: sent.revision, say: steps ? next.say : last.text, card: after.card };
}
