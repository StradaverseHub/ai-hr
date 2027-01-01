// The head of department's Grade H review. The tables are closed to them: they read through app.onehr_gradeh_hod_review,
// which gives a line manager's band only once it is submitted, and write through app.onehr_gradeh_hod_move, _agree and _sign.
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import { onehrGradehSetting as S } from '../../../db/onehr-gradeh-schema';
import { onehrCycle, reviewCycle } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { AREAS_OFF } from './access-admin-items';
import { loadAccess } from './access-store';
import { remark } from './gradeh-appraisal-model';
import {
  earlyShut, HOD_STAGES, presentBand, STAGE_BANDS, STAGE_WORD, stageCurve, stageSpread, submitBlock, type HodStage, type HodStored,
} from './gradeh-hod-model';
import { GRADEH_DEFAULT_BAND, gradehSetting } from './gradeh-model';
import { gradehWindowShut } from './gradeh-window';
import { openedPolicy, useOpenings } from './late-pass-store';
import { policySchema } from './model';

const NOT_FOUND = 'Not found.';
const STALE = 'This page is out of date. Open it again.';

async function open(tx: Tx, ctx: SessionContext, cycleId?: string) {
  if (process.env.ONEHR_GRADEH !== '1' || !ctx.userId) throw new Error(NOT_FOUND);
  const a = await loadAccess(tx, ctx, { ...AREAS_OFF, gradeH: true });
  const [cycle] = await tx.select({ cycleId: reviewCycle.id, name: reviewCycle.name, policy: onehrCycle.policy })
    .from(reviewCycle).innerJoin(onehrCycle, eq(onehrCycle.cycleId, reviewCycle.id))
    .where(and(inArray(reviewCycle.status, ['open', 'calibration']), sql`${onehrCycle.policy}->>'kind' = 'year_end'`))
    .orderBy(desc(reviewCycle.periodEnd)).limit(1);
  if (!cycle || !a.link.me || a.isSuper || a.adminItems.size) throw new Error(NOT_FOUND);
  const policy = policySchema.parse(cycle.policy);
  if (!policy.modules.gradeh || a.leaderRefusal('hod.gradeh', { name: cycle.name, unitOut: null })) throw new Error(NOT_FOUND);
  if (cycleId && cycleId !== cycle.cycleId) throw new Error(STALE);
  // Before the read, so nothing changes between the check and the write.
  if (cycleId) await tx.execute(sql`SELECT app.onehr_gradeh_hod_lock(${cycleId}::uuid)`);
  // Whose people these are, seats and admin accounts included, is the database's one rule. Nobody means no page.
  const [row] = await tx.select({ review: sql<HodStored | null>`app.onehr_gradeh_hod_review(${cycle.cycleId}::uuid)` }).from(sql`(SELECT 1) one`);
  if (!row?.review) throw new Error(NOT_FOUND);
  const review = row.review, me = a.link.me.employmentId;
  const dates = await openedPolicy(tx, ctx, cycle.cycleId, policy, ['gradeh_hod_pot', 'gradeh_hod_perf'], [me]);
  const stored = new Map((await tx.select({ key: S.key, value: S.value }).from(S)).map((r) => [r.key, r.value]));
  const early = earlyShut(gradehSetting('hod_fallback_at', stored, cycle.cycleId), review.people, {
    gradeh_deemed_on: gradehSetting('gradeh_deemed_on', stored, cycle.cycleId),
    gradeh_deemed_mode: gradehSetting('gradeh_deemed_mode', stored, cycle.cycleId),
    gradeh_deemed_at: gradehSetting('gradeh_deemed_at', stored, cycle.cycleId),
    gradeh_deemed_days: gradehSetting('gradeh_deemed_days', stored, cycle.cycleId),
  }, new Date());
  /** Everything one stage shows and is checked by. The page and every writer read it from here. */
  const stage = (key: HodStage) => {
    const signedAt = review.signed[key] ?? null;
    const shut = (review.unitSigned && !signedAt ? 'The BU CEO has signed off this unit, so nothing changes now.' : null)
      ?? gradehWindowShut(dates, key === 'pot' ? 'gradeh_hod_pot' : 'gradeh_hod_perf') ?? early
      ?? (key === 'perf' && !review.signed.pot ? 'Submit Grade H potential first: performance opens after it.' : null)
      ?? (signedAt ? `You have submitted ${STAGE_WORD[key]}, so it can't change now.` : null);
    const spread = stageSpread(review.people, key, stageCurve(key, stored, cycle.cycleId, review.unitCurve), policy);
    const over = gradehWindowShut(dates, key === 'pot' ? 'gradeh_hod_pot' : 'gradeh_hod_perf');
    return { signedAt, shut, over, spread, block: submitBlock(review.people, key, spread) };
  };
  return { cycle, me, people: review.people, stage };
}

function writable(o: Awaited<ReturnType<typeof open>>, stage: HodStage) {
  const now = o.stage(stage);
  if (now.shut) throw new Error(now.shut);
  return now;
}
function personOf(o: Awaited<ReturnType<typeof open>>, employmentId: string) {
  const person = o.people.find((p) => p.employmentId === employmentId);
  if (!person) throw new Error("That person isn't in your department.");
  return person;
}

/** All the page draws. A stage that has not opened gives its reason and no bands. */
export async function gradehHodReview(ctx: SessionContext) {
  return withPerformanceTenant(ctx, async (tx) => {
    const o = await open(tx, ctx);
    return {
      cycleId: o.cycle.cycleId, cycleName: o.cycle.name,
      stages: HOD_STAGES.map((key) => {
        const now = o.stage(key);
        if (now.shut && !now.signedAt) return { key, shut: now.shut, over: now.over, signedAt: null, block: null, spread: null, people: [] };
        return {
          key, shut: null, over: now.over, signedAt: now.signedAt, block: now.signedAt ? null : now.block, spread: now.spread,
          people: o.people.map((p) => ({
            employmentId: p.employmentId, name: p.name, department: p.department, route: p.route,
            figure: key === 'pot' ? p.potScore : p.perfRating, ...p.bands[key],
            shown: presentBand(p, key) ?? GRADEH_DEFAULT_BAND[key],
          })),
        };
      }),
    };
  });
}
export type GradehHodStage = Awaited<ReturnType<typeof gradehHodReview>>['stages'][number];

const stage = z.enum(HOD_STAGES, { error: 'That is not a stage.' });
const target = { cycleId: z.uuid(), stage };
export const gradehHodMoveSchema = z.object({ ...target, employmentId: z.uuid(), band: z.string().max(10), remark: z.string().max(5000) }).strict();
export const gradehHodAgreeSchema = z.object({ ...target, employmentId: z.uuid(), on: z.boolean() }).strict();
export const gradehHodSignSchema = z.object(target).strict();

/** Every gate a move passes before it is written. Gives the band they have now. */
function moveCheck(o: Awaited<ReturnType<typeof open>>, input: { stage: HodStage; employmentId: string; band: string }) {
  writable(o, input.stage);
  const person = personOf(o, input.employmentId);
  if (!STAGE_BANDS[input.stage].includes(input.band)) throw new Error('Pick a band from the list.');
  const before = presentBand(person, input.stage);
  if (before === input.band) throw new Error('That is the band they already have, so there is nothing to change.');
  return before;
}

/** Whether this move would be taken, asked without writing: throws the words the save would. */
export async function checkGradehHodMove(ctx: SessionContext, input: { cycleId: string; stage: HodStage; employmentId: string; band: string }) {
  return withPerformanceTenant(ctx, async (tx) => {
    moveCheck(await open(tx, ctx, input.cycleId), input);
  });
}

/** Another band for one person, with the reason. Every move is kept. */
export async function moveGradehHod(ctx: SessionContext, input: z.infer<typeof gradehHodMoveSchema>) {
  return withPerformanceTenant(ctx, async (tx) => {
    const o = await open(tx, ctx, input.cycleId);
    const before = moveCheck(o, input);
    const why = remark(input.remark, 'remark', true);
    await tx.execute(sql`SELECT app.onehr_gradeh_hod_move(${input.cycleId}::uuid, ${input.employmentId}::uuid, ${input.stage}, ${input.band}, ${why})`);
    await appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: input.cycleId, eventType: 'onehr.gradeh_hod_move', actor: actorOf(ctx),
      payload: { employmentId: input.employmentId, stage: input.stage, from: before, to: input.band },
    });
  });
}

/** The tick that agrees the line manager's band, or the default shown when there is none. Unticking takes it back. */
export async function agreeGradehHod(ctx: SessionContext, input: z.infer<typeof gradehHodAgreeSchema>) {
  return withPerformanceTenant(ctx, async (tx) => {
    const o = await open(tx, ctx, input.cycleId);
    writable(o, input.stage);
    if (personOf(o, input.employmentId).bands[input.stage].moved) throw new Error('You have already moved this person.');
    await tx.execute(sql`SELECT app.onehr_gradeh_hod_agree(${input.cycleId}::uuid, ${input.employmentId}::uuid, ${input.stage}, ${input.on})`);
    await appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: input.cycleId, eventType: 'onehr.gradeh_hod_agree', actor: actorOf(ctx),
      payload: { employmentId: input.employmentId, stage: input.stage, on: input.on },
    });
  });
}

/** Submits one stage. People nobody touched are agreed at the line manager's band. Final from here. */
export async function signGradehHod(ctx: SessionContext, input: z.infer<typeof gradehHodSignSchema>) {
  return withPerformanceTenant(ctx, async (tx) => {
    const o = await open(tx, ctx, input.cycleId);
    const now = writable(o, input.stage);
    if (now.block) throw new Error(now.block);
    // The bands just checked: the database refuses if any has changed since.
    const bands = Object.fromEntries(o.people.map((p) => [p.employmentId, presentBand(p, input.stage)]));
    await tx.execute(sql`SELECT app.onehr_gradeh_hod_sign(${input.cycleId}::uuid, ${input.stage}, ${JSON.stringify(bands)}::jsonb)`);
    await useOpenings(tx, input.cycleId, o.me, [input.stage === 'pot' ? 'gradeh_hod_pot' : 'gradeh_hod_perf'], null);
    await appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: input.cycleId, eventType: 'onehr.gradeh_hod_signoff', actor: actorOf(ctx),
      payload: { stage: input.stage, people: o.people.length },
    });
  });
}
