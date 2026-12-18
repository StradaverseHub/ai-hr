/**
 * Board 7117b03e — Movement import across companies. One template lists every company the importer may import for
 * (the pick only narrows the detailed values); one file moves an employee through several companies under the same
 * Employee ID and employment, each row checked against the company in force on its date (the destination on an Entity
 * Transfer row), with the company shown per row and the history kept in date order. Companies outside the importer's
 * access are refused exactly like unknown codes. Real database and RLS, fictional companies and people.
 */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import * as XLSX from 'xlsx';
import {eq} from 'drizzle-orm';
import * as schema from '../db/schema';
import type {SessionContext} from '../db/client';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {createCompany,createDepartment} from '../core/admin';
import {setLabelCriteriaBatch} from '../core/system-labels';
import {createMovementEvent,movementCurrentState,movementHistory} from '../core/movement';
import {commitMovementImport,movementImportTemplateData,previewMovementImport} from '../core/movement-import';
import {buildMovementWorkbook} from '../lib/movement-workbook.server';
import {todayInKualaLumpur} from '../lib/hr-date';
import {movementImportIssueText} from '../lib/movement-import-issues';
import en from '../messages/en.json';
import {companyOnDate} from '../core/employment-company';
import type {MovementImportPreview,MovementImportRecord} from '../lib/movement-import-contract';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

let b:Base;
beforeAll(migrateTestDb);afterAll(closeAll);
const day=(offset:number)=>new Date(Date.parse(todayInKualaLumpur()+'T00:00:00Z')+offset*86400000).toISOString().slice(0,10);
const resolve=(_key:string,fallback:string)=>fallback;
const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const dmy=(iso:string)=>`${iso.slice(8,10)}-${MONTHS[Number(iso.slice(5,7))-1]}-${iso.slice(0,4)}`;
/** A version 5 record: no Company ID, the company comes from the Employee ID. */
const fresh=(row:number,code:string,cells:MovementImportRecord['cells']):MovementImportRecord=>({row,employeeCode:code,companyCode:'',companyFromEmployee:true,cells,errors:[],importVersion:2,source:{sheet:'Movements',row},sourceRows:[row],before:{}});
const SOURCE='fictional-multi-company';
const check=(ctx:SessionContext,records:MovementImportRecord[])=>previewMovementImport(ctx,{csv:'',records,sourceHash:SOURCE});
const confirm=(ctx:SessionContext,records:MovementImportRecord[],p:MovementImportPreview)=>commitMovementImport(ctx,{csv:'',records,sourceHash:SOURCE,selection:p.selection,inputHash:p.inputHash,fingerprints:Object.fromEntries(p.employees.filter(e=>e.fingerprint).map(e=>[e.key??e.employeeCode,e.fingerprint!])),acknowledgeExcluded:true});
const rowsOf=(p:MovementImportPreview,code:string)=>p.employees.find(e=>e.employeeCode===code)!.rows;

describe('Movement import across companies (7117b03e)',()=>{
 let ctx:SessionContext,companyB:string,companyC:string,deptB:string,deptBOnly:string,deptC:string,emp:string;
 const company=async(name:string)=>(await createCompany(ctx,{legalName:name,country:'MY'})).id as string;
 /** A department only the one company may use. */
 const department=async(companyId:string,name:string)=>{const d=await createDepartment(ctx,{companyId,name});await setLabelCriteriaBatch(ctx,[{kind:'department',labelId:d.id,isGlobal:false,companyIds:[companyId]}]);return d.id as string;};
 /** The company of the dated assignment on `date` (core/employment-company, the owner of the dated company). */
 const datedCompany=(date:string)=>owner.db.transaction(tx=>companyOnDate(tx as never,emp,date));
 beforeEach(async()=>{
  vi.stubEnv('MOVEMENT_IMPORT_WORKBOOK_KEY',Buffer.alloc(32,9).toString('base64url'));vi.stubEnv('MOVEMENT_IMPORT_WORKBOOK_KEY_ID','public-fixture-only');
  await resetDb();b=await seedBase();ctx=adminCtx(b);
  await owner.db.update(schema.company).set({companyLabel:'FIC-A',country:'MY'}).where(eq(schema.company.id,b.companyId));
  companyB=await company('Fictional Beta Sdn Bhd');companyC=await company('Fictional Gamma Sdn Bhd');
  await owner.db.update(schema.company).set({companyLabel:'FIC-B'}).where(eq(schema.company.id,companyB));
  await owner.db.update(schema.company).set({companyLabel:'FIC-C'}).where(eq(schema.company.id,companyC));
  deptB=await department(companyB,'Beta Operations');deptBOnly=await department(companyB,'Beta Projects');deptC=await department(companyC,'Gamma Operations');
  emp=(await hireEmployee(ctx,{person:{fullName:'Fictional Chain Employee',primaryEmail:randomUUID()+'@fixture.test'},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:day(-400),employeeCode:'MC-0001'})).employmentId as string;
  await setCompensation(ctx,{employmentId:emp,basicSalary:3000,effectiveFrom:day(-400)});
 });

 it('moves one Employee ID A → B → C in one file, rows out of order, each row on its own company, history kept with its companies',async()=>{
  const records=[
   fresh(2,'MC-0001',{kind:'entityTransfer',effectiveDate:day(-50),companyId:companyC,departmentId:deptC,remarks:'Fictional move to Gamma'}),
   fresh(3,'MC-0001',{kind:'transfer',effectiveDate:day(-100),departmentId:deptBOnly,remarks:'Fictional Beta transfer'}),
   fresh(4,'MC-0001',{kind:'entityTransfer',effectiveDate:day(-200),companyId:companyB,departmentId:deptB,remarks:'Fictional move to Beta'}),
  ];
  const p=await check(ctx,records);
  const rows=rowsOf(p,'MC-0001');
  expect(rows.map(r=>[r.effectiveDate,r.status,r.errors])).toEqual([[day(-200),'valid',[]],[day(-100),'valid',[]],[day(-50),'valid',[]]]);
  expect(rows.map(r=>r.companyOnDate)).toEqual(['Fictional Beta Sdn Bhd','Fictional Beta Sdn Bhd','Fictional Gamma Sdn Bhd']);
  const saved=await confirm(ctx,records,p);
  expect(saved.imported,JSON.stringify(saved.employees.map(e=>e.rows.map(r=>[r.status,r.errors])))).toBe(3);
  // The latest applicable event decides today's company; earlier periods keep their own.
  expect((await movementCurrentState(ctx,emp)).companyId).toBe(companyC);
  expect(await datedCompany(day(-100))).toBe(companyB);
  expect(await movementCurrentState(ctx,emp,{asOf:day(-100)})).toMatchObject({departmentId:deptBOnly});
  // One employment record across the companies, still under the same Employee ID.
  expect(await owner.db.select({id:schema.employment.id}).from(schema.employment).where(eq(schema.employment.employeeCode,'MC-0001'))).toEqual([{id:emp}]);
  const history=(await movementHistory(ctx,emp)).filter(row=>!row.reversed).sort((x,y)=>x.effectiveDate.localeCompare(y.effectiveDate));
  expect(history.map(row=>[row.kind,row.effectiveDate,row.company])).toEqual([
   ['hired',day(-400),'Acme Sdn Bhd'],
   ['entityTransfer',day(-200),'Fictional Beta Sdn Bhd'],
   ['transfer',day(-100),'Fictional Beta Sdn Bhd'],
   ['entityTransfer',day(-50),'Fictional Gamma Sdn Bhd'],
  ]);
 });

 it('refuses at the check, with the save’s own reason, a row dated before an existing later Entity Transfer, and the save writes nothing',async()=>{
  await createMovementEvent(ctx,{employmentId:emp,kind:'entityTransfer',effectiveDate:day(-200),companyId:companyB,departmentId:deptB,remarks:'Fictional move to Beta'});
  await createMovementEvent(ctx,{employmentId:emp,kind:'entityTransfer',effectiveDate:day(-50),companyId:companyC,departmentId:deptC,remarks:'Fictional move to Gamma'});
  const stateBefore=await movementCurrentState(ctx,emp),historyBefore=(await movementHistory(ctx,emp)).length;
  const events=async()=>(await owner.db.select({id:schema.domainEvent.id}).from(schema.domainEvent).where(eq(schema.domainEvent.subjectEmploymentId,emp))).length;
  const eventsBefore=await events();
  // Board 7117b03e (decision b) — importing history before a later Entity Transfer is refused for now, at the check.
  const backdated=[fresh(2,'MC-0001',{kind:'transfer',effectiveDate:day(-100),departmentId:deptBOnly,remarks:'Fictional Beta transfer'})];
  const p=await check(ctx,backdated);
  const row=rowsOf(p,'MC-0001')[0];
  expect(row).toMatchObject({status:'invalid',errors:[`movement_before_current_record:${day(-50)}`]});
  expect(p.employees[0].fingerprint).toBeFalsy();
  // The reason names the current record's date as DD-MMM-YYYY.
  const text=movementImportIssueText(row.errors,(key,fallback)=>{const value=key.split('.').reduce<unknown>((node,part)=>(node as Record<string,unknown>|undefined)?.[part],en);return typeof value==='string'?value:fallback;});
  expect(text).toContain(dmy(day(-50)));
  // The save gives the same answer and writes nothing.
  // (With no employee passing the check the save either refuses the request or imports nothing; either way nothing is written.)
  const saved=await confirm(ctx,backdated,p).catch((error:unknown)=>error);
  if(!(saved instanceof Error))expect((saved as {imported:number}).imported).toBe(0);
  expect(await events()).toBe(eventsBefore);
  expect((await movementHistory(ctx,emp)).length).toBe(historyBefore);
  expect(await movementCurrentState(ctx,emp)).toEqual(stateBefore);
  expect(await datedCompany(day(-100))).toBe(companyB);
  // A row on or after the current record's date is checked against the company in force then (Gamma).
  const current=await check(ctx,[fresh(2,'MC-0001',{kind:'transfer',effectiveDate:day(-20),departmentId:deptBOnly,remarks:'Fictional wrong company'})]);
  expect(rowsOf(current,'MC-0001')[0].status).toBe('invalid');
  expect(rowsOf(current,'MC-0001')[0].errors.join(' ')).toContain('departmentId');
 });

 it('refuses a company outside the importer’s access exactly like an unknown company, without naming it',async()=>{
  const scoped:SessionContext={...ctx,grants:[{role:'hr_admin',companyId:b.companyId},{role:'hr_admin',companyId:companyB}]} as SessionContext;
  const row=(companyId:string)=>[fresh(2,'MC-0001',{kind:'entityTransfer',effectiveDate:day(-20),companyId,remarks:'Fictional move'})];
  const outside=await check(scoped,row(companyC)),unknown=await check(scoped,row('NOPE-CO'));
  expect(rowsOf(outside,'MC-0001')[0].status).toBe('invalid');
  expect(rowsOf(outside,'MC-0001')[0].errors).toEqual(rowsOf(unknown,'MC-0001')[0].errors);
  expect(JSON.stringify(outside)).not.toContain('Fictional Gamma');
 });

 it('lists every permitted company in the template’s Company drop-down and Company ID table when one company is picked',async()=>{
  const template=await movementImportTemplateData(ctx,{companyIds:[companyB]});
  expect(template.companies.map(c=>c.companyId)).toEqual([companyB]);
  expect(template.allCompanies.map(c=>c.code).sort()).toEqual(['FIC-A','FIC-B','FIC-C']);
  const bytes=await buildMovementWorkbook({tenantId:b.tenantId,types:template.types,companies:template.companies,allCompanies:template.allCompanies,resolve,version:6,tooMany:template.tooMany});
  const wb=XLSX.read(bytes,{type:'buffer'});
  const lists=XLSX.utils.sheet_to_json<string[]>(wb.Sheets.Lists,{header:1,defval:''}).slice(1).map(r=>r[0]).filter(Boolean);
  expect([...lists].sort()).toEqual(['FIC-A','FIC-B','FIC-C']);
  const reference=XLSX.utils.sheet_to_json<string[]>(wb.Sheets.Reference,{header:1,defval:''});
  const start=reference.findIndex(r=>r[0]==='Company ID to enter for each company');
  expect(start).toBeGreaterThan(-1);
  expect(reference.slice(start+2,start+5).map(r=>r[0]).sort()).toEqual(['FIC-A','FIC-B','FIC-C']);
  expect(reference.some(r=>r[0]==='Detailed values are listed for 1 of 3 companies. Rows for any company in the table above are accepted.')).toBe(true);
  // Detailed values only for the picked company.
  expect(reference.some(r=>r[0]==='FIC-B'&&r[2]==='Beta Projects')).toBe(true);
  expect(reference.some(r=>r[2]==='Gamma Operations')).toBe(false);
 });

 it('keeps a 73-company template within the workbook limits with one company picked',async()=>{
  await owner.db.insert(schema.company).values(Array.from({length:70},(_,i)=>({tenantId:b.tenantId,legalName:`Fictional Group Company ${String(i).padStart(2,'0')} Sdn Bhd`,companyLabel:`FGC-${String(i).padStart(2,'0')}`,country:'MY'})));
  const template=await movementImportTemplateData(ctx,{companyIds:[b.companyId]});
  expect(template.allCompanies).toHaveLength(73);
  const bytes=await buildMovementWorkbook({tenantId:b.tenantId,types:template.types,companies:template.companies,allCompanies:template.allCompanies,resolve,version:6,tooMany:template.tooMany});
  const wb=XLSX.read(bytes,{type:'buffer'});
  const lists=XLSX.utils.sheet_to_json<string[]>(wb.Sheets.Lists,{header:1,defval:''}).slice(1).map(r=>r[0]).filter(Boolean);
  expect(lists).toHaveLength(73);
  expect(bytes.length).toBeLessThan(2_000_000);
 });
});
