/** Board 07593f98 — the Personnel export's "<field> Label" columns, end to end on the fictional Personnel scale fixture
 * (test/performance/personnel-scale-fixture.ts: 1,000 employments in 4 companies, widened with 70 more companies of the
 * group). Every read runs as ai_hr_app under row security; the background file runs through the real kernel tick. It
 * proves, against values computed independently in SQL from the owners (profile_option, department, position,
 * business_unit, job_grade, cost_center) with the profile's precedence (label, description, name/title, stored value):
 *  - the existing Branch / Section / Nationality columns keep the stored code and the Label column beside them shows the
 *    System Labels label; a company-scoped label applies only to an employee of that company; an off-catalogue or
 *    inactive value keeps the stored value; a blank stays blank;
 *  - Department, Position, Job Grade, Business Unit and Cost Centre Label columns show the referenced row's label (a
 *    grade's label is its name); a Cost Centre is the one the listing shows for the list day, a leaver's from their
 *    last employed day, never a later or superseded assignment's;
 *  - golden: with and without System Labels set up, every existing heading and cell is exactly the file composed
 *    without the Label columns (the pre-07593f98 composition);
 *  - Current Page Information gets Label columns only beside the chosen System Labels columns;
 *  - the background All Employee Details file equals the synchronous download, for the administrator and a scoped
 *    manager, whose file reads only their companies' labels;
 *  - the labels cost the same two statements whatever the number of employees or companies, in the download and in
 *    the background job;
 *  - another tenant's labels and organisation rows never appear.
 * All names, codes and labels are invented. */
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

const state=vi.hoisted(()=>({session:undefined as unknown,cookies:{} as Record<string,string>,labelsOff:false}));
vi.mock('../lib/session',async importOriginal=>({...(await importOriginal<typeof import('../lib/session')>()),
 getSession:async()=>state.session,getBrowserCommandSession:async()=>state.session}));
vi.mock('next/cache',async importOriginal=>({...await importOriginal<typeof import('next/cache')>(),revalidatePath:vi.fn(),revalidateTag:vi.fn()}));
vi.mock('next/navigation',async importOriginal=>({...await importOriginal<typeof import('next/navigation')>(),
 redirect:vi.fn((url:string)=>{throw Object.assign(new Error(`NEXT_REDIRECT ${url}`),{digest:`NEXT_REDIRECT;replace;${url}`});}),
 notFound:vi.fn(()=>{throw Object.assign(new Error('NEXT_NOT_FOUND'),{digest:'NEXT_HTTP_ERROR_FALLBACK;404'});})}));
vi.mock('next/headers',()=>({
 headers:async()=>new Headers({'x-pathname':'/admin/personnel'}),
 cookies:async()=>({get:(name:string)=>name in state.cookies?{name,value:state.cookies[name]}:undefined,
  getAll:()=>Object.entries(state.cookies).map(([name,value])=>({name,value})),has:(name:string)=>name in state.cookies}),
}));
vi.mock('next-intl/server',async()=>{
 const {createTranslator}=await import('next-intl');
 const {readFileSync}=await import('node:fs');
 const {fileURLToPath}=await import('node:url');
 const messages=JSON.parse(readFileSync(fileURLToPath(new URL('../messages/en.json',import.meta.url)),'utf8'));
 const translator=(ns?:string|{namespace?:string})=>createTranslator({locale:'en',messages,
  namespace:(typeof ns==='string'?ns:ns?.namespace) as never,onError:()=>{}});
 return {getLocale:async()=>'en',getTranslations:async(ns?:string|{namespace?:string})=>translator(ns),
  getFormatter:async()=>({dateTime:(value:Date)=>value.toISOString(),number:(value:number)=>String(value)})};
});
// "Without Label columns": the file as the sheet owner composes it from the listing and detail columns alone (the
// composition before 07593f98), for the golden comparison. Both downloads and the background file use this owner.
vi.mock('../lib/personnel-export-sheet',async importOriginal=>{
 const actual=await importOriginal<typeof import('../lib/personnel-export-sheet')>();
 return {...actual,personnelSheetColumns:(...args:Parameters<typeof actual.personnelSheetColumns>)=>{
  const layout=actual.personnelSheetColumns(...args);
  return state.labelsOff?layout.filter(column=>column.kind==='base'||column.kind==='detail'):layout;
 }};
});

import {randomUUID} from 'node:crypto';
import * as XLSX from 'xlsx';
import {withTenant,type SessionContext} from '../db/client';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {personnelDetailsExportJobHandler} from '../core/personnel-details-export';
import {readPersonnelExportLabelsTx} from '../core/personnel-export-labels';
import {startPersonnelDetailsExportAction} from '../app/admin/personnel/export-actions';
import {GET as exportPersonnel} from '../app/admin/personnel/export/route';
import {GET as downloadExport} from '../app/admin/personnel/exports/[id]/route';
import {closeAll,migrateTestDb,owner} from './harness';
import {observeStatements,type Captured} from './helpers/statement-observer';
import {restoreWorkforceCapabilityCatalogue,seedPersonnelScaleFixture,type PersonnelScaleFixture} from './performance/personnel-scale-fixture';

const EMPLOYMENTS=1000,EXTRA_COMPANIES=70,PER_EXTRA_COMPANY=4,LEAVERS=1,LEAVER_CODE='FV000001';
let f:PersonnelScaleFixture;
let tenant='',leaver='',ownGrade='';
let otherTenant='',otherCompany='',otherDepartment='',otherGrade='',otherEmployment='';

// About 3x the worst time measured on GitHub Actions (alpha-focused-checks run 49525072537, a runner about 1.8x slower
// than run 49503450590): the slowest case took 18.7 s (the golden compare, four full downloads of 1,281 employees) and
// the seed plus clean-up hooks about 20.5 s together.
const HOOK_MS=62_000,CASE_MS=56_000;

beforeAll(async()=>{
 await migrateTestDb();
 f=await seedPersonnelScaleFixture(EMPLOYMENTS);
 tenant=f.base.tenantId;
 const prefix=randomUUID().slice(0,24);
 const extra=(await owner.client<{id:string}[]>`insert into company(tenant_id,legal_name,company_label)
  select ${tenant}::uuid,'Fictional Label Branch '||lpad(n::text,3,'0'),'FL'||lpad(n::text,3,'0') from generate_series(1,${EXTRA_COMPANIES}::int) n
  returning id`).map(row=>row.id);
 await owner.client.unsafe(`insert into person(id,tenant_id,full_name,primary_email)
  select ('${prefix}'||lpad(n::text,12,'0'))::uuid,$1::uuid,'Fictional Label Person '||n,'fictional.label.'||n||'@example.invalid'
  from generate_series(1,$2::int) n`,[tenant,EXTRA_COMPANIES*PER_EXTRA_COMPANY]);
 await owner.client.unsafe(`insert into employment(tenant_id,person_id,company_id,employee_code,hired_on)
  select $1::uuid,('${prefix}'||lpad(n::text,12,'0'))::uuid,($3::uuid[])[1+(n-1)/${PER_EXTRA_COMPANY}],'FL'||lpad(n::text,6,'0'),date '2022-02-01' + n
  from generate_series(1,$2::int) n`,[tenant,EXTRA_COMPANIES*PER_EXTRA_COMPANY,extra]);
 // The stored values (codes) the employees carry. Branch: a global label, a label scoped to company B, an off-catalogue
 // value, an inactive option, a label scoped to company A only, and blank. Section on half; Nationality on half.
 await owner.client`update employment e set
   org_branch=(array['KLHQ','PG01','JB-OLD','INACT',null,'AONLY'])[1+x.n%6],
   org_section=case when x.n%2=0 then 'SEC-PLAN' end
  from (select id,row_number() over(order by employee_code) as n from employment where tenant_id=${tenant}::uuid) x
  where e.id=x.id`;
 await owner.client`update person p set nationality=case when x.n%4=0 then 'MY' when x.n%4=1 then 'SG-X' end
  from (select id,row_number() over(order by id) as n from person where tenant_id=${tenant}::uuid) x where p.id=x.id`;
 // A leaver of company A whose Cost Centre the listing takes from their last employed day: Cost Centre A1 until they
 // left ten days ago, then an assignment on Cost Centre A2 that started on the leaving day and ended yesterday. Neither
 // is in force today; the listing shows A1 (the latest one starting by the day before leaving), not A2.
 const today=f.today,leftOn=new Date(Date.parse(today+'T00:00:00Z')-10*86_400_000).toISOString().slice(0,10);
 const yesterday=new Date(Date.parse(today+'T00:00:00Z')-86_400_000).toISOString().slice(0,10);
 const centres=new Map((await owner.client<{id:string;code:string}[]>`select id,code from cost_center where tenant_id=${tenant}::uuid`).map(row=>[row.code,row.id]));
 const [{id:leaverPerson}]=await owner.client<{id:string}[]>`insert into person(tenant_id,full_name,primary_email)
  values(${tenant}::uuid,'Fictional Leaver Person','fictional.leaver@example.invalid') returning id`;
 [{id:leaver}]=await owner.client<{id:string}[]>`insert into employment(tenant_id,person_id,company_id,employee_code,hired_on,terminated_on)
  values(${tenant}::uuid,${leaverPerson}::uuid,${f.companies.a}::uuid,${LEAVER_CODE},date '2021-01-04',${leftOn}::date) returning id`;
 const leaverDepartment=f.departments.a[0];
 await owner.client`insert into assignment(tenant_id,employment_id,company_id,department_id,cost_center_id,employment_type,valid_from,valid_to) values
  (${tenant}::uuid,${leaver}::uuid,${f.companies.a}::uuid,${leaverDepartment}::uuid,${centres.get('CCA1')!}::uuid,'full_time',date '2021-01-04',${leftOn}::date),
  (${tenant}::uuid,${leaver}::uuid,${f.companies.a}::uuid,${leaverDepartment}::uuid,${centres.get('CCA2')!}::uuid,'full_time',${leftOn}::date,${yesterday}::date)`;
 [{id:ownGrade}]=await owner.client<{id:string}[]>`select id from job_grade where tenant_id=${tenant}::uuid and code='12'`;
 // Another tenant with the same codes and different labels, and an organisation row of its own.
 otherTenant=randomUUID();
 await owner.client`insert into tenant(id,workos_org_id,name) values(${otherTenant}::uuid,${'org_'+otherTenant},'Fictional other tenant')`;
 [{id:otherCompany}]=await owner.client<{id:string}[]>`insert into company(tenant_id,legal_name) values(${otherTenant}::uuid,'Fictional Other Holdings') returning id`;
 [{id:otherDepartment}]=await owner.client<{id:string}[]>`insert into department(tenant_id,company_id,name,label)
  values(${otherTenant}::uuid,${otherCompany}::uuid,'OTHER-DEPT','Other Tenant Department') returning id`;
 await owner.client`insert into profile_option(tenant_id,category,value,label) values
  (${otherTenant}::uuid,'branch','KLHQ','Other Tenant HQ'),(${otherTenant}::uuid,'branch','JB-OLD','Other Tenant Johor'),
  (${otherTenant}::uuid,'nationality','SG-X','Other Tenant Nationality')`;
 // Its own grade, and an employee on its own Cost Centre (same code as ours, its own label).
 [{id:otherGrade}]=await owner.client<{id:string}[]>`insert into job_grade(tenant_id,code,name,rank)
  values(${otherTenant}::uuid,'12','Other Tenant Grade',1) returning id`;
 const [{id:otherCentre}]=await owner.client<{id:string}[]>`insert into cost_center(tenant_id,company_id,code,name,label)
  values(${otherTenant}::uuid,${otherCompany}::uuid,'CCA1','Other Tenant Centre','Other Tenant Centre Label') returning id`;
 const [{id:otherPerson}]=await owner.client<{id:string}[]>`insert into person(tenant_id,full_name,primary_email)
  values(${otherTenant}::uuid,'Fictional Other Person','fictional.other@example.invalid') returning id`;
 [{id:otherEmployment}]=await owner.client<{id:string}[]>`insert into employment(tenant_id,person_id,company_id,employee_code,hired_on)
  values(${otherTenant}::uuid,${otherPerson}::uuid,${otherCompany}::uuid,'OT000001',date '2022-03-01') returning id`;
 await owner.client`insert into assignment(tenant_id,employment_id,company_id,department_id,cost_center_id,employment_type,valid_from)
  values(${otherTenant}::uuid,${otherEmployment}::uuid,${otherCompany}::uuid,${otherDepartment}::uuid,${otherCentre}::uuid,'full_time',date '2022-03-01')`;
 await owner.client.unsafe('analyze public.company, public.person, public.employment, public.assignment, public.profile_option');
},HOOK_MS);
afterAll(async()=>{try{await restoreWorkforceCapabilityCatalogue();}finally{await closeAll();}},HOOK_MS);

/** Settings › System Labels as an HR administrator would set them up (written by the owner, read under row security). */
async function setUpSystemLabels(){
 await owner.client`insert into profile_option(tenant_id,category,value,label,description,is_active,scope_company_ids) values
  (${tenant}::uuid,'branch','KLHQ','Kuala Lumpur Headquarters',null,true,null),
  (${tenant}::uuid,'branch','PG01','Penang Office',null,true,${[f.companies.b]}::uuid[]),
  (${tenant}::uuid,'branch','INACT','Retired Branch',null,false,null),
  (${tenant}::uuid,'branch','AONLY','Alpha Only Branch',null,true,${[f.companies.a]}::uuid[]),
  (${tenant}::uuid,'section','SEC-PLAN','Planning Section','Plans the work',true,null),
  (${tenant}::uuid,'nationality','MY','Malaysian',null,true,null)`;
 // Organisation Labels: a label on half the business units, a description on a position and a department that have no
 // label (the profile shows the description then). The listing columns read label/name and label/title, so unchanged.
 await owner.client`update business_unit set label='Unit label '||code where tenant_id=${tenant}::uuid and code like '%1'`;
 await owner.client`update position set description=title||' (described)' where tenant_id=${tenant}::uuid and title='Fictional role 3' and label is null`;
 await owner.client`update department set description='Described '||name where tenant_id=${tenant}::uuid and label is null and name like '% department 1'`;
 // Cost Centres: a label on every Cost Centre 1 and on A2 (the one the first Current Page lists), none on B2, C2 and D2
 // (the profile shows the label, else the name the listing prints). Job Grades: a description on two; a grade's label
 // is its name, so the description never shows.
 await owner.client`update cost_center set label='Centre label '||code where tenant_id=${tenant}::uuid and (code like '%1' or code='CCA2')`;
 await owner.client`update job_grade set description='Grade band '||code where tenant_id=${tenant}::uuid and code in ('12','13')`;
}

function as(ctx:SessionContext,scope:readonly string[]=[]){state.session=ctx;state.cookies=scope.length?{company_scope:scope.join(',')}:{};}
async function synchronous(params:Record<string,string>={},mode:'all'|'page'='all'){
 const query=new URLSearchParams(params);query.set('mode',mode);
 const response=await exportPersonnel(new Request('http://x/admin/personnel/export?'+query));
 expect(response.status,await response.clone().text().then(body=>body.slice(0,200))).toBe(200);
 return Buffer.from(await response.arrayBuffer());
}
async function jobRow(id:string){
 const [row]=await owner.client<{state:string;error:string|null}[]>`select state,error from bulk_job where id=${id}::uuid`;
 return row;
}
async function background(params=''){
 const form=new FormData();form.set('params',params);
 const href=await startPersonnelDetailsExportAction(form);
 const id=/^\/admin\/personnel\/exports\?job=([0-9a-f-]{36})$/.exec(href)?.[1];
 expect(id,href).toBeTruthy();
 const observed=await observeStatements(async()=>{
  let row=await jobRow(id!);
  for(let i=0;i<40&&!['completed','failed','cancelled'].includes(row.state);i++){
   await runBulkJobTick(owner.client,{handlers:[personnelDetailsExportJobHandler]});
   row=await jobRow(id!);
  }
  return row;
 });
 expect(observed.result.state,observed.result.error??'').toBe('completed');
 const response=await downloadExport(new Request(`http://x/admin/personnel/exports/${id}`),{params:Promise.resolve({id:id!})});
 expect(response.status).toBe(200);
 return {bytes:Buffer.from(await response.arrayBuffer()),statements:observed.statements};
}

type Cell=[string,unknown,string|null]|null;
/** Every cell of the first sheet as [type, value, date format]: the content, not the bytes (two writers). */
function sheet(bytes:Buffer){
 const book=XLSX.read(bytes,{type:'buffer',cellNF:true});
 const ws=book.Sheets[book.SheetNames[0]];
 const range=XLSX.utils.decode_range(ws['!ref']??'A1');
 const rows:Cell[][]=[];
 for(let r=range.s.r;r<=range.e.r;r++){
  const row:Cell[]=[];
  for(let c=range.s.c;c<=range.e.c;c++){
   const cell=ws[XLSX.utils.encode_cell({r,c})] as XLSX.CellObject|undefined;
   row.push(!cell?null:[cell.t,cell.v,cell.t==='n'&&cell.z&&/[dmy]/i.test(String(cell.z))?'date':null]);
  }
  while(row.length&&row[row.length-1]===null)row.pop();
  rows.push(row);
 }
 return {sheets:book.SheetNames,rows,headers:rows[0].map(cell=>String(cell?.[1]??''))};
}
type Sheet=ReturnType<typeof sheet>;
/** A Label column follows its column and is named "<heading> Label" (people.list.exportLabelColumn in English). */
const labelColumns=(file:Sheet)=>file.headers.flatMap((header,index)=>index>0&&header===`${file.headers[index-1]} Label`?[index]:[]);
function withoutLabels(file:Sheet){
 const drop=new Set(labelColumns(file));
 return file.rows.map(row=>{const kept=row.filter((_,index)=>!drop.has(index));while(kept.length&&kept[kept.length-1]===null)kept.pop();return kept;});
}
function column(file:Sheet,heading:string){
 const index=file.headers.indexOf(heading);
 expect(index,heading).toBeGreaterThanOrEqual(0);
 return file.rows.slice(1).map(row=>(row[index] as Cell)?.[1]??null);
}
function expectSameRows(label:string,actual:readonly unknown[][],expected:readonly unknown[][]){
 expect(actual.length,label+' rows').toBe(expected.length);
 expect(actual[0],label+' headings').toEqual(expected[0]);
 const differing=actual.flatMap((row,index)=>JSON.stringify(row)===JSON.stringify(expected[index])?[]:[{index,actual:row,expected:expected[index]}]).slice(0,3);
 expect(differing,label+' cells').toEqual([]);
}
/** The headings of the System Labels columns an English All Employee Details file can hold (listing, then detail).
 * Board 3c752416: the business_unit level is headed Business Group (the default organisation names). */
const SYSTEM_LABEL_HEADINGS=new Set(['Department','Position','Job Grade','Business Group','Cost Centre','Salutation','Nationality',
 'Religion','Race','State','Country','Division','Branch','Region','Line','Section','Team','Base','Category']);
/** Each System Labels column is followed by its Label column, and only those are. */
function expectLabelColumnsBeside(file:Sheet,label:string){
 const labelled=labelColumns(file).map(index=>file.headers[index-1]);
 expect(labelled.filter(heading=>!SYSTEM_LABEL_HEADINGS.has(heading)),label).toEqual([]);
 file.headers.forEach((heading,index)=>{
  if(SYSTEM_LABEL_HEADINGS.has(heading))expect(file.headers[index+1],`${label}: after ${heading}`).toBe(`${heading} Label`);
 });
 expect(labelled,label).toEqual(expect.arrayContaining(['Department','Position','Job Grade','Business Group','Cost Centre','Nationality','Branch','Section']));
 return labelled;
}
const isLabelStatement=(statement:Captured)=>/from profile_option o\b/.test(statement.sql)||/'department' as owner/.test(statement.sql);
const labelStatements=(statements:readonly Captured[])=>statements.filter(isLabelStatement).map(statement=>statement.sql.replace(/\s+/g,' ').trim());

/** The label each stored value should show, computed in SQL from the owners with the profile's precedence. */
async function expectedOptionLabels(category:string){
 const options=await owner.client<{value:string;shown:string;scope:string[]|null}[]>`
  select value,coalesce(nullif(btrim(label),''),nullif(btrim(description),''),value) as shown,scope_company_ids as scope
  from profile_option where tenant_id=${tenant}::uuid and category=${category} and is_active`;
 return (stored:unknown,companyId:string)=>{
  if(stored==null||stored==='')return null;
  const option=options.find(row=>row.value===stored);
  return option&&(option.scope==null||option.scope.includes(companyId))?option.shown:String(stored);
 };
}
async function expectedOrganisationLabels(){
 const rows=await owner.client<{kind:string;shown:string;label:string}[]>`
  select 'department' as kind,coalesce(nullif(btrim(label),''),name) as shown,
   coalesce(nullif(btrim(label),''),nullif(btrim(description),''),name) as label from department where tenant_id=${tenant}::uuid
  union all
  select 'position',coalesce(nullif(btrim(label),''),title),coalesce(nullif(btrim(label),''),nullif(btrim(description),''),title)
  from position where tenant_id=${tenant}::uuid
  union all
  select 'businessUnit',name,coalesce(nullif(btrim(label),''),name) from business_unit where tenant_id=${tenant}::uuid
  union all
  -- core/read.ts listJobGrades passes label: name, so the label is the name (then description, then code).
  select 'jobGrade',name,coalesce(nullif(btrim(name),''),nullif(btrim(description),''),code) from job_grade where tenant_id=${tenant}::uuid
  union all
  -- core/admin.ts listCostCenters passes code, name and label: the label, else the name, else the code.
  select 'costCenter',name,coalesce(nullif(btrim(label),''),nullif(btrim(name),''),code) from cost_center where tenant_id=${tenant}::uuid`;
 const map=new Map<string,string>();
 for(const row of rows){
  const key=`${row.kind}|${row.shown}`;
  // The listing text identifies the row's label unambiguously in this fixture (checked, not assumed).
  expect(map.get(key)??row.label,key).toBe(row.label);
  map.set(key,row.label);
 }
 return (kind:string,shown:unknown)=>shown==null||shown===''?'':map.get(`${kind}|${String(shown)}`);
}
async function storedByEmployee(){
 const rows=await owner.client<{code:string;branch:string|null;section:string|null;nationality:string|null}[]>`
  select e.employee_code as code,e.org_branch as branch,e.org_section as section,p.nationality
  from employment e join person p on p.id=e.person_id where e.tenant_id=${tenant}::uuid`;
 return new Map(rows.map(row=>[row.code,row]));
}
async function companyIdsByName(){
 const rows=await owner.client<{id:string;name:string}[]>`select id,legal_name as name from company where tenant_id=${tenant}::uuid`;
 return new Map(rows.map(row=>[row.name,row.id]));
}

/** Every Label column of an All Employee Details file against the independently computed labels. */
async function expectLabels(file:Sheet,label:string){
 const stored=await storedByEmployee(),companies=await companyIdsByName(),org=await expectedOrganisationLabels();
 const codes=column(file,'Emp ID'),companyNames=column(file,'Company');
 for(const [heading,category,key] of [['Branch','branch','branch'],['Section','section','section'],['Nationality','nationality','nationality']] as const){
  const expected=await expectedOptionLabels(category);
  const shown=column(file,heading),labels=column(file,`${heading} Label`);
  const wrong=codes.flatMap((code,index)=>{
   const employee=stored.get(String(code))!;
   expect(employee,String(code)).toBeTruthy();
   // The existing column still holds the stored code; the Label column beside it the label.
   const want=expected(employee[key],companies.get(String(companyNames[index]))!);
   return shown[index]===(employee[key]||null)&&labels[index]===want?[]:[{code,company:companyNames[index],stored:employee[key],shown:shown[index],label:labels[index],want}];
  }).slice(0,3);
  expect(wrong,`${label}: ${heading} Label`).toEqual([]);
 }
 for(const [heading,kind] of [['Department','department'],['Position','position'],['Job Grade','jobGrade'],['Business Group','businessUnit'],
  ['Cost Centre','costCenter']] as const){
  const shown=column(file,heading),labels=column(file,`${heading} Label`);
  const wrong=shown.flatMap((text,index)=>{const want=org(kind,text);return want!==undefined&&labels[index]===want?[]:[{text,label:labels[index],want}];}).slice(0,3);
  expect(wrong,`${label}: ${heading} Label`).toEqual([]);
 }
 return {codes,companyNames};
}

describe('07593f98 Personnel export Label columns',()=>{
 it('keeps every existing column exactly, with and without System Labels set up, and labels every System Labels column',async()=>{
  as(f.admin);
  // Without System Labels: no option, no organisation label for these values.
  const before=sheet(await synchronous());
  state.labelsOff=true;
  let composed:Sheet;
  try{composed=sheet(await synchronous());}finally{state.labelsOff=false;}
  expect(before.sheets).toEqual(['Personnel']);
  expect(labelColumns(composed)).toEqual([]);
  expectSameRows('without System Labels',withoutLabels(before),composed.rows);
  // Every System Labels column has its Label column right after it, and nothing else does.
  const labelled=expectLabelColumnsBeside(before,'without System Labels');
  expect(labelled.slice(0,5)).toEqual(['Department','Position','Job Grade','Business Group','Cost Centre']);
  expect(before.rows.length-1).toBe(EMPLOYMENTS+EXTRA_COMPANIES*PER_EXTRA_COMPANY+LEAVERS);
  await expectLabels(before,'without System Labels');

  await setUpSystemLabels();
  const after=sheet(await synchronous());
  state.labelsOff=true;
  try{composed=sheet(await synchronous());}finally{state.labelsOff=false;}
  expectSameRows('with System Labels',withoutLabels(after),composed.rows);
  expect(expectLabelColumnsBeside(after,'with System Labels')).toEqual(labelled);
  // Setting up labels changes no existing heading or cell: only the Label columns.
  expectSameRows('existing columns unchanged by System Labels',withoutLabels(after),withoutLabels(before));
  const {codes,companyNames}=await expectLabels(after,'with System Labels');

  // The cases the plan names, read off the file.
  const branch=column(after,'Branch'),branchLabel=column(after,'Branch Label');
  const at=(code:string)=>codes.indexOf(code);
  const stored=await storedByEmployee();
  const pick=(value:string|null,company?:string)=>[...stored.values()].find(row=>row.branch===value&&
   (company===undefined||companyNames[at(row.code)]===company)&&at(row.code)>=0)!.code;
  const [beta,alpha,delta]=(await owner.client<{name:string}[]>`select legal_name as name from company where id=any(${[f.companies.b,f.companies.a,f.companies.d]}::uuid[])
   order by array_position(${[f.companies.b,f.companies.a,f.companies.d]}::uuid[],id)`).map(row=>row.name);
  expect([branch[at(pick('KLHQ'))],branchLabel[at(pick('KLHQ'))]]).toEqual(['KLHQ','Kuala Lumpur Headquarters']);
  expect([branch[at(pick('PG01',beta))],branchLabel[at(pick('PG01',beta))]]).toEqual(['PG01','Penang Office']);
  expect([branch[at(pick('PG01',delta))],branchLabel[at(pick('PG01',delta))]]).toEqual(['PG01','PG01']);
  expect([branch[at(pick('AONLY',alpha))],branchLabel[at(pick('AONLY',alpha))]]).toEqual(['AONLY','Alpha Only Branch']);
  expect([branch[at(pick('AONLY',beta))],branchLabel[at(pick('AONLY',beta))]]).toEqual(['AONLY','AONLY']);
  expect([branch[at(pick('JB-OLD'))],branchLabel[at(pick('JB-OLD'))]]).toEqual(['JB-OLD','JB-OLD']);
  expect([branch[at(pick('INACT'))],branchLabel[at(pick('INACT'))]]).toEqual(['INACT','INACT']);
  expect([branch[at(pick(null))],branchLabel[at(pick(null))]]).toEqual([null,null]);
  expect(new Set(column(after,'Business Group Label'))).toContain('Unit label BUB1');
  expect(new Set(column(after,'Position Label'))).toContain('Fictional role 3 (described)');
  expect(new Set(column(after,'Position'))).not.toContain('Fictional role 3 (described)');
  // A department with a description and no label: the profile shows the description, so the Label column does too.
  expect(new Set(column(after,'Department Label'))).toContain('Described Fictional A department 1');
  expect(new Set(column(after,'Department'))).toContain('Fictional A department 1');
  // Cost Centre: the label where one is set up, the name (what the column prints) where none is.
  const centre=column(after,'Cost Centre'),centreLabel=column(after,'Cost Centre Label');
  expect(new Set(centreLabel)).toContain('Centre label CCA1');
  expect(new Set(centreLabel)).toContain('Fictional cost B2');
  expect(new Set(centre)).not.toContain('Centre label CCA1');
  expect(centreLabel.filter((text,index)=>text!==centre[index]).length).toBeGreaterThan(100);
  // The leaver: the Cost Centre of their last employed day, not the assignment that started on the leaving day.
  expect([centre[at(LEAVER_CODE)],centreLabel[at(LEAVER_CODE)]]).toEqual(['Fictional cost A1','Centre label CCA1']);
  // Job Grade: its label is its name, so the Label column repeats the column, and a grade's description never shows.
  expect(column(after,'Job Grade Label')).toEqual(column(after,'Job Grade'));
  expect(new Set(column(after,'Job Grade'))).toContain('Grade 12');
  expect(JSON.stringify(after.rows)).not.toMatch(/Grade band/);
  // Never another tenant's label.
  expect(JSON.stringify(after.rows)).not.toMatch(/Other Tenant/);
 },CASE_MS);

 it('Current Page Information adds Label columns only beside the chosen System Labels columns',async()=>{
  as(f.admin);
  const chosen=sheet(await synchronous({cols:'code,name,department,company,businessUnit,jobGrade,costCenter',page:'0',size:'50'},'page'));
  expect(chosen.headers).toEqual(['Emp ID','Full Name','Department','Department Label','Company','Business Group','Business Group Label',
   'Job Grade','Job Grade Label','Cost Centre','Cost Centre Label']);
  // The first page (page 0) lists the drafts first, then 50 employees; every row has its labels (a draft's are blank).
  const org=await expectedOrganisationLabels();
  const department=column(chosen,'Department'),departmentLabel=column(chosen,'Department Label');
  const unit=column(chosen,'Business Group'),unitLabel=column(chosen,'Business Group Label');
  expect(department.length).toBeGreaterThan(40);
  const grade=column(chosen,'Job Grade'),gradeLabel=column(chosen,'Job Grade Label');
  const centre=column(chosen,'Cost Centre'),centreLabel=column(chosen,'Cost Centre Label');
  for(let index=0;index<department.length;index++){
   const wantDepartment=org('department',department[index]??''),wantUnit=org('businessUnit',unit[index]??'');
   const wantGrade=org('jobGrade',grade[index]??''),wantCentre=org('costCenter',centre[index]??'');
   expect(wantDepartment,String(department[index])).toBeDefined();
   expect(wantUnit,String(unit[index])).toBeDefined();
   expect(wantGrade,String(grade[index])).toBeDefined();
   expect(wantCentre,String(centre[index])).toBeDefined();
   expect(departmentLabel[index]??'',String(index)).toBe(wantDepartment);
   expect(unitLabel[index]??'',String(index)).toBe(wantUnit);
   expect(gradeLabel[index]??'',String(index)).toBe(wantGrade);
   expect(centreLabel[index]??'',String(index)).toBe(wantCentre);
  }
  expect(centreLabel.filter((text,index)=>text&&text!==centre[index]).length).toBeGreaterThan(5);
  expect(sheet(await synchronous({cols:'code,name,joinDate',page:'0',size:'50'},'page')).headers).toEqual(['Emp ID','Full Name','Join Date']);
  // The page file's own cells are unchanged by the Label columns.
  state.labelsOff=true;
  let composed:Sheet;
  try{composed=sheet(await synchronous({cols:'code,name,department,company,businessUnit,jobGrade,costCenter',page:'0',size:'50'},'page'));}finally{state.labelsOff=false;}
  expectSameRows('current page',withoutLabels(chosen),composed.rows);
 },CASE_MS);

 it('prepares the same file in the background, for the administrator and for a scoped manager, with the same two label reads',async()=>{
  as(f.admin);
  const direct=await observeStatements(()=>synchronous());
  const queued=await background();
  const file=sheet(queued.bytes);
  expectSameRows('admin background = download',file.rows,sheet(direct.result).rows);
  expectLabelColumnsBeside(file,'admin background');
  expect(labelStatements(queued.statements)).toHaveLength(2);
  expect(labelStatements(queued.statements)).toEqual(labelStatements(direct.statements));

  as(f.manager);
  const managerDirect=sheet(await synchronous());
  const managerFile=sheet((await background()).bytes);
  expectSameRows('manager background = download',managerFile.rows,managerDirect.rows);
  const {companyNames}=await expectLabels(managerFile,'manager');
  const visible=new Set((await owner.client<{name:string}[]>`select legal_name as name from company where id=any(${f.managerVisibleCompanies}::uuid[])`).map(row=>row.name));
  expect(new Set(companyNames)).toEqual(visible);
  // A label scoped to a company the manager cannot see is never read for them: their AONLY employees keep the code.
  expect(column(managerFile,'Branch Label')).not.toContain('Alpha Only Branch');
 },CASE_MS);

 it('reads the labels in the same two statements whatever the number of employees or companies',async()=>{
  as(f.admin);
  const one=await observeStatements(()=>synchronous({q:'FX000007'}));
  const company=await observeStatements(()=>synchronous({companies:f.companies.d}));
  const all=await observeStatements(()=>synchronous());
  const rows=[one,company,all].map(run=>sheet(run.result).rows.length-1);
  // Company D holds a tenth of the fixture's employments: counted from the table, not from the export.
  const [{inCompany}]=await owner.client<{inCompany:number}[]>`select count(*)::int as "inCompany" from employment where company_id=${f.companies.d}::uuid`;
  expect(inCompany).toBeGreaterThanOrEqual(100);
  expect(rows[0]).toBeLessThan(10);
  expect(rows[1]).toBe(inCompany);
  expect(rows[2]).toBeGreaterThan(rows[1]);
  const shapes=[one,company,all].map(run=>labelStatements(run.statements));
  expect(shapes[0]).toHaveLength(2);
  // The Job Grade and Cost Centre rows are in the same second statement, not statements of their own.
  expect(shapes[0][1]).toMatch(/from job_grade g/);
  expect(shapes[0][1]).toMatch(/join cost_center cc/);
  expect(shapes[1]).toEqual(shapes[0]);
  expect(shapes[2]).toEqual(shapes[0]);
  // One bind list per array whatever its length: the same parameter count for 1 and for 1,281 employees.
  const params=[one,company,all].map(run=>run.statements.filter(isLabelStatement).map(statement=>statement.params.length));
  expect(params[1]).toEqual(params[0]);
  expect(params[2]).toEqual(params[0]);
  // (The export's other statements are pinned against the row count by test/personnel-export-details-bulk.test.ts.)
  console.log('PERSONNEL_EXPORT_LABELS_READS '+JSON.stringify({rows,statements:[one,company,all].map(run=>run.statements.length),labelStatements:shapes[0].length}));
 },CASE_MS);

 it('never reads another tenant\'s labels or organisation rows, even when asked for them',async()=>{
  const read=(orgIds:Parameters<typeof readPersonnelExportLabelsTx>[2]['orgIds'])=>withTenant(f.admin,tx=>readPersonnelExportLabelsTx(f.admin,tx,{
   asOf:f.today,companyIds:[otherCompany],categories:['branch','nationality'],orgIds,
  }));
  const labels=await read({department:[otherDepartment],position:[],business_unit:[],job_grade:[otherGrade],cost_center:[otherEmployment]});
  const shown=[...labels.options.values()].map(option=>option.label);
  expect(shown).not.toContain('Other Tenant HQ');
  expect(shown).not.toContain('Other Tenant Johor');
  expect(shown).not.toContain('Other Tenant Nationality');
  expect([...labels.orgs.values()]).toEqual([]);
  // Its own tenant's unscoped labels are the only ones a foreign company id can reach.
  expect(shown.sort()).toEqual(['Kuala Lumpur Headquarters','Malaysian']);
  // The same read with its own tenant's grade and leaver finds them: the empty answer above is isolation, not a miss.
  const own=await read({department:[],position:[],business_unit:[],job_grade:[ownGrade,otherGrade],cost_center:[leaver,otherEmployment]});
  expect([...own.orgs.values()].map(row=>[row.name,row.label,row.listed??null]).sort()).toEqual([
   ['Fictional cost A1','Centre label CCA1','Fictional cost A1'],['Grade 12','Grade 12',null],
  ]);
 });
});
