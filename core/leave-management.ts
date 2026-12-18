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
import { appUser, assignment, company, department, employment, entitlementTemplate, jobGrade, leaveAdjustmentBatch, leaveLedger, leaveRequest, leaveType, person, position } from '../db/schema';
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

/** e69ea031 — the most records one Details list shows; one more is read to know there are more. */
export const LEAVE_MANAGEMENT_RECORD_LIMIT = 50;

export type LeaveManagementAdjustmentRecord = {
  effectiveOn: string;
  days: number;
  reason: string | null;
  /** When the row was written (the ledger's own time), and the adjustment action behind it, when there is one. */
  enteredAt: string;
  madeBy: string | null;
  madeAt: string | null;
  reversedBy: string | null;
  reversedAt: string | null;
  /** True when a Leave Adjustments action wrote the row (so who and when are recorded). */
  fromAdjustment: boolean;
  /** 6da9ffc4 — the Leave Adjustments action's id (its reference in Transaction History), or null. */
  batchId: string | null;
};
export type LeaveManagementApplicationRecord = {
  requestId: string;
  startDate: string;
  endDate: string;
  /** Days the application holds, and the days this leave year's ledger debited for it. */
  days: number;
  debited: number;
  status: string;
  /** 6da9ffc4 — the imported leave's own reference, when the application came from an import; else null. */
  externalReference: string | null;
};
export type LeaveManagementDetailRecords = {
  adjustments: LeaveManagementAdjustmentRecord[];
  adjustmentsMore: boolean;
  applications: LeaveManagementApplicationRecord[];
  applicationsMore: boolean;
  /** The winning entitlement table version's own start date, or null when it cannot be named with certainty. */
  tableEffectiveOn: string | null;
};

/**
 * e69ea031 — THE RECORDS BEHIND ONE ROW of the Leave Entitlement Overview: who made each adjustment and when, and the
 * leave applications this leave year's ledger debited, for ONE employee, ONE leave type and ONE leave year
 * ([cycleStart, asOf], the window the row's own breakdown read). Every FIGURE on the Details section still comes from
 * that breakdown; these statements only add what the breakdown does not carry (the actor, the times, the
 * application's dates and status, and the entitlement table version's effective date).
 *
 * Three statements, each bounded (LEAVE_MANAGEMENT_RECORD_LIMIT + 1 rows), for the employee the snapshot admitted
 * (`verifiedInquirySelectionTx`), restricted to the administrator's companies: never a loop, never another person.
 * They run in a SAVEPOINT of the snapshot: if they fail, the answer is null (the Details sections that need them show
 * an error with Retry) and the snapshot, the overview and every figure stay intact. A refused selection still throws.
 *
 * - Adjustments: the ledger's `adjustment` rows of the type whose ledger holds the days (`storyTypeId`: the pool for
 *   a borrower), with the Leave Adjustments action (`leave_adjustment_batch`) that wrote them: its actor, its time,
 *   and its reversal. Actor names are the person on the app user, else null ("Not recorded").
 * - Applications: the leave applications OF THIS ROW'S OWN TYPE whose debits landed in the window (a borrower's
 *   applications debit the pool's ledger), with the days debited in this leave year.
 * - 6da9ffc4: the same two statements also return each adjustment's Leave Adjustments action id and each
 *   application's imported reference (`external_reference`), one more column each, for the drawer's Transaction
 *   History. Still bounded, still the same three statements.
 * - Effective date: entitlement tables are versioned (`valid_from`); the breakdown names the winning table but not
 *   its version, so the version in force at `asOf` is found by leave type and name. Two tables of that name in force
 *   at once ⇒ null: the screen says "Not recorded" rather than pick one.
 */
export async function leaveManagementDetailRecordsTx(
  tx: Tx,
  ctx: SessionContext,
  scope: LeaveInquiryContext,
  query: InquiryQuery,
  p: { leaveTypeId: string; storyTypeId: string; cycleStart: string; asOf: string; tableName: string | null },
): Promise<LeaveManagementDetailRecords | null> {
  const selection = await verifiedInquirySelectionTx(tx, ctx, scope, query);
  try {
    return await tx.transaction((savepoint) => detailRecords(savepoint, selection, p));
  } catch (error) {
    console.error('leave-management detail records', error);
    return null;
  }
}

async function detailRecords(
  tx: Tx,
  selection: { employmentId: string; companyIds: string[] },
  p: { leaveTypeId: string; storyTypeId: string; cycleStart: string; asOf: string; tableName: string | null },
): Promise<LeaveManagementDetailRecords> {
  const limit = LEAVE_MANAGEMENT_RECORD_LIMIT + 1;
  const owned = sql`exists (select 1 from ${employment} e where e.id = ${selection.employmentId}::uuid and ${anyUuid(sql`e.company_id`, selection.companyIds)})`;
  const adjustments = await tx.execute<{
    effectiveOn: string; days: string; reason: string | null; enteredAt: string; madeBy: string | null; madeAt: string | null;
    reversedBy: string | null; reversedAt: string | null; fromAdjustment: boolean; batchId: string | null;
  }>(sql`
    select l.effective_on::text as "effectiveOn", l.days::text as days, l.reason, l.created_at::text as "enteredAt",
      maker.full_name as "madeBy", ab.created_at::text as "madeAt", reverser.full_name as "reversedBy", ab.reversed_at::text as "reversedAt",
      (ab.id is not null) as "fromAdjustment", ab.id as "batchId"
    from ${leaveLedger} l
    left join ${leaveAdjustmentBatch} ab on ab.id = l.adjustment_batch_id
    left join ${appUser} mu on mu.id = ab.actor_user_id
    left join ${person} maker on maker.id = mu.person_id
    left join ${appUser} ru on ru.id = ab.reversed_by_user_id
    left join ${person} reverser on reverser.id = ru.person_id
    where l.employment_id = ${selection.employmentId}::uuid and l.leave_type_id = ${p.storyTypeId}::uuid and l.entry_type = 'adjustment'
      and l.effective_on >= ${p.cycleStart}::date and l.effective_on <= ${p.asOf}::date and ${owned}
    order by l.effective_on, l.created_at, l.id
    limit ${limit}
  `);
  const applications = await tx.execute<{
    requestId: string; startDate: string; endDate: string; days: string; debited: string; status: string; externalReference: string | null;
  }>(sql`
    select r.id as "requestId", r.start_date::text as "startDate", r.end_date::text as "endDate", r.days::text as days,
      (-sum(l.days))::text as debited, r.status::text as status, r.external_reference as "externalReference"
    from ${leaveLedger} l
    inner join ${leaveRequest} r on r.id = l.source_request_id
    where l.employment_id = ${selection.employmentId}::uuid and l.leave_type_id = ${p.storyTypeId}::uuid and l.entry_type = 'debit'
      and l.effective_on >= ${p.cycleStart}::date and l.effective_on <= ${p.asOf}::date
      and r.leave_type_id = ${p.leaveTypeId}::uuid and ${owned}
    group by r.id, r.start_date, r.end_date, r.days, r.status, r.external_reference
    order by r.start_date, r.id
    limit ${limit}
  `);
  let tableEffectiveOn: string | null = null;
  if (p.tableName) {
    const versions = await tx.execute<{ validFrom: string }>(sql`
      select t.valid_from::text as "validFrom" from ${entitlementTemplate} t
      where t.leave_type_id = ${p.storyTypeId}::uuid and t.name = ${p.tableName}
        and t.valid_from <= ${p.asOf}::date and (t.valid_to is null or t.valid_to > ${p.asOf}::date)
      limit 2
    `);
    tableEffectiveOn = versions.length === 1 ? versions[0].validFrom : null;
  }
  return {
    adjustments: adjustments.slice(0, LEAVE_MANAGEMENT_RECORD_LIMIT).map((r) => ({ ...r, days: Number(r.days) })),
    adjustmentsMore: adjustments.length > LEAVE_MANAGEMENT_RECORD_LIMIT,
    applications: applications.slice(0, LEAVE_MANAGEMENT_RECORD_LIMIT).map((r) => ({ ...r, days: Number(r.days), debited: Number(r.debited) })),
    applicationsMore: applications.length > LEAVE_MANAGEMENT_RECORD_LIMIT,
    tableEffectiveOn,
  };
}
