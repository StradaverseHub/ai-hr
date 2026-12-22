/**
 * Board cd72cebb — which employees a shift's sources could name, as one SQL fragment shared by the Auto Pre-Planned Overtime
 * job and the overtime window check. A superset on purpose: which shift a date really has is answered by the schedule owner
 * (core/attendance.ts resolvedScheduleForTx), never here.
 */
import { sql, type SQL } from 'drizzle-orm';

export const uuidArray = (ids: readonly string[]): SQL => sql`${`{${ids.join(',')}}`}::uuid[]`;

/**
 * Two CTEs ending in `asked(id)`: every employment whose default shift, dated arrangement, roster, day adjustment or rotation
 * could put it on one of `shiftIds` in the window. A rotation counts for its own Schedule Group and for employees who have no
 * group of their own (their shift names it).
 */
export const employeesOnShiftsCte = (tenantId: string, shiftIds: readonly string[], window: { from: string; to: string }): SQL => sql`
    rotating as (select distinct r.rule_id from public.attendance_rotation r where r.tenant_id=${tenantId}::uuid and r.allowed_shift_ids && ${uuidArray(shiftIds)}),
    asked(id) as (
      select e.id from public.employment e where e.tenant_id=${tenantId}::uuid and (e.default_shift_id=any(${uuidArray(shiftIds)})
        or e.attendance_rule_id in (select rule_id from rotating) or (e.attendance_rule_id is null and exists(select 1 from rotating)))
      union select a.employment_id from public.employment_shift_arrangement a where a.tenant_id=${tenantId}::uuid and a.superseded_at is null
        and a.shift_id=any(${uuidArray(shiftIds)}) and a.valid_from<=${window.to}::date and (a.valid_to is null or a.valid_to>=${window.from}::date)
      union select r.employment_id from public.roster_assignment r where r.tenant_id=${tenantId}::uuid and r.shift_id=any(${uuidArray(shiftIds)})
        and r.shift_date between ${window.from}::date and ${window.to}::date
      union select d.employment_id from public.attendance_day_adjustment d where d.tenant_id=${tenantId}::uuid and d.shift_id=any(${uuidArray(shiftIds)})
        and d.attendance_date between ${window.from}::date and ${window.to}::date
    )`;
