// A confirmation date and the Grade H list. The sync only moves people already listed: a cut-off holds those not
// confirmed by it, and a date on or before it brings them back. Nothing typed is lost either way.
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { type SessionContext, type Tx } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import { onehrGradehHeld as H, onehrGradehPerson as P } from '../../../db/onehr-gradeh-schema';
import { employment, onehrCycle, reviewCycle } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { AREAS_OFF } from './access-admin-items';
import { loadAccess } from './access-store';
import { day, heldByCutoff, isGradeH, PERSON_NOT_FOUND } from './gradeh-people-model';
import { gradehSwitchedOn, offlineIds, open, yearEnd } from './gradeh-people-service';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { policySchema } from './model';

const NOT_ALLOWED = 'Only a super admin can mark someone confirmed.';
const HAS_LEFT = 'This person has left, so they can’t be marked confirmed.';
const CHANGED = 'This page is out of date. Open it again.';
const BAD_DATE = 'Enter a valid confirmation date (YYYY-MM-DD) to confirm this person.';

/**
 * The one place that says when a confirmation would send the "ready" email: from Mark confirmed, only while the
 * Grade H Acknowledge part is open; from the confirmations import, never. Nothing is sent from here.
 */
export function gradehReadyEmailOnConfirm(source: 'mark_confirmed' | 'import', acknowledgeOpen: boolean): boolean {
  return source === 'mark_confirmed' && acknowledgeOpen;
}

/**
 * Call after every write of a confirmation date, in the writer's own transaction. The writer must be a super admin. `only` is who the
 * writer changed: nobody else is held or brought in. Null is the whole list, for a change to the cut-off itself.
 */
export async function syncGradehCutoff(tx: Tx, ctx: SessionContext, userId: string, only: readonly string[] | null) {
  const [cycle] = await tx.select({ cycleId: reviewCycle.id, policy: onehrCycle.policy })
    .from(reviewCycle).innerJoin(onehrCycle, eq(onehrCycle.cycleId, reviewCycle.id))
    .where(and(inArray(reviewCycle.status, ['open', 'calibration']), sql`${onehrCycle.policy} ->> 'kind' = 'year_end'`))
    .orderBy(desc(reviewCycle.periodEnd)).limit(1);
  const out = { broughtIn: [] as string[], held: [] as string[] };
  const a = await loadAccess(tx, ctx, { ...AREAS_OFF, gradeH: true });
  if (!cycle) return out;
  const policy = policySchema.parse(cycle.policy);
  if (!policy.modules.gradeh) return out;
  const listed = await tx.select({
    employmentId: P.employmentId, cutOverride: P.cutOverride, confirmedOn: employment.confirmationDate,
  }).from(P).innerJoin(employment, eq(employment.id, P.employmentId)).where(and(eq(P.cycleId, cycle.cycleId), only ? inArray(P.employmentId, [...only]) : undefined));
  const before = new Set((await tx.select({ id: H.employmentId }).from(H).where(eq(H.cycleId, cycle.cycleId))).map((r) => r.id));
  // Someone whose result for the year was rated on paper stays off the list, whatever their date now says.
  const offline = await offlineIds(tx, cycle.cycleId);
  for (const r of listed) {
    const hold = !r.cutOverride && heldByCutoff(r.confirmedOn, policy.confirmCutoff ?? null);
    if (hold && !before.has(r.employmentId)) out.held.push(r.employmentId);
    if (!hold && before.has(r.employmentId) && !offline.has(r.employmentId) && isGradeH(a.link.person(r.employmentId)?.jobGrade)) out.broughtIn.push(r.employmentId);
  }
  if (out.held.length) {
    await tx.insert(H).values(out.held.map((employmentId) => ({ tenantId: ctx.tenantId, cycleId: cycle.cycleId, employmentId, heldBy: userId })))
      .onConflictDoNothing();
  }
  if (out.broughtIn.length) await tx.delete(H).where(and(eq(H.cycleId, cycle.cycleId), inArray(H.employmentId, out.broughtIn)));
  for (const [eventType, ids] of [['onehr.gradeh_held', out.held], ['onehr.gradeh_brought_in', out.broughtIn]] as const) {
    for (const id of ids) {
      await appendEvent(tx, {
        tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: id, eventType, actor: actorOf(ctx), payload: { cycleId: cycle.cycleId },
      });
    }
  }
  return out;
}

/**
 * THE reader of who the cut-off holds off the running year-end's list, by name: the count and its rows are this one answer. Super admin
 * only; null for anyone else or with no cut-off set. Someone rated on paper is in that list instead, and someone who has left in neither.
 */
export async function gradehHeld(ctx: SessionContext) {
  if (!gradehSwitchedOn()) return null;
  return withPerformanceTenant(ctx, async (tx) => {
    const a = await open(tx, ctx);
    if (!a.isSuper) return null;
    const cycle = await yearEnd(tx);
    const policy = cycle && policySchema.parse(cycle.policy);
    if (!cycle || !policy?.modules.gradeh || !policy.confirmCutoff) return null;
    const offline = await offlineIds(tx, cycle.cycleId);
    const held = await tx.select({ id: H.employmentId, confirmedOn: employment.confirmationDate }).from(H)
      .innerJoin(employment, eq(employment.id, H.employmentId))
      .where(and(eq(H.cycleId, cycle.cycleId), or(isNull(employment.terminatedOn), sql`${employment.terminatedOn} > ${todayInKualaLumpur()}::date`)));
    const rows = held.flatMap(({ id, confirmedOn }) => {
      const p = offline.has(id) ? null : a.link.person(id);
      return p ? [{ employmentId: id, eid: p.employeeNo, name: p.name, company: p.company, confirmedOn, confirmedWords: confirmedOn && day(confirmedOn),
        canConfirm: a.link.me?.employmentId !== id }] : [];
    }).sort((x, y) => x.name.localeCompare(y.name) || x.eid.localeCompare(y.eid));
    return { cutoff: day(policy.confirmCutoff), rows };
  });
}
export type GradehHeldList = NonNullable<Awaited<ReturnType<typeof gradehHeld>>>;

export const gradehConfirmSchema = z.object({
  employmentId: z.string().uuid(),
  confirmedOn: z.string().date(BAD_DATE),
  /** The date the page showed; empty for none. */
  seen: z.string().max(10),
});

/** Records one person's confirmation date and brings them into the list if the cut-off had held them. */
export async function markGradehConfirmed(ctx: SessionContext, input: z.input<typeof gradehConfirmSchema>) {
  if (process.env.ONEHR_GRADEH !== '1') throw new Error(PERSON_NOT_FOUND);
  const p = gradehConfirmSchema.parse(input);
  const userId = ctx.userId;
  if (!userId) throw new Error(NOT_ALLOWED);
  return withPerformanceTenant(ctx, async (tx) => {
    const a = await loadAccess(tx, ctx, { ...AREAS_OFF, gradeH: true });
    if (!a.isSuper || a.link.me?.employmentId === p.employmentId) throw new Error(NOT_ALLOWED);
    if (!a.link.person(p.employmentId)) throw new Error(PERSON_NOT_FOUND);
    const [was] = await tx.select({ confirmedOn: employment.confirmationDate, leftOn: employment.terminatedOn })
      .from(employment).where(eq(employment.id, p.employmentId)).for('update');
    if (!was) throw new Error(PERSON_NOT_FOUND);
    if (was.leftOn && was.leftOn <= todayInKualaLumpur()) throw new Error(HAS_LEFT);
    if ((was.confirmedOn ?? '') !== p.seen) throw new Error(CHANGED);
    const done = await tx.update(employment).set({ confirmationDate: p.confirmedOn }).where(eq(employment.id, p.employmentId))
      .returning({ id: employment.id });
    if (!done.length) throw new Error(PERSON_NOT_FOUND);
    await appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: p.employmentId, eventType: 'onehr.confirmation_date_set',
      actor: actorOf(ctx), payload: { confirmedOn: p.confirmedOn, previous: was.confirmedOn },
    });
    const moved = await syncGradehCutoff(tx, ctx, userId, [p.employmentId]);
    // No Grade H window reader yet, so the Acknowledge part cannot be known to be open.
    const broughtIn = moved.broughtIn.includes(p.employmentId), name = a.link.person(p.employmentId)!.name;
    const cycle = await yearEnd(tx), cutoff = cycle && policySchema.parse(cycle.policy).confirmCutoff;
    const still = !!cutoff && !broughtIn && (await tx.select({ id: H.employmentId }).from(H)
      .where(and(eq(H.cycleId, cycle.cycleId), eq(H.employmentId, p.employmentId)))).length > 0 && heldByCutoff(p.confirmedOn, cutoff);
    const message = [`${name} confirmed, effective ${day(p.confirmedOn)}.`,
      ...(cutoff && broughtIn ? [`${name} is confirmed on or before ${cycle.name}'s cut-off (${day(cutoff)}): they are back on the Grade H list.`] : []),
      ...(still ? [`${name} is confirmed after ${cycle.name}'s cut-off (${day(cutoff)}): they are held out of Grade H Appraisal.`] : [])].join(' ');
    return { broughtIn, message, readyEmail: gradehReadyEmailOnConfirm('mark_confirmed', false) };
  });
}
