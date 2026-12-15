/** AI-native rebuild, slice S7 — the worker's agent tick (ADR 2026-12-14, S7 addendum section 4 "Resume tick"; S7
 * brief item 6).
 *
 * runAgentTick, at most once every 10 seconds per process, where the default lane is served (core/worker-lane-loop.ts):
 *  1. app.ai_agent_run_close_ended (9540), in the owner's own session: the open runs that wait on no ended card and
 *     whose mandate has ended without a change to its row (expired, agent skills turned off, the tenant's stop switch
 *     on; revocation and retirement end theirs in their own transaction, 9540's triggers) end refused `mandate_ended`
 *     and their cards close, read from those causes, never from every open run. Each ended run's outcome summary is then
 *     written as its tenant's agent principal, as the S4 follow-up writes one for a run whose grantor no longer resolves
 *     (./admit.ts writeEndedRunSummaries). A failure here is logged and never stops step 2;
 *  2. runAgentResumeTick(owner, grantorSession, 50) (./admit.ts): each woken run is admitted again under its grantor's
 *     current session; a woken run whose mandate has since ended ends by the card it waited on (./runner.ts).
 *
 * grantorSession builds the grantor's session the way bulkJobContext builds a job creator's: the login's current
 * principal (app.principal: tenant, person, role grants), refused when the login is blocked or archived
 * (app.login_blocked) or has no person, with the tenant's entitlements read fresh. Null when the grantor no longer
 * resolves (the run then ends refused grantor_unavailable); a database fault is thrown (the run is put back).
 *
 * READ BUDGET. When nothing is due: two owner statements a tick (close_ended, resume_due), and no tick more often than
 * every 10 seconds. A grantor's session: one transaction (the principal, the entitlements). */
import type postgres from 'postgres';
import {client,withPoolWork,type SessionContext} from '../../db/client';
import {withBackgroundDatabaseWork} from '../../db/workload';
import {resolveEntitlementsInTenantTx,type EntitlementSnapshot} from '../entitlements';
import {ownerTenantEntitlements,runAgentResumeTick,writeEndedRunSummaries,type AgentResumeDue,type AgentResumeTick,type AgentRunEnded} from './admit';

/** The tick runs at most once in this many milliseconds per process. */
export const AGENT_TICK_INTERVAL_MS=10_000;
/** Runs one tick ends or resumes at most (each reader's page). */
export const AGENT_TICK_CLOSE_LIMIT=100;
export const AGENT_TICK_RESUME_LIMIT=50;

const GUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const pgCode=(error:unknown):string=>{
 const code=(error as {code?:unknown;cause?:{code?:unknown}})?.code??(error as {cause?:{code?:unknown}})?.cause?.code;
 return typeof code==='string'?code:'unknown';
};

/** The grantor's current session, or null when the grantor no longer resolves. Throws on a database fault. */
export async function grantorSession(due:AgentResumeDue):Promise<SessionContext|null>{
 if(!GUID.test(due?.tenantId??'')||!GUID.test(due?.grantorUserId??''))return null;
 const tenantId=due.tenantId,userId=due.grantorUserId;
 return withBackgroundDatabaseWork(()=>withPoolWork(tenantId,()=>client.begin(async tx=>{
  await tx`select set_config('app.tenant_id',${tenantId},true)`;
  const [principal]=await tx<{tenant_id:string;person_id:string|null;grants:{role?:unknown;companyId?:unknown}[]|null;blocked:boolean}[]>`
   select p.tenant_id::text as tenant_id,p.person_id::text as person_id,p.grants,app.login_blocked(${userId}::uuid) as blocked
   from app.principal(${userId}::uuid) p`;
  if(!principal||principal.tenant_id!==tenantId||principal.blocked!==false||!principal.person_id)return null;
  const grants=(Array.isArray(principal.grants)?principal.grants:[]).filter(grant=>typeof grant?.role==='string')
   .map(grant=>({role:String(grant.role),companyId:typeof grant.companyId==='string'?grant.companyId:null}));
  const entitlements=await resolveEntitlementsInTenantTx(async(query,params)=>[...await tx.unsafe(query,params as postgres.ParameterOrJSON<never>[])],tenantId);
  const ctx:SessionContext={tenantId,userId,personId:principal.person_id,grants,roles:[...new Set(grants.map(grant=>grant.role))],entitlements};
  return ctx;
 })));
}

/** Ends the open runs of ended mandates, across tenants (app.ai_agent_run_close_ended), and writes each one's summary
 * as its tenant's agent principal. Returns the runs it ended. A summary that cannot be written is logged. */
export async function closeEndedAgentRuns(owner:postgres.Sql,limit=AGENT_TICK_CLOSE_LIMIT):Promise<readonly string[]>{
 const [row]=await owner<{v:unknown}[]>`select app.ai_agent_run_close_ended(${Math.min(Math.max(1,Math.trunc(limit)||1),500)}::integer) as v`;
 const list=(Array.isArray(row?.v)?row.v:[]) as (AgentRunEnded&{tenantId?:unknown})[];
 const byTenant=new Map<string,(AgentRunEnded&{tenantId?:unknown})[]>();
 for(const ended of list){
  const tenantId=typeof ended?.tenantId==='string'&&GUID.test(ended.tenantId)?ended.tenantId:null;
  if(!tenantId)continue;
  const group=byTenant.get(tenantId);
  if(group)group.push(ended);else byTenant.set(tenantId,[ended]);
 }
 const out:string[]=[];
 for(const [tenantId,ended] of byTenant){
  let entitlements:EntitlementSnapshot|null=null;
  try{entitlements=await ownerTenantEntitlements(owner,tenantId);}
  catch(error){console.warn('[agent-run] ended runs\' summaries not written',{tenantId,runs:ended.length,code:pgCode(error)});}
  out.push(...await writeEndedRunSummaries(tenantId,ended,entitlements));
 }
 return Object.freeze(out);
}

export type AgentTick=Readonly<{ran:boolean;closed:readonly string[];resume:AgentResumeTick|null}>;
export type AgentTickOptions=Readonly<{now?:()=>number;sessionFor?:(due:AgentResumeDue)=>Promise<SessionContext|null>}>;
let lastTickAt:number|null=null;
/** Forgets when the tick last ran in this process (tests only: each test starts as a fresh process). */
export function resetAgentTickThrottle():void{lastTickAt=null;}

/** One agent tick: close the runs of ended mandates, then resume the woken ones. At most once every 10 seconds per
 * process; an earlier call returns `ran: false` and sends nothing. */
export async function runAgentTick(owner:postgres.Sql,options:AgentTickOptions={}):Promise<AgentTick>{
 const now=(options.now??Date.now)();
 if(lastTickAt!==null&&now-lastTickAt<AGENT_TICK_INTERVAL_MS&&now>=lastTickAt)
  return Object.freeze({ran:false,closed:Object.freeze([]),resume:null});
 // Taken before the work, so a tick that fails is not retried in a tight loop.
 lastTickAt=now;
 // The close never holds up the resume: woken runs (a grantor's confirmed card among them) still go on.
 let closed:readonly string[]=Object.freeze([]);
 try{closed=await closeEndedAgentRuns(owner);}
 catch(error){console.warn('[agent-run] ended runs not closed',{code:pgCode(error)});}
 const resume=await runAgentResumeTick(owner,options.sessionFor??grantorSession,AGENT_TICK_RESUME_LIMIT);
 return Object.freeze({ran:true,closed,resume});
}

/** The worker loop's tick (core/worker-lane-loop.ts agentResume): whether it did anything. */
export async function agentResumeWorkerTick(owner:postgres.Sql):Promise<boolean>{
 const tick=await runAgentTick(owner);
 return tick.ran&&(tick.closed.length>0||(tick.resume?.admitted.length??0)>0||(tick.resume?.ended.length??0)>0);
}
