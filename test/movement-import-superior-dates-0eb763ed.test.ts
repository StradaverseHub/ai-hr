/**
 * Board 0eb763ed — Direct Superior effective dates on Movement import. The Direct Superior is its own dated record:
 *  - an earlier-dated Direct Superior change entered after a later movement (the Employment tab writes it bounded by
 *    the next line and never re-applies the movements after it) no longer blocks rolling that movement back, by
 *    "Overwrite All Existing Movement Records" or by a manual Roll Back, and is kept with its own date;
 *  - a rolled-back movement that changed the Direct Superior restores the superior in force before it by date;
 *  - a blank Direct Superior cell, or one repeating the superior in force, is no change and writes no Direct Superior
 *    event; a value replaces the superior from the row's date;
 *  - an imported superior is judged on the row's Effective Date (employed, same company, no reporting loop), so a
 *    historical row may name a superior who has since left; out-of-access superiors are refused as unknown;
 *  - the check shows, and Employment History shows, the superior in force on each event's date.
 * Real database and RLS, fictional fixtures only.
 */
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {and,asc,eq,isNull} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {hireEmployee,setReportingLine,writeDirectSuperiorTx} from '../core/org';
import {setCompensation} from '../core/comp';
import {createMovementEvent,movementHistory,reverseMovementEvent} from '../core/movement';
import {previewMovementUpload,confirmMovementUpload} from '../core/movement-import-history';
import type {MovementImportPreview} from '../lib/movement-import-contract';
import {toCsv} from '../lib/csv';
import {todayInKualaLumpur} from '../lib/hr-date';
import {personnelImportLabelResolvers} from '../lib/personnel-import-labels.server';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

const day=(offset:number)=>new Date(Date.parse(todayInKualaLumpur()+'T00:00:00Z')+offset*86400000).toISOString().slice(0,10);
const HEADER=['Company ID','Employee ID','Employee Name','Effective Date','Event Type','System Fields','Before','After','Action','Movement Event ID','Reason'];
const resolve=personnelImportLabelResolvers[0];
const file=(rows:string[][])=>Buffer.from(toCsv([HEADER,...rows]));
const create=(code:string,date:string,type:string,field:string,after:string)=>['ACME',code,'',date,type,field,'',after,'','',''];
const keysOf=(preview:MovementImportPreview)=>preview.employees.filter(e=>e.fingerprint).map(e=>e.key!);
const employeeOf=(preview:MovementImportPreview,code:string)=>preview.employees.find(e=>e.employeeCode===code)!;
const rowErrors=(preview:MovementImportPreview,code:string)=>employeeOf(preview,code).rows.flatMap(row=>row.errors);

beforeAll(migrateTestDb);afterAll(closeAll);

describe('Movement import: Direct Superior effective dates (0eb763ed)',()=>{
 let b:Base,a:SessionContext,emp:string,m1:string,m2:string,m3:string;
 const hire=async(code:string,hiredOn=day(-400),companyId?:string,departmentId?:string)=>{
  const id=(await hireEmployee(a,{person:{fullName:'Fictional '+code,primaryEmail:`${code.toLowerCase()}-${randomUUID().slice(0,6)}@example.test`},companyId:companyId??b.companyId,departmentId:departmentId??b.deptA,positionId:companyId?undefined:b.positionId,employmentType:'full_time',hiredOn,employeeCode:code})).employmentId as string;
  await setCompensation(a,{employmentId:id,basicSalary:3000,effectiveFrom:hiredOn});return id;
 };
 const upload=(rows:string[][],replaceHistory=false)=>previewMovementUpload(a,{name:'superior.csv',content:file(rows),resolve,...(replaceHistory?{replaceHistory:true}:{})});
 const confirm=(checked:{attemptId:string;previewHash:string;preview:MovementImportPreview},replace=false)=>
  confirmMovementUpload(a,{attemptId:checked.attemptId,previewHash:checked.previewHash,employees:keysOf(checked.preview),acknowledgeExcluded:true,resolve,...(replace?{confirmReplace:'REPLACE'}:{})});
 /** The live administrative lines, oldest first, as [manager, from, to]. */
 const lines=async(id:string)=>(await owner.db.select({manager:s.reportingLine.managerEmploymentId,from:s.reportingLine.validFrom,to:s.reportingLine.validTo}).from(s.reportingLine)
  .where(and(eq(s.reportingLine.subordinateEmploymentId,id),eq(s.reportingLine.lineType,'administrative'),isNull(s.reportingLine.supersededAt))).orderBy(asc(s.reportingLine.validFrom)))
  .filter(line=>!line.to||line.to>line.from).map(line=>[line.manager,line.from,line.to]);
 const superiorSets=async(id:string)=>(await owner.db.select({sequence:s.domainEvent.sequence}).from(s.domainEvent).where(and(eq(s.domainEvent.subjectEmploymentId,id),eq(s.domainEvent.eventType,'reporting-line.set')))).length;
 /** The Employment tab's dated Direct Superior write, exactly as its movement leg records it: bounded by the next line,
  * no later movement re-applied. Entered after the later movement, dated before it (the reported ledger shape). */
 const employmentTabSuperior=(id:string,managerEmploymentId:string,effectiveDate:string)=>withTenant(a,tx=>writeDirectSuperiorTx(tx,a,{employmentId:id,managerEmploymentId,effectiveDate,
  movement:{type:'reportingLineChange',groupId:randomUUID(),effectiveDate,remarks:'Fictional Employment-tab change'}}));
 const live=async(id:string)=>(await movementHistory(a,id)).filter(row=>!row.reversed&&row.kind!=='hired');

 beforeEach(async()=>{
  await resetDb();b=await seedBase();a=adminCtx(b);
  await owner.db.update(s.company).set({companyLabel:'ACME',country:'MY'}).where(eq(s.company.id,b.companyId));
  m1=await hire('SUP001');m2=await hire('SUP002');m3=await hire('SUP003');emp=await hire('CHF0043');
  await setReportingLine(a,{subordinateEmploymentId:emp,managerEmploymentId:m1,lineType:'administrative',validFrom:day(-400)});
 });

 it('reproduces the reported ledger: a later-entered, earlier-dated Direct Superior change no longer excludes the employee from Remove and re-import, and keeps its date',async()=>{
  await createMovementEvent(a,{employmentId:emp,kind:'transfer',effectiveDate:day(-40),departmentId:b.deptB,remarks:'Fictional transfer'});
  await employmentTabSuperior(emp,m2,day(-160));
  expect(await lines(emp)).toEqual([[m1,day(-400),day(-160)],[m2,day(-160),null]]);
  const setsBefore=await superiorSets(emp);
  // Board af21d85f — the file holds the complete history, First Hired included.
  const checked=await upload([create('CHF0043',day(-400),'Hired','departmentId','Finance'),create('CHF0043',day(-40),'Transfer','departmentId','Operations')],true);
  const employee=employeeOf(checked.preview,'CHF0043');
  expect(employee.replace?.blocked,JSON.stringify(employee.replace)).toBeUndefined();
  expect(employee.fingerprint,JSON.stringify(rowErrors(checked.preview,'CHF0043'))).toBeTruthy();
  // Only the Transfer is rolled back: the Direct Superior change is kept.
  expect(employee.replace?.removedEvents?.map(row=>row.kind)).toEqual(['transfer']);
  expect(employee.rows.find(row=>row.eventType==='transfer')?.superior).toEqual({name:'SUP002 · Fictional SUP002',since:day(-160),fromRow:false});
  expect((await confirm(checked,true)).failed).toBe(0);
  expect(await lines(emp)).toEqual([[m1,day(-400),day(-160)],[m2,day(-160),null]]);
  expect(await superiorSets(emp)).toBe(setsBefore);
  const kept=(await live(emp)).find(row=>row.kind==='reportingLineChange');
  expect(kept).toMatchObject({effectiveDate:day(-160),status:'applied'});
  const transfer=(await live(emp)).find(row=>row.kind==='transfer');
  expect(transfer?.effectiveDate).toBe(day(-40));
  // Employment History shows the superior in force on the Transfer's date, kept with its own date.
  expect(transfer?.superiorOnDate).toEqual({superior:{kind:'named',name:'Fictional SUP002'},since:day(-160)});
 });

 it('lets a manual Roll Back of the later movement through, leaving the earlier-dated Direct Superior change as it is',async()=>{
  await createMovementEvent(a,{employmentId:emp,kind:'transfer',effectiveDate:day(-40),departmentId:b.deptB,remarks:'Fictional transfer'});
  await employmentTabSuperior(emp,m2,day(-160));
  const transfer=(await live(emp)).find(row=>row.kind==='transfer')!;
  await reverseMovementEvent(a,{employmentId:emp,movementId:transfer.id,reason:'Fictional rollback'});
  expect(await lines(emp)).toEqual([[m1,day(-400),day(-160)],[m2,day(-160),null]]);
  expect((await live(emp)).map(row=>[row.kind,row.effectiveDate])).toEqual([['reportingLineChange',day(-160)]]);
 });

 it('restores the superior in force before a rolled-back movement that changed it, by date',async()=>{
  await createMovementEvent(a,{employmentId:emp,kind:'transfer',effectiveDate:day(-40),departmentId:b.deptB,managerEmploymentId:m3,remarks:'Fictional transfer with superior'});
  expect(await lines(emp)).toEqual([[m1,day(-400),day(-40)],[m3,day(-40),null]]);
  // Entered later, dated before the Transfer: bounded by the Transfer's line.
  await employmentTabSuperior(emp,m2,day(-160));
  expect(await lines(emp)).toEqual([[m1,day(-400),day(-160)],[m2,day(-160),day(-40)],[m3,day(-40),null]]);
  const transfer=(await live(emp)).find(row=>row.kind==='transfer')!;
  await reverseMovementEvent(a,{employmentId:emp,movementId:transfer.id,reason:'Fictional rollback'});
  // The superior in force just before the Transfer was SUP002 (since its own date), not the hire's SUP001.
  expect(await lines(emp)).toEqual([[m1,day(-400),day(-160)],[m2,day(-160),null]]);
 });

 it('refuses, in plain words naming both dates, when the superior before the movement cannot be restored exactly',async()=>{
  // An Employment-tab Direct Superior change records the line it replaced (SUP001's, from the hire).
  await employmentTabSuperior(emp,m3,day(-40));
  // That recorded line no longer reaches the change and nothing else ends on its date: a gap was cut out of the history.
  await owner.db.update(s.reportingLine).set({validTo:day(-200)}).where(and(eq(s.reportingLine.subordinateEmploymentId,emp),eq(s.reportingLine.managerEmploymentId,m1)));
  const change=(await live(emp)).find(row=>row.kind==='reportingLineChange')!;
  await expect(reverseMovementEvent(a,{employmentId:emp,movementId:change.id,reason:'Fictional rollback'}))
   .rejects.toThrow(`The Direct Superior in force before ${dmy(day(-40))} cannot be restored exactly: the earlier Direct Superior record from ${dmy(day(-400))} now ends on ${dmy(day(-200))}.`);
  expect(await lines(emp)).toEqual([[m1,day(-400),day(-200)],[m3,day(-40),null]]);
 });

 for(const replace of [false,true]){
  const mode=replace?'Remove and re-import':'ordinary import';
  // Board af21d85f — with the option the file holds the complete history, so it starts with First Hired.
  const complete=(rows:string[][])=>replace?[create('CHF0043',day(-400),'Hired','departmentId','Finance'),...rows]:rows;
  const movements=(employee:MovementImportPreview['employees'][number])=>employee.rows.filter(row=>row.eventType!=='hired');
  it(`${mode}: same Effective Date and earlier Direct Superior are kept with their own date; a blank or repeated cell writes no Direct Superior event`,async()=>{
   await employmentTabSuperior(emp,m2,day(-160));
   const setsBefore=await superiorSets(emp);
   const checked=await upload(complete([
    // Same date as the Direct Superior change, blank Direct Superior.
    create('CHF0043',day(-160),'Transfer','departmentId','Operations'),
    // Later date; the Direct Superior cell repeats the superior in force.
    create('CHF0043',day(-30),'Transfer','departmentId','Finance'),
    create('CHF0043',day(-30),'Transfer','managerEmploymentId','SUP002'),
   ]),replace);
   const employee=employeeOf(checked.preview,'CHF0043');
   expect(employee.fingerprint,JSON.stringify(rowErrors(checked.preview,'CHF0043'))).toBeTruthy();
   expect(movements(employee).map(row=>[row.effectiveDate,row.superior])).toEqual([
    [day(-160),{name:'SUP002 · Fictional SUP002',since:day(-160),fromRow:false}],
    [day(-30),{name:'SUP002 · Fictional SUP002',since:day(-160),fromRow:false}],
   ]);
   expect((await confirm(checked,replace)).failed).toBe(0);
   expect(await lines(emp)).toEqual([[m1,day(-400),day(-160)],[m2,day(-160),null]]);
   expect(await superiorSets(emp)).toBe(setsBefore);
   expect((await live(emp)).filter(row=>row.kind==='reportingLineChange').map(row=>row.effectiveDate)).toEqual([day(-160)]);
  });

  it(`${mode}: a Direct Superior value replaces the superior from the row's date and keeps the earlier record`,async()=>{
   await employmentTabSuperior(emp,m2,day(-160));
   const checked=await upload(complete([
    create('CHF0043',day(-30),'Transfer','departmentId','Operations'),
    create('CHF0043',day(-30),'Transfer','managerEmploymentId','SUP003'),
   ]),replace);
   const employee=employeeOf(checked.preview,'CHF0043');
   expect(employee.fingerprint,JSON.stringify(rowErrors(checked.preview,'CHF0043'))).toBeTruthy();
   expect(movements(employee)[0].superior).toEqual({name:'SUP003 · Fictional SUP003',since:day(-30),fromRow:true});
   expect((await confirm(checked,replace)).failed).toBe(0);
   expect(await lines(emp)).toEqual([[m1,day(-400),day(-160)],[m2,day(-160),day(-30)],[m3,day(-30),null]]);
  });
 }

 it('judges an imported superior on the row’s date: a former employee for a row dated while employed, refused after; another company, a loop or another tenant refused',async()=>{
  const former=await hire('SUP-LEFT',day(-500));
  await owner.db.update(s.employment).set({terminatedOn:day(-100)}).where(eq(s.employment.id,former));
  const [beta]=await owner.db.insert(s.company).values({tenantId:b.tenantId,legalName:'Beta Fictional Sdn Bhd',companyLabel:'BETA',country:'MY'}).returning({id:s.company.id});
  await owner.db.insert(s.labelCompanyAssignment).values({tenantId:b.tenantId,labelKind:'department',labelId:b.deptA,companyId:beta.id});
  await hire('SUP-BETA',day(-400),beta.id,b.deptA);
  const below=await hire('SUB-BELOW');
  await setReportingLine(a,{subordinateEmploymentId:below,managerEmploymentId:emp,lineType:'administrative',validFrom:day(-300)});
  const foreign=await seedBase();
  await hireEmployee(adminCtx(foreign),{person:{fullName:'Fictional Elsewhere',primaryEmail:`elsewhere-${randomUUID().slice(0,6)}@example.test`},companyId:foreign.companyId,departmentId:foreign.deptA,employmentType:'full_time',hiredOn:day(-400),employeeCode:'SUP-ELSEWHERE'});
  const line=(date:string,code:string)=>[create('CHF0043',date,'reportingLineChange','managerEmploymentId',code)];

  const cases:[string,string,string][]=[
   [day(-50),'SUP-LEFT','superior_not_employed_on_date:managerEmploymentId'],
   [day(-20),'SUP-BETA','superior_other_company_on_date:managerEmploymentId'],
   [day(-20),'SUB-BELOW','superior_reporting_loop:managerEmploymentId'],
   [day(-20),'SUP-ELSEWHERE','unknown_reference:managerEmploymentId'],
   [day(-20),'SUP-NOBODY','unknown_reference:managerEmploymentId'],
  ];
  for(const [date,code,issue] of cases){
   const refused=await upload(line(date,code));
   expect(employeeOf(refused.preview,'CHF0043').rows[0].status,code).toBe('invalid');
   expect(rowErrors(refused.preview,'CHF0043').join(' '),code).toContain(issue);
   // The refusal never names a person outside the importer's access.
   expect(JSON.stringify(refused.preview)).not.toContain('Fictional Elsewhere');
  }
  expect(await lines(emp)).toEqual([[m1,day(-400),null]]);
  // A row dated while the former employee was employed names them as the superior who applied then.
  const historical=await upload(line(day(-200),'SUP-LEFT'));
  expect(rowErrors(historical.preview,'CHF0043')).toEqual([]);
  expect((await confirm(historical)).failed).toBe(0);
  expect(await lines(emp)).toEqual([[m1,day(-400),day(-200)],[former,day(-200),null]]);
 });
});

function dmy(value:string){const [y,m,d]=value.split('-');return `${d}-${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][Number(m)-1]}-${y}`;}
