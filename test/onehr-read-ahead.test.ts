/** OneHR's AI reading of a team member worked out ahead: the switch, the queue, the timer and who can read what. Invented people and replies. */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {randomUUID} from 'node:crypto';
import {and,eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
const hooks=vi.hoisted(()=>({review:'approved' as 'approved'|'pending',ahead:'approved' as 'approved'|'pending',rule:'',asked:0,configured:0,signIn:null as Error|null,lookup:null as Error|null,due:[] as Error[]}));
vi.mock('../lib/ai/provider-data-reviews',async importActual=>{const actual=await importActual<typeof import('../lib/ai/provider-data-reviews')>();return{...actual,providerDataReviewStatus:(id:string)=>id==='performance_narrative_selection_v1'?hooks.review:actual.providerDataReviewStatus(id)};});
vi.mock('../lib/ai/onehr-read-ahead-approvals',async importActual=>({...await importActual<typeof import('../lib/ai/onehr-read-ahead-approvals')>(),readAheadReviewStatus:()=>hooks.ahead}));
// Counted, not replaced: a stop rule must hold before the reading is asked for at all.
vi.mock('../packs/performance/onehr/insight-service',async importActual=>{const actual=await importActual<typeof import('../packs/performance/onehr/insight-service')>();return{...actual,readAheadPerformanceInsight:(...args:Parameters<typeof actual.readAheadPerformanceInsight>)=>{hooks.asked++;return actual.readAheadPerformanceInsight(...args);}};});
vi.mock('../packs/performance/onehr/ai-settings',async importActual=>{const actual=await importActual<typeof import('../packs/performance/onehr/ai-settings')>();return{...actual,assessmentAiConfigTx:(...args:Parameters<typeof actual.assessmentAiConfigTx>)=>{hooks.configured++;if(hooks.lookup)return Promise.reject(hooks.lookup);return actual.assessmentAiConfigTx(...args);}};});
vi.mock('../packs/performance/onehr/cycle-window-model',async importActual=>{const actual=await importActual<typeof import('../packs/performance/onehr/cycle-window-model')>();return{...actual,partWindow:(...args:Parameters<typeof actual.partWindow>)=>{const error=args[1]==='pm_approve'?hooks.due.shift():undefined;if(error)throw error;return actual.partWindow(...args);}};});
vi.mock('../lib/session',async importActual=>{const actual=await importActual<typeof import('../lib/session')>();return{...actual,readerSession:(id:string)=>hooks.signIn?Promise.reject(hooks.signIn):actual.readerSession(id)};});
vi.mock('../packs/performance/onehr/insight-prompt',async importActual=>{const actual=await importActual<typeof import('../packs/performance/onehr/insight-prompt')>();return{...actual,performanceInsightInstruction:(calibrator:boolean)=>actual.performanceInsightInstruction(calibrator)+hooks.rule};});
import {client,withTenant,type SessionContext} from '../db/client';
import {writeRecord} from '../lib/internal-auth/record-store';
import {internalIssuer} from '../lib/internal-auth/config';
import type {Credential} from '../lib/internal-auth/credential';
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
import {readerSession} from '../lib/session';
import {AuthRequiredError} from '../lib/auth-errors';
import {InternalAuthError} from '../lib/internal-auth/errors';
import {AiAllowanceError} from '../lib/ai/types';
let b:Base,a:SessionContext,self:SessionContext,mgr:SessionContext,subject:{personId:string;employmentId:string},manager:{personId:string;employmentId:string},reviewId:string,kpiId:string;
const year=Number(todayInKualaLumpur().slice(0,4));
const runs=()=>owner.db.select().from(schema.aiModelRun).where(eq(schema.aiModelRun.tenantId,b.tenantId));
const view=async(ctx=self)=>{const v=await perf.getOnehrReview(ctx,reviewId);if(!v)throw Error('Fictional fixture review missing');return v;};
beforeAll(async()=>{vi.stubEnv('AI_CONFIG_SECRET','fictional-read-ahead-secret-01234567890123456789');await migrateTestDb();});
beforeEach(async()=>{hooks.review='approved';hooks.ahead='approved';hooks.rule='';hooks.asked=0;hooks.configured=0;hooks.signIn=null;hooks.lookup=null;hooks.due=[];vi.stubEnv('ONEHR_READ_AHEAD','1');await resetDb();b=await seedBase();await setModule(b.tenantId,'performance','active');a={...await entitledCtx(b,['super_admin']),userId:await createAppUser(b.tenantId,null,'super_admin'),personId:null,grants:[{role:'super_admin',companyId:null}]};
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
/** A later save of the review, made the way the application marks its transactions. */
const resave=(before:ReturnType<typeof sql>=sql`select 1`)=>owner.db.transaction(async tx=>{
 await tx.execute(sql`select set_config('app.onehr_read_ahead','1',true),set_config('app.tenant_id',${b.tenantId},true)`);await tx.execute(before);
 await tx.execute(sql`update performance_onehr_review set kpis=jsonb_set(kpis,'{0,note}',to_jsonb(${randomUUID()}::text)) where review_id=${reviewId}`);
 return Array.from(await tx.execute<{lock_timeout:string}>(sql`show lock_timeout`))[0].lock_timeout;
});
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
 it.each([['the server setting alone','1','pending','pending'],['the two approvals alone','','approved','approved'],['no approval for preparing it ahead','1','approved','pending'],
  ['no approval of the reading itself','1','pending','approved'],['neither','','pending','pending']] as const)('queues, asks and records nothing with %s',async(_name,setting,review,ahead)=>{
  vi.stubEnv('ONEHR_READ_AHEAD',setting);hooks.review=review;hooks.ahead=ahead;const adapter=refuses();
  await submit();
  expect(await jobs()).toEqual([]);
  const open=vi.fn(()=>{throw Error('A connection was asked for.');});
  expect(await runReadAhead('postgres://nobody@127.0.0.1:1/none',open,[b.tenantId])).toMatchObject({state:'off',done:0});
  expect(open).not.toHaveBeenCalled();expect(adapter).not.toHaveBeenCalled();expect(await runs()).toEqual([]);expect(await cached()).toEqual([]);
 });
});

describe('switched off',()=>{
 it('ships with the approval for preparing readings ahead pending',async()=>{
  const actual=await vi.importActual<typeof import('../lib/ai/onehr-read-ahead-approvals')>('../lib/ai/onehr-read-ahead-approvals');
  const {PROVIDER_DATA_REVIEW_RECORDS}=await import('../lib/ai/provider-data-approvals');
  expect(PROVIDER_DATA_REVIEW_RECORDS.filter(r=>r.contractId==='onehr_read_ahead_pm_lm_v1')).toEqual([{contractId:'onehr_read_ahead_pm_lm_v1',status:'pending',sourceDigest:'',reviewer:'pending',evidence:'pending',reviewedAt:'pending'}]);
  expect(actual.readAheadReviewStatus('pm_lm')).toBe('pending');
 });
});

describe('the reader context',()=>{
 it('is imported only by the timer pass, apart from tests',async()=>{
  const skipped=new Set(['node_modules','test','tmp','coverage']),found:string[]=[];
  const walk=async(folder:string):Promise<void>=>{for(const entry of await readdir(folder||'.',{withFileTypes:true})){
   const path=folder?`${folder}/${entry.name}`:entry.name;
   if(entry.isDirectory()){if(!entry.name.startsWith('.')&&!skipped.has(entry.name))await walk(path);}
   else if(/\.[cm]?[jt]sx?$/.test(entry.name)&&/\breaderSession\b/.test(await readFile(path,'utf8')))found.push(path);
  }};
  await walk('');
  // lib/session.ts defines it.
  expect(found.sort()).toEqual(['lib/session.ts','packs/performance/onehr/read-ahead.ts']);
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
 it('queues a job when an evidence file is updated and when one is deleted',async()=>{
  await submit();
  const evidenceId=await perf.addOnehrEvidence(self,reviewId,{kind:'recognition',body:'Invented supporting note.',occurredOn:todayInKualaLumpur(),state:'shared',supersedesId:null,links:[{kind:'kpi',id:kpiId}]});
  await perf.addPerformanceAttachment(self,{reviewId,evidenceId,stageKind:null,fileName:'synthetic.txt',mimeType:'text/plain',content:Buffer.from('Invented note')});
  /** The change alone, marked as the application marks it, with only the queue's own trigger on. */
  const change=(text:ReturnType<typeof sql>)=>owner.db.transaction(async tx=>{
   await tx.execute(sql`select set_config('app.onehr_read_ahead','1',true),set_config('app.tenant_id',${b.tenantId},true)`);
   await tx.execute(sql`alter table performance_attachment disable trigger user`);
   await tx.execute(sql`alter table performance_attachment enable trigger onehr_read_ahead_file`);
   expect(Array.from(await tx.execute(text))).toHaveLength(1);
   await tx.execute(sql`alter table performance_attachment enable trigger user`);
  });
  for(const text of [sql`update performance_attachment set file_name='renamed.txt' where review_id=${reviewId} returning id`,sql`delete from performance_attachment where review_id=${reviewId} returning id`]){
   await set(sql`delete from onehr_read_ahead_job`);
   await change(text);
   expect(await jobs()).toMatchObject([{kind:'pm_lm',reader_user_id:mgr.userId,state:'queued'}]);
  }
 });
 it('never fails the save',async()=>{
  await set(sql`alter table onehr_read_ahead_job add constraint read_ahead_broken check (false) not valid`);
  try{await submit();expect((await view()).resultsSubmitted).toBe(true);expect(await jobs()).toEqual([]);}
  finally{await set(sql`alter table onehr_read_ahead_job drop constraint read_ahead_broken`);}
 });
 it('saves all the same while the job row is held, and leaves the save its own lock wait',async()=>{
  await set(sql`insert into onehr_read_ahead_job(tenant_id,kind,review_id,context_id,reader_user_id,state) values(${b.tenantId},'pm_lm',${reviewId},${reviewId},${mgr.userId},'done')`);
  let release!:()=>void,locked!:()=>void;const gate=new Promise<void>(done=>{release=done;}),held=new Promise<void>(done=>{locked=done;});
  const holder=owner.client.begin(async tx=>{await tx`select 1 from onehr_read_ahead_job for update`;locked();await gate;});
  await held;
  try{
   const saved=submit().then(()=>'saved' as const);
   expect(await Promise.race([saved,new Promise<'waiting'>(done=>setTimeout(()=>done('waiting'),8000))])).toBe('saved');
   expect((await view()).resultsSubmitted).toBe(true);
   expect(await resave(sql`set local lock_timeout='7s'`)).toBe('7s');
  }finally{release();await holder;}
  expect(await jobs()).toMatchObject([{state:'done'}]);
 },30000);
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
 it('tries three times, then waits for a new save',async()=>{
  const adapter=vi.spyOn(anthropicAdapter,'generate').mockReset().mockRejectedValue(Error('Invented provider failure'));
  expect(await run()).toMatchObject({retried:1});expect(await jobs()).toMatchObject([{state:'queued',attempts:1}]);
  expect(await run({now:later(1)})).toMatchObject({retried:0});
  await run({now:later(3)});await run({now:later(9)});
  expect(await jobs()).toMatchObject([{state:'failed',attempts:3}]);expect(adapter).toHaveBeenCalledTimes(3);
  for(const minutes of [45,720,1440])await run({now:later(minutes)});
  expect(adapter).toHaveBeenCalledTimes(3);expect(await jobs()).toMatchObject([{state:'failed',attempts:3}]);
  await resave();expect(await jobs()).toMatchObject([{state:'queued',attempts:0}]);
  await run({now:later(1)});expect(adapter).toHaveBeenCalledTimes(4);
 });
 it('counts an error in the still-due check as a failed try of that job and goes on to the next',async()=>{
  const first=randomUUID(),adapter=answers();
  await set(sql`insert into onehr_read_ahead_job(tenant_id,kind,review_id,context_id,reader_user_id,state,due_at) values(${b.tenantId},'pm_lm',${reviewId},${first},${mgr.userId},'queued',now()-interval '1 hour')`);
  hooks.due=[Error('Invented lookup failure')];
  expect(await run()).toMatchObject({state:'ran',retried:1,done:1});expect(hooks.due).toEqual([]);
  const after=await jobs();
  expect(after.find(job=>job.context_id===first)).toMatchObject({state:'queued',attempts:1,calls:0});
  expect(after.find(job=>job.context_id===reviewId)).toMatchObject({state:'done',attempts:1});
  expect(adapter).toHaveBeenCalledTimes(1);
 });
 it('skips a job, not as a failed try, while the Performance module is switched off',async()=>{
  const adapter=refuses();await setModule(b.tenantId,'performance','disabled');
  expect(await run()).toMatchObject({state:'ran',skipped:1,retried:0,done:0});
  expect(await jobs()).toMatchObject([{state:'skipped',calls:0}]);expect(adapter).not.toHaveBeenCalled();expect(await runs()).toEqual([]);expect(await cached()).toEqual([]);
 });
 it('skips and stores nothing when the Performance module is switched off during the call',async()=>{
  const adapter=vi.spyOn(anthropicAdapter,'generate').mockReset().mockImplementation(async()=>{await setModule(b.tenantId,'performance','disabled');return '{"items":[0]}';});
  expect(await run()).toMatchObject({skipped:1,retried:0,done:0});expect(adapter).toHaveBeenCalledTimes(1);
  expect(await jobs()).toMatchObject([{state:'skipped'}]);expect(await cached()).toEqual([]);
 });
 it('leaves a job alone once a newer claim holds it',async()=>{
  const newer=randomUUID();
  vi.spyOn(anthropicAdapter,'generate').mockReset().mockImplementation(async()=>{await set(sql`update onehr_read_ahead_job set claim=${newer}::uuid`);return '{"items":[0]}';});
  await run();
  expect(await owner.db.execute(sql`select state,claim from onehr_read_ahead_job`)).toMatchObject([{state:'running',claim:newer}]);
 });
 it('keeps the rows that count towards today, however old',async()=>{
  const adapter=refuses();
  await set(sql`update onehr_read_ahead_job set state='done',calls=3,calls_on=(now() at time zone 'Asia/Kuala_Lumpur')::date,queued_at=now()-interval '3 days'`);
  await set(sql`insert into onehr_read_ahead_job(tenant_id,kind,review_id,context_id,reader_user_id) values(${b.tenantId},'pm_lm',${reviewId},${randomUUID()},${mgr.userId})`);
  expect(await run({dayCap:3})).toMatchObject({done:0,skipped:0,retried:0});expect(adapter).not.toHaveBeenCalled();expect(await jobs()).toHaveLength(2);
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
  refuses();await set(sql`update onehr_read_ahead_job set state='done',queued_at=now()-interval '3 days',calls=1,calls_on=(now() at time zone 'Asia/Kuala_Lumpur')::date-1`);
  await run();expect(await jobs()).toEqual([]);
 });
 it('shares a pass between tenants in turn, and a skipped job uses no place',async()=>{
  await set(sql`delete from onehr_read_ahead_job`);
  // A job past its last try uses a place and asks nothing; one of a kind no longer read is skipped.
  const add=(tenantId:string,kind:string,count:number)=>set(sql`insert into onehr_read_ahead_job (tenant_id,kind,review_id,context_id,reader_user_id,attempts)
   select ${tenantId}::uuid,${kind},gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),case when ${kind}='pm_lm' then 3 else 0 end from generate_series(1,${sql.raw(String(count))})`);
  const other=(await seedBase()).tenantId,tried=async(tenantId:string)=>Array.from(await owner.db.execute<{n:number}>(sql`select count(*)::int n from onehr_read_ahead_job where tenant_id=${tenantId} and state='failed'`))[0].n;
  await add(b.tenantId,'pm_lm',9);await add(other,'pm_lm',9);
  expect(await run({runCap:4},[b.tenantId,other])).toMatchObject({retried:4});
  expect([await tried(b.tenantId),await tried(other)]).toEqual([2,2]);
  // With one place a pass, the tenants have it one after the other.
  for(const minutes of [1,2,3,4])await run({runCap:1,now:later(minutes)},[b.tenantId,other]);
  expect([await tried(b.tenantId),await tried(other)]).toEqual([4,4]);
  await set(sql`delete from onehr_read_ahead_job`);
  await add(b.tenantId,'zz',6);await add(b.tenantId,'pm_lm',3);
  expect(await run({runCap:3},[b.tenantId])).toMatchObject({skipped:6,retried:3});
 });
 it('leaves another tenant alone',async()=>{
  const adapter=refuses();expect(await run({},[randomUUID()])).toMatchObject({done:0,skipped:0});
  expect(await jobs()).toMatchObject([{state:'queued'}]);expect(adapter).not.toHaveBeenCalled();
 });
 it('asks nothing for a reader outside the tenant of the job',async()=>{
  const adapter=refuses();const [other]=await owner.db.insert(schema.tenant).values({workosOrgId:`org_${randomUUID()}`,name:'Fictional other group'}).returning({id:schema.tenant.id});
  await set(sql`insert into onehr_read_ahead_job(tenant_id,kind,review_id,context_id,reader_user_id) values(${other.id},'pm_lm',${reviewId},${reviewId},${mgr.userId})`);
  hooks.configured=0;
  expect(await run({},[other.id])).toMatchObject({skipped:1,done:0});
  expect(hooks.configured).toBe(0);expect(hooks.asked).toBe(0);expect(adapter).not.toHaveBeenCalled();
 });
 it('runs from the command line with an empty queue, and switched off reaches no database',async()=>{
  await set(sql`delete from onehr_read_ahead_job`);
  const script=(setting:string,url:string,app:string,flags:string[]=[])=>promisify(execFile)('node',['--import','tsx',...flags,'scripts/onehr-read-ahead-sweep.ts'],{env:{...process.env,ONEHR_READ_AHEAD:setting,MIGRATION_DATABASE_URL:url,DATABASE_URL:app}});
  const nowhere='postgres://nobody@127.0.0.1:1/none';
  await expect(script('',nowhere,nowhere)).resolves.toBeDefined();
  await expect(script('1',nowhere,nowhere)).resolves.toBeDefined(); // The approval on file is pending.
  // The same run with that one approval answered as given, for this child process only.
  const folder=await mkdtemp(join(tmpdir(),'read-ahead-'));const approved=join(folder,'approved.mjs');
  const stand=join(folder,'approvals.cjs');await writeFile(stand,"exports.readAheadReviewStatus=()=>'approved';\n");
  await writeFile(approved,`import{registerHooks}from'node:module';
registerHooks({resolve(name,context,next){if(name.endsWith('/onehr-read-ahead-approvals'))return{url:'${pathToFileURL(stand)}',shortCircuit:true};return next(name,context);}});`);
  await expect(script('1',nowhere,nowhere,['--import',approved])).rejects.toMatchObject({code:1});
  await expect(script('1',timerUrl(),process.env.TEST_DATABASE_URL!,['--import',approved])).resolves.toBeDefined();
  await rm(folder,{recursive:true,force:true});
 },120_000); // Five fresh processes, each loading the application.
 it.each([['signing the reader in','signIn'],['reading the AI switch','lookup']] as const)('tries again when %s fails with an ordinary error',async(_name,step)=>{
  const adapter=answers();hooks[step]=Error('Invented dropped connection');
  expect(await run()).toMatchObject({retried:1,skipped:0,done:0});expect(await jobs()).toMatchObject([{state:'queued',attempts:1}]);
  for(const minutes of [10,20])expect(await run({now:later(minutes)})).toMatchObject({retried:1});
  expect(await jobs()).toMatchObject([{state:'failed',attempts:3}]);expect(adapter).not.toHaveBeenCalled();
 });
 it.each([['no session',new AuthRequiredError()],['a refused built-in login',new InternalAuthError('invalidLogin')]])('skips the job at once for %s',async(_name,refusal)=>{
  const adapter=refuses();hooks.signIn=refusal;
  expect(await run()).toMatchObject({skipped:1,retried:0});expect(await jobs()).toMatchObject([{state:'skipped',attempts:1}]);expect(adapter).not.toHaveBeenCalled();
 });
 it.each([
  ['the built-in login',{AUTH_PROVIDER:'internal',AUTH_PUBLIC_ORIGIN:'https://hr.test',AUTH_SESSION_KEY:'7'.repeat(64)},'credential'],
  ['the demo',{NODE_ENV:'production',ALLOW_DEMO_SESSION:'true'},'context'],
  ['Keycloak',{AUTH_PROVIDER:'keycloak'},'refused'],
  ['WorkOS',{AUTH_PROVIDER:'workos',NODE_ENV:'production',ALLOW_DEMO_SESSION:''},'refused'],
  ['an invalid provider setting',{AUTH_PROVIDER:'invented'},'refused'],
 ] as const)('makes or refuses a reader context under %s',async(_name,settings,result)=>{
  for(const [key,value] of Object.entries(settings))vi.stubEnv(key,value);
  try{
   if(result==='credential'){
    const subject=randomUUID(),issuer=internalIssuer(b.tenantId);
    await owner.client`insert into app_external_identity(issuer,subject,app_user_id) values(${issuer},${subject},${mgr.userId})`;
    const credential:Credential={subject,tenantId:b.tenantId,issuer,organization:'fixture',username:'fixture',email:'fictional@example.test',emailVerified:true,enabled:true,password:'fictional-auth-fixture',mustChange:false,version:randomUUID(),totpSecret:'FictionalFixtureOnly',lastStep:-1,recoveryHashes:[],passwordChangedAt:Date.now()};
    await writeRecord(client,'credential:'+subject,credential,subject);
   }
   if(result==='refused')await expect(readerSession(mgr.userId)).rejects.toBeInstanceOf(AuthRequiredError);
   else expect(await readerSession(mgr.userId)).toMatchObject({userId:mgr.userId,tenantId:b.tenantId});
  }finally{vi.unstubAllEnvs();vi.stubEnv('AI_CONFIG_SECRET','fictional-read-ahead-secret-01234567890123456789');}
 });
 // The built-in login: a reading is made only for a reader who could sign in now.
 it.each([
  ['can sign in',{},1],['is disabled',{enabled:false},0],['is suspended',{suspended:true},0],['must change the password',{mustChange:true},0],['has no credential',null,0],
 ] as const)('under the built-in login, a moderator who %s',async(_name,change,done)=>{
  vi.stubEnv('AUTH_PROVIDER','internal');vi.stubEnv('AUTH_PUBLIC_ORIGIN','https://hr.test');vi.stubEnv('AUTH_SESSION_KEY','7'.repeat(64));
  try{
   if(change){
    const subject=randomUUID(),issuer=internalIssuer(b.tenantId);
    await owner.client`insert into app_external_identity(issuer,subject,app_user_id) values(${issuer},${subject},${mgr.userId})`;
    const credential:Credential={subject,tenantId:b.tenantId,issuer,organization:'fixture',username:'fixture',email:'fictional@example.test',emailVerified:true,enabled:true,password:'fictional-auth-fixture',mustChange:false,version:randomUUID(),totpSecret:'FictionalFixtureOnly',lastStep:-1,recoveryHashes:[],passwordChangedAt:Date.now(),...change};
    await writeRecord(client,'credential:'+subject,credential,subject);
   }
   const adapter=answers();expect(await run()).toMatchObject({done,skipped:1-done});expect(adapter).toHaveBeenCalledTimes(done);
  }finally{vi.stubEnv('AUTH_PROVIDER','');}
 });
 it.each([
  ['the moderator can no longer sign in',()=>sql`update app_user set archived_at=now() where id=${mgr.userId}`],
  ['the moderator left',()=>sql`update employment set terminated_on=current_date-2 where id=${manager.employmentId}`],
  ['the person left',()=>sql`update employment set terminated_on=current_date-2 where id=${subject.employmentId}`],
  ['the moderator is no longer assigned',()=>sql`with gone as (update reporting_line set valid_to=current_date-1 where subordinate_employment_id=${subject.employmentId}) update performance_review set reviewer_employment_id=null where id=${reviewId}`],
  ['the cycle is closed',()=>sql`update review_cycle set status='closed' where id in (select cycle_id from performance_review where id=${reviewId})`],
  ['the moderator part has closed',()=>sql`update performance_onehr_cycle set policy=jsonb_set(policy,'{windows,pm_approve}','{"opensAt":"2000-01-01T00:00:00.000Z","closesAt":"2000-01-02T00:00:00.000Z"}') where cycle_id in (select cycle_id from performance_review where id=${reviewId})`],
  ['the results were reopened',()=>sql`update performance_onehr_review set results_submitted_at=null where review_id=${reviewId}`],
  ['KPI scoring is switched off for the cycle',()=>sql`update performance_onehr_cycle set policy=jsonb_set(policy,'{modules,pm}','false') where cycle_id in (select cycle_id from performance_review where id=${reviewId})`],
  ['performance AI is switched off',()=>sql`update tenant_setting set value='false'::jsonb where tenant_id=${b.tenantId} and key='performance.ai_pm_enabled'`],
 ])('asks nothing when %s between the save and the run',async(_name,change)=>{
  const adapter=refuses();await set(change());
  expect(await run()).toMatchObject({skipped:1,done:0});expect(adapter).not.toHaveBeenCalled();expect(await runs()).toEqual([]);expect(await cached()).toEqual([]);
  expect(hooks.asked).toBe(_name==='the moderator is no longer assigned'?1:0);
 });
});
