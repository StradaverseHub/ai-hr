/**
 * Where a person's own competency answers live until they submit: their private draft, which the database shows to nobody
 * else. Everyone who may open the review can read the shared row, so nothing unsubmitted is written there; if a row still
 * holds some, hideUnsubmittedCompetencies takes it out of what anybody else is given.
 */
import { and, eq, sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../../db/client';
import { assessmentDraft } from '../../../db/schema';
import type { CompetencyRow } from './competency-self-world';
import { assessmentDraftSchema, type AssessmentDraft } from './journey-model';
import { ownEmploymentSql, type loadReview } from './review-access';

type Review = Awaited<ReturnType<typeof loadReview>>;
export type SelfDraft = Extract<AssessmentDraft, { kind: 'competency_self' }>;

const own = (ctx: SessionContext, reviewId: string) => and(
  eq(assessmentDraft.reviewId, reviewId), eq(assessmentDraft.actorUserId, ctx.userId!),
  eq(assessmentDraft.kind, 'competency_self'), eq(assessmentDraft.contextId, reviewId));

const parsed = (payload: unknown): SelfDraft | null => {
  const draft = payload ? assessmentDraftSchema.parse(payload) : null;
  return draft?.kind === 'competency_self' ? draft : null;
};

export async function ownSelfDraft(tx: Tx, ctx: SessionContext, reviewId: string): Promise<SelfDraft | null> {
  const [row] = await tx.select({ payload: assessmentDraft.payload }).from(assessmentDraft).where(own(ctx, reviewId));
  return parsed(row?.payload);
}

/** Whether the review is this person's own, and what they have saved on it: one read. */
export async function ownSelf(tx: Tx, ctx: SessionContext, employmentId: string, reviewId: string): Promise<{ isSelf: boolean; draft: SelfDraft | null }> {
  const [r] = await tx.execute<{ ok: boolean; payload: unknown }>(sql`select ${ownEmploymentSql(employmentId)} as ok,
    (select ${assessmentDraft.payload} from ${assessmentDraft} where ${own(ctx, reviewId)}) as payload`);
  return { isSelf: !!r?.ok, draft: parsed(r?.payload) };
}

/** The row with the person's draft on it, until they submit. */
export function withSelfDraft(row: CompetencyRow, draft: SelfDraft | null): CompetencyRow {
  if (!draft || row.competencyStatus !== 'pending') return row;
  return {
    ...row, competencySelfRemark: draft.remark,
    competencies: row.competencies.map((c) => {
      const a = draft.answers[c.id];
      return a ? { ...c, self: a.answer, selfRemark: a.remark } : c;
    }),
  };
}

async function writeDraft(tx: Tx, ctx: SessionContext, review: Review, payload: SelfDraft) {
  const { reviewId, revision } = review.row;
  await tx.insert(assessmentDraft)
    .values({ tenantId: ctx.tenantId, reviewId, actorUserId: ctx.userId!, kind: 'competency_self', contextId: reviewId, payload, reviewRevision: revision })
    .onConflictDoUpdate({
      target: [assessmentDraft.reviewId, assessmentDraft.actorUserId, assessmentDraft.kind, assessmentDraft.contextId],
      set: { payload, reviewRevision: revision, revision: sql`${assessmentDraft.revision}+1`, updatedAt: new Date() },
    });
}

export async function saveSelfDraft(tx: Tx, ctx: SessionContext, review: Review, row: CompetencyRow, prior: SelfDraft | null) {
  await writeDraft(tx, ctx, review, {
    kind: 'competency_self', ...(prior?.sections ? { sections: prior.sections } : {}), remark: row.competencySelfRemark,
    answers: Object.fromEntries(row.competencies.map((c) => [c.id, { answer: c.self ?? null, remark: c.selfRemark ?? '' }])),
  });
}

/** Puts back what was saved before the conversation wrote its reading of their words, and answers with that reading. */
export async function takeBackDraft(tx: Tx, ctx: SessionContext, reviewId: string, earlier: SelfDraft | null): Promise<SelfDraft | null> {
  if (!earlier) {
    const [gone] = await tx.delete(assessmentDraft).where(own(ctx, reviewId)).returning({ payload: assessmentDraft.payload });
    return parsed(gone?.payload);
  }
  // The old payload is read and the earlier one written back in one statement.
  const [was] = await tx.execute<{ payload: unknown }>(sql`with read as (
      select ${assessmentDraft.id} as id, ${assessmentDraft.payload} as payload from ${assessmentDraft} where ${own(ctx, reviewId)} for update)
    update ${assessmentDraft} set payload = ${JSON.stringify(earlier)}::jsonb, revision = ${assessmentDraft.revision} + 1, updated_at = now()
    from read where ${assessmentDraft.id} = read.id returning read.payload`);
  return parsed(was?.payload);
}

/** For anybody but the person: nothing they have not submitted. */
export function hideUnsubmittedCompetencies(r: Review): void {
  if (r.row.competencyStatus !== 'pending') return;
  r.competencies = r.competencies.map((c) => ({ ...c, self: null, selfRemark: '' }));
  r.row = { ...r.row, competencySelfRemark: '', competencySelfSections: {} };
}

/** For the person themselves: their manager's side of a locked review waits for the potential release. */
export function hideUnreleasedCalls(r: Review): void {
  r.competencies = r.competencies.map((c) => ({ ...c, manager: null, managerRemark: '' }));
  r.row = { ...r.row, competencyManagerRemark: '', competencyManagerSections: {} };
}

/** The same for the performance side: the approvers' figures, remarks and the manager's rating wait for that release. */
export function hideUnreleasedRatings(r: Review): void {
  r.kpis = r.kpis.map((k) => ({
    ...k, approvedActual: null, moderationRemark: '',
    ...(k.approvalChain ? { approvalChain: k.approvalChain.map((s) => ({ ...s, actual: null, remark: '' })) } : {}),
  }));
  r.row = { ...r.row, managerPerformance: null, managerScore: null };
}
