// The line manager's Grade H draft. Who may open a person is asked of the database (app.onehr_gradeh_appraises), so
// anyone else reads "Not found.". Scores are worked out from what is stored; the page sends answers only.
// Every save carries the version the page was opened on: an older one is refused and nothing is written.
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { type SessionContext, type Tx } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import {
  onehrGradehAckInPerson as AK, onehrGradehAckSelf as AS, onehrGradehHeld as H, onehrGradehKpiEntry as KE, onehrGradehKpiLine as KL, onehrGradehLpAnswer as LP, onehrGradehPerson as P,
  onehrGradehRating as RT, onehrGradehRecord as R, onehrGradehSetting as S,
} from '../../../db/onehr-gradeh-schema';
import { onehrCycle, reviewCycle } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { AREAS_OFF } from './access-admin-items';
import { type Access } from './access';
import { loadAccess } from './access-store';
import { gradehDeemedDeadline, gradehSetting, type GradehDeemedSettings } from './gradeh-model';
import {
  ADDED_UP, answersIn, draftBlockers, draftScores, draftStatus, lineIn, ratingsIn, remark, type Draft,
} from './gradeh-appraisal-model';
import { FORM_TEXT_MISSING } from './form-text-model';
import { gradehFormText, gradehScales } from './form-text-service';
import { partWindow } from './cycle-window-model';
import { gradehWindowShut } from './gradeh-window';
import { loadOpenings, openedPolicy, useManagerPass, withOpenings } from './late-pass-store';
import { policySchema, type Policy } from './model';
import { type LinkedPerson } from './people-link';

const NOT_FOUND = 'Not found.';
export const STALE = 'This page is out of date. Open it again.';
const LOCKED = 'You have submitted this appraisal. It can no longer be changed.';
const WAIT_STAFF = 'Their KPI achievement is not in yet.';

async function open(tx: Tx, ctx: SessionContext) {
  if (process.env.ONEHR_GRADEH !== '1') throw new Error(NOT_FOUND);
  const a = await loadAccess(tx, ctx, { ...AREAS_OFF, gradeH: true });
  const [cycle] = await tx.select({ cycleId: reviewCycle.id, name: reviewCycle.name, policy: onehrCycle.policy })
    .from(reviewCycle).innerJoin(onehrCycle, eq(onehrCycle.cycleId, reviewCycle.id))
    .where(and(inArray(reviewCycle.status, ['open', 'calibration']), sql`${onehrCycle.policy}->>'kind' = 'year_end'`))
    .orderBy(desc(reviewCycle.periodEnd)).limit(1);
  const me = a.link.me?.employmentId;
  if (!cycle || !me) throw new Error(NOT_FOUND);
  const policy = policySchema.parse(cycle.policy);
  if (!policy.modules.gradeh) throw new Error(NOT_FOUND);
  if (a.leaderRefusal('lm.gradeh', { name: cycle.name, unitOut: null })) throw new Error(NOT_FOUND);
  // An administrator's account appraises nobody, whatever its role may do and whoever reports to it.
  const [admin] = await tx.execute<{ yes: boolean }>(sql`select app.onehr_own_admin_login() as yes`);
  if (admin?.yes !== false) throw new Error(NOT_FOUND);
  const stored = new Map((await tx.select({ key: S.key, value: S.value }).from(S)).map((r) => [r.key, r.value]));
  const settings = {
    perfCuts: gradehSetting('gradeh_perf_cuts', stored, cycle.cycleId),
    potCuts: gradehSetting('gradeh_pot_cuts', stored, cycle.cycleId),
    points: gradehSetting('gradeh_points', stored, cycle.cycleId),
    scales: await gradehScales(tx),
    deemed: {
      gradeh_deemed_on: gradehSetting('gradeh_deemed_on', stored, cycle.cycleId),
      gradeh_deemed_mode: gradehSetting('gradeh_deemed_mode', stored, cycle.cycleId),
      gradeh_deemed_at: gradehSetting('gradeh_deemed_at', stored, cycle.cycleId),
      gradeh_deemed_days: gradehSetting('gradeh_deemed_days', stored, cycle.cycleId),
    },
  };
  return { a, me, cycle, policy, settings };
}

/** The rows this person appraises in the cycle: the database's one rule, never re-worked here. */
function mine(tx: Tx, cycleId: string, me: string, employmentId?: string) {
  return tx.select({ employmentId: P.employmentId, route: P.route }).from(P).where(and(
    eq(P.cycleId, cycleId), employmentId ? eq(P.employmentId, employmentId) : undefined,
    sql`app.onehr_gradeh_appraises(${P.employmentId}, ${P.appraiserEmploymentId})`,
    sql`${P.employmentId} <> ${me}::uuid`,
    sql`NOT EXISTS (SELECT 1 FROM ${H} WHERE ${H.cycleId} = ${P.cycleId} AND ${H.employmentId} = ${P.employmentId})`));
}

type Appraisee = Pick<LinkedPerson, 'employmentId' | 'name' | 'department'>;
/** The rows above with what the page shows of each person. Someone outside their own team is named by the database, and
 *  only while they are the set appraiser; a row nobody names is not theirs to open or write. */
async function appraisees(tx: Tx, link: Access['link'], cycleId: string, me: string, employmentId?: string) {
  const rows = await mine(tx, cycleId, me, employmentId);
  const known = new Map<string, Appraisee>(rows.flatMap(({ employmentId: id }) => {
    const p = link.person(id);
    return p ? [[id, { employmentId: id, name: p.name, department: p.department }] as const] : [];
  }));
  if (known.size < rows.length) {
    for (const r of await tx.execute<{ id: string; name: string; department: string | null }>(sql`
      select employment_id as id, full_name as name, department_name as department from app.onehr_gradeh_appraisee_names(${cycleId}::uuid)`)) {
      if (!known.has(r.id)) known.set(r.id, { employmentId: r.id, name: r.name, department: r.department });
    }
  }
  return rows.flatMap((r) => { const person = known.get(r.employmentId); return person ? [{ ...r, person }] : []; });
}

async function ackOf(tx: Tx, cycleId: string, employmentId: string) {
  const [row] = await tx.select({ talkedOn: AK.talkedOn, recordedAt: AK.recordedAt }).from(AK)
    .where(and(eq(AK.cycleId, cycleId), eq(AK.employmentId, employmentId)));
  return row ?? null;
}
// Their own acknowledgement, on their page.
async function selfAckOf(tx: Tx, cycleId: string, employmentId: string) {
  const [row] = await tx.select({ at: AS.acknowledgedAt }).from(AS).where(and(eq(AS.cycleId, cycleId), eq(AS.employmentId, employmentId)));
  return row ? new Date(row.at).toISOString() : null;
}

// Past the deadline the appraisal counts as acknowledged. Stamps are UTC.
function isDeemed(d: Draft, s: GradehDeemedSettings): boolean {
  const deadline = gradehDeemedDeadline(d.record.lmSubmittedAt?.replace('T', ' '), s);
  return deadline !== null && new Date().toISOString().slice(0, 19).replace('T', ' ') >= deadline;
}

async function drafts(tx: Tx, cycleId: string, rows: ReadonlyArray<{ employmentId: string; route: 'A' | 'B' }>): Promise<Map<string, Draft>> {
  const ids = rows.map((r) => r.employmentId);
  if (!ids.length) return new Map();
  const of = <T extends typeof KL | typeof KE | typeof R | typeof RT | typeof LP>(t: T) => and(eq(t.cycleId, cycleId), inArray(t.employmentId, ids));
  const lines = await tx.select().from(KL).where(of(KL)).orderBy(asc(KL.sortOrder), asc(KL.kpiName));
  const entries = await tx.select().from(KE).where(of(KE));
  const records = await tx.select().from(R).where(of(R));
  const ratings = await tx.select().from(RT).where(of(RT));
  const answers = await tx.select().from(LP).where(of(LP));
  const iso = (v: Date | string | null | undefined) => (v ? new Date(v).toISOString() : null);
  return new Map(rows.map((row) => {
    const id = row.employmentId, rec = records.find((x) => x.employmentId === id);
    const draft: Draft = {
      route: row.route,
      lines: lines.filter((l) => l.employmentId === id).map((l) => {
        const e = entries.find((x) => x.employmentId === id && x.lineId === l.id);
        const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
        return {
          id: l.id, kpiName: l.kpiName, weight: l.weight, groupScale: l.groupScale, shared: l.buKpiId !== null,
          buPct: l.buPct, buRating: l.buRating, targetText: l.targetText, multiple: l.multiple,
          staffPct: num(e?.staffPct), lmPct: num(e?.lmPct), lmRating: num(e?.lmRating), lmReason: e?.lmReason ?? null, checkedAt: iso(e?.lmAt),
        };
      }),
      ratings: Object.fromEntries(ratings.filter((x) => x.employmentId === id).map((x) => [x.attrKey, Number(x.rating)])),
      answers: Object.fromEntries(answers.filter((x) => x.employmentId === id).map((x) => [`${x.lp}.${x.stmt}`, x.answer as 'yes' | 'not_yet'])),
      record: {
        staffSubmittedAt: iso(rec?.staffSubmittedAt), achievements: rec?.bAchievements ?? null, strengths: rec?.bStrengths ?? null,
        development: rec?.bDevelopment ?? null, promo: rec?.promoNominate ?? null, promoReason: rec?.promoReason ?? null,
        conversationHeld: rec?.conversationHeld ?? false, lmSubmittedAt: iso(rec?.lmSubmittedAt), version: rec?.version ?? 0,
      },
    };
    return [id, draft];
  }));
}

// A KPI appraisal waits for the staff member's own submission. No KPI window reader is wired, so a closed window
// does not open it yet.
const ready = (d: Draft) => d.route !== 'A' || d.record.staffSubmittedAt !== null;

// The manager's own dates for one person. A late pass may be for the whole team or for one of them, so the person is always named.
const datesFor = (tx: Tx, ctx: SessionContext, cycleId: string, policy: Policy, me: string, employmentId: string) =>
  openedPolicy(tx, ctx, cycleId, policy, ['gradeh_lm'], [me], employmentId);
const windowView = (dates: Policy) => {
  const { opensOn, closesOn } = partWindow(dates, 'gradeh_lm', new Date());
  return { shut: gradehWindowShut(dates, 'gradeh_lm'), opensOn, closesOn };
};

/** Whether they appraise anyone in Grade H now: for a way in elsewhere, never an error. */
export async function gradehTeamOpen(ctx: SessionContext): Promise<boolean> {
  if (process.env.ONEHR_GRADEH !== '1') return false;
  try {
    return (await gradehTeam(ctx)).people.length > 0;
  } catch (error) {
    if (error instanceof Error && error.message === NOT_FOUND) return false;
    throw error;
  }
}

export async function gradehTeam(ctx: SessionContext) {
  return withPerformanceTenant(ctx, async (tx) => {
    const { a, me, cycle, policy, settings } = await open(tx, ctx);
    const rows = await appraisees(tx, a.link, cycle.cycleId, me);
    const passes = await loadOpenings(tx, ctx, cycle.cycleId, [me]);
    const all = await drafts(tx, cycle.cycleId, rows);
    return {
      cycleId: cycle.cycleId, cycleName: cycle.name,
      people: rows.flatMap((r) => {
        const d = all.get(r.employmentId);
        if (!d) return [];
        return [{ ...r.person, route: r.route, status: draftStatus(d, ready(d)), scores: draftScores(d, settings),
          ...windowView(withOpenings(policy, passes, ['gradeh_lm'], [me], r.employmentId)) }];
      }).sort((x, y) => x.name.localeCompare(y.name)),
    };
  });
}

// The person's own note, once they have sent it. A draft stays theirs.
async function noteOf(tx: Tx, cycleId: string, employmentId: string, d: Draft) {
  if (!d.record.staffSubmittedAt) return null;
  const [row] = await tx.select({ note: R.staffNote }).from(R).where(and(eq(R.cycleId, cycleId), eq(R.employmentId, employmentId)));
  return row?.note ?? null;
}

export async function gradehDraft(ctx: SessionContext, employmentId: string, locale?: string) {
  const id = z.string().uuid().parse(employmentId);
  return withPerformanceTenant(ctx, async (tx) => {
    const { a, me, cycle, policy, settings } = await open(tx, ctx);
    const rows = await appraisees(tx, a.link, cycle.cycleId, me, id);
    const d = (await drafts(tx, cycle.cycleId, rows)).get(id), person = rows[0]?.person;
    if (!d || !person) throw new Error(NOT_FOUND);
    return {
      cycleId: cycle.cycleId, person, draft: d, ready: ready(d), status: draftStatus(d, ready(d)),
      scores: draftScores(d, settings), blockers: draftBlockers(d, settings),
      ack: await ackOf(tx, cycle.cycleId, id), selfAck: await selfAckOf(tx, cycle.cycleId, id), staffNote: await noteOf(tx, cycle.cycleId, id, d), deemed: isDeemed(d, settings.deemed),
      text: await gradehFormText(tx, locale), ...windowView(await datesFor(tx, ctx, cycle.cycleId, policy, me, id)),
    };
  });
}

// One save is one step of the form. A key left out keeps what is stored.
export const gradehSaveSchema = z.object({
  employmentId: z.string().uuid(), cycleId: z.string().uuid(), version: z.number().int().nonnegative(),
  step: z.discriminatedUnion('name', [
    z.object({ name: z.literal('attributes'), ratings: z.record(z.string(), z.union([z.string(), z.number()])) }),
    z.object({ name: z.literal('kpis'), lines: z.record(z.string(), z.object({ pct: z.string().max(40).optional(), rating: z.string().max(10).optional(), reason: z.string().max(5000).optional() })) }),
    z.object({ name: z.literal('statements'), answers: z.record(z.string(), z.string()) }),
    z.object({
      name: z.literal('comments'), achievements: z.string().max(5000).optional(), strengths: z.string().max(5000).optional(),
      development: z.string().max(5000).optional(), promo: z.enum(['no', 'yes']).optional(), promoReason: z.string().max(5000).optional(),
      conversationHeld: z.boolean().optional(),
    }),
  ]),
});

export async function saveGradehDraft(ctx: SessionContext, input: z.input<typeof gradehSaveSchema>) {
  const p = gradehSaveSchema.parse(input);
  const userId = ctx.userId;
  if (!userId) throw new Error('Sign in to save.');
  return withPerformanceTenant(ctx, async (tx) => {
    const { a, me, cycle, policy } = await open(tx, ctx);
    if (cycle.cycleId !== p.cycleId) throw new Error(STALE);
    const d = (await drafts(tx, cycle.cycleId, await appraisees(tx, a.link, cycle.cycleId, me, p.employmentId))).get(p.employmentId);
    if (!d) throw new Error(NOT_FOUND);
    if (d.record.lmSubmittedAt) throw new Error(LOCKED);
    const shut = gradehWindowShut(await datesFor(tx, ctx, cycle.cycleId, policy, me, p.employmentId), 'gradeh_lm');
    if (shut) throw new Error(shut);
    if (!ready(d)) throw new Error(WAIT_STAFF);
    if (d.record.version !== p.version) throw new Error(STALE);
    const key = { tenantId: ctx.tenantId, cycleId: cycle.cycleId, employmentId: p.employmentId };
    const step = p.step, version = p.version + 1, now = new Date();
    const words: Partial<typeof R.$inferInsert> = {};
    if (step.name === 'comments') {
      if (step.achievements !== undefined) words.bAchievements = remark(step.achievements, 'achievements') || null;
      if (step.strengths !== undefined) words.bStrengths = remark(step.strengths, 'strengths') || null;
      if (step.development !== undefined) words.bDevelopment = remark(step.development, 'development plan') || null;
      if (step.promoReason !== undefined) words.promoReason = remark(step.promoReason, 'reason') || null;
      if (step.promo !== undefined) words.promoNominate = step.promo;
      if (step.promo === 'no') words.promoReason = null;
      if (step.conversationHeld !== undefined) words.conversationHeld = step.conversationHeld;
    }
    // The record row carries the version, so two saves from the same page cannot both land.
    const stamp = { ...words, version, updatedAt: now as never, updatedBy: userId };
    const touched = p.version === 0
      ? await tx.insert(R).values({ ...key, ...stamp }).onConflictDoNothing().returning({ v: R.version })
      : await tx.update(R).set(stamp).where(and(eq(R.cycleId, cycle.cycleId), eq(R.employmentId, p.employmentId), eq(R.version, p.version))).returning({ v: R.version });
    if (!touched.length) throw new Error(STALE);
    if (step.name === 'attributes') {
      if (d.route !== 'B') throw new Error(ADDED_UP);
      for (const [attrKey, rating] of ratingsIn(step.ratings)) {
        await tx.insert(RT).values({ ...key, attrKey, rating })
          .onConflictDoUpdate({ target: [RT.tenantId, RT.cycleId, RT.employmentId, RT.attrKey], set: { rating } });
      }
    } else if (step.name === 'statements') {
      for (const { lp, stmt, answer } of answersIn(step.answers)) {
        await tx.insert(LP).values({ ...key, lp, stmt, answer })
          .onConflictDoUpdate({ target: [LP.tenantId, LP.cycleId, LP.employmentId, LP.lp, LP.stmt], set: { answer } });
      }
    } else if (step.name === 'kpis') {
      if (d.route !== 'A') throw new Error(ADDED_UP);
      const saved = Object.entries(step.lines).map(([lineId, sent]) => {
        const line = d.lines.find((l) => l.id === lineId);
        if (!line) throw new Error('That KPI line is not this person\'s.');
        return lineIn(line, sent);
      });
      for (const s of saved) {
        const set = { lmPct: s.lmPct as never, lmReason: s.lmReason, lmRating: s.lmRating as never, lmAt: now as never };
        await tx.insert(KE).values({ ...key, lineId: s.lineId, ...set })
          .onConflictDoUpdate({ target: [KE.tenantId, KE.lineId], set });
      }
    }
    await appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: p.employmentId, eventType: 'onehr.gradeh_draft_saved',
      actor: actorOf(ctx), payload: { cycleId: cycle.cycleId, step: step.name, version },
    });
    return { version };
  });
}

export const gradehSubmitSchema = z.object({
  employmentId: z.string().uuid(), cycleId: z.string().uuid(), version: z.number().int().nonnegative(),
  conversationHeld: z.boolean().optional(), promo: z.enum(['no', 'yes']).optional(), promoReason: z.string().max(5000).optional(),
});

// Submitting stores the worked-out result with the submission. Sent again, it changes nothing.
export async function submitGradehAppraisal(ctx: SessionContext, input: z.input<typeof gradehSubmitSchema>) {
  const p = gradehSubmitSchema.parse(input);
  const userId = ctx.userId;
  if (!userId) throw new Error('Sign in to submit.');
  return withPerformanceTenant(ctx, async (tx) => {
    // Never worked out on bands or points that are being changed this moment.
    await tx.execute(sql`select pg_advisory_xact_lock_shared(hashtext(${'onehr_gradeh_setting:' + ctx.tenantId}))`);
    const { a, me, cycle, policy, settings } = await open(tx, ctx);
    if (cycle.cycleId !== p.cycleId) throw new Error(STALE);
    const d = (await drafts(tx, cycle.cycleId, await appraisees(tx, a.link, cycle.cycleId, me, p.employmentId))).get(p.employmentId);
    if (!d) throw new Error(NOT_FOUND);
    if (d.record.lmSubmittedAt) return { submitted: true };
    const shut = gradehWindowShut(await datesFor(tx, ctx, cycle.cycleId, policy, me, p.employmentId), 'gradeh_lm');
    if (shut) throw new Error(shut);
    if (!ready(d)) throw new Error(WAIT_STAFF);
    if (!(await gradehFormText(tx))) throw new Error(FORM_TEXT_MISSING);
    if (d.record.version !== p.version) throw new Error(STALE);
    const words: Partial<typeof R.$inferInsert> = {};
    if (p.conversationHeld !== undefined) d.record.conversationHeld = words.conversationHeld = p.conversationHeld;
    if (p.promo !== undefined) d.record.promo = words.promoNominate = p.promo;
    if (p.promoReason !== undefined) d.record.promoReason = words.promoReason = remark(p.promoReason, 'reason') || null;
    if (p.promo === 'no') d.record.promoReason = words.promoReason = null;
    const blockers = draftBlockers(d, settings);
    const c = draftScores(d, settings);
    if (!blockers.length && (c.problems.length || (c.perfBand === null && !c.sharedWait.length) || c.potBand === null)) {
      blockers.push('the result cannot be worked out');
    }
    if (blockers.length) throw new Error(`Not ready to submit: ${blockers.join('; ')}.`);
    const now = new Date();
    const done = await tx.update(R).set({
      ...words, perfValue: c.perfValue, perfRating: c.perfRating, perfBand: c.perfBand, potScore: c.potScore, potBand: c.potBand,
      lmSubmittedAt: now as never, lmSubmittedBy: userId, version: p.version + 1, updatedAt: now as never, updatedBy: userId,
    }).where(and(eq(R.cycleId, cycle.cycleId), eq(R.employmentId, p.employmentId), eq(R.version, p.version), isNull(R.lmSubmittedAt)))
      .returning({ v: R.version });
    if (!done.length) throw new Error(STALE);
    await appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: p.employmentId, eventType: 'onehr.gradeh_submitted',
      actor: actorOf(ctx), payload: { cycleId: cycle.cycleId, version: p.version + 1 },
    });
    await useManagerPass(tx, cycle.cycleId, me);
    return { submitted: true };
  });
}

const ACK_DATE = 'Enter the date of your talk, not in the future.';
const ACK_DONE = 'This has already been acknowledged.';

export const gradehAckSchema = z.object({
  employmentId: z.string().uuid(), cycleId: z.string().uuid(), talkedOn: z.string().date(ACK_DATE),
});

// For someone who cannot sign in: their line manager records the talk. Only the person who appraises them may.
export async function ackGradehInPerson(ctx: SessionContext, input: z.input<typeof gradehAckSchema>) {
  const p = gradehAckSchema.parse(input);
  const userId = ctx.userId;
  if (!userId) throw new Error('Sign in to record it.');
  return withPerformanceTenant(ctx, async (tx) => {
    const { a, me, cycle, settings } = await open(tx, ctx);
    if (cycle.cycleId !== p.cycleId) throw new Error(STALE);
    const d = (await drafts(tx, cycle.cycleId, await appraisees(tx, a.link, cycle.cycleId, me, p.employmentId))).get(p.employmentId);
    if (!d) throw new Error(NOT_FOUND);
    if (!d.record.lmSubmittedAt) throw new Error('Submit the appraisal first.');
    if (await ackOf(tx, cycle.cycleId, p.employmentId) || await selfAckOf(tx, cycle.cycleId, p.employmentId)) throw new Error(ACK_DONE);
    if (isDeemed(d, settings.deemed)) throw new Error('The deadline passed, so this is deemed acknowledged.');
    const myt = (back: number) => new Date(Date.now() + 8 * 3600_000 - back * 86400_000).toISOString().slice(0, 10);
    if (p.talkedOn > myt(0) || p.talkedOn < myt(366)) throw new Error(ACK_DATE);
    const done = await tx.insert(AK)
      .values({ tenantId: ctx.tenantId, cycleId: cycle.cycleId, employmentId: p.employmentId, talkedOn: p.talkedOn, recordedBy: userId })
      .onConflictDoNothing().returning({ on: AK.talkedOn });
    if (!done.length) throw new Error(ACK_DONE);
    await appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: p.employmentId, eventType: 'onehr.gradeh_acknowledged_in_person',
      actor: actorOf(ctx), payload: { cycleId: cycle.cycleId, talkedOn: p.talkedOn },
    });
    return { talkedOn: p.talkedOn };
  });
}
