/** AI-native rebuild, slice S7 — the grant fix and key 1 for agent skills (ADR 2026-12-14, S7 addendum section 14 item 8;
 * S7 brief items 1 and 2), against the real definers (9520, the grant restated by 9540). Fictional people in a group of
 * ten companies.
 *  1. A grant sends at most two statements, whatever the number of companies: the companies and the login in one
 *     read-only snapshot, then the definer. No tool session is opened per company.
 *  2. Who may grant: key 1 off refuses everyone; a super_admin grant never covers a company (the person's own employee
 *     grant in company A does, company B is refused); a company administrator is refused company B; a login with no
 *     person is refused before any statement.
 *  3. Key 1: group administrators only (an employee, a company administrator and an administrator whose claimed grants
 *     are not their current ones are refused), each value within its column's bounds, versioned and audited; any signed-in
 *     person reads it, with the column defaults before anyone has written it.
 *  4. A second grant by the same person for the same agent replaces the first: the first is revoked by its grantor.
 *  5. AI Centre's AI helpers controls (the S7 UI): key 1 and the Leave agent drawn on Workers for a group administrator
 *     only, helper runs on Runs with each administrator's company choices; the actions refuse anyone but a group
 *     administrator, and a value outside its bounds, before any statement; saving key 1 adds nothing to its owner; the
 *     Leave agent is set up once, retired (every helper naming it revoked) and set up again. */
import {randomUUID} from 'node:crypto';
import {eq} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

// The actions read the browser's session through lib/session, and the sections their words through next-intl: the test
// names the session, and the words are their keys.
const browser=vi.hoisted(()=>({ctx:undefined as unknown}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>browser.ctx,getBrowserCommandSession:async()=>browser.ctx}));
vi.mock('next-intl/server',()=>({getLocale:async()=>'en',getTranslations:async()=>((key:string)=>key)}));
import * as schema from '../db/schema';
import type {SessionContext} from '../db/client';
import {hireEmployee} from '../core/org';
import {grantAssistant} from '../core/assistant-grant';
import {MandateRefused} from '../core/mandates/job-types';
import {AGENT_SKILL_CEILINGS,AGENT_SKILL_DEFAULTS,AgentGrantError,createAgent,grantAgentMandate,listAgents,readAgentSkillEnablement,setAgentSkillEnablement,
 type AgentMandateGrant} from '../core/agent-run';
import {createLeaveAgentAction,retireLeaveAgentAction,setAgentSkillsAction} from '../app/control-tower/agents/helper-actions';
import {AiHelperRunsSection,AiHelpersAdminCards} from '../app/control-tower/agents/helpers-section';
import {AdminRunsList,AgentSkillsCard,LeaveAgentCard} from '../components/agent-helpers/admin-panel';
import {isIdentityStatement,observeStatements} from './helpers/statement-observer';
import {installAgentRunKind} from './helpers/agent-run-fixture';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';

type Role='employee'|'hr_admin'|'super_admin';
type Login=Readonly<{employmentId:string;personId:string;userId:string;ctx:SessionContext}>;
const LIMITS={changesPerDay:10,changesPerRun:3,runsPerDay:10,stepsPerRun:8};
const KEY_ON={enabled:true,maxValidityDays:30,maxRunsPerDay:12,maxStepsPerRun:8,maxChangesPerDay:20};
let b:Base,group:SessionContext,companyB:string,deptB:string,companies:string[];
let emp:Login,hrGroup:Login,hrScoped:Login,mixed:Login;
let agentId='';

async function login(name:string,role:Role,grantCompany:string|null):Promise<Login>{
 const hired=await hireEmployee(group,{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId:b.companyId,departmentId:b.deptA,
  employmentType:'full_time',hiredOn:'2020-01-01'});
 const userId=await createAppUser(b.tenantId,hired.personId,role);
 if(grantCompany)await owner.db.update(schema.roleAssignment).set({companyId:grantCompany}).where(eq(schema.roleAssignment.appUserId,userId));
 const ctx={...await entitledCtx(b,[role]),userId,personId:hired.personId,roles:[role],grants:[{role,companyId:grantCompany}]} as SessionContext;
 await grantAssistant(group,{appUserId:userId});
 return Object.freeze({employmentId:hired.employmentId,personId:hired.personId,userId,ctx});
}
const grant=(who:Login,companyIds:readonly string[]):Promise<string>=>grantAgentMandate(who.ctx,{agentId,skill:'leave.apply_for_me',companyIds,
 validUntil:new Date(Date.now()+7*86_400_000),notify:'each_action',limits:LIMITS} satisfies AgentMandateGrant);
const refusal=(promise:Promise<unknown>)=>promise.then(()=>'granted',(error:unknown)=>error instanceof AgentGrantError?'grant:'+error.code
 :error instanceof MandateRefused?'mandate:'+error.reason:'other:'+String(error));
async function mandatesOf(userId:string){
 return owner.client<{id:string;revoked:boolean;revoked_by:string|null;company_ids:string[];contracts:string[]}[]>`select id::text,revoked_at is not null as revoked,
  revoked_by,company_ids::text[] as company_ids,contracts from public.teras_mandate where grantor_user_id=${userId}::uuid and job_type='agent_skill'
  order by created_at,id`;
}

beforeAll(async()=>{
 vi.stubEnv('AI_CONFIG_SECRET','fictional-change-review-storage-master-passphrase-12345');
 await migrateTestDb();
 await resetDb();
 b=await seedBase();
 group={...adminCtx(b),grants:[{role:'hr_admin',companyId:null}]};
 await setModule(b.tenantId,'assistant','active');
 const others=await owner.db.insert(schema.company).values(Array.from({length:9},(_,i)=>({tenantId:b.tenantId,
  legalName:`Fictional Grant Company ${String.fromCharCode(66+i)} Sdn Bhd`}))).returning({id:schema.company.id});
 companyB=others[0].id;
 companies=[b.companyId,...others.map(row=>row.id)];
 const [dept]=await owner.db.insert(schema.department).values({tenantId:b.tenantId,companyId:companyB,name:'Fictional Grant Finance'})
  .returning({id:schema.department.id});
 deptB=dept.id;
 hrGroup=await login('Fictional Grant Group Administrator','hr_admin',null);
 hrScoped=await login('Fictional Grant Company Administrator','hr_admin',b.companyId);
 emp=await login('Fictional Grant Applicant','employee',null);
 // An employee grant in company A, and super_admin across the group.
 mixed=await login('Fictional Grant Super Administrator','employee',b.companyId);
 await owner.db.insert(schema.roleAssignment).values({tenantId:b.tenantId,appUserId:mixed.userId,companyId:null,role:'super_admin'});
 mixed=Object.freeze({...mixed,ctx:{...mixed.ctx,roles:['employee','super_admin'],grants:[{role:'employee',companyId:b.companyId},
  {role:'super_admin',companyId:null}]} as SessionContext});
 await hireEmployee(group,{person:{id:mixed.personId},companyId:companyB,departmentId:deptB,employmentType:'part_time',hiredOn:'2020-01-01'});
 await installAgentRunKind();
 agentId=await createAgent(group,'leave');
},180_000);
afterAll(async()=>{vi.unstubAllEnvs();await closeAll();});

describe('key 1 for agent skills',()=>{
 it('reads the column defaults before anyone writes it, and refuses every grant while it is off',async()=>{
  const [stored]=await owner.client<{n:number}[]>`select count(*)::int as n from public.teras_mandate_job_type_enablement
   where tenant_id=${b.tenantId}::uuid and job_type='agent_skill'`;
  expect(stored.n).toBe(0);
  expect(await readAgentSkillEnablement(emp.ctx)).toEqual({enabled:false,maxValidityDays:90,maxRunsPerDay:1,maxStepsPerRun:8,maxChangesPerDay:20,
   version:0,changedAt:null});
  expect(AGENT_SKILL_DEFAULTS).toEqual({maxValidityDays:90,maxRunsPerDay:1,maxStepsPerRun:8,maxChangesPerDay:20});
  expect(await refusal(grant(emp,[b.companyId]))).toBe('grant:not_allowed');
  expect(await mandatesOf(emp.userId)).toEqual([]);
 });
 it('is written by a group administrator only, within its bounds, versioned and audited',async()=>{
  // An employee, a company administrator, and a company administrator claiming a group grant they do not hold.
  const forged={...hrScoped.ctx,grants:[{role:'hr_admin',companyId:null}]} as SessionContext;
  expect(await refusal(setAgentSkillEnablement(emp.ctx,KEY_ON))).toBe('mandate:not_administrator');
  expect(await refusal(setAgentSkillEnablement(hrScoped.ctx,KEY_ON))).toBe('mandate:not_administrator');
  expect(await refusal(setAgentSkillEnablement(forged,KEY_ON))).toBe('mandate:not_administrator');
  for(const bad of [{maxRunsPerDay:25},{maxRunsPerDay:0},{maxStepsPerRun:13},{maxChangesPerDay:51},{maxValidityDays:366},{maxValidityDays:1.5}])
   expect(await refusal(setAgentSkillEnablement(hrGroup.ctx,{...KEY_ON,...bad})),JSON.stringify(bad)).toBe('mandate:invalid');
  const [none]=await owner.client<{n:number}[]>`select count(*)::int as n from public.teras_mandate_job_type_enablement
   where tenant_id=${b.tenantId}::uuid and job_type='agent_skill'`;
  expect(none.n).toBe(0);

  const on=await setAgentSkillEnablement(hrGroup.ctx,KEY_ON);
  expect(on).toMatchObject({...KEY_ON,version:1});
  expect(on.changedAt).toEqual(expect.any(String));
  const off=await setAgentSkillEnablement(hrGroup.ctx,{...KEY_ON,enabled:false,maxRunsPerDay:3});
  expect(off).toMatchObject({...KEY_ON,enabled:false,maxRunsPerDay:3,version:2});
  const [row]=await owner.client`select enabled,max_validity_days,max_runs_per_day,max_steps_per_run,max_changes_per_day,version,
   changed_by_user_id::text as changed_by from public.teras_mandate_job_type_enablement where tenant_id=${b.tenantId}::uuid and job_type='agent_skill'`;
  expect(row).toEqual({enabled:false,max_validity_days:30,max_runs_per_day:3,max_steps_per_run:8,max_changes_per_day:20,version:2,changed_by:hrGroup.userId});
  const events=await owner.client<{event_type:string;actor:string|null;payload:Record<string,unknown>}[]>`select event_type,actor_id::text as actor,payload
   from public.domain_event where tenant_id=${b.tenantId}::uuid and aggregate_type='teras-mandate-job-type' order by sequence`;
  expect(events).toEqual([
   {event_type:'teras-mandate.job-type-enabled',actor:hrGroup.userId,payload:{jobType:'agent_skill',maxValidityDays:30,maxRunsPerDay:12,maxStepsPerRun:8,
    maxChangesPerDay:20,version:1}},
   {event_type:'teras-mandate.job-type-disabled',actor:hrGroup.userId,payload:{jobType:'agent_skill',maxValidityDays:30,maxRunsPerDay:3,maxStepsPerRun:8,
    maxChangesPerDay:20,version:2}},
  ]);
  // Any signed-in person of the tenant reads it.
  expect(await readAgentSkillEnablement(emp.ctx)).toEqual(off);
  expect(await setAgentSkillEnablement(hrGroup.ctx,KEY_ON)).toMatchObject({...KEY_ON,version:3});
 });
});

describe('the grant',()=>{
 it('sends two statements for ten companies: the companies and the login in one snapshot, then the definer',async()=>{
  expect(companies).toHaveLength(10);
  const observed=await observeStatements(()=>grant(hrGroup,companies));
  const work=observed.statements.filter(s=>!isIdentityStatement(s.sql)&&!/^select set_config\(/i.test(s.sql.trim()));
  console.info('[read budget] agent grant, ten companies: '+work.length+' statements, '+observed.transactions+' transaction(s)');
  expect(observed.transactions).toBe(2);
  expect(work).toHaveLength(2);
  expect(work[0].sql).toMatch(/from public\.company c where c\.id=any\(/);
  expect(work[1].sql).toMatch(/app\.ai_agent_mandate_grant\(/);
  const [m]=await mandatesOf(hrGroup.userId);
  expect(m).toMatchObject({revoked:false,revoked_by:null,contracts:['leave.apply@3','leave.cancel_own_request@1','leave.edit_own_request@1',
   'leave.request_cancellation@1']});
  expect([...m.company_ids].sort()).toEqual([...companies].sort());
 });
 it('never counts super_admin: the person\'s own company A grant covers A, and company B is refused',async()=>{
  expect(await refusal(grant(mixed,[companyB]))).toBe('grant:not_allowed');
  expect(await refusal(grant(mixed,[b.companyId,companyB]))).toBe('grant:not_allowed');
  expect(await mandatesOf(mixed.userId)).toEqual([]);
  const mandateId=await grant(mixed,[b.companyId]);
  expect(await mandatesOf(mixed.userId)).toEqual([{id:mandateId,revoked:false,revoked_by:null,company_ids:[b.companyId],
   contracts:['leave.apply@3','leave.cancel_own_request@1','leave.edit_own_request@1','leave.request_cancellation@1']}]);
 });
 it('refuses a company administrator another company, and a login with no person before any statement',async()=>{
  expect(await refusal(grant(hrScoped,[companyB]))).toBe('grant:not_allowed');
  expect(await mandatesOf(hrScoped.userId)).toEqual([]);
  const nobody=Object.freeze({...hrGroup,ctx:{...hrGroup.ctx,personId:undefined,userId:undefined} as SessionContext});
  const observed=await observeStatements(()=>refusal(grant(nobody,[b.companyId])));
  expect(observed.result).toBe('grant:not_allowed');
  expect(observed.statements).toEqual([]);
  // Malformed asks never reach the database either.
  expect(await refusal(grant(emp,[]))).toBe('grant:invalid');
  expect(await refusal(grant(emp,['not-a-company']))).toBe('grant:invalid');
 });
 it('replaces the person\'s previous grant for the agent: the first is revoked by its grantor',async()=>{
  const first=await grant(emp,[b.companyId]);
  const second=await grant(emp,[b.companyId,companyB]);
  expect(second).not.toBe(first);
  const rows=await mandatesOf(emp.userId);
  expect(rows.map(row=>[row.id,row.revoked,row.revoked_by])).toEqual([[first,true,'grantor'],[second,false,null]]);
  expect([...rows[1].company_ids].sort()).toEqual([b.companyId,companyB].sort());
 });
});

/** Every element of a server-rendered tree (the client components are not rendered further). */
function elements(node:unknown,out:{type:unknown;props:Record<string,unknown>}[]=[]):{type:unknown;props:Record<string,unknown>}[]{
 if(Array.isArray(node)){for(const child of node)elements(child,out);return out;}
 if(!node||typeof node!=='object')return out;
 const element=node as {type?:unknown;props?:Record<string,unknown>};
 if(element.props){out.push({type:element.type,props:element.props});elements(element.props.children,out);}
 return out;
}
const propsOf=(tree:unknown,type:unknown)=>elements(tree).find(element=>element.type===type)?.props;

describe('AI Centre\'s AI helpers controls',()=>{
 it('draws key 1 and the Leave agent for a group administrator only, and helper runs with each administrator\'s companies',async()=>{
  const cards=await observeStatements(()=>AiHelpersAdminCards({session:hrGroup.ctx}));
  console.info('[read budget] AI helpers controls (Workers): '+cards.statements.filter(s=>!isIdentityStatement(s.sql)).length+' statements, '
   +cards.transactions+' transaction(s)');
  expect(cards.transactions).toBe(2);
  expect(propsOf(cards.result,AgentSkillsCard)).toEqual({mayChange:true,bounds:AGENT_SKILL_CEILINGS,skills:{enabled:true,maxValidityDays:30,maxRunsPerDay:12,
   maxStepsPerRun:8,maxChangesPerDay:20}});
  expect(propsOf(cards.result,LeaveAgentCard)).toEqual({mayChange:true,agent:{state:'active'}});
  for(const who of [hrScoped,emp])expect(await observeStatements(()=>AiHelpersAdminCards({session:who.ctx})),who.userId)
   .toMatchObject({result:null,statements:[]});

  const runs=await observeStatements(()=>AiHelperRunsSection({session:hrGroup.ctx,searchParams:Promise.resolve({})}));
  console.info('[read budget] AI helper runs (Runs): '+runs.statements.filter(s=>!isIdentityStatement(s.sql)).length+' statements, '
   +runs.transactions+' transaction(s)');
  expect(runs.transactions).toBe(2);
  const options=(tree:unknown)=>elements(tree).filter(element=>element.type==='option').map(element=>element.props.value);
  expect(options(runs.result)[0]).toBe('');
  expect(options(runs.result).slice(1).sort()).toEqual([...companies].sort());
  expect(propsOf(runs.result,AdminRunsList)).toEqual({runs:[]});
  // A company administrator chooses among their own company only; a filter naming it is kept.
  const scoped=await AiHelperRunsSection({session:hrScoped.ctx,searchParams:Promise.resolve({helperCompany:b.companyId})});
  expect(options(scoped)).toEqual(['',b.companyId]);
  expect(propsOf(scoped,'select')?.defaultValue).toBe(b.companyId);
 });

 it('saves key 1 and sets up and retires the Leave agent for a group administrator only, within the bounds',async()=>{
  const actions=[['setAgentSkillsAction',()=>setAgentSkillsAction(KEY_ON)],['createLeaveAgentAction',createLeaveAgentAction],
   ['retireLeaveAgentAction',retireLeaveAgentAction]] as const;
  // Signed out, an employee, a company administrator, and a group administrator's login acting as an agent.
  for(const who of [undefined,emp.ctx,hrScoped.ctx,{...hrGroup.ctx,agent:{principalId:randomUUID(),enablements:[]}}]){
   browser.ctx=who;
   for(const [name,action] of actions)expect(await observeStatements(action),name).toMatchObject({result:{kind:'refused',reason:'notAllowed'},statements:[]});
  }
  browser.ctx=hrGroup.ctx;
  for(const bad of [{maxRunsPerDay:25},{maxRunsPerDay:0},{maxStepsPerRun:13},{maxChangesPerDay:51},{maxValidityDays:366},{maxValidityDays:1.5},{enabled:'yes'}])
   expect(await observeStatements(()=>setAgentSkillsAction({...KEY_ON,...bad} as never)),JSON.stringify(bad))
    .toMatchObject({result:{kind:'refused',reason:'invalid'},statements:[]});

  const service=await observeStatements(()=>setAgentSkillEnablement(hrGroup.ctx,{...KEY_ON,maxRunsPerDay:11}));
  const saved=await observeStatements(()=>setAgentSkillsAction({...KEY_ON,maxRunsPerDay:6,maxChangesPerDay:9}));
  console.info('[read budget] key 1 save (action): '+saved.statements.length+' statements, '+saved.transactions+' transaction(s); owner '
   +service.statements.length);
  expect(saved.result).toEqual({kind:'saved'});
  expect(saved.transactions).toBe(service.transactions);
  expect(saved.statements.length).toBeLessThanOrEqual(service.statements.length);
  expect(await readAgentSkillEnablement(emp.ctx)).toMatchObject({...KEY_ON,maxRunsPerDay:6,maxChangesPerDay:9,version:5});

  // Already set up: nothing more is created.
  const again=await observeStatements(createLeaveAgentAction);
  expect(again.result).toEqual({kind:'saved'});
  expect(again.transactions).toBe(1);
  expect((await listAgents(hrGroup.ctx)).find(agent=>agent.key==='leave')).toMatchObject({agentId,retired:false});

  const live=await mandatesOf(emp.userId);
  expect(live.filter(row=>!row.revoked)).toHaveLength(1);
  const retired=await observeStatements(retireLeaveAgentAction);
  console.info('[read budget] Leave agent retire (action): '+retired.statements.length+' statements, '+retired.transactions+' transaction(s)');
  expect(retired.result).toEqual({kind:'saved'});
  expect(retired.transactions).toBe(2);
  expect((await listAgents(hrGroup.ctx)).find(agent=>agent.key==='leave')).toMatchObject({agentId,retired:true});
  // Every helper naming it stopped at once, by the administrator.
  const after=await mandatesOf(emp.userId);
  expect(after.map(row=>[row.id,row.revoked])).toEqual(live.map(row=>[row.id,true]));
  expect(after.find(row=>row.id===live.find(r=>!r.revoked)!.id)?.revoked_by).toBe('administrator');
  expect(await retireLeaveAgentAction()).toEqual({kind:'refused',reason:'none'});

  const created=await observeStatements(createLeaveAgentAction);
  console.info('[read budget] Leave agent set up (action): '+created.statements.length+' statements, '+created.transactions+' transaction(s)');
  expect(created.result).toEqual({kind:'saved'});
  expect(created.transactions).toBe(2);
  const fresh=(await listAgents(hrGroup.ctx)).find(agent=>agent.key==='leave');
  expect(fresh).toMatchObject({retired:false});
  expect(fresh?.agentId).not.toBe(agentId);
 });
});
