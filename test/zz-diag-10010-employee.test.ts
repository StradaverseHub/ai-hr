/** Diagnostic only (never on the candidate branch): the 9660 cost test's employee persona, is_admin_for, called directly
 * from a PL/pgSQL loop, 280 calls, as that test measures it; 30 iterations of best-of-5, the variants rotated within
 * each round. Also the call path counted deterministically (track_functions, scans) for the employee served. */
import {afterAll,beforeAll,expect,it} from 'vitest';
import postgres from 'postgres';
import {owner} from './harness';
import {actors,b,buildFixture,teardownFixture} from './access-effective-company-fixture';
import type {SessionContext} from '../db/client';
type Tx=postgres.TransactionSql;
const STEP='admin_scope_memo';
const HEX=[...'0123456789abcdef'].flatMap(a=>[...'0123456789abcdef'].map(c=>a+c));
const CLEAR_MEMO_SQL=HEX.map(h=>`set_config('app.admin_scope_memo_${h}','',true)`).join(',');
class RollBack extends Error{}
async function rolledBack<T>(work:(tx:Tx)=>Promise<T>):Promise<T>{
 let out:T|undefined;
 await owner.client.begin(async tx=>{out=await work(tx);throw new RollBack();}).catch((e:unknown)=>{if(!(e instanceof RollBack))throw e;});
 return out as T;
}
async function claims(tx:Tx,ctx:SessionContext){
 await tx`select set_config('app.tenant_id',${ctx.tenantId},true),set_config('app.user_id',${ctx.userId??''},true),set_config('app.roles',${(ctx.roles??[]).join(',')},true),
  set_config('app.grants',${JSON.stringify(ctx.grants??[])},true),set_config('app.agent_principal_id',${ctx.agent?.principalId??''},true),set_config('jit','off',true)`;
}
let allB:string[]=[];
beforeAll(async()=>{await buildFixture();allB=(await owner.client<{id:string}[]>`select id::text as id from company where tenant_id=${b.tenantId}::uuid order by id`).map(r=>r.id);},600_000);
afterAll(async()=>{await teardownFixture();});
it('diagnoses the employee served path (DIAG_10010_EMPLOYEE)',async()=>{
 const calls=[...allB,...allB,...allB,...allB];
 const[src]=await owner.client<{prev:string}[]>`select prosrc as prev from pg_proc where oid='app.is_admin_for_legacy(uuid)'::regprocedure`;
 const prevDdl=`CREATE OR REPLACE FUNCTION app.is_admin_for(p_company uuid) RETURNS boolean LANGUAGE sql STABLE AS $v$${src.prev}$v$`;
 const variants:Record<string,{ddl:string;served:boolean;ddlAfter?:boolean}>={
  previous:{ddl:prevDdl,served:false},
  installed:{ddl:'',served:false},
  'installed served':{ddl:'',served:true},
  'subLink served':{ddl:`CREATE OR REPLACE FUNCTION app.is_admin_for(p_company uuid) RETURNS boolean LANGUAGE sql STABLE AS $v$${src.prev.replace('app.is_company_descendant(','app.admin_scope_descendant(')}$v$`,served:true},
  // The step served, then the previous body put back under the name: what serving costs a body that never reaches it.
  'previous served':{ddl:prevDdl,served:true,ddlAfter:true},
 };
 const loop=`do $loop$ declare t0 timestamptz; v int:=0; r uuid; begin
   perform ${CLEAR_MEMO_SQL}; t0:=clock_timestamp();
   foreach r in array '{${calls.join(',')}}'::uuid[] loop if app.is_admin_for(r) then v:=v+1; end if; end loop;
   perform set_config('aihr.loop_ms',extract(epoch from clock_timestamp()-t0)::text,true); end $loop$`;
 const serve=async(tx:Tx)=>{
  await tx`select app.payroll_read_access_set_mode(${STEP},'precomputed')`;
  await tx`insert into payroll_read_access_tenant(tenant_id,step,trusted,last_compared_at) values(${b.tenantId}::uuid,${STEP},true,now()) on conflict(tenant_id,step) do update set trusted=true,last_compared_at=now()`;
 };
 const measure=(name:string)=>rolledBack(async tx=>{
  const v=variants[name];
  if(v.ddl&&!v.ddlAfter)await tx.unsafe(v.ddl);
  if(v.served)await serve(tx);
  if(v.ddl&&v.ddlAfter)await tx.unsafe(v.ddl);
  const[body]=await tx<{src:string}[]>`select prosrc as src from pg_proc where oid='app.is_admin_for(uuid)'::regprocedure`;
  await claims(tx,actors['employee']);
  await tx`set local role ai_hr_app`;
  await tx.unsafe(loop);await tx.unsafe(loop);
  const[x]=await tx<{ms:string}[]>`select current_setting('aihr.loop_ms') as ms`;
  return{ms:Number(x.ms)*1000,src:body.src};
 });
 const names=Object.keys(variants);
 // The bodies: installed served and subLink served run the same text; the others the previous text.
 const bodies:Record<string,string>={};
 for(const n of names)bodies[n]=(await measure(n)).src;
 expect(bodies['installed served']).toBe(bodies['subLink served']);
 expect(bodies['installed']).toBe(bodies['previous']);
 expect(bodies['previous served']).toBe(bodies['previous']);
 const iterations=Number(process.env.DIAG_ITERATIONS??30);
 const series:Record<string,number[]>=Object.fromEntries(names.map(n=>[n,[]]));
 for(let i=0;i<iterations;i++){
  const best:Record<string,number>={};
  for(let round=0;round<5;round++){
   const k=(i+round)%names.length;
   for(const n of [...names.slice(k),...names.slice(0,k)]){const m=await measure(n);best[n]=Math.min(best[n]??Infinity,m.ms);}
  }
  for(const n of names)series[n].push(Math.round(best[n]*1000)/1000);
 }
 // The call path, counted: the employee's grants never reach the tree, so served calls nothing past the previous body.
 const counted=await rolledBack(async tx=>{
  await tx`set local track_functions='all'`;
  await serve(tx);
  await claims(tx,actors['employee']);
  await tx`set local role ai_hr_app`;
  const fnCalls=async()=>Object.fromEntries((await tx<{f:string;n:string}[]>`select funcname as f,calls::text as n from pg_stat_xact_user_functions where schemaname='app'`).map(r=>[r.f,Number(r.n)]));
  const scans=async()=>Object.fromEntries((await tx<{t:string;n:string}[]>`select relname as t,(seq_scan+coalesce(idx_scan,0))::text as n from pg_stat_xact_user_tables where relname in ('company','company_organisation_mapping','company_organisation_run','company_organisation_source_epoch','admin_scope_serving')`).map(r=>[r.t,Number(r.n)]));
  const f0=await fnCalls(),s0=await scans();
  await tx.unsafe(loop);
  const f1=await fnCalls(),s1=await scans();
  const delta=(a:Record<string,number>,z:Record<string,number>)=>Object.fromEntries(Object.keys(z).map(k=>[k,z[k]-(a[k]??0)]).filter(([,n])=>n!==0));
  return{functions:delta(f0,f1),scans:delta(s0,s1)};
 });
 const q=(xs:number[],p:number)=>xs[Math.min(xs.length-1,Math.floor(p*(xs.length-1)))];
 const stats=Object.fromEntries(names.map(n=>{const xs=[...series[n]].sort((a,c)=>a-c);return[n,{min:xs[0],p25:q(xs,0.25),median:q(xs,0.5),p75:q(xs,0.75),max:xs[xs.length-1]}];}));
 const prev=series.previous;
 const overBound=Object.fromEntries(names.map(n=>[n,series[n].filter((x,i)=>x>Math.max(prev[i]*1.15,prev[i]+0.3)).length]));
 console.log(`DIAG_10010_EMPLOYEE ${JSON.stringify({iterations,stats,overBound,series,counted})}`);
},3_600_000);
