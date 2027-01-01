/** Board e51a0471 — Limitation of Overtime Work: what Attendance knows about it, for the payroll posting
 * (packs/payroll/overtime-limit.ts). Read-only, for many employees at once: every reader here is one or two statements,
 * whatever the number of employees. The caller holds Payroll authority over the company; the rows stay under its own access.
 *
 * The rule of a cut-off period is the Overtime Setting in force on the first day counted, for the Schedule Group the employee
 * had on that day. A change of the setting, or of the employee's group, inside the period therefore waits for the next one. */
import {and,desc,eq,inArray,lte,sql} from 'drizzle-orm';
import type {SessionContext,Tx} from '../../db/client';
import {attendanceGroupPolicyRevision} from '../../db/schema';
import {validateStoredAttendanceGroupPolicy,type AttendancePolicyMonthlyLimit} from '../../lib/attendance-group-policy';
import {addOvertimeMinutes,overtimeMinutes,overtimeMinutesOf,type OvertimeMinutes} from '../../lib/overtime-monthly-limit';
import {overtimeDate,overtimeUuid} from '../../lib/overtime-pattern-schema';
import {attendancePolicyStoredPartCount} from './policy-count-attribution';

/** One employee and the days counted for them: from their first day in the period at this employer to its last day. */
export type OvertimeLimitPeriod={employmentId:string;from:string;to:string};
export type OvertimeMonthlyLimitRule={revisionId:string;ruleId:string;limit:AttendancePolicyMonthlyLimit};
const uuids=(ids:readonly string[])=>`{${ids.map(id=>overtimeUuid(id,'employmentId')).join(',')}}`;
const dates=(values:readonly string[])=>`{${values.map(value=>overtimeDate(value,'date')).join(',')}}`;
/** The periods as rows of a statement: w(employment_id, first_day, last_day). */
const periodRows=(periods:readonly OvertimeLimitPeriod[])=>sql`unnest(${uuids(periods.map(row=>row.employmentId))}::uuid[],${dates(periods.map(row=>row.from))}::date[],${dates(periods.map(row=>row.to))}::date[]) as w(employment_id,first_day,last_day)`;

/** Whether any setting of this employer in force by the date limits overtime. The one statement a company without a limit pays. */
export async function hasOvertimeMonthlyLimitTx(tx:Tx,ctx:SessionContext,p:{companyId:string;date:string}):Promise<boolean>{
 return (await companiesWithOvertimeMonthlyLimitTx(tx,ctx,{companyIds:[p.companyId],date:p.date})).size>0;
}
/** Which of these employers limit overtime by the date (board 77cc26d7). One statement. */
export async function companiesWithOvertimeMonthlyLimitTx(tx:Tx,ctx:SessionContext,p:{companyIds:readonly string[];date:string}):Promise<Set<string>>{
 if(!p.companyIds.length)return new Set();
 const rows=await tx.selectDistinct({companyId:attendanceGroupPolicyRevision.companyId}).from(attendanceGroupPolicyRevision).where(and(eq(attendanceGroupPolicyRevision.tenantId,ctx.tenantId),
  inArray(attendanceGroupPolicyRevision.companyId,p.companyIds.map(id=>overtimeUuid(id,'companyId'))),lte(attendanceGroupPolicyRevision.effectiveFrom,overtimeDate(p.date,'date')),
  sql`(${attendanceGroupPolicyRevision.policy}->'overtime') ? 'monthlyLimit'`));
 return new Set(rows.map(row=>row.companyId));
}

/** The limit that governs each period; an employee without one is absent. Two statements.
 *
 * The group of the first day is the one recorded with the attendance of the earliest recorded day in the period (an attested
 * day keeps it in its own context), as every other dated overtime rule reads it: the employee's current group says nothing
 * about an earlier day. A rest day, off day or holiday without a shift of its own is recorded under the Standard group whatever
 * the employee's shift says (scheduleGroupLookupFrom), so such a day is passed over for the next one. Overtime that began the
 * evening before the period and is the only record in it uses that evening. */
export async function overtimeMonthlyLimitRulesTx(tx:Tx,ctx:SessionContext,p:{companyId:string;periods:readonly OvertimeLimitPeriod[]}):Promise<Map<string,OvertimeMonthlyLimitRule>>{
 const out=new Map<string,OvertimeMonthlyLimitRule>();if(!p.periods.length)return out;
 // One indexed look-up per employee inside the statement: the first day that tells the group, never the whole period's records.
 const group=sql`coalesce(a.calc_trace#>>'{schedule,ruleId}',a.attested_work_context#>>'{schedule,ruleId}')`;
 const told=sql`${group} is not null and (${group} is distinct from (select id from standard)
   or a.day_type='workday' and coalesce(a.calc_trace#>>'{schedule,source}',a.attested_work_context#>>'{schedule,source}','')<>'default-shift-rest')`;
 const recorded=await tx.execute<{employmentId:string;ruleId:string|null}>(sql`with standard as materialized (select r.id::text as id from attendance_rule r where r.tenant_id=${ctx.tenantId}::uuid and r.is_default limit 1)
  select w.employment_id::text as "employmentId",coalesce(inside.rule_id,before.rule_id) as "ruleId"
  from ${periodRows(p.periods)}
  left join lateral (select ${group} as rule_id from attendance a
    where a.tenant_id=${ctx.tenantId}::uuid and a.employment_id=w.employment_id and a.attendance_date between w.first_day and w.last_day and ${told}
    order by a.attendance_date limit 1) inside on true
  left join lateral (select ${group} as rule_id from attendance a
    where inside.rule_id is null and a.tenant_id=${ctx.tenantId}::uuid and a.employment_id=w.employment_id and a.attendance_date between w.first_day-2 and w.first_day-1 and ${told}
    order by a.attendance_date desc limit 1) before on true`);
 const groupOf=new Map(Array.from(recorded,row=>[row.employmentId,row.ruleId]));
 const ruleIds=[...new Set([...groupOf.values()].filter((id):id is string=>!!id))];if(!ruleIds.length)return out;
 const last=p.periods.reduce((latest,row)=>row.from>latest?row.from:latest,p.periods[0].from);
 const revisions=await tx.select({id:attendanceGroupPolicyRevision.id,ruleId:attendanceGroupPolicyRevision.ruleId,effectiveFrom:attendanceGroupPolicyRevision.effectiveFrom,policy:attendanceGroupPolicyRevision.policy})
  .from(attendanceGroupPolicyRevision).where(and(eq(attendanceGroupPolicyRevision.tenantId,ctx.tenantId),eq(attendanceGroupPolicyRevision.companyId,p.companyId),
   inArray(attendanceGroupPolicyRevision.ruleId,ruleIds),lte(attendanceGroupPolicyRevision.effectiveFrom,last)))
  // The order attendanceGroupPolicyOnTx chooses by: the latest start, then the latest saved.
  .orderBy(desc(attendanceGroupPolicyRevision.effectiveFrom),desc(attendanceGroupPolicyRevision.ordinal));
 for(const period of p.periods){
  const ruleId=groupOf.get(period.employmentId);if(!ruleId)continue;
  const revision=revisions.find(row=>row.ruleId===ruleId&&row.effectiveFrom<=period.from);if(!revision)continue;
  const {overtime}=validateStoredAttendanceGroupPolicy(revision.policy,4320);
  // Manual creates no attendance overtime, so there is nothing for its limit to count.
  if(overtime.enabled&&overtime.monthlyLimit)out.set(period.employmentId,{revisionId:revision.id,ruleId,limit:overtime.monthlyLimit});
 }
 return out;
}

/** Of these recorded overtime days, those whose schedule was an Off Day. An individually assigned pattern records an Off Day
 * as a working day with no scheduled hours; the schedule source kept with the attendance tells them apart. One statement. */
export async function offDayOvertimeSourcesTx(tx:Tx,ctx:SessionContext,p:{sourceIds:readonly string[]}):Promise<Set<string>>{
 if(!p.sourceIds.length)return new Set();
 const rows=await tx.execute<{id:string}>(sql`select s.id::text as id from attendance_overtime_source s join attendance a on a.id=s.attendance_id
  where s.tenant_id=${ctx.tenantId}::uuid and s.id=any(${uuids(p.sourceIds)}::uuid[]) and a.calc_trace#>>'{schedule,source}'='default-shift-rest'`);
 return new Set(Array.from(rows,row=>row.id));
}

/** Working-day overtime dated inside each period that an EARLIER regular payroll run of this employer has already taken for
 * payment. There is one regular run per company and month, so a run finds overtime of its own period in another run only
 * where the two cut-off periods share days (the cut-off day was changed between them). One statement. */
export async function postedWorkingDayOvertimeTx(tx:Tx,ctx:SessionContext,p:{companyId:string;payPeriod:string;periods:readonly OvertimeLimitPeriod[]}):Promise<Map<string,{minutes:OvertimeMinutes;payPeriods:string[]}>>{
 const out=new Map<string,{minutes:OvertimeMinutes;payPeriods:string[]}>();if(!p.periods.length)return out;
 const rows=await tx.execute<{employmentId:string;payPeriod:string;kind:string;numerator:string|null;denominator:string|null;sequence:number|null;calendarDate:string|null;dayClass:string|null;
   allocated:number|null;evidence:unknown}>(sql`select w.employment_id::text as "employmentId",b.pay_period as "payPeriod",c.binding_kind as kind,c.payable_numerator as numerator,c.payable_denominator as denominator,
   part.sequence,part.calendar_date::text as "calendarDate",part.day_class as "dayClass",part.allocated_payable_minutes as allocated,part.duration_evidence as evidence
  from ${periodRows(p.periods)}
  join attendance_overtime_source s on s.tenant_id=${ctx.tenantId}::uuid and s.employment_id=w.employment_id and s.attendance_date between w.first_day-2 and w.last_day
  join overtime_source_settlement st on st.source_id=s.id and st.released_at is null and st.mode='cash' and st.company_id=${p.companyId}::uuid
  join payroll_batch b on b.id=st.payroll_batch_id and b.run_type='regular' and b.pay_period<${p.payPeriod}
  join attendance_overtime_calculation c on c.id=st.calculation_id
  left join attendance_overtime_policy_part part on c.binding_kind='attendanceGroupPolicy' and part.calculation_id=c.id and part.day_class='normal' and part.calendar_date between w.first_day and w.last_day
  left join attendance a on a.id=s.attendance_id
  where part.calculation_id is not null or (c.binding_kind='assignedPattern' and s.attendance_date>=w.first_day and a.day_type='workday' and coalesce(a.calc_trace#>>'{schedule,source}','')<>'default-shift-rest')
  order by b.pay_period`);
 for(const row of rows){
  let minutes:OvertimeMinutes;
  if(row.kind==='attendanceGroupPolicy'){
   const count=attendancePolicyStoredPartCount({sequence:Number(row.sequence),calendarDate:row.calendarDate!,dayClass:row.dayClass!,allocatedPayableMinutes:row.allocated,durationEvidence:row.evidence});
   if(count===null)throw new Error('An earlier overtime record of this cut-off period cannot be read.');
   minutes=overtimeMinutes(BigInt(count));
  }else{
   const recorded=row.numerator===null||row.denominator===null?null:overtimeMinutesOf({numerator:row.numerator,denominator:row.denominator});
   if(!recorded)throw new Error('An earlier overtime record of this cut-off period cannot be read.');
   minutes=recorded;
  }
  const known=out.get(row.employmentId);
  out.set(row.employmentId,{minutes:known?addOvertimeMinutes(known.minutes,minutes):minutes,payPeriods:[...new Set([...(known?.payPeriods??[]),row.payPeriod])]});
 }
 return out;
}
