/** Migration 8490 — Rewards never takes a VOIDED employment into a review, on a real database with fictional people.
 *
 * A voided employment (ADR-0157, migration 0676) was created in error by an employee import and reverted. It keeps its
 * hire date, company, live assignment and live pay. Before 8490 the owner definers that build a review's people
 * (employment_rls does not bind them) took every voided employment of the review's company and Business Unit, with its
 * pay, into eligible payroll and both pools:
 *  - the review creator (app.reward_config_create_planned_unit): company B's review is created after one of its two
 *    people was voided, and must hold only the other;
 *  - the roster of the nightly sync, the per-review refresh and the 31 December correction (app.reward_source_roster):
 *    after company A's review is prepared, a new person is hired and voided (a reverted import) and must not join it.
 *    One of A's own people is voided too (the void routines refuse that while a review entry references the
 *    employment; the owner does it here) and is marked left; the other is untouched.
 *  - the uploaded-awards roster and bound creator read employment as ai_hr_reward_setup_reader, whose policy now hides
 *    voided rows.
 * All names are invented; no pay value is asserted or printed. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {eq} from 'drizzle-orm';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {rewardDataSyncJobHandler} from '../packs/rewards/data-sync-job';
import {todayInKualaLumpur} from '../lib/hr-date';
import {createPreparingRewardUnit} from './rewards-setup-fixture';
import {closeAll,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';

const today=todayInKualaLumpur(),year=Number(today.slice(0,4));
let b:Base;
const units={A:'',B:''},staff:{A:string[];B:string[]}={A:[],B:[]};let joiner='';

async function admit():Promise<string|null>{
 return owner.client.begin(async tx=>{await tx`select set_config('app.user_id','',true)`;
  return (await tx<{id:string|null}[]>`select app.reward_data_sync_admit(${`${today}T02:30:00+08:00`}::timestamptz) as id`)[0].id;});
}
async function finish(job:string){
 for(let n=0;n<200;n++){
  const [row]=await owner.client<{state:string;error:string|null}[]>`select state,error from bulk_job where id=${job}::uuid`;
  if(row.state==='failed')throw new Error(`Rewards data sync failed: ${row.error}`);
  if(row.state==='completed')return;
  if(!await runBulkJobTick(owner.client,{handlers:[rewardDataSyncJobHandler]}))await new Promise(resolve=>setTimeout(resolve,20));
 }
 throw new Error('Rewards data sync did not finish');
}
const entries=async(unitId:string)=>owner.client<{employment_id:string;source:Record<string,unknown>}[]>`select employment_id::text,source from reward_entry where unit_id=${unitId}::uuid order by employment_id`;
/** As an employee-import revert does it: final, with the employee code moved aside so the ID can be imported again. */
const voidEmployment=(id:string)=>owner.client`update employment set voided_at=now(),voided_by=${b.adminUserId}::uuid,void_reason='Fictional reverted import',
 voided_import_attempt_id=${randomUUID()}::uuid,voided_employee_code=employee_code,employee_code=null where id=${id}::uuid`;

beforeAll(async()=>{
 await migrateTestDb();await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');
 const admin=await entitledCtx(b);
 const [g12]=await owner.db.insert(schema.jobGrade).values({tenantId:b.tenantId,code:'12',name:'Fictional grade 12'}).returning();
 const companies:Record<'A'|'B',{companyId:string;departmentId:string;businessUnitId:string}>={} as never;
 for(const key of ['A','B'] as const){
  let companyId=b.companyId,departmentId=b.deptA;
  if(key==='B'){const [c]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Void Company B'}).returning();companyId=c.id;
   const [d]=await owner.db.insert(schema.department).values({tenantId:b.tenantId,companyId,name:'Fictional void department B'}).returning();departmentId=d.id;}
  else await owner.db.update(schema.company).set({legalName:'Fictional Void Company A'}).where(eq(schema.company.id,companyId));
  const [bu]=await owner.db.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId,code:`VOID-${key}`,name:`Fictional void unit ${key}`,label:`Fictional void unit ${key}`}).returning();
  companies[key]={companyId,departmentId,businessUnitId:bu.id};
 }
 const hire=async(key:'A'|'B',label:string)=>{
  const c=companies[key];
  const h=await hireEmployee(admin,{person:{fullName:`Fictional void employee ${label}`,primaryEmail:`${randomUUID()}@reward-void.test`},companyId:c.companyId,departmentId:c.departmentId,businessUnitId:c.businessUnitId,
   employmentType:'full_time',hiredOn:`${year-2}-01-01`});
  await owner.db.update(schema.employment).set({gradeId:g12.id,confirmationDate:`${year-2}-04-01`}).where(eq(schema.employment.id,h.employmentId));
  await setCompensation(admin,{employmentId:h.employmentId,basicSalary:5000,effectiveFrom:`${year-2}-01-01`});
  return h.employmentId;
 };
 for(const key of ['A','B'] as const)for(let i=0;i<2;i++)staff[key].push(await hire(key,`${key}${i}`));
 // Company B's second person is voided (a reverted import) before its review is created.
 await voidEmployment(staff.B[1]);
 const targets=(['A','B'] as const).map(k=>({companyId:companies[k].companyId,businessUnitId:companies[k].businessUnitId}));
 units.A=await createPreparingRewardUnit(admin,{name:`Fictional Void Cycle ${year}`,year,companyId:companies.A.companyId,businessUnitId:companies.A.businessUnitId,snapshotDate:today},undefined,targets);
 const [a]=await owner.db.select({version:schema.rewardUnit.policyGroupVersionId}).from(schema.rewardUnit).where(eq(schema.rewardUnit.id,units.A));
 units.B=await createPreparingRewardUnit(admin,{name:`Fictional Void Cycle ${year}`,year,companyId:companies.B.companyId,businessUnitId:companies.B.businessUnitId,snapshotDate:today,sharedPolicyVersionId:a.version!});
 // Employee Core after A's review was prepared: a person imported in error into company A (hired, then voided by the
 // revert), and one of A's own people voided too.
 joiner=await hire('A','reverted joiner');
 await voidEmployment(joiner);
 await voidEmployment(staff.A[1]);
},600_000);
afterAll(closeAll);

describe('Rewards and voided employments (8490)',()=>{
 it('fixture: the voided rows keep their company, live assignment and live pay, as on staging',async()=>{
  const ids=[joiner,staff.A[1],staff.B[1]];
  const rows=await owner.client<{voided:boolean;terminated:boolean;assignment:boolean;pay:boolean}[]>`
   select e.voided_at is not null as voided,e.terminated_on is not null as terminated,
    exists(select 1 from assignment a where a.employment_id=e.id and a.superseded_at is null and a.valid_to is null) as assignment,
    exists(select 1 from compensation c where c.employment_id=e.id and c.superseded_at is null) as pay
   from employment e where e.id=any(${ids}::uuid[])`;
  expect(rows.length).toBe(3);
  for(const r of rows)expect(r).toEqual({voided:true,terminated:false,assignment:true,pay:true});
 });

 it('creates a review without the voided person',async()=>{
  expect((await entries(units.B)).map(e=>e.employment_id)).toEqual([staff.B[0]]);
 });

 it('leaves a voided joiner out of the roster and marks a voided reviewee as left; the other person is untouched',async()=>{
  const before=await entries(units.A);
  expect(before.map(e=>e.employment_id).sort()).toEqual(staff.A.slice().sort());
  const job=await admit();expect(job).toBeTruthy();
  await finish(job!);
  const after=await entries(units.A);
  expect(after.map(e=>e.employment_id),'the voided joiner never joins the review').not.toContain(joiner);
  expect(after.map(e=>e.employment_id).sort()).toEqual(staff.A.slice().sort());
  expect(after.find(e=>e.employment_id===staff.A[1])!.source.leftOn,'a voided reviewee leaves the review').toBeTruthy();
  const kept=after.find(e=>e.employment_id===staff.A[0])!.source;
  expect(kept).toEqual(before.find(e=>e.employment_id===staff.A[0])!.source);
  const [update]=await owner.client<{counts:Record<string,number>}[]>`select u.counts from reward_unit_data_update u join reward_data_sync_run r on r.id=u.run_id where r.job_id=${job}::uuid and u.unit_id=${units.A}::uuid`;
  expect(update.counts.joined??0).toBe(0);
  expect(update.counts.left).toBe(1);
  // Company B's review is unchanged by the night: its voided person stays out.
  expect((await entries(units.B)).map(e=>e.employment_id)).toEqual([staff.B[0]]);
 },300_000);

 it('installs the filters: the roster, the creator, and the setup reader policy',async()=>{
  const [roster]=await owner.client<{src:string}[]>`select prosrc as src from pg_proc where oid='app.reward_source_roster(uuid,date)'::regprocedure`;
  for(const term of ['e.voided_at IS NULL','manager.voided_at IS NULL','subject.voided_at IS NULL'])expect(roster.src).toContain(term);
  const [creator]=await owner.client<{n:number}[]>`select (length(prosrc)-length(replace(prosrc,'e.voided_at IS NULL','')))/length('e.voided_at IS NULL') as n from pg_proc where oid='app.reward_config_create_planned_unit(uuid,uuid,uuid)'::regprocedure`;
  expect(creator.n).toBe(3);
  const [policy]=await owner.client<{qual:string}[]>`select pg_get_expr(polqual,polrelid) as qual from pg_policy where polrelid='public.employment'::regclass and polname='reward_setup_employment_source'`;
  expect(policy.qual).toContain('voided_at IS NULL');
 });
});
