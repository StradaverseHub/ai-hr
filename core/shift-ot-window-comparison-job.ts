/**
 * Board cd72cebb, Stage 1 — the check HR reads before a shift's overtime time windows stop applying, on the shared bulk-job
 * kernel (kind 'shift_ot_window_comparison', migration 10440, default lane). Read-only for attendance and pay: it writes only
 * its own report (core/shift-ot-window-retirement.ts).
 *
 * Preparation names every employee with a worked working day on the shift in the last three closed payroll months of any
 * company. Each step takes one of them: the days those closed runs paid are worked out again without the windows
 * (packs/attendance/shift-window-comparison.ts) and compared with what was recorded. A step takes no exclusive lock, so
 * clocking, payroll and settings carry on. The report counts only once every employee is in it: one that could not be compared
 * fails the job and leaves the report unfinished, and unfinished windows cannot be ended.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../db/client';
import { shiftOtWindowComparison, shiftOtWindowComparisonLine } from '../db/schema';
import { SHIFT_WINDOW_COMPARISON_JOB, shiftWindowMonth } from '../lib/shift-ot-window-retirement';
import { compareShiftWindowDaysTx } from '../packs/attendance/service';
import { closedBatchesCoveringAttendanceDates } from '../packs/payroll/service';
import type { BulkJobRow } from './bulk-job';
import type { BulkJobHandler, BulkJobPrepared, BulkJobRefused, BulkJobStepOutcome } from './bulk-job-worker';
import { provenCompanyDatesTx } from './employment-company';
import { withAttendanceTenant } from './module-gate';
import { employeesOnShiftsCte } from './shift-employees';
import { ShiftWindowRetirementRefused, assertShiftWindowPayrollTx, mayEndShiftWindows, shiftWindowSettingsTx, type ShiftWindowSettings } from './shift-ot-window-retirement';

export type ShiftWindowComparisonInput = { shiftId: string; comparisonId: string };
type Step = { employmentId: string; code: string | null };
type Months = ShiftWindowSettings['months'];
/** `shiftId` is repeated here: the kernel clears a finished job's input and keeps its plan. */
type Plan = { shiftId: string; months: Months; digest: string };
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const REFUSED = 'This check can no longer run for this shift. Open the shift and start it again.';

function inputOf(job: BulkJobRow): ShiftWindowComparisonInput {
  const input = job.input as ShiftWindowComparisonInput | null;
  if (!input || !UUID.test(input.shiftId) || !UUID.test(input.comparisonId)) throw new Error(REFUSED);
  return input;
}
const label = (tx: Tx, phase: string) => tx.execute(sql`select set_config('application_name',${`aihr-bulk:${SHIFT_WINDOW_COMPARISON_JOB}:${phase}`},true)`);

/** The dates the closed runs of these months can own: a cut-off window starts in the previous calendar month at the earliest
 *  and never ends after its own (core/payroll-closed-runs.ts). Null when no month was ever closed. */
export function closedMonthsRange(months: Months): { from: string; to: string } | null {
  const all = Object.values(months).flat().sort();
  if (!all.length) return null;
  const day = (period: string, monthsLater: number, date: number) => new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)) - 1 + monthsLater, date)).toISOString().slice(0, 10);
  return { from: day(all[0], -1, 1), to: day(all[all.length - 1], 1, 0) };
}

/** A worked (or attested) working day that was recorded on the shift, or whose shift was not recorded: then only for the
 *  employees `asked` names. Windows are never read on another kind of day. */
const candidateDays = (ctx: SessionContext, shiftId: string, range: { from: string; to: string }) => sql`a.tenant_id=${ctx.tenantId}::uuid
  and a.attendance_date between ${range.from}::date and ${range.to}::date and (a.day_type is null or a.day_type='workday')
  and (a.check_in_at is not null or a.attested_work_correction_id is not null)
  and (a.calc_trace->'schedule'->>'shiftId'=${shiftId} or (a.calc_trace->'schedule'->>'shiftId' is null and a.employment_id in (select id from asked)))`;

async function nominateTx(tx: Tx, ctx: SessionContext, shiftId: string, months: Months): Promise<Step[]> {
  const range = closedMonthsRange(months);
  if (!range) return [];
  const rows = await tx.execute<{ employment_id: string; employee_code: string | null }>(sql`with ${employeesOnShiftsCte(ctx.tenantId, [shiftId], range)}
    select e.id as employment_id,e.employee_code from public.employment e where e.tenant_id=${ctx.tenantId}::uuid
      and e.id in (select a.employment_id from public.attendance a where ${candidateDays(ctx, shiftId, range)}) order by e.id`);
  return rows.map((row) => ({ employmentId: row.employment_id, code: row.employee_code }));
}

/** The employee's candidate days that a closed run of the compared months paid, by month. */
async function closedDaysTx(tx: Tx, ctx: SessionContext, p: { employmentId: string; shiftId: string; months: Months }): Promise<Map<string, string>> {
  const range = closedMonthsRange(p.months), owned = new Map<string, string>();
  if (!range) return owned;
  const rows = await tx.execute<{ date: string }>(sql`with asked(id) as (select ${p.employmentId}::uuid)
    select a.attendance_date::text as date from public.attendance a where a.employment_id=${p.employmentId}::uuid and ${candidateDays(ctx, p.shiftId, range)} order by 1`);
  const entries = rows.map((row) => ({ employmentId: p.employmentId, date: row.date }));
  const companies = await provenCompanyDatesTx(tx, entries), byCompany = new Map<string, typeof entries>();
  for (const entry of entries) {
    const companyId = companies.get(`${entry.employmentId}|${entry.date}`)?.companyId;
    if (companyId && p.months[companyId]) byCompany.set(companyId, [...(byCompany.get(companyId) ?? []), entry]);
  }
  // The employers of one employee: one in practice, two after a transfer.
  for (const [companyId, days] of byCompany) for (const run of await closedBatchesCoveringAttendanceDates(tx, { companyId, entries: days })) {
    if (p.months[companyId].includes(run.payPeriod)) for (const entry of run.entries) if (!owned.has(entry.date)) owned.set(entry.date, run.payPeriod);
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
        const steps = await nominateTx(tx, ctx, input.shiftId, settings.months);
        return { steps: steps.map((payload, index) => ({ kind: 'employee', rowNum: index + 1, payload })), plan: { shiftId: input.shiftId, months: settings.months, digest: settings.digest } satisfies Plan, counters: { employees: steps.length } };
      });
    } catch (error) {
      if (error instanceof ShiftWindowRetirementRefused) return refused;
      throw error;
    }
  },
  /** The unfinished report is created with the steps that will fill it. */
  async commitPrepareTx(tx, ctx, job, prepared) {
    if ('refused' in prepared) return;
    const input = inputOf(job), plan = prepared.plan as Plan;
    await tx.insert(shiftOtWindowComparison).values({ id: input.comparisonId, tenantId: ctx.tenantId, shiftId: input.shiftId, bulkJobId: job.id, months: plan.months, settingsDigest: plan.digest, createdByUserId: ctx.userId! });
  },
  /** Asked again for every chunk: without it a company's closed months would look empty, not equal. */
  async beginChunkTx(tx, ctx) {
    if (!mayEndShiftWindows(ctx)) throw new Error(REFUSED);
    await assertShiftWindowPayrollTx(tx, ctx);
  },
  async applyStepTx(tx, ctx, job, step): Promise<BulkJobStepOutcome> {
    const input = inputOf(job), { employmentId } = step.payload, { months } = job.plan as Plan;
    const owned = await closedDaysTx(tx, ctx, { employmentId, shiftId: input.shiftId, months });
    const compared = await compareShiftWindowDaysTx(tx, ctx, { employmentId, shiftId: input.shiftId, dates: [...owned.keys()] });
    const byMonth = new Map<string, typeof compared>();
    for (const day of compared) { const month = owned.get(day.date)!; byMonth.set(month, [...(byMonth.get(month) ?? []), day]); }
    const lines = [...byMonth].map(([month, days]) => ({ comparisonId: input.comparisonId, employmentId, month: `${month}-01`, tenantId: ctx.tenantId, ...shiftWindowMonth(days) }));
    if (lines.length) await tx.insert(shiftOtWindowComparisonLine).values(lines);
    return { counters: { days: compared.length, ...(lines.some((line) => line.daysDiffering > 0) ? { differing: 1 } : {}) } };
  },
  async finalize(ctx, job, unit) {
    const input = inputOf(job);
    return withAttendanceTenant(ctx, async (tx) => {
      await label(tx, 'finalize');
      await unit.fenceTx(tx);
      const [left] = await tx.execute<{ n: number }>(sql`select count(*)::int as n from bulk_job_step where job_id=${job.id}::uuid and state<>'applied'`);
      if (left.n) throw new Error('Some employees could not be compared, so this check has no result. Start it again.');
      const c = shiftOtWindowComparison;
      await tx.update(c).set({ completedAt: sql`now()` }).where(and(eq(c.id, input.comparisonId), isNull(c.completedAt)));
      // Read back: a finalize repeated after a lost lease finds the report already finished.
      const [done] = await tx.select({ completedAt: c.completedAt }).from(c).where(eq(c.id, input.comparisonId)).limit(1);
      if (!done?.completedAt) throw new Error('This check could not be finished. Start it again.');
      return { result: { comparisonId: input.comparisonId, shiftId: input.shiftId } };
    });
  },
};
