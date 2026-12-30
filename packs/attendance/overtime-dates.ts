/**
 * 08baa4ba · WHAT ATTENDANCE HOLDS FOR A LIST OF DATES OF ONE EMPLOYEE, IN ONE STATEMENT: the day's two clock times, and whether
 * overtime stands behind it. For a caller that must know IF there is overtime, not what it is worth: HR's Add Replacement Credit,
 * where the credit takes the place of that date's overtime pay.
 *
 * THREE ANSWERS, NOT TWO. `unknown` is a date handed to an overtime calculation that did not work it out, or whose result is out of
 * date: it is never told as "none". A date with no attendance row has none.
 *
 * The figure follows lib/overtime-records.ts `formulaOvertimeRecord`: a calculation is the overtime where there is one, and the
 * minutes on the attendance row otherwise. Row security decides what the caller sees; this resolves no policy and writes nothing.
 */
import { sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../db/client';
import { isCalendarDate } from '../../lib/calendar-date';
import { isStorageReadFailure, pgSqlState } from '../../lib/db-error';

export type OvertimeOnDate = {
  /** The first clock-in and the last clock-out, as the attendance row keeps them. */
  clockIn: string | null;
  clockOut: string | null;
  overtime: 'none' | 'recorded' | 'unknown';
  /** The recorded overtime, whole minutes. 0 when there is none, null when it is unknown. */
  minutes: number | null;
  /** Reserved for a payroll run. */
  claimedForPay: boolean;
  /** The calendar dates the overtime may fall on, this date included: work past midnight belongs to the date it started on, and is
   *  counted on the days it ran into. */
  dates: string[];
};

type Row = {
  date: string;
  clock_in: string | null;
  clock_out: string | null;
  ot_minutes: number | null;
  marker: string | null;
  marker_calculation: string | null;
  current_calculation: string | null;
  calculation: string | null;
  duration_outcome: 'ready' | 'ineligible' | 'refused' | null;
  numerator: string | null;
  denominator: string | null;
  settlement: 'cash' | 'toil' | null;
  part_count: number | null;
  parts: string[] | null;
};

type Question = { employmentId: string; dates: readonly string[] };

/**
 * Every date asked for is answered, in the order asked; null is a date whose attendance could not be READ. A refusal (no
 * permission, a rule) is not that, and is thrown.
 *
 * One statement for all dates. Only when a broken record spoils that statement is each date asked by itself, to find the one it is.
 * The caller's transaction goes on after a failed read.
 */
export async function overtimeOnDatesTx(tx: Tx, ctx: SessionContext, p: Question): Promise<Map<string, OvertimeOnDate | null>> {
  const dates = [...new Set(p.dates)];
  if (dates.length === 0) return new Map();
  if (!dates.every(isCalendarDate)) throw new RangeError('Invalid date list');
  const all = await attemptTx(tx, ctx, { ...p, dates });
  if (all.read) return all.read;
  const unread = new Map<string, OvertimeOnDate | null>(dates.map((date) => [date, null]));
  if (dates.length === 1 || !/^(22|XX)/.test(all.state)) return unread;
  for (const date of dates) unread.set(date, (await attemptTx(tx, ctx, { ...p, dates: [date] })).read?.get(date) ?? null);
  return unread;
}

/** The read in a savepoint of its own. The driver never releases the one it opens for a nested transaction, and what the caller writes
 *  next must belong to its own transaction (core/toil.ts `attendanceUnreadableTx`), so it is released around it here. */
async function attemptTx(tx: Tx, ctx: SessionContext, p: Question): Promise<{ read: Map<string, OvertimeOnDate> } | { read: null; state: string }> {
  await tx.execute(sql`savepoint overtime_on_dates`);
  const answer = await tx
    .transaction((probe) => readTx(probe, ctx, p))
    .then(
      (read) => ({ read }),
      (error: unknown) => {
        if (isStorageReadFailure(error)) return { read: null, state: pgSqlState(error) ?? '' };
        throw error;
      },
    );
  await tx.execute(sql`release savepoint overtime_on_dates`);
  return answer;
}

async function readTx(tx: Tx, ctx: SessionContext, p: Question): Promise<Map<string, OvertimeOnDate>> {
  const { dates } = p;
  const rows = (await tx.execute(sql`
    select wanted.day::text as date, day.check_in_at::text as clock_in, day.check_out_at::text as clock_out, day.ot_minutes,
      day.calc_trace->'overtimePattern'->>'status' as marker, day.calc_trace->'overtimePattern'->>'calculationId' as marker_calculation,
      source.current_calculation_id::text as current_calculation, calculation.id::text as calculation, calculation.duration_outcome,
      calculation.payable_numerator as numerator, calculation.payable_denominator as denominator, settlement.mode as settlement,
      calculation.policy_part_count as part_count,
      (select array_agg(part.calendar_date::text order by part.sequence) from attendance_overtime_policy_part part
        where part.calculation_id = calculation.id) as parts
    from unnest(${`{${dates.join(',')}}`}::date[]) as wanted(day)
    left join attendance day
      on day.tenant_id = ${ctx.tenantId}::uuid and day.employment_id = ${p.employmentId}::uuid and day.attendance_date = wanted.day
    left join attendance_overtime_source source
      on source.tenant_id = ${ctx.tenantId}::uuid and source.employment_id = ${p.employmentId}::uuid and source.attendance_date = wanted.day
    left join attendance_overtime_calculation calculation on calculation.id = source.current_calculation_id
    left join overtime_source_settlement settlement on settlement.source_id = source.id and settlement.released_at is null`)) as unknown as Row[];
  const byDate = new Map(rows.map((row) => [row.date, row]));
  return new Map(dates.map((date) => [date, overtimeOf(date, byDate.get(date)!)]));
}

function overtimeOf(date: string, row: Row): OvertimeOnDate {
  const minutes = recordedMinutes(row);
  return {
    clockIn: row.clock_in,
    clockOut: row.clock_out,
    overtime: minutes === null ? 'unknown' : minutes > 0 ? 'recorded' : 'none',
    minutes,
    claimedForPay: row.settlement === 'cash',
    dates: overtimeDates(date, row),
  };
}

/** The dated parts are payroll evidence, so a caller without payroll rights does not see them. The dates they could be are taken then:
 *  a calculation has a part a day, from the day the work started. */
function overtimeDates(date: string, row: Row): string[] {
  const parts = row.parts ?? [];
  const count = row.part_count ?? 0;
  if (parts.length >= count) return [...new Set([date, ...parts])];
  return Array.from({ length: count }, (_, day) => new Date(Date.parse(`${date}T00:00:00Z`) + day * 86_400_000).toISOString().slice(0, 10));
}

/** Null when the overtime of this date is not known. */
function recordedMinutes(row: Row): number | null {
  // The day was handed to a calculation that did not work it out, or its result is not the one on the day any more.
  if (row.marker !== null && (row.marker !== 'recorded' || row.calculation === null || row.marker_calculation !== row.calculation)) return null;
  // A calculation is there that this reader cannot see.
  if (row.current_calculation !== null && row.calculation === null) return null;
  if (row.calculation === null) return Math.max(0, row.ot_minutes ?? 0);
  if (row.duration_outcome === 'ineligible') return 0;
  const payable = Number(row.numerator) / Number(row.denominator);
  // Any part of a minute is overtime, so it is never rounded down to none.
  return row.duration_outcome === 'ready' && row.numerator !== null && row.denominator !== null && Number.isFinite(payable) ? Math.ceil(payable) : null;
}
