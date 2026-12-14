/** AI-native rebuild, slice S4 — agents and agent mandates (ADR 2026-12-14, S4 addendum, sections 1 and 2; build
 * adjustment 3). A group administrator creates and retires a named agent; a person grants an agent a mandate for a
 * skill, in companies their own grants cover, with the skill's change contracts frozen at their current revisions.
 * The database decides every part (app.ai_agent_create, _retire, app.ai_agent_mandate_grant, 9520); this module only
 * resolves the skill's contracts from the registered tool contracts. Revocation is the existing revokeMandate. */
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../../db/client';
import {openToolSession,sessionTool} from '../tool-catalogue';
import {agentByKey,agentSkill,NEVER_AN_AGENT_SKILL} from './agents';
import {subjectDeclaration} from './subjects';

export class AgentGrantError extends Error{
 constructor(readonly code:'invalid'|'not_allowed'){super('The agent mandate cannot be granted.');this.name='AgentGrantError';}
}
const refused=(error:unknown)=>{
 const code=(error as {code?:string;cause?:{code?:string}})?.code??(error as {cause?:{code?:string}})?.cause?.code;
 return code==='42501'?new AgentGrantError('not_allowed'):code==='22023'?new AgentGrantError('invalid'):null;
};

export async function createAgent(ctx:SessionContext,key:string):Promise<string>{
 if(!agentByKey(key))throw new AgentGrantError('invalid');
 try{return await withTenant(ctx,async tx=>(await tx.execute<{id:string}>(sql`select app.ai_agent_create(${key})::text as id`))[0].id);}
 catch(error){throw refused(error)??error;}
}
export async function retireAgent(ctx:SessionContext,agentId:string):Promise<number>{
 try{return await withTenant(ctx,async tx=>Number((await tx.execute<{v:number}>(sql`select app.ai_agent_retire(${agentId}::uuid) as v`))[0].v));}
 catch(error){throw refused(error)??error;}
}

export type AgentMandateGrant=Readonly<{agentId:string;skill:string;companyIds:readonly string[];validUntil:Date;notify:'each_action'|'daily_summary';
 limits:Readonly<{changesPerDay:number;changesPerRun:number;runsPerDay:number;stepsPerRun:number}>}>;
/** The skill's change contracts as `name@revision`, each one the grantor's own catalogue offers in every company and
 * whose subjects are declared (./subjects.ts: an undeclared contract is never frozen into a mandate). */
export async function grantAgentMandate(ctx:SessionContext,g:AgentMandateGrant):Promise<string>{
 const skill=agentSkill(g.skill);
 if(!skill||!g.companyIds.length)throw new AgentGrantError('invalid');
 const contracts:string[]=[];
 for(const companyId of g.companyIds){
  const session=await openToolSession(ctx,{companyId});
  for(const name of skill.changes){
   if(NEVER_AN_AGENT_SKILL.includes(name))throw new AgentGrantError('invalid');
   if(!subjectDeclaration(name))continue;
   const found=sessionTool(session,name)?.contract;
   if(!found?.change||found.change.steps!=='bound')continue;
   const entry=name+'@'+found.change.revision;
   if(!contracts.includes(entry))contracts.push(entry);
  }
 }
 if(!contracts.length)throw new AgentGrantError('not_allowed');
 try{
  return await withTenant(ctx,async tx=>(await tx.execute<{id:string}>(sql`select app.ai_agent_mandate_grant(${g.agentId}::uuid,${`{${skill.key}}`}::text[],
   ${`{${contracts.sort().join(',')}}`}::text[],${`{${g.companyIds.join(',')}}`}::uuid[],${`{${skill.grantRoles.join(',')}}`}::text[],
   ${JSON.stringify(g.limits)}::jsonb,${g.validUntil.toISOString()}::timestamptz,${g.notify})::text as id`))[0].id);
 }catch(error){throw refused(error)??error;}
}
