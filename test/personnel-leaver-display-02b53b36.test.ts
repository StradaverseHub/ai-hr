/** Board 02b53b36 (migration 7770): People > Personnel Management shows a resigned employee's last Department,
 * Position and other job details, read from the Employment and Movement records on the employment's last employed
 * day, while every employment that has not ended reads exactly as before.
 *
 * The fixture is built through the real writers (hire, movement, reporting line, termination: terminateEmployment
 * closes the open assignment version and administrative lines at the termination date, which is what emptied the
 * row). The previous readers are the installed bodies 7770 replaced (the migrations that installed them, with 5012's
 * and 5696's in-place rewrites), checked against the digests 7770 requires, then 7770 is re-installed and checked
 * against its own. Every name, code and site below is fictional. */
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {sql,type SQL} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import {hireEmployee,setEmploymentAssignment,setReportingLine,terminateEmployment} from '../core/org';
import {listEmployeesPage,readPersonnelOverview} from '../core/read';
import {dayBefore} from '../core/employment-company';
import {workforceViewScope} from '../core/workforce-access';
import {headcountFilters,parsePersonnelListQuery,type PersonnelSearchParams} from '../app/admin/personnel/list-query';
import {PERSONNEL_BLANK_VALUE} from '../lib/personnel-list-controls';
import {todayInKualaLumpur} from '../lib/hr-date';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {predecessorStatement} from './performance/personnel-scale-fixture';
import {installPersonnelLeaverOwners,personnelLeaverInstalledDigests,personnelLeaverReviewedDigests} from './helpers/personnel-leaver-owners';

const migrationText=(tag:string)=>readFileSync(new URL('../db/migrations/'+tag+'.sql',import.meta.url),'utf8');
/** The reviewed predecessor and replacement digest of every reader 7770 replaces (its predecessor check). */
const reviewed=personnelLeaverReviewedDigests();
const shift=(day:string,days:number)=>new Date(Date.parse(day+'T00:00:00Z')+days*86_400_000).toISOString().slice(0,10);

/** 7770's reviewed bodies (an oracle test earlier in this worker may have left older owners), checked by digest. */
async function installMigration(){
 expect(reviewed).toHaveLength(8);
 expect(await installPersonnelLeaverOwners()).toEqual(Object.fromEntries(reviewed.map(row=>[row.signature,row.after])));
}
const releaseAware=(statement:string)=>statement.replace(/(\b[a-z_]+\.)?import_pending_attempt_id IS NULL/g,
 (_match,alias?:string)=>`app.import_marker_visible(${alias??''}import_pending_attempt_id)`);
const orReplace=(statement:string,name:string)=>statement.replace('CREATE FUNCTION app.'+name+'(','CREATE OR REPLACE FUNCTION app.'+name+'(');
/** The bodies installed before 7770, exactly (5121 with 5696's bound; 5020; 5010 with 5012's release-aware rewrite). */
async function installPrevious(){
 await owner.client.begin(async tx=>{
  for(const name of ['_personnel_employment_tags','personnel_overview_facts','personnel_overview_filter_fields','personnel_list_rows','personnel_list_rows_for_ids'])
   await tx.unsafe(predecessorStatement('5121_personnel_search_set_mapping',name)).simple();
  for(const name of ['personnel_filter_rows','personnel_overview_page_rows_typed'])
   await tx.unsafe(orReplace(predecessorStatement('5020_personnel_overview_facts',name),name)).simple();
  await tx.unsafe(releaseAware(predecessorStatement('5010_employee_import_staged_job','personnel_overview_page_rows'))).simple();
  // 5696 rewrites the three owners it bounds and leaves every reader that already carries its bound.
  await tx.unsafe(migrationText('5696_information_correction_latest_saved')).simple();
 });
 expect(await personnelLeaverInstalledDigests()).toEqual(Object.fromEntries(reviewed.map(row=>[row.signature,row.before])));
}

const uuids=(ids:readonly string[])=>sql`array[${sql.join(ids.map(id=>sql`${id}::uuid`),sql`, `)}]::uuid[]`;
type Rows=Record<string,Map<string,Record<string,unknown>>>;
/** Every replaced reader's rows for one actor and scope, keyed by employment. */
async function readOwners(ctx:SessionContext,scope:string[],day:string):Promise<Rows>{
 const keyed=(rows:{value:Record<string,unknown>}[])=>new Map(rows.map(row=>[String(row.value.employmentId),row.value]));
 const [ids]=await owner.client<{ids:string[]}[]>`select coalesce(array_agg(id order by id),'{}') as ids from employment
  where tenant_id=${ctx.tenantId}::uuid and company_id=any(${scope}::uuid[])`;
 const subjects=ids.ids.slice(0,2000);
 const read=(query:SQL)=>withTenant(ctx,tx=>tx.execute<{value:Record<string,unknown>}>(query)).then(rows=>keyed(Array.from(rows)));
 const out:Rows={
  filterRows:await read(sql`select value from app.personnel_filter_rows(${day}::date,${uuids(scope)}) r(value)`),
  listRows:await read(sql`select value from app.personnel_list_rows(${day}::date,${uuids(scope)}) r(value)`),
  facts:await read(sql`select to_jsonb(f) as value from app.personnel_overview_facts(${day}::date,${uuids(scope)}) f`),
  filterFields:await read(sql`select to_jsonb(f) as value from app.personnel_overview_filter_fields(${day}::date,${uuids(scope)}) f`),
  pageRows:await read(sql`select value from app.personnel_overview_page_rows_typed(${day}::date,${uuids(scope)},${uuids(subjects)}) r(value)`),
  untypedPageRows:await read(sql`select value from app.personnel_overview_page_rows(${day}::date,${uuids(scope)},${uuids(subjects)}) r(value)`),
  listRowsForIds:await read(sql`select value from app.personnel_list_rows_for_ids(${day}::date,${uuids(scope)},${uuids(subjects)}) r(value)`),
 };
 // The set-wise resolver is owner-only; read it as the migration owner acting for the session.
 const tags=await owner.client.begin(async tx=>{
  await tx`select set_config('app.tenant_id',${ctx.tenantId},true),set_config('app.user_id',${ctx.userId??''},true),
   set_config('app.roles',${(ctx.roles??[]).join(',')},true),set_config('app.grants',${JSON.stringify(ctx.grants??[])},true)`;
  return tx<{value:Record<string,unknown>}[]>`select jsonb_build_object('employmentId',t.employment_id,'tags',t.tags) as value
   from app._personnel_employment_tags(${ids.ids}::uuid[],${day}::date) t`;
 });
 out.tags=keyed(Array.from(tags));
 return out;
}
/** Ended on the day: terminated on or before it. */
async function endedOn(tenantId:string,day:string){
 const rows=await owner.client<{id:string}[]>`select id from employment where tenant_id=${tenantId}::uuid and terminated_on<=${day}::date`;
 return new Set(rows.map(row=>row.id));
}
/** Every reader returns the same employments, and every employment that has not ended returns byte-identical values. */
function expectNotEndedUnchanged(before:Rows,after:Rows,ended:Set<string>){
 let unchanged=0;
 for(const reader of Object.keys(before)){
  expect([...after[reader].keys()].sort(),reader+' employments').toEqual([...before[reader].keys()].sort());
  for(const [id,value] of before[reader])if(!ended.has(id)){expect(after[reader].get(id),reader+' '+id).toEqual(value);unchanged++;}
 }
 return unchanged;
}

type Overview=Awaited<ReturnType<typeof readPersonnelOverview>>;
const normalize=(value:Overview)=>({...value,organisationChoices:{...value.organisationChoices,
 rows:value.organisationChoices.rows.map(row=>JSON.stringify(row)).sort()}});
/** The bounded overview (typed facts) and the exact owner (compareExact) give one answer; return it. */
async function overview(ctx:SessionContext,scope:string[],sp:PersonnelSearchParams={},limit=2000){
 const query=parsePersonnelListQuery(sp),input={companyIds:scope,...query.filters,limit,offset:0};
 const bounded=await readPersonnelOverview(ctx,input,headcountFilters(query));
 const exact=await readPersonnelOverview(ctx,input,headcountFilters(query),{compareExact:true});
 expect(normalize(bounded),JSON.stringify(sp)).toEqual(normalize(exact));
 return bounded;
}
const idsOf=(value:Overview)=>value.employees.rows.map(row=>row.employmentId);

beforeAll(migrateTestDb);
// Leave the reviewed 7770 owners installed for the next file in this worker, whatever a failure interrupted.
afterAll(async()=>{try{await installMigration();}finally{await closeAll();}},120_000);

describe('display day',()=>{
 it('agrees with the ended-subject rule of the employee master projection (the day before termination)',async()=>{
  const cases:[string,string|null,string][]=[
   ['2026-12-01',null,'2020-01-01'],['2026-12-01','2026-12-02','2020-01-01'],['2026-12-01','2026-12-01','2020-01-01'],
   ['2026-12-01','2026-11-01','2020-01-01'],['2026-03-01','2026-03-01','2024-02-29'],['2026-12-01','2022-03-01','2022-03-01'],
   ['2026-12-01','2022-03-01','2022-02-28'],['2026-12-01','2025-01-01','2027-01-01'],
  ];
  for(const [asOf,terminatedOn,hiredOn] of cases){
   const [row]=await owner.client<{day:string|null}[]>`select app.personnel_display_day(${asOf}::date,${terminatedOn}::date,${hiredOn}::date)::text as day`;
   // employee-master-projection.ts: an ended subject (terminated on or before the day) is read on dayBefore(terminatedOn).
   const projection=terminatedOn&&terminatedOn<=asOf?dayBefore(terminatedOn):asOf;
   // Never before the hire date (a same-day hire and termination) and never after the list day.
   const expected=[projection<hiredOn?hiredOn:projection].map(day=>day>asOf?asOf:day)[0];
   expect(row.day,JSON.stringify([asOf,terminatedOn,hiredOn])).toBe(expected);
   if(projection>=hiredOn)expect(row.day).toBe(projection);
  }
  const [nothing]=await owner.client<{day:string|null}[]>`select app.personnel_display_day(null::date,'2025-01-01'::date,'2020-01-01'::date)::text as day`;
  expect(nothing.day).toBeNull();
  const [shape]=await owner.client<{immutable:boolean;definer:boolean;config:string[]|null;app:boolean;everyone:boolean}[]>`select
   p.provolatile='i' as immutable,p.prosecdef as definer,p.proconfig as config,has_function_privilege('ai_hr_app',p.oid,'EXECUTE') as app,
   exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0) as everyone
   from pg_proc p where p.oid='app.personnel_display_day(date,date,date)'::regprocedure`;
  // Inlinable (SQL, invoker, no SET clause) and owner-only.
  expect(shape).toEqual({immutable:true,definer:false,config:null,app:false,everyone:false});
 });
});

describe('resigned employees keep their last job details on Personnel Management',()=>{
 let b:Base,admin:SessionContext,scoped:SessionContext,today:string;
 let companyB:string,deptBeta:string,unit:string,site:string,analyst:string;
 const e:Record<string,string>={};
 let before:Rows,after:Rows;
 beforeAll(async()=>{
  await resetDb();await installMigration();
  b=await seedBase();today=todayInKualaLumpur();
  admin={...adminCtx(b),grants:[{role:'hr_admin',companyId:null}]};
  [{id:companyB}]=await owner.client<{id:string}[]>`insert into company(tenant_id,legal_name) values(${b.tenantId}::uuid,'Fictional Beta Sdn Bhd') returning id`;
  [{id:deptBeta}]=await owner.client<{id:string}[]>`insert into department(tenant_id,company_id,name) values(${b.tenantId}::uuid,${companyB}::uuid,'Fictional Beta Logistics') returning id`;
  [{id:unit}]=await owner.client<{id:string}[]>`insert into business_unit(tenant_id,company_id,code,name) values(${b.tenantId}::uuid,${b.companyId}::uuid,'FSU','Fictional Sales Unit') returning id`;
  [{id:site}]=await owner.client<{id:string}[]>`insert into location(tenant_id,company_id,code,name) values(${b.tenantId}::uuid,${b.companyId}::uuid,'FPS','Fictional Penang Site') returning id`;
  [{id:analyst}]=await owner.client<{id:string}[]>`insert into position(tenant_id,company_id,title) values(${b.tenantId}::uuid,${b.companyId}::uuid,'Fictional Analyst') returning id`;
  const hire=async(key:string,fullName:string,extra:Partial<Parameters<typeof hireEmployee>[1]>={})=>{
   const hired=await hireEmployee(admin,{person:{fullName,primaryEmail:randomUUID()+'@example.test'},companyId:b.companyId,departmentId:b.deptA,
    employmentType:'full_time',hiredOn:'2020-01-01',...extra});
   e[key]=hired.employmentId;e[key+'Person']=hired.personId;return hired;
  };
  const line=(subordinate:string,manager:string,validFrom='2020-01-01')=>setReportingLine(admin,{subordinateEmploymentId:subordinate,managerEmploymentId:manager,lineType:'administrative',validFrom});
  const terminate=(employmentId:string,terminationDate:string)=>terminateEmployment(admin,{employmentId,terminationDate,terminationType:'voluntary'});
  await hire('manager','Fictional Manager Mira',{hiredOn:'2019-01-01'});
  await hire('betaBoss','Fictional Beta Boss',{hiredOn:'2019-01-01',companyId:companyB,departmentId:deptBeta});
  // The reporter's case: a full last assignment (moved to Operations as an Analyst in 2024) and a superior.
  await hire('leaver','Fictional Leaver Lim',{positionId:b.positionId,businessUnitId:unit,costCenterId:b.costCenterId,employmentType:'contract'});
  await owner.client`update assignment set location_id=${site}::uuid where employment_id=${e.leaver}::uuid and valid_to is null and superseded_at is null`;
  await line(e.leaver,e.manager);
  await setEmploymentAssignment(admin,{employmentId:e.leaver,effectiveDate:'2024-01-01',departmentId:b.deptB,positionId:analyst});
  await terminate(e.leaver,shift(today,-30));
  // Active with a movement effective tomorrow, and serving notice (terminated in the future): today's details.
  await hire('active','Fictional Active Aziz',{positionId:b.positionId});await line(e.active,e.manager);
  await setEmploymentAssignment(admin,{employmentId:e.active,effectiveDate:shift(today,1),departmentId:b.deptB});
  await hire('notice','Fictional Notice Nadia',{positionId:b.positionId});await line(e.notice,e.manager);
  await terminate(e.notice,shift(today,20));
  // Hired and terminated on the same day; a superior line that ended before the last employed day.
  await hire('sameDay','Fictional Sameday Sam',{hiredOn:'2022-03-01',departmentId:b.deptB});await terminate(e.sameDay,'2022-03-01');
  await hire('earlyLine','Fictional Earlyline Eva');
  await owner.client`insert into reporting_line(tenant_id,subordinate_employment_id,manager_employment_id,line_type,valid_from,valid_to)
   values(${b.tenantId}::uuid,${e.earlyLine}::uuid,${e.manager}::uuid,'administrative','2020-01-01','2022-01-01')`;
  await terminate(e.earlyLine,'2023-06-30');
  // A leaver with no business unit and no superior stays flagged; one whose superior works in company B.
  await hire('noLine','Fictional Noline Nora');await terminate(e.noLine,shift(today,-5));
  await hire('crossLine','Fictional Crossline Chen');await line(e.crossLine,e.betaBoss);await terminate(e.crossLine,shift(today,-15));
  // Rehired in another company: each employment keeps its own row and details.
  await hire('first','Fictional Rehire Rani',{hiredOn:'2019-06-01'});await terminate(e.first,'2021-06-30');
  e.second=(await hireEmployee(admin,{person:{id:e.firstPerson},companyId:companyB,departmentId:deptBeta,employmentType:'part_time',hiredOn:'2022-01-01'})).employmentId;
  // A company B leaver, invisible to a company A administrator.
  await hire('betaLeaver','Fictional Beta Leaver Bob',{companyId:companyB,departmentId:deptBeta});await line(e.betaLeaver,e.betaBoss);
  await terminate(e.betaLeaver,shift(today,-10));
  const user=await createAppUser(b.tenantId,null,'employee');
  await owner.client`insert into role_assignment(tenant_id,app_user_id,company_id,role) values(${b.tenantId}::uuid,${user}::uuid,${b.companyId}::uuid,'hr_admin')`;
  scoped={...adminCtx(b),userId:user,roles:['employee','hr_admin'],grants:[{role:'employee',companyId:null},{role:'hr_admin',companyId:b.companyId}]};
  // The last version and lines really were closed by the termination (the cause of the empty row).
  const [closed]=await owner.client<{open:number;lines:number}[]>`select
   (select count(*)::int from assignment where employment_id=${e.leaver}::uuid and superseded_at is null and (valid_to is null or valid_to>${today}::date)) as open,
   (select count(*)::int from reporting_line where subordinate_employment_id=${e.leaver}::uuid and superseded_at is null and (valid_to is null or valid_to>${today}::date)) as lines`;
  expect(closed).toEqual({open:0,lines:0});
  try{
   await installPrevious();
   before=await readOwners(admin,[b.companyId,companyB],today);
  }finally{await installMigration();}
  after=await readOwners(admin,[b.companyId,companyB],today);
 },240_000);

 it('changes no value of an employment that has not ended, in any replaced reader',async()=>{
  const ended=await endedOn(b.tenantId,today);
  expect([...ended].sort()).toEqual([e.leaver,e.sameDay,e.earlyLine,e.noLine,e.crossLine,e.first,e.betaLeaver].sort());
  // Eight readers, five employments that have not ended (two managers, the active, the notice-serving and the rehire).
  expect(expectNotEndedUnchanged(before,after,ended)).toBe(8*5);
  // The fix is visible in each reader: the leaver's row was blank and now carries its last details.
  for(const reader of ['filterRows','listRows','pageRows','untypedPageRows','listRowsForIds']){
   expect(before[reader].get(e.leaver),reader).toMatchObject({department:null,position:null,reportingTo:null});
   expect(after[reader].get(e.leaver),reader).toMatchObject({department:'Operations',position:'Fictional Analyst',employmentType:'contract',
    businessUnit:'Fictional Sales Unit',costCenter:'HQ',workLocation:'Fictional Penang Site',reportingTo:'Fictional Manager Mira'});
  }
  expect(after.listRows.get(e.leaver)).toMatchObject({directSuperiorFullName:'Fictional Manager Mira',directSuperiorEmployeeCode:expect.any(String)});
  expect(after.listRows.get(e.leaver)?.filterRevision).not.toEqual(before.listRows.get(e.leaver)?.filterRevision);
  expect(after.facts.get(e.leaver)).toMatchObject({department:'Operations',position:'Fictional Analyst',employmentType:'contract',
   businessUnit:'Fictional Sales Unit',costCenter:'HQ',workLocation:'Fictional Penang Site',reportingTo:'Fictional Manager Mira',
   qualityMissingBusinessUnit:false,qualityMissingDirectSuperior:false});
  expect(after.filterFields.get(e.leaver)).toMatchObject({departmentId:b.deptB,positionId:analyst,businessUnitId:unit,employmentType:'contract'});
  expect((after.tags.get(e.leaver)?.tags as Record<string,unknown>)?.businessUnitId).toBe(unit);
  // The dated company is unchanged for every row, ended or not.
  for(const [id,value] of before.facts)expect(after.facts.get(id)?.companyId,id).toBe(value.companyId);
 });

 // Explicit timeout: about 30 overview reads (bounded and exact) of a 12-employment fixture.
 it('shows the last details in the list, filters, search, sort and the export rows, through both readers',async()=>{
  const scope=(await workforceViewScope(admin,{personnelList:true})).companyIds;
  expect([...scope].sort()).toEqual([b.companyId,companyB].sort());
  const all=await overview(admin,scope);
  const row=(id:string)=>all.employees.rows.find(candidate=>candidate.employmentId===id)!;
  expect(row(e.leaver)).toMatchObject({department:'Operations',departmentId:b.deptB,position:'Fictional Analyst',employmentType:'contract',
   businessUnit:'Fictional Sales Unit',costCenter:'HQ',workLocation:'Fictional Penang Site',reportingTo:'Fictional Manager Mira',company:'Acme Sdn Bhd'});
  // Today's values for the active (movement tomorrow) and notice-serving employees.
  expect(row(e.active)).toMatchObject({department:'Finance',position:'Executive',reportingTo:'Fictional Manager Mira'});
  expect(row(e.notice)).toMatchObject({department:'Finance',position:'Executive',reportingTo:'Fictional Manager Mira'});
  // Same-day hire and termination shows its only version; a line that ended earlier stays blank.
  expect(row(e.sameDay)).toMatchObject({department:'Operations',reportingTo:null});
  expect(row(e.earlyLine)).toMatchObject({department:'Finance',reportingTo:null});
  // Rehire: each employment shows its own company and department.
  expect(row(e.first)).toMatchObject({company:'Acme Sdn Bhd',department:'Finance'});
  expect(row(e.second)).toMatchObject({company:'Fictional Beta Sdn Bhd',department:'Fictional Beta Logistics',employmentType:'part_time'});
  expect(row(e.crossLine)).toMatchObject({department:'Finance',reportingTo:'Fictional Beta Boss'});
  // Department and Position filters find the leaver; Blank no longer does.
  expect(idsOf(await overview(admin,scope,{dept:b.deptB}))).toEqual(expect.arrayContaining([e.leaver,e.sameDay]));
  expect(idsOf(await overview(admin,scope,{dept:b.deptB}))).not.toContain(e.active);
  expect(idsOf(await overview(admin,scope,{position:analyst}))).toEqual([e.leaver]);
  expect(idsOf(await overview(admin,scope,{bu:unit}))).toEqual([e.leaver]);
  const blank=idsOf(await overview(admin,scope,{dept:PERSONNEL_BLANK_VALUE,position:PERSONNEL_BLANK_VALUE}));
  expect(blank).not.toContain(e.leaver);
  expect(idsOf(await overview(admin,scope,{position:PERSONNEL_BLANK_VALUE}))).toEqual(expect.arrayContaining([e.sameDay,e.noLine]));
  // Search and the resigned status keep the details on the row.
  const searched=await overview(admin,scope,{q:'Leaver Lim'});
  expect(searched.employees.rows.map(found=>[found.employmentId,found.department])).toEqual([[e.leaver,'Operations']]);
  // The legacy Terminated status: every employment with a termination date, the notice-serving one included.
  const resigned=await overview(admin,scope,{status:'terminated'});
  expect(resigned.employees.total).toBe(8);
  expect(resigned.employees.rows.find(found=>found.employmentId===e.notice)?.department).toBe('Finance');
  expect(resigned.employees.rows.find(found=>found.employmentId===e.leaver)?.department).toBe('Operations');
  // Sorted by Department, the leaver sits among Operations, never with the blanks at the end.
  const sorted=await overview(admin,scope,{sort:'department',direction:'asc'});
  const departments=sorted.employees.rows.map(found=>found.department);
  expect(departments.every(value=>value!==null)).toBe(true);
  expect(departments).toEqual([...departments].sort((x,y)=>x!.toLowerCase()<y!.toLowerCase()?-1:x!.toLowerCase()>y!.toLowerCase()?1:0));
  expect(idsOf(await overview(admin,scope,{sort:'workLocation',direction:'asc'}))[0]).toBe(e.leaver);
  // The export reads these same rows (its page and full modes read the overview; its exact path the list owner).
  const exported=await listEmployeesPage(admin,{companyIds:scope,limit:10000,offset:0},'workforce');
  expect(exported.rows.find(found=>found.employmentId===e.leaver)).toMatchObject({department:'Operations',position:'Fictional Analyst',
   businessUnit:'Fictional Sales Unit',costCenter:'HQ',workLocation:'Fictional Penang Site',reportingTo:'Fictional Manager Mira'});
  expect(exported.total).toBe(all.employees.total);
  // The data-quality markers follow the same values.
  const missingSuperior=idsOf(await overview(admin,scope,{quality:'missing_direct_superior'}));
  expect(missingSuperior).toEqual(expect.arrayContaining([e.noLine,e.earlyLine,e.sameDay]));
  expect(missingSuperior).not.toContain(e.leaver);expect(missingSuperior).not.toContain(e.crossLine);
  const missingUnit=idsOf(await overview(admin,scope,{quality:'missing_business_unit'}));
  expect(missingUnit).toContain(e.noLine);expect(missingUnit).not.toContain(e.leaver);
  // Business unit and position choices now include the values only a leaver holds.
  expect(all.organisationChoices.rows.some(choice=>choice.positionId===analyst)).toBe(true);
 },120_000);

 // Explicit timeout: ten overview reads (bounded and exact) for the scoped administrator.
 it('shows a company A administrator nothing of company B, its departments or its managers',async()=>{
  const scope=(await workforceViewScope(scoped,{personnelList:true})).companyIds;
  expect(scope).toEqual([b.companyId]);
  for(const sp of [{},{status:'terminated'},{sort:'reportingTo',direction:'desc'},{quality:'missing_direct_superior'},{dept:b.deptB}] as PersonnelSearchParams[]){
   const seen=await overview(scoped,scope,sp);
   expect(seen.employees.rows.every(found=>found.companyId===b.companyId),JSON.stringify(sp)).toBe(true);
   for(const hidden of [e.betaLeaver,e.second,e.betaBoss])expect(idsOf(seen)).not.toContain(hidden);
   expect(JSON.stringify(seen)).not.toContain('Fictional Beta');
  }
  const list=await overview(scoped,scope);
  const [expected]=await owner.client<{n:number}[]>`select count(*)::int as n from employment where tenant_id=${b.tenantId}::uuid and company_id=${b.companyId}::uuid`;
  expect(list.employees.total).toBe(expected.n);expect(list.headcount.total).toBe(expected.n);
  // The leaver's own details show; a superior employed in an unpermitted company stays hidden.
  expect(list.employees.rows.find(found=>found.employmentId===e.leaver)).toMatchObject({department:'Operations',reportingTo:'Fictional Manager Mira'});
  expect(list.employees.rows.find(found=>found.employmentId===e.crossLine)).toMatchObject({department:'Finance',reportingTo:null});
  const [listed]=await withTenant(scoped,tx=>tx.execute<{value:Record<string,unknown>}>(sql`select value from app.personnel_list_rows(${today}::date,${uuids(scope)}) r(value)
   where value->>'employmentId'=${e.crossLine}`));
  expect(listed.value).toMatchObject({reportingTo:null,directSuperiorFullName:null,directSuperiorEmployeeCode:null});
  // Asking for company B as well admits nothing more.
  const widened=await withTenant(scoped,tx=>tx.execute<{id:string}>(sql`select value->>'employmentId' as id from app.personnel_filter_rows(${today}::date,${uuids([b.companyId,companyB])}) r(value)`));
  expect(widened.map(found=>found.id)).not.toContain(e.betaLeaver);
 },120_000);
});

describe('at the shape of a real group (70 companies, a realistic share of leavers)',()=>{
 let b:Base,admin:SessionContext,today:string,companies:string[]=[];
 beforeAll(async()=>{
  await resetDb();await installMigration();
  b=await seedBase();today=todayInKualaLumpur();
  admin={...adminCtx(b),grants:[{role:'hr_admin',companyId:null}]};
  const t=b.tenantId;
  companies=[b.companyId,...(await owner.client<{id:string}[]>`insert into company(tenant_id,legal_name)
   select ${t}::uuid,'Fictional Group Company '||lpad(n::text,3,'0') from generate_series(2,70) n returning id`).map(row=>row.id)];
  const personPrefix=randomUUID().slice(0,24),employmentPrefix=randomUUID().slice(0,24);
  await owner.client.begin(async tx=>{
   await tx.unsafe('set local session_replication_role = replica');
   await tx.unsafe(`insert into department(tenant_id,company_id,name)
    select $1::uuid,c,'Fictional department '||k||' of '||ordinality from unnest($2::uuid[]) with ordinality as x(c,ordinality),generate_series(1,2) k`,[t,companies]);
   await tx.unsafe(`insert into position(tenant_id,company_id,title)
    select $1::uuid,c,'Fictional role '||ordinality from unnest($2::uuid[]) with ordinality as x(c,ordinality)`,[t,companies]);
   const rows=`select n,('${personPrefix}'||lpad(n::text,12,'0'))::uuid as person_id,('${employmentPrefix}'||lpad(n::text,12,'0'))::uuid as employment_id,
     ($2::uuid[])[1+n%70] as company_id,(date '2016-01-05'+((n*37)%2900))::date as hired_on,
     case when n%9=4 then least($3::date-1,(date '2016-01-05'+((n*37)%2900))+400+n%500) end as terminated_on
    from generate_series(1,2100) n`;
   await tx.unsafe(`insert into person(id,tenant_id,full_name,primary_email)
    select f.person_id,$1::uuid,'Fictional Group Person '||f.n,'fictional.group.'||f.n||'@example.invalid' from (${rows}) f`,[t,companies,today]);
   await tx.unsafe(`insert into employment(id,tenant_id,person_id,company_id,employee_code,hired_on,terminated_on)
    select f.employment_id,$1::uuid,f.person_id,f.company_id,'FG'||lpad(f.n::text,6,'0'),f.hired_on,f.terminated_on from (${rows}) f`,[t,companies,today]);
   // Two dated versions (the move half-way), closed at the termination date as the termination writer does; some
   // active employments also carry a scheduled future move.
   await tx.unsafe(`insert into assignment(tenant_id,employment_id,company_id,department_id,position_id,employment_type,valid_from,valid_to)
    with f as (select f.*,f.hired_on+200+f.n%150 as moved_on,
      (select array_agg(d.id order by d.name) from department d where d.company_id=f.company_id) as depts,
      (select p.id from position p where p.company_id=f.company_id order by p.id limit 1) as role_id from (${rows}) f)
    select $1::uuid,employment_id,company_id,depts[1],role_id,'full_time'::employment_type,hired_on,moved_on from f
     where moved_on<coalesce(terminated_on,$3::date)
    union all
    select $1::uuid,employment_id,company_id,depts[2],case when n%5<>0 then role_id end,'contract'::employment_type,
     case when moved_on<coalesce(terminated_on,$3::date) then moved_on else hired_on end,
     coalesce(terminated_on,case when n%11=5 then $3::date+15 end) from f
    union all
    select $1::uuid,employment_id,company_id,depts[1],role_id,'full_time'::employment_type,$3::date+15,null from f where terminated_on is null and n%11=5`,[t,companies,today]);
   await tx.unsafe(`insert into reporting_line(tenant_id,subordinate_employment_id,manager_employment_id,line_type,valid_from,valid_to)
    with f as (select * from (${rows}) f)
    select $1::uuid,f.employment_id,m.employment_id,'administrative'::reporting_line_type,f.hired_on,f.terminated_on
    from f join f m on m.n=((f.n-1)/30)*30+1 where f.n%30<>1 and f.n%12<>5`,[t,companies,today]);
   await tx.unsafe('set local session_replication_role = origin');
  });
  for(const table of ['person','employment','assignment','reporting_line','company','department','position'])await owner.client.unsafe('analyze '+table);
 },240_000);

 // Explicit timeout: the previous and replaced readers each read about 2,100 employments twice (all companies, one company).
 it('keeps every employment that has not ended byte-identical, and fills the leavers, under all companies and one company',async()=>{
  const ended=await endedOn(b.tenantId,today);
  expect(ended.size).toBeGreaterThan(200);
  const scopes=[companies,[companies[3]]];
  const previous:Rows[]=[],current:Rows[]=[];
  try{
   await installPrevious();
   for(const scope of scopes)previous.push(await readOwners(admin,scope,today));
  }finally{await installMigration();}
  for(const scope of scopes){
   const started=Date.now();current.push(await readOwners(admin,scope,today));
   console.info('7770 owners read',scope.length,'companies',Date.now()-started,'ms');
  }
  for(const index of scopes.keys()){
   expect(expectNotEndedUnchanged(previous[index],current[index],ended)).toBeGreaterThan(index?100:8000);
   const leavers=[...current[index].facts.values()].filter(row=>ended.has(String(row.employmentId)));
   expect(leavers.length).toBeGreaterThan(index?0:200);
   expect(leavers.every(row=>row.department!==null&&row.employmentType==='contract')).toBe(true);
   expect([...previous[index].facts.values()].filter(row=>ended.has(String(row.employmentId))).every(row=>row.department===null)).toBe(true);
  }
  // The bounded overview equals the exact owner on the list, the department filter, the department sort and the
  // superior flag, under every company and under one.
  for(const scope of scopes)for(const sp of [{},{dept:PERSONNEL_BLANK_VALUE},{sort:'department',direction:'desc'},{quality:'missing_direct_superior'},{status:'terminated'}] as PersonnelSearchParams[]){
   const started=Date.now();const seen=await overview(admin,scope,sp,25);
   console.info('7770 overview',scope.length,JSON.stringify(sp),Date.now()-started,'ms');
   if(sp.dept===PERSONNEL_BLANK_VALUE)expect(seen.employees.total).toBe(0);
  }
 },600_000);
});
