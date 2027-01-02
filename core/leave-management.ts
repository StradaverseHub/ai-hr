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
import { sql, type SQL } from 'drizzle-orm';
import type { SessionContext, Tx } from '../db/client';
import { anyUuid, uuidArrayParam } from '../db/sql-arrays';
import { jsonRowsSql } from '../db/json-fields';
import { actorDisplayNameSql } from './actor-display-names';
import { assignment, company, department, employment, entitlementTemplate, jobGrade, leaveAdjustmentBatch, leaveApprovalStep, leaveBfImportRun, leaveCancellationRequest, leaveLedger, leaveRequest, leaveType, person, position } from '../db/schema';
import { deriveEmploymentStatus, type EmploymentStatus } from './employment-status';
import {
  A2C_RECALC_REASON_PREFIX, AGED_FORFEIT_REASON, CARRY_FORFEIT_REASON_CAP, CARRY_FORFEIT_REASON_EXPIRY, EVENT_QUOTA_REASON,
  INELIGIBLE_GRANT_REVERSAL_REASON, POLICY_RECALC_REASON_PREFIX, PROFILE_RECALC_REASON_PREFIX, countedDateWeightsForSpans, resolveBalanceSourceTypeId, resolveLeaveYearCycle,
} from './leave';
import { EVENT_CYCLE_OVERRIDE } from './leave-compute';
import { leaveInquiryRecordsKeysetPageTx, verifiedInquirySelectionTx, type LeaveInquiryContext } from './leave-inquiry';
import { entitlementRecalcAuditRows, entitlementRecalcAuditSql, type EntitlementRecalcAuditRow } from './leave-recalc-audit';
import type { OwnLeaveInputs } from './own-leave-inputs';
import { classifyLedgerAdjustment, leaveBalancesTx } from './read';
import { leaveTypeHasNoBalance } from '../lib/leave-entitlement-type';
import { addLeaveQuantities, type LeaveQuantity } from '../lib/leave-history-view';
import type { KeysetPageQuery } from '../lib/pagination';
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
 * company's cycle — the one resolver My Leave and the engine use). ONE statement for ONE employment, for a selection its
 * caller has just verified, like the header's. The years themselves come from My Leave's `offeredLeaveYears`; nothing here
 * decides a year.
 *
 * 639fc85c — `perEventTypeIds`: the leave types given per event. The resolver above answers only which YEAR such a type runs
 * on (the company's), so this is read from the type's own setting.
 *
 * acb42d8f — `noBalanceTypeIds`: the leave types that keep no balance (Leave History's details say so in words).
 *
 * 0c66303a — `own`: the employment's own leave rows, when the caller has read them in this transaction. The statement is answered
 * from them (the same columns of the same rows, the same refusal), as My Leave answers its own.
 */
export async function leaveManagementYearInputsTx(
  tx: Tx,
  selection: Awaited<ReturnType<typeof verifiedInquirySelectionTx>>,
  leaveTypeIds: readonly string[],
  own?: OwnLeaveInputs,
): Promise<LeaveYearInputs> {
  const ids = [...new Set(leaveTypeIds)];
  const row = own?.answers(tx, selection.employmentId) ? yearFacts(own, selection.companyIds, ids) : await readYearFacts(tx, selection, ids);
  if (!row) throw new InquiryQueryError('Employee is unavailable in the selected companies');
  const overrides = row.overrides ?? {};
  // ea12f4c1 — a No Balance type is given no days, so none per event: a cycle stored from before is kept and not read.
  const noBalance = new Set(row.noBalance ?? []);
  return {
    hiredOn: row.hiredOn,
    cycleByType: new Map(ids.map((id) => [id, resolveLeaveYearCycle(overrides[id], row.companyCycle)])),
    perEventTypeIds: new Set(ids.filter((id) => overrides[id] === EVENT_CYCLE_OVERRIDE && !noBalance.has(id))),
    noBalanceTypeIds: noBalance,
  };
}

type LeaveYearInputs = {
  hiredOn: string | null; cycleByType: Map<string, string | null | undefined>;
  perEventTypeIds: ReadonlySet<string>; noBalanceTypeIds: ReadonlySet<string>;
};
type YearFacts = { hiredOn: string | null; companyCycle: string | null; overrides: Record<string, string | null> | null; noBalance: string[] | null };

/** The statement of leaveManagementYearInputsTx; no row when the employment is in none of the companies. */
async function readYearFacts(tx: Tx, selection: { employmentId: string; companyIds: string[] }, ids: readonly string[]): Promise<YearFacts | undefined> {
  const [row] = await tx.execute<YearFacts>(sql`
    select ${employment.hiredOn}::text as "hiredOn", ${company.leaveCycle} as "companyCycle",
      (select coalesce(jsonb_object_agg(lt.id, lt.year_cycle_override), '{}'::jsonb)
         from ${leaveType} lt where ${anyUuid(sql`lt.id`, ids)}) as overrides,
      (select jsonb_agg(lt.id) from ${leaveType} lt where ${anyUuid(sql`lt.id`, ids)} and lt.entitlement_type = 'none') as "noBalance"
    from ${employment}
    inner join ${company} on ${company.id} = ${employment.companyId}
    where ${employment.id} = ${selection.employmentId}::uuid and ${anyUuid(employment.companyId, selection.companyIds)}
  `);
  return row;
}

/** That statement's row, from the employment's own leave rows. */
function yearFacts(own: OwnLeaveInputs, companyIds: readonly string[], ids: readonly string[]): YearFacts | undefined {
  const [row] = own.employmentRows<{ companyId: string; hiredOn: string | null; companyCycle: string | null }>(
    { companyId: employment.companyId, hiredOn: employment.hiredOn, companyCycle: company.leaveCycle });
  if (!row || !companyIds.includes(row.companyId)) return undefined;
  const types = own.typeRows<{ id: string; yearCycleOverride: string | null; entitlementType: string }>(
    { id: leaveType.id, yearCycleOverride: leaveType.yearCycleOverride, entitlementType: leaveType.entitlementType }, (type) => ids.includes(type.id));
  return {
    hiredOn: row.hiredOn, companyCycle: row.companyCycle,
    overrides: Object.fromEntries(types.map((type) => [type.id, type.yearCycleOverride])), noBalance: types.filter(leaveTypeHasNoBalance).map((type) => type.id),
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
 *   and its reversal. Actor names are the app user's current person name from app.actor_display_names (0bf0b3f9 D3
 *   option A: one more bounded statement, name only), else null ("Not recorded").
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
  // 0bf0b3f9 D3 option A: the maker and reverser are named through app.actor_display_names inside this statement
  // (actorDisplayNameSql), not by joining app_user to person under the administrator's row security, so the read costs
  // the same statements whether or not the type has adjustments.
  const adjustments = await tx.execute<{
    effectiveOn: string; days: string; reason: string | null; enteredAt: string; madeBy: string | null; madeAt: string | null;
    reversedBy: string | null; reversedAt: string | null; fromAdjustment: boolean; batchId: string | null;
  }>(sql`
    select l.effective_on::text as "effectiveOn", l.days::text as days, l.reason, l.created_at::text as "enteredAt",
      ${actorDisplayNameSql(sql`ab.actor_user_id`)} as "madeBy", ab.created_at::text as "madeAt", ${actorDisplayNameSql(sql`ab.reversed_by_user_id`)} as "reversedBy", ab.reversed_at::text as "reversedAt",
      (ab.id is not null) as "fromAdjustment", ab.id as "batchId"
    from ${leaveLedger} l
    left join ${leaveAdjustmentBatch} ab on ab.id = l.adjustment_batch_id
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

// ════════════════════════════════════════════════════════════════════════════════════════════════════════════════
// a8ccc5ab — LEAVE HISTORY AND ADJUSTMENT HISTORY (the tabs after Leave Entitlement), and the days really taken.
// acb42d8f — Leave Taken is no longer a tab of its own: its read and its counting rules below are unchanged, and give
// each application on Leave History the days taken of the chosen year.
//
// Read-only, like everything above: every read starts from `verifiedInquirySelectionTx` (the one employee the Leave
// Inquiry snapshot admitted for this administrator's companies), runs inside that snapshot, and is a bounded,
// set-based statement for ONE employment — never a per-row, per-date or per-company read. Nothing is written,
// recalculated or rewritten; no balance, deduction or approval rule changes. Substrate: read-only, no DomainEvent.
// ════════════════════════════════════════════════════════════════════════════════════════════════════════════════

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The most applications one Leave Taken read considers; one more is read to know the period holds more. */
export const LEAVE_TAKEN_REQUEST_LIMIT = 1000;
/** The most adjustment rows one Adjustment History read considers (one more is read to know there are more). */
export const LEAVE_ADJUSTMENT_HISTORY_LIMIT = 500;

/** A deduction line sourced to an application: a debit (negative) or its give-back (positive). */
export type LeaveTakenLedgerLine = { id: string; leaveTypeId: string; leaveType: string; days: number; effectiveOn: string };

/** One approved application as Leave Taken reads it, with its dates already weighed (see leaveManagementTakenTx). */
export type LeaveTakenSource = {
  requestId: string;
  /** What HR sees and searches: the originating system's reference for imported history, else `#` + 8 characters. */
  reference: string;
  leaveTypeId: string;
  leaveType: string;
  leaveCode: string;
  unit: 'day' | 'hour';
  startDate: string;
  endDate: string;
  /** The application's recorded days (after any partial cancellation: this segment's days). */
  days: number;
  unpaidDays: number;
  durationType: string;
  hours: number | null;
  fromTime: string | null;
  toTime: string | null;
  importedHistory: boolean;
  parentGroupId: string | null;
  appliedOn: string;
  decidedAt: string | null;
  approver: string | null;
  /** Net days this system deducted for it (the negated sum of its sourced debit lines, never below 0 or above days). */
  deducted: number;
  /** Every balance its debits landed on with a net deduction (a shared balance's pool for a borrower; more than one when
   *  it drew on several), in the order first charged. Empty when nothing was deducted. */
  balances: { leaveTypeId: string; leaveType: string; deducted: number }[];
  ledger: LeaveTakenLedgerLine[];
  /** Its counted dates and their weights, in date order. One entry on the start date when `notSplit`. */
  dates: { date: string; weight: number }[];
  /** True when the dates come from date-by-date approval records. */
  perDate: boolean;
  /** True when the working-day rule no longer adds up to `days` (schedule or holidays changed): shown whole, never guessed. */
  notSplit: boolean;
};

export type LeaveTakenDay = { date: string; taken: number; deducted: number };
export type LeaveTakenRecord = {
  source: LeaveTakenSource;
  /** Dates in the period up to and including today: the actual leave. */
  takenDays: LeaveTakenDay[];
  taken: number;
  deducted: number;
  /** Approved dates in the period after today: "Approved, not yet taken" (never added to taken). */
  futureDays: LeaveTakenDay[];
  future: number;
  /** The application has dates outside the period too (only the part inside is counted here). */
  crossesPeriod: boolean;
  /** Part of it was unpaid and it crosses the period: the unpaid days are placed on its LAST dates (HR question 2).
   *  Only for unpaid days; imported history never deducted here carries its own "imported" label instead. */
  unpaidOnLastDates: boolean;
};
export type LeaveTakenTypeRow = {
  leaveTypeId: string; leaveType: string; leaveCode: string; unit: 'day' | 'hour';
  taken: number; deducted: number; future: number;
  /** Other balances its days came off (a shared balance), by name. Empty when only its own. */
  deductedFrom: string[];
  records: LeaveTakenRecord[];
};
export type LeaveTakenTotals = { taken: number; deducted: number; future: number };
export type LeaveTakenSummary = {
  records: LeaveTakenRecord[];
  byType: LeaveTakenTypeRow[];
  /** Totals per unit, never added across units: a Days type's days and an Hours type's quantity stay apart. */
  totals: { day: LeaveTakenTotals; hour: LeaveTakenTotals };
  /** The units the kept records use, Days first: the headline shows a figure for each. */
  units: ('day' | 'hour')[];
  /** The balances its records' deductions came from: the "Deducted from" filter's choices. */
  balances: { leaveTypeId: string; leaveType: string }[];
  /** Leave types with records in the period: the Leave Type filter's choices. */
  types: { leaveTypeId: string; leaveType: string }[];
};

/**
 * a8ccc5ab — THE LEAVE TAKEN COUNTING RULES, pure (no I/O), over the approved applications that overlap the period.
 * Screen only: nothing about a balance changes.
 *
 *  - Only APPROVED applications are passed in, so pending, rejected, withdrawn and cancelled never appear. A partially
 *    cancelled application arrives as its surviving segments (approved rows); its cancelled segments are cancelled rows.
 *  - Each date counts its weight. Dates in the period up to and including `today` are TAKEN; later dates in the period
 *    are "Approved, not yet taken", shown apart and never added in.
 *  - DEDUCTED is what this system actually took off a balance for the application (its net sourced debit, so a
 *    give-back is already out of it), laid over its dates from the FIRST date on. The part that was not deducted —
 *    the unpaid days, or all of an imported record this system never charged — therefore falls on the LAST dates.
 *    (No fact records which dates were unpaid; HR question 2 accepted this placement, and it is labelled.)
 *  - Shared balance: a record is counted once, under the leave type applied for; the balance it came off is named.
 *  - Filters (leave type, deducted-from balance, reference) narrow the records, and every total is summed from the
 *    records left, so the summary and the list always agree.
 */
export function summariseLeaveTaken(
  sources: readonly LeaveTakenSource[],
  p: { from: string; to: string; today: string; typeIds?: readonly string[]; balanceTypeIds?: readonly string[]; q?: string },
): LeaveTakenSummary {
  const typeNames = new Map<string, string>();
  const balanceNames = new Map<string, string>();
  const records: LeaveTakenRecord[] = [];
  const needle = p.q?.trim().replace(/^#/, '').toLowerCase();
  for (const s of sources) {
    let left = s.deducted;
    const takenDays: LeaveTakenDay[] = [];
    const futureDays: LeaveTakenDay[] = [];
    let outside = false;
    for (const d of s.dates) {
      const deducted = round2(Math.min(d.weight, Math.max(0, left)));
      left = round2(left - deducted);
      if (d.date < p.from || d.date > p.to) { outside = true; continue; }
      (d.date <= p.today ? takenDays : futureDays).push({ date: d.date, taken: d.weight, deducted });
    }
    if (takenDays.length === 0 && futureDays.length === 0) continue;
    typeNames.set(s.leaveTypeId, s.leaveType);
    for (const b of s.balances) balanceNames.set(b.leaveTypeId, b.leaveType);
    const sum = (days: LeaveTakenDay[], k: 'taken' | 'deducted') => round2(days.reduce((n, d) => n + d[k], 0));
    records.push({
      source: s,
      takenDays,
      taken: sum(takenDays, 'taken'),
      deducted: sum(takenDays, 'deducted'),
      futureDays,
      future: sum(futureDays, 'taken'),
      crossesPeriod: outside,
      unpaidOnLastDates: outside && s.unpaidDays > 0 && s.deducted < s.days,
    });
  }
  const kept = records.filter((r) =>
    (!p.typeIds?.length || p.typeIds.includes(r.source.leaveTypeId))
    && (!p.balanceTypeIds?.length || r.source.balances.some((b) => p.balanceTypeIds!.includes(b.leaveTypeId)))
    && (!needle || r.source.requestId.toLowerCase().startsWith(needle) || r.source.reference.replace(/^#/, '').toLowerCase().includes(needle)));
  kept.sort((a, b) => (a.takenDays[0]?.date ?? a.futureDays[0].date).localeCompare(b.takenDays[0]?.date ?? b.futureDays[0].date) || a.source.requestId.localeCompare(b.source.requestId));
  const byTypeMap = new Map<string, LeaveTakenTypeRow>();
  for (const r of kept) {
    const s = r.source;
    let row = byTypeMap.get(s.leaveTypeId);
    if (!row) {
      row = { leaveTypeId: s.leaveTypeId, leaveType: s.leaveType, leaveCode: s.leaveCode, unit: s.unit, taken: 0, deducted: 0, future: 0, deductedFrom: [], records: [] };
      byTypeMap.set(s.leaveTypeId, row);
    }
    row.taken = round2(row.taken + r.taken);
    row.deducted = round2(row.deducted + r.deducted);
    row.future = round2(row.future + r.future);
    for (const b of s.balances) if (b.leaveTypeId !== s.leaveTypeId && !row.deductedFrom.includes(b.leaveType)) row.deductedFrom.push(b.leaveType);
    row.records.push(r);
  }
  const byType = [...byTypeMap.values()].sort((a, b) => (a.leaveCode || a.leaveType).localeCompare(b.leaveCode || b.leaveType));
  const totalsOf = (unit: 'day' | 'hour'): LeaveTakenTotals => {
    const mine = kept.filter((r) => r.source.unit === unit);
    const total = (k: 'taken' | 'deducted' | 'future') => round2(mine.reduce((n, r) => n + r[k], 0));
    return { taken: total('taken'), deducted: total('deducted'), future: total('future') };
  };
  const named = (m: Map<string, string>) => [...m].map(([leaveTypeId, leaveType]) => ({ leaveTypeId, leaveType })).sort((a, b) => a.leaveType.localeCompare(b.leaveType));
  return {
    records: kept,
    byType,
    totals: { day: totalsOf('day'), hour: totalsOf('hour') },
    units: (['day', 'hour'] as const).filter((u) => kept.some((r) => r.source.unit === u)),
    balances: named(balanceNames),
    types: named(typeNames),
  };
}

/** The Leave Entitlement figure a reconciliation compares with: one overview row of the same calendar year. */
export type LeaveTakenEntitlementFigure = { leaveTypeId: string; leaveType: string; taken: number; cycleStart: string; asOf: string };
export type LeaveTakenReconciliation = {
  leaveTypeId: string; leaveType: string;
  /** Leave Entitlement's Leave Taken, and the one of the Leave Taken rules. */
  entitlement: number; taken: number;
  /** Approved dates after today in that year, of applications Leave Entitlement already counts. */
  notYetTaken: number;
  /** Taken in this year from applications that started in an earlier year (Leave Entitlement counts them there). */
  startedEarlier: number;
  /** Dates after this year of applications that started in it (Leave Entitlement counts them in this year). */
  continuesLater: number;
  /** Days of the applications Leave Entitlement counts in this year that were not deducted from this balance: unpaid
   *  days, imported history this system never (or only partly) charged. This tab counts them as taken; Leave
   *  Entitlement counts deductions. */
  notDeducted: number;
  /** Anything the named parts do not explain (for example another type's leave charged to this balance). Usually 0. */
  other: number;
};

/**
 * a8ccc5ab — WHY LEAVE TAKEN AND LEAVE ENTITLEMENT CAN SHOW DIFFERENT NUMBERS for one calendar year, pure. Leave
 * Entitlement counts an application whole in the leave year it STARTS in (its debit is dated on its start date) and
 * counts approved days before they are taken; this tab counts each date where it falls, and only once it has passed.
 * For each leave type whose leave year is that calendar year (a shared balance is left to Leave Entitlement), the
 * parts are measured from the same applications and anything left over is named as "other", never hidden:
 *   entitlement = taken − startedEarlier + notYetTaken + continuesLater − notDeducted + other,
 * where notDeducted is, for each application Leave Entitlement counts, its days less what it deducted from this balance.
 * `sources` must be every approved application overlapping the year (unfiltered); only differing types are returned.
 */
export function reconcileLeaveTaken(
  sources: readonly LeaveTakenSource[],
  year: number,
  today: string,
  entitlement: readonly LeaveTakenEntitlementFigure[],
): LeaveTakenReconciliation[] {
  const first = `${year}-01-01`, last = `${year}-12-31`;
  const out: LeaveTakenReconciliation[] = [];
  for (const e of entitlement) {
    if (e.cycleStart !== first) continue;
    let taken = 0, notYetTaken = 0, startedEarlier = 0, continuesLater = 0, notDeducted = 0;
    for (const s of sources) {
      if (s.leaveTypeId !== e.leaveTypeId) continue;
      const counted = s.startDate >= e.cycleStart && s.startDate <= e.asOf;
      for (const d of s.dates) {
        const inYear = d.date >= first && d.date <= last;
        if (inYear && d.date <= today) {
          taken += d.weight;
          if (s.startDate < first) startedEarlier += d.weight;
        } else if (counted && inYear) notYetTaken += d.weight;
        else if (counted && d.date > last) continuesLater += d.weight;
      }
      if (counted) {
        const own = s.balances.find((b) => b.leaveTypeId === e.leaveTypeId)?.deducted ?? 0;
        notDeducted += Math.max(0, s.days - own);
      }
    }
    taken = round2(taken);
    if (round2(e.taken) === taken) continue;
    const other = round2(e.taken - (taken - startedEarlier + notYetTaken + continuesLater - notDeducted));
    out.push({ leaveTypeId: e.leaveTypeId, leaveType: e.leaveType, entitlement: round2(e.taken), taken,
      notYetTaken: round2(notYetTaken), startedEarlier: round2(startedEarlier), continuesLater: round2(continuesLater),
      notDeducted: round2(notDeducted), other });
  }
  return out;
}

type TakenRow = {
  requestId: string; leaveTypeId: string; leaveType: string; leaveCode: string; unit: string; counting: string | null; dayTypeInclusion: unknown;
  /** c3d7050f — the half-day-shift rule the application was charged under; null before migration 10850. */
  halfShiftFullDeduction: boolean | null;
  startDate: string; endDate: string; days: string; unpaidDays: string | null; durationType: string; hours: string | null;
  fromTime: string | null; toTime: string | null; importedHistory: boolean; parentGroupId: string | null; externalReference: string | null;
  appliedOn: string; decidedAt: string | null; approver: string | null;
  /** 0bf0b3f9 D3 option A: the deciding login's name, read only for a decider whose person row is hidden from the reader. */
  deciderName: string | null;
  ledger: { id: string; leaveTypeId: string; leaveType: string; days: string; effectiveOn: string }[] | null;
  perDates: { date: string; days: string }[] | null; hasPerDate: boolean;
};

/** `#` + the first 8 characters of the id, as Employee Leave Record shows it; an imported record keeps its own. */
export const leaveApplicationReference = (id: string, externalReference?: string | null) => externalReference || `#${id.slice(0, 8)}`;

/**
 * a8ccc5ab — LEAVE TAKEN'S READ for the selected employee: every APPROVED application whose dates overlap
 * [from, to], with the debit lines sourced to it, its date-by-date approval records and its approver — ONE statement
 * (bounded to LEAVE_TAKEN_REQUEST_LIMIT + 1) — and then its dates weighed in memory by the leave owner's own rule
 * (`countedDateWeightsForSpans`, core/leave.ts: the schedule resolved once and the holidays once for the whole
 * window). So the number of statements does not grow with the number of applications.
 *
 *  - Date-by-date approval records win where they exist (only their approved dates count).
 *  - Otherwise the dates are weighed with the counting rule the leave was applied for under. If those weights no
 *    longer add up to the application's recorded days (2 dp) — the work schedule or holidays changed since — the
 *    application is NOT split: it is placed whole on its start date and marked, so no figure is guessed.
 *  - A one-day application (a half day or hours included) is its recorded days on its date.
 * Returns the sources for `summariseLeaveTaken` / `reconcileLeaveTaken`, and whether the limit cut the list.
 */
export async function leaveManagementTakenTx(
  tx: Tx,
  ctx: SessionContext,
  scope: LeaveInquiryContext,
  query: InquiryQuery,
  p: { from: string; to: string },
): Promise<{ sources: LeaveTakenSource[]; more: boolean }> {
  const selection = await verifiedInquirySelectionTx(tx, ctx, scope, query);
  const rows = await tx.execute<TakenRow>(sql`
    select r.id as "requestId", r.leave_type_id as "leaveTypeId", lt.name as "leaveType", lt.code as "leaveCode", lt.leave_unit as unit,
      lt.counting, lt.day_type_inclusion as "dayTypeInclusion", r.half_shift_full_deduction as "halfShiftFullDeduction",
      r.start_date::text as "startDate", r.end_date::text as "endDate", r.days::text as days, r.unpaid_days::text as "unpaidDays",
      r.duration_type as "durationType", r.hours::text as hours, r.from_time::text as "fromTime", r.to_time::text as "toTime",
      r.imported_history as "importedHistory", r.parent_group_id as "parentGroupId", r.external_reference as "externalReference",
      -- The Application date: the Malaysian date of created_at, as Employee Leave Record shows it and its filter reads it.
      (r.created_at at time zone 'Asia/Kuala_Lumpur')::date::text as "appliedOn",
      r.decided_at::text as "decidedAt", dp.full_name as approver,
      -- 0bf0b3f9 D3 option A: the deciding login (written with the decision since 10140) names a decider whose
      -- employment/person row security hides; applications decided before 10140 carry no login and stay unnamed.
      -- Named through app.actor_display_names inside this statement (actorDisplayNameSql), so the read costs the same
      -- statements whether or not any decider is hidden.
      case when r.decided_by_employment_id is not null and dp.id is null then ${actorDisplayNameSql(sql`r.decided_by_user_id`)} end as "deciderName",
      (select json_agg(json_build_object('id', l.id, 'leaveTypeId', l.leave_type_id, 'leaveType', blt.name, 'days', l.days::text,
          'effectiveOn', l.effective_on::text) order by l.created_at, l.id)
        from ${leaveLedger} l join ${leaveType} blt on blt.id = l.leave_type_id
        where l.source_request_id = r.id and l.employment_id = r.employment_id and l.entry_type = 'debit') as ledger,
      (select json_agg(json_build_object('date', d.leave_date::text, 'days', d.days::text) order by d.leave_date)
        from leave_request_date d where d.leave_request_id = r.id and d.status = 'approved') as "perDates",
      exists (select 1 from leave_request_date d where d.leave_request_id = r.id) as "hasPerDate"
    from ${leaveRequest} r
    inner join ${leaveType} lt on lt.id = r.leave_type_id
    inner join ${employment} e on e.id = r.employment_id
    left join ${employment} de on de.id = r.decided_by_employment_id
    left join ${person} dp on dp.id = de.person_id
    where r.employment_id = ${selection.employmentId}::uuid and ${anyUuid(sql`e.company_id`, selection.companyIds)}
      and r.status = 'approved' and r.start_date <= ${p.to}::date and r.end_date >= ${p.from}::date
    order by r.start_date, r.id
    limit ${LEAVE_TAKEN_REQUEST_LIMIT + 1}
  `);
  const more = rows.length > LEAVE_TAKEN_REQUEST_LIMIT;
  const kept = rows.slice(0, LEAVE_TAKEN_REQUEST_LIMIT);
  const approverOf = (r: TakenRow) => r.approver ?? r.deciderName;
  const spans = kept
    .filter((r) => !r.hasPerDate && r.startDate !== r.endDate)
    .map((r) => ({ key: r.requestId, start: r.startDate, end: r.endDate, counting: r.counting, dayTypeInclusion: r.dayTypeInclusion,
      halfShiftFullDeduction: r.halfShiftFullDeduction }));
  const weighed = spans.length > 0 ? await countedDateWeightsForSpans(tx, selection.employmentId, spans) : new Map<string, { date: string; weight: number }[]>();
  const sources = kept.map((r): LeaveTakenSource => {
    const days = Number(r.days);
    let dates: { date: string; weight: number }[];
    let notSplit = false;
    if (r.hasPerDate) dates = (r.perDates ?? []).map((d) => ({ date: d.date, weight: Number(d.days) }));
    else if (r.startDate === r.endDate) dates = [{ date: r.startDate, weight: days }];
    else {
      const w = weighed.get(r.requestId) ?? [];
      if (round2(w.reduce((n, d) => n + d.weight, 0)) === round2(days)) dates = w;
      else { dates = [{ date: r.startDate, weight: days }]; notSplit = true; }
    }
    const ledger = (r.ledger ?? []).map((l) => ({ ...l, days: Number(l.days) }));
    const deducted = round2(Math.min(days, Math.max(0, -ledger.reduce((n, l) => n + l.days, 0))));
    // Net deduction per balance, in the order each was first charged; only balances it still holds days off.
    const perBalance = new Map<string, { leaveTypeId: string; leaveType: string; deducted: number }>();
    for (const l of ledger) {
      const b = perBalance.get(l.leaveTypeId) ?? { leaveTypeId: l.leaveTypeId, leaveType: l.leaveType, deducted: 0 };
      b.deducted = round2(b.deducted - l.days);
      perBalance.set(l.leaveTypeId, b);
    }
    const balances = [...perBalance.values()].filter((b) => b.deducted > 0);
    return {
      requestId: r.requestId, reference: leaveApplicationReference(r.requestId, r.externalReference), leaveTypeId: r.leaveTypeId,
      leaveType: r.leaveType, leaveCode: r.leaveCode, unit: r.unit === 'hour' ? 'hour' : 'day',
      startDate: r.startDate, endDate: r.endDate, days, unpaidDays: Number(r.unpaidDays ?? 0), durationType: r.durationType,
      hours: r.hours == null ? null : Number(r.hours), fromTime: r.fromTime, toTime: r.toTime, importedHistory: r.importedHistory,
      parentGroupId: r.parentGroupId, appliedOn: r.appliedOn, decidedAt: r.decidedAt, approver: approverOf(r),
      deducted, balances: deducted > 0 ? balances : [],
      ledger, dates, perDate: r.hasPerDate, notSplit,
    };
  });
  return { sources, more };
}

// ─── Leave History ─────────────────────────────────────────────────────────────────────────────────────────────

/** What really happened to an application, derived from the stored status (pending|approved|rejected|cancelled). */
export type LeaveHistoryStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn' | 'cancelled' | 'partiallyCancelled';
export type LeaveHistoryMember = {
  requestId: string; leaveTypeId: string; leaveType: string; leaveCode: string; startDate: string; endDate: string; days: number;
  status: string; unpaidDays: number; charged: boolean; decidedAt: string | null; hasDocument: boolean;
  /** acb42d8f — what `days` counts for this leave type, and the hours of an application for part of a day. */
  unit: 'day' | 'hour'; durationType: string; hours: number | null;
  /** acb42d8f — a decision on this part has a reason or a remark. */
  hasRemark: boolean;
  /** a57a182b — cancelled because approved Sick Leave took its dates. */
  replaced?: true;
};
export type LeaveHistoryLine = {
  /** The application's own id: its first segment for a split application (that row keeps the original id). */
  requestId: string;
  reference: string;
  leaveTypeId: string;
  leaveType: string;
  leaveCode: string;
  startDate: string;
  endDate: string;
  /** Applied for: every part added up (remaining + cancelled, or Annual + Unpaid), one amount for each unit. */
  applied: LeaveQuantity[];
  appliedOn: string;
  status: LeaveHistoryStatus;
  /** True when this line stands for several rows: a partial cancellation or an Emergency Leave application. */
  grouped: boolean;
  emergency: boolean;
  /** At least one decision on it has a reason or a remark. */
  hasRemark: boolean;
  /** a57a182b — approved Sick Leave took some of its dates and the rest is approved: "Adjusted", beside the status. */
  adjusted?: true;
  members: LeaveHistoryMember[];
};

/** a8ccc5ab — one line's status: Withdrawn = cancelled before any decision and never charged; Cancelled = cancelled
 *  after approval (or charged); Partially cancelled = some parts cancelled and some still approved. a57a182b: a part that approved
 *  Sick Leave replaced was not cancelled by anybody, so the rest of its application is Approved (and adjusted). */
export function deriveLeaveHistoryStatus(members: readonly Pick<LeaveHistoryMember, 'status' | 'charged' | 'decidedAt' | 'replaced'>[]): LeaveHistoryStatus {
  const left = members.filter((m) => !m.replaced), statuses = new Set((left.some((m) => m.status === 'approved') ? left : members).map((m) => m.status));
  if (statuses.has('cancelled') && statuses.has('approved')) return 'partiallyCancelled';
  if (statuses.size === 1 && statuses.has('cancelled')) {
    return members.some((m) => m.charged || m.decidedAt != null) ? 'cancelled' : 'withdrawn';
  }
  if (statuses.has('approved')) return 'approved';
  if (statuses.has('pending')) return 'pending';
  if (statuses.has('rejected')) return 'rejected';
  return 'cancelled';
}

export type LeaveHistoryPage = {
  lines: LeaveHistoryLine[];
  /** The rows the reader counted: an application in several parts is several of them. The pager's own count. */
  total: { count: number; capped: boolean };
  /** acb42d8f — the applications the list holds over all of its pages, each counted once. */
  applications: number;
  hasPrev: boolean;
  hasNext: boolean;
  anchorFound: boolean;
  /** The ids of the rows the reader returned (the keyset pager's anchors), in list order. */
  rowIds: string[];
  /** The leave types this employee has applied for: the Leave Type filter's choices. */
  types: { leaveTypeId: string; leaveType: string }[];
};

type MemberRow = {
  requestId: string; leaveTypeId: string; leaveType: string; leaveCode: string; startDate: string; endDate: string; days: string;
  status: string; unpaidDays: string | null; charged: boolean; decidedAt: string | null; hasDocument: boolean; parentGroupId: string | null;
  unit: string; durationType: string; hours: string | null; hasRemark: boolean; replaced: boolean;
  emergency: boolean; createdAt: string; externalReference: string | null; appliedOn: string;
};

/** What a decision's event may say besides the decision: the reason of a rejection. An approver's own approval has no remark:
 *  no screen asks for one. */
const decisionRemarkSql = (payload: SQL) =>
  sql`coalesce(nullif(btrim(${payload} ->> 'rejectReason'), ''), nullif(btrim(${payload} ->> 'comment'), ''), nullif(btrim(${payload} ->> 'remark'), ''))`;

/** The note of the person who decided on behalf of the approver. Only decisions from before revision 2 of 8c6b510b have one: Approve
 *  on Behalf asked for it until then. It is on the decision's own event: the level's, or the approval of the whole application at the
 *  last level (leaveActingPayload, core/leave-on-behalf.ts). */
const actingNoteSql = (payload: SQL) => sql`nullif(btrim(${payload} ->> 'actingNote'), '')`;

/** One part of an application (`r` leave_request, `lt` its leave type), as the list and the open application read it. Every
 *  check is by the part's own id on an index, inside the one statement: never a read for each line. */
const memberColumns = sql`
      r.id as "requestId", r.leave_type_id as "leaveTypeId", lt.name as "leaveType", lt.code as "leaveCode", lt.leave_unit as unit,
      r.start_date::text as "startDate", r.end_date::text as "endDate", r.days::text as days, r.status::text as status,
      r.duration_type as "durationType", r.hours::text as hours,
      r.unpaid_days::text as "unpaidDays", r.decided_at::text as "decidedAt", r.parent_group_id as "parentGroupId", r.replaced_by_request_id is not null as replaced,
      exists (select 1 from ${leaveLedger} l where l.source_request_id = r.id and l.entry_type = 'debit') as charged,
      exists (select 1 from leave_request_attachment a where a.leave_request_id = r.id) as "hasDocument",
      (exists (select 1 from leave_request_date rd where rd.leave_request_id = r.id and nullif(btrim(rd.reject_reason), '') is not null)
        or exists (select 1 from domain_event er where er.tenant_id = r.tenant_id and er.aggregate_type = 'leave-request' and er.aggregate_id = r.id
          and er.event_type in ('leave-request.rejected', 'leave-request.date.decided', 'leave-request.step.approved', 'leave-request.approved')
          and coalesce(${decisionRemarkSql(sql`er.payload`)}, ${actingNoteSql(sql`er.payload`)}) is not null)) as "hasRemark",
      (r.parent_group_id is not null and exists (select 1 from domain_event eo where eo.tenant_id = r.tenant_id
        and eo.subject_employment_id = r.employment_id and eo.aggregate_type = 'leave-request' and eo.aggregate_id = r.parent_group_id
        and eo.event_type = 'leave-request.emergency.submitted')) as emergency,
      r.created_at::text as "createdAt", r.external_reference as "externalReference",
      -- The Application date (the Malaysian date of created_at, as Employee Leave Record), never submitted_on.
      (r.created_at at time zone 'Asia/Kuala_Lumpur')::date::text as "appliedOn"`;

const toMember = (m: MemberRow): LeaveHistoryMember => ({
  requestId: m.requestId, leaveTypeId: m.leaveTypeId, leaveType: m.leaveType, leaveCode: m.leaveCode, startDate: m.startDate, endDate: m.endDate,
  days: Number(m.days), status: m.status, unpaidDays: Number(m.unpaidDays ?? 0), charged: m.charged, decidedAt: m.decidedAt, hasDocument: m.hasDocument,
  unit: m.unit === 'hour' ? 'hour' : 'day', durationType: m.durationType, hours: m.hours == null ? null : Number(m.hours), hasRemark: m.hasRemark,
  ...(m.replaced ? { replaced: true as const } : {}),
});

/** Every part of one application → its ONE line, in the list and in the open application alike. `group` is in date order. */
function historyLine(group: readonly MemberRow[]): LeaveHistoryLine {
  const lead = group[0], members = group.map(toMember);
  return {
    requestId: lead.requestId,
    reference: leaveApplicationReference(lead.requestId, lead.externalReference),
    leaveTypeId: lead.leaveTypeId, leaveType: lead.leaveType, leaveCode: lead.leaveCode,
    startDate: group.reduce((d, m) => (m.startDate < d ? m.startDate : d), lead.startDate),
    endDate: group.reduce((d, m) => (m.endDate > d ? m.endDate : d), lead.endDate),
    applied: addLeaveQuantities(members.map((m) => ({ unit: m.unit, amount: m.days }))),
    appliedOn: lead.appliedOn,
    status: deriveLeaveHistoryStatus(members),
    grouped: group.length > 1,
    emergency: group.some((m) => m.emergency),
    hasRemark: members.some((m) => m.hasRemark),
    ...(members.some((m) => m.replaced) && members.some((m) => m.status === 'approved') ? { adjusted: true as const } : {}),
    members,
  };
}

/**
 * acb42d8f — THE YEARS LEAVE HISTORY OFFERS: every calendar year in which this employee has at least one day of an application,
 * whatever became of it, oldest first. ONE statement for ONE employment, under the same verified selection as the list.
 * The page adds the current year and the years between (lib/leave-history-view.ts); nothing here decides a year.
 */
export async function leaveManagementLeaveYearsTx(
  tx: Tx,
  ctx: SessionContext,
  scope: LeaveInquiryContext,
  query: InquiryQuery,
): Promise<number[]> {
  const selection = await verifiedInquirySelectionTx(tx, ctx, scope, query);
  const rows = await tx.execute<{ year: number }>(sql`
    select distinct y.year from ${leaveRequest} r
    inner join ${employment} e on e.id = r.employment_id
    cross join lateral generate_series(extract(year from r.start_date)::int, extract(year from r.end_date)::int) as y(year)
    where r.employment_id = ${selection.employmentId}::uuid and ${anyUuid(sql`e.company_id`, selection.companyIds)}
    order by y.year
  `);
  return rows.map((r) => Number(r.year));
}

/**
 * a8ccc5ab — LEAVE HISTORY'S PAGE: the very reader Employee Leave Record pages with (`leaveInquiryRecordsKeysetPageTx`,
 * same filters, same order — newest application first), for the selected employee, so the two screens always agree.
 * acb42d8f — always by the date of the leave (`dateMode: 'leave'`): an application is in every period any of its dates is in.
 * Then ONE statement reads every part of the applications on the page that has parts (a partial
 * cancellation's segments, an Emergency Leave application's children — they share `parent_group_id`), whether a
 * balance was ever charged and whether a decision has a remark, so each application is ONE line with a status that says
 * what really happened.
 *
 * Parts of one application share their application time, so they sit together in this order; a part whose earlier
 * sibling (matching the same filters) already ended the previous page is not shown again. The count of applications comes
 * with the statement that names the employee's leave types.
 */
export async function leaveManagementHistoryTx(
  tx: Tx,
  ctx: SessionContext,
  scope: LeaveInquiryContext,
  query: InquiryQuery,
  p: {
    records: InquiryQuery;
    page: Pick<KeysetPageQuery, 'limit' | 'after' | 'before' | 'last' | 'exactCount' | 'size'>;
  },
): Promise<LeaveHistoryPage> {
  const selection = await verifiedInquirySelectionTx(tx, ctx, scope, query);
  if (p.records.emp !== selection.employmentId) throw new InquiryQueryError('Forbidden');
  if (p.records.dateMode !== 'leave' || p.records.statuses.length || p.records.q) throw new InquiryQueryError('Leave History is read by leave date and leave type');
  const read = await leaveInquiryRecordsKeysetPageTx(tx, ctx, scope, p.records, p.page);
  const ids = read.rows.map((r) => r.id);
  const groups = [...new Set(read.rows.map((r) => r.parentGroupId).filter((g): g is string => g != null))];
  const members = ids.length === 0 ? [] : await tx.execute<MemberRow>(sql`
    select ${memberColumns}
    from ${leaveRequest} r
    inner join ${leaveType} lt on lt.id = r.leave_type_id
    inner join ${employment} e on e.id = r.employment_id
    where r.employment_id = ${selection.employmentId}::uuid and ${anyUuid(sql`e.company_id`, selection.companyIds)}
      and (${anyUuid(sql`r.id`, ids)} or ${groups.length ? anyUuid(sql`r.parent_group_id`, groups) : sql`false`})
    order by r.start_date, r.id
  `);
  const typeFilter = p.records.typeIds.length ? anyUuid(sql`c.leave_type_id`, p.records.typeIds) : sql`true`;
  const types = await tx.execute<{ leaveTypeId: string; leaveType: string; applications: number }>(sql`
    select lt.id as "leaveTypeId", lt.name as "leaveType",
      (select count(distinct coalesce(c.parent_group_id, c.id))::int from ${leaveRequest} c inner join ${employment} e on e.id = c.employment_id
        where c.employment_id = ${selection.employmentId}::uuid and ${anyUuid(sql`e.company_id`, selection.companyIds)} and ${typeFilter}
          and (${p.records.to ?? null}::date is null or c.start_date <= ${p.records.to ?? null}::date)
          and (${p.records.from ?? null}::date is null or c.end_date >= ${p.records.from ?? null}::date)) as applications
    from ${leaveType} lt
    where exists (select 1 from ${leaveRequest} r inner join ${employment} e on e.id = r.employment_id
      where r.leave_type_id = lt.id and r.employment_id = ${selection.employmentId}::uuid and ${anyUuid(sql`e.company_id`, selection.companyIds)})
    order by lt.name, lt.id
    limit 200
  `);
  const byId = new Map(members.map((m) => [m.requestId, m]));
  const byGroup = new Map<string, MemberRow[]>();
  for (const m of members) if (m.parentGroupId) byGroup.set(m.parentGroupId, [...(byGroup.get(m.parentGroupId) ?? []), m]);
  // The filters of the list, applied to a part, so the previous-page check asks the question the records reader asked.
  const matches = (m: MemberRow) =>
    (!p.records.typeIds.length || p.records.typeIds.includes(m.leaveTypeId))
    && (!p.records.to || m.startDate <= p.records.to) && (!p.records.from || m.endDate >= p.records.from);
  const shown = new Set<string>();
  const lines: LeaveHistoryLine[] = [];
  read.rows.forEach((row, index) => {
    const own = byId.get(row.id);
    if (!own) return;
    const group = own.parentGroupId ? byGroup.get(own.parentGroupId) ?? [own] : [own];
    const key = own.parentGroupId ?? own.requestId;
    if (shown.has(key)) return;
    // The first row of a later page: a sibling that sorts before it (same application time, greater id) and matches
    // the same filters was on the previous page, which already showed the whole application.
    if (index === 0 && read.hasPrev && own.parentGroupId
      && group.some((m) => m.requestId !== own.requestId && m.createdAt === own.createdAt && m.requestId > own.requestId && matches(m))) {
      shown.add(key);
      return;
    }
    shown.add(key);
    lines.push(historyLine(group));
  });
  return {
    lines, total: read.total, applications: types[0]?.applications ?? 0, hasPrev: read.hasPrev, hasNext: read.hasNext, anchorFound: read.anchorFound, rowIds: ids,
    types: types.map(({ leaveTypeId, leaveType: name }) => ({ leaveTypeId, leaveType: name })),
  };
}

/** An instant as ISO text in UTC: it sorts as text and every reader can parse it. */
const instantSql = (at: SQL) => sql`to_char(${at} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

/** One approval level as recorded. `decidedBy` is null when neither the step's approver nor its login can be named. */
export type LeaveHistoryStep = {
  stepIndex: number; approverKind: string; status: string; decidedBy: string | null; decidedAt: string | null;
  actingMode: string | null; onBehalfOf: string | null;
};
/** One part of the open application, with its own decision, its levels and its date-by-date decisions. */
export type LeaveHistoryPart = LeaveHistoryMember & {
  importedHistory: boolean;
  submittedAt: string; submittedBy: string | null;
  decision: { by: string | null; at: string | null; actingMode: string | null; onBehalfOf: string | null };
  steps: LeaveHistoryStep[];
  dates: { date: string; status: string; reason: string | null }[];
};
/** A recorded event of the application, one of its parts, or a request to cancel it, in the order they happened. */
export type LeaveHistoryEvent = {
  /** The part, the group of parts, or the cancellation request it is about. */
  subjectId: string;
  type: string;
  at: string;
  /** The login that did it, by name; null when it cannot be named. `automatic`: the system did it, nobody. */
  actor: string | null;
  automatic: boolean;
  /** The level a decision says it is for. An approval of the whole application says none. */
  stepIndex: number | null;
  approverKind: string | null;
  remark: string | null;
  /** The note of the person who took the decision on behalf of the approver. */
  actingNote: string | null;
  reason: string | null;
  /** Reasons given date by date when every date was rejected. */
  dateReasons: { date: string; reason: string | null }[];
  cancelDate: string | null;
  /** The parts a cancellation removed. */
  cancelledIds: string[];
  /** The part a new part was split from by a cancellation. */
  splitFromId: string | null;
  /** A request to cancel that was closed because HR cancelled the leave itself. */
  superseded: boolean;
  /** a57a182b — the other leave of a replacement: on the Annual Leave, the leave that took its dates; on the approval of that leave,
   *  each Annual Leave application it took dates from. */
  replacements?: LeaveHistoryReplacement[];
};
export type LeaveHistoryReplacement = {
  otherId: string;
  /** The name of the leave that replaced; null on its own side, where the other is Annual Leave. */
  otherType: string | null;
  reasonCode: string | null;
  dates: string[];
  returnedDays: number;
};
export type LeaveHistoryCancellation = {
  id: string; requestId: string; dates: string[]; status: string; reason: string | null; requestedAt: string;
  decidedAt: string | null; decidedBy: string | null;
  /** Set when somebody decided it on behalf of its approver (8c6b510b): how, and the approver's name. */
  actingMode?: string | null; onBehalfOf?: string | null;
};
export type LeaveHistoryDetails = {
  /** The application as its line in the list. */
  line: LeaveHistoryLine;
  reason: string | null;
  remark: string | null;
  parts: LeaveHistoryPart[];
  events: LeaveHistoryEvent[];
  cancellations: LeaveHistoryCancellation[];
  documents: { requestId: string; fileName: string }[];
};

type PartRow = MemberRow & {
  reason: string | null; remark: string | null; importedHistory: boolean; submittedAt: string; submittedBy: string | null;
  partDecidedBy: string | null; partDecidedAt: string | null; partActingMode: string | null; partOnBehalfOf: string | null;
  steps: LeaveHistoryStep[] | null; dates: LeaveHistoryPart['dates'] | null;
};

/**
 * a8ccc5ab — ONE application's Details on Leave History, read on demand (`?open=`), for every part of it (the ids are read
 * again here under the selection, so an id of another employee reads nothing). Four bounded statements, whatever the
 * application: its parts with their approval levels and dates; its cancellation requests; its recorded events; the names
 * of its supporting documents (the file opens through the existing protected download).
 *
 * acb42d8f — WHO DECIDED, never guessed: the approver of the step, by the person under row security or, for an approver who
 * works only in another company of the group, by app.leave_request_approver_names (10840, the same names Application History
 * shows the same administrator); then the step's login; then, in lib/leave-history-view.ts, the login of the step's own
 * event. The same order for a decision on the application itself. Nothing is written back.
 */
export async function leaveManagementHistoryDetailsTx(
  tx: Tx,
  ctx: SessionContext,
  scope: LeaveInquiryContext,
  query: InquiryQuery,
  requestId: string,
): Promise<LeaveHistoryDetails | null> {
  const selection = await verifiedInquirySelectionTx(tx, ctx, scope, query);
  const approverName = (id: SQL) => sql`coalesce((select p.full_name from ${employment} de inner join ${person} p on p.id = de.person_id where de.id = ${id}),
        (select n.full_name from named n where n.employment_id = ${id} limit 1))`;
  const rows = await tx.execute<PartRow>(sql`
    with part as materialized (
      select r.id from ${leaveRequest} r inner join ${employment} e on e.id = r.employment_id
      where r.employment_id = ${selection.employmentId}::uuid and ${anyUuid(sql`e.company_id`, selection.companyIds)}
        and (r.id = ${requestId}::uuid or (r.parent_group_id is not null and r.parent_group_id = (select g.parent_group_id from ${leaveRequest} g
          where g.id = ${requestId}::uuid and g.employment_id = ${selection.employmentId}::uuid)))
      order by r.start_date, r.id
      limit 100
    ), named as materialized (
      select distinct n.employment_id, n.full_name from app.leave_request_approver_names(array(select part.id from part)) n
    )
    select ${memberColumns},
      nullif(btrim(r.reason), '') as reason, nullif(btrim(r.employee_remark), '') as remark, r.imported_history as "importedHistory",
      ${instantSql(sql`r.created_at`)} as "submittedAt", ${actorDisplayNameSql(sql`r.submitted_by_user_id`)} as "submittedBy",
      ${instantSql(sql`r.decided_at`)} as "partDecidedAt", r.decided_acting_mode as "partActingMode",
      coalesce(${approverName(sql`r.decided_by_employment_id`)}, ${actorDisplayNameSql(sql`r.decided_by_user_id`)}) as "partDecidedBy",
      ${approverName(sql`r.decided_on_behalf_of_employment_id`)} as "partOnBehalfOf",
      (select jsonb_agg(jsonb_build_object('stepIndex', s.step_index, 'approverKind', s.approver_kind, 'status', s.status::text,
          'decidedBy', coalesce(${approverName(sql`s.decided_by_employment_id`)}, ${actorDisplayNameSql(sql`s.decided_by_user_id`)}),
          'decidedAt', ${instantSql(sql`s.decided_at`)}, 'actingMode', s.acting_mode,
          'onBehalfOf', ${approverName(sql`s.on_behalf_of_employment_id`)}) order by s.step_index)
        from ${leaveApprovalStep} s where s.leave_request_id = r.id) as steps,
      (select jsonb_agg(jsonb_build_object('date', d.leave_date::text, 'status', d.status::text, 'reason', nullif(btrim(d.reject_reason), '')) order by d.leave_date)
        from leave_request_date d where d.leave_request_id = r.id) as dates
    from part inner join ${leaveRequest} r on r.id = part.id inner join ${leaveType} lt on lt.id = r.leave_type_id
    order by r.start_date, r.id
  `);
  if (rows.length === 0) return null;
  const ids = rows.map((r) => r.requestId);
  const cancellations = await tx.execute<Omit<LeaveHistoryCancellation, 'dates'> & { dates: unknown }>(sql`
    select c.id, c.leave_request_id as "requestId", c.cancel_dates as dates, c.status, nullif(btrim(c.reason), '') as reason,
      ${instantSql(sql`c.created_at`)} as "requestedAt", ${instantSql(sql`c.decided_at`)} as "decidedAt",
      (select p.full_name from ${employment} de inner join ${person} p on p.id = de.person_id where de.id = c.decided_by_employment_id) as "decidedBy",
      c.decided_acting_mode as "actingMode",
      (select p.full_name from ${employment} de inner join ${person} p on p.id = de.person_id where de.id = c.decided_on_behalf_of_employment_id) as "onBehalfOf"
    from ${leaveCancellationRequest} c where ${anyUuid(sql`c.leave_request_id`, ids)} and c.employment_id = ${selection.employmentId}::uuid
    order by c.created_at, c.id limit 50
  `);
  const groups = [...new Set(rows.map((r) => r.parentGroupId).filter((g): g is string => g != null))];
  const events = await tx.execute<Omit<LeaveHistoryEvent, 'dateReasons' | 'cancelledIds' | 'replacements'> & { dateReasons: unknown; cancelledIds: unknown; replacements: unknown }>(sql`
    select ev.aggregate_id as "subjectId", ev.event_type as type, ${instantSql(sql`ev.occurred_at`)} as at,
      case when ev.actor_type = 'user' then ${actorDisplayNameSql(sql`ev.actor_id`)} end as actor, ev.actor_type = 'system' as automatic,
      case when jsonb_typeof(ev.payload -> 'step') = 'number' then (ev.payload ->> 'step')::int end as "stepIndex", ev.payload ->> 'kind' as "approverKind",
      ${decisionRemarkSql(sql`ev.payload`)} as remark, ${actingNoteSql(sql`ev.payload`)} as "actingNote", nullif(btrim(ev.payload ->> 'reason'), '') as reason, ev.payload -> 'perDate' as "dateReasons",
      ev.payload ->> 'cancelDate' as "cancelDate", ev.payload -> 'cancelledRowIds' as "cancelledIds", ev.payload ->> 'splitFromRequestId' as "splitFromId",
      coalesce(ev.payload ->> 'supersededByAdminCancellation' = 'true', false) as superseded,
      case ev.event_type when 'leave-request.replaced' then jsonb_build_array(ev.payload) when 'leave-request.approved' then ev.payload -> 'replacedAnnualLeave' end as replacements
    from domain_event ev
    where ev.tenant_id = app.current_tenant_id() and ev.aggregate_type = any('{leave-request,leave-cancellation-request}'::text[])
      and ev.aggregate_id = any(${uuidArrayParam([...new Set([...ids, ...groups, ...cancellations.map((c) => c.id)])])})
      and ev.subject_employment_id = ${selection.employmentId}::uuid
      -- A document copied from an earlier application was not added by anyone here: it came with the submission.
      and (ev.event_type <> 'leave-request.document.attached' or ev.payload ->> 'copiedFromRequestId' is null)
    order by ev.occurred_at, ev.sequence limit 200
  `);
  const documents = await tx.execute<LeaveHistoryDetails['documents'][number]>(sql`
    select a.leave_request_id as "requestId", a.file_name as "fileName" from leave_request_attachment a
    where ${anyUuid(sql`a.leave_request_id`, ids)} order by a.created_at, a.id limit 50
  `);
  const texts = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);
  const replacementsOf = (value: unknown): LeaveHistoryReplacement[] => (Array.isArray(value) ? (value as Record<string, unknown>[]) : []).flatMap((r) => {
    const otherId = r?.replacedByRequestId ?? r?.requestId;
    return typeof otherId !== 'string' ? [] : [{
      otherId, otherType: typeof r.replacedByTypeName === 'string' ? r.replacedByTypeName : null, reasonCode: typeof r.reasonCode === 'string' ? r.reasonCode : null,
      dates: texts(r.dates).sort(), returnedDays: Number(r.returnedDays ?? 0),
    }];
  });
  return {
    line: historyLine(rows),
    reason: rows.find((r) => r.reason)?.reason ?? null,
    remark: rows.find((r) => r.remark)?.remark ?? null,
    parts: rows.map((r) => ({
      ...toMember(r), importedHistory: r.importedHistory, submittedAt: r.submittedAt, submittedBy: r.submittedBy,
      decision: { by: r.partDecidedBy, at: r.partDecidedAt, actingMode: r.partActingMode, onBehalfOf: r.partOnBehalfOf },
      steps: r.steps ?? [], dates: r.dates ?? [],
    })),
    events: events.map(({ replacements, ...e }) => ({
      ...e, cancelledIds: texts(e.cancelledIds), ...(Array.isArray(replacements) && replacements.length > 0 ? { replacements: replacementsOf(replacements) } : {}),
      dateReasons: (Array.isArray(e.dateReasons) ? (e.dateReasons as { date?: unknown; rejectReason?: unknown }[]) : [])
        .flatMap((d) => (typeof d?.date === 'string' ? [{ date: d.date, reason: typeof d.rejectReason === 'string' && d.rejectReason.trim() ? d.rejectReason : null }] : [])),
    })),
    cancellations: cancellations.map((c) => ({ ...c, dates: texts(c.dates).sort() })),
    documents: [...documents],
  };
}

/** What decides which leave year of a balance an application belongs to: see leaveManagementApplicationBalanceTx. */
export type LeaveApplicationBalanceInputs = {
  employmentId: string;
  session: SessionContext;
  /** The leave type whose balance is used: the type itself, or the one it shares. */
  sourceTypeId: string;
  /** No days are kept for this leave type. */
  noBalance: boolean;
  hiredOn: string | null;
  /** The leave-year cycle of the balance used. */
  cycle: string | null | undefined;
};

/**
 * acb42d8f — THE BALANCE BEHIND ONE OPEN APPLICATION: `read` gets what decides its leave year and reads the balance row itself
 * (Employee Balances' own builder, app/leave/balance-rows/rows.ts, which core does not import).
 * For the employee the snapshot admitted, like everything here, and in one SAVEPOINT of that snapshot: if anything in it
 * fails, the answer is null (that section shows Retry) and the panel, the list and the snapshot stay. A refused selection
 * still throws.
 */
export async function leaveManagementApplicationBalanceTx<T>(
  tx: Tx,
  ctx: SessionContext,
  scope: LeaveInquiryContext,
  query: InquiryQuery,
  leaveTypeId: string,
  read: (savepoint: Tx, inputs: LeaveApplicationBalanceInputs) => Promise<T>,
): Promise<T | null> {
  const selection = await verifiedInquirySelectionTx(tx, ctx, scope, query);
  try {
    return await tx.transaction(async (savepoint) => {
      const sourceTypeId = await resolveBalanceSourceTypeId(savepoint, leaveTypeId);
      const inputs = await leaveManagementYearInputsTx(savepoint, selection, [leaveTypeId, sourceTypeId]);
      return read(savepoint, {
        employmentId: selection.employmentId, session: selection.session, sourceTypeId,
        noBalance: inputs.noBalanceTypeIds.has(leaveTypeId), hiredOn: inputs.hiredOn, cycle: inputs.cycleByType.get(sourceTypeId),
      });
    });
  } catch (error) {
    console.error('leave-management application balance', error);
    return null;
  }
}

// ─── Adjustment History ───────────────────────────────────────────────────────────────────────────────────────

export type LeaveAdjustmentSource = 'adjustment' | 'bfImport' | 'other';
export type LeaveAdjustmentHistoryRow = {
  ledgerId: string;
  reference: string;
  leaveTypeId: string;
  leaveType: string;
  leaveCode: string;
  effectiveOn: string;
  /** When the entry was made (the adjustment action's own time where there is one, else the ledger row's), in Malaysia. */
  createdOn: string;
  days: number;
  reason: string | null;
  source: LeaveAdjustmentSource;
  createdBy: string | null;
  reversedAt: string | null;
  reversedBy: string | null;
  batch: { targetMode: string; targetedCount: number; writtenCount: number; criteria: unknown } | null;
};

/**
 * The automatic system entries `classifyLedgerAdjustment` calls 'forfeit' or 'system', as a SQL test on a reason column,
 * so Adjustment History leaves them out BEFORE its limit. Built from the ledger owner's own reason constants; the JS
 * classifier still runs over the rows read, and a test holds the two to the same answer.
 */
export function automaticAdjustmentSql(reason: SQL): SQL {
  const exact = [CARRY_FORFEIT_REASON_CAP, CARRY_FORFEIT_REASON_EXPIRY, AGED_FORFEIT_REASON, INELIGIBLE_GRANT_REVERSAL_REASON];
  const prefixes = [POLICY_RECALC_REASON_PREFIX, PROFILE_RECALC_REASON_PREFIX, A2C_RECALC_REASON_PREFIX, EVENT_QUOTA_REASON].map((x) => `${x}:`);
  return sql`(coalesce(${reason}, '') = any(${`{${exact.join(',')}}`}::text[])
    or ${sql.join(prefixes.map((x) => sql`starts_with(coalesce(${reason}, ''), ${x})`), sql` or `)})`;
}

/**
 * a8ccc5ab — ADJUSTMENT HISTORY: the manual changes to this employee's balances whose EFFECTIVE date falls in
 * [from, to] — entries made through Leave Adjustments (and the festive grant), Leave B/F Data Import, and any other
 * entry the ledger's own classifier calls a configured (manual) adjustment. The automatic system entries (carry-forward
 * forfeits and recalculations: `classifyLedgerAdjustment` 'forfeit' | 'system') are left to Leave Entitlement, where
 * they already show (HR question 3). ONE bounded statement; the classification is the ledger owner's function.
 *
 * 0c66303a — and, of every year, the entitlement recalculations of the same employee, which stand under that list: the rows of
 * `listEntitlementRecalcAudit`, read in the same statement (core/leave-recalc-audit.ts).
 */
export async function leaveManagementAdjustmentsTx(
  tx: Tx,
  ctx: SessionContext,
  scope: LeaveInquiryContext,
  query: InquiryQuery,
  p: { from: string; to: string },
): Promise<{ rows: LeaveAdjustmentHistoryRow[]; more: boolean; recalculations: EntitlementRecalcAuditRow[] }> {
  const selection = await verifiedInquirySelectionTx(tx, ctx, scope, query);
  // 0bf0b3f9 D3 option A: logins are named through app.actor_display_names inside this statement (actorDisplayNameSql),
  // so the page costs the same statements with or without adjustments; the B/F run records a PERSON id (not a login),
  // so its creator is still read through person (unchanged).
  const [read] = await tx.execute<{ adjustments: {
    ledgerId: string; leaveTypeId: string; leaveType: string; leaveCode: string; effectiveOn: string; createdOn: string; days: string;
    reason: string | null; batchId: string | null; bfRunId: string | null; madeBy: string | null; bfCreatedBy: string | null; reversedAt: string | null;
    reversedBy: string | null; bfReversedBy: string | null;
    targetMode: string | null; targetedCount: number | null; writtenCount: number | null; criteria: unknown;
  }[]; recalculations: unknown }>(sql`
    select ${jsonRowsSql({
      row: sql`jsonb_build_object('ledgerId', l.id, 'leaveTypeId', l.leave_type_id, 'leaveType', lt.name, 'leaveCode', lt.code,
        'effectiveOn', l.effective_on::text,
        'createdOn', (coalesce(ab.created_at, bf.created_at, l.created_at) at time zone 'Asia/Kuala_Lumpur')::date::text,
        'days', l.days::text, 'reason', l.reason, 'batchId', l.adjustment_batch_id, 'bfRunId', l.bf_import_run_id,
        'madeBy', ${actorDisplayNameSql(sql`ab.actor_user_id`)}, 'bfCreatedBy', bfp.full_name,
        'reversedAt', coalesce(ab.reversed_at, bf.reversed_at)::text, 'reversedBy', ${actorDisplayNameSql(sql`ab.reversed_by_user_id`)},
        'bfReversedBy', ${actorDisplayNameSql(sql`bf.reversed_by_user_id`)},
        'targetMode', ab.target_mode, 'targetedCount', ab.targeted_count, 'writtenCount', ab.written_count, 'criteria', ab.criteria)`,
      from: sql`${leaveLedger} l
        inner join ${leaveType} lt on lt.id = l.leave_type_id
        inner join ${employment} e on e.id = l.employment_id
        left join ${leaveAdjustmentBatch} ab on ab.id = l.adjustment_batch_id
        left join ${leaveBfImportRun} bf on bf.id = l.bf_import_run_id
        left join ${person} bfp on bfp.id = bf.created_by_person_id`,
      where: sql`l.employment_id = ${selection.employmentId}::uuid and ${anyUuid(sql`e.company_id`, selection.companyIds)}
        and l.entry_type = 'adjustment' and l.effective_on >= ${p.from}::date and l.effective_on <= ${p.to}::date
        and not ${automaticAdjustmentSql(sql`l.reason`)}`,
      order: sql`l.effective_on desc, l.created_at desc, l.id desc`,
      limit: LEAVE_ADJUSTMENT_HISTORY_LIMIT + 1,
    })} as adjustments,
      ${entitlementRecalcAuditSql(selection.session.tenantId, selection.employmentId)} as recalculations
  `);
  if (!read) throw new Error('Adjustment History is unavailable.');
  const rows = read.adjustments;
  const more = rows.length > LEAVE_ADJUSTMENT_HISTORY_LIMIT;
  const kept = rows.slice(0, LEAVE_ADJUSTMENT_HISTORY_LIMIT).filter((r) => classifyLedgerAdjustment(r.reason) === 'config');
  return {
    more,
    recalculations: entitlementRecalcAuditRows(read.recalculations),
    rows: kept
      .map((r) => ({
        ledgerId: r.ledgerId, reference: `#${r.ledgerId.slice(0, 8)}`, leaveTypeId: r.leaveTypeId, leaveType: r.leaveType, leaveCode: r.leaveCode,
        effectiveOn: r.effectiveOn, createdOn: r.createdOn, days: Number(r.days), reason: r.reason,
        source: r.batchId ? 'adjustment' : r.bfRunId ? 'bfImport' : 'other',
        createdBy: r.madeBy ?? r.bfCreatedBy, reversedAt: r.reversedAt, reversedBy: r.reversedBy ?? r.bfReversedBy,
        batch: r.batchId ? { targetMode: r.targetMode ?? '', targetedCount: r.targetedCount ?? 0, writtenCount: r.writtenCount ?? 0, criteria: r.criteria } : null,
      })),
  };
}

/**
 * a8ccc5ab — the balance just before and just after ONE adjustment, for its Details (read for one opened row only):
 * the balance Leave Entitlement's own read gives for that leave type at the end of the effective date (`after`),
 * and that less this entry (`before`). `sameDay` counts the other entries of that balance on the same date, which are
 * also inside `after` (the screen says so when there are any). Null when the row is not this employee's adjustment.
 */
export async function leaveManagementAdjustmentBalanceTx(
  tx: Tx,
  ctx: SessionContext,
  scope: LeaveInquiryContext,
  query: InquiryQuery,
  ledgerId: string,
  locale: string,
): Promise<{ ledgerId: string; before: number; after: number; sameDay: number } | null> {
  const selection = await verifiedInquirySelectionTx(tx, ctx, scope, query);
  const [row] = await tx.execute<{ leaveTypeId: string; effectiveOn: string; days: string; sameDay: number }>(sql`
    select l.leave_type_id as "leaveTypeId", l.effective_on::text as "effectiveOn", l.days::text as days,
      (select count(*)::int from ${leaveLedger} o where o.employment_id = l.employment_id and o.leave_type_id = l.leave_type_id
        and o.effective_on = l.effective_on and o.id <> l.id) as "sameDay"
    from ${leaveLedger} l inner join ${employment} e on e.id = l.employment_id
    where l.id = ${ledgerId}::uuid and l.employment_id = ${selection.employmentId}::uuid and ${anyUuid(sql`e.company_id`, selection.companyIds)}
      and l.entry_type = 'adjustment'
  `);
  if (!row) return null;
  const balances = await leaveBalancesTx(tx, selection.session, selection.employmentId, locale, {
    includeHidden: true, includeArchived: true, includeIneligible: true, asOf: row.effectiveOn,
  });
  const b = balances.find((x) => x.leaveTypeId === row.leaveTypeId);
  if (!b) return null;
  const after = round2(Number(b.balance));
  return { ledgerId, before: round2(after - Number(row.days)), after, sameDay: row.sameDay };
}
