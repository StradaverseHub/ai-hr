/**
 * Board 0fa3eb53 step 1 (ADR 2026-12-16 movement import replace) — "Overwrite All Existing Movement Records".
 * Per employee, in that employee's savepoint: the live Information Corrected records are withdrawn and every live
 * Movement event rolled back (never deleted), the hire corrected from the file's Hired row through Correct hire
 * details, the file's other rows applied in Effective Date order, leave recalculated, and one marker lets Employment
 * History fold exactly that import's rollbacks into one line. The option is sealed into the check; a check that did
 * not remove the events never leads to a replace. Real database and RLS, fictional fixtures only.
 */
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {and,asc,eq,isNull} from 'drizzle-orm';
import type {SessionContext} from '../db/client';
import * as s from '../db/schema';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {createJobGrade,createPosition} from '../core/admin';
import {createMovementEvent,movementCurrentState,movementHistory,reverseMovementEvent,MOVEMENT_HISTORY_REPLACED_EVENT} from '../core/movement';
import {previewMovementUpload,confirmMovementUpload} from '../core/movement-import-history';
import {movementCheckReplaceHistory} from '../core/movement-import-check-worker';
import {getMovementCheckJob,startMovementCheckJob,startMovementImportJob} from '../core/movement-import-job';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {BULK_JOB_HANDLERS} from '../core/bulk-job-handlers';
import {getImportAttempt} from '../core/import-history';
import {previewImportRevertForAttempt} from '../core/import-history-handlers';
import {previewInformationCorrection,correctInformation} from '../core/information-correction';
import {INFORMATION_CORRECTION_WITHDRAWN_EVENT} from '../lib/information-correction-withdrawal';
import type {InformationChanges} from '../lib/information-correction';
import {hireCorrectionView,HIRE_CORRECTED_EVENT} from '../core/hire-correction';
import {rehireEmployment} from '../core/rehire';
import {createEligibilityRule,createEntitlementTemplate} from '../core/entitlement-template';
import {verifyTenantChain} from '../core/audit-chain';
import {partitionMovementRows} from '../lib/movement-visibility';
import type {MovementImportPreview} from '../lib/movement-import-contract';
import {revertMovementByJob} from './movement-revert-job-helper';
import {contractPostingFixture,releaseContractPosting,approveAppliedContractPosting} from './helpers/contract-posting-fixture';
import {toCsv} from '../lib/csv';
import {todayInKualaLumpur} from '../lib/hr-date';
import {personnelImportLabelResolvers} from '../lib/personnel-import-labels.server';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

vi.hoisted(()=>{process.env.AUDIT_HASH_CHAIN_ENABLED='true';});
const day=(offset:number)=>new Date(Date.parse(todayInKualaLumpur()+'T00:00:00Z')+offset*86400000).toISOString().slice(0,10);
const HEADER=['Company ID','Employee ID','Employee Name','Effective Date','Event Type','System Fields','Before','After','Action','Movement Event ID','Reason'];
const resolve=personnelImportLabelResolvers[0];
const file=(rows:string[][])=>Buffer.from(toCsv([HEADER,...rows]));
/** A v4 Create row: Company ID, Employee ID, Effective Date, Event Type, System Field and its new value. */
const create=(code:string,date:string,type:string,field:string,after:string)=>['ACME',code,'',date,type,field,'',after,'','',''];
const keysOf=(preview:MovementImportPreview)=>preview.employees.filter(e=>e.fingerprint).map(e=>e.key!);
const employeeOf=(preview:MovementImportPreview,code:string)=>preview.employees.find(e=>e.employeeCode===code)!;
const eventsOf=(id:string,type:string)=>owner.db.select().from(s.domainEvent).where(and(eq(s.domainEvent.subjectEmploymentId,id),eq(s.domainEvent.eventType,type))).orderBy(asc(s.domainEvent.sequence));
const tick=()=>runBulkJobTick(owner.client,{handlers:BULK_JOB_HANDLERS});
async function finished(id:string){
 for(let i=0;i<600;i++){
  const [job]=await owner.client<{state:string}[]>`select state from bulk_job where id=${id}::uuid`;
  if(['completed','failed','cancelled'].includes(job.state))return job.state;
  if(!await tick())await new Promise(r=>setTimeout(r,60));
 }
 throw new Error('the job did not finish');
}

beforeAll(migrateTestDb);afterAll(closeAll);

describe('Movement import: remove all existing Movement events before import (0fa3eb53 step 1)',()=>{
 let b:Base,a:SessionContext,ac1:string,ac2:string,ac3:string,junior:string,senior:string,seniorExec:string;
 const hire=async(code:string,hiredOn=day(-400))=>{
  const id=(await hireEmployee(a,{person:{fullName:'Fictional '+code,primaryEmail:`${code.toLowerCase()}@example.test`},companyId:b.companyId,departmentId:b.deptA,positionId:b.positionId,employmentType:'full_time',hiredOn,employeeCode:code})).employmentId as string;
  await owner.db.update(s.employment).set({gradeId:junior}).where(eq(s.employment.id,id));
  await setCompensation(a,{employmentId:id,basicSalary:3000,effectiveFrom:hiredOn});return id;
 };
 const upload=(rows:string[][],replaceHistory=true)=>previewMovementUpload(a,{name:'replace.csv',content:file(rows),resolve,...(replaceHistory?{replaceHistory:true}:{})});
 const confirm=(checked:{attemptId:string;previewHash:string;preview:MovementImportPreview},extra:{confirmReplace?:string;acknowledgeClosedPayroll?:boolean}={})=>
  confirmMovementUpload(a,{attemptId:checked.attemptId,previewHash:checked.previewHash,employees:keysOf(checked.preview),acknowledgeExcluded:true,resolve,...extra});
 const state=(id:string)=>movementCurrentState(a,id);
 /** The live movements (not Hired, not rolled back), oldest first. */
 const live=async(id:string)=>(await movementHistory(a,id)).filter(row=>!row.reversed&&row.kind!=='hired').sort((x,y)=>x.effectiveDate.localeCompare(y.effectiveDate));
 const liveDates=async(id:string)=>(await live(id)).map(row=>[row.kind,row.effectiveDate]);
 async function correct(id:string,changes:InformationChanges,effectiveOn:string){
  const input={employmentId:id,changes,reason:'Fictional dated correction',effectiveOn};
  const review=await previewInformationCorrection(a,input);
  await correctInformation(a,{...input,fingerprint:review.fingerprint,method:'manual'});
 }
 async function closedPayrollFor(employmentId:string,period:string){
  const[pp]=await owner.db.insert(s.payPeriod).values({tenantId:b.tenantId,companyId:b.companyId,period,status:'closed'}).returning({id:s.payPeriod.id});
  const[batch]=await owner.db.insert(s.payrollBatch).values({tenantId:b.tenantId,companyId:b.companyId,payPeriodId:pp.id,payPeriod:period,batchDate:period+'-25',status:'closed'}).returning({id:s.payrollBatch.id});
  await owner.db.insert(s.payslip).values({tenantId:b.tenantId,batchId:batch.id,employmentId,basicSalary:'3000.00',grossPay:'3000.00',statutory:{},totalDeductions:'0.00',netPay:'3000.00',employerCost:'3000.00'});
 }
 beforeEach(async()=>{
  await resetDb();b=await seedBase();a=adminCtx(b);
  await owner.db.update(s.company).set({companyLabel:'ACME',country:'MY'}).where(eq(s.company.id,b.companyId));
  junior=(await createJobGrade(a,{code:'JUNIOR',name:'Junior',rank:2})).id;senior=(await createJobGrade(a,{code:'SENIOR',name:'Senior',rank:1})).id;
  seniorExec=(await createPosition(a,{companyId:b.companyId,title:'Senior Executive'})).id;
  ac1=await hire('AC001');ac2=await hire('AC002');ac3=await hire('AC003');
 });

 it('withdraws the corrections and rolls back every live event, corrects the hire from the Hired row, then applies the later rows in date order',async()=>{
  // An earlier manual rollback stays out of the import's line.
  await createMovementEvent(a,{employmentId:ac1,kind:'transfer',effectiveDate:day(-350),departmentId:b.deptB});
  const [manual]=await live(ac1);await reverseMovementEvent(a,{employmentId:ac1,movementId:manual.id,reason:'Fictional manual rollback'});
  await createMovementEvent(a,{employmentId:ac1,kind:'transfer',effectiveDate:day(-300),departmentId:b.deptB});
  await createMovementEvent(a,{employmentId:ac1,kind:'promotion',effectiveDate:day(-200),gradeId:senior,positionId:seniorExec,basicSalary:3500});
  // A later live correction protects the transfer's department: it must be withdrawn before the rollback.
  await correct(ac1,{departmentId:b.deptA},day(-100));
  const before=await live(ac1);expect(before.map(row=>row.kind)).toEqual(['transfer','promotion']);
  // The later rows come first in the file: they are applied in Effective Date order.
  const checked=await upload([
   create('AC001',day(-20),'promotion','gradeId','SENIOR'),
   create('AC001',day(-20),'promotion','positionId','Senior Executive'),
   create('AC001',day(-20),'promotion','basicSalary','3800'),
   create('AC001',day(-410),'Hired','departmentId','Operations'),
   create('AC001',day(-410),'Hired','joinDate',day(-410)),
   create('AC001',day(-410),'Hired','basicSalary','3200'),
   create('AC001',day(-50),'Transfer','departmentId','Finance'),
  ]);
  expect(checked.preview.fileErrors).toEqual([]);
  expect(checked.preview.replaceHistory).toBe(true);
  const checkedEmployee=employeeOf(checked.preview,'AC001');
  expect(checkedEmployee.fingerprint,JSON.stringify(checkedEmployee.rows.flatMap(row=>row.errors))).toBeTruthy();
  expect(checkedEmployee.replace).toMatchObject({removed:2,withdrawn:1,closedPayrollPeriods:[],hire:{changed:true}});
  expect(checkedEmployee.replace?.blocked).toBeUndefined();
  expect(checkedEmployee.replace?.removedEvents?.map(row=>[row.kind,row.effectiveDate])).toEqual([['promotion',day(-200)],['transfer',day(-300)]]);
  expect(checkedEmployee.rows.find(row=>row.eventType==='hired')).toMatchObject({status:'valid',effectiveDate:day(-410)});
  expect(checkedEmployee.rows.every(row=>row.status==='valid')).toBe(true);
  // The check rolled everything back.
  expect((await live(ac1)).map(row=>row.id)).toEqual(before.map(row=>row.id));
  expect(await eventsOf(ac1,INFORMATION_CORRECTION_WITHDRAWN_EVENT)).toEqual([]);
  expect(await eventsOf(ac1,HIRE_CORRECTED_EVENT)).toEqual([]);

  // The typed word is required; nothing is saved without it.
  await expect(confirm(checked)).rejects.toThrow(/Type REPLACE/);
  await expect(confirm(checked,{confirmReplace:'replace please'})).rejects.toThrow(/Type REPLACE/);
  expect((await live(ac1)).map(row=>row.id)).toEqual(before.map(row=>row.id));

  const result=await confirm(checked,{confirmReplace:'REPLACE'});
  expect(result).toMatchObject({failed:0});
  const attemptId=checked.attemptId,reason=`Replaced by movement import ${attemptId}`;
  const history=await movementHistory(a,ac1);
  const replaced=history.filter(row=>row.replacedBy);
  expect(replaced.map(row=>row.id).sort()).toEqual(before.map(row=>row.id).sort());
  for(const row of replaced){expect(row.replacedBy?.attemptId).toBe(attemptId);expect(row.reversed).toMatchObject({reason});}
  expect(history.find(row=>row.id===manual.id)?.replacedBy).toBeUndefined();
  expect(history.find(row=>row.kind==='hired')).toMatchObject({correctedByImport:true});
  expect(await liveDates(ac1)).toEqual([['transfer',day(-50)],['promotion',day(-20)]]);
  // Basic Salary is the file's latest; the hire facts are the file's.
  expect(await state(ac1)).toMatchObject({departmentId:b.deptA,gradeId:senior,positionId:seniorExec,basicSalary:'3800.00',joinDate:day(-410)});
  const view=await hireCorrectionView(a,ac1);
  expect(view.groupJoinDate).toBe(day(-410));
  expect(view.salaryAtHire?.amount).toBe('3200.00');
  const [firstVersion]=await owner.db.select({validFrom:s.assignment.validFrom,departmentId:s.assignment.departmentId}).from(s.assignment).where(and(eq(s.assignment.employmentId,ac1),isNull(s.assignment.supersededAt))).orderBy(asc(s.assignment.validFrom)).limit(1);
  expect(firstVersion).toEqual({validFrom:day(-410),departmentId:b.deptB});

  // The owners' own events, in this order: withdrawal, rollbacks (newest first), hire correction, the new rows, marker.
  const [withdrawal]=await eventsOf(ac1,INFORMATION_CORRECTION_WITHDRAWN_EVENT);
  expect(withdrawal.payload).toMatchObject({reason});
  const rollbacks=(await eventsOf(ac1,'employment.movement.reversed')).filter(event=>(event.payload as {reason?:string}).reason===reason);
  expect(rollbacks.map(event=>(event.payload as {movementId:string}).movementId)).toEqual([before[1].id,before[0].id]);
  const hires=await eventsOf(ac1,HIRE_CORRECTED_EVENT);expect(hires).toHaveLength(1);
  expect(String((hires[0].payload as {reason?:string}).reason)).toMatch(new RegExp('^Movement import '+attemptId));
  const [marker,...more]=await eventsOf(ac1,MOVEMENT_HISTORY_REPLACED_EVENT);expect(more).toEqual([]);
  expect(marker.payload).toMatchObject({attemptId,reversed:2,withdrawn:1,created:2,hireCorrectionEventId:hires[0].id,reversedMovementIds:[before[1].id,before[0].id],withdrawnCorrectionIds:[expect.any(String)]});
  expect(Number(withdrawal.sequence)).toBeLessThan(Number(rollbacks[0].sequence));
  expect(Number(rollbacks[1].sequence)).toBeLessThan(Number(hires[0].sequence));
  expect(Number(hires[0].sequence)).toBeLessThan(Number(marker.sequence));

  // Employment History folds only this import's rollbacks into one line; the manual rollback stays hidden as before.
  const view2=partitionMovementRows(history,false);
  expect(view2.replaced).toEqual([{attemptId,at:expect.any(String),count:2}]);
  expect(view2.hiddenCount).toBe(1);
  expect(partitionMovementRows(history,true)).not.toHaveProperty('replaced');

  // Import History records the whole operation.
  const detail=(await getImportAttempt(a,attemptId))!;
  const replaceItem=detail.items.find(item=>(item.after as {replaced?:unknown}|null)?.replaced);
  expect(replaceItem?.after).toMatchObject({eventType:'hired',replaced:{removed:2,withdrawn:1,reversedMovementIds:[before[1].id,before[0].id],hireCorrectionEventId:hires[0].id,closedPayrollPeriods:[]}});
  expect(detail.items.filter(item=>item!==replaceItem&&item.status==='applied')).toHaveLength(2);
  expect(detail.events.some(event=>event.kind==='confirmed')).toBe(true);

  // The audit hash chain is intact.
  const chain=await verifyTenantChain(a);
  expect(chain).toMatchObject({valid:true,issues:[],unchainedInsideChain:0});
  expect(chain.checked).toBeGreaterThan(0);
 },180_000);

 it('refuses an employee whose rows have no First Hired row or start before it; without the tick a Hired row corrects the hire and removes nothing',async()=>{
  // Board af21d85f — the file must hold the complete history: it was "keep the hire" before.
  await createMovementEvent(a,{employmentId:ac2,kind:'transfer',effectiveDate:day(-300),departmentId:b.deptB});
  const checked=await upload([
   create('AC002',day(-30),'Transfer','departmentId','Finance'),
   create('AC003',day(-400),'Hired','departmentId','Finance'),
   create('AC003',day(-410),'Transfer','departmentId','Operations'),
   create('AC003',day(-30),'Transfer','departmentId','Operations'),
  ]);
  const missing=employeeOf(checked.preview,'AC002'),early=employeeOf(checked.preview,'AC003');
  expect(missing.fingerprint).toBeNull();
  expect(missing.replace).toMatchObject({removed:0,hire:null,blocked:{reason:'refused',detail:'movement_replace_hire_required'}});
  expect(missing.rows.flatMap(row=>row.errors)).toEqual(['movement_replace_hire_required']);
  expect(early.fingerprint).toBeNull();
  expect(early.rows.map(row=>[row.effectiveDate,row.errors])).toEqual(expect.arrayContaining([[day(-410),['movement_replace_before_hire:'+day(-400)]],[day(-30),['employee_sequence_invalid']]]));
  expect(keysOf(checked.preview)).toEqual([]);
  expect(await eventsOf(ac2,HIRE_CORRECTED_EVENT)).toEqual([]);
  expect(await liveDates(ac2)).toEqual([['transfer',day(-300)]]);

  // Board 3d0e6c77 — without the tick a Hired row now corrects the first hire, removing nothing (no replace summary).
  const plain=await upload([create('AC001',day(-400),'Hired','departmentId','Operations'),create('AC001',day(-30),'Transfer','departmentId','Finance')],false);
  const corrected=employeeOf(plain.preview,'AC001');
  expect(plain.preview.replaceHistory).toBeUndefined();
  expect(corrected.fingerprint,JSON.stringify(corrected.rows.flatMap(row=>row.errors))).toBeTruthy();
  expect(corrected.replace).toBeUndefined();
  expect(corrected.rows.find(row=>row.eventType==='hired')).toMatchObject({status:'valid',errors:[]});
 },120_000);

 it('a statutory-country change or a second Hired row refuses that employee only; the others are replaced',async()=>{
  await owner.db.insert(s.company).values({tenantId:b.tenantId,legalName:'Fictional Singapore Pte Ltd',companyLabel:'SGCO',country:'SG',registrationNo:'202001000009'});
  for(const id of [ac1,ac2,ac3])await createMovementEvent(a,{employmentId:id,kind:'transfer',effectiveDate:day(-300),departmentId:b.deptB});
  const checked=await upload([
   create('AC001',day(-400),'Hired','companyId','SGCO'),
   create('AC002',day(-400),'Hired','departmentId','Operations'),
   create('AC002',day(-399),'Hired','departmentId','Finance'),
   create('AC003',day(-400),'Hired','departmentId','Finance'),
   create('AC003',day(-30),'Transfer','departmentId','Finance'),
  ]);
  const [one,two,three]=['AC001','AC002','AC003'].map(code=>employeeOf(checked.preview,code));
  expect(one.fingerprint).toBeNull();
  expect(one.replace).toMatchObject({removed:0,blocked:{reason:'refused',detail:expect.stringMatching(/^movement_hire_refused:.*statutory country/)}});
  expect(two.fingerprint).toBeNull();
  expect(two.replace?.blocked).toEqual({reason:'refused',detail:'movement_hire_duplicate'});
  expect(three.fingerprint).toBeTruthy();
  expect(keysOf(checked.preview)).toEqual([three.key]);
  const result=await confirm(checked,{confirmReplace:'REPLACE'});
  expect(result.failed).toBe(0);
  for(const id of [ac1,ac2])expect(await liveDates(id)).toEqual([['transfer',day(-300)]]);
  expect(await eventsOf(ac1,HIRE_CORRECTED_EVENT)).toEqual([]);
  expect(await liveDates(ac3)).toEqual([['transfer',day(-30)]]);
 },120_000);

 it('an employee whose period starts with Rehired is excluded with the reason and unchanged',async()=>{
  const old=await hire('RH001');
  await createMovementEvent(a,{employmentId:old,kind:'termination',effectiveDate:day(-30),endDate:day(-30),terminationReasonCode:'resignation',resignationDate:day(-30)});
  const back=await rehireEmployment(a,{fromEmploymentId:old,effectiveDate:day(-5),employeeIdMode:'manual',employeeCode:'RH002',companyId:b.companyId,departmentId:b.deptB,positionId:b.positionId,employmentType:'full_time',basicSalary:5200,currency:'MYR',remarks:'Fictional returning employee'});
  await createMovementEvent(a,{employmentId:ac1,kind:'transfer',effectiveDate:day(-300),departmentId:b.deptB});
  const rows=async(id:string)=>(await movementHistory(a,id)).map(row=>[row.id,!!row.reversed]);
  const rehiredBefore=await rows(back.employmentId),oldBefore=await rows(old);
  const checked=await upload([create('RH002',day(-1),'Transfer','departmentId','Finance'),create('AC001',day(-400),'Hired','departmentId','Finance'),create('AC001',day(-30),'Transfer','departmentId','Finance')]);
  const rehired=employeeOf(checked.preview,'RH002');
  expect(rehired.fingerprint).toBeNull();
  expect(rehired.replace?.blocked).toMatchObject({reason:'rehired',kind:'rehire',effectiveDate:day(-5)});
  expect(rehired.rows.flatMap(row=>row.errors)).toEqual(['movement_replace_blocked_rehired']);
  expect((await confirm(checked,{confirmReplace:'REPLACE'})).failed).toBe(0);
  expect(await rows(back.employmentId)).toEqual(rehiredBefore);
  expect(await rows(old)).toEqual(oldBefore);
  expect(await liveDates(ac1)).toEqual([['transfer',day(-30)]]);
 },120_000);

 it('a payroll month closed after the check refuses that employee at save without the confirmation, its removal and hire correction rolled back',async()=>{
  for(const id of [ac1,ac2])await createMovementEvent(a,{employmentId:id,kind:'transfer',effectiveDate:day(-300),departmentId:b.deptB});
  const checked=await upload([create('AC001',day(-400),'Hired','basicSalary','3300'),create('AC002',day(-400),'Hired','departmentId','Finance'),create('AC002',day(-30),'Transfer','departmentId','Finance')]);
  expect(keysOf(checked.preview)).toHaveLength(2);
  expect(employeeOf(checked.preview,'AC001').replace?.closedPayrollPeriods).toEqual([]);
  // After the check, payroll closes a month that AC001's rolled-back transfer and corrected hire salary both reach.
  const period=day(-200).slice(0,7);await closedPayrollFor(ac1,period);
  const result=await confirm(checked,{confirmReplace:'REPLACE'});
  expect(result.failed).toBe(1);
  const failed=result.employees.find(e=>e.employeeCode==='AC001')!;
  expect(failed.rows.flatMap(row=>row.errors)).toEqual(['closed_payroll_acknowledgement_required:'+period]);
  expect(await liveDates(ac1)).toEqual([['transfer',day(-300)]]);
  expect(await state(ac1)).toMatchObject({departmentId:b.deptB,basicSalary:'3000.00'});
  expect(await eventsOf(ac1,MOVEMENT_HISTORY_REPLACED_EVENT)).toEqual([]);
  expect(await eventsOf(ac1,HIRE_CORRECTED_EVENT)).toEqual([]);
  expect(await eventsOf(ac1,'employment.movement.reversed')).toEqual([]);
  expect(await liveDates(ac2)).toEqual([['transfer',day(-30)]]);
  expect(await eventsOf(ac2,MOVEMENT_HISTORY_REPLACED_EVENT)).toHaveLength(1);
 },120_000);

 it('asks for the closed-payroll confirmation and leaves closed payslips as issued',async()=>{
  await createMovementEvent(a,{employmentId:ac1,kind:'transfer',effectiveDate:day(-300),departmentId:b.deptB});
  const period=day(-200).slice(0,7);await closedPayrollFor(ac1,period);
  const slips=()=>owner.db.select().from(s.payslip).where(eq(s.payslip.employmentId,ac1));
  const issued=await slips();expect(issued).toHaveLength(1);
  const checked=await upload([create('AC001',day(-400),'Hired','departmentId','Finance'),create('AC001',day(-30),'Transfer','departmentId','Finance')]);
  expect(employeeOf(checked.preview,'AC001').replace?.closedPayrollPeriods).toEqual([period]);
  await expect(confirm(checked,{confirmReplace:'REPLACE'})).rejects.toThrow(/closed payroll stays as issued/);
  expect(await liveDates(ac1)).toEqual([['transfer',day(-300)]]);
  expect((await confirm(checked,{confirmReplace:'REPLACE',acknowledgeClosedPayroll:true})).failed).toBe(0);
  expect(await slips()).toEqual(issued);
  expect(await liveDates(ac1)).toEqual([['transfer',day(-30)]]);
  const rollback=(await eventsOf(ac1,'employment.movement.reversed')).at(-1)!;
  expect(rollback.payload).toMatchObject({closedPayrollPeriods:[period],closedPayrollProtected:true});
  expect((await eventsOf(ac1,MOVEMENT_HISTORY_REPLACED_EVENT))[0].payload).toMatchObject({closedPayrollPeriods:[period],closedPayrollProtected:true});
 },120_000);

 it('recalculates leave with the hire_corrected trigger when the Hired row moves the hire department',async()=>{
  const finance=await createEntitlementTemplate(a,{leaveTypeId:b.annualLeaveTypeId,name:'Finance Annual',serviceBands:[{fromYears:0,toYears:null,days:8}],validFrom:'2020-01-01'});
  const operations=await createEntitlementTemplate(a,{leaveTypeId:b.annualLeaveTypeId,name:'Operations Annual',serviceBands:[{fromYears:0,toYears:null,days:16}],validFrom:'2020-01-01'});
  await createEligibilityRule(a,{name:'Finance',templateLineageId:finance.lineageId,criteria:{departmentIds:[b.deptA],employmentTypes:['full_time']},validFrom:'2020-01-01'});
  await createEligibilityRule(a,{name:'Operations',templateLineageId:operations.lineageId,criteria:{departmentIds:[b.deptB]},validFrom:'2020-01-01'});
  const start=todayInKualaLumpur().slice(0,4)+'-01-01';
  const lv=(await hireEmployee(a,{person:{fullName:'Fictional LV001',primaryEmail:'lv001@example.test'},companyId:b.companyId,departmentId:b.deptA,positionId:b.positionId,employmentType:'full_time',hiredOn:start,employeeCode:'LV001',grantLeaveTypes:[{id:b.annualLeaveTypeId,code:'ANNUAL'}]})).employmentId as string;
  const checked=await upload([create('LV001',start,'Hired','departmentId','Operations')]);
  const checkedEmployee=employeeOf(checked.preview,'LV001');
  expect(checkedEmployee.fingerprint,JSON.stringify(checkedEmployee.rows.flatMap(row=>row.errors))).toBeTruthy();
  expect(checkedEmployee.replace).toMatchObject({removed:0,withdrawn:0,hire:{changed:true}});
  expect((await confirm(checked,{confirmReplace:'REPLACE'})).failed).toBe(0);
  const audit=await owner.db.select().from(s.leaveEntitlementRecalcAudit).where(eq(s.leaveEntitlementRecalcAudit.employmentId,lv));
  expect(audit.filter(row=>row.reason==='hire_corrected').map(row=>[Number(row.previousEntitlement),Number(row.newEntitlement)])).toEqual([[8,16]]);
  expect((await eventsOf(lv,MOVEMENT_HISTORY_REPLACED_EVENT))[0].payload).toMatchObject({reversed:0,withdrawn:0,created:0});
 },120_000);

 it('a revert rolls back only the movements the import created; the replaced events and the hire correction stay',async()=>{
  await createMovementEvent(a,{employmentId:ac1,kind:'transfer',effectiveDate:day(-300),departmentId:b.deptB});
  const [old]=await live(ac1);
  const checked=await upload([create('AC001',day(-400),'Hired','positionId','Senior Executive'),create('AC001',day(-30),'Transfer','departmentId','Operations')]);
  expect((await confirm(checked,{confirmReplace:'REPLACE'})).failed).toBe(0);
  const [created]=await live(ac1);expect(created.effectiveDate).toBe(day(-30));
  const review=await previewImportRevertForAttempt(a,checked.attemptId);
  expect(review.blockers).toEqual([]);expect(review.eligible).toBe(true);
  await revertMovementByJob(a,checked.attemptId,{previewHash:review.previewHash,reason:'Fictional revert of the replace import'});
  const history=await movementHistory(a,ac1);
  expect(history.find(row=>row.id===created.id)?.reversed).toMatchObject({reason:'Fictional revert of the replace import'});
  expect(history.find(row=>row.id===old.id)).toMatchObject({replacedBy:{attemptId:checked.attemptId},reversed:{reason:`Replaced by movement import ${checked.attemptId}`}});
  expect(await live(ac1)).toEqual([]);
  expect(await eventsOf(ac1,HIRE_CORRECTED_EVENT)).toHaveLength(1);
  expect(await state(ac1)).toMatchObject({departmentId:b.deptA,positionId:seniorExec});
 },180_000);

 it('deploy order: only a check that itself removed the events leads to a replace; the save never takes the option from the request',async()=>{
  await createMovementEvent(a,{employmentId:ac1,kind:'transfer',effectiveDate:day(-300),departmentId:b.deptB});
  const rows=[create('AC001',day(-30),'Transfer','departmentId','Finance')];
  // A check without the option (as a worker without this change reads every check) seals no replace...
  const plain=await upload(rows,false);
  expect(plain.preview.replaceHistory).toBeUndefined();
  expect(employeeOf(plain.preview,'AC001').replace).toBeUndefined();
  // ...and its save never replaces, whatever the request carries.
  const forged={attemptId:plain.attemptId,previewHash:plain.previewHash,employees:keysOf(plain.preview),acknowledgeExcluded:true,resolve,confirmReplace:'REPLACE',replaceHistory:true};
  expect((await confirmMovementUpload(a,forged as Parameters<typeof confirmMovementUpload>[1])).failed).toBe(0);
  expect(await liveDates(ac1)).toEqual([['transfer',day(-300)],['transfer',day(-30)]]);
  expect(await eventsOf(ac1,MOVEMENT_HISTORY_REPLACED_EVENT)).toEqual([]);
  // The option is a strict boolean wherever it enters.
  await expect(previewMovementUpload(a,{name:'replace.csv',content:file(rows),resolve,replaceHistory:'true' as never})).rejects.toThrow('invalid_selection');
  await expect(startMovementCheckJob(a,{name:'replace.csv',content:file(rows),locale:'en',operationKey:randomUUID(),replaceHistory:'true' as never})).rejects.toThrow('invalid_selection');
  expect(()=>movementCheckReplaceHistory({replaceHistory:'yes'} as never)).toThrow('invalid_selection');
  expect(movementCheckReplaceHistory({name:'x',locale:'en'} as never)).toBe(false);
 },120_000);

 it('the background check binds the option (migration 10000); its save needs REPLACE and replaces as the synchronous one does',async()=>{
  await createMovementEvent(a,{employmentId:ac1,kind:'transfer',effectiveDate:day(-300),departmentId:b.deptB});
  const content=file([create('AC001',day(-400),'Hired','departmentId','Finance'),create('AC001',day(-30),'Transfer','departmentId','Finance')]);
  const started=await startMovementCheckJob(a,{name:'replace.csv',content,locale:'en',operationKey:randomUUID(),replaceHistory:true});
  const [admitted]=await owner.client<{shape:Record<string,string>;input:Record<string,unknown>;forged:boolean}[]>`
   select k.input_shape as shape,j.input,app.bulk_job_input_conforms(k.input_shape,k.input_max_bytes,j.input||'{"replaceHistory":"true"}'::jsonb) as forged
   from bulk_job j join bulk_job_kind k on k.kind=j.kind where j.id=${started.job.id}::uuid`;
  expect(admitted.shape.replaceHistory).toBe('boolean?');
  expect(admitted.input.replaceHistory).toBe(true);
  expect(admitted.forged).toBe(false);
  expect(await finished(started.job.id)).toBe('completed');
  const checked=(await getMovementCheckJob(a,started.job.id)).result!;
  expect(checked.preview.replaceHistory).toBe(true);
  expect(employeeOf(checked.preview,'AC001').replace).toMatchObject({removed:1,withdrawn:0,hire:{changed:false}});
  const input={attemptId:checked.attemptId,previewHash:checked.previewHash,employees:keysOf(checked.preview),acknowledgeExcluded:true,locale:'en'};
  await expect(startMovementImportJob(a,input)).rejects.toThrow(/Type REPLACE/);
  const saving=await startMovementImportJob(a,{...input,confirmReplace:'REPLACE'});
  if(!('job' in saving))throw new Error('expected a job');
  const [stored]=await owner.client<{input:Record<string,unknown>}[]>`select input from bulk_job where id=${saving.job.id}::uuid`;
  expect(stored.input).not.toHaveProperty('confirmReplace');expect(stored.input).not.toHaveProperty('replaceHistory');
  expect(await finished(saving.job.id)).toBe('completed');
  const history=await movementHistory(a,ac1);
  expect(history.filter(row=>row.replacedBy).map(row=>row.replacedBy!.attemptId)).toEqual([checked.attemptId]);
  expect(await liveDates(ac1)).toEqual([['transfer',day(-30)]]);
 },180_000);
});

describe('Movement import replace: Contract Personnel posting',()=>{
 it('an employee whose history holds a Contract posting is excluded with the reason and unchanged',async()=>{
  const f=await contractPostingFixture({payChanges:false});const p=await releaseContractPosting(f);
  await approveAppliedContractPosting(f.approver,{id:p.id,revision:p.revision});
  await owner.db.update(s.company).set({companyLabel:'ACME'}).where(eq(s.company.id,f.b.companyId));
  const [row]=await owner.db.select({code:s.employment.employeeCode}).from(s.employment).where(eq(s.employment.id,f.employee.employmentId));
  const code=row.code??'CP001';
  if(!row.code)await owner.db.update(s.employment).set({employeeCode:code}).where(eq(s.employment.id,f.employee.employmentId));
  const ids=async()=>(await movementHistory(f.admin,f.employee.employmentId)).map(entry=>[entry.id,!!entry.reversed]);
  const before=await ids();
  const checked=await previewMovementUpload(f.admin,{name:'replace.csv',content:file([create(code,day(-1),'Transfer','departmentId','Operations')]),resolve,replaceHistory:true});
  const employee=employeeOf(checked.preview,code);
  expect(employee.fingerprint).toBeNull();
  expect(employee.replace?.blocked).toMatchObject({reason:'contractPosting'});
  expect(employee.rows.flatMap(entry=>entry.errors)).toEqual(['movement_replace_blocked_contractPosting']);
  expect(await ids()).toEqual(before);
 },300_000);
});
