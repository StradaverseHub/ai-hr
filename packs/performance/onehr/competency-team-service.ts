/**
 * The line manager's side of the competency assessment (OneHR: _tc_override_one and _tc_approve_assessment), on the
 * rules already ported in midyear-competency-model.ts. A call in progress stays in the manager's private draft; the
 * review row is written only when they confirm and lock. Who may act is the database's effective reviewer.
 */
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import { assessmentDraft } from '../../../db/schema';
import { SELF, selfHooks, worldOf, assignmentNumber, type CompetencyRow } from './competency-self-world';
import { managerCardItems, tcApproveAssessment, tcManagerRemarkWrite, tcOverrideOne, type TcHooks, type TcUser } from './midyear-competency-model';
import { lockCompetencyReviewTx, NeedsRemark } from './competency-lock';
import { loadReview, writable } from './review-access';

const MANAGER: TcUser = { id: 2 };
const NOT_YOURS = 'This action is not assigned to you.';
const NOT_SUBMITTED = 'Not submitted yet — you can review once they submit their self-assessment.';
const answerSchema = z.enum(['yes', 'no']).nullable();
const remarkSchema = z.string().max(20000);
type Draft = { kind: 'competency_manager'; answers: Record<string, { answer: 'yes' | 'no' | null; remark: string }>; remark: string };
export type Refused = { ok: false; error: string };
/** What the screen last read. Sent back with a change, it refuses one made on an older card. */
export type CardRevision = { revision: number; draftRevision: number };
type Review = Awaited<ReturnType<typeof loadReview>>;

async function mayReview(tx: Tx, reviewId: string): Promise<boolean> {
  const [r] = await tx.execute<{ ok: boolean }>(sql`select app.onehr_effective_reviewer(${reviewId}::uuid) as ok`);
  return !!r?.ok;
}

const ownDraft = (ctx: SessionContext, reviewId: string) => and(
  eq(assessmentDraft.reviewId, reviewId), eq(assessmentDraft.actorUserId, ctx.userId!),
  eq(assessmentDraft.kind, 'competency_manager'), eq(assessmentDraft.contextId, reviewId));

async function draftOf(tx: Tx, ctx: SessionContext, reviewId: string): Promise<{ draft: Draft; revision: number }> {
  const [row] = await tx.select().from(assessmentDraft).where(ownDraft(ctx, reviewId));
  const saved = row?.payload as Draft | undefined;
  return { draft: { kind: 'competency_manager', answers: saved?.answers ?? {}, remark: saved?.remark ?? '' }, revision: row?.revision ?? 0 };
}

function assertCurrent(expected: CardRevision | undefined, draftRevision: number): void {
  if (expected && expected.draftRevision !== draftRevision) throw Error('This record changed. Reload before saving.');
}

/** The person's row as the manager may see it: nothing they have not submitted. */
function submittedRow(r: Review): CompetencyRow {
  const open = r.row.competencyStatus === 'pending';
  return {
    competencyStatus: r.row.competencyStatus,
    competencySelfRemark: open ? '' : r.row.competencySelfRemark,
    competencies: open ? r.competencies.map((c) => ({ ...c, self: null, selfRemark: '' })) : r.competencies,
  };
}

/** The rules' working set with the manager's calls on it: the locked ones from the row, else their draft. */
function managerWorld(r: Review, draft: Draft) {
  const row = submittedRow(r), world = worldOf(row), locked = row.competencyStatus === 'reviewed';
  row.competencies.forEach((c, i) => {
    const call = locked ? { answer: c.manager ?? null, remark: c.managerRemark ?? '' } : draft.answers[c.id];
    world.scores[i].managerAnswer = call?.answer ?? null;
    world.scores[i].managerRemark = call?.remark || null;
  });
  world.assessments[0].managerOverallRemark = (locked ? r.row.competencyManagerRemark : draft.remark) || null;
  return { row, world };
}

/** The window and the assignment are checked by writable() before any of these are asked. */
function managerHooks(r: Review): TcHooks {
  return {
    ...selfHooks(r.cycle.policy, new Date()),
    windowClosed: () => null, takesPart: () => true, abilityOff: () => null, reportIds: () => [SELF.id],
    selfClosed: () => false, bandMove: () => null, ownBeforeRelease: () => false,
  };
}

/** The signed-in manager's people with competencies this cycle, by name. A matrix manager has none. */
export async function competencyTeam(ctx: SessionContext, cycleId: string) {
  z.string().uuid().parse(cycleId);
  return withPerformanceTenant(ctx, async (tx) => {
    const team = await tx.execute<{ reviewId: string; name: string; status: string }>(sql`
      select r.review_id as "reviewId", app.onehr_review_header(r.review_id)->>'name' as name, r.competency_status as status
      from performance_onehr_review r join performance_onehr_cycle c on c.cycle_id=r.cycle_id and c.tenant_id=r.tenant_id
      where r.cycle_id=${cycleId}::uuid and c.policy->'modules'->>'tm'='true' and jsonb_array_length(r.competencies)>0
        and app.assessment_review_participates(r.review_id) and app.onehr_effective_reviewer(r.review_id)`);
    return team.map(({ reviewId, name, status }) => ({ reviewId, name, status })).sort((a, b) => a.name.localeCompare(b.name));
  });
}

/** One report's card: their submitted ratings and remarks, the manager's own calls, Current / Next level. */
export async function competencyTeamPerson(ctx: SessionContext, reviewId: string) {
  z.string().uuid().parse(reviewId);
  return withPerformanceTenant(ctx, async (tx) => {
    const r = await loadReview(tx, reviewId);
    if (!await mayReview(tx, reviewId)) throw Error(NOT_YOURS);
    if (!r.cycle.policy.modules.tm || !r.competencies.length) return null;
    const { draft, revision: draftRevision } = await draftOf(tx, ctx, reviewId);
    const { row, world } = managerWorld(r, draft);
    const card = managerCardItems(world, managerHooks(r), MANAGER, world.cycle, SELF.id);
    return {
      name: r.native.name, status: row.competencyStatus, theirRemark: row.competencySelfRemark,
      remark: world.assessments[0].managerOverallRemark ?? '', canApprove: card.canApprove,
      revision: r.row.revision, draftRevision,
      items: card.items.map(({ id, ...item }) => ({ ...item, competencyId: row.competencies[Number(id) - 1].id })),
    };
  });
}

async function changeDraft(ctx: SessionContext, reviewId: string, change: (r: Review, draft: Draft) => Refused | null, expected?: CardRevision): Promise<{ ok: true } | Refused> {
  z.string().uuid().parse(reviewId);
  return withPerformanceTenant(ctx, async (tx) => {
    const r = await loadReview(tx, reviewId, true);
    await writable(tx, r, 'tc_approve', expected?.revision ?? r.row.revision, 'reviewer');
    if (r.row.competencyStatus !== 'submitted') return { ok: false, error: r.row.competencyStatus === 'reviewed' ? "Your review of this person is locked -- it can't be changed." : NOT_SUBMITTED };
    const { draft, revision } = await draftOf(tx, ctx, reviewId);
    assertCurrent(expected, revision);
    const refused = change(r, draft);
    if (refused) return refused;
    await tx.insert(assessmentDraft).values({ tenantId: ctx.tenantId, reviewId, actorUserId: ctx.userId!, kind: draft.kind, contextId: reviewId, payload: draft, reviewRevision: r.row.revision })
      .onConflictDoUpdate({
        target: [assessmentDraft.reviewId, assessmentDraft.actorUserId, assessmentDraft.kind, assessmentDraft.contextId],
        set: { payload: draft, reviewRevision: r.row.revision, revision: sql`${assessmentDraft.revision}+1`, updatedAt: new Date() },
      });
    return { ok: true };
  });
}

/** Agree or change one level, with the manager's note on it. A null answer keeps theirs. */
export async function saveCompetencyCall(ctx: SessionContext, reviewId: string, competencyId: string, answer: unknown, remark: unknown, expected?: CardRevision) {
  const call = { answer: answerSchema.parse(answer), remark: remarkSchema.parse(remark) };
  return changeDraft(ctx, reviewId, (r, draft) => {
    const { row, world } = managerWorld(r, draft);
    const [, err] = tcOverrideOne(world, managerHooks(r), MANAGER, world.cycle, SELF.id, assignmentNumber(row, competencyId), call.answer, call.remark);
    if (err) return { ok: false, error: err.msg ?? NOT_YOURS };
    draft.answers[competencyId] = { answer: call.answer ?? draft.answers[competencyId]?.answer ?? null, remark: call.remark };
    return null;
  }, expected);
}

export async function saveCompetencyRemark(ctx: SessionContext, reviewId: string, raw: unknown, expected?: CardRevision) {
  const text = remarkSchema.parse(raw);
  return changeDraft(ctx, reviewId, (r, draft) => {
    const { world } = managerWorld(r, draft);
    const [, err] = tcManagerRemarkWrite(world, managerHooks(r), MANAGER, world.cycle, SELF.id, text);
    if (err) return { ok: false, error: err.msg ?? NOT_YOURS };
    draft.remark = world.assessments[0].managerOverallRemark ?? '';
    return null;
  }, expected);
}

/** Confirm & lock: every competency takes the manager's standing level and the review is closed for good. */
export async function approveCompetencyReview(ctx: SessionContext, reviewId: string, expected?: CardRevision): Promise<{ ok: true } | Refused> {
  z.string().uuid().parse(reviewId);
  try {
    return await withPerformanceTenant(ctx, async (tx) => {
      const r = await loadReview(tx, reviewId, true);
      await writable(tx, r, 'tc_approve', expected?.revision ?? r.row.revision, 'reviewer');
      const { draft, revision } = await draftOf(tx, ctx, reviewId);
      assertCurrent(expected, revision);
      const { row, world } = managerWorld(r, draft);
      const [, err] = tcApproveAssessment(world, managerHooks(r), MANAGER, world.cycle, SELF.id);
      if (err) {
        const error = err.msg ?? (err.reason === 'incomplete' ? 'Every competency needs a rating first.' : err.reason === 'not_submitted'
          ? (row.competencyStatus === 'reviewed' ? "Your review of this person is locked -- it can't be changed." : NOT_SUBMITTED) : NOT_YOURS);
        return { ok: false, error };
      }
      const competencies = r.competencies.map((c, i) => ({
        ...c, manager: world.scores[i].managerAnswer === 'yes' || world.scores[i].managerAnswer === 'no' ? world.scores[i].managerAnswer as 'yes' | 'no' : c.self,
        managerRemark: world.scores[i].managerRemark ?? '',
      }));
      await lockCompetencyReviewTx(tx, ctx, r, { competencies, remark: world.assessments[0].managerOverallRemark ?? '' });
      return { ok: true };
    });
  } catch (error) {
    if (error instanceof NeedsRemark) return { ok: false, error: error.message };
    throw error;
  }
}
