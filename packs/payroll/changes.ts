/**
 * The Payroll pack's change steps (AI-native rebuild, phase 1 slice P1-3 — docs/adr/2026-12-14-ai-native-rebuild.md).
 *
 * One change: payroll.start_run opens a month's first regular run, as a draft for the whole company, through
 * createBatch. A draft pays nobody. Calculating, approving, closing, unlocking, deleting and correcting a run, and
 * every bank or statutory file, stay with a person on the product's own pages.
 *
 * Anything but the plain case is refused and sent to the Payroll Process page: a month that already has a run or
 * imported history, a closed month, part of a company, or a bonus or off-cycle run.
 *
 * Lock: the run owner's own (Access shared, then the company and month), taken at confirm before anything else.
 */
import {createHash} from 'node:crypto';
import {sql} from 'drizzle-orm';
import type {SessionContext,Tx} from '../../db/client';
import {lockNativePayrollPeriodsTx} from '../../core/payroll-period-lock';
import {ToolChangeRefusedError,type ToolChangePreview,type ToolChangeReceipt,type ToolChangeSteps} from '../../core/tool-contract';
import {createBatch} from './service';

const digest=(...parts:readonly unknown[])=>createHash('sha256').update(JSON.stringify(parts),'utf8').digest('hex');
const rowsOf=<T>(rows:unknown)=>rows as T[];
const START='payroll.start_run',PAGE='use_payroll_process_page';
export type StartRunInput={companyId:string;payPeriod:string;paymentDate?:string};

type StartFacts={companyId:string;company:string;runs:number;periodStatus:string|null;cycles:{id:string;name:string}[]};
/** The company and month as the owner will find them, when the caller runs payroll for the company. */
async function startFactsTx(tx:Tx,ctx:SessionContext,input:StartRunInput):Promise<StartFacts|null>{
 const [row]=rowsOf<StartFacts>(await tx.execute(sql`select company.id::text as "companyId",company.legal_name as company,
   (select count(*)::int from public.payroll_batch batch where batch.tenant_id=company.tenant_id and batch.company_id=company.id and batch.pay_period=${input.payPeriod}) as runs,
   (select period.status::text from public.pay_period period where period.tenant_id=company.tenant_id and period.company_id=company.id and period.period=${input.payPeriod} limit 1) as "periodStatus",
   coalesce((select jsonb_agg(jsonb_build_object('id',cycle.id::text,'name',cycle.name) order by cycle.sort_order,cycle.name,cycle.id) from public.payroll_cycle cycle
     where cycle.tenant_id=company.tenant_id and cycle.company_id=company.id and cycle.run_type='regular' and cycle.archived_at is null),'[]'::jsonb) as cycles
  from public.company company where company.id=${input.companyId}::uuid and company.tenant_id=${ctx.tenantId}::uuid and company.id=any((select app.payroll_admin_company_ids())::uuid[])`));
 return row??null;
}
const refused=(code:string,companyId:string|null=null):ToolChangePreview=>({allowed:false,code,companyId,subject:null});

export const START_RUN_STEPS:ToolChangeSteps<StartRunInput>=Object.freeze({
 lock:(tx:Tx,ctx:SessionContext,input:StartRunInput)=>lockNativePayrollPeriodsTx(tx,ctx,[{companyId:input.companyId.toLowerCase(),payPeriod:input.payPeriod}]),
 async preview(tx:Tx,ctx:SessionContext,input:StartRunInput):Promise<ToolChangePreview>{
  const found=await startFactsTx(tx,ctx,input);
  if(!found)return refused('company_not_authorised');
  if(found.periodStatus==='closed')return refused('month_closed',found.companyId);
  if(found.runs>0)return refused('month_already_has_a_run',found.companyId);
  if(found.cycles.length!==1)return refused(found.cycles.length?PAGE:'no_payroll_cycle',found.companyId);
  // createBatch's own default payment date, said out loud on the card.
  const review={company:found.company,payPeriod:input.payPeriod,cycle:found.cycles[0].name,paymentDate:input.paymentDate??input.payPeriod+'-28',people:'whole_company'};
  return {allowed:true,review,companyId:found.companyId,subject:{kind:'payroll_run',id:null,employmentId:null},subjectIsCaller:false,
   reviewedDigest:digest(START+':v1',[ctx.tenantId,ctx.userId??null],found,review)};
 },
 async commit(tx:Tx,ctx:SessionContext,input:StartRunInput){
  // The checkpoint re-ran the preview under the owner's lock: the month has no run, and no one else can open one.
  const found=await startFactsTx(tx,ctx,input);
  if(!found||found.runs>0||found.periodStatus==='closed'||found.cycles.length!==1)throw new ToolChangeRefusedError('changed');
  const {batchId}=await createBatch(ctx,{companyId:found.companyId,payPeriod:input.payPeriod,payrollCycleId:found.cycles[0].id,
   ...(input.paymentDate?{paymentDate:input.paymentDate}:{})},tx);
  const [event]=rowsOf<{id:string}>(await tx.execute(sql`select event.id::text as id from public.domain_event event
   where event.tenant_id=${ctx.tenantId}::uuid and event.aggregate_type='payroll-batch' and event.aggregate_id=${batchId}::uuid and event.event_type='payroll-batch.created'
    and event.actor_type='user' and event.actor_id=${ctx.userId??null}::uuid and event.xmin=pg_current_xact_id()::xid limit 1`));
  if(!event)throw Error('The payroll run wrote no event.');
  return {kind:'payroll_run_started',targetId:batchId,eventId:event.id,subject:{kind:'payroll_run',id:batchId,employmentId:null}};
 },
 async reconcile(tx:Tx,ctx:SessionContext,receipt:ToolChangeReceipt){
  const [row]=rowsOf<{currentStatus:string}>(await tx.execute(sql`select batch.status::text as "currentStatus" from public.payroll_batch batch
   where batch.tenant_id=${ctx.tenantId}::uuid and batch.id=${receipt.targetId}::uuid`));
  return row??null;
 },
});
