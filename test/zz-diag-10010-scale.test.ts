/** Diagnostic only (never on the candidate branch): the 9660 cost test's 5,000-company first calls for a root grant
 * (1,000 companies each asked once, served, so every call is a pair's first: the walk plus the memo's bookkeeping),
 * the previous body against 10010's served body (the previous SQL text, the served path renamed in) and 9660's served
 * shape (a one-call SQL body over a PL/pgSQL worker whose source is 9660's, md5-pinned), 30 iterations of best-of-5,
 * rotated, in one job; plus each shape's call path counted. */
import {afterAll,beforeAll,expect,it} from 'vitest';
import {createHash,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import postgres from 'postgres';
import {owner} from './harness';
import {b,buildFixture,teardownFixture} from './access-effective-company-fixture';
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
function worker9660(){
 const file=readFileSync('db/migrations/9660_access_admin_scope_fast_path.sql','utf8');
 const head='CREATE FUNCTION app.is_admin_for_fast(p_company uuid) RETURNS boolean LANGUAGE plpgsql STABLE AS $$';
 const at=file.indexOf(head);
 const src=file.slice(at+head.length,file.indexOf('$$;',at+head.length));
 expect(createHash('md5').update(src).digest('hex')).toBe('3336b76663e2b939da58806a5ff6d0c1');
 return src.replace('app.admin_scope_descendant_fast(','app.admin_scope_descendant(');
}
const scaleTenant=randomUUID();
let root='';let calls:string[]=[];
beforeAll(async()=>{
 await buildFixture();
 await owner.client`insert into tenant(id,workos_org_id,name) values(${scaleTenant}::uuid,${'fixture_scale_'+scaleTenant},'Fictional scale tenant diag')`;
 const[r]=await owner.client<{id:string}[]>`insert into company(tenant_id,legal_name) values(${scaleTenant}::uuid,'Fictional Scale Root Bhd') returning id::text as id`;
 root=r.id;
 const groups=(await owner.client<{id:string}[]>`insert into company(tenant_id,legal_name,parent_company_id)
  select ${scaleTenant}::uuid,'Fictional Scale Group '||g||' Sdn Bhd',${root}::uuid from generate_series(1,50) g returning id::text as id`).map(x=>x.id);
 await owner.client`insert into company(tenant_id,legal_name,parent_company_id) select ${scaleTenant}::uuid,'Fictional Scale Company '||g||' Sdn Bhd',(${groups}::uuid[])[1+g%50] from generate_series(1,4949) g`;
 await owner.client`analyze company`;
 calls=(await owner.client<{id:string}[]>`select id::text as id from company where tenant_id=${scaleTenant}::uuid order by md5(id::text) limit 1000`).map(x=>x.id);
},600_000);
afterAll(async()=>{await teardownFixture();});
it('diagnoses the 5,000-company first calls (DIAG_10010_SCALE)',async()=>{
 const[src]=await owner.client<{prev:string}[]>`select prosrc as prev from pg_proc where oid='app.is_admin_for_legacy(uuid)'::regprocedure`;
 const worker=worker9660();
 const through=(process.env.DIAG_THROUGH??'replanned') as 'direct'|'replanned';
 const variants=['previous','10010 served','9660 served'] as const;
 const loop=`do $loop$ declare t0 timestamptz; v int:=0; r uuid; begin
   perform ${CLEAR_MEMO_SQL}; t0:=clock_timestamp();
   foreach r in array '{${calls.join(',')}}'::uuid[] loop if ${through==='direct'?'app.is_admin_for(r)':'app.zz_diag_caller(r)'} then v:=v+1; end if; end loop;
   perform set_config('aihr.loop_ms',extract(epoch from clock_timestamp()-t0)::text,true),set_config('aihr.loop_visible',v::text,true); end $loop$`;
 const prepare=async(tx:Tx,v:typeof variants[number])=>{
  await tx.unsafe(`CREATE FUNCTION app.zz_diag_caller(p uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $c$ SELECT app.is_admin_for(p) $c$`);
  await tx.unsafe('GRANT EXECUTE ON FUNCTION app.zz_diag_caller(uuid) TO ai_hr_app');
  if(v==='previous'){await tx.unsafe(`CREATE OR REPLACE FUNCTION app.is_admin_for(p_company uuid) RETURNS boolean LANGUAGE sql STABLE AS $v$${src.prev}$v$`);return;}
  await tx`select app.payroll_read_access_set_mode(${STEP},'precomputed')`;
  await tx`insert into payroll_read_access_tenant(tenant_id,step,trusted,last_compared_at) values(${scaleTenant}::uuid,${STEP},true,now()) on conflict(tenant_id,step) do update set trusted=true,last_compared_at=now()`;
  if(v==='9660 served'){
   await tx.unsafe(`CREATE FUNCTION app.zz_diag_worker(p_company uuid) RETURNS boolean LANGUAGE plpgsql STABLE AS $w$${worker}$w$`);
   await tx.unsafe('GRANT EXECUTE ON FUNCTION app.zz_diag_worker(uuid) TO ai_hr_app');
   await tx.unsafe(`CREATE OR REPLACE FUNCTION app.is_admin_for(p_company uuid) RETURNS boolean LANGUAGE sql STABLE AS ' SELECT app.zz_diag_worker(p_company) '`);
  }
 };
 const claims=async(tx:Tx)=>{
  await tx`select set_config('app.tenant_id',${scaleTenant},true),set_config('app.user_id',${b.adminUserId},true),set_config('app.roles','hr_admin',true),
   set_config('app.grants',${JSON.stringify([{role:'hr_admin',companyId:root}])},true),set_config('app.agent_principal_id','',true),set_config('jit','off',true)`;
 };
 const measure=(v:typeof variants[number])=>rolledBack(async tx=>{
  await prepare(tx,v);await claims(tx);await tx`set local role ai_hr_app`;
  await tx.unsafe(loop);await tx.unsafe(loop);
  const[x]=await tx<{ms:string;visible:string}[]>`select current_setting('aihr.loop_ms') as ms,current_setting('aihr.loop_visible') as visible`;
  return{ms:Number(x.ms)*1000,visible:Number(x.visible)};
 });
 for(const v of variants)expect((await measure(v)).visible,v).toBe(1000);
 const iterations=Number(process.env.DIAG_ITERATIONS??30);
 const series:Record<string,number[]>=Object.fromEntries(variants.map(n=>[n,[]]));
 for(let i=0;i<iterations;i++){
  const best:Record<string,number>={};
  for(let round=0;round<5;round++){
   const k=(i+round)%variants.length;
   for(const n of [...variants.slice(k),...variants.slice(0,k)]){const m=await measure(n);best[n]=Math.min(best[n]??Infinity,m.ms);}
  }
  for(const n of variants)series[n].push(Math.round(best[n]*1000)/1000);
 }
 const paths=Object.fromEntries(await Promise.all(variants.map(async v=>[v,await rolledBack(async tx=>{
  await prepare(tx,v);await tx`set local track_functions='all'`;await claims(tx);await tx`set local role ai_hr_app`;
  const snap=async()=>({
   f:Object.fromEntries((await tx<{f:string;n:string}[]>`select funcname as f,calls::text as n from pg_stat_xact_user_functions where schemaname='app'`).map(r=>[r.f,Number(r.n)])) as Record<string,number>,
   t:Object.fromEntries((await tx<{t:string;n:string}[]>`select relname as t,(seq_scan+coalesce(idx_scan,0))::text as n from pg_stat_xact_user_tables where schemaname='public'`).map(r=>[r.t,Number(r.n)])) as Record<string,number>,
  });
  const a=await snap();await tx.unsafe(loop);const z=await snap();
  const d=(x:Record<string,number>,y:Record<string,number>)=>Object.fromEntries(Object.keys(y).map(k=>[k,y[k]-(x[k]??0)]).filter(([,n])=>n!==0));
  return{calls:d(a.f,z.f),scans:d(a.t,z.t)};
 })])));
 const q=(xs:number[],p:number)=>xs[Math.min(xs.length-1,Math.floor(p*(xs.length-1)))];
 const ratio=(n:string)=>series[n].map((x,i)=>x/series.previous[i]).sort((a,c)=>a-c);
 const stats=Object.fromEntries(variants.map(n=>{const xs=[...series[n]].sort((a,c)=>a-c);return[n,{min:xs[0],median:q(xs,0.5),max:xs[xs.length-1]}];}));
 const ratios=Object.fromEntries(['10010 served','9660 served'].map(n=>{const r=ratio(n);return[n,{min:r[0],p25:q(r,0.25),median:q(r,0.5),p75:q(r,0.75),max:r[r.length-1],over115:r.filter(x=>x>1.15).length}];}));
 console.log(`DIAG_10010_SCALE ${JSON.stringify({through,iterations,stats,ratios,paths,series})}`);
},3_600_000);
