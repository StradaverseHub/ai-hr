/**
 * Board cd72cebb Stage 2 — an auto plan is never paid by itself. Under every way overtime is counted, an employee whose auto
 * plan is waiting, rejected or withdrawn is counted exactly like a colleague with no plan (or, while it waits, exactly like a
 * colleague whose own plan waits), and an approved auto plan exactly like an approved plan the colleague filed with the same
 * times. Everyone works the same day on the same shift: 09:00 to 18:00, clocked out at 19:30, planned 18:00 to 20:00.
 *
 *  · Schedule Groups with the Overtime Setting: Intersect 90, Actual Hours 90, Approved Overtime 120, Manual nothing.
 *  · Employees counted by the older attendance policy: requested, system calculated, smaller of, greater of.
 * Real PostgreSQL, workflows, worker ticks and clockings. The Overtime Setting only accepts a future start by the database
 * clock, so dates are counted from today through the HR date owner. All names are invented.
 */
import {randomUUID} from 'node:crypto';
import {and,eq} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {cancelPlannedOvertime,checkIn,checkOut,decideAttendanceCorrection,requestAttendanceCorrection,resolveApprovedOt,setAttendancePolicy,type OtApprovalMethod} from '../core/attendance';
import {assignDefaultShift,createShift} from '../core/roster';
import {ATTENDANCE_POLICY_DAY_CLASSES} from '../lib/attendance-group-policy';
import {todayInKualaLumpur} from '../lib/hr-date';
import {prepareOvertimeStarter} from '../lib/overtime-pattern-starters';
import {addDaysIso} from '../lib/roster-month';
import {defaultScheduleOvertimeSetting,type ScheduleOvertimeSetting} from '../lib/schedule-overtime-setting';
import {requirePackFor} from '../localization/registry';
import {activateOvertimePattern,checkInTx,checkOutTx,ensureStandardRule,readOvertimeCalculationTx,saveOvertimePatternDraft,saveScheduleGroupOvertimeSetting,
 scheduleGroupOvertimeSetting,validateOvertimePatternActivation} from '../packs/attendance/service';
import {createPayComponent} from '../packs/payroll/service';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,setModule,type Base} from './harness';
import {autoPlansOf,drain,employeeCtx,groupAdmin,hireOn,participantApprover,seedAutoPreplannedBase,switchOn,type Approver} from './helpers/auto-preplanned-fixture';

let b:Base,ctx:SessionContext;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async()=>{await resetDb();b=await seedAutoPreplannedBase();await setModule(b.tenantId,'typed_pay_components',null);ctx=groupAdmin(b);});
const day=(offset:number)=>addDaysIso(todayInKualaLumpur(),offset);

const STATES=['none','ownPending','ownApproved','autoPending','autoApproved','autoRejected','autoWithdrawn'] as const;
type State=typeof STATES[number];

/** One employee for each state, on one 09:00 to 18:00 shift with the auto plan 18:00 to 20:00, all on `date`. */
async function everyone(date:string,ruleId?:string,approver:Approver={ctx}){
 const shift=await createShift(adminCtx(b),{code:'PAY_'+randomUUID().slice(0,6),name:'Fictional 09:00 to 18:00',startTime:'09:00',endTime:'18:00',breakMinutes:0,weeklyPattern:[1,2,3,4,5,6,7],...(ruleId?{ruleId}:{})});
 const plain=await createShift(adminCtx(b),{code:'NOP_'+randomUUID().slice(0,6),name:'Fictional same hours, no auto plan',startTime:'09:00',endTime:'18:00',breakMinutes:0,weeklyPattern:[1,2,3,4,5,6,7],...(ruleId?{ruleId}:{})});
 const {ctx:reviewer,...slot}=approver;
 const decide=(correctionId:string,decision:'approved'|'rejected')=>decideAttendanceCorrection(reviewer,{correctionId,decision,...(decision==='rejected'?{rejectReason:'Not needed'}:{}),expectedStageIndex:0,...slot});
 const people={} as Record<State,{employmentId:string;personId:string}>;
 for(const state of STATES){
  people[state]=await hireOn(b,null,{name:`Fictional ${state}`});
  await assignDefaultShift(adminCtx(b),{employmentId:people[state].employmentId,shiftId:state.startsWith('auto')?shift.id:plain.id});
 }
 for(const state of ['ownPending','ownApproved'] as const){
  const me=await employeeCtx(b,people[state].personId);
  const own=await requestAttendanceCorrection(me,{employmentId:people[state].employmentId,date,requestedOtMinutes:120,plannedStartTime:'18:00',plannedEndTime:'20:00',reason:'My own plan'});
  if(state==='ownApproved')await decide(own.correctionId,'approved');
 }
 await switchOn(ctx,shift.id,'18:00','20:00',date);
 await drain(b);
 for(const state of STATES.filter(name=>name.startsWith('auto'))){
  const plan=(await autoPlansOf(people[state].employmentId)).find(row=>row.attendanceDate===date);
  if(!plan)throw new Error(`no auto plan for ${state}`);
  expect(plan.requestedOtMinutes).toBe(120);
  if(state==='autoApproved')await decide(plan.id,'approved');
  if(state==='autoRejected')await decide(plan.id,'rejected');
  if(state==='autoWithdrawn')await cancelPlannedOvertime(await employeeCtx(b,people[state].personId),{correctionId:plan.id});
 }
 return people;
}

describe('Schedule Groups with the Overtime Setting',()=>{
 /** An activated fictional pattern (RM 12 an hour × 1.5) for the one company. */
 async function pattern(){
  const pack=requirePackFor('MY'),seed=pack.payComponents.defaults.find(row=>row.code===pack.payComponents.backfillCodes.overtime)!;
  const earning=await createPayComponent(ctx,{...seed,code:'AUTO_OT',name:'Fictional overtime',label:'Fictional overtime'});
  const definition=prepareOvertimeStarter('ot15','day','earliest');definition.currency={code:'MYR',minorScale:2};
  definition.eligibility={id:'eligible',type:'constant',value:true};definition.rates[0].when={id:'rate_eligible',type:'constant',value:true};
  const tier=definition.rates[0].tiers[0];tier.mapping={earningItemId:earning.id,currency:'MYR'};
  if(tier.payment.method!=='hourly')throw Error('Retain the standard fixture formula');
  tier.payment.rate={id:'fictional_hourly',unit:'moneyPerHour',type:'literal',value:'12',currency:'MYR'};
  const draft=await saveOvertimePatternDraft(ctx,{draft:{code:'AUTO_'+randomUUID().slice(0,8),name:'Fictional pattern',creationCompanyId:b.companyId,companyIds:[b.companyId],definition}});
  const validation=await validateOvertimePatternActivation(ctx,{versionId:draft.versionId,expectedRevision:draft.revision});
  expect(validation.issues).toEqual([]);
  await activateOvertimePattern(ctx,{versionId:draft.versionId,expectedRevision:draft.revision,validationDigest:validation.validationDigest!,effectiveFrom:day(1)});
  return draft.versionId;
 }
 async function groupWith(over:Partial<ScheduleOvertimeSetting>){
  const ruleId=(await ensureStandardRule(ctx)).id,manual=over.approval==='manual',versionId=manual?null:await pattern();
  const setting:ScheduleOvertimeSetting={...defaultScheduleOvertimeSetting(versionId),approval:'auto',afterShift:true,roundingMode:'none',roundingStep:null,
   patternVersionIds:Object.fromEntries(ATTENDANCE_POLICY_DAY_CLASSES.map(key=>[key,versionId])) as ScheduleOvertimeSetting['patternVersionIds'],...over};
  const view=await scheduleGroupOvertimeSetting(ctx,{ruleId});
  await saveScheduleGroupOvertimeSetting(ctx,{ruleId,scope:{kind:'companies',companyIds:[b.companyId]},effectiveFrom:day(1),setting,expectedToken:view.token,reason:'Fictional setting'});
  return ruleId;
 }
 async function clock(employmentId:string,date:string,direction:'in'|'out',time:string){
  const [capture]=await owner.db.insert(schema.attendanceClockCapture).values({tenantId:b.tenantId,employmentId,attendanceDate:date,direction,requestId:randomUUID(),
   commandDigest:'a'.repeat(64),serverRecordedAt:new Date(Date.parse(`${date}T${time}+08:00`))}).returning();
  return (direction==='in'?checkInTx:checkOutTx)(ctx,{employmentId,date,time,clockCaptureId:capture.id,preciseOrder:true});
 }
 const counted=async(employmentId:string,date:string)=>{
  const read=await withTenant(ctx,tx=>readOvertimeCalculationTx(tx,ctx,{employmentId,date}));
  const row=read?.calculation;
  return row?{outcome:row.outcome,durationOutcome:row.durationOutcome,payable:row.payableNumerator,transferable:row.transferable}:null;
 };
 const transferableMinutes=(row:Awaited<ReturnType<typeof counted>>)=>row?.transferable?Number(row.payable):0;

 it.each([
  ['Intersect Actual and Pre-Approved',{autoMethod:'intersect'},{withPlan:90,without:0}],
  ['Actual Hours',{autoMethod:'actual'},{withPlan:90,without:90}],
  ['Approved Overtime',{autoMethod:'preApproved'},{withPlan:120,without:0}],
  ['Manual',{approval:'manual'},{withPlan:0,without:0}],
 ] as const)('%s',async(_,over,expected)=>{
  const ruleId=await groupWith(over),date=day(2),people=await everyone(date,ruleId,await participantApprover(b));
  for(const state of STATES){await clock(people[state].employmentId,date,'in','09:00:00');await clock(people[state].employmentId,date,'out','19:30:00');}
  const rows={} as Record<State,Awaited<ReturnType<typeof counted>>>;
  for(const state of STATES)rows[state]=await counted(people[state].employmentId,date);
  console.log('AUTO_PREPLANNED_PAY '+JSON.stringify({over,rows}));
  expect(rows.autoApproved,'approved: exactly a filed plan').toEqual(rows.ownApproved);
  expect(transferableMinutes(rows.autoApproved)).toBe(expected.withPlan);
  expect(rows.autoPending,'waiting: exactly a filed plan that waits').toEqual(rows.ownPending);
  expect(rows.autoRejected,'rejected: exactly no plan').toEqual(rows.none);
  expect(rows.autoWithdrawn,'withdrawn: exactly no plan').toEqual(rows.none);
  expect(transferableMinutes(rows.none)).toBe(expected.without);
  expect(transferableMinutes(rows.autoPending),'a waiting plan never adds a minute').toBeLessThanOrEqual(expected.without);
 },300_000);
});

describe('employees counted by the older attendance policy',()=>{
 it.each(['requested','system_calculated','smaller_of','greater_of'] satisfies OtApprovalMethod[])('%s',async method=>{
  await setAttendancePolicy(ctx,{companyId:b.companyId,workStart:'09:00',workEnd:'18:00',breakMinutes:0,lateAfter:'09:15',halfDayBefore:'13:00',workingDays:[1,2,3,4,5,6,7],otApprovalCalculation:method});
  const date=day(2),people=await everyone(date);
  for(const state of STATES){await checkIn(ctx,{employmentId:people[state].employmentId,date,time:'09:00'});await checkOut(ctx,{employmentId:people[state].employmentId,date,time:'19:30'});}
  const minutes={} as Record<State,number|null>;
  for(const state of STATES){
   const [row]=await owner.db.select({ot:schema.attendance.otMinutes}).from(schema.attendance).where(and(eq(schema.attendance.employmentId,people[state].employmentId),eq(schema.attendance.attendanceDate,date)));
   minutes[state]=row.ot;
  }
  console.log('AUTO_PREPLANNED_PAY '+JSON.stringify({method,minutes}));
  // 09:00 to 19:30 on a 09:00 to 18:00 shift without a break: 90 minutes past the shift.
  expect(minutes.none).toBe(90);
  expect([minutes.autoPending,minutes.autoRejected,minutes.autoWithdrawn,minutes.ownPending]).toEqual([90,90,90,90]);
  expect(minutes.autoApproved).toBe(resolveApprovedOt(120,90,method));
  expect(minutes.autoApproved).toBe(minutes.ownApproved);
 },300_000);
});
