/**
 * The employee's own competency self-assessment: read it, save answers, save the remark, submit. Each change runs
 * OneHR's own rules (midyear-competency-model.ts) on the locked review row, after review-access.ts has decided that it
 * is theirs, that they take part and that the cycle is open. Until they submit, everything they save stays in their own
 * private draft; the shared row gets it on submit. Only submitCompetencySelf submits, and only the person's
 * Confirm calls it.
 */
import { isDeepStrictEqual } from 'node:util';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { assessmentDraft } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import type { CompetencyCardData } from './competency-card-model';
import type { CompetencyJourney } from './competency-journey-model';
import { assignmentNumber, rowOf, SELF, selfCard, selfHooks, selfWindow, worldOf, type CompetencyRow } from './competency-self-world';
import { competencySectionsFor } from './competency-section-model';
import { ownSelf, saveSelfDraft, withSelfDraft, type SelfDraft } from './competency-self-draft';
import { assessmentOf, cardRemarkTextError, tcDoSubmit, tcSelfEditable, tcSetCompetency, tcWriteOverallNote, type TcHooks, type TcWorld } from './midyear-competency-model';
import { openedPolicy } from './late-pass-store';
import { audit, loadReview, stepSubmitted, touchReview, writable } from './review-access';

const NOT_YOURS = 'This action is not assigned to you.';
const answersSchema = z.record(z.string().min(1).max(100), z.enum(['yes', 'no'])).refine((a) => Object.keys(a).length <= 200, 'Too many answers.');
const remarkSchema = z.string().max(20000);

export type CompetencySelf = Omit<CompetencyJourney, 'partsLeft'>;
export type Refused = { ok: false; error: string };
export type AnswersKept = { ok: true; data: CompetencyCardData; refused: string[] } | Refused;
/** As the database holds it: the order of the keys and an absent value are no change. */
const stored = (row: CompetencyRow): unknown => JSON.parse(JSON.stringify(row));
/** A part shuts at `closesAt`, so its last day is the one just before that moment. */
const lastDay = (closesAt?: string | null) => closesAt ? todayInKualaLumpur(new Date(Date.parse(closesAt) - 1)) : null;
type Review = Awaited<ReturnType<typeof loadReview>>;

const rowOfReview = (r: Review): CompetencyRow => ({
  competencies: r.competencies, competencyStatus: r.row.competencyStatus, competencySelfRemark: r.row.competencySelfRemark,
});
/** What the person has saved so far: their private draft until they submit, the row after. */
const savedRow = (r: Review, draft: SelfDraft | null): CompetencyRow => withSelfDraft(rowOfReview(r), draft);

/** Null when the person has no competencies this cycle, or the part is switched off. */
export async function getCompetencySelf(ctx: SessionContext, reviewId: string): Promise<CompetencySelf | null> {
  return withPerformanceTenant(ctx, async (tx) => {
    const r = await loadReview(tx, reviewId);
    const mine = await ownSelf(tx, ctx, r.row.employmentId, reviewId);
    if (!mine.isSelf) throw Error(NOT_YOURS);
    const now = new Date(), policy = await openedPolicy(tx, ctx, r.row.cycleId, r.cycle.policy, ['tc_self'], [r.row.employmentId], r.row.employmentId, now);
    const card = policy.modules.tm ? selfCard(savedRow(r, mine.draft), policy, now) : null;
    return card && { firstName: r.native.name.trim().split(/\s+/)[0] ?? '', card, window: selfWindow(policy, now), closesOn: lastDay(policy.windows.tc_self?.closesAt), nobodyReviews: false };
  });
}

type Change = { world: TcWorld; hooks: TcHooks; row: CompetencyRow };
/** One change to the person's own row: locked, checked, run through the rules, written back in the same transaction.
 * `change` answers with a refusal, or null to keep what it did. */
async function changeOwn(tx: Tx, ctx: SessionContext, reviewId: string, change: (c: Change) => Refused | null): Promise<{ ok: true; review: Review; row: CompetencyRow } | Refused> {
  const review = await loadReview(tx, reviewId, true);
  const mine = await ownSelf(tx, ctx, review.row.employmentId, reviewId);
  if (!mine.isSelf) throw Error(NOT_YOURS);
  const policy = await openedPolicy(tx, ctx, review.row.cycleId, review.cycle.policy, ['tc_self'], [review.row.employmentId], review.row.employmentId);
  // A competency given after they submitted stays theirs to answer past the closing date.
  const adding = review.row.competencyStatus === 'submitted' && review.competencies.some((c) => c.addedOpen);
  const dated = selfHooks(policy, new Date()), hooks = adding ? { ...dated, windowClosed: () => null } : dated;
  // The dates in OneHR's own words, before the shared check says it in general ones.
  const shut = hooks.moduleOff() ?? hooks.windowClosed('tc_self');
  if (shut) return { ok: false, error: shut };
  await writable(tx, review, 'tc_self', review.row.revision, 'self', adding);
  const { draft } = mine, before = savedRow(review, draft), world = worldOf(before);
  const refused = change({ world, hooks, row: before });
  if (refused) return refused;
  const row = rowOf(world, before);
  const unchanged = isDeepStrictEqual(stored(row), stored(before));
  if (row.competencyStatus === 'pending') {
    if (!unchanged) await saveSelfDraft(tx, ctx, review, row, draft);
  } else if (!unchanged) {
    const sections = draft?.sections && { competencySelfSections: competencySectionsFor(draft.sections, review.competencies) };
    await touchReview(tx, reviewId, { ...row, competencies: [...row.competencies], ...sections });
  }
  return { ok: true, review, row };
}

/** Save: every ticked answer the rules take is kept; the ids they refuse come back, still ticked on the card. */
export async function saveCompetencyAnswers(ctx: SessionContext, reviewId: string, raw: unknown): Promise<AnswersKept> {
  const answers = Object.entries(answersSchema.parse(raw));
  return withPerformanceTenant(ctx, async (tx) => {
    const refused: string[] = [];
    let why = '';
    const done = await changeOwn(tx, ctx, reviewId, ({ world, hooks, row }) => {
      for (const [id, answer] of answers) {
        const kept = tcSetCompetency(world, hooks, SELF, world.cycle, { assignment_id: assignmentNumber(row, id) ?? 0, answer });
        if (!kept.ok) { refused.push(id); why = kept.error; }
      }
      return answers.length && refused.length === answers.length ? { ok: false, error: why } : null;
    });
    if (!done.ok) return done;
    return { ok: true, refused, data: selfCard(done.row, done.review.cycle.policy, new Date())! };
  });
}

/** The one overall remark, saved as they type. Over 300 words is refused, never trimmed. */
export async function saveCompetencyRemark(ctx: SessionContext, reviewId: string, raw: unknown): Promise<{ ok: true } | Refused> {
  const text = remarkSchema.parse(raw).trim();
  return withPerformanceTenant(ctx, async (tx) => {
    const done = await changeOwn(tx, ctx, reviewId, ({ world, hooks }) => {
      if (!world.assignments.length) return { ok: false, error: 'There are no competencies to add a remark to.' };
      const own = assessmentOf(world, world.cycle, SELF.id)!;
      if (!tcSelfEditable(SELF, own)) return { ok: false, error: "Your self-assessment is submitted, so the remark can't change." };
      const bad = cardRemarkTextError(text, hooks.refuses);
      if (bad) return { ok: false, error: bad[1] };
      tcWriteOverallNote(own, text);
      return null;
    });
    return done.ok ? { ok: true } : done;
  });
}

/** Confirm & submit. The rules decide on what is saved, never on what the page sent; a second Confirm changes nothing. */
export async function submitCompetencySelf(ctx: SessionContext, reviewId: string): Promise<{ ok: true } | Refused> {
  return withPerformanceTenant(ctx, async (tx) => {
    let already = false;
    const done = await changeOwn(tx, ctx, reviewId, ({ world, hooks }) => {
      const own = assessmentOf(world, world.cycle, SELF.id)!;
      already = !tcSelfEditable(SELF, own) && !world.assignments.some((a) => a.addedOpen);
      if (already) return null;
      const [ok, error] = tcDoSubmit(world, hooks, SELF, world.cycle);
      return ok ? null : { ok: false, error: error ?? '' };
    });
    if (!done.ok) return done;
    if (already) return { ok: true };
    await tx.delete(assessmentDraft).where(and(eq(assessmentDraft.reviewId, reviewId), eq(assessmentDraft.actorUserId, ctx.userId!), eq(assessmentDraft.kind, 'competency_self')));
    await stepSubmitted(tx, done.review, 'tc_self', true);
    await audit(tx, ctx, reviewId, 'competencies-submitted');
    return { ok: true };
  });
}
