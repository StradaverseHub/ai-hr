/** AI-native rebuild, phase 4 slice P4-3 — a customer's own team, as a group administrator writes it (migration 10500).
 *
 * A team is built only from the loops AI Centre already has (owner, 22 December 2026, D1): a name, a job, at least one of
 * our loops, its people with their duty, and its autonomy choice. It adds no stage, tool, contract, agent or grant, and
 * "Do and tell me" is not offered. Being on a team grants nothing.
 *
 * The rules, with no database and no imports beyond the definitions, so the form and the service read the same ones and a
 * unit test proves them (test/own-team-rules.test.ts). The service (./own-teams.ts) checks the people against the tenant's
 * current logins as well. */
import {MAX_TEAM_MEMBERS,TEAM_DIALS,TEAM_DUTIES,TEAMS,type TeamDial,type TeamDuty} from './definitions';

/** The most own teams a tenant keeps at once (archived ones aside). */
export const MAX_OWN_TEAMS=20;
export const MAX_OWN_TEAM_NAME=80;
export const MAX_OWN_TEAM_JOB=200;

export type OwnTeamSource=(typeof TEAMS)[number]['id'];
/** Where a team's words live in aiCentre.teams (its name: `${words}.name`). */
export const TEAM_WORDS:Readonly<Record<OwnTeamSource,'payroll'|'employeeService'|'compliance'|'joinersLeavers'>>=Object.freeze({
 payroll:'payroll',employee_service:'employeeService',compliance:'compliance',joiners_leavers:'joinersLeavers'});

type LoopShape=Readonly<{key:string;agent:string;stages:readonly Readonly<{key:string;by:'agent'|'engine'|'person'}>[]}>;
const SOURCES:readonly Readonly<{id:OwnTeamSource;loops:readonly LoopShape[]}>[]=TEAMS;
/** One of our loops a customer may build from, keyed `<team>.<loop>`. */
export type OwnTeamLoop=Readonly<{key:string;team:OwnTeamSource;loop:string;agent:string;stages:LoopShape['stages']}>;
/** Every loop a customer may choose, in the Teams page's order. */
export const OWN_TEAM_LOOPS:readonly OwnTeamLoop[]=Object.freeze(SOURCES.flatMap(team=>team.loops.map(loop=>
 Object.freeze({key:`${team.id}.${loop.key}`,team:team.id,loop:loop.key,agent:loop.agent,stages:loop.stages}))));
const LOOPS_BY_KEY=new Map(OWN_TEAM_LOOPS.map(loop=>[loop.key,loop]));
export const ownTeamLoop=(key:string):OwnTeamLoop|undefined=>LOOPS_BY_KEY.get(key);

export type OwnTeamMemberInput=Readonly<{appUserId:string;duty:TeamDuty}>;
export type OwnTeamInput=Readonly<{name:string;job:string;loops:readonly string[];members:readonly OwnTeamMemberInput[];dial:TeamDial}>;
/** What is wrong with an input, by field. */
export type OwnTeamProblem='name'|'job'|'loops'|'members'|'dial';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Control characters and the bidirectional overrides and isolates, which could make a name read as another.
const UNPRINTABLE=/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u;

/** One line of text: spaces collapsed and trimmed; null when empty, too long or unprintable. Length is in characters, as
 * the database counts it. */
export function ownTeamText(value:unknown,max:number):string|null{
 if(typeof value!=='string')return null;
 const text=value.replace(/\s+/gu,' ').trim();
 if(!text||[...text].length>max||UNPRINTABLE.test(text))return null;
 return text;
}

/** The input as the service stores it, or the first field that is wrong. Loops come back in the Teams page's order; the
 * people in the order given, each person at most once per duty. */
export function parseOwnTeamInput(raw:unknown):Readonly<{ok:true;value:OwnTeamInput}>|Readonly<{ok:false;problem:OwnTeamProblem}>{
 const input=(raw!==null&&typeof raw==='object'?raw:{}) as Record<string,unknown>;
 const name=ownTeamText(input.name,MAX_OWN_TEAM_NAME);
 if(name===null)return {ok:false,problem:'name'};
 const job=ownTeamText(input.job,MAX_OWN_TEAM_JOB);
 if(job===null)return {ok:false,problem:'job'};
 const loops=input.loops;
 if(!Array.isArray(loops)||loops.length===0||loops.length>OWN_TEAM_LOOPS.length||new Set(loops).size!==loops.length
  ||!loops.every(key=>typeof key==='string'&&LOOPS_BY_KEY.has(key)))return {ok:false,problem:'loops'};
 const chosen=new Set<string>(loops);
 const members=input.members;
 if(!Array.isArray(members)||members.length>MAX_TEAM_MEMBERS)return {ok:false,problem:'members'};
 const people:OwnTeamMemberInput[]=[],seen=new Set<string>();
 for(const member of members){
  const entry=(member!==null&&typeof member==='object'?member:{}) as Record<string,unknown>;
  const duty=TEAM_DUTIES.find(value=>value===entry.duty);
  if(!duty||typeof entry.appUserId!=='string'||!UUID.test(entry.appUserId))return {ok:false,problem:'members'};
  const appUserId=entry.appUserId.toLowerCase(),key=appUserId+':'+duty;
  if(seen.has(key))return {ok:false,problem:'members'};
  seen.add(key);people.push(Object.freeze({appUserId,duty}));
 }
 const dial=TEAM_DIALS.find(value=>value===input.dial);
 if(!dial)return {ok:false,problem:'dial'};
 return {ok:true,value:Object.freeze({name,job,loops:Object.freeze(OWN_TEAM_LOOPS.filter(loop=>chosen.has(loop.key)).map(loop=>loop.key)),
  members:Object.freeze(people),dial})};
}
