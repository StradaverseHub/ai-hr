/** Board 4972accf (API Builder, stage 1) — the services over a real database and the real bulk-job kernel, sending to
 * the local HTTPS test receiver (test/helpers/api-builder-receiver.ts). It proves:
 *  - System and HR Administrators hold the three permissions from installation (board 55958aa0), each in their own
 *    companies; cleared from the role, and without View, nothing is listed or reachable;
 *  - a person reaches a connection or an action only with the permission in EVERY company it lists;
 *  - secrets: never returned to a page or written to an event, no application read of the table, and a sealed value
 *    moved to another connection does not open;
 *  - a saved secret never follows a changed address, a replaced one waits for approval, and unused values are wiped;
 *  - approval by a second person (never an author of either version), refused in the service AND by the database's own CHECK; a change after approval
 *    keeps the approved version; a connection change after the request voids it;
 *  - Run now sends the approved version through the worker, one numbered batch per unit with its delivery id, records
 *    equal to an independent count, the sealed body cleared once accepted; a refusal stops the run at the data step and
 *    a failed sign-in stops it at the token step with no employee data sent; Send test sends three made-up employees.
 * The receiver's port is random, so the tests point the saved address at it with an owner update (production refuses
 * any port but 443 and 8443). All names are invented. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {ApiBuilderError} from '../core/api-builder/access';
import {createAction,listActions,readAction,setActionPaused,updateAction,type ActionInput} from '../core/api-builder/actions';
import {decideApproval,listPendingApprovals,requestApproval} from '../core/api-builder/approval';
import {createConnection,listConnections,readConnection,updateConnection,type ConnectionInput} from '../core/api-builder/connections';
import {apiDeliveryRunJobHandler,readRun,runNow,sendTest,setApiDeliveryClientForTests,testConnectionToken} from '../core/api-builder/run';
import {openBatchBody,readConnectionSecretsTx} from '../core/api-builder/secrets';
import {apiBuilderPageContext} from '../core/api-builder/screens';
import {createEgressClient} from '../lib/outbound/egress';
import {todayInKualaLumpur} from '../lib/hr-date';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {json,startTestReceiver,type TestReceiver} from './helpers/api-builder-receiver';

const SECRET='fictional-receiver-key-0123456789';
let b:Base,fixture:ScaleFixture,receiver:TestReceiver;
let manager:SessionContext,approver:SessionContext,singleViewer:SessionContext,outsider:SessionContext;

async function grant(ctx:SessionContext,capabilities:string[],companyId:string|null){
 const group=randomUUID();
 await owner.db.execute(sql`insert into access_group(id,tenant_id,name) values(${group}::uuid,${b.tenantId}::uuid,${'Fictional API group '+group.slice(0,8)})`);
 for(const capability of capabilities)
  await owner.db.execute(sql`insert into access_group_grant(tenant_id,group_id,capability_id) values(${b.tenantId}::uuid,${group}::uuid,${capability})`);
 await owner.db.execute(sql`insert into access_membership(tenant_id,group_id,user_id,company_id) values(${b.tenantId}::uuid,${group}::uuid,${ctx.userId}::uuid,${companyId}::uuid)`);
}
async function code(work:Promise<unknown>){
 try{await work;}catch(error){
  if(error instanceof ApiBuilderError)return error.code;
  // Drizzle wraps a database error; the server's message (a refused permission, a CHECK) is on its cause.
  const cause=(error as {cause?:unknown})?.cause;
  return `other:${error instanceof Error?error.message:String(error)} ${cause instanceof Error?cause.message:''}`;
 }
 return 'ok';
}
const connectionInput=(over:Partial<ConnectionInput>={}):ConnectionInput=>({name:`Fictional receiver ${randomUUID().slice(0,6)}`,companyIds:[fixture.singleCompanyId],
 baseUrl:'https://receiver.test',receiverName:'Fictional Receiver Sdn Bhd',receiverCountry:'MY',purpose:'Fictional directory sync',
 signIn:{kind:'fixed',headerName:'X-Api-Key',prefix:null},secrets:{value:SECRET},...over});
const actionInput=(connectionId:string,over:Partial<ActionInput>={}):ActionInput=>({name:`Fictional action ${randomUUID().slice(0,6)}`,companyIds:[fixture.singleCompanyId],connectionId,
 population:'current',fields:[{id:'profile.personal_details.employeecode',key:'employeeId'},{id:'profile.personal_details.fullname',key:'name'}],
 method:'POST',path:'/employees',headers:[{name:'X-Tenant-Ref',value:'fictional'}],shape:'envelope',batchSize:7,...over});
/** Point every version of a connection at the receiver's random port (owner only; see the header). */
async function pointAtReceiver(connectionId:string){
 await owner.db.execute(sql`update api_connection_version set base_url = ${'https://receiver.test:'+receiver.port} where connection_id = ${connectionId}::uuid`);
 await owner.db.execute(sql`update api_connection_version set sign_in_settings = jsonb_set(sign_in_settings, '{tokenUrl}', to_jsonb(${'https://receiver.test:'+receiver.port+'/token'}::text))
  where connection_id = ${connectionId}::uuid and sign_in_settings ? 'tokenUrl'`);
}
async function approved(connectionId:string,over:Partial<ActionInput>={}){
 const {id}=await createAction(manager,actionInput(connectionId,over));
 const detail=await readAction(manager,id);
 const request=await requestApproval(manager,id,detail.currentVersion.id,'Fictional request');
 await decideApproval(approver,request.id,'approved','Fictional approval');
 return id;
}
async function drain(runId:string){
 let run=await readRun(manager,runId);
 for(let i=0;i<60&&(run.state==='queued'||run.state==='running');i++){
  await runBulkJobTick(owner.client,{handlers:[apiDeliveryRunJobHandler]});
  run=await readRun(manager,runId);
 }
 return run;
}
async function currentEmployments(companyId:string){
 const [row]=await owner.db.execute<{n:number}>(sql`select count(*)::int as n from employment where tenant_id=${b.tenantId}::uuid and company_id=${companyId}::uuid
  and hired_on <= ${todayInKualaLumpur()}::date and (terminated_on is null or terminated_on > ${todayInKualaLumpur()}::date)`);
 return row.n;
}

beforeAll(async()=>{
 vi.stubEnv('AI_CONFIG_SECRET','fictional-api-builder-db-passphrase-0123456789');
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:160,events:0});
 receiver=await startTestReceiver();
 setApiDeliveryClientForTests(createEgressClient(receiver.policy()));
 manager=fixture.personas.group;approver=fixture.personas.multi;singleViewer=fixture.personas.single;
 const [p]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:'Fictional Outsider OUT1',primaryEmail:`${randomUUID()}@fixture.test`}).returning({id:schema.person.id});
 const [u]=await owner.db.insert(schema.appUser).values({tenantId:b.tenantId,workosUserId:`user_${randomUUID()}`,personId:p.id}).returning({id:schema.appUser.id});
 await owner.db.insert(schema.roleAssignment).values({tenantId:b.tenantId,appUserId:u.id,companyId:null,role:'employee'});
 outsider={...await entitledCtx(b,['employee']),userId:u.id,personId:p.id,roles:['employee'],grants:[{role:'employee',companyId:null}]};
},300_000);
afterAll(async()=>{setApiDeliveryClientForTests(null);await receiver?.close();vi.unstubAllEnvs();await closeAll();});

describe('4972accf + 55958aa0: API Builder permissions',()=>{
 it('System and HR Administrators hold them from installation, each in their own companies; cleared from the role, they are gone',async()=>{
  const held=await owner.db.execute<{legacy_key:string;capability_id:string;company_id:string|null}>(sql`select g.legacy_key,a.capability_id,a.company_id from access_group_grant a
   join access_group g on g.id=a.group_id and g.tenant_id=a.tenant_id where a.tenant_id=${b.tenantId}::uuid and a.capability_id like 'integration.%' and a.retired_at is null order by 1,2`);
  const three=['integration.api_approve','integration.api_manage','integration.api_view'];
  expect(Array.from(held)).toEqual([...three.map(capability_id=>({legacy_key:'hr_admin',capability_id,company_id:null})),...three.map(capability_id=>({legacy_key:'system_administrator',capability_id,company_id:null}))]);
  const group=await apiBuilderPageContext(fixture.personas.group);
  expect(group.abilities).toMatchObject({view:true,manage:true,approve:true});
  expect(group.companies.map(row=>row.id).sort()).toEqual([...fixture.companyIds].sort());
  // A one-company HR Administrator holds them for that company only: their role's own scope narrows the grant.
  const single=await apiBuilderPageContext(fixture.personas.single);
  expect(single.abilities).toMatchObject({view:true,manage:true,approve:true});
  expect(single.companies.map(row=>row.id)).toEqual([fixture.singleCompanyId]);
  expect(await code(apiBuilderPageContext(outsider))).toBe('forbidden');
  // A customer clears them from HR Administrators in Roles (decision D3): a company-by-company HR administrator, who
  // holds them only through that role, no longer reaches API Builder.
  const retire=(legacyKey:string)=>owner.db.execute(sql`update access_group_grant a set retired_at=now() from access_group g
   where g.id=a.group_id and g.tenant_id=a.tenant_id and g.legacy_key=${legacyKey} and a.tenant_id=${b.tenantId}::uuid and a.capability_id like 'integration.%' and a.retired_at is null`);
  await retire('hr_admin');
  expect(await code(apiBuilderPageContext(approver))).toBe('forbidden');
  // A group-wide HR administrator is also a System Administrator (0579), so still holds them through that role.
  expect((await apiBuilderPageContext(manager)).abilities).toMatchObject({view:true,manage:true,approve:true});
  // The rest of this file works on explicit grants only: the System Administrators' rows are retired too (owner only;
  // that role is protected in Roles), after which nobody of the fixture reaches API Builder.
  await retire('system_administrator');
  expect(await code(apiBuilderPageContext(manager))).toBe('forbidden');
  expect(await code(createConnection(manager,connectionInput()))).toBe('forbidden');
  // Granted from here on: the manager everywhere, the approver everywhere, a viewer in one company only.
  await grant(manager,['integration.api_view','integration.api_manage','integration.api_approve'],null);
  await grant(approver,['integration.api_view','integration.api_approve'],null);
  await grant(singleViewer,['integration.api_view'],fixture.singleCompanyId);
  const page=await apiBuilderPageContext(manager);
  expect(page.abilities).toMatchObject({view:true,manage:true,approve:true});
  expect(page.companies.length).toBe(fixture.companyIds.length);
  expect(await code(apiBuilderPageContext(outsider))).toBe('forbidden');
 });

 it('reaches a connection only with the permission in every company it lists',async()=>{
  const one=await createConnection(manager,connectionInput());
  const all=await createConnection(manager,connectionInput({companyIds:[...fixture.companyIds]}));
  const seen=(await listConnections(singleViewer)).map(row=>row.id);
  expect(seen).toContain(one.id);
  expect(seen,'a one-company viewer never sees a group-wide connection').not.toContain(all.id);
  expect(await code(readConnection(singleViewer,all.id))).toBe('not_found');
  expect((await listConnections(outsider)).length).toBe(0);
  // Seen but not changeable: a plain refusal. Not seen at all: still "not found", so nothing about the row is revealed.
  expect(await code(updateConnection(approver,one.id,(await readConnection(manager,one.id)).currentVersion.id,connectionInput()))).toBe('forbidden');
  expect(await code(updateConnection(singleViewer,all.id,(await readConnection(manager,all.id)).currentVersion.id,connectionInput()))).toBe('not_found');
 });
});

describe('4972accf: a company in use',()=>{
 it('answers only an administrator of the company or of one above it',async()=>{
  const [child,sibling]=(await owner.db.execute<{id:string}>(sql`insert into company(tenant_id,legal_name,parent_company_id) values
   (${b.tenantId}::uuid,'Fictional Child Co',${fixture.singleCompanyId}::uuid),(${b.tenantId}::uuid,'Fictional Unused Co',${fixture.singleCompanyId}::uuid) returning id`)).map(row=>row.id);
  await createConnection(manager,connectionInput({companyIds:[child]}));
  const inUse=async(grants:SessionContext['grants'],company=child)=>(await withTenant({...manager,grants},tx=>tx.execute<{used:boolean}>(sql`select app.api_builder_company_in_use(${company}::uuid) as used`)))[0].used;
  const hr=(companyId:string|null)=>[{role:'hr_admin' as const,companyId}];
  expect(await inUse(hr(null))).toBe(true);
  expect(await inUse(hr(child))).toBe(true);
  expect(await inUse(hr(fixture.singleCompanyId)),'an administrator of the parent').toBe(true);
  expect(await inUse(hr(sibling)),'an administrator of a sister company').toBe(false);
  expect(await inUse([{role:'employee',companyId:null}])).toBe(false);
  expect(await inUse(hr(null),sibling),'a company no connection names').toBe(false);
  await owner.db.execute(sql`update api_connection set archived_at=now() where ${child}::uuid=any(company_ids)`);
  await owner.db.execute(sql`delete from company where id in (${child}::uuid,${sibling}::uuid)`);
 });
});

describe('4972accf: secrets',()=>{
 it('are never returned or recorded, the application cannot read the table, and a moved value does not open',async()=>{
  const first=await createConnection(manager,connectionInput()),second=await createConnection(manager,connectionInput({secrets:{value:'fictional-other-key-9876543210'}}));
  const detail=await readConnection(manager,first.id);
  expect(detail.secretSlots.map(slot=>slot.slot)).toEqual(['value']);
  expect(JSON.stringify(detail)).not.toContain(SECRET);
  const [stored]=await owner.db.execute<{sealed:string}>(sql`select sealed from api_connection_secret where connection_id=${first.id}::uuid`);
  expect(stored.sealed).not.toContain(SECRET);
  const events=await owner.db.execute<{payload:unknown}>(sql`select payload from domain_event where tenant_id=${b.tenantId}::uuid and aggregate_id=${first.id}::uuid`);
  expect(events.length).toBeGreaterThan(0);
  expect(JSON.stringify(Array.from(events))).not.toContain(SECRET);
  expect(await code(withTenant(manager,tx=>tx.execute(sql`select sealed from api_connection_secret`)))).toMatch(/^other:[^]*permission denied/);
  expect(await withTenant(manager,async tx=>readConnectionSecretsTx(tx,b.tenantId,{id:detail.currentVersion.id,connectionId:first.id}))).toEqual({value:SECRET});
  const other=await readConnection(manager,second.id);
  // The first connection's sealed value copied onto the second's row: bound to its own connection, it does not open.
  await owner.db.execute(sql`update api_connection_secret set sealed=${stored.sealed} where connection_id=${second.id}::uuid`);
  expect(await code(withTenant(manager,tx=>readConnectionSecretsTx(tx,b.tenantId,{id:other.currentVersion.id,connectionId:second.id})))).toMatch(/^other:/);
 });
});

const housekeeping=async()=>(await owner.db.execute<{r:{bodies:number;runs:number;secrets:number}}>(sql`select app.api_builder_housekeeping() as r`))[0].r;
const keyOf=(request:{headers:Record<string,unknown>})=>request.headers['x-api-key'];

describe('4972accf: a secret belongs to the version it was approved with',()=>{
 it('a saved secret never follows a changed address, and the database refuses another connection\'s secret',async()=>{
  const connection=await createConnection(manager,connectionInput());
  const before=(await readConnection(manager,connection.id));
  const moved=(secrets:Record<string,string>)=>updateConnection(manager,connection.id,before.currentVersion.id,connectionInput({name:before.name,baseUrl:'https://elsewhere.test',secrets}));
  await expect(moved({})).rejects.toMatchObject({code:'invalid',detail:'secretReenter'});
  expect((await readConnection(manager,connection.id)).currentVersion.id,'nothing was saved').toBe(before.currentVersion.id);
  await moved({value:'fictional-second-key-1111'});
  const after=await readConnection(manager,connection.id);
  const secretsOf=(id:string)=>withTenant(manager,tx=>readConnectionSecretsTx(tx,b.tenantId,{id,connectionId:connection.id}));
  expect(await secretsOf(before.currentVersion.id),'the old address keeps the old key').toEqual({value:SECRET});
  expect(await secretsOf(after.currentVersion.id)).toEqual({value:'fictional-second-key-1111'});
  const other=await createConnection(manager,connectionInput());
  expect(await code(owner.db.execute(sql`insert into api_connection_version(tenant_id,connection_id,version_no,base_url,receiver_name,receiver_country,purpose,sign_in_kind,sign_in_settings,secret_ids,digest,created_by)
   select tenant_id,${other.id}::uuid,99,base_url,receiver_name,receiver_country,purpose,sign_in_kind,sign_in_settings,secret_ids,digest,created_by from api_connection_version where id=${after.currentVersion.id}::uuid`)))
   .toMatch(/not its own/);
 });

 it('a replaced secret waits for a new approval, the approved run keeps the approved one, and an unused value is wiped',async()=>{
  receiver.reset();receiver.handle('/employees',(_req,res)=>json(res,202,{ok:true}));
  const connection=await createConnection(manager,connectionInput());
  await pointAtReceiver(connection.id);
  const id=await approved(connection.id);
  const saved=await readConnection(manager,connection.id);
  expect(await updateConnection(manager,connection.id,saved.currentVersion.id,connectionInput({name:saved.name,secrets:{value:'fictional-replaced-key-2222'}}))).toEqual({newVersion:true});
  await pointAtReceiver(connection.id);
  const waiting=await readAction(manager,id);
  expect(waiting.approvedConnectionVersionId).toBe(saved.currentVersion.id);
  expect(waiting.connectionVersionId).not.toBe(saved.currentVersion.id);
  expect((await drain((await runNow(manager,id)).runId)).state).toBe('succeeded');
  expect(new Set(receiver.received.map(keyOf))).toEqual(new Set([SECRET]));
  await housekeeping();
  const live=async()=>(await owner.db.execute<{n:number}>(sql`select count(*)::int as n from api_connection_secret where connection_id=${connection.id}::uuid and sealed is not null`))[0].n;
  expect(await live(),'the approved and the new value are both still in use').toBe(2);
  // The same action version may be approved again, because its connection changed.
  const request=await requestApproval(manager,id,waiting.currentVersion.id,null);
  await decideApproval(approver,request.id,'approved');
  receiver.received.length=0;
  expect((await drain((await runNow(manager,id)).runId)).state).toBe('succeeded');
  expect(new Set(receiver.received.map(keyOf))).toEqual(new Set(['fictional-replaced-key-2222']));
  await housekeeping();
  expect(await live(),'the replaced value is gone').toBe(1);
 });
});

describe('4972accf: approval by a second person',()=>{
 it('refuses the author of the connection, and the database accepts only what was approved last',async()=>{
  // The approver writes the connection; the manager writes the action and asks.
  await grant(approver,['integration.api_manage'],null);
  const connection=await createConnection(approver,connectionInput());
  const {id}=await createAction(manager,actionInput(connection.id));
  const current=(await readAction(manager,id)).currentVersion.id;
  const request=await requestApproval(manager,id,current,null);
  expect((await listPendingApprovals(approver)).map(row=>row.id)).not.toContain(request.id);
  expect(await code(decideApproval(approver,request.id,'approved'))).toBe('approval_self');
  expect(await code(withTenant(approver,tx=>tx.execute(sql`update api_approval set outcome='approved',decided_by=${approver.userId}::uuid,decided_at=now() where id=${request.id}::uuid`)))).toMatch(/^other:/);
  // Not approved: neither the application nor the owner can make it the pair Run now sends with.
  const force=sql`update api_action set approved_version_id=${current}::uuid,approved_connection_version_id=(select current_version_id from api_connection where id=${connection.id}::uuid) where id=${id}::uuid`;
  expect(await code(withTenant(manager,tx=>tx.execute(force)))).toMatch(/second person approved/);
  expect(await code(owner.db.execute(force))).toMatch(/second person approved/);
  // Columns the services never change are closed to the application.
  for(const statement of [sql`update api_approval set digest=digest`,sql`update api_action set record_salt=record_salt`,sql`update api_connection set created_by=created_by`,
   sql`update api_run set company_ids=company_ids`,sql`update api_run set finished_at=now()`,sql`update api_run_batch set state=state`])
   expect(await code(withTenant(manager,tx=>tx.execute(statement)))).toMatch(/permission denied/);
 });

 it('refuses the requester and the author in the service and in the database, and approves for another person',async()=>{
  const connection=await createConnection(manager,connectionInput());
  const {id}=await createAction(manager,actionInput(connection.id));
  expect(await code(runNow(manager,id))).toBe('no_approved_version');
  const detail=await readAction(manager,id);
  const request=await requestApproval(manager,id,detail.currentVersion.id,null);
  expect(await code(decideApproval(manager,request.id,'approved'))).toBe('approval_self');
  expect(await code(owner.db.execute(sql`update api_approval set outcome='approved',decided_by=requested_by,decided_at=now() where id=${request.id}::uuid`))).toMatch(/^other:[^]*api_approval_second_person/);
  expect(await code(decideApproval(singleViewer,request.id,'approved'))).toBe('forbidden');
  expect(await code(decideApproval(approver,request.id,'rejected'))).toBe('invalid');
  await decideApproval(approver,request.id,'approved','Fictional approval');
  const after=await readAction(manager,id);
  expect(after.approvedVersionId).toBe(after.currentVersion.id);
  // A change after approval: a new version, while the approved one stays the one that runs.
  await updateAction(manager,id,after.currentVersion.id,{...actionInput(connection.id),name:after.name,fields:[{id:'profile.personal_details.employeecode',key:'staffNo'}]});
  const changed=await readAction(manager,id);
  expect(changed.currentVersion.id).not.toBe(after.currentVersion.id);
  expect(changed.approvedVersionId).toBe(after.currentVersion.id);
  // A connection change after the request voids it.
  const second=await requestApproval(manager,id,changed.currentVersion.id,null);
  const conn=await readConnection(manager,connection.id);
  await updateConnection(manager,connection.id,conn.currentVersion.id,connectionInput({name:conn.name,purpose:'Fictional changed purpose',secrets:{}}));
  expect(await code(decideApproval(approver,second.id,'approved'))).toBe('approval_changed');
  expect((await listActions(singleViewer)).map(row=>row.id)).toContain(id);
 });
});

describe('4972accf: sending',()=>{
 it('Run now sends the approved version in numbered batches with delivery ids, records equal to an independent count',async()=>{
  receiver.reset();
  receiver.handle('/employees',(_req,res)=>json(res,202,{ok:true}));
  const connection=await createConnection(manager,connectionInput());
  await pointAtReceiver(connection.id);
  const id=await approved(connection.id);
  await setActionPaused(manager,id,true);
  expect(await code(runNow(manager,id))).toBe('paused');
  await setActionPaused(manager,id,false);
  const {runId}=await runNow(manager,id);
  expect(await code(runNow(manager,id))).toBe('run_active');
  const run=await drain(runId);
  const expected=await currentEmployments(fixture.singleCompanyId);
  expect(expected).toBeGreaterThan(0);
  expect(run).toMatchObject({state:'succeeded',records:expected,batches:Math.ceil(expected/7),acceptedBatches:Math.ceil(expected/7),failedStep:null});
  const sent=receiver.received.filter(request=>request.path==='/employees');
  expect(sent.length).toBe(run.batches);
  const bodies=sent.map(request=>JSON.parse(request.body) as {deliveryId:string;runId:string;test:boolean;batch:number;batches:number;records:Record<string,unknown>[]});
  expect(bodies.reduce((sum,body)=>sum+body.records.length,0)).toBe(expected);
  expect(bodies.map(body=>body.batch)).toEqual(Array.from({length:run.batches},(_,i)=>i+1));
  for(const [i,body] of bodies.entries()){
   expect(body).toMatchObject({runId,test:false,batches:run.batches});
   expect(sent[i].headers['x-delivery-id']).toBe(body.deliveryId);
   expect(sent[i].headers['x-api-key']).toBe(SECRET);
   expect(sent[i].headers['x-tenant-ref']).toBe('fictional');
   for(const record of body.records)expect(Object.keys(record).sort()).toEqual(['employeeId','name','recordId']);
  }
  const detail=await readRun(manager,runId);
  expect(detail.batchList.map(batch=>batch.deliveryId)).toEqual(bodies.map(body=>body.deliveryId));
  const [sealed]=await owner.db.execute<{n:number}>(sql`select count(*)::int as n from api_run_batch where run_id=${runId}::uuid and sealed_body is not null`);
  expect(sealed.n,'accepted bodies are not kept').toBe(0);
  const names=bodies.flatMap(body=>body.records.map(record=>String(record.name)));
  const events=await owner.db.execute<{payload:unknown}>(sql`select payload from domain_event where tenant_id=${b.tenantId}::uuid and aggregate_id=${id}::uuid`);
  for(const name of names.slice(0,5))expect(JSON.stringify(Array.from(events))).not.toContain(name);
 });

 it('stops at the data step on a refusal, and at the token step with no employee data sent when sign-in fails',async()=>{
  receiver.reset();
  receiver.handle('/employees',(_req,res)=>json(res,500,{error:'fictional outage'}));
  const connection=await createConnection(manager,connectionInput());
  await pointAtReceiver(connection.id);
  const refused=await drain((await runNow(manager,await approved(connection.id))).runId);
  expect(refused).toMatchObject({state:'failed',failedStep:'data',reason:'http_500',statusCode:500,acceptedBatches:0});

  receiver.reset();
  receiver.handle('/token',(_req,res)=>json(res,401,{error:'invalid_client'}));
  receiver.handle('/employees',(_req,res)=>json(res,202,{ok:true}));
  const oauth=await createConnection(manager,connectionInput({signIn:{kind:'oauth2',tokenUrl:'https://receiver.test/token',clientId:'fictional-client',scope:null,clientAuth:'basic'},secrets:{clientSecret:SECRET}}));
  await pointAtReceiver(oauth.id);
  expect(await testConnectionToken(manager,oauth.id,createEgressClient(receiver.policy()))).toEqual({ok:false,reason:'token_status',status:401});
  const tokenFailed=await drain((await runNow(manager,await approved(oauth.id))).runId);
  expect(tokenFailed).toMatchObject({state:'failed',failedStep:'token',reason:'token_status'});
  expect(receiver.received.filter(request=>request.path==='/employees'),'no employee data leaves without a token').toEqual([]);
 });

 it('Send test sends three made-up employees, marked as a test, through the real sign-in and address',async()=>{
  receiver.reset();
  receiver.handle('/employees',(_req,res)=>json(res,200,{ok:true}));
  const connection=await createConnection(manager,connectionInput());
  await pointAtReceiver(connection.id);
  const {id}=await createAction(manager,actionInput(connection.id));
  const run=await sendTest(manager,id,createEgressClient(receiver.policy()));
  expect(run).toMatchObject({kind:'test',state:'succeeded',records:3});
  const [request]=receiver.received;
  const body=JSON.parse(request.body) as {test:boolean;records:{employeeId:string}[]};
  expect(body.test).toBe(true);
  expect(body.records.map(record=>record.employeeId)).toEqual(['Sample employeeId 1','Sample employeeId 2','Sample employeeId 3']);
  expect(request.headers['x-api-key']).toBe(SECRET);
 });

 it('a company taken off the connection after the approval is no longer sent',async()=>{
  receiver.reset();receiver.handle('/employees',(_req,res)=>json(res,202,{ok:true}));
  const other=fixture.companyIds.find(company=>company!==fixture.singleCompanyId)!;
  const connection=await createConnection(manager,connectionInput({companyIds:[fixture.singleCompanyId,other]}));
  const id=await approved(connection.id,{companyIds:[fixture.singleCompanyId,other]});
  const {runId}=await runNow(manager,id);
  const saved=await readConnection(manager,connection.id);
  await updateConnection(manager,connection.id,saved.currentVersion.id,connectionInput({name:saved.name,companyIds:[fixture.singleCompanyId],secrets:{}}));
  expect(await drain(runId)).toMatchObject({state:'failed',failedStep:'access',reason:'connection_companies'});
  await expect(runNow(manager,id)).rejects.toMatchObject({code:'invalid',detail:'connectionCompanies'});
  expect(receiver.received).toEqual([]);
 });

 it('a starter who loses the permission mid-run: the run ends, its bodies go, and Activity says so',async()=>{
  receiver.reset();receiver.handle('/employees',(_req,res)=>json(res,202,{ok:true}));
  const starter=fixture.personas.single;
  await grant(starter,['integration.api_manage'],null);await grant(starter,['integration.api_view'],null);
  const connection=await createConnection(manager,connectionInput());
  await pointAtReceiver(connection.id);
  const id=await approved(connection.id,{batchSize:1});
  const {runId}=await runNow(starter,id);
  const row=async()=>(await owner.db.execute<{state:string;accepted_batches:number;failed_step:string|null;reason_code:string|null;held:number}>(sql`select r.state,r.accepted_batches,r.failed_step,r.reason_code,
   (select count(*)::int from api_run_batch x where x.run_id=r.id and x.sealed_body is not null) as held from api_run r where r.id=${runId}::uuid`))[0];
  for(let i=0;i<20&&(await row()).accepted_batches<1;i++)await runBulkJobTick(owner.client,{handlers:[apiDeliveryRunJobHandler]});
  expect((await row()).held).toBeGreaterThan(0);
  // A held body opens only as the batch it was sealed for.
  const [held]=await owner.db.execute<{batch_no:number;sealed_body:string}>(sql`select batch_no,sealed_body from api_run_batch where run_id=${runId}::uuid and sealed_body is not null order by batch_no limit 1`);
  expect(JSON.parse(openBatchBody(b.tenantId,runId,held.batch_no,held.sealed_body)).batch).toBe(held.batch_no);
  expect(()=>openBatchBody(b.tenantId,runId,held.batch_no+1,held.sealed_body)).toThrow();
  await owner.db.execute(sql`update access_membership set retired_at=now() where user_id=${starter.userId}::uuid and retired_at is null and group_id in (select group_id from access_group_grant where capability_id like 'integration.%')`);
  for(let i=0;i<20&&['queued','running'].includes((await row()).state);i++)await runBulkJobTick(owner.client,{handlers:[apiDeliveryRunJobHandler]});
  expect(await row()).toMatchObject({state:'partial',failed_step:'access',reason_code:'forbidden',held:0});
  const events=await owner.db.execute<{payload:Record<string,unknown>}>(sql`select payload from domain_event where aggregate_id=${id}::uuid and event_type='api-action.run-finished'`);
  expect(Array.from(events)).toHaveLength(1);
  expect(events[0].payload).toMatchObject({runId,state:'partial',reason:'forbidden',acceptedBatches:(await row()).accepted_batches});
  // Finished history does not change, not even for the owner.
  expect(await code(owner.db.execute(sql`update api_run set state='succeeded' where id=${runId}::uuid`))).toMatch(/final/);
  expect(await code(owner.db.execute(sql`update api_run_batch set state='pending' where run_id=${runId}::uuid and batch_no=1`))).toMatch(/recorded once/);
 });

 it('housekeeping clears expired bodies and closes a run whose job is gone and an abandoned test',async()=>{
  const connection=await createConnection(manager,connectionInput());
  const id=await approved(connection.id);
  const {runId}=await runNow(manager,id);
  await runBulkJobTick(owner.client,{handlers:[apiDeliveryRunJobHandler]});
  for(let i=0;i<10&&(await readRun(manager,runId)).state==='queued';i++)await runBulkJobTick(owner.client,{handlers:[apiDeliveryRunJobHandler]});
  const held=async()=>(await owner.db.execute<{n:number}>(sql`select count(*)::int as n from api_run_batch where run_id=${runId}::uuid and sealed_body is not null`))[0].n;
  expect(await held()).toBeGreaterThan(0);
  await housekeeping();
  expect(await held(),'a body inside its 24 hours stays').toBeGreaterThan(0);
  expect((await readRun(manager,runId)).state,'a run with a live job is left alone').toBe('running');
  await owner.db.execute(sql`update api_run_batch set sealed_until=now()-interval '1 second' where run_id=${runId}::uuid and sealed_body is not null`);
  await housekeeping();
  expect(await held()).toBe(0);
  const versions=(await readAction(manager,id));
  const [test]=await owner.db.execute<{id:string}>(sql`insert into api_run(tenant_id,action_id,action_version_id,connection_version_id,company_ids,kind,started_by,state,records,batches,created_at)
   values(${b.tenantId}::uuid,${id}::uuid,${versions.currentVersion.id}::uuid,${versions.connectionVersionId}::uuid,${`{${fixture.singleCompanyId}}`}::uuid[],'test',${manager.userId}::uuid,'running',3,1,now()-interval '2 hours') returning id`);
  await owner.db.execute(sql`update bulk_job set state='failed',finished_at=now()-interval '10 minutes',notified_at=now() where id=(select bulk_job_id from api_run where id=${runId}::uuid)`);
  await owner.db.execute(sql`update api_run set created_at=now()-interval '10 minutes' where id=${runId}::uuid`);
  await housekeeping();
  expect(await readRun(manager,runId)).toMatchObject({state:'failed',reason:'job_ended'});
  expect(await readRun(manager,test.id)).toMatchObject({state:'failed',reason:'abandoned'});
  expect(await code(withTenant(manager,tx=>tx.execute(sql`select app.api_builder_housekeeping()`)))).toMatch(/permission denied/);
 });
});
