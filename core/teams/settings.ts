/** AI-native rebuild, phase 1 slice P1-6 — a team's stored settings (10270): its autonomy choice and its people.
 *
 * The dial is Off, Suggest or Ask first (the default, when no row exists). It decides what the team may offer: Off offers
 * nothing, Suggest says what is ready and leaves the change to its own page, Ask first prepares the change for a person to
 * confirm. "Do and tell me" is not offered: agents may not make changes on their own yet. The loops' checks have their own
 * switches and are not changed by the dial.
 *
 * Members are the people who approve or handle exceptions. Membership grants nothing; what a member sees and does comes from
 * their own role. Names are read under the viewer's row security, so a person the viewer may not see has no name here.
 *
 * Writes are a current group administrator's, checked here, again from the database under the Access configuration lock, and
 * by row security; each appends its audit event in the same transaction. Nothing here reaches a model.
 *
 * READ BUDGET. readTeam: one transaction, two statements. teamDial: one statement. searchTeamLogins: two. */
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext,type Tx} from '../../db/client';
import {actorOf,appendEvent} from '../../db/events';
import {isGroupAdmin} from '../../lib/authz-model';
import {lockAccessConfigurationWriteTx} from '../access-configuration-lock';
import {MAX_TEAM_MEMBERS,TEAM_DIALS,TEAM_DUTIES,isTeamKey,type TeamDial,type TeamDuty,type TeamKey} from './definitions';

export type TeamMember=Readonly<{appUserId:string;duty:TeamDuty;name:string|null;active:boolean}>;
export type TeamSettings=Readonly<{dial:TeamDial;members:readonly TeamMember[]}>;
export type TeamLogin=Readonly<{appUserId:string;name:string;employeeCode:string|null}>;
export class TeamSettingError extends Error{
 constructor(readonly code:'not_administrator'|'invalid'|'full'){super('team setting refused: '+code);this.name='TeamSettingError';}
}
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_DIAL:TeamDial='ask_first';

async function dialTx(tx:Tx,ctx:SessionContext,team:TeamKey):Promise<TeamDial>{
 const [row]=await tx.execute<{dial:TeamDial}>(sql`select dial from public.ai_team_setting where tenant_id=${ctx.tenantId}::uuid and team_key=${team}`);
 return row?.dial??DEFAULT_DIAL;
}
/** The team's autonomy choice, for whatever the team is about to offer or carry out. */
export function teamDial(ctx:SessionContext,team:TeamKey):Promise<TeamDial>{
 return withTenant(ctx,tx=>dialTx(tx,ctx,team),{readOnlySnapshot:true});
}

export function readTeam(ctx:SessionContext,team:TeamKey):Promise<TeamSettings>{
 return withTenant(ctx,async tx=>{
  const dial=await dialTx(tx,ctx,team);
  const rows=await tx.execute<{app_user_id:string;duty:TeamDuty;name:string|null;active:boolean|null}>(sql`select member.app_user_id::text,member.duty,
    person.full_name as name,login.archived_at is null and login.id is not null as active
   from public.ai_team_member member
   left join public.app_user login on login.id=member.app_user_id and login.tenant_id=member.tenant_id
   left join public.person person on person.id=login.person_id and person.tenant_id=login.tenant_id
   where member.tenant_id=${ctx.tenantId}::uuid and member.team_key=${team}
   order by member.duty,person.full_name nulls last,member.app_user_id limit ${MAX_TEAM_MEMBERS}`);
  return Object.freeze({dial,members:Object.freeze(rows.map(row=>Object.freeze({appUserId:row.app_user_id,duty:row.duty,name:row.name,
   // A login the viewer may not read is not called turned off.
   active:row.name===null||row.active===true})))});
 },{readOnlySnapshot:true});
}

/** A group administrator's write: the lock, the authority as the database holds it now, then the change and its event. */
async function administer<T>(ctx:SessionContext,team:unknown,work:(tx:Tx,team:TeamKey)=>Promise<T>):Promise<T>{
 if(!ctx.userId||ctx.agent||!isGroupAdmin(ctx))throw new TeamSettingError('not_administrator');
 if(!isTeamKey(team))throw new TeamSettingError('invalid');
 return withTenant(ctx,async tx=>{
  await lockAccessConfigurationWriteTx(tx,ctx.tenantId);
  const [authority]=await tx.execute<{ok:boolean}>(sql`select app.principal_snapshot_current() is true and app.is_group_admin() is true and not app.login_blocked(app.current_user_id()) as ok`);
  if(authority?.ok!==true)throw new TeamSettingError('not_administrator');
  return work(tx,team);
 });
}
const record=(tx:Tx,ctx:SessionContext,eventType:string,payload:Record<string,unknown>)=>
 appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'ai-team',aggregateId:ctx.tenantId,eventType,actor:actorOf(ctx),payload});

export function setTeamDial(ctx:SessionContext,input:Readonly<{team:unknown;dial:unknown}>):Promise<void>{
 const dial=TEAM_DIALS.find(value=>value===input.dial);
 if(!dial)return Promise.reject(new TeamSettingError('invalid'));
 return administer(ctx,input.team,async(tx,team)=>{
  const from=await dialTx(tx,ctx,team);
  if(from===dial)return;
  await tx.execute(sql`insert into public.ai_team_setting(tenant_id,team_key,dial,changed_by_user_id) values(${ctx.tenantId}::uuid,${team},${dial},${ctx.userId}::uuid)
   on conflict(tenant_id,team_key) do update set dial=excluded.dial,changed_by_user_id=excluded.changed_by_user_id,changed_at=now()`);
  await record(tx,ctx,'ai-team.autonomy-changed',{team,from,to:dial});
 });
}

function memberInput(input:Readonly<{appUserId:unknown;duty:unknown}>):{appUserId:string;duty:TeamDuty}{
 const duty=TEAM_DUTIES.find(value=>value===input.duty);
 if(!duty||typeof input.appUserId!=='string'||!UUID.test(input.appUserId))throw new TeamSettingError('invalid');
 return {appUserId:input.appUserId.toLowerCase(),duty};
}
export async function addTeamMember(ctx:SessionContext,input:Readonly<{team:unknown;appUserId:unknown;duty:unknown}>):Promise<void>{
 const {appUserId,duty}=memberInput(input);
 return administer(ctx,input.team,async(tx,team)=>{
  const [facts]=await tx.execute<{login:boolean;n:number}>(sql`select
    exists(select 1 from public.app_user login where login.id=${appUserId}::uuid and login.tenant_id=${ctx.tenantId}::uuid and login.archived_at is null and login.person_id is not null) as login,
    (select count(*)::int from public.ai_team_member where tenant_id=${ctx.tenantId}::uuid and team_key=${team}) as n`);
  if(facts?.login!==true)throw new TeamSettingError('invalid');
  if(Number(facts.n)>=MAX_TEAM_MEMBERS)throw new TeamSettingError('full');
  const added=await tx.execute(sql`insert into public.ai_team_member(tenant_id,team_key,app_user_id,duty,added_by_user_id)
   values(${ctx.tenantId}::uuid,${team},${appUserId}::uuid,${duty},${ctx.userId}::uuid) on conflict do nothing returning app_user_id`);
  if(added.length)await record(tx,ctx,'ai-team.member-added',{team,appUserId,duty});
 });
}
export async function removeTeamMember(ctx:SessionContext,input:Readonly<{team:unknown;appUserId:unknown;duty:unknown}>):Promise<void>{
 const {appUserId,duty}=memberInput(input);
 return administer(ctx,input.team,async(tx,team)=>{
  const gone=await tx.execute(sql`delete from public.ai_team_member where tenant_id=${ctx.tenantId}::uuid and team_key=${team} and app_user_id=${appUserId}::uuid and duty=${duty} returning app_user_id`);
  if(gone.length)await record(tx,ctx,'ai-team.member-removed',{team,appUserId,duty});
 });
}

/** People with a current login, by name or Employee ID, for the member picker: at most 20. A group administrator's. */
export async function searchTeamLogins(ctx:SessionContext,term:unknown):Promise<readonly TeamLogin[]>{
 if(!ctx.userId||ctx.agent||!isGroupAdmin(ctx))throw new TeamSettingError('not_administrator');
 const query=typeof term==='string'?term.trim():'';
 if(query.length<2||query.length>100)return [];
 // The trigram indexes' own expressions (7320).
 const pattern='%'+query.toLowerCase().replace(/[\\%_]/g,char=>'\\'+char)+'%';
 return withTenant(ctx,async tx=>{
  const [authority]=await tx.execute<{ok:boolean}>(sql`select app.is_group_admin() is true as ok`);
  if(authority?.ok!==true)throw new TeamSettingError('not_administrator');
  const rows=await tx.execute<{id:string;name:string;code:string|null}>(sql`with found as (
    select person.id from public.person person where person.tenant_id=${ctx.tenantId}::uuid and lower(person.full_name collate "C") like ${pattern}
    union select employment.person_id from public.employment employment where employment.tenant_id=${ctx.tenantId}::uuid and lower(coalesce(employment.employee_code,'') collate "C") like ${pattern})
   select login.id::text as id,person.full_name as name,(select employment.employee_code from public.employment employment
     where employment.person_id=person.id and employment.tenant_id=person.tenant_id order by employment.terminated_on desc nulls first,employment.hired_on desc limit 1) as code
   from found join public.person person on person.id=found.id join public.app_user login on login.person_id=person.id and login.tenant_id=person.tenant_id and login.archived_at is null
   where person.tenant_id=${ctx.tenantId}::uuid order by person.full_name,login.id limit 20`);
  return rows.map(row=>Object.freeze({appUserId:row.id,name:row.name,employeeCode:row.code}));
 },{readOnlySnapshot:true});
}
