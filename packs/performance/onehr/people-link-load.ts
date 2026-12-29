/**
 * The people link's load: reads ai-hr's side, plans (people-link-plan.ts) and writes through ai-hr's own leader
 * writers, so every rule, audit event and open department review behaves as on the screen.
 *
 * A dry run writes nothing and returns a fingerprint; applying needs that fingerprint. Each writer is its own
 * transaction: a run that stops part way is finished by running it again.
 */
import { createHash } from 'node:crypto';
import { and, eq, gt, isNull, or, sql } from 'drizzle-orm';
import type { Column } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../../db/client';
import { calibrationGroup, calibrationGroupMember, company, employment, hodAssignment, leaderSeat, reportingLine } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { addCalibrationGroupMembers, createCalibrationGroup, endCalibrationGroupMember, importLeaders } from './leader-seat-service';
import { planPeopleLink, type LinkFacts, type LinkPlan, type OnehrPeople } from './people-link-plan';

async function loadLinkFacts(tx: Tx, tenantId: string, today: string): Promise<LinkFacts> {
  // Not ended and not over: today's rows and future-dated ones.
  const open = (endedAt: Column, validTo: Column) => and(isNull(endedAt), or(isNull(validTo), gt(validTo, today)));
  const employments = await tx.select({ id: employment.id, personId: employment.personId, code: employment.employeeCode, companyId: employment.companyId })
    .from(employment).where(and(eq(employment.tenantId, tenantId), or(isNull(employment.terminatedOn), gt(employment.terminatedOn, today))));
  const companies = await tx.select({ id: company.id, name: company.legalName, parentId: company.parentCompanyId }).from(company).where(eq(company.tenantId, tenantId));
  const managers = await tx.select({ employmentId: reportingLine.subordinateEmploymentId, managerId: reportingLine.managerEmploymentId }).from(reportingLine)
    .where(and(eq(reportingLine.tenantId, tenantId), eq(reportingLine.lineType, 'administrative'), isNull(reportingLine.supersededAt),
      sql`${reportingLine.validFrom}<=${today}::date`, or(isNull(reportingLine.validTo), gt(reportingLine.validTo, today))));
  const hod = await tx.select({ subjectId: hodAssignment.subjectEmploymentId, hodId: hodAssignment.hodEmploymentId, source: hodAssignment.source, validFrom: hodAssignment.validFrom })
    .from(hodAssignment).where(and(eq(hodAssignment.tenantId, tenantId), open(hodAssignment.endedAt, hodAssignment.validTo)));
  const seats = await tx.select({
    seatType: leaderSeat.seatType, companyId: leaderSeat.companyId, groupId: leaderSeat.calibrationGroupId, holderId: leaderSeat.holderEmploymentId,
    source: leaderSeat.source, validFrom: leaderSeat.validFrom,
  }).from(leaderSeat).where(and(eq(leaderSeat.tenantId, tenantId), open(leaderSeat.endedAt, leaderSeat.validTo)));
  const groups = await tx.select({ id: calibrationGroup.id, name: calibrationGroup.name }).from(calibrationGroup)
    .where(and(eq(calibrationGroup.tenantId, tenantId), isNull(calibrationGroup.retiredAt)));
  const members = await tx.select({
    id: calibrationGroupMember.id, groupId: calibrationGroupMember.groupId, employmentId: calibrationGroupMember.employmentId,
    source: calibrationGroupMember.source, validFrom: calibrationGroupMember.validFrom,
  }).from(calibrationGroupMember).where(and(eq(calibrationGroupMember.tenantId, tenantId), open(calibrationGroupMember.endedAt, calibrationGroupMember.validTo)));
  return { employments, companies, managers, hod, seats, groups, members };
}

export interface LinkRun { plan: LinkPlan; fingerprint: string; warnings: number; applied: boolean }

/** Rows ai-hr's importer can preview now: a chief of a group still to be created waits for the group. */
const importable = (plan: LinkPlan) => ({ hodRows: plan.hodRows, seatRows: plan.seatRows.filter((s) => !(s.seatType === 'group_chief' && plan.groupsToCreate.includes(s.anchor))) });

async function preview(ctx: SessionContext, rows: ReturnType<typeof importable>) {
  if (!rows.hodRows.length && !rows.seatRows.length) return null;
  const p = await importLeaders(ctx, rows, { apply: false });
  if (p.applied) throw Error('A preview wrote data.');
  // Line numbers only: the messages carry IDs, which the held list is for.
  if (p.errors.length) throw Error(`ai-hr refused ${p.errors.length} planned row(s): ${p.errors.map((e) => `${e.kind} ${e.line}`).join(', ')}.`);
  return p;
}

export async function runPeopleLink(
  ctx: SessionContext, source: OnehrPeople,
  opts: { apply?: boolean; fingerprint?: string; units?: Readonly<Record<string, string>> } = {},
): Promise<LinkRun> {
  const today = todayInKualaLumpur();
  const facts = await withPerformanceTenant(ctx, async (tx) => {
    // Anyone narrower would see part of the tenant and plan to end what they cannot see.
    const [row] = await tx.execute<{ ok: boolean }>(sql`select app.onehr_hod_writer() as ok`);
    if (!row?.ok) throw Error('Only a group-wide HR administrator may run the people link.');
    return loadLinkFacts(tx, ctx.tenantId, today);
  });

  let plan = planPeopleLink(source, facts, { today, units: opts.units });
  let seen = await preview(ctx, importable(plan));
  // Locked calibration work is never overridden: those people are held and the rest goes on.
  const blocked = new Set((seen?.hod ?? []).flatMap((h) => h.blockers).flatMap((b) => b.employmentIds));
  if (blocked.size) {
    const locked = new Set(facts.employments.filter((e) => blocked.has(e.id)).map((e) => e.code!));
    plan = planPeopleLink(source, facts, { today, units: opts.units, locked });
    seen = await preview(ctx, importable(plan));
  }
  const warnings = (seen?.hod ?? []).reduce((n, h) => n + h.warnings.length, 0);
  const fingerprint = createHash('sha256').update(JSON.stringify([plan, seen?.fingerprint ?? null])).digest('hex');
  if (!opts.apply) return { plan, fingerprint, warnings, applied: false };
  if (opts.fingerprint !== fingerprint) throw Error('The data changed since the dry run, or no fingerprint was given. Run the dry run again.');

  const groupId = new Map(facts.groups.map((g) => [g.name, g.id]));
  for (const name of plan.groupsToCreate) groupId.set(name, await createCalibrationGroup(ctx, { name }));
  for (const m of plan.membersToEnd) await endCalibrationGroupMember(ctx, m.id);
  const adds = new Map<string, { group: string; segment: string | null; employmentIds: string[] }>();
  for (const m of plan.membersToAdd) {
    const key = JSON.stringify([m.group, m.segment]);
    (adds.get(key) ?? adds.set(key, { group: m.group, segment: m.segment, employmentIds: [] }).get(key)!).employmentIds.push(m.employmentId);
  }
  for (const a of adds.values()) await addCalibrationGroupMembers(ctx, groupId.get(a.group)!, { employmentIds: a.employmentIds, segment: a.segment, source: 'import' });

  const rows = { hodRows: plan.hodRows, seatRows: plan.seatRows };
  const last = await preview(ctx, rows);
  if (last) await importLeaders(ctx, rows, { apply: true, fingerprint: last.fingerprint, acknowledged: true });
  return { plan, fingerprint, warnings, applied: true };
}
