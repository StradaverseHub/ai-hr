/** Board 94b2edd0, step 1 — pins what a company that is NOT switched stores and pays today: one fictional employee per
 * Schedule Group, each group with a different version-1 setting, clocked through the real writer and priced by the real
 * Overtime Pattern (RM 12 × 1.5 = 30 sen a minute). Minutes per date, money per date and the shape of the recorded
 * evidence are literals. Written before any calculation change in this item; no later commit may alter a number here. */
import {randomUUID} from 'node:crypto';
import {and,eq} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {hireEmployee} from '../core/org';
import {assignDefaultShift,createShift} from '../core/roster';
import {setCompensation} from '../core/comp';
import {createAttendanceRule} from '../core/attendance-rule';
import {requirePackFor} from '../localization/registry';
import {prepareOvertimeStarter} from '../lib/overtime-pattern-starters';
import {ATTENDANCE_POLICY_DAY_CLASSES,type AttendanceGroupPolicy} from '../lib/attendance-group-policy';
import {createPayComponent} from '../packs/payroll/service';
import {activateOvertimePattern,canonicalOvertimeInputTx,checkInTx,checkOutTx,readOvertimeCalculationTx,saveOvertimePatternDraft,scheduleAttendanceGroupPolicy,
 validateOvertimePatternActivation} from '../packs/attendance/service';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {createPinnedHrDay} from './helpers/pinned-hr-day';

let b:Base,ctx:SessionContext;
const hrDay=createPinnedHrDay(),day=hrDay.day;
beforeAll(migrateTestDb);afterAll(closeAll);
afterEach(()=>hrDay.release());
beforeEach(async()=>{hrDay.pin();await resetDb();b=await seedBase();await setModule(b.tenantId,'attendance','active');ctx=adminCtx(b);});

async function pattern(){
 const pack=requirePackFor('MY'),seed=pack.payComponents.defaults.find(row=>row.code===pack.payComponents.backfillCodes.overtime)!;
 const earning=await createPayComponent(ctx,{...seed,code:'PINNED_OT',name:'Fictional pinned overtime',label:'Fictional pinned overtime'});
 const definition=prepareOvertimeStarter('ot15','day','earliest');definition.currency={code:'MYR',minorScale:2};
 definition.eligibility={id:'eligible',type:'constant',value:true};definition.rates[0].when={id:'rate_eligible',type:'constant',value:true};
 const tier=definition.rates[0].tiers[0];tier.mapping={earningItemId:earning.id,currency:'MYR'};
 if(tier.payment.method!=='hourly')throw Error('Retain the standard fixture formula');
 tier.payment.rate={id:'fictional_hourly',unit:'moneyPerHour',type:'literal',value:'12',currency:'MYR'};
 const draft=await saveOvertimePatternDraft(ctx,{draft:{code:'PINNED_'+randomUUID().slice(0,8),name:'Fictional pinned pattern',creationCompanyId:b.companyId,companyIds:[b.companyId],definition}});
 const validation=await validateOvertimePatternActivation(ctx,{versionId:draft.versionId,expectedRevision:draft.revision});
 expect(validation.issues).toEqual([]);
 await activateOvertimePattern(ctx,{versionId:draft.versionId,expectedRevision:draft.revision,validationDigest:validation.validationDigest!,effectiveFrom:day(1)});
 return draft.versionId;
}
type Overtime=Partial<Omit<AttendanceGroupPolicy['overtime'],'days'>>;
async function group(index:number,versionId:string,overtime:Overtime){
 const rule=await createAttendanceRule(ctx,{name:'Fictional pinned group '+index,description:null,status:'active',lateGracePeriodMinutes:0,lateAfterMinutes:0,lateDeductMinutes:0,
  includeGraceInLateness:false,earlyGracePeriodMinutes:0,earlyAfterMinutes:0,earlyDeductMinutes:0,includeGraceInEarlyOut:false,applyToEarlyOt:false,applyDeductions:false,otRows:[]} as never);
 const policy:AttendanceGroupPolicy={version:1,clock:{pairing:'auto',minimumIntervalMinutes:0,lateGraceMinutes:0,earlyGraceMinutes:0,skipLatenessIfIncomplete:false},
  overtime:{enabled:true,beforeShift:false,afterShift:true,allowBackdatedWithoutClock:false,splitAtMidnight:false,offsetLateness:false,approval:'auto',autoMethod:'actual',
   rounding:{mode:'none',step:null},...overtime,days:Object.fromEntries(ATTENDANCE_POLICY_DAY_CLASSES.map(key=>[key,{minimumMinutes:0,maximumMinutes:null,
    patternVersionId:overtime.enabled===false?null:versionId}])) as AttendanceGroupPolicy['overtime']['days']}};
 await scheduleAttendanceGroupPolicy(ctx,{companyId:b.companyId,ruleId:rule.id,expectedOrdinal:0,effectiveFrom:day(1),reason:'Fictional pinned setting',policy});
 const hired=await hireEmployee(ctx,{person:{fullName:'Fictional pinned worker '+index,primaryEmail:randomUUID()+'@fixture.invalid'},companyId:b.companyId,departmentId:b.deptA,
  employmentType:'full_time',hiredOn:day(-10)});
 const shift=await createShift(ctx,{code:'PIN_'+index,name:'Fictional pinned 09:00–18:00 '+index,startTime:'09:00',endTime:'18:00',breakMinutes:0,weeklyPattern:[1,2,3,4,5,6,7],ruleId:rule.id});
 await assignDefaultShift(ctx,{employmentId:hired.employmentId,shiftId:shift.id});
 await setCompensation(ctx,{employmentId:hired.employmentId,basicSalary:5000,monthlyAllowance:0,effectiveFrom:day(-10)});
 return hired.employmentId;
}
async function clock(employmentId:string,date:string,direction:'in'|'out',time:string,captureDate:string){
 const [capture]=await owner.db.insert(s.attendanceClockCapture).values({tenantId:b.tenantId,employmentId,attendanceDate:date,direction,requestId:randomUUID(),
  commandDigest:'a'.repeat(64),serverRecordedAt:new Date(Date.parse(captureDate+'T'+time+'+08:00'))}).returning();
 return (direction==='in'?checkInTx:checkOutTx)(ctx,{employmentId,date,time,clockCaptureId:capture.id,preciseOrder:true});
}
/** Clocks 08:13 (early) or 09:23 (23 minutes late) to 02:17 the next day, then reads what was stored. */
async function stored(employmentId:string,arrival:'early'|'late'){
 const date=day(2),next=day(3);
 await clock(employmentId,date,'in',arrival==='early'?'08:13:00':'09:23:00',date);
 await clock(employmentId,date,'out','02:17:00',next);
 const read=await withTenant(ctx,tx=>readOvertimeCalculationTx(tx,ctx,{employmentId,date}));
 if(!read?.calculation)throw Error('Expected a recorded calculation');
 const offset=(value:string)=>value===date?0:value===next?1:-1;
 const parts=await owner.db.select().from(s.attendanceOvertimePolicyPart).where(eq(s.attendanceOvertimePolicyPart.calculationId,read.calculation.id));
 const lines=await owner.db.select().from(s.attendanceOvertimeLine).where(eq(s.attendanceOvertimeLine.calculationId,read.calculation.id));
 const [row]=await owner.db.select({trace:s.attendance.calcTrace}).from(s.attendance).where(and(eq(s.attendance.employmentId,employmentId),eq(s.attendance.attendanceDate,date)));
 const marker=(row.trace as unknown as {overtimePattern?:{status?:string}}).overtimePattern;
 const money=new Map<number,bigint>();
 for(const line of lines){const on=offset(String((line.evidence as unknown as {calendarDate:string}).calendarDate));money.set(on,(money.get(on)??BigInt('0'))+BigInt(line.amountMinorUnits));}
 return {outcome:read.calculation.outcome,minutes:read.calculation.payableNumerator,marker:marker?.status,
  parts:parts.map(part=>[offset(part.calendarDate),part.rawMinutes]).sort((x,y)=>x[0]-y[0]),
  amounts:[...money].sort((x,y)=>x[0]-y[0]).map(([on,sum])=>[on,String(sum)])};
}

describe('94b2edd0 · stored minutes and money of an unswitched company, pinned before the calculation changes',()=>{
 it('eight different Schedule Group settings keep exactly these minutes and amounts',async()=>{
  const versionId=await pattern(),actual:Record<string,unknown>={};
  const cases:[string,'early'|'late',Overtime][]=[
   ['after only','early',{}],
   ['before only','early',{beforeShift:true,afterShift:false}],
   ['neither','early',{afterShift:false}],
   ['before, after, split, no rounding','early',{beforeShift:true,splitAtMidnight:true}],
   ['before, after, split, up 30','early',{beforeShift:true,splitAtMidnight:true,rounding:{mode:'up',step:30}}],
   ['split, offset, down 15','late',{splitAtMidnight:true,offsetLateness:true,rounding:{mode:'down',step:15}}],
   ['offset with exception, up 45','late',{offsetLateness:true,showLatenessExceptionAfterOffset:true,rounding:{mode:'up',step:45}}],
   ['nearest 10','late',{rounding:{mode:'nearest',step:10}}],
  ];
  for(const [index,[name,arrival,overtime]]of cases.entries())actual[name]=await stored(await group(index,versionId,overtime),arrival);
  expect(actual).toEqual({
   'after only':{outcome:'ready',minutes:'497',marker:'recorded',parts:[[0,497]],amounts:[[0,'14910']]},
   'before only':{outcome:'ready',minutes:'47',marker:'recorded',parts:[[0,47]],amounts:[[0,'1410']]},
   'neither':{outcome:'refused',minutes:null,marker:'recorded',parts:[],amounts:[]},
   'before, after, split, no rounding':{outcome:'ready',minutes:'544',marker:'recorded',parts:[[0,407],[1,137]],amounts:[[0,'12210'],[1,'4110']]},
   'before, after, split, up 30':{outcome:'ready',minutes:'570',marker:'recorded',parts:[[0,407],[1,137]],amounts:[[0,'12600'],[1,'4500']]},
   'split, offset, down 15':{outcome:'ready',minutes:'465',marker:'recorded',parts:[[0,337],[1,137]],amounts:[[0,'9900'],[1,'4050']]},
   'offset with exception, up 45':{outcome:'ready',minutes:'495',marker:'recorded',parts:[[0,474]],amounts:[[0,'14850']]},
   'nearest 10':{outcome:'ready',minutes:'500',marker:'recorded',parts:[[0,497]],amounts:[[0,'15000']]},
  });
 },180_000);
 it('Manual records the clocks, sends nothing to Payroll and does not hold the day',async()=>{
  const employmentId=await group(0,await pattern(),{enabled:false,approval:'manual',beforeShift:true,splitAtMidnight:true});
  expect(await stored(employmentId,'early')).toMatchObject({outcome:'refused',marker:'recorded',amounts:[]});
 },180_000);
 it('the evidence of an unswitched day keeps its exact fields, so recorded digests still replay',async()=>{
  const employmentId=await group(0,await pattern(),{beforeShift:true,splitAtMidnight:true});
  await stored(employmentId,'early');
  const snapshot=await withTenant(ctx,tx=>canonicalOvertimeInputTx(tx,ctx,{employmentId,date:day(2)}));
  const context=snapshot.policyExecutionContext;
  if(context?.state!=='policy')throw Error('Expected the dated policy context');
  const keys=(value:object)=>Object.keys(value).sort();
  expect(keys(context.selected)).toEqual(['activation','companyId','effectiveFrom','id','ordinal','policy','ruleId']);
  expect(keys(context.selected.policy)).toEqual(['clock','overtime','version']);
  expect(keys(context.selected.policy.overtime)).toEqual(['afterShift','allowBackdatedWithoutClock','approval','autoMethod','beforeShift','days','enabled','offsetLateness','rounding','splitAtMidnight']);
  expect(keys(context)).toEqual(['calendar','clockPlacement','companyId','date','employmentId','placement','resolvedClock','schedule','selected','state','timeZone','workPlacement']);
  expect(snapshot.attendanceGroupPolicy).toEqual(context.selected);
  expect(context.selected.policy.version).toBe(1);
 },180_000);
});
