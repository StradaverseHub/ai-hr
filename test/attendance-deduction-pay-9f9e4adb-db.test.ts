/** Board 9f9e4adb — Late In, Early Out and Absent payroll deductions, from the clock to the payslip through the real writers.
 *
 * EXPECTED FIGURES ARE WORKED OUT BY HAND, never read back from the code. The minutes item pays RM 0.50 a minute and the days item
 * RM 100.00 a day (test/helpers/attendance-deduction-fixture.ts), and neither counts for a statutory contribution or tax. So the
 * net pay of an employee with a deduction is the net pay of a colleague with the same attendance and no setting, less exactly the
 * amount of the lines. Every person, company, item and figure is invented. */
import {and,eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import * as s from '../db/schema';
import {createMovementEvent} from '../core/movement';
import {setEmploymentPayComponent} from '../core/pay-components';
import {savePayFormula} from '../core/pay-formula';
import {createIndividualTxnsBulk} from '../core/payroll-individual-txn';
import {setPayrollConfig} from '../core/payroll-config';
import {setEmploymentScheduleGroup} from '../core/roster';
import {storedComponentLines} from '../core/payslip-earning-lines';
import {closeBatch,createAdditionalRun,generatePayslips} from '../packs/payroll/service';
import {closeAll,entitledCtx,migrateTestDb,owner,setModule,setSetting} from './harness';
import {PERIOD,again,approvedLeave,clocked,dayRow,daysItem,deductionBase,deductionItem,group,lines,may,minutesItem,openRun,present,processed,savedSetting,secondCompany,sen,slip,worker,type Deductions} from './helpers/attendance-deduction-fixture';

let f:Deductions,late:string,days:string,plain:string;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{f=await deductionBase();late=await minutesItem(f);days=await daysItem(f);plain=await group(f,'Fictional group without a setting');},120_000);

/** What the employee is paid less than a colleague who has no deduction, in sen. */
const less=async(batchId:string,employmentId:string,colleague:string)=>{const own=await slip(batchId,employmentId),other=await slip(batchId,colleague);
 expect(own.grossPay).toBe(other.grossPay);expect(sen(own.totalDeductions)-sen(other.totalDeductions)).toBe(sen(other.netPay)-sen(own.netPay));return sen(other.netPay)-sen(own.netPay);};
/** One group with a setting from 1 May. */
const withSetting=async(name:string,p:Omit<Parameters<typeof savedSetting>[1],'ruleId'|'from'>&{from?:string},grace?:Parameters<typeof group>[2])=>{const ruleId=await group(f,name,grace);await savedSetting(f,{ruleId,from:may(1),...p});return ruleId;};

describe('9f9e4adb · Late In and Early Out',()=>{
 it('15 late and 20 early: 15, 20 or 35 minutes, priced by the item and taken from the net pay',async()=>{
  const people:string[]=[];
  for(const method of ['late_in','early_out','late_in_early_out'] as const)people.push((await worker(f,{ruleId:await withSetting('Fictional '+method,{minutes:late,method}),name:'Fictional '+method})).employmentId);
  const colleague=(await worker(f,{ruleId:plain,name:'Fictional colleague'})).employmentId;
  for(const id of [...people,colleague])await clocked(f,id,may(4),'09:15','17:40');
  const run=await processed(f);
  expect(await lines(people[0])).toEqual([{kind:'late_early',item:'LATE',quantity:'15.00',unit:'minutes',amount:'7.50',date:may(4),days:[[may(4),15]]}]);
  expect(await lines(people[1])).toEqual([{kind:'late_early',item:'LATE',quantity:'20.00',unit:'minutes',amount:'10.00',date:may(4),days:[[may(4),20]]}]);
  expect(await lines(people[2])).toEqual([{kind:'late_early',item:'LATE',quantity:'35.00',unit:'minutes',amount:'17.50',date:may(4),days:[[may(4),35]]}]);
  expect(await lines(colleague)).toEqual([]);
  expect([await less(run,people[0],colleague),await less(run,people[1],colleague),await less(run,people[2],colleague)]).toEqual([750,1000,1750]);
  expect(storedComponentLines((await slip(run,people[2])).statutory).filter(line=>line.code==='LATE').map(line=>sen(String(line.amount)))).toEqual([1750]);
  // The evidence keeps what attendance recorded, also what the method does not take.
  expect(await dayRow(people[0],may(4))).toMatchObject({lateInMinutes:15,earlyOutMinutes:20,counted:15,leaveMinutes:0,overtimeOffsetMinutes:0,exempted:false});
 },120_000);

 it('counts the minutes after the grace of the group, and none inside it',async()=>{
  const outside=(await worker(f,{ruleId:await withSetting('Fictional grace left out',{minutes:late},{late:10,early:10}),name:'Fictional grace left out'})).employmentId;
  const inside=(await worker(f,{ruleId:await withSetting('Fictional grace counted',{minutes:late},{late:10,early:10,include:true}),name:'Fictional grace counted'})).employmentId;
  for(const id of [outside,inside]){await clocked(f,id,may(4),'09:15','17:40');await clocked(f,id,may(5),'09:09','17:52');}
  await processed(f);
  expect((await lines(outside)).map(line=>[line.quantity,line.days])).toEqual([['15.00',[[may(4),15]]]]);
  expect((await lines(inside)).map(line=>[line.quantity,line.days])).toEqual([['35.00',[[may(4),35]]]]);
 },120_000);

 it('adds the days up first and prices the total once',async()=>{
  // 3 x 1 minute at 0.125 is 0.375, and Exact cuts it to 0.37 (80728604). Priced day by day it would be 0.12 three times, 0.36.
  const eighth=await deductionItem(f,{code:'EIGHTH',source:'Return {#Input} * 0.125'}),id=(await worker(f,{ruleId:await withSetting('Fictional eighths',{minutes:eighth}),name:'Fictional three days'})).employmentId;
  for(const day of [4,5,6])await clocked(f,id,may(day),'09:01','18:00');
  await processed(f);
  expect((await lines(id)).map(line=>[line.quantity,line.amount,line.date])).toEqual([['3.00','0.37',may(6)]]);
 },120_000);

 it('80728604 — follows the Rounding of its Pay Item, once: 20 minutes x 0.616875 is 12.3375, on the line, on the payslip and in the net pay',async()=>{
  // The same calculated amount as test/pay-item-rounding-one-result-80728604-db.test.ts and the overtime test, worked out by hand.
  const expected=[['none','12.33'],['nearest_cent','12.34'],['nearest_5_cents','12.35'],['nearest','12.00'],['up','13.00'],['down','12.00']] as const,people:string[]=[];
  for(const [roundingMethod] of expected){
   const item=await deductionItem(f,{code:'L_'+roundingMethod.toUpperCase(),source:'Return {#Input} * 0.616875',roundingMethod});
   people.push((await worker(f,{ruleId:await withSetting('Fictional '+roundingMethod,{minutes:item}),name:'Fictional '+roundingMethod})).employmentId);
  }
  const colleague=(await worker(f,{ruleId:plain,name:'Fictional colleague'})).employmentId;
  for(const id of [...people,colleague])await clocked(f,id,may(4),'09:20','18:00');
  const run=await processed(f),saved:string[][]=[],paid:[string,string[],number][]=[];
  for(const [index,[method]] of expected.entries()){
   const line=(await lines(people[index]))[0];saved.push([method,line.amount]);
   paid.push([method,storedComponentLines((await slip(run,people[index])).statutory).filter(row=>row.code===line.item).map(row=>Number(row.amount).toFixed(2)),await less(run,people[index],colleague)]);
  }
  expect(saved).toEqual(expected);
  expect(paid).toEqual(expected.map(([method,amount])=>[method,[amount],sen(amount)]));
  // A day item follows its own rule the same way: 1 day x 12.3375.
  const day=await deductionItem(f,{code:'D_EXACT',rule:{kind:'per_day',rate:12.3375}}),absent=(await worker(f,{ruleId:await withSetting('Fictional absent',{absent:day}),name:'Fictional absent'})).employmentId;
  await present(f,absent,{except:[may(15)]});await again(f,run,[absent]);
  expect((await lines(absent)).map(line=>[line.item,line.amount])).toEqual([['D_EXACT','12.33']]);
 },240_000);

 it('starts on the first day of the setting, also in the middle of the payroll period',async()=>{
  const id=(await worker(f,{ruleId:await withSetting('Fictional later start',{minutes:late,absent:days,from:may(11)}),name:'Fictional later start'})).employmentId;
  await clocked(f,id,may(4),'09:30','18:00');await clocked(f,id,may(11),'09:05','18:00');await clocked(f,id,may(12),'09:06','18:00');
  await present(f,id,{except:[may(4),may(8),may(11),may(12),may(15)]});
  await processed(f);
  // Late on the 4th and absent on the 8th were before the setting.
  expect((await lines(id)).map(line=>[line.kind,line.quantity,line.days])).toEqual([['absent','1.00',[[may(15),1]]],['late_early','11.00',[[may(11),5],[may(12),6]]]]);
 },120_000);

 it('a night shift belongs to the day it starts, and a Full Flexi shift has no late minutes',async()=>{
  const ruleId=await withSetting('Fictional shifts',{minutes:late});
  const night=(await worker(f,{ruleId,name:'Fictional night',shift:{startTime:'22:00',endTime:'06:00'}})).employmentId;
  const flexible=(await worker(f,{ruleId,name:'Fictional flexible',shift:{type:'full_flexi',startTime:null,endTime:null,normalMinutesOverride:480}})).employmentId;
  await clocked(f,night,may(29),'22:20','05:45');await clocked(f,flexible,may(4),'11:47','16:00');
  await processed(f);
  expect((await lines(night)).map(line=>[line.quantity,line.date,line.days])).toEqual([['35.00',may(29),[[may(29),35]]]]);
  expect(await lines(flexible)).toEqual([]);
 },120_000);

 it('nobody is late on a public holiday or a rest day, however late they start',async()=>{
  const id=(await worker(f,{ruleId:await withSetting('Fictional holiday work',{minutes:late}),name:'Fictional holiday worker'})).employmentId;
  await owner.db.insert(s.holiday).values({tenantId:f.b.tenantId,country:'MY',holidayDate:may(25),name:'Fictional holiday'});
  await clocked(f,id,may(25),'10:00','15:00');await clocked(f,id,may(23),'11:00','15:00');await clocked(f,id,may(26),'09:10','18:00');
  await processed(f);expect((await lines(id)).map(line=>line.days)).toEqual([[[may(26),10]]]);
 },120_000);
});

describe('9f9e4adb · Absent',()=>{
 it('charges each working day without clocking or approved leave, and no holiday, rest day, leave day or day outside the employment',async()=>{
  const ruleId=await withSetting('Fictional absent',{absent:days});
  const absent=(await worker(f,{ruleId,name:'Fictional absent'})).employmentId,onLeave=(await worker(f,{ruleId,name:'Fictional on leave'})).employmentId;
  const joiner=(await worker(f,{ruleId,name:'Fictional joiner',hiredOn:may(18)})).employmentId,leaver=(await worker(f,{ruleId,name:'Fictional leaver',terminatedOn:may(8)})).employmentId;
  const colleague=(await worker(f,{ruleId:plain,name:'Fictional colleague'})).employmentId;
  await owner.db.insert(s.holiday).values({tenantId:f.b.tenantId,country:'MY',holidayDate:may(25),name:'Fictional holiday'});
  await present(f,absent,{except:[may(5),may(6),may(25)]});await present(f,colleague,{except:[may(5),may(6),may(25)]});
  await approvedLeave(f,onLeave,{from:may(5),type:'full_day'});await approvedLeave(f,onLeave,{from:may(6),type:'half_day_am'});await present(f,onLeave,{except:[may(5),may(6),may(25)]});
  await present(f,joiner,{from:may(18),except:[may(19),may(25)]});await present(f,leaver,{to:may(8),except:[may(7)]});
  const run=await processed(f);
  expect(await lines(absent)).toEqual([{kind:'absent',item:'ABSD',quantity:'2.00',unit:'days',amount:'200.00',date:may(6),days:[[may(5),1],[may(6),1]]}]);
  expect(await less(run,absent,colleague)).toBe(20_000);
  expect(await lines(onLeave)).toEqual([]);
  expect((await lines(joiner)).map(line=>line.days)).toEqual([[[may(19),1]]]);expect((await lines(leaver)).map(line=>line.days)).toEqual([[[may(7),1]]]);
 },120_000);

 it('is priced the same for an employee who also has an ongoing item worked out by a saved formula',async()=>{
  const ruleId=await withSetting('Fictional absent beside a formula',{absent:days}),ongoing=await deductionItem(f,{code:'SKILL',kind:'allowance',source:'Return {#Basic} * 0.1'});
  const id=(await worker(f,{ruleId,name:'Fictional with an ongoing formula'})).employmentId;
  await setEmploymentPayComponent(f.ctx,{employmentId:id,componentId:ongoing,amount:0,effectiveFrom:may(1),allowZeroAmount:true});
  await present(f,id,{except:[may(4),may(5)]});
  const run=await processed(f);
  // 2 days x 100.00. The ongoing item pays 5,000 x 0.1, and the day rate never reads it.
  expect((await lines(id)).map(line=>[line.item,line.quantity,line.amount])).toEqual([['ABSD','2.00','200.00']]);
  expect(storedComponentLines((await slip(run,id)).statutory).filter(line=>line.code==='SKILL').map(line=>line.amount)).toEqual([500]);
 },120_000);

 it('a record marked Absent counts, and its own minutes do not',async()=>{
  const id=(await worker(f,{ruleId:await withSetting('Fictional both',{minutes:late,absent:days}),name:'Fictional marked absent'})).employmentId;
  await present(f,id,{except:[may(12)]});
  await owner.db.insert(s.attendance).values({tenantId:f.b.tenantId,employmentId:id,attendanceDate:may(12),status:'absent',dayType:'workday',workedMinutes:0,lateMinutes:30});
  await processed(f);
  expect((await lines(id)).map(line=>[line.kind,line.days])).toEqual([['absent',[[may(12),1]]]]);
 },120_000);
});

describe('9f9e4adb · the payroll period',()=>{
 it('is the attendance cut-off period of the company: every day in one month, and only once',async()=>{
  await setPayrollConfig(f.ctx,{companyId:f.b.companyId,attendanceCutOffDay:21});
  const id=(await worker(f,{ruleId:await withSetting('Fictional cut-off',{minutes:late,from:'2026-04-01'}),name:'Fictional cut-off'})).employmentId;
  await clocked(f,id,'2026-04-20','09:01','18:00');await clocked(f,id,'2026-04-21','09:02','18:00');await clocked(f,id,may(20),'09:04','18:00');await clocked(f,id,may(21),'09:08','18:00');
  const run=await processed(f),next=await processed(f,{period:'2026-06'});
  expect((await lines(id,run)).map(line=>line.days)).toEqual([[['2026-04-21',2],[may(20),4]]]);
  expect((await lines(id,next)).map(line=>line.days)).toEqual([[[may(21),8]]]);
 },120_000);

 it('a day already charged in one month is not charged again when the cut-off day changes',async()=>{
  const id=(await worker(f,{ruleId:await withSetting('Fictional changed cut-off',{minutes:late,absent:days}),name:'Fictional changed cut-off'})).employmentId;
  await clocked(f,id,may(26),'09:26','18:00');await present(f,id,{except:[may(26),may(27)]});await present(f,id,{from:'2026-06-01',to:'2026-06-30'});
  const run=await processed(f);await closeBatch(f.ctx,{batchId:run});
  // June now begins on 21 May, so it covers the 26th and the 27th too.
  await setPayrollConfig(f.ctx,{companyId:f.b.companyId,attendanceCutOffDay:21});
  await owner.db.update(s.attendance).set({lateMinutes:3}).where(and(eq(s.attendance.employmentId,id),eq(s.attendance.attendanceDate,'2026-06-19')));
  const next=await processed(f,{period:'2026-06'});
  expect((await lines(id,run)).map(line=>[line.kind,line.days])).toEqual([['absent',[[may(27),1]]],['late_early',[[may(26),26]]]]);
  expect((await lines(id,next)).map(line=>[line.kind,line.days])).toEqual([['late_early',[['2026-06-19',3]]]]);
 },120_000);

 it('an employee who moves to another company in mid-period is charged by each company for its own days',async()=>{
  const other=await secondCompany(f),ruleId=await withSetting('Fictional transfer',{minutes:late,absent:days}),id=(await worker(f,{ruleId,name:'Fictional transfer'})).employmentId;
  await clocked(f,id,may(4),'09:10','18:00');await clocked(f,id,may(12),'09:20','18:00');await present(f,id,{except:[may(4),may(5),may(12),may(13)]});
  await createMovementEvent(f.ctx,{employmentId:id,kind:'entityTransfer',effectiveDate:may(11),companyId:other.companyId,departmentId:other.departmentId});
  await setEmploymentScheduleGroup(f.ctx,{employmentId:id,attendanceRuleId:ruleId});
  const first=await processed(f),second=await processed(f,{companyId:other.companyId});
  expect((await lines(id,first)).map(line=>[line.kind,line.quantity,line.days])).toEqual([['absent','1.00',[[may(5),1]]],['late_early','10.00',[[may(4),10]]]]);
  expect((await lines(id,second)).map(line=>[line.kind,line.quantity,line.days])).toEqual([['absent','1.00',[[may(13),1]]],['late_early','20.00',[[may(12),20]]]]);
  // Processing the first company again, after the move, still counts its own days only.
  await again(f,first,[id]);
  expect((await lines(id,first)).map(line=>line.days)).toEqual([[[may(5),1]],[[may(4),10]]]);
 },180_000);

 it('only the regular payroll writes the lines',async()=>{
  await setModule(f.b.tenantId,'multi_cycle_payroll','active');f.ctx=await entitledCtx(f.b);
  const id=(await worker(f,{ruleId:await withSetting('Fictional bonus month',{minutes:late}),name:'Fictional bonus month'})).employmentId;await clocked(f,id,may(4),'09:10','18:00');
  const {batchId}=await createAdditionalRun(f.ctx,{companyId:f.b.companyId,payPeriod:PERIOD,runType:'bonus',scope:{employmentIds:[id]}});
  await generatePayslips(f.ctx,{batchId});
  expect(await lines(id)).toEqual([]);
 },120_000);
});

describe('9f9e4adb · processing again',()=>{
 const stamp=async(employmentId:string)=>owner.db.select({id:s.payrollIndividualTxn.id,updatedAt:s.payrollIndividualTxn.updatedAt,pricedAt:s.payrollIndividualTxn.pricedAt}).from(s.payrollIndividualTxn).where(and(eq(s.payrollIndividualTxn.employmentId,employmentId),eq(s.payrollIndividualTxn.source,'attendance')));
 const events=async()=>(await owner.db.select({type:s.domainEvent.eventType,payload:s.domainEvent.payload}).from(s.domainEvent).where(and(eq(s.domainEvent.tenantId,f.b.tenantId),sql`${s.domainEvent.eventType} like 'payroll.individual-txn.%'`)));

 it('leaves a line that is still right as it is, however often',async()=>{
  const id=(await worker(f,{ruleId:await withSetting('Fictional again',{minutes:late,absent:days}),name:'Fictional again'})).employmentId;
  await clocked(f,id,may(4),'09:15','17:40');await present(f,id,{except:[may(4),may(5)]});
  const run=await processed(f),first=await stamp(id),facts=await lines(id),net=(await slip(run,id)).netPay,said=await events();
  expect(first).toHaveLength(2);expect(said.map(row=>row.type)).toEqual(['payroll.individual-txn.created','payroll.individual-txn.created']);
  // The history of a line names it and says no amount and no minutes.
  expect(JSON.stringify(said)).not.toMatch(/17\.5|100\.00|"quantity"|"amount"|minutes"/i);
  for(let time=0;time<3;time++)await again(f,run,[id]);
  expect(await stamp(id)).toEqual(first);expect(await lines(id)).toEqual(facts);expect((await slip(run,id)).netPay).toBe(net);expect(await events()).toHaveLength(2);
 },120_000);

 it('an item whose formula names the item of the other deduction costs the same the first time and every time after',async()=>{
  // The first processing finds no line of the Late item and the second one does. Neither may count it.
  const absent=await deductionItem(f,{code:'ABSX',source:'Return {#Input} * 100 + {#PayItem}("LATE")'}),ruleId=await withSetting('Fictional formula of another',{minutes:late,absent});
  const id=(await worker(f,{ruleId,name:'Fictional formula of another'})).employmentId;await clocked(f,id,may(4),'09:15','18:00');await present(f,id,{except:[may(4),may(5)]});
  const run=await processed(f),facts=await lines(id),net=(await slip(run,id)).netPay;
  expect(facts.map(line=>[line.item,line.amount])).toEqual([['ABSX','100.00'],['LATE','7.50']]);
  for(let time=0;time<2;time++)await again(f,run,[id]);
  expect(await lines(id)).toEqual(facts);expect((await slip(run,id)).netPay).toBe(net);
 },120_000);

 it('an item whose formula names a transaction HR entered uses the amount that transaction is paid with, at once',async()=>{
  const formula=(source:string,saved?:{id:string;revisionId:string})=>savePayFormula(f.ctx,{formulaId:'EXTRA_F',description:'Fictional extra '+source,method:'write',source,...(saved?{id:saved.id,expectedRevisionId:saved.revisionId}:{})});
  const first=await formula('Return {#Input} * 2'),extra=await deductionItem(f,{code:'EXTRA',rule:{kind:'formula_builder',formulaId:'EXTRA_F',dependencies:[]}});
  const minutes=await deductionItem(f,{code:'LATEX',source:'Return {#Input} * 0.5 + {#PayItem}("EXTRA")'}),ruleId=await withSetting('Fictional formula of HR',{minutes}),id=(await worker(f,{ruleId,name:'Fictional formula of HR'})).employmentId;
  await clocked(f,id,may(4),'09:15','18:00');const run=await openRun(f);
  await createIndividualTxnsBulk(f.ctx,{batchId:run,employmentIds:[id],rows:[{kind:'deduction',componentId:extra,txnDate:may(4),amount:0,quantity:10,unit:'units',calculationMethod:'formula'}]});
  // HR's 10 units cost 20.00 when they were entered and 30.00 when payroll is processed: 15 x 0.50 + 30.00.
  await formula('Return {#Input} * 3',first);await generatePayslips(f.ctx,{batchId:run});
  const facts=await lines(id),net=(await slip(run,id)).netPay;expect(facts.map(line=>[line.item,line.amount])).toEqual([['LATEX','37.50']]);
  for(let time=0;time<2;time++)await again(f,run,[id]);
  expect(await lines(id)).toEqual(facts);expect((await slip(run,id)).netPay).toBe(net);
 },120_000);

 it('two at the same time give one line',async()=>{
  const ids:string[]=[],ruleId=await withSetting('Fictional race',{minutes:late,absent:days});
  for(const name of ['one','two'])ids.push((await worker(f,{ruleId,name:'Fictional race '+name})).employmentId);
  for(const id of ids){await clocked(f,id,may(4),'09:15','18:00');await present(f,id,{except:[may(4),may(5)]});}
  // The same draft run twice: one of them processes it, the other finds it processed.
  const run=await openRun(f),first=await Promise.allSettled([generatePayslips(f.ctx,{batchId:run}),generatePayslips(f.ctx,{batchId:run})]);
  expect(first.map(result=>result.status).sort()).toEqual(['fulfilled','rejected']);
  const facts=await Promise.all(ids.map(id=>lines(id)));for(const own of facts)expect(own.map(line=>[line.kind,line.quantity])).toEqual([['absent','1.00'],['late_early','15.00']]);
  // Then the same employees again, three times at once, after a change.
  for(const id of ids)await owner.db.update(s.attendance).set({lateMinutes:16}).where(and(eq(s.attendance.employmentId,id),eq(s.attendance.attendanceDate,may(4))));
  const second=await Promise.allSettled([again(f,run,ids),again(f,run,[...ids].reverse()),again(f,run,ids)]);
  expect(second.filter(result=>result.status==='fulfilled').length).toBeGreaterThan(0);
  for(const id of ids)expect((await lines(id)).map(line=>[line.kind,line.quantity,line.amount])).toEqual([['absent','1.00','100.00'],['late_early','16.00','8.00']]);
 },180_000);

 it('the database itself refuses a second line of a month, and a second charge for a date',async()=>{
  const id=(await worker(f,{ruleId:await withSetting('Fictional keys',{minutes:late}),name:'Fictional keys'})).employmentId;await clocked(f,id,may(4),'09:15','18:00');await processed(f);
  const [line]=await owner.db.select().from(s.payrollIndividualTxn).where(eq(s.payrollIndividualTxn.employmentId,id)),[day]=await owner.db.select().from(s.payrollAttendanceDeductionDay).where(eq(s.payrollAttendanceDeductionDay.txnId,line.id));
  const code=async(work:Promise<unknown>)=>work.then(()=>null,(error:{cause?:{constraint_name?:string}})=>error.cause?.constraint_name??String(error));
  const {id:_line,...copy}=line,{id:_day,...date}=day;
  // The same date is the older key's (0432); a line whose last date moved is what the new key is for.
  expect(await code(owner.db.insert(s.payrollIndividualTxn).values({...copy,batchId:null}))).toBe('payroll_individual_txn_source_ref_uq');
  expect(await code(owner.db.insert(s.payrollIndividualTxn).values({...copy,batchId:null,txnDate:may(5)}))).toBe('payroll_individual_txn_attendance_line_uq');
  // A second line under another item is a line of its own, but it cannot charge the same date.
  const [second]=await owner.db.insert(s.payrollIndividualTxn).values({...copy,batchId:null,componentId:days}).returning({id:s.payrollIndividualTxn.id});
  expect(await code(owner.db.insert(s.payrollAttendanceDeductionDay).values({...date,txnId:second.id}))).toBe('payroll_attendance_deduction_day_once_uq');
 },120_000);

 it('a changed Pay Item replaces the line; the date moves with it',async()=>{
  const ruleId=await withSetting('Fictional new item',{minutes:late}),id=(await worker(f,{ruleId,name:'Fictional new item'})).employmentId;await clocked(f,id,may(4),'09:15','18:00');
  const run=await processed(f),other=await deductionItem(f,{code:'LATE2',source:'Return {#Input} * 2'});
  expect((await lines(id)).map(line=>line.item)).toEqual(['LATE']);
  await savedSetting(f,{ruleId,from:may(1),minutes:other});await again(f,run,[id]);
  expect(await lines(id)).toEqual([{kind:'late_early',item:'LATE2',quantity:'15.00',unit:'minutes',amount:'30.00',date:may(4),days:[[may(4),15]]}]);
  expect(storedComponentLines((await slip(run,id)).statutory).filter(line=>/^LATE/.test(line.code??'')).map(line=>[line.code,sen(String(line.amount))])).toEqual([['LATE2',3000]]);
 },120_000);

 it('a line goes when its minutes are gone, and when the setting is taken away; what HR entered stays',async()=>{
  const ruleId=await withSetting('Fictional gone',{minutes:late,absent:days}),id=(await worker(f,{ruleId,name:'Fictional gone'})).employmentId;await clocked(f,id,may(4),'09:15','18:00');await present(f,id,{except:[may(4),may(5)]});
  const run=await openRun(f);
  // HR's own line, on the same Pay Item, the same date and for the same reason.
  const manual=await createIndividualTxnsBulk(f.ctx,{batchId:run,employmentIds:[id],rows:[{kind:'deduction',componentId:late,txnDate:may(4),amount:0,quantity:10,unit:'minutes',calculationMethod:'formula'}]});
  const own=async()=>(await owner.db.select().from(s.payrollIndividualTxn).where(and(eq(s.payrollIndividualTxn.employmentId,id),sql`${s.payrollIndividualTxn.source} is distinct from 'attendance'`)));
  await generatePayslips(f.ctx,{batchId:run});const entered=await own();expect(entered.map(row=>[row.id,row.quantity,row.amount])).toEqual([[manual.ids[0],'10.00','5.00']]);
  expect((await lines(id)).map(line=>line.kind)).toEqual(['absent','late_early']);const net=sen((await slip(run,id)).netPay);
  await owner.db.update(s.attendance).set({lateMinutes:0}).where(and(eq(s.attendance.employmentId,id),eq(s.attendance.attendanceDate,may(4))));await again(f,run,[id]);
  expect((await lines(id)).map(line=>line.kind)).toEqual(['absent']);expect(sen((await slip(run,id)).netPay)-net).toBe(750);
  await savedSetting(f,{ruleId,from:may(1)});await again(f,run,[id]);
  expect(await lines(id)).toEqual([]);expect(sen((await slip(run,id)).netPay)-net).toBe(10_750);expect(await own()).toEqual(entered);
 },180_000);

 it('an old month uses the setting that was in force on each day, whatever was saved since',async()=>{
  const ruleId=await group(f,'Fictional changes'),second=await deductionItem(f,{code:'EARLY2',source:'Return {#Input} * 1'}),id=(await worker(f,{ruleId,name:'Fictional changes'})).employmentId;
  await savedSetting(f,{ruleId,from:may(1),minutes:late,method:'late_in'});await savedSetting(f,{ruleId,from:may(18),minutes:second,method:'early_out'});
  await clocked(f,id,may(4),'09:15','17:40');await clocked(f,id,may(19),'09:15','17:40');
  const run=await processed(f),facts=await lines(id),net=(await slip(run,id)).netPay;
  expect(facts.map(line=>[line.item,line.quantity,line.amount,line.days])).toEqual([['EARLY2','20.00','20.00',[[may(19),20]]],['LATE','15.00','7.50',[[may(4),15]]]]);
  // Switched off, and on again with another item, in June. May is as it was.
  await savedSetting(f,{ruleId,from:'2026-06-01'});await savedSetting(f,{ruleId,from:'2026-06-10',minutes:second});await again(f,run,[id]);
  expect(await lines(id)).toEqual(facts);expect((await slip(run,id)).netPay).toBe(net);
 },180_000);

 it('closed payroll never changes, whatever is saved or corrected after it',async()=>{
  const ruleId=await withSetting('Fictional closed',{minutes:late}),id=(await worker(f,{ruleId,name:'Fictional closed'})).employmentId;await clocked(f,id,may(4),'09:15','18:00');
  const run=await processed(f);await closeBatch(f.ctx,{batchId:run});const facts=await lines(id),paid=await slip(run,id);
  await savedSetting(f,{ruleId,from:may(1),minutes:late,absent:days});await owner.db.update(s.attendance).set({lateMinutes:90}).where(eq(s.attendance.employmentId,id));
  await expect(again(f,run,[id])).rejects.toThrow();await expect(generatePayslips(f.ctx,{batchId:run})).rejects.toThrow();
  expect(await lines(id)).toEqual(facts);expect(await slip(run,id)).toEqual(paid);
 },120_000);
});

describe('9f9e4adb · where nothing could reach a payslip',()=>{
 it('no line is written while one-off transactions are record only, or Attendance is off',async()=>{
  const id=(await worker(f,{ruleId:await withSetting('Fictional record only',{minutes:late}),name:'Fictional record only'})).employmentId;await clocked(f,id,may(4),'09:15','18:00');
  await setSetting(f.b.tenantId,'payroll.individual_txn_pay_enabled',false);f.ctx=await entitledCtx(f.b);
  const run=await processed(f);expect(await lines(id)).toEqual([]);
  await setSetting(f.b.tenantId,'payroll.individual_txn_pay_enabled',true);f.ctx=await entitledCtx(f.b);await again(f,run,[id]);expect((await lines(id)).map(line=>line.quantity)).toEqual(['15.00']);
  // With the Attendance module off nothing is counted, and what was written before goes.
  await setModule(f.b.tenantId,'attendance',null);f.ctx=await entitledCtx(f.b);await again(f,run,[id]);expect(await lines(id)).toEqual([]);
 },180_000);
});
