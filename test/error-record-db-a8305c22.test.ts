/** Board a8305c22 — Security Center: Search Error ID (migration 9090), against the migrated test database.
 *
 * Access and integrity:
 *  - the failing request's own tenant transaction writes its record through app.error_record_capture, with the person,
 *    employment and company derived from the account (never from the caller), and a repeat counts instead of adding a row;
 *  - tenant isolation: another tenant's record is never found by Error ID, reference or id, and cannot be reviewed;
 *  - only group administrators read or review: the service refuses others, and the definers refuse them directly (42501);
 *  - the original record is immutable and notes are append-only (trigger), even for the owner;
 *  - a status change writes a status note and an error-record.status-changed event; a note writes error-record.note-added
 *    without its text;
 *  - the error screen's own-ID read returns only the caller's own record;
 *  - recording failures never change or slow the person's error (a failing or hanging writer).
 *
 * Read budgets (ADR 0181; docs/SCALE-AND-RELEASE-RULES.md): on the fictional 71-company / 1,000-employment group fixture
 * (test/helpers/ai-centre-scale-fixture.ts) with 3,000 error records, these are rendered or called as the browser calls
 * them and counted with observeStatements:
 *  - app/admin/security-center/errors/page.tsx (list, with and without filters);
 *  - app/admin/security-center/errors/[recordId]/page.tsx (detail);
 *  - app/admin/security-center/errors/actions.ts reviewErrorRecordAction.
 * Every measurement is printed as one `ERROR_RECORD_BUDGET {json}` line. All names are invented. */
import {randomUUID} from 'node:crypto';
import {createElement} from 'react';
import {sql} from 'drizzle-orm';
import {afterAll,afterEach,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/admin/security-center/errors'}),
 cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false}),
}));
vi.mock('next-intl/server',()=>{
 const translator=(namespace?:string)=>{
  const t=(key:string,values?:Record<string,unknown>)=>`${namespace?namespace+'.':''}${key}${values?JSON.stringify(values):''}`;
  return Object.assign(t,{rich:t,markup:t,raw:(key:string)=>key,has:()=>true});
 };
 return {getLocale:async()=>'en',getTranslations:async(arg?:string|{namespace?:string})=>translator(typeof arg==='string'?arg:arg?.namespace)};
});
vi.mock('next/cache',async importOriginal=>({...await importOriginal<typeof import('next/cache')>(),revalidatePath:vi.fn(),revalidateTag:vi.fn()}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});}),
 notFound:vi.fn(()=>{throw Object.assign(new Error('NEXT_NOT_FOUND'),{digest:'NEXT_HTTP_ERROR_FALLBACK;404'});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import SearchErrorIdPage from '../app/admin/security-center/errors/page';
import ErrorRecordPage from '../app/admin/security-center/errors/[recordId]/page';
import {reviewErrorRecordAction} from '../app/admin/security-center/errors/actions';
import {__resetErrorRecorderForTests,__setErrorRecordWriterForTests,digestHash,errorRecordWritesSettled,issueErrorId} from '../core/error-record';
import {ErrorRecordAccessError,ownErrorIdForDigest,readErrorRecord,reviewErrorRecord,searchErrorRecords} from '../core/error-record-read';
import {ACTION_NAVIGATION_FIELD} from '../lib/action-navigation';
import {closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {buildScaleFixture,type ScaleFixture} from './helpers/ai-centre-scale-fixture';
import {observeStatements} from './helpers/statement-observer';
import {serverTreeSnapshot} from './helpers/server-tree-snapshot';

type Key='page'|'detail'|'reviewErrorRecordAction';
/** Recorded budgets: the largest (transactions, statements) measured over every case below. Budgets only go down;
 * raising one needs an ADR note. */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 // Measured on the CI runner (alpha-focused-checks run 49268862255): the list is 3 transactions and 7 statements
 // (modules, the company list, one page and its capped count); one record 1 and 3; a review 1 and 2.
 page:{transactions:3,statements:7},
 detail:{transactions:1,statements:3},
 reviewErrorRecordAction:{transactions:1,statements:2},
};
const RECORDS=3000;
let b:Base,fixture:ScaleFixture,otherTenant:string,otherRecord:{id:string;errorId:string};
const measured:Record<string,{transactions:number;statements:number}>={};
const page={limit:25,size:25,last:false,exactCount:false} as const;
const crockford='0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const fakeId=(n:number)=>{let s='';for(let i=0;i<8;i++){s=crockford[n%32]+s;n=Math.floor(n/32);}return `ERR-${s.slice(0,4)}-${s.slice(4)}`;};
const hex=(n:number,len:number)=>n.toString(16).padStart(len,'0').slice(-len);

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();
 fixture=await buildScaleFixture(b,{employments:1000,events:200});
 const users=Array.from(await owner.db.execute<{id:string;person_id:string}>(sql`select id,person_id from app_user where tenant_id=${b.tenantId}::uuid and person_id is not null`));
 const employments=Array.from(await owner.db.execute<{id:string;company_id:string}>(sql`select id,company_id from employment where tenant_id=${b.tenantId}::uuid limit 500`));
 const kinds=['system','permission','duplicate','invalidValue','busy','unexpected'] as const;
 const modules=['employees','payroll','leave','attendance','rewards'];
 const now=Date.now();
 const rows=Array.from({length:RECORDS},(_,i)=>{const e=employments[i%employments.length],u=users[i%users.length];
  return sql`(${b.tenantId}::uuid,${fakeId(100000+i)},${now-i*60_000}::bigint,${e.company_id}::uuid,${u.id}::uuid,${u.person_id}::uuid,${e.id}::uuid,
   ${modules[i%modules.length]},${'/admin/'+modules[i%modules.length]},${i%3===0?'page':'action'},${kinds[i%kinds.length]},${hex(i,32)},${i%11===0?'resolved':'new'})`;});
 for(let i=0;i<rows.length;i+=500)await owner.db.execute(sql`insert into app.error_record(tenant_id,error_id,occurred_at,company_id,user_id,person_id,employment_id,module,route_shape,source,kind,fingerprint,status)
  select t,e,to_timestamp(o/1000.0),c,u,p,m,mo,r,s,k,f,st from (values ${sql.join(rows.slice(i,i+500),sql`,`)}) v(t,e,o,c,u,p,m,mo,r,s,k,f,st)`);
 // Another tenant's record: row security and the definers hide it from every persona here.
 const [tenant]=await owner.db.insert(schema.tenant).values({name:'Fictional Other Tenant Sdn Bhd',workosOrgId:`org_${randomUUID()}`}).returning({id:schema.tenant.id});
 otherTenant=tenant.id;
 const [other]=Array.from(await owner.db.execute<{id:string;error_id:string}>(sql`insert into app.error_record(tenant_id,error_id,legacy_ref,module,route_shape,source,kind,fingerprint)
  values(${otherTenant}::uuid,'ERR-0THE-RTNT','DB-S-ABCDEF','payroll','/payroll','page','system',${hex(7,32)}) returning id,error_id`));
 otherRecord={id:other.id,errorId:other.error_id};
 await owner.db.execute(sql`analyze app.error_record, app.error_record_note, public.app_user, public.person, public.employment, public.company`);
},300_000);
afterEach(async()=>{await Promise.race([errorRecordWritesSettled(),new Promise(r=>setTimeout(r,2000))]);__setErrorRecordWriterForTests();__resetErrorRecorderForTests();});
afterAll(async()=>{console.log('ERROR_RECORD_BUDGET_SUMMARY '+JSON.stringify(measured));await closeAll();});

const group=():SessionContext=>({...fixture.personas.group});
const single=():SessionContext=>({...fixture.personas.single});
async function stored(errorId:string,tenantId=b.tenantId){
 const [row]=Array.from(await owner.db.execute<Record<string,unknown>>(sql`select * from app.error_record where tenant_id=${tenantId}::uuid and error_id=${errorId}`));
 return row;
}

describe('a8305c22: capture',()=>{
 it('records the failure under the shown Error ID with the account, employee and company derived in the database',async()=>{
  const subject=group();
  const context={kind:'action' as const,route:'/admin/employees/[id]',action:'app/admin/employees/actions.ts#saveEmployeeAction',subject};
  const {errorId}=issueErrorId({kind:'duplicate',reason:'DU',context,log:false});
  await errorRecordWritesSettled();
  const row=await stored(errorId);
  expect(row).toMatchObject({user_id:subject.userId,person_id:subject.personId,source:'action',kind:'duplicate',reason_code:'DU',module:'employees',
   route_shape:'/admin/employees/[id]',action_name:'app/admin/employees/actions.ts#saveEmployeeAction',occurrences:1,status:'new'});
  expect(row.company_id).toBe(b.companyId);expect(row.employment_id).toBeTruthy();
  // A repeat of the same failure in the same minute counts on the same record.
  __resetErrorRecorderForTests();
  expect(issueErrorId({kind:'duplicate',reason:'DU',context,log:false}).errorId).toBe(errorId);
  await errorRecordWritesSettled();
  expect((await stored(errorId)).occurrences).toBe(2);
  expect(Number(Array.from(await owner.db.execute<{n:number}>(sql`select count(*)::int n from app.error_record where error_id=${errorId}`))[0].n)).toBe(1);
 });

 it('never changes, fails or slows the person\'s error when recording fails or hangs',async()=>{
  const subject=group();
  __setErrorRecordWriterForTests(async()=>{throw new Error('database unavailable');});
  const log=vi.spyOn(console,'warn').mockImplementation(()=>{});
  const failed=issueErrorId({kind:'system',context:{kind:'page',route:'/payroll',subject},log:false});
  expect(failed.errorId).toMatch(/^ERR-/);
  await errorRecordWritesSettled();
  // Only the closed "not saved" line: no error object, no message.
  expect(log.mock.calls).toEqual([[`[error-record ${failed.errorId}] not saved`]]);
  __resetErrorRecorderForTests();
  __setErrorRecordWriterForTests(()=>new Promise<void>(()=>{}));
  const started=performance.now();
  for(let i=0;i<200;i++)issueErrorId({kind:'unexpected',context:{kind:'page',route:`/r${i}`,subject},log:false});
  expect(performance.now()-started).toBeLessThan(500);
  log.mockRestore();
 });
});

describe('a8305c22: access',()=>{
 it('finds a record by Error ID only within the tenant, never another tenant\'s',async()=>{
  const read=await searchErrorRecords(group(),{search:fakeId(100005)},page);
  expect(read.rows.map(r=>r.errorId)).toEqual([fakeId(100005)]);
  expect((await searchErrorRecords(group(),{search:otherRecord.errorId},page)).rows).toEqual([]);
  expect((await searchErrorRecords(group(),{search:'DB-S-ABCDEF'},page)).rows).toEqual([]);
  expect(await readErrorRecord(group(),{id:otherRecord.id})).toBeNull();
  expect(await reviewErrorRecord(group(),{id:otherRecord.id,status:'resolved'})).toBe(false);
  expect((await stored(otherRecord.errorId,otherTenant)).status).toBe('new');
 });

 it('refuses anyone who is not a group administrator, in the service and in the database',async()=>{
  await expect(searchErrorRecords(single(),{},page)).rejects.toBeInstanceOf(ErrorRecordAccessError);
  await expect(reviewErrorRecord(single(),{id:randomUUID(),status:'resolved'})).rejects.toBeInstanceOf(ErrorRecordAccessError);
  for(const call of [
   sql`select * from app.error_record_page(null,null,null,null,null,null,null,null,null,null,null::uuid,false,25)`,
   sql`select app.error_record_count(null,null,null,null,null,null,null,null,null,null,null)`,
   sql`select * from app.error_record_detail(${randomUUID()}::uuid,null)`,
   sql`select * from app.error_record_notes(${randomUUID()}::uuid)`,
   sql`select * from app.error_record_modules()`,
   sql`select app.error_record_review(${randomUUID()}::uuid,'resolved',null,null)`,
  ]){
   await expect(withTenant(single(),tx=>tx.execute(call))).rejects.toMatchObject({cause:expect.objectContaining({code:'42501'})});
  }
  // The application role cannot read the tables directly.
  await expect(withTenant(group(),tx=>tx.execute(sql`select count(*) from app.error_record`))).rejects.toMatchObject({cause:expect.objectContaining({code:'42501'})});
 });

 it('returns the error screen\'s Error ID only from the caller\'s own record',async()=>{
  const subject=group();
  const digest='4123456789';
  const {errorId}=issueErrorId({kind:'unexpected',digest,context:{kind:'page',route:'/payroll',subject},log:false});
  await errorRecordWritesSettled();
  expect(await ownErrorIdForDigest(subject,digest)).toBe(errorId);
  const other=fixture.personas.multi;
  const [row]=Array.from(await withTenant(other,tx=>tx.execute<{id:string|null}>(sql`select app.error_record_own_id(${digestHash(digest)}::text) as id`)));
  expect(row.id).toBeNull();
 });
});

describe('a8305c22: integrity and history',()=>{
 it('keeps the original record immutable and the notes append-only, even for the owner',async()=>{
  const {id}=(await stored(fakeId(100010))) as {id:string};
  await expect(owner.db.execute(sql`update app.error_record set kind='permission' where id=${id}::uuid`)).rejects.toThrow();
  await expect(owner.db.execute(sql`update app.error_record set user_id=null where id=${id}::uuid`)).rejects.toThrow();
  expect(await reviewErrorRecord(group(),{id,noteKind:'note',body:'Checked the fictional employee record.'})).toBe(true);
  await expect(owner.db.execute(sql`update app.error_record_note set body='changed' where record_id=${id}::uuid`)).rejects.toThrow();
 });

 it('writes a status note and events, without the note text in any event',async()=>{
  const {id,error_id}=(await stored(fakeId(100012))) as {id:string;error_id:string};
  expect(await reviewErrorRecord(group(),{id,status:'investigating',noteKind:'resolution',body:'Fictional private remark 880101-14-5678'})).toBe(true);
  const read=await readErrorRecord(group(),{id});
  expect(read?.record.status).toBe('investigating');
  expect(read?.notes.map(n=>[n.noteKind,n.fromStatus,n.toStatus])).toEqual(expect.arrayContaining([['status','new','investigating'],['resolution',null,null]]));
  const events=Array.from(await owner.db.execute<{event_type:string;payload:unknown}>(sql`select event_type,payload from domain_event where tenant_id=${b.tenantId}::uuid and aggregate_id=${id}::uuid order by sequence`));
  expect(events.map(e=>e.event_type)).toEqual(['error-record.status-changed','error-record.note-added']);
  expect(events[0].payload).toMatchObject({errorId:error_id,from:'new',to:'investigating'});
  expect(JSON.stringify(events)).not.toMatch(/880101|private remark/);
  // An unchanged status with no note is refused as invalid; a note beyond 2,000 characters too.
  await expect(reviewErrorRecord(group(),{id})).rejects.toThrow();
  await expect(reviewErrorRecord(group(),{id,body:'x'.repeat(2001)})).rejects.toThrow();
 });
});

async function measure<T>(key:Key,label:string,session:SessionContext,work:()=>Promise<T>){
 state.session=session;
 const observed=await observeStatements(()=>work().catch((error:unknown)=>{
  const digest=(error as {digest?:unknown})?.digest;if(typeof digest==='string'&&digest.startsWith('NEXT_'))return {redirect:digest} as T;throw error;}));
 const row={key,label,transactions:observed.transactions,statements:observed.statements.length,ms:Math.round(observed.ms)};
 console.log('ERROR_RECORD_BUDGET '+JSON.stringify(row));
 measured[`${key}|${label}`]={transactions:row.transactions,statements:row.statements};
 expect(row.transactions,`${key} ${label} transactions`).toBeGreaterThan(0);
 expect(row.transactions,`${key} ${label} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(row.statements,`${key} ${label} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
 return {...observed,row};
}
/** The rendered list's Error IDs, in order (each row links to its record). */
function renderedIds(tree:unknown):string[]{
 const json=JSON.stringify(tree);
 return [...json.matchAll(/ERR-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}/g)].map(m=>m[0]).filter((id,i,all)=>id!=='ERR-8K3M-Q7TZ'&&all.indexOf(id)===i); // the search box's example is not a row
}

describe('a8305c22: read budgets at group scale',()=>{
 it('renders one keyset page and a capped count, the newest records first, with no per-row cost',async()=>{
  const render=(label:string,sp:Record<string,string>)=>measure('page',label,group(),()=>serverTreeSnapshot(createElement(SearchErrorIdPage,{searchParams:Promise.resolve(sp)})));
  state.session=group();await serverTreeSnapshot(createElement(SearchErrorIdPage,{searchParams:Promise.resolve({})}));
  const list=await render('list',{});
  const expected=Array.from(await owner.db.execute<{error_id:string}>(sql`select error_id from app.error_record where tenant_id=${b.tenantId}::uuid order by occurred_at desc,id desc limit 25`)).map(r=>r.error_id);
  expect(expected).toHaveLength(25);
  expect(renderedIds(list.result).slice(0,25)).toEqual(expected);
  const big=await render('size=200',{size:'200'});
  expect(big.row.statements).toBeLessThanOrEqual(list.row.statements);
  await render('filters',{kind:'permission',status:'new',module:'payroll',company:b.companyId,user:'Fictional',employee:'FX'});
  await render('search',{q:fakeId(100020).toLowerCase()});
  await render('dates',{from:'2026-01-01',to:'2026-12-31',order:'oldest'});
 },300_000);

 it('renders one record and saves a review within budget',async()=>{
  const {id}=(await stored(fakeId(100030))) as {id:string};
  await reviewErrorRecord(group(),{id,noteKind:'note',body:'Fictional first note.'});
  const detail=await measure('detail','record',group(),()=>serverTreeSnapshot(createElement(ErrorRecordPage,{params:Promise.resolve({recordId:id})})));
  expect(JSON.stringify(detail.result)).toContain(fakeId(100030));
  const form=new FormData();form.set('recordId',id);form.set('status','resolved');form.set('noteKind','resolution');form.set('body','Fictional resolution.');form.set(ACTION_NAVIGATION_FIELD,'client');
  const saved=await measure('reviewErrorRecordAction','resolve',group(),()=>reviewErrorRecordAction(form));
  expect(saved.result).toMatchObject({navigate:expect.stringContaining(`/admin/security-center/errors/${id}?toast=`)});
  expect((await stored(fakeId(100030))).status).toBe('resolved');
 },300_000);
});
