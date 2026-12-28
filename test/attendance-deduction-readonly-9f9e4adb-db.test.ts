/** Board 9f9e4adb (D4) — a line that payroll wrote from attendance is changed by payroll alone: not by an edit, a delete, a bulk
 * entry or the reversal of an import, whoever asks and from whichever screen. It goes when the payslip it was made for goes.
 * And who may read the dates behind it. Everything here is invented. */
import {randomUUID} from 'node:crypto';
import {and,eq} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({headers:async()=>new Headers({'x-pathname':'/payroll/transactions/individual'}),cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false,set:()=>undefined})}));
vi.mock('next/cache',async importOriginal=>({...await importOriginal<typeof import('next/cache')>(),revalidatePath:vi.fn()}));
vi.mock('next-intl/server',async importOriginal=>({...await importOriginal<typeof import('next-intl/server')>(),getTranslations:async()=>(key:string)=>key,getLocale:async()=>'en'}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {createIndividualTxnsBulk,deleteImportedIndividualTxnsTx,deleteIndividualTxn,getIndividualTxn,updateIndividualTxn} from '../core/payroll-individual-txn';
import {attendanceDeductionLines,closeBatch,deleteDraftBatch,generatePayslips,removeEmployeePayroll,resetProcessedBatch} from '../packs/payroll/service';
import {deleteIndividualTxnAction,fetchEmployeeTxnPanelAction} from '../app/payroll/transactions/individual/actions';
import {closeAll,createAppUser,entitledCtx,migrateTestDb,owner,setModule,setSetting} from './harness';
import {PERIOD,clocked,daysItem,deductionBase,group,lines,may,minutesItem,present,processed,savedSetting,worker,type Deductions} from './helpers/attendance-deduction-fixture';

let f:Deductions,late:string,days:string,id:string,other:string,run:string;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{
 f=await deductionBase();await setSetting(f.b.tenantId,'payroll.reset_enabled',true);f.ctx=await entitledCtx(f.b);state.session=f.ctx;late=await minutesItem(f);days=await daysItem(f);
 const ruleId=await group(f,'Fictional group');await savedSetting(f,{ruleId,from:may(1),minutes:late,absent:days});
 id=(await worker(f,{ruleId,name:'Fictional read only'})).employmentId;other=(await worker(f,{ruleId,name:'Fictional colleague'})).employmentId;
 for(const one of [id,other]){await clocked(f,one,may(4),'09:15','18:00');await present(f,one,{except:[may(4),may(5)]});}
 run=await processed(f);
},120_000);
const rows=(employmentId=id)=>owner.db.select().from(s.payrollIndividualTxn).where(and(eq(s.payrollIndividualTxn.employmentId,employmentId),eq(s.payrollIndividualTxn.source,'attendance')));
const readOnly={name:'AttendanceLineReadOnlyError'};

describe('9f9e4adb · attendance lines are read-only',()=>{
 it('an edit and a delete are refused, on an open run and on a closed one, and the screen is told so',async()=>{
  const before=await rows();expect(before).toHaveLength(2);
  for(const row of before){
   await expect(updateIndividualTxn(f.ctx,{id:row.id,amount:1})).rejects.toMatchObject(readOnly);await expect(updateIndividualTxn(f.ctx,{id:row.id,notes:'Fictional note'})).rejects.toMatchObject(readOnly);
   await expect(deleteIndividualTxn(f.ctx,{id:row.id})).rejects.toMatchObject(readOnly);expect(await getIndividualTxn(f.ctx,{id:row.id})).toMatchObject({editable:false});
  }
  await closeBatch(f.ctx,{batchId:run});await expect(deleteIndividualTxn(f.ctx,{id:before[0].id})).rejects.toThrow();expect(await rows()).toEqual(before);
 },120_000);

 it('nobody else can write one: a bulk entry that claims to be one is refused, and so is taking one back as an import',async()=>{
  const before=await rows();
  for(const sourceRef of ['deduction:late_early','deduction:absent'])await expect(createIndividualTxnsBulk(f.ctx,{companyId:f.b.companyId,payPeriod:'2026-06',employmentIds:[id],rows:[{kind:'deduction',componentId:late,txnDate:'2026-06-04',amount:5,source:'attendance',sourceRef}]})).rejects.toMatchObject(readOnly);
  await expect(withTenant(f.ctx,tx=>deleteImportedIndividualTxnsTx(tx,f.ctx,before))).rejects.toMatchObject(readOnly);expect(await rows()).toEqual(before);
 },120_000);

 it('the screen of the employee shows them as attendance lines that cannot be changed, and a forged delete answers with the reason',async()=>{
  // An administration screen shows the companies the signed-in role was given for.
  state.session={...f.ctx,grants:[{role:'hr_admin',companyId:null}]};
  const panel=await fetchEmployeeTxnPanelAction({employmentId:id,companyId:f.b.companyId,payPeriod:PERIOD});
  expect(panel.rows.map(row=>[row.source,row.editable,row.attendanceDeduction?.kind,row.attendanceDeduction?.days.map(day=>[day.date,day.counted])]).sort((a,b)=>String(a[2]).localeCompare(String(b[2])))).toEqual([
   ['attendance',false,'absent',[[may(5),1]]],['attendance',false,'late_early',[[may(4),15]]]]);
  const before=await rows();expect(await deleteIndividualTxnAction({id:before[0].id})).toEqual({ok:false,error:'attendanceLineReadOnly'});expect(await rows()).toEqual(before);
 },120_000);

 it('the opened line has the dates, the minutes and what was left out',async()=>{
  const [line]=(await rows()).filter(row=>row.sourceRef==='deduction:late_early'),facts=await attendanceDeductionLines(f.ctx,[line.id]);
  expect(facts[line.id]).toMatchObject({kind:'late_early',days:[{date:may(4),lateIn:15,leaveMinutes:0,overtimeOffset:0,exempted:false,counted:15}]});
 },120_000);
});

describe('9f9e4adb · who reads the dates behind a line',()=>{
 it('payroll administrators of the company; a manager, the employee and another company read nothing',async()=>{
  const ids=(await rows()).map(row=>row.id);expect(Object.keys(await attendanceDeductionLines(f.ctx,ids)).sort()).toEqual([...ids].sort());
  const [employee]=await owner.db.select({personId:s.employment.personId}).from(s.employment).where(eq(s.employment.id,id));
  const [elsewhere]=await owner.db.insert(s.company).values({tenantId:f.b.tenantId,legalName:'Fictional elsewhere'}).returning({id:s.company.id});
  const [partner]=await owner.db.insert(s.appUser).values({tenantId:f.b.tenantId,workosUserId:randomUUID()}).returning({id:s.appUser.id});await owner.db.insert(s.roleAssignment).values({tenantId:f.b.tenantId,appUserId:partner.id,companyId:elsewhere.id,role:'payroll_partner'});
  const readers:SessionContext[]=[
   {...f.ctx,userId:await createAppUser(f.b.tenantId,null,'manager'),roles:['manager'],grants:[{role:'manager',companyId:null}]},
   {...f.ctx,userId:await createAppUser(f.b.tenantId,employee.personId,'employee'),personId:employee.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]},
   {...f.ctx,userId:partner.id,roles:['payroll_partner'],grants:[{role:'payroll_partner',companyId:elsewhere.id}]}];
  for(const reader of readers){
   expect(await withTenant(reader,tx=>tx.select().from(s.payrollAttendanceDeductionDay))).toEqual([]);
   expect(await attendanceDeductionLines(reader,ids).catch(()=>({}))).toEqual({});
  }
 },120_000);
});

describe('9f9e4adb · the line goes with its payslip',()=>{
 const reasons=async()=>(await owner.db.select({payload:s.domainEvent.payload}).from(s.domainEvent).where(and(eq(s.domainEvent.tenantId,f.b.tenantId),eq(s.domainEvent.eventType,'payroll.individual-txn.deleted')))).map(row=>(row.payload as {reason?:string}).reason);
 const manual=async()=>(await createIndividualTxnsBulk(f.ctx,{batchId:run,employmentIds:[id],rows:[{kind:'deduction',componentId:late,txnDate:may(6),amount:0,quantity:10,unit:'minutes',calculationMethod:'formula'}]})).ids[0];
 const kept=async(txnId:string)=>(await owner.db.select({id:s.payrollIndividualTxn.id,amount:s.payrollIndividualTxn.amount}).from(s.payrollIndividualTxn).where(eq(s.payrollIndividualTxn.id,txnId)));

 it('an employee taken off a run loses theirs and nobody else does; back on the run they get the same again',async()=>{
  const entered=await manual(),before=await lines(id),colleague=await rows(other);
  await setModule(f.b.tenantId,'multi_cycle_payroll','active');f.ctx=await entitledCtx(f.b);
  await removeEmployeePayroll(f.ctx,{batchId:run,employmentIds:[id],reason:'Fictional removal'});
  expect(await rows()).toEqual([]);expect(await owner.db.select().from(s.payrollAttendanceDeductionDay).where(eq(s.payrollAttendanceDeductionDay.employmentId,id))).toEqual([]);
  expect(await rows(other)).toEqual(colleague);expect(await reasons()).toEqual(['payroll-employee-removed','payroll-employee-removed']);expect(await kept(entered)).toEqual([{id:entered,amount:'5.00'}]);
  await generatePayslips(f.ctx,{batchId:run,reprocessSubset:{employmentIds:[id],reason:'Fictional return'}});expect(await lines(id)).toEqual(before);
 },180_000);

 it('a reset takes them all, and processing again writes them again; deleting the draft leaves none behind',async()=>{
  const entered=await manual(),before=[await lines(id),await lines(other)];
  await resetProcessedBatch(f.ctx,{batchId:run,reason:'Fictional reset'});expect([...await rows(),...await rows(other)]).toEqual([]);expect(await reasons()).toEqual(Array(4).fill('payroll-reset'));expect(await kept(entered)).toHaveLength(1);
  await generatePayslips(f.ctx,{batchId:run});expect([await lines(id),await lines(other)]).toEqual(before);
  await resetProcessedBatch(f.ctx,{batchId:run,reason:'Fictional reset'});await deleteDraftBatch(f.ctx,{batchId:run});
  expect(await owner.db.select().from(s.payrollAttendanceDeductionDay)).toEqual([]);expect([...await rows(),...await rows(other)]).toEqual([]);expect(await kept(entered)).toHaveLength(1);
 },180_000);
});
