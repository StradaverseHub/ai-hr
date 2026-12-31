/**
 * Board dea9ee30: the Automatic Entitlement Scheduler, on top of the leave types and days of test/helpers/leave-earning-world.ts.
 * A test says on which Malaysian day and minute something happens, 'YYYY-MM-DDTHH:MM'. The database's own clock is the real one,
 * so `schedule` dates the saved settings itself and `abandon` makes a running record old. All names are invented.
 */
import { asc, eq } from 'drizzle-orm';
import { vi } from 'vitest';
import { runDueLeaveSchedules, type ScheduledRunsSummary } from '../../core/leave-entitlement-scheduler';
import { saveLeaveTypeSchedule, type LeaveTypeScheduleSettings } from '../../core/leave-type-schedule';
import * as schema from '../../db/schema';
import { CLAIM_STALE_MINUTES } from '../../lib/leave-schedule';
import { owner, type Base } from '../harness';
import { earningWorld } from './leave-earning-world';

export const moment = (at: string): Date => new Date(`${at}:00+08:00`);

export function scheduleWorld(b: Base) {
  const w = earningWorld(b);
  const runs = () => owner.db.select().from(schema.leaveGenerationRun).where(eq(schema.leaveGenerationRun.executionType, 'scheduler'))
    .orderBy(asc(schema.leaveGenerationRun.slotAt), asc(schema.leaveGenerationRun.employeeGroup));
  return {
    ...w,
    /** HR saves the section, both groups on at 12:00 AM unless said otherwise. The settings count from `since`; a group that stays on
     *  keeps the moment it was turned on. */
    schedule: async (leaveTypeId: string, since: string, over: Partial<LeaveTypeScheduleSettings> = {}) => {
      const [was] = await owner.client<{ existing: string | null; joiners: string | null }[]>`select existing_since::text as existing, new_joiners_since::text as joiners
        from leave_type_schedule where leave_type_id = ${leaveTypeId}::uuid`;
      await saveLeaveTypeSchedule(w.ctx, { leaveTypeId, enabled: true, hour: 0, existing: true, newJoiners: true, ...over });
      const at = moment(since).toISOString();
      await owner.client`update leave_type_schedule set saved_at = ${at}::timestamptz,
        existing_since = case when existing_since is null then null when existing_since::text = ${was?.existing ?? ''} then existing_since else ${at}::timestamptz end,
        new_joiners_since = case when new_joiners_since is null then null when new_joiners_since::text = ${was?.joiners ?? ''} then new_joiners_since else ${at}::timestamptz end
        where leave_type_id = ${leaveTypeId}::uuid`;
    },
    /** The scheduler looks, once. A look answers for every tenant; a tenant whose run could not be made fails the test. */
    look: (at: string): Promise<ScheduledRunsSummary> => w.on(at.slice(0, 10), async () => {
      const now = moment(at);
      vi.setSystemTime(now);
      const summary = await runDueLeaveSchedules(owner.db, { now });
      for (const { error } of summary.errors) throw error;
      return summary;
    }),
    runs,
    /** What HR reads of each automatic run, oldest first. */
    records: async () => (await runs()).map((r) => `${r.slotAt!.toISOString()} ${r.employeeGroup} ${r.status} ${r.employeesPassed}/${r.employeesFailed}/${r.employeesErrored}`),
    /** The worker that held this run died, longer ago than a take-over waits. */
    abandon: (runId: string) => owner.client`update leave_generation_run set status = 'running', finished_at = null,
      heartbeat_at = now() - make_interval(mins => ${CLAIM_STALE_MINUTES + 1}), claim_token = coalesce(claim_token, gen_random_uuid()) where id = ${runId}::uuid`,
    /** Every ledger row of the tenant, in words that are the same in another database. */
    ledger: async () => (await owner.client<{ line: string }[]>`select concat_ws(' | ', p.full_name, e.hired_on, t.code, l.entry_type, l.days, l.effective_on, coalesce(l.reason, '')) as line
      from leave_ledger l join employment e on e.id = l.employment_id join person p on p.id = e.person_id join leave_type t on t.id = l.leave_type_id
      where l.tenant_id = ${b.tenantId}::uuid`).map((r) => r.line).sort(),
  };
}
export type ScheduleWorld = ReturnType<typeof scheduleWorld>;
