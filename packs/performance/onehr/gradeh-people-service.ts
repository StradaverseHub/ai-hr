/**
 * Grade H people: list, add, open. Off unless ONEHR_GRADEH is "1". Who may see or add whom is the shared access rule's
 * answer; a person outside the admin's scope reads as not found. The table's row security is the second door.
 */
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import { onehrGradehOfflineResult as O, onehrGradehPerson as T } from '../../../db/onehr-gradeh-schema';
import { employment, onehrCycle, reviewCycle } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { AREAS_OFF } from './access-admin-items';
import type { Access } from './access';
import { loadAccess } from './access-store';
import { policySchema } from './model';
import { ADD_NOT_ALLOWED, CHOOSE_ROUTE, NOT_ON_CYCLE, NO_CYCLE, OVERRIDE_SUPER_ONLY, PERSON_NOT_FOUND, REASON_SCREENED,
  addRefusal, filterRows, heldByCutoff, isGradeH, reasonRefusal, type GradehFilter, type GradehListedRow, type GradehRow } from './gradeh-people-model';
import { storedTextRefusal } from './source-screen';

export const gradehSwitchedOn = (): boolean => process.env.ONEHR_GRADEH === '1';

export const open = async (tx: Tx, ctx: SessionContext): Promise<Access> => {
  if (!gradehSwitchedOn()) throw new Error('Not found.');
  return loadAccess(tx, ctx, { ...AREAS_OFF, gradeH: true });
};

/** Where the admin area's Grade H tab leads: the settings are the super admin's, the people list its own tick's or the download tick's. Null: no tab. */
export async function gradehAdminTab(ctx: SessionContext): Promise<'settings' | 'people' | null> {
  if (!gradehSwitchedOn()) return null;
  return withPerformanceTenant(ctx, async (tx) => {
    const a = await open(tx, ctx);
    return a.isSuper ? 'settings' : a.admin('gradeh.read') || a.admin('gradeh.download') ? 'people' : null;
  });
}

/** The year-end cycle that is running; null when there is none. */
export async function yearEnd(tx: Tx) {
  const [row] = await tx.select({ cycleId: reviewCycle.id, name: reviewCycle.name, policy: onehrCycle.policy })
    .from(reviewCycle).innerJoin(onehrCycle, eq(onehrCycle.cycleId, reviewCycle.id))
    .where(and(inArray(reviewCycle.status, ['open', 'calibration']), sql`${onehrCycle.policy} ->> 'kind' = 'year_end'`))
    .orderBy(desc(reviewCycle.periodEnd)).limit(1);
  return row ?? null;
}

/** The HODs as a row holds them. Someone set as their own HOD has none. */
function hodsOf(nameOf: (id: string | null) => string | null, r: typeof T.$inferSelect, first: string | null) {
  const hodId = first === r.employmentId ? null : first;
  // seenHod is what the writer compares the page with: the HOD as held, even where that reads as nobody.
  return { hod: nameOf(hodId), hodId, seenHod: first, hod2: nameOf(r.hod2EmploymentId), hod2Id: r.hod2EmploymentId, split: r.hodSplit };
}
export function rowOf(a: Access, r: typeof T.$inferSelect, item: 'gradeh.read' | 'gradeh.download' = 'gradeh.read'): GradehListedRow | null {
  const p = a.link.person(r.employmentId);
  if (!p || a.adminRefusal(item, r.employmentId)) return null;
  const nameOf = (id: string | null) => (id ? a.link.person(id)?.name ?? null : null);
  return {
    employmentId: p.employmentId, employeeNo: p.employeeNo, name: p.name, businessGroup: p.businessGroup, company: p.company,
    department: p.department, route: r.route,
    appraiser: nameOf(r.appraiserEmploymentId ?? a.link.managerOf(r.employmentId)?.employmentId ?? null),
    ...hodsOf(nameOf, r, r.hodEmploymentId ?? a.link.hodOf(r.employmentId)?.employmentId ?? null),
  };
}

/** Someone rated on paper: no route, appraiser or HOD. */
export function offlineRow(a: Access, id: string): GradehRow | null {
  const p = a.link.person(id);
  return p && !a.adminRefusal('gradeh.read', id) ? {
    employmentId: p.employmentId, employeeNo: p.employeeNo, name: p.name, businessGroup: p.businessGroup, company: p.company,
    department: p.department, route: null, appraiser: null, hod: null, hodId: null, seenHod: null, hod2: null, hod2Id: null, split: null,
  } : null;
}

/**
 * The newest closed year-end with released results in this admin's scope, those people only. Null while a year-end is running. Who is on
 * the list and who was rated on paper is rowsTx's, as for a running cycle; a result is the database's released one, or the person is left out.
 */
export async function pastTx(tx: Tx, a: Access) {
  if (!a.admin('gradeh.read') || await yearEnd(tx)) return null;
  const cycles = await tx.select({ id: reviewCycle.id, name: reviewCycle.name })
    .from(reviewCycle).innerJoin(onehrCycle, eq(onehrCycle.cycleId, reviewCycle.id))
    .where(and(eq(reviewCycle.status, 'closed'), sql`${onehrCycle.policy} ->> 'kind' = 'year_end'`))
    .orderBy(desc(reviewCycle.periodEnd), desc(reviewCycle.createdAt));
  for (const cycle of cycles) {
    const rows = await rowsTx(tx, a, cycle.id);
    if (!rows.length) continue;
    const ids = JSON.stringify(rows.map((r) => r.employmentId));
    const bands = new Map([...await tx.execute<{ id: string; final: { perf: string; pot: string } | null }>(
      sql`SELECT x AS id, app.onehr_gradeh_released_band(${cycle.id}::uuid, x::uuid) AS final FROM jsonb_array_elements_text(${ids}::jsonb) x`)].map((r) => [r.id, r.final]));
    const people = rows.flatMap((row) => { const final = bands.get(row.employmentId); return final ? [{ row, final }] : []; });
    if (people.length) return { cycle, people };
  }
  return null;
}

export interface OfflinePersonRow {
  employment_id: string; perf: string; pot: string; title: string | null; remark: string | null; rater: string | null; rater_name: string | null;
  rated_on: string | null; here: boolean;
}
/** Those rated on paper this cycle, as their result stands. The database answers the super admin only; anyone else gets nobody. */
export const offlinePeopleTx = async (tx: Tx, cycleId: string): Promise<OfflinePersonRow[]> => [...await tx.execute<OfflinePersonRow & Record<string, unknown>>(
  sql`SELECT employment_id, perf, pot, title, remark, rater, rater_name, rated_on::text AS rated_on, here FROM app.onehr_gradeh_offline_people(${cycleId}::uuid)`)];

/** THE rule for who is on a cycle's list, in the database (app.onehr_gradeh_lines): still employed, and not held out by the confirmation cut-off. */
export const onList = (cycleId: string) => and(eq(T.cycleId, cycleId),
  sql`${T.employmentId} IN (SELECT o.employment_id FROM app.onehr_gradeh_on_list(${cycleId}::uuid) o)`);

/** The names on a listed row as OneHR shows them: whoever acts as HOD now and the appraiser, in the reader's units or not. The database gives them for the reader's own people only. */
async function namedTx(tx: Tx, cycleId: string, rows: (GradehListedRow | null)[]): Promise<(GradehListedRow | null)[]> {
  const named = new Map([...await tx.execute<{ id: string; hods: { who: string; share: number }[]; appraiser: string | null }>(
    sql`SELECT employment_id AS id, facts -> 'hods' AS hods, facts ->> 'appraiser' AS appraiser FROM app.onehr_gradeh_list_progress(${cycleId}::uuid)`)].map((r) => [r.id, r]));
  return rows.map((row) => {
    const f = row && named.get(row.employmentId);
    if (!f) return row;
    // The change form names the HODs as held; one outside the reader's units is filled in only when every held HOD acts.
    const all = f.hods.length === [row.hodId, row.hod2Id].filter(Boolean).length ? f.hods : [];
    return { ...row, appraiser: f.appraiser, leads: f.hods, hod: row.hod ?? (row.hodId ? all[0]?.who : null) ?? null, hod2: row.hod2 ?? (row.hodId ? all[1]?.who : null) ?? null };
  });
}

/** A cycle's list. Someone listed, held out and then rated on paper is there once, as the paper result. */
async function rowsTx(tx: Tx, a: Access, cycleId: string): Promise<GradehRow[]> {
  const stored = await tx.select().from(T).where(onList(cycleId));
  const paper = await offlinePeopleTx(tx, cycleId), onPaper = new Set(paper.map((r) => r.employment_id));
  return [...await namedTx(tx, cycleId, stored.filter((r) => !onPaper.has(r.employmentId)).map((r) => rowOf(a, r))), ...paper.filter((r) => r.here).map((r) => offlineRow(a, r.employment_id))]
    .filter((r): r is GradehRow => r !== null);
}

/** Who has a result rated on paper for this cycle. Row security answers the super admin only; anyone else gets nobody. */
export const offlineIds = async (tx: Tx, cycleId: string): Promise<Set<string>> =>
  new Set((await tx.select({ id: O.employmentId }).from(O).where(and(eq(O.cycleId, cycleId), eq(O.status, 'current')))).map((r) => r.id));

/** Grade H people in the admin's scope who are not on the list yet: what the Add picker offers. */
/** Who can be picked as a HOD: the people in the admin's own scope. The writer refuses anyone who can't take it. */
async function hodOptionsTx(tx: Tx, a: Access) {
  if (a.adminRefusal('gradeh.people')) return [];
  return (await tx.select({ id: employment.id }).from(employment)).flatMap(({ id }) => {
    const p = a.link.person(id);
    return p && !a.adminRefusal('gradeh.people', id) ? [{ value: id, label: `${p.name} (${p.employeeNo})` }] : [];
  }).sort((x, y) => x.label.localeCompare(y.label));
}
async function candidatesTx(tx: Tx, a: Access, cycleId: string) {
  if (a.admin('gradeh.people') === false) return [];
  const listed = new Set((await tx.select({ id: T.employmentId }).from(T).where(eq(T.cycleId, cycleId))).map((r) => r.id));
  for (const id of await offlineIds(tx, cycleId)) listed.add(id);
  const ids = await tx.select({ id: employment.id }).from(employment);
  return ids.flatMap(({ id }) => {
    const p = a.link.person(id);
    return p && !listed.has(id) && isGradeH(p.jobGrade) && !a.adminRefusal('gradeh.people', id)
      ? [{ employmentId: id, label: `${p.name} (${p.employeeNo})` }] : [];
  }).sort((x, y) => x.label.localeCompare(y.label));
}

export async function gradehPeople(ctx: SessionContext, want: GradehFilter = {}) {
  return withPerformanceTenant(ctx, async (tx) => {
    const a = await open(tx, ctx);
    const canRead = a.admin('gradeh.read'), canDownload = a.admin('gradeh.download');
    if (!canRead && !canDownload) throw new Error('Not found.');
    const cycle = await yearEnd(tx);
    // Only the super admin sees those rated on paper, so for anyone else that pick is everyone.
    const filter: GradehFilter = want.route === 'offline' && !a.isSuper ? { ...want, route: undefined } : want;
    const offline = (rows: GradehRow[]) => filterRows(rows, { ...filter, route: 'offline' }).length;
    const past = cycle ? null : await pastTx(tx, a);
    const may = { canAdd: !a.adminRefusal('gradeh.people'), isSuper: a.isSuper, canRead, canDownload };
    if (past) {
      const all = past.people.map((p) => p.row);
      return {
        ...may, canAdd: false, past: true, cycle: past.cycle, rows: filterRows(all, filter), total: all.length, offline: offline(all),
        companies: [...new Set(all.flatMap((r) => (r.company ? [r.company] : [])))].sort(), candidates: [], hodOptions: [],
      };
    }
    if (!cycle) return { ...may, past: false, cycle: null, rows: [] as GradehRow[], total: 0, offline: 0, companies: [] as string[], candidates: [], hodOptions: [] as { value: string; label: string }[] };
    const all = await rowsTx(tx, a, cycle.cycleId);
    return {
      ...may, past: false, cycle: { id: cycle.cycleId, name: cycle.name }, rows: filterRows(all, filter), total: all.length, offline: offline(all),
      companies: [...new Set(all.flatMap((r) => (r.company ? [r.company] : [])))].sort(),
      hodOptions: await hodOptionsTx(tx, a),
      candidates: await candidatesTx(tx, a, cycle.cycleId),
    };
  });
}

/** One person's Grade H row, read only. `final` is a closed year-end's released bands; on a running cycle it is null. */
export async function gradehPerson(ctx: SessionContext, employmentId: string) {
  return withPerformanceTenant(ctx, async (tx) => {
    const a = await open(tx, ctx);
    const cycle = await yearEnd(tx);
    if (!z.uuid().safeParse(employmentId).success) throw new Error(PERSON_NOT_FOUND);
    if (!cycle) {
      const past = await pastTx(tx, a), one = past?.people.find((p) => p.row.employmentId === employmentId);
      if (!past || !one) throw new Error(PERSON_NOT_FOUND);
      return { cycle: past.cycle, row: one.row, final: one.final, hodOptions: [] as { value: string; label: string }[] };
    }
    const [stored] = await tx.select().from(T).where(and(eq(T.cycleId, cycle.cycleId), eq(T.employmentId, employmentId)));
    const [row] = await namedTx(tx, cycle.cycleId, [stored ? rowOf(a, stored) : null]);
    if (!row) throw new Error(PERSON_NOT_FOUND);
    return {
      cycle: { id: cycle.cycleId, name: cycle.name }, row, final: null,
      hodOptions: a.adminRefusal('gradeh.people', employmentId) ? [] : await hodOptionsTx(tx, a),
    };
  });
}

export const addPersonSchema = z.object({
  /** The cycle the page showed: a page from another year is refused. */
  cycleId: z.uuid(),
  employmentId: z.uuid(),
  route: z.string().max(10),
  /** The super admin's "Bring them in despite the cut-off" tick. */
  bringIn: z.boolean().default(false),
  reason: z.string().max(5000),
});

export async function addGradehPerson(ctx: SessionContext, input: z.input<typeof addPersonSchema>) {
  const p = addPersonSchema.parse(input);
  if (!ctx.userId) throw new Error('Sign in to add someone.');
  return withPerformanceTenant(ctx, async (tx) => addGradehPersonTx(tx, ctx, await open(tx, ctx), p));
}

/**
 * THE insert of one person on the list: Add a person and the list import both use it. `listed` is the import's alone (super
 * admin): the appraiser and HOD the file names, and `holdByCutoff`, which lists someone the confirmation cut-off will then
 * hold out (the caller runs the cut-off sync afterwards) without bringing them in.
 */
export async function addGradehPersonTx(tx: Tx, ctx: SessionContext, a: Access, p: z.output<typeof addPersonSchema>,
  listed_: { appraiserId: string | null; hodId: string | null; holdByCutoff: boolean } | null = null) {
  const userId = ctx.userId;
  if (!userId) throw new Error('Sign in to add someone.');
  if (listed_ && !a.isSuper) throw new Error(ADD_NOT_ALLOWED);
  if (a.adminRefusal('gradeh.people')) throw new Error(ADD_NOT_ALLOWED);
  const person = a.link.person(p.employmentId);
  if (!person || a.adminRefusal('gradeh.people', p.employmentId)) throw new Error(PERSON_NOT_FOUND);
  if (p.bringIn && !a.isSuper) throw new Error(OVERRIDE_SUPER_ONLY);
  const cycle = await yearEnd(tx);
  if (!cycle) {
    const [other] = await tx.select({ name: reviewCycle.name }).from(reviewCycle).where(inArray(reviewCycle.status, ['open', 'calibration'])).limit(1);
    throw new Error(other ? `Grade H Appraisal runs on a Year-End cycle only: ${other.name} isn't one.` : NO_CYCLE);
  }
  const policy = policySchema.parse(cycle.policy);
  if (!policy.modules.gradeh) throw new Error(NOT_ON_CYCLE);
  if (cycle.cycleId !== p.cycleId) throw new Error('This page is out of date. Open it again.');
  const [own] = await tx.select({ confirmedOn: employment.confirmationDate, leftOn: employment.terminatedOn })
    .from(employment).where(inArray(employment.id, [p.employmentId]));
  const listed = await tx.select({ id: T.id }).from(T).where(and(eq(T.cycleId, cycle.cycleId), eq(T.employmentId, p.employmentId)));
  const cutoff = policy.confirmCutoff ?? null, confirmedOn = own?.confirmedOn ?? null;
  const why = addRefusal({ name: person.name, cycleName: cycle.name, grade: person.jobGrade, leftOn: own?.leftOn ?? null,
    confirmedOn, cutoff, listed: listed.length > 0, bringIn: p.bringIn || !!listed_?.holdByCutoff });
  if (why) throw new Error(why);
  if ((await offlineIds(tx, cycle.cycleId)).has(p.employmentId)) {
    throw new Error(`${person.name} already has an offline result for ${cycle.name}, so they stay off the Grade H list.`);
  }
  if (p.route !== 'A' && p.route !== 'B') throw new Error(CHOOSE_ROUTE);
  const badReason = reasonRefusal(p.reason);
  if (badReason) throw new Error(badReason);
  if (storedTextRefusal(p.reason)) throw new Error(REASON_SCREENED);
  const cutOverride = p.bringIn && heldByCutoff(confirmedOn, cutoff);
  const [row] = await tx.insert(T).values({
    tenantId: ctx.tenantId, cycleId: cycle.cycleId, employmentId: p.employmentId, route: p.route,
    addedBy: userId, addedReason: p.reason.trim(), cutOverride,
    appraiserEmploymentId: listed_?.appraiserId ?? null, hodEmploymentId: listed_?.hodId ?? null,
  }).onConflictDoNothing().returning({ id: T.id });
  if (!row) throw new Error(`${person.name}'s Grade H row changed just now: open the page again.`);
  await appendEvent(tx, {
    tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: row.id, eventType: 'onehr.gradeh_person_added', actor: actorOf(ctx),
    payload: { cycleId: cycle.cycleId, employmentId: p.employmentId, route: p.route, cutOverride, reason: p.reason.trim() },
  });
  return { message: cutOverride ? `${person.name} brought in to ${cycle.name} Grade H despite the cut-off.` : `${person.name} added to ${cycle.name} Grade H.` };
}
