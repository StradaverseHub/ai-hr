/**
 * One person's line manager or matrix manager (OneHR `admin_person_lines`; the HOD goes through
 * leader-seat-service's previewHodChange / applyHodChange). Personnel owns the manager link: the line manager is written
 * by its profile change service and the matrix manager by the reporting-line service, then the open assessments follow
 * in the same transaction through `lineChanged`. A manager may be in any business group. No email is sent.
 */
import { and, asc, eq, gt, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import { employment, reportingLine } from '../../../db/schema';
import { lockAccessConfigurationTx } from '../../../core/access-configuration-lock';
import { administratorTx } from '../../../core/information-correction';
import { createMovementEventSharedTx } from '../../../core/movement';
import { withPerformanceTenant } from '../../../core/module-gate';
import { setReportingLine } from '../../../core/org';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { loadSeatAuthority } from './access-store';
import { lineChanged, type LineFollower } from './core-line-follow';
import { onehrLabel } from './person-labels';
import { followLineManagerReviewsTx, type LineReviewFollow } from './service';

export type LineProblem = 'noManager' | 'ownManager' | 'managerLeft' | 'managerMissing';
/** The one rule for "No line manager" (OneHR `admin_export_no_lm`): nobody on file who is still here, with why. Every list and
 * count asks this. People with a line manager are not in the map. */
export async function lineProblemsTx(tx: Tx, today: string, employmentIds: readonly string[]): Promise<Map<string, LineProblem>> {
  if (!employmentIds.length) return new Map();
  const rows = await tx.execute<{ id: string; why: LineProblem }>(sql`select x.id, x.why from (
    select e.id, case
        when bool_or(l.manager_employment_id <> e.id and m.id is not null
          and (m.terminated_on is null or m.terminated_on > ${today}::date)) then null
        when count(l.manager_employment_id) = 0 then 'noManager'
        when bool_and(l.manager_employment_id = e.id) then 'ownManager'
        when bool_or(m.id is not null and l.manager_employment_id <> e.id) then 'managerLeft'
        else 'managerMissing' end as why
    from app.onehr_employment e
    left join public.reporting_line l on l.subordinate_employment_id = e.id and l.line_type = 'administrative'
      and l.superseded_at is null and l.valid_from <= ${today}::date and (l.valid_to is null or l.valid_to > ${today}::date)
    left join app.onehr_employment m on m.id = l.manager_employment_id
    where e.id = any(${sql.param(`{${employmentIds.join(',')}}`)}::uuid[])
    group by e.id) x where x.why is not null`);
  return new Map([...rows].map((r) => [r.id, r.why]));
}

const personLineSchema = z.object({
  subjectEmploymentId: z.string().uuid(),
  kind: z.enum(['lm', 'matrix']),
});
const changeSchema = personLineSchema.extend({
  managerEmploymentId: z.string().uuid(),
});
const applySchema = changeSchema.extend({
  /** The holder the screen showed: a different one now means the page is stale. */
  expectedManagerEmploymentId: z.string().uuid().nullable(),
  reason: z.string().trim().min(1).max(200),
});
const MATRIX_TYPES = ['functional', 'project', 'dotted'] as const;
type PersonLine = z.infer<typeof personLineSchema>;

/** The admin must hold OneHR's line manager item AND be one Personnel lets change this company's records. */
async function requireLineAdmin(tx: Tx, ctx: SessionContext, subjectEmploymentId: string) {
  const [subject] = await tx.select({ companyId: employment.companyId }).from(employment).where(eq(employment.id, subjectEmploymentId));
  if (!subject) throw Error('Employee record is unavailable.');
  const mine = await loadSeatAuthority(tx, ctx);
  if (!mine.isSuper && !(mine.items.has('people.lm') && mine.companyIds.has(subject.companyId))) {
    throw Error('You do not have permission to change this person’s line manager.');
  }
  await administratorTx(tx, ctx, subject.companyId);
}

/** Today's holder of the line. More than one matrix line is Personnel's to sort out, never picked from here. */
async function currentLineTx(tx: Tx, p: PersonLine) {
  const today = todayInKualaLumpur();
  const rows = await tx.select({
    managerEmploymentId: reportingLine.managerEmploymentId, lineType: reportingLine.lineType,
    name: onehrLabel.fullName(reportingLine.managerEmploymentId),
  }).from(reportingLine).where(and(
    eq(reportingLine.subordinateEmploymentId, p.subjectEmploymentId),
    inArray(reportingLine.lineType, p.kind === 'lm' ? ['administrative'] : [...MATRIX_TYPES]),
    isNull(reportingLine.supersededAt), lte(reportingLine.validFrom, today),
    or(isNull(reportingLine.validTo), gt(reportingLine.validTo, today)),
  )).orderBy(asc(reportingLine.validFrom));
  if (rows.length > 1) throw Error('This person has more than one matrix manager. Change them in Personnel.');
  return rows[0] ?? null;
}

/** With no current line manager, the one whose leaving ended the line: their open assessments follow the change. */
async function formerLineManagerTx(tx: Tx, subjectEmploymentId: string): Promise<string | null> {
  const [row] = await tx.execute<{ id: string }>(sql`select former_manager_id as id from app.onehr_needs_line_manager()
    where employment_id = ${subjectEmploymentId}::uuid`);
  return row?.id ?? null;
}

function refuseChange(p: z.infer<typeof changeSchema>, current: string | null) {
  const what = p.kind === 'lm' ? 'line manager' : 'matrix manager';
  if (p.managerEmploymentId === p.subjectEmploymentId) throw Error(`A person can't be their own ${what}.`);
  if (p.managerEmploymentId === current) throw Error(`That person is already the ${what}.`);
}

/** The current holder, shown before anything is picked. */
export async function readPersonLine(ctx: SessionContext, raw: unknown) {
  const p = personLineSchema.parse(raw);
  return withPerformanceTenant(ctx, async (tx) => {
    await requireLineAdmin(tx, ctx, p.subjectEmploymentId);
    const current = await currentLineTx(tx, p);
    return { managerEmploymentId: current?.managerEmploymentId ?? null, name: current?.name ?? null };
  });
}

/** The dry run: who leaves, what moves and what stays. Writes nothing; loops are refused again by the write itself. */
export async function previewPersonLine(ctx: SessionContext, raw: unknown) {
  const p = changeSchema.parse(raw);
  return withPerformanceTenant(ctx, async (tx) => {
    await requireLineAdmin(tx, ctx, p.subjectEmploymentId);
    const current = await currentLineTx(tx, p);
    const from = current?.managerEmploymentId ?? null;
    refuseChange(p, from);
    const old = from ?? (p.kind === 'lm' ? await formerLineManagerTx(tx, p.subjectEmploymentId) : null);
    const follow: LineReviewFollow = p.kind === 'lm'
      ? await followLineManagerReviewsTx(tx, ctx, { employmentId: p.subjectEmploymentId, from: old, to: p.managerEmploymentId }, true)
      : { moves: [], stays: [] };
    return { currentManagerEmploymentId: from, currentName: current?.name ?? null, ...follow };
  });
}

export async function applyPersonLine(ctx: SessionContext, raw: unknown) {
  const p = applySchema.parse(raw);
  return withPerformanceTenant(ctx, async (tx) => {
    await lockAccessConfigurationTx(tx, ctx.tenantId);
    await requireLineAdmin(tx, ctx, p.subjectEmploymentId);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`onehr-line:${ctx.tenantId}:${p.subjectEmploymentId}`}, 0))`);
    const current = await currentLineTx(tx, p);
    const from = current?.managerEmploymentId ?? null;
    if (from !== p.expectedManagerEmploymentId) throw Error('The manager changed after this page opened. Reload and try again.');
    refuseChange(p, from);
    // Read before the write: the new line takes the person off the needs-a-manager list.
    const old = from ?? (p.kind === 'lm' ? await formerLineManagerTx(tx, p.subjectEmploymentId) : null);
    const today = todayInKualaLumpur();
    if (p.kind === 'lm') {
      await createMovementEventSharedTx(tx, ctx, {
        employmentId: p.subjectEmploymentId, managerEmploymentId: p.managerEmploymentId,
        effectiveDate: today, remarks: p.reason, kind: 'reportingLineChange',
      });
    } else {
      await setReportingLine(ctx, {
        subordinateEmploymentId: p.subjectEmploymentId, managerEmploymentId: p.managerEmploymentId,
        lineType: current?.lineType ?? 'functional', validFrom: today,
      }, tx);
    }
    // A matrix manager is not a line in OneHR (LINE_KINDS): nothing stored follows it, so KPI moderators stay.
    const moved: string[] = await lineChanged({ tx, ctx }, [{ uid: p.subjectEmploymentId, kind: p.kind, old, new: p.managerEmploymentId }], [openReviewFollower]);
    await appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: p.subjectEmploymentId, eventType: 'onehr.person-line-changed',
      actor: actorOf(ctx), payload: { kind: p.kind, fromEmploymentId: from, toEmploymentId: p.managerEmploymentId, reason: p.reason },
    });
    return { moved: moved.length };
  });
}

/** The follower for copied reviewers, run by the one line hook. */
const openReviewFollower: LineFollower<{ tx: Tx; ctx: SessionContext }> = {
  name: 'open-assessment-reviewer',
  plan: () => ({ lines: [], stays: [] }),
  async apply({ tx, ctx }, batch) {
    const moved: string[] = [];
    for (const c of batch.changes) {
      if (c.kind !== 'lm' || !c.new) continue;
      const follow = await followLineManagerReviewsTx(tx, ctx, { employmentId: c.uid, from: c.old ?? null, to: c.new }, false);
      moved.push(...follow.moves);
    }
    return moved;
  },
};
