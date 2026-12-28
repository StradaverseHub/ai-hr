/**
 * Board af21d85f stage 1 — what an "Overwrite All Existing Movement Records" import leaves behind: Import History shows the
 * replaced and the imported records side by side, "Download previous records (Excel)" writes the replaced ones into the
 * one-row template, and that file, imported with the same option, is the way back. Pay is shown only under the reader's own
 * pay access; the file is released like the original one, and only for employees the reader may maintain.
 * The route's reads are measured (ADR 0181): the same statements for one employee and for three. Budgets only go down.
 * Real database and RLS, fictional fixtures only.
 */
import {randomUUID} from 'node:crypto';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {eq} from 'drizzle-orm';
import * as XLSX from 'xlsx';

const state=vi.hoisted(()=>({session:undefined as unknown,payHidden:false}));
vi.mock('next/headers',()=>({headers:async()=>new Headers({'x-pathname':'/admin/personnel/import/history'}),cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false})}));
vi.mock('next-intl/server',async()=>{
 const {personnelImportLabelResolvers}=await import('../lib/personnel-import-labels.server');
 const words=personnelImportLabelResolvers[0];
 return{getLocale:async()=>'en',getTranslations:async()=>Object.assign((key:string)=>words(key,key),{has:(key:string)=>words(key,'')!==''})};
});
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));
// Every HR administrator may see the pay of the employees they administer today, so the one question asked about it is
// answered "no" here when a test needs a reader without that access; everything after it runs for real.
vi.mock('../core/movement-history-pay',async importOriginal=>{
 const real=await importOriginal<typeof import('../core/movement-history-pay')>();
 return{...real,canWriteMovementHistoryPayTx:async(...args:Parameters<typeof real.canWriteMovementHistoryPayTx>)=>state.payHidden?false:real.canWriteMovementHistoryPayTx(...args),
  movementHistoryPayEmploymentsTx:async(...args:Parameters<typeof real.movementHistoryPayEmploymentsTx>)=>state.payHidden?new Set<string>():real.movementHistoryPayEmploymentsTx(...args)};
});

import type {SessionContext} from '../db/client';
import * as s from '../db/schema';
import {createMovementEvent,movementCurrentState} from '../core/movement';
import {correctInformation,previewInformationCorrection} from '../core/information-correction';
import {previewMovementUpload} from '../core/movement-import-history';
import {getImportAttempt} from '../core/import-history';
import {movementOverwriteRecords} from '../core/movement-import-previous';
import {GET} from '../app/admin/personnel/import/history/[attemptId]/previous-records/route';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {observeStatements} from './helpers/statement-observer';
import {confirm,employeeOf,employmentOf,errorsOf,line,overwriteFixture,recordsOf,reportedRows,resolve,upload,type Overwrite} from './helpers/movement-overwrite-fixture';

const HOLD='Cendana Holdings Sdn Bhd',FOODS='Cendana Foods Sdn Bhd',UNKNOWN='00000000-0000-4000-8000-000000000001';
/** A salary of these tests as a stored value (never part of an id). */
const FIGURES=/[":](?:3500|4500|5000)(?:\.0+)?[",}]/;
/** The download route's recorded cost, whatever the number of employees in the import. */
const BUDGET={transactions:3,statements:29};
let b:Base,a:SessionContext,f:Overwrite;
beforeAll(migrateTestDb);afterAll(closeAll);afterEach(()=>vi.unstubAllEnvs());
beforeEach(async()=>{
 vi.stubEnv('MOVEMENT_IMPORT_WORKBOOK_KEY',Buffer.alloc(32,9).toString('base64url'));vi.stubEnv('MOVEMENT_IMPORT_WORKBOOK_KEY_ID','public-fixture-only');
 await resetDb();state.payHidden=false;b=await seedBase();a=adminCtx(b);state.session=a;f=await overwriteFixture(b,a);});

/** An employee with a confirmation, a salary adjustment and one Information Corrected record. */
async function employeeWithHistory(code:string){
 const id=await f.hire(code,{salary:4500});
 await createMovementEvent(a,{employmentId:id,kind:'confirmation',effectiveDate:'2020-07-01',remarks:'Fictional confirmation'});
 await createMovementEvent(a,{employmentId:id,kind:'salaryAdjustment',effectiveDate:'2022-01-01',basicSalary:5000,remarks:'=Fictional formula text'});
 const change={employmentId:id,changes:{departmentId:b.deptB},reason:'Fictional dated correction',effectiveOn:'2023-03-01'};
 await correctInformation(a,{...change,fingerprint:(await previewInformationCorrection(a,change)).fingerprint,method:'manual'});
 return id;
}
async function overwritten(...codes:string[]){
 const checked=await upload(a,codes.flatMap(code=>reportedRows(code)));
 for(const code of codes)expect(employeeOf(checked.preview,code).fingerprint,JSON.stringify(errorsOf(checked.preview,code))).toBeTruthy();
 const result=await confirm(a,checked);expect(result.failed,JSON.stringify(result.employees.map(entry=>errorsOf(result as never,entry.employeeCode)))).toBe(0);
 return checked.attemptId;
}
const download=(attemptId:string,session:SessionContext=a)=>{state.session=session;return GET(new Request('http://localhost/'),{params:Promise.resolve({attemptId})});};
const sheetsOf=(bytes:Buffer)=>{const book=XLSX.read(bytes,{type:'buffer'});return{names:book.SheetNames,rows:(name:string)=>XLSX.utils.sheet_to_json<string[]>(book.Sheets[name],{header:1,raw:false,defval:''})};};
/** The filled cells of each row of the Movements sheet, by caption. */
const cellsOf=(rows:string[][])=>{const [header,...body]=rows;return body.filter(row=>row.some(Boolean)).map(row=>Object.fromEntries(header.flatMap((caption,index)=>row[index]?[[caption,row[index]]]:[])));};

describe('Import History of an overwrite',()=>{
 it('shows the replaced and the imported records side by side, with pay only under the reader’s own access',async()=>{
  const id=await employeeWithHistory('100233'),attemptId=await overwritten('100233'),attempt=(await getImportAttempt(a,attemptId))!;
  const {employees,items}=await movementOverwriteRecords(a,attempt.items);
  expect(items).toEqual(attempt.items);
  expect(employees).toHaveLength(1);
  const [employee]=employees;
  expect(employee).toMatchObject({employmentId:id,employeeCode:'100233',name:'Fictional 100233',payHidden:false});
  expect(employee.previous?.map(record=>[record.kind,record.effectiveDate,record.company??null,record.basicSalary??null,record.recordedBy.source])).toEqual([
   ['hired','2020-01-01',HOLD,'4500.00','person'],['confirmation','2020-07-01',null,null,'person'],['salaryAdjustment','2022-01-01',null,'5000.00','person'],['informationCorrected','2023-03-01',null,null,'person']]);
  expect(employee.previous?.[3]).toMatchObject({correction:true,fields:['departmentId']});
  expect(employee.imported.map(record=>[record.kind,record.effectiveDate,record.company??null,record.basicSalary==null?null:Number(record.basicSalary)])).toEqual([
   ['hired','2018-01-01',FOODS,3500],['confirmation','2018-06-01',null,null],['entityTransfer','2020-01-01',HOLD,5000]]);
  // The kept copy names the pay records it stands for; it repeats no figure.
  const kept=attempt.items.find(item=>(item.after as {replaced?:unknown}|null)?.replaced)!;
  expect(JSON.stringify([kept.before,kept.after])).not.toMatch(FIGURES);

  state.payHidden=true;
  const without=await movementOverwriteRecords(a,attempt.items);
  expect(without.employees[0]).toMatchObject({payHidden:true});
  expect(without.employees[0].previous?.map(record=>record.kind)).toEqual(['hired','confirmation','salaryAdjustment','informationCorrected']);
  expect(JSON.stringify(without)).not.toMatch(FIGURES);expect(JSON.stringify(without)).not.toContain('basicSalary":');
 },240_000);

 it('an import saved before the records were kept says so, and an ordinary import has nothing to show',async()=>{
  await employeeWithHistory('100234');const attemptId=await overwritten('100234'),attempt=(await getImportAttempt(a,attemptId))!;
  const older=attempt.items.map(item=>{const after=item.after as {replaced?:Record<string,unknown>}|null;if(!after?.replaced)return item;const {previous:_previous,companies:_companies,hired:_hired,...replaced}=after.replaced;return{...item,after:{...after,replaced}};});
  const [employee]=(await movementOverwriteRecords(a,older)).employees;
  expect(employee.previous).toBeNull();expect(employee.imported.map(record=>record.kind)).toEqual(['confirmation','entityTransfer']);
  const plain=attempt.items.filter(item=>!(item.after as {replaced?:unknown}|null)?.replaced);
  expect(await movementOverwriteRecords(a,plain)).toEqual({employees:[],items:plain});
 },240_000);
});

describe('Download previous records (Excel)',()=>{
 it('is the one-row template filled with the replaced records, and importing it with the option brings them back',async()=>{
  const id=await employeeWithHistory('100233'),before=await recordsOf(a,id),held=await employmentOf(id);
  const attemptId=await overwritten('100233');
  expect(await recordsOf(a,id)).not.toEqual(before);
  const response=await download(attemptId);
  expect(response.status).toBe(200);
  expect(response.headers.get('Content-Disposition')).toBe(`attachment; filename="movement-previous-records-${attemptId.slice(0,8)}.xlsx"`);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  const bytes=Buffer.from(await response.arrayBuffer()),sheets=sheetsOf(bytes),rows=cellsOf(sheets.rows('Movements'));
  expect(rows.map(row=>[row['Employee ID'],row['Effective Date'],row['Basic salary']??null])).toEqual([['100233','01-Jan-2020','4500'],['100233','01-Jul-2020',null],['100233','01-Jan-2022','5000']].map(([code,date,pay])=>[code,date,pay===null?null:expect.stringMatching(new RegExp(`^${pay}(?:\\.00)?$`))]));
  expect(rows[0]).toMatchObject({'Company':'HOLD','Department':'Finance','Position':'Executive'});
  // The withdrawn correction is on its own sheet, for reference; no internal id is printed anywhere.
  expect(sheets.names).toContain('Information Corrected');
  const correction=sheets.rows('Information Corrected').at(-1)!;
  expect(correction[0]).toBe('100233');expect(correction[2]).toBe('01-Mar-2023');expect(correction.at(-1)).toBe('Operations');
  expect(sheets.names.flatMap(name=>sheets.rows(name).flat()).join('\n')).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/i);

  // The way back: the same file, the same option, the same check.
  const back=await previewMovementUpload(a,{name:'previous.xlsx',content:bytes,resolve,replaceHistory:true});
  expect(back.preview.fileErrors).toEqual([]);
  expect(employeeOf(back.preview,'100233').fingerprint,JSON.stringify(errorsOf(back.preview,'100233'))).toBeTruthy();
  expect((await confirm(a,back)).failed).toBe(0);
  expect(await recordsOf(a,id)).toEqual(before);
  expect(await employmentOf(id)).toMatchObject({hiredOn:held.hiredOn,confirmationDate:held.confirmationDate,companyId:held.companyId});
  expect(await movementCurrentState(a,id)).toMatchObject({companyId:b.companyId,basicSalary:'5000.00'});
 },300_000);

 it('brings back an Increment, whose row gives the new Basic salary because the template has no Increment Amount',async()=>{
  const id=await f.hire('100236',{salary:4500});
  await createMovementEvent(a,{employmentId:id,kind:'increment',effectiveDate:'2022-01-01',basicSalary:5000});
  const before=await recordsOf(a,id);
  expect(before.map(([kind,date])=>[kind,date])).toEqual([['hired','2020-01-01'],['increment','2022-01-01']]);
  const response=await download(await overwritten('100236')),bytes=Buffer.from(await response.arrayBuffer());
  expect((await recordsOf(a,id)).map(([kind])=>kind)).toEqual(['hired','confirmation','entityTransfer']);
  const rows=cellsOf(sheetsOf(bytes).rows('Movements'));
  expect(rows.map(row=>[row['Effective Date'],Number(row['Basic salary'])])).toEqual([['01-Jan-2020',4500],['01-Jan-2022',5000]]);
  expect(rows[1]['Movement Type']).toBe('Increment');

  const back=await previewMovementUpload(a,{name:'previous.xlsx',content:bytes,resolve,replaceHistory:true});
  expect(errorsOf(back.preview,'100236')).toEqual([['hired','valid',[]],['increment','valid',[]]]);
  expect((await confirm(a,back)).failed).toBe(0);
  expect(await recordsOf(a,id)).toEqual(before);
  expect(await movementCurrentState(a,id,{asOf:'2021-12-31'})).toMatchObject({basicSalary:'4500.00'});
  expect(await movementCurrentState(a,id)).toMatchObject({companyId:b.companyId,basicSalary:'5000.00'});
 },300_000);
 it('brings back records New Event saved without Remarks, position or grade, with the same dates, pay and position',async()=>{
  const position=(await owner.db.insert(s.position).values({tenantId:b.tenantId,companyId:b.companyId,title:'Senior Executive'}).returning({id:s.position.id}))[0].id;
  type Movement=Omit<Parameters<typeof createMovementEvent>[1],'employmentId'>;
  const group=(effectiveDate:string):Movement=>({kind:'groupJoinDateCorrection',effectiveDate}),join=(effectiveDate:string):Movement=>({kind:'joinDateChange',effectiveDate});
  // In the order they were recorded; every employee was hired on 2020-01-01.
  const cases:Record<string,Movement[]>={
   'B-ADJUST':[{kind:'salaryAdjustment',effectiveDate:'2022-01-01',basicSalary:5500}],'B-PROMO':[{kind:'promotion',effectiveDate:'2022-01-01',basicSalary:5500}],
   'B-DEMO':[{kind:'demotion',effectiveDate:'2022-01-01',basicSalary:4800}],'B-DEMOPOS':[{kind:'demotion',effectiveDate:'2022-01-01',positionId:position}],
   'B-JOIN':[join('2020-03-01')],'B-EARLIER':[group('2019-06-01')],'B-LATER':[group('2020-03-01')],
   'B-GROUPJOIN':[group('2019-06-01'),join('2021-01-01')]};
  const codes=Object.keys(cases),ids=new Map<string,string>();
  for(const code of codes){const id=await f.hire(code);ids.set(code,id);for(const movement of cases[code])await createMovementEvent(a,{employmentId:id,...movement});}
  const now=async()=>Object.fromEntries(await Promise.all(codes.map(async code=>{
   const id=ids.get(code)!,{hiredOn,joinDate,confirmationDate}=await employmentOf(id),{basicSalary,positionId,companyId}=await movementCurrentState(a,id);
   return[code,{records:(await recordsOf(a,id)).sort((x,y)=>String(x).localeCompare(String(y))),hiredOn,joinDate,confirmationDate,basicSalary,positionId,companyId}] as const;})));
  const before=await now(),attemptId=await overwritten(...codes);
  expect(Object.fromEntries(codes.map(code=>[code,[before[code].hiredOn,before[code].joinDate]]))).toMatchObject({'B-ADJUST':['2020-01-01','2020-01-01'],'B-JOIN':['2020-01-01','2020-03-01'],
   'B-EARLIER':['2019-06-01','2019-06-01'],'B-LATER':['2020-03-01','2020-03-01'],'B-GROUPJOIN':['2019-06-01','2021-01-01']});
  expect(await now()).not.toEqual(before);
  const back=await previewMovementUpload(a,{name:'previous.xlsx',content:Buffer.from(await (await download(attemptId)).arrayBuffer()),resolve,replaceHistory:true});
  expect(back.preview.fileErrors).toEqual([]);
  const oldestFirst=(code:string)=>[...cases[code]].sort((x,y)=>x.effectiveDate!.localeCompare(y.effectiveDate!));
  expect(Object.fromEntries(codes.map(code=>[code,errorsOf(back.preview,code)]))).toEqual(Object.fromEntries(codes.map(code=>[code,[['hired','valid',[]],...oldestFirst(code).map(movement=>[movement.kind,'valid',[]])]])));
  expect((await confirm(a,back)).failed).toBe(0);
  // First Hired is dated by the corrected Group Join Date, as the file gives it; everything else is as it was.
  expect(await now()).toEqual(Object.fromEntries(codes.map(code=>[code,{...before[code],records:before[code].records.map(([kind,day,...rest])=>[kind,kind==='hired'?before[code].hiredOn:day,...rest])}])));
 },600_000);
 it('leaves out an employee whose Group Join Date Correction was recorded after a later-dated Join Date Change, and says why',async()=>{
  const id=await f.hire('B-JOINGROUP');
  await createMovementEvent(a,{employmentId:id,kind:'joinDateChange',effectiveDate:'2021-01-01'});await createMovementEvent(a,{employmentId:id,kind:'groupJoinDateCorrection',effectiveDate:'2019-06-01'});
  const before=await recordsOf(a,id),{preview}=await upload(a,reportedRows('B-JOINGROUP'));
  expect(employeeOf(preview,'B-JOINGROUP').fingerprint).toBeFalsy();
  expect(JSON.stringify(errorsOf(preview,'B-JOINGROUP'))).toContain('movement_replace_blocked_protected:');
  expect(await recordsOf(a,id)).toEqual(before);
 },180_000);
 it('leaves pay blank without pay access, and is refused to anyone who may not have the original file',async()=>{
  await employeeWithHistory('100233');const attemptId=await overwritten('100233');
  state.payHidden=true;
  const sheets=sheetsOf(Buffer.from(await (await download(attemptId)).arrayBuffer()));
  expect(cellsOf(sheets.rows('Movements')).map(row=>row['Basic salary']??null)).toEqual([null,null,null]);
  expect(sheets.rows('Instructions').flat().join('\n')).toContain(resolve('people.import.movement.replace.previousGuidePay','missing'));
  state.payHidden=false;
  // HR of the earlier company only does not cover the import's companies.
  const other=await createAppUser(b.tenantId,null,'hr_admin');
  await owner.db.update(s.roleAssignment).set({companyId:f.foods}).where(eq(s.roleAssignment.appUserId,other));
  expect((await download(attemptId,{...a,userId:other,grants:[{role:'hr_admin',companyId:f.foods}]} as SessionContext)).status).toBe(404);
  expect((await download(UNKNOWN)).status).toBe(404);
  expect((await download(randomUUID())).status).toBe(404);
  // An ordinary import replaced nothing, so there is no such file.
  const plain=await upload(a,[line('100233','2024-01-01','Transfer',{'Department':'Operations'})],false);
  expect((await confirm(a,plain,{confirmReplace:undefined})).failed).toBe(0);
  expect((await download(plain.attemptId)).status).toBe(404);
 },300_000);

 it('reads a fixed number of statements, whatever the number of employees',async()=>{
  const measure=async(attemptId:string)=>{state.session=a;const seen=await observeStatements(()=>download(attemptId));expect(seen.result.status).toBe(200);return{transactions:seen.transactions,statements:seen.statements.length};};
  await employeeWithHistory('B001');const one=await measure(await overwritten('B001'));
  for(const code of ['B002','B003','B004'])await employeeWithHistory(code);
  const three=await measure(await overwritten('B002','B003','B004'));
  expect(three).toEqual(one);
  expect(one.transactions).toBeLessThanOrEqual(BUDGET.transactions);expect(one.statements).toBeLessThanOrEqual(BUDGET.statements);
 },400_000);
});
