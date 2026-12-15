/** The AI control context's company scope (app._ai_control_context_policy_facts, 4338; 9530) on a fixture shaped like a
 * real group (test/helpers/ai-centre-scale-fixture.ts: 71 companies, about 1,000 employments).
 *
 * Every model call's admission reads the control context three or four times (app.ai_spend_task_issue for the turn,
 * then app.ai_spend_policy_context, app.ai_admit and app.ai_spend_record_admission for each call). PostgreSQL keeps a
 * plpgsql statement's plan per connection: after five custom plans it may keep one generic plan for every later caller
 * on that connection. The planner sizes `unnest(app.visible_employment_ids())` from the caller who was planning, so on a
 * connection whose generic plan was built for an administrator (about 1,000 visible employments) the 4338 statement
 * hashed every employment of the tenant through app.can_see_employment, about 1.4 s for each employee call, while the
 * tenant's exclusive ai-control lock was held (measured on the throwaway branch claude/ai-native-admission-probe,
 * runs 49417853080 and 49426450107). 9530 checks each navigation-visible employment once, inside the materialized
 * set, so no cached plan can apply the check to the tenant's other employments.
 *
 * The test drives one dedicated connection through the history that built the slow plan (an administrator first)
 * and counts the employee's visibility checks with the transaction's own function statistics, not a timer. */
import {randomUUID} from 'node:crypto';
import postgres from 'postgres';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import {hireEmployee} from '../core/org';
import {buildScaleFixture} from './helpers/ai-centre-scale-fixture';
import {isIdentityStatement,observeStatements} from './helpers/statement-observer';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

type Identity={sql:string;params:unknown[]};
let b:Base,employee:SessionContext,group:SessionContext,tenantCompanies:string[];

/** The identity statement withTenant sends for this session, to replay on a dedicated connection. */
async function identityOf(ctx:SessionContext):Promise<Identity>{
 const captured=await observeStatements(()=>withTenant(ctx,tx=>tx.execute(sql`select 1`)));
 const identity=captured.statements.find(row=>isIdentityStatement(row.sql));
 if(!identity)throw new Error('No identity statement was observed.');
 return{sql:identity.sql,params:identity.params as unknown[]};
}

/** One control-context read on `connection` as `identity`: its company scope, the caller's visible employments and the
 * number of app.can_see_employment calls it made. The backend's pending function counts can still hold calls of earlier
 * transactions not yet flushed (at most once a second), so the count is taken before and after the read. */
const CHECKS=`select coalesce(sum(calls),0)::int as calls from pg_stat_xact_user_functions where schemaname='app' and funcname='can_see_employment'`;
async function controlContext(connection:ReturnType<typeof postgres>,identity:Identity){
 return connection.begin(async tx=>{
  await tx.unsafe(identity.sql,identity.params as never[]);
  await tx.unsafe(`set local track_functions='all'`);
  const [before]=await tx.unsafe<{calls:number}[]>(CHECKS);
  const [context]=await tx.unsafe<{company_ids:string[]}[]>(`select company_ids from app._ai_control_context('hr_assistant',false)`);
  const [after]=await tx.unsafe<{calls:number}[]>(CHECKS);
  const [visible]=await tx.unsafe<{n:number}[]>(`select cardinality(app.visible_employment_ids())::int as n`);
  return{companyIds:[...context.company_ids].sort(),checks:after.calls-before.calls,visible:visible.n};
 });
}

beforeAll(async()=>{
 await migrateTestDb();await resetDb();
 b=await seedBase();
 const fixture=await buildScaleFixture(b);
 group=fixture.personas.group;
 const hired=await hireEmployee(adminCtx(b),{person:{fullName:'Fictional Control Context Employee',primaryEmail:randomUUID()+'@fixture.test'},
  companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2020-01-01'});
 const userId=await createAppUser(b.tenantId,hired.personId,'employee');
 employee={...await entitledCtx(b,['employee']),userId,personId:hired.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]} as SessionContext;
 tenantCompanies=(await owner.client<{id:string}[]>`select id from company where tenant_id=${b.tenantId} order by id`).map(row=>row.id);
},600_000);
afterAll(closeAll);

describe('the AI control context company scope on a connection that served an administrator first',()=>{
 it('checks each of the employee\'s visible employments once, not every employment of the tenant, and keeps the scope',async()=>{
  const [groupIdentity,employeeIdentity]=[await identityOf(group),await identityOf(employee)];
  const [{employments}]=await owner.client<{employments:number}[]>`select count(*)::int as employments from employment where tenant_id=${b.tenantId}`;
  expect(employments).toBeGreaterThan(900);
  const connection=postgres(process.env.TEST_MIGRATION_DATABASE_URL!,{max:1,onnotice:()=>{}});
  try{
   // The history that built the slow plan: more than five administrator calls, so the connection keeps a generic plan
   // planned for about 1,000 visible employments.
   for(let call=0;call<8;call++){
    const admin=await controlContext(connection,groupIdentity);
    expect(admin.companyIds).toEqual(tenantCompanies);
    expect(admin.visible).toBeGreaterThan(900);
   }
   for(let call=0;call<3;call++){
    const own=await controlContext(connection,employeeIdentity);
    expect(own.companyIds).toEqual([b.companyId]);
    // One check per visible employment at most (the employee sees only their own), never one per tenant employment.
    expect(own.visible).toBe(1);
    expect(own.checks,`call ${call}: ${own.checks} visibility checks for ${own.visible} visible of ${employments} employments`).toBeLessThanOrEqual(own.visible);
   }
  }finally{await connection.end();}
 },300_000);

 it('gives the same scope and the same bound on a connection that served the employee first',async()=>{
  const [groupIdentity,employeeIdentity]=[await identityOf(group),await identityOf(employee)];
  const connection=postgres(process.env.TEST_MIGRATION_DATABASE_URL!,{max:1,onnotice:()=>{}});
  try{
   for(let call=0;call<8;call++){const own=await controlContext(connection,employeeIdentity);expect(own.companyIds).toEqual([b.companyId]);expect(own.checks,`call ${call}`).toBeLessThanOrEqual(own.visible);}
   for(let call=0;call<3;call++)expect((await controlContext(connection,groupIdentity)).companyIds).toEqual(tenantCompanies);
   const own=await controlContext(connection,employeeIdentity);
   expect(own.companyIds).toEqual([b.companyId]);expect(own.checks).toBeLessThanOrEqual(own.visible);
  }finally{await connection.end();}
 },300_000);
});
