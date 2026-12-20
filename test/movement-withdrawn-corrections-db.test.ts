/**
 * Boards 43b22d5e + 63a82cd0 (ADR 2026-11-15 dated information corrections, revision 6; migration 8160) — a DELETED
 * (withdrawn) Information corrected record takes no part in any date or company answer. An Entity Transfer dated
 * before a deleted correction saves, with its organisation tags, from the active history; an ACTIVE correction that
 * records another company still refuses it, typed and named (never the internal code on New Event); the SQL
 * company-on-date owner, its Personnel set copies and employmentInformationAt agree; and an Information corrected line
 * says why it has no Edit or Delete, with the reason HR gave. Dates derive from the HR date owner. Fictional tenant,
 * companies and people only.
 */
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {and,asc,eq,isNull,sql,type SQL} from 'drizzle-orm';
import {createTranslator,type AbstractIntlMessages} from 'next-intl';
import * as schema from '../db/schema';
import {withTenant} from '../db/client';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {hireEmployee} from '../core/org';
import {createMovementEvent,movementHistoryWithTypes} from '../core/movement';
import {CorrectionCompanyConflictError} from '../core/movement-history';
import {previewInformationCorrection,correctInformation,withdrawInformationCorrection,INFORMATION_CORRECTED_EVENT} from '../core/information-correction';
import {employmentInformationAt} from '../core/information-correction-history';
import {todayInKualaLumpur} from '../lib/hr-date';
import {formatDmy} from '../lib/date-display';
import {splitMovementRefusalLink} from '../lib/assignment-blocked-message';
import type {InformationChanges} from '../lib/information-correction';
import en from '../messages/en.json';
import {installedWithdrawnExclusions,restoreWithdrawnCorrectionReaders,withdrawnCorrectionsMigrationText,WITHDRAWN_CORRECTION_READERS} from './helpers/withdrawn-correction-owners';

let b:Base;let beta:string;let ADMIN:ReturnType<typeof adminCtx>;
vi.mock('../lib/authz',()=>({requireAdmin:async()=>ADMIN}));
vi.mock('next/cache',()=>({revalidatePath:()=>{}}));
vi.mock('next/navigation',()=>({redirect:(url:string)=>{throw Object.assign(Error('NEXT_REDIRECT'),{url});}}));
vi.mock('next-intl/server',async()=>{
 const {createTranslator:translator}=await import('next-intl');
 const messages=(await import('../messages/en.json')).default as unknown as AbstractIntlMessages;
 return {getTranslations:async(namespace?:string)=>translator({locale:'en',messages,...(namespace?{namespace}:{})} as Parameters<typeof translator>[0])};
});
import {createMovementEventAction} from '../app/admin/personnel/[employmentId]/actions';

const addDays=(day:string,n:number)=>new Date(Date.UTC(Number(day.slice(0,4)),Number(day.slice(5,7))-1,Number(day.slice(8,10))+n)).toISOString().slice(0,10);
const TODAY=todayInKualaLumpur(),HIRED=addDays(TODAY,-700),TRANSFER=addDays(TODAY,-500),CORRECTED=addDays(TODAY,-300);
const dmy=(d:string)=>formatDmy(d);

beforeAll(async()=>{await migrateTestDb();await restoreWithdrawnCorrectionReaders();},120_000);
afterAll(closeAll);
beforeEach(async()=>{
 await resetDb();b=await seedBase();ADMIN=adminCtx(b);
 await owner.db.update(schema.company).set({legalName:'SAMPLE DEVELOPMENT SDN BHD',companyLabel:'ALPHA',country:'MY'}).where(eq(schema.company.id,b.companyId));
 beta=(await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'SAMPLE GROUP BERHAD',companyLabel:'BETA',country:'MY'}).returning({id:schema.company.id}))[0].id;
 for(const [labelKind,labelId] of [['department',b.deptA],['department',b.deptB],['position',b.positionId]] as const)
  await owner.db.insert(schema.labelCompanyAssignment).values({tenantId:b.tenantId,labelKind,labelId,companyId:beta});
 await owner.db.insert(schema.profileOption).values([{tenantId:b.tenantId,category:'branch',value:'NORTH',label:'North'}]);
});

const ctx=()=>adminCtx(b);
async function hire(code:string){
 return (await hireEmployee(ctx(),{person:{fullName:'Fictional '+code,primaryEmail:`${randomUUID().slice(0,8)}@fixture.test`},employeeCode:code,companyId:b.companyId,departmentId:b.deptA,positionId:b.positionId,employmentType:'full_time',hiredOn:HIRED})).employmentId as string;
}
async function correct(id:string,changes:InformationChanges,effectiveOn:string,method:'manual'|'excel'='manual'){
 const input={employmentId:id,changes,reason:'Department keyed wrongly at hire',effectiveOn};
 const review=await previewInformationCorrection(ctx(),input,{extended:method==='excel'});
 await correctInformation(ctx(),{...input,fingerprint:review.fingerprint,method});
 return (await owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.subjectEmploymentId,id),eq(schema.domainEvent.eventType,INFORMATION_CORRECTED_EVENT))).orderBy(asc(schema.domainEvent.sequence))).at(-1)!;
}
const transfer=(id:string)=>createMovementEvent(ctx(),{employmentId:id,kind:'entityTransfer',effectiveDate:TRANSFER,companyId:beta,departmentId:b.deptA,remarks:'Fictional entity transfer'});
const versions=async(id:string)=>(await owner.db.select({validFrom:schema.assignment.validFrom,validTo:schema.assignment.validTo,companyId:schema.assignment.companyId}).from(schema.assignment)
 .where(and(eq(schema.assignment.employmentId,id),isNull(schema.assignment.supersededAt))).orderBy(asc(schema.assignment.validFrom))).filter(v=>v.validTo===null||v.validTo>v.validFrom);

/** app.company_org_employment_company as installed, beside the 5696 rule without the 8160 exclusion, in the tenant. */
async function sqlCompanyOn(id:string,day:string){
 return owner.client.begin(async tx=>{
  await tx.unsafe(`select set_config('app.tenant_id','${b.tenantId}',true)`);
  const [row]=await tx<{current:string;withoutExclusion:string}[]>`select app.company_org_employment_company(e.id,${day}::date)::text as current,
   coalesce((select nullif(ev.payload->'before'->>'companyId','')::uuid from domain_event ev where ev.tenant_id=e.tenant_id and ev.subject_employment_id=e.id and ev.event_type='employment.information.corrected' and ev.payload->>'effectiveOn'>${day}::date::text
     and ev.sequence>coalesce((select max(f.sequence) from domain_event f where f.tenant_id=ev.tenant_id and f.subject_employment_id=ev.subject_employment_id and f.event_type='employment.information.corrected' and f.payload->>'effectiveOn'<=${day}::date::text and f.payload->'fields' @> '["companyId"]'::jsonb),0)
     order by ev.sequence limit 1),
    (select a.company_id from assignment a where a.employment_id=e.id and a.tenant_id=e.tenant_id and a.superseded_at is null and a.valid_from<=${day}::date and (a.valid_to is null or a.valid_to>${day}::date) order by a.valid_from desc,a.id limit 1),e.company_id)::text as "withoutExclusion"
   from employment e where e.id=${id}::uuid`;
  return row;
 });
}
const wide=()=>({...adminCtx(b),grants:[{role:'hr_admin' as const,companyId:null}]});
const scope=()=>sql`array[${b.companyId}::uuid,${beta}::uuid]`;
async function personnelCompanyOn(id:string,day:string){
 return withTenant(wide(),async tx=>{
  const one=async(q:SQL)=>((await tx.execute<{company:string|null}>(q))[0]?.company)??null;
  return {
   facts:await one(sql`select "companyId"::text as company from app.personnel_overview_facts(${day}::date,${scope()}) where "employmentId"=${id}::uuid`),
   filterFields:await one(sql`select "companyId"::text as company from app.personnel_overview_filter_fields(${day}::date,${scope()}) where "employmentId"=${id}::uuid`),
   narrowRows:await one(sql`select n.value->>'companyId' as company from app.personnel_overview_narrow_rows(${day}::date,${scope()}) n(value) where n.value->>'employmentId'=${id}::text`),
  };
 });
}
const informationCompanyAt=async(id:string,day:string)=>(await withTenant(ctx(),tx=>tx.select({companyId:employmentInformationAt('companyId',sql`${day}::date`,sql`${schema.employment.companyId}`)})
 .from(schema.employment).where(eq(schema.employment.id,id))))[0].companyId;

describe('migration 8160 installs the withdrawn-correction exclusion in every SQL before-image reader',()=>{
 it('carries it twice per bounded read, keeps owners, SET options and grants, and replays as a no-op',async()=>{
  const expected=Object.fromEntries(WITHDRAWN_CORRECTION_READERS.map(([signature,n])=>[signature,n]));
  expect(await installedWithdrawnExclusions()).toEqual(expected);
  const shape=()=>owner.client<{signature:string;digest:string;definer:boolean;config:string[]|null;acl:string|null;owner:string}[]>`select x.signature,md5(p.prosrc) as digest,p.prosecdef as definer,p.proconfig as config,p.proacl::text as acl,pg_get_userbyid(p.proowner) as owner
   from unnest(${WITHDRAWN_CORRECTION_READERS.map(([signature])=>signature)}::text[]) x(signature) join pg_proc p on p.oid=to_regprocedure(x.signature) order by 1`;
  const before=await shape();
  expect(before).toHaveLength(6);
  expect(before.every(row=>row.definer)).toBe(true);
  await owner.client.unsafe(withdrawnCorrectionsMigrationText()).simple();
  expect(await shape()).toEqual(before);
 });
 it('refuses a reader that drifted from its reviewed shape, and rolls back',async()=>{
  await expect(owner.client.begin(async tx=>{
   const [row]=await tx<{ddl:string}[]>`select pg_get_functiondef('app.company_org_employment_company(uuid,date)'::regprocedure) as ddl`;
   // A predecessor without 8160's exclusion and without 5696's bound: not the reviewed shape.
   await tx.unsafe(row.ddl.replace(/ AND NOT EXISTS\(SELECT 1 FROM public\.domain_event withdrawn WHERE [\s\S]*? \? ev\.id::text\)/,'').replace(/ AND ev\.sequence>coalesce\(\(SELECT max\(in_force\.sequence\)[\s\S]*?END\),0\)/,''));
   await tx.unsafe(withdrawnCorrectionsMigrationText()).simple();
  })).rejects.toMatchObject({code:'55000'});
  expect((await installedWithdrawnExclusions())['app.company_org_employment_company(uuid,date)']).toBe(2);
 });
});

describe('a deleted correction no longer blocks an Entity Transfer (board 43b22d5e)',()=>{
 it('saves the transfer dated before the deleted correction, with organisation tags, and the deleted line stays under Show',async()=>{
  const id=await hire('WC-BD');
  const c=await correct(id,{departmentId:b.deptB},CORRECTED);
  await withdrawInformationCorrection(ctx(),{employmentId:id,eventId:c.id,reason:'Fictional: created by mistake'});
  // Before the transfer every reader answers the original company on the transfer date.
  expect((await sqlCompanyOn(id,TRANSFER)).current).toBe(b.companyId);
  await transfer(id);
  expect((await versions(id)).map(v=>[v.validFrom,v.companyId])).toEqual([[HIRED,b.companyId],[TRANSFER,beta]]);
  const {movements,recordChanges}=await movementHistoryWithTypes(ctx(),id,{includeRecordChanges:true});
  expect(movements.filter(m=>!m.reversed).map(m=>m.kind)).toEqual(expect.arrayContaining(['entityTransfer']));
  const [deleted]=recordChanges;
  expect(deleted).toMatchObject({effectiveDate:CORRECTED,status:'reversed',canEdit:false,canReverse:false});
  expect(deleted.recordChange).toMatchObject({eventId:c.id,reason:'Department keyed wrongly at hire',withdrawn:{reason:'Fictional: created by mistake'}});
  // The SQL owner, its Personnel set copies and employmentInformationAt answer from the active history only.
  for(const day of [TRANSFER,addDays(CORRECTED,-1),CORRECTED,TODAY]){
   const owned=await sqlCompanyOn(id,day);
   expect(owned.current,day).toBe(beta);
   expect(await informationCompanyAt(id,day),day).toBe(beta);
   const shown=await personnelCompanyOn(id,day);
   expect(shown,day).toEqual({facts:shown.facts,filterFields:shown.facts,narrowRows:shown.facts});
   expect([beta,null],day).toContain(shown.facts);
  }
  // Without 8160 the owner still answered the deleted correction's "before" company, which the tag owner would refuse.
  expect((await sqlCompanyOn(id,TRANSFER)).withoutExclusion).toBe(b.companyId);
 });

 it('an ACTIVE correction recording another company still refuses the transfer, typed and naming it, and the import keeps its code',async()=>{
  const id=await hire('WC-LIVE');
  const c=await correct(id,{departmentId:b.deptB},CORRECTED);
  const {recordChanges}=await movementHistoryWithTypes(ctx(),id,{includeRecordChanges:true});
  const line=recordChanges.find(r=>r.recordChange.eventId===c.id)!;
  expect(line).toBeDefined();
  const error=await transfer(id).then(()=>null,(e:unknown)=>e);
  expect(error).toBeInstanceOf(CorrectionCompanyConflictError);
  expect(error).toMatchObject({message:`movement_correction_company_record:${CORRECTED}`,movementDate:TRANSFER,movementType:{code:'entityTransfer'},
   correction:{eventId:c.id,effectiveOn:CORRECTED,fields:['departmentId'],companyId:b.companyId,companyName:'SAMPLE DEVELOPMENT SDN BHD',versionId:line.recordChange.versionId,
    // Board 87938611 — and the correction's own Edit and Delete.
    actions:{eventId:c.id,effectiveOn:CORRECTED,edit:true,delete:true}}});
  // Nothing was written: the lifted boundary is back and the company is unchanged.
  expect((await versions(id)).map(v=>[v.validFrom,v.companyId])).toEqual([[HIRED,b.companyId],[CORRECTED,b.companyId]]);
 });

 it('New Event shows the plain sentence and the link to the correction, never the code',async()=>{
  const id=await hire('WC-ACTION');
  const c=await correct(id,{departmentId:b.deptB},CORRECTED);
  const {recordChanges}=await movementHistoryWithTypes(ctx(),id,{includeRecordChanges:true});
  const versionId=recordChanges.find(r=>r.recordChange.eventId===c.id)!.recordChange.versionId;
  const data=new FormData();
  for(const [key,value] of Object.entries({employmentId:id,kind:'entityTransfer',effectiveDate:TRANSFER,companyId:beta,departmentId:b.deptA,remarks:'Fictional entity transfer',movementPage:'1'}))data.set(key,value);
  const thrown=await createMovementEventAction(data).then(()=>null,(e:unknown)=>e as Error);
  expect(thrown).toBeInstanceOf(Error);
  const {text,link}=splitMovementRefusalLink(thrown!.message);
  const t=createTranslator({locale:'en',messages:en as unknown as AbstractIntlMessages,namespace:'people.detail'} as Parameters<typeof createTranslator>[0]) as unknown as (key:string,values?:Record<string,string>)=>string;
  expect(text).toBe(t('correctionCompanyConflict.named',{event:en.people.detail.movement.eventType.entityTransfer,date:dmy(TRANSFER),fields:` (${en.people.informationCorrection.fields.departmentId})`,recordDate:dmy(CORRECTED),company:'SAMPLE DEVELOPMENT SDN BHD'}));
  // Board 87938611 — the refusal links straight to the correction's Edit and Delete (and still to its line).
  expect(link).toEqual({kind:'correction',id:c.id,effectiveOn:CORRECTED,edit:true,delete:true,versionId});
  expect(thrown!.message).not.toContain('movement_correction_');
 });

 it('after the deleted correction, a transfer dated after the active history is unaffected (no new refusal)',async()=>{
  const id=await hire('WC-AFTER');
  const c=await correct(id,{departmentId:b.deptB},CORRECTED);
  await withdrawInformationCorrection(ctx(),{employmentId:id,eventId:c.id,reason:'Fictional: wrong employee'});
  await createMovementEvent(ctx(),{employmentId:id,kind:'entityTransfer',effectiveDate:addDays(CORRECTED,10),companyId:beta,departmentId:b.deptA,remarks:'Fictional later transfer'});
  expect((await versions(id)).map(v=>[v.validFrom,v.companyId])).toEqual([[HIRED,b.companyId],[addDays(CORRECTED,10),beta]]);
 });
});

describe('why an Information corrected line has no Edit or Delete, and its reason (board 63a82cd0)',()=>{
 it('an open line offers Edit and Delete and carries its reason; an Excel-only detail removes Edit and says why',async()=>{
  const id=await hire('WC-WHY');
  const open=await correct(id,{departmentId:b.deptB},CORRECTED);
  let {recordChanges}=await movementHistoryWithTypes(ctx(),id,{includeRecordChanges:true});
  const line=recordChanges.find(r=>r.recordChange.eventId===open.id)!;
  expect(line).toMatchObject({canEdit:true,canReverse:true});
  expect(line.recordChange.reason).toBe('Department keyed wrongly at hire');
  expect(line.recordChange.unavailable).toBeUndefined();
  const excel=await correct(id,{departmentId:b.deptA,orgBranch:'NORTH'},addDays(CORRECTED,20),'excel');
  ({recordChanges}=await movementHistoryWithTypes(ctx(),id,{includeRecordChanges:true}));
  const excelLine=recordChanges.find(r=>r.recordChange.eventId===excel.id)!;
  expect(excelLine).toMatchObject({canEdit:false,canReverse:true});
  expect(excelLine.recordChange.unavailable).toEqual({reason:'fields'});
 });
});
