/** Board 6b7f4edf rev 2 (migration 9560): populated ordinary-journal upgrade of the generated bank-file record.
 * A disposable localhost database is built at the journal prefix just below 9560 and holds retained text bank files
 * for two tenants; the stock migrator then applies the rest of the journal. Every retained row must be unchanged with
 * the two new columns present and null, and the exactly-one content check must hold for every existing row and refuse
 * every other shape on later writes. No installation data; nothing here touches an installation. */
import {createHash,randomUUID} from 'node:crypto';
import {copyFileSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import postgres from 'postgres';
import {migrate} from 'drizzle-orm/postgres-js/migrator';
import {expect,it} from 'vitest';
import {createDb} from '../db/client';

type Entry={idx:number;version:string;when:number;tag:string;breakpoints:boolean};
const TAG='9560_bank_payment_export_bytes';
const XLS='application/vnd.ms-excel',XLSX='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

it('keeps every retained text bank file and admits exactly one of text content or Excel bytes after 9560',async()=>{
 const journal=JSON.parse(readFileSync('db/migrations/meta/_journal.json','utf8')) as {entries:Entry[]};
 const boundary=journal.entries.findIndex(entry=>entry.tag===TAG);
 expect(boundary).toBeGreaterThan(0);
 expect(journal.entries[boundary]).toEqual({idx:12960,version:'7',when:1795495009560,tag:TAG,breakpoints:true});
 expect(journal.entries[boundary].when).toBeGreaterThan(journal.entries[boundary-1].when);
 const directory=mkdtempSync(join(tmpdir(),'bank-export-bytes-upgrade-')),name='ai_hr_bank_bytes_'+randomUUID().replaceAll('-','');
 const ownerUrl=new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
 expect(['localhost','127.0.0.1']).toContain(ownerUrl.hostname);expect(ownerUrl.username).not.toBe('ai_hr_app');
 ownerUrl.pathname='/postgres';const admin=postgres(ownerUrl.toString(),{max:1,onnotice:()=>{}});
 ownerUrl.pathname='/'+name;const storage=createDb(ownerUrl.toString(),{max:1});let created=false;
 try{
  await admin.unsafe(`CREATE DATABASE "${name}"`);created=true;
  mkdirSync(join(directory,'meta'));
  for(const entry of journal.entries.slice(0,boundary))copyFileSync(`db/migrations/${entry.tag}.sql`,join(directory,entry.tag+'.sql'));
  writeFileSync(join(directory,'meta/_journal.json'),JSON.stringify({...journal,entries:journal.entries.slice(0,boundary)}));
  await migrate(storage.db,{migrationsFolder:directory});
  const [before9560]=await storage.client`select count(*)::int as n from information_schema.columns where table_schema='public' and table_name='bank_payment_export' and column_name in ('content_bytes','content_type')`;
  expect(before9560.n).toBe(0);
  const actors:{tenantId:string;companyId:string;userId:string}[]=[];
  for(let index=0;index<2;index++){
   const [tenant]=await storage.client`insert into tenant(workos_org_id,name) values(${randomUUID()},'Fictional bank-file upgrade tenant') returning id`;
   const [company]=await storage.client`insert into company(tenant_id,legal_name,country,currency) values(${tenant.id},'Fictional Upgrade Trading Sdn Bhd','MY','MYR') returning id`;
   const [user]=await storage.client`insert into app_user(tenant_id,workos_user_id) values(${tenant.id},${randomUUID()}) returning id`;
   actors.push({tenantId:tenant.id,companyId:company.id,userId:user.id});
   // A retained text bank file, as the text writers store it today (CRLF-separated ASCII records).
   await storage.client`insert into bank_payment_export(tenant_id,company_id,bank_profile_id,actor_user_id,request_key,request_fingerprint,value_date,tape_id,format,source_digest,filename,content,record_count,total_cents)
    values(${tenant.id},${company.id},${randomUUID()},${user.id},${randomUUID()},${'fingerprint-'+index},'2026-11-28',1,'my.alliance.salary_bp',${'digest-'+index},${'BP_20261128'+String(index+1).padStart(3,'0')+'.txt'},${'LIP|FICTIONAL PAYEE '+index+'|1234567890|MFBBMYKL|10.00|\r\nLIP|SECOND PAYEE|9876543210|MFBBMYKL|5.00|'},2,1500)`;
  }
  const retained=()=>storage.client`select * from bank_payment_export order by id`;
  const before=await retained();expect(before).toHaveLength(2);
  const ledger=()=>storage.client`select id,hash,created_at::text as created_at from drizzle.__drizzle_migrations order by created_at,id`;
  const prior=await ledger();expect(prior).toHaveLength(boundary);

  await migrate(storage.db,{migrationsFolder:'db/migrations'});
  const applied=await ledger();expect(applied.slice(0,boundary)).toEqual(prior);expect(applied).toHaveLength(journal.entries.length);
  expect(applied.slice(boundary).map(row=>({hash:row.hash,created_at:row.created_at}))).toEqual(journal.entries.slice(boundary).map(entry=>({hash:createHash('sha256').update(readFileSync(`db/migrations/${entry.tag}.sql`)).digest('hex'),created_at:String(entry.when)})));
  // Every retained row is unchanged; the two added columns are present and null on each.
  const after=await retained();
  for(const row of after){expect(Object.hasOwn(row,'content_bytes')).toBe(true);expect(Object.hasOwn(row,'content_type')).toBe(true);expect(row.content_bytes).toBeNull();expect(row.content_type).toBeNull();}
  expect(after).toEqual(before.map(row=>({...row,content_bytes:null,content_type:null})));
  expect(await storage.client`select column_name,data_type,is_nullable from information_schema.columns where table_schema='public' and table_name='bank_payment_export' and column_name in ('content','content_bytes','content_type') order by column_name`)
   .toEqual([{column_name:'content',data_type:'text',is_nullable:'YES'},{column_name:'content_bytes',data_type:'bytea',is_nullable:'YES'},{column_name:'content_type',data_type:'text',is_nullable:'YES'}]);
  const [check]=await storage.client`select convalidated as validated from pg_constraint where conrelid='public.bank_payment_export'::regclass and conname='bank_payment_export_content_one' and contype='c'`;
  expect(check).toEqual({validated:true});
  // Every existing row satisfies the check (it was validated above, and again here explicitly).
  expect(await storage.client`select count(*)::int as n from bank_payment_export where not ((content is not null and content_bytes is null and content_type is null) or (content is null and content_bytes is not null and content_type in (${XLS},${XLSX})))`).toEqual([{n:0}]);
  // The table-level grant of 0684 covers the new columns for the application role: read and insert, never update.
  const [privileges]=await storage.client`select has_column_privilege('ai_hr_app','public.bank_payment_export','content_bytes','SELECT') as read_bytes,
   has_column_privilege('ai_hr_app','public.bank_payment_export','content_bytes','INSERT') as insert_bytes,
   has_column_privilege('ai_hr_app','public.bank_payment_export','content_type','SELECT') as read_type,
   has_column_privilege('ai_hr_app','public.bank_payment_export','content_type','INSERT') as insert_type,
   has_table_privilege('ai_hr_app','public.bank_payment_export','UPDATE') as can_update,has_table_privilege('ai_hr_app','public.bank_payment_export','DELETE') as can_delete`;
  expect(privileges).toEqual({read_bytes:true,insert_bytes:true,read_type:true,insert_type:true,can_update:false,can_delete:false});

  // Later writes: exactly one of text content, or non-empty Excel bytes with an Excel media type.
  const actor=actors[0];let tape=10;
  const insert=(content:string|null,bytes:Buffer|null,type:string|null)=>storage.client`insert into bank_payment_export(tenant_id,company_id,bank_profile_id,actor_user_id,request_key,request_fingerprint,value_date,tape_id,format,source_digest,filename,content,content_bytes,content_type,record_count,total_cents)
   values(${actor.tenantId},${actor.companyId},${randomUUID()},${actor.userId},${randomUUID()},'fingerprint','2026-11-28',${tape++},'my.alliance.kwsp_excel','digest','EPF_202611001.xls',${content},${bytes},${type},1,100) returning id`;
  const workbook=Buffer.from([0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1]);
  for(const [content,bytes,type] of [
   ['text',workbook,null],['text',null,XLS],['text',workbook,XLS],[null,null,null],[null,workbook,null],
   [null,workbook,'text/plain'],[null,workbook,'application/octet-stream'],[null,Buffer.alloc(0),XLS],[null,null,XLSX],
  ] as [string|null,Buffer|null,string|null][])
   await expect(insert(content,bytes,type),JSON.stringify([content,bytes?.length??null,type])).rejects.toMatchObject({code:'23514',constraint_name:'bank_payment_export_content_one'});
  const [xls]=await insert(null,workbook,XLS),[xlsx]=await insert(null,Buffer.from('PK\u0003\u0004','latin1'),XLSX),[text]=await insert('0EPF MTHLY FORM A',null,null);
  const [stored]=await storage.client`select content,content_bytes,content_type from bank_payment_export where id=${xls.id}`;
  expect(stored.content).toBeNull();expect(Buffer.compare(stored.content_bytes as Buffer,workbook)).toBe(0);expect(stored.content_type).toBe(XLS);
  expect(await storage.client`select content_type from bank_payment_export where id in (${xlsx.id},${text.id}) order by content_type nulls first`).toEqual([{content_type:null},{content_type:XLSX}]);

  // Re-running the migrator applies nothing and changes nothing.
  const terminal=await retained();
  await migrate(storage.db,{migrationsFolder:'db/migrations'});expect(await ledger()).toEqual(applied);expect(await retained()).toEqual(terminal);
  console.info(JSON.stringify({kind:'BANK_PAYMENT_EXPORT_BYTES_UPGRADE',baselineMigrations:boundary,appliedMigrations:applied.length-boundary,retainedTextFiles:before.length,addedColumnsNull:true,exactlyOneCheckValidated:true,idempotentMigration:true}));
 }finally{
  await storage.client.end();
  if(created)await admin.unsafe(`DROP DATABASE "${name}" WITH (FORCE)`);
  await admin.end();rmSync(directory,{recursive:true,force:true});
 }
},180000);
