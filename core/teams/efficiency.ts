/** AI-native rebuild, phase 1 slice P1-7 — a team's efficiency: its people and its agents on the same kinds of work
 * (migration 10280, docs/adr/2026-12-14-ai-native-rebuild.md).
 *
 * Only a holder of "Workforce insights" (ai.workforce_insights) reads it, checked here and again by the database reader.
 * Every figure is a tenant-wide total per kind of work, from records the loops, the change reviews and payroll already
 * keep (app.ai_team_efficiency). People are counted as a group: nothing here names, scores or ranks a person.
 *
 * People's time is never recorded. It is the team's standard minutes for a kind of work times its items, set by a holder
 * and shown as an estimate (owner, 21 December 2026: "Standard time"). An agent's time is measured, where its run records
 * when it started and finished.
 *
 * The suggestions are rules over these counts, each with a minimum number of items; a person decides each one. None of
 * them is about a named person, and none about staffing.
 *
 * READ BUDGET. readTeamEfficiency: one transaction, three statements. setStandardTime: one transaction. */
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext,type Tx} from '../../db/client';
import {actorOf,appendEvent} from '../../db/events';
import {instantFromKualaLumpurLocal,todayInKualaLumpur,addCalendarMonths} from '../../lib/hr-date';
import {isTeamKey,type TeamKey} from './definitions';

export const WORKFORCE_INSIGHTS='ai.workforce_insights' as const;
/** Who does a kind of work: agents, people, or both. `person_only` work is never offered to an agent. */
export type WorkShape='agent'|'person'|'both'|'person_only';
export const PAYROLL_WORK=Object.freeze([
 {kind:'pre_salary_checks',shape:'agent'},
 {kind:'pre_salary_follow_up',shape:'person'},
 {kind:'clock_out_fixes',shape:'both'},
 {kind:'draft_runs',shape:'agent'},
 {kind:'salary_checks',shape:'agent'},
 {kind:'salary_follow_up',shape:'person'},
 {kind:'payroll_close',shape:'person_only'},
 {kind:'audit_checks',shape:'agent'},
] as const satisfies readonly {kind:string;shape:WorkShape}[]);
export type WorkKind=(typeof PAYROLL_WORK)[number]['kind'];
export const isWorkKind=(value:unknown):value is WorkKind=>PAYROLL_WORK.some(work=>work.kind===value);
export const EFFICIENCY_RANGES=Object.freeze(['this_month','last_month','last_3_months'] as const);
export type EfficiencyRange=(typeof EFFICIENCY_RANGES)[number];
/** The fewest items a suggestion is made from. */
export const MIN_ITEMS=20;
export const MAX_STANDARD_MINUTES=480;

export type WorkRow=Readonly<{kind:WorkKind;shape:WorkShape;
 agentItems:number|null;agentSeconds:number|null;agentUndone:number|null;agentChanged:number|null;
 personItems:number|null;personKept:number|null;personChanged:number|null;
 standardMinutes:number|null;
 /** standardMinutes × personItems; null without a standard time. */
 personMinutes:number|null}>;
export type Suggestion=Readonly<{kind:WorkKind;rule:'check_may_be_redundant'|'agent_unused'|'agent_often_corrected';items:number;corrected?:number}>;
export type TeamEfficiency=Readonly<{allowed:false}>|Readonly<{allowed:true;range:EfficiencyRange;from:string;to:string;rows:readonly WorkRow[];
 totals:Readonly<{agentItems:number;personItems:number;agentSeconds:number;personMinutes:number|null}>;suggestions:readonly Suggestion[]}>;

export class EfficiencyError extends Error{
 constructor(readonly code:'not_allowed'|'invalid'){super('team efficiency refused: '+code);this.name='EfficiencyError';}
}

/** The range as Kuala Lumpur calendar days, [from, to): whole months, the current one included. */
export function efficiencyRange(range:EfficiencyRange,now:Date=new Date()):{from:string;to:string}{
 const first=todayInKualaLumpur(now).slice(0,8)+'01';
 if(range==='last_month')return {from:addCalendarMonths(first,-1),to:first};
 return {from:range==='last_3_months'?addCalendarMonths(first,-2):first,to:addCalendarMonths(first,1)};
}
const instant=(day:string)=>{const at=instantFromKualaLumpurLocal(`${day}T00:00`);if(at===null)throw new EfficiencyError('invalid');return new Date(at).toISOString();};

async function allowedTx(tx:Tx):Promise<boolean>{
 const [row]=await tx.execute<{ok:boolean|null}>(sql`select app.access_capability_allowed(${WORKFORCE_INSIGHTS},null) is true and app.current_agent_principal() is null as ok`);
 return row?.ok===true;
}

const num=(value:unknown):number|null=>value===null||value===undefined?null:Number(value);
export function suggestionsFor(rows:readonly WorkRow[],range:EfficiencyRange):Suggestion[]{
 const out:Suggestion[]=[];
 for(const row of rows){
  if(row.shape==='person'&&row.personItems!==null&&row.personItems>=MIN_ITEMS&&row.personKept===row.personItems)
   out.push({kind:row.kind,rule:'check_may_be_redundant',items:row.personItems});
  const corrected=(row.agentUndone??0)+(row.agentChanged??0);
  if(row.agentItems!==null&&row.agentItems>=MIN_ITEMS&&corrected*100>row.agentItems)
   out.push({kind:row.kind,rule:'agent_often_corrected',items:row.agentItems,corrected});
  // An unused agent is only said of a range long enough to mean it.
  if(range==='last_3_months'&&row.shape==='agent'&&row.agentItems===0)out.push({kind:row.kind,rule:'agent_unused',items:0});
 }
 return out;
}

export async function readTeamEfficiency(ctx:SessionContext,team:unknown,range:unknown,now:Date=new Date()):Promise<TeamEfficiency>{
 if(!isTeamKey(team))throw new EfficiencyError('invalid');
 const chosen:EfficiencyRange=EFFICIENCY_RANGES.find(value=>value===range)??'this_month';
 if(!ctx.userId||ctx.agent)return {allowed:false};
 const {from,to}=efficiencyRange(chosen,now);
 return withTenant(ctx,async tx=>{
  if(!await allowedTx(tx))return {allowed:false} as const;
  const minutes=new Map((await tx.execute<{work_kind:string;minutes:number}>(sql`select work_kind,minutes from public.ai_team_standard_time
   where tenant_id=${ctx.tenantId}::uuid and team_key=${team}`)).map(row=>[row.work_kind,Number(row.minutes)]));
  const counted=new Map((await tx.execute<Record<string,unknown>&{work_kind:string}>(sql`select * from app.ai_team_efficiency(${team},${instant(from)}::timestamptz,${instant(to)}::timestamptz)`))
   .map(row=>[row.work_kind,row]));
  const rows:WorkRow[]=PAYROLL_WORK.map(({kind,shape})=>{
   const row:Record<string,unknown>=counted.get(kind)??{};
   const personItems=num(row.person_items),standard=minutes.get(kind)??null;
   return Object.freeze({kind,shape,agentItems:num(row.agent_items),agentSeconds:num(row.agent_seconds),agentUndone:num(row.agent_undone),agentChanged:num(row.agent_changed),
    personItems,personKept:num(row.person_kept),personChanged:num(row.person_changed),standardMinutes:standard,
    personMinutes:standard!==null&&personItems!==null?standard*personItems:null});
  });
  const people=rows.filter(row=>row.personItems!==null&&row.personItems>0);
  return Object.freeze({allowed:true as const,range:chosen,from,to,rows:Object.freeze(rows),
   totals:Object.freeze({agentItems:rows.reduce((n,row)=>n+(row.agentItems??0),0),personItems:rows.reduce((n,row)=>n+(row.personItems??0),0),
    agentSeconds:rows.reduce((n,row)=>n+(row.agentSeconds??0),0),
    // Only a total every counted kind contributes to: one kind without a standard time leaves the total unknown.
    personMinutes:people.every(row=>row.personMinutes!==null)?people.reduce((n,row)=>n+(row.personMinutes??0),0):null}),
   suggestions:Object.freeze(suggestionsFor(rows,chosen))});
 },{readOnlySnapshot:true});
}

/** A holder sets, changes or clears (null) the standard minutes of one kind of work. */
export async function setStandardTime(ctx:SessionContext,input:Readonly<{team:unknown;kind:unknown;minutes:unknown}>):Promise<void>{
 if(!ctx.userId||ctx.agent)throw new EfficiencyError('not_allowed');
 const {team,kind}=input;
 const minutes=input.minutes===null||input.minutes===''?null:Number(input.minutes);
 if(!isTeamKey(team)||!isWorkKind(kind)||(minutes!==null&&(!Number.isInteger(minutes)||minutes<1||minutes>MAX_STANDARD_MINUTES)))throw new EfficiencyError('invalid');
 const teamKey:TeamKey=team;
 await withTenant(ctx,async tx=>{
  if(!await allowedTx(tx))throw new EfficiencyError('not_allowed');
  const [before]=await tx.execute<{minutes:number}>(sql`select minutes from public.ai_team_standard_time where tenant_id=${ctx.tenantId}::uuid and team_key=${teamKey} and work_kind=${kind} for update`);
  const from=before?Number(before.minutes):null;
  if(from===minutes)return;
  if(minutes===null)await tx.execute(sql`delete from public.ai_team_standard_time where tenant_id=${ctx.tenantId}::uuid and team_key=${teamKey} and work_kind=${kind}`);
  else await tx.execute(sql`insert into public.ai_team_standard_time(tenant_id,team_key,work_kind,minutes,changed_by_user_id) values(${ctx.tenantId}::uuid,${teamKey},${kind},${minutes},${ctx.userId}::uuid)
   on conflict(tenant_id,team_key,work_kind) do update set minutes=excluded.minutes,changed_by_user_id=excluded.changed_by_user_id,changed_at=now()`);
  await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'ai-team',aggregateId:ctx.tenantId,eventType:'ai-team.standard-time-changed',actor:actorOf(ctx),
   payload:{team:teamKey,kind,from,to:minutes}});
 });
}
