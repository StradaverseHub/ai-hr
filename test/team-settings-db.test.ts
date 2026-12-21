/** AI-native rebuild P1-6 — a team's autonomy choice and its people (core/teams/settings.ts, migration 10270), through the
 * page's server actions as real fixture logins on fictional data.
 *
 *  1. No row means Ask first. A group administrator changes it; the change is recorded once, with who and from what.
 *  2. Members are added, listed by name and removed; adding twice changes nothing; a member gains no grant.
 *  3. A one-company administrator and an employee are refused, by the action, the service and row security itself.
 *  4. "Do and tell me", an unknown team or duty, another tenant's login and a login that is off are refused.
 *  5. Another tenant reads and writes nothing here; both tables force row security and give the public role nothing.
 *  6. The picker finds people with a current login by name or Employee ID. Read budget: a ceiling for each action. */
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
import {addTeamMember,readTeam,setTeamDial} from '../core/teams/settings';
import {addTeamMemberAction,removeTeamMemberAction,searchTeamLoginsAction,setTeamDialAction} from '../app/control-tower/teams/actions';
import {observeStatements} from './helpers/statement-observer';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

const MAX={dial:20,add:20,remove:20,search:12};
let b:Base,hr:string,one:string,worker:string;
const group=()=>({...adminCtx(b),grants:[{role:'hr_admin' as const,companyId:null}]});
async function login(name:string,role:'hr_admin'|'employee',companyId:string|null=null){
 const hired=await hireEmployee(group(),{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2020-01-01'});
 const userId=await createAppUser(b.tenantId,hired.personId,role);
 if(companyId)await owner.db.update(schema.roleAssignment).set({companyId}).where(eq(schema.roleAssignment.appUserId,userId));
 return userId;
}
const as=async(who:string)=>{browser.selected=who;return getBrowserCommandSession();};
const events=async()=>(await owner.db.select({type:schema.domainEvent.eventType,payload:schema.domainEvent.payload}).from(schema.domainEvent)
 .where(eq(schema.domainEvent.aggregateType,'ai-team')).orderBy(schema.domainEvent.occurredAt));

beforeAll(async()=>{await migrateTestDb();},120_000);
afterAll(closeAll);
beforeEach(async()=>{
 await resetDb();b=await seedBase();
 hr=await login('Fictional Group Administrator','hr_admin');one=await login('Fictional Company Administrator','hr_admin',b.companyId);worker=await login('Fictional Worker','employee');
},120_000);

describe('the autonomy choice',()=>{
 it('is Ask first until a group administrator changes it, and records each change once',async()=>{
  expect((await readTeam(await as(hr),'payroll')).dial).toBe('ask_first');
  const changed=await observeStatements(()=>setTeamDialAction({team:'payroll',dial:'suggest'}));
  expect(changed.result).toEqual({kind:'saved'});
  expect(await setTeamDialAction({team:'payroll',dial:'suggest'})).toEqual({kind:'saved'});
  expect((await readTeam(await as(one),'payroll')).dial).toBe('suggest');
  expect(await events()).toEqual([{type:'ai-team.autonomy-changed',payload:expect.objectContaining({team:'payroll',from:'ask_first',to:'suggest'})}]);
  console.log('TEAM_DIAL_BUDGET '+changed.statements.length);
  expect(changed.statements.length).toBeLessThanOrEqual(MAX.dial);
 });
 it('refuses "Do and tell me", an unknown team, and anyone who is not a group administrator',async()=>{
  await as(hr);
  expect(await setTeamDialAction({team:'payroll',dial:'do_and_tell'})).toEqual({kind:'refused',reason:'invalid'});
  expect(await setTeamDialAction({team:'compliance',dial:'off'})).toEqual({kind:'refused',reason:'invalid'});
  for(const who of [one,worker]){await as(who);expect(await setTeamDialAction({team:'payroll',dial:'off'})).toEqual({kind:'refused',reason:'access'});}
  await expect(setTeamDial(await as(one),{team:'payroll',dial:'off'})).rejects.toMatchObject({code:'not_administrator'});
  // The table itself, past the service: row security refuses the one-company administrator.
  const ctx=await as(one);
  await expect(withTenant(ctx,tx=>tx.execute(sql`insert into public.ai_team_setting(tenant_id,team_key,dial,changed_by_user_id) values(${b.tenantId}::uuid,'payroll','off',${one}::uuid)`))).rejects.toThrow();
  expect((await readTeam(await as(hr),'payroll')).dial).toBe('ask_first');
 });
});

describe('the members',()=>{
 it('adds a person with a duty, lists them by name, gives them no grant, and removes them',async()=>{
  await as(hr);
  const grants=async()=>(await owner.db.select({id:schema.roleAssignment.id}).from(schema.roleAssignment)).length,before=await grants();
  const added=await observeStatements(()=>addTeamMemberAction({team:'payroll',appUserId:worker,duty:'exceptions'}));
  expect(added.result).toEqual({kind:'saved'});
  expect(await addTeamMemberAction({team:'payroll',appUserId:worker,duty:'exceptions'})).toEqual({kind:'saved'});
  expect((await readTeam(await as(one),'payroll')).members).toEqual([{appUserId:worker,duty:'exceptions',name:'Fictional Worker',active:true}]);
  expect(await grants()).toBe(before);
  // An employee who is a member still reads no members, as before.
  expect((await readTeam(await as(worker),'payroll')).members).toEqual([]);
  await owner.db.update(schema.appUser).set({archivedAt:new Date()}).where(eq(schema.appUser.id,worker));
  expect((await readTeam(await as(hr),'payroll')).members[0]).toMatchObject({active:false});
  const removed=await observeStatements(()=>removeTeamMemberAction({team:'payroll',appUserId:worker,duty:'exceptions'}));
  expect(removed.result).toEqual({kind:'saved'});
  expect((await readTeam(await as(hr),'payroll')).members).toEqual([]);
  expect((await events()).map(row=>row.type)).toEqual(['ai-team.member-added','ai-team.member-removed']);
  console.log('TEAM_MEMBER_BUDGET '+JSON.stringify({add:added.statements.length,remove:removed.statements.length}));
  expect(added.statements.length).toBeLessThanOrEqual(MAX.add);expect(removed.statements.length).toBeLessThanOrEqual(MAX.remove);
 });
 it('refuses an unknown duty, a login that is off or not this tenant\'s, and a one-company administrator',async()=>{
  await as(hr);
  expect(await addTeamMemberAction({team:'payroll',appUserId:worker,duty:'owner'})).toEqual({kind:'refused',reason:'invalid'});
  expect(await addTeamMemberAction({team:'payroll',appUserId:randomUUID(),duty:'approves'})).toEqual({kind:'refused',reason:'invalid'});
  await expect(addTeamMember(await as(worker),{team:'payroll',appUserId:hr,duty:'approves'})).rejects.toMatchObject({code:'not_administrator'});
  await owner.db.update(schema.appUser).set({archivedAt:new Date()}).where(eq(schema.appUser.id,worker));
  await as(hr);expect(await addTeamMemberAction({team:'payroll',appUserId:worker,duty:'approves'})).toEqual({kind:'refused',reason:'invalid'});
  await as(one);expect(await addTeamMemberAction({team:'payroll',appUserId:hr,duty:'approves'})).toEqual({kind:'refused',reason:'access'});
 });
 it('keeps another tenant out: its administrator reads nothing here, changes nothing here, and its login cannot be a member',async()=>{
  const [tenant]=await owner.db.insert(schema.tenant).values({workosOrgId:'org_'+randomUUID(),name:'Fictional Other Group'}).returning({id:schema.tenant.id});
  const outsider=await createAppUser(tenant.id,null,'hr_admin');
  const other={tenantId:tenant.id,userId:outsider,roles:['hr_admin' as const],grants:[{role:'hr_admin' as const,companyId:null}]};
  await as(hr);
  expect(await setTeamDialAction({team:'payroll',dial:'off'})).toEqual({kind:'saved'});
  expect(await addTeamMemberAction({team:'payroll',appUserId:worker,duty:'approves'})).toEqual({kind:'saved'});
  expect(await addTeamMemberAction({team:'payroll',appUserId:outsider,duty:'approves'})).toEqual({kind:'refused',reason:'invalid'});
  expect(await readTeam(other,'payroll')).toEqual({dial:'ask_first',members:[]});
  const seen=await withTenant(other,tx=>tx.execute<{n:number}>(sql`select (select count(*) from public.ai_team_setting)::int+(select count(*) from public.ai_team_member)::int as n`));
  expect(seen[0]?.n).toBe(0);
  // A row for this tenant, written from the other one, past the service.
  await expect(withTenant(other,tx=>tx.execute(sql`insert into public.ai_team_member(tenant_id,team_key,app_user_id,duty,added_by_user_id)
   values(${b.tenantId}::uuid,'payroll',${hr}::uuid,'approves',${outsider}::uuid)`))).rejects.toThrow();
  expect((await readTeam(await as(hr),'payroll'))).toMatchObject({dial:'off',members:[{appUserId:worker}]});
 });
 it('gives the public role nothing on either table, with row security forced',async()=>{
  const rows=await owner.client<{rel:string;forced:boolean;open:boolean}[]>`select c.relname::text as rel,c.relrowsecurity and c.relforcerowsecurity as forced,
    exists(select 1 from aclexplode(c.relacl) a where a.grantee=0) as open from pg_class c where c.oid in ('public.ai_team_setting'::regclass,'public.ai_team_member'::regclass) order by 1`;
  expect([...rows]).toEqual([{rel:'ai_team_member',forced:true,open:false},{rel:'ai_team_setting',forced:true,open:false}]);
 });
 it('finds people with a current login by name, whatever its case, and nobody for a company administrator',async()=>{
  await as(hr);
  const found=await observeStatements(()=>searchTeamLoginsAction({term:'fictional WORK'}));
  expect(found.result).toMatchObject({kind:'found',logins:[{appUserId:worker,name:'Fictional Worker'}]});
  expect(await searchTeamLoginsAction({term:'%'})).toEqual({kind:'found',logins:[]});
  console.log('TEAM_SEARCH_BUDGET '+found.statements.length);
  expect(found.statements.length).toBeLessThanOrEqual(MAX.search);
  await as(one);expect(await searchTeamLoginsAction({term:'fictional'})).toEqual({kind:'refused',reason:'access'});
 });
});
