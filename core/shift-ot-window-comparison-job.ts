/**
 * Board cd72cebb, Stage 1 — the check HR reads before a shift's overtime time windows stop applying, on the shared bulk-job
 * kernel (kind 'shift_ot_window_comparison', migration 10470, default lane). Read-only for attendance and pay: it writes only
 * its own report (core/shift-ot-window-retirement.ts).
 *
 * Preparation counts each company's employees on the shift, also where no payroll month is closed yet, and names every employee
 * with a worked working day on the shift in the last three closed payroll months of any company. Each step takes one of them:
 * the days those closed runs paid are worked out again without the windows (packs/attendance/shift-window-comparison.ts) and
 * compared with what was recorded. A step takes no exclusive lock, so clocking, payroll and settings carry on. The report counts
 * only once every employee is in it: one whose check fails stops the job and the report has no result.
 *
 * The unfinished report is stored when the check is started and keeps the windows from being ended until this job is over, so a
 * job that ends without a result always says so on it (settle, which the kernel repeats until it succeeds).
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../db/client';
import { shiftOtWindowComparison, shiftOtWindowComparisonCompany, shiftOtWindowComparisonLine } from '../db/schema';
import { SHIFT_WINDOW_COMPARISON_JOB, closedMonthsRange, shiftWindowMonth } from '../lib/shift-ot-window-retirement';
import { compareShiftWindowDaysTx } from '../packs/attendance/service';
import { closedBatchesCoveringAttendanceDates } from '../packs/payroll/service';
import type { BulkJobRow } from './bulk-job';
import type { BulkJobHandler, BulkJobPrepared, BulkJobRefused, BulkJobStepOutcome } from './bulk-job-worker';
import { provenCompanyDatesTx } from './employment-company';
import { withAttendanceTenant } from './module-gate';
import { employeesOnShiftsCte } from './shift-employees';
import { ShiftWindowRetirementRefused, assertShiftWindowPayrollTx, employedInWindow, mayEndShiftWindows, shiftPeopleWindow, shiftWindowSettingsTx, type ShiftWindowSettings } from './shift-ot-window-retirement';

export type ShiftWindowComparisonInput = { shiftId: string; comparisonId: string };
type Step = { employmentId: string; code: string | null };
type Months = ShiftWindowSettings['months'];
/** `shiftId` is repeated here: the kernel clears a finished job's input and keeps its plan. `people`: employees on the shift, per
 *  company that has any. */
type Plan = { shiftId: string; months: Months; runIds: string[]; people: Record<string, number>; digest: string };
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const REFUSED = 'This check can no longer run for this shift. Open the shift and start it again.';

function inputOf(job: BulkJobRow): ShiftWindowComparisonInput {
  const input = job.input as ShiftWindowComparisonInput | null;
  if (!input || !UUID.test(input.shiftId) || !UUID.test(input.comparisonId)) throw new Error(REFUSED);
  return input;
}
const label = (tx: Tx, phase: string) => tx.execute(sql`select set_config('application_name',${`aihr-bulk:${SHIFT_WINDOW_COMPARISON_JOB}:${phase}`},true)`);

/** A worked (or attested) working day that was recorded on the shift, or whose shift was not recorded: then only for the
 *  employees `asked` names. Windows are never read on another kind of day. */
const candidateDays = (ctx: SessionContext, shiftId: string) => sql`a.tenant_id=${ctx.tenantId}::uuid and (a.day_type is null or a.day_type='workday')
  and (a.check_in_at is not null or a.attested_work_correction_id is not null)
  and (a.calc_trace->'schedule'->>'shiftId'=${shiftId} or (a.calc_trace->'schedule'->>'shiftId' is null and a.employment_id in (select id from asked)))`;

/** The employees to compare, and how many employees each company has on the shift: those its shifts, rosters and rotations can put
 *  there, and those recorded on it. One statement whatever the number of people. Attendance is read company by company: only for
 *  its own employees (those it has now, and those assigned to it then), only over the dates its own compared months can own, and
 *  only until an employee's first such day. So one company that last closed a payroll long ago does not make the check read years
 *  of everybody's attendance. */
async function nominateTx(tx: Tx, ctx: SessionContext, shiftId: string, months: Months): Promise<{ steps: Step[]; people: Record<string, number> }> {
  const window = shiftPeopleWindow(months), ranges = Object.entries(months).flatMap(([companyId, own]) => { const range = closedMonthsRange({ [companyId]: own }); return range ? [{ companyId, ...range }] : []; });
  const rows = await tx.execute<{ employment_id: string; employee_code: string | null; company_id: string; worked: boolean; employed: boolean }>(sql`with ${employeesOnShiftsCte(ctx.tenantId, [shiftId], window)},
    compared as (select * from jsonb_to_recordset(${JSON.stringify(ranges)}::jsonb) as r("companyId" uuid,"from" date,"to" date)),
    served as (select e.id as employment_id,r."from",r."to" from compared r join public.employment e on e.tenant_id=${ctx.tenantId}::uuid and e.company_id=r."companyId"
      union select s.employment_id,r."from",r."to" from compared r join public.assignment s on s.tenant_id=${ctx.tenantId}::uuid and s.company_id=r."companyId"
        and s.superseded_at is null and s.valid_from<=r."to" and (s.valid_to is null or s.valid_to>r."from")),
    recorded(id) as (select distinct v.employment_id from served v where exists (select 1 from public.attendance a where a.employment_id=v.employment_id
      and a.attendance_date between v."from" and v."to" and ${candidateDays(ctx, shiftId)}))
    select e.id as employment_id,e.employee_code,e.company_id,e.id in (select id from recorded) as worked,${employedInWindow(window)} as employed
    from public.employment e where e.tenant_id=${ctx.tenantId}::uuid and e.id in (select id from asked union select id from recorded) order by e.id`);
  const people: Record<string, number> = {};
  for (const row of rows) if (row.employed || row.worked) people[row.company_id] = (people[row.company_id] ?? 0) + 1;
  return { steps: Array.from(rows).filter((row) => row.worked).map((row) => ({ employmentId: row.employment_id, code: row.employee_code })), people };
}

/** The employee's candidate days that a closed run of the compared months paid overtime for, with that run's company and month. The
 *  day belongs to the month of the overtime cut-off, which may differ from the attendance cut-off. */
async function closedDaysTx(tx: Tx, ctx: SessionContext, p: { employmentId: string; shiftId: string; months: Months; runIds: readonly string[] }): Promise<Map<string, { companyId: string; month: string }>> {
  const range = closedMonthsRange(p.months), owned = new Map<string, { companyId: string; month: string }>();
  if (!range) return owned;
  const rows = await tx.execute<{ date: string }>(sql`with asked(id) as (select ${p.employmentId}::uuid)
    select a.attendance_date::text as date from public.attendance a where a.employment_id=${p.employmentId}::uuid
      and a.attendance_date between ${range.from}::date and ${range.to}::date and ${candidateDays(ctx, p.shiftId)} order by 1`);
  const entries = rows.map((row) => ({ employmentId: p.employmentId, date: row.date }));
  const companies = await provenCompanyDatesTx(tx, entries), byCompany = new Map<string, typeof entries>();
  for (const entry of entries) {
    const companyId = companies.get(`${entry.employmentId}|${entry.date}`)?.companyId;
    if (companyId && p.months[companyId]) byCompany.set(companyId, [...(byCompany.get(companyId) ?? []), entry]);
  }
  const counted = new Set(p.runIds);
  // The employers of one employee: one in practice, two after a transfer.
  for (const [companyId, days] of byCompany) for (const run of await closedBatchesCoveringAttendanceDates(tx, { companyId, entries: days, cutOff: 'overtime' })) {
    if (counted.has(run.batchId) && p.months[companyId].includes(run.payPeriod)) for (const entry of run.entries) if (!owned.has(entry.date)) owned.set(entry.date, { companyId, month: run.payPeriod });
  }
  return owned;
}

export const shiftWindowComparisonJobHandler: BulkJobHandler<Step> = {
  kind: SHIFT_WINDOW_COMPARISON_JOB,
  mode: 'per-step',
  chunkBudgetMs: 100,
  maxStepsPerChunk: 8,
  phaseOf: () => 'employees',
  stepRef: (step) => step.payload.code ?? '',
  async prepare(ctx, job): Promise<BulkJobPrepared | BulkJobRefused> {
    let input: ShiftWindowComparisonInput;
    try { input = inputOf(job); } catch (error) { return { refused: (error as Error).message }; }
    const refused = { refused: REFUSED, plan: { shiftId: input.shiftId } };
    if (!mayEndShiftWindows(ctx)) return refused;
    try {
      return await withAttendanceTenant(ctx, async (tx) => {
        await label(tx, 'prepare');
        await assertShiftWindowPayrollTx(tx, ctx);
        const settings = await shiftWindowSettingsTx(tx, ctx, input.shiftId);
        if (!settings.windows) return refused;
        const { steps, people } = await nominateTx(tx, ctx, input.shiftId, settings.months);
        return { steps: steps.map((payload, index) => ({ kind: 'employee', rowNum: index + 1, payload })), plan: { shiftId: input.shiftId, months: settings.months, runIds: settings.runIds, people, digest: settings.digest } satisfies Plan, counters: { employees: steps.length } };
      });
    } catch (error) {
      if (error instanceof ShiftWindowRetirementRefused) return refused;
      throw error;
    }
  },
  /** The companies, before the steps whose lines name them. */
  async commitPrepareTx(tx, ctx, job, prepared) {
    if ('refused' in prepared) return;
    const { comparisonId } = inputOf(job), { months, people } = prepared.plan as Plan;
    const companies = [...new Set([...Object.keys(months), ...Object.keys(people)])].sort();
    if (companies.length) await tx.insert(shiftOtWindowComparisonCompany).values(companies.map((companyId) => ({ comparisonId, companyId, tenantId: ctx.tenantId, months: months[companyId] ?? [], people: people[companyId] ?? 0 })));
  },
  /** Asked again for every chunk: without it a company's closed months would look empty, not equal. */
  async beginChunkTx(tx, ctx) {
    if (!mayEndShiftWindows(ctx)) throw new Error(REFUSED);
    await assertShiftWindowPayrollTx(tx, ctx);
  },
  async applyStepTx(tx, ctx, job, step): Promise<BulkJobStepOutcome> {
    const input = inputOf(job), { employmentId } = step.payload, { months, runIds } = job.plan as Plan;
    const owned = await closedDaysTx(tx, ctx, { employmentId, shiftId: input.shiftId, months, runIds });
    const compared = await compareShiftWindowDaysTx(tx, ctx, { employmentId, shiftId: input.shiftId, dates: [...owned.keys()] });
    const byMonth = new Map<string, { companyId: string; month: string; days: typeof compared }>();
    for (const day of compared) {
      const { companyId, month } = owned.get(day.date)!, key = `${companyId}|${month}`, held = byMonth.get(key);
      if (held) held.days.push(day);
      else byMonth.set(key, { companyId, month, days: [day] });
    }
    const lines = [...byMonth.values()].map(({ companyId, month, days }) => ({ comparisonId: input.comparisonId, employmentId, companyId, month: `${month}-01`, tenantId: ctx.tenantId, ...shiftWindowMonth(days) }));
    if (lines.length) await tx.insert(shiftOtWindowComparisonLine).values(lines);
    return { counters: { days: lines.reduce((sum, line) => sum + line.daysCompared, 0), ...(lines.some((line) => line.daysDiffering > 0) ? { differing: 1 } : {}) } };
  },
  async finalize(ctx, job, unit) {
    const input = inputOf(job);
    return withAttendanceTenant(ctx, async (tx) => {
      await label(tx, 'finalize');
      await unit.fenceTx(tx);
      const [left] = await tx.execute<{ n: number }>(sql`select count(*)::int as n from bulk_job_step where job_id=${job.id}::uuid and state<>'applied'`);
      if (left.n) throw new Error('Some employees could not be compared, so this check has no result. Start it again.');
      const c = shiftOtWindowComparison;
      await tx.update(c).set({ completedAt: sql`now()`, settingsDigest: (job.plan as Plan).digest }).where(and(eq(c.id, input.comparisonId), isNull(c.completedAt), isNull(c.stoppedAt)));
      // Read back: a finalize repeated after a lost lease finds the report already finished.
      const [done] = await tx.select({ completedAt: c.completedAt }).from(c).where(eq(c.id, input.comparisonId)).limit(1);
      if (!done?.completedAt) throw new Error('This check could not be finished. Start it again.');
      return { result: { comparisonId: input.comparisonId, shiftId: input.shiftId } };
    });
  },
  /** Durable, and also when the person who started it has lost their access: the queue owner writes it. Idempotent. */
  async settle(_ctx, job, unit) {
    if (job.state === 'completed') return;
    await unit.ownerTx((owner) => owner`update public.shift_ot_window_comparison set stopped_at=now() where bulk_job_id=${job.id}::uuid and tenant_id=${job.tenant_id}::uuid
      and completed_at is null and stopped_at is null`);
  },
};
