import {createBusinessUnit} from '../core/admin';
import {lockAccessConfigurationWriteTx} from '../core/access-configuration-lock';
import {derivedOrganisationForForm} from '../core/derived-organisation-display';
import {setLabelGlobal} from '../core/system-labels';
import {assertWorkforceCompanyTx,WorkforceAccessError} from '../core/workforce-access';
import {pgSqlState} from '../lib/db-error';
import {afterAll,beforeAll,beforeEach,expect,it} from 'vitest';
import {eq,sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {hireEmployee,terminateEmployment} from '../core/org';
import {deriveCompanyOrganisationTx,employmentOrganisationTagsTx} from '../core/company-organisation';
import {decideBusinessUnitChange,requestBusinessUnitChange,startBusinessUnitRetag} from '../core/company-business-unit';
import {drainBusinessUnitRetag,publishBusinessUnits} from './helpers/company-business-unit-fixture';
import {todayInKualaLumpur} from '../lib/hr-date';
let b:Base,checker:SessionContext,unit:string;const today=()=>todayInKualaLumpur();
beforeAll(migrateTestDb);afterAll(closeAll);beforeEach(async()=>{await resetDb();b=await seedBase();checker={...adminCtx(b),userId:await createAppUser(b.tenantId,null,'hr_admin')};unit=await globalUnit('REVIEWED','Fictional Independent Unit');});
async function globalUnit(code:string,name:string){const row=await createBusinessUnit(adminCtx(b),{companyId:b.companyId,code,name});await setLabelGlobal(adminCtx(b),{kind:'business_unit',labelId:row.id,isGlobal:true});return row.id;}
const hire=(name:string)=>hireEmployee(adminCtx(b),{person:{fullName:name,primaryEmail:name+'@organisation.test'},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2024-01-01'});
// Board bdaae643: the company's Business Unit is changed on the Organization page (core/company-business-unit.ts) by a
// doer and an independent checker, then re-tagged in the background. The removed Group structure page's frozen-preview,
// digest, staging and parent-change cases are gone with it; the Business Unit owner's own rules are in
// test/company-business-unit-db.test.ts.
const request=(effectiveOn=today(),businessUnitId=unit)=>requestBusinessUnitChange(adminCtx(b),{lines:[{companyId:b.companyId,businessUnitId,effectiveOn}],reason:'Fictional Business Unit change',source:'single'});
const publish=(effectiveOn=today())=>publishBusinessUnits(adminCtx(b),checker,{effectiveOn,changes:[{companyId:b.companyId,businessUnitId:unit}],reason:'Reviewed exact fictional company change'});
const runOf=async(batchId:string)=>(await owner.db.execute<{id:string}>(sql`select id from company_organisation_run where batch_id=${batchId}::uuid`))[0].id;
it('keeps legacy stored units while a change waits, confirms it, then re-tags exactly once through the native assignment owner',async()=>{
 const e=await hire('FictionalAlpha');await owner.db.update(schema.assignment).set({companyId:null}).where(eq(schema.assignment.employmentId,e.employmentId));
 const tag=()=>withTenant(adminCtx(b),tx=>employmentOrganisationTagsTx(tx,adminCtx(b),{employmentId:e.employmentId,asOf:today()}));
 expect((await tag()).status).toBe('legacy');const batchId=await request();expect((await tag()).status).toBe('legacy');
 expect(await decideBusinessUnitChange(checker,{batchId,approve:true,reason:'Reviewed exact fictional company change'})).toMatchObject({hrChecker:true,retag:'queued'});
 // Derived tags are right as soon as the change is confirmed; the background job aligns the stored assignment.
 expect(await tag()).toMatchObject({status:'ready',businessUnitId:unit,businessGroupId:b.companyId});
 await drainBusinessUnitRetag();
 const rows=await owner.db.select().from(schema.assignment).where(eq(schema.assignment.employmentId,e.employmentId));expect(rows.some(row=>!row.supersededAt&&row.validFrom===today()&&row.businessUnitId===unit)).toBe(true);
 // Another start of the same batch's re-tag (another job) changes nothing and records nothing twice.
 await startBusinessUnitRetag(adminCtx(b),batchId);await drainBusinessUnitRetag();
 expect(await owner.db.select().from(schema.assignment).where(eq(schema.assignment.employmentId,e.employmentId))).toEqual(rows);
 const [count]=await owner.db.execute<{count:number}>(sql`select count(*)::int count from employment_organisation_classification where employment_id=${e.employmentId}`);expect(count.count).toBe(1);
});
it('leaves ended and voided records\' intervals untouched and re-tags only employments working on the date',async()=>{
 const active=await hire('FictionalActive'),inactive=await hire('FictionalInactive');
 await terminateEmployment(adminCtx(b),{employmentId:inactive.employmentId,terminationDate:'2025-01-01',terminationType:'voluntary',terminationReason:'Fictional prior departure'});
 const voided=await hire('FictionalVoided');
 // Owner restore fixture: retain the complete0676 void aggregate, including the released original code.
 // A fictional attempt UUID is permitted here because the retained provenance column intentionally has no FK.
 await owner.db.update(schema.employment).set({voidedAt:new Date(),voidedBy:b.adminUserId,voidReason:'Fictional reverted-import record for the organisation report',voidedImportAttemptId:sql`gen_random_uuid()`,voidedEmployeeCode:sql`${schema.employment.employeeCode}`,employeeCode:null}).where(eq(schema.employment.id,voided.employmentId));
 const intervals=(employmentId:string)=>owner.db.select().from(schema.assignment).where(eq(schema.assignment.employmentId,employmentId));
 const before={inactive:await intervals(inactive.employmentId),voided:await intervals(voided.employmentId)};
 const {batchId}=await publish();
 const plan=await withTenant(adminCtx(b),tx=>tx.execute<{employment_id:string;effective_on:string}>(sql`select employment_id,effective_on::text from app.company_business_unit_retag_plan(${batchId}::uuid)`));
 expect([...plan]).toEqual([{employment_id:active.employmentId,effective_on:today()}]);
 expect(await intervals(inactive.employmentId)).toEqual(before.inactive);expect(await intervals(voided.employmentId)).toEqual(before.voided);
 expect((await intervals(active.employmentId)).some(row=>!row.supersededAt&&row.validFrom===today()&&row.businessUnitId===unit)).toBe(true);
});
it('honours future/historical dates and tenant-pins native ancestry without exposing private subtree enumeration',async()=>{
 const e=await hire('FictionalFuture');await publish('2090-01-01');
 const tags=async(asOf:string)=>withTenant(adminCtx(b),tx=>employmentOrganisationTagsTx(tx,adminCtx(b),{employmentId:e.employmentId,asOf}));
 expect((await tags(today())).status).toBe('legacy');expect((await tags('2090-01-01')).businessUnitId).toBe(unit);
 const [otherTenant]=await owner.db.insert(schema.tenant).values({name:'Other tenant',workosOrgId:'other-org-organisation'}).returning();const [other]=await owner.db.insert(schema.company).values({tenantId:otherTenant.id,legalName:'Secret tenant company'}).returning();
 const [proof]=await withTenant(adminCtx(b),tx=>tx.execute<{descendant:boolean}>(sql`select app.is_company_descendant(${other.id}::uuid,${other.id}::uuid) descendant`));expect(proof.descendant).toBe(false);
 await expect(withTenant(adminCtx(b),tx=>deriveCompanyOrganisationTx(tx,adminCtx(b),{companyId:other.id,asOf:today()}))).rejects.toThrow();
 await expect(withTenant(adminCtx(b),tx=>tx.execute(sql`select * from app.company_subtree(${b.companyId}::uuid)`))).rejects.toThrow();
});
it('shows dated organisation fields during an open Access writer and refuses stale maintenance scope',async({signal})=>{
 const employee=await hire('FictionalDerivedOrganisation');
 const effectiveOn='2090-01-01';
 await publish(effectiveOn);
 const [outside]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Outside organisation scope'}).returning();
 const userId=await createAppUser(b.tenantId,null,'hr_admin');
 await owner.db.update(schema.roleAssignment).set({companyId:b.companyId}).where(eq(schema.roleAssignment.appUserId,userId));
 const scoped:SessionContext={...adminCtx(b),userId,grants:[{role:'hr_admin',companyId:b.companyId}]};

 let announce!:(pid:number)=>void,release!:()=>void;
 const ready=new Promise<number>(resolve=>{announce=resolve;});
 const held=new Promise<void>(resolve=>{release=resolve;});
 signal.addEventListener('abort',release,{once:true});
 const holder=owner.withTenant(adminCtx(b),async tx=>{
  await lockAccessConfigurationWriteTx(tx,b.tenantId);
  const [backend]=await tx.execute<{pid:number}>(sql`select pg_backend_pid() as pid`);
  announce(backend.pid);
  await held;
 });
 let deadline:ReturnType<typeof setTimeout>|undefined;
 let reads:Promise<unknown>|undefined;
 try{
  const blocker=await Promise.race([ready,holder.then(()=>{throw Error('Access holder exited before the organisation witness');})]);
  const write=await withTenant(scoped,async tx=>{
   await tx.execute(sql`set local lock_timeout='300ms'`);
   await assertWorkforceCompanyTx(tx,scoped,b.companyId,'maintain');
  }).then(()=>null,(error:unknown)=>error);
  expect(pgSqlState(write)).toBe('55P03');

  const readyFields={companyId:b.companyId,asOf:effectiveOn,status:'ready',businessUnitId:unit,businessUnitName:'REVIEWED'};
  reads=Promise.all([
   derivedOrganisationForForm(scoped,{companyId:b.companyId,asOf:effectiveOn}),
   derivedOrganisationForForm(scoped,{employmentId:employee.employmentId,asOf:effectiveOn}),
   derivedOrganisationForForm(scoped,{employmentId:employee.employmentId}),
  ]);
  await expect(Promise.race([
   reads,new Promise<never>((_,reject)=>{deadline=setTimeout(()=>reject(Error('Organisation fields waited for Access')),3000);}),
  ])).resolves.toMatchObject([readyFields,readyFields,{companyId:b.companyId,asOf:'2024-01-01',status:'legacy'}]);
  const [lock]=await owner.db.execute<{held:boolean}>(sql`select exists(
   select 1 from pg_locks where pid=${blocker}::integer and locktype='advisory' and mode='ExclusiveLock' and granted
    and classid=((hashtextextended(${'access-configuration:'+b.tenantId},0)>>32)&4294967295)::oid
    and objid=(hashtextextended(${'access-configuration:'+b.tenantId},0)&4294967295)::oid and objsubid=1) as held`);
  expect(lock.held).toBe(true);
 }finally{
  clearTimeout(deadline);
  signal.removeEventListener('abort',release);
  release();
  await Promise.all([holder,reads?.catch(()=>{})]);
 }
 await expect(derivedOrganisationForForm(scoped,{companyId:outside.id,asOf:effectiveOn})).rejects.toBeInstanceOf(WorkforceAccessError);
 await owner.db.update(schema.roleAssignment).set({companyId:outside.id}).where(eq(schema.roleAssignment.appUserId,userId));
 await expect(derivedOrganisationForForm(scoped,{companyId:b.companyId,asOf:effectiveOn})).rejects.toBeInstanceOf(WorkforceAccessError);
 await expect(derivedOrganisationForForm(scoped,{employmentId:employee.employmentId,asOf:effectiveOn})).rejects.toBeInstanceOf(WorkforceAccessError);
});
it('never lets raw application SQL run the removed Group structure writers, publish a waiting change or mutate the parent directly',async()=>{
 await hire('FictionalNative');const batchId=await request(),id=await runOf(batchId);
 const removed=[sql`select app.prepare_company_organisation_run(${JSON.stringify({kind:'mapping',companyIds:[b.companyId],effectiveOn:today(),changes:[{companyId:b.companyId,businessUnitId:unit,parentCompanyId:null}]})}::jsonb)`,
  sql`select app.decide_company_organisation_run(${id}::uuid,'forged',true,'Forged fictional decision')`,sql`select app.process_company_organisation_run(${id}::uuid,500)`,
  sql`select app.begin_company_organisation_publication(${id}::uuid)`,sql`select * from app.company_organisation_projection_rows(${id}::uuid)`,sql`select app.finish_company_organisation_publication(${id}::uuid)`,
  sql`select app.company_organisation_options()`,sql`select app.company_organisation_run_view(${id}::uuid)`,sql`select app.company_organisation_run_report(${id}::uuid,0,10)`];
 for(const call of removed)expect(pgSqlState(await withTenant(adminCtx(b),tx=>tx.execute(call)).then(()=>null,(error:unknown)=>error))).toBe('42501');
 await expect(withTenant(adminCtx(b),tx=>tx.execute(sql`update company_organisation_run set state='published' where id=${id}::uuid`))).rejects.toThrow();
 await expect(withTenant(adminCtx(b),tx=>tx.execute(sql`insert into company_organisation_mapping(run_id,tenant_id,company_id,business_unit_id) values(${id}::uuid,${b.tenantId}::uuid,${b.companyId}::uuid,${unit}::uuid)`))).rejects.toThrow();
 const [run]=await owner.db.execute<{state:string;mapped:number}>(sql`select state,(select count(*)::int from company_organisation_mapping where run_id=${id}::uuid) mapped from company_organisation_run where id=${id}::uuid`);
 expect(run).toEqual({state:'prepared',mapped:0});
 await decideBusinessUnitChange(checker,{batchId,approve:true,reason:'Reviewed exact fictional company change'});
 const [parent]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'New standalone company'}).returning();
 await expect(withTenant(adminCtx(b),tx=>tx.update(schema.company).set({parentCompanyId:parent.id}).where(eq(schema.company.id,b.companyId)))).rejects.toThrow();
});
it('projects a future hire only from its existing hire interval',async()=>{
 const e=await hireEmployee(adminCtx(b),{person:{fullName:'Fictional Future Hire',primaryEmail:'future-hire@organisation.test'},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2030-04-01'});
 const source=await owner.db.select().from(schema.assignment).where(eq(schema.assignment.employmentId,e.employmentId));expect(source.some(row=>row.validFrom==='2030-04-01')).toBe(true);
 const {batchId}=await publish();
 const plan=await withTenant(adminCtx(b),tx=>tx.execute<{employment_id:string;effective_on:string}>(sql`select employment_id,effective_on::text from app.company_business_unit_retag_plan(${batchId}::uuid)`));
 expect([...plan]).toEqual([{employment_id:e.employmentId,effective_on:'2030-04-01'}]);const rows=await owner.db.select().from(schema.assignment).where(eq(schema.assignment.employmentId,e.employmentId));expect(rows.filter(row=>!row.supersededAt).every(row=>row.validFrom>='2030-04-01')).toBe(true);expect(rows.some(row=>!row.supersededAt&&row.businessUnitId===unit)).toBe(true);
});

it('rejects forged organisation evidence through the generic SECURITY DEFINER auth appender and consumes exact native permits',async()=>{
 await hire('FictionalAudit');const id=await runOf(await request());
 await expect(withTenant(adminCtx(b),tx=>tx.execute(sql`select app.append_auth_event(${b.tenantId}::uuid,'organisation-tag-run',${id}::uuid,'organisation-tag-run.published','user',${b.adminUserId}::uuid,'{}'::jsonb)`))).rejects.toThrow();
 await expect(withTenant(adminCtx(b),tx=>tx.execute(sql`select app.company_org_append_event(${b.tenantId}::uuid,'organisation-tag-run',${id}::uuid,'organisation-tag-run.published','user',${b.adminUserId}::uuid,'{}'::jsonb)`))).rejects.toThrow();
 const [proof]=await owner.db.execute<{permits:number;published:number}>(sql`select (select count(*)::int from company_organisation_audit_permit) permits,(select count(*)::int from domain_event where aggregate_id=${id}::uuid and event_type='organisation-tag-run.published') published`);expect(proof).toEqual({permits:0,published:0});
});
it('normalises raw backdated BU writes after activation while retaining recorded legacy corrections and publication prefixes',async()=>{
 const legacy={id:await globalUnit('RECORDED','Fictional recorded legacy unit')};
 const e=await hireEmployee(adminCtx(b),{person:{fullName:'Fictional Legacy Provenance',primaryEmail:'legacy-provenance@organisation.test'},companyId:b.companyId,departmentId:b.deptA,businessUnitId:legacy.id,employmentType:'full_time',hiredOn:'2024-01-01'});
 await publish();
 const rows=await owner.db.select().from(schema.assignment).where(eq(schema.assignment.employmentId,e.employmentId));
 const prefix=rows.find(row=>!row.supersededAt&&row.validFrom==='2024-01-01'&&row.validTo===today());expect(prefix?.businessUnitId).toBe(legacy.id);
 // Changing a recorded legacy row cannot author a different BU, even though its date is pre-activation.
 await withTenant(adminCtx(b),tx=>tx.update(schema.assignment).set({businessUnitId:unit}).where(eq(schema.assignment.id,prefix!.id)));
 const [unchanged]=await owner.db.select().from(schema.assignment).where(eq(schema.assignment.id,prefix!.id));expect(unchanged.businessUnitId).toBe(legacy.id);
 // Native correction/reversal pattern: supersede an actual historical source and insert its exact window.
 const restored=await withTenant(adminCtx(b),async tx=>{
  await tx.update(schema.assignment).set({supersededAt:new Date()}).where(eq(schema.assignment.id,prefix!.id));
  const [row]=await tx.insert(schema.assignment).values({tenantId:b.tenantId,employmentId:e.employmentId,companyId:prefix!.companyId,departmentId:prefix!.departmentId,employmentType:prefix!.employmentType,validFrom:prefix!.validFrom,validTo:prefix!.validTo,businessUnitId:unit}).returning();return row;
 });expect(restored.businessUnitId).toBe(legacy.id);
 // A genuinely new retroactive hire has no dated source and cannot submit a new historical BU.
 const retro=await hireEmployee(adminCtx(b),{person:{fullName:'Fictional New Retro Hire',primaryEmail:'new-retro@organisation.test'},companyId:b.companyId,departmentId:b.deptA,businessUnitId:legacy.id,employmentType:'full_time',hiredOn:'2023-01-01'});
 const [retroSource]=await owner.db.select().from(schema.assignment).where(eq(schema.assignment.employmentId,retro.employmentId));expect(retroSource.businessUnitId).toBeNull();
 await withTenant(adminCtx(b),tx=>tx.update(schema.assignment).set({businessUnitId:legacy.id}).where(eq(schema.assignment.id,retroSource.id)));
 expect((await owner.db.select().from(schema.assignment).where(eq(schema.assignment.id,retroSource.id)))[0].businessUnitId).toBeNull();
 // Raw INSERT also fails to introduce a value before the employment's only proven interval.
 const inserted=await withTenant(adminCtx(b),async tx=>{const [row]=await tx.insert(schema.assignment).values({tenantId:b.tenantId,employmentId:retro.employmentId,companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',validFrom:'2022-01-01',validTo:'2023-01-01',businessUnitId:legacy.id}).returning();return row;});expect(inserted.businessUnitId).toBeNull();
});

it('native company policies return zero rows for ordinary and missing-principal actors without opening the private parent projection',async()=>{
 const e=await hire('FictionalMemberPolicy'),member=await createAppUser(b.tenantId,e.personId,'employee');await publish();
 const contexts:SessionContext[]=[{...adminCtx(b),userId:member,personId:e.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]},{tenantId:b.tenantId,roles:['employee'],grants:[{role:'employee',companyId:null}]}];
 for(const ctx of contexts){
  expect(await withTenant(ctx,tx=>tx.delete(schema.company).where(eq(schema.company.id,b.companyId)).returning({id:schema.company.id}))).toEqual([]);
  expect(await withTenant(ctx,tx=>tx.update(schema.company).set({legalName:'Denied member update'}).where(eq(schema.company.id,b.companyId)).returning({id:schema.company.id}))).toEqual([]);
 }
 await expect(withTenant(contexts[1],tx=>tx.execute(sql`select app.company_organisation_current_parent(${b.companyId}::uuid)`))).rejects.toThrow();
});
it('keeps verified system owner tag writes working after publication and records system custody without granting human review authority',async()=>{
 const e=await hire('FictionalOwnerMovement');const future=todayInKualaLumpur(new Date(Date.now()+7*86400000));
 const {createMovementEvent}=await import('../core/movement');
 const {sweepDueMovements}=await import('../core/movement-apply');
 await createMovementEvent(adminCtx(b),{employmentId:e.employmentId,kind:'transfer',effectiveDate:future,departmentId:b.deptB,remarks:'Fictional previously admitted owner movement'});
 await publish();
 const system:SessionContext={...adminCtx(b),userId:undefined,personId:null,grants:[{role:'hr_admin',companyId:b.companyId}]};
 const read=sql`select app.employment_organisation_tags(${e.employmentId}::uuid,${today()}::date) as tags`;
 expect((await owner.withTenant(system,tx=>tx.execute<{tags:{status:string;businessUnitId:string}}>(read)))[0].tags).toMatchObject({status:'ready',businessUnitId:unit});
 await expect(withTenant(system,tx=>tx.execute(read))).rejects.toThrow();
 await expect(owner.withTenant(system,tx=>tx.execute(sql`select app.employment_organisation_tags(${e.employmentId}::uuid,null::date)`))).rejects.toThrow();
 await expect(owner.withTenant(system,tx=>tx.execute(sql`select app.record_employment_organisation_tags(${e.employmentId}::uuid,${b.companyId}::uuid,null::date,'movement')`))).rejects.toThrow();
 await expect(owner.withTenant(system,async tx=>{await tx.execute(sql`SET LOCAL ROLE ai_hr_app`);return tx.execute(read);})).rejects.toThrow();
 await expect(withTenant(system,tx=>tx.execute(sql`select app.record_employment_organisation_tags(${e.employmentId}::uuid,${b.companyId}::uuid,${future}::date,'movement')`))).rejects.toThrow();
 expect(await sweepDueMovements(system,{today:future},owner.withTenant)).toMatchObject({applied:1,failed:0});
 expect(await sweepDueMovements(system,{today:future},owner.withTenant)).toMatchObject({applied:0,failed:0});
 const classes=await owner.db.execute<{kind:string;actor:string|null;tags:{businessUnitId:string}}>(sql`select actor_kind as kind,actor_id as actor,tags from employment_organisation_classification where employment_id=${e.employmentId}::uuid and effective_on=${future}::date`);
 expect(classes).toEqual([{kind:'system',actor:null,tags:expect.objectContaining({businessUnitId:unit})}]);
 const events=await owner.db.execute<{kind:string;actor:string|null}>(sql`select actor_type::text as kind,actor_id as actor from domain_event where tenant_id=${b.tenantId}::uuid and subject_employment_id=${e.employmentId}::uuid and event_type='employment.organisation-tagged' and payload->>'effectiveOn'=${future}`);
 expect(events).toEqual([{kind:'system',actor:null}]);
 const other=await globalUnit('SYSTEM-OTHER','Fictional other unit'),batchId=await request(today(),other);
 await expect(owner.withTenant(system,tx=>tx.execute(sql`select app.request_company_business_unit(${JSON.stringify({lines:[{companyId:b.companyId,businessUnitId:other,effectiveOn:future}],reason:'System is never a doer',source:'single'})}::jsonb)`))).rejects.toThrow();
 await expect(owner.withTenant(system,tx=>tx.execute(sql`select app.decide_company_business_unit(${batchId}::uuid,true,'System is never a human checker')`))).rejects.toThrow();
 await expect(owner.withTenant(system,tx=>tx.execute(sql`select app.withdraw_company_business_unit(${batchId}::uuid,null)`))).rejects.toThrow();
 const [waiting]=await owner.db.execute<{state:string}>(sql`select state from company_organisation_run where batch_id=${batchId}::uuid`);expect(waiting.state).toBe('prepared');
});
it('tenant- and company-pins trusted no-login owner tag reads and rejects inconsistent user/system custody pairs',async()=>{
 const e=await hire('FictionalOwnerScope');await publish();
 const [other]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional ungranted owner company'}).returning();
 const system:SessionContext={...adminCtx(b),userId:undefined,personId:null,grants:[{role:'hr_admin',companyId:other.id}]};
 await expect(owner.withTenant(system,tx=>tx.execute(sql`select app.company_organisation_tags(${b.companyId}::uuid,${today()}::date)`))).rejects.toThrow();
 await expect(owner.withTenant(system,tx=>tx.execute(sql`select app.record_employment_organisation_tags(${e.employmentId}::uuid,${b.companyId}::uuid,${today()}::date,'movement')`))).rejects.toThrow();
 const [foreign]=await owner.db.insert(schema.tenant).values({workosOrgId:'fictional-owner-foreign-tenant',name:'Fictional foreign owner tenant'}).returning();
 await expect(owner.withTenant({...system,tenantId:foreign.id},tx=>tx.execute(sql`select app.company_organisation_tags(${b.companyId}::uuid,${today()}::date)`))).rejects.toThrow();
 for(const pair of [{kind:'user',actor:null},{kind:'system',actor:b.adminUserId}]){
  let failure:unknown;try{await owner.db.execute(sql`insert into employment_organisation_classification(tenant_id,employment_id,company_id,effective_on,mapping_version_id,tags,trigger,actor_kind,actor_id,idempotency_key) select tenant_id,employment_id,company_id,effective_on,mapping_version_id,tags,'movement',${pair.kind},${pair.actor}::uuid,idempotency_key||${':invalid-'+pair.kind} from employment_organisation_classification where employment_id=${e.employmentId}::uuid limit 1`);}catch(error){failure=error;}expect(pgSqlState(failure)).toBe('23514');
 }
});
