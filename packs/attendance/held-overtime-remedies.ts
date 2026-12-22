/**
 * Board cd72cebb (second review, item 1) — what frees an overtime day that holds a payroll run. The day's recorded result is
 * refused; this says which of the things HR can do fits it, from the same records the refusal came from:
 *  - 'moved'    the day was recorded under another employer than the one proven for it now: a transfer entered later with an
 *               earlier date. Its overtime source keeps the employer it was recorded under (0551), so every step below is refused
 *               or changes nothing, and none of them is named;
 *  - 'decide'   an overtime request of the day, or the unclocked work recorded for it, still waits for a decision;
 *  - 'withdraw' an approved overtime plan of the day is bound to another employer or another dated Overtime Setting than the one
 *               in force for the day (policy-plan-input.ts refuses it as policyBindingUnavailable). A plan older than the first
 *               setting is not one of them: it keeps its day on the older calculation (policy-selection.ts);
 *  - 'clock'    a clock-in or clock-out is missing, or a clock time is not the employee's own: HR entered or corrected it, or a clocking
 *               file brought it. A dated Overtime Setting counts captured clockings only (policy-clock-input.ts, ADR-0134), so adding
 *               or correcting a time leaves the day held. The employee's own complete clockings, put back, free it; so does unclocked
 *               work, which needs a day without clockings and a setting that allows it and pays Actual Hours: the other Auto methods need a
 *               planned time, which unclocked work cannot have, and Manual refuses it. Not said while that work waits: 'decide' is;
 *  - 'range'    the day's minutes lie beyond the last range of its Overtime Pattern (94b2edd0), as the current calculation recorded;
 *               that is the one from before the clock times changed while 'clock' fits, so it is not said then.
 *               Only a company that takes its rules from patterns has it. A changed pattern never starts in the past, so it counts
 *               later days and leaves this one as it is.
 * A day none of them explains is left out, and the reader is told every remedy. Read-only, two statements whatever the number of
 * days (a refusal shows ten), under the caller's own row access. Requests matter only where the setting pays by them.
 */
import {sql} from 'drizzle-orm';
import type {SessionContext,Tx} from '../../db/client';
import {provenCompanyDatesTx} from '../../core/employment-company';
import {OVERTIME_HELD_REMEDIES,type OvertimeHeldRemedy} from '../../lib/overtime-held';
import {legacyAttendancePolicyAdmissionSql} from './policy-selection';

export async function heldOvertimeRemediesTx(tx:Tx,ctx:SessionContext,days:readonly {employmentId:string;date:string}[]):Promise<Map<string,OvertimeHeldRemedy[]>>{
 const found=new Map<string,OvertimeHeldRemedy[]>();
 if(!days.length)return found;
 const companies=await provenCompanyDatesTx(tx,days),points=days.map(({employmentId,date})=>{
  const company=companies.get(`${employmentId}|${date}`);
  return {employmentId,date,companyId:company?.companyId&&!company.reason?company.companyId:null};
 });
 const rows=await tx.execute<{employment_id:string;date:string}&Record<OvertimeHeldRemedy,boolean|null>>(sql`
  select d."employmentId" as employment_id,d.date::text as date,recorded.elsewhere as moved,
   not recorded.elsewhere and (recorded.attesting or coalesce(chosen.by_request,false) and exists(select 1 from public.attendance_correction c where c.tenant_id=a.tenant_id
     and c.employment_id=a.employment_id and c.attendance_date=a.attendance_date and c.requested_ot_minutes is not null and c.status='pending')) as decide,
   not recorded.elsewhere and coalesce(chosen.by_request,false) and exists(select 1 from public.attendance_correction
     left join public.attendance_policy_request_contract on attendance_policy_request_contract.correction_id=attendance_correction.id
      and attendance_policy_request_contract.tenant_id=attendance_correction.tenant_id
     where attendance_correction.tenant_id=a.tenant_id and attendance_correction.employment_id=a.employment_id and attendance_correction.attendance_date=a.attendance_date
      and attendance_correction.requested_ot_minutes is not null and attendance_correction.status='approved'
      and (attendance_policy_request_contract.company_id is distinct from chosen.company_id
       or attendance_policy_request_contract.policy_binding->>'revisionId' is distinct from chosen.id::text)
      and not ${legacyAttendancePolicyAdmissionSql(ctx,{companyId:sql`chosen.company_id`,ruleId:sql`chosen.rule_id`,date:sql`a.attendance_date`})}) as withdraw,
   not recorded.elsewhere and recorded.unclocked and not recorded.attesting as clock,
   not recorded.elsewhere and not recorded.unclocked and coalesce(recorded.reason='rangeNotCovered',false) as range
  from jsonb_to_recordset(${JSON.stringify(points)}::jsonb) as d("employmentId" uuid,date date,"companyId" uuid)
  join public.attendance a on a.tenant_id=${ctx.tenantId}::uuid and a.employment_id=d."employmentId" and a.attendance_date=d.date
  cross join lateral (select exists(select 1 from public.attendance_overtime_source o where o.tenant_id=a.tenant_id and o.employment_id=a.employment_id
     and o.attendance_date=a.attendance_date and o.company_id<>d."companyId") as elsewhere,
    a.attested_work_correction_id is null and (a.check_in_at is null or a.check_out_at is null or exists(select 1 from public.attendance_punch p
     where p.tenant_id=a.tenant_id and p.attendance_id=a.id and p.voided_at is null and p.clock_capture_id is null)) as unclocked,
    exists(select 1 from public.attendance_correction w where w.tenant_id=a.tenant_id and w.employment_id=a.employment_id and w.attendance_date=a.attendance_date
     and w.status='pending' and w.original_clock_snapshot->'unclockedWork' is not null) as attesting,
    (select e.evidence#>>'{policyExecutionProposal,duration,reason}' from public.attendance_overtime_source o
     join public.attendance_overtime_calculation_evidence e on e.calculation_id=o.current_calculation_id
     where o.tenant_id=a.tenant_id and o.employment_id=a.employment_id and o.attendance_date=a.attendance_date) as reason) recorded
  left join lateral (select r.id,r.company_id,r.rule_id,
     r.policy#>>'{overtime,enabled}'='true' and (r.policy#>>'{overtime,approval}'='manual' or r.policy#>>'{overtime,autoMethod}'<>'actual') as by_request
    from public.attendance_group_policy_revision r where r.tenant_id=a.tenant_id and r.company_id=d."companyId"
     and r.rule_id::text=a.calc_trace#>>'{schedule,ruleId}' and r.effective_from<=d.date order by r.effective_from desc,r.ordinal desc limit 1) chosen on true`);
 for(const row of rows){
  const remedies=OVERTIME_HELD_REMEDIES.filter(remedy=>row[remedy]===true);
  if(remedies.length)found.set(`${row.employment_id}|${row.date}`,remedies);
 }
 return found;
}
