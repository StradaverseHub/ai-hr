/** My Team's subject authority (app.my_team_authorized_subject_ids and app.my_team_subject_authorized, 0507/0508;
 * 9450) on a fixture shaped like a real group (test/helpers/ai-centre-scale-fixture.ts: 71 companies, about 1,000
 * employments).
 *
 * Before 9450 the set ran app.my_team_has_role_for (has_role, has_role_for and a role_assignment read with the company
 * tree walk) up to three times for every current employment it could read, and the boolean built that whole set for
 * one subject, once for every row the attendance_attention_review rules check. 9450 checks the roles once per company
 * in the set, and the boolean reads only its subject's row (the 0507 rule, word for word).
 *
 * The first test drives one dedicated connection through a group administrator's calls first and counts the role
 * checks with the transaction's own function statistics, as the application role (row security on). The second holds
 * the set and the boolean to the 0508 bodies, installed in a transaction that is rolled back, and to each other, under
 * every grant shape: group, multi-company and single-company HR administrators, a line manager, a manager who is also a
 * company HR administrator, and an employee. The third times the attendance_attention_review read rule with the old
 * and the new body (EXPLAIN ANALYZE). */
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import postgres from 'postgres';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import * as schema from '../db/schema';
import {withTenant,type SessionContext} from '../db/client';
import {buildScaleFixture} from './helpers/ai-centre-scale-fixture';
import {asIdentity,functionStatement,rolledBack,type Identity} from './helpers/function-predecessor';
import {isIdentityStatement,observeStatements} from './helpers/statement-observer';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

const PREVIOUS_SET=functionStatement('db/migrations/0508_my_team_authorized_subject_set.sql','app.my_team_authorized_subject_ids');
const PREVIOUS_ONE=functionStatement('db/migrations/0508_my_team_authorized_subject_set.sql','app.my_team_subject_authorized');
const PREVIOUS=PREVIOUS_SET.statement+';\n'+PREVIOUS_ONE.statement+';';
const TODAY=`(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date`;

let b:Base,group:SessionContext,multi:SessionContext,single:SessionContext,singleCompanyId:string,companies:number;
let manager:SessionContext,mixed:SessionContext,employee:SessionContext,reviewer:SessionContext;
let current:string[],currentReports:string[],mixedReport:string,singleCurrent:string[],everyone:string[],sample:string[];
const uuidArray=(ids:readonly string[])=>`{${ids.join(',')}}`;

async function identityOf(ctx:SessionContext):Promise<Identity>{
 const captured=await observeStatements(()=>withTenant(ctx,tx=>tx.execute(sql`select 1`)));
 const identity=captured.statements.find(row=>isIdentityStatement(row.sql));
 if(!identity)throw new Error('No identity statement was observed.');
 return{sql:identity.sql,params:identity.params};
}

async function persona(name:string,grants:{role:'employee'|'manager'|'hr_admin';companyId:string|null}[]):Promise<{ctx:SessionContext;employmentId:string}>{
 const [p]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:name,primaryEmail:`${randomUUID()}@fixture.test`}).returning({id:schema.person.id});
 const [e]=await owner.db.insert(schema.employment).values({tenantId:b.tenantId,personId:p.id,companyId:b.companyId,employeeCode:`FX-9450-${name.slice(-4)}`,hiredOn:'2020-01-01'})
  .returning({id:schema.employment.id});
 const userId=await createAppUser(b.tenantId,p.id,grants[0].role);
 if(grants[0].companyId)await owner.client`update role_assignment set company_id=${grants[0].companyId}::uuid where app_user_id=${userId}::uuid`;
 if(grants.length>1)await owner.db.insert(schema.roleAssignment).values(grants.slice(1).map(g=>({tenantId:b.tenantId,appUserId:userId,companyId:g.companyId,role:g.role})));
 return{employmentId:e.id,ctx:{...adminCtx(b),userId,personId:p.id,roles:[...new Set(grants.map(g=>g.role))],grants} as SessionContext};
}

beforeAll(async()=>{
 await migrateTestDb();await resetDb();
 b=await seedBase();
 const fixture=await buildScaleFixture(b);
 ({group,multi,single}=fixture.personas);singleCompanyId=fixture.singleCompanyId;companies=fixture.companyIds.length;
 const staff=await owner.client<{id:string;company_id:string;terminated_on:string|null}[]>`select id,company_id,terminated_on::text from employment
  where tenant_id=${b.tenantId} and employee_code ~ '^FX-[0-9]{4}$' order by employee_code`;
 const inGroup=staff.filter(e=>e.company_id===b.companyId&&!e.terminated_on),ended=staff.find(e=>e.terminated_on)!;
 const lead=await persona('Fictional Line Manager MGR1',[{role:'manager',companyId:null}]);
 manager=lead.ctx;
 const both=await persona('Fictional Manager And Administrator MIX1',[{role:'manager',companyId:null},{role:'hr_admin',companyId:singleCompanyId}]);
 mixed=both.ctx;
 employee=(await persona('Fictional Employee EMP1',[{role:'employee',companyId:null}])).ctx;
 reviewer=multi;
 // Five current reports, one whose line has ended, one whose employment has ended, and a report of a report.
 await owner.db.insert(schema.reportingLine).values([
  ...inGroup.slice(0,5).map(r=>({tenantId:b.tenantId,subordinateEmploymentId:r.id,managerEmploymentId:lead.employmentId,lineType:'administrative' as const,validFrom:'2020-01-01'})),
  {tenantId:b.tenantId,subordinateEmploymentId:inGroup[5].id,managerEmploymentId:lead.employmentId,lineType:'administrative' as const,validFrom:'2020-01-01',validTo:'2021-01-01'},
  {tenantId:b.tenantId,subordinateEmploymentId:ended.id,managerEmploymentId:lead.employmentId,lineType:'administrative' as const,validFrom:'2020-01-01'},
  {tenantId:b.tenantId,subordinateEmploymentId:inGroup[6].id,managerEmploymentId:inGroup[0].id,lineType:'administrative' as const,validFrom:'2020-01-01'},
  {tenantId:b.tenantId,subordinateEmploymentId:inGroup[7].id,managerEmploymentId:both.employmentId,lineType:'administrative' as const,validFrom:'2020-01-01'},
 ]);
 mixedReport=inGroup[7].id;
 currentReports=[...inGroup.slice(0,5),inGroup[6]].map(e=>e.id).sort();
 current=(await owner.client.unsafe<{id:string}[]>(`select id from employment where tenant_id=$1 and hired_on<=${TODAY}
  and (terminated_on is null or terminated_on>${TODAY}) order by id`,[b.tenantId])).map(r=>r.id);
 singleCurrent=(await owner.client.unsafe<{id:string}[]>(`select id from employment where tenant_id=$1 and company_id=$2 and hired_on<=${TODAY}
  and (terminated_on is null or terminated_on>${TODAY}) order by id`,[b.tenantId,singleCompanyId])).map(r=>r.id);
 everyone=(await owner.client<{id:string}[]>`select id from employment where tenant_id=${b.tenantId} order by id`).map(r=>r.id);
 sample=[...inGroup.slice(0,7).map(e=>e.id),ended.id,lead.employmentId,singleCurrent[0],singleCurrent[1],
  ...staff.filter(e=>e.company_id!==b.companyId&&e.company_id!==singleCompanyId).slice(0,4).map(e=>e.id)];
 // The attendance_attention_review read rule: one reviewed observation per subject for the reviewer.
 const subjects=[...sample.slice(0,6),...staff.slice(100,106).map(e=>e.id)];
 await owner.db.transaction(async tx=>{
  await tx.execute(sql`set local session_replication_role = replica`);
  const days=await tx.insert(schema.attendance).values(subjects.map(employmentId=>({tenantId:b.tenantId,employmentId,attendanceDate:'2026-11-02'}))).returning({id:schema.attendance.id});
  await tx.insert(schema.attendanceAttentionReview).values(days.map(d=>({tenantId:b.tenantId,attendanceId:d.id,reviewerUserId:reviewer.userId!,fingerprint:'0'.repeat(32)})));
 });
},600_000);
afterAll(closeAll);

const ROLE_CHECKS=`select coalesce(sum(calls) filter(where funcname='my_team_has_role_for'),0)::int as role_checks,
 coalesce(sum(calls) filter(where funcname='my_team_authorized_subject_ids'),0)::int as sets
 from pg_stat_xact_user_functions where schemaname='app'`;
/** One read on `connection` as `identity`, as the application role: its rows and the role checks and set builds it made. */
async function asApplication(connection:ReturnType<typeof postgres>,identity:Identity,query:string,params:unknown[]=[]){
 return connection.begin(async tx=>{
  await asIdentity(tx,identity);
  await tx.unsafe(`set local track_functions='all'`);
  await tx.unsafe(`set local statement_timeout='60s'`);
  const [before]=await tx.unsafe<{role_checks:number;sets:number}[]>(ROLE_CHECKS);
  await tx.unsafe('set local role ai_hr_app');
  const rows=await tx.unsafe<{id:string}[]>(query,params as never[]);
  await tx.unsafe('reset role');
  const [after]=await tx.unsafe<{role_checks:number;sets:number}[]>(ROLE_CHECKS);
  return{ids:rows.map(row=>row.id).sort(),roleChecks:after.role_checks-before.role_checks,sets:after.sets-before.sets};
 });
}
const SET='select id from app.my_team_authorized_subject_ids() id';
const ONE='select s.id from unnest($1::uuid[]) s(id) where app.my_team_subject_authorized(s.id)';

describe('My Team subject authority on a connection that served a group administrator first',()=>{
 it('checks roles once per company for the set and once per subject for the boolean',async()=>{
  const [groupIdentity,multiIdentity,managerIdentity]=[await identityOf(group),await identityOf(multi),await identityOf(manager)];
  expect(current.length).toBeGreaterThan(900);
  const connection=postgres(process.env.TEST_MIGRATION_DATABASE_URL!,{max:1,onnotice:()=>{}});
  try{
   for(let call=0;call<8;call++)expect((await asApplication(connection,groupIdentity,SET)).ids).toEqual(current);
   for(let call=0;call<3;call++){
    const set=await asApplication(connection,multiIdentity,SET);
    expect(set.ids).toEqual(current);
    // Before 9450: two or three checks for each of about 1,000 employments.
    expect(set.roleChecks,`multi-company administrator call ${call}: ${set.roleChecks} role checks for ${set.ids.length} subjects`).toBeLessThanOrEqual(3*companies);
    const one=await asApplication(connection,multiIdentity,ONE,[uuidArray(sample)]);
    expect(one.ids).toEqual(sample.filter(id=>current.includes(id)).sort());
    // Before 9450: the whole set, about 2,000 checks, for each subject.
    expect(one.sets,`call ${call}`).toBe(0);
    expect(one.roleChecks,`call ${call}: ${one.roleChecks} role checks for ${sample.length} subjects`).toBeLessThanOrEqual(3*sample.length);
    const own=await asApplication(connection,managerIdentity,SET);
    expect(own.ids).toEqual(currentReports);
   }
  }finally{await connection.end();}
 },300_000);

 it('gives the 0508 answers, and the boolean agrees with the set for every employment, under every grant shape',async()=>{
  const read=(identity:Identity,previous:boolean,query:string,params:unknown[]=[])=>rolledBack(async tx=>{
   // The 0508 boolean builds the whole set per subject: bounded so a per-row rebuild fails fast instead of running on.
   await tx.unsafe(`set local statement_timeout='60s'`);
   if(previous)await tx.unsafe(PREVIOUS);
   await asIdentity(tx,identity);
   await tx.unsafe('set local role ai_hr_app');
   return(await tx.unsafe<{id:string}[]>(query,params as never[])).map(row=>row.id).sort();
  });
  const cases:[string,SessionContext,string[]][]=[
   ['group administrator',group,current],['multi-company administrator',multi,current],['single-company administrator',single,singleCurrent],
   ['line manager',manager,currentReports],['manager and company administrator',mixed,[...new Set([mixedReport,...singleCurrent])].sort()],
   ['employee',employee,[]],
  ];
  for(const [label,ctx,expected] of cases){
   const identity=await identityOf(ctx);
   const set=await read(identity,false,SET);
   expect(set,`${label}: set`).toEqual(expected);
   expect(set,`${label}: set against 0508`).toEqual(await read(identity,true,SET));
   // The boolean for every employment of the tenant, readable or not, plus no subject and an unknown one.
   expect(await read(identity,false,ONE,[uuidArray([...everyone,randomUUID()])]),`${label}: boolean against the set`).toEqual(expected);
   expect(await read(identity,false,`select 'none'::text as id where app.my_team_subject_authorized(null)`),`${label}: no subject`).toEqual([]);
   expect(await read(identity,false,ONE,[uuidArray(sample)]),`${label}: boolean against 0508`).toEqual(await read(identity,true,ONE,[uuidArray(sample)]));
  }
 },600_000);

 it('times the attendance_attention_review read rule with the 0508 and the 9450 body (EXPLAIN ANALYZE)',async()=>{
  const identity=await identityOf(reviewer);
  const explain=(previous:boolean)=>rolledBack(async tx=>{
   if(previous)await tx.unsafe(PREVIOUS);
   await asIdentity(tx,identity);
   await tx.unsafe('set local role ai_hr_app');
   const [{n}]=await tx.unsafe<{n:number}[]>('select count(*)::int as n from attendance_attention_review');
   const [row]=await tx.unsafe<{'QUERY PLAN':[{'Execution Time':number}]}[]>('explain (analyze, format json) select count(*) from attendance_attention_review');
   return{rows:n,ms:row['QUERY PLAN'][0]['Execution Time']};
  });
  const [before,after]=[await explain(true),await explain(false)];
  console.info(`9450 attendance_attention_review read, ${after.rows} rows: 0508 ${before.ms.toFixed(1)} ms, 9450 ${after.ms.toFixed(1)} ms`);
  expect(after.rows).toBe(12);
  expect(before.rows).toBe(after.rows);
  expect(after.ms).toBeLessThan(before.ms);
 },300_000);

 it('keeps both functions\' signature and rights, and pins their predecessors',async()=>{
  expect([PREVIOUS_SET.md5,PREVIOUS_ONE.md5]).toEqual(['f5409568b3708530f78e82dae2b7fc3b','0aa47550d24d39e5fb0382343a73cba4']);
  const attrs=await owner.client`select p.proname,p.prosecdef,p.provolatile,p.proconfig,l.lanname,has_function_privilege('ai_hr_app',p.oid,'EXECUTE') as app_execute
   from pg_proc p join pg_language l on l.oid=p.prolang
   where p.oid in ('app.my_team_authorized_subject_ids()'::regprocedure,'app.my_team_subject_authorized(uuid)'::regprocedure) order by p.proname`;
  expect([...attrs]).toEqual([
   {proname:'my_team_authorized_subject_ids',prosecdef:false,provolatile:'s',proconfig:null,lanname:'sql',app_execute:true},
   {proname:'my_team_subject_authorized',prosecdef:false,provolatile:'s',proconfig:null,lanname:'sql',app_execute:true},
  ]);
  const migration=readFileSync('db/migrations/9450_my_team_role_check_per_company.sql','utf8');
  const guard=migration.slice(0,migration.indexOf('END $preimage$;')+'END $preimage$;'.length).replace(/--> statement-breakpoint/g,'');
  await rolledBack(async tx=>{await tx.unsafe(PREVIOUS);return tx.unsafe(guard);});
  await expect(rolledBack(async tx=>{
   await tx.unsafe(PREVIOUS.replace('SELECT coalesce(subject IN','SELECT coalesce(subject::uuid IN'));
   return tx.unsafe(guard);
  })).rejects.toMatchObject({code:'55000'});
 },120_000);
});
