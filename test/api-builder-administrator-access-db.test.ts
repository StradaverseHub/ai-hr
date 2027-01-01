/** Board 55958aa0 (API Builder - Accessibility) over a real database, the real Roles command and the local HTTPS test
 * receiver (test/helpers/api-builder-receiver.ts). Migration 10800 gives the three API Builder permissions to the System
 * Administrators (every company) and HR Administrators (their role's companies) roles. It proves:
 *  - the Settings › API Builder menu row and the pages follow the role: a group HR Administrator, a one-company HR
 *    Administrator and a System Administrator reach it, each in their own companies; a Manager and an Employee do not,
 *    and the page sends them home;
 *  - a one-company HR Administrator sets up, tests, asks for approval and runs only in its company; another
 *    administrator approves; nobody approves their own change, although every administrator holds Approve;
 *  - through the real Roles command a System Administrator gives View and Manage to a custom role, whose member opens
 *    API Builder but still cannot send a field they may not read; with 10660's grants (none) the same edit is refused at
 *    the grant ceiling, which is the fault this item fixes;
 *  - 10800's grant statement, run again: exactly the three rows per role that lacks them, one system event and a new
 *    revision per customer, nothing else changed, nothing for a retired role, and nothing at all when already held;
 *  - an individual deny, or clearing the permissions from HR Administrators in Roles, takes the menu and pages away.
 * The receiver's port is random, so the tests point the saved address at it with an owner update (production refuses
 * any port but 443 and 8443). All names are invented. */
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {ApiBuilderError} from '../core/api-builder/access';
import {createAction,readAction,type ActionInput} from '../core/api-builder/actions';
import {decideApproval,requestApproval} from '../core/api-builder/approval';
import {createConnection,listConnections,readConnection,type ConnectionInput} from '../core/api-builder/connections';
import {apiDeliveryRunJobHandler,readRun,runNow,sendTest,setApiDeliveryClientForTests} from '../core/api-builder/run';
import {apiBuilderPageContext} from '../core/api-builder/screens';
import {readShellNavigationAccess} from '../core/shell-navigation-access';
import {accessConfigurationStore} from '../core/access-configuration-store';
import {previewAccessConfiguration,saveAccessConfiguration} from '../core/access-configuration';
import type {AccessConfigurationCommand} from '../lib/access-configuration-command';
import {createEgressClient} from '../lib/outbound/egress';
import {publishWorkforceCapabilities} from '../deploy/access/publish-workforce-capabilities';
import {apiBuilderGate} from '../app/admin/settings/api-builder/gate';
import {adminCtx,closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {json,startTestReceiver,type TestReceiver} from './helpers/api-builder-receiver';

vi.mock('next/navigation',()=>({redirect:(url:string)=>{throw new Error(`NEXT_REDIRECT ${url}`);}}));

const THREE=['integration.api_approve','integration.api_manage','integration.api_view'];
const EVENT='access-configuration.api-builder-administrators-granted';
let b:Base,fixture:ScaleFixture,receiver:TestReceiver;
let sysAdmin:SessionContext,manager:SessionContext,employee:SessionContext,operator:SessionContext;

async function person(name:string,role:'super_admin'|'manager'|'employee'):Promise<SessionContext>{
 const [p]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:name,primaryEmail:`${randomUUID()}@fixture.test`}).returning({id:schema.person.id});
 await owner.db.insert(schema.employment).values({tenantId:b.tenantId,personId:p.id,companyId:b.companyId,employeeCode:`FX-${name.slice(-4)}`,hiredOn:'2020-01-01'});
 const [u]=await owner.db.insert(schema.appUser).values({tenantId:b.tenantId,workosUserId:`user_${randomUUID()}`,personId:p.id}).returning({id:schema.appUser.id});
 await owner.db.insert(schema.roleAssignment).values({tenantId:b.tenantId,appUserId:u.id,companyId:null,role});
 return {...await entitledCtx(b,[role]),userId:u.id,personId:p.id,roles:[role],grants:[{role,companyId:null}]};
}
async function code(work:Promise<unknown>){
 try{await work;}catch(error){
  if(error instanceof ApiBuilderError)return error.code;
  return `other:${error instanceof Error?error.message:String(error)}`;
 }
 return 'ok';
}
const menu=async(ctx:SessionContext)=>(await readShellNavigationAccess(ctx,false,false,false,false,true)).apiBuilderAvailable;
const companiesOf=async(ctx:SessionContext)=>(await apiBuilderPageContext(ctx)).companies.map(row=>row.id).sort();
/** The Roles and User Groups editor's own path: fresh state, preview, then save with the preview's fingerprint. */
const roles=()=>({...adminCtx(b),grants:[{role:'hr_admin' as const,companyId:null}]});
async function change(command:AccessConfigurationCommand){
 const ctx=roles(),current=await withTenant(ctx,tx=>accessConfigurationStore.loadCurrent(tx,ctx)),edit={expectedRevision:current.snapshot.revision,command};
 const preview=await previewAccessConfiguration(ctx,edit,accessConfigurationStore);
 return saveAccessConfiguration(ctx,{...edit,previewFingerprint:preview.fingerprint},accessConfigurationStore);
}
const connectionInput=(companyIds:string[]):ConnectionInput=>({name:`Fictional receiver ${randomUUID().slice(0,6)}`,companyIds,
 baseUrl:'https://receiver.test',receiverName:'Fictional Receiver Sdn Bhd',receiverCountry:'MY',purpose:'Fictional directory sync',
 signIn:{kind:'none'},secrets:{}});
const actionInput=(connectionId:string,companyIds:string[],over:Partial<ActionInput>={}):ActionInput=>({name:`Fictional action ${randomUUID().slice(0,6)}`,companyIds,connectionId,
 population:'current',fields:[{id:'profile.personal_details.employeecode',key:'employeeId'},{id:'profile.personal_details.fullname',key:'name'}],
 method:'POST',path:'/employees',headers:[],shape:'envelope',batchSize:50,...over});
async function pointAtReceiver(connectionId:string){
 await owner.db.execute(sql`update api_connection_version set base_url = ${'https://receiver.test:'+receiver.port} where connection_id = ${connectionId}::uuid`);
}
async function drain(ctx:SessionContext,runId:string){
 let run=await readRun(ctx,runId);
 for(let i=0;i<60&&(run.state==='queued'||run.state==='running');i++){
  await runBulkJobTick(owner.client,{handlers:[apiDeliveryRunJobHandler]});
  run=await readRun(ctx,runId);
 }
 return run;
}
/** Set up, Send test, ask, have `approver` approve, Run now: the whole journey of one administrator. */
async function journey(ctx:SessionContext,approver:SessionContext,companyIds:string[]){
 const connection=await createConnection(ctx,connectionInput(companyIds));
 await pointAtReceiver(connection.id);
 const {id}=await createAction(ctx,actionInput(connection.id,companyIds));
 expect(await sendTest(ctx,id,createEgressClient(receiver.policy()))).toMatchObject({kind:'test',state:'succeeded',records:3});
 const request=await requestApproval(ctx,id,(await readAction(ctx,id)).currentVersion.id,'Fictional request');
 expect(await code(decideApproval(ctx,request.id,'approved','Fictional self approval')),'holding Approve never approves one\'s own change').toBe('approval_self');
 await decideApproval(approver,request.id,'approved','Fictional approval');
 expect((await drain(ctx,(await runNow(ctx,id)).runId)).state).toBe('succeeded');
 return connection.id;
}
/** 10800's own grant statement (point 1), read from the migration and run as the owner. */
function grantStatement(){
 const text=readFileSync('db/migrations/10800_api_builder_administrator_access.sql','utf8');
 const statements=text.split('--> statement-breakpoint').filter(part=>part.includes('WITH granted AS'));
 expect(statements).toHaveLength(1);
 return statements[0];
}
const integrationRows=async()=>Array.from(await owner.db.execute<{legacy_key:string|null;capability_id:string;company_id:string|null}>(sql`select g.legacy_key,a.capability_id,a.company_id
 from access_group_grant a join access_group g on g.id=a.group_id and g.tenant_id=a.tenant_id
 where a.tenant_id=${b.tenantId}::uuid and a.capability_id like 'integration.%' and a.retired_at is null order by 1,2`));
const otherGrants=async()=>Array.from(await owner.db.execute(sql`select id,group_id,capability_id,company_id,retired_at from access_group_grant
 where tenant_id=${b.tenantId}::uuid and capability_id not like 'integration.%' order by id`));
const events=async()=>Array.from(await owner.db.execute<{payload:Record<string,unknown>;actor_type:string;actor_id:string|null;aggregate_type:string;aggregate_id:string}>(sql`select payload,actor_type,actor_id,aggregate_type,aggregate_id
 from domain_event where tenant_id=${b.tenantId}::uuid and event_type=${EVENT} order by sequence`));
const revision=async()=>(await owner.db.execute<{revision:string}>(sql`select revision::text from access_configuration where tenant_id=${b.tenantId}::uuid`))[0].revision;
const rows=(legacyKey:string)=>THREE.map(capability_id=>({legacy_key:legacyKey,capability_id,company_id:null}));

beforeAll(async()=>{
 vi.stubEnv('AI_CONFIG_SECRET','fictional-api-builder-admin-passphrase-0123456789');
 await migrateTestDb();await resetDb();b=await seedBase();
 await owner.db.execute(sql`update access_capability set supported=true,bindings='[{"owner":"assistant-workforce-profile-fixture","operation":"read-write"}]'::jsonb where id in ('workforce.view','workforce.maintain')`);
 // resetDb leaves the permission catalogue as an earlier test file in this database left it (assistant-workforce-profile-maintenance
 // binds two of these to a fixture, and a publication refuses that). Start from the migrated one, as workforce-capability-publication does.
 await owner.client`delete from app.access_capability_tenant_publication`;await owner.client`delete from app.access_capability_publication`;
 await owner.db.execute(sql`update access_capability set supported=false,bindings='[]'::jsonb where id in ('workforce.view','workforce.maintain','profile.review')`);
 fixture=await buildScaleFixture(b,{employments:60,events:0});
 receiver=await startTestReceiver();
 receiver.handle('/employees',(_req,res)=>json(res,202,{ok:true}));
 setApiDeliveryClientForTests(createEgressClient(receiver.policy()));
 sysAdmin=await person('Fictional System Administrator SYS1','super_admin');
 manager=await person('Fictional Line Manager MGR1','manager');
 employee=await person('Fictional Employee EMP1','employee');
 operator=await person('Fictional Integration Operator OPR1','employee');
},300_000);
afterAll(async()=>{setApiDeliveryClientForTests(null);await receiver?.close();vi.unstubAllEnvs();await closeAll();});

describe('55958aa0: who reaches API Builder',()=>{
 it('a new customer\'s System and HR Administrators roles hold all three, for every company; no other role holds any',async()=>{
  expect(await integrationRows()).toEqual([...rows('hr_admin'),...rows('system_administrator')]);
  // System Administrators still receive every permission of the catalogue (10660 had left these three out).
  const [all]=await owner.db.execute<{missing:number}>(sql`select count(*)::int as missing from access_capability c where not exists(select 1 from access_group_grant a
   join access_group g on g.id=a.group_id and g.tenant_id=a.tenant_id where a.tenant_id=${b.tenantId}::uuid and g.legacy_key='system_administrator' and a.capability_id=c.id and a.retired_at is null)`);
  expect(all.missing).toBe(0);
 });

 it('the menu row and the pages follow the role, each administrator in their own companies; Manager and Employee are sent home',async()=>{
  const every=[...fixture.companyIds].sort();
  for(const [label,ctx,companies] of [['group HR administrator',fixture.personas.group,every],['multi-company HR administrator',fixture.personas.multi,every],
   ['one-company HR administrator',fixture.personas.single,[fixture.singleCompanyId]],['System administrator',sysAdmin,every]] as [string,SessionContext,string[]][]){
   expect(await menu(ctx),label).toBe(true);
   expect(await companiesOf(ctx),label).toEqual(companies);
   expect((await apiBuilderGate(ctx)).abilities,label).toMatchObject({view:true,manage:true,approve:true});
  }
  for(const [label,ctx] of [['manager',manager],['employee',employee]] as [string,SessionContext][]){
   expect(await menu(ctx),label).toBe(false);
   await expect(apiBuilderGate(ctx),label).rejects.toThrow('NEXT_REDIRECT /');
   expect(await code(createConnection(ctx,connectionInput([fixture.singleCompanyId]))),label).toBe('forbidden');
  }
 });
});

describe('55958aa0: administrator journeys',()=>{
 it('a one-company HR administrator works only in its company; another administrator approves; nobody approves their own',async()=>{
  const single=fixture.personas.single,other=fixture.companyIds.find(id=>id!==fixture.singleCompanyId)!;
  const own=await journey(single,fixture.personas.group,[fixture.singleCompanyId]);
  const elsewhere=await createConnection(fixture.personas.group,connectionInput([other]));
  const seen=(await listConnections(single)).map(row=>row.id);
  expect(seen).toContain(own);
  expect(seen,'another company\'s connection stays out of sight').not.toContain(elsewhere.id);
  expect(await code(readConnection(single,elsewhere.id))).toBe('not_found');
  expect(await code(createConnection(single,connectionInput([other])))).toBe('forbidden');
 },300_000);

 it('a System administrator works across the group, and a multi-company HR administrator approves',async()=>{
  await journey(sysAdmin,fixture.personas.multi,[...fixture.companyIds]);
 },300_000);
});

describe('55958aa0: Roles and the upgrade',()=>{
 it('a custom role receives View and Manage through the real Roles command; with 10660\'s grants that edit was refused at the ceiling',async()=>{
  const groupId=randomUUID();
  await change({kind:'createGroup',groupId,name:'Fictional integration operators'});
  const give:AccessConfigurationCommand={kind:'replaceGroupGrants',groupId,grants:[{capabilityId:'integration.api_view',companyId:null},{capabilityId:'integration.api_manage',companyId:null}]};
  // 10660's state for this customer: nobody holds the three. Roles gives only what the editor holds: refused.
  const others=await otherGrants();
  await owner.db.execute(sql`update access_group_grant set retired_at=now() where tenant_id=${b.tenantId}::uuid and capability_id like 'integration.%' and retired_at is null`);
  await expect(change(give)).rejects.toMatchObject({code:'ceiling'});
  // 10800's statement restores exactly the three rows per role, one event and a new revision; nothing else moves.
  const before=await revision();
  await owner.client.unsafe(grantStatement());
  expect(await integrationRows()).toEqual([...rows('hr_admin'),...rows('system_administrator')]);
  expect(await otherGrants()).toEqual(others);
  expect(await revision()).not.toBe(before);
  const recorded=await events();
  expect(recorded).toHaveLength(1);
  expect(recorded[0]).toEqual({aggregate_type:'access-configuration',aggregate_id:b.tenantId,actor_type:'system',actor_id:null,
   payload:{capabilityIds:['integration.api_view','integration.api_manage','integration.api_approve'],roles:['hr_admin','system_administrator'],
    scope:'all-companies',board:'55958aa0',migration:'10800_api_builder_administrator_access'}});
  // Now the same edit saves, and the role's member reaches API Builder: View and Manage, not Approve.
  await change(give);
  await change({kind:'setMembership',groupId,userId:operator.userId!,companyId:null,enabled:true});
  expect(await menu(operator)).toBe(true);
  expect((await apiBuilderPageContext(operator)).abilities).toMatchObject({view:true,manage:true,approve:false});
  // The fields still follow what the person may read: an employee reads no other employee's name.
  const connection=await createConnection(operator,connectionInput([fixture.singleCompanyId]));
  expect(await code(createAction(operator,actionInput(connection.id,[fixture.singleCompanyId])))).toBe('field_access');
 },300_000);

 it('an individual deny, or clearing the HR Administrators role in Roles, takes API Builder away',async()=>{
  const {single,multi,group}=fixture.personas;
  await change({kind:'setOverride',userId:single.userId!,capabilityId:'integration.api_view',companyId:null,effect:'deny'});
  expect(await menu(single)).toBe(false);
  await expect(apiBuilderGate(single)).rejects.toThrow('NEXT_REDIRECT /');
  expect(await menu(multi)).toBe(true);
  const [{id:hrGroup}]=await owner.db.execute<{id:string}>(sql`select id from access_group where tenant_id=${b.tenantId}::uuid and legacy_key='hr_admin'`);
  // HR Administrators' default grants include the Workforce permissions, which Roles edits only once an installation
  // has published them (deploy/access/publish-workforce-capabilities.ts); unpublished, every edit of this role is
  // refused as unsupported. Publish as an installation does, edit, then restore the migrated catalogue for later tests.
  await publishWorkforceCapabilities(owner.client);
  try{
   const current=await withTenant(roles(),tx=>accessConfigurationStore.loadCurrent(tx,roles()));
   const hr=current.snapshot.groups.find(row=>row.id===hrGroup)!;
   expect(hr.grants.filter(row=>THREE.includes(row.capabilityId))).toHaveLength(3);
   await change({kind:'replaceGroupGrants',groupId:hrGroup,grants:hr.grants.filter(row=>!THREE.includes(row.capabilityId)).map(row=>({capabilityId:row.capabilityId,companyId:row.companyId}))});
  }finally{
   await owner.db.execute(sql`update access_capability set supported=false,bindings='[]'::jsonb where id in ('workforce.view','workforce.maintain','profile.review')`);
  }
  expect(await menu(multi),'a company-by-company HR administrator holds it only through HR Administrators').toBe(false);
  expect(await code(apiBuilderPageContext(multi))).toBe('forbidden');
  // A group-wide HR administrator is also a System Administrator (0579), which stays protected.
  expect(await menu(group)).toBe(true);
 },300_000);

 it('10800\'s statement adds nothing when the rows are held, and nothing for a retired role',async()=>{
  // The previous test cleared HR Administrators; retire that role, then run the statement twice.
  await owner.db.execute(sql`update access_group set retired_at=now() where tenant_id=${b.tenantId}::uuid and legacy_key='hr_admin'`);
  const held=await integrationRows(),others=await otherGrants(),before=await revision(),recorded=(await events()).length;
  for(let i=0;i<2;i++)await owner.client.unsafe(grantStatement());
  expect(held.filter(row=>row.legacy_key==='hr_admin')).toEqual([]);
  expect(await integrationRows()).toEqual(held);
  expect(await otherGrants()).toEqual(others);
  expect(await revision()).toBe(before);
  expect(await events()).toHaveLength(recorded);
 },300_000);
});
