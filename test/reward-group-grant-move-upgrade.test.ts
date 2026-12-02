/** Board df0567ea: the 8120 data move on a populated baseline. A disposable CI database is migrated through the
 * ordinary journal to the entry before 8120, populated with whole-group grants and Manage setup permissions grants in
 * every shape the move handles (two tenants), and then migrated through 8120. It proves, by count and by field
 * equality, that every group-wide setup grant (active or not) arrives in reward_group_role_grant unchanged (person, role,
 * dates, Active, reason, creator), several rows of one person and role merge as approved, an existing whole-group grant
 * of the same person and role keeps winning while active, company-scoped setup grants are not widened or changed, the
 * moved setup rows turn inactive, and one system Activity row per tenant lists the moves with their source ids.
 * No draft installer, disabled trigger or manufactured receipt; fictional data only. */
import {randomUUID} from 'node:crypto';
import {copyFileSync,mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import postgres from 'postgres';
import {migrate} from 'drizzle-orm/postgres-js/migrator';
import {expect,it} from 'vitest';
import {createDb} from '../db/client';

type Grant={tenant_id:string;user_id:string;role:string;active:boolean;revision:number;valid_from:string|null;valid_to:string|null;reason:string|null;created_by:string|null};
type Setup={id:string;tenant_id:string;user_id:string;company_id:string|null;role:string;valid_from:string;valid_to:string|null;active:boolean;reason:string;created_by:string;revision:number;updated_at:string};

// Migrating the whole journal to 8110 takes about two minutes on a hosted runner; three times that is the limit.
it('moves every group-wide setup grant into the one grant store unchanged and leaves company-scoped grants alone',async()=>{
 const journal=JSON.parse(readFileSync('db/migrations/meta/_journal.json','utf8')) as {entries:{tag:string;when:number;idx:number}[]};
 const boundary=journal.entries.findIndex(e=>e.tag==='8120_reward_group_grant_store');expect(boundary).toBeGreaterThan(0);
 const directory=mkdtempSync(join(tmpdir(),'aihr-group-grant-move-')),dbName='ai_hr_group_grant_move_'+randomUUID().replaceAll('-',''),url=new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
 expect(['127.0.0.1','localhost']).toContain(url.hostname);url.pathname='/postgres';const admin=postgres(url.toString(),{max:1,onnotice:()=>{}});url.pathname='/'+dbName;
 const target=createDb(url.toString(),{max:1});let created=false;
 try{
  await admin.unsafe(`CREATE DATABASE "${dbName}"`);created=true;mkdirSync(join(directory,'meta'));
  for(const entry of journal.entries.slice(0,boundary))copyFileSync('db/migrations/'+entry.tag+'.sql',join(directory,entry.tag+'.sql'));
  writeFileSync(join(directory,'meta/_journal.json'),JSON.stringify({...journal,entries:journal.entries.slice(0,boundary)}));
  await migrate(target.db,{migrationsFolder:directory});
  // Two tenants, each with a group administrator who wrote the setup grants.
  const id=()=>randomUUID();
  const t1=id(),t2=id(),c1=id(),c2=id(),a1=id(),a2=id();
  const u=Object.fromEntries(['u1','u2','u3','u4','u5','u6','u7','u8'].map(k=>[k,id()])) as Record<'u1'|'u2'|'u3'|'u4'|'u5'|'u6'|'u7'|'u8',string>;
  const ids:Record<string,string>={};
  const seed=async(tenant:string,company:string,adminUser:string,users:string[],work:(tx:postgres.TransactionSql)=>Promise<void>)=>target.client.begin(async tx=>{
   await tx`select set_config('app.tenant_id',${tenant},true),set_config('app.user_id',${adminUser},true),set_config('app.roles','super_admin',true),
    set_config('app.grants','[{"role":"super_admin","companyId":null}]',true)`;
   await tx`insert into tenant(id,workos_org_id,name) values(${tenant},${'org_'+randomUUID()},'Fictional grant-move tenant')`;
   await tx`insert into company(id,tenant_id,legal_name) values(${company},${tenant},'Fictional grant-move company')`;
   for(const user of [adminUser,...users]){const person=id();
    await tx`insert into person(id,tenant_id,full_name,primary_email) values(${person},${tenant},${'Fictional '+user.slice(0,8)},${randomUUID()+'@grant-move.test'})`;
    await tx`insert into app_user(id,tenant_id,person_id,workos_user_id) values(${user},${tenant},${person},${'user_'+randomUUID()})`;}
   await work(tx);
  });
  const setupRow=async(tx:postgres.TransactionSql,key:string,tenant:string,user:string,company:string|null,role:string,from:string,to:string|null,active:boolean,reason:string,by:string)=>{
   const [row]=await tx.unsafe('insert into reward_setup_grant(tenant_id,user_id,company_id,role,valid_from,valid_to,active,reason,created_by) values($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id',
    [tenant,user,company,role,from,to,active,reason,by]) as unknown as {id:string}[];ids[key]=row.id;};
  await seed(t1,c1,a1,[u.u1,u.u2,u.u3,u.u4,u.u5,u.u6,u.u7],async tx=>{
   await setupRow(tx,'s1',t1,u.u1,null,'gr','2026-11-06',null,true,'Group Rewards for the whole group (fictional)',a1);
   await setupRow(tx,'s2',t1,u.u2,null,'ctro','2026-01-01','2026-09-30',false,'CTRO for the first three quarters (fictional)',a1);
   await setupRow(tx,'s3a',t1,u.u3,null,'gr','2025-01-01','2025-12-31',false,'Earlier Group Rewards term (fictional)',a1);
   await setupRow(tx,'s3b',t1,u.u3,null,'gr','2026-02-01',null,true,'Current Group Rewards term (fictional)',a1);
   await setupRow(tx,'s4',t1,u.u4,null,'gr','2026-03-01',null,true,'Setup grant beside an active whole-group grant (fictional)',a1);
   await setupRow(tx,'s5',t1,u.u5,null,'ctro','2026-04-01','2027-01-31',true,'Setup grant beside an inactive whole-group grant (fictional)',a1);
   await setupRow(tx,'s6',t1,u.u6,c1,'gr','2026-06-01',null,true,'Company-only Group Rewards (fictional)',a1);
   await tx`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision) values(${t1},${u.u4},'gr',true,2),(${t1},${u.u5},'ctro',false,4),(${t1},${u.u7},'ec',true,1)`;
  });
  await seed(t2,c2,a2,[u.u8],async tx=>{
   await setupRow(tx,'s8',t2,u.u8,null,'gr','2026-05-05',null,true,'Second tenant Group Rewards (fictional)',a2);
  });
  const grants=async()=>target.client<Grant[]>`select tenant_id::text,user_id::text,role,active,revision,null::text as valid_from,null::text as valid_to,null::text as reason,null::text as created_by
   from reward_group_role_grant order by tenant_id,user_id,role`;
  const setups=async()=>target.client<Setup[]>`select id::text,tenant_id::text,user_id::text,company_id::text,role,valid_from::text,valid_to::text,active,reason,created_by::text,revision,updated_at::text
   from reward_setup_grant order by id`;
  const beforeGrants=await grants(),beforeSetups=await setups();
  expect(beforeGrants).toHaveLength(3);expect(beforeSetups).toHaveLength(8);

  copyFileSync('db/migrations/8120_reward_group_grant_store.sql',join(directory,'8120_reward_group_grant_store.sql'));
  writeFileSync(join(directory,'meta/_journal.json'),JSON.stringify({...journal,entries:journal.entries.slice(0,boundary+1)}));
  await migrate(target.db,{migrationsFolder:directory});

  const after=await target.client<Grant[]>`select tenant_id::text,user_id::text,role,active,revision,valid_from::text,valid_to::text,reason,created_by::text
   from reward_group_role_grant order by tenant_id,user_id,role`;
  // Count: the three existing grants plus one per person and role that had only group-wide setup grants (u1, u2, u3, u8).
  expect(after).toHaveLength(beforeGrants.length+4);
  const grant=(tenant:string,user:string,role:string)=>after.find(g=>g.tenant_id===tenant&&g.user_id===user&&g.role===role);
  // Field equality with the single group-wide setup grant it came from.
  for(const [tenant,key,user] of [[t1,'s1',u.u1],[t1,'s2',u.u2],[t2,'s8',u.u8]] as const){
   const s=beforeSetups.find(x=>x.id===ids[key])!;
   expect(grant(tenant,user,s.role),key).toEqual({tenant_id:s.tenant_id,user_id:s.user_id,role:s.role,active:s.active,revision:1,valid_from:s.valid_from,valid_to:s.valid_to,reason:s.reason,created_by:s.created_by});
  }
  // Several rows of one person and role: the active one gives the dates, reason and creator.
  expect(grant(t1,u.u3,'gr')).toMatchObject({active:true,revision:1,valid_from:'2026-02-01',valid_to:null,reason:'Current Group Rewards term (fictional)',created_by:a1});
  // An existing active whole-group grant stays active and open-ended, and gains the reason and creator.
  expect(grant(t1,u.u4,'gr')).toMatchObject({active:true,revision:3,valid_from:null,valid_to:null,reason:'Setup grant beside an active whole-group grant (fictional)',created_by:a1});
  // An existing inactive whole-group grant takes the active setup grant's values.
  expect(grant(t1,u.u5,'ctro')).toMatchObject({active:true,revision:5,valid_from:'2026-04-01',valid_to:'2027-01-31',reason:'Setup grant beside an inactive whole-group grant (fictional)'});
  // A grant with no setup counterpart is unchanged, with the new columns NULL; the company-scoped one gains no grant.
  expect(grant(t1,u.u7,'ec')).toEqual({tenant_id:t1,user_id:u.u7,role:'ec',active:true,revision:1,valid_from:null,valid_to:null,reason:null,created_by:null});
  expect(after.some(g=>g.user_id===u.u6)).toBe(false);
  // The setup store: company-scoped rows untouched; every group-wide row inactive, otherwise unchanged.
  const afterSetups=await setups();
  expect(afterSetups.find(x=>x.id===ids.s6)).toEqual(beforeSetups.find(x=>x.id===ids.s6));
  for(const s of beforeSetups.filter(x=>x.company_id===null)){
   const a=afterSetups.find(x=>x.id===s.id)!;
   const {active:_a,revision:_r,updated_at:_u,...same}=s,{active:aa,revision:ar,updated_at:_u2,...sameAfter}=a;
   expect(sameAfter,s.id).toEqual(same);expect(aa,s.id).toBe(false);expect(ar,s.id).toBe(s.active?s.revision+1:s.revision);
  }
  // One system Activity row per tenant naming each moved grant and its source setup grants.
  const moved=await target.client<{tenant_id:string;actor_kind:string;changed_count:number;summary:{lines:{key:string;before:string;after:string}[]}}[]>`
   select tenant_id::text,actor_kind,changed_count,summary from reward_config_change where area='group_role' and action='moved' order by tenant_id`;
  expect(moved.map(m=>[m.tenant_id,m.actor_kind,m.changed_count]).sort()).toEqual([[t1,'system',5],[t2,'system',1]].sort());
  const t1Lines=moved.find(m=>m.tenant_id===t1)!.summary.lines;
  expect(t1Lines.find(l=>l.key===`gr:${u.u3}`)?.before).toBe(`Set-up grant ${[ids.s3a,ids.s3b].join(', ')}`);
  expect(t1Lines.find(l=>l.key===`gr:${u.u1}`)?.after).toBe('Active · 2026-11-06 – open');
  // The application role can no longer write the old store; reading it stays possible.
  const acl=await target.client<{insert:boolean;update:boolean;select:boolean}[]>`select has_table_privilege('ai_hr_app','public.reward_setup_grant','INSERT') as insert,
   has_table_privilege('ai_hr_app','public.reward_setup_grant','UPDATE') as update,has_table_privilege('ai_hr_app','public.reward_setup_grant','SELECT') as select`;
  expect(acl).toEqual([{insert:false,update:false,select:true}]);
 }finally{await target.client.end({timeout:5});if(created)await admin.unsafe(`DROP DATABASE "${dbName}" WITH (FORCE)`);await admin.end({timeout:5});rmSync(directory,{recursive:true,force:true});}
},480_000);
