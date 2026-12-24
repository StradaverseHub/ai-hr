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
 * rotating order, 7 rounds a measurement with the first dropped, the minimum kept; the memo emptied before each
 * variant's first
 * statement, then a second statement (the memo as the first left it). Personas: the group administrator (hr_admin,
 * group-wide) and a company administrator with two leaf-company grants (as staging's largest tenant has). Per pair:
 * app.is_company_descendant against app.admin_scope_descendant over the same rows for one grant company.
 *
 * Bounds (no tolerance fitted to these numbers):
 *  - step off ('shadow'; 'legacy' installs the same bodies): installed <= 1.03x the previous bodies, both personas;
 *  - served ('precomputed', the tenant trusted): first statement < the previous bodies for the company administrator;
 *    the group administrator's grant never reaches the tree, so the served body plans as the previous one does: <= 1.03x;
 *  - per pair, served, memo warm: < the previous walk;
 *  - served, a statement whose pairs the memo holds scans none of the walk's relations (company,
 *    company_organisation_mapping, company_organisation_run; pg_stat_xact_user_tables), the first statement does, and a
 *    memo that keeps nothing scans on the later one too;
 *  - served, later calls through a re-planned caller (a SQL function with a setting, planned again per call): < the
 *    previous bodies through the same caller, for the company administrator.
 * Each 10010 phase is measured MEASUREMENTS times, always, whatever the timings are, and every variant keeps its minimum
 * over all the rounds (pooled below); the bounds are asserted once, on the pooled figures. Nothing stops early on a pass or
 * measures again on a miss. The variants' order goes on from one measurement to the next: every variant takes every
 * position, in both directions, so none always follows the same one. COST_RESTRICTED_10010 also prints each
 * measurement's own ratios.
 * Negative control: 9660's bodies (one-call SQL bodies over PL/pgSQL workers, the served path's entry on every pair,
 * the owner policies through app.acting_as_owner()), restored in a rolled-back transaction from 9660's own source
 * (md5-pinned). Their timing is logged; the assertion is their call path, counted (one PL/pgSQL worker call per row,
 * the served path entered and the policy function called with the step off), against 10010's (none of these).
 * COST_RESTRICTED_10010 prints every figure. Fictional data only. */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {createHash,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import postgres from 'postgres';
import {owner} from './harness';
import {b,buildFixture,level2,teardownFixture} from './access-effective-company-fixture';

const STEP='admin_scope_memo';
/** Rounds a measurement, the first dropped: three measurements keep 18, in three separate stretches of the run (the test
 * kept 12 in one stretch until 24 December 2026). */
const ROUNDS=7;
const HEX=[...'0123456789abcdef'].flatMap(a=>[...'0123456789abcdef'].map(c=>a+c));
const CLEAR_MEMO_SQL=`select ${HEX.map(h=>`set_config('app.admin_scope_memo_${h}','',true)`).join(',')}`;
const OWNER_QUAL="pg_catalog.pg_has_role(CURRENT_USER,(SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='public.app_user'::pg_catalog.regclass),'USAGE')";
const md5=(t:string)=>createHash('md5').update(t).digest('hex');
type Tx=postgres.TransactionSql;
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

/** repeat: how many times the persona's statement asks about every row. The group administrator's statement costs about
 * 3 ms over 1,000 rows, where run-to-run noise is a few per cent of it; asked ten times over it costs about 30 ms, so
 * the bound measures the bodies rather than the timer. The company administrator's costs about 170 ms as it is. */
type Persona={name:'group administrator'|'company administrator';roles:string;grants:string;repeat:number};
type Figures={first:number;second:number};
type Touches={first:number;later:number;unkeptLater:number;unkeptFirst:number;rows:number;
 overCap:{rows:number;prefixes:Record<string,number>;first:number;later:number;unkeptFirst:number;unkeptLater:number};
 forced:{first:number;later:number;unkeptFirst:number;unkeptLater:number}};
/** One statement's call path, counted (track_functions, pg_stat_xact_user_tables): calls of the functions named, and
 * scans of the serve decision's tables, per persona, the memo emptied first. */
type Path={calls:Record<string,number>;servingScans:number};
type Phase={variants:Record<string,Record<Persona['name'],Figures>>;pair:{walk:number;first:number;second:number};installed:string;touches?:Touches;path:Record<string,Record<Persona['name'],Path>>};
/** Functions whose calls show what a statement pays for the step: the served path's entry, the policy function, 9660's
 * PL/pgSQL workers (as copied below). */
const PATH_FUNCTIONS=['admin_scope_descendant','acting_as_owner','cost9660_worker_is_admin_for','cost9660_worker_can_admin_payroll_for'];
/** The walk's relations: a memo hit reads none of them. */
const WALK_RELATIONS=['company','company_organisation_mapping','company_organisation_run'];
/** Scans of the walk's relations so far in this transaction (pg_stat_xact_user_tables: sequential and index scans). */
const WALK_SCANS_SQL=`select coalesce(sum(seq_scan+coalesce(idx_scan,0)),0)::bigint::text as n from pg_stat_xact_user_tables where schemaname='public' and relname in (${WALK_RELATIONS.map(r=>`'${r}'`).join(',')})`;
/** A caller that is never inlined and whose executor is rebuilt on every call (a SQL function with a setting), so a SQL
 * body under it is planned again on every call, as under the SQL callers in function-authority.json. */
const replannedCaller=(name:string,a:string,c:string)=>`CREATE FUNCTION app.${name}(p uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $c$ SELECT ${a}(p) OR ${c}(p) $c$`;
/** What `variant` costs against `base` in a phase, to three decimals. */
const ratio=(p:Phase,variant:string,persona:Persona['name'],which:keyof Figures='first',base='previous')=>
 Math.round(p.variants[variant][persona][which]/p.variants[base][persona][which]*1000)/1000;
/** How often each 10010 phase is measured. Fixed: never a function of what was measured. */
const MEASUREMENTS=3;
let ids:string[]=[];
let personas:Persona[]=[];
let grantCompany='';
/** Five companies of this file only (the shared fixture is unchanged), whose ids share the prefix 'ab' by choice, not by
 * draw: siblings of the first granted leaf, so the company administrator asks two pairs for each, ten in one memo
 * setting, past its seven. Every run therefore measures rows that really overflow the memo (the over-cap check). */
const OVERFLOW_IDS=[1,2,3,4,5].map(n=>`ab000000-0000-4000-8000-${String(n).padStart(12,'0')}`);

/** One rolled-back transaction: the step's mode (and the tenant's trust when served), 10010 as installed or 9660's
 * bodies and policies restored, the restricted owner, then every measurement as ai_hr_app. */
async function phase(state:'10010'|'9660',mode:'shadow'|'precomputed',measurement=0):Promise<Phase>{
 return rolledBack(async tx=>{
  await tx`set local jit=off`;
  await tx`select app.payroll_read_access_set_mode(${STEP},${mode})`;
  if(mode==='precomputed')await tx`insert into payroll_read_access_tenant(tenant_id,step,trusted,last_compared_at) values(${b.tenantId}::uuid,${STEP},true,now())
   on conflict(tenant_id,step) do update set trusted=true,last_compared_at=now()`;
  const[installed]=await tx<{src:string}[]>`select prosrc as src from pg_proc where oid='app.is_admin_for(uuid)'::regprocedure`;
  // Each variant: the expression measured per row, and the functions ai_hr_app must be able to execute for it.
  type V={expr:string;fns:string[]};
  const both=(a:string,c:string):V=>({expr:`${a}(x) OR ${c}(x)`,fns:[a,c]});
  let variants:Record<string,V>={previous:both('app.is_admin_for_legacy','app.can_admin_payroll_for_legacy')};
  if(state==='10010'){
   // Also through the re-planned caller: the previous bodies, and the bodies the mode installed.
   await tx.unsafe(replannedCaller('zz_cost_replanned_previous','app.is_admin_for_legacy','app.can_admin_payroll_for_legacy'));
   await tx.unsafe(replannedCaller('zz_cost_replanned_installed','app.is_admin_for','app.can_admin_payroll_for'));
   variants={...variants,installed:both('app.is_admin_for','app.can_admin_payroll_for'),
    'previous replanned':{expr:'app.zz_cost_replanned_previous(x)',fns:['app.zz_cost_replanned_previous','app.is_admin_for_legacy','app.can_admin_payroll_for_legacy']},
    'installed replanned':{expr:'app.zz_cost_replanned_installed(x)',fns:['app.zz_cost_replanned_installed','app.is_admin_for','app.can_admin_payroll_for']}};
  }else{
   // 9660 as it was installed: the owner policies through app.acting_as_owner(), the one-call SQL bodies over their
   // PL/pgSQL workers (copies under other names), the served path's entry on every pair.
   await tx.unsafe(`ALTER POLICY admin_scope_serving_owner ON public.admin_scope_serving USING (app.acting_as_owner()) WITH CHECK (app.acting_as_owner())`);
   await tx.unsafe(`ALTER POLICY company_org_epoch_owner ON public.company_organisation_source_epoch USING (app.acting_as_owner()) WITH CHECK (app.acting_as_owner())`);
   for(const fn of ['is_admin_for','can_admin_payroll_for'] as const){
    await tx.unsafe(`CREATE FUNCTION app.cost9660_worker_${fn}(p_company uuid) RETURNS boolean LANGUAGE plpgsql STABLE AS $w$${body9660(fn)}$w$`);
    await tx.unsafe(`CREATE FUNCTION app.cost9660_${fn}(p_company uuid) RETURNS boolean LANGUAGE sql STABLE AS ' SELECT app.cost9660_worker_${fn}(p_company) '`);
   }
   variants={...variants,'9660':both('app.cost9660_is_admin_for','app.cost9660_can_admin_payroll_for')};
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
  for(const v of Object.values(variants))for(const fn of v.fns)await tx.unsafe(`GRANT EXECUTE ON FUNCTION ${fn}(uuid) TO ai_hr_app`);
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
  const out=Object.fromEntries(names.map(n=>[n,{}])) as Phase['variants'];
  for(const p of personas){
   await tx`select set_config('app.roles',${p.roles},true),set_config('app.grants',${p.grants},true)`;
   const t:Record<string,{first:number[];second:number[]}>=Object.fromEntries(names.map(n=>[n,{first:[],second:[]}]));
   const rows=`{${Array.from({length:p.repeat},()=>ids.join(',')).join(',')}}`;
   for(let r=0;r<ROUNDS;r++){
    // The order rotates by one each round, and turns round after each full rotation, counted across the measurements.
    const k=measurement*(ROUNDS-1)+r,at=k%names.length,order=[...names.slice(at),...names.slice(0,at)];
    if(Math.floor(k/names.length)%2===1)order.reverse();
    for(const n of order){
     const{expr}=variants[n];
     await tx.unsafe(CLEAR_MEMO_SQL);
     const first=await time(expr,[rows]);
     const second=await time(expr,[rows]);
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
  // Served, the memo is what saves the walk: deterministically, a statement whose pairs the memo already holds scans
  // none of the walk's relations. The company administrator's checks over the rows: the first statement walks (scans),
  // the second reads every answer back (no scan). Control: with a memo that keeps nothing, the second scans again.
  // 9660's memo (unchanged by 10010, byte for byte) keeps a company's answers in the transaction-local setting named by
  // the first two hex digits of the company's id, and adds no pair to a setting already past 512 characters: seven pairs
  // fit, the eighth is never kept and walks on every statement, by design. The fixture's company ids are random
  // (gen_random_uuid), and the company administrator asks two pairs per company, so whenever four or more of the 70
  // companies share their first two hex digits (about one run in twenty) a pair of theirs walks again on the later
  // statement (run 49976528766: later 288). So the rows are split by that rule, fixed in advance:
  //  * in the cap (the company shares its prefix with at most two others, at most six pairs): the later statement scans
  //    nothing, exactly as before, and the memo that keeps nothing scans on the same rows;
  //  * over the cap (any others): the later statement scans no more than the memo that keeps nothing does on the same
  //    rows, that is, no more than the previous walk. Every row, both groups, is also in the timing bounds above.
  //  * so that the over-cap check never passes vacuously, the same holds every run on OVERFLOW_IDS, five companies
  //    whose ids share 'ab' by choice: there the later statement must walk again (the cap is real) and less than
  //    the memo that keeps nothing.
  let touches:Touches|undefined;
  if(state==='10010'&&mode==='precomputed'){
   const perPrefix=new Map<string,Set<string>>();
   for(const id of ids){const k=id.slice(0,2);if(!perPrefix.has(k))perPrefix.set(k,new Set());perPrefix.get(k)!.add(id);}
   const inCap=ids.filter(id=>perPrefix.get(id.slice(0,2))!.size<=3);
   const overCap=ids.filter(id=>perPrefix.get(id.slice(0,2))!.size>3);
   const overCapPrefixes=Object.fromEntries([...perPrefix].filter(([,c])=>c.size>3).map(([k,c])=>[k,c.size]));
   expect(inCap.length+overCap.length).toBe(ids.length);
   expect(inCap.length).toBeGreaterThan(500);
   const scans=async()=>Number((await tx.unsafe(WALK_SCANS_SQL))[0].n);
   const firstAndLater=async(rows:string[])=>{
    if(rows.length===0)return{first:0,later:0};
    const statement=()=>tx.unsafe(`select count(*) filter (where ${variants.installed.expr}) from unnest($1::uuid[]) x`,[`{${rows.join(',')}}`] as never[]);
    await tx.unsafe(CLEAR_MEMO_SQL);
    const s0=await scans();await statement();const s1=await scans();await statement();const s2=await scans();
    return{first:s1-s0,later:s2-s1};
   };
   const kept=await firstAndLater(inCap);
   const keptOver=await firstAndLater(overCap);
   const keptForced=await firstAndLater(OVERFLOW_IDS);
   // The memo that keeps nothing: app.admin_scope_descendant without its one memo write (as the 9660 test's control).
   await tx`reset role`;
   const[{def}]=await tx<{def:string}[]>`select pg_get_functiondef('app.admin_scope_descendant(uuid,uuid)'::regprocedure) as def`;
   const memoSet="   PERFORM set_config(bucket,memo||p_child::text||'>'||p_ancestor::text||'='||CASE WHEN answer THEN '1' ELSE '0' END||';',true);\n";
   expect(def.split(memoSet)).toHaveLength(2);
   await tx.unsafe(def.replace(memoSet,''));
   await tx`set local role ai_hr_app`;
   const unkept=await firstAndLater(inCap);
   const unkeptOver=await firstAndLater(overCap);
   const unkeptForced=await firstAndLater(OVERFLOW_IDS);
   // Within the first statement too, a pair asked again is read back: the rows hold far fewer distinct pairs.
   expect(unkept.first).toBeGreaterThan(kept.first);
   // Over the cap: no more scans than the memo that keeps nothing (the previous walk), on the later statement and in all.
   expect(keptOver.later).toBeLessThanOrEqual(unkeptOver.later);
   expect(keptOver.first+keptOver.later).toBeLessThanOrEqual(unkeptOver.first+unkeptOver.later);
   // Over the cap, every run (the five 'ab' companies, ten pairs in one setting): the pairs past the seventh are not kept,
   // so the later statement walks again, but only for them, and never more than the memo that keeps nothing.
   expect(keptForced.later).toBeGreaterThan(0);
   expect(keptForced.later).toBeLessThan(unkeptForced.later);
   expect(keptForced.first+keptForced.later).toBeLessThanOrEqual(unkeptForced.first+unkeptForced.later);
   touches={first:kept.first,later:kept.later,unkeptLater:unkept.later,unkeptFirst:unkept.first,rows:inCap.length,
    overCap:{rows:overCap.length,prefixes:overCapPrefixes,first:keptOver.first,later:keptOver.later,unkeptFirst:unkeptOver.first,unkeptLater:unkeptOver.later},
    forced:{first:keptForced.first,later:keptForced.later,unkeptFirst:unkeptForced.first,unkeptLater:unkeptForced.later}};
  }
  // The call path of the bodies measured (10010 as installed, or 9660's), counted; after every timing, so the counting
  // costs no measurement.
  await tx`reset role`;
  await tx`set local track_functions='all'`;
  await tx`set local role ai_hr_app`;
  const path:Phase['path']={};
  for(const n of names.filter(x=>!x.endsWith('replanned'))){
   path[n]={} as Phase['path'][string];
   for(const p of personas){
    await tx`select set_config('app.roles',${p.roles},true),set_config('app.grants',${p.grants},true)`;
    await tx.unsafe(CLEAR_MEMO_SQL);
    const snap=async()=>{
     const f=await tx<{f:string;n:string}[]>`select funcname as f,calls::text as n from pg_stat_xact_user_functions where schemaname='app' and funcname=any(${PATH_FUNCTIONS})`;
     const[t]=await tx<{n:string}[]>`select coalesce(sum(seq_scan+coalesce(idx_scan,0)),0)::bigint::text as n from pg_stat_xact_user_tables where schemaname='public' and relname in ('admin_scope_serving','company_organisation_source_epoch')`;
     return{calls:Object.fromEntries(f.map(r=>[r.f,Number(r.n)])) as Record<string,number>,scans:Number(t.n)};
    };
    const before=await snap();
    await tx.unsafe(`select count(*) filter (where ${variants[n].expr}) from unnest($1::uuid[]) x`,[`{${ids.join(',')}}`] as never[]);
    const after=await snap();
    path[n][p.name]={calls:Object.fromEntries(PATH_FUNCTIONS.map(f=>[f,(after.calls[f]??0)-(before.calls[f]??0)])),servingScans:after.scans-before.scans};
   }
  }
  return{variants:out,pair:{walk:Math.min(...pair.walk),first:Math.min(...pair.first),second:Math.min(...pair.second)},installed:installed.src,touches,path};
 });
}

/** A 10010 phase, measured MEASUREMENTS times and pooled: each figure is its minimum over every round of every
 * measurement, for both sides of every ratio, never the best ratio of several. The counted figures are the first's. */
async function pooled(mode:'shadow'|'precomputed'):Promise<{p:Phase;each:{group:number;company:number}[]}>{
 const measured:Phase[]=[];
 for(let m=0;m<MEASUREMENTS;m++)measured.push(await phase('10010',mode,m));
 const each=measured.map(p=>({group:ratio(p,'installed','group administrator'),company:ratio(p,'installed','company administrator')}));
 const[p,...others]=measured;
 for(const other of others){
  expect(other.installed).toBe(p.installed);
  for(const[n,byPersona]of Object.entries(p.variants))for(const persona of personas){
   const f=byPersona[persona.name],g=other.variants[n][persona.name];
   f.first=Math.min(f.first,g.first);f.second=Math.min(f.second,g.second);
  }
  for(const k of ['walk','first','second'] as const)p.pair[k]=Math.min(p.pair[k],other.pair[k]);
 }
 return{p,each};
}

beforeAll(async()=>{
 await buildFixture();
 ids=(await owner.client<{c:string}[]>`select company_id::text as c from employment where tenant_id=${b.tenantId}::uuid and employee_code ~ '^EQ[0-9]{5}$' order by id`).map(r=>r.c);
 // Two leaf companies (no children) in different subtrees, as staging's company administrator holds.
 const leaves=(await owner.client<{id:string}[]>`select c.id::text as id from company c where c.tenant_id=${b.tenantId}::uuid
  and not exists(select 1 from company k where k.parent_company_id=c.id) and c.id=any(${level2}::uuid[]) order by c.id`).map(r=>r.id);
 grantCompany=leaves[0];
 await owner.client`insert into company(id,tenant_id,legal_name,parent_company_id)
  select x.id,${b.tenantId}::uuid,'Fictional overflow '||x.k||' Sdn Bhd',(select c.parent_company_id from company c where c.id=${grantCompany}::uuid)
  from unnest(${OVERFLOW_IDS}::uuid[]) with ordinality x(id,k)`;
 expect((await owner.client`select count(*)::int as n from company where tenant_id=${b.tenantId}::uuid and id=any(${OVERFLOW_IDS}::uuid[]) and parent_company_id is not null`)[0].n).toBe(5);
 personas=[
  {name:'group administrator',roles:'hr_admin',grants:JSON.stringify([{role:'hr_admin',companyId:null}]),repeat:10},
  {name:'company administrator',roles:'employee,hr_admin',grants:JSON.stringify([{role:'employee',companyId:null},{role:'hr_admin',companyId:leaves[0]},{role:'hr_admin',companyId:leaves[leaves.length-1]}]),repeat:1},
 ];
},600_000);
afterAll(async()=>{await teardownFixture();});

describe('administration-scope checks as staging runs them (10010)',()=>{
 it('costs no more than the previous bodies with the step off, less served, and the 9660 bodies show the staging regression (COST_RESTRICTED_10010)',async()=>{
  expect(ids).toHaveLength(1000);
  expect(new Set(ids).size).toBe(70);
  const[previous]=await owner.client<{src:string}[]>`select prosrc as src from pg_proc where oid='app.is_admin_for_legacy(uuid)'::regprocedure`;
  const{p:off,each:offEach}=await pooled('shadow');
  const{p:served,each:servedEach}=await pooled('precomputed');
  const off9660=await phase('9660','shadow');
  const served9660=await phase('9660','precomputed');
  // The bodies each mode installed: off, the previous ones byte for byte; served, the same with the served path's name.
  expect(off.installed).toBe(previous.src);
  expect(served.installed).toBe(previous.src.replace('app.is_company_descendant(p_company, g.company_id)','app.admin_scope_descendant(p_company, g.company_id)'));
  const ratios={
   off:{group:ratio(off,'installed','group administrator'),company:ratio(off,'installed','company administrator')},
   served:{group:ratio(served,'installed','group administrator'),company:ratio(served,'installed','company administrator'),
    companySecond:ratio(served,'installed','company administrator','second')},
   // Through the re-planned caller, each against the previous bodies through the same caller.
   replanned:Object.fromEntries((['off','served'] as const).flatMap(m=>(['group administrator','company administrator'] as const).flatMap(persona=>(['first','second'] as const).map(which=>{
    return[`${m}|${persona}|${which}`,ratio(m==='off'?off:served,'installed replanned',persona,which,'previous replanned')];
   })))),
   off9660:{group:ratio(off9660,'9660','group administrator'),company:ratio(off9660,'9660','company administrator')},
   served9660:{group:ratio(served9660,'9660','group administrator'),company:ratio(served9660,'9660','company administrator')},
  };
  console.log(`COST_RESTRICTED_10010 ${JSON.stringify({ratios,each:{off:offEach,served:servedEach},off,served,off9660,served9660:{...served9660,installed:undefined},
   rows:ids.length,companies:new Set(ids).size})}`.replaceAll(/"installed":"[^"]*"/g,'"installed":"…"'));
  // Step off: no more than 1.03x the previous bodies, both personas.
  expect(ratios.off.group).toBeLessThanOrEqual(1.03);
  expect(ratios.off.company).toBeLessThanOrEqual(1.03);
  // Served: cheaper for the company administrator. The group administrator's grant never reaches the tree, so served
  // runs the previous body's plan and there is no walk to save: a strict win is impossible there, and the bound is the
  // step-off no-regression bound (integrator's ruling, 17 December 2026).
  expect(ratios.served.company).toBeLessThan(1);
  expect(ratios.served.group).toBeLessThanOrEqual(1.03);
  // Served, the memo skips the walk (deterministic): the company administrator's later statement scans none of the
  // walk's relations; the first does; a memo that keeps nothing scans on the later statement too.
  expect(served.touches!.first).toBeGreaterThan(0);
  expect(served.touches!.later).toBe(0);
  expect(served.touches!.unkeptLater).toBeGreaterThan(0);
  // Served, later calls through the re-planned caller: strictly cheaper than the previous bodies through it. This
  // replaces the 9660 bound of 0.6x on that path (a timing proxy for "a memo hit skips the walk", now asserted above):
  // 9660's PL/pgSQL worker met 0.6x there but cost about 10% on the read rule, which is what screens pay.
  expect(ratios.replanned['served|company administrator|second']).toBeLessThan(1);
  // Per pair, served with the memo warm: cheaper than the previous walk.
  expect(served.pair.second).toBeLessThan(served.pair.walk);
  // Negative control, deterministic: 9660's bodies pay for the step on the paths staging measured, 10010's do not.
  // (Their timing ratios are logged above. On Actions they measured 1.06 and 0.98 for the company administrator with
  // the step off in two runs, so a timing bound there decides on the runner, not on the bodies: integrator's ruling,
  // 17 December 2026, measurement made deterministic, as the memo counter is.)
  // (app.acting_as_owner() is also the policy of company_organisation_mapping and _run, which the walk reads: both
  // bodies pay that, so each is compared with the previous bodies' count in the same phase.)
  const G='group administrator',C='company administrator';
  //  - Step off, 10010: exactly the previous bodies' path, for both personas.
  for(const persona of [G,C] as const)expect(off.path.installed[persona],`10010 off · ${persona}`).toEqual(off.path.previous[persona]);
  expect(off.path.previous[C].calls.admin_scope_descendant).toBe(0);
  expect(off.path.previous[C].servingScans).toBe(0);
  //  - Step off, 9660: one PL/pgSQL worker call per row checked (1,000 rows; the payroll check runs only where the first
  //    is false), the group administrator's regression; and every one of the company administrator's pairs enters the
  //    served path and reads the serve decision (no row qualifies with the step off, so the policy is not evaluated).
  for(const persona of [G,C] as const)expect(off9660.path['9660'][persona].calls.cost9660_worker_is_admin_for,persona).toBe(ids.length);
  expect(off9660.path['9660'][C].calls.admin_scope_descendant).toBeGreaterThan(0);
  expect(off9660.path['9660'][C].servingScans).toBe(off9660.path['9660'][C].calls.admin_scope_descendant);
  //  - Served, both enter the served path for the same pairs, so their walks match; 9660 also calls the policy function
  //    for every read of the serve decision, 10010 for none: the difference is at least those reads.
  expect(served.path.installed[C].calls.admin_scope_descendant).toBe(served9660.path['9660'][C].calls.admin_scope_descendant);
  expect(served9660.path['9660'][C].servingScans).toBeGreaterThan(0);
  expect(served9660.path['9660'][C].calls.acting_as_owner-served.path.installed[C].calls.acting_as_owner).toBeGreaterThanOrEqual(served9660.path['9660'][C].servingScans);
  //  - The group administrator's grant never reaches the tree: served, 10010 runs exactly the previous bodies' path.
  expect(served.path.installed[G]).toEqual(served.path.previous[G]);
 },1_200_000);
});
