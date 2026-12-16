/** Access-primitive sweep Part 1.2 follow-up (migration 10010, docs/adr/2026-12-14-access-primitive-sweep.md, amended
 * 17 December 2026): the administration checks' cost measured as staging runs them, the bounds the sweep coordinator
 * set on 17 December 2026, and the 9660 bodies as the negative control.
 *
 * Roles as on staging: the reader is ai_hr_app (NOSUPERUSER, NOBYPASSRLS); the storage owner, which owns app_user, the
 * company tree tables, the epoch, admin_scope_serving and every SECURITY DEFINER function of the app schema, is a
 * NOSUPERUSER NOBYPASSRLS role made for the measurement inside its rolled-back transaction (as
 * test/agent-run-9540-policy-timing.test.ts does), so the forced RLS on company_organisation_mapping, _run,
 * _source_epoch and admin_scope_serving applies to the definers' reads as it does to ai_hr_owner's.
 *
 * Measured like the staging window of 17 December 2026: the employment read rule's two administration checks
 * (app.is_admin_for(company) OR app.can_admin_payroll_for(company)) over the tenant's employment rows (the 7210
 * fixture: 1,000 employments over 70 companies in a three-level tree), EXPLAIN ANALYZE, variants alternating in
 * rotating order, 13 rounds with the first dropped, the minimum kept; the memo emptied before each variant's first
 * statement, then a second statement (the memo as the first left it). Personas: the group administrator (hr_admin,
 * group-wide) and a company administrator with two leaf-company grants (as staging's largest tenant has). Per pair:
 * app.is_company_descendant against app.admin_scope_descendant over the same rows for one grant company.
 *
 * Bounds (no tolerance fitted to these numbers):
 *  - step off ('shadow'; 'legacy' installs the same bodies): installed <= 1.03x the previous bodies, both personas;
 *  - served ('precomputed', the tenant trusted): first statement < the previous bodies for the company administrator;
 *    the group administrator's grant never reaches the tree, so the served body plans as the previous one does: <= 1.03x;
 *  - per pair, served, memo warm: < the previous walk.
 * Negative control: 9660's bodies (one-call SQL bodies over PL/pgSQL workers, the served path's entry on every pair,
 * the owner policies through app.acting_as_owner()), restored in a rolled-back transaction from 9660's own source
 * (md5-pinned), break the step-off bound for both personas and are no cheaper than the previous bodies served.
 * COST_RESTRICTED_10010 prints every figure. Fictional data only. */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {createHash,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {owner} from './harness';
import {b,buildFixture,level2,teardownFixture} from './access-effective-company-fixture';

const STEP='admin_scope_memo';
const ROUNDS=13;
const HEX=[...'0123456789abcdef'].flatMap(a=>[...'0123456789abcdef'].map(c=>a+c));
const CLEAR_MEMO_SQL=`select ${HEX.map(h=>`set_config('app.admin_scope_memo_${h}','',true)`).join(',')}`;
const OWNER_QUAL="pg_catalog.pg_has_role(CURRENT_USER,(SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='public.app_user'::pg_catalog.regclass),'USAGE')";
const md5=(t:string)=>createHash('md5').update(t).digest('hex');
type Tx=Parameters<Parameters<typeof owner.client.begin>[0]>[0];
class RolledBack<T> extends Error{constructor(readonly value:T){super('rolled back');}}
async function rolledBack<T>(work:(tx:Tx)=>Promise<T>):Promise<T>{
 try{await owner.client.begin(async tx=>{throw new RolledBack(await work(tx));});}
 catch(e){if(e instanceof RolledBack)return e.value as T;throw e;}
 throw new Error('unreachable');
}
/** 9660's PL/pgSQL worker source for a function, from 9660's own file (md5 as 9660 pinned its _fast copies). */
function body9660(fn:'is_admin_for'|'can_admin_payroll_for'){
 const file=readFileSync('db/migrations/9660_access_admin_scope_fast_path.sql','utf8');
 const head=`CREATE FUNCTION app.${fn}_fast(p_company uuid) RETURNS boolean LANGUAGE plpgsql STABLE AS $$`;
 const at=file.indexOf(head);
 if(at<0||file.indexOf(head,at+1)>=0)throw new Error(`expected one ${head}`);
 const src=file.slice(at+head.length,file.indexOf('$$;',at+head.length));
 expect(md5(src),fn).toBe({is_admin_for:'3336b76663e2b939da58806a5ff6d0c1',can_admin_payroll_for:'dd549b8d9c569d459ea2e2daf50da32c'}[fn]);
 return src.replace('app.admin_scope_descendant_fast(','app.admin_scope_descendant(');
}

type Persona={name:'group administrator'|'company administrator';roles:string;grants:string};
type Figures={first:number;second:number};
type Phase={variants:Record<string,Record<Persona['name'],Figures>>;pair:{walk:number;first:number;second:number};installed:string};
let ids:string[]=[];
let personas:Persona[]=[];
let grantCompany='';

/** One rolled-back transaction: the step's mode (and the tenant's trust when served), 10010 as installed or 9660's
 * bodies and policies restored, the restricted owner, then every measurement as ai_hr_app. */
async function phase(state:'10010'|'9660',mode:'shadow'|'precomputed'):Promise<Phase>{
 return rolledBack(async tx=>{
  await tx`set local jit=off`;
  await tx`select app.payroll_read_access_set_mode(${STEP},${mode})`;
  if(mode==='precomputed')await tx`insert into payroll_read_access_tenant(tenant_id,step,trusted,last_compared_at) values(${b.tenantId}::uuid,${STEP},true,now())
   on conflict(tenant_id,step) do update set trusted=true,last_compared_at=now()`;
  const[installed]=await tx<{src:string}[]>`select prosrc as src from pg_proc where oid='app.is_admin_for(uuid)'::regprocedure`;
  let variants:Record<string,[string,string]>={previous:['app.is_admin_for_legacy','app.can_admin_payroll_for_legacy']};
  if(state==='10010'){
   variants={...variants,installed:['app.is_admin_for','app.can_admin_payroll_for']};
  }else{
   // 9660 as it was installed: the owner policies through app.acting_as_owner(), the one-call SQL bodies over their
   // PL/pgSQL workers (copies under other names), the served path's entry on every pair.
   await tx.unsafe(`ALTER POLICY admin_scope_serving_owner ON public.admin_scope_serving USING (app.acting_as_owner()) WITH CHECK (app.acting_as_owner())`);
   await tx.unsafe(`ALTER POLICY company_org_epoch_owner ON public.company_organisation_source_epoch USING (app.acting_as_owner()) WITH CHECK (app.acting_as_owner())`);
   for(const fn of ['is_admin_for','can_admin_payroll_for'] as const){
    await tx.unsafe(`CREATE FUNCTION app.cost9660_worker_${fn}(p_company uuid) RETURNS boolean LANGUAGE plpgsql STABLE AS $w$${body9660(fn)}$w$`);
    await tx.unsafe(`CREATE FUNCTION app.cost9660_${fn}(p_company uuid) RETURNS boolean LANGUAGE sql STABLE AS ' SELECT app.cost9660_worker_${fn}(p_company) '`);
   }
   variants={...variants,'9660':['app.cost9660_is_admin_for','app.cost9660_can_admin_payroll_for']};
  }
  // The storage owner as on staging: not a superuser, no BYPASSRLS.
  const role=`cost_owner_${randomUUID().replaceAll('-','').slice(0,12)}`;
  await tx.unsafe(`CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT`);
  await tx.unsafe(`GRANT USAGE ON SCHEMA public,app TO ${role}`);
  await tx.unsafe(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO ${role}`);
  for(const t of ['app_user','company','company_organisation_mapping','company_organisation_run','company_organisation_source_epoch','admin_scope_serving'])
   await tx.unsafe(`ALTER TABLE public.${t} OWNER TO ${role}`);
  const definers=await tx<{f:string}[]>`select p.oid::regprocedure::text as f from pg_proc p where p.pronamespace='app'::regnamespace and p.prosecdef`;
  for(const{f}of definers)await tx.unsafe(`ALTER FUNCTION ${f} OWNER TO ${role}`);
  for(const pair of Object.values(variants))for(const fn of pair)await tx.unsafe(`GRANT EXECUTE ON FUNCTION ${fn}(uuid) TO ai_hr_app`);
  const roles=await tx<{r:string;su:boolean;bypass:boolean}[]>`select rolname as r,rolsuper as su,rolbypassrls as bypass from pg_roles where rolname in (${role},'ai_hr_app') order by rolname='ai_hr_app'`;
  expect(roles.map(r=>({su:r.su,bypass:r.bypass}))).toEqual([{su:false,bypass:false},{su:false,bypass:false}]);
  const forced=await tx<{t:string;rls:boolean;force:boolean;owner:string}[]>`select c.relname as t,c.relrowsecurity as rls,c.relforcerowsecurity as force,pg_get_userbyid(c.relowner) as owner from pg_class c
   where c.oid in ('public.company_organisation_mapping'::regclass,'public.company_organisation_run'::regclass,'public.company_organisation_source_epoch'::regclass,'public.admin_scope_serving'::regclass) order by 1`;
  expect(forced.every(f=>f.rls&&f.force&&f.owner===role)).toBe(true);
  await tx`select set_config('app.tenant_id',${b.tenantId},true),set_config('app.user_id',${randomUUID()},true),set_config('app.agent_principal_id','',true)`;
  await tx`set local role ai_hr_app`;
  const time=async(expr:string,args:unknown[])=>{
   const rows=await tx.unsafe(`explain (analyze, format json) select count(*) filter (where ${expr}) from unnest($1::uuid[]) x`,args as never[]);
   return (rows[0] as unknown as {'QUERY PLAN':[{'Execution Time':number}]})['QUERY PLAN'][0]['Execution Time'];
  };
  const names=Object.keys(variants);
  const out:Phase['variants']=Object.fromEntries(names.map(n=>[n,{}]));
  for(const p of personas){
   await tx`select set_config('app.roles',${p.roles},true),set_config('app.grants',${p.grants},true)`;
   const t:Record<string,{first:number[];second:number[]}>=Object.fromEntries(names.map(n=>[n,{first:[],second:[]}]));
   for(let r=0;r<ROUNDS;r++){
    for(const n of [...names.slice(r%names.length),...names.slice(0,r%names.length)]){
     const[a,c]=variants[n];
     await tx.unsafe(CLEAR_MEMO_SQL);
     const first=await time(`${a}(x) OR ${c}(x)`,[`{${ids.join(',')}}`]);
     const second=await time(`${a}(x) OR ${c}(x)`,[`{${ids.join(',')}}`]);
     if(r>0){t[n].first.push(first);t[n].second.push(second);}
    }
   }
   for(const n of names)out[n][p.name]={first:Math.min(...t[n].first),second:Math.min(...t[n].second)};
  }
  // Per pair: the previous walk against the served path, one grant company, the company administrator's claims.
  const admin=personas.find(p=>p.name==='company administrator')!;
  await tx`select set_config('app.roles',${admin.roles},true),set_config('app.grants',${admin.grants},true)`;
  const pair={walk:[] as number[],first:[] as number[],second:[] as number[]};
  for(let r=0;r<ROUNDS;r++){
   const walk=async()=>{const w=await time('app.is_company_descendant(x,$2::uuid)',[`{${ids.join(',')}}`,grantCompany]);if(r>0)pair.walk.push(w);};
   const served=async()=>{
    await tx.unsafe(CLEAR_MEMO_SQL);
    const first=await time('app.admin_scope_descendant(x,$2::uuid)',[`{${ids.join(',')}}`,grantCompany]);
    const second=await time('app.admin_scope_descendant(x,$2::uuid)',[`{${ids.join(',')}}`,grantCompany]);
    if(r>0){pair.first.push(first);pair.second.push(second);}
   };
   if(r%2===0){await walk();await served();}else{await served();await walk();}
  }
  return{variants:out,pair:{walk:Math.min(...pair.walk),first:Math.min(...pair.first),second:Math.min(...pair.second)},installed:installed.src};
 });
}

beforeAll(async()=>{
 await buildFixture();
 ids=(await owner.client<{c:string}[]>`select company_id::text as c from employment where tenant_id=${b.tenantId}::uuid and employee_code ~ '^EQ[0-9]{5}$' order by id`).map(r=>r.c);
 // Two leaf companies (no children) in different subtrees, as staging's company administrator holds.
 const leaves=(await owner.client<{id:string}[]>`select c.id::text as id from company c where c.tenant_id=${b.tenantId}::uuid
  and not exists(select 1 from company k where k.parent_company_id=c.id) and c.id=any(${level2}::uuid[]) order by c.id`).map(r=>r.id);
 grantCompany=leaves[0];
 personas=[
  {name:'group administrator',roles:'hr_admin',grants:JSON.stringify([{role:'hr_admin',companyId:null}])},
  {name:'company administrator',roles:'employee,hr_admin',grants:JSON.stringify([{role:'employee',companyId:null},{role:'hr_admin',companyId:leaves[0]},{role:'hr_admin',companyId:leaves[leaves.length-1]}])},
 ];
},600_000);
afterAll(async()=>{await teardownFixture();});

describe('administration-scope checks as staging runs them (10010)',()=>{
 it('costs no more than the previous bodies with the step off, less served, and the 9660 bodies show the staging regression (COST_RESTRICTED_10010)',async()=>{
  expect(ids).toHaveLength(1000);
  expect(new Set(ids).size).toBe(70);
  const[previous]=await owner.client<{src:string}[]>`select prosrc as src from pg_proc where oid='app.is_admin_for_legacy(uuid)'::regprocedure`;
  const off=await phase('10010','shadow');
  const served=await phase('10010','precomputed');
  const off9660=await phase('9660','shadow');
  const served9660=await phase('9660','precomputed');
  // The bodies each mode installed: off, the previous ones byte for byte; served, the same with the served path's name.
  expect(off.installed).toBe(previous.src);
  expect(served.installed).toBe(previous.src.replace('app.is_company_descendant(p_company, g.company_id)','app.admin_scope_descendant(p_company, g.company_id)'));
  const ratio=(p:Phase,variant:string,persona:Persona['name'],which:keyof Figures='first')=>Math.round(p.variants[variant][persona][which]/p.variants.previous[persona][which]*1000)/1000;
  const ratios={
   off:{group:ratio(off,'installed','group administrator'),company:ratio(off,'installed','company administrator')},
   served:{group:ratio(served,'installed','group administrator'),company:ratio(served,'installed','company administrator'),
    companySecond:ratio(served,'installed','company administrator','second')},
   off9660:{group:ratio(off9660,'9660','group administrator'),company:ratio(off9660,'9660','company administrator')},
   served9660:{group:ratio(served9660,'9660','group administrator'),company:ratio(served9660,'9660','company administrator')},
  };
  console.log(`COST_RESTRICTED_10010 ${JSON.stringify({ratios,off,served,off9660,served9660:{...served9660,installed:undefined},
   rows:ids.length,companies:new Set(ids).size})}`.replaceAll(/"installed":"[^"]*"/g,'"installed":"…"'));
  // Step off: no more than 1.03x the previous bodies, both personas.
  expect(ratios.off.group).toBeLessThanOrEqual(1.03);
  expect(ratios.off.company).toBeLessThanOrEqual(1.03);
  // Served: cheaper for the company administrator; the group administrator's plan is the previous one.
  expect(ratios.served.company).toBeLessThan(1);
  expect(ratios.served.group).toBeLessThanOrEqual(1.03);
  // Per pair, served with the memo warm: cheaper than the previous walk.
  expect(served.pair.second).toBeLessThan(served.pair.walk);
  // Negative control: 9660's bodies break the step-off bound for both personas, and served are no cheaper.
  expect(ratios.off9660.group).toBeGreaterThan(1.03);
  expect(ratios.off9660.company).toBeGreaterThan(1.03);
  expect(ratios.served9660.company).toBeGreaterThanOrEqual(1);
 },1_200_000);
});
