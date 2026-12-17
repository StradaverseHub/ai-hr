import type {Tx} from '../db/client';
/** Payroll eligibility is a payment fact, separate from continued employment.
 * These predicates never reactivate Personnel or widen database visibility. */
import {and,or,sql,lte,isNull,eq,inArray,type SQL,type AnyColumn} from 'drizzle-orm';
import {employment,compensation,payrollCycle,person} from '../db/schema';
import {employedByCompanyDuring} from './employment-company';
export type PayrollEligibilityRun={companyId:string;payPeriod:string;id?:string;batchId?:string;runType?:string;payrollCycleId?:string|null};
/** 7da649d3 (owner decision 2026-11-25) — payroll's last day is the EMPLOYMENT END DATE: the earlier of the termination
 * date and the Resignation Date. The Last Working Day is only the final physical working day (annual leave can be
 * cleared after it), so it is used only when both are empty (legacy records). PostgreSQL's least() ignores NULLs.
 * Employee Status and login keep reading the Last Working Day (app.employment_status_on); this is payroll only. */
export const payrollEmploymentEnd=sql<string|null>`coalesce(least(${employment.terminatedOn},${employment.resignationDate}),${employment.lastWorkingDate})`;
export function payrollPeriodBounds(period:string){const[y,m]=period.split('-').map(Number);return{start:period+'-01',end:period+'-'+String(new Date(Date.UTC(y,m,0)).getUTCDate()).padStart(2,'0')};}
/** Only committed explicit positive cash transactions can admit a former employee.
 * Exact cycle, employer, source date and consumption custody are checked again at calculation.
 * c44996cc — `attachedOnly`: only the transactions already on THIS run (attached to it, paid by it or waiting on it).
 * A selective RECALCULATION collects nothing new (generatePayslipsTx attaches only for a full generation or an
 * addition), so for a leaver already on the run these are the only items the recalculation can pay. A transaction
 * still waiting with no run is not this payslip's: it stays outstanding for the existing outstanding-payment route. */
export function outstandingPaymentPredicate(run:PayrollEligibilityRun,enabled:boolean,opts:{attachedOnly?:boolean}={}):SQL{
 if(!enabled)return sql`false`;
 const{start,end}=payrollPeriodBounds(run.payPeriod),id=run.id??run.batchId??null;
 if(opts.attachedOnly&&!id)return sql`false`;
 const cycle=(run.runType??'regular')==='regular'
  ?sql`(t.intended_cycle_id is null or exists(select 1 from payroll_cycle pc where pc.id=t.intended_cycle_id and pc.company_id=${run.companyId}::uuid and pc.tenant_id=t.tenant_id and pc.run_type='regular'))`
  :run.payrollCycleId?sql`t.intended_cycle_id=${run.payrollCycleId}::uuid`:sql`false`;
 return sql`(${payrollEmploymentEnd}<${start}::date and ${employment.hiredOn}<=${end}::date and exists(
  select 1 from payroll_individual_txn t left join pay_component item on item.id=t.component_id and item.tenant_id=t.tenant_id
  where t.tenant_id=${employment.tenantId} and t.employment_id=${employment.id} and t.company_id=${run.companyId}::uuid and t.pay_period=${run.payPeriod}
   and (t.kind='overtime' or (t.kind='earning' and (t.component_id is null or (item.id is not null and item.archived_at is null and not item.is_non_payable))))
   and t.amount>0 and t.txn_date>=${employment.hiredOn} and t.txn_date<=${end}::date
   and ${opts.attachedOnly?sql`t.batch_id=${id}::uuid`:sql`(t.batch_id is null or t.batch_id=${id}::uuid)`} and (t.consumed_batch_id is null or t.consumed_batch_id=${id}::uuid)
   and ${cycle} and (${employment.companyId}=${run.companyId}::uuid or exists(select 1 from assignment a where a.employment_id=${employment.id} and a.tenant_id=t.tenant_id and a.company_id=t.company_id and a.superseded_at is null and a.valid_from<=t.txn_date and (a.valid_to is null or a.valid_to>t.txn_date)))
 ))`;
}
/** The payroll population before Payroll Exclusion: employed by the company during the month, or a former employee
 * with an outstanding payment. Only the run page's excluded count reads it directly (board 6c833a14). */
export function payrollEmploymentBasePredicate(run:PayrollEligibilityRun,enabled:boolean):SQL{
 const{start,end}=payrollPeriodBounds(run.payPeriod);
 return or(and(employedByCompanyDuring(run.companyId,start,end),lte(employment.hiredOn,end),or(isNull(payrollEmploymentEnd),sql`${payrollEmploymentEnd}>=${start}::date`)),outstandingPaymentPredicate(run,enabled))!;
}
/** Board 6c833a14 — a live Payroll Exclusion of THIS company covers every day of the run's calendar month for the
 * employment. One correlated EXISTS on payroll_exclusion_employment_live_idx; the service refuses touching rows, so one
 * row is enough to cover a month. Read under the session's row security (payroll administrators of the company). */
export function payrollExclusionCoversPeriod(run:Pick<PayrollEligibilityRun,'companyId'|'payPeriod'>):SQL{
 const{start,end}=payrollPeriodBounds(run.payPeriod);
 return sql`exists(select 1 from payroll_exclusion px where px.tenant_id=${employment.tenantId} and px.employment_id=${employment.id}
  and px.company_id=${run.companyId}::uuid and px.removed_at is null and px.effective_from<=${start}::date
  and (px.effective_to is null or px.effective_to>=${end}::date))`;
}
/** Board 6c833a14 — a live Payroll Exclusion of `companyId` covers this one DAY of this employment. The day-level twin of
 * payrollExclusionCoversPeriod for the time-based pay reads (overtime, shift differential, worked hours): a day the
 * company does not pay because of an exclusion contributes nothing, exactly as a day another company owns (3c88d593 /
 * 1b0943d5 per-day ownership). One correlated EXISTS per row on payroll_exclusion_employment_live_idx, set-based. */
export function payrollExclusionCoversDay(companyId:string|SQL,tenantId:AnyColumn|SQL,employmentId:AnyColumn|SQL,day:AnyColumn|SQL):SQL{
 const company=typeof companyId==='string'?sql`${companyId}::uuid`:companyId;
 return sql`exists(select 1 from payroll_exclusion pxd where pxd.tenant_id=${tenantId} and pxd.employment_id=${employmentId}
  and pxd.company_id=${company} and pxd.removed_at is null and pxd.effective_from<=${day}
  and (pxd.effective_to is null or pxd.effective_to>=${day}))`;
}
/** Board 11feba6f (owner approved 2026-12-04) — this DAY is inside the employment's payroll tenure: on or after the hire
 * date and on or before the payroll end (payrollEmploymentEnd, the 7da649d3 owner; open when there is none). The
 * day-level twin of the window generatePayslipsTx prorates basic over (segHiredOn / segTerminatedOn), for the time-based
 * pay reads (overtime, shift differential, worked hours): a day after a leaver's pay end, or before a joiner's hire
 * date, contributes nothing, exactly like a day a Payroll Exclusion covers (6c833a14) or a day another company owns
 * (3c88d593). Written positively so an open end (NULL) keeps the day. Reads the employment row's own columns, so the
 * statement must have `employment` in scope (joined to the attendance row). */
export function payrollTenureCoversDay(day:AnyColumn|SQL):SQL{
 return sql`(${day}>=${employment.hiredOn} and (${payrollEmploymentEnd} is null or ${day}<=${payrollEmploymentEnd}))`;
}
const UUID_RE=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Board 11feba6f — which of these (employment, day) pairs fall OUTSIDE the employment's payroll tenure
 * (payrollTenureCoversDay), named for the refusal: the employee's name and code, the day, and the tenure bounds. One
 * statement for any number of pairs (unnest), for the formula overtime cash path, which pays settled days one by one. */
export async function payrollDaysOutsideTenureTx(tx:Tx,days:readonly{employmentId:string;date:string}[]):Promise<{employmentId:string;date:string;name:string;employeeCode:string|null;hiredOn:string;payEnd:string|null}[]>{
 const valid=days.filter(d=>UUID_RE.test(d.employmentId)&&/^\d{4}-\d{2}-\d{2}$/.test(d.date));
 if(!valid.length)return [];
 const rows=await tx.execute<{employmentId:string;date:string;name:string;employeeCode:string|null;hiredOn:string;payEnd:string|null}>(sql`
  select d.employment_id::text as "employmentId", d.day::text as date, p.full_name as name, ${employment.employeeCode} as "employeeCode",
   ${employment.hiredOn}::text as "hiredOn", ${payrollEmploymentEnd}::text as "payEnd"
  from unnest(${`{${valid.map(d=>d.employmentId).join(',')}}`}::uuid[], ${`{${valid.map(d=>d.date).join(',')}}`}::date[]) as d(employment_id, day)
  join ${employment} on ${employment.id}=d.employment_id
  join person p on p.id=${employment.personId}
  where not ${payrollTenureCoversDay(sql`d.day`)}
  order by d.day, d.employment_id`);
 return Array.from(rows);
}
/** Who a run pays: the base population less anyone a Payroll Exclusion takes out for the whole month (6c833a14). Every
 * consumer (generation, readiness, headcount, the reprocess lists, the run chooser, draft tax readiness, one-off
 * transaction widening) reads this one predicate, so they agree with no per-employee step. A partly excluded month
 * stays in the population and is paid for its remaining days (core/payroll.ts generatePayslipsTx). */
export function payrollEmploymentPredicate(run:PayrollEligibilityRun,enabled:boolean):SQL{
 return and(payrollEmploymentBasePredicate(run,enabled),sql`not ${payrollExclusionCoversPeriod(run)}`,sql`not ${payrollImportedHistoryCoversPeriod(run)}`)!;
}
/** 2c3ed4c6 — the pay cycles of THIS run that an imported month counts against, as a filter on the imported run's
 * `payroll_cycle_id` (alias `hb`): the regular run pays every regular cycle of the company (collectableCycleIds), any
 * other run only its own cycle; a non-regular run with no cycle of its own covers none. */
export function payrollImportedHistoryCycleFilter(run:Pick<PayrollEligibilityRun,'companyId'|'runType'|'payrollCycleId'>):SQL{
 if((run.runType??'regular')==='regular')return sql`hb.payroll_cycle_id in (select ihc.id from payroll_cycle ihc where ihc.company_id=${run.companyId}::uuid and ihc.run_type='regular')`;
 return run.payrollCycleId?sql`hb.payroll_cycle_id=${run.payrollCycleId}::uuid`:sql`false`;
}
/** 2c3ed4c6 — an IMPORTED result already finalises this employee for the run's month and cycle: an effective payslip of a
 * Payroll History import run (the payslip relation shows only effective results, so a reverted import no longer counts)
 * whose record did not start from an AIHR payslip. An import that corrected an AIHR payslip (its record's first revision
 * is that payslip, kind 'adopted') leaves the employee on the AIHR run exactly as before, so a reset and reprocess of that
 * run still pays them and the correction stays the month's figures. One uncorrelated sub-select per run (hashed by the
 * planner), so every consumer of payrollEmploymentPredicate stays one statement. */
export function payrollImportedHistoryCoversPeriod(run:Pick<PayrollEligibilityRun,'companyId'|'payPeriod'|'runType'|'payrollCycleId'>):SQL{
 return sql`(${employment.id} in (select hp.employment_id from payslip hp join payroll_batch hb on hb.id=hp.batch_id
  where hb.company_id=${run.companyId}::uuid and hb.pay_period=${run.payPeriod} and hb.history_import_attempt_id is not null and ${payrollImportedHistoryCycleFilter(run)}
   and not exists(select 1 from payroll_history_import_snapshot hs join payroll_history_import_revision hv on hv.record_id=hs.record_id and hv.kind='adopted' where hs.id=hp.id)))`;
}
/** 2c3ed4c6 — who an AIHR run leaves out because an import already finalised them (payrollImportedHistoryCoversPeriod):
 * the rest of the run's population (employed in the month, not excluded), named for the run's skipped list. One
 * statement, whatever the headcount. */
export async function payrollImportedHistorySkippedTx(tx:Tx,run:PayrollEligibilityRun,enabled:boolean):Promise<{employmentId:string;name:string;employeeCode:string|null}[]>{
 return tx.select({employmentId:employment.id,name:person.fullName,employeeCode:employment.employeeCode}).from(employment).innerJoin(person,eq(person.id,employment.personId))
  .where(and(payrollEmploymentBasePredicate(run,enabled),sql`not ${payrollExclusionCoversPeriod(run)}`,payrollImportedHistoryCoversPeriod(run)))
  .orderBy(person.fullName,employment.id);
}
/** A departed employee's reference pay record is the one at departure, never a later salary. */
export function payrollCompensationEffectiveOn(period:string):SQL{
 const{start,end}=payrollPeriodBounds(period),date=sql`case when ${payrollEmploymentEnd}<${start}::date then ${payrollEmploymentEnd} else ${end}::date end`;
 return and(isNull(compensation.supersededAt),sql`${compensation.validFrom}<=${date}`,sql`(${compensation.validTo} is null or ${compensation.validTo}>${date})`)!;
}

/** Match the existing multi-company owner: exact primary pick; first same-type secondary cycle. */
export async function payrollRunContextsTx(tx:Tx,companyIds:string[],payPeriod:string,payrollCycleId?:string):Promise<PayrollEligibilityRun[]>{
 if(!companyIds.length)return [];
 const rows=await tx.select().from(payrollCycle).where(and(inArray(payrollCycle.companyId,companyIds),isNull(payrollCycle.archivedAt))).orderBy(payrollCycle.sortOrder,payrollCycle.name);
 const primary=payrollCycleId?rows.find(row=>row.id===payrollCycleId):undefined;
 if(payrollCycleId&&!primary)return [];
 return companyIds.map(companyId=>{const cycle=primary?.companyId===companyId?primary:rows.find(row=>row.companyId===companyId&&row.runType===(primary?.runType??'regular'));return{companyId,payPeriod,runType:cycle?.runType??'regular',payrollCycleId:cycle?.id??null};});
}
