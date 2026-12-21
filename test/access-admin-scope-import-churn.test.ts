/**
 * Migration 10010: sizing measurement, reported, not gated (integrator decision, 17 December 2026).
 * docs/adr/2026-12-14-access-primitive-sweep.md, 17 December amendment ("Hard precondition").
 *
 * Until 20 December 2026 a synchronous employee import wrote one statement per row, so it left 4 organisation source
 * epoch versions per hire in one transaction. It now saves its rows in groups (core/employee-import-set.ts), so a
 * 1,000-hire file leaves a handful; test/employee-import-set-writes.test.ts asserts that count. This logs the served path's per-call reads (the
 * serve decision with its epoch sub-read, and the epoch row by key) in that tenant:
 * - from another connection while the import's transaction is still open (its versions cannot be pruned yet), every
 *   5 seconds, with the largest reading kept;
 * - right after a committed 1,000-hire import, before any vacuum (first read, which may prune the page, and second);
 * - again after a manual VACUUM.
 * It sized the writer rewrite that production `precomputed` waits for, and now reports its effect. The only assertions
 * are that the import happened and the reads were measured.
 */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {commitEmployeeImport} from '../core/import';
import {todayInKualaLumpur} from '../lib/hr-date';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

const STEP='admin_scope_memo';
const HIRES=1000;
let b:Base;
const day=(o:number)=>new Date(Date.parse(todayInKualaLumpur()+'T00:00:00Z')+o*86400000).toISOString().slice(0,10);
const row=(i:number)=>({full_name:`Fictional churn hire ${i}`,email:`churn${i}@import-churn.test`,employee_code:`CHURN${String(i).padStart(5,'0')}`,
 department:'Finance',hired_on:day(-100),employment_type:'full_time',basic_salary:'4200',ic_number:`9001010${String(10000+i).slice(-5)}`});
beforeAll(async()=>{await migrateTestDb();await resetDb();b=await seedBase();},600_000);
afterAll(async()=>{await owner.client`select app.payroll_read_access_set_mode(${STEP},'legacy')`;await closeAll();});

/** One served call's two reads, in shared buffers, as the tables' owner (as the served path's definer reads them). */
async function reads(){
 return owner.client.begin(async tx=>{
  await tx`select set_config('app.tenant_id',${b.tenantId},true)`;
  const[o]=await tx<{owner:string}[]>`select tableowner as owner from pg_tables where schemaname='public' and tablename='admin_scope_serving'`;
  await tx.unsafe(`set local role "${o.owner}"`);
  const plan=async(q:string)=>{
   const[r]=await tx.unsafe(`explain (analyze,buffers,format json) ${q}`) as unknown as {'QUERY PLAN':[{Plan:Record<string,number>}]}[];
   return r['QUERY PLAN'][0].Plan['Shared Hit Blocks']+r['QUERY PLAN'][0].Plan['Shared Read Blocks'];
  };
  const serve=`select true,(select e.revision from public.company_organisation_source_epoch e where e.tenant_id=s.tenant_id) from public.admin_scope_serving s where s.tenant_id=app.current_tenant_id() and s.mode='precomputed' and s.trusted and s.last_compared_at>now()-interval '2 days'`;
  const epoch=`select e.revision from public.company_organisation_source_epoch e where e.tenant_id=app.current_tenant_id()`;
  return{serveFirst:await plan(serve),serve:await plan(serve),epochFirst:await plan(epoch),epoch:await plan(epoch)};
 });
}
const stats=async()=>(await owner.client<{dead:string;upd:string;hot:string;vacuumed:string|null}[]>`select n_dead_tup::text as dead,n_tup_upd::text as upd,n_tup_hot_upd::text as hot,
 greatest(last_vacuum,last_autovacuum)::text as vacuumed from pg_stat_user_tables where relid='public.company_organisation_source_epoch'::regclass`)[0];
const revision=async()=>Number((await owner.client<{r:string}[]>`select coalesce((select revision from company_organisation_source_epoch where tenant_id=${b.tenantId}::uuid),0)::text as r`)[0].r);

describe('10010 sizing: served per-call reads after a 1,000-hire synchronous import (reported, not gated)',()=>{
 it('logs the reads before and after a vacuum',async()=>{
  await owner.client`select app.payroll_read_access_set_mode(${STEP},'precomputed')`;
  await owner.client`insert into payroll_read_access_tenant(tenant_id,step,trusted,last_compared_at) values(${b.tenantId}::uuid,${STEP},true,now())
   on conflict(tenant_id,step) do update set trusted=true,last_compared_at=now()`;
  await owner.client.unsafe('vacuum public.company_organisation_source_epoch, public.admin_scope_serving');
  const clean=await reads();
  const before=await revision();
  const started=Date.now();
  let done=false;
  const importing=commitEmployeeImport(adminCtx(b),{companyId:b.companyId,records:Array.from({length:HIRES},(_,i)=>row(i))}).finally(()=>{done=true;});
  const during:Awaited<ReturnType<typeof reads>>[]=[];
  while(!done){
   await Promise.race([importing.catch(()=>undefined),new Promise(r=>setTimeout(r,5000))]);
   if(!done)during.push(await reads());
  }
  const result=await importing;
  const importMs=Date.now()-started;
  const duringImport=during.length?Object.fromEntries(Object.keys(during[0]).map(k=>[k,Math.max(...during.map(d=>d[k as keyof typeof d]))])):null;
  expect(result.imported).toBe(HIRES);
  const versions=await revision()-before;
  const afterImport=await reads();
  const statsAfterImport=await stats();
  await owner.client.unsafe('vacuum public.company_organisation_source_epoch, public.admin_scope_serving');
  const afterVacuum=await reads();
  console.log(`[import-churn-10010] ${JSON.stringify({hires:HIRES,importMs,versions,clean,duringImport,duringSamples:during.length,afterImport,statsAfterImport,afterVacuum})}`);
  for(const r of [clean,afterImport,afterVacuum])for(const n of Object.values(r))expect(Number.isFinite(n)).toBe(true);
 },900_000);
});
