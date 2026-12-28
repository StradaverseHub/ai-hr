/**
 * Board 8753bcbc — the "Historical records only" choice of the Movement import, on a real database with row security.
 * Each row stands alone and needs only Employee ID, Effective Date and Movement Type; every other table of the database
 * is identical afterwards; pay figures are only in the protected pay store; a normal import of the same file still
 * gives today's errors. Fictional tenant, companies and people.
 */
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {eq,sql} from 'drizzle-orm';
import * as s from '../db/schema';
import type {SessionContext} from '../db/client';
import {createCompany,createDepartment} from '../core/admin';
import {dispatchNotifications} from '../core/notifications';
import {hireEmployee} from '../core/org';
import {createMovementEvent,movementDetail,movementHistory,reverseMovementEvent} from '../core/movement';
import {getImportAttempt,listImportHistory} from '../core/import-history';
import {previewMovementUpload} from '../core/movement-import-history';
import {movementErrorLogFor} from '../core/movement-error-log';
import {rehireEmployment} from '../core/rehire';
import {verifyTenantChain} from '../core/audit-chain';
import {partitionMovementRows} from '../lib/movement-visibility';
import {movementImportIssueText} from '../lib/movement-import-issues';
import {toCsv} from '../lib/csv';
import en from '../messages/en.json';
import {expectNoLeakedValue} from './helpers/leaf-values';
import {adminCtx,closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {checkHistorical,checkOrdinary,closedPayrollFor,day,dmy,EARLIER_HEADER,eventsOf,everythingElse,HEADER,hire,historyOf,keysOf,line,outcome,rawCsv,recorded,resolve,rowsOf,save} from './helpers/movement-historical-fixture';

vi.hoisted(()=>{process.env.AUDIT_HASH_CHAIN_ENABLED='true';});
let b:Base,a:SessionContext;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{
 await resetDb();b=await seedBase();a=adminCtx(b);
 await owner.db.update(s.company).set({companyLabel:'ACME',country:'MY'}).where(eq(s.company.id,b.companyId));
});
const english=(key:string,fallback:string)=>{const value=key.split('.').reduce<unknown>((node,part)=>(node as Record<string,unknown>|undefined)?.[part],en);return typeof value==='string'?value:fallback;};
/** A second fictional company with a department of its own. */
async function beta(){const {id}=await createCompany(a,{legalName:'Fictional Beta Sdn Bhd',country:'MY'});return{id:id as string,departmentId:(await createDepartment(a,{companyId:id as string,name:'Fictional Beta department'})).id as string};}
/** Nine closed payroll months behind today. */
const months=()=>[...new Set(Array.from({length:9},(_,i)=>day(-30*(i+1)).slice(0,7)))];
const sheet=(code:string)=>[
 line(code,dmy(day(-900)),'First Hired',{'Department':'Old Hiring Department'}),
 line(code,dmy(day(-810)),'Probation Extension',{'Basic salary':'2500'}),
 line(code,dmy(day(-700)),'Confirmation'),
 line(code,dmy(day(-200)),'Increment'),
 line(code,dmy(day(-150)),'Transfer',{'Department':'Logistics - North','Position':'Senior Clerk','Join Date':dmy(day(-880))}),
 line(code,'31-Feb-2026','Promotion'),
];

describe('the check and the save',()=>{
 it('records every valid row of a file a normal import refuses, with nine closed payroll months, and changes nothing else',async()=>{
  const one=await hire(a,b,'HR001'),two=await hire(a,b,'HR002');
  for(const period of months())for(const id of [one,two])await closedPayrollFor(b,id,period);
  const file=[...sheet('HR001'),line('HR002',dmy(day(-600)),'Promotion',{'Basic salary':'3,200.00','Remarks':'Fictional old promotion'}),line('HR002',dmy(day(-100)),'Termination',{'Last Working Date':dmy(day(-95))})];

  // A normal import of the same file still gives today's errors: nobody can be saved.
  const ordinary=await checkOrdinary(a,file);
  expect(ordinary.preview.historicalRecords).toBeUndefined();
  expect(keysOf(ordinary.preview)).toEqual([]);
  expect(rowsOf(ordinary.preview).every(row=>row.status!=='valid'&&!row.historical)).toBe(true);
  expect(rowsOf(ordinary.preview).filter(row=>row.employeeCode==='HR001').every(row=>row.errors.length>0)).toBe(true);

  const before=await everythingElse(),eventsBefore=(await eventsOf(one)).length;
  const checked=await checkHistorical(a,file);
  expect(checked.preview).toMatchObject({historicalRecords:true,fileErrors:[]});
  expect(outcome(checked.preview)).toEqual([
   ['hired','excluded','hired',[]],
   ['probationExtension','valid',null,[]],
   ['confirmation','valid',null,[]],
   ['increment','valid',null,[]],
   ['transfer','valid',null,[]],
   ['promotion','invalid',null,['historical_date_invalid']],
   ['promotion','valid',null,[]],
   ['termination','valid',null,[]],
  ]);
  const said=rowsOf(checked.preview).map(row=>row.historical);
  expect(said[1]).toEqual({ignored:['basicSalary'],blank:['lastWorkingDate'],behaviour:'probationExtension'});
  expect(said[3]).toEqual({blank:['basicSalary'],behaviour:'increment'});
  expect(said[4]).toEqual({given:[{column:'departmentId',value:'Logistics - North'},{column:'positionId',value:'Senior Clerk'}],ignored:['joinDate'],behaviour:'transfer'});
  // Pay is named, never shown.
  expect(said[6]).toMatchObject({payKept:['basicSalary'],given:[{column:'remarks',value:'Fictional old promotion'}]});
  expect(JSON.stringify(checked.preview)).not.toMatch(/3,?200/);
  // Nothing is written by the check.
  expect(await everythingElse()).toEqual(before);
  expect((await eventsOf(one)).length).toBe(eventsBefore);

  // The row that cannot be recorded must be acknowledged.
  await expect(save(a,checked,{acknowledgeExcluded:false})).rejects.toThrow(/Tick the box to confirm the rows that will be left out/);
  const result=await save(a,await checkHistorical(a,file));
  expect(result).toMatchObject({imported:6,failed:0,historicalRecords:true});
  expect(outcome(result).map(([kind,status])=>[kind,status])).toEqual([['hired','excluded'],['probationExtension','imported'],['confirmation','imported'],['increment','imported'],['transfer','imported'],['promotion','excluded'],['promotion','imported'],['termination','imported']]);
  // Every other table of the database is as it was: no employment, pay, line, leave, payroll, letter or notification.
  expect(await everythingElse()).toEqual(before);
  // The dispatcher reads every ledger event and makes no notification of these.
  await setModule(b.tenantId,'notifications','active');
  const all=await entitledCtx(b),dispatched=await dispatchNotifications(all,{limit:5000});
  expect(dispatched.processed).toBeGreaterThan(6);
  expect(await owner.client`select 1 from notification n join domain_event e on e.id=n.source_event_id where e.payload->'historicalImport' is not null or e.event_type like 'movement-import.%' or e.aggregate_type='import-history'`).toHaveLength(0);

  const rows=await recorded(a,one);
  expect(rows.map(row=>[row.kind,row.effectiveDate,row.recordOnly,row.canEdit,row.canReverse,row.company,row.department,row.basic,row.payrollLocked])).toEqual([
   ['probationExtension',day(-810),true,false,true,null,null,null,false],
   ['confirmation',day(-700),true,false,true,null,null,null,false],
   ['increment',day(-200),true,false,true,null,null,null,false],
   ['transfer',day(-150),true,false,true,null,null,null,false],
  ]);
  expect((await recorded(a,two)).map(row=>[row.kind,row.endDate,row.remarks])).toEqual([['promotion',null,'Fictional old promotion'],['termination',day(-95),null]]);
  const [employment]=await owner.db.select({terminatedOn:s.employment.terminatedOn}).from(s.employment).where(eq(s.employment.id,two));
  expect(employment.terminatedOn).toBeNull();
  // The ledger holds one event per record and one receipt per employee, and its hash chain is intact.
  expect((await eventsOf(one)).slice(eventsBefore).map(event=>event.eventType)).toEqual([...Array(4).fill('employment.movement.recorded'),'movement-import.employee.applied']);
  expect(await verifyTenantChain(a)).toMatchObject({valid:true,issues:[]});
 },240_000);

 it('saves nothing twice: the same file again, and the same type and date twice in one file',async()=>{
  const id=await hire(a,b,'HR001');
  const rows=[line('HR001',dmy(day(-500)),'Transfer',{'Department':'First'}),line('HR001',dmy(day(-500)),'Transfer',{'Department':'Second'}),line('HR001',day(-500),'Promotion')];
  const first=await checkHistorical(a,rows);
  expect(outcome(first.preview).map(([,status,skipped])=>[status,skipped])).toEqual([['valid',null],['excluded','repeated'],['valid',null]]);
  // A skipped row needs no confirmation box.
  expect(await save(a,first,{acknowledgeExcluded:false})).toMatchObject({imported:2,failed:0});
  expect((await recorded(a,id)).map(row=>row.kind)).toEqual(['promotion','transfer']);
  const events=(await eventsOf(id)).length;
  const again=await checkHistorical(a,rows);
  expect(outcome(again.preview).map(([,status,skipped])=>[status,skipped])).toEqual(Array(3).fill(['excluded','recorded']));
  expect(keysOf(again.preview)).toEqual([]);
  await expect(save(a,again)).rejects.toThrow();
  expect((await eventsOf(id)).length).toBe(events);
  // An ordinary movement of the same type and date is on record too.
  await createMovementEvent(a,{employmentId:id,kind:'transfer',effectiveDate:day(-20),departmentId:b.deptB});
  expect(outcome((await checkHistorical(a,[line('HR001',day(-20),'Transfer')])).preview)).toEqual([['transfer','excluded','recorded',[]]]);
  // Confirming the same check a second time returns the first result and adds nothing.
  expect(await save(a,first)).toMatchObject({alreadyCommitted:true});
  expect((await recorded(a,id))).toHaveLength(2);
 },180_000);

 it('leaves out exactly the rows of D2 and D8, says why, and keeps the others of the same employee',async()=>{
  const id=await hire(a,b,'HR001');
  await owner.db.insert(s.movementEventType).values({tenantId:b.tenantId,code:'demotion',behaviourKind:'demotion',label:null,isActive:false}).onConflictDoNothing();
  const checked=await previewMovementUpload(a,{name:'old-system-movements.csv',resolve,historicalRecords:true,content:rawCsv([
   line('HR001',day(-100),'Transfer'),
   line('HR001','','Transfer'),
   line('HR001',day(1),'Transfer'),
   line('HR001',day(-901),'Transfer'),
   line('HR001',day(-1500),'Historical Hire'),
   line('HR001',day(-90),''),
   line('HR001',day(-90),'Fictional Unknown Type'),
   line('HR001',day(-90),'Demotion'),
   line('HR001',day(-90),'Rehired'),
   line('HR001',day(-90),'Contract Renewal'),
   line('HR001',day(-80),'Transfer',{'Remarks':'=1+1'}),
   line('HR001',day(-70),'Transfer',{'Department':'x'.repeat(201)}),
   line('NOBODY-1',day(-60),'Transfer'),
  ])});
  expect(outcome(checked.preview).map(([,status,,errors])=>[status,errors])).toEqual([
   ['valid',[]],
   ['invalid',['historical_date_invalid']],
   ['invalid',['historical_date_future']],
   ['invalid',['historical_before_join_date:'+day(-900)]],
   ['valid',[]],
   ['invalid',['historical_type_unknown']],
   ['invalid',['historical_type_unknown']],
   ['invalid',['historical_type_unknown']],
   ['invalid',['historical_type_not_supported']],
   ['invalid',['historical_type_not_supported']],
   ['invalid',['historical_formula']],
   ['invalid',['historical_text_too_long:departmentId']],
   ['invalid',['historical_employee_unknown']],
  ]);
  // Every reason has its own sentence, naming the date where there is one.
  const texts=rowsOf(checked.preview).flatMap(row=>row.errors).map(error=>movementImportIssueText(error,english));
  expect(texts).toContain(`The Group Join Date is ${dmy(day(-900))}. Check the date.`);
  expect(texts.every(text=>!text.includes('could not be applied')&&!text.includes('historical_'))).toBe(true);
  const saved=await save(a,checked);
  expect(saved).toMatchObject({imported:2,failed:0});
  expect((await recorded(a,id)).map(row=>[row.kind,row.effectiveDate])).toEqual([['historicalHire',day(-1500)],['transfer',day(-100)]]);
  // Import History counts rows, and its Error Log lists each row that was left out with what to do next.
  const [entry]=(await listImportHistory(a,{})).items;
  expect(entry).toMatchObject({kind:'movement',historical:{skipped:0},total:13,successful:2,failed:11,status:'partial'});
  const log=(await movementErrorLogFor(a,checked.attemptId,{problems:(key)=>english(key,key),shared:key=>english('importProblems.'+key,key)}))!;
  expect(log.lines.filter(entry=>entry.stage==='check').map(entry=>entry.row)).toEqual([3,4,5,7,8,9,10,11,12,13,14]);
  expect(log.lines.every(entry=>!!entry.problem&&!entry.problem.includes('historical_'))).toBe(true);
 },180_000);

 it('reads a file made with the earlier headings exactly as one made with the headings of today',async()=>{
  const id=await hire(a,b,'HR001');
  const rows=[line('HR001',day(-500),'Transfer',{'Department':'Old name'}),line('HR001',day(-400),'Promotion',{'Basic salary':'3200'}),line('HR001',day(-900),'First Hired')];
  const today=await checkHistorical(a,rows),earlier=await checkHistorical(a,rows,'earlier.csv',EARLIER_HEADER);
  expect(EARLIER_HEADER.filter((caption,i)=>caption!==HEADER[i])).toEqual(['Event Type']);
  for(const checked of [today,earlier]){
   expect(checked.preview.fileErrors).toEqual([]);
   expect(outcome(checked.preview)).toEqual([['transfer','valid',null,[]],['promotion','valid',null,[]],['hired','excluded','hired',[]]]);
  }
  expect(rowsOf(earlier.preview)).toEqual(rowsOf(today.preview));
  expect(await save(a,earlier)).toMatchObject({imported:2,failed:0,historicalRecords:true});
  expect((await recorded(a,id)).map(row=>row.kind)).toEqual(['transfer','promotion']);
  // The file with the headings of today names the same movements: they are on record now.
  expect(outcome((await checkHistorical(a,rows)).preview).map(([,status,skipped])=>[status,skipped])).toEqual([['excluded','recorded'],['excluded','recorded'],['excluded','hired']]);
 },180_000);

 it('refuses a file of another layout, and the option together with the removal of existing movements',async()=>{
  await hire(a,b,'HR001');
  const v4=Buffer.from(toCsv([['Company ID','Employee ID','Employee Name','Effective Date','Event Type','System Fields','Before','After','Action','Movement Event ID','Reason'],['ACME','HR001','',day(-30),'Transfer','departmentId','','Finance','','','']]));
  const checked=await previewMovementUpload(a,{name:'changes.csv',content:v4,resolve,historicalRecords:true});
  expect(checked.preview).toMatchObject({historicalRecords:true,fileErrors:['historical_template_required'],employees:[]});
  const content=v4;
  await expect(previewMovementUpload(a,{name:'x.csv',content,resolve,historicalRecords:true,replaceHistory:true})).rejects.toThrow('invalid_selection');
  await expect(previewMovementUpload(a,{name:'x.csv',content,resolve,historicalRecords:'true' as never})).rejects.toThrow('invalid_selection');
 },120_000);

 it('places each row of a returning person in the period its date falls in, and accepts a date after the exit with a warning',async()=>{
  const old=await hire(a,b,'KEEP-01',day(-900));
  await createMovementEvent(a,{employmentId:old,kind:'termination',effectiveDate:day(-300),endDate:day(-300),terminationReasonCode:'resignation',resignationDate:day(-300)});
  const back=await rehireEmployment(a,{fromEmploymentId:old,effectiveDate:day(-100),employeeIdMode:'keep',companyId:b.companyId,departmentId:b.deptA,positionId:b.positionId,employmentType:'full_time',basicSalary:3200,currency:'MYR',remarks:'Fictional return'} as Parameters<typeof rehireEmployment>[1]);
  const gone=await hire(a,b,'LEFT-01',day(-900));
  await createMovementEvent(a,{employmentId:gone,kind:'termination',effectiveDate:day(-300),endDate:day(-300),terminationReasonCode:'resignation',resignationDate:day(-300)});
  const before=await everythingElse();
  const checked=await checkHistorical(a,[line('KEEP-01',day(-600),'Transfer'),line('KEEP-01',day(-50),'Promotion'),line('LEFT-01',day(-200),'Transfer')]);
  expect(checked.preview.employees.map(e=>[e.employeeCode,e.employmentId,e.rows.length])).toEqual([['KEEP-01',old,1],['KEEP-01',back.employmentId,1],['LEFT-01',gone,1]]);
  expect(rowsOf(checked.preview)[2].historical?.afterExit).toBe(day(-300));
  expect(rowsOf(checked.preview)[0].historical?.afterExit).toBeUndefined();
  expect(await save(a,checked)).toMatchObject({imported:3,failed:0});
  expect((await recorded(a,old)).map(row=>row.effectiveDate)).toEqual([day(-600)]);
  expect((await recorded(a,back.employmentId)).map(row=>row.effectiveDate)).toEqual([day(-50)]);
  expect((await recorded(a,gone)).map(row=>row.effectiveDate)).toEqual([day(-200)]);
  expect(await everythingElse()).toEqual(before);
 },240_000);

 it('records on the user’s own employment as a normal import does',async()=>{
  const id=await hire(a,b,'SELF-01');
  const [row]=await owner.db.select({personId:s.employment.personId}).from(s.employment).where(eq(s.employment.id,id));
  await owner.db.update(s.appUser).set({personId:row.personId}).where(eq(s.appUser.id,b.adminUserId));
  const self={...a,personId:row.personId} as SessionContext;
  const checked=await checkHistorical(self,[line('SELF-01',day(-300),'Promotion',{'Basic salary':'4000'})]);
  expect(await save(self,checked)).toMatchObject({imported:1,failed:0});
  expect((await recorded(self,id)).map(row=>row.kind)).toEqual(['promotion']);
 },120_000);
});

describe('between the check and the save',()=>{
 it('decides every row again: a closed month does not matter, an event added since is skipped, and a changed company stops the employee',async()=>{
  const one=await hire(a,b,'HR001'),two=await hire(a,b,'HR002');
  const checked=await checkHistorical(a,[line('HR001',day(-120),'Transfer'),line('HR001',day(-110),'Promotion'),line('HR002',day(-120),'Transfer')]);
  await closedPayrollFor(b,one,day(-120).slice(0,7));
  await createMovementEvent(a,{employmentId:one,kind:'transfer',effectiveDate:day(-120),departmentId:b.deptB});
  const {id:other}=await beta();
  await owner.db.update(s.employment).set({companyId:other}).where(eq(s.employment.id,two));
  const result=await save(a,checked);
  expect(result).toMatchObject({imported:1});
  expect(outcome(result).slice(0,2)).toEqual([['transfer','excluded','recorded',[]],['promotion','imported',null,[]]]);
  expect(rowsOf(result)[2]).toMatchObject({status:'failed'});
  expect((await recorded(a,one)).map(row=>row.kind)).toEqual(['promotion']);
  expect(await recorded(a,two)).toEqual([]);
  expect((await getImportAttempt(a,checked.attemptId))!.events.find(event=>event.kind==='confirmed')!.detail).toMatchObject({succeeded:1,failed:1,skipped:1,historicalRecords:true});
  // The one who moved is on the attempt under the company of the check, and in its Error Log by row and reason.
  expect((await getImportAttempt(a,checked.attemptId))!.items.filter(item=>item.status==='failed').map(item=>[item.companyId,item.employmentId,item.ordinal])).toEqual([[b.companyId,two,4]]);
  const log=(await movementErrorLogFor(a,checked.attemptId,{problems:key=>english(key,key),shared:key=>english('importProblems.'+key,key)}))!;
  expect(log.lines).toHaveLength(1);expect(JSON.stringify(log.lines)).toContain('HR002');
 },180_000);

 it('saves the ready rows of the chosen employees only, and asks before leaving the others out',async()=>{
  await hire(a,b,'HR001');const two=await hire(a,b,'HR002');
  const checked=await checkHistorical(a,[line('HR001',day(-120),'Transfer'),line('HR002',day(-120),'Transfer')]);
  const only=[checked.preview.employees[0].key!];
  await expect(save(a,checked,{employees:only,acknowledgeExcluded:false})).rejects.toThrow(/Tick the box/);
  const next=await checkHistorical(a,[line('HR001',day(-120),'Transfer'),line('HR002',day(-120),'Transfer')]);
  expect(await save(a,next,{employees:[next.preview.employees[0].key!]})).toMatchObject({imported:1,failed:0,excluded:1});
  expect(await recorded(a,two)).toEqual([]);
 },120_000);
});

describe('pay figures',()=>{
 it('are only in the protected pay store: not in an event, an attempt, an item, a label or the Error Log',async()=>{
  const id=await hire(a,b,'PAY-01');
  const secret={'Basic salary':'48,765.43','Pay Mode':'Zmonthlyword','Payment Method':'Zbankword','Currency':'ZCU','Payment Term':'Ztermword','Rate (per day) / (per hours)':'76543.21'};
  const checked=await checkHistorical(a,[line('PAY-01',day(-300),'Salary Adjustment',secret),line('PAY-01',day(-290),'Salary Adjustment',{'Basic salary':'about 48765'})]);
  const [first,second]=rowsOf(checked.preview);
  expect(first.historical).toMatchObject({payKept:['basicSalary','payMode','paymentMethod','currency','paymentTerm','rateAmount']});
  expect(second).toMatchObject({status:'valid',historical:{payNotUsable:['basicSalary']}});
  expect(await save(a,checked)).toMatchObject({imported:2,failed:0});
  const attempt=(await getImportAttempt(a,checked.attemptId))!;
  // The uploaded file itself is kept as every import's is; everything derived from it carries no pay value.
  const derived=await owner.client<{text:string}[]>`
   select e.payload::text as text from domain_event e where e.subject_employment_id=${id}::uuid
   union all select e.payload::text from domain_event e where e.aggregate_type='import-history'
   union all select concat_ws(' ',i.label,i.item_key,i.before::text,i.after::text,i.errors::text) from import_attempt_item i
   union all select a.plan::text from import_attempt a union all select v.detail::text from import_attempt_event v`;
  expect(derived.length).toBeGreaterThan(4);
  expect(attempt.items).toHaveLength(2);
  const log=await movementErrorLogFor(a,checked.attemptId,{problems:key=>english(key,key),shared:key=>key});
  // Whole figures: the same digits can stand inside a random id.
  for(const value of [/\b48,?765\b/,/Zmonthlyword/,/Zbankword/,/ZCU/,/Ztermword/,/\b76,?543\b/]){
   for(const row of derived)expect(row.text).not.toMatch(value);
   expect(JSON.stringify([checked.preview,attempt.items,attempt.plan,log])).not.toMatch(value);
  }
  const stored=await owner.client<{facts:unknown;companies:string[]}[]>`select facts,company_ids::text[] as companies from app.movement_history_pay_evidence`;
  expect(stored).toHaveLength(1);
  expect(stored[0].companies).toEqual([b.companyId]);
  expect(stored[0].facts).toMatchObject({basicSalary:{given:'48765.43'},rateAmount:{given:'76543.21'}});

  // The View page: with payroll access the figures, without it only that there are some.
  const [row]=await recorded(a,id);
  const detail=(await movementDetail(a,id,row.id))!;
  expect(detail.historicalRecord).toMatchObject({row:2,fileName:'old-system-movements.csv',payHidden:false,pay:expect.arrayContaining([{column:'basicSalary',value:'48765.43'}])});
  expect(detail.before).toBeNull();
  // The employee moves to another company; its HR may see the employee, and not the first company's payroll.
  const {id:other,departmentId}=await beta();
  await createMovementEvent(a,{employmentId:id,kind:'entityTransfer',effectiveDate:day(-10),companyId:other,departmentId,positionId:null,remarks:'Fictional move'});
  const reader={...a,grants:[{role:'hr_admin',companyId:other}]} as SessionContext;
  const seen=(await movementDetail(reader,id,row.id))!;
  expect(seen.historicalRecord).toMatchObject({pay:null,payHidden:true});
  expectNoLeakedValue(seen,'48765.43');
 },180_000);
});

describe('access',()=>{
 it('answers an Employee ID of another company exactly like an unknown one, and refuses a user who is not an HR admin',async()=>{
  await hire(a,b,'HR001');
  const {id:other,departmentId}=await beta();
  const elsewhere=(await hireEmployee(a,{person:{fullName:'Fictional Hidden Person',primaryEmail:'hidden@example.test'},companyId:other,departmentId,employmentType:'full_time',hiredOn:day(-900),employeeCode:'OTHER-1'})).employmentId as string;
  const scoped={...a,grants:[{role:'hr_admin',companyId:b.companyId}]} as SessionContext;
  const checked=await checkHistorical(scoped,[line('OTHER-1',day(-100),'Transfer'),line('NOBODY-1',day(-100),'Transfer'),line('HR001',day(-100),'Transfer')]);
  const [outside,unknown,own]=rowsOf(checked.preview);
  expect([outside.status,outside.errors]).toEqual(['invalid',['historical_employee_unknown']]);
  expect([unknown.status,unknown.errors]).toEqual([outside.status,outside.errors]);
  const [e1,e2]=checked.preview.employees;
  expect({...e1,employeeCode:'',key:'',rows:[]}).toEqual({...e2,employeeCode:'',key:'',rows:[]});
  expect(own.status).toBe('valid');
  expect(JSON.stringify(checked.preview)).not.toContain('Hidden Person');
  // A forged employee key of the save names nobody in the reviewed plan.
  await expect(save(scoped,checked,{employees:[`${other}|OTHER-1|${elsewhere}`]})).rejects.toThrow();
  expect(await recorded(a,elsewhere)).toEqual([]);
  const plain={...a,roles:['employee'],grants:[{role:'employee',companyId:b.companyId}]} as SessionContext;
  await expect(checkHistorical(plain,[line('HR001',day(-100),'Transfer')])).rejects.toThrow();
  // Access to the company lost after the check: nothing is saved.
  const lost={...a,grants:[{role:'hr_admin',companyId:other}]} as SessionContext;
  await expect(save(lost,checked)).rejects.toThrow();
  const [{count}]=await owner.client<{count:number}[]>`select count(*)::int as count from domain_event where payload->'historicalImport' is not null`;
  expect(count).toBe(0);
 },180_000);
});

describe('a normal import and the tab',()=>{
 it('counts and removes historical records with "Overwrite All Existing Movement Records", shows them folded, and never edits one',async()=>{
  const id=await hire(a,b,'HR001');
  await save(a,await checkHistorical(a,[line('HR001',day(-500),'Termination'),line('HR001',day(-450),'Blacklist'),line('HR001',day(-400),'Entity Transfer',{'Company':'Some Old Company'})]));
  expect(await recorded(a,id)).toHaveLength(3);
  // Board af21d85f — the file holds the complete history, First Hired included.
  const checked=await checkOrdinary(a,[line('HR001',day(-900),'First Hired'),line('HR001',day(-30),'Transfer',{'Department':'Operations'})],true);
  expect(checked.preview.employees[0].replace).toMatchObject({removed:3,withdrawn:0});
  expect(await save(a,checked,{confirmReplace:'REPLACE'})).toMatchObject({failed:0});
  expect(await recorded(a,id)).toEqual([]);
  expect((await historyOf(a,id)).map(row=>row.kind)).toEqual(['transfer']);
  const history=await movementHistory(a,id);
  expect(partitionMovementRows(history,false).replaced).toEqual([{attemptId:checked.attemptId,at:expect.any(String),count:3}]);
 },180_000);

 it('a normal import without that option leaves them, and ignores them in every rule',async()=>{
  const id=await hire(a,b,'HR001');
  await save(a,await checkHistorical(a,[line('HR001',day(-20),'Termination'),line('HR001',day(-10),'Transfer',{'Department':'Old name'})]));
  // Dated before both records: an ordinary movement is neither late, nor after an exit, nor a duplicate.
  const checked=await checkOrdinary(a,[line('HR001',day(-30),'Transfer',{'Department':'Operations'})]);
  expect(rowsOf(checked.preview).map(row=>[row.status,row.errors])).toEqual([['valid',[]]]);
  expect(await save(a,checked)).toMatchObject({failed:0});
  expect((await historyOf(a,id)).map(row=>[row.kind,!!row.historicalImport])).toEqual([['transfer',false],['termination',true],['transfer',true]]);
  const [assignment]=await owner.db.select({departmentId:s.assignment.departmentId}).from(s.assignment).where(sql`${s.assignment.employmentId}=${id}::uuid and ${s.assignment.validTo} is null and ${s.assignment.supersededAt} is null`);
  expect(assignment.departmentId).toBe(b.deptB);
  const [record]=await recorded(a,id);
  expect(await reverseMovementEvent(a,{employmentId:id,movementId:record.id,reason:'Fictional delete'})).toEqual({employmentId:id,historicalRecord:true});
 },180_000);
});
