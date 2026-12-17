/**
 * 73772a36 — LEAVE MANAGEMENT (Leave > Settings > Leave Management): the selected employee's profile header.
 *
 * Read-only. Every read here runs inside the Leave Inquiry snapshot (`leaveInquirySnapshot`, core/leave-inquiry.ts)
 * and starts from `verifiedInquirySelectionTx`, so it can only describe the one employee that snapshot admitted for
 * this administrator's companies: the same population, scope and refusal as Employee Balances. Nothing is written.
 *
 * The header is ONE statement for ONE employment (no per-company or per-row read): name, Employee ID, company, and
 * the department and position of the assignment in force on the HR date (lib/hr-date.ts, passed in as `today`), the
 * employment's job grade, and the lifecycle dates the shared status owner (core/employment-status.ts) derives the
 * detailed Employment Status from — the same derivation the People list uses, never a second one.
 * Substrate: read-only, no DomainEvent. // substrate: read-only, no event
 */
import { sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../db/client';
import { anyUuid } from '../db/sql-arrays';
import { assignment, company, department, employment, jobGrade, leaveType, person, position } from '../db/schema';
import { deriveEmploymentStatus, type EmploymentStatus } from './employment-status';
import { resolveLeaveYearCycle } from './leave';
import { verifiedInquirySelectionTx, type LeaveInquiryContext } from './leave-inquiry';
import { InquiryQueryError, type InquiryQuery } from '../lib/leave-inquiry-query';

export type LeaveManagementHeader = {
  employmentId: string;
  name: string;
  employeeCode: string | null;
  company: string;
  department: string | null;
  position: string | null;
  grade: string | null;
  status: EmploymentStatus;
};

type HeaderRow = {
  employmentId: string; name: string; employeeCode: string | null; company: string;
  department: string | null; position: string | null; grade: string | null;
  hiredOn: string | null; confirmationDate: string | null; finalConfirmationDate: string | null;
  probationEndDate: string | null; provisionalEndOn: string | null; resignationDate: string | null;
  lastWorkingDate: string | null; terminatedOn: string | null; blacklistedAt: string | null;
};

/** The selected employee's header, as of `today` (the HR date). Refuses a scope this module did not admit. */
export async function leaveManagementHeaderTx(
  tx: Tx,
  ctx: SessionContext,
  scope: LeaveInquiryContext,
  query: InquiryQuery,
  today: string,
): Promise<LeaveManagementHeader> {
  const selection = await verifiedInquirySelectionTx(tx, ctx, scope, query);
  // The assignment in force on `today` (valid_to is exclusive); failing that the latest one that has started, and
  // failing that the earliest future one — so a leaver or a future joiner still shows where they sit.
  const [row] = await tx.execute<HeaderRow>(sql`
    select ${employment.id} as "employmentId", ${person.fullName} as name, ${employment.employeeCode} as "employeeCode",
      ${company.legalName} as company, ${department.name} as department, ${position.title} as position, ${jobGrade.name} as grade,
      ${employment.hiredOn}::text as "hiredOn", ${employment.confirmationDate}::text as "confirmationDate",
      ${employment.finalConfirmationDate}::text as "finalConfirmationDate", ${employment.probationEndDate}::text as "probationEndDate",
      ${employment.provisionalEndOn}::text as "provisionalEndOn", ${employment.resignationDate}::text as "resignationDate",
      ${employment.lastWorkingDate}::text as "lastWorkingDate", ${employment.terminatedOn}::text as "terminatedOn",
      ${employment.blacklistedAt}::text as "blacklistedAt"
    from ${employment}
    inner join ${person} on ${person.id} = ${employment.personId}
    inner join ${company} on ${company.id} = ${employment.companyId}
    left join lateral (
      select a.department_id, a.position_id from ${assignment} a
      where a.employment_id = ${employment.id} and a.superseded_at is null
      order by (a.valid_from <= ${today}::date and (a.valid_to is null or a.valid_to > ${today}::date)) desc,
        (a.valid_from <= ${today}::date) desc,
        case when a.valid_from <= ${today}::date then a.valid_from end desc nulls last,
        a.valid_from asc
      limit 1
    ) cur on true
    left join ${department} on ${department.id} = cur.department_id
    left join ${position} on ${position.id} = cur.position_id
    left join ${jobGrade} on ${jobGrade.id} = ${employment.gradeId}
    where ${employment.id} = ${selection.employmentId}::uuid and ${anyUuid(employment.companyId, selection.companyIds)}
  `);
  if (!row) throw new InquiryQueryError('Employee is unavailable in the selected companies');
  return {
    employmentId: row.employmentId,
    name: row.name,
    employeeCode: row.employeeCode,
    company: row.company,
    department: row.department,
    position: row.position,
    grade: row.grade,
    status: deriveEmploymentStatus(
      {
        hiredOn: row.hiredOn,
        confirmationDate: row.confirmationDate,
        finalConfirmationDate: row.finalConfirmationDate,
        probationEndDate: row.probationEndDate,
        provisionalEndOn: row.provisionalEndOn,
        resignationDate: row.resignationDate,
        lastWorkingDate: row.lastWorkingDate,
        terminatedOn: row.terminatedOn,
        blacklistedAt: row.blacklistedAt,
      },
      today,
    ),
  };
}

/**
 * faec69d3 — WHAT THE LEAVE YEAR SELECTOR NEEDS for the selected employee: the join date and, for each leave type the
 * overview lists, the leave-year cycle it runs on (`resolveLeaveYearCycle`: the type's own override, else the
 * company's cycle — the one resolver My Leave and the engine use). ONE statement for ONE employment, under the same
 * verified selection as the header. The years themselves come from My Leave's `offeredLeaveYears`; nothing here
 * decides a year.
 */
export async function leaveManagementYearInputsTx(
  tx: Tx,
  ctx: SessionContext,
  scope: LeaveInquiryContext,
  query: InquiryQuery,
  leaveTypeIds: readonly string[],
): Promise<{ hiredOn: string | null; cycleByType: Map<string, string | null | undefined> }> {
  const selection = await verifiedInquirySelectionTx(tx, ctx, scope, query);
  const ids = [...new Set(leaveTypeIds)];
  const [row] = await tx.execute<{ hiredOn: string | null; companyCycle: string | null; overrides: Record<string, string | null> | null }>(sql`
    select ${employment.hiredOn}::text as "hiredOn", ${company.leaveCycle} as "companyCycle",
      (select coalesce(jsonb_object_agg(lt.id, lt.year_cycle_override), '{}'::jsonb)
         from ${leaveType} lt where ${anyUuid(sql`lt.id`, ids)}) as overrides
    from ${employment}
    inner join ${company} on ${company.id} = ${employment.companyId}
    where ${employment.id} = ${selection.employmentId}::uuid and ${anyUuid(employment.companyId, selection.companyIds)}
  `);
  if (!row) throw new InquiryQueryError('Employee is unavailable in the selected companies');
  const overrides = row.overrides ?? {};
  return {
    hiredOn: row.hiredOn,
    cycleByType: new Map(ids.map((id) => [id, resolveLeaveYearCycle(overrides[id], row.companyCycle)])),
  };
}
