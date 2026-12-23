/** AI-native rebuild, phase 4 slice P4-3 — a customer's own teams (migration 10500; docs/adr/2026-12-14-ai-native-rebuild.md).
 *
 * Owner, 22 December 2026 ("Build as recommended"): a group administrator builds a team only from the loops AI Centre
 * already has (./own-team-rules.ts). A team has no stage, tool, contract, agent or grant of its own, so it runs nothing:
 * the Teams page shows its loops' stages as descriptions. Being on a team grants nothing; names are read under the
 * viewer's row security, as the Payroll team's members are (./settings.ts).
 *
 * Off by default (D5): the server setting AIHR_OWN_TEAMS_COMPANIES lists the companies it is shown for, as
 * AIHR_ASK_EVERY_PAGE_COMPANIES does (core/teras-wiring/ask-page.ts). Unset, empty or any malformed entry is off for
 * everyone. A team belongs to the tenant, so it is shown when the caller's current company context (the admin company
 * picker's choice; every company their role covers when none is picked) holds a listed company. Off, the reads read nothing and every
 * write is refused; stored teams stay as they are, hidden.
 *
 * Writes are a current group administrator's (D4), checked here, again from the database under the Access configuration
 * lock and by row security; each appends its audit event in the same transaction. Reads take no lock. Nothing here reaches
 * a model.
 *
 * READ BUDGET. readOwnTeams: nothing while off; else one read-only transaction, one statement (the teams, at most 20, with
 * their people's names and their saved asks). createOwnTeam and editOwnTeam: one transaction, the lock, the authority, one
 * facts statement, the write and its event. archiveOwnTeam: the lock, the authority, the write and its event.
 *
 * P4-4, saved asks (migration 10510; owner D2, 22 December 2026). A team keeps at most ten: each a short instruction and
 * the catalogue's read tools it may use (./saved-ask-rules.ts). Written as a team is, by a current group administrator
 * under the same lock, recheck and audit events (`ai-own-team.ask-added`, `.ask-changed`, `.ask-removed`): the lock, the
 * authority, one statement that reads the team's asks, the write and its event (an unchanged edit writes and records
 * nothing). readSavedAsk is what Run reads: nothing while off; else one read-only transaction, one statement, under the
 * table's row security (a group administrator, or a member of the team). Nothing here reaches a model: Run itself is an
 * Ask turn (app/assistant/turn-stream.ts askFromSavedAsk).
 *
 * P4-5, saved asks for the team's people (owner, 22 December 2026: group administrators build them, the team's people run
 * them). readMemberSavedAsks is what the floating chat lists: nothing while off; else one read-only transaction, one
 * statement, under the same row security, keeping only the teams whose people include the caller as the database names
 * them. It takes no lock and writes nothing. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext,type Tx} from '../../db/client';
import {actorOf,appendEvent} from '../../db/events';
import {uuidArrayParam} from '../../db/sql-arrays';
import {isGroupAdmin} from '../../lib/authz-model';
import {lockAccessConfigurationWriteTx} from '../access-configuration-lock';
import {TEAM_DIALS,TEAM_DUTIES,type TeamDial,type TeamDuty} from './definitions';
import {MAX_OWN_TEAMS,ownTeamLoop,parseOwnTeamInput,type OwnTeamInput,type OwnTeamProblem} from './own-team-rules';
import {MAX_SAVED_ASKS,isSavedAskTool,parseSavedAskInput,type SavedAskInput,type SavedAskProblem,type SavedAskTool} from './saved-ask-rules';

export const OWN_TEAMS_COMPANIES_VAR='AIHR_OWN_TEAMS_COMPANIES';
const COMPANY_ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_COMPANIES=200;

/** The companies own teams are shown for, lower-cased; empty when the setting is unset or malformed. */
export function ownTeamsCompanies():ReadonlySet<string>{
 // Read by its literal name (test/module-catalog-drift.test.ts checks every process.env lookup by name).
 const raw=process.env.AIHR_OWN_TEAMS_COMPANIES?.trim()??'';
 if(!raw)return new Set();
 const ids=raw.split(',').map(entry=>entry.trim().toLowerCase());
 if(ids.length>MAX_COMPANIES||ids.some(id=>!COMPANY_ID.test(id)))return new Set();
 return new Set(ids);
}
/** Whether own teams are on for a caller whose current company context is `companyIds`. */
export function ownTeamsOn(companyIds:readonly string[]):boolean{
 const listed=ownTeamsCompanies();
 return listed.size>0&&companyIds.some(id=>typeof id==='string'&&listed.has(id.toLowerCase()));
}

export type OwnTeamMember=Readonly<{appUserId:string;duty:TeamDuty;name:string|null;active:boolean}>;
/** P4-4: one saved ask of a team, as stored. */
export type SavedAsk=Readonly<{id:string;instruction:string;tools:readonly SavedAskTool[]}>;
export type OwnTeam=Readonly<{id:string;name:string;job:string;loops:readonly string[];dial:TeamDial;members:readonly OwnTeamMember[];asks:readonly SavedAsk[]}>;
export type OwnTeamsView=Readonly<{enabled:false}>|Readonly<{enabled:true;teams:readonly OwnTeam[]}>;
export type OwnTeamErrorCode='off'|'not_administrator'|'full'|'duplicate'|'not_found'|OwnTeamProblem|SavedAskProblem;
export class OwnTeamError extends Error{
 constructor(readonly code:OwnTeamErrorCode){super('own team refused: '+code);this.name='OwnTeamError';}
}
const OFF:OwnTeamsView=Object.freeze({enabled:false});

type MemberRow={appUserId:string;duty:string;name:string|null;active:boolean|null};
function memberOf(row:MemberRow):OwnTeamMember|null{
 const duty=TEAM_DUTIES.find(value=>value===row.duty);
 if(!duty||typeof row.appUserId!=='string')return null;
 // A login the viewer may not read is not called turned off.
 return Object.freeze({appUserId:row.appUserId,duty,name:row.name??null,active:row.name===null||row.name===undefined||row.active===true});
}
/** The stored asks as the rules admit them now: a tool no longer a read tool in code is left out, and an ask left with
 * none is not drawn (as a loop no longer in code is left out of a team). */
function savedAsksOf(value:unknown):readonly SavedAsk[]{
 return Object.freeze((Array.isArray(value)?value:[]).flatMap((entry:unknown):SavedAsk[]=>{
  const row=(entry!==null&&typeof entry==='object'?entry:{}) as Record<string,unknown>;
  const tools=(Array.isArray(row.tools)?row.tools:[]).filter(isSavedAskTool);
  if(typeof row.id!=='string'||!UUID.test(row.id)||typeof row.instruction!=='string'||!tools.length)return [];
  return [Object.freeze({id:row.id,instruction:row.instruction,tools:Object.freeze(tools)})];
 }));
}

/** The tenant's own teams the caller may see: all of them for a group administrator, else those they are on. */
export async function readOwnTeams(ctx:SessionContext,companyIds:readonly string[]):Promise<OwnTeamsView>{
 if(!ownTeamsOn(companyIds))return OFF;
 const rows=await withTenant(ctx,tx=>tx.execute<{id:string;name:string;job:string;loops:string[];dial:string;members:MemberRow[]|null;asks:unknown}>(sql`with team as (
    select id,name,job,loops,dial,members,asks from public.ai_own_team
    where tenant_id=${ctx.tenantId}::uuid and archived_at is null order by lower(name),id limit ${MAX_OWN_TEAMS}),
   member as (
    select team.id as team_id,entry."appUserId"::uuid as app_user_id,entry.duty
    from team cross join lateral jsonb_to_recordset(team.members) as entry("appUserId" text,duty text)),
   named as (
    select member.team_id,jsonb_agg(jsonb_build_object('appUserId',member.app_user_id::text,'duty',member.duty,'name',person.full_name,
      'active',login.id is not null and login.archived_at is null) order by member.duty,person.full_name nulls last,member.app_user_id) as members
    from member
    left join public.app_user login on login.id=member.app_user_id and login.tenant_id=${ctx.tenantId}::uuid
    left join public.person person on person.id=login.person_id and person.tenant_id=login.tenant_id
    group by member.team_id)
   select team.id::text as id,team.name,team.job,team.loops,team.dial,named.members,team.asks
   from team left join named on named.team_id=team.id
   order by lower(team.name),team.id`),{readOnlySnapshot:true});
 return Object.freeze({enabled:true,teams:Object.freeze(rows.map(row=>Object.freeze({id:row.id,name:row.name,job:row.job,
  // A loop no longer in code is left out rather than drawn without its stages.
  loops:Object.freeze((row.loops??[]).filter(key=>ownTeamLoop(key)!==undefined)),
  dial:TEAM_DIALS.find(value=>value===row.dial)??'ask_first',
  members:Object.freeze((row.members??[]).map(memberOf).filter((member):member is OwnTeamMember=>member!==null)),
  asks:savedAsksOf(row.asks)})))});
}

/** A group administrator's write: the switch, the lock, the authority as the database holds it now, then the change. */
async function administer<T>(ctx:SessionContext,companyIds:readonly string[],work:(tx:Tx)=>Promise<T>):Promise<T>{
 if(!ownTeamsOn(companyIds))throw new OwnTeamError('off');
 if(!ctx.userId||ctx.agent||!isGroupAdmin(ctx))throw new OwnTeamError('not_administrator');
 return withTenant(ctx,async tx=>{
  await lockAccessConfigurationWriteTx(tx,ctx.tenantId);
  const [authority]=await tx.execute<{ok:boolean}>(sql`select app.principal_snapshot_current() is true and app.is_group_admin() is true and not app.login_blocked(app.current_user_id()) as ok`);
  if(authority?.ok!==true)throw new OwnTeamError('not_administrator');
  return work(tx);
 });
}
const record=(tx:Tx,ctx:SessionContext,teamId:string,eventType:string,payload:Record<string,unknown>)=>
 appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'ai-own-team',aggregateId:teamId,eventType,actor:actorOf(ctx),payload:{teamId,...payload}});
function parsed(raw:unknown):OwnTeamInput{
 const result=parseOwnTeamInput(raw);
 if(!result.ok)throw new OwnTeamError(result.problem);
 return result.value;
}
const teamId=(raw:unknown):string=>{
 const id=(raw!==null&&typeof raw==='object'?(raw as Record<string,unknown>).id:undefined);
 if(typeof id!=='string'||!UUID.test(id))throw new OwnTeamError('not_found');
 return id.toLowerCase();
};
const stored=(team:OwnTeamInput)=>({name:team.name,job:team.job,loops:[...team.loops],dial:team.dial,members:team.members.map(member=>({appUserId:member.appUserId,duty:member.duty}))});
const loopsParam=(loops:readonly string[])=>sql`${'{'+loops.join(',')+'}'}::text[]`;
/** The stored team and the new one say the same: the same words, loops, autonomy and people (in any order). */
function sameTeam(current:Record<string,unknown>,to:ReturnType<typeof stored>):boolean{
 const people=(members:unknown)=>(Array.isArray(members)?members:[]).map(member=>{
  const entry=(member??{}) as Record<string,unknown>;return `${String(entry.appUserId)}:${String(entry.duty)}`;}).sort().join(',');
 return current.name===to.name&&current.job===to.job&&current.dial===to.dial
  &&(Array.isArray(current.loops)?current.loops.join(','):'')===to.loops.join(',')&&people(current.members)===people(to.members);
}

/** What the write needs to know, in one statement: the active teams, whether every person has a current login of this
 * tenant, whether another active team has the name, and the team being edited as it stands. */
async function factsTx(tx:Tx,ctx:SessionContext,team:OwnTeamInput,id:string|null){
 const people=[...new Set(team.members.map(member=>member.appUserId))];
 const [facts]=await tx.execute<{teams:number;logins:number;taken:boolean;current:Record<string,unknown>|null}>(sql`select
   (select count(*)::int from public.ai_own_team where tenant_id=${ctx.tenantId}::uuid and archived_at is null) as teams,
   (select count(*)::int from public.app_user login where login.tenant_id=${ctx.tenantId}::uuid and login.id=any(${uuidArrayParam(people)})
     and login.archived_at is null and login.person_id is not null) as logins,
   exists(select 1 from public.ai_own_team where tenant_id=${ctx.tenantId}::uuid and archived_at is null and lower(name)=lower(${team.name})
     and id is distinct from ${id}::uuid) as taken,
   (select jsonb_build_object('name',name,'job',job,'loops',to_jsonb(loops),'dial',dial,'members',members) from public.ai_own_team
     where tenant_id=${ctx.tenantId}::uuid and id=${id}::uuid and archived_at is null) as current`);
 if(Number(facts?.logins)!==people.length)throw new OwnTeamError('members');
 return {teams:Number(facts?.teams??0),taken:facts?.taken===true,current:facts?.current??null};
}

/** Creates a team; its id. */
export function createOwnTeam(ctx:SessionContext,companyIds:readonly string[],input:unknown):Promise<string>{
 return administer(ctx,companyIds,async tx=>{
  const team=parsed(input);
  const facts=await factsTx(tx,ctx,team,null);
  if(facts.teams>=MAX_OWN_TEAMS)throw new OwnTeamError('full');
  if(facts.taken)throw new OwnTeamError('duplicate');
  const [row]=await tx.execute<{id:string}>(sql`insert into public.ai_own_team(tenant_id,name,job,loops,members,dial,created_by_user_id,changed_by_user_id)
   values(${ctx.tenantId}::uuid,${team.name},${team.job},${loopsParam(team.loops)},${JSON.stringify(stored(team).members)}::jsonb,${team.dial},${ctx.userId}::uuid,${ctx.userId}::uuid)
   returning id::text as id`);
  if(!row)throw new OwnTeamError('not_found');
  await record(tx,ctx,row.id,'ai-own-team.created',stored(team));
  return row.id;
 });
}

/** Changes a team's name, job, loops, people and autonomy choice at once. Nothing changed records nothing. */
export function editOwnTeam(ctx:SessionContext,companyIds:readonly string[],input:unknown):Promise<void>{
 return administer(ctx,companyIds,async tx=>{
  const id=teamId(input),team=parsed(input);
  const facts=await factsTx(tx,ctx,team,id);
  if(!facts.current)throw new OwnTeamError('not_found');
  if(facts.taken)throw new OwnTeamError('duplicate');
  const to=stored(team);
  if(sameTeam(facts.current,to))return;
  const changed=await tx.execute(sql`update public.ai_own_team set name=${team.name},job=${team.job},loops=${loopsParam(team.loops)},
    members=${JSON.stringify(to.members)}::jsonb,dial=${team.dial},changed_by_user_id=${ctx.userId}::uuid,changed_at=now()
   where tenant_id=${ctx.tenantId}::uuid and id=${id}::uuid and archived_at is null returning id`);
  if(!changed.length)throw new OwnTeamError('not_found');
  await record(tx,ctx,id,'ai-own-team.changed',{from:facts.current,to});
 });
}

/** Archives a team: it is no longer shown, and no longer counts towards the limit. */
export function archiveOwnTeam(ctx:SessionContext,companyIds:readonly string[],input:unknown):Promise<void>{
 return administer(ctx,companyIds,async tx=>{
  const id=teamId(input);
  const [row]=await tx.execute<{name:string}>(sql`update public.ai_own_team set archived_at=now(),archived_by_user_id=${ctx.userId}::uuid,
    changed_by_user_id=${ctx.userId}::uuid,changed_at=now()
   where tenant_id=${ctx.tenantId}::uuid and id=${id}::uuid and archived_at is null returning name`);
  if(!row)throw new OwnTeamError('not_found');
  await record(tx,ctx,id,'ai-own-team.archived',{name:row.name});
 });
}

// ── P4-4, saved asks ─────────────────────────────────────────────────────────────────────────────────────────

function parsedAsk(raw:unknown):SavedAskInput{
 const result=parseSavedAskInput(raw);
 if(!result.ok)throw new OwnTeamError(result.problem);
 return result.value;
}
const askId=(raw:unknown):string=>{
 const id=(raw!==null&&typeof raw==='object'?(raw as Record<string,unknown>).askId:undefined);
 if(typeof id!=='string'||!UUID.test(id))throw new OwnTeamError('not_found');
 return id.toLowerCase();
};
type StoredAsk=Readonly<{id:string;instruction:string;tools:readonly string[]}>;
const storedAsk=(id:string,ask:SavedAskInput):StoredAsk=>({id,instruction:ask.instruction,tools:[...ask.tools]});
const askEntries=(value:unknown)=>(Array.isArray(value)?value:[]) as Record<string,unknown>[];

/** The team's asks as they stand, under the lock the caller holds; not_found when the team is not active. */
async function asksTx(tx:Tx,ctx:SessionContext,team:string):Promise<Record<string,unknown>[]>{
 const [row]=await tx.execute<{asks:unknown}>(sql`select asks from public.ai_own_team where tenant_id=${ctx.tenantId}::uuid and id=${team}::uuid and archived_at is null`);
 if(!row)throw new OwnTeamError('not_found');
 return askEntries(row.asks);
}
async function writeAsksTx(tx:Tx,ctx:SessionContext,team:string,asks:readonly Record<string,unknown>[]):Promise<void>{
 const changed=await tx.execute(sql`update public.ai_own_team set asks=${JSON.stringify(asks)}::jsonb,changed_by_user_id=${ctx.userId}::uuid,changed_at=now()
  where tenant_id=${ctx.tenantId}::uuid and id=${team}::uuid and archived_at is null returning id`);
 if(!changed.length)throw new OwnTeamError('not_found');
}

/** Adds a saved ask to a team; its id. The eleventh is refused until one is removed. */
export function createSavedAsk(ctx:SessionContext,companyIds:readonly string[],input:unknown):Promise<string>{
 return administer(ctx,companyIds,async tx=>{
  const team=teamId(input),ask=storedAsk(randomUUID(),parsedAsk(input));
  const asks=await asksTx(tx,ctx,team);
  if(asks.length>=MAX_SAVED_ASKS)throw new OwnTeamError('full');
  await writeAsksTx(tx,ctx,team,[...asks,ask]);
  await record(tx,ctx,team,'ai-own-team.ask-added',{ask});
  return ask.id;
 });
}

/** Changes a saved ask's instruction and tools. Nothing changed records nothing. */
export function editSavedAsk(ctx:SessionContext,companyIds:readonly string[],input:unknown):Promise<void>{
 return administer(ctx,companyIds,async tx=>{
  const team=teamId(input),id=askId(input),to=storedAsk(id,parsedAsk(input));
  const asks=await asksTx(tx,ctx,team);
  const from=asks.find(entry=>entry.id===id);
  if(!from)throw new OwnTeamError('not_found');
  if(from.instruction===to.instruction&&(Array.isArray(from.tools)?from.tools.join(','):'')===to.tools.join(','))return;
  await writeAsksTx(tx,ctx,team,asks.map(entry=>entry.id===id?to:entry));
  await record(tx,ctx,team,'ai-own-team.ask-changed',{askId:id,from,to});
 });
}

/** Removes a saved ask from its team. */
export function removeSavedAsk(ctx:SessionContext,companyIds:readonly string[],input:unknown):Promise<void>{
 return administer(ctx,companyIds,async tx=>{
  const team=teamId(input),id=askId(input);
  const asks=await asksTx(tx,ctx,team);
  const gone=asks.find(entry=>entry.id===id);
  if(!gone)throw new OwnTeamError('not_found');
  await writeAsksTx(tx,ctx,team,asks.filter(entry=>entry.id!==id));
  await record(tx,ctx,team,'ai-own-team.ask-removed',{ask:gone});
 });
}

/** The saved ask Run runs, as the caller may read it: null while off, or when the team is archived, the caller is neither
 * a group administrator nor on the team (row security), or the ask is gone. Its tools as the rules admit them now. */
export async function readSavedAsk(ctx:SessionContext,companyIds:readonly string[],input:unknown):Promise<SavedAsk|null>{
 if(!ownTeamsOn(companyIds))return null;
 let team:string,id:string;
 try{team=teamId(input);id=askId(input);}catch{return null;}
 const [row]=await withTenant(ctx,tx=>tx.execute<{ask:unknown}>(sql`select entry as ask from public.ai_own_team team
    cross join lateral jsonb_array_elements(team.asks) as entry
   where team.tenant_id=${ctx.tenantId}::uuid and team.id=${team}::uuid and team.archived_at is null and entry->>'id'=${id}
   limit 1`),{readOnlySnapshot:true});
 return row?savedAsksOf([row.ask])[0]??null:null;
}

// ── P4-5, saved asks for the team's people ───────────────────────────────────────────────────────────────────

/** P4-5: one own team's saved asks, as one of its people sees them in the floating chat. */
export type MemberTeamAsks=Readonly<{teamId:string;teamName:string;asks:readonly SavedAsk[]}>;
const NO_MEMBER_ASKS:readonly MemberTeamAsks[]=Object.freeze([]);

/** The saved asks of the active teams the caller is on, teams in name order, for the floating chat (app/assistant/
 * launcher-actions.ts savedAsksForChatAction). Nothing while off, and nothing for a call with no login or an agent's.
 * One read-only transaction and one statement, with no lock: the table's row security shows a team only within the
 * caller's tenant, to its people or a group administrator, and the statement keeps only the teams whose people include
 * the caller as the database names them (app.current_user_id()), so a group administrator, too, lists here only the teams
 * they are on. A team with no ask left is not listed. At most MAX_OWN_TEAMS teams of MAX_SAVED_ASKS asks each; their
 * tools as the rules admit them now. Run reads the ask again as the person who presses it (readSavedAsk). */
export async function readMemberSavedAsks(ctx:SessionContext,companyIds:readonly string[]):Promise<readonly MemberTeamAsks[]>{
 if(!ownTeamsOn(companyIds)||!ctx.userId||ctx.agent)return NO_MEMBER_ASKS;
 const rows=await withTenant(ctx,tx=>tx.execute<{id:string;name:string;asks:unknown}>(sql`select team.id::text as id,team.name,team.asks
   from public.ai_own_team team
   where team.tenant_id=${ctx.tenantId}::uuid and team.archived_at is null and jsonb_array_length(team.asks)>0
    and team.members @> (select jsonb_build_array(jsonb_build_object('appUserId',app.current_user_id()::text)))
   order by lower(team.name),team.id limit ${MAX_OWN_TEAMS}`),{readOnlySnapshot:true});
 return Object.freeze(rows.flatMap(row=>{
  const asks=savedAsksOf(row.asks);
  return asks.length?[Object.freeze({teamId:row.id,teamName:row.name,asks})]:[];
 }));
}
