// The next year's 70-20-10: one plan per person and cycle. The line manager writes it, and the person reads it once it is final.
import { and, asc, desc, eq, isNull, lt, sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../../db/client';
import {
  assessmentRelease, employment, onehrCycle, onehrIdp27Item, onehrIdp27Plan, onehrIdp27Point,
  onehrResult, onehrReview, reviewCycle,
} from '../../../db/schema';
import { actorOf, appendEvent } from '../../../db/events';
import { withPerformanceTenant } from '../../../core/module-gate';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { loadAccess } from './access-store';
import { isSelf, loadCycle } from './review-access';
import { assertWindow, type KPI } from './model';
import { planYearSql } from './idp27-checkin-gates';
import { chairModerateOff, kpiSettingFinal } from './idp27-plan-gates';
import {
  ALREADY_FINAL, CAPS, PLAN_NOT_YOURS, POINT_KIND, PlanRefused, STALE_PLAN, cleanPlan, mayReadPlan, planMissing, planWriteRefusal,
  type Choice20, type Choice70, type Kind, type Part, type PlanActor, type PlanBody, type PlanItem,
  type PlanState, type ProposalExtra,
} from './idp27-plan-model';

const NOT_PARTICIPATING = 'This employee is not participating in the cycle.';
const IDP_OFF = 'The development plan is off for this round.';
const NOT_TIERED = 'A 70-20-10 is for a Star or Super Star.';
const LEFT = 'This employee has left.';
const SETTING_FINAL = 'Their 2027 KPI setting is already final.';
const SETTING_UNREAD = "The 2027 KPI setting can't be checked right now.";
const CHAIR_OFF = 'The Executive Chairman is not moderating this team.';

type Cycle = Awaited<ReturnType<typeof loadCycle>>;

async function participates(tx: Tx, cycleId: string, employmentId: string) {
  const [review] = await tx.select({ reviewId: onehrReview.reviewId }).from(onehrReview)
    .where(and(eq(onehrReview.cycleId, cycleId), eq(onehrReview.employmentId, employmentId)));
  if (!review) return false;
  const [r] = await tx.execute<{ ok: boolean }>(sql`select app.assessment_review_participates(${review.reviewId}::uuid) as ok`);
  return !!r?.ok;
}

// The talent status of the latest earlier year-end, only once it is released to leaders. No release means no 70-20-10.
async function tiered(tx: Tx, employmentId: string, cycle: Cycle) {
  const [last] = await tx.select({ released: assessmentRelease.talentLeaderReleasedAt, result: onehrResult.result })
    .from(onehrResult)
    .innerJoin(reviewCycle, eq(reviewCycle.id, onehrResult.cycleId))
    .innerJoin(onehrCycle, eq(onehrCycle.cycleId, onehrResult.cycleId))
    .leftJoin(assessmentRelease, eq(assessmentRelease.reviewId, onehrResult.reviewId))
    .where(and(eq(onehrResult.employmentId, employmentId), lt(reviewCycle.periodEnd, cycle.native.periodEnd),
      sql`${onehrCycle.policy}->>'kind' = 'year_end'`))
    .orderBy(desc(reviewCycle.periodEnd)).limit(1);
  if (!last?.released) return false;
  const talent = (last.result as { talent?: string | null }).talent;
  return talent === 'Star' || talent === 'Super Star';
}

async function who(tx: Tx, session: SessionContext, employmentId: string, cycle: Cycle) {
  const access = await loadAccess(tx, session);
  const actor: PlanActor = await isSelf(tx, employmentId) ? 'self'
    : access.relations(employmentId).has('lm') ? 'line_manager' : 'other';
  const leader = { name: cycle.native.name, unitOut: null };
  const off = actor === 'line_manager' && !access.leaderMay('lm.plan', employmentId, leader)
    ? access.leaderRefusal('lm.plan', leader) ?? PLAN_NOT_YOURS : null;
  return { actor, off, isSuper: access.isSuper };
}

/** Why a line manager's write is refused now, other than the plan's own state. */
async function shutReason(tx: Tx, employmentId: string, cycle: Cycle): Promise<string | null> {
  const { modules } = cycle.policy;
  if (cycle.native.status !== 'open' && cycle.native.status !== 'calibration') return 'This cycle is closed.';
  if (!modules.pm || !modules.idp || modules.review === false) return IDP_OFF;
  const [person] = await tx.select({ left: employment.terminatedOn, voided: employment.voidedAt })
    .from(employment).where(eq(employment.id, employmentId));
  if (!person || person.voided || (person.left && person.left <= todayInKualaLumpur())) return LEFT;
  if (!await participates(tx, cycle.native.id, employmentId)) return NOT_PARTICIPATING;
  if (!await tiered(tx, employmentId, cycle)) return NOT_TIERED;
  try { assertWindow(cycle.policy, 'pm_setting_approve'); } catch (e) { return (e as Error).message; }
  const settingFinal = await kpiSettingFinal(tx, employmentId, planYear(cycle));
  if (settingFinal !== false) return settingFinal ? SETTING_FINAL : SETTING_UNREAD;
  return await chairModerateOff(tx, cycle.native.id, employmentId) ? CHAIR_OFF : null;
}

function planYear(cycle: Cycle) {
  const end = cycle.native.periodEnd;
  return Number(end.slice(0, 4)) + (cycle.policy.kind === 'year_end' ? 1 : 0);
}

async function stored(tx: Tx, cycleId: string, employmentId: string) {
  const [plan] = await tx.select().from(onehrIdp27Plan)
    .where(and(eq(onehrIdp27Plan.cycleId, cycleId), eq(onehrIdp27Plan.employmentId, employmentId)));
  if (!plan) return null;
  const rows = await tx.select().from(onehrIdp27Item)
    .where(and(eq(onehrIdp27Item.cycleId, cycleId), eq(onehrIdp27Item.employmentId, employmentId)))
    .orderBy(desc(onehrIdp27Item.part), asc(onehrIdp27Item.seq), asc(onehrIdp27Item.id));
  const points = await tx.select({ itemId: onehrIdp27Point.itemId, text: onehrIdp27Point.text }).from(onehrIdp27Point)
    .innerJoin(onehrIdp27Item, eq(onehrIdp27Item.id, onehrIdp27Point.itemId))
    .where(and(eq(onehrIdp27Item.cycleId, cycleId), eq(onehrIdp27Item.employmentId, employmentId)))
    .orderBy(asc(onehrIdp27Point.seq));
  const items: PlanItem[] = rows.map((r) => ({
    part: r.part as Part,
    kind: r.kind as Kind,
    personName: r.personName ?? undefined,
    personRole: r.personRole ?? undefined,
    frequency: r.frequency ?? undefined,
    metric: r.metric ?? undefined,
    title: r.title ?? undefined,
    details: r.details ?? undefined,
    fromOn: r.fromOn ?? undefined,
    toOn: r.toOn ?? undefined,
    points: POINT_KIND[r.kind as Kind] ? points.filter((p) => p.itemId === r.id).map((p) => p.text) : undefined,
    sessionId: r.sessionId ?? undefined,
    extra: (r.extra as ProposalExtra | null) ?? undefined,
  }));
  const body: PlanBody = { c70: plan.c70 as Choice70 | null, c20: plan.c20 as Choice20 | null, items };
  return { body, revision: plan.revision, state: (plan.savedAt ? 'final' : 'draft') as PlanState };
}

/** The plan as this caller may see it. A draft is the line manager's alone; admins see none. */
export async function readIdp27Plan(session: SessionContext, cycleId: string, employmentId: string) {
  return withPerformanceTenant(session, async (tx) => {
    const cycle = await loadCycle(tx, cycleId);
    const me = await who(tx, session, employmentId, cycle);
    const current = await stored(tx, cycleId, employmentId);
    const state = current?.state ?? 'draft';
    if (!mayReadPlan(me.actor, state)) throw new PlanRefused(PLAN_NOT_YOURS);
    if (me.off) throw new PlanRefused(me.off);
    if (me.actor === 'line_manager' && !await participates(tx, cycleId, employmentId)) throw new PlanRefused(NOT_PARTICIPATING);
    const shut = me.actor === 'line_manager' && !me.isSuper
      ? planWriteRefusal(me.actor, state) ?? await shutReason(tx, employmentId, cycle)
      : planWriteRefusal(me.isSuper ? 'other' : me.actor, state);
    const plan = current?.body ?? { c70: null, c20: null, items: [] };
    return {
      year: planYear(cycle), plan, revision: current?.revision ?? 0, final: state === 'final',
      editable: shut === null, shut, missing: state === 'final' ? [] : planMissing(plan), caps: CAPS,
    };
  });
}

async function writable(tx: Tx, session: SessionContext, cycleId: string, employmentId: string, revision: number) {
  // The share lock holds the cycle's status and policy until this write commits.
  const cycle = await loadCycle(tx, cycleId, true);
  const me = await who(tx, session, employmentId, cycle);
  const actor: PlanActor = me.isSuper ? 'other' : me.actor;
  const refused = planWriteRefusal(actor, 'draft') ?? me.off ?? await shutReason(tx, employmentId, cycle);
  if (refused) throw new PlanRefused(refused);
  const current = await stored(tx, cycleId, employmentId);
  const final = current && planWriteRefusal(actor, current.state);
  if (final) throw new PlanRefused(final);
  if ((current?.revision ?? 0) !== revision) throw new PlanRefused(STALE_PLAN);
  return { cycle, current };
}

/** The same gate as a write, for a draft of one: the plan year and the names on the person's KPIs for it. */
export async function idp27DraftGate(session: SessionContext, cycleId: string, employmentId: string) {
  return withPerformanceTenant(session, async (tx) => {
    const current = await stored(tx, cycleId, employmentId);
    const { cycle } = await writable(tx, session, cycleId, employmentId, current?.revision ?? 0);
    const year = planYear(cycle);
    const rows = await tx.select({ kpis: onehrReview.kpis }).from(onehrReview)
      .innerJoin(reviewCycle, eq(reviewCycle.id, onehrReview.cycleId))
      .innerJoin(onehrCycle, eq(onehrCycle.cycleId, onehrReview.cycleId))
      .where(and(eq(onehrReview.employmentId, employmentId), sql`${onehrCycle.policy}->>'kpiOneWay' = 'true'`,
        sql`${planYearSql} = ${year}`));
    return { year, kpiNames: rows.flatMap((r) => (r.kpis as KPI[]).map((k) => k.title)) };
  });
}

const draftAt = (cycleId: string, employmentId: string, revision: number) => and(
  eq(onehrIdp27Plan.cycleId, cycleId), eq(onehrIdp27Plan.employmentId, employmentId),
  eq(onehrIdp27Plan.revision, revision), isNull(onehrIdp27Plan.savedAt));

/** Keep the draft. It may be incomplete; the person does not see it until it is submitted. */
export async function saveIdp27Plan(
  session: SessionContext, cycleId: string, employmentId: string, revision: number, payload: unknown,
) {
  return withPerformanceTenant(session, async (tx) => {
    const { cycle, current } = await writable(tx, session, cycleId, employmentId, revision);
    const items = current?.body.items ?? [];
    // No learning calendar or quotation reader is wired, so a new run or quotation is refused.
    const plan = cleanPlan(payload, {
      year: planYear(cycle),
      oldTen: items.filter((i) => i.part === 10).length,
      oldRuns: new Set(items.flatMap((i) => i.sessionId ? [i.sessionId] : [])),
    });
    const me = sql<string>`app.current_user_id()`;
    const key = { tenantId: session.tenantId, cycleId, employmentId };
    // The plan row is written first: it takes the lock and checks the revision before any item changes.
    const written = current
      ? await tx.update(onehrIdp27Plan)
        .set({ c70: plan.c70, c20: plan.c20, revision: revision + 1, updatedAt: new Date(), updatedBy: me })
        .where(draftAt(cycleId, employmentId, revision)).returning({ revision: onehrIdp27Plan.revision })
      : await tx.insert(onehrIdp27Plan).values({ ...key, c70: plan.c70, c20: plan.c20, updatedBy: me })
        .onConflictDoNothing().returning({ revision: onehrIdp27Plan.revision });
    if (!written.length) throw new PlanRefused(STALE_PLAN);
    await tx.delete(onehrIdp27Item)
      .where(and(eq(onehrIdp27Item.cycleId, cycleId), eq(onehrIdp27Item.employmentId, employmentId)));
    const seq = new Map<Part, number>();
    for (const item of plan.items) {
      const { points, ...fields } = item;
      const next = (seq.get(item.part) ?? 0) + 1;
      seq.set(item.part, next);
      const [row] = await tx.insert(onehrIdp27Item).values({ ...key, ...fields, seq: next, createdBy: me })
        .returning({ id: onehrIdp27Item.id });
      const kind = POINT_KIND[item.kind];
      if (kind && points?.length) {
        await tx.insert(onehrIdp27Point).values(points.map((text, i) => ({
          tenantId: session.tenantId, itemId: row.id, kind, seq: i + 1, text,
        })));
      }
    }
    await appendEvent(tx, {
      tenantId: session.tenantId, aggregateType: 'onehr', aggregateId: employmentId,
      eventType: 'onehr.idp27-plan-saved', actor: actorOf(session),
      payload: { cycleId, employmentId, revision: written[0].revision },
    });
    return { revision: written[0].revision };
  });
}

/** Make the stored draft final. Save first: nothing from the caller's screen is written here. */
export async function submitIdp27Plan(session: SessionContext, cycleId: string, employmentId: string, revision: number) {
  return withPerformanceTenant(session, async (tx) => {
    const { current } = await writable(tx, session, cycleId, employmentId, revision);
    const [gap] = planMissing(current?.body ?? { c70: null, c20: null, items: [] });
    if (gap) throw new PlanRefused(`70-20-10: ${gap}`);
    const done = await tx.update(onehrIdp27Plan)
      .set({ revision: revision + 1, savedAt: new Date(), savedBy: sql<string>`app.current_user_id()` })
      .where(draftAt(cycleId, employmentId, revision)).returning({ revision: onehrIdp27Plan.revision });
    if (!done.length) throw new PlanRefused(ALREADY_FINAL);
    await appendEvent(tx, {
      tenantId: session.tenantId, aggregateType: 'onehr', aggregateId: employmentId,
      eventType: 'onehr.idp27-plan-submitted', actor: actorOf(session), subjectEmploymentId: employmentId,
      payload: { cycleId, employmentId, revision: done[0].revision },
    });
    return { revision: done[0].revision };
  });
}

/** For the check-in: the final plan, or nothing. A draft never leaves through here. */
export async function finalIdp27Plan(session: SessionContext, cycleId: string, employmentId: string) {
  return withPerformanceTenant(session, async (tx) => {
    const cycle = await loadCycle(tx, cycleId);
    const me = await who(tx, session, employmentId, cycle);
    if (me.actor === 'other' || me.off) return null;
    const current = await stored(tx, cycleId, employmentId);
    return current?.state === 'final' ? { year: planYear(cycle), plan: current.body } : null;
  });
}
