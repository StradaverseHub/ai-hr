/** AI-native S6b — migration 9500 on a populated baseline. A disposable CI database is migrated through the ordinary
 * journal to the entry before 9500 and populated with leave types, claim types, claim items and pay items whose names
 * cover the hand-decided fixtures in test/helpers/ai-sensitive-legacy.ts (English, Malay, mixed case, near misses and
 * non-ASCII letters that only a locale-aware lower() would fold), localized leave names and payslip labels, in two
 * tenants. It then migrates through 9500 and proves, in PostgreSQL itself:
 *  - each row is marked sensitive exactly when today's word list matches a name the application shows for it (the
 *    hand-decided value, today's SENSITIVE_LABEL and the frozen copy all agree), and the reported counts;
 *  - nothing else in any row changes, and no leave type's rule version moves (the replaced 0925 trigger skips a change
 *    to only the mark, and otherwise behaves exactly as before: an edit moves the version, a supplied version is
 *    overwritten);
 *  - a type created afterwards starts sensitive, and no company is strict with no row;
 *  - the per-company strict-setting table has row security and no application grant, and its two definers are the
 *    only way in;
 *  - a second migrate changes nothing.
 * The fixture rows are written by the database owner with triggers off for the fixture transaction only
 * (session_replication_role); the upgrade itself runs as the ordinary migrator with every guard on. Fictional only. */
import {randomUUID} from 'node:crypto';
import {copyFileSync,mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import postgres from 'postgres';
import {drizzle} from 'drizzle-orm/postgres-js';
import {migrate} from 'drizzle-orm/postgres-js/migrator';
import {expect,it} from 'vitest';
import {SENSITIVE_LABEL} from '../core/harness/disclosure';
import {AI_SENSITIVE_TABLES,NAME_FIXTURES,legacyAiSensitive,type AiSensitiveTable} from './helpers/ai-sensitive-legacy';

type Row=Record<string,unknown>;
type Fixture={table:AiSensitiveTable;tenant:'t1'|'t2';values:Row;expected:boolean};

// Migrating the whole journal to the entry before 9500 takes a few minutes on a hosted runner (the 8290 backfill
// test, the same shape, is given the same ten minutes).
it('marks existing types sensitive exactly where today\'s word list matches a shown name, changes nothing else, and makes new types sensitive',async()=>{
 const journal=JSON.parse(readFileSync('db/migrations/meta/_journal.json','utf8')) as {entries:{tag:string;when:number;idx:number}[]};
 const boundary=journal.entries.findIndex(e=>e.tag==='9500_ai_sensitive_type_mark');expect(boundary).toBeGreaterThan(0);
 const directory=mkdtempSync(join(tmpdir(),'aihr-ai-sensitive-')),dbName='ai_hr_ai_sensitive_'+randomUUID().replaceAll('-',''),url=new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
 expect(['127.0.0.1','localhost']).toContain(url.hostname);url.pathname='/postgres';const admin=postgres(url.toString(),{max:1,onnotice:()=>{}});url.pathname='/'+dbName;
 const notices:string[]=[];
 const client=postgres(url.toString(),{max:1,onnotice:n=>{if(String(n.message).startsWith('9500 '))notices.push(String(n.message));}});
 const db=drizzle(client);let created=false;
 try{
  await admin.unsafe(`CREATE DATABASE "${dbName}"`);created=true;mkdirSync(join(directory,'meta'));
  for(const entry of journal.entries.slice(0,boundary))copyFileSync('db/migrations/'+entry.tag+'.sql',join(directory,entry.tag+'.sql'));
  writeFileSync(join(directory,'meta/_journal.json'),JSON.stringify({...journal,entries:journal.entries.slice(0,boundary)}));
  await migrate(db,{migrationsFolder:directory});
  expect(await client`select 1 from information_schema.columns where table_name in ('leave_type','claim_type','claim_item','pay_component') and column_name='ai_sensitive'`).toEqual([]);

  const tenants={t1:randomUUID(),t2:randomUUID()};
  const names=NAME_FIXTURES.filter(([name])=>name!=='');
  expect(names.length).toBeGreaterThan(60);
  const fixtures:Fixture[]=[];
  names.forEach(([name,expected],i)=>{
   const n=String(i+1).padStart(3,'0');
   fixtures.push({table:'leave_type',tenant:'t1',values:{code:'FX_'+n,name},expected});
   fixtures.push({table:'claim_type',tenant:'t1',values:{code:'FX_'+n,name},expected});
   fixtures.push({table:'claim_item',tenant:'t1',values:{code:'FX_'+n,name},expected});
   fixtures.push({table:'pay_component',tenant:'t1',values:{code:'FX_'+n,name,label:null},expected});
  });
  // Localized leave names: only an object's string `name` counts, in any locale.
  fixtures.push(
   {table:'leave_type',tenant:'t1',values:{code:'I18N_A',name:'Special Leave A',i18n:{ms:{name:'Cuti Sakit'}}},expected:true},
   {table:'leave_type',tenant:'t1',values:{code:'I18N_B',name:'Special Leave B',i18n:{ms:{name:'Cuti Khas'},zh:{name:'特别假'}}},expected:false},
   {table:'leave_type',tenant:'t1',values:{code:'I18N_C',name:'Special Leave C',i18n:{ms:'Cuti Sakit'}},expected:false},
   {table:'leave_type',tenant:'t1',values:{code:'I18N_D',name:'Special Leave D',i18n:{ms:{name:['Cuti Sakit']}}},expected:false},
   {table:'leave_type',tenant:'t1',values:{code:'I18N_E',name:'Special Leave E',i18n:[{name:'Medical'}]},expected:false},
   {table:'leave_type',tenant:'t1',values:{code:'I18N_F',name:'Special Leave F',i18n:{ta:{name:'Cuti'},vi:{name:'MEDICAL Leave'}}},expected:true},
   {table:'leave_type',tenant:'t1',values:{code:'I18N_G',name:'Special Leave G',i18n:{ms:{name:'SICK'}}},expected:false},
  );
  // The payslip label is a shown name too.
  fixtures.push(
   {table:'pay_component',tenant:'t1',values:{code:'LBL_A',name:'Allowance A',label:'Medical'},expected:true},
   {table:'pay_component',tenant:'t1',values:{code:'LBL_B',name:'Allowance B',label:''},expected:false},
   {table:'pay_component',tenant:'t1',values:{code:'LBL_C',name:'Housing',label:'Housing'},expected:false},
   {table:'pay_component',tenant:'t1',values:{code:'LBL_D',name:'Hospitality',label:'Hospitalisation cover'},expected:true},
  );
  // A second tenant: the backfill is the same rule everywhere.
  fixtures.push(
   {table:'leave_type',tenant:'t2',values:{code:'ANNUAL',name:'Annual Leave'},expected:false},
   {table:'leave_type',tenant:'t2',values:{code:'SICK',name:'Sick Leave'},expected:true},
   {table:'claim_type',tenant:'t2',values:{code:'TRAVEL',name:'Travel'},expected:false},
   {table:'claim_type',tenant:'t2',values:{code:'MEDICAL',name:'Medical'},expected:true},
   {table:'pay_component',tenant:'t2',values:{code:'ZAKAT',name:'Zakat',label:'Zakat'},expected:true},
  );
  const ids=new Map<Fixture,string>();
  const parents={t1:randomUUID(),t2:randomUUID()};
  await client.begin(async tx=>{
   await tx`set local session_replication_role=replica`;
   for(const [key,id] of Object.entries(tenants))await tx`insert into tenant(id,workos_org_id,name) values(${id},${'org_'+randomUUID()},${'Fictional sensitivity group '+key})`;
   // Every claim item hangs off a neutral claim type of its tenant.
   for(const [key,id] of Object.entries(parents))await tx`insert into claim_type(id,tenant_id,code,name) values(${id},${tenants[key as 't1'|'t2']},'FX_PARENT','Fixture parent')`;
   for(const fixture of fixtures){
    const id=randomUUID(),tenant=tenants[fixture.tenant],v=fixture.values;ids.set(fixture,id);
    if(fixture.table==='leave_type')await tx`insert into leave_type(id,tenant_id,code,name,i18n) values(${id},${tenant},${v.code as string},${v.name as string},${v.i18n===undefined?null:JSON.stringify(v.i18n)}::jsonb)`;
    else if(fixture.table==='claim_type')await tx`insert into claim_type(id,tenant_id,code,name) values(${id},${tenant},${v.code as string},${v.name as string})`;
    else if(fixture.table==='claim_item')await tx`insert into claim_item(id,tenant_id,claim_type_id,code,name) values(${id},${tenant},${parents[fixture.tenant]},${v.code as string},${v.name as string})`;
    else await tx`insert into pay_component(id,tenant_id,code,name,label,kind) values(${id},${tenant},${v.code as string},${v.name as string},${v.label as string|null},'allowance')`;
   }
  });
  const read=async(table:AiSensitiveTable)=>new Map((await client.unsafe(`select id::text as id,to_jsonb(t) as value from public.${table} t`)).map(row=>[String(row.id),row.value as Row]));
  const before=Object.fromEntries(await Promise.all(AI_SENSITIVE_TABLES.map(async table=>[table,await read(table)] as const))) as Record<AiSensitiveTable,Map<string,Row>>;
  expect(before.leave_type.size).toBe(fixtures.filter(f=>f.table==='leave_type').length);
  expect(new Set([...before.leave_type.values()].map(row=>row.rule_version))).toEqual(new Set([1]));

  copyFileSync('db/migrations/9500_ai_sensitive_type_mark.sql',join(directory,'9500_ai_sensitive_type_mark.sql'));
  writeFileSync(join(directory,'meta/_journal.json'),JSON.stringify({...journal,entries:journal.entries.slice(0,boundary+1)}));
  await migrate(db,{migrationsFolder:directory});

  const after=Object.fromEntries(await Promise.all(AI_SENSITIVE_TABLES.map(async table=>[table,await read(table)] as const))) as Record<AiSensitiveTable,Map<string,Row>>;
  const marked:Record<AiSensitiveTable,number>={leave_type:0,claim_type:0,claim_item:0,pay_component:0};
  for(const table of AI_SENSITIVE_TABLES){
   expect([...after[table].keys()].sort(),table+' keeps every row').toEqual([...before[table].keys()].sort());
   for(const [id,row] of after[table]){
    const fixture=[...ids].find(([,value])=>value===id)?.[0];
    const original=before[table].get(id)!;
    const {ai_sensitive:mark,...rest}=row;
    // Every other column, rule_version included, is exactly what it was.
    expect(rest,`${table} ${String(original.name)} unchanged apart from the mark`).toEqual(original);
    const expected=fixture?fixture.expected:false;
    expect(mark,`${table} ${JSON.stringify(original.name)} ${JSON.stringify(original.i18n??original.label??null)}`).toBe(expected);
    expect(legacyAiSensitive(table,original),'the frozen list').toBe(expected);
    expect(legacyAiSensitive(table,original,SENSITIVE_LABEL),'today\'s SENSITIVE_LABEL').toBe(expected);
    if(mark===true)marked[table]++;
   }
  }
  // The parents are neutral, so every count is the fixtures' own.
  for(const table of AI_SENSITIVE_TABLES)expect(marked[table],table).toBe(fixtures.filter(f=>f.table===table&&f.expected).length);
  expect(marked.leave_type).toBeGreaterThan(40);expect(marked.pay_component).toBeGreaterThan(40);
  expect(notices).toEqual([`9500 AI sensitivity backfill: ${marked.leave_type} leave types, ${marked.claim_type} claim types, ${marked.claim_item} claim items and ${marked.pay_component} pay items marked sensitive`]);

  // The rule-version trigger: still 0925's function, enabled, now skipped when only the mark changes.
  const [trigger]=await client`select t.tgenabled as enabled,t.tgfoid::regprocedure::text as fn,pg_get_triggerdef(t.oid) as definition
   from pg_trigger t where t.tgrelid='public.leave_type'::regclass and t.tgname='leave_type_rule_version'`;
  expect(trigger).toMatchObject({enabled:'O',fn:'app.teras_bump_version()'});
  expect(String(trigger.definition)).toMatch(/^CREATE TRIGGER leave_type_rule_version BEFORE UPDATE ON public\.leave_type FOR EACH ROW WHEN \(.*'ai_sensitive'.*\) EXECUTE FUNCTION app\.teras_bump_version\('rule_version'\)$/);
  const someLeave=[...ids].find(([fixture])=>fixture.table==='leave_type'&&fixture.expected)![1];
  const version=async()=>(await client`select ai_sensitive,rule_version from public.leave_type where id=${someLeave}`)[0];
  await client`update public.leave_type set ai_sensitive=false where id=${someLeave}`;
  expect(await version()).toEqual({ai_sensitive:false,rule_version:1});
  // Every other edit behaves exactly as before 9500: it moves the version, and a supplied version is overwritten.
  await client`update public.leave_type set name=name||' (renamed)' where id=${someLeave}`;
  expect(await version()).toEqual({ai_sensitive:false,rule_version:2});
  await client`update public.leave_type set paid=not paid,rule_version=40 where id=${someLeave}`;
  expect(await version()).toEqual({ai_sensitive:false,rule_version:3});
  await client`update public.leave_type set rule_version=40 where id=${someLeave}`;
  expect(await version()).toEqual({ai_sensitive:false,rule_version:3});
  await client`update public.leave_type set ai_sensitive=true where id=${someLeave}`;
  expect(await version()).toEqual({ai_sensitive:true,rule_version:3});

  // A type created from now on starts sensitive, in all four tables.
  for(const table of AI_SENSITIVE_TABLES)expect(await client`select column_default from information_schema.columns where table_schema='public' and table_name=${table} and column_name='ai_sensitive' and is_nullable='NO'`,table).toEqual([{column_default:'true'}]);
  const fresh={leave:randomUUID(),claim:randomUUID(),item:randomUUID(),pay:randomUUID()};
  await client`insert into leave_type(id,tenant_id,code,name) values(${fresh.leave},${tenants.t1},'FRESH','Annual Leave Two')`;
  await client`insert into claim_type(id,tenant_id,code,name) values(${fresh.claim},${tenants.t1},'FRESH','Travel Two')`;
  await client`insert into claim_item(id,tenant_id,claim_type_id,code,name) values(${fresh.item},${tenants.t1},${fresh.claim},'FRESH','Parking')`;
  await client`insert into pay_component(id,tenant_id,code,name,label,kind) values(${fresh.pay},${tenants.t1},'FRESH','Transport','Transport','allowance')`;
  expect(await client`select (select ai_sensitive from leave_type where id=${fresh.leave}) as leave,(select ai_sensitive from claim_type where id=${fresh.claim}) as claim,
   (select ai_sensitive from claim_item where id=${fresh.item}) as item,(select ai_sensitive from pay_component where id=${fresh.pay}) as pay`).toEqual([{leave:true,claim:true,item:true,pay:true}]);

  // The strict setting: a private table with row security and no application grant, read and written by two definers.
  expect(await client`select c.relrowsecurity as rls,c.relforcerowsecurity as force,has_table_privilege('ai_hr_app',c.oid,'SELECT') as s,
   has_table_privilege('ai_hr_app',c.oid,'INSERT') as i,has_table_privilege('ai_hr_app',c.oid,'UPDATE') as u,has_table_privilege('ai_hr_app',c.oid,'DELETE') as d
   from pg_class c where c.oid='app.ai_disclosure_setting'::regclass`).toEqual([{rls:true,force:false,s:false,i:false,u:false,d:false}]);
  expect(await client`select count(*)::int as policies from pg_policy where polrelid='app.ai_disclosure_setting'::regclass`).toEqual([{policies:0}]);
  expect(await client`select a.attname::text as column,format_type(a.atttypid,a.atttypmod) as type,a.attnotnull as required
   from pg_attribute a where a.attrelid='app.ai_disclosure_setting'::regclass and a.attnum>0 and not a.attisdropped order by a.attnum`).toEqual([
   {column:'tenant_id',type:'uuid',required:true},{column:'company_id',type:'uuid',required:true},{column:'strict',type:'boolean',required:true},
   {column:'changed_by_user_id',type:'uuid',required:true},{column:'changed_at',type:'timestamp with time zone',required:true}]);
  // Keyed per company; references the tenant and the user who changed it, and (on purpose) not the company.
  expect(await client`select c.contype::text as kind,pg_get_constraintdef(c.oid) as definition from pg_constraint c
   where c.conrelid='app.ai_disclosure_setting'::regclass and c.contype in ('p','f') order by c.contype desc,2`).toEqual([
   {kind:'p',definition:'PRIMARY KEY (tenant_id, company_id)'},
   {kind:'f',definition:'FOREIGN KEY (changed_by_user_id) REFERENCES app_user(id)'},
   {kind:'f',definition:'FOREIGN KEY (tenant_id) REFERENCES tenant(id)'}]);
  expect(await client`select p.oid::regprocedure::text as fn,p.prosecdef as definer,has_function_privilege('ai_hr_app',p.oid,'EXECUTE') as app,
   has_function_privilege('public',p.oid,'EXECUTE') as everyone from pg_proc p where p.oid in ('app.ai_strict_disclosure_companies(uuid[])'::regprocedure,'app.ai_strict_disclosure_set(uuid,boolean)'::regprocedure) order by 1`)
   .toEqual([{fn:'app.ai_strict_disclosure_companies(uuid[])',definer:true,app:true,everyone:false},{fn:'app.ai_strict_disclosure_set(uuid,boolean)',definer:true,app:true,everyone:false}]);
  expect(await client`select count(*)::int as rows from app.ai_disclosure_setting`).toEqual([{rows:0}]);
  const strictOff=await client.begin(async tx=>{await tx`select set_config('app.tenant_id',${tenants.t1},true)`;return tx`select app.ai_strict_disclosure_companies(null::uuid[])::text[] as companies`;});
  expect([...strictOff]).toEqual([{companies:[]}]);

  // Once: a second migrate changes nothing and reports nothing.
  notices.length=0;await migrate(db,{migrationsFolder:directory});expect(notices).toEqual([]);
  expect(await version()).toEqual({ai_sensitive:true,rule_version:3});
 }finally{await client.end({timeout:5});if(created)await admin.unsafe(`DROP DATABASE "${dbName}" WITH (FORCE)`);await admin.end({timeout:5});rmSync(directory,{recursive:true,force:true});}
},600_000);
