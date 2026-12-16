/** AI-native rebuild, slice S7 — the AI helpers page's reads (ADR 2026-12-14, S7 addendum section 5; S7 brief item 5).
 *
 * readMyAgentHelpers: the person's own active agent mandates (one active helper per person per agent, 9540), each with
 * its companies, limits, validity and notification choice, the administrator's caps for agent skills (key 1), and,
 * where the caller may read them, the companies' monthly AI spending limits. Two statements at most: the mandates with
 * their companies and key 1 in one; the spending limits in one more, only for a group administrator (the tenant's
 * spending allocation is readable to nobody else; everyone else gets null).
 *
 * readMyAgentRuns: one keyset page of the person's own runs (app.ai_agent_run_mine). readAgentRunsAdmin: one keyset page
 * of the runs an administrator may see (app.ai_agent_run_admin: a group administrator, or the companies their
 * workforce view covers). listAgents: the agents of the code registry, each with its database row when one exists
 * (app.ai_agent_list). Each one statement.
 *
 * READ BUDGET. The page: readMyAgentHelpers (1, or 2 for a group administrator) plus one runs page (1): at most 3, with
 * no loop per company or per row. test/agent-run-today-db.test.ts counts them. */
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../../db/client';
import {isGroupAdmin} from '../../lib/authz-model';
import {aiPresentationPrincipalSql} from '../ai-principal';
import {AGENTS} from './agents';
import {AGENT_SKILL_JOB_TYPE,readAgentSkillEnablement,type AgentSkillEnablement} from './enablement';

/** Active helpers the page lists at most (one per agent per person; the registry has one agent). */
export const MY_AGENT_HELPERS_MAX=20;
/** A runs page: 20 by default, at most 100 (the readers' own bound). */
export const AGENT_RUNS_PAGE=20;
export const AGENT_RUNS_PAGE_MAX=100;

export type AgentHelperCompany=Readonly<{companyId:string;name:string}>;
export type AgentHelperLimits=Readonly<{changesPerDay:number;changesPerRun:number;runsPerDay:number;stepsPerRun:number}>;
export type AgentHelper=Readonly<{mandateId:string;agentId:string;skills:readonly string[];companies:readonly AgentHelperCompany[];
 limits:AgentHelperLimits;validFrom:string;validUntil:string;notify:'each_action'|'daily_summary';createdAt:string}>;
/** A company's monthly AI spending limit, in nano US dollars as a decimal string. */
export type AgentHelperSpendLimit=Readonly<{companyId:string;monthlyNanos:string}>;
export type MyAgentHelpers=Readonly<{helpers:readonly AgentHelper[];caps:AgentSkillEnablement;
 /** Null when the caller may not read the tenant's spending allocation (anyone but a group administrator). */
 spendLimits:readonly AgentHelperSpendLimit[]|null}>;

const GUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const stamp=(value:unknown):string=>value instanceof Date?value.toISOString():new Date(String(value)).toISOString();
const int=(value:unknown):number=>Number.isSafeInteger(Number(value))?Number(value):0;

type HelperRow={id:string;agent_id:string;skills:unknown;limits:unknown;valid_from:string|Date;valid_until:string|Date;notify:string;
 created_at:string|Date;companies:unknown};
type CapsRow={enabled:boolean;max_validity_days:number;max_runs_per_day:number;max_steps_per_run:number;max_changes_per_day:number;version:number;
 changed_at:string|Date|null}|null;

function helperOf(row:HelperRow):AgentHelper{
 const limits=(typeof row.limits==='object'&&row.limits!==null?row.limits:{}) as Record<string,unknown>;
 const companies=Array.isArray(row.companies)?row.companies as {id?:unknown;name?:unknown}[]:[];
 return Object.freeze({mandateId:row.id,agentId:row.agent_id,skills:Object.freeze(Array.isArray(row.skills)?row.skills.map(String):[]),
  companies:Object.freeze(companies.map(c=>Object.freeze({companyId:String(c.id),name:String(c.name??'')}))),
  limits:Object.freeze({changesPerDay:int(limits.changesPerDay),changesPerRun:int(limits.changesPerRun),runsPerDay:int(limits.runsPerDay),
   stepsPerRun:int(limits.stepsPerRun)}),
  validFrom:stamp(row.valid_from),validUntil:stamp(row.valid_until),notify:row.notify==='daily_summary'?'daily_summary':'each_action',
  createdAt:stamp(row.created_at)});
}

/** The person's own active helpers, key 1's caps and (for a group administrator) the companies' spending limits. */
export async function readMyAgentHelpers(ctx:SessionContext):Promise<MyAgentHelpers>{
 if(!ctx.userId||ctx.agent)return Object.freeze({helpers:Object.freeze([]),caps:await readAgentSkillEnablement(ctx),spendLimits:null});
 const [row]=await withTenant(ctx,tx=>tx.execute<{helpers:HelperRow[]|null;caps:CapsRow}>(sql`select
   (select coalesce(jsonb_agg(h order by h.created_at desc,h.id desc),'[]'::jsonb) from (
     select m.id::text as id,m.agent_id::text as agent_id,m.scope->'skills' as skills,m.limits,m.valid_from,m.valid_until,m.notify,m.created_at,
      (select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',c.legal_name) order by c.legal_name,c.id),'[]'::jsonb)
        from public.company c where c.tenant_id=m.tenant_id and c.id=any(m.company_ids)) as companies
     from public.teras_mandate m
     where m.tenant_id=${ctx.tenantId}::uuid and m.job_type=${AGENT_SKILL_JOB_TYPE} and m.grantor_user_id=app.current_user_id()
      and m.revoked_at is null and m.valid_until>now()
     order by m.created_at desc,m.id desc limit ${MY_AGENT_HELPERS_MAX}) h) as helpers,
   (select to_jsonb(k) from (select enabled,max_validity_days,max_runs_per_day,max_steps_per_run,max_changes_per_day,version,changed_at
     from public.teras_mandate_job_type_enablement where tenant_id=${ctx.tenantId}::uuid and job_type=${AGENT_SKILL_JOB_TYPE}) k) as caps`),
  {readOnlySnapshot:true});
 const helpers=Object.freeze((row?.helpers??[]).map(helperOf));
 const capsRow=row?.caps??null;
 const caps:AgentSkillEnablement=capsRow?Object.freeze({enabled:capsRow.enabled===true,maxValidityDays:int(capsRow.max_validity_days),
  maxRunsPerDay:int(capsRow.max_runs_per_day),maxStepsPerRun:int(capsRow.max_steps_per_run),maxChangesPerDay:int(capsRow.max_changes_per_day),
  version:int(capsRow.version),changedAt:capsRow.changed_at===null?null:stamp(capsRow.changed_at)})
  :Object.freeze({enabled:false,maxValidityDays:90,maxRunsPerDay:1,maxStepsPerRun:8,maxChangesPerDay:20,version:0,changedAt:null});
 return Object.freeze({helpers,caps,spendLimits:await readCompanySpendLimits(ctx)});
}

/** The tenant's company spending limits, for a group administrator whose login is current; null for anyone else or
 * when the allocation cannot be read now. One statement. */
async function readCompanySpendLimits(ctx:SessionContext):Promise<readonly AgentHelperSpendLimit[]|null>{
 const proof=aiPresentationPrincipalSql(ctx);
 if(!isGroupAdmin(ctx)||proof===null)return null;
 try{
  const [row]=await withTenant(ctx,tx=>tx.execute<{principal:boolean;budgets:unknown}>(sql`select ${proof} as principal,
    app.ai_spend_status()->'budgets' as budgets`),{readOnlySnapshot:true});
  if(row?.principal!==true||!Array.isArray(row.budgets))return null;
  const limits:AgentHelperSpendLimit[]=[];
  for(const budget of row.budgets as {scopeKey?:unknown;monthlyNanos?:unknown}[]){
   const key=typeof budget?.scopeKey==='string'?budget.scopeKey:'';
   const companyId=key.startsWith('company:')?key.slice('company:'.length):'';
   if(GUID.test(companyId)&&typeof budget.monthlyNanos==='string'&&/^\d+$/.test(budget.monthlyNanos))
    limits.push(Object.freeze({companyId:companyId.toLowerCase(),monthlyNanos:budget.monthlyNanos}));
  }
  return Object.freeze(limits);
 }catch{
  // The allocation reader refuses a caller it cannot confirm: the page shows no spending limit.
  return null;
 }
}

// ── Runs ──

export type AgentRunRow=Readonly<{runId:string;mandateId:string;agentId:string;companyId:string;skillKey:string;trigger:string;state:string;
 reason:string|null;stepsDone:number;changesDone:number;createdAt:string;finishedAt:string|null;waitingReviewId:string|null;cancelRequested:boolean}>;
export type AgentRunsCursor=Readonly<{createdAt:string;id:string}>;
export type AgentRunsPageQuery=Readonly<{before?:AgentRunsCursor|null;limit?:number}>;
export type AgentRunsPage=Readonly<{rows:readonly AgentRunRow[];next:AgentRunsCursor|null}>;

function cursorOf(before:AgentRunsCursor|null|undefined):AgentRunsCursor|null{
 if(!before)return null;
 if(typeof before.id!=='string'||!GUID.test(before.id)||typeof before.createdAt!=='string'||!Number.isFinite(Date.parse(before.createdAt))
  ||before.createdAt.length>40)throw new RangeError('Invalid runs cursor');
 return {createdAt:before.createdAt,id:before.id.toLowerCase()};
}
const sizeOf=(limit:number|undefined)=>Math.min(Math.max(1,Math.trunc(limit??AGENT_RUNS_PAGE)||AGENT_RUNS_PAGE),AGENT_RUNS_PAGE_MAX-1);
function runOf(value:unknown):AgentRunRow{
 const v=value as Record<string,unknown>;
 const text=(x:unknown)=>typeof x==='string'&&x!==''?x:null;
 return Object.freeze({runId:String(v.id),mandateId:String(v.mandate_id),agentId:String(v.agent_id),companyId:String(v.company_id),
  skillKey:String(v.skill_key),trigger:String(v.trigger),state:String(v.state),reason:text(v.outcome_reason),stepsDone:int(v.steps_done),
  changesDone:int(v.changes_done),createdAt:String(v.created_at),finishedAt:text(v.finished_at),waitingReviewId:text(v.waiting_review_id),
  cancelRequested:v.cancel_requested_at!==null&&v.cancel_requested_at!==undefined});
}
/** One more row than the page is asked for: its presence is the next cursor. */
function pageOf(list:unknown,size:number):AgentRunsPage{
 const rows=(Array.isArray(list)?list:[]).map(runOf);
 const shown=rows.slice(0,size),last=shown[shown.length-1];
 return Object.freeze({rows:Object.freeze(shown),next:rows.length>size&&last?Object.freeze({createdAt:last.createdAt,id:last.runId}):null});
}

/** One keyset page of the person's own runs, newest first. One statement. */
export async function readMyAgentRuns(ctx:SessionContext,page:AgentRunsPageQuery={}):Promise<AgentRunsPage>{
 const before=cursorOf(page.before),size=sizeOf(page.limit);
 const [row]=await withTenant(ctx,tx=>tx.execute<{v:unknown}>(sql`select app.ai_agent_run_mine(${before?.createdAt??null}::timestamptz,
   ${before?.id??null}::uuid,${size+1}::integer) as v`),{readOnlySnapshot:true});
 return pageOf(row?.v,size);
}

/** One keyset page of the runs an administrator may see (a group administrator: all; otherwise the companies their
 * workforce view covers), newest first, optionally of one company. One statement. */
export async function readAgentRunsAdmin(ctx:SessionContext,page:AgentRunsPageQuery&Readonly<{companyId?:string|null}>={}):Promise<AgentRunsPage>{
 const before=cursorOf(page.before),size=sizeOf(page.limit);
 const companyId=page.companyId??null;
 if(companyId!==null&&(typeof companyId!=='string'||!GUID.test(companyId)))throw new RangeError('Invalid company');
 const [row]=await withTenant(ctx,tx=>tx.execute<{v:unknown}>(sql`select app.ai_agent_run_admin(${companyId}::uuid,
   ${before?.createdAt??null}::timestamptz,${before?.id??null}::uuid,${size+1}::integer) as v`),{readOnlySnapshot:true});
 return pageOf(row?.v,size);
}

// ── Agents ──

export type ListedAgent=Readonly<{key:string;skills:readonly string[];
 /** The tenant's agent row: null until a group administrator creates it. */
 agentId:string|null;retired:boolean}>;
/** The registry's agents, each with the tenant's row for it (app.ai_agent_list, 9540): the newest unretired one, else
 * the newest retired one, else none. One statement. */
export async function listAgents(ctx:SessionContext):Promise<readonly ListedAgent[]>{
 const [row]=await withTenant(ctx,tx=>tx.execute<{v:unknown}>(sql`select app.ai_agent_list() as v`),{readOnlySnapshot:true});
 const rows=(Array.isArray(row?.v)?row.v:[]) as {agentId?:unknown;agentKey?:unknown;retired?:unknown}[];
 return Object.freeze(AGENTS.map(agent=>{
  const mine=rows.filter(r=>r.agentKey===agent.key&&typeof r.agentId==='string'&&GUID.test(r.agentId));
  const chosen=mine.find(r=>r.retired!==true)??mine[0];
  return Object.freeze({key:agent.key,skills:Object.freeze(agent.skills.map(skill=>skill.key)),
   agentId:chosen?String(chosen.agentId).toLowerCase():null,retired:chosen?chosen.retired===true:false});
 }));
}
