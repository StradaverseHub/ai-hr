/** Part 3.1 of docs/adr/2026-12-14-access-primitive-sweep.md as a ratchet: no new database function that calls one of
 * the shared per-row access functions (test/helpers/read-cost-ratchet.ts ACCESS_PRIMITIVES).
 *
 * The ADR 0181 read switches restated the expensive policies, but these functions are still called inside other
 * database functions, mostly SECURITY DEFINER readers that bypass row security and re-check access once per row (for
 * example app.information_payslip_documents). Reads every function body of the migrated test database (pg_proc, so
 * later CREATE OR REPLACE bodies are seen as installed) and lists each `schema.function(signature) | access function`
 * pair in test/read-cost-ratchets/function-authority.json (seeded 14 December 2026 from the schema at 013b98211e). A
 * new entry fails: new readers use a set-based form. An entry no longer found fails until it is removed, so the list
 * only shrinks as the sweep converts callers. The access functions' own bodies are not listed, nor is an access
 * function's private previous body `app.<access function>_legacy` that a read-switch step keeps as its comparison's
 * reference side (ADR Part 3.1; first used by 9170), while no request path, policy or reader can reach it:
 * rc.privateLegacyBodies states the conditions, and a canary below shows that a reachable one is still listed. The
 * parsers are functionBodyPrimitiveCalls and bodyCallsFunction, with fixtures in test/read-cost-ratchets.test.ts. The observed list is printed as one
 * `READ_COST_FUNCTION_AUTHORITY [json]` line. */
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {closeAll,migrateTestDb,owner} from './harness';
import * as rc from './helpers/read-cost-ratchet';

const root=fileURLToPath(new URL('..',import.meta.url)).replace(/[\\/]+$/,'');
const ALLOWLIST='test/read-cost-ratchets/function-authority.json';

beforeAll(migrateTestDb);
afterAll(closeAll);

type Sql=typeof owner.client;
async function inventory(q:Sql){
 const functions=await q<rc.DatabaseFunction[]>`
  select p.oid::regprocedure::text as sig,n.nspname as schema,p.proname as name,p.prosrc as src,
   has_function_privilege('ai_hr_app',p.oid,'EXECUTE')
    or exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE') as "requestCallable"
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname in ('app','public') order by 1`;
 const policies=(await q<{e:string}[]>`
  select coalesce(pg_get_expr(polqual,polrelid),'')||' '||coalesce(pg_get_expr(polwithcheck,polrelid),'') as e from pg_policy`).map(r=>r.e);
 const primitives=new Set<string>(rc.ACCESS_PRIMITIVES);
 const own=rc.privateLegacyBodies(functions,policies);
 const found=functions.filter(f=>!primitives.has(f.name)&&!own.has(f.sig))
  .flatMap(f=>rc.functionBodyPrimitiveCalls(f.src).map(call=>`${f.sig} | ${call}`)).sort();
 return {functions,found,own};
}

class RolledBack extends Error{}

describe('database functions: direct calls of per-row access functions only shrink',()=>{
 it('reads a new calling function back from pg_proc, and not one that only mentions the call in a comment',async()=>{
  // A live canary that cannot go stale as the real list shrinks, installed and read back in one rolled-back transaction.
  let canary:string[]|undefined;
  await owner.client.begin(async tx=>{
   const q=tx as unknown as Sql;
   await q`create function app.read_cost_function_canary(p uuid) returns boolean language sql stable as
    $$ select app.is_admin_for(p) $$`;
   await q`create function app.read_cost_function_canary_comment(p uuid) returns boolean language plpgsql stable as
    $$ begin -- app.can_see_employment(p) is not called here
     return p is not null; end $$`;
   canary=(await inventory(q)).found.filter(key=>key.startsWith('app.read_cost_function_canary'));
   throw new RolledBack();
  }).catch((error:unknown)=>{if(!(error instanceof RolledBack))throw error;});
  expect(canary).toEqual(['app.read_cost_function_canary(uuid) | is_admin_for']);
  const [left]=await owner.client<{n:number}[]>`select count(*)::int as n from pg_proc where proname like 'read_cost_function_canary%'`;
  expect(left.n).toBe(0);
 });

 it('does not list an access function\'s private previous body, and lists one that a request path, a policy or a reader can reach',async()=>{
  // Live canaries in one rolled-back transaction (names no installation uses): each helper's body calls has_role_for.
  let seen:{found:string[];own:string[]}|undefined;
  await owner.client.begin(async tx=>{
   const q=tx as unknown as Sql;
   const helper=async(name:string)=>{
    await q.unsafe(`create function app.${name}(p uuid) returns boolean language sql stable as $$ select app.has_role_for('hr_admin',p) $$`);
    await q.unsafe(`revoke all on function app.${name}(uuid) from public`);
   };
   // Private, called only by an owner-only comparison that calls no access function: not listed.
   await helper('admin_company_ids_legacy');
   await q`create function app.read_cost_legacy_canary_compare(p uuid) returns boolean language sql stable as $$ select app.admin_company_ids_legacy(p) $$`;
   await q`revoke all on function app.read_cost_legacy_canary_compare(uuid) from public`;
   // Executable by the application: listed.
   await helper('can_admin_perfcomp_for_legacy');
   await q`grant execute on function app.can_admin_perfcomp_for_legacy(uuid) to ai_hr_app`;
   // Called by a reader that also calls an access function: listed (and so is the reader).
   await helper('payroll_history_self_issued_legacy');
   await q`create function app.read_cost_legacy_canary_reader(p uuid) returns boolean language sql stable as $$ select app.payroll_history_self_issued_legacy(p) or app.is_admin_for(p) $$`;
   await q`revoke all on function app.read_cost_legacy_canary_reader(uuid) from public`;
   // Called by a policy: listed.
   await helper('visible_employment_ids_legacy');
   await q`create table public.read_cost_legacy_canary(id uuid)`;
   await q`create policy read_cost_legacy_canary on public.read_cost_legacy_canary using (app.visible_employment_ids_legacy(id))`;
   const r=await inventory(q);
   const names=['admin_company_ids_legacy(','can_admin_perfcomp_for_legacy(','payroll_history_self_issued_legacy(','visible_employment_ids_legacy(','read_cost_legacy_canary'];
   const canary=(k:string)=>names.some(n=>k.startsWith(`app.${n}`));
   seen={found:r.found.filter(canary),own:[...r.own].filter(canary).sort()};
   throw new RolledBack();
  }).catch((error:unknown)=>{if(!(error instanceof RolledBack))throw error;});
  expect(seen).toEqual({
   found:['app.can_admin_perfcomp_for_legacy(uuid) | has_role_for','app.payroll_history_self_issued_legacy(uuid) | has_role_for',
    'app.read_cost_legacy_canary_reader(uuid) | is_admin_for','app.visible_employment_ids_legacy(uuid) | has_role_for'],
   own:['app.admin_company_ids_legacy(uuid)']});
  // The real ones (9170, 9620): private, compared by an owner-only function, not listed.
  const {own}=await inventory(owner.client);
  expect([...own].sort()).toEqual(['app.access_workforce_company_legacy(uuid,text)','app.can_admin_payroll_for_legacy(uuid)',
   'app.has_role_for_legacy(text,uuid)','app.is_admin_for_legacy(uuid)']);
  // 9620's three, probed (release coordinator's conditions, 16 December 2026): no application or PUBLIC EXECUTE, no
  // policy, and the only caller the step's owner-only comparison, which calls no access function. Each leaves the
  // exemption as soon as the application can execute it, or an application-callable function calls it.
  const CALL=String.raw`\s*\(`;
  const legacy=['app.can_admin_payroll_for_legacy(uuid)','app.has_role_for_legacy(text,uuid)','app.is_admin_for_legacy(uuid)'];
  const facts=await owner.client<{fn:string;app:boolean;pub:boolean;callers:string[];policies:number}[]>`select f::text as fn,
    has_function_privilege('ai_hr_app',f,'EXECUTE') as app,
    exists(select 1 from pg_proc p cross join aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid=f and a.grantee=0 and a.privilege_type='EXECUTE') as pub,
    array(select c.oid::regprocedure::text from pg_proc c where c.oid<>f and c.prosrc ~ ((select proname from pg_proc where oid=f)||${CALL}) order by 1) as callers,
    (select count(*)::int from pg_policy y where coalesce(pg_get_expr(y.polqual,y.polrelid),'')||coalesce(pg_get_expr(y.polwithcheck,y.polrelid),'') ~ (select proname from pg_proc where oid=f)) as policies
   from unnest(${legacy}::regprocedure[]) f order by 1`;
  expect(facts).toEqual(legacy.map(fn=>({fn,app:false,pub:false,callers:['app.admin_scope_compare(uuid)'],policies:0})));
  const[compare]=await owner.client<{app:boolean;pub:boolean;src:string}[]>`select has_function_privilege('ai_hr_app',p.oid,'EXECUTE') as app,
    exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE') as pub,p.prosrc as src
   from pg_proc p where p.oid='app.admin_scope_compare(uuid)'::regprocedure`;
  expect({app:compare.app,pub:compare.pub,calls:rc.functionBodyPrimitiveCalls(compare.src)}).toEqual({app:false,pub:false,calls:[]});
  for(const fn of legacy){
   const probe=async(reach:(q:Sql)=>Promise<unknown>)=>{
    let left:boolean|undefined;
    await owner.client.begin(async tx=>{
     const q=tx as unknown as Sql;
     await reach(q);
     left=!(await inventory(q)).own.has(fn);
     throw new RolledBack();
    }).catch((error:unknown)=>{if(!(error instanceof RolledBack))throw error;});
    return left;
   };
   expect(await probe(q=>q.unsafe(`grant execute on function ${fn} to ai_hr_app`)),`${fn} executable by the application`).toBe(true);
   const call=fn.startsWith('app.has_role_for')?`${fn.split('(')[0]}('hr_admin',p)`:`${fn.split('(')[0]}(p)`;
   expect(await probe(async q=>{
    await q.unsafe(`create function app.read_cost_legacy_canary_9620(p uuid) returns boolean language sql stable as $$ select ${call} $$`);
    await q.unsafe('grant execute on function app.read_cost_legacy_canary_9620(uuid) to ai_hr_app');
   }),`${fn} called by an application-callable function`).toBe(true);
  }
 });

 it('adds no database function that calls a shared per-row access function',async()=>{
  const {functions,found}=await inventory(owner.client);
  // Guards count what was read (functions), never the calls: those are meant to reach zero.
  expect(functions.length).toBeGreaterThan(2000);
  console.log('READ_COST_FUNCTION_AUTHORITY '+JSON.stringify(found));

  const allowed=JSON.parse(readFileSync(join(root,ALLOWLIST),'utf8')) as string[];
  const diff=rc.compareCounts(rc.asCounts(found),rc.asCounts(allowed));
  const keep=new Set(found);
  const sites=diff.grown.map(g=>({key:g.key,file:g.key,line:0,text:'new database function calling a per-row access function'}));
  const report=rc.ratchetReport({name:'Database functions calling per-row access functions',allowlist:ALLOWLIST,diff,sites,
   rule:`A new reader reads the caller's scope once per statement (a set-based reader, or the precomputed read models of 7210, 7240 and P4) and applies its page limit before per-row work, instead of calling ${rc.ACCESS_PRIMITIVES.join(', ')} for each row; see docs/adr/2026-12-14-access-primitive-sweep.md.`,
   shrunkAllowlist:diff.shrunk.length?rc.json(allowed.filter(k=>keep.has(k))).trimEnd():undefined});
  expect([...diff.grown,...diff.shrunk].map(d=>d.key),report).toEqual([]);
 });
});
