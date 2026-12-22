/** TEMPORARY DIAGNOSTIC (board 0bf0b3f9, batch26 gate): EXPLAIN (ANALYZE, BUFFERS) of the movement-import manager
 * catalogue read on the workforce-employment-access-set fixture (3,100 employments over three companies), as ai_hr_app
 * under row security, under the pre-10360 person_rls text, the installed (10360) text and candidate texts, each in a
 * rolled-back transaction. Prints DIAG_10360 lines only. Not for merge. Fictional data only. */
import {afterAll,beforeAll,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import * as s from '../db/schema';
import type {SessionContext} from '../db/client';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

const OLD_PIECE1=`(voided_at IS NULL) AND ((tenant_id = app.current_tenant_id()) AND (((SELECT app.is_admin()) OR (id = ANY ((SELECT app.visible_person_ids())::uuid[]))) OR `;
let b:Base,childId:string,betaId:string;
const ROLLBACK=new Error('rollback');
async function user(role:'hr_admin',companyId:string|null){
 const[u]=await owner.db.insert(s.appUser).values({tenantId:b.tenantId,workosUserId:`fixture_${randomUUID()}`,personId:null}).returning({id:s.appUser.id});
 await owner.db.insert(s.roleAssignment).values({tenantId:b.tenantId,appUserId:u.id,role,companyId});
 return{...adminCtx(b),userId:u.id,roles:[role],grants:[{role,companyId}]} as SessionContext;
}
beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 const[child]=await owner.db.insert(s.company).values({tenantId:b.tenantId,legalName:'Child Fictional Sdn Bhd',parentCompanyId:b.companyId}).returning();childId=child.id;
 const[beta]=await owner.db.insert(s.company).values({tenantId:b.tenantId,legalName:'Beta Fictional Bhd'}).returning();betaId=beta.id;
 const companies=[b.companyId,childId,betaId];
 await owner.client.unsafe(`with p as (insert into person(tenant_id,full_name,primary_email)
   select $1::uuid,'Fictional MC '||g,'mc-'||g||'@example.test' from generate_series(1,$2::int) g returning id),
  n as (select id,row_number() over (order by id) k from p)
  insert into employment(tenant_id,person_id,company_id,employee_code,hired_on,terminated_on)
  select $1::uuid,n.id,($3::uuid[])[1+(n.k % array_length($3::uuid[],1))::int],'MC'||lpad(n.k::text,5,'0'),'2025-01-06',case when n.k % 17=0 then current_date-30 end from n`,[b.tenantId,3100,`{${companies.join(',')}}`]);
},600_000);
afterAll(closeAll);

const catalogSql=(tenant:string)=>`select "employment"."id", "employment"."employee_code", "person"."full_name", "employment"."company_id", "employment"."is_test_record", "employment"."hired_on", "employment"."terminated_on", "employment"."last_working_date", "employment"."resignation_date", "employment"."blacklisted_at" from "employment" inner join "person" on ("person"."id" = "employment"."person_id" and "person"."tenant_id" = "employment"."tenant_id") where ("employment"."tenant_id" = '${tenant}' and "employment"."terminated_on" is null and app.access_workforce_employment_permitted("employment"."tenant_id","employment"."company_id","employment"."voided_at","employment"."import_pending_attempt_id",(select app.access_workforce_permitted_companies('workforce.view')))) order by "employment"."employee_code" asc, "employment"."id" asc limit 10001`;
const personCountSql='select count(*)::int as n from person';

async function explain(label:string,ctx:SessionContext,variant:'old'|'new'|'new_precomputed'|'c2_hashed_visible',statement:string){
 const out:string[]=[];
 try{
  await owner.client.begin(async tx=>{
   await tx.unsafe(`set local statement_timeout = '90s'`);
   if(variant==='old'||variant==='c2_hashed_visible'){
    const [cur]=await tx.unsafe(`select legacy_text from public.payroll_read_access_fragment where table_name='person' and policy_name='person_rls' and ordinal=1 and step is null`) as unknown as {legacy_text:string}[];
    const next=variant==='old'?OLD_PIECE1:cur.legacy_text.replace('(id = ANY ((SELECT app.visible_person_ids())::uuid[]))','(id IN (SELECT unnest((SELECT app.visible_person_ids()))))');
    if(next===cur.legacy_text)throw Error('variant text unchanged: '+variant);
    await tx.unsafe(`update public.payroll_read_access_fragment set legacy_text=$1 where table_name='person' and policy_name='person_rls' and ordinal=1 and step is null`,[next]);
    const [t]=await tx.unsafe(`select app.payroll_read_access_policy_text('person','person_rls',NULL) as t`) as unknown as {t:string}[];
    await tx.unsafe(`alter policy person_rls on public.person using (${t.t})`);
   }
   if(variant==='new_precomputed')await tx.unsafe(`select app.payroll_read_access_set_mode('person_admin_companies','precomputed')`);
   const [q]=await tx.unsafe(`select qual from pg_policies where tablename='person' and policyname='person_rls'`) as unknown as {qual:string}[];
   out.push('policy '+q.qual.replace(/\s+/g,' '));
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

it('explains the movement catalogue manager read for the group and the company-scoped administrator',async()=>{
 const group={...adminCtx(b),grants:[{role:'hr_admin',companyId:null}]} as SessionContext;
 const scoped=await user('hr_admin',b.companyId);
 const [timeout]=await owner.client`select rolname,rolconfig from pg_roles where rolname in ('ai_hr_app')`;
 console.log('DIAG_10360 role config '+JSON.stringify(timeout));
 for(const stats of ['no-analyze','analyzed'] as const){
  if(stats==='analyzed')await owner.client.unsafe('analyze public.employment, public.person, public.app_user, public.role_assignment, public.company');
  for(const variant of ['old','new','new_precomputed','c2_hashed_visible'] as const)await explain(`scoped catalog ${stats}`,scoped,variant,catalogSql(b.tenantId));
  if(stats==='no-analyze'){
   for(const variant of ['old','new'] as const){await explain(`group catalog ${stats}`,group,variant,catalogSql(b.tenantId));await explain(`scoped person-count ${stats}`,scoped,variant,personCountSql);}
  }
 }
 expect(true).toBe(true);
},1_500_000);
