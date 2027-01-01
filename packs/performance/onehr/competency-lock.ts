/**
 * The one way a line manager's competency review is approved and locked, for every screen that offers it (the team
 * list, the review form, the chat and the phone). OneHR's rule: a different answer needs no note of its own; the overall
 * remark is asked for only when the calls move the person's potential, or their competency band when there is no 360 to
 * combine it with.
 */
import { and, eq } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../../db/client';
import { assessmentDraft } from '../../../db/schema';
import { competencyBand } from './competency-band';
import { REVIEW_REMARK_MAX_WORDS, wordCount } from './midyear-competency-model';
import { frameworkFor } from './model';
import { audit, stepSubmitted, touchReview, type loadReview } from './review-access';
import { assessment } from './service';
import { storedTextRefusal } from './source-screen';

type Review = Awaited<ReturnType<typeof loadReview>>;
type Scored = Awaited<ReturnType<typeof assessment>>;
type Lock = { competencies: Review['competencies']; remark: string; sections?: Review['row']['competencyManagerSections'] };

/** Thrown, so the caller's transaction undoes the write. */
export class NeedsRemark extends Error {}

/** What OneHR compares: the potential when a usable 360 is combined with the competencies, else the competencies alone. */
function bandMove(r: Review, own: Scored, called: Scored, competencies: Review['competencies']): [string | null, string | null] {
  const { policy } = r.cycle, weight = policy.weights[called.grade.replace(/^JG\s*/i, '').trim()] ?? 10000;
  if (called.potential.valid && weight < 10000) return [own.selfPotential, called.potential.band];
  const band = (answer: (c: Review['competencies'][number]) => 'yes' | 'no' | null | undefined) =>
    competencyBand(competencies, Object.fromEntries(competencies.map((c) => [c.id, answer(c) ?? ''])), policy, frameworkFor(policy, called.grade).length > 0);
  return [band((c) => c.self), band((c) => c.manager ?? c.self)];
}

function assertAnswered(r: Review): void {
  const names = [...new Set(r.competencies.filter((c) => c.addedOpen).map((c) => c.skillTitle ?? c.text))];
  if (names.length) throw Error(`They still have ${names.length === 1 ? 'a competency' : `${names.length} competencies`} to answer that Group People added after they submitted: ${names.map((n) => `“${n}”`).join(', ')}. You can approve once they have answered and submitted it.`);
}

function assertRemark(remark: string): void {
  const words = wordCount(remark);
  if (words > REVIEW_REMARK_MAX_WORDS) throw Error(`That's ${words} words: the limit is ${REVIEW_REMARK_MAX_WORDS}. Shorten it: it isn't saved until it fits.`);
  if (storedTextRefusal(remark, 'manager')) throw Error('Reword the remark: part of it reads like an instruction rather than a remark.');
}

/** The caller has checked who is asking, the dates and that every competency has a call. */
export async function lockCompetencyReviewTx(tx: Tx, ctx: SessionContext, r: Review, lock: Lock): Promise<void> {
  const { reviewId } = r.row, { policy } = r.cycle;
  assertAnswered(r);
  assertRemark(lock.remark);
  const own = await assessment(tx, reviewId, policy);
  await touchReview(tx, reviewId, {
    competencies: lock.competencies, competencyManagerRemark: lock.remark, competencyStatus: 'reviewed',
    ...(lock.sections ? { competencyManagerSections: lock.sections } : {}),
  });
  const [before, after] = bandMove(r, own, await assessment(tx, reviewId, policy), lock.competencies);
  if (before && after && before !== after && !lock.remark.trim())
    throw new NeedsRemark(`Your calls move their potential ${before} → ${after}: add your remark on why before you lock.`);
  await tx.delete(assessmentDraft).where(and(
    eq(assessmentDraft.reviewId, reviewId), eq(assessmentDraft.actorUserId, ctx.userId!), eq(assessmentDraft.kind, 'competency_manager')));
  await stepSubmitted(tx, r, 'tc_approve', false);
  await audit(tx, ctx, reviewId, 'competencies-reviewed');
}
