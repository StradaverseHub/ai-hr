/** AI-native rebuild, slice S4 — agents and agent mandates (ADR 2026-12-14, S4 addendum, sections 1 and 2; build
 * adjustment 3). A group administrator creates and retires a named agent; a person grants an agent a mandate for a
 * skill, in companies their own grants cover, with the skill's change contracts frozen at their current revisions.
 * The database decides every part (app.ai_agent_create, _retire, app.ai_agent_mandate_grant, 9520/9540); this module
 * only resolves the skill's contracts from the registered tool contracts. Revocation is the existing revokeMandate.
 *
 * READ BUDGET (S7, section 14 item 8). A grant sends at most two statements, whatever the number of companies: the
 * catalogue's steps 1 and 2 (core/tool-catalogue/caller.ts) run per company in memory, step 3 (every company in the
 * tenant, and the calling login current) is one statement over a uuid[] in one read-only snapshot, and the definer is
 * the second. No tool session is opened per company. test/agent-run-grant-db.test.ts counts them. */
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../../db/client';
import {uuidArrayParam} from '../../db/sql-arrays';
import {aiPresentationPrincipalSql} from '../ai-principal';
import {callerToolCandidates} from '../tool-catalogue';
import {agentByKey,agentSkill,NEVER_AN_AGENT_SKILL} from './agents';
import {subjectDeclaration} from './subjects';

const GUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
/** The skill's change contracts as `name@revision`, each one the grantor's own catalogue offers in a company of the
 * grant (steps 1 and 2 in memory, step 3 in one statement) and whose subjects are declared (./subjects.ts: an
 * undeclared contract is never frozen into a mandate). The revision is the registered contract's, as its catalogue entry
 * carries it (core/agent-run reaches contracts only through the catalogue). A change whose checkpoint steps are still
 * pending is refused at prepare (not_enabled), as before. The definer decides the rest: who may grant, the companies the
 * grantor's grants cover, key 1 and its caps, the stop switch. */
export async function grantAgentMandate(ctx:SessionContext,g:AgentMandateGrant):Promise<string>{
 const skill=agentSkill(g.skill);
 if(!skill||!Array.isArray(g.companyIds)||!g.companyIds.length)throw new AgentGrantError('invalid');
 if(skill.changes.some(name=>NEVER_AN_AGENT_SKILL.includes(name)))throw new AgentGrantError('invalid');
 if(g.companyIds.some(id=>typeof id!=='string'||!GUID.test(id)))throw new AgentGrantError('invalid');
 const companyIds=[...new Set(g.companyIds.map(id=>id.toLowerCase()))];
 // Steps 1 and 2, per company, with no query.
 const offered=new Map<string,readonly string[]>();
 for(const companyId of companyIds){
  const offeredHere=new Map(callerToolCandidates(ctx,companyId).map(entry=>[entry.name,entry]));
  const entries:string[]=[];
  for(const name of skill.changes){
   const entry=offeredHere.get(name);
   if(!entry||entry.effect!=='change'||!entry.checkpoint||!subjectDeclaration(name))continue;
   entries.push(name+'@'+entry.checkpoint.revision);
  }
  if(entries.length)offered.set(companyId,entries);
 }
 const proof=aiPresentationPrincipalSql(ctx);
 if(!offered.size||proof===null)throw new AgentGrantError('not_allowed');
 // Step 3, once: which of the companies belong to the caller's tenant (membership only), and the login is current.
 const [row]=await withTenant(ctx,tx=>tx.execute<{companies:string[]|null;principal:boolean}>(sql`select
   array(select c.id::text from public.company c where c.id=any(${uuidArrayParam([...offered.keys()])}) and c.tenant_id=${ctx.tenantId}::uuid
    order by c.id) as companies,
   ${proof} as principal`),{readOnlySnapshot:true});
 if(row?.principal!==true)throw new AgentGrantError('not_allowed');
 const inTenant=new Set((row.companies??[]).map(id=>String(id).toLowerCase()));
 const contracts:string[]=[];
 for(const [companyId,entries] of offered){
  if(!inTenant.has(companyId))continue;
  for(const entry of entries)if(!contracts.includes(entry))contracts.push(entry);
 }
 if(!contracts.length)throw new AgentGrantError('not_allowed');
 try{
  return await withTenant(ctx,async tx=>(await tx.execute<{id:string}>(sql`select app.ai_agent_mandate_grant(${g.agentId}::uuid,${`{${skill.key}}`}::text[],
   ${`{${contracts.sort().join(',')}}`}::text[],${uuidArrayParam(companyIds)},${`{${skill.grantRoles.join(',')}}`}::text[],
   ${JSON.stringify(g.limits)}::jsonb,${g.validUntil.toISOString()}::timestamptz,${g.notify})::text as id`))[0].id);
 }catch(error){throw refused(error)??error;}
}
