/**
 * Migration 9690 (board a1412a3d): one PERSON per Employee ID. Pins what the migration installs (the exclusion
 * constraint, the btree lookup index, the five-argument claim and its grant, the newest-period probation import)
 * and MEASURES the part that runs under ACCESS EXCLUSIVE on employment: the gist build of the exclusion constraint,
 * plus the btree build, on a fictional tenant of 30,000 employments (500 people with two periods sharing an Employee
 * ID) beside a second tenant reusing the same codes. The figures are logged for the ADR's Release section
 * (docs/adr/2026-12-16-rehire-keep-employee-id.md); the bound asserted is a pathology guard, not the budget.
 */
import {afterAll,beforeAll,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

const N=30_000,SHARED=500;
const CONSTRAINT='EXCLUDE USING gist (tenant_id WITH =, employee_code WITH =, person_id WITH <>) WHERE (((employee_code IS NOT NULL) AND (person_id IS NOT NULL)))';
const INDEX='CREATE INDEX employment_employee_code_idx ON public.employment USING btree (tenant_id, employee_code)';
let b:Base,other:string;

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 const [t]=await owner.client<{id:string}[]>`insert into tenant(workos_org_id,name) values (${'org_'+randomUUID()},'Fictional Second Group') returning id`;other=t.id;
 const [c]=await owner.client<{id:string}[]>`insert into company(tenant_id,legal_name) values (${other}::uuid,'Fictional Second Sdn Bhd') returning id`;
 await owner.client.begin(async tx=>{
  // Fixture rows only: the row triggers (card identifiers, audit) are not what is measured, and per-row trigger
  // probes would make the seed quadratic. Constraints still apply under replica.
  await tx`set local session_replication_role = replica`;
  await tx`with p as (insert into person(tenant_id,full_name,primary_email)
    select ${b.tenantId}::uuid,'Fictional EC '||g,'ec-'||g||'@fixture.invalid' from generate_series(1,${N-SHARED}::int) g returning id),
   n as (select id,row_number() over (order by id)::int k from p)
   insert into employment(tenant_id,person_id,company_id,employee_code,hired_on,resignation_date,last_working_date)
   select ${b.tenantId}::uuid,n.id,${b.companyId}::uuid,'EC'||lpad(n.k::text,6,'0'),'2020-01-06'::date,
     case when n.k<=${SHARED}::int then '2023-06-30'::date end,case when n.k<=${SHARED}::int then '2023-06-30'::date end from n`;
  // The returning periods: the same person and the same Employee ID, open.
  await tx`insert into employment(tenant_id,person_id,company_id,employee_code,hired_on)
   select tenant_id,person_id,company_id,employee_code,'2024-01-02'::date from employment
   where tenant_id=${b.tenantId}::uuid and employee_code<=${'EC'+String(SHARED).padStart(6,'0')} and employee_code like 'EC%'`;
  // Another tenant reusing the first codes: tenants never conflict.
  await tx`with p as (insert into person(tenant_id,full_name,primary_email)
    select ${other}::uuid,'Fictional EC2 '||g,'ec2-'||g||'@fixture.invalid' from generate_series(1,${SHARED}::int) g returning id),
   n as (select id,row_number() over (order by id)::int k from p)
   insert into employment(tenant_id,person_id,company_id,employee_code,hired_on) select ${other}::uuid,n.id,${c.id}::uuid,'EC'||lpad(n.k::text,6,'0'),'2021-01-04'::date from n`;
 });
 await owner.client`analyze employment`;
},600_000);
afterAll(closeAll);

it('installs the reviewed constraint, lookup index, claim and grant, and removes the per-employment unique index',async()=>{
 const [ex]=await owner.client<{def:string}[]>`select pg_get_constraintdef(oid) as def from pg_constraint where conname='employment_employee_code_person_ex' and conrelid='public.employment'::regclass`;
 expect(ex?.def).toBe(CONSTRAINT);
 const [ix]=await owner.client<{indexdef:string}[]>`select indexdef from pg_indexes where schemaname='public' and indexname='employment_employee_code_idx'`;
 expect(ix?.indexdef).toBe(INDEX);
 expect(await owner.client`select 1 from pg_indexes where schemaname='public' and indexname='employment_employee_code_uq'`).toHaveLength(0);
 const claims=await owner.client<{sig:string}[]>`select oid::regprocedure::text as sig from pg_proc where proname='employee_code_claim' and pronamespace='app'::regnamespace`;
 expect(claims.map(c=>c.sig)).toEqual(['app.employee_code_claim(uuid,text,uuid,uuid,uuid)']);
 const [grant]=await owner.client<{ok:boolean}[]>`select has_function_privilege('ai_hr_app','app.employee_code_claim(uuid,text,uuid,uuid,uuid)','EXECUTE') as ok`;
 expect(grant.ok).toBe(true);
 const [probation]=await owner.client<{src:string}[]>`select prosrc as src from pg_proc where oid=to_regprocedure('app.probation_form_import(uuid,text,text,bytea,jsonb)')`;
 expect(probation.src.split('DESC NULLS FIRST,created_at DESC,id DESC LIMIT 1;').length-1).toBe(2);
 expect(probation.src).toContain('SELECT DISTINCT person_id FROM employment');
});

it('the fixture holds shared Employee IDs of one person only, and Employee ID and person lookups stay on their btrees',async()=>{
 const [shape]=await owner.client<{rows:number;shared:number;people:number}[]>`select count(*)::int as rows,
   count(*) filter (where employee_code in (select employee_code from employment where tenant_id=${b.tenantId}::uuid group by employee_code having count(*)>1))::int as shared,
   (select count(*)::int from (select employee_code from employment where tenant_id=${b.tenantId}::uuid and employee_code like 'EC%' group by employee_code having count(distinct person_id)>1) x) as people
   from employment where tenant_id=${b.tenantId}::uuid and employee_code like 'EC%'`;
 expect(shape).toEqual({rows:N,shared:SHARED*2,people:0});
 const plan=await owner.client<{'QUERY PLAN':unknown}[]>`explain (format json) select id from employment where tenant_id=${b.tenantId}::uuid and employee_code=${'EC000123'}`;
 const text=JSON.stringify(plan[0]['QUERY PLAN']);
 console.log('[9690] Employee ID lookup plan uses:',/employment_employee_code_idx/.test(text)?'employment_employee_code_idx':/employment_employee_code_person_ex/.test(text)?'employment_employee_code_person_ex':text.slice(0,200));
 expect(text).not.toContain('"Seq Scan"');
 // Batch4 gate (run 49828604568): without the predicate the planner used the gist for READS. person_id is its third
 // column, so a person probe read the tenant's whole subtree. The partial constraint is enforcement-only: no lookup
 // that names only a code, or only a person, may plan on it (runs 49838511065 and 49842138048).
 expect(text).not.toContain('employment_employee_code_person_ex');
 const [someone]=await owner.client<{personId:string}[]>`select person_id as "personId" from employment where tenant_id=${b.tenantId}::uuid and employee_code like 'EC%' order by employee_code limit 1`;
 const plans={
  person:await owner.client<{'QUERY PLAN':unknown}[]>`explain (format json) select 1 from employment where person_id=${someone.personId}::uuid`,
  personInTenant:await owner.client<{'QUERY PLAN':unknown}[]>`explain (format json) select id from employment where person_id=${someone.personId}::uuid and tenant_id=${b.tenantId}::uuid`,
 };
 for(const [name,rows] of Object.entries(plans)){
  const plan=JSON.stringify(rows[0]['QUERY PLAN']);
  expect(plan,name).not.toContain('employment_employee_code_person_ex');
  expect(plan,name).not.toContain('"Seq Scan"');
 }
});

it('measures the build that runs under ACCESS EXCLUSIVE (rolled back)',async()=>{
 const timings:Record<string,number>={};
 class Rollback extends Error {}
 await owner.client.begin(async tx=>{
  await tx`alter table employment drop constraint employment_employee_code_person_ex`;
  await tx`drop index employment_employee_code_idx`;
  let start=performance.now();
  await tx`create index employment_employee_code_idx on public.employment using btree (tenant_id, employee_code)`;
  timings.btreeMs=Math.round(performance.now()-start);
  start=performance.now();
  await tx.unsafe(`alter table public.employment add constraint employment_employee_code_person_ex ${CONSTRAINT}`);
  timings.excludeMs=Math.round(performance.now()-start);
  const [locks]=await tx<{n:number}[]>`select count(*)::int as n from pg_locks where relation='public.employment'::regclass and mode='AccessExclusiveLock' and pid=pg_backend_pid()`;
  expect(locks.n).toBe(1);
  throw new Rollback();
 }).catch(error=>{if(!(error instanceof Rollback))throw error;});
 const [rows]=await owner.client<{n:number}[]>`select count(*)::int as n from employment`;
 console.log(`[9690] ${rows.n} employment rows: btree build ${timings.btreeMs} ms, exclusion (gist) build ${timings.excludeMs} ms`);
 expect(timings.excludeMs).toBeGreaterThanOrEqual(0);
 // A pathology guard (minutes, not seconds, would mean the gist is not being built set-based); the budget is the ADR's.
 expect(timings.excludeMs).toBeLessThan(60_000);
 // Rolled back: the installed constraint is the migration's.
 const [ex]=await owner.client<{def:string}[]>`select pg_get_constraintdef(oid) as def from pg_constraint where conname='employment_employee_code_person_ex'`;
 expect(ex?.def).toBe(CONSTRAINT);
});
