/** AI-native rebuild P4-3 — a customer's own teams (core/teams/own-teams.ts, migration 10500), through the Teams page's
 * server actions as real fixture logins on fictional data.
 *
 *  1. A group administrator creates, edits and archives a team made of our loops; each change is recorded once, in the
 *     same transaction, with who and what. A member reads the teams they are on; anyone else reads none. Membership
 *     grants nothing.
 *  2. A one-company administrator and an employee are refused, by the action, the service and row security itself.
 *  3. Another tenant reads and writes nothing here.
 *  4. Off by default: unset, malformed or not listing the caller's company, the actions refuse and the read reads nothing.
 *  5. Limits: twenty teams, twenty people, the name and the job's length, a loop we do not have, a person with no current
 *     login of this tenant, a name another team has. The table's own checks refuse a malformed row past the service.
 *  6. The table forces row security, gives the public role nothing and the application no delete. Read budget: one
 *     transaction, two statements, no lock; a ceiling for each action. */
import {randomUUID} from 'node:crypto';
import {eq,sql} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
const browser=vi.hoisted(()=>({selected:undefined as string|undefined}));
vi.mock('next/headers',()=>({cookies:async()=>({get:(name:string)=>name==='dev_user'&&browser.selected?{value:browser.selected}:undefined}),headers:async()=>new Headers()}));
vi.mock('../lib/workos',()=>({currentWorkosSession:async()=>null}));
import * as schema from '../db/schema';
import {withTenant} from '../db/client';
import {getBrowserCommandSession} from '../lib/session';
import {hireEmployee} from '../core/org';
import {MAX_TEAM_MEMBERS} from '../core/teams/definitions';
import {MAX_OWN_TEAMS} from '../core/teams/own-team-rules';
import {createOwnTeam,readOwnTeams} from '../core/teams/own-teams';
import {archiveOwnTeamAction,createOwnTeamAction,editOwnTeamAction} from '../app/control-tower/teams/actions';
import {ownTeamsCompanyIds} from '../app/control-tower/teams/own-teams-scope';
import {observeStatements} from './helpers/statement-observer';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

const MAX={create:12,edit:12,archive:11,read:2};
const SETTING=process.env.AIHR_OWN_TEAMS_COMPANIES;
let b:Base,hr:string,one:string,worker:string;
const group=()=>({...adminCtx(b),grants:[{role:'hr_admin' as const,companyId:null}]});
async function login(name:string,role:'hr_admin'|'employee',companyId:string|null=null){
 const hired=await hireEmployee(group(),{person:{fullName:name,primaryEmail:randomUUID()+'@fixture.test'},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2020-01-01'});
 const userId=await createAppUser(b.tenantId,hired.personId,role);
 if(companyId)await owner.db.update(schema.roleAssignment).set({companyId}).where(eq(schema.roleAssignment.appUserId,userId));
 return userId;
}
const as=async(who:string)=>{browser.selected=who;return getBrowserCommandSession();};
const events=async()=>(await owner.db.select({type:schema.domainEvent.eventType,aggregateId:schema.domainEvent.aggregateId,payload:schema.domainEvent.payload})
 .from(schema.domainEvent).where(eq(schema.domainEvent.aggregateType,'ai-own-team')).orderBy(schema.domainEvent.occurredAt));
const team=(patch:Record<string,unknown>={})=>({name:'Month-end checks',job:'Catch missing claims and leave before payroll closes',
 loops:['payroll.preSalary','joiners_leavers.onboarding'],members:[{appUserId:worker,duty:'approves'}],dial:'suggest',...patch});
const visible=async(who:string)=>{const view=await readOwnTeams(await as(who),[b.companyId]);if(!view.enabled)throw new Error('own teams are off');return view.teams;};
const rows=async()=>owner.client<{id:string;name:string;archived:boolean}[]>`select id::text,name,archived_at is not null as archived from public.ai_own_team order by created_at,id`;

beforeAll(async()=>{await migrateTestDb();},120_000);
afterAll(closeAll);
beforeEach(async()=>{
 await resetDb();b=await seedBase();
 process.env.AIHR_OWN_TEAMS_COMPANIES=b.companyId;
 hr=await login('Fictional Group Administrator','hr_admin');one=await login('Fictional Company Administrator','hr_admin',b.companyId);worker=await login('Fictional Worker','employee');
},120_000);
afterEach(()=>{if(SETTING===undefined)delete process.env.AIHR_OWN_TEAMS_COMPANIES;else process.env.AIHR_OWN_TEAMS_COMPANIES=SETTING;});

describe('a group administrator\'s own team',()=>{
 it('is created, edited and archived, each change recorded once; a member reads it and gains no grant',async()=>{
  await as(hr);
  const grants=async()=>(await owner.db.select({id:schema.roleAssignment.id}).from(schema.roleAssignment)).length,before=await grants();
  const created=await observeStatements(()=>createOwnTeamAction(team()));
  expect(created.result).toEqual({kind:'saved'});
  const [stored]=await rows();
  expect(stored).toMatchObject({name:'Month-end checks',archived:false});
  expect(await visible(hr)).toEqual([{id:stored.id,name:'Month-end checks',job:'Catch missing claims and leave before payroll closes',
   loops:['payroll.preSalary','joiners_leavers.onboarding'],dial:'suggest',members:[{appUserId:worker,duty:'approves',name:'Fictional Worker',active:true}],asks:[]}]);
  // The worker is on it and reads it; the one-company administrator is not and reads none. Being on it grants nothing.
  // The Teams page is an administrator's: its company context is the role-covered one, for a one-company administrator too.
  expect(await ownTeamsCompanyIds(await as(one))).toContain(b.companyId);
  expect(await ownTeamsCompanyIds(await as(worker))).toEqual([]);
  expect((await visible(worker)).map(row=>row.name)).toEqual(['Month-end checks']);
  expect(await visible(one)).toEqual([]);
  expect(await grants()).toBe(before);

  await as(hr);
  const edit={...team({name:'Month-end and joiners',job:'Payroll checks and new joiners',loops:['joiners_leavers.onboarding','compliance.deadlines'],
   members:[{appUserId:one,duty:'exceptions'}],dial:'off'}),id:stored.id};
  const edited=await observeStatements(()=>editOwnTeamAction(edit));
  expect(edited.result).toEqual({kind:'saved'});
  // The same team again records nothing.
  expect(await editOwnTeamAction(edit)).toEqual({kind:'saved'});
  expect((await visible(hr))[0]).toMatchObject({name:'Month-end and joiners',loops:['compliance.deadlines','joiners_leavers.onboarding'],dial:'off',
   members:[{appUserId:one,duty:'exceptions',name:'Fictional Company Administrator'}]});
  expect(await visible(worker)).toEqual([]);
  expect((await visible(one)).map(row=>row.name)).toEqual(['Month-end and joiners']);

  await as(hr);
  const archived=await observeStatements(()=>archiveOwnTeamAction({id:stored.id}));
  expect(archived.result).toEqual({kind:'saved'});
  expect(await archiveOwnTeamAction({id:stored.id})).toEqual({kind:'refused',reason:'notFound'});
  expect(await editOwnTeamAction(edit)).toEqual({kind:'refused',reason:'notFound'});
  expect(await visible(hr)).toEqual([]);expect(await visible(one)).toEqual([]);
  expect(await rows()).toEqual([{id:stored.id,name:'Month-end and joiners',archived:true}]);

  const recorded=await events();
  expect(recorded.map(row=>row.type)).toEqual(['ai-own-team.created','ai-own-team.changed','ai-own-team.archived']);
  expect(recorded.every(row=>row.aggregateId===stored.id)).toBe(true);
  expect(recorded[0].payload).toMatchObject({teamId:stored.id,name:'Month-end checks',loops:['payroll.preSalary','joiners_leavers.onboarding'],dial:'suggest',
   members:[{appUserId:worker,duty:'approves'}]});
  expect(recorded[1].payload).toMatchObject({teamId:stored.id,from:{name:'Month-end checks',dial:'suggest'},to:{name:'Month-end and joiners',dial:'off'}});
  expect(recorded[2].payload).toMatchObject({teamId:stored.id,name:'Month-end and joiners'});
  console.log('OWN_TEAM_BUDGET '+JSON.stringify({create:created.statements.length,edit:edited.statements.length,archive:archived.statements.length,
   transactions:{create:created.transactions,edit:edited.transactions,archive:archived.transactions}}));
  expect(created.statements.length).toBeLessThanOrEqual(MAX.create);
  expect(edited.statements.length).toBeLessThanOrEqual(MAX.edit);
  expect(archived.statements.length).toBeLessThanOrEqual(MAX.archive);
  for(const run of [created,edited,archived])expect(run.statements.some(row=>/pg_(try_)?advisory_xact_lock/.test(row.sql))).toBe(true);
 });
 it('reads in one transaction of two statements, takes no lock, and reads nothing while off',async()=>{
  await as(hr);expect(await createOwnTeamAction(team())).toEqual({kind:'saved'});
  const ctx=await as(hr);
  const read=await observeStatements(()=>readOwnTeams(ctx,[b.companyId]));
  expect(read.result).toMatchObject({enabled:true,teams:[{name:'Month-end checks'}]});
  console.log('OWN_TEAM_READ_BUDGET '+JSON.stringify({transactions:read.transactions,statements:read.statements.length}));
  expect(read.transactions).toBe(1);
  expect(read.statements.length).toBeLessThanOrEqual(MAX.read);
  expect(read.statements.filter(row=>/advisory/i.test(row.sql))).toEqual([]);
  delete process.env.AIHR_OWN_TEAMS_COMPANIES;
  const off=await observeStatements(()=>readOwnTeams(ctx,[b.companyId]));
  expect(off.result).toEqual({enabled:false});expect(off.statements).toEqual([]);
 });
});

describe('who may change one',()=>{
 it('refuses a one-company administrator and an employee, in the action, the service and row security',async()=>{
  for(const who of [one,worker]){await as(who);expect(await createOwnTeamAction(team())).toEqual({kind:'refused',reason:'access'});}
  await expect(createOwnTeam(await as(one),[b.companyId],team())).rejects.toMatchObject({code:'not_administrator'});
  await expect(createOwnTeam(await as(worker),[b.companyId],team())).rejects.toMatchObject({code:'not_administrator'});
  // The table itself, past the service: row security refuses the one-company administrator's insert and update.
  const ctx=await as(one);
  await expect(withTenant(ctx,tx=>tx.execute(sql`insert into public.ai_own_team(tenant_id,name,job,loops,created_by_user_id,changed_by_user_id)
   values(${b.tenantId}::uuid,'Fictional','Fictional','{payroll.salary}'::text[],${one}::uuid,${one}::uuid)`))).rejects.toThrow();
  await as(hr);expect(await createOwnTeamAction(team())).toEqual({kind:'saved'});
  const [stored]=await rows();
  for(const who of [one,worker]){
   await as(who);
   expect(await editOwnTeamAction({...team({name:'Taken over'}),id:stored.id})).toEqual({kind:'refused',reason:'access'});
   expect(await archiveOwnTeamAction({id:stored.id})).toEqual({kind:'refused',reason:'access'});
  }
  const changed=await withTenant(await as(one),tx=>tx.execute(sql`update public.ai_own_team set name='Taken over',changed_by_user_id=${one}::uuid where id=${stored.id}::uuid returning id`));
  expect(changed.length).toBe(0);
  // No one deletes a team: archived, never deleted.
  await expect(withTenant(await as(hr),tx=>tx.execute(sql`delete from public.ai_own_team where id=${stored.id}::uuid`))).rejects.toThrow();
  expect(await rows()).toEqual([{id:stored.id,name:'Month-end checks',archived:false}]);
  expect((await events()).map(row=>row.type)).toEqual(['ai-own-team.created']);
 });
 it('keeps another tenant out: its administrator reads nothing here, writes nothing here, and its login cannot be a member',async()=>{
  const [tenant]=await owner.db.insert(schema.tenant).values({workosOrgId:'org_'+randomUUID(),name:'Fictional Other Group'}).returning({id:schema.tenant.id});
  const outsider=await createAppUser(tenant.id,null,'hr_admin');
  const other={tenantId:tenant.id,userId:outsider,roles:['hr_admin' as const],grants:[{role:'hr_admin' as const,companyId:null}]};
  await as(hr);
  expect(await createOwnTeamAction(team())).toEqual({kind:'saved'});
  expect(await createOwnTeamAction(team({name:'With an outsider',members:[{appUserId:outsider,duty:'approves'}]}))).toEqual({kind:'refused',reason:'members'});
  const seen=await withTenant(other,tx=>tx.execute<{n:number}>(sql`select count(*)::int as n from public.ai_own_team`));
  expect(seen[0]?.n).toBe(0);
  await expect(withTenant(other,tx=>tx.execute(sql`insert into public.ai_own_team(tenant_id,name,job,loops,created_by_user_id,changed_by_user_id)
   values(${b.tenantId}::uuid,'Fictional','Fictional','{payroll.salary}'::text[],${outsider}::uuid,${outsider}::uuid)`))).rejects.toThrow();
  const [stored]=await rows();
  const changed=await withTenant(other,tx=>tx.execute(sql`update public.ai_own_team set name='Taken over',changed_by_user_id=${outsider}::uuid where id=${stored.id}::uuid returning id`));
  expect(changed.length).toBe(0);
  expect(await rows()).toEqual([{id:stored.id,name:'Month-end checks',archived:false}]);
 });
});

describe('the switch AIHR_OWN_TEAMS_COMPANIES',()=>{
 it('refuses every change and shows nothing when unset, malformed or not listing the caller\'s companies; stored teams stay',async()=>{
  await as(hr);expect(await createOwnTeamAction(team())).toEqual({kind:'saved'});
  const [stored]=await rows();
  for(const setting of [undefined,'',`${b.companyId},not-a-company`,randomUUID()]){
   if(setting===undefined)delete process.env.AIHR_OWN_TEAMS_COMPANIES;else process.env.AIHR_OWN_TEAMS_COMPANIES=setting;
   await as(hr);
   expect(await createOwnTeamAction(team({name:'Another'})),String(setting)).toEqual({kind:'refused',reason:'off'});
   expect(await editOwnTeamAction({...team({name:'Renamed'}),id:stored.id}),String(setting)).toEqual({kind:'refused',reason:'off'});
   expect(await archiveOwnTeamAction({id:stored.id}),String(setting)).toEqual({kind:'refused',reason:'off'});
   expect(await readOwnTeams(await as(hr),[b.companyId]),String(setting)).toEqual({enabled:false});
  }
  process.env.AIHR_OWN_TEAMS_COMPANIES=b.companyId.toUpperCase();
  expect((await visible(hr)).map(row=>row.name)).toEqual(['Month-end checks']);
  expect((await events()).map(row=>row.type)).toEqual(['ai-own-team.created']);
 });
});

describe('the limits',()=>{
 it('names what is wrong: the name, the job, a loop we do not have, the people, the autonomy choice',async()=>{
  await as(hr);
  expect(await createOwnTeamAction(team({name:' '}))).toEqual({kind:'refused',reason:'name'});
  expect(await createOwnTeamAction(team({name:'x'.repeat(81)}))).toEqual({kind:'refused',reason:'name'});
  expect(await createOwnTeamAction(team({job:'x'.repeat(201)}))).toEqual({kind:'refused',reason:'job'});
  expect(await createOwnTeamAction(team({loops:['payroll.payslips']}))).toEqual({kind:'refused',reason:'loops'});
  expect(await createOwnTeamAction(team({loops:[]}))).toEqual({kind:'refused',reason:'loops'});
  expect(await createOwnTeamAction(team({dial:'do_and_tell'}))).toEqual({kind:'refused',reason:'dial'});
  expect(await createOwnTeamAction(team({members:[{appUserId:randomUUID(),duty:'approves'}]}))).toEqual({kind:'refused',reason:'members'});
  const many=Array.from({length:MAX_TEAM_MEMBERS+1},(_,i)=>({appUserId:i%2?worker:hr,duty:i%2?'approves':'exceptions'}));
  expect(await createOwnTeamAction(team({members:many}))).toEqual({kind:'refused',reason:'members'});
  await owner.db.update(schema.appUser).set({archivedAt:new Date()}).where(eq(schema.appUser.id,worker));
  await as(hr);expect(await createOwnTeamAction(team())).toEqual({kind:'refused',reason:'members'});
  expect(await rows()).toEqual([]);expect(await events()).toEqual([]);
  // Up to eighty characters and twenty people are fine.
  expect(await createOwnTeamAction(team({name:'x'.repeat(80),job:'y'.repeat(200),members:[{appUserId:hr,duty:'approves'},{appUserId:one,duty:'approves'}]}))).toEqual({kind:'saved'});
 });
 it('keeps names apart, whatever their case, and frees an archived team\'s name',async()=>{
  await as(hr);
  expect(await createOwnTeamAction(team())).toEqual({kind:'saved'});
  expect(await createOwnTeamAction(team({name:'MONTH-END CHECKS'}))).toEqual({kind:'refused',reason:'duplicate'});
  expect(await createOwnTeamAction(team({name:'Leavers'}))).toEqual({kind:'saved'});
  const [first,second]=await rows();
  expect(await editOwnTeamAction({...team({name:'month-end checks'}),id:second.id})).toEqual({kind:'refused',reason:'duplicate'});
  expect(await archiveOwnTeamAction({id:first.id})).toEqual({kind:'saved'});
  expect(await editOwnTeamAction({...team({name:'Month-end checks'}),id:second.id})).toEqual({kind:'saved'});
  expect(await editOwnTeamAction({...team(),id:'not-a-team'})).toEqual({kind:'refused',reason:'notFound'});
  expect(await editOwnTeamAction({...team(),id:randomUUID()})).toEqual({kind:'refused',reason:'notFound'});
 });
 it('refuses a twenty-first team, and takes one again once a team is archived',async()=>{
  await as(hr);
  for(let n=0;n<MAX_OWN_TEAMS;n++)expect(await createOwnTeamAction(team({name:`Fictional team ${n}`,members:[]}))).toEqual({kind:'saved'});
  expect(await createOwnTeamAction(team({name:'One too many'}))).toEqual({kind:'refused',reason:'full'});
  const [first]=await rows();
  expect(await archiveOwnTeamAction({id:first.id})).toEqual({kind:'saved'});
  expect(await createOwnTeamAction(team({name:'One too many'}))).toEqual({kind:'saved'});
  expect((await visible(hr))).toHaveLength(MAX_OWN_TEAMS);
 });
 it('has the table itself refuse a malformed row written past the service',async()=>{
  const insert=(patch:{name?:string;job?:string;loops?:string;members?:string;dial?:string})=>owner.client.unsafe(`insert into public.ai_own_team
   (tenant_id,name,job,loops,members,dial,created_by_user_id,changed_by_user_id) values($1,$2,$3,$4::text[],$5::jsonb,$6,$7,$7)`,
   [b.tenantId,patch.name??'Fictional',patch.job??'Fictional',patch.loops??'{payroll.salary}',patch.members??'[]',patch.dial??'suggest',hr]);
  await insert({});
  for(const bad of [{name:''},{name:' padded'},{name:'x'.repeat(81)},{job:'y'.repeat(201)},{loops:'{}'},{loops:'{payroll.salary,NULL}'},{dial:'do_and_tell'},
   {members:'{}'},{members:`[{"appUserId":"${worker}","duty":"owner"}]`},{members:`[{"appUserId":"someone","duty":"approves"}]`},{members:'[{"duty":"approves"}]'},
   {members:'["text"]'},{members:'[{"appUserId":7,"duty":"approves"}]'},{members:JSON.stringify(Array.from({length:21},()=>({appUserId:worker,duty:'approves'})))}])
   await expect(insert({name:'Bad '+randomUUID().slice(0,8),...bad}),JSON.stringify(bad)).rejects.toThrow();
  await expect(insert({name:'FICTIONAL'})).rejects.toThrow();
  expect((await rows()).map(row=>row.name)).toEqual(['Fictional']);
 });
 it('gives the public role nothing and the application no delete, with row security forced',async()=>{
  const [row]=await owner.client<{forced:boolean;open:boolean;app:string}[]>`select c.relrowsecurity and c.relforcerowsecurity as forced,
    exists(select 1 from aclexplode(c.relacl) a where a.grantee=0) as open,
    (select string_agg(a.privilege_type,',' order by a.privilege_type) from aclexplode(c.relacl) a where a.grantee='ai_hr_app'::regrole::oid) as app
   from pg_class c where c.oid='public.ai_own_team'::regclass`;
  expect(row).toEqual({forced:true,open:false,app:'INSERT,SELECT,UPDATE'});
 });
});
