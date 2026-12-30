/**
 * Board 54667f1a, part 1: the leave types and the days the earning tests share, on top of the people of
 * test/helpers/until-month-world.ts. A test says on which Malaysian day something happens (`on`): the application's clock stands on
 * that day, and the ledger rows and the choice of an earning method written then are dated on it too, in the order they were made
 * (the database's own clock is the real one). So no figure depends on the day the test runs. All names are invented.
 */
import { eq, inArray } from 'drizzle-orm';
import { vi } from 'vitest';
import { setLeaveTypeRules } from '../../core/admin';
import { accrueEarnedLeave } from '../../core/leave';
import { previewLeaveGeneration, runLeaveGeneration, type LeaveGenerationRequest } from '../../core/leave-generation';
import { createEntitlementTemplate } from '../../core/entitlement-template';
import * as schema from '../../db/schema';
import { owner, seedEntitlement, type Base } from '../harness';
import { everyone, untilMonthWorld } from './until-month-world';

export const FULL = 'grant_on_hire_prorated';
export const EARNED = ['earned_monthly', 'earned_daily', 'earned_yearly_end'] as const;
type TypeValues = Partial<typeof schema.leaveType.$inferInsert>;
type RulesInput = Partial<Parameters<typeof setLeaveTypeRules>[1]>;

export function earningWorld(b: Base) {
  const w = untilMonthWorld(b);
  let tick = 0;
  const ledgerIds = async () => (await owner.db.select({ id: schema.leaveLedger.id }).from(schema.leaveLedger)).map((r) => r.id);
  const changes = async () => new Map((await owner.db.select({ id: schema.leaveType.id, at: schema.leaveType.earningChangedAt }).from(schema.leaveType)).map((r) => [r.id, r.at?.getTime() ?? null]));

  const on = async <T>(day: string, work: () => Promise<T>): Promise<T> => {
    const rows = new Set(await ledgerIds()), before = await changes();
    const at = new Date(Date.parse(`${day}T12:00:00+08:00`) + 1000 * (tick += 1));
    vi.setSystemTime(at);
    try {
      return await work();
    } finally {
      const added = (await ledgerIds()).filter((id) => !rows.has(id));
      if (added.length) await owner.db.update(schema.leaveLedger).set({ createdAt: at }).where(inArray(schema.leaveLedger.id, added));
      for (const [id, is] of await changes()) if (is !== null && is !== before.get(id)) await owner.db.update(schema.leaveType).set({ earningChangedAt: at }).where(eq(schema.leaveType.id, id));
    }
  };

  return {
    ...w,
    on,
    /** Leave given up front from a table everybody employed has, or from the type's only table (which a leaver keeps). */
    upFrontType: async (code: string, days = 12, values: TypeValues = {}, by: 'rule' | 'sole table' = 'rule') => {
      const id = await w.addType(code, `Fictional ${code} Leave`, { accrualMethod: FULL, ...values });
      const validFrom = '2020-01-01';
      const table = by === 'rule'
        ? await seedEntitlement(w.ctx, { leaveTypeId: id, annualDays: days, validFrom })
        : await createEntitlementTemplate(w.ctx, { leaveTypeId: id, name: `${code} only table`, serviceBands: [{ fromYears: 0, toYears: null, days }], validFrom });
      return { id, lineageId: table.lineageId };
    },
    /** HR chooses a method on the Earning Method card. */
    choose: (day: string, id: string, accrualMethod: string, over: RulesInput = {}) =>
      on(day, () => setLeaveTypeRules(w.ctx, { id, accrualMethod, accrualDay: accrualMethod === 'earned_monthly' ? 1 : null, startEarning: true, ...over })),
    /** Run Earned Accrual, dated `day`. */
    credit: (day: string, over: Partial<Parameters<typeof accrueEarnedLeave>[1]> = {}) => on(day, () => accrueEarnedLeave(w.ctx, { asOf: day, ...over })),
    /** Generate Entitlement for everybody. */
    generate: (day: string, over: Partial<LeaveGenerationRequest> = {}) => on(day, () => runLeaveGeneration(w.ctx, everyone(undefined, { year: Number(day.slice(0, 4)), ...over }))),
    preview: (day: string, over: Partial<LeaveGenerationRequest> = {}) => on(day, () => previewLeaveGeneration(w.ctx, everyone(undefined, { year: Number(day.slice(0, 4)), ...over }))),
  };
}
export type EarningWorld = ReturnType<typeof earningWorld>;

/** The days of a list of "days on date type" rows, and the sum of those of one year. */
export const daysOf = (rows: readonly string[]) => rows.map((r) => Number(r.split(' ')[0]));
export const sumIn = (rows: readonly string[], year: number) => Math.round(rows.filter((r) => r.includes(` on ${year}-`)).reduce((s, r) => s + Number(r.split(' ')[0]), 0) * 100) / 100;
