import {assertAiCentreRunningSharedTx,assertAiCentreRunningTx} from '../ai-centre-control';
/** ADR-0170 §3.13 step 5 — the per-tenant worker switches and the run gate.
 *
 * Each registered worker's switch is read from the owner that already holds it (./workers.ts): the tenant
 * setting of an agent specialist (attributed switch-on only, as the agent principal requires), the tenant's
 * active AI provider, mandate job-type enablement (key 1), or teras_worker_control for the workers with no
 * switch of their own. All are off by default. The tenant-wide stop switch is the mandate stop switch
 * (teras_mandate_control.stopped): one stop for every worker and every mandate.
 *
 * workerRunGate is the single question a worker asks before it runs: registered, switched on, not stopped.
 * A worker id outside the loaded registry never runs. */
import {and,eq,inArray,sql} from 'drizzle-orm';
import {withTenant,type SessionContext,type Tx} from '../../db/client';
import {actorOf,appendEvent} from '../../db/events';
import {terasMandateControl,terasWorkerControl,type TerasAttestedProvider,type TerasSwitchedWorker} from '../../db/teras-schema';
import {isGroupAdmin} from '../../lib/authz-model';
import {agentSwitchStatesTx} from '../agent-principal';
import {resolveActiveAiConfig} from '../ai-config';
import {readAiProviderPresentationTx} from '../ai-provider-snapshot';
import {isModuleEnabled} from '../entitlements';
import {readMandateKeysTx} from '../mandates/mandates';
import {newRunId,writeOutcomeRecordTx} from '../outcome-record/record';
import {registeredWorker,registeredWorkers,type WorkerDeclaration} from './workers';

export class WorkerControlRefused extends Error{constructor(readonly reason:'not_administrator'|'not_switchable_here'|'module_not_enabled'|'invalid'|'attestation_not_applicable'){super('Worker control refused: '+reason);this.name='WorkerControlRefused';}}
const SWITCHED:readonly TerasSwitchedWorker[]=Object.freeze(['approver_recommendation','explainers','conversation',
 // AI v2 W8 (migration 0960): the five loops at the Prepare level.
 'loop_probation_ending','loop_payroll_inputs','loop_missing_employee_data','loop_missed_clock_outs','loop_document_expiry',
 // AI v2 P2-2a (migration 0964): the Salary payroll loop.
 'loop_salary_payroll',
 // AI v2 P2-2b (migration 0965): the payroll Audit loop.
 'loop_payroll_audit']);
/** The module each registry-controlled worker belongs to, checked on every switch change. */
const SWITCHED_MODULE:Readonly<Record<TerasSwitchedWorker,string>>=Object.freeze({approver_recommendation:'leave',explainers:'assistant',conversation:'assistant',
 loop_probation_ending:'employees',loop_payroll_inputs:'payroll',loop_missing_employee_data:'employees',loop_missed_clock_outs:'attendance',loop_document_expiry:'employees',
 loop_salary_payroll:'payroll',
 // AI v2 P2-2b: the Audit loop's work is payroll.
 loop_payroll_audit:'payroll'});
/** AI v2 W8: the module a loop's work belongs to; the loop runs only while it is enabled for the tenant. */
export const workerModule=(workerId:TerasSwitchedWorker):string=>SWITCHED_MODULE[workerId];
/** The registry-controlled switches AI settings shows under What is on. A loop's switch is on its own page, opened from Teams. */
export const SWITCHES_ON_SETTINGS=Object.freeze(['conversation','explainers','approver_recommendation'] as const satisfies readonly TerasSwitchedWorker[]);
/** Which of them are on for the tenant, in one statement. Display only; the run gate below decides whether a worker runs. */
export async function workerSwitchesOn(ctx:SessionContext):Promise<ReadonlySet<string>>{
 if(!isGroupAdmin(ctx))throw new WorkerControlRefused('not_administrator');
 const rows=await withTenant(ctx,tx=>tx.select({workerId:terasWorkerControl.workerId}).from(terasWorkerControl)
  .where(and(eq(terasWorkerControl.tenantId,ctx.tenantId),eq(terasWorkerControl.enabled,true),inArray(terasWorkerControl.workerId,[...SWITCHES_ON_SETTINGS]))));
 return new Set(rows.map(row=>row.workerId));
}
/** The outcome-record identity of an administrator's switch change. It is not a worker run, so the outcome
 * summary leaves it out of the run counts (./export.ts). */
export const WORKER_SWITCH_IDENTITY='worker-control.switch';

export type WorkerSwitchState=Readonly<{on:boolean;
 /** Where the switch lives, so the screen sends the administrator to the one place that changes it. */
 owner:'tenant_setting'|'ai_provider'|'job_type'|'worker_control';
 /** A tenant setting that is on but not attributed to an administrator does not run under the principal. */
 detail:'off'|'on'|'unattributed'}>;

/** The worker's switch as of this transaction. */
export function workerSwitchStateTx(tx:Tx,ctx:SessionContext,worker:WorkerDeclaration):Promise<WorkerSwitchState>{
 return readWorkerSwitchStateTx(tx,ctx,worker,async feature=>(await resolveActiveAiConfig(tx,ctx,feature))!=null);
}

/** Registry display uses the read-only snapshot and never prepares a worker configuration. */
export function workerSwitchPresentationStateTx(tx:Tx,ctx:SessionContext,worker:WorkerDeclaration):Promise<WorkerSwitchState>{
 return readWorkerSwitchStateTx(tx,ctx,worker,async()=>(await readAiProviderPresentationTx(tx,ctx))!=null);
}

type ProviderSwitch = Extract<WorkerDeclaration['switch'],{kind:'ai_provider'}>;
async function readWorkerSwitchStateTx(tx:Tx,ctx:SessionContext,worker:WorkerDeclaration,
 providerUsable:(feature:ProviderSwitch['feature'])=>Promise<boolean>):Promise<WorkerSwitchState>{
 const sw=worker.switch;
 if(sw.kind==='tenant_setting'){
  const state=(await agentSwitchStatesTx(tx,ctx)).find(row=>row.feature===sw.feature);
  const detail=state?.state==='attributed'?'on':state?.state==='unattributed'?'unattributed':'off';
  return Object.freeze({on:detail==='on',owner:'tenant_setting',detail});
 }
 if(sw.kind==='ai_provider'){const on=await providerUsable(sw.feature);return Object.freeze({on,owner:'ai_provider',detail:on?'on':'off'});}
 if(sw.kind==='job_type'){const on=(await readMandateKeysTx(tx,ctx.tenantId,sw.jobType)).enablement?.enabled===true;return Object.freeze({on,owner:'job_type',detail:on?'on':'off'});}
 const [row]=await tx.select({enabled:terasWorkerControl.enabled}).from(terasWorkerControl)
  .where(and(eq(terasWorkerControl.tenantId,ctx.tenantId),eq(terasWorkerControl.workerId,sw.workerId))).limit(1);
 const on=row?.enabled===true;
 return Object.freeze({on,owner:'worker_control',detail:on?'on':'off'});
}

/** The tenant-wide stop switch. No row means not stopped. */
export async function tenantStoppedTx(tx:Tx,tenantId:string):Promise<boolean>{
 const [row]=await tx.select({stopped:terasMandateControl.stopped}).from(terasMandateControl).where(eq(terasMandateControl.tenantId,tenantId)).limit(1);
 return row?.stopped===true;
}

export type WorkerGate=Readonly<{run:boolean;reasons:readonly ('not_registered'|'switched_off'|'stopped')[]}>;
/** Evaluate already-read display facts. Execution paths still read their current gates. */
export function workerGateFromState(on:boolean,stopped:boolean):WorkerGate{
 const reasons:('switched_off'|'stopped')[]=[];
 if(!on)reasons.push('switched_off');
 if(stopped)reasons.push('stopped');
 return Object.freeze({run:reasons.length===0,reasons:Object.freeze(reasons)});
}
/** Registered, switched on and not stopped, all read in the caller's transaction. `shared` is for a transaction that
 * only reads the gate (a page offer, a capability list): it holds the Access lock shared, so stop writes still exclude
 * it, and it never stops other work in the tenant. A worker's own execution path keeps the default. */
export async function workerRunGateTx(tx:Tx,ctx:SessionContext,workerId:string,options:{shared?:true}={}):Promise<WorkerGate>{
 const worker=registeredWorker(workerId);
 if(!worker)return Object.freeze({run:false,reasons:Object.freeze(['not_registered' as const])});
 // Serialize with the stop writer and reject work from an older generation.
 try{await (options.shared?assertAiCentreRunningSharedTx:assertAiCentreRunningTx)(tx,ctx);}catch(error){
  if(error instanceof Error&&error.name==='AiAllowanceError')return Object.freeze({run:false,reasons:Object.freeze(['stopped' as const])});
  throw error;
 }
 const {on}=await workerSwitchStateTx(tx,ctx,worker);
 return workerGateFromState(on,await tenantStoppedTx(tx,ctx.tenantId));
}
/** One worker's gate in its own transaction, which reads it and nothing else: the Home and Approvals offers and the
 * explainer capability list (staging, 11 November 2026: this took the exclusive Access lock on page renders). */
export const workerRunGate=(ctx:SessionContext,workerId:string)=>withTenant(ctx,tx=>workerRunGateTx(tx,ctx,workerId,{shared:true}));
/** One worker's gate as workerRunGatesTx reads it: the gate, its switch, and (a teras_worker_control switch that is on)
 * the user who last changed it, the loop's sponsor. */
export type WorkerGateState=Readonly<{gate:WorkerGate;on:boolean;changedByUserId:string|null}>;
/** AI Centre navigation speed (4 Nov 2026): several workers' gates in one pass, each exactly as workerRunGateTx answers it.
 * The teras_worker_control switches are read in one statement (same table, tenant filter and row-level security as
 * workerSwitchStateTx's worker_control branch: a worker with no row is off) and the stop switch once (`stopped`, when the
 * caller has already read it in this transaction); any other switch kind is read as workerSwitchStateTx reads it. */
const controlledWorkerIds=(workers:readonly (readonly [string,ReturnType<typeof registeredWorker>])[])=>
 [...new Set(workers.flatMap(([,worker])=>worker&&worker.switch.kind==='worker_control'?[worker.switch.workerId]:[]))];
const WORKER_CONTROL_FIELDS={workerId:terasWorkerControl.workerId,enabled:terasWorkerControl.enabled,changedByUserId:terasWorkerControl.changedByUserId};
const workerControlWhere=(tenantId:string,controlled:readonly string[])=>and(eq(terasWorkerControl.tenantId,tenantId),inArray(terasWorkerControl.workerId,controlled as TerasSwitchedWorker[]));
type WorkerControlRow=Readonly<{workerId:string;enabled:boolean;changedByUserId:string|null}>;
export async function workerRunGatesTx(tx:Tx,ctx:SessionContext,workerIds:readonly string[],known?:Readonly<{stopped:boolean}>):Promise<ReadonlyMap<string,WorkerGateState>>{
 const workers=workerIds.map(id=>[id,registeredWorker(id)] as const);
 const controlled=controlledWorkerIds(workers);
 const rows:readonly WorkerControlRow[]=controlled.length
  ?await tx.select(WORKER_CONTROL_FIELDS).from(terasWorkerControl).where(workerControlWhere(ctx.tenantId,controlled)):[];
 const control=new Map(rows.map(row=>[row.workerId,row] as const));
 const stopped=workers.some(([,worker])=>Boolean(worker))?(known?known.stopped:await tenantStoppedTx(tx,ctx.tenantId)):false;
 const out=new Map<string,WorkerGateState>();
 for(const [id,worker] of workers){
  if(!worker){out.set(id,Object.freeze({gate:Object.freeze({run:false,reasons:Object.freeze(['not_registered' as const])}),on:false,changedByUserId:null}));continue;}
  const sw=worker.switch,row=sw.kind==='worker_control'?control.get(sw.workerId):undefined;
  const on=sw.kind==='worker_control'?row?.enabled===true:(await workerSwitchStateTx(tx,ctx,worker)).on;
  out.set(id,Object.freeze({gate:workerGateFromState(on,stopped),on,changedByUserId:on?row?.changedByUserId??null:null}));
 }
 return out;
}
/** workerRunGatesTx's two reads as one JSON value (the teras_worker_control rows and the stop switch), a section of the
 * one-statement Before payroll read (core/pre-salary/before-payroll-bundle.ts). */
export function workerRunGatesBundleSql(ctx:SessionContext,workerIds:readonly string[]){
 const controlled=controlledWorkerIds(workerIds.map(id=>[id,registeredWorker(id)] as const));
 return sql`jsonb_build_object('controls',(select coalesce(jsonb_agg(jsonb_build_object('workerId',${terasWorkerControl.workerId},
   'enabled',${terasWorkerControl.enabled},'changedByUserId',${terasWorkerControl.changedByUserId})),'[]'::jsonb)
   from ${terasWorkerControl} where ${controlled.length?workerControlWhere(ctx.tenantId,controlled):sql`false`}),
  'stopped',(select ${terasMandateControl.stopped} from ${terasMandateControl} where ${eq(terasMandateControl.tenantId,ctx.tenantId)} limit 1))`;
}
/** workerRunGatesTx over workerRunGatesBundleSql's rows, or null when a worker's switch is not a teras_worker_control
 * switch (workerSwitchStateTx reads that kind itself). */
export function workerRunGatesFromBundle(workerIds:readonly string[],value:unknown):ReadonlyMap<string,WorkerGateState>|null{
 const workers=workerIds.map(id=>[id,registeredWorker(id)] as const);
 if(workers.some(([,worker])=>worker&&worker.switch.kind!=='worker_control'))return null;
 const raw=value as {controls:WorkerControlRow[];stopped:boolean|null};
 const control=new Map(raw.controls.map(row=>[row.workerId,{workerId:row.workerId,enabled:row.enabled,changedByUserId:row.changedByUserId}] as const));
 const stopped=workers.some(([,worker])=>Boolean(worker))?raw.stopped===true:false;
 const out=new Map<string,WorkerGateState>();
 for(const [id,worker] of workers){
  if(!worker){out.set(id,Object.freeze({gate:Object.freeze({run:false,reasons:Object.freeze(['not_registered' as const])}),on:false,changedByUserId:null}));continue;}
  const sw=worker.switch,row=sw.kind==='worker_control'?control.get(sw.workerId):undefined;
  const on=row?.enabled===true;
  out.set(id,Object.freeze({gate:workerGateFromState(on,stopped),on,changedByUserId:on?row?.changedByUserId??null:null}));
 }
 return out;
}
/** Every registered worker's gate, for the stop switch's effect on the whole registry. */
export async function registryGates(ctx:SessionContext):Promise<Readonly<Record<string,WorkerGate>>>{
 return withTenant(ctx,async tx=>{const out:Record<string,WorkerGate>={};for(const worker of registeredWorkers())out[worker.id]=await workerRunGateTx(tx,ctx,worker.id);return Object.freeze(out);});
}

/** A group administrator turns a teras_worker_control worker on or off, while the worker's module is enabled.
 * The change is audited (actor, time, worker, state before and after) and recorded as an outcome. Workers
 * with an existing switch are changed where that switch lives, never here.
 *
 * AI-native S8: the provider account is AI HR's, so its zero-retention and no-training terms are attested by the
 * operator on the server (lib/ai/registry.ts operatorAttestedDirectProvider), not by a company administrator.
 * `attestDirectProvider` is refused for every worker, and every switch change clears the stored attestation. */
export async function setWorkerSwitch(supplied:SessionContext,input:Readonly<{workerId:unknown;enabled:unknown;attestDirectProvider?:unknown}>){
 const ctx:SessionContext={...supplied,roles:supplied.roles?.slice(),grants:supplied.grants?.map(grant=>({...grant}))};
 if(!ctx.userId||ctx.agent||!isGroupAdmin(ctx))throw new WorkerControlRefused('not_administrator');
 if(typeof input.enabled!=='boolean'||typeof input.workerId!=='string'||(input.attestDirectProvider!==undefined&&typeof input.attestDirectProvider!=='boolean'))throw new WorkerControlRefused('invalid');
 const worker=registeredWorker(input.workerId);
 if(!worker||worker.switch.kind!=='worker_control'||!SWITCHED.includes(worker.switch.workerId))throw new WorkerControlRefused('not_switchable_here');
 const workerId=worker.switch.workerId,enabled=input.enabled,attest=input.attestDirectProvider===true;
 if(attest)throw new WorkerControlRefused('attestation_not_applicable');
 if(!isModuleEnabled(ctx,SWITCHED_MODULE[workerId]))throw new WorkerControlRefused('module_not_enabled');
 return withTenant(ctx,async tx=>{
  const startedAt=new Date();
  // S8: a company administrator no longer attests the provider account; a change clears any earlier attestation.
  const attestedProvider:TerasAttestedProvider|null=null;
  const values={enabled,changedByUserId:ctx.userId!,changedByOperator:null,changedAt:sql`now()`,...(workerId==='conversation'?{attestedProvider}:{})};
  // First change: insert the row, or do nothing when it exists. ON CONFLICT waits for a concurrent first insert to
  // commit, so exactly one caller creates the row (from: no row, i.e. off). Everyone else then locks the existing row
  // and reads the state before their change; SELECT ... FOR UPDATE alone locks nothing while no row exists.
  const [inserted]=await tx.insert(terasWorkerControl).values({tenantId:ctx.tenantId,workerId,...values})
   .onConflictDoNothing({target:[terasWorkerControl.tenantId,terasWorkerControl.workerId]}).returning();
  let from=false,row=inserted;
  if(!inserted){
   const [before]=await tx.select({enabled:terasWorkerControl.enabled}).from(terasWorkerControl)
    .where(and(eq(terasWorkerControl.tenantId,ctx.tenantId),eq(terasWorkerControl.workerId,workerId))).limit(1).for('update');
   from=before?.enabled===true;
   [row]=await tx.update(terasWorkerControl).set(values)
    .where(and(eq(terasWorkerControl.tenantId,ctx.tenantId),eq(terasWorkerControl.workerId,workerId))).returning();
  }
  if(!row)throw new WorkerControlRefused('not_administrator');
  // Audit: who (the event actor), when (the event time), which worker, and the state before and after.
  await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'teras-worker',aggregateId:ctx.tenantId,
   eventType:enabled?'teras-worker.enabled':'teras-worker.disabled',actor:actorOf(ctx),payload:{workerId,from,to:enabled,version:row.version,...(workerId==='conversation'?{attestedProvider}:{})}});
  await writeOutcomeRecordTx(tx,ctx,{runId:newRunId(),runKind:'turn',startedAt,finishedAt:new Date(Math.max(Date.now(),startedAt.getTime())),
   authority:{kind:'person',askedByUserId:ctx.userId!},agentIdentity:WORKER_SWITCH_IDENTITY,reads:[],checks:[],
   replay:{model:null,provider:null,instructionSet:null,specVersion:null,specDigest:null,toolCatalogue:null},
   outcomeKind:'done',outcome:{workerId,from,to:enabled,version:row.version,...(workerId==='conversation'?{attestedProvider}:{})},humanInvolvement:'decided',notice:'not_applicable'});
  return Object.freeze(row);
 });
}
