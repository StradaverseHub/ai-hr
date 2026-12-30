/**
 * Grade H people: list, add, open. Off unless ONEHR_GRADEH is "1". Who may see or add whom is the shared access rule's
 * answer; a person outside the admin's scope reads as not found. The table's row security is the second door.
 */
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import { onehrGradehPerson as T } from '../../../db/onehr-gradeh-schema';
import { employment, onehrCycle, reviewCycle } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { AREAS_OFF } from './access-admin-items';
import type { Access } from './access';
import { loadAccess } from './access-store';
import { PERSON_NOT_FOUND, addRefusal, filterRows, isGradeH, reasonRefusal, type GradehFilter, type GradehRow } from './gradeh-people-model';
import { storedTextRefusal } from './source-screen';

export const gradehSwitchedOn = (): boolean => process.env.ONEHR_GRADEH === '1';

const open = async (tx: Tx, ctx: SessionContext): Promise<Access> => {
  if (!gradehSwitchedOn()) throw new Error('Not found.');
  return loadAccess(tx, ctx, { ...AREAS_OFF, gradeH: true });
};

/** The year-end cycle that is running; null when there is none. */
async function yearEnd(tx: Tx) {
  const [row] = await tx.select({ cycleId: reviewCycle.id, name: reviewCycle.name, openedOn: onehrCycle.participationOpenedOn })
    .from(reviewCycle).innerJoin(onehrCycle, eq(onehrCycle.cycleId, reviewCycle.id))
    .where(and(eq(reviewCycle.status, 'active'), sql`${onehrCycle.policy} ->> 'kind' = 'year_end'`))
    .orderBy(desc(reviewCycle.periodEnd)).limit(1);
  return row ?? null;
}

function rowOf(a: Access, r: typeof T.$inferSelect): GradehRow | null {
  const p = a.link.person(r.employmentId);
  if (!p || a.adminRefusal('gradeh.read', r.employmentId)) return null;
  const nameOf = (id: string | null) => (id ? a.link.person(id)?.name ?? null : null);
  return {
    employmentId: p.employmentId, employeeNo: p.employeeNo, name: p.name, businessGroup: p.businessGroup, company: p.company,
    department: p.department, route: r.route,
    appraiser: nameOf(r.appraiserEmploymentId ?? a.link.managerOf(r.employmentId)?.employmentId ?? null),
    hod: nameOf(r.hodEmploymentId ?? a.link.hodOf(r.employmentId)?.employmentId ?? null),
  };
}

async function rowsTx(tx: Tx, a: Access, cycleId: string): Promise<GradehRow[]> {
  const stored = await tx.select().from(T).where(eq(T.cycleId, cycleId));
  return stored.map((r) => rowOf(a, r)).filter((r): r is GradehRow => r !== null);
}

/** Grade H people in the admin's scope who are not on the list yet: what the Add picker offers. */
async function candidatesTx(tx: Tx, a: Access, cycleId: string) {
  if (a.admin('gradeh.people') === false) return [];
  const listed = new Set((await tx.select({ id: T.employmentId }).from(T).where(eq(T.cycleId, cycleId))).map((r) => r.id));
  const ids = await tx.select({ id: employment.id }).from(employment);
  return ids.flatMap(({ id }) => {
    const p = a.link.person(id);
    return p && !listed.has(id) && isGradeH(p.jobGrade) && !a.adminRefusal('gradeh.people', id)
      ? [{ employmentId: id, label: `${p.name} (${p.employeeNo})` }] : [];
  }).sort((x, y) => x.label.localeCompare(y.label));
}

export async function gradehPeople(ctx: SessionContext, filter: GradehFilter = {}) {
  return withPerformanceTenant(ctx, async (tx) => {
    const a = await open(tx, ctx);
    if (!a.admin('gradeh.read')) throw new Error('Not found.');
    const cycle = await yearEnd(tx);
    if (!cycle) return { cycle: null, rows: [] as GradehRow[], total: 0, companies: [] as string[], candidates: [] };
    const all = await rowsTx(tx, a, cycle.cycleId);
    return {
      cycle: { id: cycle.cycleId, name: cycle.name }, rows: filterRows(all, filter), total: all.length,
      companies: [...new Set(all.flatMap((r) => (r.company ? [r.company] : [])))].sort(),
      candidates: await candidatesTx(tx, a, cycle.cycleId),
    };
  });
}

/** One person's Grade H row, read only. */
export async function gradehPerson(ctx: SessionContext, employmentId: string) {
  return withPerformanceTenant(ctx, async (tx) => {
    const a = await open(tx, ctx);
    const cycle = await yearEnd(tx);
    if (!cycle || !z.uuid().safeParse(employmentId).success) throw new Error(PERSON_NOT_FOUND);
    const [stored] = await tx.select().from(T).where(and(eq(T.cycleId, cycle.cycleId), eq(T.employmentId, employmentId)));
    const row = stored ? rowOf(a, stored) : null;
    if (!row) throw new Error(PERSON_NOT_FOUND);
    return { cycle: { id: cycle.cycleId, name: cycle.name }, row };
  });
}

export const addPersonSchema = z.object({
  /** The cycle the page showed: a page from another year is refused. */
  cycleId: z.uuid(),
  employmentId: z.uuid(),
  route: z.enum(['A', 'B']),
  reason: z.string().max(5000),
});

export async function addGradehPerson(ctx: SessionContext, input: z.input<typeof addPersonSchema>) {
  const p = addPersonSchema.parse(input);
  const userId = ctx.userId;
  if (!userId) throw new Error('Sign in to add someone.');
  return withPerformanceTenant(ctx, async (tx) => {
    const a = await open(tx, ctx);
    const refused = a.adminRefusal('gradeh.people');
    if (refused) throw new Error(refused);
    const person = a.link.person(p.employmentId);
    if (!person || a.adminRefusal('gradeh.people', p.employmentId)) throw new Error(PERSON_NOT_FOUND);
    const cycle = await yearEnd(tx);
    if (!cycle) throw new Error('Grade H Appraisal is not running on the active cycle.');
    if (cycle.cycleId !== p.cycleId) throw new Error('This page is out of date. Open it again.');
    const badReason = reasonRefusal(p.reason);
    if (badReason) throw new Error(badReason);
    if (storedTextRefusal(p.reason)) throw new Error("That reason can't be saved. Put it in plain words.");
    const [own] = await tx.select({ confirmedOn: employment.confirmationDate }).from(employment).where(inArray(employment.id, [p.employmentId]));
    const listed = await tx.select({ id: T.id }).from(T).where(and(eq(T.cycleId, cycle.cycleId), eq(T.employmentId, p.employmentId)));
    const why = addRefusal({ name: person.name, grade: person.jobGrade, confirmedOn: own?.confirmedOn ?? null, openedOn: cycle.openedOn, listed: listed.length > 0 });
    if (why) throw new Error(why);
    const [row] = await tx.insert(T).values({
      tenantId: ctx.tenantId, cycleId: cycle.cycleId, employmentId: p.employmentId, route: p.route,
      addedBy: userId, addedReason: p.reason.trim(),
    }).onConflictDoNothing().returning({ id: T.id });
    if (!row) throw new Error(`${person.name}'s Grade H row changed just now: open the page again.`);
    await appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: row.id, eventType: 'onehr.gradeh_person_added', actor: actorOf(ctx),
      payload: { cycleId: cycle.cycleId, employmentId: p.employmentId, route: p.route, reason: p.reason.trim() },
    });
    return { message: `${person.name} added to ${cycle.name} Grade H.` };
  });
}
