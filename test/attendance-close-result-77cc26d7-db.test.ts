/** Board 77cc26d7, step 2 — closing attendance stores what the reader of step 1 says, date by date, and nothing else.
 *
 * MAY 2026 as in the other tests of this item: over on every day a test can run, 21 working days, RM 0.50 a minute and RM 100.00 a day.
 * The check, the close and the unlock are the real services and the real background worker. All names are invented. */
import {eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {withTenant} from '../db/client';
import * as s from '../db/schema';
import {createHoliday} from '../core/admin';
import {markClosedAttendanceLeaveTx} from '../core/attendance-close-guard';
import {updateAttendanceRuleSection} from '../core/attendance-rule';
import {createMovementEvent} from '../core/movement';
import {seedPayComponentCatalog} from '../core/pay-components';
import {setPayrollConfig} from '../core/payroll-config';
import {setEmploymentScheduleGroup} from '../core/roster';
import type {CloseCheckGroup,ClosedLine} from '../lib/attendance-close';
import type {AttendancePayResult} from '../lib/attendance-pay-results';
import {todayInKualaLumpur} from '../lib/hr-date';
import {addCalendarDays} from '../lib/hr-date-calendar';
import {attendanceCloseHistory,attendanceCloseStates,attendancePayResultsTx,createAllowancePolicy,emptyAllowanceRules,evaluateAllowancesForPeriod,readAttendanceCloseCheck,startAttendanceClose,startAttendanceCloseCheck,stopAttendanceClose,storedCloseDays,unlockAttendance,type CloseCheckCursor,type StoredCloseDay} from '../packs/attendance/service';
import {closeBatch} from '../packs/payroll/service';
import {closeAll,migrateTestDb,owner} from './harness';
import {NOTHING_WAITS,checkClose,closeCheck,closeNow,jobToEnd,personWith,statesOf,storedRows,tickOnce} from './helpers/attendance-close-fixture';
import {again,approvedLeave,clocked,daysItem,deductionBase,exempted,group,may,minutesItem,present,processed,savedSetting,secondCompany,worker,type Deductions} from './helpers/attendance-deduction-fixture';
import {hourPattern,limitGroup,limitWorker,openCutOffPeriod,overtimeDay} from './helpers/overtime-limit-fixture';
import {pricedEarning,type FixtureScope} from './helpers/overtime-rules-fixture';
import {createPinnedHrDay} from './helpers/pinned-hr-day';

const MAY={from:may(1),to:may(31)},PERIOD='2026-05';
let f:Deductions,late:string,days:string;
beforeAll(migrateTestDb);
beforeEach(async()=>{f=await deductionBase();late=await minutesItem(f);days=await daysItem(f);},120_000);
afterAll(closeAll);

const both=()=>({companyIds:[f.b.companyId]});
const withSetting=async(name:string,p:Partial<Parameters<typeof savedSetting>[1]>={})=>{const ruleId=await group(f,name);await savedSetting(f,{ruleId,from:may(1),minutes:late,absent:days,...p});return ruleId;};
const reader=(id:string,companyIds:readonly string[]=[f.b.companyId],month=PERIOD)=>withTenant(f.ctx,tx=>attendancePayResultsTx(tx,f.ctx,{employmentIds:[id],companyIds,payMonths:[month]}));
/** The lines of the reader as a close keeps them: without allowances and without where they were sent. */
const asStored=(results:readonly AttendancePayResult[])=>results.flatMap(result=>result.lines.filter(line=>line.category!=='allowance').map((line):[string,ClosedLine]=>[line.date!,{key:line.key,category:line.category as ClosedLine['category'],payMonth:result.payMonth,payItem:line.payItem,
  payItemState:line.payItemState as ClosedLine['payItemState'],effect:line.effect,inputType:line.inputType,quantity:line.quantity,unit:line.unit,amount:line.amount as ClosedLine['amount'],...(line.unrounded===undefined?{}:{unrounded:line.unrounded}),source:line.source}]));
const linesOf=(stored:readonly StoredCloseDay[])=>stored.flatMap(day=>day.lines.map((line):[string,ClosedLine]=>[day.date,line]));
const stored=(id:string,range=MAY)=>storedCloseDays(f.ctx,{employmentIds:[id],...range});
const setLate=(id:string,date:string,lateMinutes:number)=>owner.db.update(s.attendance).set({lateMinutes}).where(sql`${s.attendance.employmentId}=${id}::uuid and ${s.attendance.attendanceDate}=${date}::date`);
const withoutTriggers=(work:(tx:Parameters<Parameters<typeof owner.db.transaction>[0]>[0])=>Promise<unknown>)=>owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role = replica`);await work(tx);});

describe('77cc26d7 · a close stores the results as Attendance Payroll Results shows them',()=>{
 it('late, early and absent days, every date of the month with its own answer, and a second close finds nothing to do',async()=>{
  const id=(await worker(f,{ruleId:await withSetting('Fictional both'),name:'Fictional late'})).employmentId;
  await clocked(f,id,may(4),'09:10','17:45');await clocked(f,id,may(5),'09:20','18:00');await present(f,id,{except:[may(4),may(5),may(6)]});
  const shown=asStored(await reader(id));
  expect(shown.map(([date,line])=>[date,line.payItem?.code,line.quantity,line.unit])).toEqual([[may(4),'LATE','25','minutes'],[may(5),'LATE','20','minutes'],[may(6),'ABSD','1','days']]);

  const check=await checkClose(f.ctx,{...both(),employmentIds:[id],...MAY});
  expect(check.counters).toMatchObject({employees:1,days:31,ready:1,missingClock:0,open:0,closed:0});expect(check.rows).toMatchObject([{employmentId:id,companyId:f.b.companyId,group:'ready',days:31,allowances:0,openItems:[]}]);
  // A check stores no result and locks nothing.
  expect(await statesOf(f.b.tenantId)).toEqual({});
  expect(await closeCheck(f.ctx,check.checkId)).toEqual({checkId:check.checkId,employees:1,already:0,days:31,allowances:0,allowancesLeft:0,open:0,changed:[],failed:0});

  const kept=await stored(id);
  expect(kept.map(day=>day.date)).toEqual(Array.from({length:31},(_,at)=>may(at+1)));expect(linesOf(kept)).toEqual(shown);
  expect(kept.every(day=>day.revision===1&&day.payroll==='included'&&day.closedBy===f.b.adminUserId&&day.companyId===f.b.companyId&&/^[0-9a-f]{64}$/.test(day.sourceDigest))).toBe(true);
  expect(kept.filter(day=>day.lateIn||day.earlyOut||day.absent).map(day=>[day.date,day.lateIn,day.earlyOut,day.absent])).toEqual([[may(4),10,15,false],[may(5),20,0,false],[may(6),0,0,true]]);
  // The page of step 1 reads the same after the close as before it.
  expect(asStored(await reader(id))).toEqual(shown);
  expect((await attendanceCloseStates(f.ctx,{employmentIds:[id],...MAY})).get(id)).toEqual({employmentId:id,status:'closed',days:31,closed:31,unlocked:0,closing:0,...NOTHING_WAITS,closedOn:todayInKualaLumpur(),until:may(31)});
  const events=await owner.db.select().from(s.domainEvent).where(eq(s.domainEvent.eventType,'attendance-close.closed'));
  expect(events.map(event=>event.payload)).toEqual([{companyIds:[f.b.companyId],...MAY,employees:1,days:31,allowances:0,open:0}]);

  const before=await storedRows(f.b.tenantId),second=await checkClose(f.ctx,{...both(),employmentIds:[id],...MAY});
  expect(second.rows).toEqual([]);expect(second.counters).toMatchObject({employees:1,closed:1,days:0});
  expect(await closeCheck(f.ctx,second.checkId)).toMatchObject({employees:0,days:0});expect(await storedRows(f.b.tenantId)).toEqual(before);
 },240_000);

 it('overtime of an Overtime Pattern keeps its Pay Item, its hours and the record it comes from',async()=>{
  const hrDay=createPinnedHrDay();
  try{
   hrDay.pin();const scope:FixtureScope={b:f.b,ctx:f.ctx,day:hrDay.day},item=await pricedEarning(scope,{code:'OTN',name:'Fictional Normal Overtime',rule:{kind:'per_hour',rate:40}});
   const period=await openCutOffPeriod(scope),versionId=await hourPattern(scope,{name:'Fictional hours',itemId:item}),id=await limitWorker(scope,{ruleId:await limitGroup(scope,{name:'Fictional group'}),versionId,name:'Fictional pattern worker'});
   await overtimeDay(scope,id,period.on(0),120);await setPayrollConfig(f.ctx,{companyId:f.b.companyId});
   // A pattern works from tomorrow on, and only a date that is over can be closed: the recorded day is moved 40 days back as it is.
   const date=hrDay.day(-40);
   await withoutTriggers(async tx=>{for(const table of ['attendance','attendance_punch','attendance_overtime_source'])await tx.execute(sql`update ${sql.raw(table)} set attendance_date=${date}::date where employment_id=${id}::uuid`);});
   const result=await closeNow(f.ctx,{...both(),employmentIds:[id],from:date,to:date});expect(result).toMatchObject({employees:1,days:1,open:0});
   const [day]=await stored(id,{from:date,to:date}),[source]=await owner.db.select().from(s.attendanceOvertimeSource).where(eq(s.attendanceOvertimeSource.employmentId,id));
   expect(day.overtime).toEqual([{kind:'pattern',minutes:{numerator:'120',denominator:'1'},state:'counted'}]);
   expect(day.lines).toMatchObject([{category:'overtime',payMonth:date.slice(0,7),payItem:{id:item,code:'OTN'},quantity:'2',unit:'hours',effect:'earning',source:{kind:'overtime_pattern',sourceId:source.id,calculationId:source.currentCalculationId}}]);
   // The overtime record of a closed date is locked like the day itself.
   const workedOutAgain=()=>owner.client`update attendance_overtime_source set revision=revision+1,current_calculation_id=null where id=${source.id}::uuid`;
   await expect(workedOutAgain()).rejects.toMatchObject({code:'23514',constraint_name:'attendance_closed'});
  }finally{hrDay.release();}
 },240_000);

 it('two cut-off periods: a date is closed once, and each of its lines says the payroll month that takes it',async()=>{
  await setPayrollConfig(f.ctx,{companyId:f.b.companyId,overtimeCutOffDay:16,attendanceCutOffDay:21});
  const id=(await worker(f,{ruleId:await withSetting('Fictional cut-offs',{from:'2026-04-01',absent:null}),name:'Fictional cut-offs'})).employmentId;
  await clocked(f,id,may(20),'09:04','18:00');await clocked(f,id,may(21),'09:08','18:00');
  for(const [date,otMinutes] of [[may(15),80],[may(16),90]] as const)await owner.db.insert(s.attendance).values({tenantId:f.b.tenantId,employmentId:id,attendanceDate:date,status:'present',dayType:'workday',workedMinutes:540+otMinutes,otMinutes,lateMinutes:0,earlyOutMinutes:0});
  expect(await closeNow(f.ctx,{...both(),employmentIds:[id],...MAY})).toMatchObject({employees:1,days:31});
  expect(linesOf(await stored(id)).map(([date,line])=>[date,line.category,line.quantity,line.payMonth])).toEqual([[may(15),'overtime','80',PERIOD],[may(16),'overtime','90','2026-06'],[may(20),'late_early','4',PERIOD],[may(21),'late_early','8','2026-06']]);
 },180_000);

 it('a leaver is closed to the last day, and a day no payroll month takes is stored with what was recorded and no line',async()=>{
  await setPayrollConfig(f.ctx,{companyId:f.b.companyId,attendanceCutOffDay:21});
  const id=(await worker(f,{ruleId:await withSetting('Fictional leavers',{from:'2026-04-01',absent:null}),name:'Fictional leaver',terminatedOn:may(25)})).employmentId;
  await clocked(f,id,may(20),'09:10','18:00');await clocked(f,id,may(22),'09:12','18:00');
  expect(await closeNow(f.ctx,{...both(),employmentIds:[id],...MAY})).toMatchObject({employees:1,days:25,open:0});
  const kept=await stored(id);expect(kept.map(day=>day.date)).toEqual(Array.from({length:25},(_,at)=>may(at+1)));
  expect(kept.filter(day=>day.payroll==='left').map(day=>day.date)).toEqual([may(21),may(22),may(23),may(24),may(25)]);
  expect(kept.find(day=>day.date===may(22))).toMatchObject({lateIn:12,lines:[]});expect(kept.find(day=>day.date===may(20))).toMatchObject({lateIn:10,lines:[{quantity:'10'}]});
  expect((await attendanceCloseStates(f.ctx,{employmentIds:[id],...MAY})).get(id)).toMatchObject({status:'closed',days:25,closed:25});
 },180_000);

 it('somebody who moved company on the 11th is closed for each company apart, and a reader who sees less never stores less',async()=>{
  const other=await secondCompany(f),ruleId=await withSetting('Fictional transfer'),id=(await worker(f,{ruleId,name:'Fictional transfer'})).employmentId;
  await clocked(f,id,may(4),'09:10','18:00');await clocked(f,id,may(12),'09:20','18:00');await present(f,id,{except:[may(4),may(5),may(12),may(13)]});
  await createMovementEvent(f.ctx,{employmentId:id,kind:'entityTransfer',effectiveDate:may(11),companyId:other.companyId,departmentId:other.departmentId});await setEmploymentScheduleGroup(f.ctx,{employmentId:id,attendanceRuleId:ruleId});
  const companyIds=[f.b.companyId,other.companyId],shown=asStored(await reader(id,companyIds)).sort(([a],[b])=>a<b?-1:1);
  expect(shown.map(([date,line])=>[date,line.category])).toEqual([[may(4),'late_early'],[may(5),'absent'],[may(12),'late_early'],[may(13),'absent']]);
  // An HR Admin of the former company only: whatever they may close has the same figures as the whole picture, or nobody is closed.
  const former=await personWith(f,'hr_admin',[f.b.companyId]),seen=await checkClose(former,{companyIds:[f.b.companyId],employmentIds:[id],...MAY});
  console.log('ATTENDANCE_CLOSE_FORMER_COMPANY '+JSON.stringify(seen.rows));
  const partial=await closeCheck(former,seen.checkId);
  if(partial.employees){const half=await stored(id);expect(half.every(day=>day.date<may(11)&&day.companyId===f.b.companyId)).toBe(true);expect(linesOf(half)).toEqual(shown.filter(([date])=>date<may(11)));}
  else expect(seen.rows.every(row=>row.openItems.length)).toBe(true);
  // The new company's HR Admin closes the dates from the 11th.
  const current=await personWith(f,'hr_admin',[other.companyId]);expect(await closeNow(current,{companyIds:[other.companyId],employmentIds:[id],...MAY})).toMatchObject({employees:1,days:21});
  await closeNow(f.ctx,{companyIds,employmentIds:[id],...MAY});
  const kept=await stored(id);expect(kept.map(day=>day.companyId)).toEqual(Array.from({length:31},(_,at)=>at<10?f.b.companyId:other.companyId));expect(linesOf(kept)).toEqual(shown);
 },300_000);
});

describe('77cc26d7 · what keeps an employee open',()=>{
 it('a request, an offline clocking and a missing clock-out: these stay open, the others are closed, and a missing clocking can be accepted with a remark',async()=>{
  const ruleId=await withSetting('Fictional open items',{absent:null}),ids:string[]=[];
  for(const name of ['ready','asked','offline','missing'])ids.push((await worker(f,{ruleId,name:`Fictional ${name}`})).employmentId);
  const [ready,asked,offline,missing]=ids;
  await clocked(f,ready,may(5),'09:05','18:00');await clocked(f,missing,may(5),'09:10');
  await withoutTriggers(tx=>tx.insert(s.attendanceCorrection).values({tenantId:f.b.tenantId,employmentId:asked,attendanceDate:may(6),requestedOtMinutes:40,reason:'Fictional overtime',status:'pending'}));
  await withoutTriggers(tx=>tx.insert(s.mobileOfflineClaim).values({tenantId:f.b.tenantId,actorId:crypto.randomUUID(),employmentId:offline,deviceKeyId:crypto.randomUUID(),contextId:crypto.randomUUID(),permitId:crypto.randomUUID(),sequence:1,requestId:crypto.randomUUID(),
   claimDigest:'a'.repeat(64),proofDigest:'b'.repeat(64),claimCiphertext:'fictional',claimedAt:new Date(may(7)+'T09:00:00+08:00'),sampledAt:new Date(may(7)+'T09:00:00+08:00'),outcome:'needs_review',reason:'fictional'}));
  const check=await checkClose(f.ctx,{...both(),employmentIds:ids,...MAY}),items=new Map(check.rows.map(row=>[row.employmentId,row.openItems]));
  expect(items.get(ready)).toEqual([]);expect(items.get(asked)).toContainEqual({kind:'request_waiting',date:may(6),overtime:true});
  expect(items.get(offline)).toEqual([{kind:'offline_waiting',date:may(7)}]);expect(items.get(missing)).toEqual([{kind:'missing_clock',date:may(5),side:'out'}]);
  expect(check.counters).toMatchObject({employees:4,ready:1,missingClock:1,open:2,waiting:2});
  // Who has something open comes first, by name, each in one group.
  const order=[[asked,'Fictional asked','waiting'],[missing,'Fictional missing','clock'],[offline,'Fictional offline','waiting'],[ready,'Fictional ready','ready']];
  expect(check.rows.map(row=>[row.employmentId,row.name,row.group])).toEqual(order);
  const part=(more:{after?:CloseCheckCursor;group?:CloseCheckGroup})=>readAttendanceCloseCheck(f.ctx,{checkId:check.checkId,limit:1,...more});
  // One at a time, for everybody and for one group, without leaving anybody out or naming somebody twice.
  for(const group of [undefined,'waiting','clock','ready','other'] as const){
   const seen:string[]=[];let after:CloseCheckCursor|undefined;
   for(let page=0;page<6;page++){const read=await part({...(group?{group}:{}),...(after?{after}:{})});seen.push(...read.rows.map(row=>row.employmentId));if(!read.next)break;after=read.next;}
   expect(seen,group??'everybody').toEqual(order.filter(row=>!group||row[2]===group).map(row=>row[0]));
  }
  const states=await attendanceCloseStates(f.ctx,{employmentIds:ids,...MAY});
  expect(ids.map(id=>[states.get(id)!.status,states.get(id)!.waiting,states.get(id)!.days])).toEqual([['open',0,31],['pending',1,31],['pending',1,31],['pending',1,31]]);
  // And what it is that waits, in the words of the list.
  expect(ids.map(id=>{const {overtimeRequests,otherRequests,offline:clockings,missingClock}=states.get(id)!;return [overtimeRequests,otherRequests,clockings,missingClock];})).toEqual([[0,0,0,0],[1,0,0,0],[0,0,1,0],[0,0,0,1]]);

  await expect(startAttendanceClose(f.ctx,{checkId:check.checkId,accept:[{employmentId:missing,date:may(5),remark:'  '}]})).rejects.toMatchObject({name:'AttendanceCloseRefused',reason:'reason'});
  expect(await closeCheck(f.ctx,check.checkId)).toMatchObject({employees:1,days:31,open:3});expect(await statesOf(f.b.tenantId)).toEqual({closed:31});
  // The same check again, now with the missing clocking accepted.
  expect(await closeCheck(f.ctx,check.checkId,[{employmentId:missing,date:may(5),remark:' Fictional remark '},{employmentId:asked,date:may(6),remark:'Cannot be accepted'}])).toMatchObject({employees:1,days:31,open:2});
  const kept=await stored(missing);expect(kept.filter(day=>day.missingClock||day.remark).map(day=>[day.date,day.missingClock,day.remark])).toEqual([[may(5),'out','Fictional remark']]);
  expect(await statesOf(f.b.tenantId)).toEqual({closed:62});
 },300_000);

 it('a night shift of yesterday is closed only after it has ended, and today never',async()=>{
  const today=todayInKualaLumpur(),yesterday=addCalendarDays(today,-1),id=(await worker(f,{ruleId:await withSetting('Fictional nights',{absent:null}),name:'Fictional night',shift:{startTime:'22:00',endTime:'06:00',weeklyPattern:[1,2,3,4,5,6,7]}})).employmentId;
  await clocked(f,id,yesterday,'22:05');
  const at=(time:string)=>vi.useFakeTimers({toFake:['Date'],now:new Date(`${today}T${time}:00+08:00`)}),open=async()=>(await checkClose(f.ctx,{...both(),employmentIds:[id],from:yesterday,to:yesterday})).rows[0].openItems;
  try{
   at('03:00');expect(await open()).toEqual([{kind:'not_over',date:yesterday}]);
   at('07:00');expect(await open()).toEqual([{kind:'missing_clock',date:yesterday,side:'out'}]);
   await expect(startAttendanceCloseCheck(f.ctx,{...both(),employmentIds:[id],from:yesterday,to:today})).rejects.toMatchObject({reason:'range'});
  }finally{vi.useRealTimers();}
  // The database says the same, whoever asks.
  await expect(owner.client`insert into attendance_close(tenant_id,employment_id,attendance_date,company_id,state,revision,job_id) values(${f.b.tenantId}::uuid,${id}::uuid,${today}::date,${f.b.companyId}::uuid,'closing',0,${crypto.randomUUID()}::uuid)`).rejects.toMatchObject({constraint_name:'attendance_close_date_over'});
 },240_000);

 it('attendance that changes between the check and the close keeps that employee open, and nobody is left half closed',async()=>{
  const ruleId=await withSetting('Fictional changes',{absent:null}),one=(await worker(f,{ruleId,name:'Fictional steady'})).employmentId,two=(await worker(f,{ruleId,name:'Fictional changing'})).employmentId;
  for(const id of [one,two])await clocked(f,id,may(5),'09:10','18:00');
  const check=await checkClose(f.ctx,{...both(),employmentIds:[one,two],...MAY});await setLate(two,may(5),12);
  expect(await closeCheck(f.ctx,check.checkId)).toMatchObject({employees:1,days:31,changed:[{employmentId:two,reason:'attendance',dates:[may(5)]}],failed:0});
  expect(await statesOf(f.b.tenantId)).toEqual({closed:31,open:31});expect(await stored(two)).toEqual([]);
  // Checked again, the new figure is the one that is stored.
  expect(await closeNow(f.ctx,{...both(),employmentIds:[one,two],...MAY})).toMatchObject({employees:1,days:31,changed:[]});
  expect(linesOf(await stored(two)).map(([date,line])=>[date,line.quantity])).toEqual([[may(5),'12']]);expect((await stored(two)).every(day=>day.revision===1)).toBe(true);
 },240_000);

 it('a setting that changes between the check and the close keeps that employee open as well, and the reason says which of the two it was',async()=>{
  const ids:Record<string,string>={},rules:Record<string,string>={},shifts:Record<string,string>={};
  for(const name of ['steady','mapping','rule','holiday','group','offline']){
   rules[name]=await withSetting(`Fictional ${name}`);const one=await worker(f,{ruleId:rules[name],name:`Fictional ${name}`}),id=ids[name]=one.employmentId;shifts[name]=one.shiftId;
   if(name!=='holiday')await clocked(f,id,may(5),'09:10','18:00');await present(f,id,name==='holiday'?{except:[may(12)]}:{});
  }
  const check=await checkClose(f.ctx,{...both(),employmentIds:Object.values(ids),...MAY});expect(check.counters).toMatchObject({employees:6,ready:6,open:0});
  // A grace is part of what was recorded for the day, so another one changes nothing that is over: no reason to keep anybody open.
  await updateAttendanceRuleSection(f.ctx,{ruleId:rules.steady,section:'attendance',fields:{lateGracePeriodMinutes:30}});
  const other=await minutesItem(f,'LATE2');await savedSetting(f,{ruleId:rules.mapping,from:may(1),minutes:other,absent:days});
  await exempted(f,rules.rule,may(1));
  await createHoliday(f.ctx,{country:'MY',holidayDate:may(12),name:'Fictional holiday'});
  const bare=await group(f,'Fictional group without a setting');await owner.db.insert(s.attendanceRuleShift).values({tenantId:f.b.tenantId,ruleId:bare,shiftId:shifts.group});
  await setEmploymentScheduleGroup(f.ctx,{employmentId:ids.group,attendanceRuleId:bare});
  await withoutTriggers(tx=>tx.insert(s.mobileOfflineClaim).values({tenantId:f.b.tenantId,actorId:crypto.randomUUID(),employmentId:ids.offline,deviceKeyId:crypto.randomUUID(),contextId:crypto.randomUUID(),permitId:crypto.randomUUID(),sequence:1,requestId:crypto.randomUUID(),
   claimDigest:'a'.repeat(64),proofDigest:'b'.repeat(64),claimCiphertext:'fictional',claimedAt:new Date(may(7)+'T09:00:00+08:00'),sampledAt:new Date(may(7)+'T09:00:00+08:00'),outcome:'needs_review',reason:'fictional'}));

  const result=await closeCheck(f.ctx,check.checkId);expect(result).toMatchObject({employees:1,days:31,allowances:0,failed:0});
  expect(Object.fromEntries(result.changed.map(row=>[Object.keys(ids).find(name=>ids[name]===row.employmentId),[row.reason,row.dates]]))).toEqual({mapping:['setting',[may(5)]],rule:['setting',[may(5)]],holiday:['setting',[may(12)]],group:['setting',[may(5)]],offline:['attendance',[may(7)]]});
  expect(await statesOf(f.b.tenantId)).toEqual({closed:31,open:5*31});expect((await storedRows(f.b.tenantId)).attendance_close_result).toHaveLength(31);
  // Checked again, HR sees the new answer, and that is what is stored.
  expect(await closeNow(f.ctx,{...both(),employmentIds:Object.values(ids),...MAY})).toMatchObject({employees:4,days:4*31,open:1,changed:[]});
  expect(linesOf(await stored(ids.mapping)).map(([date,line])=>[date,line.payItem?.code,line.quantity])).toEqual([[may(5),'LATE2','10']]);
  // An exempted day keeps its line, with nothing counted.
  expect(linesOf(await stored(ids.rule)).map(([date,line])=>[date,line.quantity])).toEqual([[may(5),'0']]);for(const name of ['holiday','group'])expect(linesOf(await stored(ids[name])),name).toEqual([]);
 },360_000);

 it('an allowance policy that changes between the check and the close keeps the employee open too: HR has not seen that amount',async()=>{
  await seedPayComponentCatalog(f.ctx);const [component]=await owner.db.select().from(s.payComponent).where(eq(s.payComponent.code,'ATTENDANCE'));
  const id=(await worker(f,{ruleId:null,name:'Fictional new policy'})).employmentId;await clocked(f,id,may(4),'09:00','18:00');
  const rules=emptyAllowanceRules();rules.attendance.criteria=[{field:'attendanceDays',operator:'gte',value:'1',unit:'days'}];
  const check=await checkClose(f.ctx,{...both(),employmentIds:[id],...MAY});expect(check.rows[0].allowances).toBe(0);
  await createAllowancePolicy(f.ctx,{companyId:f.b.companyId,code:'FICTLATER',name:'Fictional later allowance',amount:'100.00',payComponentId:component.id,effectiveFrom:'2026-01-01',method:'monthly',rules});
  expect(await closeCheck(f.ctx,check.checkId)).toMatchObject({employees:0,days:0,allowances:0,changed:[{employmentId:id,reason:'setting',dates:[]}]});expect(await statesOf(f.b.tenantId)).toEqual({open:31});
  expect(await closeNow(f.ctx,{...both(),employmentIds:[id],...MAY})).toMatchObject({employees:1,days:31,allowances:1,changed:[]});
 },240_000);

 it('a close that is stopped gives its dates back, refuses changes only while it runs, and the same check closes them once afterwards',async()=>{
  const ruleId=await withSetting('Fictional stop',{absent:null}),ids=[(await worker(f,{ruleId,name:'Fictional stop one'})).employmentId,(await worker(f,{ruleId,name:'Fictional stop two'})).employmentId];
  for(const id of ids)await clocked(f,id,may(5),'09:10','18:00');
  const check=await checkClose(f.ctx,{...both(),employmentIds:ids,...MAY}),{jobId}=await startAttendanceClose(f.ctx,{checkId:check.checkId});
  for(let tick=0;tick<50&&(await statesOf(f.b.tenantId)).closing!==62;tick++)await tickOnce();
  expect(await statesOf(f.b.tenantId)).toEqual({closing:62});
  await expect(setLate(ids[0],may(5),1)).rejects.toMatchObject({cause:expect.objectContaining({constraint_name:'attendance_closed'})});
  await stopAttendanceClose(f.ctx,jobId);expect((await jobToEnd(jobId)).state).toBe('cancelled');
  expect(await statesOf(f.b.tenantId)).toEqual({open:62});expect(await stored(ids[0])).toEqual([]);await setLate(ids[0],may(5),10);
  expect(await closeCheck(f.ctx,check.checkId)).toMatchObject({employees:2,days:62});
  expect((await owner.client`select count(*)::int as n,max(revision) as revision from attendance_close_result`)[0]).toEqual({n:62,revision:1});
 },240_000);
});

describe('77cc26d7 · unlocking, closing again and the history',()=>{
 it('the next close is the next revision; the history says who, why and what changed, and the first result stays as it was',async()=>{
  const id=(await worker(f,{ruleId:await withSetting('Fictional history',{absent:null}),name:'Fictional history'})).employmentId,admin=await personWith(f,'super_admin');
  await clocked(f,id,may(5),'09:20','18:00');await owner.db.insert(s.attendance).values({tenantId:f.b.tenantId,employmentId:id,attendanceDate:may(4),status:'present',dayType:'workday',workedMinutes:660,otMinutes:120,lateMinutes:0,earlyOutMinutes:0});
  await closeNow(f.ctx,{...both(),employmentIds:[id],...MAY});const first=(await storedRows(f.b.tenantId)).attendance_close_result;
  // Only a Super Admin unlocks (D1), with a reason, and only dates that are closed.
  await expect(unlockAttendance(f.ctx,{employmentIds:[id],from:may(4),to:may(5),reason:'Fictional'})).rejects.toMatchObject({name:'AttendanceCloseRefused',reason:'permission'});
  await expect(unlockAttendance(admin,{employmentIds:[id],from:may(4),to:may(5),reason:'  '})).rejects.toMatchObject({reason:'reason'});
  await expect(unlockAttendance(admin,{employmentIds:[id],from:'2026-04-01',to:'2026-04-02',reason:'Fictional'})).rejects.toMatchObject({reason:'nothing'});
  expect(await unlockAttendance(admin,{employmentIds:[id],from:may(4),to:may(5),reason:' Fictional correction '})).toEqual({employees:1,days:2,allowances:0,nothingToUnlock:0});
  expect((await attendanceCloseStates(f.ctx,{employmentIds:[id],...MAY})).get(id)).toMatchObject({status:'unlocked',closed:29,unlocked:2});expect((await stored(id)).map(day=>day.date)).not.toContain(may(4));
  await setLate(id,may(5),3);await owner.db.update(s.attendance).set({otMinutes:180,workedMinutes:720}).where(sql`${s.attendance.employmentId}=${id}::uuid and ${s.attendance.attendanceDate}=${may(4)}::date`);
  expect(await closeNow(f.ctx,{...both(),employmentIds:[id],...MAY})).toMatchObject({employees:1,days:2});
  const kept=await stored(id);expect(kept.filter(day=>day.revision===2).map(day=>day.date)).toEqual([may(4),may(5)]);expect(kept).toHaveLength(31);

  const overtime=await attendanceCloseHistory(f.ctx,{employmentId:id,date:may(4)});
  expect(overtime.map(entry=>[entry.kind,entry.revision])).toEqual([['closed',1],['unlocked',1],['closed',2]]);
  expect(overtime[1]).toMatchObject({reason:'Fictional correction'});expect(overtime[0]).toMatchObject({changes:null});
  expect(overtime[2]).toMatchObject({changes:[{kind:'overtime',from:'2.00',to:'3.00'},{kind:'line',category:'overtime',from:[{quantity:'120',unit:'minutes'}],to:[{quantity:'180',unit:'minutes'}]}]});
  const lateness=(await attendanceCloseHistory(f.ctx,{employmentId:id,date:may(5)}))[2];expect(lateness).toMatchObject({changes:[{kind:'late_in',from:20,to:3},{kind:'line',category:'late_early',item:'Fictional Late and Early Out',from:[{quantity:'20'}],to:[{quantity:'3'}]}]});
  expect((await attendanceCloseHistory(f.ctx,{employmentId:id,date:may(6)})).map(entry=>entry.kind)).toEqual(['closed']);
  // What the first close stored is still there, unchanged.
  expect((await storedRows(f.b.tenantId)).attendance_close_result).toEqual(expect.arrayContaining(first));
 },300_000);

 it('allowances: a period is stored when its last date is closed, and unlocking one of its dates takes it out again',async()=>{
  await seedPayComponentCatalog(f.ctx);const [component]=await owner.db.select().from(s.payComponent).where(eq(s.payComponent.code,'ATTENDANCE'));
  const id=(await worker(f,{ruleId:null,name:'Fictional allowance'})).employmentId,admin=await personWith(f,'super_admin');for(const date of [may(4),may(5)])await clocked(f,id,date,'09:00','18:00');
  const rules=emptyAllowanceRules();rules.attendance.criteria=[{field:'attendanceDays',operator:'gte',value:'1',unit:'days'}];
  const policy=async(code:string,method:'daily'|'monthly',amount:string)=>(await createAllowancePolicy(f.ctx,{companyId:f.b.companyId,code,name:`Fictional ${method} allowance`,amount,payComponentId:component.id,effectiveFrom:'2026-01-01',method,rules})).id;
  const daily=await policy('FICTDAILY','daily','0.10'),monthly=await policy('FICTMONTHLY','monthly','100.00');
  const current=()=>owner.client<{policy:string;from:string;to:string;amount:string;qualified:boolean;dates:number}[]>`select policy_id::text as policy,period_from::text as from,period_to::text as to,amount::text as amount,qualified,cardinality(dates) as dates from attendance_close_allowance where withdrawn_at is null order by policy_code,period_from`;
  expect(await closeNow(f.ctx,{...both(),employmentIds:[id],from:may(1),to:may(20)})).toMatchObject({days:20,allowances:20});
  expect((await current()).every(row=>row.policy===daily)).toBe(true);expect((await current()).filter(row=>row.qualified).map(row=>[row.from,row.to,row.amount])).toEqual([[may(4),may(4),'0.10'],[may(5),may(5),'0.10']]);
  // The 31st completes the month: the earlier dates count although another close stored them.
  expect(await closeNow(f.ctx,{...both(),employmentIds:[id],from:may(21),to:may(31)})).toMatchObject({days:11,allowances:12,allowancesLeft:0});
  const month=async()=>(await current()).filter(row=>row.policy===monthly).map(row=>[row.from,row.to,row.amount,row.qualified,row.dates]);expect(await month()).toEqual([[may(1),may(31),'100.00',true,31]]);
  const asked=await evaluateAllowancesForPeriod(f.ctx,{policyId:monthly,month:PERIOD});expect(asked.rows.find(row=>row.employmentId===id)!.amount).toBe('100.00');

  expect(await unlockAttendance(admin,{employmentIds:[id],from:may(5),to:may(5),reason:'Fictional'})).toEqual({employees:1,days:1,allowances:2,nothingToUnlock:0});expect(await month()).toEqual([]);expect(await current()).toHaveLength(30);
  await owner.db.delete(s.attendancePunch).where(eq(s.attendancePunch.attendanceDate,may(5)));await owner.db.delete(s.attendance).where(eq(s.attendance.attendanceDate,may(5)));
  expect(await closeNow(f.ctx,{...both(),employmentIds:[id],from:may(5),to:may(5)})).toMatchObject({days:1,allowances:2});expect(await month()).toEqual([[may(1),may(31),'100.00',true,31]]);
  expect((await current()).filter(row=>row.policy===daily&&row.qualified).map(row=>row.from)).toEqual([may(4)]);
  expect((await owner.client`select count(*)::int as n from attendance_close_allowance where withdrawn_at is not null and withdrawn_reason='Fictional' and withdrawn_by=${admin.userId!}::uuid`)[0].n).toBe(2);
 },300_000);

 it('leave that changed on a closed date keeps the allowance of its period out, until the date is unlocked and closed again; a date without such a change counts',async()=>{
  await seedPayComponentCatalog(f.ctx);const [component]=await owner.db.select().from(s.payComponent).where(eq(s.payComponent.code,'ATTENDANCE'));
  const id=(await worker(f,{ruleId:null,name:'Fictional marked'})).employmentId,admin=await personWith(f,'super_admin');await clocked(f,id,may(4),'09:00','18:00');
  const rules=emptyAllowanceRules();rules.attendance.criteria=[{field:'attendanceDays',operator:'gte',value:'1',unit:'days'}];
  await createAllowancePolicy(f.ctx,{companyId:f.b.companyId,code:'FICTMONTHLY',name:'Fictional monthly allowance',amount:'100.00',payComponentId:component.id,effectiveFrom:'2026-01-01',method:'monthly',rules});
  await closeNow(f.ctx,{...both(),employmentIds:[id],from:may(1),to:may(20)});
  const requestId=await approvedLeave(f,id,{from:may(6),type:'full_day'});expect(await withTenant(f.ctx,tx=>markClosedAttendanceLeaveTx(tx,'approval',[{requestId,dates:[may(6)]}]))).toBe(1);
  expect(await closeNow(f.ctx,{...both(),employmentIds:[id],from:may(21),to:may(31)})).toMatchObject({employees:1,days:11,allowances:0});
  expect(await unlockAttendance(admin,{employmentIds:[id],from:may(6),to:may(6),reason:'Fictional leave'})).toMatchObject({days:1,allowances:0});
  // The leave was noted for the first close of the 6th, not for the one it has now.
  expect(await closeNow(f.ctx,{...both(),employmentIds:[id],from:may(6),to:may(6)})).toMatchObject({employees:1,days:1,allowances:1});
 },240_000);

 it('an unlock says how many of the chosen employees had nothing to unlock, and does the others',async()=>{
  const ruleId=await withSetting('Fictional some',{absent:null}),[closed,never]=[(await worker(f,{ruleId,name:'Fictional closed'})).employmentId,(await worker(f,{ruleId,name:'Fictional never closed'})).employmentId],admin=await personWith(f,'super_admin');
  await closeNow(f.ctx,{...both(),employmentIds:[closed],...MAY});
  expect(await unlockAttendance(admin,{employmentIds:[closed,never,closed],from:may(4),to:may(6),reason:'Fictional'})).toEqual({employees:1,days:3,allowances:0,nothingToUnlock:1});
  await expect(unlockAttendance(admin,{employmentIds:[never],from:may(4),to:may(6),reason:'Fictional'})).rejects.toMatchObject({reason:'nothing'});
 },180_000);

 it('a date a closed payroll pays cannot be unlocked, by either cut-off; a processed payroll has to be processed again (D8)',async()=>{
  await setPayrollConfig(f.ctx,{companyId:f.b.companyId,overtimeCutOffDay:16,attendanceCutOffDay:21});
  const id=(await worker(f,{ruleId:await withSetting('Fictional payroll',{from:'2026-04-01',absent:null}),name:'Fictional payroll'})).employmentId,admin=await personWith(f,'super_admin'),open=(date:string)=>unlockAttendance(admin,{employmentIds:[id],from:date,to:date,reason:'Fictional'});
  await clocked(f,id,may(5),'09:10','18:00');
  await closeNow(f.ctx,{...both(),employmentIds:[id],from:'2026-04-10',to:'2026-04-30'});await closeNow(f.ctx,{...both(),employmentIds:[id],...MAY});
  const run=await processed(f),marked=async()=>(await owner.db.select({at:s.payrollBatch.needsRecalcAt}).from(s.payrollBatch).where(eq(s.payrollBatch.id,run)))[0].at!==null;expect(await marked()).toBe(false);
  // The 21st is paid in June, where nothing was processed.
  expect(await open(may(21))).toMatchObject({days:1});expect(await marked()).toBe(false);
  expect(await open(may(5))).toMatchObject({days:1});expect(await marked()).toBe(true);
  await closeNow(f.ctx,{...both(),employmentIds:[id],...MAY});await again(f,run,[id]);expect(await marked()).toBe(false);await closeBatch(f.ctx,{batchId:run});
  const before=await storedRows(f.b.tenantId);
  // By the attendance cut-off (21 April to 20 May), and by the overtime cut-off alone (16 April to 15 May).
  for(const date of [may(5),may(20),'2026-04-17'])await expect(open(date),date).rejects.toMatchObject({name:'AttendanceCloseRefused',reason:'payroll_closed',message:expect.stringMatching(/Unlock that payroll first\.$/)});
  // One refused date refuses the whole selection.
  await expect(unlockAttendance(admin,{employmentIds:[id],from:may(20),to:may(22),reason:'Fictional'})).rejects.toMatchObject({reason:'payroll_closed'});
  expect(await storedRows(f.b.tenantId)).toEqual(before);
  expect(await open('2026-04-15')).toMatchObject({days:1});expect(await open(may(21))).toMatchObject({days:1});
 },300_000);
});
