/** TEMPORARY DIAGNOSTIC (board 0bf0b3f9 batch26 gate; not for merge). EXPLAIN (ANALYZE, BUFFERS) of the movement
 * catalogue manager read as ai_hr_app, under the pre-10360 and the installed person_rls text, rolled back. */
import type {SessionContext} from '../../db/client';
import {owner} from '../harness';

const OLD_PIECE1=`(voided_at IS NULL) AND ((tenant_id = app.current_tenant_id()) AND (((SELECT app.is_admin()) OR (id = ANY ((SELECT app.visible_person_ids())::uuid[]))) OR `;
const ROLLBACK=new Error('rollback');
const catalogSql=(tenant:string)=>`select "employment"."id", "employment"."employee_code", "person"."full_name", "employment"."company_id", "employment"."is_test_record", "employment"."hired_on", "employment"."terminated_on", "employment"."last_working_date", "employment"."resignation_date", "employment"."blacklisted_at" from "employment" inner join "person" on ("person"."id" = "employment"."person_id" and "person"."tenant_id" = "employment"."tenant_id") where ("employment"."tenant_id" = '${tenant}' and "employment"."terminated_on" is null and app.access_workforce_employment_permitted("employment"."tenant_id","employment"."company_id","employment"."voided_at","employment"."import_pending_attempt_id",(select app.access_workforce_permitted_companies('workforce.view')))) order by "employment"."employee_code" asc, "employment"."id" asc limit 10001`;

async function explain(label:string,ctx:SessionContext,variant:'old'|'new',statement:string){
 const out:string[]=[];
 try{
  await owner.client.begin(async tx=>{
   await tx.unsafe(`set local statement_timeout = '60s'`);
   if(variant==='old'){
    await tx.unsafe(`update public.payroll_read_access_fragment set legacy_text=$1 where table_name='person' and policy_name='person_rls' and ordinal=1 and step is null`,[OLD_PIECE1]);
    const [t]=await tx.unsafe(`select app.payroll_read_access_policy_text('person','person_rls',NULL) as t`) as unknown as {t:string}[];
    await tx.unsafe(`alter policy person_rls on public.person using (${t.t})`);
   }
   await tx.unsafe(`select set_config('app.tenant_id',$1,true),set_config('app.user_id',$2,true),set_config('app.roles',$3,true),set_config('app.grants',$4,true),
    set_config('app.agent_principal_id','',true),set_config('app.payroll_tax_basis_reader','1',true),set_config('app.payroll_import_tax_basis_reader','1',true),set_config('jit','off',true)`,
    [ctx.tenantId,ctx.userId??'',(ctx.roles??[]).join(','),JSON.stringify(ctx.grants??[])]);
   await tx.unsafe('set local role ai_hr_app');
   const started=performance.now();
   const rows=await tx.unsafe(`explain (analyze, buffers, verbose, format text) ${statement}`) as unknown as {'QUERY PLAN':string}[];
   out.push(`wall ${Math.round(performance.now()-started)} ms`);
   for(const r of rows)out.push(r['QUERY PLAN']);
   throw ROLLBACK;
  });
 }catch(error){if(error!==ROLLBACK)out.push('ERROR '+String((error as {code?:string}).code)+' '+String((error as Error).message));}
 for(const line of out)console.log(`DIAG_10360 [${label} ${variant}] ${line}`);
}

export async function diagExplainCatalog(tenantId:string,personas:{group:SessionContext;scoped:SessionContext}){
 const stats=await owner.client`select c.relname,c.reltuples,c.relpages,s.n_live_tup,s.n_dead_tup,s.last_analyze::text,s.last_autoanalyze::text,s.n_mod_since_analyze
  from pg_class c join pg_stat_user_tables s on s.relid=c.oid where c.relname in ('person','employment','app_user','role_assignment','company') and s.schemaname='public' order by 1`;
 for(const row of stats)console.log('DIAG_10360 stats '+JSON.stringify(row));
 const caps=await owner.client`select id,supported,bindings from access_capability where id in ('workforce.view','workforce.maintain') order by id`;
 console.log('DIAG_10360 capabilities '+JSON.stringify(caps));
 const timeout=await owner.client`select current_setting('statement_timeout') as owner_timeout`;
 console.log('DIAG_10360 '+JSON.stringify(timeout));
 for(const variant of ['old','new'] as const){
  await explain('scoped catalog',personas.scoped,variant,catalogSql(tenantId));
  await explain('group catalog',personas.group,variant,catalogSql(tenantId));
 }
}
