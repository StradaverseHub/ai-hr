/**
 * The Payroll pack's tool contracts (AI-native rebuild, phase 1 slice P1-3 — docs/adr/2026-12-14-ai-native-rebuild.md).
 *
 * Eight reads and one change, declared as packs/leave/tools.ts is: every read ends in one call to the facade's own
 * export as the caller, and the change runs only through the checkpoint, by its steps in ./changes.ts.
 *
 * The payroll engine is the only thing that calculates money, and a person calculates, approves and closes a run. No
 * contract here returns an amount to a model: an amount is declared `never`, so it stays on the person's own screen.
 * Everything not contracted is pending or listed by name in ./tool-internal.ts.
 *
 * Server-only, like `./service`; packs/register-tools.ts is the one importer. Coverage:
 * test/tool-contract-pack-drift.test.ts with test/tool-contract-coverage/payroll-*.json.
 */
import {z} from 'zod';
import {HomeAccessError,requireSelectedOwnHomeEmploymentId} from '../../core/employee-home';
import {payrollAdminCompanies} from '../../core/read';
import {defineTool,registerPackTools,type ToolContract,type ToolField} from '../../core/tool-contract';
import type {DisclosureClass,FieldType} from '../../core/semantic-model/types';
import type {SessionContext} from '../../db/client';
import {START_RUN_STEPS} from './changes';
import {
 createBatch,listBatches,listSkippedEmployees,listTaxHeldEmployees,listUnattachedTxnSummary,payrollReadiness,payrollRunOutstandingCounts,
 preProcessAdvisory,readOwnNextPayrollPaymentDate,
} from './service';
import {PAYROLL_TOOL_INTERNAL} from './tool-internal';

const f=(name:string,type:FieldType,disclosure:DisclosureClass,meaning:string,extra:Partial<Pick<ToolField,'values'|'of'>>={}):ToolField=>
 ({name,type,disclosure,meaning,...extra});
const id=z.guid(),period=z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/);
const COMPANIES_MAX=50,RUNS_MAX=50;
const STATUSES=['draft','processing','processed','closed'] as const;
const runIds=z.strictObject({runIds:z.array(id).min(1).max(RUNS_MAX)});
/** The caller does not run payroll for every company they asked about. Without this, row security would answer "nothing
 * there", which reads as a company that is not set up. */
class PayrollCompanyRefused extends Error{constructor(){super('Payroll is not available for this company.');this.name='PayrollCompanyRefused';}}
const companyRefusal={code:'company_not_authorised',when:(error:unknown)=>error instanceof PayrollCompanyRefused};
async function payrollCompanies(ctx:SessionContext,asked:readonly string[]){
 const allowed=new Set((await payrollAdminCompanies(ctx)).map(company=>company.id)),wanted=[...new Set(asked.map(value=>value.toLowerCase()))];
 if(!wanted.every(value=>allowed.has(value)))throw new PayrollCompanyRefused();
 return wanted;
}
const who=[f('employmentId','id','never','Record id of the employment.'),f('name','name','minimum','The employee.'),f('employeeCode','code','never','Employee code.')];

const nextPayday=defineTool({
 name:'payroll.own_next_payday',pack:'payroll',effect:'read',
 purpose:'The caller\'s own next recorded pay date under one of their employments, or none when no calculated run includes them yet. No amount.',
 owner:'packs/payroll/service.ts#readOwnNextPayrollPaymentDate',ownerFunction:readOwnNextPayrollPaymentDate,
 input:z.strictObject({employmentId:id}),
 call:async(owner,ctx,input)=>({paymentDate:await owner(ctx,await requireSelectedOwnHomeEmploymentId(ctx,input.employmentId.toLowerCase()))}),
 output:{shape:'object',audience:'self',fields:[f('paymentDate','date','minimum','The next pay date, or none.')]},
 refusals:[{code:'subject_not_authorised',when:error=>error instanceof HomeAccessError}],
});

const readiness=defineTool({
 name:'payroll.readiness',pack:'payroll',effect:'read',
 purpose:'Whether one company is ready to run payroll for a month: each set-up check as ready, a warning or a blocker.',
 owner:'packs/payroll/service.ts#payrollReadiness',ownerFunction:payrollReadiness,
 input:z.strictObject({companyId:id,payPeriod:period}),
 call:async(owner,ctx,input)=>{
  const [companyId]=await payrollCompanies(ctx,[input.companyId]),read=await owner(ctx,{companyId,payPeriod:input.payPeriod});
  return {ready:read.ready,blockers:read.blockers,warnings:read.warnings,checks:read.checks.map(({key,status,href})=>({key,status,href}))};
 },
 output:{shape:'object',audience:'admin',fields:[
  f('ready','boolean','full','Whether nothing blocks the run.'),f('blockers','integer','full','How many checks block it.'),f('warnings','integer','full','How many checks warn.'),
  f('checks','list','full','Each check.',{of:[
   f('key','enum','full','What is checked.',{values:['masterData','payrollItems','statutoryConfig','payrollCycle','defaultCycle','payrollSchedule','payrollPolicy','payModes','transactions']}),
   f('status','enum','full','How it stands.',{values:['ok','warning','blocker']}),f('href','text','never','The page that fixes it.')]})]},
 refusals:[companyRefusal],
});

const runs=defineTool({
 name:'payroll.runs',pack:'payroll',effect:'read',
 purpose:'The payroll runs of one month in the caller\'s companies, with each run\'s type, status, number of employees and pay date. No amounts.',
 owner:'packs/payroll/service.ts#listBatches',ownerFunction:listBatches,
 input:z.strictObject({companyIds:z.array(id).min(1).max(COMPANIES_MAX),payPeriod:period}),
 call:async(owner,ctx,input)=>(await owner(ctx,await payrollCompanies(ctx,input.companyIds),input.payPeriod,undefined,'company')).map(run=>({
  id:run.id,companyId:run.companyId,company:run.company,payPeriod:run.payPeriod,runType:run.runType,cycle:run.payrollCycleName,status:run.status,
  employees:run.employeeCount,paymentDate:run.batchDate,imported:run.historyImportAttemptId!==null,needsRecalculation:run.needsRecalcAt!==null})),
 output:{shape:'list',audience:'admin',fields:[
  f('id','id','never','Record id of the run.'),f('companyId','id','never','Record id of the company.'),f('company','label','full','Company name.'),
  f('payPeriod','period','full','The month.'),f('runType','enum','full','What kind of run it is.',{values:['regular','off_cycle','bonus','adjustment']}),
  f('cycle','label','full','The payroll cycle\'s name.'),f('status','enum','full','Where the run stands.',{values:STATUSES}),
  f('employees','integer','minimum','How many employees it pays.'),f('paymentDate','date','full','The pay date.'),
  f('imported','boolean','full','Whether it is imported history.'),f('needsRecalculation','boolean','full','Whether something changed since it was calculated.')]},
 refusals:[companyRefusal],
});

const employees=(rows:readonly {employmentId:string;name:string;employeeCode:string|null}[]|undefined)=>
 (rows??[]).map(({employmentId,name,employeeCode})=>({employmentId,name,employeeCode}));
const draftChecks=defineTool({
 name:'payroll.draft_checks',pack:'payroll',effect:'read',
 purpose:'Who on one draft run still has a gap before it is calculated: no salary, a pay mode with no calculation, no statutory profile, or no bank account.',
 owner:'packs/payroll/service.ts#preProcessAdvisory',ownerFunction:preProcessAdvisory,
 input:z.strictObject({runId:id}),
 call:async(owner,ctx,input)=>{
  const read=await owner(ctx,input.runId.toLowerCase());
  return {missingSalary:employees(read.missingCompensation),unpayablePayMode:employees(read.unpayablePayMode),noRate:employees(read.zeroBasic),
   missingStatutory:employees(read.missingStatutory),missingBank:employees(read.missingBank)};
 },
 output:{shape:'object',audience:'admin',fields:[
  f('missingSalary','list','minimum','No salary record: blocks the run.',{of:who}),f('unpayablePayMode','list','minimum','A pay mode with no calculation: blocks the run.',{of:who}),
  f('noRate','list','minimum','Daily or hourly paid with no rate: blocks the run.',{of:who}),f('missingStatutory','list','minimum','No statutory profile: defaults are used.',{of:who}),
  f('missingBank','list','minimum','No bank account.',{of:who})]},
});

const runGaps=defineTool({
 name:'payroll.run_gaps',pack:'payroll',effect:'read',
 purpose:'For calculated runs: how many employees still wait to be calculated again and how many are held for a tax review.',
 owner:'packs/payroll/service.ts#payrollRunOutstandingCounts',ownerFunction:payrollRunOutstandingCounts,
 input:runIds,
 call:async(owner,ctx,input)=>[...await owner(ctx,input.runIds.map(value=>value.toLowerCase()))].map(([runId,row])=>({runId,waiting:row.count,held:row.held,known:row.known})),
 output:{shape:'list',audience:'admin',fields:[f('runId','id','never','Record id of the run.'),f('waiting','integer','minimum','Employees still to be calculated.'),
  f('held','integer','minimum','Employees held for a tax review.'),f('known','boolean','full','False when the count has not been worked out yet, so it must not be read as none.')]},
});

const skipped=defineTool({
 name:'payroll.skipped_employees',pack:'payroll',effect:'read',
 purpose:'The employees a calculated run left out, and why.',
 owner:'packs/payroll/service.ts#listSkippedEmployees',ownerFunction:listSkippedEmployees,
 input:runIds,
 call:(owner,ctx,input)=>owner(ctx,input.runIds.map(value=>value.toLowerCase())),
 output:{shape:'list',audience:'admin',fields:[f('batchId','id','never','Record id of the run.'),...who,f('reason','enum','full','Why they were left out.',
  {values:['NO_TRANSACTION_FOR_CYCLE','NO_ADDITIONAL_PAY_THIS_RUN','NOTHING_PAYABLE_THIS_PERIOD','DEDUCTION_ONLY_THIS_PERIOD','IMPORTED_HISTORY']})]},
});

const taxHolds=defineTool({
 name:'payroll.tax_holds',pack:'payroll',effect:'read',
 purpose:'The employees a run held for an income tax review, and whether each is still waiting.',
 owner:'packs/payroll/service.ts#listTaxHeldEmployees',ownerFunction:listTaxHeldEmployees,
 input:runIds,
 call:(owner,ctx,input)=>owner(ctx,input.runIds.map(value=>value.toLowerCase())),
 output:{shape:'list',audience:'admin',fields:[f('batchId','id','never','Record id of the run.'),f('companyId','id','never','Record id of the company.'),...who,
  f('period','period','full','The month whose tax record needs the review.'),f('outstanding','boolean','minimum','Whether they still wait.'),
  f('canReviewTax','boolean','full','Whether the caller may review it.'),f('reason','text','never','The tax reader\'s own words, for a tax reviewer only.')]},
});

const unpaidTransactions=defineTool({
 name:'payroll.unpaid_transactions',pack:'payroll',effect:'read',
 purpose:'Pay transactions entered for a month that no payslip has picked up yet, per employee, and whether that month\'s run has already passed them.',
 owner:'packs/payroll/service.ts#listUnattachedTxnSummary',ownerFunction:listUnattachedTxnSummary,
 input:z.strictObject({companyIds:z.array(id).min(1).max(COMPANIES_MAX),payPeriod:period}),
 call:async(owner,ctx,input)=>owner(ctx,{companyIds:await payrollCompanies(ctx,input.companyIds),year:Number(input.payPeriod.slice(0,4)),month:Number(input.payPeriod.slice(5))}),
 output:{shape:'list',audience:'admin',fields:[
  f('employmentId','id','never','Record id of the employment.'),f('employeeName','name','minimum','The employee.'),f('employeeCode','code','never','Employee code.'),
  f('companyId','id','never','Record id of the company.'),f('company','label','full','Company name.'),f('payPeriod','period','full','The month.'),
  f('count','integer','minimum','How many transactions.'),f('totalAmount','number','never','Their total, for the person\'s screen only.'),
  f('currency','code','never','The company\'s currency.'),f('oldestTxnDate','date','minimum','The oldest one.'),
  f('runState','enum','full','Where the run that will pay them stands.',{values:['none','draft','processed','closed']}),
  f('arrivedAfterProcessing','boolean','full','Whether they were entered after that run was calculated.'),f('intendedCycleName','label','full','The payroll cycle they name.')]},
 refusals:[companyRefusal],
});

// ── The one change: through the checkpoint only (./changes.ts) ───────────────────────────────────────────────

const startRun=defineTool({
 name:'payroll.start_run',pack:'payroll',effect:'change',
 purpose:'Open a month\'s first regular payroll run for a whole company, as a draft. It calculates and pays nothing: a person does that on the Payroll Process page.',
 owner:'packs/payroll/service.ts#createBatch',ownerFunction:createBatch,
 input:z.strictObject({companyId:id,payPeriod:period,paymentDate:z.iso.date().optional()}),
 revision:1,steps:START_RUN_STEPS,
 facts:{undo:{possible:true,how:'Delete the draft on the Payroll Process page before it is calculated.'},
  movesMoney:false,affects:'many',regulated:true,alwaysAPerson:null,changesControls:false,decision:false},
 output:{shape:'object',audience:'admin',fields:[f('currentStatus','enum','full','Where the run stands after the change.',{values:STATUSES})]},
});

export const PAYROLL_TOOLS:readonly ToolContract[]=Object.freeze([nextPayday,readiness,runs,draftChecks,runGaps,skipped,taxHolds,unpaidTransactions,startRun]);

registerPackTools({pack:'payroll',contracts:PAYROLL_TOOLS,internal:PAYROLL_TOOL_INTERNAL});
