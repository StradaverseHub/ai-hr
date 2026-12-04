/**
 * Board bdaae643 — a company's Business Unit is owned by the Organization page (docs/adr/2026-12-04-business-unit-owned-by-organization-page.md).
 *
 * The store is the existing dated organisation owner (migration 2126): a Business Unit change is a
 * company_organisation_run of kind 'business_unit' (one company per run, a batch of runs per request), published into
 * company_organisation_mapping. Every reader of the structure (app.company_business_unit_facts, Review Plans, Reward
 * Desk, personnel facts, access) keeps reading that one record. SQL definers (migration 8230) own every check:
 *  - request (doer): HR administration of every company, each line's Business Unit available to its company, no
 *    other waiting change for the company, an actual change, and, before Business Units are switched on, every
 *    active company in one first change;
 *  - decide (checker): a different login AND person, an HR Admin of the companies or a whole-group Group Rewards
 *    user; confirmation re-checks each line (still the Business Unit the doer saw, still available, doer still
 *    authorised) and publishes it, or marks it out of date;
 *  - withdraw (doer only).
 * Each command is one transaction: authority + transition + audit (domain_event through the 2126 audit permit).
 * Ordinary HR edits never make a waiting change out of date (no source-epoch freshness for this kind).
 *
 * The stored assignment Business Unit is aligned in the background by the 'company_business_unit_retag' bulk job
 * (core/company-business-unit-retag-job.ts), queued in the confirming transaction when the checker holds HR
 * administration of the companies. Derived reads are right from the effective date as soon as the change is
 * confirmed; the job only aligns the stored assignment intervals. When a Group Rewards checker without HR
 * administration confirms, the job is "owed" and any HR Admin of the companies starts it from the Organization page
 * (a job runs under its creator's authority and Group Rewards cannot write assignments).
 */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext,type Tx} from '../db/client';
import {refreshOrganisationAdmission} from '../lib/internal-auth/organisation-admission';
import {isCalendarDate} from '../lib/calendar-date';
import {pgErrorChain} from '../lib/db-error';
import {BULK_JOB_BEING_INSTALLED,BulkJobError,bulkJobAdmissionReadinessTx,enqueueBulkJobTx} from './bulk-job';

export const COMPANY_BUSINESS_UNIT_RETAG_JOB='company_business_unit_retag';
export const BUSINESS_UNIT_BATCH_MAX=500;

export type BusinessUnitLineStatus='change'|'unchanged'|'unknown-company'|'ambiguous-company'|'invalid-date'|'duplicate-company'|'unknown-business-unit'|'not-available'|'waiting';
export type BusinessUnitPreviewLine={line:number;companyId:string|null;companyName:string|null;companyCode:string|null;businessUnitId:string|null;businessUnitName:string|null;
 effectiveOn:string|null;beforeBusinessUnitId:string|null;beforeBusinessUnitName:string|null;employees:number|null;status:BusinessUnitLineStatus};
export type BusinessUnitLineInput={companyId?:string;companyCode?:string;businessUnitId?:string;businessUnitCode?:string;effectiveOn:string};
export type BusinessUnitListFact={companyId:string;businessUnitId:string|null;businessUnitName:string|null;nextBusinessUnitName:string|null;nextEffectiveOn:string|null;
 waiting:{batchId:string;businessUnitName:string|null;effectiveOn:string;requestedBy:string;canCheck:boolean;canWithdraw:boolean}|null;
 retag:{state:'owed'|'running'|'done'|'failed';done:number|null;total:number|null;batchId:string}|null;
 suggestion:{businessUnitId:string;businessUnitName:string}|null;managed:boolean};
export type BusinessUnitChoice={companyId:string;businessUnitId:string;code:string;name:string};
export type BusinessUnitWaitingBatch={batchId:string;requestedBy:string;requestedAt:string;companies:number;companyName:string;beforeName:string|null;afterName:string|null;effectiveOn:string};
export type BusinessUnitBatchLine={runId:string;companyId:string;company:string;code:string|null;before:string|null;after:string|null;effectiveOn:string;
 state:'prepared'|'published'|'stale'|'rejected'|'closed';failure:string|null;employees:number};
export type BusinessUnitBatch={batchId:string;requestedBy:string;requestedAt:string;reason:string;checkedBy:string|null;note:string|null;canDecide:boolean;canWithdraw:boolean;lines:BusinessUnitBatchLine[]};
export type BusinessUnitHistoryRow={runId:string;effectiveOn:string;businessUnitName:string|null;state:string;requestedBy:string;checkedBy:string|null;checkedAs:'hr_admin'|'group_rewards'|null;
 requestedAt:string;checkedAt:string|null;reason:string|null;upcoming:boolean};
export type BusinessUnitDecision={published:string[];stale:string[];rejected:string[];hrChecker:boolean;retag:'queued'|'owed'|'none'};

/** Stable refusal codes; the screen translates them (admin.organization.businessUnit.errors.*). */
export type BusinessUnitErrorCode='reason'|'lines'|'scope'|'lineProblems'|'footprint'|'oneDate'|'notWaiting'|'samePerson'|'checker'|'sendBackReason'|'withdraw'|'unavailable'|'retag'|'retagRunning';
export class BusinessUnitChangeError extends Error{constructor(readonly code:BusinessUnitErrorCode,message?:string){super(message??code);this.name='BusinessUnitChangeError';}}
const REFUSALS:[RegExp,BusinessUnitErrorCode][]=[
 [/reason of at least 5 characters to send it back/,'sendBackReason'],[/reason of at least 5 characters/,'reason'],[/between 1 and 500|each company once|company and a Business Unit on every line/,'lines'],
 [/HR administration of every company/,'scope'],[/Some lines cannot be sent/,'lineProblems'],[/must cover every active company/,'footprint'],[/uses one effective date/,'oneDate'],
 [/no longer waiting for a check/,'notWaiting'],[/different person must check/,'samePerson'],[/HR Admin or a Group Rewards user must check/,'checker'],
 [/Only the person who made a waiting change/,'withdraw'],[/re-tag is unavailable/,'retag'],[/tagging is already running/,'retagRunning'],[/unavailable/,'unavailable'],
];
/** Translate a definer refusal to its stable code; anything else is rethrown unchanged. */
function refusal(error:unknown):never{
 for(const link of pgErrorChain(error)){const found=REFUSALS.find(([pattern])=>pattern.test(link.message??''));if(found)throw new BusinessUnitChangeError(found[1],link.message);}
 throw error;
}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function assertId(id:string){if(!uuid.test(id))throw new BusinessUnitChangeError('unavailable');return id;}
const day=(value:unknown)=>value===null||value===undefined?null:value instanceof Date?value.toISOString().slice(0,10):String(value).slice(0,10);
const iso=(value:unknown)=>value===null||value===undefined?null:new Date(value as string).toISOString();
const ids=(values:readonly string[])=>values.length?sql`ARRAY[${sql.join(values.map(id=>sql`${assertId(id)}`),sql`, `)}]::uuid[]`:sql`'{}'::uuid[]`;

/** The Organization list's Business Unit facts for the listed companies: one statement, no per-company loop. */
export async function businessUnitListFacts(ctx:SessionContext,companyIds:readonly string[]):Promise<Map<string,BusinessUnitListFact>>{
 if(!companyIds.length)return new Map();
 const rows=await withTenant(ctx,tx=>tx.execute<{company_id:string;business_unit_id:string|null;business_unit_name:string|null;next_business_unit_name:string|null;next_effective_on:string|null;
  waiting_batch_id:string|null;waiting_business_unit_name:string|null;waiting_effective_on:string|null;waiting_requested_by:string|null;waiting_can_check:boolean;waiting_can_withdraw:boolean;
  retag_state:'owed'|'running'|'done'|'failed'|null;retag_done:number|null;retag_total:number|null;retag_batch_id:string|null;suggested_business_unit_id:string|null;suggested_business_unit_name:string|null;managed:boolean}>(
  sql`select * from app.company_business_unit_list(${ids(companyIds)})`));
 return new Map([...rows].map(r=>[r.company_id,{companyId:r.company_id,businessUnitId:r.business_unit_id,businessUnitName:r.business_unit_name,nextBusinessUnitName:r.next_business_unit_name,nextEffectiveOn:day(r.next_effective_on),
  waiting:r.waiting_batch_id?{batchId:r.waiting_batch_id,businessUnitName:r.waiting_business_unit_name,effectiveOn:day(r.waiting_effective_on)!,requestedBy:r.waiting_requested_by??'—',canCheck:Boolean(r.waiting_can_check),canWithdraw:Boolean(r.waiting_can_withdraw)}:null,
  retag:r.retag_state&&r.retag_batch_id?{state:r.retag_state,done:r.retag_done===null?null:Number(r.retag_done),total:r.retag_total===null?null:Number(r.retag_total),batchId:r.retag_batch_id}:null,
  suggestion:r.suggested_business_unit_id?{businessUnitId:r.suggested_business_unit_id,businessUnitName:r.suggested_business_unit_name??''}:null,managed:Boolean(r.managed)}]));
}
/** Business Units each company may take (System Labels › Business Units available to it). */
export async function businessUnitChoices(ctx:SessionContext,companyIds:readonly string[]):Promise<BusinessUnitChoice[]>{
 if(!companyIds.length)return[];
 const rows=await withTenant(ctx,tx=>tx.execute<{company_id:string;business_unit_id:string;code:string;name:string}>(sql`select * from app.company_business_unit_choices(${ids(companyIds)})`));
 return [...rows].map(r=>({companyId:r.company_id,businessUnitId:r.business_unit_id,code:r.code,name:r.name}));
}
function linesJson(lines:readonly BusinessUnitLineInput[]){
 if(!lines.length||lines.length>BUSINESS_UNIT_BATCH_MAX)throw new BusinessUnitChangeError('lines');
 return JSON.stringify(lines.map(line=>({companyId:line.companyId,companyCode:line.companyCode,businessUnitId:line.businessUnitId,businessUnitCode:line.businessUnitCode,effectiveOn:line.effectiveOn})));
}
async function previewTx(tx:Tx,lines:readonly BusinessUnitLineInput[]):Promise<BusinessUnitPreviewLine[]>{
 const rows=await tx.execute<{line:number;company_id:string|null;company_name:string|null;company_code:string|null;business_unit_id:string|null;business_unit_name:string|null;effective_on:string|null;
  before_business_unit_id:string|null;before_business_unit_name:string|null;employees:number|null;status:BusinessUnitLineStatus}>(sql`select * from app.company_business_unit_preview(${linesJson(lines)}::jsonb)`);
 return [...rows].map(r=>({line:Number(r.line),companyId:r.company_id,companyName:r.company_name,companyCode:r.company_code,businessUnitId:r.business_unit_id,businessUnitName:r.business_unit_name,effectiveOn:day(r.effective_on),
  beforeBusinessUnitId:r.before_business_unit_id,beforeBusinessUnitName:r.before_business_unit_name,employees:r.employees===null?null:Number(r.employees),status:r.status}));
}
/** Preview lines (single change, bulk assign or Import from Excel): one set-based statement, nothing is written. */
export async function previewBusinessUnitLines(ctx:SessionContext,lines:readonly BusinessUnitLineInput[]){
 return withTenant(ctx,tx=>previewTx(tx,lines)).catch(refusal);
}
/** The doer sends lines for checking. Returns the batch id. */
export async function requestBusinessUnitChange(ctx:SessionContext,input:{lines:readonly {companyId:string;businessUnitId:string;effectiveOn:string}[];reason:string;source:'single'|'bulk'|'import'}):Promise<string>{
 if(!input.lines.length||input.lines.length>BUSINESS_UNIT_BATCH_MAX)throw new BusinessUnitChangeError('lines');
 for(const line of input.lines){assertId(line.companyId);assertId(line.businessUnitId);if(!isCalendarDate(line.effectiveOn))throw new BusinessUnitChangeError('lines');}
 await refreshOrganisationAdmission(ctx).catch(refusal);
 const payload=JSON.stringify({lines:input.lines.map(l=>({companyId:l.companyId,businessUnitId:l.businessUnitId,effectiveOn:l.effectiveOn})),reason:input.reason,source:input.source});
 return withTenant(ctx,async tx=>{const [row]=await tx.execute<{batch:string}>(sql`select app.request_company_business_unit(${payload}::jsonb) as batch`);return row.batch;}).catch(refusal);
}
/** Queue the batch's re-tag job in the caller's transaction (the caller holds HR administration of its companies).
 * app.company_business_unit_retag_started refuses, rolling the enqueue back, while a job of the batch is still queued or
 * running. A confirmation keys the job by its batch; a Start (or Start again) by a fresh key, so it never rejoins a
 * stopped job. */
async function queueRetagTx(tx:Tx,ctx:SessionContext,batchId:string,operationKey:string){
 const companies=await tx.execute<{company_id:string}>(sql`select distinct company_id from app.company_business_unit_retag_plan(${batchId}::uuid)`);
 const {row}=await enqueueBulkJobTx(tx,ctx,{kind:COMPANY_BUSINESS_UNIT_RETAG_JOB,operationKey,companyIds:[...companies].map(c=>c.company_id),input:{batchId}});
 await tx.execute(sql`select app.company_business_unit_retag_started(${batchId}::uuid,${row.id}::uuid)`);
 return row.id;
}
/** A Group Rewards checker confirmed: queue the re-tag in the same transaction under the doer's authority (re-checked by
 * the definer). Null when the doer no longer qualifies: the lines stay owed for an HR Admin's Start tagging. */
async function admitRetagForDoerTx(tx:Tx,batchId:string):Promise<string|null>{
 if(await bulkJobAdmissionReadinessTx(tx,COMPANY_BUSINESS_UNIT_RETAG_JOB)==='installing')throw new BulkJobError(BULK_JOB_BEING_INSTALLED,503);
 const [row]=await tx.execute<{job:string|null}>(sql`select app.company_business_unit_retag_admit(${batchId}::uuid) as job`);
 return row?.job??null;
}
/** The checker confirms or sends back a batch. A confirmation queues the re-tag in the same transaction: under the
 * checker when an HR Admin checks, under the doer when a Group Rewards user checks. */
export async function decideBusinessUnitChange(ctx:SessionContext,input:{batchId:string;approve:boolean;reason:string}):Promise<BusinessUnitDecision>{
 const batchId=assertId(input.batchId);
 await refreshOrganisationAdmission(ctx).catch(refusal);
 return withTenant(ctx,async tx=>{
  const [row]=await tx.execute<{result:{published:string[];stale:string[];rejected:string[];hrChecker:boolean}}>(sql`select app.decide_company_business_unit(${batchId}::uuid,${input.approve},${input.reason}) as result`);
  const result=row.result;
  let retag:BusinessUnitDecision['retag']='none';
  if(result.published.length){
   if(result.hrChecker){await queueRetagTx(tx,ctx,batchId,batchId);retag='queued';}
   else retag=await admitRetagForDoerTx(tx,batchId)?'queued':'owed';
  }
  return {...result,retag};
 }).catch(refusal);
}
/** An HR Admin starts an owed re-tag (the doer had lost HR authority) or restarts a failed or stopped one. Refused while
 * a job of the batch is still queued or running. */
export async function startBusinessUnitRetag(ctx:SessionContext,batchId:string){
 const id=assertId(batchId);
 return withTenant(ctx,tx=>queueRetagTx(tx,ctx,id,randomUUID())).catch(refusal);
}
/** The doer withdraws a waiting batch, or one company of it. */
export async function withdrawBusinessUnitChange(ctx:SessionContext,input:{batchId:string;companyId?:string}){
 const batchId=assertId(input.batchId),companyId=input.companyId?assertId(input.companyId):null;
 return withTenant(ctx,async tx=>{const [row]=await tx.execute<{n:number}>(sql`select app.withdraw_company_business_unit(${batchId}::uuid,${companyId}::uuid) as n`);return Number(row.n);}).catch(refusal);
}
/** Waiting batches the signed-in user may check (the Organization banner). */
export async function businessUnitWaitingForMe(ctx:SessionContext):Promise<BusinessUnitWaitingBatch[]>{
 const rows=await withTenant(ctx,tx=>tx.execute<{batch_id:string;requested_by:string;requested_at:string;companies:number;company_name:string;before_name:string|null;after_name:string|null;effective_on:string}>(
  sql`select * from app.company_business_unit_waiting_for_me()`));
 return [...rows].map(r=>({batchId:r.batch_id,requestedBy:r.requested_by,requestedAt:iso(r.requested_at)!,companies:Number(r.companies),companyName:r.company_name,beforeName:r.before_name,afterName:r.after_name,effectiveOn:day(r.effective_on)!}));
}
/** One batch for its check page; null when it does not exist or the viewer is not admitted. */
export async function businessUnitBatch(ctx:SessionContext,batchId:string):Promise<BusinessUnitBatch|null>{
 if(!uuid.test(batchId))return null;
 try{
  const [row]=await withTenant(ctx,tx=>tx.execute<{batch:BusinessUnitBatch|null}>(sql`select app.company_business_unit_batch(${batchId}::uuid) as batch`));
  const b=row?.batch;if(!b)return null;
  return {...b,requestedAt:iso(b.requestedAt)!,lines:b.lines.map(l=>({...l,effectiveOn:day(l.effectiveOn)!,employees:Number(l.employees)}))};
 }catch(error){if(pgErrorChain(error).some(link=>link.code==='42501'))return null;throw error;}
}
/** A company's Business Unit history (its View page). */
export async function businessUnitHistory(ctx:SessionContext,companyId:string):Promise<BusinessUnitHistoryRow[]>{
 const rows=await withTenant(ctx,tx=>tx.execute<{run_id:string;effective_on:string;business_unit_name:string|null;state:string;requested_by:string;checked_by:string|null;checked_as:string|null;requested_at:string;checked_at:string|null;reason:string|null;upcoming:boolean}>(
  sql`select * from app.company_business_unit_history(${assertId(companyId)}::uuid)`));
 return [...rows].map(r=>({runId:r.run_id,effectiveOn:day(r.effective_on)!,businessUnitName:r.business_unit_name,state:r.state,requestedBy:r.requested_by,checkedBy:r.checked_by,
  checkedAs:r.checked_as==='hr_admin'||r.checked_as==='group_rewards'?r.checked_as:null,requestedAt:iso(r.requested_at)!,checkedAt:iso(r.checked_at),reason:r.reason,upcoming:Boolean(r.upcoming)}));
}
