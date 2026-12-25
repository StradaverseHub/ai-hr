/**
 * Board 8753bcbc — historical records after they are saved: every movement type can be viewed, deleted and reverted; no
 * reader of Movement rows takes one as evidence of the employee's details; the background jobs carry the choice and an
 * older worker can never save such a file as a normal import; and the pay store accepts pay for this kind of record
 * only. Real database with row security, fictional tenant, companies and people.
 */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {eq} from 'drizzle-orm';
import * as s from '../db/schema';
import {withTenant,type SessionContext} from '../db/client';
import {actorOf,appendEvent} from '../db/events';
import {createCompany,createJobGrade} from '../core/admin';
import {benefitEffectivePeriodsFor} from '../core/benefit-effective';
import {BULK_JOB_HANDLERS} from '../core/bulk-job-handlers';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {benefitSchemeView} from '../core/entitlement-scheme-view';
import {hireCorrectionView} from '../core/hire-correction';
import {getImportAttempt,listImportHistory} from '../core/import-history';
import {previewImportRevertForAttempt} from '../core/import-history-handlers';
import {createMovementEvent,editMovementEvent,lastAppliedPromotionOnTx,latestAppliedMovementForCorrectionDateTx,movementAutomationFactsTx,movementCurrentState,movementDetail,movementHistory,movementReportFactsTx,recordedMovementChangesTx,reverseMovementEvent} from '../core/movement';
import {getMovementCheckJob,getMovementImportJob,startMovementCheckJob,startMovementImportJob} from '../core/movement-import-job';
import {commitMovementImport,movementImportTemplateData,planMovementCommit} from '../core/movement-import';
import {confirmMovementUpload,sourceRecords,type MovementImportPlan} from '../core/movement-import-history';
import {storeHistoricalPayTx} from '../core/movement-history-pay';
import {personnelBusinessGradeAtTx} from '../core/pay-formula-business-codes';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {revertMovementByJob} from './movement-revert-job-helper';
import {checkHistorical,closedPayrollFor,csv,day,everythingElse,hire,historyOf,keysOf,line,outcome,recorded,resolve,rowsOf,save} from './helpers/movement-historical-fixture';

let b:Base,a:SessionContext;
beforeAll(migrateTestDb);afterAll(closeAll);
beforeEach(async()=>{
 await resetDb();b=await seedBase();a=adminCtx(b);
 await owner.db.update(s.company).set({companyLabel:'ACME',country:'MY'}).where(eq(s.company.id,b.companyId));
});
/** Every movement type the import offers, except the two with their own process (decision D8). */
const TYPES=['transfer','entityTransfer','promotion','demotion','increment','confirmation','probationExtension','secondment','actingPosition','resignation','termination','blacklist','salaryAdjustment','orgAssignmentChange','reportingLineChange','employmentTypeChange','joinDateChange','groupJoinDateCorrection','historicalHire'];
const labelOf=(behaviour:string)=>resolve('people.detail.movement.eventType.'+behaviour,behaviour);
async function finished(id:string,handlers:typeof BULK_JOB_HANDLERS=BULK_JOB_HANDLERS){
 for(let i=0;i<600;i++){
  const [job]=await owner.client<{state:string}[]>`select state from bulk_job where id=${id}::uuid`;
  if(['completed','failed','cancelled'].includes(job.state))return job.state;
  if(!await runBulkJobTick(owner.client,{handlers}))await new Promise(r=>setTimeout(r,60));
 }
 throw new Error('the job did not finish');
}

describe('every movement type',()=>{
 it('can be saved, viewed, deleted one by one and reverted together, and nothing else in the database moves',async()=>{
  const offered=(await movementImportTemplateData(a)).types.map(type=>type.behaviour);
  expect([...offered].sort()).toEqual([...TYPES,'contractRenewal'].sort());
  const id=await hire(a,b,'HR001');
  await closedPayrollFor(b,id,day(-300).slice(0,7));
  const before=await everythingElse();
  const checked=await checkHistorical(a,TYPES.map((type,i)=>line('HR001',day(-300+i),labelOf(type),{'Last Working Date':day(-1),'Department':'Old department','Company':'Old company','Basic salary':'9876.50','Remarks':'Fictional '+type})));
  expect(outcome(checked.preview)).toEqual(TYPES.map(type=>[type,'valid',null,[]]));
  expect(await save(a,checked)).toMatchObject({imported:TYPES.length,failed:0});
  const rows=await recorded(a,id);
  expect(rows.map(row=>row.kind)).toEqual(TYPES);
  for(const row of rows){
   expect(row,row.kind).toMatchObject({canReverse:true,canEdit:false,recordOnly:true,status:'applied',reversed:null,remarks:'Fictional '+row.kind,basic:null,department:null,company:null});
   const detail=(await movementDetail(a,id,row.id))!;
   expect(detail.row,row.kind).toMatchObject({kind:row.kind,remarks:'Fictional '+row.kind,status:'applied',historicalImport:{attemptId:checked.attemptId}});
   expect(detail.historicalRecord!.row,row.kind).toBe(detail.row.historicalImport!.row);
   expect(detail.before,row.kind).toBeNull();
   await expect(editMovementEvent(a,{employmentId:id,movementId:row.id,kind:row.kind as never,effectiveDate:row.effectiveDate,remarks:'Forged edit',reason:'Forged'})).rejects.toThrow(/historical record cannot be edited/);
  }
  expect(await everythingElse()).toEqual(before);

  // HR deletes every second one; the closed month in the way of a real movement is not in the way here.
  const deleted=rows.filter((_,i)=>i%2===0);
  for(const row of deleted)expect(await reverseMovementEvent(a,{employmentId:id,movementId:row.id,reason:'Fictional delete'}),row.kind).toEqual({employmentId:id,historicalRecord:true});
  await expect(reverseMovementEvent(a,{employmentId:id,movementId:deleted[0].id,reason:'Again'})).rejects.toThrow();
  expect((await recorded(a,id)).map(row=>row.kind)).toEqual(TYPES.filter((_,i)=>i%2===1));
  expect(await everythingElse()).toEqual(before);

  // Revert undoes the rest: the ones already deleted do not stop it.
  const review=await previewImportRevertForAttempt(a,checked.attemptId);
  expect(review.blockers).toEqual([]);
  await revertMovementByJob(a,checked.attemptId,{previewHash:review.previewHash,reason:'Fictional revert of the historical records'});
  expect(await recorded(a,id)).toEqual([]);
  expect((await movementHistory(a,id)).filter(row=>row.historicalImport).every(row=>row.reversed)).toBe(true);
  expect((await listImportHistory(a,{})).items[0]).toMatchObject({status:'reverted',historical:{skipped:0}});
  expect(await everythingElse()).toEqual(before);
  // A deleted or reverted movement is no longer on record, so the same file can add it again.
  expect(outcome((await checkHistorical(a,[line('HR001',day(-300),'Transfer')])).preview)).toEqual([['transfer','valid',null,[]]]);
 },300_000);
});

describe('readers of Movement rows',()=>{
 it('answer the same with and without historical records; only Talent’s last promotion reads one',async()=>{
  const id=await hire(a,b,'HR001');
  const junior=(await createJobGrade(a,{name:'Fictional Junior',code:'FJ',rank:1})).id as string,senior=(await createJobGrade(a,{name:'Fictional Senior',code:'FS',rank:2})).id as string;
  await owner.db.update(s.employment).set({gradeId:junior}).where(eq(s.employment.id,id));
  await createMovementEvent(a,{employmentId:id,kind:'promotion',effectiveDate:day(-300),gradeId:senior,basicSalary:3500});
  await createMovementEvent(a,{employmentId:id,kind:'transfer',effectiveDate:day(-200),departmentId:b.deptB});
  const dates=[day(-600),day(-250),day(-100),day(-5),day(0)];
  /** Payroll comparison, Benefit Effective, the pay formula's grade, hire correction, Information Correction, the
   * employee's state on past dates, the benefit scheme and automatic letters: each through its own reader. */
  const readings=async()=>({
   report:await withTenant(a,tx=>movementReportFactsTx(tx,b.tenantId,[id],dates,{placeAtRowDates:true,inPlaceCorrection:true}),{readOnlySnapshot:true}),
   benefitEffective:await benefitEffectivePeriodsFor(a,id,day(0)),
   grades:await withTenant(a,tx=>Promise.all(dates.map(date=>personnelBusinessGradeAtTx(tx,b.tenantId,id,date)))),
   hire:await hireCorrectionView(a,id),
   correctionDate:await withTenant(a,tx=>latestAppliedMovementForCorrectionDateTx(tx,b.tenantId,id)),
   recordedChanges:await withTenant(a,tx=>recordedMovementChangesTx(tx,b.tenantId,id)),
   states:await Promise.all(dates.map(asOf=>movementCurrentState(a,id,{asOf}))),
   scheme:await benefitSchemeView(a,id,day(0)),
   letters:await owner.withTenant({tenantId:b.tenantId,roles:['hr_admin']},tx=>movementAutomationFactsTx(tx,{tenantId:b.tenantId,companyId:b.companyId,employmentId:id})),
   ordinaryRows:(await historyOf(a,id)).filter(row=>!row.historicalImport),
  });
  const promotion=()=>withTenant(a,tx=>lastAppliedPromotionOnTx(tx,b.tenantId,id));
  const before=await readings();
  expect(before.report[0].placements.length).toBeGreaterThan(0);expect(new Set(before.grades).size).toBeGreaterThan(1);expect(before.letters).toHaveLength(1);expect(before.correctionDate?.effectiveDate).toBe(day(-200));
  expect(await promotion()).toEqual({known:true,date:day(-300)});
  await save(a,await checkHistorical(a,TYPES.map((type,i)=>line('HR001',day(-100+i),labelOf(type),{'Job Grade':'Old grade','Department':'Old department','Basic salary':'1111','Last Working Date':day(-90),'Resignation Date':day(-90),'Company':'Old company'}))));
  expect(await recorded(a,id)).toHaveLength(TYPES.length);
  expect(await readings()).toEqual(before);
  expect(await promotion()).toEqual({known:true,date:day(-100+TYPES.indexOf('promotion'))});
  // A real movement may still be recorded before, between and after them, and rolled back.
  const {id:movementId}=await createMovementEvent(a,{employmentId:id,kind:'transfer',effectiveDate:day(-95),departmentId:b.deptA}).then(async()=>(await historyOf(a,id)).find(row=>row.effectiveDate===day(-95)&&!row.historicalImport)!);
  expect(await reverseMovementEvent(a,{employmentId:id,movementId,reason:'Fictional undo'})).toMatchObject({historicalRecord:false});
  const after=await readings();
  expect(after.states).toEqual(before.states);expect(after.grades).toEqual(before.grades);expect(after.scheme).toEqual(before.scheme);expect(after.recordedChanges).toEqual(before.recordedChanges);
  expect(await recorded(a,id)).toHaveLength(TYPES.length);
 },300_000);
});

describe('the background jobs',()=>{
 const content=()=>csv([line('HR001',day(-300),'Transfer',{'Department':'Old name'}),line('HR001',day(-290),'Promotion',{'Basic salary':'4321.09'}),line('HR002',day(-280),'Termination'),line('HR002','31-Feb-2026','Transfer'),line('NOBODY-1',day(-200),'Transfer')]);
 const start=()=>startMovementCheckJob(a,{name:'old.csv',content:content(),locale:'en',operationKey:randomUUID(),historicalRecords:true});
 it('carry the choice (migration 10680) and give the result of the direct check and save',async()=>{
  const one=await hire(a,b,'HR001'),two=await hire(a,b,'HR002');
  const started=await start();
  const [admitted]=await owner.client<{shape:Record<string,string>;input:Record<string,unknown>;forged:boolean}[]>`
   select k.input_shape as shape,j.input,app.bulk_job_input_conforms(k.input_shape,k.input_max_bytes,j.input||'{"historicalRecords":"true"}'::jsonb) as forged
   from bulk_job j join bulk_job_kind k on k.kind=j.kind where j.id=${started.job.id}::uuid`;
  expect(admitted.shape).toMatchObject({historicalRecords:'boolean?',replaceHistory:'boolean?'});
  expect([admitted.input.historicalRecords,admitted.forged]).toEqual([true,false]);
  expect((await getMovementCheckJob(a,started.job.id)).historicalRecords).toBe(true);
  expect(await finished(started.job.id)).toBe('completed');
  const checked=(await getMovementCheckJob(a,started.job.id)).result!;
  expect(checked.preview.historicalRecords).toBe(true);
  expect(outcome(checked.preview)).toEqual([['transfer','valid',null,[]],['promotion','valid',null,[]],['termination','valid',null,[]],['transfer','invalid',null,['historical_date_invalid']],['transfer','invalid',null,['historical_employee_unknown']]]);
  const synchronous=await checkHistorical(a,[line('HR001',day(-300),'Transfer',{'Department':'Old name'}),line('HR001',day(-290),'Promotion',{'Basic salary':'4321.09'}),line('HR002',day(-280),'Termination'),line('HR002','31-Feb-2026','Transfer'),line('NOBODY-1',day(-200),'Transfer')]);
  expect(rowsOf(checked.preview)).toEqual(rowsOf(synchronous.preview));
  const before=await everythingElse(),input={attemptId:checked.attemptId,previewHash:checked.previewHash,employees:keysOf(checked.preview),acknowledgeExcluded:true,locale:'en'};
  const saving=await startMovementImportJob(a,input);
  if(!('job' in saving))throw new Error('expected a job');
  // The browser never sends the choice again: it is in the sealed check only.
  const [stored]=await owner.client<{input:Record<string,unknown>}[]>`select input from bulk_job where id=${saving.job.id}::uuid`;
  expect(stored.input).not.toHaveProperty('historicalRecords');
  expect(await finished(saving.job.id)).toBe('completed');
  const result=(await getMovementImportJob(a,saving.job.id)).result!;
  expect(result).toMatchObject({imported:3,failed:0,historicalRecords:true});
  expect((await recorded(a,one)).map(row=>row.kind)).toEqual(['transfer','promotion']);
  expect((await recorded(a,two)).map(row=>row.kind)).toEqual(['termination']);
  // No pay value anywhere the jobs keep anything, except the uploaded file and the pay store.
  const kept=await owner.client<{text:string}[]>`select concat_ws(' ',j.input::text,j.plan::text,j.result::text) as text from bulk_job j union all select to_jsonb(x)::text from bulk_job_step x`;
  expect(kept.length).toBeGreaterThan(1);
  for(const row of kept)expect(row.text).not.toContain('4321.09');
  expect(JSON.stringify([result,checked.preview,(await getImportAttempt(a,checked.attemptId))!.items])).not.toContain('4321.09');
  expect(await everythingElse()).toEqual(before);
 },300_000);

 it('refuse the choice together with the removal of existing movements, and any value that is not true or false',async()=>{
  const base={name:'old.csv',content:content(),locale:'en',operationKey:randomUUID()};
  await expect(startMovementCheckJob(a,{...base,historicalRecords:true,replaceHistory:true})).rejects.toThrow('invalid_selection');
  await expect(startMovementCheckJob(a,{...base,historicalRecords:'true' as never})).rejects.toThrow('invalid_selection');
  expect((await owner.client`select 1 from bulk_job`).length).toBe(0);
 },120_000);

 it('checked by an older worker that does not know the choice, the file can never be saved as a normal import',async()=>{
  const id=await hire(a,b,'HR001');
  const started=await startMovementCheckJob(a,{name:'old.csv',content:csv([line('HR001',day(-30),'Transfer',{'Department':'Operations'})]),locale:'en',operationKey:randomUUID(),historicalRecords:true});
  // The older worker: the same job, read without the key it has never heard of.
  const blind=(job:unknown)=>{const row=job as {input:Record<string,unknown>};const {historicalRecords:_unknown,...input}=row.input;return{...row,input};};
  const olderCheck=(handler:object)=>Object.fromEntries(Object.entries(handler).map(([name,value])=>[name,typeof value==='function'?(...args:unknown[])=>(value as (...a:unknown[])=>unknown)(...args.map(arg=>arg&&typeof arg==='object'&&'input' in arg&&'kind' in arg?blind(arg):arg)):value]));
  const older=BULK_JOB_HANDLERS.map(handler=>handler.kind==='movement_check'?olderCheck(handler):handler);
  expect(older.filter((handler,i)=>handler!==BULK_JOB_HANDLERS[i])).toHaveLength(1);
  expect(await finished(started.job.id,older as unknown as typeof BULK_JOB_HANDLERS)).toBe('completed');
  const checked=(await getMovementCheckJob(a,started.job.id)).result!;
  // It takes the job's file for one it cannot read, claims no mode, and nothing of the attempt can be saved, either way.
  expect(started.job).toMatchObject({sourceName:'old.csv',historicalRecords:true});
  expect(checked.preview).toMatchObject({fileErrors:['invalid_file'],employees:[],valid:0});
  expect(checked.preview.historicalRecords).toBeUndefined();
  const input={attemptId:checked.attemptId,previewHash:checked.previewHash,employees:[`${b.companyId}|HR001`],acknowledgeExcluded:true};
  await expect(startMovementImportJob(a,{...input,locale:'en'})).rejects.toThrow(/Correct the file and upload it again/);
  await expect(confirmMovementUpload(a,{...input,resolve})).rejects.toThrow(/Correct the file and upload it again/);
  expect(await historyOf(a,id)).toEqual([]);
 },180_000);

 it('checked by this release, saved by an older one that reads the file as a normal import, nothing is saved',async()=>{
  const id=await hire(a,b,'HR001');
  const checked=await checkHistorical(a,[line('HR001',day(-30),'Transfer',{'Department':'Operations'})]);
  const plan=(await getImportAttempt(a,checked.attemptId))!.plan as unknown as MovementImportPlan;
  // What the older save does: the ordinary reading of the attempt's file, with the plan's hash and fingerprints.
  const [stored]=await owner.client<{name:string;content:Uint8Array}[]>`select source_name as name,source_content as content from import_attempt where id=${checked.attemptId}::uuid`;
  const source=await sourceRecords(a,stored.name,Buffer.from(stored.content),{resolve});
  expect(source).toMatchObject({fileErrors:[],sourceHash:plan.sourceHash});
  const input={csv:'',records:source.records,sourceHash:source.sourceHash,catalogueHash:source.catalogueHash,inputHash:plan.inputHash,fingerprints:plan.fingerprints,selection:source.records.map(record=>record.row),acknowledgeExcluded:true};
  await expect(planMovementCommit(a,input)).rejects.toThrow('preview_changed');
  await expect(commitMovementImport(a,input)).rejects.toThrow('preview_changed');
  expect(await historyOf(a,id)).toEqual([]);
 },180_000);
});

describe('the pay store’s rule (migration 10680)',()=>{
 it('accepts pay for a historical record of this user only: not for another recorded movement, another user’s event or without payroll access',async()=>{
  const id=await hire(a,b,'PAY-01');
  const event=(tx:Parameters<Parameters<typeof withTenant>[1]>[0],ctx:SessionContext,payload:Record<string,unknown>)=>appendEvent(tx,{tenantId:b.tenantId,aggregateType:'employment',aggregateId:id,eventType:'employment.movement.recorded',subjectEmploymentId:id,actor:actorOf(ctx),payload:{type:'promotion',effectiveDate:day(-100),fields:[],changes:[],...payload}},{returnId:true});
  const stored=()=>owner.client<{n:number}[]>`select count(*)::int as n from app.movement_history_pay_evidence`.then(([row])=>row.n);
  const attempt=async(payload:Record<string,unknown>,companyId=b.companyId)=>withTenant(a,async tx=>{const made=await event(tx,a,payload);await storeHistoricalPayTx(tx,id,made,companyId,{basicSalary:'5000'});});
  const mark={attemptId:randomUUID(),row:2};
  const accepted={recordOnly:true,historicalImport:mark,hasPayEvidence:true};
  for(const [why,payload] of Object.entries({
   'an ordinary record-only movement':{recordOnly:true,hasPayEvidence:true},
   'a movement that is not record-only':{historicalImport:mark,hasPayEvidence:true},
   'a mark that is not an object':{recordOnly:true,historicalImport:'yes',hasPayEvidence:true},
   'an event that does not say it has pay':{recordOnly:true,historicalImport:mark},
  }))await expect(attempt(payload),why).rejects.toMatchObject({cause:expect.objectContaining({code:'42501'})});
  expect(await stored()).toBe(0);
  await attempt(accepted);
  expect(await stored()).toBe(1);

  // Another user's event.
  const [user]=await owner.db.insert(s.appUser).values({tenantId:b.tenantId,workosUserId:randomUUID()}).returning({id:s.appUser.id});
  await owner.db.insert(s.roleAssignment).values({tenantId:b.tenantId,appUserId:user.id,companyId:null,role:'hr_admin'});
  const other={...a,userId:user.id} as SessionContext;
  const made=await withTenant(other,tx=>event(tx,other,accepted));
  await expect(withTenant(a,tx=>storeHistoricalPayTx(tx,id,made,b.companyId,{basicSalary:'5000'}))).rejects.toMatchObject({cause:expect.objectContaining({code:'42501'})});
  // A company whose payroll the user does not administer.
  const beta=(await createCompany(a,{legalName:'Fictional Beta Sdn Bhd',country:'MY'})).id as string;
  const scoped={...a,grants:[{role:'hr_admin',companyId:b.companyId}]} as SessionContext;
  await expect(withTenant(scoped,async tx=>{const e=await event(tx,scoped,accepted);await storeHistoricalPayTx(tx,id,e,beta,{basicSalary:'5000'});})).rejects.toMatchObject({cause:expect.objectContaining({code:'42501'})});
  expect(await stored()).toBe(1);
 },180_000);
});
