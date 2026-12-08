/** Board 6b85f06a (migration 8610): Rewards access has one owner. A disposable CI database is migrated through the
 * ordinary journal to the entry before 8610 and populated with every kind of Rewards access holder (whole-group Group
 * Rewards, CTRO, Executive Chairman and HR Admin (Rewards) grants, a review seat, a whole-group Payroll scope grant, a
 * company set-up grant) and with Security Center administrators (a group-wide HR Admin, a system administrator, a
 * company HR Admin whose company has a child company, an archived HR Admin, a Group Rewards holder and a seat holder who
 * also hold a Security Center role), in two tenants. Each person's effective Rewards access is read as the application
 * role through the Rewards predicates (company administration of each company, full set-up rights, the companies they
 * may configure, ER cases, whole-group roles, the review's access and roles) before and after 8610 is applied.
 * It proves:
 *  - no broadening: no answer for anyone grows, except the one documented case (a Rewards-only whole-group HR Admin
 *    (Rewards) grant now also answers "HR Admin of the company", which before 8610 only Security Center gave);
 *  - every Rewards role holder keeps exactly the access they had (field by field);
 *  - Security Center administrators lose all Rewards access, and those with no Rewards grant of their own are listed once
 *    as Pending confirmation with the scope they effectively had (whole group, or the companies and their children);
 *    the archived login and the holders of a Rewards grant or seat are not listed;
 *  - one system Activity row per tenant records the carry-over; the other tenant's rows stay its own.
 * No draft installer, disabled trigger at migration time or manufactured receipt; fictional data only. */
import {randomUUID} from 'node:crypto';
import {copyFileSync,mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import postgres from 'postgres';
import {migrate} from 'drizzle-orm/postgres-js/migrator';
import {expect,it} from 'vitest';
import {createDb} from '../db/client';

type Access={adminC1:boolean;adminC2:boolean;adminC3:boolean;full:boolean;editor:string[];anywhere:boolean;er:boolean;groupRoles:string[];unit:boolean;unitRoles:string[]};
const KEYS:(keyof Access)[]=['adminC1','adminC2','adminC3','full','editor','anywhere','er','groupRoles','unit','unitRoles'];
const grows=(before:Access,after:Access)=>KEYS.filter(k=>{
 const b=before[k],a=after[k];
 return Array.isArray(a)?a.some(x=>!(b as string[]).includes(x)):a===true&&b!==true;
});

it('keeps every Rewards role holder\'s access, removes Security Center access without broadening anyone, and lists the carry-over',async()=>{
 const journal=JSON.parse(readFileSync('db/migrations/meta/_journal.json','utf8')) as {entries:{tag:string;when:number;idx:number}[]};
 const boundary=journal.entries.findIndex(e=>e.tag==='8610_reward_access_single_owner');expect(boundary).toBeGreaterThan(0);
 const directory=mkdtempSync(join(tmpdir(),'aihr-reward-access-8610-')),dbName='ai_hr_reward_access_8610_'+randomUUID().replaceAll('-',''),url=new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
 expect(['127.0.0.1','localhost']).toContain(url.hostname);url.pathname='/postgres';const admin=postgres(url.toString(),{max:1,onnotice:()=>{}});url.pathname='/'+dbName;
 const target=createDb(url.toString(),{max:1});let created=false;
 try{
  await admin.unsafe(`CREATE DATABASE "${dbName}"`);created=true;mkdirSync(join(directory,'meta'));
  for(const entry of journal.entries.slice(0,boundary))copyFileSync('db/migrations/'+entry.tag+'.sql',join(directory,entry.tag+'.sql'));
  writeFileSync(join(directory,'meta/_journal.json'),JSON.stringify({...journal,entries:journal.entries.slice(0,boundary)}));
  await migrate(target.db,{migrationsFolder:directory});

  const id=()=>randomUUID();
  const t1=id(),t2=id(),c1=id(),c2=id(),c3=id(),d1=id(),bu=id(),cycle=id(),unit=id();
  const who=['gr','ctro','ec','hrr','seat','payroll','setup','scGroup','scSuper','scCompany','scArchived','grAndSc','seatAndSc','foreignSc','foreignGr'] as const;
  type Who=(typeof who)[number];
  const u=Object.fromEntries(who.map(k=>[k,id()])) as Record<Who,string>;
  const roles:Record<Who,{role:string;company:string|null}[]>={gr:[],ctro:[],ec:[],hrr:[],seat:[],payroll:[],setup:[],
   scGroup:[{role:'hr_admin',company:null}],scSuper:[{role:'super_admin',company:null}],scCompany:[{role:'hr_admin',company:c1}],scArchived:[{role:'hr_admin',company:null}],
   grAndSc:[{role:'hr_admin',company:null}],seatAndSc:[{role:'hr_admin',company:null}],foreignSc:[{role:'hr_admin',company:null}],foreignGr:[]};
  const tenantOf=(k:Who)=>k.startsWith('foreign')?t2:t1;
  // Seeded as the owner in replica mode (no trigger runs), exactly the rows a populated installation holds.
  await target.client.begin(async tx=>{
   await tx`set local session_replication_role=replica`;
   for(const [tenant,company] of [[t1,c1],[t2,d1]] as const){
    await tx`insert into tenant(id,workos_org_id,name) values(${tenant},${'org_'+randomUUID()},'Fictional 8610 tenant')`;
    await tx`insert into company(id,tenant_id,legal_name) values(${company},${tenant},'Fictional 8610 parent company')`;
   }
   await tx`insert into company(id,tenant_id,legal_name,parent_company_id) values(${c2},${t1},'Fictional 8610 child company',${c1})`;
   await tx`insert into company(id,tenant_id,legal_name) values(${c3},${t1},'Fictional 8610 other company')`;
   for(const k of who){
    const person=id(),tenant=tenantOf(k);
    await tx`insert into person(id,tenant_id,full_name,primary_email) values(${person},${tenant},${'Fictional 8610 '+k},${randomUUID()+'@reward-access-8610.test'})`;
    await tx`insert into app_user(id,tenant_id,person_id,workos_user_id,archived_at) values(${u[k]},${tenant},${person},${'user_'+randomUUID()},${k==='scArchived'?new Date().toISOString():null})`;
    await tx`insert into employment(tenant_id,person_id,company_id,hired_on,employee_code) values(${tenant},${person},${tenant===t1?c3:d1},'2020-01-01',${'R86-'+randomUUID().slice(0,8)})`;
    await tx`insert into role_assignment(tenant_id,app_user_id,role,company_id) values(${tenant},${u[k]},'employee',null)`;
    for(const r of roles[k])await tx.unsafe('insert into role_assignment(tenant_id,app_user_id,role,company_id) values($1,$2,$3,$4)',[tenant,u[k],r.role,r.company]);
   }
   const by=u.gr;
   for(const [k,role] of [['gr','gr'],['ctro','ctro'],['ec','ec'],['hrr','hr_admin'],['grAndSc','gr']] as const)
    await tx`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision,valid_from,reason,created_by) values(${t1},${u[k]},${role},true,1,'2020-01-01','Fictional 8610 whole-group grant',${by})`;
   await tx`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision,valid_from,reason,created_by) values(${t2},${u.foreignGr},'gr',true,1,'2020-01-01','Fictional 8610 foreign grant',${u.foreignGr})`;
   await tx`insert into business_unit(id,tenant_id,company_id,code,name) values(${bu},${t1},${c1},'R86','Fictional 8610 unit')`;
   await tx`insert into reward_cycle(id,tenant_id,name,year,created_by) values(${cycle},${t1},'Fictional 8610 cycle',2026,${by})`;
   await tx`insert into reward_unit(id,tenant_id,cycle_id,company_id,business_unit_id,policy,snapshot_date,created_by,preparation_required) values(${unit},${t1},${cycle},${c1},${bu},'{}'::jsonb,'2026-10-31',${by},false)`;
   for(const k of ['seat','seatAndSc'] as const)
    await tx`insert into reward_member(tenant_id,unit_id,user_id,role,valid_from) values(${t1},${unit},${u[k]},'payroll','2020-01-01')`;
   await tx`insert into reward_scope_grant(tenant_id,cycle_id,user_id,role,whole_group,company_ids,valid_from,status,reason,updated_by) values(${t1},${cycle},${u.payroll},'payroll',true,'{}','2020-01-01','active','Fictional 8610 Payroll grant',${by})`;
   await tx`insert into reward_setup_grant(tenant_id,user_id,company_id,role,valid_from,active,reason,created_by) values(${t1},${u.setup},${c3},'gr','2020-01-01',true,'Fictional 8610 company set-up grant',${by})`;
  });

  // Each person's effective Rewards access, read as the application role with the person's own session.
  const probe=async(k:Who):Promise<Access>=>target.client.begin(async tx=>{
   const claims=[{role:'employee',companyId:null},...roles[k].map(r=>({role:r.role,companyId:r.company}))];
   await tx`select set_config('app.tenant_id',${tenantOf(k)},true),set_config('app.user_id',${u[k]},true),set_config('app.roles',${[...new Set(claims.map(c=>c.role))].join(',')},true),
    set_config('app.grants',${JSON.stringify(claims)},true)`;
   await tx`set local role ai_hr_app`;
   const [row]=await tx<{a1:boolean|null;a2:boolean|null;a3:boolean|null;full:boolean|null;editor:string[]|null;anywhere:boolean|null;er:boolean|null;groupRoles:string[];unit:boolean|null;unitRoles:string[]}[]>`
    select app.reward_admin(${c1}::uuid) as a1,app.reward_admin(${c2}::uuid) as a2,app.reward_admin(${c3}::uuid) as a3,app.reward_full_config_admin() as full,
     app.reward_config_editor_companies()::text[] as editor,app.reward_config_editor_anywhere() as anywhere,app.reward_er_case_allowed() as er,
     array(select r from app.reward_current_group_roles() r order by 1) as "groupRoles",app.reward_access(${unit}::uuid) as unit,
     array(select r from app.reward_roles(${unit}::uuid) r order by 1) as "unitRoles"`;
   return {adminC1:!!row.a1,adminC2:!!row.a2,adminC3:!!row.a3,full:!!row.full,editor:[...(row.editor??[])].sort(),anywhere:!!row.anywhere,er:!!row.er,
    groupRoles:row.groupRoles,unit:!!row.unit,unitRoles:row.unitRoles};
  });
  const before=Object.fromEntries(await Promise.all(who.map(async k=>[k,await probe(k)] as const))) as Record<Who,Access>;
  // The fixture is meaningful: Security Center administrators had Rewards access before 8610.
  expect(before.scGroup.adminC1&&before.scSuper.adminC1&&before.scCompany.adminC1&&before.scCompany.adminC2).toBe(true);
  expect(before.scCompany.adminC3).toBe(false);
  expect(before.gr.groupRoles).toEqual(['gr']);expect(before.seat.unit).toBe(true);expect(before.setup.editor).toEqual([c3]);
  const changesBefore=await target.client<{n:number}[]>`select count(*)::int as n from reward_config_change`;

  copyFileSync('db/migrations/8610_reward_access_single_owner.sql',join(directory,'8610_reward_access_single_owner.sql'));
  writeFileSync(join(directory,'meta/_journal.json'),JSON.stringify({...journal,entries:journal.entries.slice(0,boundary+1)}));
  await migrate(target.db,{migrationsFolder:directory});
  const after=Object.fromEntries(await Promise.all(who.map(async k=>[k,await probe(k)] as const))) as Record<Who,Access>;
  for(const k of who)console.log('RDACCESS_8610 '+JSON.stringify({who:k,before:before[k],after:after[k]}));

  // No broadening, for anyone, except the documented Rewards-only HR Admin (Rewards) answer.
  for(const k of who){
   const grown=grows(before[k],after[k]);
   if(k==='hrr')expect(grown.every(g=>['adminC1','adminC2','adminC3','unit','unitRoles'].includes(g)),`${k}: ${grown.join(',')}`).toBe(true);
   else expect(grown,k).toEqual([]);
  }
  expect([after.hrr.adminC1,after.hrr.adminC2,after.hrr.adminC3]).toEqual([true,true,true]);
  // Every Rewards role holder keeps exactly what they had.
  for(const k of ['gr','ctro','ec','seat','payroll','setup','foreignGr'] as const)expect(after[k],k).toEqual(before[k]);
  // A Rewards role holder who was also a Security Center administrator keeps exactly their Rewards role's access.
  expect(after.grAndSc).toEqual({...after.gr});
  expect(after.seatAndSc).toEqual(after.seat);
  // Security Center administrators: no Rewards access at all.
  const none:Access={adminC1:false,adminC2:false,adminC3:false,full:false,editor:[],anywhere:false,er:false,groupRoles:[],unit:false,unitRoles:[]};
  for(const k of ['scGroup','scSuper','scCompany','scArchived','foreignSc'] as const)expect(after[k],k).toEqual(none);

  // The carry-over list: once per Security Center administrator with no Rewards grant or seat of their own.
  const carry=await target.client<{tenant_id:string;user_id:string;source_role:string;source_company_ids:string[];proposed_whole_group:boolean;proposed_company_ids:string[];state:string}[]>`
   select tenant_id::text,user_id::text,source_role,source_company_ids::text[],proposed_whole_group,proposed_company_ids::text[],state from reward_access_carryover order by tenant_id,user_id`;
  const expected=[
   {tenant_id:t1,user_id:u.scGroup,source_role:'hr_admin_group',source_company_ids:[],proposed_whole_group:true,proposed_company_ids:[],state:'pending'},
   {tenant_id:t1,user_id:u.scSuper,source_role:'super_admin',source_company_ids:[],proposed_whole_group:true,proposed_company_ids:[],state:'pending'},
   {tenant_id:t1,user_id:u.scCompany,source_role:'hr_admin_company',source_company_ids:[c1],proposed_whole_group:false,proposed_company_ids:[c1,c2].sort(),state:'pending'},
   {tenant_id:t2,user_id:u.foreignSc,source_role:'hr_admin_group',source_company_ids:[],proposed_whole_group:true,proposed_company_ids:[],state:'pending'},
  ];
  const order=<T extends {tenant_id:string;user_id:string}>(rows:readonly T[])=>[...rows].sort((a,b)=>(a.tenant_id+a.user_id).localeCompare(b.tenant_id+b.user_id));
  expect(order(carry.map(r=>({...r,proposed_company_ids:[...r.proposed_company_ids].sort()})))).toEqual(order(expected));
  // One system Activity row per tenant.
  const logged=await target.client<{tenant_id:string;actor_kind:string;changed_count:number;keys:string[]}[]>`
   select tenant_id::text,actor_kind,changed_count,array(select l->>'key' from jsonb_array_elements(summary->'lines') l order by 1) as keys
   from reward_config_change where area='access' and action='carried-over' order by tenant_id`;
  expect(logged.map(l=>[l.tenant_id,l.actor_kind,l.changed_count]).sort()).toEqual([[t1,'system',3],[t2,'system',1]].sort());
  expect(logged.find(l=>l.tenant_id===t1)!.keys).toEqual([u.scCompany,u.scGroup,u.scSuper].map(x=>'carryover:'+x).sort());
  const changesAfter=await target.client<{n:number}[]>`select count(*)::int as n from reward_config_change`;
  expect(changesAfter[0].n).toBe(changesBefore[0].n+2);
  // The new tables: row security on, no application grant (owner definers only).
  const acl=await target.client<{rel:string;rls:boolean;app:boolean}[]>`select c.relname as rel,c.relrowsecurity as rls,has_table_privilege('ai_hr_app',c.oid,'SELECT') as app
   from pg_class c where c.oid in('public.reward_access_carryover'::regclass,'public.reward_access_review'::regclass) order by 1`;
  expect(acl).toEqual([{rel:'reward_access_carryover',rls:true,app:false},{rel:'reward_access_review',rls:true,app:false}]);
 }finally{await target.client.end({timeout:5});if(created)await admin.unsafe(`DROP DATABASE "${dbName}" WITH (FORCE)`);await admin.end({timeout:5});rmSync(directory,{recursive:true,force:true});}
},540_000);
