/**
 * Board bdaae643, plan revision 2 — the owner reversed the 8230 change: Group structure and organisation tags
 * (Configure mappings) is again where a company's Business Unit and parent are prepared, checked by a different person
 * and published. Migration 8450 gives the 2126 run functions back to the application, retires 8230's Business Unit
 * commands, readers and re-tag entry points, and refuses to install while 8230 work is half done.
 *
 * Covered here, on a real migrated database:
 *  - a fresh installation's grants (2126 run workflow executable, 8230 commands refused);
 *  - an upgrade from a database that ran 8230 (its grants restored on the fixture, its data step closing an open
 *    proposal, a confirmed Business Unit change, a waiting one and a re-tag job), where 8450's exact bytes refuse until
 *    each is reconciled, then apply;
 *  - after it: the old prepare → different-person check → publish journey, the closed proposal staying closed with its
 *    history and link, dated precedence between the retained Business Unit publication and a newly published proposal
 *    (organisation readers see both), review link and export permissions, an unrelated company's HR and an unrelated
 *    tenant;
 *  - the parent company setting's authorization on the restored company settings.
 * Fictional data only.
 */
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {afterAll,afterEach,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {eq,sql} from 'drizzle-orm';

const state=vi.hoisted(()=>({session:undefined as unknown}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/admin/organization/organisation-tagging'}),
 cookies:async()=>({get:()=>undefined,getAll:()=>[],has:()=>false}),
}));
vi.mock('next-intl/server',()=>{
 const translator=(namespace?:string)=>{
  const t=(key:string,values?:Record<string,unknown>)=>`${namespace?namespace+'.':''}${key}${values?JSON.stringify(values):''}`;
  return Object.assign(t,{rich:t,markup:t,raw:(key:string)=>key,has:()=>true});
 };
 return {getLocale:async()=>'en',getTranslations:async(arg?:string|{namespace?:string})=>translator(typeof arg==='string'?arg:arg?.namespace),
  getFormatter:async()=>({dateTime:(value:Date)=>new Date(value).toISOString(),number:(value:number)=>String(value),list:(values:string[])=>values.join(', ')})};
});
vi.mock('next/cache',async importOriginal=>({...await importOriginal<typeof import('next/cache')>(),revalidatePath:vi.fn(),revalidateTag:vi.fn()}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});}),
 notFound:vi.fn(()=>{throw Object.assign(new Error('NEXT_NOT_FOUND'),{digest:'NEXT_HTTP_ERROR_FALLBACK;404'});})}));
vi.mock('../lib/session',async importOriginal=>({...await importOriginal<typeof import('../lib/session')>(),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));

import {createBusinessUnit,setCompanyParent} from '../core/admin';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {enqueueBulkJobTx} from '../core/bulk-job';
import {companyBusinessUnitRetagJobHandler,COMPANY_BUSINESS_UNIT_RETAG_JOB} from '../core/company-business-unit-retag-job';
import {companyOrganisationRunReport,companyOrganisationRuns,decideCompanyOrganisationRun,deriveCompanyOrganisationTx,employmentOrganisationTagsTx,
 prepareCompanyOrganisationRun,processCompanyOrganisationRun} from '../core/company-organisation';
import {hireEmployee} from '../core/org';
import {setLabelGlobal} from '../core/system-labels';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {pgSqlState} from '../lib/db-error';
import {refreshOrganisationAdmission} from '../lib/internal-auth/organisation-admission';
import OrganisationReviewPage from '../app/admin/organization/organisation-tagging/page';
import {GET as exportRun} from '../app/admin/organization/organisation-tagging/export/route';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';

const MIGRATION_8450=readFileSync('db/migrations/8450_group_structure_restore.sql','utf8');
const LEGACY=['app.prepare_company_organisation_run(jsonb)','app.decide_company_organisation_run(uuid,text,boolean,text)','app.process_company_organisation_run(uuid,integer)',
 'app.begin_company_organisation_publication(uuid)','app.company_organisation_projection_rows(uuid)','app.finish_company_organisation_publication(uuid)','app.company_organisation_options()',
 'app.company_organisation_run_view(uuid)','app.company_organisation_run_report(uuid,integer,integer)'];
const RETIRED=['app.company_business_unit_preview(jsonb)','app.request_company_business_unit(jsonb)','app.decide_company_business_unit(uuid,boolean,text)','app.withdraw_company_business_unit(uuid,uuid)',
 'app.company_business_unit_retag_plan(uuid)','app.company_business_unit_retag_started(uuid,uuid)','app.company_business_unit_retag_admit(uuid)','app.company_business_unit_retag_authorised(uuid,uuid)',
 'app.company_business_unit_list(uuid[])','app.company_business_unit_choices(uuid[])','app.company_business_unit_waiting_for_me()','app.company_business_unit_batch(uuid)','app.company_business_unit_history(uuid)'];

let b:Base,admin:SessionContext,checker:SessionContext,outsideHr:SessionContext,outside:string,unitA:string,unitB:string,unitC:string;
const employees:string[]=[];

async function globalUnit(code:string,name:string){const row=await createBusinessUnit(adminCtx(b),{companyId:b.companyId,code,name});await setLabelGlobal(adminCtx(b),{kind:'business_unit',labelId:row.id,isGlobal:true});return row.id;}
async function appExecutes(fns:readonly string[]){
 const rows=await owner.client<{fn:string;app:boolean}[]>`select f as fn,has_function_privilege('ai_hr_app',to_regprocedure(f),'EXECUTE') as app from unnest(${fns as string[]}::text[]) f`;
 return Object.fromEntries(rows.map(row=>[row.fn,row.app]));
}
/** The grants a database that ran 8230 (and not yet 8450) holds. */
async function as8230Installed(){
 await owner.client.unsafe(`REVOKE EXECUTE ON FUNCTION ${LEGACY.join(',')} FROM ai_hr_app`);
 await owner.client.unsafe(`GRANT EXECUTE ON FUNCTION ${RETIRED.join(',')} TO ai_hr_app`);
}
const apply8450=()=>owner.client.unsafe(MIGRATION_8450).simple();
/** 8450's grant statements without its fence: puts the installed grants back after a test that set 8230's. */
const restoreInstalledGrants=()=>owner.client.unsafe(MIGRATION_8450.split('--> statement-breakpoint').slice(1).join('\n')).simple();
async function refusal(work:Promise<unknown>){const error=await work.then(()=>null,(e:unknown)=>e);expect(error).toBeTruthy();return error as {code?:string;message:string};}
async function publish(doer:SessionContext,changes:{companyId:string;businessUnitId:string|null;parentCompanyId:string|null}[],effectiveOn:string){
 const id=await prepareCompanyOrganisationRun(doer,{kind:'mapping',companyIds:changes.map(c=>c.companyId),effectiveOn,changes});
 const {run}=await companyOrganisationRunReport(checker,id);
 // The doer can never check their own proposal.
 await expect(decideCompanyOrganisationRun(doer,{id,digest:run.digest,approve:true,reason:'Own proposal is never checked'})).rejects.toThrow();
 await decideCompanyOrganisationRun(checker,{id,digest:run.digest,approve:true,reason:'Checked the fictional dated mapping'});
 let result=await processCompanyOrganisationRun(doer,id);
 for(let i=0;result.state==='staging'&&i<20;i++)result=await processCompanyOrganisationRun(doer,id);
 expect(result.state).toBe('published');
 return id;
}
const unitOn=async(day:string)=>(await withTenant(admin,tx=>deriveCompanyOrganisationTx(tx,admin,{companyId:b.companyId,asOf:day}))).businessUnitId;
const employeeUnitOn=async(day:string)=>(await withTenant(admin,tx=>employmentOrganisationTagsTx(tx,admin,{employmentId:employees[0],asOf:day}))).businessUnitId;
const facts=async(day:string)=>(await owner.withTenant(admin,tx=>tx.execute<{business_unit_id:string|null;effective_on:string|null;status:string}>(sql`select business_unit_id,effective_on::text,status from app.company_business_unit_facts(${day}::date) where company_id=${b.companyId}::uuid`)))[0];
const events=async(runId:string)=>(await owner.client<{event_type:string}[]>`select event_type from domain_event where aggregate_type='organisation-tag-run' and aggregate_id=${runId}::uuid order by sequence`).map(row=>row.event_type);

beforeAll(migrateTestDb,600_000);
afterAll(closeAll);
// Grants are database-wide: never leave the 8230 grant state behind, even when an assertion failed half way.
afterEach(restoreInstalledGrants);
beforeEach(async()=>{
 await resetDb();b=await seedBase();admin=adminCtx(b);employees.length=0;
 // Every person and company exists before the first preview (a later one changes the frozen source).
 checker={...adminCtx(b),userId:await createAppUser(b.tenantId,null,'hr_admin')};
 const [row]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Unrelated Trading Sdn Bhd'}).returning();outside=row.id;
 const outsideUser=await createAppUser(b.tenantId,null,'hr_admin');
 await owner.db.update(schema.roleAssignment).set({companyId:outside}).where(eq(schema.roleAssignment.appUserId,outsideUser));
 outsideHr={...adminCtx(b),userId:outsideUser,grants:[{role:'hr_admin',companyId:outside}]};
 unitA=await globalUnit('FIC-A','Fictional Unit Alpha');unitB=await globalUnit('FIC-B','Fictional Unit Beta');unitC=await globalUnit('FIC-C','Fictional Unit Gamma');
 for(const name of ['Fictional Restore One','Fictional Restore Two']){
  const e=await hireEmployee(admin,{person:{fullName:name,primaryEmail:randomUUID()+'@group-structure.test'},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2024-01-01'});
  employees.push(e.employmentId);
 }
});

describe('bdaae643 revision 2: migration 8450 on a fresh installation',()=>{
 it('gives the application the Group structure run workflow and none of the Organization page Business Unit commands',async()=>{
  expect(Object.values(await appExecutes(LEGACY))).toEqual(LEGACY.map(()=>true));
  expect(Object.values(await appExecutes(RETIRED))).toEqual(RETIRED.map(()=>false));
  await refreshOrganisationAdmission(admin);
  const lines=JSON.stringify({lines:[{companyId:b.companyId,businessUnitId:unitA,effectiveOn:'2025-01-01'}],reason:'Retired Organization page change'});
  expect(pgSqlState(await refusal(withTenant(admin,tx=>tx.execute(sql`select app.request_company_business_unit(${lines}::jsonb)`))))).toBe('42501');
  expect(pgSqlState(await refusal(withTenant(admin,tx=>tx.execute(sql`select * from app.company_business_unit_waiting_for_me()`))))).toBe('42501');
  // The installed re-tag kind is still served, and a job of it changes nothing.
  expect(companyBusinessUnitRetagJobHandler.kind).toBe(COMPANY_BUSINESS_UNIT_RETAG_JOB);
  expect(await companyBusinessUnitRetagJobHandler.prepare(admin,{} as never)).toEqual({steps:[],plan:{retired:true},counters:{total:0}});
 });
});

describe('bdaae643 revision 2: upgrading a database that ran 8230',()=>{
 it('refuses until 8230 work is reconciled, then restores the reviewed journey with the retained history and dated precedence',async()=>{
  // Before 8230: the first reviewed mapping (Unit Alpha from 2024) and an open proposal (Unit Beta from 2025-01-01).
  const first=await publish(admin,[{companyId:b.companyId,businessUnitId:unitA,parentCompanyId:null}],'2024-01-01');
  const open=await prepareCompanyOrganisationRun(admin,{kind:'mapping',companyIds:[b.companyId],effectiveOn:'2025-01-01',changes:[{companyId:b.companyId,businessUnitId:unitB,parentCompanyId:null}]});
  expect((await companyOrganisationRunReport(admin,open)).run.state).toBe('prepared');

  // 8230 installed: the page's grants removed, its data step closes the open proposal (dry run first).
  await as8230Installed();
  const [dry]=await owner.client<{result:{open:Record<string,number>;closed:number}}[]>`select app.company_organisation_close_open_runs(${b.tenantId}::uuid,false) as result`;
  expect(dry.result).toMatchObject({open:{prepared:1},closed:0});
  const [closedStep]=await owner.client<{result:{closed:number}}[]>`select app.company_organisation_close_open_runs(${b.tenantId}::uuid,true) as result`;
  expect(closedStep.result.closed).toBe(1);
  // An Organization page change confirmed by a second HR Admin (Unit Beta from 2025-06-01), then a waiting one.
  await refreshOrganisationAdmission(admin);await refreshOrganisationAdmission(checker);
  const request=async(unit:string,day:string)=>(await withTenant(admin,tx=>tx.execute<{batch:string}>(sql`select app.request_company_business_unit(${JSON.stringify({lines:[{companyId:b.companyId,businessUnitId:unit,effectiveOn:day}],reason:'Fictional Organization page change',source:'single'})}::jsonb) as batch`)))[0].batch;
  const confirmed=await request(unitB,'2025-06-01');
  await withTenant(checker,tx=>tx.execute(sql`select app.decide_company_business_unit(${confirmed}::uuid,true,'Checked the fictional change')`));
  const waiting=await request(unitC,'2090-01-01');

  // 8450's exact bytes refuse: one change waiting for its check and one confirmed change whose re-tag is owed.
  const refused=await refusal(apply8450());
  expect(refused.code).toBe('55000');
  expect(refused.message).toContain('1 Business Unit change(s) waiting for a check, 1 confirmed change(s) with employee tagging owed or stopped, 0 tagging job(s) queued or running');
  expect(Object.values(await appExecutes(LEGACY))).toEqual(LEGACY.map(()=>false));
  // Reconciled on the 8230 release: the doer withdraws the waiting change and an HR Admin starts the re-tag.
  await withTenant(admin,tx=>tx.execute(sql`select app.withdraw_company_business_unit(${waiting}::uuid,null)`));
  await withTenant(admin,async tx=>{
   const {row}=await enqueueBulkJobTx(tx,admin,{kind:COMPANY_BUSINESS_UNIT_RETAG_JOB,operationKey:randomUUID(),companyIds:[b.companyId],input:{batchId:confirmed}});
   await tx.execute(sql`select app.company_business_unit_retag_started(${confirmed}::uuid,${row.id}::uuid)`);
  });
  expect((await refusal(apply8450())).message).toContain('0 Business Unit change(s) waiting for a check, 0 confirmed change(s) with employee tagging owed or stopped, 1 tagging job(s) queued or running');
  for(let i=0;i<2000;i++){
   if(await runBulkJobTick(owner.client,{handlers:[companyBusinessUnitRetagJobHandler]}))continue;
   const [open]=await owner.client<{n:number}[]>`select count(*)::int n from bulk_job where kind=${COMPANY_BUSINESS_UNIT_RETAG_JOB} and state not in('completed','failed','cancelled')`;
   if(!open.n)break;
   await new Promise(resolve=>setTimeout(resolve,20));
  }
  const [job]=await owner.client<{state:string}[]>`select state from bulk_job where kind=${COMPANY_BUSINESS_UNIT_RETAG_JOB}`;
  expect(job.state).toBe('completed');

  // Installs, and is safe to apply again.
  await apply8450();await apply8450();
  expect(Object.values(await appExecutes(LEGACY))).toEqual(LEGACY.map(()=>true));
  expect(Object.values(await appExecutes(RETIRED))).toEqual(RETIRED.map(()=>false));

  // The closed proposal stays closed: its link opens it for HR and the checker, nobody can decide or process it, and its
  // history is kept.
  for(const viewer of [admin,checker]){
   const {run}=await companyOrganisationRunReport(viewer,open);
   expect(run).toMatchObject({id:open,state:'closed',canApprove:false,canProcess:false});
  }
  const closedDigest=(await companyOrganisationRunReport(checker,open)).run.digest;
  await expect(decideCompanyOrganisationRun(checker,{id:open,digest:closedDigest,approve:true,reason:'Trying to reopen a closed proposal'})).rejects.toThrow();
  await expect(processCompanyOrganisationRun(admin,open)).rejects.toThrow();
  expect((await companyOrganisationRunReport(admin,open)).run.state).toBe('closed');
  expect(await events(open)).toEqual(['organisation-tag-run.prepared','organisation-tag-run.closed']);
  state.session=checker;
  const page=await OrganisationReviewPage({searchParams:Promise.resolve({runId:open})}) as {props:{children:{props:{report:{run:{id:string;state:string}}}}}};
  expect(page.props.children.props.report.run).toMatchObject({id:open,state:'closed'});

  // Dated precedence: the retained Business Unit publication sits between the first mapping and what comes next.
  expect(await unitOn('2025-05-31')).toBe(unitA);
  expect(await unitOn('2025-07-01')).toBe(unitB);
  // A new proposal on the same date as the retained change, published later, takes precedence from that date on.
  const next=await publish(admin,[{companyId:b.companyId,businessUnitId:unitC,parentCompanyId:null}],'2025-06-01');
  expect(await unitOn('2025-05-31')).toBe(unitA);
  expect(await unitOn('2025-07-01')).toBe(unitC);
  expect(await employeeUnitOn('2025-07-01')).toBe(unitC);
  expect(await facts('2025-07-01')).toEqual({business_unit_id:unitC,effective_on:'2025-06-01',status:'ready'});
  expect(await events(next)).toContain('organisation-tag-run.published');
  const listed=await companyOrganisationRuns(admin);
  expect(listed.find(run=>run.id===next)?.state).toBe('published');
  expect(listed.find(run=>run.id===open)?.state).toBe('closed');
  expect(listed.find(run=>run.id===first)?.state).toBe('published');
  // The retained Business Unit change keeps its own mapping row and run.
  const [retained]=await owner.client<{state:string;business_unit_id:string}[]>`select r.state,m.business_unit_id from company_organisation_run r join company_organisation_mapping m on m.run_id=r.id where r.batch_id=${confirmed}::uuid`;
  expect(retained).toEqual({state:'published',business_unit_id:unitB});

  // An HR Admin of an unrelated company and another tenant's HR Admin see neither the proposals nor the export.
  await expect(companyOrganisationRunReport(outsideHr,next)).rejects.toThrow();
  await expect(companyOrganisationRunReport(outsideHr,open)).rejects.toThrow();
  expect((await companyOrganisationRuns(outsideHr).catch(()=>[])).map(run=>run.id)).toEqual([]);
  const [otherTenant]=await owner.db.insert(schema.tenant).values({name:'Fictional other group',workosOrgId:'fictional-other-group-'+randomUUID()}).returning();
  await owner.db.insert(schema.company).values({tenantId:otherTenant.id,legalName:'Fictional Other Group Berhad'});
  const otherHr=adminCtx({...b,tenantId:otherTenant.id,adminUserId:await createAppUser(otherTenant.id,null,'hr_admin')});
  await expect(companyOrganisationRunReport(otherHr,next)).rejects.toThrow();
  expect((await companyOrganisationRuns(otherHr).catch(()=>[])).map(run=>run.id)).toEqual([]);
  state.session=outsideHr;
  await expect(OrganisationReviewPage({searchParams:Promise.resolve({runId:next})})).rejects.toThrow();
  await expect(exportRun(new Request(`http://localhost/admin/organization/organisation-tagging/export?runId=${next}`))).rejects.toThrow();
  // The checker exports the exact frozen run.
  state.session=checker;
  const response=await exportRun(new Request(`http://localhost/admin/organization/organisation-tagging/export?runId=${next}`));
  expect(response.headers.get('Content-Disposition')).toBe(`attachment; filename="organisation-run-${next}.csv"`);
  const csv=await response.text();
  expect(csv).toContain('Fictional Restore One');expect(csv).toContain('Fictional Restore Two');
  expect(csv.split('\n').filter(line=>line.startsWith('employment,'+next)).length).toBe(2);
 },300_000);
});

describe('9620 (access sweep Part 1.2): a Business Unit confirm moves the organisation source epoch',()=>{
 it('marks a waiting Group structure preview stale, shown as stale on its page, and a preview prepared after it is fresh',async()=>{
  // The two flows never coexist for the application (8230 took the Group structure run functions away and 8450 the
  // Business Unit commands); the fixture grants both so the database behaviour is pinned. Before 9620 the confirm's two
  // writes (its run to 'published', then its mapping row) left the epoch unchanged and the preview fresh.
  const fresh=async(id:string)=>(await owner.withTenant(admin,tx=>tx.execute<{fresh:boolean}>(sql`select app.company_org_run_fresh(${id}::uuid) as fresh`)))[0].fresh;
  const revision=async()=>Number((await owner.client<{r:string}[]>`select revision::text as r from company_organisation_source_epoch where tenant_id=${b.tenantId}::uuid`)[0]?.r??0);
  // Business Units switched on by a first reviewed mapping, as on an installation that used them.
  await publish(admin,[{companyId:b.companyId,businessUnitId:unitA,parentCompanyId:null}],'2024-01-01');
  const waiting=await prepareCompanyOrganisationRun(admin,{kind:'mapping',companyIds:[b.companyId],effectiveOn:'2090-01-01',changes:[{companyId:b.companyId,businessUnitId:unitB,parentCompanyId:null}]});
  expect((await companyOrganisationRunReport(admin,waiting)).run.state).toBe('prepared');
  expect(await fresh(waiting)).toBe(true);
  await as8230Installed();
  await refreshOrganisationAdmission(admin);await refreshOrganisationAdmission(checker);
  const [{batch}]=await withTenant(admin,tx=>tx.execute<{batch:string}>(sql`select app.request_company_business_unit(${JSON.stringify({lines:[{companyId:b.companyId,businessUnitId:unitC,effectiveOn:'2025-06-01'}],reason:'Fictional Organization page change',source:'single'})}::jsonb) as batch`));
  expect(await fresh(waiting)).toBe(true);
  const before=await revision();
  await withTenant(checker,tx=>tx.execute(sql`select app.decide_company_business_unit(${batch}::uuid,true,'Checked the fictional change')`));
  // The confirm itself changes no employee (their re-tag is a separate job, not started here).
  const [{owed}]=await owner.client<{owed:number}[]>`select count(*)::int as owed from bulk_job where kind=${COMPANY_BUSINESS_UNIT_RETAG_JOB}`;
  expect(owed).toBe(0);
  expect(await revision()).toBe(before+2);
  expect(await fresh(waiting)).toBe(false);
  await restoreInstalledGrants();
  // The checker's decision finds it stale: no error, the run is marked stale with its reason, and its page shows the
  // stale state (organisationTagging.states.stale, "Stale — prepare a new preview") and that reason.
  const digest=(await companyOrganisationRunReport(checker,waiting)).run.digest;
  await decideCompanyOrganisationRun(checker,{id:waiting,digest,approve:true,reason:'Checked the fictional dated mapping'});
  const {run}=await companyOrganisationRunReport(admin,waiting);
  expect(run).toMatchObject({state:'stale',failure:'The population, mapping or source changed. Prepare a fresh preview.'});
  state.session=admin;
  const page=await OrganisationReviewPage({searchParams:Promise.resolve({runId:waiting})}) as {props:{children:{props:{report:{run:{id:string;state:string;failure:string|null}}}}}};
  expect(page.props.children.props.report.run).toMatchObject({id:waiting,state:'stale',failure:run.failure});
  const messages=JSON.parse(readFileSync('messages/en.json','utf8')) as {organisationTagging:{states:Record<string,string>}};
  expect(messages.organisationTagging.states.stale).toBe('Stale — prepare a new preview');
  expect(await events(waiting)).toEqual(['organisation-tag-run.prepared','organisation-tag-run.stale']);
  // Prepared again after the confirm: fresh, and it can be checked.
  const again=await prepareCompanyOrganisationRun(admin,{kind:'mapping',companyIds:[b.companyId],effectiveOn:'2090-01-01',changes:[{companyId:b.companyId,businessUnitId:unitB,parentCompanyId:null}]});
  expect(await fresh(again)).toBe(true);
  const report=await companyOrganisationRunReport(checker,again);
  await decideCompanyOrganisationRun(checker,{id:again,digest:report.run.digest,approve:true,reason:'Checked the fictional dated mapping'});
  expect((await companyOrganisationRunReport(admin,again)).run.state).toBe('approved');
 },300_000);
});

describe('bdaae643 revision 2: the parent company setting',()=>{
 it('is set by an administrator of the company until the Group structure is reviewed, then only through a reviewed proposal',async()=>{
  const [child]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Child Sdn Bhd'}).returning();
  const parentOf=async()=>(await owner.db.select({parent:schema.company.parentCompanyId}).from(schema.company).where(eq(schema.company.id,child.id)))[0].parent;
  // An HR Admin of an unrelated company cannot set it.
  await expect(setCompanyParent(outsideHr,{companyId:child.id,parentCompanyId:b.companyId})).rejects.toThrow();
  expect(await parentOf()).toBeNull();
  // A group HR Admin sets it, with its audit event.
  await setCompanyParent(admin,{companyId:child.id,parentCompanyId:b.companyId});
  expect(await parentOf()).toBe(b.companyId);
  const [event]=await owner.client<{payload:{parentCompanyId:string}}[]>`select payload from domain_event where aggregate_type='company' and aggregate_id=${child.id}::uuid and event_type='company.parent.changed'`;
  expect(event.payload.parentCompanyId).toBe(b.companyId);
  // Once a reviewed mapping is published, the parent changes only through Group structure.
  await publish(admin,[{companyId:b.companyId,businessUnitId:unitA,parentCompanyId:null},{companyId:child.id,businessUnitId:unitA,parentCompanyId:b.companyId}],'2024-01-01');
  await expect(setCompanyParent(admin,{companyId:child.id,parentCompanyId:null})).rejects.toThrow('Group structure is managed through reviewed dated changes. Create a reviewed Group structure proposal instead.');
  await expect(setCompanyParent(admin,{companyId:child.id,parentCompanyId:b.companyId})).resolves.toEqual({id:child.id});
  expect(await parentOf()).toBe(b.companyId);
 },300_000);
});

describe('10010: the epoch moves after every writing statement, so a run prepared between two writes of one transaction reads stale',()=>{
 // 10010 bumps the epoch once per writing statement instead of once per row. The revision is the Group structure runs'
 // freshness stamp (the preparer copies it into source_epoch; app.company_org_run_fresh compares), so a write after the
 // preparation in the same transaction must still end the run's freshness. Pinned for the installed preparer and for
 // the 2126 and 5010 versions of it (reinstalled from their migration text for the test, then put back).
 const preparerText=(file:string)=>{
  const text=readFileSync(file,'utf8');
  const at=text.search(/CREATE (OR REPLACE )?FUNCTION app\.prepare_company_organisation_run\(p_input jsonb\)/);
  expect(at).toBeGreaterThan(-1);
  // The body's dollar quote ($$ in 2126, $function$ in 5010's pg_get_functiondef text).
  const open=/AS (\$[a-z_]*\$)/.exec(text.slice(at))!;
  const end=text.indexOf(open[1]+';',at+open.index+open[0].length);
  expect(end).toBeGreaterThan(at);
  return text.slice(at,end+open[1].length+1).replace(/^CREATE (OR REPLACE )?FUNCTION/,'CREATE OR REPLACE FUNCTION');
 };
 const fresh=async(id:string)=>(await owner.withTenant(admin,tx=>tx.execute<{fresh:boolean}>(sql`select app.company_org_run_fresh(${id}::uuid) as fresh`)))[0].fresh;
 const revision=async()=>Number((await owner.client<{r:string}[]>`select revision::text as r from company_organisation_source_epoch where tenant_id=${b.tenantId}::uuid`)[0]?.r??0);
 for(const version of ['installed','2126','5010'] as const)it(`with the ${version} preparer`,async()=>{
  await publish(admin,[{companyId:b.companyId,businessUnitId:unitA,parentCompanyId:null}],'2024-01-01');
  const[{def:installed}]=await owner.client<{def:string}[]>`select pg_get_functiondef('app.prepare_company_organisation_run(jsonb)'::regprocedure) as def`;
  if(version!=='installed')await owner.client.unsafe(preparerText(version==='2126'?'db/migrations/2126_company_organisation_tagging.sql':'db/migrations/5010_employee_import_staged_job.sql')).simple();
  try{
   await refreshOrganisationAdmission(admin);
   const input=(effectiveOn:string)=>JSON.stringify({kind:'mapping',companyIds:[b.companyId],effectiveOn,changes:[{companyId:b.companyId,businessUnitId:unitB,parentCompanyId:null}]});
   // One writing statement of a source table, as the administrator: a company row rewritten as it is.
   const write=async(tx:Parameters<Parameters<typeof withTenant>[1]>[0])=>{
    const rows=await tx.execute<{id:string}>(sql`update company set legal_name=legal_name where id=${b.companyId}::uuid returning id::text as id`);
    expect(rows).toHaveLength(1);
   };
   const prepare=async(tx:Parameters<Parameters<typeof withTenant>[1]>[0],day:string)=>
    (await tx.execute<{id:string}>(sql`select app.prepare_company_organisation_run(${input(day)}::jsonb)::text as id`))[0].id;
   // Control: write, prepare, commit. The run is fresh: nothing changed after it was prepared.
   const before=await revision();
   const control=await withTenant(admin,async tx=>{await write(tx);return prepare(tx,'2090-01-01');});
   expect(await revision()).toBeGreaterThan(before);
   expect(await fresh(control)).toBe(true);
   // Write, prepare, write, commit, in one transaction: the second write moves the revision after the run copied it.
   const stamped=await revision();
   const run=await withTenant(admin,async tx=>{await write(tx);const id=await prepare(tx,'2091-01-01');await write(tx);return id;});
   expect(await revision()).toBeGreaterThanOrEqual(stamped+2);
   const[{source}]=await owner.client<{source:string}[]>`select source_epoch::text as source from company_organisation_run where id=${run}::uuid`;
   expect(Number(source)).toBe(stamped+1);
   expect(await fresh(run)).toBe(false);
  }finally{
   await owner.client.unsafe(installed).simple();
  }
 },300_000);
});
