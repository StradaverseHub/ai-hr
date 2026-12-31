/** Board 9f9e4adb — with no deduction saved, payslips, totals, transaction lists and the number of database queries are what they were
 * before the setting existed.
 *
 * This file and its fixture import nothing the change added, so the same two files run on the code before it (73eed376c8). May 2026
 * is paid for a manager and seven employees who are late, leave early, are absent, are on leave, are paid by the hour and by the day, have a policy
 * that deducts absence days, and have a line that HR entered. It then
 *  - compares every payslip and every transaction with literals, and the queries of each step with the counts of the code before; and
 *  - prints one digest over every column of every payslip, ledger row, run, history row and payroll event, with ids, hashes and
 *    moments replaced (`DEDUCTION_OFF {json}`). The digest is the same before and after the change.
 * All names are invented. */
import {createHash} from 'node:crypto';
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({headers:async()=>new Headers({'x-pathname':'/payroll/transactions/individual'}),cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false,set:()=>undefined})}));
vi.mock('next-intl/server',async importOriginal=>({...await importOriginal<typeof import('next-intl/server')>(),getTranslations:async()=>(key:string)=>key,getLocale:async()=>'en'}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import type {SessionContext} from '../db/client';
import * as s from '../db/schema';
import {fetchEmployeeTxnPanelAction} from '../app/payroll/transactions/individual/actions';
import {decideLeave,requestLeave} from '../core/leave';
import {setLeaveApprovalPolicy} from '../core/leave-approval-policy';
import {setReportingLine} from '../core/org';
import {createIndividualTxnsBulk} from '../core/payroll-individual-txn';
import {listIndividualTxnsAcross} from '../core/payroll-view';
import {todayInKualaLumpur} from '../lib/hr-date';
import {assignPolicy,closeBatch,createPolicy,generatePayslips} from '../packs/payroll/service';
import {closeAll,createAppUser,harnessSnapshot,migrateTestDb,owner} from './harness';
import {PERIOD,again,approvedLeave,clocked,daysItem,deductionBase,group,may,minutesItem,openRun,present,slip,worker,type Deductions} from './helpers/attendance-deduction-fixture';
import {observeStatements} from './helpers/statement-observer';

/** What the code before the change (73eed376c8) paid, listed and asked: its own output for this file. Pay is basic salary, gross pay,
 * total deductions and net pay. */
const LISTED={id:'id',employmentId:'keyed',employeeName:'Fictional keyed',employeeCode:'EMP-0007',companyId:'company',company:'Acme Sdn Bhd',payPeriod:'2026-05',runType:'regular',runSeq:1,batchCycleId:null,batchCycleName:null,batchCycleCode:null,intendedCycleId:null,
 intendedCycleName:null,intendedCycleCode:null,batchStatus:'processed',kind:'deduction',notes:null,source:null,createdOn:'today',createdById:'id',createdBy:null,changedAt:'moment',payslipCalculatedAt:'moment',batchNeedsRecalcForEmployment:false,reprocessRequired:false};
const BEFORE={
 pay:{clocking:['5000.00','5000.00','584.65','4415.35'],
  absent:['5000.00','5000.00','584.65','4415.35'],
  policy:['5000.00','5000.00','728.24','4271.76'],
  hourly:['4468.75','4468.75','524.15','3944.60'],
  daily:['4200.00','4200.00','491.05','3708.95'],
  leave:['5000.00','5000.00','728.24','4271.76'],
  keyed:['5000.00','5000.00','702.15','4297.85']},
 list:[{...LISTED,componentId:'item late',componentCode:'LATE',componentName:'Fictional Late and Early Out',txnDate:'2026-05-04',amount:'17.50',quantity:'35.00',unit:'minutes'},
  {...LISTED,componentId:'item absent',componentCode:'ABSD',componentName:'Fictional Absent',txnDate:'2026-05-06',amount:'100.00',quantity:'1.00',unit:'days'}],
 panel:{rows:2,totals:{count:2,total:'117.50',pendingCount:0,pendingTotal:'0.00',processedCount:2,processedTotal:'117.50',reprocessCount:0,reprocessTotal:'0.00'}},
 // db45b286 — two more in each processing than the code before 9f9e4adb: the pay item list, for the ORP totals.
 queries:{process:186,'process again':197,'approve leave':24,list:3,panel:9,close:47}};

let f:Deductions;
beforeAll(async()=>{await migrateTestDb();f=await deductionBase();state.session={...f.ctx,grants:[{role:'hr_admin',companyId:null}]};},180_000);
afterAll(closeAll);

const UUID=/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const plain=(value:unknown,names:ReadonlyMap<string,string>)=>JSON.stringify(value).replace(UUID,id=>names.get(id.toLowerCase())??'id').replace(/\b[0-9a-f]{64}\b/g,'hash').replace(/\b[0-9a-f]{32}\b/g,'hash')
 .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}(?::?\d{2})?)?/g,'moment').replaceAll(todayInKualaLumpur(),'today');

/** The same row with every list in one order: history rows and events list employees in the order the database gave them. */
const inOrder=(value:unknown):unknown=>Array.isArray(value)?value.map(inOrder).sort((a,b)=>JSON.stringify(a)<JSON.stringify(b)?-1:1)
 :value&&typeof value==='object'?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a<b?-1:1).map(([key,part])=>[key,inOrder(part)])):value;

describe('9f9e4adb · without a saved deduction nothing changes',()=>{
 it('payslips, transactions, events and the queries of each step are those of the code before it',async()=>{
  const names=new Map<string,string>(),named=(id:string,name:string)=>{names.set(id.toLowerCase(),name);return id;};
  named(f.b.companyId,'company');named(f.b.tenantId,'tenant');
  const late=named(await minutesItem(f),'item late'),days=named(await daysItem(f),'item absent'),ruleId=named(await group(f,'Fictional group',{late:5,early:5}),'group');
  const hire=async(name:string,more:Partial<Parameters<typeof worker>[1]>={})=>{const hired=await worker(f,{ruleId,name:'Fictional '+name,...more});named(hired.employmentId,name);named(hired.personId,name+' person');return hired;};
  const clocking=await hire('late'),absent=await hire('absent'),policy=await hire('policy'),hourly=await hire('hourly',{payMode:'hourly'}),daily=await hire('daily',{payMode:'daily'}),leave=await hire('leave'),keyed=await hire('keyed');
  const people=Object.fromEntries(Object.entries({clocking,absent,policy,hourly,daily,leave,keyed}).map(([key,hired])=>[key,hired.employmentId]));
  for(const id of [clocking,policy,hourly,daily,leave,keyed].map(hired=>hired.employmentId)){await clocked(f,id,may(4),'09:35','18:00');await clocked(f,id,may(5),'09:00','17:20');}
  for(const id of Object.values(people))await present(f,id,{except:[may(4),may(5),may(6)]});
  const deducting=await createPolicy(f.ctx,{companyId:f.b.companyId,name:'Fictional absence policy',policyType:'monthly',config:{leave:{deductAbsentDays:true}}});await assignPolicy(f.ctx,{employmentId:policy.employmentId,policyId:deducting.id});
  await approvedLeave(f,leave.employmentId,{from:may(4),type:'half_day_am'});await approvedLeave(f,leave.employmentId,{from:may(6),type:'full_day',paid:false});
  // A manager who decides leave after the month was processed.
  const boss=await hire('manager');
  const as=async(personId:string,role:'employee'|'manager'):Promise<SessionContext>=>({tenantId:f.b.tenantId,userId:await createAppUser(f.b.tenantId,personId,role),personId,roles:[role],entitlements:harnessSnapshot(f.b.tenantId)});
  const manager=await as(boss.personId,'manager'),applicant=await as(clocking.personId,'employee');
  await setReportingLine(f.ctx,{subordinateEmploymentId:clocking.employmentId,managerEmploymentId:boss.employmentId,lineType:'administrative',validFrom:'2026-01-01'});await setLeaveApprovalPolicy(f.ctx,{companyId:f.b.companyId,levels:['direct_manager']});
  const [type]=await owner.db.insert(s.leaveType).values({tenantId:f.b.tenantId,code:'ASKED',name:'Fictional asked leave',paid:true,counting:'working_days',allowNegativeBalance:true,maxNegativeBalance:'30'}).returning({id:s.leaveType.id});
  const {leaveRequestId}=await requestLeave(applicant,{employmentId:clocking.employmentId,leaveTypeId:type.id,startDate:may(6),endDate:may(6),today:'2026-04-10'});

  const batchId=named(await openRun(f),'run');
  await createIndividualTxnsBulk(f.ctx,{batchId,employmentIds:[keyed.employmentId],rows:[{kind:'deduction',componentId:late,txnDate:may(4),amount:0,quantity:35,unit:'minutes',calculationMethod:'formula'},{kind:'deduction',componentId:days,txnDate:may(6),amount:100,quantity:1,unit:'days'}]});
  const queries:Record<string,number>={};
  const step=async<T,>(name:string,work:()=>Promise<T>)=>{const seen=await observeStatements(work);queries[name]=seen.statements.length;return seen.result;};
  await step('process',()=>generatePayslips(f.ctx,{batchId}));
  await step('process again',()=>again(f,batchId,Object.values(people)));
  await step('approve leave',()=>decideLeave(manager,{leaveRequestId,decision:'approved'}));
  const list=await step('list',()=>listIndividualTxnsAcross(f.ctx,{companyIds:[f.b.companyId],year:2026,month:5}));
  const panel=await step('panel',()=>fetchEmployeeTxnPanelAction({employmentId:keyed.employmentId,companyId:f.b.companyId,payPeriod:PERIOD}));
  await step('close',()=>closeBatch(f.ctx,{batchId}));

  const pay=Object.fromEntries(await Promise.all(Object.entries(people).map(async([key,id])=>{const row=await slip(batchId,id);return [key,[row.basicSalary,row.grossPay,row.totalDeductions,row.netPay]] as const;})));
  const summary={pay,list:JSON.parse(plain(list,names)) as unknown,
   panel:{rows:panel.rows.length,totals:panel.totals},queries};
  const tables=['payslip','payroll_batch','payroll_batch_component','payroll_status_history','payroll_employee_result_history','payroll_input','payroll_individual_txn','pay_formula_evaluation','payroll_run_outstanding','payroll_recalc_pending'];
  const rowsOf=async(table:string,where='')=>(await owner.client.unsafe<{row:unknown}[]>(`select to_jsonb(t) as row from ${table} t ${where}`)).map(row=>plain(row.row,names)).sort();
  const everything:Record<string,string|string[]>={list:plain(list,names),panel:plain(panel,names),events:await rowsOf('domain_event',"where t.aggregate_type like 'payroll%' or t.aggregate_type like 'payslip%'")};
  for(const table of tables)everything[table]=await rowsOf(table);
  for(const lists of ['events','payroll_status_history','payroll_employee_result_history'])everything[lists]=(everything[lists] as string[]).map(row=>JSON.stringify(inOrder(JSON.parse(row)))).sort();
  const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
  console.log('DEDUCTION_OFF '+JSON.stringify({day:todayInKualaLumpur(),digest:digest(everything),digests:Object.fromEntries(Object.entries(everything).map(([key,value])=>[key,`${Array.isArray(value)?value.length:1}:${digest(value).slice(0,16)}`]))}));
  console.log('DEDUCTION_OFF_SUMMARY '+JSON.stringify(summary));
  expect(everything.payslip).toHaveLength(8);expect(everything.payroll_individual_txn).toHaveLength(2);
  expect(await owner.db.select({id:s.payrollIndividualTxn.id}).from(s.payrollIndividualTxn).where(eq(s.payrollIndividualTxn.source,'attendance'))).toEqual([]);
  expect(JSON.parse(JSON.stringify(summary))).toEqual(BEFORE);
 },300_000);
});
