/**
 * Migration 11190 at group scale (docs/SCALE-AND-RELEASE-RULES.md, ADR 0181 rule 2): the 10400 and the installed text of
 * app.payroll_history_effective_ids on the 70-company / 1,000-employment payroll fixture (4,000 payslips), with 1,000
 * captured records in sixteen shapes that each turn one condition of the rule on or off, and a second tenant.
 *   1. Both texts give the same ids: all together, one at a time, in both tenants, inside and outside the staged job.
 *   2. With analyzed tables the installed text costs no more than a small margin over the old one (EXPLAIN ANALYZE, JIT off).
 *   3. With only the payroll runs analyzed, as just after an import, one payslip costs the installed text no more blocks than
 *      a fixed few lookups.
 * The rows are written with triggers off, as the fixture itself is; the texts only read them. Fictional data only.
 * Every measurement is printed as one EFFECTIVE_11190_TIMING line.
 */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import type postgres from 'postgres';
import {closeAll,owner,seedBase,type Base} from './harness';
import {buildPayrollReadFixture,median,type PayrollReadFixture} from './helpers/payroll-read-access';
import {ceilingBreach,measureWithTimingRetake} from './helpers/timing-retake';
import {BEFORE,define} from './helpers/payroll-history-effective';

const CASE_TIMEOUT=900_000,SHAPES=16,CAPTURED=1000;
const TABLES=['payslip','payroll_batch','payroll_history_import_record','payroll_history_import_snapshot','payroll_history_import_revision'];
const OLD='t11190_old',NOW='payroll_history_effective_ids';
let f:PayrollReadFixture,other:Base,all:string[],stage:string;

async function analyzeOnly(tables:readonly string[]){
 for(const table of TABLES){
  await owner.client`delete from pg_statistic where starelid=('public.'||${table})::regclass`;
  await owner.client`update pg_class set reltuples=-1,relpages=0 where oid=('public.'||${table})::regclass`;
 }
 for(const table of tables)await owner.client.unsafe(`analyze public.${table}`);
}

beforeAll(async()=>{
 f=await buildPayrollReadFixture();other=await seedBase();stage=crypto.randomUUID();
 await owner.client.unsafe(define(OLD,BEFORE));
 for(const table of TABLES)await owner.client.unsafe(`alter table public.${table} set (autovacuum_enabled=false)`);
 const T=f.b.tenantId,O=other.tenantId;
 await owner.client.begin(async tx=>{
  await tx`set local session_replication_role = replica`;
  // A third of the companies name a Pay Cycle on their run; the record of every second employment names the same one.
  const [{cycle}]=await tx<{cycle:string}[]>`select gen_random_uuid()::text as cycle`;
  await tx`update payroll_batch b set payroll_cycle_id=${cycle}::uuid where b.pay_period='2026-11' and b.company_id=any(${f.companies.filter((_,i)=>i%3===0)}::uuid[])`;
  // The second tenant has a run with fifty payslips of its own, under the same month.
  await tx`with run as(insert into payroll_batch(tenant_id,company_id,pay_period,batch_date,status,run_type,run_seq,employee_count,totals) values(${O}::uuid,${other.companyId}::uuid,'2026-11','2026-11-25','closed','regular',1,0,'{}'::jsonb) returning id),
   people as(insert into person(tenant_id,full_name,primary_email) select ${O}::uuid,'Other tenant '||n,'other-'||n||'@fixture.invalid' from generate_series(1,50) n returning id,full_name),
   jobs as(insert into employment(tenant_id,person_id,company_id,employee_code,hired_on) select ${O}::uuid,id,${other.companyId}::uuid,full_name,'2025-01-01'::date from people returning id)
   insert into payslip(tenant_id,batch_id,employment_id,basic_salary,gross_pay,statutory,total_deductions,net_pay,employer_cost) select ${O}::uuid,run.id,jobs.id,'1000.00','1000.00','{}'::jsonb,'0.00','1000.00','1000.00' from jobs,run`;
  // One record per November payslip (shape = n % 16), its kept copy standing on the employee's August payslip.
  await tx`create temporary table picked on commit drop as
   select x.*,(x.n%${SHAPES}::int) as shape from(
    select p.tenant_id,p.employment_id,p.batch_id as source_batch,p.id as source_slip,coalesce(c.id,gen_random_uuid()) as copy_slip,coalesce(c.batch_id,p.batch_id) as copy_batch,b.company_id,
     gen_random_uuid() as record_id,gen_random_uuid() as first_id,gen_random_uuid() as last_id,gen_random_uuid() as attempt_id,(row_number() over(partition by p.tenant_id order by p.id))::int as n
    from payslip p join payroll_batch b on b.id=p.batch_id and b.pay_period='2026-11'
    left join(payslip c join payroll_batch cb on cb.id=c.batch_id and cb.pay_period='2026-08') on c.employment_id=p.employment_id and c.tenant_id=p.tenant_id
    where p.tenant_id in(${T}::uuid,${O}::uuid)) x where x.n<=${CAPTURED}`;
  await tx`insert into payroll_history_import_record(id,tenant_id,company_id,employment_id,period,cycle_id)
   select record_id,case when shape=14 then ${O}::uuid else tenant_id end,case when shape=3 then gen_random_uuid() else company_id end,case when shape=5 then gen_random_uuid() else employment_id end,
    case when shape=4 then '2026-10' else '2026-11' end,case when n%2=0 then ${cycle}::uuid else gen_random_uuid() end from picked`;
  await tx`insert into payroll_history_import_snapshot(id,tenant_id,record_id,value_hash,"values") select copy_slip,tenant_id,record_id,repeat('0',64),'{}'::jsonb from picked`;
  await tx`insert into app.payroll_history_native_capture(snapshot_id,tenant_id,record_id,attempt_id,baseline_batch_id,source_batch_id,source_employment_id,source_payslip_id,source_version,source_hash,created_by)
   select copy_slip,case when shape=12 then ${O}::uuid else tenant_id end,record_id,attempt_id,copy_batch,source_batch,employment_id,case when shape=15 then gen_random_uuid() else source_slip end,1,repeat('0',64),${f.b.adminUserId}::uuid from picked`;
  await tx`insert into payroll_history_import_revision(id,tenant_id,record_id,ordinal,attempt_id,snapshot_id,kind,cycle_name,native_source)
   select p.first_id,p.tenant_id,p.record_id,1,p.attempt_id,case when p.shape=8 then p.source_slip else p.copy_slip end,case when p.shape=7 then 'import' else 'adopted' end,'Fictional monthly',
    case when p.shape=6 then app.payroll_history_native_proof(c)||'{"sourceVersion":2}'::jsonb else app.payroll_history_native_proof(c) end
   from picked p join app.payroll_history_native_capture c on c.record_id=p.record_id`;
  await tx`insert into payroll_history_import_revision(id,tenant_id,record_id,ordinal,attempt_id,snapshot_id,previous_revision_id,kind,cycle_name)
   select last_id,tenant_id,record_id,2,attempt_id,case when shape in(9,11) then null else copy_slip end,first_id,'revert','Fictional monthly' from picked`;
  await tx`insert into app.payroll_history_native_return(revision_id,tenant_id,run_id) select last_id,tenant_id,source_batch from picked where shape=1`;
  await tx`insert into app.payroll_history_stage(stage_id,tenant_id,job_id,attempt_id,operation,created_by) values(${stage}::uuid,${T}::uuid,gen_random_uuid(),gen_random_uuid(),'confirm',${f.b.adminUserId}::uuid)`;
  await tx`insert into app.payroll_history_staged_row(stage_id,relation,row_id) select ${stage}::uuid,'payroll_history_import_revision',case when shape=10 then first_id else last_id end from picked where shape in(10,11) and tenant_id=${T}::uuid`;
  await tx`insert into app.payroll_history_staged_row(stage_id,relation,row_id) select ${stage}::uuid,r.relation,copy_slip from picked cross join(values('payroll_history_import_snapshot'),('payslip')) r(relation) where shape=13 and tenant_id=${T}::uuid`;
  await tx`create table app.t11190_shape as select source_slip,copy_slip,shape,n,tenant_id from picked`;
 });
 await owner.client.unsafe('analyze app.payroll_history_native_capture, app.payroll_history_native_return, app.payroll_history_stage, app.payroll_history_staged_row');
 await analyzeOnly(TABLES);
 all=(await owner.client<{id:string}[]>`select id::text as id from payslip order by id`).map(row=>row.id);
},CASE_TIMEOUT);
afterAll(async()=>{
 try{
  await owner.client.unsafe(`drop function if exists app.${OLD}(uuid[]); drop table if exists app.t11190_shape`);
  for(const table of TABLES){await owner.client.unsafe(`alter table public.${table} reset (autovacuum_enabled)`);await owner.client.unsafe(`analyze public.${table}`);}
 }finally{await closeAll();}
});

/** Runs in a transaction naming the tenant, as the payslip rule does, rolled back after. */
async function inTenant<T>(tenantId:string,work:(tx:postgres.TransactionSql)=>Promise<T>,job=''):Promise<T>{
 const stop=new Error('roll back');let out:T;
 try{await owner.client.begin(async tx=>{await tx`select set_config('app.tenant_id',${tenantId},true),set_config('app.payroll_history_stage',${job},true),set_config('jit','off',true)`;out=await work(tx);throw stop;});}catch(error){if(error!==stop)throw error;}
 return out!;
}
const list=(ids:string[])=>`'{${ids.join(',')}}'::uuid[]`;
const ids=async(tx:postgres.TransactionSql,statement:string)=>(await tx.unsafe(statement) as unknown as {id:string}[]).map(row=>row.id);
type Plan={'Execution Time':number;Plan:{'Shared Hit Blocks':number;'Shared Read Blocks':number}};
const explained=async(tx:postgres.TransactionSql,statement:string)=>{
 const plan=((await tx.unsafe(`explain (analyze, buffers, format json) ${statement}`))[0] as unknown as {'QUERY PLAN':[Plan]})['QUERY PLAN'][0];
 return{ms:plan['Execution Time'],blocks:plan.Plan['Shared Hit Blocks']+plan.Plan['Shared Read Blocks']};
};

describe('11190 old and new history text at group scale (70 companies, 1,000 employments, 1,000 captured records)',()=>{
 it('gives the same ids for every shape of record, in both tenants, inside and outside the staged job',async()=>{
  expect(all).toHaveLength(4050);
  for(const tenantId of [f.b.tenantId,other.tenantId])for(const job of ['',stage]){
   await inTenant(tenantId,async tx=>{
    const label=`${tenantId===other.tenantId?'other':'first'} tenant${job?', inside the job':''}`;
    const together=(fn:string)=>ids(tx,`select x::text as id from app.${fn}(${list(all)}) x order by 1`);
    const single=(fn:string)=>ids(tx,`select s.id::text as id from unnest(${list(all)}) s(id) where exists(select 1 from app.${fn}(array[s.id])) order by 1`);
    const before=await together(OLD),after=await together(NOW);
    expect(after,label).toEqual(before);expect(await single(OLD),label).toEqual([...before].sort());expect(await single(NOW),label).toEqual([...before].sort());
   },job);
  }
  // Each shape decides something: how many of its run payslips the rule sets aside, in the first tenant.
  const kept=await inTenant(f.b.tenantId,tx=>tx.unsafe(`select s.shape,count(*)::int as n,count(*) filter(where x.id is null)::int as aside from app.t11190_shape s left join app.${NOW}(${list(all)}) x(id) on x.id=s.source_slip where s.tenant_id='${f.b.tenantId}'::uuid group by 1 order by 1`) as unknown as Promise<{shape:number;n:number;aside:number}[]>);
  console.info('EFFECTIVE_11190_SHAPES',JSON.stringify(kept));
  expect(kept.map(row=>row.shape)).toEqual(Array.from({length:SHAPES},(_,i)=>i));
  for(const row of kept)if([0,2,11,13,15].includes(row.shape)){
   // Set aside, except where the run names another Pay Cycle than the record.
   expect(row.aside,`shape ${row.shape}`).toBeGreaterThan(0);
  }else expect(row.aside,`shape ${row.shape}`).toBe(0);
  const odd=kept.find(row=>row.shape===15)!,even=kept.find(row=>row.shape===0)!;
  expect(odd.aside).toBeLessThan(odd.n);expect(even.aside).toBe(even.n);
 },CASE_TIMEOUT);

 const one=()=>all.slice(0,200);
 const STATEMENTS=(fn:string)=>({
  'every payslip':`select count(*)::int as n from app.${fn}(${list(all)}) x`,
  'one payslip':`select count(*)::int as n from app.${fn}(${list([all[0]])}) x`,
  '200 payslips, one at a time':`select count(*)::int as n from unnest(${list(one())}) s(id) where exists(select 1 from app.${fn}(array[s.id]))`,
  'payslip, employment and person':`select count(*)::int as n from app.${fn}(${list(all)}) x join payslip p on p.id=x join employment e on e.id=p.employment_id join person pe on pe.id=e.person_id`,
 });
 const measure=(statement:string,times:number)=>inTenant(f.b.tenantId,async tx=>{
  await tx.unsafe(statement);const ms:number[]=[];let blocks=0;
  for(let i=0;i<times;i++){const run=await explained(tx,statement);ms.push(run.ms);blocks=run.blocks;}
  return{ms:median(ms),blocks};
 });

 it('costs no more than a small margin over the old text when the tables are analyzed',async()=>{
  await analyzeOnly(TABLES);
  const {judgement}=await measureWithTimingRetake('11190',async()=>{
   const out:Record<string,{old:{ms:number;blocks:number};now:{ms:number;blocks:number}}>={};
   for(const name of Object.keys(STATEMENTS(OLD)) as (keyof ReturnType<typeof STATEMENTS>)[])out[name]={old:await measure(STATEMENTS(OLD)[name],5),now:await measure(STATEMENTS(NOW)[name],5)};
   console.info('EFFECTIVE_11190_TIMING',JSON.stringify({state:'analyzed',...out}));return out;
  },out=>{const slow=Object.entries(out).map(([name,run])=>ceilingBreach(name,run.old.ms,run.now.ms,1.25,10)).filter((line):line is string=>line!==null);return{deterministic:null,timing:slow.length?slow.join('; '):null};});
  expect(judgement.timing).toBeNull();
 },CASE_TIMEOUT);

 it('reads a few blocks for one payslip whatever has been analyzed',async()=>{
  for(const [state,tables] of [['only the payroll runs analyzed',['payroll_batch']],['nothing analyzed',[]]] as const){
   await analyzeOnly(tables);
   const name='200 payslips, one at a time',old=await measure(STATEMENTS(OLD)[name],1),now=await measure(STATEMENTS(NOW)[name],1);
   console.info('EFFECTIVE_11190_TIMING',JSON.stringify({state,old,now}));
   // About 12 blocks each, as with analyzed tables. A plan that reads the payslip table for each payslip asked cannot pass.
   expect(now.blocks/200,state).toBeLessThan(30);
  }
  await analyzeOnly(TABLES);
 },CASE_TIMEOUT);
});
