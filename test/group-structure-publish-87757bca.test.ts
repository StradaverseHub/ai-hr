/**
 * Board 87757bca — Publish a Group structure proposal in the background (migration 8630, shared bulk-job kernel,
 * core/company-organisation-publication-job.ts).
 *
 * Covered here, on a real migrated database with the real worker tick:
 *  - who may publish: only the HR doer who prepared the proposal, after a different person's check; the checker, an HR
 *    Admin of an unrelated company and another tenant's HR Admin are refused and nothing changes;
 *  - refusals that change nothing: no background worker running, another publication still updating employees;
 *  - the dated mapping applies at once (state 'publishing', progress queued), employees are updated by the job in short
 *    chunks, one classification and one event per employee, and an employee whose employment ended after the check is
 *    recorded with the reason while everyone else is updated;
 *  - Retry failed employees: only the doer, only the employees left, nobody updated twice; nothing left refuses;
 *  - a stopped job (cancelled) leaves the publication 'stopped', blocks other publications and is resumed by Retry;
 *  - Download complete report: one admitted read, the same rows and order as the paged report on more than 100 rows;
 *  - read budgets (ADR 0181) for publishOrganisationAction, retryOrganisationPublicationAction and the export route,
 *    with the same statements for 3 and for 105 employees (the publication is set-based; the job does the per-employee
 *    work). Every measurement is printed as one `GS_PUBLISH_BUDGET {json}` line. Budgets only go down.
 * Fictional data only.
 */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {eq} from 'drizzle-orm';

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

import {createBusinessUnit} from '../core/admin';
import {requestBulkJobCancel} from '../core/bulk-job';
import {laneMarker} from '../core/bulk-job-lanes';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {COMPANY_ORGANISATION_PUBLICATION_JOB,CompanyOrganisationPublishError,companyOrganisationRunReport,companyOrganisationRuns,decideCompanyOrganisationRun,
 deriveCompanyOrganisationTx,prepareCompanyOrganisationRun,processCompanyOrganisationRun,publishCompanyOrganisationRun,retryCompanyOrganisationPublication} from '../core/company-organisation';
import {companyOrganisationPublicationJobHandler} from '../core/company-organisation-publication-job';
import {hireEmployee} from '../core/org';
import {setLabelGlobal} from '../core/system-labels';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {ACTION_NAVIGATION_FIELD} from '../lib/action-navigation';
import {pgErrorChain} from '../lib/db-error';
import {publishOrganisationAction,retryOrganisationPublicationAction} from '../app/admin/organization/organisation-tagging-actions';
import {GET as exportRun} from '../app/admin/organization/organisation-tagging/export/route';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {observeStatements} from './helpers/statement-observer';

type Key='publishOrganisationAction'|'publishOrganisationActionRefused'|'retryOrganisationPublicationAction'|'exportRoute';
/** Budgets (transactions, statements): measured by alpha-focused-checks run 47896957069 (GS_PUBLISH_BUDGET lines;
 * publish reads the same 4 / 13 for 3 and for 105 employees; Retry 4 / 13 measured by run 47942349443). Budgets only go down. */
const BUDGETS:Record<Key,{transactions:number;statements:number}>={
 publishOrganisationAction:{transactions:4,statements:13},
 publishOrganisationActionRefused:{transactions:4,statements:8},
 retryOrganisationPublicationAction:{transactions:4,statements:13},
 exportRoute:{transactions:4,statements:9},
};
const EFFECTIVE='2024-06-01';
let b:Base,admin:SessionContext,checker:SessionContext,outsideHr:SessionContext,unitA:string,unitB:string;
const employees:string[]=[];
const measured:Record<string,{transactions:number;statements:number}>={};

async function globalUnit(code:string,name:string){const row=await createBusinessUnit(adminCtx(b),{companyId:b.companyId,code,name});await setLabelGlobal(adminCtx(b),{kind:'business_unit',labelId:row.id,isGlobal:true});return row.id;}
async function hire(count:number,prefix:string){
 for(let i=0;i<count;i++){
  const e=await hireEmployee(admin,{person:{fullName:`${prefix} ${String(i+1).padStart(3,'0')}`,primaryEmail:randomUUID()+'@group-publish.test'},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2024-01-01'});
  employees.push(e.employmentId);
 }
}
/** A dated mapping prepared by the doer and approved by a different person (the old journey up to Publish). */
async function approved(unit:string){
 const id=await prepareCompanyOrganisationRun(admin,{kind:'mapping',companyIds:[b.companyId],effectiveOn:EFFECTIVE,changes:[{companyId:b.companyId,businessUnitId:unit,parentCompanyId:null}]});
 const {run}=await companyOrganisationRunReport(checker,id);
 await decideCompanyOrganisationRun(checker,{id,digest:run.digest,approve:true,reason:'Checked the fictional dated mapping'});
 return id;
}
/** A live default-lane worker that serves the publication kind (as the worker process advertises it). */
const workerLive=()=>owner.client`insert into bulk_job_worker(id,kinds,host,pid,beat_at) values(${randomUUID()}::uuid,${[laneMarker('default'),COMPANY_ORGANISATION_PUBLICATION_JOB]},'fixture',1,now())`;
async function drain(){
 for(let i=0;i<2000;i++){
  if(await runBulkJobTick(owner.client,{handlers:[companyOrganisationPublicationJobHandler]}))continue;
  const [open]=await owner.client<{n:number}[]>`select count(*)::int n from bulk_job where kind=${COMPANY_ORGANISATION_PUBLICATION_JOB} and state not in('completed','failed','cancelled')`;
  if(!open.n)return;
  await new Promise(resolve=>setTimeout(resolve,20));
 }
 throw new Error('The publication job did not finish.');
}
const view=async(ctx:SessionContext,id:string)=>(await companyOrganisationRunReport(ctx,id)).run;
const jobOf=async(id:string)=>(await owner.client<{job_id:string|null;finished_at:Date|null;attempts:number}[]>`select job_id,finished_at,attempts from company_organisation_publication where run_id=${id}::uuid`)[0];
const mappingRows=async(id:string)=>(await owner.client<{n:number}[]>`select count(*)::int n from company_organisation_mapping where run_id=${id}::uuid`)[0].n;
// The projection records each employee's classification through the canonical owner (its mapping version is the run).
const classifications=async(id:string)=>(await owner.client<{employment_id:string;n:number}[]>`select employment_id::text,count(*)::int n from employment_organisation_classification where mapping_version_id=${id}::uuid and effective_on=${EFFECTIVE}::date group by employment_id order by employment_id`);
const taggedEvents=async(id:string)=>(await owner.client<{n:number}[]>`select count(*)::int n from domain_event where event_type='employment.organisation-tagged' and (payload->>'runId'=${id} or payload->>'mappingVersionId'=${id})`)[0].n;
const runEvents=async(id:string)=>(await owner.client<{event_type:string}[]>`select event_type from domain_event where aggregate_type='organisation-tag-run' and aggregate_id=${id}::uuid order by sequence`).map(row=>row.event_type);
const unitOn=async(day:string)=>(await withTenant(admin,tx=>deriveCompanyOrganisationTx(tx,admin,{companyId:b.companyId,asOf:day}))).businessUnitId;
const refusalOf=(work:Promise<unknown>)=>work.then(()=>null,(error:unknown)=>error);
function form(runId:string){const f=new FormData();f.set('runId',runId);f.set(ACTION_NAVIGATION_FIELD,'client');return f;}
async function measure<T>(key:string,session:SessionContext,work:()=>Promise<T>){
 state.session=session;
 const {result,statements,transactions}=await observeStatements(()=>work().then(value=>({value,thrown:null as unknown}),(thrown:unknown)=>({value:null,thrown})));
 const row={key,transactions,statements:statements.length};
 console.log('GS_PUBLISH_BUDGET '+JSON.stringify(row));measured[key]={transactions,statements:statements.length};
 return {...row,...result};
}
function withinBudget(key:Key,out:{transactions:number;statements:number}){
 expect(out.transactions,key).toBeLessThanOrEqual(BUDGETS[key].transactions);
 expect(out.statements,key).toBeLessThanOrEqual(BUDGETS[key].statements);
}

beforeAll(migrateTestDb,600_000);
afterAll(async()=>{console.log('GS_PUBLISH_BUDGET_SUMMARY '+JSON.stringify(measured));await owner.client`delete from bulk_job_worker`;await closeAll();});
beforeEach(async()=>{
 await resetDb();b=await seedBase();admin=adminCtx(b);employees.length=0;
 await owner.client`delete from bulk_job_worker`;
 // Every person and company exists before the first preview (a later one changes the frozen source).
 checker={...adminCtx(b),userId:await createAppUser(b.tenantId,null,'hr_admin')};
 const [outside]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Unrelated Trading Sdn Bhd'}).returning();
 const outsideUser=await createAppUser(b.tenantId,null,'hr_admin');
 await owner.db.update(schema.roleAssignment).set({companyId:outside.id}).where(eq(schema.roleAssignment.appUserId,outsideUser));
 outsideHr={...adminCtx(b),userId:outsideUser,grants:[{role:'hr_admin',companyId:outside.id}]};
 unitA=await globalUnit('FIC-PA','Fictional Publish Unit Alpha');unitB=await globalUnit('FIC-PB','Fictional Publish Unit Beta');
});

describe('87757bca: Publish in the background',()=>{
 it('publishes for the doer only, applies the mapping at once, updates employees in the background and records the ones it could not update',async()=>{
  await hire(3,'Fictional Publish Employee');
  const id=await approved(unitA),other=await approved(unitB);
  expect((await view(admin,id))).toMatchObject({state:'approved',canProcess:true,publication:null,publishBlocked:false});

  // No background worker is running: nothing is published or queued, and the action says so on the run page.
  const noWorker=await measure('publishOrganisationActionRefused',admin,()=>publishOrganisationAction(form(id)));
  expect(noWorker.thrown).toBeNull();
  expect(noWorker.value).toEqual({navigate:`/admin/organization/organisation-tagging?runId=${id}&error=${encodeURIComponent('organisationTagging.publication.refused.worker')}`});
  expect(await refusalOf(publishCompanyOrganisationRun(admin,id))).toBeInstanceOf(CompanyOrganisationPublishError);
  expect((await view(admin,id)).state).toBe('approved');
  expect(await mappingRows(id)).toBe(0);
  expect(await jobOf(id)).toBeUndefined();
  withinBudget('publishOrganisationActionRefused',noWorker);

  await workerLive();
  // The checker, an HR Admin of an unrelated company and another tenant's HR Admin cannot publish it.
  for(const who of [checker,outsideHr])expect(await refusalOf(publishCompanyOrganisationRun(who,id))).toBeTruthy();
  const [otherTenant]=await owner.db.insert(schema.tenant).values({name:'Fictional other group',workosOrgId:'fictional-other-group-'+randomUUID()}).returning();
  await owner.db.insert(schema.company).values({tenantId:otherTenant.id,legalName:'Fictional Other Group Berhad'});
  const otherHr=adminCtx({...b,tenantId:otherTenant.id,adminUserId:await createAppUser(otherTenant.id,null,'hr_admin')});
  expect(await refusalOf(publishCompanyOrganisationRun(otherHr,id))).toBeTruthy();
  expect((await view(admin,id)).state).toBe('approved');
  expect(await mappingRows(id)).toBe(0);

  // The doer publishes: the request returns at once with the run address.
  const out=await measure('publishOrganisationAction:3',admin,()=>publishOrganisationAction(form(id)));
  expect(out.thrown).toBeNull();
  expect(out.value).toEqual({navigate:`/admin/organization/organisation-tagging?runId=${id}`});
  withinBudget('publishOrganisationAction',out);
  // The dated mapping applies from its effective date at once; employees are still to be updated.
  expect(await mappingRows(id)).toBeGreaterThan(0);
  expect(await unitOn(EFFECTIVE)).toBe(unitA);
  expect(await classifications(id)).toEqual([]);
  const started=await view(admin,id);
  expect(started).toMatchObject({state:'publishing',canProcess:false,publication:{status:'queued',attempt:1,total:3,updated:0,failed:0,canRetry:false,failures:[]}});
  expect((await companyOrganisationRuns(admin)).find(run=>run.id===id)?.state).toBe('publishing');
  // Publishing it again changes nothing.
  expect(await publishCompanyOrganisationRun(admin,id)).toBe('published');
  expect((await owner.client<{n:number}[]>`select count(*)::int n from bulk_job where kind=${COMPANY_ORGANISATION_PUBLICATION_JOB}`)[0].n).toBe(1);

  // Another approved proposal waits: Publish is refused while this one is updating employees, and nothing changes.
  expect((await view(admin,other))).toMatchObject({state:'approved',publishBlocked:true});
  const busy=await refusalOf(publishCompanyOrganisationRun(admin,other));
  expect(busy).toBeInstanceOf(CompanyOrganisationPublishError);
  expect((busy as CompanyOrganisationPublishError).code).toBe('busy');
  expect((await view(admin,other)).state).toBe('approved');
  expect(await mappingRows(other)).toBe(0);

  // One employee's employment ends after the check: recorded with the reason, everyone else is updated.
  const [ended]=[...employees].sort();
  await owner.db.update(schema.employment).set({terminatedOn:'2024-05-31'}).where(eq(schema.employment.id,ended));
  await drain();
  const finished=await view(admin,id);
  expect(finished).toMatchObject({state:'published',publication:{status:'finished',total:3,updated:2,failed:1,canRetry:true}});
  expect(finished.publication?.failures).toEqual([expect.objectContaining({employmentId:ended,reason:'Employment ended after the check'})]);
  expect((await classifications(id)).map(row=>[row.employment_id,row.n])).toEqual(employees.filter(e=>e!==ended).sort().map(e=>[e,1]));
  expect(await taggedEvents(id)).toBe(2);
  expect(await runEvents(id)).toEqual(expect.arrayContaining(['organisation-tag-run.published','organisation-tag-run.employees-updated']));
  const [job]=await owner.client<{state:string;counters:Record<string,number>}[]>`select state,counters from bulk_job where id=${(await jobOf(id)).job_id}::uuid`;
  expect(job.state).toBe('completed');
  expect(job.counters).toMatchObject({total:3,updated:2,refused:1});
  // The checker sees the result but cannot retry.
  expect((await view(checker,id)).publication).toMatchObject({status:'finished',canRetry:false});
  expect(await refusalOf(retryCompanyOrganisationPublication(checker,id))).toBeTruthy();
  expect(await refusalOf(retryCompanyOrganisationPublication(outsideHr,id))).toBeTruthy();

  // The employment is corrected; Retry failed employees updates only that employee, and nobody twice.
  await owner.db.update(schema.employment).set({terminatedOn:null}).where(eq(schema.employment.id,ended));
  const retry=await measure('retryOrganisationPublicationAction',admin,()=>retryOrganisationPublicationAction(form(id)));
  expect(retry.thrown).toBeNull();
  expect(retry.value).toEqual({navigate:`/admin/organization/organisation-tagging?runId=${id}`});
  withinBudget('retryOrganisationPublicationAction',retry);
  expect((await view(admin,id))).toMatchObject({state:'publishing',publication:{status:'queued',attempt:2,updated:2,failed:1}});
  await drain();
  expect((await view(admin,id))).toMatchObject({state:'published',publication:{status:'finished',attempt:2,total:3,updated:3,failed:0,canRetry:false,failures:[]}});
  expect((await classifications(id)).map(row=>[row.employment_id,row.n])).toEqual([...employees].sort().map(e=>[e,1]));
  expect(await taggedEvents(id)).toBe(3);
  const [retried]=await owner.client<{counters:Record<string,number>}[]>`select counters from bulk_job where id=${(await jobOf(id)).job_id}::uuid`;
  expect(retried.counters).toMatchObject({total:1,updated:1});
  // Nothing left: Retry is refused and changes nothing.
  const nothing=await refusalOf(retryCompanyOrganisationPublication(admin,id));
  expect((nothing as CompanyOrganisationPublishError).code).toBe('nothing');
  expect((await jobOf(id)).attempts).toBe(2);
  expect(await runEvents(id)).toEqual(expect.arrayContaining(['organisation-tag-run.retried']));

  // Now the other proposal may be published (its source changed, so it goes stale as before).
  expect((await view(admin,other)).publishBlocked).toBe(false);
  expect(await publishCompanyOrganisationRun(admin,other)).toBe('stale');
  expect((await view(admin,other)).state).toBe('stale');
  expect(await mappingRows(other)).toBe(0);
 },600_000);

 it('a stopped job leaves the publication stopped and blocking, and Retry resumes only the employees left',async()=>{
  await hire(3,'Fictional Stopped Employee');
  const id=await approved(unitA),other=await approved(unitB);
  await workerLive();
  expect(await publishCompanyOrganisationRun(admin,id)).toBe('started');
  // Retry while the job is still queued is refused.
  expect(await refusalOf(retryCompanyOrganisationPublication(admin,id))).toBeTruthy();
  await requestBulkJobCancel(admin,(await jobOf(id)).job_id!);
  await drain();
  const stopped=await view(admin,id);
  expect(stopped).toMatchObject({state:'publishing',publication:{status:'stopped',updated:0,total:3,canRetry:true}});
  expect((await view(admin,other)).publishBlocked).toBe(true);
  expect(((await refusalOf(publishCompanyOrganisationRun(admin,other))) as CompanyOrganisationPublishError).code).toBe('busy');
  // The mapping stays applied while it is stopped.
  expect(await unitOn(EFFECTIVE)).toBe(unitA);
  await retryCompanyOrganisationPublication(admin,id);
  await drain();
  expect((await view(admin,id))).toMatchObject({state:'published',publication:{status:'finished',attempt:2,total:3,updated:3,failed:0}});
  expect((await classifications(id)).map(row=>row.n)).toEqual([1,1,1]);
  expect((await view(admin,other)).publishBlocked).toBe(false);
 },600_000);

 it('Download complete report returns every row in the paged report order, read once, for more than 100 employees',async()=>{
  await hire(105,'Fictional Export Employee');
  const id=await approved(unitA);
  await workerLive();
  const out=await measure('publishOrganisationAction:105',admin,()=>publishOrganisationAction(form(id)));
  expect(out.thrown).toBeNull();
  // The publication is set-based: the same statements as for 3 employees (measured by the first test).
  if(measured['publishOrganisationAction:3'])expect({transactions:out.transactions,statements:out.statements}).toEqual(measured['publishOrganisationAction:3']);
  withinBudget('publishOrganisationAction',out);
  await drain();
  expect((await view(admin,id)).publication).toMatchObject({status:'finished',total:105,updated:105,failed:0});

  const paged:string[]=[];
  for(let offset=0;;offset+=100){
   const page=await companyOrganisationRunReport(checker,id,offset);
   paged.push(...page.rows.map(row=>row.employmentId));
   if(!page.hasMore)break;
  }
  expect(paged).toHaveLength(105);
  const exported=await measure('exportRoute',checker,async()=>{
   const response=await exportRun(new Request(`http://localhost/admin/organization/organisation-tagging/export?runId=${id}`));
   return {disposition:response.headers.get('Content-Disposition'),csv:await response.text()};
  });
  expect(exported.thrown).toBeNull();
  withinBudget('exportRoute',exported);
  const {disposition,csv}=exported.value!;
  expect(disposition).toBe(`attachment; filename="organisation-run-${id}.csv"`);
  const lines=csv.split('\n').filter(line=>line.startsWith('employment,'+id));
  expect(lines.map(line=>line.split(',')[5])).toEqual(paged);
  expect(csv).toContain('Fictional Export Employee 001');expect(csv).toContain('Fictional Export Employee 105');
  // One company line per company in the frozen structure (the companies the dated mapping covers).
  expect(csv.split('\n').filter(line=>line.startsWith('company,'+id))).toHaveLength((await view(admin,id)).structure?.length??0);
  expect(await mappingRows(id)).toBe((await view(admin,id)).structure?.length);
  // An HR Admin of an unrelated company cannot download it.
  state.session=outsideHr;
  await expect(exportRun(new Request(`http://localhost/admin/organization/organisation-tagging/export?runId=${id}`))).rejects.toThrow();
 },900_000);

 it('the old Continue path never publishes while a background publication is updating employees',async()=>{
  await hire(2,'Fictional Legacy Employee');
  const id=await approved(unitA);
  await workerLive();
  expect(await publishCompanyOrganisationRun(admin,id)).toBe('started');
  // Prepared and checked after the publication started (so its source is current), then continued the old way.
  const other=await approved(unitB);
  let refused:unknown=null;
  for(let i=0;i<20&&!refused;i++){
   const run=await processCompanyOrganisationRun(admin,other).catch((error:unknown)=>{refused=error;return null;});
   if(run&&run.state!=='staging')break;
  }
  expect(pgErrorChain(refused).map(link=>link.message??'').join(' ')).toContain('Another Group structure change is still updating employees');
  expect(await mappingRows(other)).toBe(0);
  expect((await view(admin,other)).state).not.toBe('published');
 },300_000);
});
