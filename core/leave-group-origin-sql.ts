/** SQL projection leaf. No service imports: leave/read/attendance have an existing runtime cycle. */
import {sql,type SQLWrapper} from 'drizzle-orm';
import {leaveRequest} from '../db/schema';

const originSql = (of: { tenantId: SQLWrapper; employmentId: SQLWrapper; parentGroupId: SQLWrapper }) => sql<boolean>`exists (
  select 1 from domain_event el_origin
  where el_origin.tenant_id = ${of.tenantId}
    and el_origin.subject_employment_id = ${of.employmentId}
    and el_origin.aggregate_type = 'leave-request'
    and el_origin.aggregate_id = ${of.parentGroupId}
    and el_origin.event_type = 'leave-request.emergency.submitted'
)`;
/** Recorded purpose, shared by the cancellation guard and UI readers. A group ID alone does not
 * distinguish an EL submission from a partial-cancellation split. Use with unaliased leave_request. */
export const emergencyLeaveGroupOriginSql = originSql(leaveRequest);
/** The same question for a statement that reads leave_request as `lr`. */
export const emergencyLeaveGroupOriginOfLrSql = originSql({
  tenantId: sql.raw('lr.tenant_id'), employmentId: sql.raw('lr.employment_id'), parentGroupId: sql.raw('lr.parent_group_id'),
});

/** Ordinary repeated splits remain eligible. A genuine EL child can have a cancelled sibling after
 * HR withdraws that sibling, so that state alone must never bypass the existing EL exclusion. */
export const cancellationSplitGroupSql = sql<boolean>`(
  ${leaveRequest.parentGroupId} is not null and not ${emergencyLeaveGroupOriginSql}
  and exists (select 1 from leave_request s
    where s.tenant_id = ${leaveRequest.tenantId} and s.employment_id = ${leaveRequest.employmentId}
      and s.parent_group_id = ${leaveRequest.parentGroupId} and s.status = 'cancelled')
)`;

/** The same question for a statement that reads leave_request under an alias. */
export const cancellationSplitGroupOfSql = (alias: string) => {
  const row = { tenantId: sql.raw(`${alias}.tenant_id`), employmentId: sql.raw(`${alias}.employment_id`), parentGroupId: sql.raw(`${alias}.parent_group_id`) };
  return sql<boolean>`(${row.parentGroupId} is not null and not ${originSql(row)}
    and exists (select 1 from leave_request s where s.tenant_id=${row.tenantId} and s.employment_id=${row.employmentId}
      and s.parent_group_id=${row.parentGroupId} and s.status='cancelled'))`;
};
