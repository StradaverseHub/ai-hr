/**
 * Who may read and write one employee's assessment, and the guarded way to change it. Every OneHR service that writes a
 * review row goes through these, so the checks are the same everywhere: the row's own lock, who is asking, whether they
 * take part, whether the cycle is open and not finalized, and the step's dates. Moved out of service.ts unchanged.
 */
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import { onehrCycle, onehrPlan, onehrResult, onehrReview, reviewCycle } from '../../../db/schema';
import { ownsAny, reviewChairBarred } from './chair-state';
import { openedPolicy, useOpenings } from './late-pass-store';
import { PM_CHAIR_UNMOD_WHY } from './midyear-moderation-model';
import { assertWindow, competencySchema, kpiSchema, policySchema, type WindowCell } from './model';

const uuid = z.uuid();
export function revision(actual: number, expected: number) { if (!Number.isInteger(expected) || actual !== expected) throw Error('This record changed. Reload before saving.'); }
export async function audit(tx: Tx, ctx: SessionContext, id: string, event: string, payload: Record<string, unknown> = {}) {
  // Subject-scoped events are readable by the employee. Panel counts and calibration details stay admin-only.
  const subjectScoped=['kpi-checkin-saved','scorecard-proposed','scorecard-approved','scorecard-returned','results-submitted','results-added-submitted','competencies-submitted','plan-shared','plan-reviewed','plan-closed','plan-reopened','development-goal-reviewed','result-released','result-revoked'].includes(event);
  const [review]=subjectScoped?await tx.select({employmentId:onehrReview.employmentId}).from(onehrReview).where(eq(onehrReview.reviewId,id)):[];
  const [plan]=subjectScoped&&!review?await tx.select({employmentId:onehrPlan.employmentId}).from(onehrPlan).where(eq(onehrPlan.id,id)):[];
  await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: id, eventType: `onehr.${event}`, actor: actorOf(ctx), subjectEmploymentId:review?.employmentId??plan?.employmentId, payload });
}
/** Whether this employment is the signed-in person's own, as a fragment so that another read can ask in the same statement. */
export const ownEmploymentSql = (employmentId: string) => sql`exists(select 1 from employment e join app_user u on u.person_id=e.person_id and u.tenant_id=e.tenant_id where e.id=${employmentId}::uuid and e.tenant_id=app.current_tenant_id() and u.id=app.current_user_id() and u.archived_at is null and not app.login_blocked(u.id))`;
export async function isSelf(tx: Tx, employmentId: string) {
  const [r] = await tx.execute<{ ok: boolean }>(sql`select ${ownEmploymentSql(employmentId)} as ok`); return !!r?.ok;
}
export async function isManager(tx: Tx, reviewId: string) { const [r] = await tx.execute<{ok:boolean}>(sql`select app.onehr_manager(${reviewId}::uuid) as ok`); return !!r?.ok; }
/** D-P1-22 (ADR-0150): who reviews competencies and the Career Plan today — the stored reviewer while their unit takes
 * part, else the manager one level up (app.onehr_effective_reviewer). With no unit rule it equals isManager. */
export async function isEffectiveReviewer(tx: Tx, reviewId: string) { const [r] = await tx.execute<{ok:boolean}>(sql`select app.onehr_effective_reviewer(${reviewId}::uuid) as ok`); return !!r?.ok; }
export async function loadCycle(tx: Tx, cycleId: string, lock = false) {
  uuid.parse(cycleId);
  const q = tx.select({ native:reviewCycle, config:onehrCycle }).from(reviewCycle).innerJoin(onehrCycle,eq(onehrCycle.cycleId,reviewCycle.id)).where(eq(reviewCycle.id,cycleId));
  const [r] = await (lock?q.for('no key update'):q);
  if (!r) throw Error('Performance review cycle not found.');
  return {...r, policy:policySchema.parse(r.config.policy)};
}
export async function loadReview(tx: Tx, reviewId: string, lock = false) {
  uuid.parse(reviewId);
  const q=tx.select().from(onehrReview).where(eq(onehrReview.reviewId,reviewId));
  const [row]=await (lock?q.for('update'):q);if(!row)throw Error('Assessment not found or access has been removed.');
  const [header]=await tx.execute<{value:{reviewerEmploymentId:string|null;closedAt:string|null;name:string;ownEmploymentIds:string[]}|null}>(sql`select app.onehr_review_header(${reviewId}::uuid) as value`);
  if(!header?.value)throw Error('Assessment not assigned to you.');
  const cycle=await loadCycle(tx,row.cycleId);
  return {row,native:header.value,cycle,kpis:z.array(kpiSchema).parse(row.kpis),competencies:z.array(competencySchema).parse(row.competencies)};
}
export async function isModerator(tx:Tx,id:string,kpiId?:string){const [r]=await tx.execute<{ok:boolean}>(sql`select app.onehr_moderator(${id}::uuid,${kpiId??null}::uuid) as ok`);return !!r?.ok&&!await chairBarsMe(tx,id);}
/** The Executive Chairman does not moderate his direct reports, nor does his delegate, while his Moderate switch is off. */
async function chairBarsMe(tx:Tx,id:string){const barred=await reviewChairBarred(tx,id);return barred.length>0&&ownsAny(tx,barred);}
type LoadedReview = Awaited<ReturnType<typeof loadReview>>;
/** Who does the step: the person themselves, or the signed-in reviewer. */
const holdersOf = (r: LoadedReview, self: boolean) => self ? [r.row.employmentId] : r.native.ownEmploymentIds;
/** The dates of one step on this record, with any late pass or reopen the signed-in person holds for it. */
export async function assertReviewWindow(tx: Tx, r: LoadedReview, cell: WindowCell, self: boolean) {
  assertWindow(await openedPolicy(tx,{tenantId:r.row.tenantId},r.row.cycleId,r.cycle.policy,[cell],holdersOf(r,self),r.row.employmentId),cell);
}
/** Call when the step is submitted, in the same transaction: what held it open is used up. */
export async function stepSubmitted(tx: Tx, r: LoadedReview, cell: WindowCell, self: boolean) {
  for (const holder of holdersOf(r,self)) await useOpenings(tx,r.row.cycleId,holder,[cell],r.row.employmentId);
}
/** Whether a worked-out result closes a part. The competency part stays open until the potential result is released. */
export async function finalizedFor(tx: Tx, reviewId: string, competency: boolean): Promise<boolean> {
  const [frozen]=await tx.select({id:onehrResult.id}).from(onehrResult).where(eq(onehrResult.reviewId,reviewId));
  if (!frozen||!competency) return !!frozen;
  const [part]=await tx.execute<{open:boolean}>(sql`select app.onehr_competency_add_open(${reviewId}::uuid) as open`);
  return !part?.open;
}
/** `added`: the step is only for an item given after they submitted, which stays open past the part's own closing date. */
export async function writable(tx: Tx, r: Awaited<ReturnType<typeof loadReview>>, cell: WindowCell, expected: number, actor: 'self'|'manager'|'reviewer'|'either'|'moderator', added=false) {
  revision(r.row.revision,expected);
  const [participation]=await tx.execute<{ok:boolean}>(sql`select app.assessment_review_participates(${r.row.reviewId}::uuid) as ok`);
  if(!participation?.ok)throw Error('This employee is not participating in the cycle.');
  const self=await isSelf(tx,r.row.employmentId), manager=!self&&await isManager(tx,r.row.reviewId);
  if (actor==='moderator'&&!self&&await chairBarsMe(tx,r.row.reviewId)) throw Error(PM_CHAIR_UNMOD_WHY);
  if (actor==='self'?!self:actor==='manager'?!manager:actor==='reviewer'?self||!await isEffectiveReviewer(tx,r.row.reviewId):actor==='moderator'?self||!await isModerator(tx,r.row.reviewId):!self&&!manager) throw Error('This action is not assigned to you.');
  if (!['open','calibration'].includes(r.cycle.native.status)) throw Error('The cycle is not open.');
  if (r.native.closedAt||await finalizedFor(tx,r.row.reviewId,cell==='tc_self'||cell==='tc_approve')) throw Error('This assessment has been finalized.');
  if(!added)await assertReviewWindow(tx,r,cell,self);
  return {self,manager};
}
export async function touchReview(tx: Tx, reviewId: string, data: Partial<typeof onehrReview.$inferInsert>) {
  await tx.update(onehrReview).set({...data,revision:sql`${onehrReview.revision}+1`}).where(eq(onehrReview.reviewId,reviewId));
}
