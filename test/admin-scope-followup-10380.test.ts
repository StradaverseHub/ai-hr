/** Migration 10380 (board 0bf0b3f9 follow-up; owner, 22 December 2026: "Fix the other nine access rules as one follow-up"):
 * a company-scoped HR administrator reads and writes the TP3, TP1 relief, family, emergency-contact, photo, overtime
 * assignment, payroll result history and PII key rows of the companies they administer, and no longer those of the
 * group's other companies; the WITH CHECK of person_rls and employee_statutory_my_rls is scoped the same way.
 *
 * Fixture, all fictional, one tenant with companies C1 (the base company) and C2:
 *  - P1 employed in C1; P2 employed in C2; P12 employed in C1 and in C2; L, a login-only person (no employment);
 *  - one row per person in each person-keyed table, and one payroll result history row and PII key per employment of P1
 *    (C1), P2 (C2) and P12's C2 employment;
 *  - H1, an HR administrator scoped to C1; G, a group-wide HR administrator; E, P1's own login (Employee role);
 *  - X, HR administrator of C1 and Payroll partner of C2 (the TP1/TP3 payroll flow 10380 keeps).
 * Everything is read and written as the restricted application role through withTenant; row security is not mocked.
 * Writes that should pass run in a transaction rolled back afterwards, so the fixture stays as seeded. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import * as schema from '../db/schema';
import {withTenant,type SessionContext} from '../db/client';
import {closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {createCompany,createDepartment} from '../core/admin';
import {hireEmployee} from '../core/org';
import {setPersonPhoto} from '../core/person-photo';
import {MIGRATION_10380,RULES_10380,deparsedRule,rule10380} from './helpers/admin-scope-10380';

const HIRED='2024-01-02';
const PNG=Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,1,2,3,4]);
type Key='P1'|'P2'|'P12'|'L';
const SUBJECTS:readonly Key[]=['P1','P2','P12','L'];
let b:Base,c2:string,c2dept:string;
const ids:Record<Key|'P2b',string>={} as never;
const emp:Record<'P1'|'P2'|'P12c2',string>={} as never;
let H1:SessionContext,G:SessionContext,E:SessionContext,X:SessionContext;
const group=(base:Base):SessionContext=>({tenantId:base.tenantId,userId:base.adminUserId,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:null}]});

async function hire(name:string,companyId:string,departmentId:string){
 return hireEmployee({...await entitledCtx(b),grants:[{role:'hr_admin',companyId:null}]},
  {person:{fullName:name,primaryEmail:`${name.toLowerCase().replace(/\s+/g,'.')}.${randomUUID().slice(0,8)}@scope10380.test`},companyId,departmentId,employmentType:'full_time',hiredOn:HIRED});
}
async function login(personId:string,grants:{role:'employee'|'hr_admin'|'payroll_partner';companyId:string|null}[]):Promise<SessionContext>{
 const [first,...more]=grants;
 const userId=await createAppUser(b.tenantId,personId,first.role as 'employee'|'hr_admin');
 await owner.db.execute(sql`update public.role_assignment set company_id=${first.companyId}::uuid where app_user_id=${userId}::uuid and role=${first.role}`);
 for(const g of more)await owner.db.execute(sql`insert into public.role_assignment(tenant_id,app_user_id,role,company_id) values(${b.tenantId}::uuid,${userId}::uuid,${g.role},${g.companyId}::uuid)`);
 const roles=[...new Set(grants.map(g=>g.role))];
 return {...await entitledCtx(b,roles),userId,personId,roles,grants};
}

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 c2=(await createCompany(group(b),{legalName:'Fictional Scope 10380 Second Sdn Bhd',country:'MY',currency:'MYR'})).id;
 c2dept=(await createDepartment(group(b),{companyId:c2,name:'Fictional Scope 10380 Operations'})).id;
 const p1=await hire('Scope Ten Person One',b.companyId,b.deptA);ids.P1=p1.personId;emp.P1=p1.employmentId;
 const p2=await hire('Scope Ten Person Two',c2,c2dept);ids.P2=p2.personId;emp.P2=p2.employmentId;
 const p12=await hire('Scope Ten Person Both',b.companyId,b.deptA);ids.P12=p12.personId;
 const [e12]=await owner.db.insert(schema.employment).values({tenantId:b.tenantId,personId:ids.P12,companyId:c2,employeeCode:`S10-${randomUUID().slice(0,6)}`,hiredOn:HIRED}).returning({id:schema.employment.id});
 emp.P12c2=e12.id;
 ids.P2b=(await hire('Scope Ten Person Two Bare',c2,c2dept)).personId;
 const [l]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:'Scope Ten Login Only',primaryEmail:`login-only.${randomUUID().slice(0,8)}@scope10380.test`}).returning({id:schema.person.id});
 ids.L=l.id;await createAppUser(b.tenantId,ids.L,'employee');
 for(const k of SUBJECTS){
  const personId=ids[k],tenantId=b.tenantId;
  await owner.db.insert(schema.employeeTp3).values({tenantId,personId,assessmentYear:2026});
  await owner.db.insert(schema.tp1Relief).values({tenantId,personId,assessmentYear:2025,status:'approved',tp1Amount:'120.00',deductionMonth:1,approvedMonth:1});
  await owner.db.insert(schema.employeeDependent).values({tenantId,personId,fullName:`Fictional family of ${k}`,relationship:'child'});
  await owner.db.insert(schema.personEmergencyContact).values({tenantId,personId,fullName:`Fictional contact of ${k}`,mobilePhone:'0188888888',priority:'primary'});
  await owner.db.insert(schema.personPhoto).values({tenantId,personId,content:PNG,fileName:'fictional.png',mimeType:'image/png',sizeBytes:PNG.byteLength});
 }
 for(const [companyId,period] of [[b.companyId,'2024-03'],[c2,'2024-03']] as const){
  const [pp]=await owner.db.insert(schema.payPeriod).values({tenantId:b.tenantId,companyId,period,status:'open'}).returning({id:schema.payPeriod.id});
  const [batch]=await owner.db.insert(schema.payrollBatch).values({tenantId:b.tenantId,companyId,payPeriodId:pp.id,payPeriod:period,runSeq:1,runType:'regular',batchDate:`${period}-28`,status:'closed'}).returning({id:schema.payrollBatch.id});
  for(const employmentId of companyId===c2?[emp.P2,emp.P12c2]:[emp.P1])
   await owner.db.insert(schema.payrollEmployeeResultHistory).values({tenantId:b.tenantId,batchId:batch.id,employmentId,action:'reprocess',actorType:'user',actorId:null});
 }
 for(const subjectEmploymentId of [emp.P1,emp.P2,emp.P12c2])
  await owner.db.insert(schema.piiKey).values({tenantId:b.tenantId,subjectEmploymentId,kid:`fictional-${randomUUID().slice(0,8)}`,wrappedDek:'fictional-wrapped-key'});
 const h1=await hire('Scope Ten C1 Administrator',b.companyId,b.deptB);H1=await login(h1.personId,[{role:'hr_admin',companyId:b.companyId}]);
 const g=await hire('Scope Ten Group Administrator',b.companyId,b.deptB);G=await login(g.personId,[{role:'hr_admin',companyId:null}]);
 const x=await hire('Scope Ten Mixed Administrator',b.companyId,b.deptB);X=await login(x.personId,[{role:'hr_admin',companyId:b.companyId},{role:'payroll_partner',companyId:c2}]);
 E=await login(ids.P1,[{role:'employee',companyId:null}]);
},300_000);
afterAll(closeAll);

const PERSON_TABLES=['employee_tp3','tp1_relief','employee_dependent','person_emergency_contact','person_photo'] as const;
type PersonTable=typeof PERSON_TABLES[number];
async function visiblePersons(ctx:SessionContext,table:PersonTable):Promise<Key[]>{
 const rows=await withTenant(ctx,tx=>tx.execute<{id:string}>(sql`select distinct person_id::text as id from ${sql.identifier(table)} where person_id in (${sql.join(SUBJECTS.map(k=>sql`${ids[k]}::uuid`),sql`,`)})`));
 return SUBJECTS.filter(k=>rows.some(r=>r.id===ids[k]));
}
const EMP_KEYS=['P1','P2','P12c2'] as const;
async function visibleEmployments(ctx:SessionContext,table:'payroll_employee_result_history'|'pii_key'):Promise<string[]>{
 const column=table==='pii_key'?'subject_employment_id':'employment_id';
 const rows=await withTenant(ctx,tx=>tx.execute<{id:string}>(sql`select distinct ${sql.identifier(column)}::text as id from ${sql.identifier(table)} where ${sql.identifier(column)} in (${sql.join(EMP_KEYS.map(k=>sql`${emp[k]}::uuid`),sql`,`)})`));
 return EMP_KEYS.filter(k=>rows.some(r=>r.id===emp[k]));
}

const ROLLBACK=new Error('rollback the probe write');
const codeOf=(error:unknown):string=>{let e=error as {code?:string;cause?:unknown}|undefined;for(let i=0;e&&i<5;i++){if(typeof e.code==='string')return e.code;e=e.cause as typeof e;}return 'unknown';};
/** Runs one write as `ctx` and rolls it back: 'ok', or the PostgreSQL error code (42501 = row security refused it). */
async function attempt(ctx:SessionContext,statement:ReturnType<typeof sql>):Promise<string>{
 try{await withTenant(ctx,async tx=>{await tx.execute(statement);throw ROLLBACK;});}
 catch(error){return error===ROLLBACK?'ok':codeOf(error);}
 return 'ok';
}
const insertFor=(table:PersonTable,personId:string,tenantId:string)=>{
 switch(table){
  case 'employee_tp3':return sql`insert into employee_tp3(tenant_id,person_id,assessment_year) values(${tenantId}::uuid,${personId}::uuid,2027)`;
  case 'tp1_relief':return sql`insert into tp1_relief(tenant_id,person_id,assessment_year,status,tp1_amount,deduction_month,approved_month) values(${tenantId}::uuid,${personId}::uuid,2026,'approved',10,2,2)`;
  case 'employee_dependent':return sql`insert into employee_dependent(tenant_id,person_id,full_name,relationship) values(${tenantId}::uuid,${personId}::uuid,'Fictional probe family','child')`;
  case 'person_emergency_contact':return sql`insert into person_emergency_contact(tenant_id,person_id,full_name,mobile_phone,priority) values(${tenantId}::uuid,${personId}::uuid,'Fictional probe contact','0177777777','secondary')`;
  case 'person_photo':return sql`update person_photo set file_name='fictional-probe.png' where person_id=${personId}::uuid`;
 }
};

describe('10380: the nine rules and two write checks follow the HR administrator\'s companies',()=>{
 it('seeded every row (independent owner counts)',async()=>{
  for(const table of PERSON_TABLES){
   const [row]=await owner.client<{n:number}[]>`select count(distinct person_id)::int as n from ${owner.client(table)} where person_id = any(${SUBJECTS.map(k=>ids[k])}::uuid[])`;
   expect(row.n,table).toBe(4);
  }
  for(const [table,column] of [['payroll_employee_result_history','employment_id'],['pii_key','subject_employment_id']] as const){
   const [row]=await owner.client<{n:number}[]>`select count(*)::int as n from ${owner.client(table)} where ${owner.client(column)} = any(${EMP_KEYS.map(k=>emp[k])}::uuid[])`;
   expect(row.n,table).toBe(3);
  }
 });

 it('person-keyed rows: the C1 administrator sees C1 people (also employed in C2) and login-only people, never a C2-only person',async()=>{
  for(const table of PERSON_TABLES)expect(await visiblePersons(H1,table),table).toEqual(['P1','P12','L']);
 });

 it('person-keyed rows: the group administrator still sees everyone, and the employee only themself',async()=>{
  for(const table of PERSON_TABLES){
   expect(await visiblePersons(G,table),`group ${table}`).toEqual([...SUBJECTS]);
   expect(await visiblePersons(E,table),`employee ${table}`).toEqual(['P1']);
  }
 });

 it('TP1 and TP3: an HR administrator of C1 who is Payroll partner of C2 keeps C2\'s rows for C2\'s payroll; family, contacts and photo stay C1',async()=>{
  for(const table of ['employee_tp3','tp1_relief'] as const)expect(await visiblePersons(X,table),table).toEqual(['P1','P2','P12','L']);
  for(const table of ['employee_dependent','person_emergency_contact','person_photo'] as const)expect(await visiblePersons(X,table),table).toEqual(['P1','P12','L']);
 });

 it('employment-keyed admin-only rows: result history and PII keys follow the employment\'s company',async()=>{
  for(const table of ['payroll_employee_result_history','pii_key'] as const){
   expect(await visibleEmployments(H1,table),`C1 ${table}`).toEqual(['P1']);
   expect(await visibleEmployments(G,table),`group ${table}`).toEqual(['P1','P2','P12c2']);
   expect(await visibleEmployments(E,table),`employee ${table}`).toEqual([]);
   // The payroll arm is not added to these administrator-only rules (owner decision listed in the ADR).
   expect(await visibleEmployments(X,table),`mixed ${table}`).toEqual(['P1']);
  }
 });

 it('WITH CHECK: the C1 administrator cannot write a C2-only person\'s row, and still writes a C1 person\'s and a login-only person\'s',async()=>{
  for(const table of PERSON_TABLES){
   if(table==='person_photo')continue; // an UPDATE: USING already hides the C2 row; covered below
   expect(await attempt(H1,insertFor(table,ids.P2b,b.tenantId)),`C2 ${table}`).toBe('42501');
   expect(await attempt(H1,insertFor(table,ids.P1,b.tenantId)),`C1 ${table}`).toBe('ok');
   expect(await attempt(H1,insertFor(table,ids.L,b.tenantId)),`login-only ${table}`).toBe('ok');
   expect(await attempt(G,insertFor(table,ids.P2b,b.tenantId)),`group ${table}`).toBe('ok');
  }
  // A photo row of another company cannot be moved onto a C2 person, nor inserted for one.
  expect(await attempt(H1,sql`update person_photo set person_id=${ids.P2b}::uuid where person_id=${ids.P1}::uuid`)).toBe('42501');
  expect(await attempt(H1,sql`insert into person_photo(tenant_id,person_id,content,file_name,mime_type,size_bytes) values(${b.tenantId}::uuid,${ids.P2b}::uuid,${PNG},'f.png','image/png',${PNG.byteLength})`)).toBe('42501');
  // The statutory row of another company's person (the case 10360 left on its WITH CHECK).
  expect(await attempt(H1,sql`insert into employee_statutory_my(tenant_id,person_id) values(${b.tenantId}::uuid,${ids.P2b}::uuid)`)).toBe('42501');
  expect(await attempt(G,sql`insert into employee_statutory_my(tenant_id,person_id) values(${b.tenantId}::uuid,${ids.P2b}::uuid)`)).toBe('ok');
  // Result history and PII keys for another company's employment.
  const [batch]=await owner.client<{id:string}[]>`select id::text from payroll_batch where tenant_id=${b.tenantId}::uuid and company_id=${c2}::uuid limit 1`;
  const history=(employmentId:string)=>sql`insert into payroll_employee_result_history(tenant_id,batch_id,employment_id,action,actor_type) values(${b.tenantId}::uuid,${batch.id}::uuid,${employmentId}::uuid,'reprocess','user')`;
  const key=(employmentId:string)=>sql`insert into pii_key(tenant_id,subject_employment_id,kid,wrapped_dek) values(${b.tenantId}::uuid,${employmentId}::uuid,${'probe-'+randomUUID().slice(0,8)},'fictional')`;
  expect({history:await attempt(H1,history(emp.P2)),key:await attempt(H1,key(emp.P2))}).toEqual({history:'42501',key:'42501'});
  expect({history:await attempt(H1,history(emp.P1)),key:await attempt(H1,key(emp.P1))}).toEqual({history:'ok',key:'ok'});
  expect({history:await attempt(G,history(emp.P2)),key:await attempt(G,key(emp.P2))}).toEqual({history:'ok',key:'ok'});
 });

 it('WITH CHECK keeps the employee\'s own writes: their own emergency contact and TP1 relief, never a colleague\'s',async()=>{
  expect(await attempt(E,insertFor('person_emergency_contact',ids.P1,b.tenantId))).toBe('ok');
  expect(await attempt(E,insertFor('tp1_relief',ids.P1,b.tenantId))).toBe('ok');
  expect(await attempt(E,insertFor('person_emergency_contact',ids.P2b,b.tenantId))).toBe('42501');
  expect(await attempt(E,insertFor('tp1_relief',ids.P2b,b.tenantId))).toBe('42501');
  // And nothing the employee could not write before: TP3 stays administrator-only (family has its own profile_direct
  // rules, 0683, which 10380 leaves alone).
  expect(await attempt(E,insertFor('employee_tp3',ids.P1,b.tenantId))).toBe('42501');
 });

 it('person_rls WITH CHECK: a C1 administrator still hires into C1 and updates C1 and login-only people; a C2-only person is out of reach',async()=>{
  const hired=await hireEmployee(H1,{person:{fullName:'Scope Ten New Hire',primaryEmail:`new-hire.${randomUUID().slice(0,8)}@scope10380.test`},
   companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:HIRED});
  expect((await owner.client<{n:number}[]>`select count(*)::int as n from person where id=${hired.personId}::uuid`)[0].n).toBe(1);
  const rename=(personId:string)=>withTenant(H1,async tx=>(await tx.execute(sql`update person set preferred_name=preferred_name where id=${personId}::uuid returning id`)).length);
  expect({c1:await rename(ids.P1),both:await rename(ids.P12),loginOnly:await rename(ids.L),c2:await rename(ids.P2)}).toEqual({c1:1,both:1,loginOnly:1,c2:0});
 });

 it('the photo screen refuses another company\'s person exactly like an unknown person, and still saves for a C1 person',async()=>{
  const outcome=async(personId:string)=>{
   try{await setPersonPhoto(H1,{personId,content:PNG,fileName:'fictional.png',mimeType:'image/png',sizeBytes:PNG.byteLength});return {name:'none',message:''};}
   catch(e){return {name:(e as Error).name,message:(e as Error).message};}
  };
  const unknown=await outcome(randomUUID());
  expect(unknown.name).not.toBe('none');
  expect(await outcome(ids.P2)).toEqual(unknown);
  expect(await outcome(ids.P1)).toEqual({name:'none',message:''});
 });

 it('overtime assignment members: under the installed rule a C1 administrator reads C1 members only (the 0558 text let them read C2\'s)',async()=>{
  // The rule text itself, on a scratch table holding a C1 and a C2 member, read as ai_hr_app; always rolled back.
  const [live]=await owner.client<{q:string}[]>`select qual as q from pg_policies where schemaname='public' and tablename='overtime_pattern_assignment_employment' and policyname='overtime_assignment_employment_read'`;
  const OLD=`tenant_id=app.current_tenant_id() AND(app.is_admin() OR employment_id=ANY((SELECT app.visible_employment_ids())::uuid[]) OR app.can_admin_payroll_employment(employment_id))`;
  const read=async(ctx:SessionContext,qual:string)=>{
   let seen:string[]=[];const rollback=new Error('rollback');
   try{
    await owner.client.begin(async tx=>{
     await tx.unsafe('create temporary table admin_scope_10380_members(tenant_id uuid not null,employment_id uuid not null) on commit drop');
     await tx.unsafe('alter table admin_scope_10380_members enable row level security');
     await tx.unsafe(`create policy members_read on admin_scope_10380_members for select using (${qual})`);
     await tx.unsafe('grant select on admin_scope_10380_members to ai_hr_app');
     await tx.unsafe(`insert into admin_scope_10380_members values ($1,$2),($1,$3),($1,$4)`,[b.tenantId,emp.P1,emp.P2,emp.P12c2]);
     await tx.unsafe(`select set_config('app.tenant_id',$1,true),set_config('app.user_id',$2,true),set_config('app.roles',$3,true),set_config('app.grants',$4,true)`,
      [ctx.tenantId,ctx.userId??'',(ctx.roles??[]).join(','),JSON.stringify(ctx.grants??[])]);
     await tx.unsafe('set local role ai_hr_app');
     const rows=await tx.unsafe('select employment_id::text as id from admin_scope_10380_members') as unknown as {id:string}[];
     seen=EMP_KEYS.filter(k=>rows.some(r=>r.id===emp[k]));
     throw rollback;
    });
   }catch(error){if(error!==rollback)throw error;}
   return seen;
  };
  expect(await read(H1,OLD),'0558 text').toEqual(['P1','P2','P12c2']);
  expect(await read(H1,live.q),'C1 administrator').toEqual(['P1']);
  expect(await read(G,live.q),'group administrator').toEqual(['P1','P2','P12c2']);
  expect(await read(E,live.q),'employee').toEqual(['P1']);
  // The payroll arm stays: the C2 Payroll partner reads C2's members.
  expect(await read(X,live.q),'C1 administrator, C2 Payroll partner').toEqual(['P1','P2','P12c2']);
 });

 it('installs exactly the migration\'s texts, and none of the rules keeps a bare administrator arm',async()=>{
  for(const r of RULES_10380){
   const source=rule10380(r.table,r.policy);
   expect(source.using!==null,`${r.table} USING set`).toBe(r.using);
   expect(source.check!==null,`${r.table} WITH CHECK set`).toBe(r.check);
   const [live]=await owner.client<{qual:string|null;with_check:string|null;cmd:string}[]>`select qual,with_check,cmd from pg_policies where schemaname='public' and tablename=${r.table} and policyname=${r.policy}`;
   const expected=await deparsedRule(owner.client as never,r.table,live.cmd==='SELECT'?'SELECT':'ALL',source.using??'true',source.check);
   if(r.using)expect(live.qual,`${r.table}.${r.policy} USING`).toBe(expected.qual);
   if(r.check)expect(live.with_check,`${r.table}.${r.policy} WITH CHECK`).toBe(expected.with_check);
   for(const text of [r.using?live.qual:null,r.check?live.with_check:null]){
    if(text===null)continue;
    const flat=text.replace(/\s+/g,' ');
    expect(flat,r.policy).toContain('app.is_group_admin()');
    // Every remaining is_admin() is AND-ed with a company scope, never a bare OR arm or a bare conjunct.
    expect(flat,r.policy).not.toMatch(/(?:\(|OR )\s*(?:\( SELECT )?app\.is_admin\(\)(?: AS is_admin\))?\s*(?:OR|\))/);
   }
  }
  expect(MIGRATION_10380).not.toMatch(/ALTER POLICY domain_event_read/);
 });

 it('leaves domain_event_read to its own migration (10390, owner "Narrow them (b)"), and no rule keeps a bare arm',async()=>{
  const [row]=await owner.client<{q:string}[]>`select qual as q from pg_policies where schemaname='public' and tablename='domain_event' and policyname='domain_event_read'`;
  expect(row.q.replace(/\s+/g,' ')).not.toContain('(app.is_admin() OR');
  const rows=await owner.client<{t:string;p:string;q:string}[]>`select p.tablename::text as t,p.policyname::text as p,p.qual as q
   from pg_policies p where p.schemaname='public' and p.cmd in ('SELECT','ALL') and p.permissive='PERMISSIVE' and strpos(p.qual,'app.is_admin()')>0
    and exists(select 1 from information_schema.columns c where c.table_schema='public' and c.table_name=p.tablename and c.column_name in ('employment_id','person_id','subject_employment_id','employee_employment_id'))
   order by 1,2`;
  const bare=rows.filter(r=>!/app\.is_admin\(\)(?: AS is_admin\))?\s*AND/.test(r.q.replace(/\s+/g,' '))).map(r=>`${r.t}.${r.p}`);
  console.info('[10380 remaining]',JSON.stringify(bare));
  for(const r of RULES_10380)expect(bare).not.toContain(`${r.table}.${r.policy}`);
  expect(bare).not.toContain('domain_event.domain_event_read');
 });
});
