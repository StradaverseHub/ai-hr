/** Board 94b2edd0 — the switch-over check as a background job on the shared bulk-job kernel (kind `overtime_rules_comparison`,
 * migration 10440; default lane). Read-only for attendance and pay: it writes only its own report.
 *
 * Preparation reads the company's settings, its last three closed pay months and the attendance days those months' closed
 * runs paid. Each step then takes one employee's month: every day is worked out again by the overtime owners with the rules
 * of the Overtime Pattern that would apply on the chosen start date (packs/attendance/overtime-input.ts
 * proposedOvertimeInputTx) and compared with what was recorded (packs/attendance/overtime-comparison.ts, which knows nothing
 * of this switch-over). A step takes no exclusive lock, so clocking, payroll and settings carry on. The report counts only
 * once every employee is in it: one that could not be compared fails the job and leaves the report unfinished, which the
 * switch refuses. */
import {and,eq,isNull,sql} from 'drizzle-orm';
import type {SessionContext,Tx} from '../db/client';
import {overtimeRulesComparison,overtimeRulesComparisonAmount,overtimeRulesComparisonLine} from '../db/schema';
import {isCalendarDate} from '../lib/calendar-date';
import {todayInKualaLumpur} from '../lib/hr-date';
import {OVERTIME_RULES_COMPARISON_JOB,overtimeRulesMonth,overtimeRulesPlanGroups,type OvertimeDayUnavailable,type OvertimeRulesPlan} from '../lib/overtime-rules-comparison';
import {compareOvertimeDaysTx,proposedOvertimeInputTx} from '../packs/attendance/service';
import {closedBatchesCoveringAttendanceDates} from '../packs/payroll/service';
import type {BulkJobRow} from './bulk-job';
import type {BulkJobHandler,BulkJobPrepared,BulkJobRefused,BulkJobStepOutcome} from './bulk-job-worker';
import {withAttendanceTenant} from './module-gate';
import {OvertimeRulesSwitchRefused,assertOvertimeRulesPayrollTx,overtimeRulesAdministratorTx,overtimeRulesNamedPatternsTx,overtimeRulesSettingsTx,overtimeRulesSwitchable} from './overtime-rules-switch';

export type OvertimeRulesComparisonInput={companyId:string;effectiveFrom:string;comparisonId:string};
type Step={employmentId:string;month:string;/** Compared. */dates:string[];/** Counted with this reason, not compared. */noSetting:string[];manualThen:string[]};
type Report={months:string[];digest:string;plan:OvertimeRulesPlan};
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const REFUSED='This check can no longer run for this company. Open Schedule › Overtime and start it again.';
const TOO_MANY='This company has more Overtime Pattern Eligibility entries than one check can read. End the ones that are no longer used, then start it again.';
function inputOf(job:BulkJobRow):OvertimeRulesComparisonInput{
 const input=job.input as OvertimeRulesComparisonInput|null;
 if(!input||!UUID.test(input.companyId)||!UUID.test(input.comparisonId)||!isCalendarDate(input.effectiveFrom))throw new Error('This check is not valid. Start it again.');
 return input;
}
const label=(tx:Tx,phase:string)=>tx.execute(sql`select set_config('application_name',${`aihr-bulk:${OVERTIME_RULES_COMPARISON_JOB}:${phase}`},true)`);
const monthStart=(period:string,months=0)=>{const [year,month]=period.split('-').map(Number);return new Date(Date.UTC(year,month-1+months,1)).toISOString().slice(0,10);};

type ClosedDay={employment_id:string;dates:string[]|null;no_setting:string[]|null;manual_then:string[]|null};
/** The attendance days the last closed months paid, per employee and month. `dates` were worked out by a Schedule Group's own rules and
 * are compared. The other two lists are the days of groups that are on Auto today, from before their Overtime Setting started and
 * from when they were still on Manual. Those are counted with their reason, never dropped.
 *
 * It starts from the company's own assignments, so it reads the attendance of its employees and of nobody else's. A month holds
 * the days Payroll pays OVERTIME for in it (`cutOff`), which can differ from the attendance cut-off, and counts only the
 * runs of `runIds`. */
export async function overtimeRulesClosedDaysTx(tx:Tx,ctx:SessionContext,p:{companyId:string;months:readonly string[];runIds:readonly string[];autoRuleIds:readonly string[]}):Promise<Step[]>{
 if(!p.months.length||!p.autoRuleIds.length)return [];
 const months=[...p.months].sort();
 // A cut-off window never starts before the previous calendar month, nor ends after its own (payroll-closed-runs).
 const from=monthStart(months[0],-1),before=monthStart(months[months.length-1],1),auto=sql`(select jsonb_array_elements_text(${JSON.stringify(p.autoRuleIds)}::jsonb))`;
 const rows=Array.from(await tx.execute<ClosedDay>(sql`
  with member as (select s.employment_id,greatest(s.valid_from,${from}::date) as first,least(coalesce(s.valid_to,${before}::date),${before}::date) as past from assignment s
    where s.tenant_id=${ctx.tenantId}::uuid and s.company_id=${p.companyId}::uuid and s.superseded_at is null and s.valid_from<${before}::date and (s.valid_to is null or s.valid_to>${from}::date)),
  day as (select a.employment_id,to_char(a.attendance_date,'YYYY-MM-DD') as on_date,a.calc_trace->'schedule'->>'ruleId' as rule_id,a.attendance_date,a.attested_work_correction_id is not null as attested
   from member m join attendance a on a.tenant_id=${ctx.tenantId}::uuid and a.employment_id=m.employment_id and a.attendance_date>=m.first and a.attendance_date<m.past
   where a.check_in_at is not null or a.check_out_at is not null
    or exists(select 1 from attendance_overtime_source o where o.tenant_id=a.tenant_id and o.employment_id=a.employment_id and o.attendance_date=a.attendance_date and o.current_calculation_id is not null)),
  revision as (select r.rule_id::text as rule_id,r.effective_from,lead(r.effective_from) over(partition by r.rule_id order by r.effective_from,r.ordinal) as ends,(r.policy->'overtime'->>'enabled')='true' as enabled
   from attendance_group_policy_revision r where r.tenant_id=${ctx.tenantId}::uuid and r.company_id=${p.companyId}::uuid)
  select d.employment_id,array_agg(distinct d.on_date order by d.on_date) filter(where v.enabled or d.attested) as dates,
   array_agg(distinct d.on_date order by d.on_date) filter(where v.rule_id is null and not d.attested and d.rule_id in ${auto}) as no_setting,
   array_agg(distinct d.on_date order by d.on_date) filter(where not v.enabled and not d.attested and d.rule_id in ${auto}) as manual_then
  from day d left join revision v on v.rule_id=d.rule_id and v.effective_from<=d.attendance_date and (v.ends is null or v.ends>d.attendance_date)
  group by d.employment_id order by d.employment_id`));
 const entries=rows.flatMap(row=>([['dates',row.dates],['noSetting',row.no_setting],['manualThen',row.manual_then]] as const)
  .flatMap(([kind,dates])=>(dates??[]).map(date=>({employmentId:row.employment_id,date,kind}))));
 const counted=new Set(p.runIds),wanted=new Set(months),owned=new Map<string,string>();
 for(const run of await closedBatchesCoveringAttendanceDates(tx,{companyId:p.companyId,entries,cutOff:'overtime'}))if(counted.has(run.batchId)&&wanted.has(run.payPeriod))
  for(const entry of run.entries)if(!owned.has(entry.employmentId+'|'+entry.date))owned.set(entry.employmentId+'|'+entry.date,run.payPeriod);
 const steps=new Map<string,Step>();
 for(const {employmentId,date,kind} of entries){
  const month=owned.get(employmentId+'|'+date);if(!month)continue;
  const step=steps.get(employmentId+'|'+month)??{employmentId,month,dates:[],noSetting:[],manualThen:[]};step[kind].push(date);steps.set(employmentId+'|'+month,step);
 }
 return [...steps.values()].sort((a,b)=>a.employmentId<b.employmentId?-1:a.employmentId>b.employmentId?1:a.month<b.month?-1:1);
}

export const overtimeRulesComparisonJobHandler:BulkJobHandler<Step>={
 kind:OVERTIME_RULES_COMPARISON_JOB,mode:'per-step',chunkBudgetMs:100,maxStepsPerChunk:8,
 phaseOf:()=>'employees',
 stepRef:step=>step.payload.month,
 async prepare(ctx,job):Promise<BulkJobPrepared|BulkJobRefused>{
  let input:OvertimeRulesComparisonInput;
  try{input=inputOf(job);}catch(error){return {refused:(error as Error).message};}
  try{
   return await withAttendanceTenant(ctx,async tx=>{
    await label(tx,'prepare');
    const entity=await overtimeRulesAdministratorTx(tx,ctx,input.companyId);
    if(input.effectiveFrom<=todayInKualaLumpur())return {refused:'The start date of this check has passed. Start it again with a later date.'};
    await assertOvertimeRulesPayrollTx(tx,entity.id);
    const settings=await overtimeRulesSettingsTx(tx,ctx,{companyId:entity.id,effectiveFrom:input.effectiveFrom}),own=overtimeRulesSwitchable(settings.groups,input.effectiveFrom);
    const auto=own.flatMap(row=>row.policy.version===1&&row.policy.overtime.enabled?[{ruleId:row.ruleId,name:row.name,revisionId:row.revisionId,policy:row.policy}]:[]);
    const groups=overtimeRulesPlanGroups({groups:auto,named:await overtimeRulesNamedPatternsTx(tx,ctx,own),live:settings.live});
    const steps=await overtimeRulesClosedDaysTx(tx,ctx,{companyId:entity.id,months:settings.months,runIds:settings.runIds,autoRuleIds:auto.map(row=>row.ruleId)});
    const report:Report={months:settings.months,digest:settings.digest,plan:{version:1,groups}};
    return {steps:steps.map((payload,index)=>({kind:'employee',rowNum:index+1,payload})),plan:report,
     counters:{employees:new Set(steps.map(step=>step.employmentId)).size,days:steps.reduce((sum,step)=>sum+step.dates.length,0)}};
   });
  }catch(error){if(error instanceof OvertimeRulesSwitchRefused)return {refused:error.code==='tooManyPatterns'?TOO_MANY:REFUSED};throw error;}
 },
 /** The unfinished report is created with the steps that will fill it. */
 async commitPrepareTx(tx,ctx,job,prepared){
  if('refused' in prepared)return;
  const input=inputOf(job),report=prepared.plan as Report;
  await tx.insert(overtimeRulesComparison).values({id:input.comparisonId,tenantId:ctx.tenantId,companyId:input.companyId,bulkJobId:job.id,effectiveFrom:input.effectiveFrom,
   months:report.months.map(month=>month+'-01'),settingsDigest:report.digest,plan:report.plan,createdByUserId:ctx.userId!});
 },
 async applyStepTx(tx,ctx,job,step):Promise<BulkJobStepOutcome>{
  const input=inputOf(job),{employmentId,month,dates,noSetting,manualThen}=step.payload;
  const entity=await overtimeRulesAdministratorTx(tx,ctx,input.companyId);
  await assertOvertimeRulesPayrollTx(tx,entity.id);
  const skipped=new Map<string,OvertimeDayUnavailable>([...noSetting.map(date=>[date,'noSetting'] as const),...manualThen.map(date=>[date,'manualThen'] as const)]);
  const {days}=await compareOvertimeDaysTx(tx,ctx,{employmentId,dates,skipped},(tx,ctx,day)=>proposedOvertimeInputTx(tx,ctx,day,input.effectiveFrom));
  const total=overtimeRulesMonth(days),key={comparisonId:input.comparisonId,employmentId,month:month+'-01',tenantId:ctx.tenantId,companyId:entity.id};
  await tx.insert(overtimeRulesComparisonLine).values({...key,paidMinutes:total.paidMinutes,proposedMinutes:total.proposedMinutes,daysCompared:total.daysCompared,
   daysDiffering:total.daysDiffering,daysUnavailable:total.daysUnavailable,amountState:total.amountState,days:total.days,
   notCompared:total.notCompared,groupDays:total.groupDays,quantities:total.quantities});
  if(total.paidMinorUnits!==null&&total.proposedMinorUnits!==null)
   await tx.insert(overtimeRulesComparisonAmount).values({...key,currency:entity.currency,paidMinorUnits:total.paidMinorUnits,proposedMinorUnits:total.proposedMinorUnits});
  // Counts only: the job row is shown outside the payroll administrators' amounts.
  const differs=total.daysDiffering>0;
  return {result:{days:total.daysCompared,differing:total.daysDiffering},counters:{compared:total.daysCompared,...(differs?{differing:1}:{})}};
 },
 async finalize(ctx,job,unit){
  const input=inputOf(job);
  return withAttendanceTenant(ctx,async tx=>{
   await label(tx,'finalize');await unit.fenceTx(tx);
   const [left]=await tx.execute<{n:number}>(sql`select count(*)::int as n from bulk_job_step where job_id=${job.id}::uuid and state<>'applied'`);
   if(left.n)throw new Error('Some employees could not be compared, so this check has no result. Start it again.');
   await tx.update(overtimeRulesComparison).set({completedAt:sql`now()`}).where(and(eq(overtimeRulesComparison.id,input.comparisonId),isNull(overtimeRulesComparison.completedAt)));
   // Read back: a finalize repeated after a lost lease finds the report already finished.
   const [done]=await tx.select({completedAt:overtimeRulesComparison.completedAt}).from(overtimeRulesComparison).where(eq(overtimeRulesComparison.id,input.comparisonId)).limit(1);
   if(!done?.completedAt)throw new Error('This check could not be finished. Start it again.');
   return {result:{comparisonId:input.comparisonId}};
  });
 },
};
