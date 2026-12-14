/** Part 3.1 of docs/adr/2026-12-14-access-primitive-sweep.md as a ratchet: no new database function that calls one of
 * the shared per-row access functions (test/helpers/read-cost-ratchet.ts ACCESS_PRIMITIVES).
 *
 * The ADR 0181 read switches restated the expensive policies, but these functions are still called inside other
 * database functions, mostly SECURITY DEFINER readers that bypass row security and re-check access once per row (for
 * example app.information_payslip_documents). Reads every function body of the migrated test database (pg_proc, so
 * later CREATE OR REPLACE bodies are seen as installed) and lists each `schema.function(signature) | access function`
 * pair in test/read-cost-ratchets/function-authority.json (seeded 14 December 2026 from the schema at 013b98211e). A
 * new entry fails: new readers use a set-based form. An entry no longer found fails until it is removed, so the list
 * only shrinks as the sweep converts callers. The access functions' own bodies are not listed. The parser is
 * functionBodyPrimitiveCalls, with fixtures in test/read-cost-ratchets.test.ts. The observed list is printed as one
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
 const functions=await q<{sig:string;name:string;src:string|null}[]>`
  select p.oid::regprocedure::text as sig,p.proname as name,p.prosrc as src
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname in ('app','public') order by 1`;
 const primitives=new Set<string>(rc.ACCESS_PRIMITIVES);
 const found=functions.filter(f=>!primitives.has(f.name))
  .flatMap(f=>rc.functionBodyPrimitiveCalls(f.src).map(call=>`${f.sig} | ${call}`)).sort();
 return {functions,found};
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
