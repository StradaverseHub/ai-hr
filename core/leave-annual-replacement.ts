/**
 * a57a182b — which approved Annual Leave an application of a ticked leave type meets (lib/leave-annual-replacement.ts says what
 * then happens, core/leave.ts does it). One statement for any number of applications, under the reader's own row security, and the
 * same statement for the approval and for what the form and the approver are shown before it.
 *
 * `visible` is whether the reader may see the employee, and with them the ledger. A stand-in reads some leave of people they
 * cannot see: what came off the balance is then taken from the application, never from a ledger that answers with no row. The
 * approval does not go on without it. An approver outside the reporting line reads none of it here: migration 11220's
 * app.leave_replacement_waiting_outside() answers for the requests that wait for them, in the same shape.
 *
 * A leaf of the leave pack: it imports nothing from core/leave.ts.
 */
import { sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { uuidArrayParam } from '../db/sql-arrays';
import { annualReplacementReasonOf, type AnnualReplacementBlock, type AnnualReplacementMark } from '../lib/leave-annual-replacement';
import { formatDmy } from '../lib/date-display';
import { REPLACEMENT_BLOCK_KEY } from '../lib/leave-annual-replacement-words';
import { cancellationSplitGroupOfSql } from './leave-group-origin-sql';

type NamedType = { name: string; i18n: Record<string, { name: string }> | null };
const datesText = (dates: readonly string[]) => dates.map((date) => formatDmy(date)).join(', ');

/** Owner decisions D5 and D2 — the leave cannot be approved, because approved Annual Leave on the same dates cannot be replaced
 *  safely. Nothing was changed. `block` says why, and with it who has to do what first. */
export class AnnualLeaveReplacementBlockedError extends Error {
  constructor(readonly block: AnnualReplacementBlock, readonly type: NamedType, readonly dates: readonly string[]) {
    super(`This ${type.name} cannot be approved yet. ${block === 'halfDay'
      ? `The employee has a full day of approved Annual Leave on ${datesText(dates)}. Ask the employee to apply for the full day.`
      : block === 'emergency'
        ? `The Annual Leave on ${datesText(dates)} is part of an Emergency Leave application. Ask HR to cancel that Annual Leave first.`
        : `The Annual Leave on ${datesText(dates)} has unpaid days in a payroll that is closed. Ask Payroll HR to review it first.`}`);
    this.name = 'AnnualLeaveReplacementBlockedError';
  }
}

/** Owner decision D2 — half a day of leave was asked for on a date the employee has a full day of approved Annual Leave. */
export class AnnualLeaveFullDayRequiredError extends Error {
  constructor(readonly type: NamedType, readonly dates: readonly string[]) {
    super(`There is a full day of approved Annual Leave on ${datesText(dates)}. Apply for ${type.name} for the full day.`);
    this.name = 'AnnualLeaveFullDayRequiredError';
  }
}

/** Plan item 7 — Annual Leave that still waits cannot be approved for a date that already has approved leave of a ticked type. */
export class AnnualLeaveDateTakenError extends Error {
  constructor(readonly type: NamedType, readonly dates: readonly string[]) {
    super(`This Annual Leave cannot be approved for ${datesText(dates)}. The employee has approved ${type.name} on the same date.`);
    this.name = 'AnnualLeaveDateTakenError';
  }
}

/** One of the three refusals above as what its sentence needs (`leave.annualReplacement`), or null for any other error. `own`: the
 *  reader is the employee. Every screen and the phone word it through lib/leave-annual-replacement-words.ts. */
export function annualReplacementRefusal(error: unknown, own: boolean): { key: string; type: NamedType; dates: readonly string[] } | null {
  if (error instanceof AnnualLeaveReplacementBlockedError) return { key: REPLACEMENT_BLOCK_KEY[error.block], type: error.type, dates: error.dates };
  if (error instanceof AnnualLeaveFullDayRequiredError) return { key: own ? 'fullDayOwn' : 'fullDayOther', type: error.type, dates: error.dates };
  return error instanceof AnnualLeaveDateTakenError ? { key: 'annualTaken', type: error.type, dates: error.dates } : null;
}

/** leaveTypeIs(type, 'annual') in SQL, for the leave type read as `alias`. True or false, also for a type without a role (a customer's
 *  Medical Leave has none), so that `not` of it holds: role='annual' alone would answer NULL for it. */
export const annualLeaveTypeSql = (alias: string): SQL<boolean> => sql.raw(`(coalesce(${alias}.role,'')='annual' or (coalesce(${alias}.role,'')='' and upper(${alias}.code)='ANNUAL'))`) as SQL<boolean>;
/** leaveTypeReplacesAnnualLeave in SQL, for the leave type read as `alias`. */
export const replacesAnnualLeaveSql = (alias: string): SQL<boolean> => sql`(${sql.raw(alias)}.replaces_annual_leave and ${sql.raw(alias)}.entitlement_type<>'none'
  and not ${annualLeaveTypeSql(alias)} and not ${sql.raw(`(coalesce(${alias}.role,'')='emergency' or (coalesce(${alias}.role,'')='' and upper(${alias}.code)='EMERGENCY'))`)})`;

/** Whether an application that waits, read as `request` with its leave type as `type`, meets approved Annual Leave at all. Asked in the
 *  statement that reads the application: only then is what the approval would do worked out. */
export const meetsAnnualLeaveSql = (request: string, type: string): SQL<boolean> => sql`(${sql.raw(`${request}.status='pending'`)} and ${replacesAnnualLeaveSql(type)} and exists(select 1
  from leave_request met join leave_type met_type on met_type.id=met.leave_type_id and ${annualLeaveTypeSql('met_type')}
  where ${sql.raw(`met.employment_id=${request}.employment_id and met.status='approved' and met.start_date<=${request}.end_date and met.end_date>=${request}.start_date`)}))`;

/** The other way round: whether the Annual Leave application `requestId` meets approved leave of a ticked type at all. */
export const meetsReplacingLeaveSql = (requestId: string): SQL<boolean> => sql`exists(select 1
  from leave_request asked join leave_type asked_type on asked_type.id=asked.leave_type_id and ${annualLeaveTypeSql('asked_type')}
  join leave_request met on met.employment_id=asked.employment_id and met.id<>asked.id and met.status='approved' and met.start_date<=asked.end_date and met.end_date>=asked.start_date
  join leave_type met_type on met_type.id=met.leave_type_id and ${replacesAnnualLeaveSql('met_type')} where asked.id=${requestId}::uuid)`;

/** Whether the reader may read this employee's leave ledger, asked of row security itself: the ledger and the job records follow one
 *  rule (the employees the reader sees, worked out once for the statement), so a row of either proves it. No row of either proves
 *  nothing, and is never taken as a ledger without entries. */
const ledgerReadableSql = (employment: SQL): SQL<boolean> => sql`(exists(select 1 from leave_ledger seen_entry where seen_entry.employment_id=${employment})
  or exists(select 1 from assignment seen_job where seen_job.employment_id=${employment}))`;

/** What is needed to count the days of an application, saved or not. */
export type ChargeableLeave = {
  id: string; employmentId: string; startDate: string; endDate: string; durationType: string; halfDayEdge: string | null; days: string;
  halfShiftFullDeduction: boolean | null; counting: string | null; dayTypeInclusion: unknown;
  /** Of an application decided date by date, the dates it still holds; null for one decided whole. */
  dates: string[] | null;
};
export type MetAnnualLeave = {
  visible: boolean;
  leave: ChargeableLeave;
  annual: ChargeableLeave & {
    unpaidDays: string | null;
    /** What came off the balance. Null: this reader cannot know it. */
    charged: string | null;
    /** Part of an application that is not split: Emergency Leave. */
    grouped: boolean;
    hiredOn: string | null; leaveCycle: string | null; yearCycleOverride: string | null;
  };
};

/** One application as `ChargeableLeave`, as jsonb. `held`: the date-by-date statuses it still holds. */
const chargeableSql = (r: string, t: string, held: string): SQL => sql.raw(`jsonb_build_object('id',${r}.id,'employmentId',${r}.employment_id,'startDate',${r}.start_date,'endDate',${r}.end_date,
  'durationType',${r}.duration_type,'halfDayEdge',${r}.half_day_edge,'days',${r}.days::text,'halfShiftFullDeduction',${r}.half_shift_full_deduction,
  'counting',${t}.counting,'dayTypeInclusion',${t}.day_type_inclusion,
  'dates',(select case when count(*)>0 then coalesce(jsonb_agg(d.leave_date order by d.leave_date) filter (where d.status in (${held})),'[]'::jsonb) end
    from leave_request_date d where d.leave_request_id=${r}.id))`);

const metSql = (wanted: SQL, also: SQL = sql``): SQL => sql`with wanted as materialized (${wanted})
  select ${also}coalesce(jsonb_agg(jsonb_build_object('visible',seen.visible,'leave',w.leave,'annual',${chargeableSql('lr', 't', "'approved'")}||jsonb_build_object(
      'unpaidDays',lr.unpaid_days::text,
      'charged',case when seen.visible then (select coalesce(-sum(ll.days),0) from leave_ledger ll where ll.source_request_id=lr.id)
        when lr.unpaid_days=0 then 0 when lr.imported_history then null
        else greatest(coalesce((select sum(d.days) from leave_request_date d where d.leave_request_id=lr.id and d.status='approved'),lr.days)-coalesce(lr.unpaid_days,0),0) end::text,
      'grouped',lr.parent_group_id is not null and not ${cancellationSplitGroupOfSql('lr')},
      'hiredOn',e.hired_on,'leaveCycle',c.leave_cycle,'yearCycleOverride',t.year_cycle_override)) order by lr.start_date,lr.id),'[]'::jsonb) as met
  from wanted w
  join leave_request lr on lr.employment_id=w.employment_id and lr.status='approved' and lr.start_date<=w.end_date and lr.end_date>=w.start_date
  join leave_type t on t.id=lr.leave_type_id and ${annualLeaveTypeSql('t')}
  cross join lateral (select ${ledgerReadableSql(sql`lr.employment_id`)} as visible) seen
  left join employment e on e.id=lr.employment_id left join company c on c.id=e.company_id`;

const waitingSql = (requestIds: readonly string[]): SQL => sql`select r.employment_id,r.start_date,r.end_date,${chargeableSql('r', 'rt', "'pending','approved'")} as leave
    from leave_request r join leave_type rt on rt.id=r.leave_type_id and ${replacesAnnualLeaveSql('rt')}
    where r.status='pending' and r.id in (select value::uuid from jsonb_array_elements_text(${JSON.stringify([...requestIds])}::jsonb))`;

/** For applications that wait for a decision, by id: those of a ticked leave type, with each approved Annual Leave they meet. */
export async function annualLeaveMetByRequestsTx(tx: Tx, requestIds: readonly string[]): Promise<MetAnnualLeave[]> {
  if (requestIds.length === 0) return [];
  const [row] = await tx.execute<{ met: MetAnnualLeave[] }>(metSql(waitingSql(requestIds)));
  return row?.met ?? [];
}

/** For the one application whose last approval is being taken: itself, what it meets, and whether Annual Leave that still waits holds
 *  a date of it as approved already (it is decided date by date). Null: this approver cannot read the employee's leave and its
 *  ledger, so nothing may be concluded from what the read returned. */
export async function annualLeaveMetAtApprovalTx(
  tx: Tx, p: { requestId: string; employmentId: string },
): Promise<{ leave: ChargeableLeave; met: MetAnnualLeave[]; waiting: boolean } | null> {
  const [row] = await tx.execute<{ readable: boolean; leave: ChargeableLeave | null; waiting: boolean; met: MetAnnualLeave[] }>(metSql(waitingSql([p.requestId]), sql`
    ${ledgerReadableSql(sql`${p.employmentId}::uuid`)} as readable,(select w0.leave from wanted w0) as leave,
    exists(select 1 from wanted w1 join leave_request r on r.employment_id=w1.employment_id and r.status='pending' and r.start_date<=w1.end_date and r.end_date>=w1.start_date
      join leave_type t on t.id=r.leave_type_id and ${annualLeaveTypeSql('t')}
      join leave_request_date d on d.leave_request_id=r.id and d.status='approved' and d.leave_date between w1.start_date and w1.end_date) as waiting,`));
  return row?.readable === true && row.leave ? { leave: row.leave, met: row.met, waiting: row.waiting } : null;
}

/** For an application that is not saved yet. The caller asked whether its leave type is ticked. */
export async function annualLeaveMetByApplicationTx(tx: Tx, leave: ChargeableLeave): Promise<MetAnnualLeave[]> {
  const [row] = await tx.execute<{ met: MetAnnualLeave[] }>(metSql(sql`select ${leave.employmentId}::uuid as employment_id,${leave.startDate}::date as start_date,
    ${leave.endDate}::date as end_date,${JSON.stringify(leave)}::jsonb as leave`));
  return row?.met ?? [];
}

/** The same for the applications that wait for the caller although they cannot see the employee: their own turn, or the person's
 *  they stand in for. The database decides which those are. */
export async function annualLeaveMetOutsideTx(tx: Tx, requestId: string | null): Promise<MetAnnualLeave[]> {
  const [row] = await tx.execute<{ met: MetAnnualLeave[] }>(sql`select app.leave_replacement_waiting_outside(${requestId}::uuid) as met`);
  return row?.met ?? [];
}

/** The approved leave of a ticked type that an Annual Leave application which still waits meets. Nothing for any other application. */
export async function approvedLeaveMetByAnnualTx(tx: Tx, requestId: string): Promise<{ annual: ChargeableLeave; leave: ChargeableLeave & NamedType }[]> {
  return [...await tx.execute<{ annual: ChargeableLeave; leave: ChargeableLeave & NamedType }>(sql`
    select ${chargeableSql('r', 'rt', "'pending','approved'")} as annual,
      ${chargeableSql('lr', 't', "'approved'")}||jsonb_build_object('name',t.name,'i18n',t.i18n) as leave
    from leave_request r
    join leave_type rt on rt.id=r.leave_type_id and ${annualLeaveTypeSql('rt')}
    join leave_request lr on lr.employment_id=r.employment_id and lr.id<>r.id and lr.status='approved' and lr.start_date<=r.end_date and lr.end_date>=r.start_date
    join leave_type t on t.id=lr.leave_type_id and ${replacesAnnualLeaveSql('t')}
    where r.id=${requestId}::uuid order by lr.start_date,lr.id`)];
}

/** The dates that Annual Leave applications which still wait already hold as approved (they are decided date by date), and that
 *  approved leave now takes: those dates stop counting for the application, so the rest of it can still be decided. */
export async function releaseApprovedAnnualDatesTx(tx: Tx, p: { employmentId: string; dates: readonly string[] }): Promise<{ id: string; dates: string[] }[]> {
  if (p.dates.length === 0) return [];
  return [...await tx.execute<{ id: string; dates: string[] }>(sql`with released as (
    update leave_request_date d set status='cancelled' from leave_request r join leave_type t on t.id=r.leave_type_id and ${annualLeaveTypeSql('t')}
    where d.leave_request_id=r.id and r.employment_id=${p.employmentId}::uuid and r.status='pending' and d.status='approved'
      and d.leave_date in (select value::date from jsonb_array_elements_text(${JSON.stringify([...p.dates])}::jsonb))
    returning r.id,d.leave_date)
    select id::text as id,jsonb_agg(leave_date order by leave_date) as dates from released group by id order by id`)];
}

type StoredMark = { by: { id: string; role: string | null; code: string; startDate: string; endDate: string } | null;
  adjusted: AnnualReplacementMark['adjusted']; replaced: AnnualReplacementMark['replaced'] | null };
/**
 * What an application says about a replacement that has happened, as one column of the statement that reads the application as
 * `alias`, so a list asks nothing more for it; `annualReplacementMarkOf` reads it. From the stored rows, so the employee, HR and an
 * approver read the same, each under their own row security.
 */
export const annualReplacementMarkSql = (alias: string): SQL => sql.raw(`jsonb_build_object(
      'by',case when ${alias}.replaced_by_request_id is not null then (select jsonb_build_object('id',b.id,'role',bt.role,'code',bt.code,'startDate',b.start_date,'endDate',b.end_date)
        from leave_request b join leave_type bt on bt.id=b.leave_type_id where b.id=${alias}.replaced_by_request_id) end,
      'adjusted',case when ${alias}.status='approved' and ${alias}.parent_group_id is not null then (select jsonb_build_object('replaced',sum(g.days) filter (where g.replaced_by_request_id is not null),'total',sum(g.days),
          'on',(max(b.decided_at) at time zone 'Asia/Kuala_Lumpur')::date)
        from leave_request g left join leave_request b on b.id=g.replaced_by_request_id
        where g.parent_group_id=${alias}.parent_group_id and g.employment_id=${alias}.employment_id having count(g.replaced_by_request_id)>0) end,
      'replaced',(select jsonb_agg(jsonb_build_object('id',a.id,'startDate',a.start_date,'endDate',a.end_date) order by a.start_date,a.id) from leave_request a where a.replaced_by_request_id=${alias}.id))`);
/** Null for an application without a part in a replacement. */
export const annualReplacementMarkOf = ({ by, adjusted, replaced }: StoredMark): AnnualReplacementMark | null => (by || adjusted || replaced ? {
  replacedBy: by && { id: by.id, reason: annualReplacementReasonOf(by), startDate: by.startDate, endDate: by.endDate },
  adjusted: adjusted && { replaced: Number(adjusted.replaced), total: Number(adjusted.total), on: adjusted.on },
  replaced: replaced ?? [],
} : null);
/** What stored applications carry beside their own fields, by id: their part in a replacement, and the reference an imported one came
 *  with. One statement; an application without either is absent. */
export async function storedLeaveNotesTx(tx: Tx, requestIds: readonly string[]): Promise<{ replacements: Map<string, AnnualReplacementMark>; references: Map<string, string> }> {
  const rows = requestIds.length === 0 ? [] : await tx.execute<{ id: string; reference: string | null; mark: StoredMark }>(sql`
    select r.id,r.external_reference as reference,${annualReplacementMarkSql('r')} as mark from leave_request r where r.id=any(${uuidArrayParam([...new Set(requestIds)])})`);
  const replacements = new Map<string, AnnualReplacementMark>(), references = new Map<string, string>();
  for (const { id, reference, mark } of rows) {
    const replacement = annualReplacementMarkOf(mark), named = reference?.trim();
    if (replacement) replacements.set(id, replacement);
    if (named) references.set(id, named);
  }
  return { replacements, references };
}
