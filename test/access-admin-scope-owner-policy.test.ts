/** Access-primitive sweep Part 1.2 follow-up (migration 10010, docs/adr/2026-12-14-access-primitive-sweep.md, amended
 * 17 December 2026): the owner policies of admin_scope_serving and company_organisation_source_epoch state
 * app.acting_as_owner()'s predicate (0312) as a plain qual, so the served path reads them without a per-row function.
 *
 * 1. Same decisions: under each form (the function, then the plain qual), for the storage owner (ai_hr_owner, owning
 *    app_user and both tables, as on an installation), ai_hr_app, a role with no grants, a role that is a member of the
 *    owner role (inherits its privileges: USAGE), and a member that does not inherit (WITH INHERIT FALSE: no USAGE),
 *    each given the table privileges so that only the policy decides: rows visible (USING on SELECT), rows updated
 *    (USING, then WITH CHECK), a row inserted (WITH CHECK), the predicate itself, and a SECURITY DEFINER function owned
 *    by the owner called by ai_hr_app. Every outcome is the same under both forms, and is the expected one.
 * 2. No drift: the plain qual is what PostgreSQL stores for a policy written as app.acting_as_owner()'s own body; if
 *    that body changes, this fails.
 * Fictional data only, in transactions that are rolled back. */
import {describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import postgres from 'postgres';
import {owner} from './harness';

type Tx=postgres.TransactionSql;
class RollBack extends Error{}
async function rolledBack<T>(work:(tx:Tx)=>Promise<T>):Promise<T>{
 let out:T|undefined;
 await owner.client.begin(async tx=>{out=await work(tx);throw new RollBack();}).catch((e:unknown)=>{if(!(e instanceof RollBack))throw e;});
 return out as T;
}
const INLINE="pg_catalog.pg_has_role(CURRENT_USER,(SELECT c.relowner FROM pg_catalog.pg_class c WHERE c.oid='public.app_user'::pg_catalog.regclass),'USAGE')";
const TABLES=[{table:'admin_scope_serving',policy:'admin_scope_serving_owner'},{table:'company_organisation_source_epoch',policy:'company_org_epoch_owner'}] as const;
/** The policies as 10010 leaves them, as pg_policies prints them. */
const policies=(tx:Tx|postgres.Sql)=>tx<{table:string;policy:string;cmd:string;roles:string;qual:string;check:string}[]>`select tablename as table,policyname as policy,cmd,roles::text as roles,qual,with_check as check
 from pg_policies where schemaname='public' and tablename in ('admin_scope_serving','company_organisation_source_epoch') order by 1`;

describe('administration-scope owner policies as a plain qual (10010)',()=>{
 it('allow and refuse exactly what app.acting_as_owner() does, for every kind of role, in USING and WITH CHECK',async()=>{
  const installed=await policies(owner.client);
  expect(installed.map(p=>({table:p.table,policy:p.policy,cmd:p.cmd,roles:p.roles}))).toEqual(TABLES.map(t=>({...t,cmd:'ALL',roles:'{public}'})));
  const result=await rolledBack(async tx=>{
   const tag=randomUUID().replaceAll('-','').slice(0,10);
   const[{exists}]=await tx<{exists:boolean}[]>`select exists(select 1 from pg_roles where rolname='ai_hr_owner') as exists`;
   if(!exists)await tx.unsafe('CREATE ROLE ai_hr_owner NOLOGIN NOSUPERUSER NOBYPASSRLS');
   const none=`pol_none_${tag}`,member=`pol_member_${tag}`,noInherit=`pol_noinherit_${tag}`;
   for(const r of [none,member,noInherit])await tx.unsafe(`CREATE ROLE ${r} NOLOGIN NOSUPERUSER NOBYPASSRLS`);
   await tx.unsafe(`GRANT ai_hr_owner TO ${member}`);
   await tx.unsafe(`GRANT ai_hr_owner TO ${noInherit} WITH INHERIT FALSE`);
   // The storage owner as on an installation: it owns app_user (whose owner the predicate reads) and both tables.
   for(const t of ['app_user',...TABLES.map(x=>x.table)])await tx.unsafe(`ALTER TABLE public.${t} OWNER TO ai_hr_owner`);
   const roles=['ai_hr_owner','ai_hr_app',none,member,noInherit];
   for(const r of roles){
    await tx.unsafe(`GRANT USAGE ON SCHEMA public,app TO ${r}`);
    for(const t of TABLES)await tx.unsafe(`GRANT SELECT,INSERT,UPDATE ON public.${t.table} TO ${r}`);
    // Under the function form a role without EXECUTE is refused by an error rather than by the policy; every role
    // may execute it here, so the comparison is of the predicate's answer.
    await tx.unsafe(`GRANT EXECUTE ON FUNCTION app.acting_as_owner() TO ${r}`);
   }
   const forced=await tx<{t:string;force:boolean;owner:string}[]>`select relname as t,relforcerowsecurity as force,pg_get_userbyid(relowner) as owner from pg_class where oid in ('public.admin_scope_serving'::regclass,'public.company_organisation_source_epoch'::regclass) order by 1`;
   expect(forced).toEqual(TABLES.map(t=>({t:t.table,force:true,owner:'ai_hr_owner'})).sort((a,b)=>a.t.localeCompare(b.t)));
   const tenant=randomUUID(),fresh=randomUUID();
   for(const t of [tenant,fresh])await tx`insert into tenant(id,workos_org_id,name) values(${t}::uuid,${'fixture_policy_'+t},'Fictional policy tenant 10010')`;
   await tx`insert into company_organisation_source_epoch(tenant_id,revision) values(${tenant}::uuid,0) on conflict(tenant_id) do nothing`;
   await tx`insert into admin_scope_serving(tenant_id,mode,trusted,last_compared_at) values(${tenant}::uuid,'legacy',false,null)`;
   // A definer owned by the owner, called by the application role (as the served path reads both tables).
   await tx.unsafe(`CREATE FUNCTION app.zz_policy_probe_${tag}(p uuid) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp
    AS $f$ SELECT (SELECT count(*) FROM public.admin_scope_serving s WHERE s.tenant_id=p)::integer+(SELECT count(*) FROM public.company_organisation_source_epoch e WHERE e.tenant_id=p)::integer $f$`);
   await tx.unsafe(`ALTER FUNCTION app.zz_policy_probe_${tag}(uuid) OWNER TO ai_hr_owner`);
   await tx.unsafe(`GRANT EXECUTE ON FUNCTION app.zz_policy_probe_${tag}(uuid) TO ai_hr_app`);
   // Each action in a savepoint that is always rolled back, so one role's write never meets another's.
   class Undo extends Error{constructor(readonly value:unknown){super('undo');}}
   const attempt=async<T>(work:()=>Promise<T>):Promise<T|string>=>{
    try{await tx.savepoint(async()=>{throw new Undo(await work());});}
    catch(e){if(e instanceof Undo)return e.value as T;return `error ${(e as {code?:string}).code??'?'}`;}
    throw new Error('unreachable');
   };
   const outcomes=async()=>{
    const out:Record<string,unknown>={};
    for(const r of roles){
     await tx.unsafe(`SET LOCAL ROLE ${r}`);
     const[p]=await tx.unsafe(`select app.acting_as_owner() as fn,${INLINE} as inline`) as unknown as {fn:boolean;inline:boolean}[];
     const row:Record<string,unknown>={predicate:p};
     for(const t of TABLES){
      const key=t.table==='admin_scope_serving'?'serving':'epoch';
      row[`${key} visible`]=await attempt(async()=>Number((await tx.unsafe(`select count(*)::int as n from public.${t.table} where tenant_id=$1::uuid`,[tenant]))[0].n));
      row[`${key} updated`]=await attempt(async()=>(await tx.unsafe(t.table==='admin_scope_serving'
       ?`update public.admin_scope_serving set trusted=trusted where tenant_id=$1::uuid returning 1`:`update public.company_organisation_source_epoch set revision=revision where tenant_id=$1::uuid returning 1`,[tenant])).length);
      row[`${key} inserted`]=await attempt(async()=>(await tx.unsafe(t.table==='admin_scope_serving'
       ?`insert into public.admin_scope_serving(tenant_id,mode,trusted) values($1::uuid,'legacy',false) returning 1`:`insert into public.company_organisation_source_epoch(tenant_id,revision) values($1::uuid,0) returning 1`,[fresh])).length);
     }
     if(r==='ai_hr_app')row['through the owner\'s definer']=await attempt(async()=>Number((await tx.unsafe(`select app.zz_policy_probe_${tag}($1::uuid) as n`,[tenant]))[0].n));
     await tx`reset role`;
     out[r===none?'no grants':r===member?'member of the owner':r===noInherit?'member, not inheriting':r]=row;
    }
    return out;
   };
   const setForm=async(expr:string)=>{for(const t of TABLES)await tx.unsafe(`ALTER POLICY ${t.policy} ON public.${t.table} USING (${expr}) WITH CHECK (${expr})`);};
   await setForm('app.acting_as_owner()');
   const functionForm=await outcomes();
   await setForm(INLINE);
   const inlineForm=await outcomes();
   return{functionForm,inlineForm};
  });
  const allowed={predicate:{fn:true,inline:true},'serving visible':1,'serving updated':1,'serving inserted':1,'epoch visible':1,'epoch updated':1,'epoch inserted':1};
  const refused={predicate:{fn:false,inline:false},'serving visible':0,'serving updated':0,'serving inserted':'error 42501','epoch visible':0,'epoch updated':0,'epoch inserted':'error 42501'};
  const expected={'ai_hr_owner':allowed,'ai_hr_app':{...refused,'through the owner\'s definer':2},'no grants':refused,'member of the owner':allowed,'member, not inheriting':refused};
  expect(result.functionForm).toEqual(expected);
  expect(result.inlineForm).toEqual(result.functionForm);
 },300_000);

 it('is the qual PostgreSQL stores for app.acting_as_owner()\'s own body (fails if 0312\'s body drifts from the copy)',async()=>{
  const[{src}]=await owner.client<{src:string}[]>`select prosrc as src from pg_proc where oid='app.acting_as_owner()'::regprocedure`;
  const body=src.trim().replace(/^SELECT\s+/i,'').replace(/;$/,'');
  expect(body).toMatch(/^pg_catalog\.pg_has_role\(/);
  const storedFor=(expr:string)=>rolledBack(async tx=>{
   await tx.unsafe('CREATE TEMP TABLE zz_owner_probe(x int)');
   await tx.unsafe(`CREATE POLICY zz_owner_probe_p ON pg_temp.zz_owner_probe FOR ALL USING (${expr}) WITH CHECK (${expr})`);
   const[p]=await tx<{qual:string;check:string}[]>`select qual,with_check as check from pg_policies where policyname='zz_owner_probe_p'`;
   return p;
  });
  const derived=await storedFor(body);
  // Negative control: a drifted body (membership without inheritance) stores a different qual.
  expect(body.split("'USAGE'")).toHaveLength(2);
  expect((await storedFor(body.replace("'USAGE'","'MEMBER'"))).qual).not.toBe(derived.qual);
  expect(derived.qual).toBe(derived.check);
  const installed=await policies(owner.client);
  expect(installed).toHaveLength(2);
  for(const p of installed){
   expect(p.qual,p.policy).toBe(derived.qual);
   expect(p.check,p.policy).toBe(derived.qual);
  }
 },120_000);
});
