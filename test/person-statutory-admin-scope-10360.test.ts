/** Migration 10360 (board 0bf0b3f9 D3): a company-scoped HR administrator reads the person and statutory rows of the
 * companies they administer, and no longer those of the group's other companies.
 *
 * Fixture, all fictional, one tenant with companies C1 (the base company) and C2:
 *  - P1 employed in C1; P2 employed in C2; P12 employed in C1 and in C2; P3 employed in C1 and terminated;
 *  - L, a login-only person (0612: a login belongs to a person, an employment is optional);
 *  - a statutory row (IC, tax, bank numbers) for each of them;
 *  - H1, an HR administrator scoped to C1; G, a group-wide HR administrator; E, P1's own login (Employee role).
 * Everything is read as the restricted application role through withTenant; row security is not mocked. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import * as schema from '../db/schema';
import {withTenant,type SessionContext} from '../db/client';
import {closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {automationPeopleNames} from '../core/automation-builder';
import {createCompany,createDepartment} from '../core/admin';
import {hireEmployee} from '../core/org';
import {actorDisplayNamesTx,ACTOR_NAME_LIMIT} from '../core/actor-display-names';
import {setTp3ProfileMY,setOthersStatutoryMY,NoStatutoryProfileError,StatutorySubjectNotFoundError} from '../localization/my/statutory';

const HIRED='2024-01-02';
let b:Base,c2:string;
const ids:Record<'P1'|'P2'|'P12'|'P3'|'L'|'Q'|'H1'|'G',string>={} as never;
let H1:SessionContext,G:SessionContext,E:SessionContext;
const group=(base:Base):SessionContext=>({tenantId:base.tenantId,userId:base.adminUserId,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:null}]});

async function hire(name:string,companyId:string,departmentId:string){
 const hired=await hireEmployee({...await entitledCtx(b),grants:[{role:'hr_admin',companyId:null}]},
  {person:{fullName:name,primaryEmail:`${name.toLowerCase().replace(/\s+/g,'.')}.${randomUUID().slice(0,8)}@scope.test`},companyId,departmentId,employmentType:'full_time',hiredOn:HIRED});
 return hired;
}
async function login(personId:string,role:'employee'|'hr_admin',companyId:string|null):Promise<SessionContext>{
 const userId=await createAppUser(b.tenantId,personId,role);
 if(role==='hr_admin')await owner.db.execute(sql`update public.role_assignment set company_id=${companyId}::uuid where app_user_id=${userId}::uuid and role='hr_admin'`);
 return {...await entitledCtx(b,[role]),userId,personId,roles:[role],grants:[{role,companyId}]};
}

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 c2=(await createCompany(group(b),{legalName:'Fictional Scope Second Sdn Bhd',country:'MY',currency:'MYR'})).id;
 const c2dept=(await createDepartment(group(b),{companyId:c2,name:'Fictional Scope Operations'})).id;
 const p1=await hire('Scope Person One',b.companyId,b.deptA);ids.P1=p1.personId;
 ids.P2=(await hire('Scope Person Two',c2,c2dept)).personId;
 const p12=await hire('Scope Person Both',b.companyId,b.deptA);ids.P12=p12.personId;
 await owner.db.insert(schema.employment).values({tenantId:b.tenantId,personId:ids.P12,companyId:c2,employeeCode:`SCOPE-${randomUUID().slice(0,6)}`,hiredOn:HIRED});
 const p3=await hire('Scope Person Left',b.companyId,b.deptA);ids.P3=p3.personId;
 await owner.db.execute(sql`update public.employment set terminated_on='2024-06-30' where id=${p3.employmentId}::uuid`);
 const [l]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:'Scope Login Only',primaryEmail:`login-only.${randomUUID().slice(0,8)}@scope.test`}).returning({id:schema.person.id});
 ids.L=l.id;await createAppUser(b.tenantId,ids.L,'employee');
 // Q: an employment-less person with no statutory row yet (visible to every HR administrator of the tenant).
 const [q]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:'Scope No Profile',primaryEmail:`no-profile.${randomUUID().slice(0,8)}@scope.test`}).returning({id:schema.person.id});
 ids.Q=q.id;
 for(const [k,personId] of Object.entries({P1:ids.P1,P2:ids.P2,P12:ids.P12,P3:ids.P3,L:ids.L}))
  await owner.db.execute(sql`insert into public.employee_statutory_my(tenant_id,person_id,ic_number,tax_number,bank_account_no)
   values(${b.tenantId}::uuid,${personId}::uuid,${'90010110'+String(Object.keys(ids).indexOf(k)).padStart(4,'0')},${'SG'+k},${'514000'+k})
   on conflict do nothing`);
 const h1=await hire('Scope C1 Administrator',b.companyId,b.deptB);ids.H1=h1.personId;H1=await login(h1.personId,'hr_admin',b.companyId);
 const g=await hire('Scope Group Administrator',b.companyId,b.deptB);ids.G=g.personId;G=await login(g.personId,'hr_admin',null);
 E=await login(ids.P1,'employee',null);
},300_000);
afterAll(closeAll);

const SUBJECTS=['P1','P2','P12','P3','L'] as const;
async function visible(ctx:SessionContext){
 const subject=SUBJECTS.map(k=>ids[k]);
 return withTenant(ctx,async tx=>{
  const persons=await tx.execute<{id:string}>(sql`select id::text from person where id in (${sql.join(subject.map(id=>sql`${id}::uuid`),sql`,`)})`);
  const statutory=await tx.execute<{id:string}>(sql`select person_id::text as id from employee_statutory_my where person_id in (${sql.join(subject.map(id=>sql`${id}::uuid`),sql`,`)})`);
  const name=(rows:readonly {id:string}[])=>SUBJECTS.filter(k=>rows.some(r=>r.id===ids[k]));
  return {person:name(persons),statutory:name(statutory)};
 });
}

describe('10360: person and statutory rows follow the HR administrator\'s companies',()=>{
 it('seeds a statutory row for every subject (independent owner count)',async()=>{
  const [row]=await owner.client<{n:number}[]>`select count(*)::int as n from employee_statutory_my where person_id = any(${SUBJECTS.map(k=>ids[k])}::uuid[])`;
  expect(row.n).toBe(5);
 });

 it('a C1 administrator sees C1 people (current, terminated, also employed in C2) and login-only people, never a C2-only person',async()=>{
  expect(await visible(H1)).toEqual({person:['P1','P12','P3','L'],statutory:['P1','P12','P3','L']});
 });

 it('a group-wide administrator still sees everyone',async()=>{
  expect(await visible(G)).toEqual({person:[...SUBJECTS],statutory:[...SUBJECTS]});
 });

 it('an employee still sees their own person and statutory row, and nobody else\'s',async()=>{
  expect(await visible(E)).toEqual({person:['P1'],statutory:['P1']});
 });

 it('a C1 administrator can still hire into C1 (person INSERT … RETURNING before its employment) and then sees the new person',async()=>{
  const hired=await hireEmployee(H1,{person:{fullName:'Scope New Hire',primaryEmail:`new-hire.${randomUUID().slice(0,8)}@scope.test`},
   companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:HIRED});
  const [row]=await owner.client<{n:number}[]>`select count(*)::int as n from person where id=${hired.personId}::uuid`;
  expect(row.n).toBe(1);
  const seen=await withTenant(H1,async tx=>(await tx.execute(sql`select 1 from person where id=${hired.personId}::uuid`)).length);
  expect(seen).toBe(1);
 });

 it('a native statutory save for another company\'s person refuses exactly like an unknown person, and "no profile yet" stays for a person the administrator can see',async()=>{
  const refusal=async(ctx:SessionContext,personId:string,save:'tp3'|'others')=>{
   try{
    if(save==='tp3')await setTp3ProfileMY(ctx,{personId,tp3Year:2026,tp3NetRemuneration:1000});
    else await setOthersStatutoryMY(ctx,{personId,subjectToHrdf:true});
    return {name:'none',message:''};
   }catch(e){return {name:(e as Error).name,message:(e as Error).message};}
  };
  const notFound={name:'StatutorySubjectNotFoundError',message:new StatutorySubjectNotFoundError().message};
  for(const save of ['tp3','others'] as const){
   // Another company's person (who has a statutory row) and a person id that exists nowhere: the same answer.
   expect(await refusal(H1,ids.P2,save),`${save}: C2 person`).toEqual(notFound);
   expect(await refusal(H1,randomUUID(),save),`${save}: unknown person`).toEqual(notFound);
   // A person the C1 administrator can see, with no statutory row yet: the real explanation.
   expect(await refusal(H1,ids.Q,save),`${save}: visible person without a profile`).toEqual({name:'NoStatutoryProfileError',message:new NoStatutoryProfileError().message});
  }
  // The refusals changed nothing (independent owner read).
  const [row]=await owner.client<{n:number}[]>`select count(*)::int as n from employee_statutory_my where person_id=${ids.P2}::uuid and tp3_year is null and subject_to_hrdf is distinct from true`;
  expect(row.n).toBe(1);
 });

 it('app.actor_display_names: names only, same tenant only, bounded, and it opens no person row',async()=>{
  // Logins: G (group administrator, employed in C1), P2's own login (C2 only), a login of another tenant, an unknown id.
  const p2User=await createAppUser(b.tenantId,ids.P2,'employee');
  const other=await seedBase();
  const names=await withTenant(H1,async tx=>actorDisplayNamesTx(tx,[G.userId!,p2User,other.adminUserId,randomUUID(),null]));
  const [expected]=await owner.client<{g:string;p2:string}[]>`select (select full_name from person where id=${ids.G}::uuid) as g,(select full_name from person where id=${ids.P2}::uuid) as p2`;
  expect(Object.fromEntries(names)).toEqual({[G.userId!]:expected.g,[p2User]:expected.p2});
  // Exactly two columns: the login id and the name. Nothing else about the person comes back.
  const [shape]=await owner.client<{r:string}[]>`select pg_get_function_result('app.actor_display_names(uuid[])'::regprocedure) as r`;
  expect(shape.r).toBe('TABLE(id uuid, full_name text)');
  // Naming P2 does not let the C1 administrator read P2's person or statutory row.
  const still=await withTenant(H1,async tx=>({
   person:(await tx.execute(sql`select 1 from person where id=${ids.P2}::uuid`)).length,
   statutory:(await tx.execute(sql`select 1 from employee_statutory_my where person_id=${ids.P2}::uuid`)).length}));
  expect(still).toEqual({person:0,statutory:0});
  // Bounded: more than one page of ids is refused by the function; the helper sends page-sized parts instead.
  const tooMany=Array.from({length:ACTOR_NAME_LIMIT+1},()=>randomUUID());
  // Drizzle wraps the database error ("Failed query: …"); the refusal itself is the cause.
  const refused=await withTenant(H1,tx=>tx.execute(sql`select * from app.actor_display_names(${`{${tooMany.join(',')}}`}::uuid[])`)).then(()=>null,(error:unknown)=>error as {cause?:{code?:string;message?:string}});
  expect(refused?.cause?.code).toBe('54000');
  expect(refused?.cause?.message).toMatch(/Too many actors/);
  expect((await withTenant(H1,tx=>actorDisplayNamesTx(tx,[...tooMany,G.userId!]))).get(G.userId!)).toBe(expected.g);
  // Not PUBLIC; the application role may run it.
  const [acl]=await owner.client<{pub:boolean;app:boolean}[]>`select exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
   where p.oid='app.actor_display_names(uuid[])'::regprocedure and a.grantee=0) as pub,has_function_privilege('ai_hr_app','app.actor_display_names(uuid[])','EXECUTE') as app`;
  expect(acl).toEqual({pub:false,app:true});
 });

 it('automation people names stay under row security: an out-of-company login id sent by the client gets no name',async()=>{
  // automationPeopleNames takes ids from the client's own workflow definition, so it must not use the name-only definer.
  await setModule(b.tenantId,'lifecycle','active');
  const loginOf=async(personId:string)=>{
   const [row]=await owner.client<{id:string}[]>`select id::text from app_user where person_id=${personId}::uuid order by created_at limit 1`;
   return row?.id??await createAppUser(b.tenantId,personId,'employee');
  };
  const outside=await loginOf(ids.P2),inside=E.userId!;
  const asked=await automationPeopleNames(H1,[outside,inside]).then(rows=>({allowed:true,rows}),()=>({allowed:false,rows:[] as {id:string;name:string}[]}));
  expect(asked.rows.some(r=>r.id===outside),'out-of-company login is never named').toBe(false);
  // When the C1 administrator may configure automation at all, an in-company login is still named (non-vacuous).
  if(asked.allowed)expect(asked.rows.map(r=>r.id)).toContain(inside);
  // The group administrator, who may read everyone, still gets both names when allowed.
  const group=await automationPeopleNames(G,[outside,inside]).then(rows=>rows,()=>null);
  if(group)expect(group.map(r=>r.id).sort()).toEqual([outside,inside].sort());
 });

 it('a C1 administrator can no longer lock a C2-only person or their statutory row for change (FOR UPDATE applies the rule)',async()=>{
  const locked=(table:'person'|'employee_statutory_my',column:'id'|'person_id',personId:string)=>withTenant(H1,async tx=>
   (await tx.execute(sql`select 1 from ${sql.identifier(table)} where ${sql.identifier(column)}=${personId}::uuid for update`)).length);
  expect({person:await locked('person','id',ids.P2),statutory:await locked('employee_statutory_my','person_id',ids.P2)}).toEqual({person:0,statutory:0});
  expect({person:await locked('person','id',ids.P1),statutory:await locked('employee_statutory_my','person_id',ids.P1)}).toEqual({person:1,statutory:1});
 });

 it('installs person_rls as its read-switch pieces, and neither rule keeps an unscoped is_admin arm',async()=>{
  const [ok]=await owner.client<{ok:boolean}[]>`select app.payroll_read_access_installed_as('person','person_rls',app.payroll_read_access_policy_text('person','person_rls',null)) as ok`;
  expect(ok.ok).toBe(true);
  const rules=await owner.client<{t:string;q:string}[]>`select tablename::text as t,qual as q from pg_policies where schemaname='public'
   and ((tablename='person' and policyname='person_rls') or (tablename='employee_statutory_my' and policyname='employee_statutory_my_rls')) order by 1`;
  expect(rules.map(r=>r.t)).toEqual(['employee_statutory_my','person']);
  for(const r of rules){
   expect(r.q,r.t).toContain('app.is_group_admin()');
   expect(r.q,r.t).toContain('app.employed_person_ids()');
   // Every remaining is_admin() is the AND-ed company-scoped arm, never a bare OR arm.
   expect(r.q.replace(/\s+/g,' '),r.t).not.toMatch(/\(\s*(?:\( SELECT )?app\.is_admin\(\)(?: AS is_admin\))?\s*OR /);
  }
  expect(rules[0].q).toContain('app.admin_company_ids()');
  expect(rules[0].q).toContain('app.can_admin_payroll_for(e.company_id)');
  expect(rules[0].q).toContain('app.is_self_person(person_id)');
 });

 it('lists, for the owner, the other read rules on employee or person data that still admit any HR administrator of any company',async()=>{
  // Informational (no fix in 10360): SELECT-applicable rules whose USING has app.is_admin() as an OR arm, on tables with an
  // employment or person column. Printed as one line for the follow-up list; asserted only to be readable and non-vacuous.
  const rows=await owner.client<{t:string;p:string;cmd:string;q:string}[]>`select p.tablename::text as t,p.policyname::text as p,p.cmd::text as cmd,p.qual as q
   from pg_policies p where p.schemaname='public' and p.cmd in ('SELECT','ALL') and p.permissive='PERMISSIVE' and strpos(p.qual,'app.is_admin()')>0
    and exists(select 1 from information_schema.columns c where c.table_schema='public' and c.table_name=p.tablename and c.column_name in ('employment_id','person_id','subject_employment_id','employee_employment_id'))
   order by 1,2`;
  const bare=rows.filter(r=>!/app\.is_admin\(\)(?: AS is_admin\))?\s*AND/.test(r.q.replace(/\s+/g,' ')));
  console.info('[10360 follow-ups]',JSON.stringify(bare.map(r=>({table:r.t,policy:r.p,cmd:r.cmd,using:r.q.replace(/\s+/g,' ').slice(0,300)}))));
  expect(rows.length).toBeGreaterThan(0);
  expect(bare.map(r=>`${r.t}.${r.p}`)).not.toContain('person.person_rls');
  expect(bare.map(r=>`${r.t}.${r.p}`)).not.toContain('employee_statutory_my.employee_statutory_my_rls');
 });
});
