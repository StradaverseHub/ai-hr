/** ADR 0181 access-rule timing evidence for migration 10660 (db/migrations/10660_api_builder.sql, board 4972accf, API
 * Builder stage 1). New tables only: a person reaches a connection, an action or a run when it holds the API Builder
 * permission in EVERY company the row lists:
 *
 *   company_ids <@ (SELECT app.api_builder_company_ids('integration.api_view'))
 *
 * No function takes a column of the row, so the person's companies are one InitPlan per statement. Versions, approvals
 * and batches are reached through their parent (an EXISTS under the parent's own rule). Timed with explain (analyze,
 * buffers) on the fictional 71-company group fixture (buildScaleFixture, test/helpers/ai-centre-scale-fixture.ts) with
 * one connection and one action per company plus one of each spanning every company, two versions per action and three
 * runs per action with two batches each.
 *
 * Read as: a person granted "See API Builder" for the whole group (every row), a person granted it for one company
 * (only that company's single-company rows; never the group-wide ones), the group and one-company HR administrators,
 * who hold it through the HR Administrators role since 10800 (board 55958aa0; the same rows, reached through the
 * role-derived membership), and an employee without it (no row). Every plan is printed as one
 * `POLICY_TIMING_10660 {json}` line. All names are invented. */
import {randomBytes,randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {client,withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {isIdentityStatement,observeStatements,type Captured} from './helpers/statement-observer';

/** Ceilings per statement (ms on the CI runner, EXPLAIN ANALYZE overhead included; shared buffers of the whole
 * statement). Set generously for the first CI measurement. */
// Measured 24 December 2026 (focused run 51564735702): at most 11.1 ms, 0.2 ms planning and 1,145 buffers.
const PLAN_LIMITS={executionMs:100,planningMs:100,buffers:1500};
const TABLES=['api_connection','api_connection_version','api_action','api_action_version','api_run','api_run_batch'] as const;
type Table=(typeof TABLES)[number];
const KEY:Record<Table,string>={api_connection:'id',api_connection_version:'id',api_action:'id',api_action_version:'id',api_run:'id',api_run_batch:"run_id::text||':'||batch_no"};

let b:Base,fixture:ScaleFixture,groupViewer:SessionContext,singleViewer:SessionContext,employeeOnly:SessionContext;
/** Row key → the company list of the row (or of its parent). */
const scope=new Map<Table,Map<string,string[]>>();

async function viewer(name:string,companyId:string|null,granted=true):Promise<SessionContext>{
 const [person]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:name,primaryEmail:`${randomUUID()}@fixture.test`}).returning({id:schema.person.id});
 const [u]=await owner.db.insert(schema.appUser).values({tenantId:b.tenantId,workosUserId:`user_${randomUUID()}`,personId:person.id}).returning({id:schema.appUser.id});
 await owner.db.insert(schema.roleAssignment).values({tenantId:b.tenantId,appUserId:u.id,companyId:null,role:'employee'});
 if(!granted)return {...await entitledCtx(b,['employee']),userId:u.id,personId:person.id,roles:['employee'],grants:[{role:'employee',companyId:null}]};
 const group=randomUUID();
 await owner.db.execute(sql`insert into access_group(id,tenant_id,name) values(${group}::uuid,${b.tenantId}::uuid,${name+' group'})`);
 await owner.db.execute(sql`insert into access_group_grant(tenant_id,group_id,capability_id) values(${b.tenantId}::uuid,${group}::uuid,'integration.api_view')`);
 await owner.db.execute(sql`insert into access_membership(tenant_id,group_id,user_id,company_id) values(${b.tenantId}::uuid,${group}::uuid,${u.id}::uuid,${companyId}::uuid)`);
 return {...await entitledCtx(b,['employee']),userId:u.id,personId:person.id,roles:['employee'],grants:[{role:'employee',companyId:null}]};
}

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:300,events:50});
 const [{initialized}]=await owner.db.execute<{initialized:boolean}>(sql`select coalesce((select initialized from access_configuration where tenant_id=${b.tenantId}::uuid),false) as initialized`);
 expect(initialized,'the fixture tenant has its Access configuration installed').toBe(true);
 groupViewer=await viewer('Fictional Group Integration Viewer',null);
 singleViewer=await viewer('Fictional Single Integration Viewer',fixture.singleCompanyId);
 employeeOnly=await viewer('Fictional Employee Without Integration',null,false);
 const author=b.adminUserId,lists=[...fixture.companyIds.map(c=>[c]),[...fixture.companyIds]];
 const arr=(ids:readonly string[])=>`{${ids.join(',')}}`;
 for(const [n,companies] of lists.entries()){
  const conn=randomUUID(),connVersion=randomUUID(),action=randomUUID(),v1=randomUUID(),v2=randomUUID();
  await owner.client.begin(async tx=>{
   await tx`insert into api_connection(id,tenant_id,name,company_ids,current_version_id,created_by) values(${conn},${b.tenantId},${'Fictional receiver '+n},${arr(companies)}::uuid[],${connVersion},${author})`;
   await tx`insert into api_connection_version(id,tenant_id,connection_id,version_no,base_url,receiver_name,receiver_country,purpose,sign_in_kind,sign_in_settings,digest,created_by)
    values(${connVersion},${b.tenantId},${conn},1,'https://receiver.example.test','Fictional Receiver Sdn Bhd','MY','Fictional directory sync','none','{}'::jsonb,${'a'.repeat(64)},${author})`;
   // The current version is a deferred reference; the approved one is not (an approval follows its version), so it is set
   // once the versions exist, as decideApproval does.
   await tx`insert into api_action(id,tenant_id,name,company_ids,record_salt,current_version_id,created_by)
    values(${action},${b.tenantId},${'Fictional action '+n},${arr(companies)}::uuid[],${randomBytes(32).toString('hex')},${v2},${author})`;
   for(const [no,id] of [[1,v1],[2,v2]] as const)
    await tx`insert into api_action_version(id,tenant_id,action_id,version_no,connection_id,company_ids,dataset,population,fields,method,path,shape,batch_size,digest,created_by)
     values(${id},${b.tenantId},${action},${no},${conn},${arr(companies)}::uuid[],'employees','current','[{"id":"profile.personal_details.employeecode","key":"employeeId"}]'::jsonb,'POST','/employees','envelope',500,${'b'.repeat(64)},${author})`;
   // A second person approved version 1 (the database accepts only an approved pair).
   await tx`insert into api_approval(tenant_id,action_id,action_version_id,connection_version_id,digest,requested_by,outcome,decided_by,decided_at)
    values(${b.tenantId},${action},${v1},${connVersion},${'c'.repeat(64)},${author},'approved',${groupViewer.userId!},now())`;
   await tx`update api_action set approved_version_id=${v1},approved_connection_version_id=${connVersion} where id=${action}`;
   for(let r=0;r<3;r++){
    const run=randomUUID();
    await tx`insert into api_run(id,tenant_id,action_id,action_version_id,connection_version_id,company_ids,kind,started_by,state,records,batches,accepted_batches,finished_at)
     values(${run},${b.tenantId},${action},${v1},${connVersion},${arr(companies)}::uuid[],'run_now',${author},'succeeded',2,2,2,now())`;
    for(const batch of [1,2])
     await tx`insert into api_run_batch(run_id,batch_no,tenant_id,delivery_id,records,state,attempts,status_code,sent_at) values(${run},${batch},${b.tenantId},${randomUUID()},1,'accepted',1,200,now())`;
   }
  });
 }
 const parentOf:Record<Table,string>={
  api_connection:'select id::text as key,company_ids from api_connection',
  api_connection_version:'select v.id::text as key,c.company_ids from api_connection_version v join api_connection c on c.id=v.connection_id',
  api_action:'select id::text as key,company_ids from api_action',
  api_action_version:'select v.id::text as key,a.company_ids from api_action_version v join api_action a on a.id=v.action_id',
  api_run:'select id::text as key,company_ids from api_run',
  api_run_batch:"select x.run_id::text||':'||x.batch_no as key,r.company_ids from api_run_batch x join api_run r on r.id=x.run_id",
 };
 for(const table of TABLES){
  const rows=await owner.client.unsafe(parentOf[table]) as unknown as {key:string;company_ids:string[]}[];
  scope.set(table,new Map(rows.map(r=>[r.key,r.company_ids])));
 }
 expect(scope.get('api_connection')!.size).toBe(fixture.companyIds.length+1);
 await owner.client.unsafe(`analyze ${TABLES.map(t=>'public.'+t).join(', ')}, public.company, public.app_user, public.access_group, public.access_group_grant, public.access_membership, public.access_user_override`);
},300_000);
afterAll(closeAll);

type PlanNode={'Node Type':string;'Relation Name'?:string;'Index Name'?:string;'Subplan Name'?:string;
 'Actual Rows'?:number;'Actual Loops'?:number;'Shared Hit Blocks'?:number;'Shared Read Blocks'?:number;Filter?:string;Plans?:PlanNode[]};
type Explained={plan:PlanNode;executionMs:number;planningMs:number;profile:{role:string;bypass:boolean;rowSecurity:string;jit:string}};
const nodes=(n:PlanNode):PlanNode[]=>[n,...(n.Plans??[]).flatMap(nodes)];
const ROLLBACK=new Error('rolled back on purpose');

async function explainRolledBack(identity:Captured,statement:Captured):Promise<Explained>{
 let out:Explained|undefined;
 await client.begin(async tx=>{
  await tx.unsafe(identity.sql,identity.params as never[]);
  const [profile]=await tx.unsafe(`select current_user as role,(select rolbypassrls from pg_roles where rolname=current_user) as bypass,
   current_setting('row_security') as "rowSecurity",current_setting('jit') as jit`) as unknown as Explained['profile'][];
  const rows=await tx.unsafe(`explain (analyze, buffers, format json) ${statement.sql}`,statement.params as never[]);
  const plan=(rows[0] as Record<string,unknown>)['QUERY PLAN'] as [{Plan:PlanNode;'Execution Time':number;'Planning Time':number}];
  out={plan:plan[0].Plan,executionMs:plan[0]['Execution Time'],planningMs:plan[0]['Planning Time'],profile};
  throw ROLLBACK;
 }).catch(error=>{if(error!==ROLLBACK)throw error;});
 return out!;
}
async function explainWarm(identity:Captured,statement:Captured){await explainRolledBack(identity,statement);return explainRolledBack(identity,statement);}
function statementOf(observed:{statements:Captured[]},match:RegExp):{identity:Captured;statement:Captured}{
 const index=observed.statements.findIndex(s=>match.test(s.sql));
 expect(index,`a statement matching ${match}`).toBeGreaterThan(0);
 const identity=[...observed.statements.slice(0,index)].reverse().find(s=>isIdentityStatement(s.sql));
 expect(identity,'its identity statement').toBeTruthy();
 return {identity:identity!,statement:observed.statements[index]};
}
function expectBounded(label:string,table:Table,explained:Explained){
 expect(explained.profile,`${label} runs as the application role under row security`).toEqual({role:'ai_hr_app',bypass:false,rowSecurity:'on',jit:'off'});
 const all=nodes(explained.plan);
 const tableNodes=all.filter(n=>n['Relation Name']===table);
 const initPlans=all.filter(n=>/^InitPlan/.test(n['Subplan Name']??''));
 const buffers=(explained.plan['Shared Hit Blocks']??0)+(explained.plan['Shared Read Blocks']??0);
 console.log('POLICY_TIMING_10660 '+JSON.stringify({label,executionMs:Math.round(explained.executionMs*100)/100,planningMs:Math.round(explained.planningMs*100)/100,buffers,
  nodes:all.map(n=>({node:n['Node Type'],relation:n['Relation Name']??n['Index Name']??null,subplan:n['Subplan Name']??null,rows:n['Actual Rows']??0,loops:n['Actual Loops']??0,filter:n.Filter?n.Filter.slice(0,240):null}))}));
 expect(tableNodes.length,`${label}: the plan reads ${table}`).toBeGreaterThan(0);
 expect(Math.max(...tableNodes.map(n=>n['Actual Loops']??0)),`${label}: the table is scanned once`).toBeLessThanOrEqual(1);
 expect(initPlans.length,`${label}: the rule's answers are InitPlans`).toBeGreaterThanOrEqual(1);
 // Each InitPlan (the person's companies) runs at most once for the whole statement.
 expect(Math.max(...initPlans.map(n=>n['Actual Loops']??0)),`${label}: every InitPlan runs once`).toBeLessThanOrEqual(1);
 expect(explained.executionMs,`${label}: execution ms`).toBeLessThanOrEqual(PLAN_LIMITS.executionMs);
 expect(explained.planningMs,`${label}: planning ms`).toBeLessThanOrEqual(PLAN_LIMITS.planningMs);
 expect(buffers,`${label}: shared buffers`).toBeLessThanOrEqual(PLAN_LIMITS.buffers);
}
const readAll=(ctx:SessionContext,table:Table)=>withTenant(ctx,tx=>tx.execute<{key:string}>(sql`select ${sql.raw(KEY[table])}::text as key from ${sql.raw('public.'+table)} order by 1`)).then(rows=>Array.from(rows).map(r=>r.key));
const expectedFor=(table:Table,companyIds:readonly string[])=>[...scope.get(table)!].filter(([,list])=>list.every(c=>companyIds.includes(c))).map(([key])=>key).sort();

describe('10660 API Builder read rules at group scale (71 companies, one connection and action per company and one spanning all)',()=>{
 it('a viewer reads exactly the rows whose every company it may see, in one bounded statement',async()=>{
  for(const table of TABLES){
   for(const [label,ctx,companyIds] of [
    ['viewer for the whole group',groupViewer,fixture.companyIds],
    ['viewer for one company',singleViewer,[fixture.singleCompanyId]],
   ] as [string,SessionContext,readonly string[]][]){
    const observed=await observeStatements(()=>readAll(ctx,table));
    const expected=expectedFor(table,companyIds);
    expect(expected.length,`${table} | ${label}: non-vacuous`).toBeGreaterThan(0);
    expect([...observed.result].sort(),`${table} | ${label}`).toEqual(expected);
    const {identity,statement}=statementOf(observed,new RegExp(`from public\\.${table}\\b`,'i'));
    const explained=await explainWarm(identity,statement);
    expect(explained.plan['Actual Rows'],label).toBe(expected.length);
    expectBounded(`${table} | ${label}`,table,explained);
   }
   // The one-company viewer never reaches a row that also lists another company.
   expect(expectedFor(table,fixture.companyIds).length).toBeGreaterThan(expectedFor(table,[fixture.singleCompanyId]).length);
  }
 },600_000);

 it('55958aa0: HR Administrators hold it through their role, the group one for every row and the one-company one for its own, in one bounded statement',async()=>{
  for(const table of TABLES){
   for(const [label,ctx,companyIds] of [
    ['group HR administrator through the role',fixture.personas.group,fixture.companyIds],
    ['one-company HR administrator through the role',fixture.personas.single,[fixture.singleCompanyId]],
   ] as [string,SessionContext,readonly string[]][]){
    const observed=await observeStatements(()=>readAll(ctx,table));
    const expected=expectedFor(table,companyIds);
    expect(expected.length,`${table} | ${label}: non-vacuous`).toBeGreaterThan(0);
    expect([...observed.result].sort(),`${table} | ${label}`).toEqual(expected);
    const {identity,statement}=statementOf(observed,new RegExp(`from public\\.${table}\\b`,'i'));
    const explained=await explainWarm(identity,statement);
    expect(explained.plan['Actual Rows'],label).toBe(expected.length);
    expectBounded(`${table} | ${label}`,table,explained);
   }
  }
 },600_000);

 it('a person without the permission reads no row, still in one bounded statement',async()=>{
  for(const table of TABLES){
   const observed=await observeStatements(()=>readAll(employeeOnly,table));
   expect(observed.result,table).toEqual([]);
   const {identity,statement}=statementOf(observed,new RegExp(`from public\\.${table}\\b`,'i'));
   const explained=await explainWarm(identity,statement);
   expect(explained.plan['Actual Rows']).toBe(0);
   expectBounded(`${table} | employee without the permission`,table,explained);
  }
 },300_000);
});
