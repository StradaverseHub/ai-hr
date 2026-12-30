// A person's org facts as they were at release. Group, unit, HOD and calibration group live on the result pin; department, grade, title and
// line manager in onehr_ye_release_facts (migration 17100). Super admin only, as the pins are. Nothing here commits.
// The release calls keepReleaseFacts in its own transaction, AFTER the pins of the people released are written.
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import { onehrYeReleaseFacts as F } from '../../../db/onehr-fixed-results-schema';
import { onehrYeActivityLog as Log, onehrYePerson as P, onehrYeResultPin as Pin } from '../../../db/onehr-yearend-schema';
import { requireYearendSuper } from './yearend-super-gate';

export type FactsSource = 'release' | 'fill';

export interface OrgFacts {
  /** 'today' = no facts row for this cycle: department, grade, title and line manager read as they are now. Group, unit and HOD still
   * come from a pin when there is one. calibrationGroupId is null for a person with no pin. */
  source: FactsSource | 'today';
  businessGroup: string | null;
  company: string | null;
  department: string | null;
  jobGrade: string | null;
  jobTitle: string | null;
  managerId: number | null;
  hodId: number | null;
  calibrationGroupId: number | null;
}

/** Keep the facts of the people who have a pin in the cycle. Written once: a row already kept is left as it is. Returns how many were added. */
export async function keepReleaseFacts(tx: Tx, tenantId: string, cycleId: number, subjectIds: readonly number[], by: number | null, source: FactsSource = 'release'): Promise<number> {
  await requireYearendSuper(tx, tenantId, 'the facts kept at release');
  const ids = [...new Set(subjectIds)];
  if (!cycleId || !ids.length) return 0;
  const pinned = tx.select({ id: Pin.subjectId }).from(Pin).where(and(eq(Pin.tenantId, tenantId), eq(Pin.cycleId, cycleId)));
  const people = await tx.select({ id: P.id, department: P.department, jobGrade: P.jobGrade, jobTitle: P.jobTitle, managerId: P.managerId })
    .from(P).where(and(eq(P.tenantId, tenantId), inArray(P.id, ids), inArray(P.id, pinned)));
  if (!people.length) return 0;
  const added = await tx.insert(F)
    .values(people.map(({ id, ...facts }) => ({ tenantId, cycleId, subjectId: id, ...facts, source, keptBy: by })))
    .onConflictDoNothing().returning({ id: F.subjectId });
  if (added.length) await tx.insert(Log).values({ tenantId, userId: by, action: 'release_facts_kept', detail: `cycle ${cycleId}: ${added.length} person(s), ${source}` });
  return added.length;
}

/** The facts to show for these people in the cycle: what was kept for a released result, today's for one that is open. */
export async function orgFactsFor(tx: Tx, tenantId: string, cycleId: number, subjectIds: readonly number[]): Promise<Map<number, OrgFacts>> {
  await requireYearendSuper(tx, tenantId, 'the facts kept at release');
  const out = new Map<number, OrgFacts>();
  const ids = [...new Set(subjectIds)];
  if (!ids.length) return out;
  const people = await tx.select({ id: P.id, businessGroup: P.businessGroup, company: P.company, department: P.department, jobGrade: P.jobGrade, jobTitle: P.jobTitle, managerId: P.managerId, hodId: P.hodId })
    .from(P).where(and(eq(P.tenantId, tenantId), inArray(P.id, ids)));
  for (const { id, ...now } of people) out.set(id, { source: 'today', ...now, calibrationGroupId: null });
  const kept = await tx.select().from(F).where(and(eq(F.tenantId, tenantId), eq(F.cycleId, cycleId), inArray(F.subjectId, ids)));
  for (const k of kept) {
    const f = out.get(k.subjectId);
    if (f) Object.assign(f, { source: k.source as FactsSource, department: k.department, jobGrade: k.jobGrade, jobTitle: k.jobTitle, managerId: k.managerId });
  }
  // The first pin of the cycle is the one that holds: a later part released after a move does not replace it.
  const pins = await tx.select({ sid: Pin.subjectId, businessGroup: Pin.businessGroup, company: Pin.company, hodId: Pin.hodId, groupId: Pin.groupId })
    .from(Pin).where(and(eq(Pin.tenantId, tenantId), eq(Pin.cycleId, cycleId), inArray(Pin.subjectId, ids))).orderBy(asc(Pin.pinnedAt), asc(Pin.kind));
  const seen = new Set<number>();
  for (const p of pins) {
    const f = out.get(p.sid);
    if (!f || seen.has(p.sid)) continue;
    seen.add(p.sid);
    Object.assign(f, { businessGroup: p.businessGroup, company: p.company, hodId: p.hodId, calibrationGroupId: p.groupId });
  }
  return out;
}
