/** The payroll arm of AI spend admission (app._ai_spend_task_source_allowed, 0651/0667; 9460) on a fixture shaped like
 * a real group (test/helpers/ai-centre-scale-fixture.ts: 71 companies, about 1,000 employments).
 *
 * Spend admission asks this function on every model call (app.ai_spend_task_issue and the admission functions of 0651
 * and 0687). Its payroll_hypotheses arm admits a payroll batch only when the caller payroll-administers the batch's
 * company and every payslip's employer. Before 9460 it asked app.can_admin_payroll_employment once per payslip, so a
 * batch of about 1,000 payslips paid about 1,000 employment reads and grant checks per call. 9460 reads the employers
 * once and checks each employer company once.
 *
 * The first test drives one dedicated connection through a group administrator's calls first and counts the checks
 * with the transaction's own function statistics. The second compares the answer with the 0667 body, installed in a
 * transaction that is rolled back, for every grant shape the arm distinguishes (group, multi-company and
 * single-company HR administrators, a company payroll partner and an employee) over batches with one employer, many
 * employers, a foreign employer, a payslip whose employment the tenant does not hold, and no payslips. */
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
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

const PREVIOUS=functionStatement('db/migrations/0667_onehr_unit_exclusion.sql','app._ai_spend_task_source_allowed');
const ALLOWED=`select app._ai_spend_task_source_allowed('payroll_hypotheses','payroll_batch',$1::uuid,'hypotheses') as allowed`;
type Batches={group:string;single:string;foreign:string;missing:string;empty:string};

let b:Base,group:SessionContext,multi:SessionContext,single:SessionContext,partner:SessionContext,employee:SessionContext;
let batches:Batches,employers:number,payslips:number;

async function identityOf(ctx:SessionContext):Promise<Identity>{
 const captured=await observeStatements(()=>withTenant(ctx,tx=>tx.execute(sql`select 1`)));
 const identity=captured.statements.find(row=>isIdentityStatement(row.sql));
 if(!identity)throw new Error('No identity statement was observed.');
 return{sql:identity.sql,params:identity.params};
}

async function persona(name:string,role:'employee'|'payroll_partner',companyId:string|null):Promise<SessionContext>{
 const [p]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:name,primaryEmail:`${randomUUID()}@fixture.test`}).returning({id:schema.person.id});
 await owner.db.insert(schema.employment).values({tenantId:b.tenantId,personId:p.id,companyId:b.companyId,employeeCode:`FX-9460-${name.slice(-4)}`,hiredOn:'2020-01-01'});
 const [u]=await owner.db.insert(schema.appUser).values({tenantId:b.tenantId,workosUserId:`user_${randomUUID()}`,personId:p.id}).returning({id:schema.appUser.id});
 await owner.db.insert(schema.roleAssignment).values({tenantId:b.tenantId,appUserId:u.id,companyId,role});
 return{...adminCtx(b),userId:u.id,personId:p.id,roles:[role],grants:[{role,companyId}]} as SessionContext;
}

beforeAll(async()=>{
 await migrateTestDb();await resetDb();
 b=await seedBase();
 const fixture=await buildScaleFixture(b);
 ({group,multi,single}=fixture.personas);
 partner=await persona('Fictional Payroll Partner PRT1','payroll_partner',fixture.singleCompanyId);
 employee=await persona('Fictional Employee EMP1','employee',null);
 const staff=await owner.client<{id:string;company_id:string}[]>`select id,company_id from employment
  where tenant_id=${b.tenantId} and employee_code ~ '^FX-[0-9]{4}$' and terminated_on is null order by employee_code`;
 const singleStaff=staff.filter(e=>e.company_id===fixture.singleCompanyId).map(e=>e.id),foreign=staff.find(e=>e.company_id!==fixture.singleCompanyId)!.id;
 employers=new Set(staff.map(e=>e.company_id)).size;payslips=staff.length;
 expect(singleStaff.length).toBeGreaterThan(5);
 const slip=(batchId:string,employmentId:string)=>({tenantId:b.tenantId,batchId,employmentId,basicSalary:'3000.00',grossPay:'3000.00',statutory:{},
  totalDeductions:'0.00',netPay:'3000.00',employerCost:'3000.00'});
 batches=await owner.db.transaction(async tx=>{
  // Written as the owner with triggers off, like the scale fixture: the function under test only reads these rows.
  await tx.execute(sql`set local session_replication_role = replica`);
  const batch=async(companyId:string,period:string)=>{
   const [pp]=await tx.insert(schema.payPeriod).values({tenantId:b.tenantId,companyId,period,status:'open'} as never).returning({id:schema.payPeriod.id});
   const [row]=await tx.insert(schema.payrollBatch).values({tenantId:b.tenantId,companyId,payPeriodId:pp.id,payPeriod:period,batchDate:`${period}-28`,status:'draft',employeeCount:0} as never)
    .returning({id:schema.payrollBatch.id});
   return row.id;
  };
  const made:Batches={group:await batch(b.companyId,'2025-11'),single:await batch(fixture.singleCompanyId,'2025-09'),foreign:await batch(fixture.singleCompanyId,'2025-10'),
   missing:await batch(fixture.singleCompanyId,'2025-11'),empty:await batch(fixture.singleCompanyId,'2025-12')};
  // One batch holds a payslip for every current employment of the group: about 1,000 payslips, 60 employer companies.
  for(let i=0;i<staff.length;i+=500)await tx.insert(schema.payslip).values(staff.slice(i,i+500).map(e=>slip(made.group,e.id)));
  await tx.insert(schema.payslip).values([...singleStaff.map(id=>slip(made.single,id)),...singleStaff.map(id=>slip(made.foreign,id)),slip(made.foreign,foreign),
   ...singleStaff.map(id=>slip(made.missing,id)),slip(made.missing,randomUUID())]);
  return made;
 });
 await owner.db.execute(sql`analyze public.payslip, public.payroll_batch`);
},600_000);
afterAll(closeAll);

const CHECKS=`select coalesce(sum(calls) filter(where funcname='can_admin_payroll_employment'),0)::int as employment_checks,
 coalesce(sum(calls) filter(where funcname='can_admin_payroll_for'),0)::int as company_checks
 from pg_stat_xact_user_functions where schemaname='app'`;
async function allowedOn(connection:ReturnType<typeof postgres>,identity:Identity,batch:string){
 return connection.begin(async tx=>{
  await asIdentity(tx,identity);
  await tx.unsafe(`set local track_functions='all'`);
  const [before]=await tx.unsafe<{employment_checks:number;company_checks:number}[]>(CHECKS);
  const [{allowed}]=await tx.unsafe<{allowed:boolean}[]>(ALLOWED,[batch]);
  const [after]=await tx.unsafe<{employment_checks:number;company_checks:number}[]>(CHECKS);
  return{allowed,employmentChecks:after.employment_checks-before.employment_checks,companyChecks:after.company_checks-before.company_checks};
 });
}

describe('AI spend payroll admission on a connection that served a group administrator first',()=>{
 it('checks each employer company once, not each payslip',async()=>{
  const [groupIdentity,multiIdentity,singleIdentity]=[await identityOf(group),await identityOf(multi),await identityOf(single)];
  expect(payslips).toBeGreaterThan(900);
  const connection=postgres(process.env.TEST_MIGRATION_DATABASE_URL!,{max:1,onnotice:()=>{}});
  try{
   for(let call=0;call<8;call++)expect((await allowedOn(connection,groupIdentity,batches.group)).allowed).toBe(true);
   for(let call=0;call<3;call++){
    const own=await allowedOn(connection,multiIdentity,batches.group);
    expect(own.allowed).toBe(true);
    // Before 9460: one employment check (and one company check) for each of about 1,000 payslips.
    expect(own.employmentChecks,`multi-company administrator call ${call}`).toBe(0);
    expect(own.companyChecks,`multi-company administrator call ${call}: ${own.companyChecks} company checks for ${employers} employers`).toBeLessThanOrEqual(1+employers);
    const refused=await allowedOn(connection,singleIdentity,batches.foreign);
    expect(refused.allowed).toBe(false);
    expect(refused.employmentChecks).toBe(0);
    expect(refused.companyChecks).toBeLessThanOrEqual(3);
   }
  }finally{await connection.end();}
 },300_000);

 it('gives the 0667 answer for every grant shape and batch',async()=>{
  expect(PREVIOUS.md5).toBe('7e36c2419d4d9c2051a23e6d080114d2');
  const ask=(identity:Identity,batch:string,previous:boolean)=>rolledBack(async tx=>{
   if(previous)await tx.unsafe(PREVIOUS.statement);
   await asIdentity(tx,identity);
   const [{allowed}]=await tx.unsafe<{allowed:boolean}[]>(ALLOWED,[batch]);
   return allowed;
  });
  const every:[string,SessionContext,Record<keyof Batches,boolean>][]=[
   ['group administrator',group,{group:true,single:true,foreign:true,missing:false,empty:true}],
   ['multi-company administrator',multi,{group:true,single:true,foreign:true,missing:false,empty:true}],
   ['single-company administrator',single,{group:false,single:true,foreign:false,missing:false,empty:true}],
   ['company payroll partner',partner,{group:false,single:true,foreign:false,missing:false,empty:true}],
   ['employee',employee,{group:false,single:false,foreign:false,missing:false,empty:false}],
  ];
  for(const [label,ctx,expected] of every){
   const identity=await identityOf(ctx);
   for(const key of Object.keys(expected) as (keyof Batches)[]){
    const current=await ask(identity,batches[key],false);
    expect(current,`${label}, ${key} batch`).toBe(expected[key]);
    expect(current,`${label}, ${key} batch against 0667`).toBe(await ask(identity,batches[key],true));
   }
  }
 },300_000);

 it('keeps the function owner-only and pins its predecessor',async()=>{
  const [attrs]=await owner.client`select p.prosecdef,p.provolatile,p.proconfig,l.lanname,has_function_privilege('ai_hr_app',p.oid,'EXECUTE') as app_execute
   from pg_proc p join pg_language l on l.oid=p.prolang where p.oid='app._ai_spend_task_source_allowed(text,text,uuid,text)'::regprocedure`;
  expect(attrs).toMatchObject({prosecdef:true,provolatile:'s',lanname:'sql',app_execute:false});
  expect(attrs.proconfig).toEqual(['search_path=public, pg_temp']);
  const migration=readFileSync('db/migrations/9460_spend_source_payroll_employer_once.sql','utf8');
  const guard=migration.slice(migration.indexOf('DO $preimage$'),migration.indexOf('END $preimage$;')+'END $preimage$;'.length);
  await rolledBack(async tx=>{await tx.unsafe(PREVIOUS.statement);return tx.unsafe(guard);});
  await expect(rolledBack(async tx=>{
   await tx.unsafe(PREVIOUS.statement.replace(`operation='hypotheses'`,`operation IN ('hypotheses')`));
   return tx.unsafe(guard);
  })).rejects.toMatchObject({code:'55000'});
 },120_000);
});
