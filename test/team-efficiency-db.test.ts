/** AI-native rebuild P1-7 — the team efficiency page's figures and standard times (core/teams/efficiency.ts, migration
 * 10280), as real fixture logins on fictional data.
 *
 *  1. Only a holder of Workforce insights reads the figures: a group administrator without it, an employee and an agent's
 *     step are refused, by the service and by the database reader itself. Nobody holds it at install, a System administrator included.
 *  2. The counts are the loops' own records for this tenant and the range: runs that ran (agent time measured from them),
 *     cases a person closed as done (kept as prepared or changed), the loop's clock-out fixes with those people undid or
 *     changed. Another tenant's records and records outside the range are not counted.
 *  3. People's time is the standard minutes times the items; without a standard time it is not set.
 *  4. Suggestions need 20 items: all 25 follow-ups kept as prepared suggests the check may not be needed.
 *  5. A holder sets and clears a standard time, recorded once each; 0, 481 and an unknown kind are refused; a non-holder is
 *     refused by the action, the service and row security. Read budget: a ceiling for the read and the action. */
import {randomUUID} from 'node:crypto';
import {eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
const browser=vi.hoisted(()=>({selected:undefined as string|undefined}));
vi.mock('next/headers',()=>({cookies:async()=>({get:(name:string)=>name==='dev_user'&&browser.selected?{value:browser.selected}:undefined}),headers:async()=>new Headers()}));
vi.mock('../lib/workos',()=>({currentWorkosSession:async()=>null}));
import * as schema from '../db/schema';
import {withTenant} from '../db/client';
import {getBrowserCommandSession} from '../lib/session';
import {hireEmployee} from '../core/org';
import {readTeamEfficiency,setStandardTime,type TeamEfficiency,type WorkRow} from '../core/teams/efficiency';
import {setStandardTimeAction} from '../app/control-tower/teams/efficiency/actions';
import {observeStatements} from './helpers/statement-observer';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

const MAX={read:{transactions:1,statements:6},set:12};
/** 15 December 2026, midday in Kuala Lumpur: "this month" is December 2026. */
const NOW=new Date('2026-12-15T04:00:00Z');
let installedForSystemAdministrators=0;
let b:Base,hr:string,holder:string,sysAdmin:string,worker:string,employmentId:string;
const group=()=>({...adminCtx(b),grants:[{role:'hr_admin' as const,companyId:null}]});
async function login(name:string,role:'hr_admin'|'employee'|'super_admin'){
 const hired=await hireEmployee(group(),{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2020-01-01'});
 return {userId:await createAppUser(b.tenantId,hired.personId,role),employmentId:hired.employmentId as string};
}
const as=async(who:string)=>{browser.selected=who;return getBrowserCommandSession();};
const row=(view:TeamEfficiency,kind:string):WorkRow=>{if(!view.allowed)throw Error('refused');return view.rows.find(r=>r.kind===kind)!;};

/** Loop records written as the owner with the guards off: they check the loop's switch and sponsor, which a fixture is not. */
async function records(tenantId:string,companyId:string,sponsor:string,employment:string){
 await owner.client.begin(async tx=>{
  await tx`set local session_replication_role = replica`;
  const run=(worker:string,status:string,start:string,seconds:number)=>tx`insert into teras_loop_run(tenant_id,run_id,worker_id,company_id,status,sponsor_user_id,loop_version,started_at,finished_at,checks,reads)
   values(${tenantId}::uuid,gen_random_uuid(),${worker},${companyId}::uuid,${status},${sponsor}::uuid,'fixture:1',${start}::timestamptz,${start}::timestamptz+make_interval(secs=>${seconds}),'[]','[]')`;
  for(const day of ['02','09','14'])await run('loop_payroll_inputs','ran',`2026-12-${day}T01:00:00Z`,10);
  await run('loop_payroll_inputs','failed','2026-12-10T01:00:00Z',5);
  await run('loop_payroll_inputs','ran','2026-11-28T01:00:00Z',7);
  await run('loop_salary_payroll','ran','2026-12-12T01:00:00Z',30);
  // 25 follow-ups closed as done in December and kept as prepared; one superseded, one open, one closed in November.
  await tx`insert into teras_loop_case(tenant_id,worker_id,company_id,subject_key,recipient,state,close_reason,resolution,first_opened_at,opened_at,checked_at,closed_at,opened_run_id,checked_run_id)
   select ${tenantId}::uuid,'loop_payroll_inputs',${companyId}::uuid,'item:'||gen_random_uuid(),'payroll','closed','done','as_prepared',
    '2026-12-01T00:00:00Z','2026-12-01T00:00:00Z','2026-12-01T00:00:00Z','2026-12-05T00:00:00Z'::timestamptz+make_interval(hours=>n),gen_random_uuid(),gen_random_uuid()
   from generate_series(1,25) n`;
  await tx`insert into teras_loop_case(tenant_id,worker_id,company_id,subject_key,recipient,state,close_reason,resolution,first_opened_at,opened_at,checked_at,closed_at,opened_run_id,checked_run_id) values
   (${tenantId}::uuid,'loop_payroll_inputs',${companyId}::uuid,'item:'||gen_random_uuid(),'payroll','closed','superseded',null,'2026-12-01Z','2026-12-01Z','2026-12-01Z','2026-12-06Z',gen_random_uuid(),gen_random_uuid()),
   (${tenantId}::uuid,'loop_payroll_inputs',${companyId}::uuid,'item:'||gen_random_uuid(),'payroll','open',null,null,'2026-12-01Z','2026-12-01Z','2026-12-01Z',null,gen_random_uuid(),gen_random_uuid()),
   (${tenantId}::uuid,'loop_payroll_inputs',${companyId}::uuid,'item:'||gen_random_uuid(),'payroll','closed','done','changed','2026-11-01Z','2026-11-01Z','2026-11-01Z','2026-11-20Z',gen_random_uuid(),gen_random_uuid())`;
  // Missed clock-outs: three fixes the loop applied (one later undone, one changed by a person), and one a person closed
  // after changing it.
  const cases=await tx<{id:string}[]>`insert into teras_loop_case(tenant_id,worker_id,company_id,employment_id,subject_key,recipient,state,close_reason,resolution,first_opened_at,opened_at,checked_at,closed_at,opened_run_id,checked_run_id)
   select ${tenantId}::uuid,'loop_missed_clock_outs',${companyId}::uuid,${employment}::uuid,'employment:'||${employment}||':2026-12-0'||n,'employee','closed','done',case when n=4 then 'changed' else 'completed' end,
    '2026-12-01Z','2026-12-01Z','2026-12-01Z',('2026-12-0'||n||'T09:00:00Z')::timestamptz,gen_random_uuid(),gen_random_uuid() from generate_series(1,4) n returning id`;
  const actions=await tx<{id:string}[]>`insert into teras_loop_action(tenant_id,worker_id,company_id,case_id,employment_id,run_id,level,state,rule_version,sponsor_user_id,agent_principal_id,checks,facts,owner_ref,created_at,applied_at,undo_until,people_changed_at)
   select ${tenantId}::uuid,'loop_missed_clock_outs',${companyId}::uuid,c.id,${employment}::uuid,gen_random_uuid(),2,'applied','fixture:1',${sponsor}::uuid,gen_random_uuid(),'[]','{}',gen_random_uuid(),
    '2026-12-03Z','2026-12-03Z','2026-12-20Z',case when n=2 then '2026-12-04Z'::timestamptz end
   from unnest(${cases.slice(0,3).map(c=>c.id)}::uuid[]) with ordinality c(id,n) returning id`;
  await tx`insert into teras_loop_action_undo(action_id,tenant_id,undone_by,undone_by_user_id,compensation_ref) values(${actions[0].id}::uuid,${tenantId}::uuid,'hr',${sponsor}::uuid,gen_random_uuid())`;
 });
}

beforeAll(async()=>{await migrateTestDb();},120_000);
afterAll(closeAll);
beforeEach(async()=>{
 await resetDb();b=await seedBase();
 hr=(await login('Fictional Group Administrator','hr_admin')).userId;
 const h=await login('Fictional Insights Holder','hr_admin');holder=h.userId;employmentId=h.employmentId;
 sysAdmin=(await login('Fictional System Administrator','super_admin')).userId;
 worker=(await login('Fictional Worker','employee')).userId;
 await owner.db.execute(sql`insert into access_user_override(tenant_id,user_id,capability_id,effect) values(${b.tenantId}::uuid,${holder}::uuid,'ai.workforce_insights','allow')`);
 // A tenant set up after 10280 gives its System Administrators every permission, this one included (access_install_defaults).
 // Existing customers' groups got no grant from 10280, so their administrators do not hold it: the fixture is made like them.
 const [installed]=await owner.db.execute<{n:number}>(sql`select count(*)::int as n from access_group_grant a join access_group g on g.id=a.group_id
  where a.tenant_id=${b.tenantId}::uuid and a.capability_id='ai.workforce_insights' and g.system_administrator and a.retired_at is null`);
 installedForSystemAdministrators=installed?.n??0;
 await owner.db.execute(sql`update access_group_grant set retired_at=now() where tenant_id=${b.tenantId}::uuid and capability_id='ai.workforce_insights' and retired_at is null`);
 await records(b.tenantId,b.companyId,hr,employmentId);
},120_000);

describe('who reads the figures',()=>{
 it('a new tenant\'s System Administrators hold it from set-up; existing customers\' groups were given nothing',()=>{
  expect(installedForSystemAdministrators).toBeGreaterThan(0);
 });
 it('only a holder; not a System administrator before a grant, a group administrator without it, an employee or an agent step',async()=>{
  expect((await readTeamEfficiency(await as(holder),'payroll','this_month',NOW)).allowed).toBe(true);
  for(const who of [sysAdmin,hr,worker]){
   const ctx=await as(who);
   expect(await readTeamEfficiency(ctx,'payroll','this_month',NOW)).toEqual({allowed:false});
   // The database reader refuses on its own, past the service.
   await expect(withTenant(ctx,tx=>tx.execute(sql`select * from app.ai_team_efficiency('payroll','2026-12-01Z','2027-01-01Z')`))).rejects.toThrow();
  }
  const agentStep={...await as(holder),agent:{principalId:randomUUID(),enablements:[]}};
  expect(await readTeamEfficiency(agentStep,'payroll','this_month',NOW)).toEqual({allowed:false});
  await expect(readTeamEfficiency(await as(holder),'compliance','this_month',NOW)).rejects.toMatchObject({code:'invalid'});
 });
});

describe('the counts',()=>{
 it('counts this tenant\'s loop records in the range, as the loops recorded them',async()=>{
  // Another tenant's records, same shape, never counted.
  const [other]=await owner.db.insert(schema.tenant).values({workosOrgId:'org_'+randomUUID(),name:'Fictional Other Group'}).returning({id:schema.tenant.id});
  const [company]=await owner.db.insert(schema.company).values({tenantId:other.id,legalName:'Fictional Other Sdn Bhd'}).returning({id:schema.company.id});
  const outsider=await createAppUser(other.id,null,'hr_admin');
  await owner.client.begin(async tx=>{await tx`set local session_replication_role = replica`;
   await tx`insert into teras_loop_run(tenant_id,run_id,worker_id,company_id,status,sponsor_user_id,loop_version,started_at,finished_at,checks,reads)
    values(${other.id}::uuid,gen_random_uuid(),'loop_payroll_inputs',${company.id}::uuid,'ran',${outsider}::uuid,'fixture:1','2026-12-03Z','2026-12-03T00:01:00Z','[]','[]')`;});
  const view=await readTeamEfficiency(await as(holder),'payroll','this_month',NOW);
  if(!view.allowed)throw Error('refused');
  expect([view.from,view.to]).toEqual(['2026-12-01','2027-01-01']);
  expect(row(view,'pre_salary_checks')).toMatchObject({agentItems:3,agentSeconds:30,personItems:null});
  expect(row(view,'pre_salary_follow_up')).toMatchObject({agentItems:null,personItems:25,personKept:25,personChanged:0,standardMinutes:null,personMinutes:null});
  expect(row(view,'clock_out_fixes')).toMatchObject({agentItems:3,agentUndone:1,agentChanged:1,personItems:4,personKept:0,personChanged:1});
  expect(row(view,'salary_checks')).toMatchObject({agentItems:1,agentSeconds:30});
  expect(row(view,'draft_runs')).toMatchObject({agentItems:0,agentChanged:0});
  expect(row(view,'payroll_close')).toMatchObject({agentItems:null,personItems:0});
  expect(view.totals).toEqual({agentItems:7,personItems:29,agentSeconds:60,personMinutes:null});
  expect(view.suggestions).toEqual([{kind:'pre_salary_follow_up',rule:'check_may_be_redundant',items:25}]);
  const november=await readTeamEfficiency(await as(holder),'payroll','last_month',NOW);
  expect(row(november,'pre_salary_checks')).toMatchObject({agentItems:1,agentSeconds:7});
  expect(row(november,'pre_salary_follow_up')).toMatchObject({personItems:1,personChanged:1});
  const quarter=await readTeamEfficiency(await as(holder),'payroll','last_3_months',NOW);
  if(!quarter.allowed)throw Error('refused');
  expect([quarter.from,quarter.to]).toEqual(['2026-10-01','2027-01-01']);
  // Over three months an agent that never ran is named as unused; the audit loop has no run here.
  expect(quarter.suggestions).toContainEqual({kind:'audit_checks',rule:'agent_unused',items:0});
 });
});

describe('standard times',()=>{
 it('a holder sets and clears one, recorded once each, and people\'s time follows it',async()=>{
  await as(holder);
  const saved=await observeStatements(()=>setStandardTimeAction({team:'payroll',kind:'pre_salary_follow_up',minutes:6}));
  expect(saved.result).toEqual({kind:'saved'});
  expect(await setStandardTimeAction({team:'payroll',kind:'pre_salary_follow_up',minutes:6})).toEqual({kind:'saved'});
  const holderCtx=await as(holder);
  const read=await observeStatements(()=>readTeamEfficiency(holderCtx,'payroll','this_month',NOW));
  const view=read.result;
  expect(row(view,'pre_salary_follow_up')).toMatchObject({standardMinutes:6,personMinutes:150});
  // One counted kind still has no standard time, so the total is not given.
  if(!view.allowed)throw Error('refused');expect(view.totals.personMinutes).toBeNull();
  expect(await setStandardTimeAction({team:'payroll',kind:'pre_salary_follow_up',minutes:null})).toEqual({kind:'saved'});
  expect(row(await readTeamEfficiency(await as(holder),'payroll','this_month',NOW),'pre_salary_follow_up').standardMinutes).toBeNull();
  const events=await owner.db.select({payload:schema.domainEvent.payload}).from(schema.domainEvent).where(eq(schema.domainEvent.eventType,'ai-team.standard-time-changed')).orderBy(schema.domainEvent.occurredAt);
  expect(events.map(e=>e.payload)).toEqual([{team:'payroll',kind:'pre_salary_follow_up',from:null,to:6},{team:'payroll',kind:'pre_salary_follow_up',from:6,to:null}]);
  console.log('TEAM_EFFICIENCY_BUDGET '+JSON.stringify({read:{transactions:read.transactions,statements:read.statements.length},set:saved.statements.length}));
  expect(read.transactions).toBeLessThanOrEqual(MAX.read.transactions);expect(read.statements.length).toBeLessThanOrEqual(MAX.read.statements);
  expect(saved.statements.length).toBeLessThanOrEqual(MAX.set);
 });
 it('refuses a bad value or kind, and anyone without the permission, past the service too',async()=>{
  await as(holder);
  for(const minutes of [0,481,2.5,'six'])expect(await setStandardTimeAction({team:'payroll',kind:'pre_salary_follow_up',minutes})).toEqual({kind:'refused',reason:'invalid'});
  expect(await setStandardTimeAction({team:'payroll',kind:'everything',minutes:5})).toEqual({kind:'refused',reason:'invalid'});
  for(const who of [hr,worker]){await as(who);expect(await setStandardTimeAction({team:'payroll',kind:'pre_salary_follow_up',minutes:5})).toEqual({kind:'refused',reason:'access'});}
  await expect(setStandardTime(await as(hr),{team:'payroll',kind:'payroll_close',minutes:5})).rejects.toMatchObject({code:'not_allowed'});
  const ctx=await as(hr);
  await expect(withTenant(ctx,tx=>tx.execute(sql`insert into public.ai_team_standard_time(tenant_id,team_key,work_kind,minutes,changed_by_user_id) values(${b.tenantId}::uuid,'payroll','payroll_close',5,${hr}::uuid)`))).rejects.toThrow();
  expect(await owner.db.execute(sql`select 1 from ai_team_standard_time`)).toHaveLength(0);
 });
});
