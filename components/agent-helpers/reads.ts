/** AI-native S7: the reads behind the AI helpers page and AI Centre's AI helpers page (ADR 2026-12-14, S7 addendum
 * sections 5 and 6). Server only.
 *
 * Every fact comes from its owner: the person's helpers, key 1's caps and their runs from core/agent-run, whether they
 * may use AI Centre from core/assistant-grant, and whether AI is stopped from the tenant's stop switch through its owner
 * (core/agent-registry/controls.ts tenantStoppedTx: any signed-in person of the tenant reads it, unlike AI Centre's
 * administrator-only control state). The two reads this module makes itself are one statement each, set-based, with no
 * loop per company or per row:
 *  - the companies where the person may turn on the Leave helper (their own current employment there, the employment
 *    Run now resolves, and the skill's changes offered to them there, which the grant itself checks first); and
 *  - an administrator's company choices for the runs filter (every company for a group administrator, otherwise the
 *    companies their own grants name). The runs reader decides which runs they see; the filter only narrows. */
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '@/db/client';
import {uuidArrayParam} from '@/db/sql-arrays';
import {isGroupAdmin} from '@/lib/authz-model';
import {addCalendarDays} from '@/lib/hr-date-calendar';
import {todayInKualaLumpur} from '@/lib/hr-date';
import {callerToolCandidates} from '@/core/tool-catalogue';
import {mayUseAssistant} from '@/core/assistant-grant';
import {tenantStoppedTx} from '@/core/agent-registry/controls';
import {agentByKey,listAgents,readMyAgentHelpers,readMyAgentRuns,type AgentRunRow,type AgentRunsCursor} from '@/core/agent-run';
import type {RunView} from './run-words';

export type HelperCompany=Readonly<{companyId:string;name:string}>;
const GUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The Leave agent: the only agent in the registry (core/agent-run/agents.ts). */
export const LEAVE_AGENT_KEY='leave';
/** Allowed until, when the person does not choose (ADR section 5: 30 days, at most the administrator's limit). */
export const DEFAULT_VALID_DAYS=30;
/** A runs page on these screens: the readers' default page of 20. */
export const HELPER_RUNS_PAGE=20;

/** The skill's change contracts offered to the caller in `companyId`, with no query (the grant's own steps 1 and 2). */
function offersLeaveSkill(ctx:SessionContext,companyId:string):boolean{
 const changes=new Set(agentByKey(LEAVE_AGENT_KEY)?.skills.flatMap(skill=>skill.changes)??[]);
 return callerToolCandidates(ctx,companyId).some(entry=>changes.has(entry.name)&&entry.effect==='change'&&!!entry.checkpoint);
}

/** Companies where the person may turn on the Leave helper. One statement. The grant's definer is still the authority. */
export async function grantableHelperCompanies(ctx:SessionContext):Promise<readonly HelperCompany[]>{
 if(!ctx.userId||!ctx.personId||ctx.agent)return [];
 const rows=await withTenant(ctx,tx=>tx.execute<{id:string;name:string}>(sql`select c.id::text as id,c.legal_name as name
   from public.company c
   where c.tenant_id=${ctx.tenantId}::uuid and exists(select 1 from public.employment e where e.tenant_id=c.tenant_id and e.company_id=c.id
    and e.person_id=${ctx.personId}::uuid and app.is_self_person(${ctx.personId}::uuid)
    and (e.terminated_on is null or e.terminated_on>=${todayInKualaLumpur()}::date))
   order by c.legal_name,c.id limit 50`),{readOnlySnapshot:true});
 return Object.freeze(Array.from(rows).filter(row=>offersLeaveSkill(ctx,row.id))
  .map(row=>Object.freeze({companyId:row.id.toLowerCase(),name:String(row.name??'')})));
}

/** An administrator's company choices for the runs filter. One statement. */
export async function helperRunCompanyChoices(ctx:SessionContext):Promise<readonly HelperCompany[]>{
 const group=isGroupAdmin(ctx);
 const own=[...new Set((ctx.grants??[]).filter(g=>g.role==='hr_admin'&&typeof g.companyId==='string'&&GUID.test(g.companyId))
  .map(g=>String(g.companyId).toLowerCase()))];
 if(!group&&!own.length)return [];
 const rows=await withTenant(ctx,tx=>tx.execute<{id:string;name:string}>(group
  ?sql`select c.id::text as id,c.legal_name as name from public.company c where c.tenant_id=${ctx.tenantId}::uuid order by c.legal_name,c.id limit 500`
  :sql`select c.id::text as id,c.legal_name as name from public.company c where c.tenant_id=${ctx.tenantId}::uuid and c.id=any(${uuidArrayParam(own)})
    order by c.legal_name,c.id limit 500`),{readOnlySnapshot:true});
 return Object.freeze(Array.from(rows).map(row=>Object.freeze({companyId:row.id.toLowerCase(),name:String(row.name??'')})));
}

/** A keyset cursor from the address (`?before=<instant>&beforeId=<run>`), or null. Never trusted: the reader checks it. */
export function runsCursorOf(query:Readonly<{before?:string|string[];beforeId?:string|string[]}>):AgentRunsCursor|null{
 const before=typeof query.before==='string'?query.before:null,id=typeof query.beforeId==='string'?query.beforeId:null;
 if(!before||!id||before.length>40||!Number.isFinite(Date.parse(before))||!GUID.test(id))return null;
 return {createdAt:before,id:id.toLowerCase()};
}
export function runsCursorQuery(cursor:AgentRunsCursor):string{
 return new URLSearchParams({before:cursor.createdAt,beforeId:cursor.id}).toString();
}

export function runViewOf(row:AgentRunRow,names:ReadonlyMap<string,string>):RunView{
 return Object.freeze({runId:row.runId,state:row.state,reason:row.reason,companyName:names.get(row.companyId.toLowerCase())??null,
  createdAt:row.createdAt,finishedAt:row.finishedAt,cancelRequested:row.cancelRequested});
}

export type HelperView=Readonly<{mandateId:string;companies:readonly HelperCompany[];
 limits:Readonly<{changesPerDay:number;changesPerRun:number;runsPerDay:number;stepsPerRun:number}>;validUntil:string;
 notify:'each_action'|'daily_summary';
 /** The companies' monthly AI spending limits, as US dollar amounts with two decimals, when the reader gave them. */
 spending:readonly Readonly<{company:string;usd:string}>[]}>;
export type HelperCaps=Readonly<{maxValidityDays:number;maxRunsPerDay:number;maxStepsPerRun:number;maxChangesPerDay:number}>;
export type AgentHelpersPageData=Readonly<{
 /** The person may use AI Centre (mayUseAssistant): without it they could not confirm a card. */
 mayUse:boolean;
 /** Key 1: AI helpers turned on for the group. */
 enabled:boolean;
 /** AI stopped for the group; null when it could not be confirmed (treated as stopped: nothing is offered). */
 aiStopped:boolean|null;
 caps:HelperCaps;helpers:readonly HelperView[];runs:readonly RunView[];next:string|null;
 /** This is a later page of runs (the address named a cursor). */
 paged:boolean;
 /** The grant form, offered only when the person may use AI Centre, key 1 is on and AI runs. */
 grant:Readonly<{companies:readonly HelperCompany[];agentReady:boolean}>|null;
 today:string;maxDay:string;defaultDay:string}>;

const usd=(nanos:string)=>{
 // Display only (the stored nano-dollars stay exact): whole cents, rounded down. BigInt, never a float.
 const cents=BigInt(nanos)/BigInt(10_000_000),hundred=BigInt(100);
 return `${cents/hundred}.${String(cents%hundred).padStart(2,'0')}`;
};

/** Everything the AI helpers page draws. Its reads run side by side: whether the person may use AI Centre, whether AI
 * is stopped, their helpers with key 1's caps, and one page of their runs; then, only when the grant form is offered,
 * the companies they may name and the tenant's Leave agent. */
export async function readAgentHelpersPage(ctx:SessionContext,cursor:AgentRunsCursor|null):Promise<AgentHelpersPageData>{
 const [access,stopped,mine,runs]=await Promise.all([
  mayUseAssistant(ctx),
  // The stop switch, read as the person (teras_control_read: the tenant's row). Unreadable is "not confirmed".
  withTenant(ctx,tx=>tenantStoppedTx(tx,ctx.tenantId),{readOnlySnapshot:true}).catch(()=>null),
  readMyAgentHelpers(ctx),
  readMyAgentRuns(ctx,{before:cursor,limit:HELPER_RUNS_PAGE}).catch(error=>{
   // A cursor the reader refuses (edited by hand) is the first page instead.
   if(error instanceof RangeError)return readMyAgentRuns(ctx,{limit:HELPER_RUNS_PAGE});
   throw error;
  }),
 ]);
 const caps=mine.caps,aiStopped=typeof stopped==='boolean'?stopped:null;
 const offer=access.allowed&&caps.enabled&&aiStopped===false;
 const [companies,agents]=offer?await Promise.all([grantableHelperCompanies(ctx),listAgents(ctx)]):[[],[]];
 const leave=agents.find(agent=>agent.key===LEAVE_AGENT_KEY);
 const names=new Map<string,string>();
 for(const helper of mine.helpers)for(const company of helper.companies)names.set(company.companyId.toLowerCase(),company.name);
 for(const company of companies)names.set(company.companyId,company.name);
 const spend=new Map((mine.spendLimits??[]).map(limit=>[limit.companyId.toLowerCase(),limit.monthlyNanos]));
 const today=todayInKualaLumpur(),maxDays=Math.max(1,caps.maxValidityDays);
 return Object.freeze({
  mayUse:access.allowed,enabled:caps.enabled,aiStopped,
  caps:Object.freeze({maxValidityDays:caps.maxValidityDays,maxRunsPerDay:caps.maxRunsPerDay,maxStepsPerRun:caps.maxStepsPerRun,maxChangesPerDay:caps.maxChangesPerDay}),
  helpers:Object.freeze(mine.helpers.map(helper=>Object.freeze({mandateId:helper.mandateId,
   companies:Object.freeze(helper.companies.map(company=>Object.freeze({companyId:company.companyId.toLowerCase(),name:company.name}))),
   limits:helper.limits,validUntil:helper.validUntil,notify:helper.notify,
   spending:Object.freeze(helper.companies.flatMap(company=>{const nanos=spend.get(company.companyId.toLowerCase());
    return nanos?[Object.freeze({company:company.name,usd:usd(nanos)})]:[];}))}))),
  runs:Object.freeze(runs.rows.map(row=>runViewOf(row,names))),
  next:runs.next?runsCursorQuery(runs.next):null,paged:cursor!==null,
  grant:offer?Object.freeze({companies,agentReady:!!leave?.agentId&&!leave.retired}):null,
  today,maxDay:addCalendarDays(today,maxDays),defaultDay:addCalendarDays(today,Math.min(DEFAULT_VALID_DAYS,maxDays)),
 });
}
