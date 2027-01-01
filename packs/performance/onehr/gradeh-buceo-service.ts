// The BU CEO's Grade H review, one unit at a time. The tables are closed to them: they read through app.onehr_gradeh_bu_review,
// which gives a head of department's moves as they stand, and write through app.onehr_gradeh_bu_move and _sign.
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
import { buEarlyShut, buFinal, buListedBlock, buMoveBlock, buOfflineBlock, buPair, buRatio, buShown, buSignBlock, talentOf, type BuOffline, type BuPerson, type BuStored } from './gradeh-buceo-model';
import { HOD_STAGES, stageCurve, stageSpread } from './gradeh-hod-model';
import { gradehSetting } from './gradeh-model';
import { gradehWindowShut } from './gradeh-window';
import { openedPolicy, useUnitPass } from './late-pass-store';
import { policySchema } from './model';

const NOT_FOUND = 'Not found.';
const STALE = 'This page is out of date. Open it again.';
const SIGNED = 'This unit is signed off, so nothing changes now.';

async function open(tx: Tx, ctx: SessionContext, wanted: { companyId?: string; cycleId?: string }) {
  if (process.env.ONEHR_GRADEH !== '1' || !ctx.userId) throw new Error(NOT_FOUND);
  const a = await loadAccess(tx, ctx, { ...AREAS_OFF, gradeH: true });
  const [cycle] = await tx.select({ cycleId: reviewCycle.id, name: reviewCycle.name, policy: onehrCycle.policy })
    .from(reviewCycle).innerJoin(onehrCycle, eq(onehrCycle.cycleId, reviewCycle.id))
    .where(and(inArray(reviewCycle.status, ['open', 'calibration']), sql`${onehrCycle.policy}->>'kind' = 'year_end'`))
    .orderBy(desc(reviewCycle.periodEnd)).limit(1);
  if (!cycle || !a.link.me || a.isSuper || a.adminItems.size) throw new Error(NOT_FOUND);
  const policy = policySchema.parse(cycle.policy);
  if (!policy.modules.gradeh || a.leaderRefusal('bu.gradeh', { name: cycle.name, unitOut: null })) throw new Error(NOT_FOUND);
  if (wanted.cycleId && wanted.cycleId !== cycle.cycleId) throw new Error(STALE);
  // Before the read, so nothing changes between the check and the write.
  if (wanted.cycleId) await tx.execute(sql`SELECT app.onehr_gradeh_bu_lock(${wanted.cycleId}::uuid, ${wanted.companyId ?? null}::uuid)`);
  // Whose units and people these are, seats and admin accounts included, is the database's one rule. Nobody means no page.
  const [row] = await tx.select({
    review: sql<BuStored | null>`app.onehr_gradeh_bu_review(${cycle.cycleId}::uuid, ${wanted.companyId ?? null}::uuid)`,
  }).from(sql`(SELECT 1) one`);
  if (!row?.review) throw new Error(NOT_FOUND);
  const unit = row.review, me = a.link.me.employmentId;
  const dates = await openedPolicy(tx, ctx, cycle.cycleId, policy, ['gradeh_buceo'], [me], undefined, new Date(), unit.companyId);
  const stored = new Map((await tx.select({ key: S.key, value: S.value }).from(S)).map((r) => [r.key, r.value]));
  const offline: BuOffline[] = (await tx.execute<Omit<BuOffline, 'employmentId'> & { employment_id: string }>(
    sql`SELECT * FROM app.onehr_gradeh_bu_offline(${cycle.cycleId}::uuid, ${unit.companyId}::uuid)`))
    .map(({ employment_id, ...r }) => ({ employmentId: employment_id, ...r }));
  const ratio = buRatio(unit, offline, stored, cycle.cycleId);
  return {
    cycle, me, unit, offline, ratio,
    over: gradehWindowShut(dates, 'gradeh_buceo'),
    shut: gradehWindowShut(dates, 'gradeh_buceo') ?? buEarlyShut(gradehSetting('bu_fallback_at', stored, cycle.cycleId), unit, new Date()),
    spread: (axis: (typeof HOD_STAGES)[number]) => stageSpread(
      [...unit.people.map(buShown), ...offline].map((b) => ({ bands: { pot: { lm: null, hod: b.pot }, perf: { lm: null, hod: b.perf } } })),
      axis, stageCurve(axis, stored, cycle.cycleId, unit.unitCurve), policy),
  };
}
type Opened = Awaited<ReturnType<typeof open>>;

function writable(o: Opened) {
  if (o.unit.signedAt) throw new Error(SIGNED);
  if (o.shut) throw new Error(o.shut);
}
const row = (hods: ReadonlyMap<string, string>) => (p: BuPerson) => ({
  sharedHods: hods.get(p.employmentId) ?? null,
  employmentId: p.employmentId, self: p.self, name: p.name, department: p.department, route: p.route, status: talentOf(buShown(p)),
  block: p.self ? null : buListedBlock(p),
  setBy: buFinal(p) ? 'final' as const : HOD_STAGES.some((axis) => p.bands[axis].byGroup) ? 'moved' as const : null,
  bands: HOD_STAGES.map((axis) => {
    const b = p.bands[axis];
    return {
      axis, lm: b.lm, hod: b.hod, hodOpen: b.hodOpen, figure: axis === 'pot' ? p.potScore : p.perfRating, shown: buShown(p)[axis],
      isDefault: b.final === null && b.bu === null && b.hod === null && b.lm === null, moved: b.moved && !buFinal(p), remark: b.remark,
    };
  }),
});

/** For the people two heads share: both names with their shares. */
async function hodShares(tx: Tx, cycleId: string, companyId: string): Promise<Map<string, string>> {
  const found = await tx.execute(sql`SELECT employment_id, hod_name, share FROM app.onehr_gradeh_bu_hod_shares(${cycleId}::uuid, ${companyId}::uuid)`);
  const out = new Map<string, string>();
  for (const r of found as unknown as Array<{ employment_id: string; hod_name: string; share: number }>) {
    const one = `${r.hod_name} ${r.share}%`;
    out.set(r.employment_id, out.has(r.employment_id) ? `${out.get(r.employment_id)} · ${one}` : one);
  }
  return out;
}

/** All the page draws for one unit, the first when none is named. A review that has not opened gives its reason and no bands. */
export async function gradehBuReview(ctx: SessionContext, companyId?: string) {
  return withPerformanceTenant(ctx, async (tx) => {
    const o = await open(tx, ctx, { companyId });
    const { unit } = o, base = { cycleId: o.cycle.cycleId, cycleName: o.cycle.name, companyId: unit.companyId, unitName: unit.name, units: unit.units };
    if (o.shut && !unit.signedAt) return { ...base, shut: o.shut, over: o.over, review: null };
    return {
      ...base, shut: null, over: o.over,
      review: {
        signedAt: unit.signedAt, block: unit.signedAt ? null : buSignBlock(o.ratio), openHods: unit.openHods, people: unit.people.map(row(await hodShares(tx, o.cycle.cycleId, unit.companyId))),
        // Nobody reads their own result here before it is released.
        offline: o.offline.map((p) => ({ employmentId: p.employmentId, name: p.name, department: p.department, bands: p.self ? null : { pot: p.pot, perf: p.perf }, status: p.self ? null : talentOf(p),
          remarks: p.self ? {} : Object.fromEntries(HOD_STAGES.filter((axis) => p.moved.includes(axis) && !p.final).map((axis) => [axis, p.remarks[axis] ?? null])),
          block: p.self ? null : buOfflineBlock(p, unit),
          setBy: p.self ? null : p.final ? 'final' as const : p.by_group.length ? 'moved' as const : null,
        })),
        spreads: HOD_STAGES.map((axis) => ({ axis, rows: o.spread(axis).rows })),
        ratio: o.ratio?.entry.statuses.map((s) => ({ status: s.cat, count: s.n, target: s.target, allow: s.allow, word: s.word, fits: s.fits })) ?? null,
      },
    };
  });
}
export type GradehBuReview = NonNullable<Awaited<ReturnType<typeof gradehBuReview>>['review']>;

const target = { cycleId: z.uuid(), companyId: z.uuid() };
export const gradehBuMoveSchema = z.object({
  ...target, employmentId: z.uuid(), perf: z.string().max(10), pot: z.string().max(10), remark: z.string().max(5000),
}).strict();
export const gradehBuSignSchema = z.object(target).strict();

/** Every gate a move passes before it is written. */
function moveCheck(o: Opened, input: { employmentId: string; perf: string; pot: string }) {
  const listed = o.unit.people.find((p) => p.employmentId === input.employmentId), offline = o.offline.find((p) => p.employmentId === input.employmentId);
  // Someone rated on paper moves by the same rules, from the bands that stand for them.
  const person = listed ?? offline, now = listed ? buShown(listed) : offline && { perf: offline.perf, pot: offline.pot };
  if (!person || !now) throw new Error("That person isn't in your unit.");
  writable(o);
  const next = { perf: input.perf, pot: input.pot }, held = person.self ? null : listed ? buListedBlock(listed) : offline ? buOfflineBlock(offline, o.unit) : null, block = held ?? buMoveBlock(person, now, next, o.ratio);
  if (block) throw new Error(block);
  return { now, next, offline };
}

/** Whether this move would be taken, asked without writing: throws the words the save would. */
export async function checkGradehBuMove(ctx: SessionContext, input: { cycleId: string; companyId: string; employmentId: string; perf: string; pot: string }) {
  return withPerformanceTenant(ctx, async (tx) => {
    moveCheck(await open(tx, ctx, input), input);
  });
}

/** Other bands for one person, both parts at once, with a remark if there is one. Every move is kept. */
export async function moveGradehBu(ctx: SessionContext, input: z.infer<typeof gradehBuMoveSchema>) {
  return withPerformanceTenant(ctx, async (tx) => {
    const o = await open(tx, ctx, input);
    const { now, next, offline } = moveCheck(o, input);
    const why = remark(input.remark, 'remark', false) || null;
    await tx.execute(sql`SELECT ${sql.raw(offline ? 'app.onehr_gradeh_bu_offline_move' : 'app.onehr_gradeh_bu_move')}(${input.cycleId}::uuid, ${input.companyId}::uuid, ${input.employmentId}::uuid, ${input.perf}, ${input.pot}, ${why})`);
    await appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: input.cycleId, eventType: 'onehr.gradeh_bu_move', actor: actorOf(ctx),
      payload: { companyId: input.companyId, employmentId: input.employmentId, from: now, to: next, ...(offline && { offline: true }) },
    });
  });
}

/** Signs one unit off. Everyone keeps the band shown, the default where nobody gave one. Final from here. */
export async function signGradehBu(ctx: SessionContext, input: z.infer<typeof gradehBuSignSchema>) {
  return withPerformanceTenant(ctx, async (tx) => {
    const o = await open(tx, ctx, input);
    writable(o);
    const block = buSignBlock(o.ratio);
    if (block) throw new Error(block);
    // The bands just checked: the database refuses if any has changed since.
    const bands = Object.fromEntries(o.unit.people.map((p) => [p.employmentId, buPair(p)]));
    await tx.execute(sql`SELECT app.onehr_gradeh_bu_sign(${input.cycleId}::uuid, ${input.companyId}::uuid, ${JSON.stringify(bands)}::jsonb)`);
    await useUnitPass(tx, input.cycleId, o.me, 'gradeh_buceo', input.companyId);
    await appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: input.cycleId, eventType: 'onehr.gradeh_bu_signoff', actor: actorOf(ctx),
      payload: { companyId: input.companyId, people: o.unit.people.length },
    });
  });
}
