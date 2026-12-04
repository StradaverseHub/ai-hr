/**
 * Board bdaae643 — a company's Business Unit is owned by the Organization page (core/company-business-unit.ts,
 * migration 8230). The doer sends a change, a different login AND person checks it (an HR Admin of the companies or a
 * whole-group Group Rewards user), the confirmation publishes one dated mapping per company and the background re-tag
 * (core/company-business-unit-retag-job.ts) aligns the stored assignment Business Unit.
 *
 * Fictional data only.
 */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,beforeEach,expect,it} from 'vitest';
import {eq,sql} from 'drizzle-orm';
import {createBusinessUnit} from '../core/admin';
import {lockAccessConfigurationWriteTx} from '../core/access-configuration-lock';
import {enqueueBulkJobTx} from '../core/bulk-job';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {
 BusinessUnitChangeError,COMPANY_BUSINESS_UNIT_RETAG_JOB,businessUnitBatch,businessUnitHistory,businessUnitListFacts,businessUnitWaitingForMe,
 decideBusinessUnitChange,previewBusinessUnitLines,requestBusinessUnitChange,startBusinessUnitRetag,withdrawBusinessUnitChange,
} from '../core/company-business-unit';
import {companyBusinessUnitRetagJobHandler} from '../core/company-business-unit-retag-job';
import {hireEmployee} from '../core/org';
import {setLabelGlobal} from '../core/system-labels';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {pgSqlState} from '../lib/db-error';
import {todayInKualaLumpur} from '../lib/hr-date';
import {addCalendarDays} from '../lib/hr-date-calendar';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import {drainBusinessUnitRetag,publishBusinessUnits,publishLegacyGroupStructureMapping} from './helpers/company-business-unit-fixture';
import {observeStatements} from './helpers/statement-observer';

let b:Base,checker:SessionContext,unitA:string,unitB:string;
const today=()=>todayInKualaLumpur();
beforeAll(migrateTestDb,600_000);afterAll(closeAll);
beforeEach(async()=>{
 await resetDb();b=await seedBase();
 checker={...adminCtx(b),userId:await createAppUser(b.tenantId,null,'hr_admin')};
 unitA=await globalUnit('FIC-A','Fictional Unit Alpha');unitB=await globalUnit('FIC-B','Fictional Unit Beta');
});

async function globalUnit(code:string,name:string,base=b){const row=await createBusinessUnit(adminCtx(base),{companyId:base.companyId,code,name});await setLabelGlobal(adminCtx(base),{kind:'business_unit',labelId:row.id,isGlobal:true});return row.id;}
const hire=(name:string,companyId=b.companyId)=>hireEmployee(adminCtx(b),{person:{fullName:name,primaryEmail:randomUUID()+'@business-unit.test'},companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:'2024-01-01'});
const as=(userId:string,extra:Partial<SessionContext>={}):SessionContext=>({...adminCtx(b),userId,...extra});
const request=(doer:SessionContext,lines:{companyId:string;businessUnitId:string;effectiveOn:string}[],reason='Fictional Business Unit change')=>requestBusinessUnitChange(doer,{lines,reason,source:lines.length>1?'bulk':'single'});
const approve=(ctx:SessionContext,batchId:string)=>decideBusinessUnitChange(ctx,{batchId,approve:true,reason:'Checked the fictional change'});
async function refusedWith(work:Promise<unknown>){const error=await work.then(()=>null,(e:unknown)=>e);expect(error).toBeInstanceOf(BusinessUnitChangeError);return (error as BusinessUnitChangeError).code;}
const runs=(batchId:string)=>owner.client<{id:string;company_id:string;state:string;failure:string|null;closed_reason:string|null;retag_job_id:string|null}[]>`
 select id,company_id,state,failure,closed_reason,retag_job_id from company_organisation_run where batch_id=${batchId}::uuid order by company_id`;
const current=async(employmentId:string)=>(await owner.db.select().from(schema.assignment).where(eq(schema.assignment.employmentId,employmentId)))
 .filter(row=>!row.supersededAt).sort((x,y)=>x.validFrom.localeCompare(y.validFrom)).map(row=>({validFrom:row.validFrom,businessUnitId:row.businessUnitId}));
async function company(name:string,extra:{label?:string;archived?:boolean;parent?:string}={}){
 const [row]=await owner.client<{id:string}[]>`insert into company(tenant_id,legal_name,company_label,archived_at,parent_company_id)
  values(${b.tenantId}::uuid,${name},${extra.label??null},${extra.archived?new Date().toISOString():null}::timestamptz,${extra.parent??null}::uuid) returning id`;
 return row.id;
}

it('never lets the doer check their own change, not even from a second login of the same person',async()=>{
 const doerPerson=await hire('Fictional Doer');
 const doer=as(await createAppUser(b.tenantId,doerPerson.personId,'hr_admin')),second=as(await createAppUser(b.tenantId,doerPerson.personId,'hr_admin'));
 const batchId=await request(doer,[{companyId:b.companyId,businessUnitId:unitA,effectiveOn:today()}]);
 expect(await refusedWith(approve(doer,batchId))).toBe('samePerson');
 expect(await refusedWith(approve(second,batchId))).toBe('samePerson');
 // The banner and the bell: the checker sees it, the doer's second login does not.
 expect(await businessUnitWaitingForMe(second)).toEqual([]);
 expect((await businessUnitWaitingForMe(checker)).map(w=>w.batchId)).toEqual([batchId]);
 const notices=await owner.client<{recipient_user_id:string;link_path:string}[]>`select recipient_user_id::text,link_path from notification where tenant_id=${b.tenantId}::uuid and kind='business_unit_check'`;
 const recipients=notices.map(n=>n.recipient_user_id);
 expect(recipients).toContain(checker.userId);expect(recipients).toContain(b.adminUserId);
 expect(recipients).not.toContain(doer.userId);expect(recipients).not.toContain(second.userId);
 expect(new Set(notices.map(n=>n.link_path))).toEqual(new Set(['/admin/organization/business-unit-changes/'+batchId]));
 // The same company cannot get a second waiting change.
 expect((await previewBusinessUnitLines(doer,[{companyId:b.companyId,businessUnitId:unitB,effectiveOn:today()}]))[0].status).toBe('waiting');
 // Only the doer withdraws; sending back needs a reason.
 expect(await refusedWith(withdrawBusinessUnitChange(checker,{batchId}))).toBe('withdraw');
 expect(await refusedWith(decideBusinessUnitChange(checker,{batchId,approve:false,reason:''}))).toBe('sendBackReason');
 expect(await approve(checker,batchId)).toMatchObject({hrChecker:true,retag:'queued'});
 expect((await businessUnitHistory(checker,b.companyId))[0]).toMatchObject({state:'published',checkedAs:'hr_admin',effectiveOn:today()});
 // A later change the doer withdraws closes as withdrawn.
 const later=await request(doer,[{companyId:b.companyId,businessUnitId:unitB,effectiveOn:'2090-01-01'}]);
 expect(await withdrawBusinessUnitChange(doer,{batchId:later})).toBe(1);
 expect(await runs(later)).toMatchObject([{state:'closed',closed_reason:'withdrawn'}]);
 await drainBusinessUnitRetag();
});

const groupRole=async(name:string,role:'gr'|'ctro')=>{
 const hired=await hire(name);const userId=await createAppUser(b.tenantId,hired.personId,'employee');
 await owner.db.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision) values(${b.tenantId}::uuid,${userId}::uuid,${role},true,1)`);
 return as(userId,{roles:['employee'],grants:[{role:'employee',companyId:null}]});
};
const retagJob=(batchId:string)=>owner.client<{id:string;created_by:string;state:string}[]>`
 select j.id::text,j.created_by::text,j.state from bulk_job j join company_organisation_run r on r.retag_job_id=j.id where r.batch_id=${batchId}::uuid`;

it('lets a whole-group Group Rewards user check a change and queues the re-tag under the doer: employees are tagged with no HR click',async()=>{
 const employee=await hire('Fictional Tagged Employee');
 const gr=await groupRole('Fictional Group Rewards','gr'),ctro=await groupRole('Fictional CTRO','ctro');
 const batchId=await request(adminCtx(b),[{companyId:b.companyId,businessUnitId:unitA,effectiveOn:today()}]);
 // Only the whole-group Group Rewards role counts; another whole-group role does not.
 expect(await refusedWith(approve(ctro,batchId))).toBe('checker');
 expect(await approve(gr,batchId)).toMatchObject({hrChecker:false,retag:'queued'});
 // Queued in the confirming transaction, under the doer (the HR Admin who made the change), never the checker.
 const [job]=await retagJob(batchId);
 expect(job).toMatchObject({created_by:b.adminUserId,state:'queued'});
 const [captured]=await owner.client<{user_id:string}[]>`select context->>'userId' as user_id from bulk_job where id=${job.id}::uuid`;
 expect(captured.user_id).toBe(b.adminUserId);
 expect((await businessUnitListFacts(adminCtx(b),[b.companyId])).get(b.companyId)?.retag).toMatchObject({state:'running',batchId});
 // Group Rewards cannot write assignments; an HR Admin's Start is refused while the job is queued (no duplicate).
 expect(await refusedWith(startBusinessUnitRetag(gr,batchId))).toBe('retag');
 expect(await refusedWith(startBusinessUnitRetag(checker,batchId))).toBe('retagRunning');
 expect(await owner.client`select 1 from bulk_job where tenant_id=${b.tenantId}::uuid and kind='company_business_unit_retag'`).toHaveLength(1);
 await drainBusinessUnitRetag();
 expect((await current(employee.employmentId)).at(-1)).toEqual({validFrom:today(),businessUnitId:unitA});
 expect((await businessUnitListFacts(adminCtx(b),[b.companyId])).get(b.companyId)?.retag).toMatchObject({state:'done',batchId});
 expect((await businessUnitHistory(adminCtx(b),b.companyId))[0]).toMatchObject({state:'published',checkedAs:'group_rewards'});
});

it('releases a Group Rewards confirmation to owed when the doer lost workforce.maintain before the job prepared, for an HR Admin to start',async()=>{
 const employee=await hire('Fictional Owed Employee');
 const gr=await groupRole('Fictional Group Rewards Owed','gr');
 const batchId=await request(adminCtx(b),[{companyId:b.companyId,businessUnitId:unitA,effectiveOn:today()}]);
 expect(await approve(gr,batchId)).toMatchObject({retag:'queued'});
 const [job]=await retagJob(batchId);
 // The doer keeps their login and grants (the job's fence still holds) but no longer has workforce.maintain: the
 // capability is switched on and the doer carries an explicit denial.
 const capability=(on:boolean)=>owner.db.execute(on
  ?sql`update access_capability set supported=true,bindings='[{"owner":"business-unit-retag-fixture","operation":"read-write"}]'::jsonb where id='workforce.maintain'`
  :sql`update access_capability set supported=false,bindings='[]'::jsonb where id='workforce.maintain'`);
 await owner.db.execute(sql`insert into access_user_override(tenant_id,user_id,capability_id,effect) values(${b.tenantId}::uuid,${b.adminUserId}::uuid,'workforce.maintain','deny')`);
 await capability(true);
 try{await drainBusinessUnitRetag();}finally{await capability(false);}
 const [ended]=await owner.client<{state:string;steps_total:number}[]>`select state,steps_total from bulk_job where id=${job.id}::uuid`;
 expect(ended).toMatchObject({state:'completed',steps_total:0});
 expect(await runs(batchId)).toMatchObject([{state:'published',retag_job_id:null}]);
 expect((await current(employee.employmentId)).at(-1)?.businessUnitId).not.toBe(unitA);
 expect((await businessUnitListFacts(adminCtx(b),[b.companyId])).get(b.companyId)?.retag).toMatchObject({state:'owed',batchId});
 // An HR Admin starts it from the Organization page.
 await startBusinessUnitRetag(checker,batchId);await drainBusinessUnitRetag();
 expect((await current(employee.employmentId)).at(-1)).toEqual({validFrom:today(),businessUnitId:unitA});
 expect((await businessUnitListFacts(adminCtx(b),[b.companyId])).get(b.companyId)?.retag).toMatchObject({state:'done',batchId});
});

it('keeps a change waiting through ordinary HR edits and marks it out of date only for real conflicts',async()=>{
 await publishBusinessUnits(adminCtx(b),checker,{effectiveOn:'2024-01-01',changes:[{companyId:b.companyId,businessUnitId:unitA}]});
 // An unrelated employee edit never makes a waiting change out of date.
 const quiet=await request(adminCtx(b),[{companyId:b.companyId,businessUnitId:unitB,effectiveOn:'2030-01-01'}]);
 await hire('Fictional Unrelated Hire');
 expect((await approve(checker,quiet)).published).toHaveLength(1);
 await drainBusinessUnitRetag();
 // A competing published mapping on the date.
 const competing=await request(adminCtx(b),[{companyId:b.companyId,businessUnitId:unitA,effectiveOn:'2040-01-01'}]);
 const unitC=await globalUnit('FIC-C','Fictional Unit Gamma');
 await publishLegacyGroupStructureMapping({tenantId:b.tenantId,requestedBy:b.adminUserId,checkedBy:checker.userId!,effectiveOn:'2035-01-01',companyId:b.companyId,businessUnitId:unitC});
 expect(await approve(checker,competing)).toMatchObject({published:[],stale:[(await runs(competing))[0].id]});
 expect(await runs(competing)).toMatchObject([{state:'stale',failure:'Business Unit changed since request'}]);
 // The chosen Business Unit is archived.
 const archived=await request(adminCtx(b),[{companyId:b.companyId,businessUnitId:unitB,effectiveOn:'2045-01-01'}]);
 await owner.db.update(schema.businessUnit).set({archivedAt:new Date()}).where(eq(schema.businessUnit.id,unitB));
 expect((await approve(checker,archived)).stale).toHaveLength(1);
 expect(await runs(archived)).toMatchObject([{state:'stale',failure:'Business Unit archived'}]);
 // The doer lost HR administration.
 const doer=as(await createAppUser(b.tenantId,null,'hr_admin'));
 const lost=await request(doer,[{companyId:b.companyId,businessUnitId:unitA,effectiveOn:'2050-01-01'}]);
 await owner.db.delete(schema.roleAssignment).where(eq(schema.roleAssignment.appUserId,doer.userId!));
 expect((await approve(checker,lost)).stale).toHaveLength(1);
 expect(await runs(lost)).toMatchObject([{state:'stale',failure:'The person who made the change is no longer authorised'}]);
 await drainBusinessUnitRetag();
});

it('before Business Units are switched on, one out-of-date line makes the whole first change out of date',async()=>{
 const other=await company('Fictional Second Sdn Bhd');
 const own=await createBusinessUnit(adminCtx(b),{companyId:other,code:'FIC-OWN',name:'Fictional Own Unit'});
 const batchId=await request(adminCtx(b),[{companyId:b.companyId,businessUnitId:unitA,effectiveOn:today()},{companyId:other,businessUnitId:own.id,effectiveOn:today()}]);
 await owner.db.update(schema.businessUnit).set({archivedAt:new Date()}).where(eq(schema.businessUnit.id,own.id));
 expect(await approve(checker,batchId)).toMatchObject({published:[],retag:'none'});
 const states=await runs(batchId);
 expect(states.map(r=>r.state)).toEqual(['stale','stale']);
 expect(states.find(r=>r.company_id===b.companyId)?.failure).toBe('Another company in this first change went out of date');
 expect(states.find(r=>r.company_id===other)?.failure).toBe('Business Unit archived');
 expect((await owner.client<{n:number}[]>`select count(*)::int n from company_organisation_mapping where tenant_id=${b.tenantId}::uuid`)[0].n).toBe(0);
});

it('splits assignments at a future change, keeps superseded history and shows the next Business Unit',async()=>{
 const e=await hire('Fictional Future Split');
 await publishBusinessUnits(adminCtx(b),checker,{effectiveOn:'2024-06-01',changes:[{companyId:b.companyId,businessUnitId:unitA}]});
 await publishBusinessUnits(adminCtx(b),checker,{effectiveOn:'2090-01-01',changes:[{companyId:b.companyId,businessUnitId:unitB}]});
 expect(await current(e.employmentId)).toEqual([{validFrom:'2024-01-01',businessUnitId:null},{validFrom:'2024-06-01',businessUnitId:unitA},{validFrom:'2090-01-01',businessUnitId:unitB}]);
 const superseded=(await owner.db.select().from(schema.assignment).where(eq(schema.assignment.employmentId,e.employmentId))).filter(row=>row.supersededAt);
 expect(superseded.length).toBeGreaterThan(0);
 expect((await businessUnitListFacts(adminCtx(b),[b.companyId])).get(b.companyId)).toMatchObject({businessUnitId:unitA,businessUnitName:'Fictional Unit Alpha',nextBusinessUnitName:'Fictional Unit Beta',nextEffectiveOn:'2090-01-01',managed:true});
 expect((await businessUnitHistory(adminCtx(b),b.companyId)).map(h=>[h.effectiveOn,h.upcoming])).toEqual([['2090-01-01',true],['2024-06-01',false]]);
});

it('bounds a backdated change by the next dated change',async()=>{
 const e=await hire('Fictional Backdated');
 const back=addCalendarDays(today(),-10);
 await publishBusinessUnits(adminCtx(b),checker,{effectiveOn:today(),changes:[{companyId:b.companyId,businessUnitId:unitA}]});
 await publishBusinessUnits(adminCtx(b),checker,{effectiveOn:back,changes:[{companyId:b.companyId,businessUnitId:unitB}]});
 expect(await current(e.employmentId)).toEqual([{validFrom:'2024-01-01',businessUnitId:null},{validFrom:back,businessUnitId:unitB},{validFrom:today(),businessUnitId:unitA}]);
 expect((await businessUnitListFacts(adminCtx(b),[b.companyId])).get(b.companyId)?.businessUnitId).toBe(unitA);
});

it('re-tags 1,200 employments in bounded chunks and a second run of the same batch changes nothing',async()=>{
 await owner.client.unsafe(`with p as (insert into person(tenant_id,full_name,primary_email)
   select $1::uuid,'Fictional BU '||lpad(g::text,4,'0'),'bu-scale-'||g||'@example.test' from generate_series(1,1200) g returning id),
  n as (select id,row_number() over (order by id) k from p),
  e as (insert into employment(tenant_id,person_id,company_id,employee_code,hired_on)
   select $1::uuid,n.id,$2::uuid,'BU'||lpad(n.k::text,5,'0'),'2020-01-06' from n returning id)
  insert into assignment(tenant_id,employment_id,company_id,department_id,employment_type,valid_from)
  select $1::uuid,e.id,$2::uuid,$3::uuid,'full_time'::employment_type,'2020-01-06'::date from e`,[b.tenantId,b.companyId,b.deptA]);
 const {batchId}=await publishBusinessUnits(adminCtx(b),checker,{effectiveOn:today(),changes:[{companyId:b.companyId,businessUnitId:unitA}],retag:false});
 const [run]=await runs(batchId);expect(run.retag_job_id).toBeTruthy();
 const job=()=>owner.client<{state:string;steps_done:number;steps_total:number;counters:Record<string,number>}[]>`select state,steps_done,steps_total,counters from bulk_job where id=${run.retag_job_id}::uuid`.then(r=>r[0]);
 let last=0,largest=0,state='queued';
 for(let tick=0;tick<1000&&!['completed','failed','cancelled'].includes(state);tick++){
  const worked=await runBulkJobTick(owner.client,{handlers:[companyBusinessUnitRetagJobHandler]});
  const row=await job();largest=Math.max(largest,row.steps_done-last);last=row.steps_done;state=row.state;
  if(!worked)await new Promise(resolve=>setTimeout(resolve,20));
 }
 const done=await job();
 expect(done).toMatchObject({state:'completed',steps_done:1200,steps_total:1200});
 expect(Number(done.counters.changed)).toBe(1200);
 expect(largest).toBeGreaterThan(0);expect(largest).toBeLessThanOrEqual(25);
 expect((await businessUnitListFacts(adminCtx(b),[b.companyId])).get(b.companyId)?.retag).toEqual({state:'done',done:1200,total:1200,batchId});
 // A fresh job for the same batch (another operation key) finds every employment already aligned.
 const [assignments]=await owner.client<{n:number}[]>`select count(*)::int n from assignment where tenant_id=${b.tenantId}::uuid`;
 const {row}=await withTenant(adminCtx(b),tx=>enqueueBulkJobTx(tx,adminCtx(b),{kind:COMPANY_BUSINESS_UNIT_RETAG_JOB,operationKey:randomUUID(),companyIds:[b.companyId],input:{batchId}}));
 await drainBusinessUnitRetag();
 const [again]=await owner.client<{state:string;counters:Record<string,number>}[]>`select state,counters from bulk_job where id=${row.id}::uuid`;
 expect(again.state).toBe('completed');expect(Number(again.counters.unchanged)).toBe(1200);expect(Number(again.counters.changed??0)).toBe(0);
 expect((await owner.client<{n:number}[]>`select count(*)::int n from assignment where tenant_id=${b.tenantId}::uuid`)[0].n).toBe(assignments.n);
},600_000);

it('requires the first change to cover every active legal-entity company on one date, then allows single changes',async()=>{
 const second=await company('Fictional Footprint Two');
 await company('Fictional Archived Company',{archived:true});
 const testEntity=await company('Fictional Test Entity');
 await owner.client`insert into company_registration_classification(company_id,tenant_id,entity_kind,is_test_entity,revision,changed_by) values(${testEntity}::uuid,${b.tenantId}::uuid,'legal_entity',true,1,${b.adminUserId}::uuid)`;
 expect(await refusedWith(request(adminCtx(b),[{companyId:b.companyId,businessUnitId:unitA,effectiveOn:today()}]))).toBe('footprint');
 expect(await refusedWith(request(adminCtx(b),[{companyId:b.companyId,businessUnitId:unitA,effectiveOn:today()},{companyId:second,businessUnitId:unitA,effectiveOn:'2090-01-01'}]))).toBe('oneDate');
 // Archived and test-entity companies are not part of the footprint.
 const {decision}=await publishBusinessUnits(adminCtx(b),checker,{effectiveOn:today(),changes:[{companyId:b.companyId,businessUnitId:unitA},{companyId:second,businessUnitId:unitA}]});
 expect(decision.published).toHaveLength(2);
 const single=await publishBusinessUnits(adminCtx(b),checker,{effectiveOn:'2090-01-01',changes:[{companyId:second,businessUnitId:unitB}]});
 expect(single.decision.published).toHaveLength(1);
});

it('sends the published event to the Review Plans outbox no earlier than the effective date',async()=>{
 const {batchId,decision}=await publishBusinessUnits(adminCtx(b),checker,{effectiveOn:'2090-01-01',changes:[{companyId:b.companyId,businessUnitId:unitA}]});
 const [event]=await owner.client<{id:string;payload:Record<string,unknown>;actor_id:string}[]>`select id,payload,actor_id::text from domain_event where aggregate_id=${decision.published[0]}::uuid and event_type='organisation-tag-run.published'`;
 expect(Object.keys(event.payload).sort()).toEqual(['afterBusinessUnitId','batchId','beforeBusinessUnitId','checkedBy','companyId','counts','digest','effectiveOn','kind','reason']);
 expect(event.payload).toMatchObject({kind:'business_unit',batchId,companyId:b.companyId,afterBusinessUnitId:unitA,beforeBusinessUnitId:null,checkedBy:checker.userId,effectiveOn:'2090-01-01'});
 expect(event.actor_id).toBe(checker.userId);
 const [outbox]=await owner.client<{due:boolean}[]>`select not_before>=('2090-01-01'::date::timestamp at time zone 'Asia/Kuala_Lumpur') as due from app.reward_review_plan_company_outbox where event_id=${event.id}::uuid`;
 expect(outbox.due).toBe(true);
});

it('closes the removed page\'s open proposals as a dry-run-first owner data step, leaving history and Organization page changes',async()=>{
 const published=await publishLegacyGroupStructureMapping({tenantId:b.tenantId,requestedBy:b.adminUserId,checkedBy:checker.userId!,effectiveOn:'2024-01-01',companyId:b.companyId,businessUnitId:null});
 const open:string[]=[];
 for(const state of ['prepared','approved','staging','stale']){
  const [row]=await owner.client<{id:string}[]>`insert into company_organisation_run(tenant_id,kind,effective_on,state,company_ids,authority_company_ids,mapping,source_epoch,digest,requested_by)
   values(${b.tenantId}::uuid,'mapping','2030-01-01',${state},${[b.companyId]}::uuid[],${[b.companyId]}::uuid[],'{}'::jsonb,0,${'fictional-open-'+state},${b.adminUserId}::uuid) returning id`;
  open.push(row.id);
 }
 const waiting=await request(adminCtx(b),[{companyId:b.companyId,businessUnitId:unitA,effectiveOn:'2030-01-01'}]);
 const step=(apply:boolean)=>owner.client<{r:{open:Record<string,number>;closed:number;apply:boolean}}[]>`select app.company_organisation_close_open_runs(${b.tenantId}::uuid,${apply}) as r`.then(rows=>rows[0].r);
 const states=()=>owner.client<{id:string;state:string;closed_reason:string|null}[]>`select id,state,closed_reason from company_organisation_run where tenant_id=${b.tenantId}::uuid and id=any(${[...open,published]}::uuid[]) order by id`;
 const before=await states();
 expect(await step(false)).toMatchObject({apply:false,closed:0,open:{prepared:1,approved:1,staging:1,stale:1}});
 expect(await states()).toEqual(before);
 expect(await step(true)).toMatchObject({apply:true,closed:4});
 const after=await states();
 expect(after.filter(r=>open.includes(r.id)).every(r=>r.state==='closed'&&r.closed_reason==='page-removed')).toBe(true);
 expect(after.find(r=>r.id===published)?.state).toBe('published');
 expect((await runs(waiting))[0].state).toBe('prepared');
 const events=await owner.client<{actor_type:string;actor_id:string|null}[]>`select actor_type::text,actor_id::text from domain_event where tenant_id=${b.tenantId}::uuid and event_type='organisation-tag-run.closed'`;
 expect(events).toHaveLength(4);expect(events.every(e=>e.actor_type==='system'&&e.actor_id===null)).toBe(true);
 expect(await step(true)).toMatchObject({closed:0});
 const refused=await withTenant(adminCtx(b),tx=>tx.execute(sql`select app.company_organisation_close_open_runs(${b.tenantId}::uuid,true)`)).then(()=>null,(e:unknown)=>e);
 expect(pgSqlState(refused)).toBe('42501');
});

it('copies the existing parent into the mapping so company ancestry never changes',async()=>{
 const child=await company('Fictional Child Company',{parent:b.companyId});
 const descendant=async()=>(await withTenant(adminCtx(b),tx=>tx.execute<{d:boolean}>(sql`select app.is_company_descendant(${child}::uuid,${b.companyId}::uuid) d`)))[0].d;
 expect(await descendant()).toBe(true);
 const {decision}=await publishBusinessUnits(adminCtx(b),checker,{effectiveOn:today(),changes:[{companyId:b.companyId,businessUnitId:unitA},{companyId:child,businessUnitId:unitB}]});
 const [mapping]=await owner.client<{parent_company_id:string|null}[]>`select parent_company_id::text from company_organisation_mapping where run_id=any(${decision.published}::uuid[]) and company_id=${child}::uuid`;
 expect(mapping.parent_company_id).toBe(b.companyId);
 expect(await descendant()).toBe(true);
 const [physical]=await owner.client<{parent_company_id:string|null}[]>`select parent_company_id::text from company where id=${child}::uuid`;
 expect(physical.parent_company_id).toBe(b.companyId);
});

it('never shows or acts on another tenant\'s change',async()=>{
 const batchId=await request(adminCtx(b),[{companyId:b.companyId,businessUnitId:unitA,effectiveOn:today()}]);
 const foreignBase=await seedBase();const foreign=adminCtx(foreignBase);
 expect((await previewBusinessUnitLines(foreign,[{companyId:b.companyId,businessUnitId:unitA,effectiveOn:today()}]))[0].status).toBe('unknown-company');
 expect(await businessUnitBatch(foreign,batchId)).toBeNull();
 expect(await refusedWith(approve(foreign,batchId))).toBe('notWaiting');
 expect(await refusedWith(withdrawBusinessUnitChange(foreign,{batchId}))).toBe('withdraw');
 await expect(businessUnitHistory(foreign,b.companyId)).rejects.toThrow();
 expect((await businessUnitListFacts(foreign,[b.companyId])).size).toBe(0);
 expect(await businessUnitWaitingForMe(foreign)).toEqual([]);
 expect(await runs(batchId)).toMatchObject([{state:'prepared'}]);
});

it('reads list facts and previews in a constant number of statements however many companies are listed',async()=>{
 const many=(await owner.client<{id:string}[]>`insert into company(tenant_id,legal_name) select ${b.tenantId}::uuid,'Fictional Listed '||g from generate_series(1,29) g returning id`).map(r=>r.id);
 const all=[b.companyId,...many];expect(all).toHaveLength(30);
 const one=await observeStatements(()=>businessUnitListFacts(adminCtx(b),[b.companyId]));
 const thirty=await observeStatements(()=>businessUnitListFacts(adminCtx(b),all));
 expect(one.result.size).toBe(1);expect(thirty.result.size).toBe(30);
 expect(thirty.statements.length).toBe(one.statements.length);
 const line=(companyId:string)=>({companyId,businessUnitId:unitA,effectiveOn:today()});
 const previewOne=await observeStatements(()=>previewBusinessUnitLines(adminCtx(b),[line(b.companyId)]));
 const previewThirty=await observeStatements(()=>previewBusinessUnitLines(adminCtx(b),all.map(line)));
 expect(previewThirty.result).toHaveLength(30);expect(previewThirty.result.every(l=>l.status==='change')).toBe(true);
 expect(previewThirty.statements.length).toBe(previewOne.statements.length);
});

it('previews every kind of bad line as a status without writing anything',async()=>{
 const [c1,c2,c3,c4,c5]=await Promise.all(['One','Two','Three','Four','Five'].map(n=>company('Fictional Preview '+n)));
 await company('Fictional Duplicate Label A',{label:'DUP'});await company('Fictional Duplicate Label B',{label:'DUP'});
 const ownUnit=await createBusinessUnit(adminCtx(b),{companyId:c1,code:'FIC-C1',name:'Fictional C1 Own Unit'});
 const lines=await previewBusinessUnitLines(adminCtx(b),[
  {companyId:c1,businessUnitId:unitA,effectiveOn:today()},
  {companyId:randomUUID(),businessUnitId:unitA,effectiveOn:today()},
  {companyCode:'dup',businessUnitId:unitA,effectiveOn:today()},
  {companyId:c3,businessUnitId:unitA,effectiveOn:'2026-02-30'},
  {companyId:c2,businessUnitId:unitA,effectiveOn:today()},
  {companyId:c2,businessUnitId:unitB,effectiveOn:today()},
  {companyId:c4,businessUnitId:randomUUID(),effectiveOn:today()},
  {companyId:c5,businessUnitId:ownUnit.id,effectiveOn:today()},
 ]);
 expect(lines.map(l=>l.status)).toEqual(['change','unknown-company','ambiguous-company','invalid-date','duplicate-company','duplicate-company','unknown-business-unit','not-available']);
 expect((await owner.client<{n:number}[]>`select count(*)::int n from company_organisation_run where tenant_id=${b.tenantId}::uuid`)[0].n).toBe(0);
});

it('reads list facts while an Access configuration writer holds its lock',async({signal})=>{
 await publishBusinessUnits(adminCtx(b),checker,{effectiveOn:today(),changes:[{companyId:b.companyId,businessUnitId:unitA}]});
 let announce!:()=>void,release!:()=>void;
 const ready=new Promise<void>(resolve=>{announce=resolve;}),held=new Promise<void>(resolve=>{release=resolve;});
 signal.addEventListener('abort',()=>release(),{once:true});
 const holder=owner.withTenant(adminCtx(b),async tx=>{await lockAccessConfigurationWriteTx(tx,b.tenantId);announce();await held;});
 let deadline:ReturnType<typeof setTimeout>|undefined;
 try{
  await Promise.race([ready,holder.then(()=>{throw Error('Access holder exited early');})]);
  await expect(Promise.race([
   businessUnitListFacts(adminCtx(b),[b.companyId]).then(facts=>facts.get(b.companyId)?.businessUnitId),
   new Promise<never>((_,reject)=>{deadline=setTimeout(()=>reject(Error('Business Unit facts waited for Access')),3000);}),
  ])).resolves.toBe(unitA);
 }finally{clearTimeout(deadline);release();await holder;}
});
