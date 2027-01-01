/** OneHR's AI reading of a team member worked out ahead: the switch, the queue, the timer and who can read what. Invented people and replies. */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {randomUUID} from 'node:crypto';
import {and,eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
const hooks=vi.hoisted(()=>({review:'approved' as 'approved'|'pending',rule:''}));
vi.mock('../lib/ai/provider-data-reviews',async importActual=>{const actual=await importActual<typeof import('../lib/ai/provider-data-reviews')>();return{...actual,providerDataReviewStatus:()=>hooks.review};});
vi.mock('../packs/performance/onehr/insight-prompt',async importActual=>{const actual=await importActual<typeof import('../packs/performance/onehr/insight-prompt')>();return{...actual,performanceInsightInstruction:(calibrator:boolean)=>actual.performanceInsightInstruction(calibrator)+hooks.rule};});
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import * as perf from '../packs/performance/service';
import {defaultPolicy,frameworkFor} from '../packs/performance/onehr/model';
import framework from '../packs/performance/onehr/framework.json';
import {anthropicAdapter} from '../lib/ai/providers/anthropic';
import {stubOperatorAiAccount} from './helpers/operator-ai-account';
import {todayInKualaLumpur} from '../lib/hr-date';
import {hireEmployee,setReportingLine} from '../core/org';
import {createJobGrade} from '../core/admin';
import {closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {getAssessmentPerformanceInsight} from '../packs/performance/onehr/insight-service';
import {runReadAhead,type ReadAheadOptions} from '../packs/performance/onehr/read-ahead';
import {AiAllowanceError} from '../lib/ai/types';
let b:Base,a:SessionContext,self:SessionContext,mgr:SessionContext,subject:{personId:string;employmentId:string},manager:{personId:string;employmentId:string},reviewId:string,kpiId:string;
const year=Number(todayInKualaLumpur().slice(0,4));
const runs=()=>owner.db.select().from(schema.aiModelRun).where(eq(schema.aiModelRun.tenantId,b.tenantId));
const view=async(ctx=self)=>{const v=await perf.getOnehrReview(ctx,reviewId);if(!v)throw Error('Fictional fixture review missing');return v;};
beforeAll(async()=>{vi.stubEnv('AI_CONFIG_SECRET','fictional-read-ahead-secret-01234567890123456789');await migrateTestDb();});
beforeEach(async()=>{hooks.review='approved';hooks.rule='';vi.stubEnv('ONEHR_READ_AHEAD','1');await resetDb();b=await seedBase();await setModule(b.tenantId,'performance','active');a={...await entitledCtx(b,['super_admin']),userId:await createAppUser(b.tenantId,null,'super_admin'),personId:null,grants:[{role:'super_admin',companyId:null}]};
 await withTenant(a,async tx=>{const [proof]=await tx.execute<{ok:boolean}>(sql`select app.principal_snapshot_current() and app.is_group_admin() as ok`);expect(proof.ok).toBe(true);});
 // A real grade must match exactly one native framework before opening the cycle.
 const grade=await createJobGrade(a,{code:'JG12',name:'Fictional grade 12'});
 const hire=(name:string)=>hireEmployee(a,{person:{fullName:name,primaryEmail:`${randomUUID()}@synthetic.test`},companyId:b.companyId,departmentId:b.deptA,gradeId:grade.id,employmentType:'full_time',hiredOn:`${year-2}-01-01`});subject=await hire('Fictional assessment subject');manager=await hire('Fictional assessment manager');
 const ctx=async(personId:string,role:'employee'|'manager'):Promise<SessionContext>=>({...a,userId:await createAppUser(b.tenantId,personId,role),personId,roles:[role],grants:undefined});self=await ctx(subject.personId,'employee');mgr=await ctx(manager.personId,'manager');
 await setReportingLine(a,{subordinateEmploymentId:subject.employmentId,managerEmploymentId:manager.employmentId,lineType:'administrative',validFrom:`${year-2}-01-01`});
 const {cycleId}=await perf.createCycle(a,{name:'Fictional native annual cycle',companyId:b.companyId,periodStart:`${year}-01-01`,periodEnd:`${year}-12-31`});const policy=defaultPolicy(framework);expect(frameworkFor(policy,'JG12').length).toBeGreaterThan(0);policy.modules.evidence=true;await perf.configureOnehrCycle(a,cycleId,null,policy);await perf.openCycle(a,{cycleId});
 const [review]=await owner.db.select().from(schema.performanceReview).where(and(eq(schema.performanceReview.cycleId,cycleId),eq(schema.performanceReview.employmentId,subject.employmentId)));reviewId=review.id;kpiId=randomUUID();
 await perf.saveOnehrKpis(self,reviewId,(await view()).revision,[{id:kpiId,title:'Fictional agreed delivery',description:'',weightBp:10000,unit:'units',scoring:{mechanism:'A',method:'more',rates:[0,50,100,150,200]},moderatorEmploymentId:manager.employmentId}],true);await perf.approveOnehrScorecard(mgr,reviewId,(await view(mgr)).revision,true,'Fictional agreed target');
 // AI-native S8: AI HR's operator account (server configuration), not a claimed protocol evaluation or live activation.
 stubOperatorAiAccount({provider:'anthropic',model:'fictional-model',apiKey:'fictional-key'});
 await owner.db.insert(schema.tenantSetting).values({tenantId:b.tenantId,key:'performance.ai_pm_enabled',value:true,source:'customer'}).onConflictDoUpdate({target:[schema.tenantSetting.tenantId,schema.tenantSetting.key],set:{value:true}});
});
afterAll(async()=>{await closeAll();vi.restoreAllMocks();vi.unstubAllEnvs();});
const submit=async()=>perf.submitOnehrResults(self,reviewId,(await view()).revision,[{id:kpiId,actual:100,note:'Completed agreed delivery.'}],'Completed agreed delivery.');
const jobs=async()=>Array.from(await owner.db.execute<{kind:string;reader_user_id:string;context_id:string;state:string;attempts:number;calls:number;due_at:string}>(sql`select * from onehr_read_ahead_job order by queued_at`));
const set=(text:ReturnType<typeof sql>)=>owner.db.execute(text);
const later=(minutes:number)=>()=>new Date(Date.now()+minutes*60000);
const timerUrl=()=>{const url=process.env.TEST_MIGRATION_DATABASE_URL;if(!url)throw Error('Timer database missing');return url;};
const run=(options:ReadAheadOptions={},tenants=[b.tenantId])=>runReadAhead(timerUrl(),()=>({db:owner.db,close:async()=>{}}),tenants,options);
const answers=()=>vi.spyOn(anthropicAdapter,'generate').mockReset().mockResolvedValue('{"items":[0]}');
const refuses=()=>vi.spyOn(anthropicAdapter,'generate').mockReset().mockImplementation(()=>{throw Error('The provider stub was touched.');});
const cached=()=>owner.db.select().from(schema.assessmentInsight).where(eq(schema.assessmentInsight.reviewId,reviewId));
const ready=(ctx=mgr)=>getAssessmentPerformanceInsight(ctx,reviewId,reviewId);

describe('switched off',()=>{
 it.each([['the server setting alone','1','pending'],['the provider review alone','','approved'],['neither','','pending']] as const)('queues, asks and records nothing with %s',async(_name,setting,review)=>{
  vi.stubEnv('ONEHR_READ_AHEAD',setting);hooks.review=review;const adapter=refuses();
  await submit();
  expect(await jobs()).toEqual([]);
  const open=vi.fn(()=>{throw Error('A connection was asked for.');});
  expect(await runReadAhead('postgres://nobody@127.0.0.1:1/none',open,[b.tenantId])).toMatchObject({state:'off',done:0});
  expect(open).not.toHaveBeenCalled();expect(adapter).not.toHaveBeenCalled();expect(await runs()).toEqual([]);expect(await cached()).toEqual([]);
 });
});

describe('the queue',()=>{
 it('holds one job for the moderator after a submit, and a later rating or file change queues the same row again',async()=>{
  await submit();
  expect(await jobs()).toMatchObject([{kind:'pm_lm',reader_user_id:mgr.userId,context_id:reviewId,state:'queued',attempts:0}]);
  await set(sql`update onehr_read_ahead_job set state='done',attempts=2`);
  await set(sql`update performance_onehr_review set kpis=jsonb_set(kpis,'{0,note}','"A changed note."') where review_id=${reviewId}`);
  expect(await jobs()).toMatchObject([{state:'done'}]); // A save outside the application carries no marker.
  const evidenceId=await perf.addOnehrEvidence(self,reviewId,{kind:'recognition',body:'Invented supporting note.',occurredOn:todayInKualaLumpur(),state:'shared',supersedesId:null,links:[{kind:'kpi',id:kpiId}]});
  await perf.addPerformanceAttachment(self,{reviewId,evidenceId,stageKind:null,fileName:'synthetic.txt',mimeType:'text/plain',content:Buffer.from('Invented note')});
  expect(await jobs()).toMatchObject([{state:'queued',attempts:0}]);
  expect(await jobs()).toHaveLength(1);
 });
 it('never fails the save',async()=>{
  await set(sql`alter table onehr_read_ahead_job add constraint read_ahead_broken check (false) not valid`);
  try{await submit();expect((await view()).resultsSubmitted).toBe(true);expect(await jobs()).toEqual([]);}
  finally{await set(sql`alter table onehr_read_ahead_job drop constraint read_ahead_broken`);}
 });
 it('is closed to the application login: the person, their moderator and an admin',async()=>{
  await submit();
  for(const ctx of [self,mgr,a])for(const text of [sql`select * from onehr_read_ahead_job`,sql`delete from onehr_read_ahead_job`,sql`update onehr_read_ahead_job set state='done'`]){
   const error=await withTenant(ctx,tx=>tx.execute(text)).then(()=>null,(e:Error)=>e);
   expect(String((error as {cause?:unknown}|null)?.cause??error)).toMatch(/permission denied/);
  }
  const [policy]=await owner.db.execute<{qual:string;forced:boolean}>(sql`select p.qual,c.relforcerowsecurity as forced from pg_policies p join pg_class c on c.relname=p.tablename where p.tablename='onehr_read_ahead_job'`);
  expect(policy).toMatchObject({forced:true,qual:expect.stringContaining('current_tenant_id')});
 });
});

describe('the timer',()=>{
 beforeEach(async()=>{await submit();});
 it('stores the reading for the moderator only, moves no rating, and the page finds it ready',async()=>{
  const before=await owner.db.select().from(schema.onehrReview).where(eq(schema.onehrReview.reviewId,reviewId));const adapter=answers();
  expect(await run()).toMatchObject({state:'ran',done:1});
  expect(await jobs()).toMatchObject([{state:'done',attempts:1,calls:1}]);
  expect(await cached()).toMatchObject([{actorUserId:mgr.userId,contextId:reviewId,source:'ai',retry:false}]);
  expect(await ready()).toMatchObject({pending:false,source:'ai'});expect(adapter).toHaveBeenCalledTimes(1);
  expect(await owner.db.select().from(schema.onehrReview).where(eq(schema.onehrReview.reviewId,reviewId))).toEqual(before);
  for(const ctx of [self,a])expect(await withTenant(ctx,tx=>tx.select().from(schema.assessmentInsight))).toEqual([]);
 });
 it('goes stale when the facts or the rule text change',async()=>{
  answers();await run();
  hooks.rule=' Invented extra rule.';expect(await ready()).toMatchObject({pending:true});
  hooks.rule='';expect(await ready()).toMatchObject({pending:false});
  await set(sql`update performance_onehr_review set kpis=jsonb_set(kpis,'{0,note}','"A changed note."') where review_id=${reviewId}`);
  expect(await ready()).toMatchObject({pending:true});
 });
 it('runs one at a time',async()=>{
  const adapter=answers();const both=await Promise.all([run(),run()]);
  expect(both.map(r=>r.state).sort()).toEqual(['busy','ran']);expect(adapter).toHaveBeenCalledTimes(1);
 });
 it('keeps to the run cap and the day cap',async()=>{
  const adapter=refuses();
  expect(await run({runCap:0})).toMatchObject({done:0});
  await set(sql`update onehr_read_ahead_job set calls=3,calls_on=(now() at time zone 'Asia/Kuala_Lumpur')::date`);
  expect(await run({dayCap:3})).toMatchObject({done:0,retried:0});
  expect(await jobs()).toMatchObject([{state:'queued',attempts:0}]);expect(adapter).not.toHaveBeenCalled();
 });
 it('tries three times, then again after 30 minutes',async()=>{
  const adapter=vi.spyOn(anthropicAdapter,'generate').mockReset().mockRejectedValue(Error('Invented provider failure'));
  expect(await run()).toMatchObject({retried:1});expect(await jobs()).toMatchObject([{state:'queued',attempts:1}]);
  expect(await run({now:later(1)})).toMatchObject({retried:0});
  await run({now:later(3)});await run({now:later(9)});
  expect(await jobs()).toMatchObject([{state:'failed',attempts:3}]);expect(adapter).toHaveBeenCalledTimes(3);
  await run({now:later(20)});expect(adapter).toHaveBeenCalledTimes(3);
  await run({now:later(45)});expect(adapter).toHaveBeenCalledTimes(4);expect(await jobs()).toMatchObject([{state:'queued',attempts:1}]);
 });
 it('stops at a provider limit without spending an attempt',async()=>{
  vi.spyOn(anthropicAdapter,'generate').mockReset().mockRejectedValue(new AiAllowanceError('daily_limit'));
  expect(await run()).toMatchObject({held:1,done:0});expect(await jobs()).toMatchObject([{state:'queued',attempts:0}]);
 });
 it('takes an abandoned job again after five minutes and not before',async()=>{
  const adapter=answers();await set(sql`update onehr_read_ahead_job set state='running',attempts=1,claimed_at=now()`);
  expect(await run({now:later(4)})).toMatchObject({done:0});expect(adapter).not.toHaveBeenCalled();
  expect(await run({now:later(6)})).toMatchObject({done:1});
 });
 it('clears a job after two days',async()=>{
  refuses();await set(sql`update onehr_read_ahead_job set state='done',queued_at=now()-interval '3 days'`);
  await run();expect(await jobs()).toEqual([]);
 });
 it('leaves another tenant alone',async()=>{
  const adapter=refuses();expect(await run({},[randomUUID()])).toMatchObject({done:0,skipped:0});
  expect(await jobs()).toMatchObject([{state:'queued'}]);expect(adapter).not.toHaveBeenCalled();
 });
 it('runs from the command line with an empty queue, and switched off reaches no database',async()=>{
  await set(sql`delete from onehr_read_ahead_job`);
  const script=(setting:string,url:string,app:string)=>promisify(execFile)('node_modules/.bin/tsx',['scripts/onehr-read-ahead-sweep.ts'],{env:{...process.env,ONEHR_READ_AHEAD:setting,MIGRATION_DATABASE_URL:url,DATABASE_URL:app}});
  const nowhere='postgres://nobody@127.0.0.1:1/none';
  await expect(script('',nowhere,nowhere)).resolves.toBeDefined();
  await expect(script('1',timerUrl(),process.env.TEST_DATABASE_URL!)).resolves.toBeDefined();
 });
 it.each([
  ['the moderator can no longer sign in',()=>sql`update app_user set archived_at=now() where id=${mgr.userId}`],
  ['the moderator left',()=>sql`update employment set terminated_on=current_date-2 where id=${manager.employmentId}`],
  ['the person left',()=>sql`update employment set terminated_on=current_date-2 where id=${subject.employmentId}`],
  ['the moderator is no longer assigned',()=>sql`with gone as (update reporting_line set valid_to=current_date-1 where subordinate_employment_id=${subject.employmentId}) update performance_review set reviewer_employment_id=null where id=${reviewId}`],
  ['the cycle is closed',()=>sql`update review_cycle set status='closed' where id in (select cycle_id from performance_review where id=${reviewId})`],
  ['the moderator part has closed',()=>sql`update performance_onehr_cycle set policy=jsonb_set(policy,'{windows,pm_approve}','{"opensAt":"2000-01-01T00:00:00.000Z","closesAt":"2000-01-02T00:00:00.000Z"}') where cycle_id in (select cycle_id from performance_review where id=${reviewId})`],
  ['performance AI is switched off',()=>sql`update tenant_setting set value='false'::jsonb where tenant_id=${b.tenantId} and key='performance.ai_pm_enabled'`],
 ])('asks nothing when %s between the save and the run',async(_name,change)=>{
  const adapter=refuses();await set(change());
  expect(await run()).toMatchObject({skipped:1,done:0});expect(adapter).not.toHaveBeenCalled();expect(await runs()).toEqual([]);expect(await cached()).toEqual([]);
 });
});
