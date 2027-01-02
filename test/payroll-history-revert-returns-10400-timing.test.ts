/**
 * Migration 10400 read cost at group scale (docs/SCALE-AND-RELEASE-RULES.md, ADR 0181 rule 2).
 *
 * 10400 adds one primary-key probe of app.payroll_history_native_return to the two statements that decide which payslips
 * count: app.payroll_history_effective_ids (6695, reached from the payslip rule) and
 * app.payroll_history_ineffective_compute (7490, the commit-time upkeep). On the 70-company / 1,000-employment payroll
 * fixture (4,000 payslips), with 1,000 captured records of two revisions each and half of them returned to their run, the
 * old text (read from the 6695 and 7490 files) and the installed text are each run with EXPLAIN ANALYZE, JIT off, over
 * every payslip of the tenant and over one payslip, beside the joins the payroll pages make (payslip, employment, person).
 * The answers are checked against independent counts: old and new differ by exactly the returned records, and with no
 * record returned they are the same rows. Fictional data only; everything is rolled back or belongs to the test database.
 * Every measurement is printed as one HISTORY_RETURN_TIMING_10400 line.
 */
import {readFileSync} from 'node:fs';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {closeAll,owner} from './harness';
import {buildPayrollReadFixture,median,type PayrollReadFixture} from './helpers/payroll-read-access';
import {ceilingBreach,measureWithTimingRetake} from './helpers/timing-retake';

const CASE_TIMEOUT=900_000,CAPTURED=1000,RETURNED=500;
const body=(file:string,fn:string)=>{
 const found=readFileSync(file,'utf8').match(new RegExp(`FUNCTION app\\.${fn}\\([\\s\\S]*?AS \\$\\$([\\s\\S]*?)\\$\\$;`));
 if(!found)throw new Error(`${fn} not found in ${file}`);
 return found[1];
};
let f:PayrollReadFixture,all:string[],one:string;

beforeAll(async()=>{
 f=await buildPayrollReadFixture();
 // The same signatures and properties as the installed functions, holding the text 10400 replaced.
 await owner.client.unsafe(`create or replace function app.t10400_old_effective_ids(p_ids uuid[]) returns setof uuid language sql stable as $old$${body('db/migrations/6695_payroll_history_stage_boundary.sql','payroll_history_effective_ids')}$old$`);
 await owner.client.unsafe(`create or replace function app.t10400_old_compute(p_tenant uuid,p_ids uuid[]) returns table(payslip_id uuid,reason text) language sql stable security definer set search_path=pg_catalog,public,app,pg_temp as $old$${body('db/migrations/7490_payroll_read_history_filter.sql','payroll_history_ineffective_compute')}$old$`);
 // One captured record per employment: its 2026-11 payslip is the run's own, its 2026-08 payslip stands in for the kept
 // copy. Written with triggers off, as the payroll fixture itself is; the text under test only reads these rows.
 await owner.client.begin(async tx=>{
  await tx`set local session_replication_role = replica`;
  await tx`create temporary table picked on commit drop as
   select n.employment_id,n.batch_id as source_batch,n.id as source_slip,c.id as copy_slip,c.batch_id as copy_batch,nb.company_id,
    gen_random_uuid() as record_id,gen_random_uuid() as first_id,gen_random_uuid() as last_id,gen_random_uuid() as attempt_id,row_number() over(order by n.id) as n
   from payslip n join payroll_batch nb on nb.id=n.batch_id and nb.pay_period='2026-11'
   join payslip c on c.employment_id=n.employment_id and c.tenant_id=n.tenant_id join payroll_batch cb on cb.id=c.batch_id and cb.pay_period='2026-08'
   where n.tenant_id=${f.b.tenantId}::uuid order by n.id limit ${CAPTURED}`;
  await tx`insert into payroll_history_import_record(id,tenant_id,company_id,employment_id,period,cycle_id) select record_id,${f.b.tenantId}::uuid,company_id,employment_id,'2026-11',gen_random_uuid() from picked`;
  await tx`insert into payroll_history_import_snapshot(id,tenant_id,record_id,value_hash,"values") select copy_slip,${f.b.tenantId}::uuid,record_id,repeat('0',64),'{}'::jsonb from picked`;
  await tx`insert into app.payroll_history_native_capture(snapshot_id,tenant_id,record_id,attempt_id,baseline_batch_id,source_batch_id,source_employment_id,source_payslip_id,source_version,source_hash,created_by)
   select copy_slip,${f.b.tenantId}::uuid,record_id,attempt_id,copy_batch,source_batch,employment_id,source_slip,1,repeat('0',64),${f.b.adminUserId}::uuid from picked`;
  // The adopted revision carries the source proof the rule compares; without it a run's payslip is never set aside.
  await tx`insert into payroll_history_import_revision(id,tenant_id,record_id,ordinal,attempt_id,snapshot_id,kind,cycle_name,native_source)
   select p.first_id,${f.b.tenantId}::uuid,p.record_id,1,p.attempt_id,p.copy_slip,'adopted','Fictional monthly',app.payroll_history_native_proof(c)
   from picked p join app.payroll_history_native_capture c on c.record_id=p.record_id`;
  await tx`insert into payroll_history_import_revision(id,tenant_id,record_id,ordinal,attempt_id,snapshot_id,previous_revision_id,kind,cycle_name) select last_id,${f.b.tenantId}::uuid,record_id,2,attempt_id,copy_slip,first_id,'revert','Fictional monthly' from picked`;
  await tx`insert into app.payroll_history_native_return(revision_id,tenant_id,run_id) select last_id,${f.b.tenantId}::uuid,source_batch from picked where n<=${RETURNED}`;
 });
 await owner.client.unsafe('analyze public.payslip, public.payroll_history_import_record, public.payroll_history_import_snapshot, public.payroll_history_import_revision, app.payroll_history_native_capture, app.payroll_history_native_return');
 all=(await owner.client<{id:string}[]>`select id::text as id from payslip where tenant_id=${f.b.tenantId}::uuid order by id`).map(row=>row.id);
 one=(await owner.client<{id:string}[]>`select source_payslip_id::text as id from app.payroll_history_native_capture where tenant_id=${f.b.tenantId}::uuid order by 1 limit 1`)[0].id;
},CASE_TIMEOUT);
afterAll(async()=>{
 try{await owner.client.unsafe('drop function if exists app.t10400_old_effective_ids(uuid[]); drop function if exists app.t10400_old_compute(uuid,uuid[])');}finally{await closeAll();}
});

/** Runs in a transaction naming the tenant, as the payslip rule does, rolled back after. */
async function inTenant<T>(work:(tx:{unsafe:typeof owner.client.unsafe})=>Promise<T>):Promise<T>{
 const stop=new Error('roll back');let out:T;
 try{await owner.client.begin(async tx=>{await tx`select set_config('app.tenant_id',${f.b.tenantId},true),set_config('jit','off',true)`;out=await work(tx as never);throw stop;});}catch(error){if(error!==stop)throw error;}
 return out!;
}
const list=(ids:string[])=>`'{${ids.join(',')}}'::uuid[]`;
const STATEMENTS=(old:boolean)=>({
 'effective, every payslip':`select count(*)::int as n from ${old?'app.t10400_old_effective_ids':'app.payroll_history_effective_ids'}(${list(all)}) x`,
 'effective, one payslip':`select count(*)::int as n from ${old?'app.t10400_old_effective_ids':'app.payroll_history_effective_ids'}(${list([one])}) x`,
 'effective, payslip / employment / person':`select count(*)::int as n from ${old?'app.t10400_old_effective_ids':'app.payroll_history_effective_ids'}(${list(all)}) x join payslip p on p.id=x join employment e on e.id=p.employment_id join person pe on pe.id=e.person_id`,
 'compute, every payslip':`select count(*)::int as n from ${old?'app.t10400_old_compute':'app.payroll_history_ineffective_compute'}('${f.b.tenantId}'::uuid,${list(all)})`,
});
/** The median of five runs of each text, taken in turns: what slows the runner for a while slows both, not only the one measured last. */
async function executionMs(texts:{old:string;now:string}):Promise<{old:number;now:number}>{
 return inTenant(async tx=>{
  const runs={old:[] as number[],now:[] as number[]},names=['old','now'] as const;
  for(const name of names)await tx.unsafe(texts[name]);
  for(let i=0;i<5;i++)for(const name of i%2?[...names].reverse():names){
   const rows=await tx.unsafe(`explain (analyze, buffers, format json) ${texts[name]}`) as unknown as Record<string,unknown>[];
   runs[name].push((rows[0]['QUERY PLAN'] as [{'Execution Time':number}])[0]['Execution Time']);
  }
  return{old:median(runs.old),now:median(runs.now)};
 });
}
const hidden=(statement:string)=>inTenant(async tx=>(await tx.unsafe(statement) as unknown as {id:string}[]).map(row=>row.id));

describe('10400 old and new history text at group scale (70 companies, 1,000 employments, 1,000 captured records)',()=>{
 it('differs from the old answer by exactly the returned records, and not at all when none is returned',async()=>{
  expect(all.length).toBeGreaterThanOrEqual(CAPTURED*4);
  const missing=(fn:string)=>`select p.id::text as id from payslip p where p.tenant_id='${f.b.tenantId}'::uuid and p.id not in (select x from ${fn}(${list(all)}) x where x is not null) order by 1`;
  const picked=await owner.client<{source:string;copy:string;returned:boolean}[]>`select c.source_payslip_id::text as source,c.snapshot_id::text as copy,
   exists(select 1 from app.payroll_history_native_return n join payroll_history_import_revision r on r.id=n.revision_id where r.record_id=c.record_id) as returned
   from app.payroll_history_native_capture c where c.tenant_id=${f.b.tenantId}::uuid`;
  expect(picked).toHaveLength(CAPTURED);expect(picked.filter(row=>row.returned)).toHaveLength(RETURNED);
  // Old: every captured run payslip is set aside. New: a returned record sets its kept copy aside instead.
  expect(await hidden(missing('app.t10400_old_effective_ids'))).toEqual(picked.map(row=>row.source).sort());
  const now=picked.map(row=>row.returned?row.copy:row.source).sort();
  expect(await hidden(missing('app.payroll_history_effective_ids'))).toEqual(now);
  // The stored upkeep's text gives the same set, with the same reasons as before.
  const computed=await inTenant(async tx=>await tx.unsafe(`select payslip_id::text as id,reason from app.payroll_history_ineffective_compute('${f.b.tenantId}'::uuid,${list(all)}) order by 1`) as unknown as {id:string;reason:string}[]);
  expect(computed.map(row=>row.id)).toEqual(now);
  expect(computed.filter(row=>row.reason==='superseded_snapshot')).toHaveLength(RETURNED);expect(computed.filter(row=>row.reason==='native_replaced')).toHaveLength(CAPTURED-RETURNED);
  // With nothing returned the installed text answers as the old one did, for both functions.
  const without=await inTenant(async tx=>{
   await tx.unsafe('delete from app.payroll_history_native_return');
   const read=async(statement:string)=>(await tx.unsafe(statement) as unknown as {id:string}[]).map(row=>row.id);
   return{effective:[await read(missing('app.t10400_old_effective_ids')),await read(missing('app.payroll_history_effective_ids'))],
    compute:[await read(`select payslip_id::text||reason as id from app.t10400_old_compute('${f.b.tenantId}'::uuid,${list(all)}) order by 1`),await read(`select payslip_id::text||reason as id from app.payroll_history_ineffective_compute('${f.b.tenantId}'::uuid,${list(all)}) order by 1`)]};});
  expect(without.effective[1]).toEqual(without.effective[0]);expect(without.compute[1]).toEqual(without.compute[0]);expect(without.compute[0]).toHaveLength(CAPTURED);
 },CASE_TIMEOUT);

 it('costs no more than a small margin over the old text',async()=>{
  const {judgement}=await measureWithTimingRetake('10400',async()=>{
   const out:Record<string,{old:number;now:number}>={};
   for(const name of Object.keys(STATEMENTS(true)) as (keyof ReturnType<typeof STATEMENTS>)[])out[name]=await executionMs({old:STATEMENTS(true)[name],now:STATEMENTS(false)[name]});
   console.info('HISTORY_RETURN_TIMING_10400',JSON.stringify(out));return out;
  },out=>{const slow=Object.entries(out).map(([name,ms])=>ceilingBreach(name,ms.old,ms.now,1.25,10)).filter((line):line is string=>line!==null);return{deterministic:null,timing:slow.length?slow.join('; '):null};});
  expect(judgement.timing).toBeNull();
 },CASE_TIMEOUT);
});
