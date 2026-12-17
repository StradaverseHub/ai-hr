/** Board 030d6d8d (r4) — migration 10030 on a populated baseline. A disposable CI database is migrated through the
 * ordinary journal to the entry before 10030 and populated, in two tenants, with leave types covering the owner's
 * default list, the staging variations the plan names, typed rows whose name says something else, archived rows,
 * Malay and Chinese names the rule does not know, and letters only a locale-aware lower() would fold. It then
 * migrates through 10030 and proves, in PostgreSQL itself:
 *  - every row, archived included, gets exactly the category lib/leave-category.ts gives its role and name;
 *  - nothing else in any row changes: no rule version moves, no timestamp, no name;
 *  - the deploy log's NOTICE gives the counts per category and per rule and names each fallback row;
 *  - the column is NOT NULL with its CHECK, the rule-version trigger is still 9500's function, now skipping a
 *    category-only change and still moving on any other edit, and the fill trigger places an insert that names none;
 *  - a second migrate changes nothing and reports nothing.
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
import {LEAVE_CATEGORIES,LEAVE_CATEGORY_BY_ROLE,LEAVE_CATEGORY_KEYWORDS,leaveCategoryFor} from '../lib/leave-category';

type Row=Record<string,unknown>;
const TAG='10030_leave_type_category';

/** Which of the rule's three steps decides, from the lib's own lists (the NOTICE reports it per row). */
const decidedBy=(role:string|null,name:string)=>{
 if(role&&Object.hasOwn(LEAVE_CATEGORY_BY_ROLE,role))return 'role';
 const folded=name.replace(/[A-Z]/g,c=>String.fromCharCode(c.charCodeAt(0)+32));
 return LEAVE_CATEGORY_KEYWORDS.some(([,words])=>words.some(w=>folded.includes(w)))?'name':'fallback';
};

// Migrating the whole journal to the entry before 10030 takes a few minutes on a hosted runner (9500's test, the same
// shape, is given the same ten minutes).
it('places every existing leave type by the one rule, changes nothing else, and keeps the rule version still',async()=>{
 const journal=JSON.parse(readFileSync('db/migrations/meta/_journal.json','utf8')) as {entries:{tag:string;when:number;idx:number}[]};
 const boundary=journal.entries.findIndex(e=>e.tag===TAG);expect(boundary).toBeGreaterThan(0);
 const directory=mkdtempSync(join(tmpdir(),'aihr-leave-category-')),dbName='ai_hr_leave_category_'+randomUUID().replaceAll('-',''),url=new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
 expect(['127.0.0.1','localhost']).toContain(url.hostname);url.pathname='/postgres';const admin=postgres(url.toString(),{max:1,onnotice:()=>{}});url.pathname='/'+dbName;
 const notices:string[]=[];
 const client=postgres(url.toString(),{max:1,onnotice:n=>{if(String(n.message).startsWith('10030 '))notices.push(String(n.message));}});
 const db=drizzle(client);let created=false;
 try{
  await admin.unsafe(`CREATE DATABASE "${dbName}"`);created=true;mkdirSync(join(directory,'meta'));
  for(const entry of journal.entries.slice(0,boundary))copyFileSync('db/migrations/'+entry.tag+'.sql',join(directory,entry.tag+'.sql'));
  writeFileSync(join(directory,'meta/_journal.json'),JSON.stringify({...journal,entries:journal.entries.slice(0,boundary)}));
  await migrate(db,{migrationsFolder:directory});
  expect(await client`select 1 from information_schema.columns where table_schema='public' and table_name='leave_type' and column_name='category'`).toEqual([]);

  // Tenant ids chosen so their order is known: the NOTICE lists fallback rows by tenant, then code.
  const tenants={t1:'00000000-0000-4000-8000-000000000001',t2:'00000000-0000-4000-8000-000000000002'};
  type Fixture={tenant:'t1'|'t2';code:string;name:string;role?:string;archived?:boolean};
  const fixtures:Fixture[]=[];
  const add=(tenant:'t1'|'t2',name:string,extra:{role?:string;archived?:boolean}={})=>fixtures.push({tenant,code:'FX_'+String(fixtures.length+1).padStart(3,'0'),name,...extra});
  // The owner's default list.
  for(const name of['Annual Leave','Sick Leave','Hospitalisation Leave','Maternity Leave','Paternity Leave','Replacement Leave','Unpaid Leave',
   'Emergency Leave','Compassionate Leave','Marriage Leave','Examination Leave','Graduation Leave','Natural Disaster Leave','Study Leave',
   'Caregiver Leave','Special Leave'])add('t1',name);
  // Staging's variations, and the first-group-wins cases.
  for(const name of['Annual Leave (C)','Medical Leave','Replacement Leave (in lieu)','HOSPITALIZATION LEAVE','Unpaid Sick Leave',
   'Special Marriage Leave','Emergency Exam Leave'])add('t1',name);
  // Typed rows: the role decides, whatever the name says.
  add('t1','Cuti Tahunan',{role:'annual'});add('t1','Majlis',{role:'marriage'});add('t1','Study Day',{role:'replacement'});
  add('t1','Cuti Sakit',{role:'sick'});add('t1','EL',{role:'emergency'});
  // Archived rows are placed too (Unarchive returns them to a category).
  add('t1','Old Exam Leave',{archived:true});add('t1','Old Birthday Leave',{archived:true});
  // Names the rule does not know, and letters only a locale-aware lower() would turn into a keyword.
  add('t1','Birthday Leave');add('t1','Cuti Khas');add('t1','特别假');add('t1','SICK Leave');add('t1','SİCK Leave');
  add('t1',"Hari Raya's Leave");
  // A second tenant: the same rule everywhere.
  add('t2','Annual Leave');add('t2','Cuti Bersalin',{role:'maternity'});add('t2','Pilgrimage Leave');add('t2','Exam Leave');
  expect(fixtures.length).toBeGreaterThan(35);

  const ids=new Map<string,Fixture>();
  await client.begin(async tx=>{
   await tx`set local session_replication_role=replica`;
   for(const [key,id] of Object.entries(tenants))await tx`insert into tenant(id,workos_org_id,name) values(${id},${'org_'+randomUUID()},${'Fictional category group '+key})`;
   for(const f of fixtures){
    const id=randomUUID();ids.set(id,f);
    await tx`insert into leave_type(id,tenant_id,code,name,role,archived_at) values(${id},${tenants[f.tenant]},${f.code},${f.name},${f.role??null},${f.archived?new Date('2026-06-01T00:00:00Z'):null})`;
   }
  });
  const read=async()=>new Map((await client.unsafe(`select id::text as id,to_jsonb(t) as value from public.leave_type t`)).map(row=>[String(row.id),row.value as Row]));
  const before=await read();
  expect(before.size).toBe(fixtures.length);
  expect(new Set([...before.values()].map(row=>row.rule_version))).toEqual(new Set([1]));

  copyFileSync(`db/migrations/${TAG}.sql`,join(directory,TAG+'.sql'));
  writeFileSync(join(directory,'meta/_journal.json'),JSON.stringify({...journal,entries:journal.entries.slice(0,boundary+1)}));
  await migrate(db,{migrationsFolder:directory});

  const after=await read();
  expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
  const perCategory=Object.fromEntries(LEAVE_CATEGORIES.map(c=>[c,0])) as Record<string,number>;
  const perRule:Record<string,number>={role:0,name:0,fallback:0};
  const fallbacks:{tenant:string;code:string;name:string}[]=[];
  for(const [id,row] of after){
   const original=before.get(id)!;const f=ids.get(id)!;
   const {category,...rest}=row;
   // Every other column, rule_version and updated_at included, is exactly what it was.
   expect(rest,`${f.name} unchanged apart from the category`).toEqual(original);
   expect(category,`${f.tenant} ${f.code} ${JSON.stringify(f.name)} ${f.role??''}`).toBe(leaveCategoryFor({role:f.role??null,name:f.name}));
   perCategory[category as string]++;
   const rule=decidedBy(f.role??null,f.name);perRule[rule]++;
   if(rule==='fallback')fallbacks.push({tenant:tenants[f.tenant],code:f.code,name:f.name});
  }
  // The hand-decided expectations the plan names, so the lib cannot drift unnoticed into agreeing with a wrong SQL.
  const categoryOf=(tenant:'t1'|'t2',name:string)=>{const id=[...ids].find(([,f])=>f.tenant===tenant&&f.name===name)![0];return after.get(id)!.category;};
  expect(categoryOf('t1','Annual Leave (C)')).toBe('statutory');
  expect(categoryOf('t1','Replacement Leave (in lieu)')).toBe('operational');
  expect(categoryOf('t1','Natural Disaster Leave')).toBe('special_event');
  expect(categoryOf('t1','Caregiver Leave')).toBe('extended');
  expect(categoryOf('t1','Majlis')).toBe('special_event');
  expect(categoryOf('t1','Study Day')).toBe('operational');
  expect(categoryOf('t1','Old Exam Leave')).toBe('special_event');
  expect(categoryOf('t1','SICK Leave')).toBe('operational');
  expect(categoryOf('t2','Cuti Bersalin')).toBe('statutory');
  for(const c of LEAVE_CATEGORIES)expect(perCategory[c],c).toBeGreaterThan(0);
  expect(perRule.fallback).toBeGreaterThan(4);

  fallbacks.sort((a,b)=>a.tenant.localeCompare(b.tenant)||a.code.localeCompare(b.code));
  const literal=(s:string)=>`'${s.replaceAll("'","''")}'`;
  expect(notices).toEqual([
   `10030 leave type categories: ${LEAVE_CATEGORIES.map(c=>`${c} ${perCategory[c]}`).join(', ')}; `+
   `by rule: role ${perRule.role}, name ${perRule.name}, fallback ${perRule.fallback}; `+
   `placed by the fallback: ${fallbacks.map(f=>`${f.tenant} ${f.code} ${literal(f.name)}`).join('; ')}`,
  ]);

  // The column: required, checked.
  expect(await client`select is_nullable,data_type,column_default from information_schema.columns where table_schema='public' and table_name='leave_type' and column_name='category'`)
   .toEqual([{is_nullable:'NO',data_type:'text',column_default:null}]);
  expect(await client`select pg_get_constraintdef(c.oid) as definition from pg_constraint c where c.conrelid='public.leave_type'::regclass and c.conname='leave_type_category_check'`)
   .toEqual([{definition:"CHECK ((category = ANY (ARRAY['statutory'::text, 'operational'::text, 'special_event'::text, 'extended'::text])))"}]);

  // The triggers: 9500's function, replaced in place, now also skipping the category; and the insert fill.
  const triggers=await client`select t.tgname::text as name,t.tgenabled as enabled,t.tgfoid::regprocedure::text as fn,pg_get_triggerdef(t.oid) as definition
   from pg_trigger t where t.tgrelid='public.leave_type'::regclass and not t.tgisinternal order by t.tgname`;
  expect(triggers.map(t=>({name:t.name,enabled:t.enabled,fn:t.fn}))).toEqual([
   {name:'leave_type_category_fill',enabled:'O',fn:'app.leave_type_category_fill()'},
   {name:'leave_type_rule_version',enabled:'O',fn:'app.teras_bump_version()'},
  ]);
  expect(String(triggers[1].definition)).toMatch(/^CREATE TRIGGER leave_type_rule_version BEFORE UPDATE ON public\.leave_type FOR EACH ROW WHEN \(.*'ai_sensitive'::text, 'category'::text.*\) EXECUTE FUNCTION app\.teras_bump_version\('rule_version'\)$/);
  expect(String(triggers[0].definition)).toBe('CREATE TRIGGER leave_type_category_fill BEFORE INSERT ON public.leave_type FOR EACH ROW EXECUTE FUNCTION app.leave_type_category_fill()');

  const some=[...ids].find(([,f])=>f.name==='Birthday Leave')![0];
  const state=async()=>(await client`select category,rule_version from public.leave_type where id=${some}`)[0];
  expect(await state()).toEqual({category:'operational',rule_version:1});
  // The operator's data fix: the category moves, the rule version does not.
  await client`update public.leave_type set category='extended' where id=${some}`;
  expect(await state()).toEqual({category:'extended',rule_version:1});
  // Every other edit behaves exactly as before: it moves the version, and a supplied version is overwritten.
  await client`update public.leave_type set name=name||' (renamed)' where id=${some}`;
  expect(await state()).toEqual({category:'extended',rule_version:2});
  await client`update public.leave_type set category='operational',paid=not paid,rule_version=40 where id=${some}`;
  expect(await state()).toEqual({category:'operational',rule_version:3});
  await expect(client`update public.leave_type set category='Extended' where id=${some}`).rejects.toMatchObject({code:'23514'});
  await expect(client`update public.leave_type set category=null where id=${some}`).rejects.toMatchObject({code:'23502'});

  // A type inserted without the column, as the previous release's code does, is placed by the same rule.
  const fresh=randomUUID();
  await client`insert into leave_type(id,tenant_id,code,name) values(${fresh},${tenants.t2},'FRESH','Graduation Day Leave')`;
  expect((await client`select category from leave_type where id=${fresh}`)[0]).toEqual({category:'special_event'});

  // Once: a second migrate changes nothing and reports nothing.
  notices.length=0;await migrate(db,{migrationsFolder:directory});expect(notices).toEqual([]);
  expect(await state()).toEqual({category:'operational',rule_version:3});
 }finally{await client.end({timeout:5});if(created)await admin.unsafe(`DROP DATABASE "${dbName}" WITH (FORCE)`);await admin.end({timeout:5});rmSync(directory,{recursive:true,force:true});}
},600_000);
