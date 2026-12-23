/** Board 94b2edd0 — the shared fictional setup of the switched-company tests: an Overtime Pattern that carries Calculation
 * Rules, a Schedule Group setting in either version, one hired worker on 09:00–18:00, and real clocks. The money is the
 * pinned one: RM 12 × 1.5 = 30 sen a minute (test/overtime-rules-switch-94b2edd0-pinned-db.test.ts). */
import {randomUUID} from 'node:crypto';
import {and,eq,sql} from 'drizzle-orm';
import {expect,vi} from 'vitest';
import {withTenant,type SessionContext} from '../../db/client';
import * as s from '../../db/schema';
import {hireEmployee} from '../../core/org';
import {assignDefaultShift,createShift} from '../../core/roster';
import {setCompensation} from '../../core/comp';
import {createAttendanceRule} from '../../core/attendance-rule';
import {requirePackFor} from '../../localization/registry';
import {prepareOvertimeStarter} from '../../lib/overtime-pattern-starters';
import {withOvertimeDayTypes} from '../../lib/overtime-pattern-guided';
import {blankOvertimePattern} from '../../lib/overtime-pattern-editor-scope';
import {overtimeSettingsToDefinition,type OvertimeSettings} from '../../lib/overtime-pattern-settings';
import type {OvertimePatternCalculationRules} from '../../lib/overtime-pattern-calculation-rules';
import type {OvertimeRulesPlanGroup,OvertimeRulesPlanPattern} from '../../lib/overtime-rules-comparison';
import {ATTENDANCE_POLICY_DAY_CLASSES,attendanceGroupPolicyV2From,type AttendanceGroupPolicy,type AttendanceGroupPolicyV2} from '../../lib/attendance-group-policy';
import {runBulkJobTick} from '../../core/bulk-job-worker';
import {BULK_JOB_HANDLERS} from '../../core/bulk-job-handlers';
import {createPayComponent} from '../../packs/payroll/service';
import {activateOvertimePattern,checkInTx,checkOutTx,readOvertimeCalculationTx,saveOvertimePatternAssignment,saveOvertimePatternDraft,validateOvertimePatternActivation} from '../../packs/attendance/service';
import {owner,type Base} from '../harness';

export const PLAIN_RULES:OvertimePatternCalculationRules={beforeShift:false,afterShift:true,splitAtMidnight:false,offsetLateness:false,showLatenessExceptionAfterOffset:false,rounding:{mode:'none',step:null}};
export type FixtureOvertime=Partial<Omit<AttendanceGroupPolicy['overtime'],'days'>>;
export type FixtureScope={b:Base;ctx:SessionContext;day:(offset:number)=>string};

export async function overtimeEarning(f:FixtureScope){
 const pack=requirePackFor('MY'),seed=pack.payComponents.defaults.find(row=>row.code===pack.payComponents.backfillCodes.overtime)!;
 return (await createPayComponent(f.ctx,{...seed,code:'RULES_OT',name:'Fictional rules overtime',label:'Fictional rules overtime'})).id;
}
/** A Pay Item that Payroll prices by the hour: a pattern posts it a quantity, never an amount. */
export async function hourlyEarning(f:FixtureScope,name='Fictional overtime by the hour'){return pricedEarning(f,{code:'RULES_OTH',name,rule:{kind:'per_hour',rate:40}});}
export async function pricedEarning(f:FixtureScope,p:{code:string;name:string;rule:s.PayRule;/** Only these companies may use it. */appliedCompanyIds?:string[]}){
 const pack=requirePackFor('MY'),seed=pack.payComponents.defaults.find(row=>row.code===pack.payComponents.backfillCodes.overtime)!;
 return (await createPayComponent(f.ctx,{...seed,code:p.code,name:p.name,label:p.name,prorates:false,rule:p.rule,displayCategory:'overtime',...(p.appliedCompanyIds&&{appliedCompanyIds:p.appliedCompanyIds})})).id;
}
/** An active pattern from `from`. `rules` null leaves Step 3 unsaved; `dayTypes` omitted includes every day. */
export async function rulesPattern(f:FixtureScope,p:{earningId:string;name:string;rules:OvertimePatternCalculationRules|null;hourly?:string;dayTypes?:string[];from?:string;companyIds?:string[];companyId?:string;
 /** Pays through a Pay Item priced by the hour (hourlyEarning). */hours?:boolean;/** The whole range table, with its own Pay Items. */ranges?:OvertimeSettings}){
 let definition=prepareOvertimeStarter('ot15','day','earliest');definition.currency={code:'MYR',minorScale:2};
 definition.eligibility={id:'eligible',type:'constant',value:true};definition.rates[0].when={id:'rate_eligible',type:'constant',value:true};
 const tier=definition.rates[0].tiers[0];tier.mapping={earningItemId:p.earningId,currency:'MYR'};
 if(tier.payment.method!=='hourly')throw Error('Retain the standard fixture formula');
 tier.payment.rate={id:'fictional_hourly',unit:'moneyPerHour',type:'literal',value:p.hourly??'12',currency:'MYR'};
 const ranges=p.ranges??(p.hours?{rows:[{from:'0',to:'',rounding:'none' as const,roundTo:'',unit:'hours' as const,earningItemId:p.earningId,remark:''}],dayHours:''}:null);
 if(ranges)definition=overtimeSettingsToDefinition(withOvertimeDayTypes(blankOvertimePattern({code:'MYR',minorScale:2}),['workday','off_day','rest_day','holiday']),ranges);
 if(p.dayTypes)definition=withOvertimeDayTypes(definition,p.dayTypes);
 if(p.rules)definition.calculationRules=p.rules;
 const creationCompanyId=p.companyId??f.b.companyId;
 const draft=await saveOvertimePatternDraft(f.ctx,{draft:{code:'RULES_'+randomUUID().slice(0,8),name:p.name,creationCompanyId,companyIds:p.companyIds??[creationCompanyId],definition}});
 const validation=await validateOvertimePatternActivation(f.ctx,{versionId:draft.versionId,expectedRevision:draft.revision});
 expect(validation.issues.filter(issue=>issue.severity==='error')).toEqual([]);
 await activateOvertimePattern(f.ctx,{versionId:draft.versionId,expectedRevision:draft.revision,validationDigest:validation.validationDigest!,effectiveFrom:p.from??f.day(1)});
 return draft.versionId;
}
export function assignPattern(f:FixtureScope,versionId:string,employmentIds:string[],over:{priority?:number;from?:string}={}){
 return saveOvertimePatternAssignment(f.ctx,{versionId,target:{type:'individual',employmentIds},priority:over.priority??100,from:over.from??f.day(1),to:null});
}
export async function scheduleGroup(f:FixtureScope,name:string){
 return (await createAttendanceRule(f.ctx,{name,description:null,status:'active',lateGracePeriodMinutes:0,lateAfterMinutes:0,lateDeductMinutes:0,
  includeGraceInLateness:false,earlyGracePeriodMinutes:0,earlyAfterMinutes:0,earlyDeductMinutes:0,includeGraceInEarlyOut:false,applyToEarlyOt:false,applyDeductions:false,otRows:[]} as never)).id;
}
export function versionOne(versionId:string|null,overtime:FixtureOvertime={}):AttendanceGroupPolicy{
 return {version:1,clock:{pairing:'auto',minimumIntervalMinutes:0,lateGraceMinutes:0,earlyGraceMinutes:0,skipLatenessIfIncomplete:false},
  overtime:{enabled:true,beforeShift:false,afterShift:true,allowBackdatedWithoutClock:false,splitAtMidnight:false,offsetLateness:false,approval:'auto',autoMethod:'actual',
   rounding:{mode:'none',step:null},...overtime,days:Object.fromEntries(ATTENDANCE_POLICY_DAY_CLASSES.map(key=>[key,{minimumMinutes:0,maximumMinutes:null,
    patternVersionId:overtime.enabled===false?null:versionId}])) as AttendanceGroupPolicy['overtime']['days']}};
}
export const versionTwo=(overtime:FixtureOvertime={}):AttendanceGroupPolicyV2=>attendanceGroupPolicyV2From(versionOne(null,overtime));
/** Writes one revision as the signed-in administrator, through the database guard and nothing else. */
export function insertRevision(f:FixtureScope,p:{ruleId:string;ordinal:number;effectiveFrom:string;policy:unknown;ctx?:SessionContext;companyId?:string}){
 const ctx=p.ctx??f.ctx;
 return withTenant(ctx,async tx=>(await tx.insert(s.attendanceGroupPolicyRevision).values({tenantId:ctx.tenantId,companyId:p.companyId??f.b.companyId,ruleId:p.ruleId,ordinal:p.ordinal,
  effectiveFrom:p.effectiveFrom,policy:p.policy as AttendanceGroupPolicyV2,reason:'Fictional setting',createdByUserId:ctx.userId!}).returning({id:s.attendanceGroupPolicyRevision.id}))[0].id);
}
/** One automatic Schedule Group as a switch-over check records it, with one pattern per state given. */
export function planGroup(ruleId:string,revisionId:string,states:readonly OvertimeRulesPlanPattern['state'][]=['same']):OvertimeRulesPlanGroup{
 return {ruleId,name:'Fictional checked group',revisionId,rules:PLAIN_RULES,patterns:states.map((state,index)=>({patternId:randomUUID(),versionId:randomUUID(),name:'Fictional checked pattern '+(index+1),
  dayClasses:[...ATTENDANCE_POLICY_DAY_CLASSES],state,copy:false}))};
}
/** A switch-over check as the job leaves it, written by the signed-in administrator through the database guards only.
 * `compared` counts one employee's compared days per Schedule Group. */
export async function switchCheck(f:FixtureScope,p:{effectiveFrom:string;groups:readonly OvertimeRulesPlanGroup[];compared?:Record<string,number>;finished?:boolean;companyId?:string;ctx?:SessionContext}){
 const ctx=p.ctx??f.ctx,id=randomUUID(),companyId=p.companyId??f.b.companyId,month=f.day(-40).slice(0,7)+'-01';
 await withTenant(ctx,async tx=>{
  await tx.insert(s.overtimeRulesComparison).values({id,tenantId:ctx.tenantId,companyId,bulkJobId:randomUUID(),effectiveFrom:p.effectiveFrom,months:[month],settingsDigest:'a'.repeat(64),
   plan:{version:1,groups:[...p.groups]},createdByUserId:ctx.userId!});
  if(p.compared)await tx.insert(s.overtimeRulesComparisonLine).values({comparisonId:id,employmentId:randomUUID(),month,tenantId:ctx.tenantId,companyId,paidMinutes:0,proposedMinutes:0,
   daysCompared:Object.values(p.compared).reduce((sum,days)=>sum+days,0),daysDiffering:0,daysUnavailable:0,amountState:'same',days:[],groupDays:p.compared});
  if(p.finished??true)await tx.update(s.overtimeRulesComparison).set({completedAt:sql`now()`}).where(eq(s.overtimeRulesComparison.id,id));
 });
 return id;
}
/** The switch row alone, past the service: only the database decides. */
export function insertSwitch(f:FixtureScope,p:{comparisonId:string;effectiveFrom:string;companyId?:string;ctx?:SessionContext}){
 const ctx=p.ctx??f.ctx;
 return withTenant(ctx,tx=>tx.insert(s.overtimeRulesSwitch).values({tenantId:ctx.tenantId,companyId:p.companyId??f.b.companyId,comparisonId:p.comparisonId,effectiveFrom:p.effectiveFrom,switchedByUserId:ctx.userId!}));
}
let shiftNumber=0;
export async function rulesWorker(f:FixtureScope,ruleId:string,name:string,over:{companyId?:string;departmentId?:string}={}){
 const hired=await hireEmployee(f.ctx,{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.invalid'},companyId:over.companyId??f.b.companyId,departmentId:over.departmentId??f.b.deptA,
  employmentType:'full_time',hiredOn:f.day(-120)});
 const index=++shiftNumber;
 const shift=await createShift(f.ctx,{code:'RULES_'+index,name:'Fictional rules 09:00–18:00 '+index,startTime:'09:00',endTime:'18:00',breakMinutes:0,weeklyPattern:[1,2,3,4,5,6,7],ruleId});
 await assignDefaultShift(f.ctx,{employmentId:hired.employmentId,shiftId:shift.id});
 await setCompensation(f.ctx,{employmentId:hired.employmentId,basicSalary:5000,monthlyAllowance:0,effectiveFrom:f.day(-120)});
 return hired.employmentId;
}
export async function clock(f:FixtureScope,employmentId:string,date:string,direction:'in'|'out',time:string,captureDate=date){
 const [capture]=await owner.db.insert(s.attendanceClockCapture).values({tenantId:f.b.tenantId,employmentId,attendanceDate:date,direction,requestId:randomUUID(),
  commandDigest:'a'.repeat(64),serverRecordedAt:new Date(Date.parse(captureDate+'T'+time+'+08:00'))}).returning();
 return (direction==='in'?checkInTx:checkOutTx)(f.ctx,{employmentId,date,time,clockCaptureId:capture.id,preciseOrder:true});
}
/** 08:13 (early) or 09:23 (23 minutes late) to 02:17 the next day, on `date`. */
export async function clockDay(f:FixtureScope,employmentId:string,arrival:'early'|'late',date:string,next:string){
 await clock(f,employmentId,date,'in',arrival==='early'?'08:13:00':'09:23:00',date);
 await clock(f,employmentId,date,'out','02:17:00',next);
}
/** What is stored for a day: outcome, minutes, dated parts and money, plus the evidence and the clocks. */
export async function storedDay(f:FixtureScope,employmentId:string,date:string,next:string){
 const read=await withTenant(f.ctx,tx=>readOvertimeCalculationTx(tx,f.ctx,{employmentId,date}));
 if(!read?.calculation)throw Error('Expected a recorded calculation');
 const offset=(value:string)=>value===date?0:value===next?1:-1;
 const parts=await owner.db.select().from(s.attendanceOvertimePolicyPart).where(eq(s.attendanceOvertimePolicyPart.calculationId,read.calculation.id));
 const lines=await owner.db.select().from(s.attendanceOvertimeLine).where(eq(s.attendanceOvertimeLine.calculationId,read.calculation.id));
 const [evidence]=await owner.db.select().from(s.attendanceOvertimeCalculationEvidence).where(eq(s.attendanceOvertimeCalculationEvidence.calculationId,read.calculation.id));
 const [row]=await owner.db.select().from(s.attendance).where(and(eq(s.attendance.employmentId,employmentId),eq(s.attendance.attendanceDate,date)));
 const money=new Map<number,bigint>();
 for(const line of lines){const on=offset(String((line.evidence as unknown as {calendarDate:string}).calendarDate));money.set(on,(money.get(on)??BigInt('0'))+BigInt(line.amountMinorUnits));}
 return {calculationId:read.calculation.id,attendance:row,evidence:evidence.evidence as unknown as Record<string,unknown>,versions:parts.map(part=>[offset(part.calendarDate),part.dayClass,part.versionId]).sort((x,y)=>Number(x[0])-Number(y[0])),
  result:{outcome:read.calculation.outcome,minutes:read.calculation.payableNumerator,parts:parts.map(part=>[offset(part.calendarDate),part.rawMinutes]).sort((x,y)=>x[0]-y[0]),
   amounts:[...money].sort((x,y)=>x[0]-y[0]).map(([on,sum])=>[on,String(sum)])}};
}
/** The process clock at Kuala Lumpur noon, `offset` days after the pinned day. The database clock is untouched. */
export const moveTo=(f:FixtureScope,offset:number)=>vi.setSystemTime(new Date(f.day(offset)+'T12:00:00+08:00'));
/** A closed pay month whose run paid these employees (the run and its payslips only; overtime stays as Attendance recorded it). */
export async function closeMonth(f:FixtureScope,period:string,employmentIds:string[],companyId=f.b.companyId,runType:'regular'|'bonus'|'off_cycle'='regular'){
 const [open]=await owner.db.select({id:s.payPeriod.id}).from(s.payPeriod).where(and(eq(s.payPeriod.companyId,companyId),eq(s.payPeriod.period,period)));
 const at=open??(await owner.db.insert(s.payPeriod).values({tenantId:f.b.tenantId,companyId,period,status:'closed'}).returning({id:s.payPeriod.id}))[0];
 const [batch]=await owner.db.insert(s.payrollBatch).values({tenantId:f.b.tenantId,companyId,payPeriodId:at.id,payPeriod:period,runType,runSeq:open?2:1,batchDate:period+'-25',status:'closed',closedAt:new Date()}).returning({id:s.payrollBatch.id});
 if(employmentIds.length)await owner.db.insert(s.payslip).values(employmentIds.map(employmentId=>({tenantId:f.b.tenantId,batchId:batch.id,employmentId,basicSalary:'5000.00',grossPay:'5000.00',
  netPay:'5000.00',totalDeductions:'0.00',employerCost:'5000.00',statutory:{fixture:'fictional closed run'}})));
 return batch.id;
}
/** Runs the real worker until the job ends. */
export async function finishJob(id:string):Promise<{state:string;error:string|null;stepsTotal:number}>{
 for(let i=0;i<2_000;i++){
  const [row]=await owner.client<{state:string;error:string|null;steps_total:number}[]>`select state,error,steps_total from bulk_job where id=${id}::uuid`;
  if(['completed','failed','cancelled'].includes(row.state))return {state:row.state,error:row.error,stepsTotal:Number(row.steps_total)};
  if(!await runBulkJobTick(owner.client,{handlers:BULK_JOB_HANDLERS}))await new Promise(resolve=>setTimeout(resolve,20));
 }
 throw Error('The check did not finish');
}
/** Everything a check must leave alone, as one digest per table with its row count. */
export async function attendanceAndPayDigest():Promise<Record<string,string>>{
 const out:Record<string,string>={};
 for(const table of ['attendance','attendance_punch','attendance_overtime_source','attendance_overtime_calculation','attendance_overtime_line','attendance_overtime_policy_part',
  'attendance_overtime_calculation_evidence','attendance_group_policy_revision','payroll_batch','payslip','overtime_pattern_version','overtime_pattern_assignment']){
  const [row]=await owner.client.unsafe<{n:string;digest:string|null}[]>(`select count(*)::text as n,md5(string_agg(md5(t::text),'' order by md5(t::text))) as digest from ${table} t`);
  out[table]=row.n+':'+row.digest;
 }
 return out;
}
