/**
 * Results rated on paper (offline results), Grade H. The super admin's alone, on the running year-end only. The import and
 * the page's Change both go through `recordOfflineResult`: it checks everything again, the old result stays, marked replaced.
 */
import { and, desc, eq, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import { onehrGradehOfflineResult as O } from '../../../db/onehr-gradeh-schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { remark } from './gradeh-appraisal-model';
import { syncGradehCutoff } from './gradeh-confirm-service';
import { gradehTalentLabel } from './gradeh-model';
import { NOT_ON_CYCLE, NO_CYCLE, PERSON_NOT_FOUND } from './gradeh-people-model';
import { gradehSwitchedOn, offlineIds, open, yearEnd } from './gradeh-people-service';
import { dayWords } from './gradeh-reopen-model';
import { policySchema } from './model';
import {
  OFFLINE_CHANGED, OFFLINE_NOT_CURRENT, OFFLINE_SUPER_ONLY, OFFLINE_TAKE_BACK_SUPER_ONLY, offlineBandRefusal, offlineDayRefusal, offlinePersonRefusal, offlineRemark, offlineRemarkRefusal,
  offlineSame, offlineTakeBackRefusal, offlineWords, type OfflinePerson, type OfflineValues,
} from './offline-result-model';

/** The running cycle for the super admin. Throws the plain reason when there is none, or it is someone else asking. */
export async function offlineCycle(tx: Tx, ctx: SessionContext): Promise<{ cycleId: string; name: string }> {
  if (!(await open(tx, ctx)).isSuper) throw new Error(OFFLINE_SUPER_ONLY);
  const cycle = await yearEnd(tx);
  if (!cycle) throw new Error(NO_CYCLE);
  if (!policySchema.parse(cycle.policy).modules.gradeh) throw new Error(NOT_ON_CYCLE);
  return { cycleId: cycle.cycleId, name: cycle.name };
}

type Row = {
  employment_id: string; person_id: string; eid: string; name: string; grade: string | null; is_left: boolean; listed: boolean; held: boolean; released: boolean;
  id: string | null; perf: string | null; pot: string | null; rater_id: string | null; rater_name: string | null; rated_on: string | null; remark: string | null;
};
/** People by Employee ID or by record, each with their place on the list and their current offline result. One read. */
export async function offlinePeople(tx: Tx, tenantId: string, cycleId: string, by: { eids: string[] } | { ids: string[] }): Promise<OfflinePerson[]> {
  const keys = 'eids' in by ? by.eids : by.ids;
  if (!keys.length) return [];
  const rows = await tx.execute<Row>(sql`
    SELECT e.id::text AS employment_id, e.person_id::text AS person_id, e.employee_code AS eid, p.full_name AS name, g.name AS grade,
      COALESCE(e.terminated_on <= ${todayInKualaLumpur()}::date, false) AS is_left,
      (l.id IS NOT NULL AND h.employment_id IS NULL) AS listed, (l.id IS NOT NULL AND h.employment_id IS NOT NULL) AS held,
      EXISTS (SELECT 1 FROM public.onehr_gradeh_release r WHERE r.tenant_id = e.tenant_id AND r.cycle_id = ${cycleId}::uuid AND r.company_id = e.company_id) AS released,
      o.id::text AS id, o.perf_band AS perf, o.pot_band AS pot, o.rated_by_employment_id::text AS rater_id, rp.full_name AS rater_name,
      o.rated_on::text AS rated_on, o.remark
    FROM public.employment e
    JOIN public.person p ON p.tenant_id = e.tenant_id AND p.id = e.person_id
    LEFT JOIN public.job_grade g ON g.tenant_id = e.tenant_id AND g.id = e.grade_id
    LEFT JOIN public.onehr_gradeh_person l ON l.tenant_id = e.tenant_id AND l.cycle_id = ${cycleId}::uuid AND l.employment_id = e.id
    LEFT JOIN public.onehr_gradeh_held h ON h.tenant_id = e.tenant_id AND h.cycle_id = ${cycleId}::uuid AND h.employment_id = e.id
    LEFT JOIN public.onehr_gradeh_offline_result o ON o.tenant_id = e.tenant_id AND o.cycle_id = ${cycleId}::uuid AND o.employment_id = e.id AND o.status = 'current'
    LEFT JOIN public.employment re ON re.tenant_id = o.tenant_id AND re.id = o.rated_by_employment_id
    LEFT JOIN public.person rp ON rp.tenant_id = re.tenant_id AND rp.id = re.person_id
    WHERE e.tenant_id = ${tenantId}::uuid AND e.voided_at IS NULL AND ${'eids' in by ? sql`e.employee_code IN ${keys}` : sql`e.id::text IN ${keys}`}
    ORDER BY e.id`);
  return [...rows].map((r) => ({
    employmentId: r.employment_id, personId: r.person_id, eid: r.eid, name: r.name, grade: r.grade, left: r.is_left, listed: r.listed, held: r.held, released: r.released,
    current: r.id ? { id: r.id, perf: r.perf!, pot: r.pot!, raterId: r.rater_id, raterName: r.rater_name, on: r.rated_on, remark: r.remark } : null,
  }));
}

export interface OfflineRater { employmentId: string; eid: string; name: string }
/** Everyone who may be named as the rater: an active person. */
export async function offlineRaters(tx: Tx, tenantId: string, by: { eids: string[] } | 'all' | { ids: string[] }): Promise<OfflineRater[]> {
  const keys = by === 'all' ? null : 'eids' in by ? by.eids : by.ids;
  if (keys && !keys.length) return [];
  const only = by === 'all' ? sql`` : 'eids' in by ? sql`AND e.employee_code IN ${keys}` : sql`AND e.id::text IN ${keys}`;
  return [...await tx.execute<{ id: string; eid: string | null; name: string }>(sql`
    SELECT e.id::text AS id, e.employee_code AS eid, p.full_name AS name FROM public.employment e
    JOIN public.person p ON p.tenant_id = e.tenant_id AND p.id = e.person_id
    WHERE e.tenant_id = ${tenantId}::uuid AND e.voided_at IS NULL
      AND (e.terminated_on IS NULL OR e.terminated_on > ${todayInKualaLumpur()}::date) ${only}
    ORDER BY p.full_name, e.employee_code`)].map((r) => ({ employmentId: r.id, eid: r.eid ?? '', name: r.name }));
}

export interface OfflineRecord {
  cycleId: string; person: OfflinePerson; values: OfflineValues; how: 'import' | 'admin'; reason: string | null;
  /** The current result the super admin was shown; null when there was none. */
  seen: string | null;
}
/**
 * The one writer: sets a person's offline result, or replaces it. 'same' writes nothing. Throws the plain reason it can't.
 * `person` is read in this transaction; the database checks the rest again under its own locks.
 */
export async function recordOfflineResult(tx: Tx, ctx: SessionContext, r: OfflineRecord): Promise<'added' | 'replaced' | 'same'> {
  const { person: p, values: v } = r;
  const why = offlinePersonRefusal(p, ctx.personId ?? null) ?? offlineBandRefusal(v.perf, v.pot)
    ?? offlineDayRefusal(v.on, todayInKualaLumpur()) ?? offlineRemarkRefusal(v.remark ?? '');
  if (why) throw new Error(why);
  if (v.raterId && !(await offlineRaters(tx, ctx.tenantId, { ids: [v.raterId] })).length) throw new Error('Rated by isn’t an active person in OneHR.');
  if ((p.current?.id ?? null) !== r.seen) throw new Error(OFFLINE_CHANGED);
  const reason = r.how === 'admin' ? remark(r.reason ?? '', 'remark', true) : null;
  const [row] = await tx.execute<{ r: { id: string; replaced: string | null } | null }>(sql`SELECT app.onehr_gradeh_offline_set(${r.cycleId}::uuid, ${p.employmentId}::uuid,
    ${v.perf}, ${v.pot}, ${v.raterId}::uuid, ${v.on}::date, ${v.remark}, ${r.how}, ${reason}, ${r.seen}::uuid) AS r`);
  const done = row?.r;
  if (!done) return 'same';
  const bands = (x: { perf: string; pot: string } | null) => (x ? { perf: x.perf, pot: x.pot, talent: gradehTalentLabel(x.perf, x.pot) } : null);
  // The person is named in the payload, not as the subject: a row with a subject is open to them and their manager.
  await appendEvent(tx, {
    tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: r.cycleId, actor: actorOf(ctx),
    eventType: done.replaced ? 'onehr.offline_result_replaced' : 'onehr.offline_result_added',
    payload: { employmentId: p.employmentId, resultId: done.id, replacedId: done.replaced, how: r.how, before: bands(p.current), after: bands(v), remark: reason },
  });
  return done.replaced ? 'replaced' : 'added';
}

/** The super admin's list of current offline results. Null for anyone else, or when Grade H is not running. */
export async function offlineResults(ctx: SessionContext) {
  if (!gradehSwitchedOn()) return null;
  return withPerformanceTenant(ctx, async (tx) => {
    if (!(await open(tx, ctx)).isSuper) return null;
    const cycle = await yearEnd(tx);
    if (!cycle || !policySchema.parse(cycle.policy).modules.gradeh) return null;
    const people = await offlinePeople(tx, ctx.tenantId, cycle.cycleId, { ids: [...await offlineIds(tx, cycle.cycleId)] });
    return people.map((p) => ({ employmentId: p.employmentId, eid: p.eid, name: p.name, result: offlineWords(p.current!), ratedBy: p.current!.raterName, ratedOn: p.current!.on }))
      .sort((x, y) => x.name.localeCompare(y.name));
  });
}

/** One person's offline result with the earlier ones and the Change form. With none current, the record alone while they are off the list. Null when there is nothing to show this viewer. */
export async function offlineResultForm(ctx: SessionContext, employmentId: string) {
  if (!gradehSwitchedOn() || !z.uuid().safeParse(employmentId).success) return null;
  return withPerformanceTenant(ctx, async (tx) => {
    if (!(await open(tx, ctx)).isSuper) return null;
    const cycle = await yearEnd(tx);
    if (!cycle || !policySchema.parse(cycle.policy).modules.gradeh) return null;
    const [p] = await offlinePeople(tx, ctx.tenantId, cycle.cycleId, { ids: [employmentId] });
    if (!p || (!p.current && p.listed)) return null;
    const old = await tx.select().from(O)
      .where(and(eq(O.cycleId, cycle.cycleId), eq(O.employmentId, employmentId), ne(O.status, 'current'))).orderBy(desc(O.endedAt));
    if (!p.current && !old.length) return null;
    const raters = await offlineRaters(tx, ctx.tenantId, 'all');
    return {
      cycleId: cycle.cycleId, cycleName: cycle.name, employmentId, name: p.name, eid: p.eid, current: p.current, result: p.current && offlineWords(p.current),
      locked: p.current && offlinePersonRefusal(p, ctx.personId ?? null), canTakeBack: !!p.current && offlineTakeBackRefusal(p, ctx.personId ?? null) === null,
      raters: raters.filter((r) => r.employmentId !== employmentId).map((r) => ({ id: r.employmentId, label: r.eid ? `${r.name} (${r.eid})` : r.name })),
      past: old.map((o) => ({ id: o.id, takenBack: o.status === 'taken_back', result: offlineWords({ perf: o.perfBand, pot: o.potBand }), on: dayWords(o.endedAt!.toISOString()), why: o.endedWhy ?? '' })),
    };
  });
}
export type OfflineResultForm = NonNullable<Awaited<ReturnType<typeof offlineResultForm>>>;

const uuid = z.uuid();
export const offlineChangeSchema = z.object({
  cycleId: uuid, employmentId: uuid, seen: uuid, perf: z.string().max(10), pot: z.string().max(10),
  rater: z.union([uuid, z.literal('')]), on: z.union([z.iso.date(), z.literal('')]), remark: z.string().max(5000), reason: z.string().max(5000),
}).strict();

/** The super admin's change to a stored offline result, with a remark. */
export async function changeOfflineResult(ctx: SessionContext, input: z.input<typeof offlineChangeSchema>): Promise<{ message: string }> {
  const f = offlineChangeSchema.parse(input);
  return withPerformanceTenant(ctx, async (tx) => {
    const cycle = await offlineCycle(tx, ctx);
    if (cycle.cycleId !== f.cycleId) throw new Error('This page is out of date. Open it again.');
    const [p] = await offlinePeople(tx, ctx.tenantId, cycle.cycleId, { ids: [f.employmentId] });
    if (!p?.current) throw new Error(PERSON_NOT_FOUND);
    if (f.rater && !(await offlineRaters(tx, ctx.tenantId, { ids: [f.rater] })).length) {
      throw new Error(f.rater === p.current.raterId
        ? `Rated by: ${p.current.raterName} is no longer active in OneHR. Clear Rated by, or pick someone else. Nothing was changed.`
        : 'Rated by: pick a person from the list. Nothing was changed.');
    }
    const values: OfflineValues = { perf: f.perf, pot: f.pot, raterId: f.rater || null, on: f.on || null, remark: offlineRemark(f.remark) };
    if (p.current.id === f.seen && offlineSame(p.current, values)) throw new Error(`Nothing changed on ${p.name}'s offline result.`);
    const done = await recordOfflineResult(tx, ctx, { cycleId: cycle.cycleId, person: p, values, how: 'admin', reason: f.reason, seen: f.seen });
    if (done === 'same') throw new Error(`Nothing changed on ${p.name}'s offline result.`);
    return { message: `${p.name}'s offline result is now ${offlineWords(values)}. The old one stays in the record, marked replaced, with your remark.` };
  });
}

export const offlineTakeBackSchema = z.object({ cycleId: uuid, employmentId: uuid, seen: uuid, reason: z.string().max(5000) }).strict();

/** The super admin takes an offline result back, with a remark. It stays in the record; the confirmation rule then runs again for the list. */
export async function takeBackOfflineResult(ctx: SessionContext, input: z.input<typeof offlineTakeBackSchema>): Promise<{ message: string }> {
  const f = offlineTakeBackSchema.parse(input), userId = ctx.userId;
  if (!userId) throw new Error(OFFLINE_TAKE_BACK_SUPER_ONLY);
  return withPerformanceTenant(ctx, async (tx) => {
    if (!(await open(tx, ctx)).isSuper) throw new Error(OFFLINE_TAKE_BACK_SUPER_ONLY);
    const reason = remark(f.reason, 'remark', true);
    const cycle = await offlineCycle(tx, ctx);
    if (cycle.cycleId !== f.cycleId) throw new Error('This page is out of date. Open it again.');
    const [p] = await offlinePeople(tx, ctx.tenantId, cycle.cycleId, { ids: [f.employmentId] });
    if (!p) throw new Error(PERSON_NOT_FOUND);
    if (p.current?.id !== f.seen) throw new Error(OFFLINE_NOT_CURRENT);
    const why = offlineTakeBackRefusal(p, ctx.personId ?? null);
    if (why) throw new Error(why);
    await tx.execute(sql`SELECT app.onehr_gradeh_offline_take_back(${f.cycleId}::uuid, ${f.employmentId}::uuid, ${f.seen}::uuid, ${reason})`);
    // Named in the payload, not as the subject, as when a result is recorded.
    await appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: f.cycleId, actor: actorOf(ctx), eventType: 'onehr.offline_result_taken_back',
      payload: {
        employmentId: f.employmentId, resultId: f.seen, remark: reason,
        before: { perf: p.current.perf, pot: p.current.pot, talent: gradehTalentLabel(p.current.perf, p.current.pot) },
      },
    });
    await syncGradehCutoff(tx, ctx, userId, [f.employmentId]);
    return { message: `${p.name}'s offline result is taken back; it stays in the record.` };
  });
}
