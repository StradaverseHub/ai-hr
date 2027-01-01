/**
 * The Year-End screens' way to the one part-dates reader (cycle-window-service). It works out no date itself: it finds
 * the running performance cycle that is this Year-End cycle and asks there. No such cycle, or two, and the answer is
 * NO_DATES, so nothing can be changed.
 */
import { and, eq, inArray } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../../db/client';
import { onehrCycle, reviewCycle } from '../../../db/schema';
import { partWindows } from './cycle-window-service';
import type { PartWindow } from './cycle-window-model';
import { policySchema, type WindowCell } from './model';

export const NO_DATES = "This part can't be changed yet: its dates aren't set up here.";

/** The Year-End cycle as stored: half 1 is Mid-Year, 2 is Year-End. An Early Year (0) has no calibration dates. */
export interface YearendCycleRef { year: number | null; half: number | null }
const KIND: Record<number, string> = { 1: 'mid_year', 2: 'year_end' };

/** The one running performance cycle of the same kind whose period ends in the same year, or null. */
export async function performanceCycleOf(tx: Tx, session: SessionContext, cycle: YearendCycleRef): Promise<string | null> {
  const kind = cycle.half === null ? undefined : KIND[cycle.half];
  if (!kind || cycle.year === null) return null;
  const rows = await tx.select({ id: reviewCycle.id, end: reviewCycle.periodEnd, policy: onehrCycle.policy })
    .from(onehrCycle).innerJoin(reviewCycle, eq(reviewCycle.id, onehrCycle.cycleId))
    .where(and(eq(reviewCycle.tenantId, session.tenantId), inArray(reviewCycle.status, ['open', 'calibration'])));
  const same = rows.filter((r) => String(r.end).slice(0, 4) === String(cycle.year) && policySchema.parse(r.policy).kind === kind);
  return same.length === 1 ? same[0].id : null;
}

export interface YearendPartDates {
  window(cell: WindowCell): Promise<PartWindow | null>;
  /** Why this viewer can't change the part now, or null. */
  refusal(cell: WindowCell): Promise<string | null>;
  /** True only when a late pass or a reopen holds a closed part open for this viewer. */
  late(cell: WindowCell): Promise<boolean>;
}

/** One viewer's answers. `employeeNo` is null for a super admin with no record: they get the cycle's own dates. */
export function yearendPartDates(tx: Tx, session: SessionContext, cycle: YearendCycleRef, employeeNo: string | null): YearendPartDates {
  let found: Promise<string | null> | undefined;
  const seen = new Map<WindowCell, Promise<PartWindow | null>>();
  const read = async (cell: WindowCell): Promise<PartWindow | null> => {
    const cycleId = await (found ??= performanceCycleOf(tx, session, cycle));
    if (!cycleId) return null;
    const people = employeeNo === null ? [] : [{ employeeNo }];
    return (await partWindows(tx, session, cycleId, cell, people))(people[0] ?? '');
  };
  const window = (cell: WindowCell) => {
    const had = seen.get(cell);
    if (had) return had;
    const asked = read(cell);
    seen.set(cell, asked);
    return asked;
  };
  return {
    window,
    refusal: async (cell) => {
      const w = await window(cell);
      if (!w || w.state === 'not_dated') return NO_DATES;
      if (w.canAct) return null;
      return w.state === 'not_open' ? "This step isn't open yet." : 'This step is closed.';
    },
    late: async (cell) => {
      const w = await window(cell);
      return !!w?.canAct && (w.openUntil !== undefined || w.again === true);
    },
  };
}
