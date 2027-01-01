/**
 * What the person types to the agent on their own competency part. The review conversation reads their words and may set
 * answers or the remark; here those go to the saved answers through the same writer as the card, so the card and the
 * chat can never differ. No reply submits.
 */
import { randomUUID } from 'node:crypto';
import type { SessionContext } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import type { CompetencyCardData } from './competency-card-model';
import { hereLine, savedLine } from './competency-journey-model';
import { ownSelfDraft, takeBackDraft, type SelfDraft } from './competency-self-draft';
import { getCompetencySelf, saveCompetencyAnswers, saveCompetencyRemark } from './competency-self-service';
import { sendReviewMessage } from './conversation';

export type AgentReply = { ok: true; revision: number; say: string; card: CompetencyCardData; /** They typed the sign-off: open the card's own confirmation. */ openSignOff?: boolean } | { ok: false; error: string };

const savedDraft = (ctx: SessionContext, reviewId: string) => withPerformanceTenant(ctx, (tx) => ownSelfDraft(tx, ctx, reviewId));

/** The answers the conversation read out of their words. It wrote them straight into the saved draft, so that is put back
 * first: only the card's writer, with its rules, changes what is saved. */
const takeReading = (ctx: SessionContext, reviewId: string, earlier: SelfDraft | null) =>
  withPerformanceTenant(ctx, (tx) => takeBackDraft(tx, ctx, reviewId, earlier));

export async function askCompetencyAgent(ctx: SessionContext, reviewId: string, revision: number | null, words: string): Promise<AgentReply> {
  const before = await getCompetencySelf(ctx, reviewId);
  if (!before) return { ok: false, error: 'You have no competencies assigned this cycle.' };
  if (before.window) return { ok: false, error: before.window.note };
  const earlier = await savedDraft(ctx, reviewId);
  const sent = await sendReviewMessage(ctx, reviewId, 'competency', revision, randomUUID(), words, 'guide');
  const last = sent.messages.at(-1);
  // A reflection they said yes to is already saved, by the same writer as Save reflection: nothing to take back.
  const kept = 'reflectionKept' in sent;
  if (sent.draftUpdated && !kept) {
    const draft = await takeReading(ctx, reviewId, earlier);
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
  const steps = !last || last.role !== 'assistant' || last.guidance || (last.kind === 'update' && !kept);
  const next = after.card.editable ? savedLine(after.card) : hereLine({ ...after, partsLeft: [] });
  return { ok: true, revision: sent.revision, say: steps ? next.say : last.text, card: after.card, openSignOff: 'openSignOff' in sent };
}
