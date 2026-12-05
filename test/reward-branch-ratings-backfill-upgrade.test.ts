/** Boards 36a2e10b + a40dcebd: the 8290 backfill on a populated baseline. A disposable CI database is migrated through
 * the ordinary journal to the entry before 8290 and populated with branch-factor reviews in every shape the backfill
 * handles (two tenants, three companies, 175 reviewed people, two reward years): open reviews whose people name a
 * branch matching an active System Labels › Branch value, a name two companies share, an inactive label, a rating the
 * engine does not know, a person with only a segment, an invalid segment, an approved review, a withdrawn review and a
 * review on the standard bonus. It then migrates through 8290 and proves the reported counts, the rating-table rows
 * (code, name, company, label link, rating), the people's YER Branch and segment, that only the approved review is
 * recorded as legacy, and that no review or entry changes. The fixture rows are written by the database owner with
 * triggers off for the fixture transaction only (session_replication_role); the upgrade itself runs as the ordinary
 * migrator with every guard on. Fictional data only. */
import {randomUUID} from 'node:crypto';
import {copyFileSync,mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import postgres from 'postgres';
import {drizzle} from 'drizzle-orm/postgres-js';
import {migrate} from 'drizzle-orm/postgres-js/migrator';
import {expect,it} from 'vitest';
import {defaultPolicy,emptyFacts,emptyRecommendation} from '../packs/rewards/model';

const factors={Sales:[0,8000,10000,12000,14000],'Non-sales':[0,9000,10000,11000,12000],'Non-exec':[0,9000,10000,11000,12000]};
const policy=(year:number,bonusStructure:'branch'|'standard',branchRatings:Record<string,string>)=>JSON.stringify({...defaultPolicy(year),bonusStructure,branchFactors:factors,branchRatings});

// Migrating the whole journal to the entry before 8290 takes a few minutes on a hosted runner.
it('backfills the open reviews\' branches, ratings, YER Branches and segments once, and records only the approved review as legacy',async()=>{
 const journal=JSON.parse(readFileSync('db/migrations/meta/_journal.json','utf8')) as {entries:{tag:string;when:number;idx:number}[]};
 const boundary=journal.entries.findIndex(e=>e.tag==='8290_reward_branch_ratings');expect(boundary).toBeGreaterThan(0);
 const directory=mkdtempSync(join(tmpdir(),'aihr-branch-backfill-')),dbName='ai_hr_branch_backfill_'+randomUUID().replaceAll('-',''),url=new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
 expect(['127.0.0.1','localhost']).toContain(url.hostname);url.pathname='/postgres';const admin=postgres(url.toString(),{max:1,onnotice:()=>{}});url.pathname='/'+dbName;
 const notices:string[]=[];
 const client=postgres(url.toString(),{max:1,onnotice:n=>{if(String(n.message).startsWith('36a2e10b/a40dcebd'))notices.push(String(n.message));}});
 const db=drizzle(client);let created=false;
 try{
  await admin.unsafe(`CREATE DATABASE "${dbName}"`);created=true;mkdirSync(join(directory,'meta'));
  for(const entry of journal.entries.slice(0,boundary))copyFileSync('db/migrations/'+entry.tag+'.sql',join(directory,entry.tag+'.sql'));
  writeFileSync(join(directory,'meta/_journal.json'),JSON.stringify({...journal,entries:journal.entries.slice(0,boundary)}));
  await migrate(db,{migrationsFolder:directory});

  const t1=randomUUID(),t2=randomUUID(),c1=randomUUID(),c2=randomUUID(),c3=randomUUID(),c9=randomUUID();
  const u={u1:randomUUID(),u2:randomUUID(),u3:randomUUID(),u4:randomUUID(),u5:randomUUID(),u6:randomUUID(),u9:randomUUID()};
  const label={klang:randomUUID(),old:randomUUID()};
  await client.begin(async tx=>{
   await tx`set local session_replication_role=replica`;
   const users:Record<string,string>={};
   for(const [tenant,name] of [[t1,'Fictional branch backfill group'],[t2,'Fictional second group']] as const){
    await tx`insert into tenant(id,workos_org_id,name) values(${tenant},${'org_'+randomUUID()},${name})`;
    const person=randomUUID(),user=randomUUID();users[tenant]=user;
    await tx`insert into person(id,tenant_id,full_name,primary_email) values(${person},${tenant},'Fictional Group Rewards',${randomUUID()+'@branch-backfill.test'})`;
    await tx`insert into app_user(id,tenant_id,person_id,workos_user_id) values(${user},${tenant},${person},${'user_'+randomUUID()})`;
   }
   for(const [id,tenant,name,short] of [[c1,t1,'Fictional Hardware Sdn Bhd','C1L'],[c2,t1,'Fictional Hardware Utara Sdn Bhd','C2L'],[c3,t1,'Fictional Trading Sdn Bhd',null],[c9,t2,'Fictional Other Group Sdn Bhd',null]] as const)
    await tx`insert into company(id,tenant_id,legal_name,company_label) values(${id},${tenant},${name},${short})`;
   await tx`insert into profile_option(id,tenant_id,category,value,label,is_active) values(${label.klang},${t1},'branch','KLG','Klang',true),(${label.old},${t1},'branch','OTN','Old Town',false)`;
   // People: E1..E100 in the first company, F1..F40 in the second, G1..G10 in the third, H1..H5 in the other tenant.
   for(const [tenant,company,prefix,count] of [[t1,c1,'E',100],[t1,c2,'F',40],[t1,c3,'G',10],[t2,c9,'H',5]] as const){
    await tx`with p as (insert into person(id,tenant_id,full_name,primary_email)
      select gen_random_uuid(),${tenant},'Fictional '||${prefix}||n,${prefix}||n||'-'||${randomUUID()}||'@branch-backfill.test' from generate_series(1,${count}) n returning id,full_name)
     insert into employment(tenant_id,person_id,company_id,employee_code,hired_on) select ${tenant},p.id,${company},substr(p.full_name,11),'2022-01-01' from p`;
   }
   const cycles:Record<string,string>={};
   for(const [key,tenant,year] of [['t1-2026',t1,2026],['t1-2025',t1,2025],['t2-2026',t2,2026]] as const){
    const [cycle]=await tx`insert into reward_cycle(tenant_id,name,year,created_by) values(${tenant},${'Fictional '+year},${year},${users[tenant]}) returning id`;cycles[key]=cycle.id;
   }
   // One business unit per review: a cycle holds one annual review per company and business unit.
   const unit=async(id:string,tenant:string,company:string,cycle:string,year:number,status:string,structure:'branch'|'standard',ratings:Record<string,string>)=>{
    const [bu]=await tx`insert into business_unit(tenant_id,company_id,code,name) values(${tenant},${company},${'BU-'+id.slice(0,8)},'Fictional unit') returning id`;
    await tx`insert into reward_unit(id,tenant_id,cycle_id,company_id,business_unit_id,created_by,policy,snapshot_date,status)
     values(${id},${tenant},${cycle},${company},${bu.id},${users[tenant]},${policy(year,structure,ratings)}::jsonb,${`${year}-12-31`},${status})`;
   };
   await unit(u.u1,t1,c1,cycles['t1-2026'],2026,'draft','branch',{Klang:'AE',Ipoh:'ME',Bogus:'XX'});
   await unit(u.u2,t1,c2,cycles['t1-2026'],2026,'bg','branch',{Ipoh:'BE'});
   await unit(u.u3,t1,c1,cycles['t1-2026'],2026,'approved','branch',{Penang:'OU'});
   await unit(u.u4,t1,c3,cycles['t1-2026'],2026,'draft','standard',{});
   await unit(u.u5,t1,c3,cycles['t1-2026'],2026,'withdrawn','branch',{Melaka:'AE'});
   await unit(u.u6,t1,c1,cycles['t1-2025'],2025,'draft','branch',{});
   await unit(u.u9,t2,c9,cycles['t2-2026'],2026,'draft','branch',{Klang:'UA'});
   const facts=JSON.stringify({...emptyFacts(),reviewed:true}),recommendation=JSON.stringify(emptyRecommendation());
   // entries(unit, people prefix, last number, branch by number, segment by number) as SQL over the employee number n.
   const entries=async(unitId:string,tenant:string,prefix:string,last:number,branch:string,segment:string)=>tx.unsafe(`
    insert into reward_entry(tenant_id,unit_id,employment_id,source,facts,recommendation)
    select e.tenant_id,$1::uuid,e.id,jsonb_build_object('employmentId',e.id::text,'personId',e.person_id::text,'employeeCode',e.employee_code,'name','Fictional '||e.employee_code),
     $2::jsonb||jsonb_build_object('branch',${branch},'segment',${segment}),$3::jsonb
    from (select e.*,substr(e.employee_code,2)::integer as n from employment e where e.tenant_id=$4::uuid and e.employee_code like $5) e where e.n<=$6`,
    [unitId,facts,recommendation,tenant,prefix+'%',last]);
   await entries(u.u1,t1,'E',100,`(array['Klang','Ipoh','Old Town',''])[e.n%4+1]`,`(array['Sales','Non-sales','bad'])[e.n%3+1]`);
   await entries(u.u2,t1,'F',40,`'Ipoh'`,`'Sales'`);
   await entries(u.u3,t1,'E',10,`'Penang'`,`'Sales'`);
   await entries(u.u4,t1,'G',10,`'Klang'`,`'Sales'`);
   await entries(u.u5,t1,'G',10,`'Melaka'`,`'Sales'`);
   await entries(u.u6,t1,'E',20,`'klang'`,`'Non-exec'`);
   await entries(u.u9,t2,'H',5,`'Klang'`,`''`);
  });
  const reviews=()=>client`select u.id::text,u.status,u.revision,u.policy,u.updated_at::text,
   (select jsonb_agg(jsonb_build_array(e.employment_id,e.facts,e.updated_at) order by e.employment_id) from reward_entry e where e.unit_id=u.id) as entries
   from reward_unit u order by u.id`;
  const before=await reviews();
  expect(before).toHaveLength(7);
  expect((await client`select count(*)::integer as n from reward_entry`)[0].n).toBe(100+40+10+10+10+20+5);

  copyFileSync('db/migrations/8290_reward_branch_ratings.sql',join(directory,'8290_reward_branch_ratings.sql'));
  writeFileSync(join(directory,'meta/_journal.json'),JSON.stringify({...journal,entries:journal.entries.slice(0,boundary+1)}));
  await migrate(db,{migrationsFolder:directory});

  // People with a value: E1..E100 except those with no branch and an invalid segment (n%4=3 and n%3=2: n=11,23,…,95,
  // eight people), F1..F40, E1..E20 again for 2025, and H1..H5 (a branch, no segment).
  const expectedPeople=Array.from({length:100},(_,i)=>i+1).filter(n=>!(n%4===3&&n%3===2)).length+40+20+5;
  expect(expectedPeople).toBe(157);
  expect(notices).toEqual([`36a2e10b/a40dcebd backfill: 7 branches of 7 names, ${expectedPeople} YER Branch values (a name not copied had a code clash)`]);

  const table=await client<{tenant:string;year:number;code:string;name:string;company:string;label:string|null;rating:string|null;note:string}[]>`
   select tenant_id::text as tenant,reward_year as year,code,name,company_id::text as company,system_label_id::text as label,rating,note from reward_branch_rating order by tenant_id=${t2},reward_year,code`;
  expect(table.map(r=>[r.tenant===t1?'t1':'t2',r.year,r.code,r.name,r.company===c1?'c1':r.company===c2?'c2':r.company===c9?'c9':'other',r.label===label.klang?'KLG label':r.label,r.rating])).toEqual([
   ['t1',2025,'KLG','klang','c1','KLG label',null],
   ['t1',2026,'Bogus','Bogus','c1',null,null],
   ['t1',2026,'Ipoh-C1L','Ipoh','c1',null,'ME'],
   ['t1',2026,'Ipoh-C2L','Ipoh','c2',null,'BE'],
   ['t1',2026,'KLG','Klang','c1','KLG label','AE'],
   ['t1',2026,'Old Town','Old Town','c1',null,null],
   ['t2',2026,'Klang','Klang','c9',null,'UA'],
  ]);
  for(const row of table)expect(row.note).toMatch(/^Copied from the review's own branch rating table on \d{2} [A-Z][a-z]{2} \d{4}$/);

  const yer=await client<{code:string;year:number;branch:string|null;segment:string|null;source:string}[]>`
   select e.employee_code as code,y.reward_year as year,b.code as branch,y.segment,y.source from reward_yer_branch y join employment e on e.id=y.employment_id
   left join reward_branch_rating b on b.id=y.branch_rating_id order by y.reward_year,e.employee_code`;
  expect(yer).toHaveLength(expectedPeople);
  expect(new Set(yer.map(r=>r.source))).toEqual(new Set(['backfill']));
  const of=(code:string,year=2026)=>{const r=yer.find(x=>x.code===code&&x.year===year);return r?[r.branch,r.segment]:null;};
  expect(of('E4')).toEqual(['KLG','Non-sales']);      // n%4=0 Klang, n%3=1 Non-sales
  expect(of('E5')).toEqual(['Ipoh-C1L',null]);       // n%4=1 Ipoh, n%3=2 invalid segment
  expect(of('E6')).toEqual(['Old Town','Sales']);     // n%4=2 Old Town (inactive label), n%3=0 Sales
  expect(of('E3')).toEqual([null,'Sales']);           // n%4=3 no branch, n%3=0 Sales: segment only
  expect(of('E11')).toBeNull();                       // no branch and an invalid segment
  expect(of('F7')).toEqual(['Ipoh-C2L','Sales']);
  expect(of('E1',2025)).toEqual(['KLG','Non-exec']);
  expect(of('G1')).toBeNull();                        // standard bonus and withdrawn reviews give nothing
  expect(of('H3')).toEqual(['Klang',null]);

  const legacy=await client<{unit:string}[]>`select unit_id::text as unit from reward_branch_legacy`;
  expect(legacy.map(r=>r.unit)).toEqual([u.u3]);
  // The reviews and their entries are untouched: Data Centre and the table now own the values.
  expect(await reviews()).toEqual(before);
  // Once: the backfill is part of the migration, so the ledger has it applied once and a second migrate changes nothing.
  notices.length=0;await migrate(db,{migrationsFolder:directory});expect(notices).toEqual([]);
  expect((await client`select count(*)::integer as n from reward_branch_rating`)[0].n).toBe(7);
 }finally{await client.end({timeout:5});if(created)await admin.unsafe(`DROP DATABASE "${dbName}" WITH (FORCE)`);await admin.end({timeout:5});rmSync(directory,{recursive:true,force:true});}
},600_000);
