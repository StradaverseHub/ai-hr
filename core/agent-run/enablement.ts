/** AI-native rebuild, slice S7 — key 1 for agent skills (ADR 2026-12-14, S4 addendum section 2; S7 brief item 2).
 *
 * A group administrator turns agent skills on for the tenant, with the ceilings every agent mandate and run is held
 * to: how long a grant may last, runs a day, steps a run and changes a day. It is the `agent_skill` row of the job
 * types key 1 already holds (teras_mandate_job_type_enablement, 0924; the two agent columns from 9520), written exactly
 * as core/mandates/mandates.ts setJobTypeEnablement writes the other job types: the Access configuration write lock,
 * the same authority statement, one upsert and the same audit event. Row-level security refuses the write to anyone
 * else as well. The grant definer (app.ai_agent_mandate_grant) and the run guard read the row; nothing here decides.
 *
 * READ BUDGET. The writer: the lock, the authority statement, the upsert and the event, in one transaction. The
 * reader: one statement. */
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../../db/client';
import {actorOf,appendEvent} from '../../db/events';
import {isGroupAdmin} from '../../lib/authz-model';
import {lockAccessConfigurationWriteTx} from '../access-configuration-lock';
import {MandateRefused} from '../mandates/job-types';

export const AGENT_SKILL_JOB_TYPE='agent_skill';
/** The column bounds (0924 and 9520). */
export const AGENT_SKILL_CEILINGS=Object.freeze({maxValidityDays:{min:1,max:365},maxRunsPerDay:{min:1,max:24},maxStepsPerRun:{min:1,max:12},
 maxChangesPerDay:{min:1,max:50}});
/** The column defaults (0924 and 9520): what the definers read when the row has never been written. */
export const AGENT_SKILL_DEFAULTS=Object.freeze({maxValidityDays:90,maxRunsPerDay:1,maxStepsPerRun:8,maxChangesPerDay:20});

export type AgentSkillEnablementInput=Readonly<{enabled:boolean;maxValidityDays:number;maxRunsPerDay:number;maxStepsPerRun:number;
 maxChangesPerDay:number}>;
/** Key 1 as stored. `version` is 0 and `changedAt` null when no administrator has ever written it (skills are off). */
export type AgentSkillEnablement=Readonly<{enabled:boolean;maxValidityDays:number;maxRunsPerDay:number;maxStepsPerRun:number;
 maxChangesPerDay:number;version:number;changedAt:string|null}>;

type Row={enabled:boolean;max_validity_days:number;max_runs_per_day:number;max_steps_per_run:number;max_changes_per_day:number;
 version:number;changed_at:string|Date|null};
const capture=(ctx:SessionContext):SessionContext=>({...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))});
const intIn=(value:unknown,bound:Readonly<{min:number;max:number}>)=>typeof value==='number'&&Number.isInteger(value)&&value>=bound.min&&value<=bound.max;
const stamp=(value:string|Date|null)=>value===null?null:value instanceof Date?value.toISOString():new Date(value).toISOString();
function shaped(row:Row|undefined):AgentSkillEnablement{
 if(!row)return Object.freeze({enabled:false,...AGENT_SKILL_DEFAULTS,version:0,changedAt:null});
 return Object.freeze({enabled:row.enabled===true,maxValidityDays:Number(row.max_validity_days),maxRunsPerDay:Number(row.max_runs_per_day),
  maxStepsPerRun:Number(row.max_steps_per_run),maxChangesPerDay:Number(row.max_changes_per_day),version:Number(row.version),
  changedAt:stamp(row.changed_at)});
}

/** Turns agent skills on or off for the tenant, with its ceilings. Group administrators only (MandateRefused
 * 'not_administrator'); a value outside its column's bounds is MandateRefused 'invalid'. Audited. */
export async function setAgentSkillEnablement(supplied:SessionContext,input:AgentSkillEnablementInput):Promise<AgentSkillEnablement>{
 const ctx=capture(supplied);
 if(!ctx.userId||ctx.agent||!isGroupAdmin(ctx))throw new MandateRefused('not_administrator');
 const p={...input};
 if(typeof p.enabled!=='boolean'||!intIn(p.maxValidityDays,AGENT_SKILL_CEILINGS.maxValidityDays)||!intIn(p.maxRunsPerDay,AGENT_SKILL_CEILINGS.maxRunsPerDay)
  ||!intIn(p.maxStepsPerRun,AGENT_SKILL_CEILINGS.maxStepsPerRun)||!intIn(p.maxChangesPerDay,AGENT_SKILL_CEILINGS.maxChangesPerDay))
  throw new MandateRefused('invalid');
 return withTenant(ctx,async tx=>{
  await lockAccessConfigurationWriteTx(tx,ctx.tenantId);
  const [authority]=await tx.execute<{ok:boolean}>(sql`select app.principal_snapshot_current() is true and app.is_group_admin() is true and not app.login_blocked(app.current_user_id()) as ok`);
  if(authority?.ok!==true)throw new MandateRefused('not_administrator');
  const [row]=await tx.execute<Row>(sql`insert into public.teras_mandate_job_type_enablement(tenant_id,job_type,enabled,max_validity_days,
    max_runs_per_day,max_steps_per_run,max_changes_per_day,changed_by_user_id,changed_at)
   values(${ctx.tenantId}::uuid,${AGENT_SKILL_JOB_TYPE},${p.enabled},${p.maxValidityDays},${p.maxRunsPerDay},${p.maxStepsPerRun},
    ${p.maxChangesPerDay},${ctx.userId}::uuid,now())
   on conflict(tenant_id,job_type) do update set enabled=excluded.enabled,max_validity_days=excluded.max_validity_days,
    max_runs_per_day=excluded.max_runs_per_day,max_steps_per_run=excluded.max_steps_per_run,max_changes_per_day=excluded.max_changes_per_day,
    changed_by_user_id=excluded.changed_by_user_id,changed_at=excluded.changed_at
   returning enabled,max_validity_days,max_runs_per_day,max_steps_per_run,max_changes_per_day,version,changed_at`);
  const stored=shaped(row);
  await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'teras-mandate-job-type',aggregateId:ctx.tenantId,
   eventType:p.enabled?'teras-mandate.job-type-enabled':'teras-mandate.job-type-disabled',actor:actorOf(ctx),
   payload:{jobType:AGENT_SKILL_JOB_TYPE,maxValidityDays:stored.maxValidityDays,maxRunsPerDay:stored.maxRunsPerDay,
    maxStepsPerRun:stored.maxStepsPerRun,maxChangesPerDay:stored.maxChangesPerDay,version:stored.version}});
  return stored;
 });
}

/** Key 1 for agent skills as stored, for any signed-in person of the tenant (the grant form shows the ceilings). One
 * statement. */
export async function readAgentSkillEnablement(ctx:SessionContext):Promise<AgentSkillEnablement>{
 const [row]=await withTenant(ctx,tx=>tx.execute<Row>(sql`select enabled,max_validity_days,max_runs_per_day,max_steps_per_run,
   max_changes_per_day,version,changed_at from public.teras_mandate_job_type_enablement
  where tenant_id=${ctx.tenantId}::uuid and job_type=${AGENT_SKILL_JOB_TYPE}`),{readOnlySnapshot:true});
 return shaped(row);
}
