/**
 * Access sweep Part 1.2 follow-up (docs/adr/2026-12-14-access-primitive-sweep.md, 20 December 2026 amendment): the
 * synchronous employee import (commitEmployeeImport, used by the chat import) saves its rows in groups.
 *
 * 1. Count: one import transaction moves company_organisation_source_epoch a fixed number of times, whatever the
 *    number of people, for the plain columns, every optional column, several companies and a tenant with a published
 *    Group structure. Counted from the row's revision, which moves once per bump, so it is deterministic. The same
 *    file saved row by row (EMPLOYEE_IMPORT_FILE_GROUP_MAX=1, the old form) moves it several times per person, and is
 *    asserted to, so the measurement itself is known to see the old form.
 * 2. Equivalence: the same file imported row by row and in groups gives the same result, the same saved rows and the
 *    same events, including a file with refused rows.
 * 3. A statement timeout ends grouping, a cancel stops the file, and the other multi-row writer of assignment (the hire
 *    correction) keeps its tags, with a published Group structure (migration 10250).
 * 4. processCompanyOrganisationRun, which still writes one assignment at a time, stays without a product caller.
 * Fictional fixtures only.
 */
import {readdirSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {and,eq,inArray,isNull,sql} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import type {SessionContext} from '../db/client';
import {withTenant} from '../db/client';
import * as schema from '../db/schema';
import {createBusinessUnit} from '../core/admin';
import {commitEmployeeImport,type ImportRecord} from '../core/import';
import {correctHireDetails} from '../core/hire-correction';
import {correctInformation,previewInformationCorrection} from '../core/information-correction';
import {createMovementEvent} from '../core/movement';
import {hireEmployee} from '../core/org';
import {companyOrganisationRunReport,decideCompanyOrganisationRun,prepareCompanyOrganisationRun,processCompanyOrganisationRun} from '../core/company-organisation';
import {createPolicy} from '../core/payroll-policy';
import {setLabelGlobal} from '../core/system-labels';
import {queueRowUpdate,runRowBlockTx} from '../db/row-write-batch';
import {isStatementTimeout} from '../lib/db-error';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,seedEntitlement,setModule,type Base} from './harness';

type Tenant={base:Base;ctx:SessionContext;companies:{id:string;name:string}[]};
const SWITCH='EMPLOYEE_IMPORT_FILE_GROUP_MAX',saved=process.env[SWITCH];
const restore=()=>{if(saved===undefined)delete process.env[SWITCH];else process.env[SWITCH]=saved;};
beforeAll(migrateTestDb);
beforeEach(async()=>{await resetDb();});
afterEach(restore);
afterAll(closeAll);

/** A tenant with two companies, a standing leave type granted at hire, an Event-cycle type that is not, an active
 * payroll policy in each company and one schedule group; `structure` publishes a Group structure over both. */
async function build(structure:boolean):Promise<Tenant>{
 const base=await seedBase();
 const [second]=await owner.db.insert(schema.company).values({tenantId:base.tenantId,legalName:'Import Set Second Company'}).returning({id:schema.company.id});
 await owner.db.insert(schema.department).values({tenantId:base.tenantId,companyId:second.id,name:'Finance Second'});
 const [event]=await owner.db.insert(schema.leaveType).values({tenantId:base.tenantId,code:'SICK',name:'Sick Event Leave',paid:true,yearCycleOverride:'event',eventDaysPerEvent:'3.00'}).returning({id:schema.leaveType.id});
 await withTenant(adminCtx(base),tx=>tx.insert(schema.attendanceRule).values({tenantId:base.tenantId,name:'Import Set Rotation'}));
 await setModule(base.tenantId,'payroll','active');
 const ctx=await entitledCtx(base);
 await seedEntitlement(ctx,{leaveTypeId:base.annualLeaveTypeId,annualDays:14});
 await seedEntitlement(ctx,{leaveTypeId:event.id,annualDays:5});
 const companies=[{id:base.companyId,name:'Acme Sdn Bhd'},{id:second.id,name:'Import Set Second Company'}];
 for(const c of companies)await createPolicy(ctx,{companyId:c.id,name:'Import Set Policy',code:'IMPSET',policyType:'monthly'});
 if(structure){
  const admin=adminCtx(base),checker={...admin,userId:await createAppUser(base.tenantId,null,'hr_admin')};
  const unit=await createBusinessUnit(admin,{companyId:base.companyId,code:'IMPSETBU',name:'Import Set Unit'});
  await setLabelGlobal(admin,{kind:'business_unit',labelId:unit.id,isGlobal:true});
  const id=await prepareCompanyOrganisationRun(admin,{kind:'mapping',companyIds:companies.map(c=>c.id),effectiveOn:'2026-01-01',
   changes:companies.map((c,i)=>({companyId:c.id,businessUnitId:unit.id,parentCompanyId:i?base.companyId:null}))});
  const {run}=await companyOrganisationRunReport(checker,id);
  await decideCompanyOrganisationRun(checker,{id,digest:run.digest,approve:true,reason:'Reviewed the fictional mapping of both companies'});
  let result=await processCompanyOrganisationRun(admin,id);
  for(let i=0;result.state==='staging'&&i<20;i++)result=await processCompanyOrganisationRun(admin,id);
  expect(result.state).toBe('published');
 }
 return{base,ctx,companies};
}

const days=['2026-03-02','2026-03-16','2026-04-01'];
function plain(t:Tenant,i:number,companies:1|2):ImportRecord{
 const second=companies===2&&i%2===1;
 return{company:second?t.companies[1].name:t.companies[0].name,employee_code:`ISW${String(i).padStart(4,'0')}`,full_name:`Import Set Person ${i}`,email:`isw-${i}@fixture.test`,
  department:second?'Finance Second':'Finance',hired_on:days[i%3],employment_type:i%9===4?'part_time':'full_time',basic_salary:String(2500+i*13),ic_number:`880101140${String(i).padStart(3,'0')}`};
}
/** Every optional column this import knows an epoch-table writer for, and the statutory ones beside them. */
const optional=(i:number):ImportRecord=>({first_name:'Import',personal_email:`isw-p-${i}@fixture.test`,gender:i%2?'female':'male',nationality:'Malaysia',
 correspondence_address_line_1:`${i} Fictional Road`,old_ic_number:`OLD${i}`,passport_number:`FICT${i}`,passport_issue_date:'2021-01-01',passport_issuing_country_code:'MY',passport_expiry_date:'2031-01-01',
 bank_name:'Maybank',bank_account_no:`51400${String(i).padStart(6,'0')}`,enable_custom_holder_name:'yes',custom_holder_name:`Fictional Holder ${i}`,
 card_id:`9${String(i).padStart(5,'0')}`,attendance_photo_setting:i%2?'required':'optional',payment_method:'bank_transfer',employer_bears_socso:'yes',
 payroll_policy:'IMPSET',schedule_group:'Import Set Rotation',confirmation_date:'2026-09-01',resignation_notice_months:'2'});
const blank=(record:ImportRecord,headers:readonly string[])=>Object.fromEntries(headers.map(h=>[h,record[h]??'']));
/** Rows that hold different optional columns from each other, as a real file does; every record has every header. */
function mixed(t:Tenant,count:number):ImportRecord[]{
 const rows=Array.from({length:count},(_,i)=>{
  const all=optional(i),some=Object.fromEntries(Object.entries(all).filter((_,k)=>i%5===0||(k+i)%3===0||(i%4===1&&k%2===0)));
  // Columns that need each other stay together.
  if(some.payment_method||some.enable_custom_holder_name||some.custom_holder_name||some.bank_name||some.bank_account_no)
   for(const k of ['bank_name','bank_account_no','enable_custom_holder_name','custom_holder_name'])some[k]=all[k];
  const passport=['nationality','passport_number','passport_issue_date','passport_issuing_country_code','passport_expiry_date'];
  if(passport.some(k=>some[k]))for(const k of passport)some[k]=all[k];
  return{...plain(t,i,2),...some,direct_superior:i===7?'ISW0011':''} as ImportRecord;
 });
 const headers=[...new Set(rows.flatMap(r=>Object.keys(r)))];
 return rows.map(r=>blank(r,headers));
}
const family=(count:number)=>Array.from({length:count},(_,i)=>i).filter(i=>i%6===2).map(i=>({employee_code:`ISW${String(i).padStart(4,'0')}`,full_name:`Spouse of person ${i}`,relationship:'spouse',date_of_birth:'1990-05-05',gender:'female',is_beneficiary:'no'}));

const revision=async(t:Tenant)=>Number((await owner.client<{r:string}[]>`select coalesce((select revision from company_organisation_source_epoch where tenant_id=${t.base.tenantId}::uuid),0)::text as r`)[0].r);
async function run(t:Tenant,records:ImportRecord[],groups:boolean|number,dependentRecords:Record<string,string>[]=[]){
 if(groups===true)delete process.env[SWITCH];else process.env[SWITCH]=String(groups||1);
 const before=await revision(t);
 const [{since}]=await owner.client<{since:string}[]>`select coalesce(max(sequence),0)::text as since from domain_event where tenant_id=${t.base.tenantId}::uuid`;
 const result=await commitEmployeeImport(t.ctx,{companyId:t.base.companyId,records,...(dependentRecords.length?{dependentRecords}:{})});
 restore();
 return{result,moved:await revision(t)-before,since};
}

describe('one import transaction leaves a fixed number of organisation epoch versions',()=>{
 const FEW=12,MANY=48;
 const files:{name:string;structure:boolean;file:(t:Tenant,n:number)=>ImportRecord[];most:number}[]=[
  {name:'plain columns',structure:false,file:(t,n)=>Array.from({length:n},(_,i)=>plain(t,i,1)),most:4},
  {name:'several companies',structure:false,file:(t,n)=>Array.from({length:n},(_,i)=>plain(t,i,2)),most:4},
  {name:'every optional column',structure:false,file:(t,n)=>Array.from({length:n},(_,i)=>({...plain(t,i,2),...optional(i)})),most:12},
  {name:'a published Group structure',structure:true,file:(t,n)=>Array.from({length:n},(_,i)=>plain(t,i,2)),most:5},
 ];
 for(const f of files)it(f.name,async()=>{
  const counts:Record<string,number>={};
  for(const [label,n,groups] of [['few',FEW,true],['many',MANY,true],['oldForm',FEW,false]] as const){
   const t=await build(f.structure);
   const {result,moved}=await run(t,f.file(t,n),groups);
   expect(result.failed,label).toEqual([]);
   expect(result.imported,label).toBe(n);
   counts[label]=moved;
   if(f.structure){
    const [tags]=await owner.client<{n:number;people:number}[]>`select count(*)::int as n,count(distinct employment_id)::int as people from employment_organisation_classification where tenant_id=${t.base.tenantId}::uuid and trigger='assignment'`;
    expect(tags,label).toEqual({n,people:n});
   }
  }
  console.info('EMPLOYEE_IMPORT_SET_WRITES_EPOCH',JSON.stringify({file:f.name,few:FEW,many:MANY,...counts}));
  // The same number for 12 people as for 48, and a handful. The old form moves it at least four times per person.
  expect(counts.many).toBe(counts.few);
  expect(counts.many).toBeGreaterThan(0);
  expect(counts.many).toBeLessThanOrEqual(f.most);
  expect(counts.oldForm).toBeGreaterThanOrEqual(4*FEW);
 },180_000);
});

/** The saved rows and the import's own events (after `since`). Ids, hashes and timestamps become stable labels; rows
 * are ordered by their content, events by their sequence. */
async function snapshot(t:Tenant,since:string){
 const tenant=t.base.tenantId,labels=new Map<string,string>([[tenant,'tenant'],[t.ctx.userId!,'user'],...t.companies.map((c,i)=>[c.id,`company:${i}`] as [string,string])]);
 const named=await owner.client<{id:string;label:string}[]>`select id,'department:'||name as label from department where tenant_id=${tenant}::uuid union all select id,'leave:'||code from leave_type where tenant_id=${tenant}::uuid
  union all select id,'policy:'||company_id::text from payroll_policy where tenant_id=${tenant}::uuid union all select id,'rule:'||name from attendance_rule where tenant_id=${tenant}::uuid union all select id,'unit:'||name from business_unit where tenant_id=${tenant}::uuid`;
 for(const r of named)labels.set(r.id,r.label.replace(/[0-9a-f-]{36}$/,id=>labels.get(id)??id));
 const employments=await owner.client<Record<string,unknown>[]>`select * from employment where tenant_id=${tenant}::uuid and employee_code like 'ISW%' order by employee_code`;
 for(const e of employments){labels.set(String(e.id),`employment:${e.employee_code}`);labels.set(String(e.person_id),`person:${e.employee_code}`);}
 const ids=employments.map(e=>String(e.id)),people=employments.map(e=>String(e.person_id));
 const n=(value:unknown)=>{
  const seen=new Map<string,string>(),name=(k:string,kind:string)=>seen.get(k)??(seen.set(k,`${kind}#${seen.size}`),seen.get(k)!);
  return JSON.parse(JSON.stringify(value,(_k,v)=>v instanceof Date?'ts':typeof v==='bigint'?String(v):v).replace(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}(:\d{2})?)?/g,'ts')
   .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,id=>labels.get(id.toLowerCase())??name(id,'id')).replace(/\b[0-9a-f]{64}\b/g,h=>name(h,'hash'))) as unknown;
 };
 const omit=(row:Record<string,unknown>,keys:string[])=>Object.fromEntries(Object.entries(row).filter(([k])=>!keys.includes(k)&&!/_at$/.test(k)));
 const tables:Record<string,unknown>={};
 for(const [table,key,values] of [['employment','id',ids],['person','id',people],['assignment','employment_id',ids],['employee_statutory_my','person_id',people],['employment_tax_selection_my','employment_id',ids],
  ['compensation','employment_id',ids],['leave_ledger','employment_id',ids],['reporting_line','subordinate_employment_id',ids],['employee_dependent','person_id',people],['employment_organisation_classification','employment_id',ids]] as const){
  const rows=await owner.client.unsafe<Record<string,unknown>[]>(`select * from public.${table} where ${key}=any($1::uuid[])`,[values as unknown as string]);
  tables[table]=rows.map(r=>n(omit(r,table==='employment'||table==='person'?[]:['id']))).map(r=>JSON.stringify(r)).sort().map(r=>JSON.parse(r));
 }
 const events=(await owner.client<Record<string,unknown>[]>`select aggregate_type,aggregate_id,event_type,actor_type,actor_id,subject_employment_id,payload from domain_event where tenant_id=${tenant}::uuid and sequence>${since}::bigint order by sequence`);
 // A list of companies is stored in the order of their random ids, so it is compared as a set.
 const sorted=(row:unknown)=>JSON.parse(JSON.stringify(row,(k,v)=>k==='companyIds'&&Array.isArray(v)?[...v].sort():v)) as unknown;
 return{tables,events:events.map(r=>sorted(n(r))) as {event_type:string;aggregate_id:string;subject_employment_id:string|null}[]};
}
const tagged=(e:{event_type:string})=>e.event_type==='employment.organisation-tagged';

describe('a file saved in groups equals the same file saved row by row',()=>{
 for(const structure of [false,true])it(structure?'with a published Group structure (tag events come together, before the hires)':'with mixed optional columns, two companies, family rows and a superior',async()=>{
  const a=await build(structure),b=await build(structure);
  const rowByRow=await run(a,mixed(a,40),false,family(40)),grouped=await run(b,mixed(b,40),true,family(40));
  expect(grouped.result.failed).toEqual([]);
  // Every row of the fixture is valid, so nothing was skipped before saving.
  const problems=[rowByRow.result,grouped.result].map(r=>({fileErrors:r.fileErrors,skipped:r.skipped,rejected:(r as {rejected?:unknown[]}).rejected?.slice(0,5),failed:r.failed.slice(0,5)}));
  expect(grouped.result.imported,JSON.stringify(problems)).toBe(40);
  expect(grouped.result).toMatchObject({imported:rowByRow.result.imported,dependentsImported:rowByRow.result.dependentsImported,failed:rowByRow.result.failed});
  const left=await snapshot(a,rowByRow.since),right=await snapshot(b,grouped.since);
  expect(right.events.filter(e=>e.event_type==='employment.hired')).toHaveLength(40);
  expect((right.tables.employee_dependent as unknown[]).length).toBe(family(40).length);
  expect((right.tables.reporting_line as unknown[]).length).toBe(1);
  const people=right.tables.employment as {payroll_policy_id:string|null;attendance_rule_id:string|null;card_id:string|null}[];
  for(const k of ['payroll_policy_id','attendance_rule_id','card_id'] as const)expect(people.filter(p=>p[k]).length,k).toBeGreaterThan(5);
  expect(right.tables).toEqual(left.tables);
  // The leave type with the Event cycle is never granted at hire, on either path.
  expect(JSON.stringify(right.tables.leave_ledger)).toContain('leave:ANNUAL');
  expect(JSON.stringify(right.tables.leave_ledger)).not.toContain('leave:SICK');
  // Every event but the tags in exactly the same order; the tags in the same order among themselves.
  expect(right.events.filter(e=>!tagged(e))).toEqual(left.events.filter(e=>!tagged(e)));
  expect(right.events.filter(tagged)).toEqual(left.events.filter(tagged));
  if(!structure){expect(right.events.some(tagged)).toBe(false);expect(right.events).toEqual(left.events);}
  else{
   const first=right.events.findIndex(e=>e.event_type==='employment.hired'&&String(e.subject_employment_id).startsWith('employment:ISW'));
   const importTags=right.events.map((e,i)=>tagged(e)&&String(e.subject_employment_id).startsWith('employment:ISW')?i:-1).filter(i=>i>=0);
   expect(importTags).toHaveLength(40);expect(Math.max(...importTags)).toBeLessThan(first);
  }
  expect(rowByRow.moved).toBeGreaterThan(grouped.moved*5);
 },180_000);

 it('reports every row the database refuses, in the same words and order, and keeps nothing of the file',async()=>{
  await owner.client.unsafe(`create function public.import_set_test_refuse() returns trigger language plpgsql as $$ begin
   if exists(select 1 from employment where id=new.employment_id and employee_code in('ISW0005','ISW0021','ISW0022')) then raise exception 'fixture salary refusal'; end if; return new; end $$`);
  await owner.client.unsafe('create trigger import_set_test_refuse before insert on compensation for each row execute function public.import_set_test_refuse()');
  try{
   const a=await build(false),b=await build(false);
   const rowByRow=await run(a,mixed(a,30),false),grouped=await run(b,mixed(b,30),true);
   expect(grouped.result.imported).toBe(0);
   // Every row passes the checks before saving, so each problem below is the database's own.
   expect(grouped.result.failed.map(f=>f.outcome).filter(o=>o!=='stopped'&&o!=='cancelled')).toEqual([]);
   expect(grouped.result.failed.filter(f=>f.outcome==='stopped').map(f=>f.employeeCode)).toEqual(['ISW0005','ISW0021','ISW0022']);
   const companyLabel=(t:Tenant)=>(value:unknown)=>JSON.parse(t.companies.reduce((s,c,i)=>s.replaceAll(c.id,`company:${i}`),JSON.stringify(value)));
   // An Error ID is made from the failure and the minute it happened in, and the DB- reference from that ID
   // (core/error-record.ts), so two imports either side of a minute get different codes. Every refused row must carry both
   // codes; the rest of its words, and the reference's kind, are compared exactly.
   const codes=/\bDB-R-[0-9A-F]{6}\b(.*)\bERR-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}\b/;
   for(const t of [rowByRow,grouped])for(const f of t.result.failed.filter(x=>x.outcome==='stopped'))expect(f.message).toMatch(codes);
   const withoutCodes=(failed:typeof grouped.result.failed)=>failed.map(f=>({...f,message:f.message.replace(codes,'DB-R-<ref>$1<error id>')}));
   expect(companyLabel(b)(withoutCodes(grouped.result.failed))).toEqual(companyLabel(a)(withoutCodes(rowByRow.result.failed)));
   for(const t of [a,b]){const [left]=await owner.client<{n:number}[]>`select count(*)::int as n from employment where tenant_id=${t.base.tenantId}::uuid and employee_code like 'ISW%'`;expect(left.n).toBe(0);}
  }finally{
   await owner.client.unsafe('drop trigger import_set_test_refuse on compensation');
   await owner.client.unsafe('drop function public.import_set_test_refuse()');
  }
 },180_000);
});

describe('a statement timeout or a cancel while a group is saved',()=>{
 const TIMEOUT='canceling statement due to statement timeout',ROWS=30,GROUP=10;
 /** Salary statements stop with SQLSTATE 57014 and `message`: every multi-row one, and ISW0005's own when `row` is given.
  * Sequences keep counting through the rollbacks, so they give the statements that were really tried. */
 async function stopped<T>(message:string,row:string|null,work:(tried:()=>Promise<{groups:number;rows:number}>)=>Promise<T>){
  await owner.client.unsafe(`create sequence public.import_stop_groups;create sequence public.import_stop_rows;
   create function public.import_set_test_stop() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$ begin
    if (select count(*) from new_rows)>1 then perform nextval('public.import_stop_groups');raise exception using errcode='57014',message=TG_ARGV[0];end if;
    perform nextval('public.import_stop_rows');
    if exists(select 1 from new_rows n join employment e on e.id=n.employment_id where e.employee_code='ISW0005') and TG_ARGV[1]<>'' then raise exception using errcode='57014',message=TG_ARGV[1];end if;
    return null; end $$;
   create trigger import_set_test_stop after insert on compensation referencing new table as new_rows for each statement execute function public.import_set_test_stop('${message}','${row??''}')`);
  const count=async(name:string)=>(await owner.client.unsafe<{n:number}[]>(`select case when is_called then last_value else 0 end::int as n from public.${name}`))[0].n;
  try{return await work(async()=>({groups:await count('import_stop_groups'),rows:await count('import_stop_rows')}));}
  finally{await owner.client.unsafe('drop trigger import_set_test_stop on compensation;drop function public.import_set_test_stop();drop sequence public.import_stop_groups;drop sequence public.import_stop_rows');}
 }
 const file=(t:Tenant)=>Array.from({length:ROWS},(_,i)=>plain(t,i,1));
 const nothingKept=async(t:Tenant,result:Awaited<ReturnType<typeof run>>['result'])=>{
  expect(result.imported).toBe(0);
  // The stop names no row: the whole file was cancelled, and says so.
  expect(result.failed).toHaveLength(ROWS);
  expect(new Set(result.failed.map(f=>f.outcome))).toEqual(new Set(['cancelled']));
  expect(result.fileErrors).toHaveLength(1);
  const [left]=await owner.client<{n:number}[]>`select count(*)::int as n from employment where tenant_id=${t.base.tenantId}::uuid and employee_code like 'ISW%'`;
  expect(left.n).toBe(0);
 };

 it('the first group timeout saves the rest of the file row by row, without trying another group',async()=>{
  const t=await build(false);
  await stopped(TIMEOUT,null,async tried=>{
   const {result,moved}=await run(t,file(t),GROUP);
   expect(result.failed).toEqual([]);expect(result.imported).toBe(ROWS);
   expect(await tried()).toEqual({groups:1,rows:ROWS});
   expect(moved).toBeGreaterThanOrEqual(4*ROWS);
  });
 },180_000);

 it('a second timeout stops the file',async()=>{
  const t=await build(false);
  await stopped(TIMEOUT,TIMEOUT,async tried=>{
   const {result}=await run(t,file(t),GROUP);
   await nothingKept(t,result);
   expect(await tried()).toEqual({groups:1,rows:6});
  });
 },180_000);

 for(const [name,message] of [['an operator cancel','canceling statement due to user request'],['a message this code does not know','annulation de la requete (delai depasse)']] as const)it(`${name} stops the file at once`,async()=>{
  const t=await build(false);
  await stopped(message,null,async tried=>{
   const {result}=await run(t,file(t),GROUP);
   await nothingKept(t,result);
   expect(await tried()).toEqual({groups:1,rows:0});
  });
 },180_000);

 it('a cancel while the rows are saved one by one stops the file',async()=>{
  const t=await build(false);
  await stopped(TIMEOUT,'canceling statement due to user request',async tried=>{
   const {result}=await run(t,file(t),GROUP);
   await nothingKept(t,result);
   expect(await tried()).toEqual({groups:1,rows:6});
  });
 },180_000);

 it('knows the real timeout of this server, and nothing else, as a timeout',async()=>{
  const b=await seedBase();
  const error=await withTenant(adminCtx(b),async tx=>{await tx.execute(sql`select set_config('statement_timeout','50',true)`);await tx.execute(sql`select pg_sleep(5)`);}).then(()=>null,(e:unknown)=>e);
  expect(isStatementTimeout(error)).toBe(true);
  const of=(code:string,message:string)=>Object.assign(new Error('Failed query'),{cause:Object.assign(new Error(message),{code})});
  expect(isStatementTimeout(of('57014',TIMEOUT))).toBe(true);
  for(const other of [of('57014','canceling statement due to user request'),of('57014',''),of('55P03',TIMEOUT),new Error(TIMEOUT),null])expect(isStatementTimeout(other)).toBe(false);
 });
});

describe('a multi-row assignment INSERT with a published Group structure (migration 10250)',()=>{
 type Tags={companyId:string;businessUnitId:string|null;status:string};
 type Payload={companyId:string;before:Tags|null;after:Tags;effectiveOn:string;trigger:string};
 const HIRED='2026-03-02',LATER='2026-05-01';
 async function tenant(){
  const t=await build(true),admin=adminCtx(t.base);
  await owner.withTenant(admin,tx=>tx.update(schema.department).set({isGlobal:true}).where(inArray(schema.department.id,[t.base.deptA,t.base.deptB])));
  return{t,admin,first:t.companies[0].id,second:t.companies[1].id};
 }
 const hire=async(ctx:SessionContext,b:Base,code:string)=>(await hireEmployee(ctx,{person:{fullName:`Fictional ${code}`,primaryEmail:`${code.toLowerCase()}@fixture.test`},employeeCode:code,companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:HIRED})).employmentId;
 const tagEvents=async(id:string)=>(await owner.client<{payload:Payload}[]>`select payload from domain_event where subject_employment_id=${id}::uuid and event_type='employment.organisation-tagged' order by sequence`).map(r=>r.payload);
 const supersede=(tx:Parameters<Parameters<typeof withTenant>[1]>[0],id:string)=>tx.update(schema.assignment).set({supersededAt:new Date()}).where(and(eq(schema.assignment.employmentId,id),isNull(schema.assignment.supersededAt)));

 it('a hire correction over several records tags each of them, in date order',async()=>{
  const {t,admin,first,second}=await tenant(),id=await hire(admin,t.base,'ROWS-CORRECT');
  await createMovementEvent(admin,{employmentId:id,kind:'transfer',effectiveDate:LATER,departmentId:t.base.deptB,remarks:'Fictional later transfer'});
  const before=await tagEvents(id);
  expect(before.every(p=>p.companyId===first)).toBe(true);
  await correctHireDetails(admin,{employmentId:id,changes:{},hireInformation:{companyId:second},reason:'Fictional correction of the original company'});
  const rows=await owner.client<{company:string;day:string;statement:string}[]>`select company_id::text as company,valid_from::text as day,xmin::text||':'||cmin::text as statement from assignment where employment_id=${id}::uuid and superseded_at is null order by valid_from`;
  expect(rows.map(r=>[r.day,r.company])).toEqual([[HIRED,second],[LATER,second]]);
  // The correction writes both records with one statement, so this is the multi-row route.
  expect(new Set(rows.map(r=>r.statement)).size).toBe(1);
  const added=(await tagEvents(id)).slice(before.length);
  expect(added.map(p=>[p.effectiveOn,p.companyId,p.after.companyId,p.after.status,p.trigger])).toEqual([[HIRED,second,second,'ready','assignment'],[LATER,second,second,'ready','assignment']]);
  const kept=await owner.client<{day:string;company:string}[]>`select effective_on::text as day,company_id::text as company from employment_organisation_classification where employment_id=${id}::uuid and company_id=${second}::uuid order by effective_on`;
  expect(kept.map(r=>[r.day,r.company])).toEqual([[HIRED,second],[LATER,second]]);
 },180_000);

 it('several records of one employment in one statement give the tags and events of one statement each',async()=>{
  const {t,admin,first,second}=await tenant();
  const ids=[await hire(admin,t.base,'ROWS-TOGETHER'),await hire(admin,t.base,'ROWS-SINGLY')];
  const added:Payload[][]=[];
  for(const [i,id] of ids.entries()){
   const before=(await tagEvents(id)).length;
   const records=[{from:HIRED,to:LATER},{from:LATER,to:null}].map(r=>({tenantId:t.base.tenantId,employmentId:id,departmentId:t.base.deptA,companyId:second,employmentType:'full_time' as const,validFrom:r.from,validTo:r.to}));
   await withTenant(admin,async tx=>{
    await supersede(tx,id);
    if(i===0)await tx.insert(schema.assignment).values(records);else for(const r of records)await tx.insert(schema.assignment).values(r);
   });
   added.push((await tagEvents(id)).slice(before));
  }
  expect(added[0]).toEqual(added[1]);
  expect(added[0].map(p=>[p.effectiveOn,p.before?.companyId,p.after.companyId])).toEqual([[HIRED,first,second],[LATER,second,second]]);
  // The second record's earlier tags are the ones the first record of the same statement just got.
  expect(added[0][1].before).toEqual(added[0][0].after);
 },180_000);

 it('one record outside the organisation write scope refuses the whole statement, in the words of the row route',async()=>{
  const {t,admin,second}=await tenant();
  const good=await hire(admin,t.base,'ROWS-GOOD'),bad=await hire(admin,t.base,'ROWS-BAD');
  const state=async()=>owner.client`select a.id,a.employment_id,a.company_id,a.superseded_at,(select count(*)::int from employment_organisation_classification c where c.employment_id=a.employment_id) as tags from assignment a where a.employment_id=any(${[good,bad]}::uuid[]) order by a.id`;
  // A correction dated later records that this person belonged to the first company until then, so the organisation owner
  // refuses a record that names the second company on the hire date.
  const later={employmentId:bad,changes:{employmentType:'part_time' as const},reason:'Fictional dated correction',effectiveOn:LATER};
  const review=await previewInformationCorrection(admin,later);
  await correctInformation(admin,{...later,fingerprint:review.fingerprint,method:'manual'});
  const before=Array.from(await state());
  const record=(id:string)=>({tenantId:t.base.tenantId,employmentId:id,departmentId:t.base.deptA,companyId:second,employmentType:'full_time' as const,validFrom:HIRED,validTo:null});
  const refusal={cause:{code:'42501',message:'Organisation write scope is unavailable'}};
  await expect(withTenant(admin,async tx=>{await supersede(tx,bad);await tx.insert(schema.assignment).values(record(bad));})).rejects.toMatchObject(refusal);
  await expect(withTenant(admin,async tx=>{await supersede(tx,good);await supersede(tx,bad);await tx.insert(schema.assignment).values([record(good),record(bad)]);})).rejects.toMatchObject(refusal);
  expect(Array.from(await state())).toEqual(before);
  // The good record alone is accepted, so the refusal above came from the other one.
  await withTenant(admin,async tx=>{await supersede(tx,good);await tx.insert(schema.assignment).values(record(good));});
  expect((await tagEvents(good)).at(-1)?.after.companyId).toBe(second);
 },180_000);
});

describe('the shared save (db/row-write-batch.ts)',()=>{
 it('keeps the columns a row did not set, writes nulls, and refuses a row it cannot reach',async()=>{
  const b=await seedBase(),ctx=adminCtx(b);
  const people=await owner.db.insert(schema.person).values([1,2].map(i=>({tenantId:b.tenantId,fullName:`Batch ${i}`,primaryEmail:`batch-${i}@fixture.test`,phone:`+${i}`}))).returning({id:schema.person.id});
  const update=(ids:string[],sets:Record<string,unknown>[])=>withTenant(ctx,tx=>runRowBlockTx(tx,ids.map(()=>[]),ids.map((_,i)=>i),async i=>{
   if(!queueRowUpdate(tx,schema.person,ids[i],sets[i]))throw Error('not queued');}));
  await update(people.map(p=>p.id),[{phone:null},{preferredName:'Second'}]);
  const rows=await owner.db.select().from(schema.person).where(eq(schema.person.tenantId,b.tenantId));
  const of=(i:number)=>rows.find(r=>r.id===people[i].id)!;
  expect([of(0).phone,of(0).preferredName,of(1).phone,of(1).preferredName]).toEqual([null,null,'+2','Second']);
  await expect(update([people[0].id,randomUUID()],[{phone:'x'},{phone:'y'}])).rejects.toThrow('row_write_batch.rows_not_saved');
  await expect(update([people[0].id,people[0].id],[{phone:'x'},{phone:'y'}])).rejects.toThrow('row_write_batch.duplicate_row');
  // Outside a block an owner writes its own statement.
  await withTenant(ctx,async tx=>{expect(queueRowUpdate(tx,schema.person,people[0].id,{phone:'z'})).toBe(false);});
 });
});

it('processCompanyOrganisationRun keeps no product caller: it writes one assignment per statement',()=>{
 const files=['app','components','core','lib','packs','worker'].flatMap(dir=>{
  try{return(readdirSync(dir,{recursive:true}) as string[]).map(f=>join(dir,f)).filter(f=>/\.(ts|tsx|mts|mjs)$/.test(f));}catch{return [];}
 });
 expect(files.length).toBeGreaterThan(1000);
 const callers=files.filter(f=>f!==join('core','company-organisation.ts')&&/\bprocessCompanyOrganisationRun\b/.test(readFileSync(f,'utf8').replace(/\/\*[\s\S]*?\*\//g,'').replace(/^\s*\/\/.*$/gm,'')));
 // A screen or job that needs it must first make its writes set-based (access sweep, Part 1.2 follow-up).
 expect(callers).toEqual([]);
});
