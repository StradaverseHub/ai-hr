import {createApprovedRewardUnit} from './rewards-setup-fixture';
import {setRewardMember} from './rewards-access-fixture';
import type { NotificationEmailRequest } from '../lib/notification-email-model';
import {leadershipPrinciples} from '../packs/performance/onehr/framework-model';
import { kpiLibraryImportHeaders } from '../packs/performance/onehr/import-model';
import { architectureHeaders } from '../packs/performance/onehr/architecture-model';
import { recordLoginSucceeded } from '../core/auth';
import { parseCsv,toCsv } from '../lib/csv';
import { randomUUID } from 'node:crypto';
import {readFileSync} from 'node:fs';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { hireEmployee, setReportingLine } from '../core/org';
import { setCompensation } from '../core/comp';
import * as perf from '../packs/performance/service';
import { defaultPolicy, type KPI } from '../packs/performance/onehr/model';
import framework from '../packs/performance/onehr/framework.json';
import sourceGolden from './fixtures/onehr/source-golden.json';
import { createRewardUnit, getRewardUnit, importOnehrRewardResults } from '../packs/rewards/service';
import { adminCtx, closeAll, createAppUser, entitledCtx, harnessSnapshot, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { switchOnPerformanceAi } from './performance-ai-switches-fixture';
import { saveNotificationEmailPolicy,saveNotificationEmailPreferences,retryNotificationEmail } from '../core/notification-email';
import { deliverNotificationEmails,type NotificationEmailTransport } from '../core/notification-email-delivery';
import { dispatchNotifications,dispatchNotificationsFromSweep,notificationStillTargets } from '../core/notifications';
import { appendEvent,actorOf } from '../db/events';
import { todayInKualaLumpur } from '../lib/hr-date';

vi.mock('../lib/ai',async importActual=>({...await importActual<typeof import('../lib/ai')>(),generateDraft:vi.fn(),readImage:vi.fn()}));
vi.mock('../core/ai-config',async importActual=>({...await importActual<typeof import('../core/ai-config')>(),resolveActiveAiConfig:vi.fn()}));
import { generateDraft,readImage } from '../lib/ai';
import { resolveActiveAiConfig } from '../core/ai-config';
import {installSyntheticSpendCapability} from './ai-spend-fixture';
// Resolver-issued capabilities replace obsolete structural provider/key mocks.
async function issuedFixtureConfig(...args:Parameters<typeof resolveActiveAiConfig>){return (await vi.importActual<typeof import('../core/ai-config')>('../core/ai-config')).resolveActiveAiConfig(...args);}
import {createOnehrServiceFixtures,restrictedReminderMailOwner,year} from './onehr-service-fixture';
function rewardRowFor(review:Awaited<ReturnType<typeof getRewardUnit>>,employmentId:string){
  const row=review.rows.find(candidate=>candidate.source.employmentId===employmentId);
  if(!row)throw new Error('The assessment subject is missing from the Rewards snapshot.');
  return row;
}

const refused=(work:Promise<unknown>)=>work.then(()=>'accepted',(error:Error)=>String((error.cause as Error|undefined)?.message??error.message));
type TalentCategory=typeof schema.assessmentTalentHistory.$inferInsert['category'];
describe('Native performance workflow and Rewards boundary with real RLS',()=>{
  let b:Base,a:SessionContext,subject:{employmentId:string;personId:string},manager:{employmentId:string;personId:string},self:SessionContext,mgr:SessionContext,cycleId:string,reviewId:string;
  let peers:{employmentId:string;ctx:SessionContext}[];
const {hire,view,editableDraftKpi,complete,reviewerPlan}=createOnehrServiceFixtures({get b(){return b;},get a(){return a;},get subject(){return subject;},get manager(){return manager;},get self(){return self;},get mgr(){return mgr;},get cycleId(){return cycleId;},get reviewId(){return reviewId;},get peers(){return peers;}});

  // Explicitly selected provider-positive cases only; native source/permission owners remain real.
  let syntheticSpend:Awaited<ReturnType<typeof installSyntheticSpendCapability>>|undefined;
  async function prepareMockedSpend(feature:'performance_assistant'|'performance_review'){
    expect(vi.isMockFunction(generateDraft)).toBe(true);
    const configuration=await withTenant(a,tx=>issuedFixtureConfig(tx,a,feature));if(!configuration)throw Error('Missing actual issued fixture configuration');
    syntheticSpend=await installSyntheticSpendCapability(a,{provider:configuration.provider,model:configuration.model});
  }
  afterEach(()=>{syntheticSpend?.restore();syntheticSpend=undefined;vi.unstubAllEnvs();});
  beforeEach(async()=>{
    vi.stubEnv('OPENAI_API_KEY','fictional-unit-transport-never-sent');for(const key of ['ANTHROPIC_API_KEY','GOOGLE_API_KEY','GEMINI_API_KEY'])vi.stubEnv(key,'');
    vi.mocked(readImage).mockReset().mockResolvedValue('Verified 15.9 units.');vi.mocked(generateDraft).mockReset().mockResolvedValue('{"items":[0]}');vi.mocked(resolveActiveAiConfig).mockReset().mockResolvedValue(null);
    await resetDb();b=await seedBase();a=adminCtx(b);await setModule(b.tenantId,'performance','active');await switchOnPerformanceAi(b.tenantId);await setModule(b.tenantId,'rewards','active');a=await entitledCtx(b);
    subject=await hire('Assessment subject');manager=await hire('Assessment manager');
    const ctx=async(personId:string,role:'employee'|'manager'):Promise<SessionContext>=>({...a,userId:await createAppUser(b.tenantId,personId,role),personId,roles:[role],grants:undefined});
    self=await ctx(subject.personId,'employee');mgr=await ctx(manager.personId,'manager');
    peers=[];for(let i=0;i<4;i++){const h=await hire(`Peer ${i}`);peers.push({employmentId:h.employmentId,ctx:await ctx(h.personId,'employee')});}
    const [grade]=await owner.db.insert(schema.jobGrade).values({tenantId:b.tenantId,code:'12',name:'Grade 12'}).returning();
    for(const e of [subject,manager,...peers])await owner.db.update(schema.employment).set({gradeId:grade.id}).where(eq(schema.employment.id,e.employmentId));
    for(const e of [subject,...peers])await setReportingLine(a,{subordinateEmploymentId:e.employmentId,managerEmploymentId:manager.employmentId,lineType:'administrative',validFrom:`${year-2}-01-01`});
    const cycleOwner:SessionContext={...await entitledCtx(b,['super_admin']),userId:await createAppUser(b.tenantId,null,'super_admin'),grants:[{role:'super_admin',companyId:null}]};// only the super admin starts a cycle
    ({cycleId}=await perf.createCycle(cycleOwner,{name:'Native annual assessment',companyId:b.companyId,periodStart:`${year}-01-01`,periodEnd:`${year}-12-31`}));
    const policy=defaultPolicy(framework);policy.modules.evidence=true;policy.profiles=[{id:randomUUID(),companyId:b.companyId,grade:'12',name:'Engineering',competencies:[{id:'skill-1',principle:'Technical',text:'Current skill',future:false},{id:'skill-2',principle:'Technical',text:'Future skill',future:true}]}];
    await perf.configureOnehrCycle(cycleOwner,cycleId,null,policy);await perf.openCycle(cycleOwner,{cycleId});
    const [r]=await owner.db.select().from(schema.performanceReview).where(and(eq(schema.performanceReview.cycleId,cycleId),eq(schema.performanceReview.employmentId,subject.employmentId)));reviewId=r.id;
  });
  afterAll(closeAll);

  it('imports a live architecture and generates only unstarted, unpinned competency snapshots',async()=>{
    const sheets={Job_Profile:'',Job_Skills:toCsv([architectureHeaders.Job_Skills,['Technical','Analyst','12','','','','','ANA-3','Analysis','Technical','Analysis','3','Analyse a delivery','Understand context','Prepare analysis']])};
    await expect(perf.importAssessmentArchitecture(self,cycleId,sheets)).rejects.toThrow(/administrator/);
    const preview=await perf.importAssessmentArchitecture(a,cycleId,sheets);expect(preview).toMatchObject({skills:1,profiles:1,applied:false});
    expect((await perf.getOnehrCycle(a,cycleId))!.policy.skills??[]).toEqual([]);
    await perf.importAssessmentArchitecture(a,cycleId,sheets,preview.token);
    await expect(perf.importAssessmentArchitecture(a,cycleId,sheets,preview.token)).rejects.toThrow(/changed/);
    await perf.saveAssessmentDraft(self,reviewId,(await view(self)).revision,null,{kind:'competency_self',answers:{'skill-1':{answer:'yes',remark:'Keep this private answer'}},remark:''});
    const [manual]=await owner.db.select().from(schema.onehrReview).where(and(eq(schema.onehrReview.cycleId,cycleId),eq(schema.onehrReview.employmentId,peers[0].employmentId)));
    let cycle=(await perf.getOnehrCycle(a,cycleId))!;const existing=cycle.policy.profiles.find(p=>p.name==='Engineering')!;
    await perf.assignAssessmentProfile(a,manual.reviewId,manual.revision,existing.id);
    await perf.saveAssessmentCatalogueProfile(a,cycleId,cycle.revision,existing.id,{name:existing.name,companyId:existing.companyId,grade:existing.grade,competencies:cycle.policy.skills!});
    const generation=await perf.generateAssessmentProfiles(a,cycleId);
    expect(generation.rows.find(r=>r.reviewId===reviewId)?.status).toBe('started');expect(generation.rows.find(r=>r.reviewId===manual.reviewId)?.status).toBe('manual');
    expect(generation.rows.some(r=>r.status==='assign'&&r.count===1)).toBe(true);
    expect((await view(self)).competencies.map(c=>c.id)).toEqual(['skill-1','skill-2']);
    await perf.generateAssessmentProfiles(a,cycleId,generation.token);
    expect((await view(self)).drafts.find(d=>d.kind==='competency_self')?.payload).toMatchObject({answers:{'skill-1':{answer:'yes',remark:'Keep this private answer'}}});
    const generated=await owner.db.select().from(schema.onehrReview).where(and(eq(schema.onehrReview.cycleId,cycleId),eq(schema.onehrReview.employmentId,peers[1].employmentId)));
    expect(generated[0].competencies).toMatchObject([{id:'ANA-3',skillLevel:3,self:null,manager:null}]);
    expect((await perf.getOnehrReview(a,manual.reviewId))!.competencies.map(c=>c.id)).toEqual(['skill-1','skill-2']);
    cycle=(await perf.getOnehrCycle(a,cycleId))!;const dest=cycle.policy.profiles.find(p=>p.jobTitle==='Analyst')!;
    await perf.setAssessmentCareerRoute(a,cycleId,cycle.revision,existing.id,dest.id,'pinned');
    expect((await perf.getOnehrCycle(a,cycleId))!.policy.careerRoutes).toEqual([{fromProfileId:existing.id,toProfileId:dest.id,kind:'pinned'}]);
    await perf.closeCycle(a,{cycleId});await expect(perf.generateAssessmentProfiles(a,cycleId)).rejects.toThrow(/archived/);
  });

  it('separates reviewed career readiness from private planning skills and validates next moves against the live grade',async()=>{
    const cycle=(await perf.getOnehrCycle(a,cycleId))!,current=cycle.policy.profiles[0];
    const role=(name:string,grade:string,level:number)=>({companyId:b.companyId,name,grade,track:'Engineering',competencies:[{id:`delivery-${level}`,principle:'Technical',text:`Delivery at level ${level}`,future:false,skillTitle:'Delivery',skillLevel:level}]});
    await perf.saveAssessmentCatalogueProfile(a,cycleId,cycle.revision,current.id,role('Current','12',2));
    const next=await perf.saveAssessmentCatalogueProfile(a,cycleId,(await perf.getOnehrCycle(a,cycleId))!.revision,null,role('Next','14',3));
    const far=await perf.saveAssessmentCatalogueProfile(a,cycleId,(await perf.getOnehrCycle(a,cycleId))!.revision,null,role('Later','15',4));
    const generation=await perf.generateAssessmentProfiles(a,cycleId);await perf.generateAssessmentProfiles(a,cycleId,generation.token);
    let v=await view(self);const statement=v.competencies[0];
    await perf.saveAssessmentDraft(self,reviewId,v.revision,null,{kind:'competency_self',answers:{[statement.id]:{answer:'yes',remark:'Private claim for my plan.'}},remark:''});
    v=await view(self);expect(v.careerRoutes.map(r=>r.profile.id)).toContain(far);expect(v.careerDirections.map(p=>p.id)).toEqual([next]);
    expect(v.careerRoutes.find(r=>r.profile.id===next)).toMatchObject({readiness:null,gap:{missing:1}});
    const career={aspiration:'Grow toward the next role',mobility:null,mobilityNote:'',targetProfileId:next};
    await perf.saveAssessmentCareerProfile(self,reviewId,null,career);v=await view(self);
    expect(v.careerTargetGap?.rows).toMatchObject([{title:'Delivery',have:2,required:3,state:'stretch'}]);
    expect((await view(mgr)).careerTargetGap).toBeNull();
    await expect(perf.saveAssessmentCareerProfile(self,reviewId,v.careerProfile!.revision,{...career,targetProfileId:far})).rejects.toThrow(/current career options/);
    await expect(perf.saveAssessmentCareerProfile(self,reviewId,v.careerProfile!.revision,{...career,targetProfileId:randomUUID()})).rejects.toThrow(/active role/);
    const [higher]=await owner.db.insert(schema.jobGrade).values({tenantId:b.tenantId,code:'13',name:'Current grade 13'}).returning();
    await owner.db.update(schema.employment).set({gradeId:higher.id}).where(eq(schema.employment.id,subject.employmentId));
    v=await view(self);expect(v.grade).toBe('12');expect(v.careerDirections.map(p=>p.id).sort()).toEqual([next,far].sort());
    await perf.saveAssessmentCareerProfile(self,reviewId,v.careerProfile!.revision,{...career,targetProfileId:far});
    // A later grade change narrows NEW choices but does not erase the person's existing aspiration.
    const [original]=await owner.db.select().from(schema.jobGrade).where(and(eq(schema.jobGrade.tenantId,b.tenantId),eq(schema.jobGrade.code,'12')));
    await owner.db.update(schema.employment).set({gradeId:original.id}).where(eq(schema.employment.id,subject.employmentId));
    v=await view(self);expect(v.careerDirections.map(p=>p.id)).toEqual([next]);
    await perf.saveAssessmentCareerProfile(self,reviewId,v.careerProfile!.revision,{...career,targetProfileId:far,aspiration:'Retain my chosen direction'});
    expect((await view(self)).careerProfile?.career.targetProfileId).toBe(far);
    await perf.saveAssessmentDraft(self,reviewId,(await view(self)).revision,1,{kind:'competency_self',answers:{[statement.id]:{answer:'no',remark:'Corrected my private claim.'}},remark:''});
    expect((await view(self)).careerTargetGap?.rows).toMatchObject([{have:null,state:'missing'}]);
    // Once the plan is shared the manager sees the wanted role's gap, still without the person's private claim.
    await perf.saveAssessmentDraft(self,reviewId,(await view(self)).revision,2,{kind:'competency_self',answers:{[statement.id]:{answer:'yes',remark:'Private claim for my plan.'}},remark:''});
    v=await view(self);
    await perf.saveOnehrPlan(self,reviewId,null,{career:{...v.careerProfile!.career,mobility:'stay'},careerRevision:v.careerProfile!.revision,goals:[{id:randomUUID(),area:'Delivery',dueOn:'',onJob:'Lead one delivery',fromOthers:'',formalLearning:'',status:'not_started'}]},true);
    expect((await view(self)).careerTargetGap?.rows).toMatchObject([{title:'Delivery',have:2}]);
    expect((await view(mgr)).careerTargetGap?.rows).toMatchObject([{title:'Delivery',have:null,state:'missing'}]);
  });

  it('calibrates through live assigned scopes, bans self calibration, and revokes stale reviewer access',async()=>{
    await complete();const [p]=await owner.db.insert(schema.person).values({tenantId:b.tenantId,fullName:'Calibrator',primaryEmail:`${randomUUID()}@onehr.test`}).returning();
    const userId=await createAppUser(b.tenantId,p.id,'employee'),calibrator={...self,userId,personId:p.id};
    const sessionId=await perf.createOnehrCalibration(a,cycleId,{name:'BU cohort',companyId:b.companyId,tier:'bu',reviewerUserIds:[userId],reviewIds:[reviewId],pbtAchievement:100,mode:'after'});
    let v=await perf.getOnehrCalibration(calibrator,sessionId);expect(v.rows[0].managerPotential).toBe('High');
    await perf.saveOnehrCalibration(calibrator,sessionId,v.session.revision,{reviewId,performance:'AE',potential:'High',performanceNote:'Additional audited outcomes',potentialNote:''});
    v=await perf.getOnehrCalibration(calibrator,sessionId);await perf.lockOnehrCalibration(calibrator,sessionId,v.session.revision,'');
    await perf.freezeOnehrReview(a,reviewId,(await view(a)).revision);expect((await view(a)).result?.performance).toBe('AE');
    await owner.db.update(schema.onehrCalibration).set({reviewerUserIds:[]}).where(eq(schema.onehrCalibration.id,sessionId));await expect(perf.getOnehrCalibration(calibrator,sessionId)).rejects.toThrow(/removed/);
  });
  it('revokes a live seat holder when the seat ends, as clearing reviewer_user_ids revokes a named reviewer (WP-B2)',async()=>{
    await complete();const holder=await hire('Seat calibrator'),calibrator={...self,userId:await createAppUser(b.tenantId,holder.personId,'employee'),personId:holder.personId};
    const sessionId=await withTenant(a,async tx=>{const [s]=await tx.insert(schema.onehrCalibration).values({tenantId:b.tenantId,cycleId,companyId:b.companyId,name:'Seat BU cohort',tier:'bu',reviewerUserIds:[],anchorKind:'bu_ceo'}).returning();await tx.insert(schema.onehrCalibrationEntry).values({tenantId:b.tenantId,sessionId:s.id,reviewId,employmentId:subject.employmentId});return s.id;});
    await expect(perf.getOnehrCalibration(calibrator,sessionId)).rejects.toThrow(/removed/);
    const seat=await perf.appointLeaderSeat(a,{seatType:'bu_ceo',companyId:b.companyId,holderEmploymentId:holder.employmentId});
    const v=await perf.getOnehrCalibration(calibrator,sessionId);expect(v.isReviewer).toBe(true);expect(v.rows.map(r=>r.entry.reviewId)).toEqual([reviewId]);
    await perf.endLeaderSeat(a,seat.id);await expect(perf.getOnehrCalibration(calibrator,sessionId)).rejects.toThrow(/removed/);
    const [row]=await owner.db.select().from(schema.onehrCalibration).where(eq(schema.onehrCalibration.id,sessionId));expect(row.reviewerUserIds).toEqual([]);
  });
  it('holds department chat edits privately until an explicit human save and commits conversation and decision atomically',async()=>{
    await complete();const reviewer=peers[0].ctx;
    const id=await perf.createOnehrCalibration(a,cycleId,{name:'Department chat',companyId:b.companyId,tier:'hod',reviewerUserIds:[mgr.userId!,reviewer.userId!],reviewIds:[reviewId],pbtAchievement:null,mode:'after'});
    const request=randomUUID(),first=await perf.sendCalibrationMessage(reviewer,id,'performance',null,request,'Set performance: Assessment subject: AE: Verified additional operational delivery.');
    expect(await perf.sendCalibrationMessage(reviewer,id,'performance',null,request,'Set performance: Assessment subject: AE: Verified additional operational delivery.')).toEqual(first);
    let v=await perf.getOnehrCalibration(reviewer,id);expect(v.rows[0].entry.performance).toBeNull();expect(v.session.revision).toBe(1);expect(v.held.performance?.lines).toMatchObject([{reviewId,band:'AE',reason:'Verified additional operational delivery.'}]);
    expect((await perf.getOnehrCalibration(mgr,id)).held).toEqual({});expect((await perf.getCalibrationConversation(mgr,id,'performance')).messages).toEqual([]);
    expect(await withTenant(self,tx=>tx.select().from(schema.calibrationConversation))).toEqual([]);
    await expect(withTenant(reviewer,tx=>tx.update(schema.calibrationConversation).set({held:{lines:[{reviewId:randomUUID(),sessionRevision:1,axis:'performance',band:'AE',reason:'Forged scope'}],focus:null,requestId:null}}).where(eq(schema.calibrationConversation.sessionId,id)))).rejects.toThrow();
    await expect(perf.sendCalibrationMessage(reviewer,id,'performance',0,randomUUID(),'Save department performance: Assessment subject: AE: Verified additional operational delivery.')).rejects.toThrow(/conversation changed/);
    expect((await perf.getOnehrCalibration(reviewer,id)).rows[0].entry.performance).toBeNull();
    const final=await perf.sendCalibrationMessage(reviewer,id,'performance',first.revision,randomUUID(),'Save department performance: Assessment subject: AE: Verified additional operational delivery.');
    v=await perf.getOnehrCalibration(reviewer,id);expect(v.rows[0].entry).toMatchObject({performance:'AE',performanceNote:'Verified additional operational delivery.',performanceLockedAt:expect.any(Date)});expect(v.held.performance?.lines).toEqual([]);expect(final.messages.filter(m=>m.kind==='action')).toHaveLength(1);
    await expect(perf.sendCalibrationMessage(reviewer,id,'performance',final.revision,randomUUID(),'Set performance: Assessment subject: ME: Rewrite a confirmed decision.')).rejects.toThrow(/locked/);
    expect((await perf.getCalibrationConversation(reviewer,id,'performance')).revision).toBe(final.revision);expect(generateDraft).not.toHaveBeenCalled();
  });
  it('keeps natural calibration moves as department drafts and reuses only the actor’s saved wording',async()=>{
    await complete();const reviewer=peers[0].ctx,id=await perf.createOnehrCalibration(a,cycleId,{name:'Natural department chat',companyId:b.companyId,tier:'hod',reviewerUserIds:[mgr.userId!,reviewer.userId!],reviewIds:[reviewId],pbtAchievement:null,mode:'after'});
    const first=await perf.sendCalibrationMessage(reviewer,id,'performance',null,randomUUID(),'Move Assessment subject to Above Expectation because Verified extra service delivery.');
    const next=await perf.sendCalibrationMessage(reviewer,id,'performance',first.revision,randomUUID(),'Mark Assessment subject as Outstanding with this remark');
    const v=await perf.getOnehrCalibration(reviewer,id);expect(v.rows[0].entry.performance).toBeNull();expect(v.held.performance?.lines).toMatchObject([{band:'OU',reason:'Verified extra service delivery.'}]);
    await expect(perf.sendCalibrationMessage(mgr,id,'performance',null,randomUUID(),'Mark Assessment subject as Outstanding with this remark')).rejects.toThrow(/explanation/);
    expect((await perf.getCalibrationConversation(mgr,id,'performance')).messages).toEqual([]);expect(next.messages.at(-1)?.kind).toBe('draft');expect(generateDraft).not.toHaveBeenCalled();
  });
  it('answers Performance help from the native knowledge base without exposing restricted or archived articles',async()=>{
    const {seedGuides}=await import('../db/seed-guides');await seedGuides(owner.db,b.tenantId);
    await owner.db.insert(schema.kbDocument).values([{tenantId:b.tenantId,kind:'article',title:'Calibration HR secret',body:'Calibration restricted private words.',category:'performance-faq',audience:'hr_admin'},{tenantId:b.tenantId,kind:'article',title:'Calibration archived',body:'Calibration archived private words.',category:'performance-faq',audience:'employee',archivedAt:new Date()}]);
    const response=await perf.sendReviewMessage(self,reviewId,'competency',null,randomUUID(),'Help: calibration restricted archived private');
    expect(response.messages.at(-1)?.text).toContain('From the Knowledge Base:');expect(response.messages.at(-1)?.text).not.toMatch(/restricted private|archived private/);expect(response.draftUpdated).toBe(false);expect((await view(self)).drafts).toEqual([]);
    await perf.assignOnehrPanel(a,reviewId,(await view(a)).revision,peers.map(p=>({employmentId:p.employmentId,relationship:'peer'})));
    const request=(await perf.onehrAssignments(peers[0].ctx)).feedback.find(f=>f.subject==='Assessment subject')!;
    const feedbackHelp=await perf.sendFeedbackMessage(peers[0].ctx,reviewId,request.id,null,randomUUID(),'Help: STAR');expect(feedbackHelp.messages.at(-1)?.text).toContain('From the Knowledge Base:');expect(feedbackHelp.draftUpdated).toBe(false);expect((await perf.getOnehrFeedback(peers[0].ctx,request.id)).draft).toBeNull();
    await complete();const id=await perf.createOnehrCalibration(a,cycleId,{name:'Help scope',companyId:b.companyId,tier:'hod',reviewerUserIds:[mgr.userId!],reviewIds:[reviewId],pbtAchievement:null,mode:'after'});
    const answer=await perf.sendCalibrationMessage(mgr,id,'performance',null,randomUUID(),'Help: calibration harsher');expect(answer.messages.at(-1)?.text).toContain('What calibration is');expect((await perf.getOnehrCalibration(mgr,id)).rows[0].entry.performance).toBeNull();expect(generateDraft).not.toHaveBeenCalled();
  });
  it('agrees selected department rows atomically and labels an unfinished manager review provisional without storing a rating',async()=>{
    await complete();const [pending]=await owner.db.select().from(schema.onehrReview).where(and(eq(schema.onehrReview.cycleId,cycleId),eq(schema.onehrReview.employmentId,peers[1].employmentId)));
    const id=await perf.createOnehrCalibration(a,cycleId,{name:'Selected department rows',companyId:b.companyId,tier:'hod',reviewerUserIds:[mgr.userId!],reviewIds:[reviewId,pending.reviewId],pbtAchievement:null,mode:'after'});
    await expect(perf.lockOnehrCalibration(mgr,id,1,'','performance')).rejects.toThrow(/Save each department/);
    let v=await perf.getOnehrCalibration(mgr,id);expect(v.rows.find(r=>r.entry.reviewId===pending.reviewId)).toMatchObject({currentPerformance:'UA',performanceSource:'default',canAgreePerformance:false,entry:{performance:null}});
    await expect(perf.agreeAssessmentDepartment(mgr,id,v.session.revision,'performance',[reviewId,pending.reviewId])).rejects.toThrow(/Assign a band/);
    v=await perf.getOnehrCalibration(mgr,id);expect(v.session.revision).toBe(1);expect(v.rows.every(r=>!r.entry.performanceLockedAt)).toBe(true);
    await perf.sendCalibrationMessage(mgr,id,'performance',null,randomUUID(),'Set performance: Assessment subject: AE: Prepared wider delivery for review.');
    await perf.agreeAssessmentDepartment(mgr,id,v.session.revision,'performance',[reviewId]);v=await perf.getOnehrCalibration(mgr,id);expect(v.held.performance).toMatchObject({lines:[],focus:null,requestId:null});expect(v.rows.find(r=>r.entry.reviewId===reviewId)?.entry).toMatchObject({performance:'ME',performanceLockedAt:expect.any(Date)});expect(v.rows.find(r=>r.entry.reviewId===pending.reviewId)?.entry.performance).toBeNull();
  });
  it('answers natural calibration queries from fresh scoped facts and opens a person without moving or locking them',async()=>{
    await complete();const reviewer=peers[0].ctx,id=await perf.createOnehrCalibration(a,cycleId,{name:'Query cohort',companyId:b.companyId,tier:'bu',reviewerUserIds:[reviewer.userId!],reviewIds:[reviewId],pbtAchievement:null,mode:'after'});
    vi.mocked(resolveActiveAiConfig).mockImplementation(issuedFixtureConfig);
    vi.mocked(generateDraft).mockResolvedValue('{"action":"distribution"}');
    const first=await perf.sendCalibrationMessage(reviewer,id,'performance',null,randomUUID(),'How are the performance bands spread across my cohort?');
    expect(first.messages.at(-1)?.text).toContain('ME: 1');
    const prompt=vi.mocked(generateDraft).mock.calls[0][1].prompt;expect(prompt).not.toContain('Assessment subject');expect(JSON.parse(prompt)).toEqual({action:'distribution'});expect(prompt).not.toContain('primaryEmail');expect(prompt).not.toContain('anonymousFeedback');expect(prompt).not.toContain('salary');
    const words='Could you explain Assessment subject?',start=words.indexOf('Assessment subject');
    vi.mocked(generateDraft).mockResolvedValue('{"action":"person"}');
    const request=randomUUID(),second=await perf.sendCalibrationMessage(reviewer,id,'performance',first.revision,request,words);
    expect(second.messages.at(-1)?.text).toContain('manager: ME');let v=await perf.getOnehrCalibration(reviewer,id);
    expect(v.held.performance).toMatchObject({focus:reviewId,lines:[],requestId:request});expect(v.rows[0].entry.performance).toBeNull();expect(v.session.revision).toBe(1);
    const calls=vi.mocked(generateDraft).mock.calls.length;expect(await perf.sendCalibrationMessage(reviewer,id,'performance',first.revision,request,words)).toEqual(second);expect(generateDraft).toHaveBeenCalledTimes(calls);
    const third=await perf.sendCalibrationMessage(reviewer,id,'performance',second.revision,randomUUID(),'Suggest to framework');expect(third.messages.at(-1)?.text).toContain('Tolerance: 1');
    const fourth=await perf.sendCalibrationMessage(reviewer,id,'performance',third.revision,randomUUID(),'Lock calibration');expect(fourth.messages.at(-1)?.text).toContain('Nothing has been locked');
    v=await perf.getOnehrCalibration(reviewer,id);expect(v.session.lockedAt).toBeNull();expect(v.rows[0].entry.performance).toBeNull();expect(generateDraft).toHaveBeenCalledTimes(calls);
    await perf.setAssessmentAiSwitch({...a,grants:[{role:'hr_admin',companyId:null}]},'calib',false);
    await perf.sendCalibrationMessage(reviewer,id,'performance',fourth.revision,randomUUID(),'Could you explain the distribution?');expect(generateDraft).toHaveBeenCalledTimes(calls);
  });
  it('rejects a calibration query when its cohort or feature access changes during the provider call',async()=>{
    await complete();const reviewer=peers[0].ctx,id=await perf.createOnehrCalibration(a,cycleId,{name:'Fresh query cohort',companyId:b.companyId,tier:'bu',reviewerUserIds:[reviewer.userId!],reviewIds:[reviewId],pbtAchievement:null,mode:'after'});
    vi.mocked(resolveActiveAiConfig).mockImplementation(issuedFixtureConfig);
    vi.mocked(generateDraft).mockImplementationOnce(async()=>{await perf.setAssessmentAiSwitch({...a,grants:[{role:'hr_admin',companyId:null}]},'calib',false);return '{"action":"distribution"}';});
    await expect(perf.sendCalibrationMessage(reviewer,id,'performance',null,randomUUID(),'How are the bands distributed?')).rejects.toThrow(/changed/);
    expect((await perf.getCalibrationConversation(reviewer,id,'performance')).messages).toEqual([]);
    await perf.setAssessmentAiSwitch({...a,grants:[{role:'hr_admin',companyId:null}]},'calib',true);
    vi.mocked(generateDraft).mockImplementationOnce(async()=>{await owner.db.update(schema.onehrCalibration).set({reviewerUserIds:[]}).where(eq(schema.onehrCalibration.id,id));return '{"action":"distribution"}';});
    await expect(perf.sendCalibrationMessage(reviewer,id,'performance',null,randomUUID(),'How are the bands distributed?')).rejects.toThrow(/removed/);
    expect(await withTenant(reviewer,tx=>tx.select().from(schema.calibrationConversation))).toEqual([]);
  });
  it('keeps BU chat moves reversible, never locks through chat, and keeps the Group conversation read-only',async()=>{
    await complete();const reviewer=peers[0].ctx;
    const make=(tier:'bu'|'group')=>perf.createOnehrCalibration(a,cycleId,{name:`${tier} chat`,companyId:b.companyId,tier,reviewerUserIds:[reviewer.userId!],reviewIds:[reviewId],pbtAchievement:100,mode:'after'});
    const id=await make('bu');let response=await perf.sendCalibrationMessage(reviewer,id,'performance',null,randomUUID(),'Set performance: Assessment subject: AE: Verified additional delivery.');
    let v=await perf.getOnehrCalibration(reviewer,id);expect(v.rows[0].entry.performance).toBe('AE');expect(v.rows[0].entry.performanceLockedAt).toBeNull();expect(v.rows[0].currentPerformance).toBe('ME');
    response=await perf.sendCalibrationMessage(reviewer,id,'performance',response.revision,randomUUID(),'Set performance: Assessment subject: ME: Retain the incoming band.');
    response=await perf.sendCalibrationMessage(reviewer,id,'performance',response.revision,randomUUID(),'Lock calibration');v=await perf.getOnehrCalibration(reviewer,id);expect(v.session.lockedAt).toBeNull();expect(v.rows[0].entry.performance).toBe('ME');expect(response.messages.some(m=>m.kind==='guide'&&m.text.includes('Locking calibration remains a separate confirmation.'))).toBe(true);
    const group=await make('group');await expect(perf.sendCalibrationMessage(reviewer,group,'performance',null,randomUUID(),'Set performance: Assessment subject: OU: Unsupported conversation decision.')).rejects.toThrow(/read-only/);expect((await perf.getCalibrationConversation(reviewer,group,'performance')).messages).toEqual([]);
    await owner.db.update(schema.onehrCalibration).set({reviewerUserIds:[]}).where(eq(schema.onehrCalibration.id,id));await expect(perf.getCalibrationConversation(reviewer,id,'performance')).rejects.toThrow(/removed/);expect(await withTenant(reviewer,tx=>tx.select().from(schema.calibrationConversation).where(eq(schema.calibrationConversation.sessionId,id)))).toEqual([]);
  });
  it('moves only changed Talent Box axes, preserves first origins and lets untouched bands follow later confirmations',async()=>{
    await complete();const reviewer=peers[0].ctx;
    const make=(tier:'bg'|'hod')=>perf.createOnehrCalibration(a,cycleId,{name:`${tier} movement origins`,companyId:b.companyId,tier,reviewerUserIds:[reviewer.userId!],reviewIds:[reviewId],pbtAchievement:null,mode:'after'});
    const bg=await make('bg');const move=(performance:'ME'|'AE'|null,potential:'Low'|'Mid'|'High'|null)=>perf.moveAssessmentTalentBox(reviewer,bg,revision,{reviewId,performance,potential,performanceNote:'Verified delivery context.',potentialNote:'Verified development context.'});let revision=1;
    let v=await perf.getOnehrCalibration(reviewer,bg);const incoming=v.rows[0].currentPotential!;
    await move('ME',incoming);v=await perf.getOnehrCalibration(reviewer,bg);expect(v.session.revision).toBe(1);expect(v.rows[0].entry).toMatchObject({performance:null,potential:null,originalPerformance:null,originalPotential:null});
    const changed=incoming==='Low'?'High':'Low';await move('ME',changed);v=await perf.getOnehrCalibration(reviewer,bg);revision=v.session.revision;
    expect(v.rows[0].entry).toMatchObject({performance:null,potential:changed,originalPerformance:null,originalPotential:incoming,seenPotential:incoming,performanceNote:''});expect(v.rows[0].movement.moved).toBe(true);
    const [event]=await owner.db.select({payload:schema.domainEvent.payload}).from(schema.domainEvent).where(and(eq(schema.domainEvent.aggregateId,bg),eq(schema.domainEvent.eventType,'onehr.calibration-recorded'))).orderBy(schema.domainEvent.occurredAt,schema.domainEvent.id);expect(event.payload).toMatchObject({axis:'potential',next:{potential:changed}});expect((event.payload as {next:Record<string,unknown>}).next).not.toHaveProperty('performance');
    await move(null,'Mid');v=await perf.getOnehrCalibration(reviewer,bg);revision=v.session.revision;expect(v.rows[0].entry).toMatchObject({performance:null,potential:'Mid',originalPotential:incoming,seenPotential:changed});
    await move(null,incoming);v=await perf.getOnehrCalibration(reviewer,bg);revision=v.session.revision;expect(v.rows[0].movement.moved).toBe(false);expect(v.rows[0].entry.originalPotential).toBe(incoming);
    const hod=await make('hod');await perf.saveOnehrCalibration(reviewer,hod,1,{reviewId,axis:'performance',performance:'AE',potential:null,performanceNote:'New confirmed lower-tier delivery.',potentialNote:''});
    v=await perf.getOnehrCalibration(reviewer,bg);expect(v.rows[0]).toMatchObject({currentPerformance:'ME',performanceSource:'manager',entry:{performance:null}});
    await perf.lockOnehrCalibration(reviewer,hod,(await perf.getOnehrCalibration(reviewer,hod)).session.revision,'','performance');
    v=await perf.getOnehrCalibration(reviewer,bg);expect(v.rows[0]).toMatchObject({currentPerformance:'AE',performanceSource:'hod',entry:{performance:null}});
    await perf.lockOnehrCalibration(reviewer,bg,revision,'');v=await perf.getOnehrCalibration(reviewer,bg);revision=v.session.revision;
    expect(v.rows[0].entry).toMatchObject({performance:'AE',performancePinned:true,performancePinSource:'hod',originalPerformance:null,potentialPinned:false,originalPotential:incoming});expect(v.rows[0].movement.moved).toBe(false);
    await expect(move('AE',changed)).rejects.toThrow(/locked/);
    await perf.unlockOnehrCalibration(a,bg,revision,'Review the box again.');v=await perf.getOnehrCalibration(reviewer,bg);revision=v.session.revision;
    expect(v.rows[0].entry).toMatchObject({performance:null,performancePinned:false,performancePinSource:null,originalPerformance:null,potential:incoming,originalPotential:incoming});
    await move('ME',incoming);v=await perf.getOnehrCalibration(reviewer,bg);expect(v.rows[0].entry).toMatchObject({performance:'ME',originalPerformance:'AE',seenPerformance:'AE'});
    const control=await withTenant(reviewer,tx=>tx.update(schema.onehrCalibrationEntry).set({performanceNote:'Allowed review note.'}).where(eq(schema.onehrCalibrationEntry.id,v.rows[0].entry.id)).returning({id:schema.onehrCalibrationEntry.id}));expect(control).toHaveLength(1);
    await expect(withTenant(reviewer,tx=>tx.update(schema.onehrCalibrationEntry).set({originalPerformance:'OU'}).where(eq(schema.onehrCalibrationEntry.id,v.rows[0].entry.id)))).rejects.toMatchObject({cause:expect.objectContaining({message:'The first calibration origin is immutable'})});
    await expect(perf.moveAssessmentTalentBox(self,bg,v.session.revision,{reviewId,performance:'AE',potential:null,performanceNote:'',potentialNote:''})).rejects.toThrow(/not found|removed|calibrated/);
  });
  it('keeps saved department bands private upstream until separate submission and shares only confirmed trail steps',async()=>{
    await complete();const reviewer=peers[0].ctx,other=peers[1].ctx;
    const make=(tier:'hod'|'bu'|'bg',who=reviewer)=>perf.createOnehrCalibration(a,cycleId,{name:`${tier} submitted trail`,companyId:b.companyId,tier,reviewerUserIds:[who.userId!],reviewIds:[reviewId],pbtAchievement:null,mode:'after'});
    const hod=await make('hod'),bu=await make('bu',other),bg=await make('bg',other);
    expect((await perf.getOnehrCalibration(reviewer,hod)).canSubmit.pm).toBe(false);
    await perf.saveOnehrCalibration(reviewer,hod,1,{reviewId,axis:'performance',performance:'AE',potential:null,performanceNote:'Held department delivery explanation.',potentialNote:''});
    expect((await perf.getOnehrCalibration(reviewer,hod)).canSubmit.pm).toBe(true);
    let v=await perf.getOnehrCalibration(other,bg);expect(v.rows[0]).toMatchObject({currentPerformance:'ME',performanceSource:'manager'});expect(v.rows[0].journey.find(j=>j.tier==='hod')?.performance).toBeNull();expect(v.rows[0].bandTrails.performance).toContainEqual({tier:'hod',band:null,state:'wait'});
    expect((await perf.getAssessmentInsightSource(other,reviewId,bg)).facts.trail).toEqual([]);
    expect((await perf.getAssessmentRatingRecords(a,cycleId)).rows.find(r=>r.reviewId===reviewId)?.snapshot).toMatchObject({performance:'ME',tiers:{hod:{performance:null}}});
    await perf.lockOnehrCalibration(reviewer,hod,2,'','performance');v=await perf.getOnehrCalibration(other,bg);expect(v.rows[0]).toMatchObject({currentPerformance:'AE',performanceSource:'hod'});expect(v.rows[0].bandTrails.performance).toContainEqual({tier:'hod',band:'AE',state:'moved'});
    await perf.saveOnehrCalibration(other,bu,1,{reviewId,axis:'performance',performance:'BE',potential:null,performanceNote:'Private BU working judgement.',potentialNote:''});v=await perf.getOnehrCalibration(other,bg);expect(v.rows[0].journey.find(j=>j.tier==='bu')?.performance).toBeNull();expect(v.rows[0].bandTrails.performance).toContainEqual({tier:'bu',band:null,state:'wait'});expect(v.rows[0].currentPerformance).toBe('AE');
  });
  it('uses submitted self potential until assigned competency is reviewed while keeping genuine interim calculations available',async()=>{
    await complete(false);const reviewer=peers[0].ctx;
    const make=(tier:'hod'|'bg')=>perf.createOnehrCalibration(a,cycleId,{name:`${tier} potential source`,companyId:b.companyId,tier,reviewerUserIds:[reviewer.userId!],reviewIds:[reviewId],pbtAchievement:null,mode:'after'});
    const hod=await make('hod'),bg=await make('bg');expect((await view()).potential).toBeNull();expect((await view(a)).potential).toBeNull(); // Held from the line manager and from an administrator who is not a reviewer of the calibration.
    let v=await perf.getOnehrCalibration(reviewer,bg);expect(v.rows[0]).toMatchObject({currentPotential:'Low',potentialSource:'self',managerPotential:null,potentialPct:null,canAgreePotential:false});expect(v.rows[0].bandTrails.potential).toContainEqual({tier:'manager',band:null,state:'none'});
    expect((await perf.getOnehrCalibration(reviewer,hod)).rows[0]).toMatchObject({currentPotential:'Low',potentialSource:'default',managerPotential:null,potentialPct:null});
    await perf.saveOnehrCalibration(reviewer,hod,1,{reviewId,axis:'potential',performance:null,potential:'High',performanceNote:'',potentialNote:'Human decision while the manager competency review is still pending.'});expect((await perf.getOnehrCalibration(reviewer,bg)).rows[0].currentPotential).toBe('Low');
    await perf.lockOnehrCalibration(reviewer,hod,2,'','potential');v=await perf.getOnehrCalibration(reviewer,bg);expect(v.rows[0]).toMatchObject({currentPotential:'High',potentialSource:'hod',managerPotential:null});
    await perf.submitOnehrCompetencies(mgr,reviewId,(await view()).revision,{'skill-1':{answer:'yes',remark:'Observed delivery'},'skill-2':{answer:'yes',remark:'Observed skill'}},true,'Seen in delivery across the year.');v=await perf.getOnehrCalibration(reviewer,bg);expect(v.rows[0].managerPotential).toBe('High');expect(v.rows[0].potentialSource).toBe('hod');
  });
  it('records a provisional Talent Box origin only when explicitly moved',async()=>{
    const reviewer=peers[0].ctx,id=await perf.createOnehrCalibration(a,cycleId,{name:'Provisional box',companyId:b.companyId,tier:'bg',reviewerUserIds:[reviewer.userId!],reviewIds:[reviewId],pbtAchievement:null,mode:'after'});
    let v=await perf.getOnehrCalibration(reviewer,id);expect(v.rows[0]).toMatchObject({currentPerformance:'UA',performanceSource:'default',currentPotential:'Low',potentialSource:'default',entry:{performance:null,potential:null}});
    await perf.moveAssessmentTalentBox(reviewer,id,1,{reviewId,performance:'ME',potential:null,performanceNote:'Human review of provisional evidence.',potentialNote:''});
    v=await perf.getOnehrCalibration(reviewer,id);expect(v.rows[0].entry).toMatchObject({performance:'ME',originalPerformance:'UA',seenPerformance:'UA',potential:null});expect(v.rows[0].movement).toMatchObject({moved:true,fromCategory:'PIP/Improvement'});
    await perf.moveAssessmentTalentBox(reviewer,id,2,{reviewId,performance:'AE',potential:null,performanceNote:'Further review.',potentialNote:''});v=await perf.getOnehrCalibration(reviewer,id);expect(v.rows[0].entry).toMatchObject({performance:'AE',originalPerformance:'UA',seenPerformance:'ME',potential:null});
    expect(v.rows[0].movement.moved).toBe(true);
  });
  it('keeps the Group PM table separate from the dual-axis Talent Box and starts PM calls from the line manager',async()=>{
    await complete();const reviewer=peers[0].ctx;
    const make=(tier:'hod'|'group',reviewIds=[reviewId])=>perf.createOnehrCalibration(a,cycleId,{name:`${tier} source rules`,companyId:b.companyId,tier,reviewerUserIds:[reviewer.userId!],reviewIds,pbtAchievement:100,mode:'after'});
    const hod=await make('hod');await perf.saveOnehrCalibration(reviewer,hod,1,{reviewId,axis:'performance',performance:'AE',potential:null,performanceNote:'Verified extra delivery.',potentialNote:''});
    await perf.lockOnehrCalibration(reviewer,hod,(await perf.getOnehrCalibration(reviewer,hod)).session.revision,'','performance');
    const group=await make('group');let v=await perf.getOnehrCalibration(reviewer,group,'performance');expect(v).toMatchObject({axes:{pm:true,pot:false},rows:[{currentPerformance:'ME',priorPerformance:'AE',performanceSource:'manager',canWrite:{pm:true,pot:false}}]});
    await perf.saveOnehrCalibration(reviewer,group,1,{reviewId,axis:'performance',performance:'ME',potential:'Low',performanceNote:'',potentialNote:'Ignored by the PM table.'});
    expect((await perf.getOnehrCalibration(reviewer,group)).rows[0].entry.potential).toBeNull();
    await perf.lockOnehrCalibration(reviewer,group,2,'','performance',reviewId);v=await perf.getOnehrCalibration(reviewer,group,'performance');expect(v.rows[0].entry).toMatchObject({performance:'ME',potential:null,potentialLockedAt:null,performanceLockedAt:expect.any(Date)});
    // The standalone Group Talent Box retains the source's second axis and separate lock.
    await perf.saveOnehrCalibration(reviewer,group,3,{reviewId,axis:'potential',performance:null,potential:'Low',performanceNote:'',potentialNote:'Reviewed the Group Talent Box.'});
    await perf.lockOnehrCalibration(reviewer,group,4,'','potential',reviewId);expect((await perf.getOnehrCalibration(reviewer,group)).rows[0].entry).toMatchObject({potential:'Low',potentialLockedAt:expect.any(Date),lockedAt:expect.any(Date)});
    const [pending]=await owner.db.select().from(schema.onehrReview).where(and(eq(schema.onehrReview.cycleId,cycleId),eq(schema.onehrReview.employmentId,peers[1].employmentId)));
    const unfinished=await make('group',[pending.reviewId]);v=await perf.getOnehrCalibration(reviewer,unfinished,'performance');expect(v.rows[0]).toMatchObject({currentPerformance:null,canWrite:{pm:false,pot:false}});
    await expect(perf.saveOnehrCalibration(reviewer,unfinished,1,{reviewId:pending.reviewId,axis:'performance',performance:'UA',potential:null,performanceNote:'Direct assignment must fail.',potentialNote:''})).rejects.toThrow(/line manager rating/);
    await expect(perf.lockOnehrCalibration(reviewer,unfinished,1,'','performance',pending.reviewId)).rejects.toThrow(/line manager rating/);
  });
  it('APR-022 on the Group performance list: a changed call saves with no reason, and a given reason is stored and audited',async()=>{
    await complete();const reviewer=peers[0].ctx;
    const others=await owner.db.select().from(schema.onehrReview).where(and(eq(schema.onehrReview.cycleId,cycleId),inArray(schema.onehrReview.employmentId,peers.slice(1).map(p=>p.employmentId)))).orderBy(schema.onehrReview.reviewId);
    const group=await perf.createOnehrCalibration(a,cycleId,{name:'Group list reasons',companyId:b.companyId,tier:'group',reviewerUserIds:[reviewer.userId!],reviewIds:[reviewId,...others.map(o=>o.reviewId)],pbtAchievement:null,mode:'after'});
    const rev=async()=>(await perf.getOnehrCalibration(reviewer,group)).session.revision;
    const list=async(band:'BE'|'ME'|'AE',note:string)=>perf.saveOnehrCalibration(reviewer,group,await rev(),{reviewId,axis:'performance',performance:band,potential:null,performanceNote:note,potentialNote:''});
    expect((await perf.getOnehrCalibration(reviewer,group,'performance')).rows.find(r=>r.entry.reviewId===reviewId)).toMatchObject({currentPerformance:'ME',canWrite:{pm:true}});
    const entry=async()=>(await perf.getOnehrCalibration(reviewer,group)).rows.find(r=>r.entry.reviewId===reviewId)?.entry;
    expect((await entry())?.performance).toBeNull();
    await list('AE','');// a changed call with an empty reason
    expect(await entry()).toMatchObject({performance:'AE',performanceNote:''});
    await list('BE','   ');// a changed call with a whitespace-only reason
    expect(await entry()).toMatchObject({performance:'BE',performanceNote:''});
    // The list page is not capped (business-exact); that is pinned against a live ceiling in onehr-service-talent-box.
    await list('AE','Group view of the full year.');// a given reason is stored
    expect(await entry()).toMatchObject({performance:'AE',performanceNote:'Group view of the full year.'});
    const events=await owner.db.select({payload:schema.domainEvent.payload}).from(schema.domainEvent).where(and(eq(schema.domainEvent.aggregateId,group),eq(schema.domainEvent.eventType,'onehr.calibration-recorded')));
    expect(events.map(e=>e.payload)).toContainEqual(expect.objectContaining({reviewId,axis:'performance',next:expect.objectContaining({performance:'BE',performanceNote:''})}));
    expect(events.map(e=>e.payload)).toContainEqual(expect.objectContaining({reviewId,axis:'performance',next:expect.objectContaining({performance:'AE',performanceNote:'Group view of the full year.'})}));
  });
  it('keeps final-band suggestions provisional, resolves weighted ties only by a reasoned HR decision and detects changed inputs',async()=>{
    await complete();const reviewer=peers[0].ctx;
    const make=(tier:'bg'|'group')=>perf.createOnehrCalibration(a,cycleId,{name:`${tier} final queue`,companyId:b.companyId,tier,reviewerUserIds:[reviewer.userId!],reviewIds:[reviewId],pbtAchievement:null,mode:tier==='group'?'blend':'after',bgWeight:50});
    const bg=await make('bg');await perf.saveOnehrCalibration(reviewer,bg,1,{reviewId,performance:'AE',potential:'High',performanceNote:'BG judgement.',potentialNote:''});await perf.lockOnehrCalibration(reviewer,bg,2,'');
    const group=await make('group');await perf.saveOnehrCalibration(reviewer,group,1,{reviewId,axis:'performance',performance:'ME',potential:null,performanceNote:'Group judgement.',potentialNote:''});
    let queue=await perf.getAssessmentFinalBands(a,group);expect(queue.rows[0]).toMatchObject({bg:'AE',group:null,draft:'ME',suggestion:null,waiting:'group',final:null,agreed:false});
    await expect(perf.getAssessmentFinalBands(reviewer,group)).rejects.toThrow(/administrator/);
    await expect(perf.decideAssessmentFinalBands(a,group,queue.sourceDigest,{action:'decide',reviewId,band:'ME'})).rejects.toThrow(/needs a reason/);
    await perf.lockAssessmentGroupPeople(reviewer,group,2,[reviewId]);
    await expect(perf.decideAssessmentFinalBands(a,group,queue.sourceDigest,{action:'decide',reviewId,band:'ME',reason:'Reviewed both calls.'})).rejects.toThrow(/changed/);
    queue=await perf.getAssessmentFinalBands(a,group);expect(queue.rows[0]).toMatchObject({bg:'AE',group:'ME',draft:null,suggestion:{band:null,tie:['ME','AE'],why:'halfway'},agreed:false});
    await expect(perf.decideAssessmentFinalBands(a,group,queue.sourceDigest,{action:'decide',reviewId,band:'ME'})).rejects.toThrow(/needs a reason/);
    await perf.decideAssessmentFinalBands(a,group,queue.sourceDigest,{action:'decide',reviewId,band:'ME',reason:'The completed outcomes support ME.'});
    queue=await perf.getAssessmentFinalBands(a,group);expect(queue.rows[0].final).toMatchObject({performance:'ME',reason:'The completed outcomes support ME.',by:expect.any(String),at:expect.any(String)});expect(queue.rows[0].final?.by).toBeTruthy();
    await perf.releaseOnehrResult(a,reviewId,'performance',true);expect((await view(self)).result?.performance).toBe('ME');
    const csv=parseCsv(await perf.exportAssessmentFinalBands(a,group));expect(csv).toHaveLength(2);expect(csv[0][0]).toBe('Employee ID');expect(csv[1].slice(5,7)).toEqual(['AE','ME']);expect(csv[1][8]).toBe('ME or AE');expect(csv[1][10]).toBe('The completed outcomes support ME.');
    await expect(perf.decideAssessmentFinalBands(reviewer,group,queue.sourceDigest,{action:'clear',reviewId})).rejects.toThrow(/administrator/);
    await perf.decideAssessmentFinalBands(a,group,queue.sourceDigest,{action:'clear',reviewId});queue=await perf.getAssessmentFinalBands(a,group);expect(queue.rows[0].final?.performance).toBeNull();expect((await view(self)).result?.performance).toBe('AE');
    await perf.decideAssessmentFinalBands(a,group,queue.sourceDigest,{action:'reopen',reviewId});expect((await perf.getAssessmentFinalBands(a,group)).rows[0]).toMatchObject({group:null,draft:'ME',suggestion:null});
  });
  it('accepts only clear suggestions in bulk, requires fresh mode weights and preserves the frozen Rewards boundary',async()=>{
    await complete();const reviewer=peers[0].ctx;
    const group=await perf.createOnehrCalibration(a,cycleId,{name:'Clear final decisions',companyId:b.companyId,tier:'group',reviewerUserIds:[reviewer.userId!],reviewIds:[reviewId],pbtAchievement:null,mode:'blend',bgWeight:50});
    await perf.saveOnehrCalibration(reviewer,group,1,{reviewId,performance:'AE',potential:'High',performanceNote:'Group confirms delivery.',potentialNote:'Group confirms potential.'});await perf.lockOnehrCalibration(reviewer,group,2,'');
    let queue=await perf.getAssessmentFinalBands(a,group);expect(queue.rows[0]).toMatchObject({suggestion:{band:null,tie:['ME','AE']},agreed:false});
    await expect(perf.decideAssessmentFinalBands(a,group,queue.sourceDigest,{action:'accept_agreed'})).rejects.toThrow(/No eligible/);
    await expect(perf.configureAssessmentGroupMode(reviewer,group,3,'after',50)).rejects.toThrow(/administrator/);
    await expect(withTenant(reviewer,tx=>tx.update(schema.onehrCalibration).set({bgWeight:75}).where(eq(schema.onehrCalibration.id,group)))).rejects.toMatchObject({cause:expect.objectContaining({message:'Performance administrator access is required'})});
    await expect(perf.configureAssessmentGroupMode(a,group,3,'blend',0)).rejects.toThrow();
    await perf.configureAssessmentGroupMode(a,group,3,'blend',25);
    await expect(perf.decideAssessmentFinalBands(a,group,queue.sourceDigest,{action:'decide',reviewId,band:'AE'})).rejects.toThrow(/changed/);
    queue=await perf.getAssessmentFinalBands(a,group);expect(queue.rows[0]).toMatchObject({suggestion:{band:'AE',tie:null},agreed:false});
    await perf.configureAssessmentGroupMode(a,group,4,'after',25);queue=await perf.getAssessmentFinalBands(a,group);expect(queue.session.bgWeight).toBe(50);expect(queue.rows[0].agreed).toBe(true);
    expect(await perf.decideAssessmentFinalBands(a,group,queue.sourceDigest,{action:'accept_agreed'})).toEqual({count:1});queue=await perf.getAssessmentFinalBands(a,group);expect(queue.rows[0].final?.performance).toBe('AE');expect(queue.rows[0].agreed).toBe(false);
    const [bu]=await owner.db.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId:b.companyId,code:'FINAL',name:'Final queue unit'}).returning();
    await owner.db.update(schema.assignment).set({businessUnitId:bu.id}).where(eq(schema.assignment.employmentId,subject.employmentId));await setCompensation(a,{employmentId:subject.employmentId,basicSalary:5000,effectiveFrom:`${year-2}-01-01`});
    const unitId=await createApprovedRewardUnit(a,{companyId:b.companyId,businessUnitId:bu.id,snapshotDate:todayInKualaLumpur(),name:'Final queue Rewards',year});let reward=await getRewardUnit(a,unitId);
    await expect(importOnehrRewardResults(a,unitId,reward.unit.revision)).rejects.toThrow(/No finalized assessment/);
    for(const kind of ['pip','promotion'] as const)await perf.confirmAssessmentTalentList(reviewer,group,(await perf.getOnehrCalibration(reviewer,group)).session.revision,kind);
    await perf.freezeOnehrReview(a,reviewId,(await view(a)).revision);await importOnehrRewardResults(a,unitId,reward.unit.revision);reward=await getRewardUnit(a,unitId);expect(rewardRowFor(reward,subject.employmentId).facts).toMatchObject({performance:'AE',talent:'SSTAR'});
    queue=await perf.getAssessmentFinalBands(a,group);expect(queue.rows[0].finalized).toBe(true);
    await expect(perf.decideAssessmentFinalBands(a,group,queue.sourceDigest,{action:'decide',reviewId,band:'OU',reason:'Must not rewrite a frozen result.'})).rejects.toThrow(/unfinalized/);
  });
  it('accepts several clear final bands as one operation through one canonical final-tier cohort',async()=>{
    await complete();const secondSelf=peers[1].ctx,[second]=await owner.db.select().from(schema.onehrReview).where(and(eq(schema.onehrReview.cycleId,cycleId),eq(schema.onehrReview.employmentId,peers[1].employmentId)));
    const secondView=async(ctx:SessionContext)=>{const v=await perf.getOnehrReview(ctx,second.reviewId);if(!v)throw Error('Missing second review');return v;},id=randomUUID();
    await perf.saveOnehrKpis(secondSelf,second.reviewId,(await secondView(secondSelf)).revision,[{id,title:'Deliver the service plan',description:'Verified service delivery',weightBp:10000,unit:'units',scoring:{mechanism:'A',method:'more',rates:[0,50,100,150,200]},moderatorEmploymentId:manager.employmentId}],true);
    await perf.approveOnehrScorecard(mgr,second.reviewId,(await secondView(mgr)).revision,true,'Agreed the service objective.');await perf.submitOnehrResults(secondSelf,second.reviewId,(await secondView(secondSelf)).revision,[{id,actual:100,note:'Completed the service plan.'}],'Completed the agreed service plan.');await perf.moderateOnehrKpi(mgr,second.reviewId,(await secondView(mgr)).revision,id,100,'Verified.');await perf.confirmOnehrPerformance(mgr,second.reviewId,(await secondView(mgr)).revision,'ME','');
    const reviewer=peers[0].ctx,group=await perf.createOnehrCalibration(a,cycleId,{name:'Several clear calls',companyId:b.companyId,tier:'group',reviewerUserIds:[reviewer.userId!],reviewIds:[reviewId,second.reviewId],pbtAchievement:null,mode:'after'});
    await perf.lockAssessmentGroupPeople(reviewer,group,1,[reviewId,second.reviewId]);let queue=await perf.getAssessmentFinalBands(a,group);expect(queue.rows.filter(r=>r.agreed)).toHaveLength(2);
    expect(await perf.decideAssessmentFinalBands(a,group,queue.sourceDigest,{action:'accept_agreed'})).toEqual({count:2});queue=await perf.getAssessmentFinalBands(a,group);expect(queue.rows.map(r=>r.final?.performance)).toEqual(['ME','ME']);expect(new Set(queue.rows.map(r=>r.final?.sessionId)).size).toBe(1);
    const records=await owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.aggregateId,queue.rows[0].final!.sessionId),eq(schema.domainEvent.eventType,'onehr.calibration-recorded')));expect(records).toHaveLength(2);
  });
  it('shows an empty final-band scope after participation is withdrawn without deleting its retained review',async()=>{
    const group=await perf.createOnehrCalibration(a,cycleId,{name:'Withdrawn final scope',companyId:b.companyId,tier:'group',reviewerUserIds:[mgr.userId!],reviewIds:[reviewId],pbtAchievement:null});
    const cycle=(await perf.getOnehrCycle(a,cycleId))!,participant=cycle.participants.find(p=>p.employmentId===subject.employmentId)!;
    await perf.setAssessmentParticipation(a,cycleId,cycle.revision,subject.employmentId,participant.revision,'remove');
    const queue=await perf.getAssessmentFinalBands(a,group);expect(queue.rows).toEqual([]);expect(parseCsv(await perf.exportAssessmentFinalBands(a,group))).toHaveLength(1);
    await expect(perf.decideAssessmentFinalBands(a,group,queue.sourceDigest,{action:'accept_agreed'})).rejects.toThrow(/No eligible/);
    expect(await owner.db.select().from(schema.onehrReview).where(eq(schema.onehrReview.reviewId,reviewId))).toHaveLength(1);expect(await owner.db.select().from(schema.onehrCalibrationEntry).where(eq(schema.onehrCalibrationEntry.sessionId,group))).toHaveLength(1);
  });
  it('keeps unfinished people out of final decisions and denies a named non-HR final reviewer at the database boundary',async()=>{
    const pending=(await owner.db.select().from(schema.onehrReview).where(and(eq(schema.onehrReview.cycleId,cycleId),eq(schema.onehrReview.employmentId,peers[1].employmentId))))[0];
    const group=await perf.createOnehrCalibration(a,cycleId,{name:'Unfinished final queue',companyId:b.companyId,tier:'group',reviewerUserIds:[peers[0].ctx.userId!],reviewIds:[pending.reviewId],pbtAchievement:null});
    const queue=await perf.getAssessmentFinalBands(a,group);expect(queue.rows[0]).toMatchObject({ready:false,suggestion:null,agreed:false,waiting:'manager'});
    await expect(perf.decideAssessmentFinalBands(a,group,queue.sourceDigest,{action:'decide',reviewId:pending.reviewId,band:'ME',reason:'Cannot bypass an unfinished review.'})).rejects.toThrow(/confirmed/);
    await expect(perf.decideAssessmentFinalBands(a,group,queue.sourceDigest,{action:'decide',reviewId,band:'ME',reason:'Cannot select outside this scope.'})).rejects.toThrow(/No eligible/);
    const final=await perf.createOnehrCalibration(a,cycleId,{name:'Legacy final reviewer',companyId:b.companyId,tier:'final',reviewerUserIds:[peers[0].ctx.userId!],reviewIds:[reviewId],pbtAchievement:null});
    expect(await withTenant(peers[0].ctx,tx=>tx.select().from(schema.onehrCalibrationEntry).where(eq(schema.onehrCalibrationEntry.sessionId,final)))).toEqual([]);
    await expect(perf.saveOnehrCalibration(peers[0].ctx,final,1,{reviewId,performance:'OU',potential:null,performanceNote:'Cannot make HR’s final call.',potentialNote:''})).rejects.toThrow();
    await expect(perf.saveOnehrCalibration(a,final,1,{reviewId,axis:'performance',performance:'OU',potential:null,performanceNote:'Manager must finish first.',potentialNote:''})).rejects.toThrow(/line manager rating/);
  });
  it('never opens the final tier to a live seat holder of the same company (WP-B2)',async()=>{
    const final=await perf.createOnehrCalibration(a,cycleId,{name:'Final with a seated leader',companyId:b.companyId,tier:'final',reviewerUserIds:[peers[0].ctx.userId!],reviewIds:[reviewId],pbtAchievement:null});
    await perf.appointLeaderSeat(a,{seatType:'bu_ceo',companyId:b.companyId,holderEmploymentId:peers[0].employmentId});
    expect(await withTenant(peers[0].ctx,async tx=>(await tx.execute<{ok:boolean;reviewer:boolean}>(sql`select app.onehr_calibration_access(${final}::uuid) as ok, app.onehr_calibration_reviewer(${final}::uuid,app.current_user_id()) as reviewer`))[0])).toEqual({ok:false,reviewer:false});
    expect(await withTenant(peers[0].ctx,tx=>tx.select().from(schema.onehrCalibrationEntry).where(eq(schema.onehrCalibrationEntry.sessionId,final)))).toEqual([]);
    await expect(withTenant(a,tx=>tx.update(schema.onehrCalibration).set({anchorKind:'bu_ceo'}).where(eq(schema.onehrCalibration.id,final)))).rejects.toThrow();
  });
  it('retains a locked BG call while a replacing Group call is still a draft',async()=>{
    await complete();const reviewer=peers[0].ctx;
    const make=(tier:'bg'|'group')=>perf.createOnehrCalibration(a,cycleId,{name:`${tier} precedence`,companyId:b.companyId,tier,reviewerUserIds:[reviewer.userId!],reviewIds:[reviewId],pbtAchievement:null,mode:tier==='group'?'replace':'after'});
    const bg=await make('bg');await perf.saveOnehrCalibration(reviewer,bg,1,{reviewId,performance:'AE',potential:'High',performanceNote:'BG delivery judgement.',potentialNote:''});await perf.lockOnehrCalibration(reviewer,bg,2,'');
    const group=await make('group');await perf.saveOnehrCalibration(reviewer,group,1,{reviewId,axis:'performance',performance:'ME',potential:null,performanceNote:'Group delivery judgement.',potentialNote:''});
    await perf.releaseOnehrResult(a,reviewId,'performance',true);expect((await view(self)).result?.performance).toBe('AE');
    await perf.lockOnehrCalibration(reviewer,group,2,'','performance',reviewId);expect((await view(self)).result?.performance).toBe('ME');
  });
  it('locks selected Group people atomically and reads organisation filters from the native assignment',async()=>{
    await complete();const reviewer=peers[0].ctx;
    const [pending]=await owner.db.select().from(schema.onehrReview).where(and(eq(schema.onehrReview.cycleId,cycleId),eq(schema.onehrReview.employmentId,peers[1].employmentId)));
    const id=await perf.createOnehrCalibration(a,cycleId,{name:'Group selection',companyId:b.companyId,tier:'group',reviewerUserIds:[reviewer.userId!],reviewIds:[reviewId,pending.reviewId],pbtAchievement:null,mode:'after'});
    const [department]=await owner.db.select().from(schema.department).where(eq(schema.department.id,b.deptA));
    let v=await perf.getOnehrCalibration(reviewer,id);expect(v.rows.find(r=>r.entry.reviewId===reviewId)?.department).toBe(department.name);
    await expect(perf.lockAssessmentGroupPeople(reviewer,id,1,[reviewId,pending.reviewId])).rejects.toThrow(/line manager rating/);
    v=await perf.getOnehrCalibration(reviewer,id);expect(v.session.revision).toBe(1);expect(v.rows.every(r=>!r.entry.performanceLockedAt)).toBe(true);
    await expect(perf.lockAssessmentGroupPeople(reviewer,id,1,[reviewId,randomUUID()])).rejects.toThrow(/Individual locking/);
    expect((await perf.getOnehrCalibration(reviewer,id)).session.revision).toBe(1);
    await perf.lockAssessmentGroupPeople(reviewer,id,1,[reviewId]);v=await perf.getOnehrCalibration(reviewer,id);expect(v.rows.find(r=>r.entry.reviewId===reviewId)?.entry.performanceLockedAt).toBeTruthy();expect(v.rows.find(r=>r.entry.reviewId===pending.reviewId)?.entry.performanceLockedAt).toBeNull();expect(v.session.lockedAt).toBeNull();expect((await perf.performanceWorkspace(reviewer)).find(i=>i.id===id)?.state).toBe('done');
    await expect(perf.lockAssessmentGroupPeople(reviewer,id,1,[pending.reviewId])).rejects.toThrow(/changed/);
  });
  it('projects closed calibration windows as read-only using the same guards as form and chat writes',async()=>{
    await complete();const reviewer=peers[0].ctx;
    const id=await perf.createOnehrCalibration(a,cycleId,{name:'Closed department',companyId:b.companyId,tier:'hod',reviewerUserIds:[reviewer.userId!],reviewIds:[reviewId],pbtAchievement:null,mode:'after'});
    await perf.updateOnehrWindows(a,cycleId,1,{pm_hod:{opensAt:null,closesAt:new Date(Date.now()-60_000).toISOString()}},'Department window ended.');
    const v=await perf.getOnehrCalibration(reviewer,id);expect(v.rows[0]).toMatchObject({canWrite:{pm:false,pot:true},openAxes:{pm:false,pot:true}});expect(v.canSubmit).toMatchObject({pm:false,pot:false});
    await expect(perf.saveOnehrCalibration(reviewer,id,1,{reviewId,axis:'performance',performance:'ME',potential:null,performanceNote:'',potentialNote:''})).rejects.toThrow(/closed/);
    await expect(perf.sendCalibrationMessage(reviewer,id,'performance',null,randomUUID(),'Set performance: Assessment subject: AE: Window ended.')).rejects.toThrow(/closed/);
    expect((await perf.getCalibrationConversation(reviewer,id,'performance')).messages).toEqual([]);
    await perf.saveOnehrCalibration(reviewer,id,1,{reviewId,axis:'potential',performance:null,potential:v.rows[0].currentPotential,performanceNote:'',potentialNote:'Potential review verified.'});
    expect((await perf.getOnehrCalibration(reviewer,id)).canSubmit).toMatchObject({pm:false,pot:true});
  });
  it('keeps overall development-plan feedback with the eligible line manager while co-reviewers can record conversations and goal comments',async()=>{
    const {matrix,goalId,plan}=await reviewerPlan();expect((await view()).planRemarkWriter).toBe(true);expect((await view(matrix.ctx)).planRemarkWriter).toBe(false);
    await expect(perf.reviewOnehrPlan(matrix.ctx,plan.id,plan.revision,'Overwrite overall feedback','Conversation')).rejects.toThrow(/eligible line manager/);
    await expect(withTenant(matrix.ctx,tx=>tx.update(schema.onehrPlan).set({managerComment:'Bypass form owner'}).where(eq(schema.onehrPlan.id,plan.id)))).rejects.toThrow();
    let response=await perf.sendReviewMessage(mgr,reviewId,'career',null,randomUUID(),'Career comment: Practise facilitation with an experienced colleague.');
    response=await perf.sendReviewMessage(mgr,reviewId,'career',response.revision,randomUUID(),'Plan comment: The planned workshop will develop facilitation.');
    const goal=await perf.sendReviewMessage(matrix.ctx,reviewId,'career',null,randomUUID(),'Goal comment: Facilitation: Include a retrospective after the workshop.');
    await expect(perf.sendReviewMessage(matrix.ctx,reviewId,'career',goal.revision,randomUUID(),'Plan comment: Replace the line manager feedback.')).rejects.toThrow(/eligible line manager/);
    const request=randomUUID(),closed=await perf.sendReviewMessage(matrix.ctx,reviewId,'career',goal.revision,request,'Close development plan: We discussed the workshop and reflection.');
    expect(await perf.sendReviewMessage(matrix.ctx,reviewId,'career',goal.revision,request,'Close development plan: We discussed the workshop and reflection.')).toEqual(closed);
    const final=(await view(self)).plans[0];expect(final).toMatchObject({status:'closed',managerComment:'The planned workshop will develop facilitation.',conversation:'We discussed the workshop and reflection.',conversationHeldOn:null});expect(final.goals.find(g=>g.id===goalId)?.managerComment).toBe('Include a retrospective after the workshop.');
    expect((await view(self)).careerProfile?.managerComment).toBe('Practise facilitation with an experienced colleague.');expect(generateDraft).not.toHaveBeenCalled();
  });
  it('keeps overall plan feedback with a line manager who approves no KPI, and passes it to the assigned co-reviewer once that login is out of use',async()=>{
    const {matrix,plan}=await reviewerPlan(true);expect((await view()).planRemarkWriter).toBe(true);expect((await view(matrix.ctx)).planRemarkWriter).toBe(false);
    await expect(perf.sendReviewMessage(matrix.ctx,reviewId,'career',null,randomUUID(),'Plan comment: Agreed learning actions for the assigned work.')).rejects.toThrow(/eligible line manager/);
    await expect(perf.reviewOnehrPlan(matrix.ctx,plan.id,(await view(matrix.ctx)).plans[0].revision,'Approver overwrite','')).rejects.toThrow(/eligible line manager/);
    await perf.reviewOnehrPlan(mgr,plan.id,(await view()).plans[0].revision,'Agreed learning actions for the year.','');
    expect((await view(matrix.ctx)).plans[0].managerComment).toBe('Agreed learning actions for the year.');expect((await view(self)).plans[0].managerComment).toBe('');
    await owner.db.update(schema.appUser).set({archivedAt:new Date()}).where(eq(schema.appUser.id,mgr.userId!));expect((await view(matrix.ctx)).planRemarkWriter).toBe(true);
    await perf.sendReviewMessage(matrix.ctx,reviewId,'career',null,randomUUID(),'Plan comment: Revised with the available assigned reviewer.');
    // Back in use: the remark someone else wrote is still shown to the line manager, who may change it.
    await owner.db.update(schema.appUser).set({archivedAt:null}).where(eq(schema.appUser.id,mgr.userId!));
    expect(await view()).toMatchObject({planRemarkWriter:true,plans:[{managerComment:'Revised with the available assigned reviewer.'}]});expect((await view(matrix.ctx)).planRemarkWriter).toBe(false);
    await perf.reviewOnehrPlan(mgr,plan.id,(await view()).plans[0].revision,'Revised with the available assigned reviewer.','We talked it through.',true);
    expect((await view(self)).plans[0]).toMatchObject({status:'closed',managerComment:'Revised with the available assigned reviewer.'});
  });
  it('confirms only explicit human KPI instructions, keeps the remaining private values and rolls back stale conversations',async()=>{
    const ids=[randomUUID(),randomUUID()],scoring={mechanism:'A' as const,method:'more' as const,rates:[0,50,100,150,200] as [number,number,number,number,number]};
    await perf.saveOnehrKpis(self,reviewId,(await view(self)).revision,ids.map((id,i)=>({id,title:`Delivery ${i+1}`,description:'',weightBp:5000,unit:'units',scoring,moderatorEmploymentId:manager.employmentId})),true);await perf.approveOnehrScorecard(mgr,reviewId,(await view()).revision,true,'');
    await perf.submitOnehrResults(self,reviewId,(await view(self)).revision,ids.map(id=>({id,actual:100,note:'Completed the planned delivery'})),'The agreed outcomes were delivered.');
    const lines=[{id:ids[0],actual:200,note:'Verified additional delivery against the ledger.'},{id:ids[1],actual:150,note:'Retain this second private numeric value and note.'}];
    await perf.saveAssessmentDraft(mgr,reviewId,(await view()).revision,null,{kind:'moderation',lines,remark:''});
    await expect(perf.sendReviewMessage(mgr,reviewId,'moderation',null,randomUUID(),'Confirm KPI: Delivery 1')).rejects.toThrow(/overall remark/);expect((await view()).kpis.every(k=>!k.locked)).toBe(true);expect((await perf.getReviewConversation(mgr,reviewId,'moderation')).messages).toEqual([]);
    let current=await view();await perf.saveAssessmentDraft(mgr,reviewId,current.revision,current.drafts.find(d=>d.kind==='moderation')!.revision,{kind:'moderation',lines,remark:'The ledger supports both additional deliveries.'});
    const request=randomUUID(),first=await perf.sendReviewMessage(mgr,reviewId,'moderation',null,request,'Confirm KPI: Delivery 1');current=await view();
    expect(current.kpis[0]).toMatchObject({locked:true,approvedActual:200});expect(current.kpis[1].locked).toBe(false);expect(current.drafts.find(d=>d.kind==='moderation')?.payload).toMatchObject({lines:[lines[1]],remark:'The ledger supports both additional deliveries.'});
    expect((await view(self)).reviewerRemarks).toEqual([]);expect(await perf.sendReviewMessage(mgr,reviewId,'moderation',null,request,'Confirm KPI: Delivery 1')).toEqual(first);
    await expect(perf.sendReviewMessage(mgr,reviewId,'moderation',0,randomUUID(),'Confirm all KPI results')).rejects.toThrow(/conversation changed/);expect((await view()).kpis[1].locked).toBe(false);
    const final=await perf.sendReviewMessage(mgr,reviewId,'moderation',first.revision,randomUUID(),'Confirm all KPI results');expect(final.messages.filter(m=>m.kind==='action')).toHaveLength(2);current=await view();expect(current.managerPerformance).toBe('AE');expect(current.kpis.every(k=>k.locked)).toBe(true);expect(current.drafts.filter(d=>d.kind==='moderation')).toEqual([]);expect(generateDraft).not.toHaveBeenCalled();
  });
  it('cannot turn an AI suggestion into a manager confirmation',async()=>{
    const id=randomUUID();await perf.saveOnehrKpis(self,reviewId,(await view(self)).revision,[{id,title:'Delivery',description:'',weightBp:10000,unit:'units',scoring:{mechanism:'A',method:'more',rates:[0,50,100,150,200]},moderatorEmploymentId:manager.employmentId}],true);await perf.approveOnehrScorecard(mgr,reviewId,(await view()).revision,true,'');await perf.submitOnehrResults(self,reviewId,(await view(self)).revision,[{id,actual:100,note:'Delivered the planned work'}],'Completed the agreed outcomes.');
    await prepareMockedSpend('performance_assistant');vi.mocked(resolveActiveAiConfig).mockImplementation(issuedFixtureConfig);vi.mocked(generateDraft).mockResolvedValue('{"commands":[{"action":"confirm_performance"}]}');
    const result=await perf.sendReviewMessage(mgr,reviewId,'moderation',null,randomUUID(),'Help me assess Delivery.');expect(generateDraft).toHaveBeenCalledOnce();expect(result.draftUpdated).toBe(false);expect((await view()).kpis[0].locked).toBe(false);expect((await view()).managerPerformance).toBeNull();
  });
  it('approves competency drafts through an explicit human instruction exactly once',async()=>{
    await complete(false);await perf.saveAssessmentDraft(mgr,reviewId,(await view()).revision,null,{kind:'competency_manager',answers:{'skill-1':{answer:'yes',remark:'Observed current-skill delivery.'},'skill-2':{answer:'no',remark:''}},remark:'Continue practising the future skill.'});
    const request=randomUUID(),first=await perf.sendReviewMessage(mgr,reviewId,'competency',null,request,'Approve competency review.');expect((await view()).competencyStatus).toBe('reviewed');expect((await view()).competencies.map(c=>c.manager)).toEqual(['yes','no']);expect(await perf.sendReviewMessage(mgr,reviewId,'competency',null,request,'Approve competency review.')).toEqual(first);expect(generateDraft).not.toHaveBeenCalled();
    await expect(perf.sendReviewMessage(self,reviewId,'competency',null,randomUUID(),'Approve competency review.')).rejects.toThrow(/assigned reviewer/);
  });
  it('preserves plan definitions after sharing, requires a career conversation to close, and audits year-round progress',async()=>{
    const goalId=randomUUID(),input={career:{aspiration:'Develop leadership',mobility:'stay',mobilityNote:'',targetProfileId:null},goals:[{id:goalId,area:'Facilitation',dueOn:`${year+1}-06-01`,onJob:'Facilitate planning',fromOthers:'',formalLearning:'',status:'not_started'}]};
    await perf.saveOnehrPlan(self,reviewId,null,input);
    const draft=(await view(self)).plans[0];expect(draft.status).toBe('draft');
    expect((await view(mgr)).plans).toEqual([]);expect((await view(a)).plans.map(p=>[p.id,p.status])).toEqual([[draft.id,'draft']]);expect((await view(a)).planStatus).toBe('draft');
    expect(await withTenant(mgr,tx=>tx.select().from(schema.onehrPlan).where(eq(schema.onehrPlan.id,draft.id)))).toEqual([]);
    await perf.saveOnehrPlan(self,reviewId,draft.revision,input,true);
    const plan=(await view()).plans[0];expect(plan.planYear).toBe(year+1);
    await expect(withTenant(self,tx=>tx.update(schema.onehrPlan).set({career:{aspiration:'Rewrite after sharing'}}).where(eq(schema.onehrPlan.id,plan.id)))).rejects.toMatchObject({cause:expect.objectContaining({message:expect.stringMatching(/The shared career plan is locked|definitions are immutable/)})});
    await perf.reviewOnehrPlan(mgr,plan.id,plan.revision,'Agreed','Discussed development and mobility',true);
    await perf.updateOnehrGoalProgress(self,plan.id,(await view()).plans[0].revision,goalId,'in_progress');
    await expect(perf.saveOnehrPlan(self,reviewId,(await view()).plans[0].revision,{career:{aspiration:'Changed',mobility:'stay',mobilityNote:'',targetProfileId:null},goals:[]})).rejects.toThrow(/locked/);
    await perf.acknowledgeOnehrPlan(self,plan.id,(await view()).plans[0].revision);expect((await view()).plans[0].acknowledgedAt).not.toBeNull();
    await owner.db.update(schema.reviewCycle).set({status:'closed'}).where(eq(schema.reviewCycle.id,cycleId));
    await expect(perf.saveOnehrPlan(self,reviewId,(await view(self)).plans[0].revision,input)).rejects.toThrow(/read-only/);
    await expect(perf.reviewOnehrPlan(mgr,plan.id,(await view()).plans[0].revision,'Rewrite','Another conversation',true)).rejects.toThrow(/read-only/);
    await expect(perf.updateOnehrGoalProgress(self,plan.id,(await view()).plans[0].revision,goalId,'done')).rejects.toThrow(/active assessment/);
  });
  it('keeps the career answers the employee\'s own: a manager comment only after sharing, no HR correction, and an audited plan reopening',async()=>{
    expect(await refused(perf.commentAssessmentCareerProfile(mgr,reviewId,null,'Discuss possible learning assignments.'))).toMatch(/employee must share the plan first|row-level security/);
    expect((await view(self)).careerProfile).toBeNull();
    await expect(perf.commentAssessmentCareerProfile(self,reviewId,null,'Own manager comment')).rejects.toThrow(/assigned manager/);
    const career={aspiration:'Develop facilitation',mobility:'stay',mobilityNote:'',targetProfileId:null};
    await expect(perf.saveAssessmentCareerProfile(mgr,reviewId,null,career)).rejects.toThrow(/administrator/);
    await perf.saveAssessmentCareerProfile(self,reviewId,null,career);
    let profile=(await view(self)).careerProfile!;
    expect(await refused(perf.commentAssessmentCareerProfile(mgr,reviewId,profile.revision,'Comment on a draft'))).toMatch(/share the plan first|changed/);
    await perf.saveOnehrPlan(self,reviewId,null,{career,careerRevision:profile.revision,goals:[{id:randomUUID(),area:'Facilitation',dueOn:'',onJob:'Lead a workshop',fromOthers:'',formalLearning:'',status:'not_started'}]},true);
    let plan=(await view(self)).plans[0];profile=(await view(self)).careerProfile!;
    await expect(perf.saveAssessmentCareerProfile(self,reviewId,profile.revision,{...career,aspiration:'Unapproved rewrite'})).rejects.toThrow();
    await perf.commentAssessmentCareerProfile(mgr,reviewId,profile.revision,'Discuss possible learning assignments.');
    await expect(perf.commentAssessmentCareerProfile(mgr,reviewId,profile.revision,'Stale comment')).rejects.toThrow(/changed/);
    profile=(await view(self)).careerProfile!;expect(profile.managerComment).toContain('learning assignments');
    expect(await refused(perf.saveAssessmentCareerProfile(a,reviewId,profile.revision,{...career,aspiration:'HR corrected career aspiration'}))).toMatch(/Only the employee/);
    expect((await view(self)).careerProfile?.career.aspiration).toBe(career.aspiration);
    expect((await view(self)).plans[0].career).toMatchObject({aspiration:career.aspiration});
    const corrections=await owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.aggregateId,reviewId),eq(schema.domainEvent.eventType,'onehr.career-profile-saved')));
    expect(corrections.length).toBeGreaterThan(0);expect(corrections.some(e=>(e.payload as {byAdmin?:boolean}).byAdmin===true)).toBe(false);expect(JSON.stringify(corrections)).not.toContain(career.aspiration);
    await perf.reviewOnehrPlan(mgr,plan.id,plan.revision,'Agreed plan','Recorded career discussion',true,reviewId,null);
    plan=(await view(self)).plans[0];expect(plan.status).toBe('closed');
    const reason='Asked to add a second goal';
    expect(await refused(perf.reopenAssessmentPlan(mgr,plan.id,plan.revision,reason))).toMatch(/administrator/);
    expect(await refused(perf.reopenAssessmentPlan(a,plan.id,plan.revision-1,reason))).toMatch(/changed/);
    expect(await refused(perf.reopenAssessmentPlan(a,plan.id,plan.revision,' '))).toMatch(/reason/);
    await perf.reopenAssessmentPlan(a,plan.id,plan.revision,reason);
    const reopened=(await view(self)).plans[0];expect(reopened).toMatchObject({status:'draft',conversation:'Recorded career discussion',acknowledgedAt:null});
    expect((await view(mgr)).plans).toEqual([]);expect((await view(a)).plans.map(p=>[p.id,p.status])).toEqual([[plan.id,'draft']]);expect((await view(a)).planStatus).toBe('draft');
    await perf.saveOnehrPlan(self,reviewId,reopened.revision,{career:{...career,aspiration:'Revised after HR reopened'},careerRevision:(await view(self)).careerProfile!.revision,goals:[{id:randomUUID(),area:'Teaching',dueOn:'',onJob:'Coach a colleague',fromOthers:'',formalLearning:'',status:'not_started'}]},true);
    expect((await view(self)).plans[0].status).toBe('shared');
    await withTenant(a,tx=>tx.update(schema.reviewCycle).set({status:'closed'}).where(eq(schema.reviewCycle.id,cycleId)));
    profile=(await view(self)).careerProfile!;
    expect(await refused(perf.saveAssessmentCareerProfile(a,reviewId,profile.revision,{...career,aspiration:'Current profile correction after archive'}))).toMatch(/read-only|Only the employee/);
    expect((await view(self)).careerProfile?.career.aspiration).toBe('Revised after HR reopened');
    expect((await view(self)).plans[0].career).toMatchObject({aspiration:'Revised after HR reopened'});
  });
  it('carries the career profile across periods and separates career comments from yearly goals',async()=>{
    const career={aspiration:'Develop architecture skills',mobility:'stay',mobilityNote:'',targetProfileId:null};
    await perf.saveAssessmentCareerProfile(self,reviewId,null,career);
    const saved=(await view(self)).careerProfile!;
    expect(await refused(perf.commentAssessmentCareerProfile(mgr,reviewId,saved.revision,'Consider facilitating the technical forum.'))).toMatch(/employee must share the plan first|row-level security/);
    await perf.saveAssessmentCareerProfile(self,reviewId,saved.revision,{...career,mobilityNote:'Open to a project rotation'});
    const {cycleId:mid}=await perf.createCycle(a,{name:'Second period',companyId:b.companyId,periodStart:`${year}-01-01`,periodEnd:`${year}-06-30`});
    const policy=defaultPolicy(framework);policy.kind='mid_year';await perf.configureOnehrCycle(a,mid,null,policy);await perf.openCycle(a,{cycleId:mid});
    const [current]=await owner.db.select().from(schema.onehrReview).where(and(eq(schema.onehrReview.cycleId,mid),eq(schema.onehrReview.employmentId,subject.employmentId)));
    // The mid-year review belongs to the year before: it never shows or takes the words of the later plan.
    expect(await perf.getOnehrReview(self,current.reviewId)).toMatchObject({careerProfile:null,careerInLaterPlan:true});
    await expect(perf.saveAssessmentCareerProfile(self,current.reviewId,(await view(self)).careerProfile!.revision,{...career,aspiration:'Older page'})).rejects.toThrow(/later plan/);
    await expect(perf.saveAssessmentCareerProfile(self,reviewId,saved.revision,{...career,aspiration:'Stale edit'})).rejects.toThrow(/changed/);
    await perf.saveOnehrPlan(self,reviewId,null,{career,goals:[{id:randomUUID(),area:'Facilitation',dueOn:'',onJob:'Lead a forum',fromOthers:'',formalLearning:'',status:'not_started'}]},true);
    await expect(perf.saveAssessmentCareerProfile(self,reviewId,(await view(self)).careerProfile!.revision,{...career,aspiration:'Changed after share'})).rejects.toThrow();
    await perf.commentAssessmentCareerProfile(mgr,reviewId,(await view(self)).careerProfile!.revision,'Consider facilitating the technical forum.');
    expect((await view(self)).careerProfile?.managerComment).toContain('technical forum');
    expect(JSON.stringify((await view(self)).plans[0].goals)).not.toContain('technical forum');
  });
  it('uses the previous year-end plan for mid-year review without reopening authoring',async()=>{
    const {cycleId:previous}=await perf.createCycle(a,{name:'Previous year-end',companyId:b.companyId,periodStart:`${year-1}-01-01`,periodEnd:`${year-1}-12-31`});
    await perf.configureOnehrCycle(a,previous,null);await perf.openCycle(a,{cycleId:previous});
    const [prior]=await owner.db.select().from(schema.onehrReview).where(and(eq(schema.onehrReview.cycleId,previous),eq(schema.onehrReview.employmentId,subject.employmentId)));
    const input={career:{aspiration:'Agreed annual development',mobility:'stay',mobilityNote:'',targetProfileId:null},goals:[{id:randomUUID(),area:'Coaching',dueOn:`${year}-12-31`,onJob:'Coach a colleague',fromOthers:'',formalLearning:'',status:'not_started'}]};
    await perf.saveOnehrPlan(self,prior.reviewId,null,input,true);
    const plan=(await perf.getOnehrReview(mgr,prior.reviewId))!.plans[0];await perf.reviewOnehrPlan(mgr,plan.id,plan.revision,'Agreed','Annual career conversation',true);
    const {cycleId:mid}=await perf.createCycle(a,{name:'Mid-year check-in',companyId:b.companyId,periodStart:`${year}-01-01`,periodEnd:`${year}-06-30`});
    const policy=defaultPolicy(framework);policy.kind='mid_year';await perf.configureOnehrCycle(a,mid,null,policy);await perf.openCycle(a,{cycleId:mid});
    const [current]=await owner.db.select().from(schema.onehrReview).where(and(eq(schema.onehrReview.cycleId,mid),eq(schema.onehrReview.employmentId,subject.employmentId)));
    const currentView=(await perf.getOnehrReview(self,current.reviewId))!;expect(currentView.planYear).toBe(year);expect(currentView.plans[0].id).toBe(plan.id);
    // The profile carries to the same plan year and forward to the next one.
    expect(currentView.careerProfile?.career.aspiration).toBe('Agreed annual development');
    expect((await view(self)).careerProfile?.career.aspiration).toBe('Agreed annual development');
    const progress=await perf.getAssessmentProgress(a,mid,{module:'career'});expect(progress.filter.module).toBe('career');expect(progress.rows.find(r=>r.reviewId===current.reviewId)?.cells.career).toMatchObject({state:'done',label:'plan_closed'});
    await expect(perf.saveOnehrPlan(self,current.reviewId,currentView.plans[0].revision,input)).rejects.toThrow(/year-end/);
    await perf.reviewOnehrPlan(mgr,plan.id,currentView.plans[0].revision,'Agreed','Mid-year career check-in',false,current.reviewId);
    const reviewed=(await perf.getOnehrReview(self,current.reviewId))!.plans[0];expect(reviewed.status).toBe('closed');expect(reviewed.conversation).toBe('Mid-year career check-in');
    await perf.updateOnehrGoalProgress(self,plan.id,reviewed.revision,input.goals[0].id,'in_progress','Invented progress words');
    expect((await owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.tenantId,b.tenantId),eq(schema.domainEvent.eventType,'onehr.goal-progress-updated'))).orderBy(schema.domainEvent.occurredAt,schema.domainEvent.id)).map(e=>e.payload)).toEqual([{goalId:input.goals[0].id,reviewId:prior.reviewId,fields:['status','progressNote']}]);
    expect((await perf.getOnehrReview(self,current.reviewId))!.plans[0].goals).toMatchObject([{status:'in_progress',area:'Coaching'}]);
    const {cycleId:disabled}=await perf.createCycle(a,{name:'Development disabled',companyId:b.companyId,periodStart:`${year}-01-01`,periodEnd:`${year}-06-30`});
    const disabledPolicy={...policy,modules:{...policy.modules,idp:false}};await perf.configureOnehrCycle(a,disabled,null,disabledPolicy);await perf.openCycle(a,{cycleId:disabled});
    const [disabledReview]=await owner.db.select().from(schema.onehrReview).where(and(eq(schema.onehrReview.cycleId,disabled),eq(schema.onehrReview.employmentId,subject.employmentId)));
    await expect(perf.reviewOnehrPlan(mgr,plan.id,reviewed.revision+1,'Bypass disabled module','Conversation',false,disabledReview.reviewId)).rejects.toThrow(/disabled/);
  });
  it('records quarterly KPI status without numeric ratings or Rewards facts',async()=>{
    const {cycleId:quarter}=await perf.createCycle(a,{name:'Quarterly check-in',companyId:b.companyId,periodStart:`${year}-01-01`,periodEnd:`${year}-03-31`});
    const policy=defaultPolicy(framework);policy.kind='quarterly';policy.modules={pm:true,tm:false,idp:false,evidence:false};await perf.configureOnehrCycle(a,quarter,null,policy);await perf.openCycle(a,{cycleId:quarter});
    const [quarterReview]=await owner.db.select().from(schema.onehrReview).where(and(eq(schema.onehrReview.cycleId,quarter),eq(schema.onehrReview.employmentId,subject.employmentId)));reviewId=quarterReview.reviewId;
    const id=randomUUID();await perf.saveOnehrKpis(self,reviewId,(await view(self)).revision,[{id,title:'Quarterly delivery',description:'',weightBp:10000,unit:'units',scoring:{mechanism:'A',method:'more',rates:[0,1,2,3,4]},moderatorEmploymentId:manager.employmentId}],true);
    await expect(perf.saveOnehrKpiCheckIn(self,reviewId,(await view(self)).revision,id,'at_risk','Pending agreement')).rejects.toThrow(/Agree the KPI/);
    await perf.approveOnehrScorecard(mgr,reviewId,(await view()).revision,true,'');
    await expect(perf.submitOnehrResults(self,reviewId,(await view(self)).revision,[{id,actual:2,note:''}])).rejects.toThrow(/Quarterly/);
    await expect(perf.confirmOnehrPerformance(mgr,reviewId,(await view()).revision,'ME','')).rejects.toThrow(/does not produce/);
    await expect(perf.saveOnehrKpiCheckIn(mgr,reviewId,(await view()).revision,id,'on_track','')).rejects.toThrow(/not assigned/);
    await expect(perf.freezeOnehrReview(a,reviewId,(await view(a)).revision)).rejects.toThrow(/every quarterly/);
    await perf.saveOnehrKpiCheckIn(self,reviewId,(await view(self)).revision,id,'at_risk','Dependency needs support');
    await prepareMockedSpend('performance_assistant');vi.mocked(resolveActiveAiConfig).mockImplementation(issuedFixtureConfig);
    const label=(await view(self)).kpis[0].title,message=`Set ${label} to off track`;
    vi.mocked(generateDraft).mockResolvedValue('{"items":[0]}');
    expect((await perf.sendReviewMessage(self,reviewId,'results',null,randomUUID(),message)).draftUpdated).toBe(true);
    expect((await view(self)).kpis[0].checkIn).toMatchObject({answer:'off_track',note:'Dependency needs support'});
    const first=(await view(self)).revision;await perf.saveOnehrKpiCheckIn(self,reviewId,first,id,'on_track','Dependency resolved');
    await expect(perf.saveOnehrKpiCheckIn(self,reviewId,first,id,'off_track','Stale')).rejects.toThrow(/changed/);
    expect((await view(mgr)).kpis[0].checkIn).toMatchObject({answer:'on_track',note:'Dependency resolved',userId:self.userId});
    await perf.freezeOnehrReview(a,reviewId,(await view(a)).revision);expect((await view(a)).result).toMatchObject({performance:null,potential:null,talent:null});
    const history=await owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.aggregateId,reviewId),eq(schema.domainEvent.eventType,'onehr.kpi-checkin-saved'))).orderBy(schema.domainEvent.occurredAt,schema.domainEvent.id);expect(history).toHaveLength(3);expect(history.map(e=>e.payload)).toEqual([{kpiId:id,fields:['answer','note']},{kpiId:id,fields:['answer']},{kpiId:id,fields:['answer','note']}]);
    const [bu]=await owner.db.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId:b.companyId,code:'QUARTER',name:'Quarterly test unit'}).returning();await owner.db.update(schema.assignment).set({businessUnitId:bu.id}).where(eq(schema.assignment.employmentId,subject.employmentId));
    await setCompensation(a,{employmentId:subject.employmentId,basicSalary:5000,effectiveFrom:`${year-2}-01-01`});
    const unitId=await createApprovedRewardUnit(a,{name:'Annual rewards without quarterly ratings',year,companyId:b.companyId,businessUnitId:bu.id,snapshotDate:todayInKualaLumpur()});const reward=await getRewardUnit(a,unitId);expect(rewardRowFor(reward,subject.employmentId).source.onehr).toBeNull();
    await expect(importOnehrRewardResults(a,unitId,reward.unit.revision)).rejects.toThrow(/No finalized assessment/);
  });
  it('keeps private evidence private, preserves shared evidence and accepts explicit corrections',async()=>{
    const id=await perf.addOnehrEvidence(self,reviewId,{kind:'delivery',body:'Delivered a milestone',occurredOn:todayInKualaLumpur(),state:'draft',supersedesId:null,links:[]});
    expect((await view()).evidence).toEqual([]);await perf.changeOnehrEvidenceState(self,id,'shared');expect((await view()).evidence).toHaveLength(1);
    await expect(withTenant(self,tx=>tx.update(schema.onehrEvidence).set({body:'Rewrite history'}).where(eq(schema.onehrEvidence.id,id)))) .rejects.toMatchObject({cause:expect.objectContaining({message:expect.stringMatching(/new entry/)})});
    await perf.addOnehrEvidence(self,reviewId,{kind:'delivery',body:'Correction: milestone completed later',occurredOn:todayInKualaLumpur(),state:'shared',supersedesId:id,links:[]});expect((await view()).evidence).toHaveLength(2);
  });
  it('imports frozen results into Rewards with provenance and new verification, without changing compensation',async()=>{
    await complete();await perf.freezeOnehrReview(a,reviewId,(await view(a)).revision);
    // A later development-only record must not hide the annual assessment from Rewards.
    const {cycleId:developmentCycle}=await perf.createCycle(a,{name:'Development-only record',companyId:b.companyId,periodStart:`${year}-01-01`,periodEnd:`${year}-12-31`});
    const developmentPolicy=defaultPolicy(framework);developmentPolicy.modules={pm:false,tm:false,idp:true,evidence:true};
    await perf.configureOnehrCycle(a,developmentCycle,null,developmentPolicy);await perf.openCycle(a,{cycleId:developmentCycle});
    const [developmentReview]=await owner.db.select().from(schema.onehrReview).where(and(eq(schema.onehrReview.cycleId,developmentCycle),eq(schema.onehrReview.employmentId,subject.employmentId)));
    await perf.freezeOnehrReview(a,developmentReview.reviewId,developmentReview.revision);
    const [bu]=await owner.db.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId:b.companyId,code:'HQ',name:'Headquarters'}).returning();
    await owner.db.update(schema.assignment).set({businessUnitId:bu.id}).where(eq(schema.assignment.employmentId,subject.employmentId));
    await setCompensation(a,{employmentId:subject.employmentId,basicSalary:5000,effectiveFrom:`${year-2}-01-01`});
    const unitId=await createApprovedRewardUnit(a,{name:'Annual rewards',year,companyId:b.companyId,businessUnitId:bu.id,snapshotDate:todayInKualaLumpur()});let reward=await getRewardUnit(a,unitId);
    const rewardSubject=rewardRowFor(reward,subject.employmentId);
    expect(rewardSubject.source.onehr?.reviewId).toBe(reviewId);expect(rewardSubject.facts.performance).toBeNull();
    await expect(importOnehrRewardResults(self,unitId,reward.unit.revision)).rejects.toThrow();
    await importOnehrRewardResults(a,unitId,reward.unit.revision);reward=await getRewardUnit(a,unitId);expect(rewardRowFor(reward,subject.employmentId).facts).toMatchObject({performance:'ME',talent:'STAR',reviewed:false,pipCase:false});
    const [comp]=await owner.db.select().from(schema.compensation).where(eq(schema.compensation.employmentId,subject.employmentId));expect(Number(comp.basicSalary)).toBe(5000);
    expect(await owner.db.select().from(schema.payrollInput)).toEqual([]);
  });
  it('locks independent calibration axes and passes through unchanged bands',async()=>{
    await complete();
    const sessionId=await perf.createOnehrCalibration(a,cycleId,{name:'Independent axes',companyId:b.companyId,tier:'bu',reviewerUserIds:[a.userId!],reviewIds:[reviewId],pbtAchievement:100,mode:'after'});
    let c=await perf.getOnehrCalibration(a,sessionId);
    await perf.lockOnehrCalibration(a,sessionId,c.session.revision,'','performance');
    c=await perf.getOnehrCalibration(a,sessionId);expect(c.session.performanceLockedAt).not.toBeNull();expect(c.session.potentialLockedAt).toBeNull();expect(c.rows[0].currentPerformance).toBe('ME');
    await expect(perf.saveOnehrCalibration(a,sessionId,c.session.revision,{reviewId,axis:'performance',performance:'AE',potential:null,performanceNote:'Changed after lock',potentialNote:''})).rejects.toThrow(/locked/);
    await expect(perf.freezeOnehrReview(a,reviewId,(await view(a)).revision)).rejects.toThrow(/Lock every/);
    await perf.lockOnehrCalibration(a,sessionId,c.session.revision,'','potential');
    c=await perf.getOnehrCalibration(a,sessionId);expect(c.session.lockedAt).not.toBeNull();
    await perf.freezeOnehrReview(a,reviewId,(await view(a)).revision);expect((await view(a)).result?.performance).toBe('ME');
  });
  it('loads a compact calibration roster and rechecks each selected person without changing canonical decisions',async()=>{
    await complete();
    const reviewIds=(await owner.db.select({id:schema.onehrReview.reviewId}).from(schema.onehrReview).where(eq(schema.onehrReview.cycleId,cycleId))).map(r=>r.id);
    const id=await perf.createOnehrCalibration(a,cycleId,{name:'Compact cohort',companyId:b.companyId,tier:'bg',reviewerUserIds:[mgr.userId!],reviewIds,pbtAchievement:null,mode:'replace'});
    const full=await perf.getOnehrCalibration(mgr,id),compact=await perf.getOnehrCalibration(mgr,id,'both','roster');
    expect(compact.rows).toHaveLength(reviewIds.length-1);expect(compact.rows.every(r=>r.talent===null)).toBe(true);
    const bands=(v:typeof full)=>v.rows.map(r=>({reviewId:r.entry.reviewId,performance:r.currentPerformance,potential:r.currentPotential,journey:r.journey,bandTrails:r.bandTrails,canWrite:r.canWrite}));
    expect(bands(compact)).toEqual(bands(full));expect(compact.canSubmit).toEqual(full.canSubmit);
    const selected=await perf.getAssessmentCalibrationPerson(mgr,id,reviewId);expect(selected.row).toEqual(full.rows.find(r=>r.entry.reviewId===reviewId));
    const [own]=await owner.db.select().from(schema.onehrReview).where(and(eq(schema.onehrReview.cycleId,cycleId),eq(schema.onehrReview.employmentId,manager.employmentId)));
    await expect(perf.getAssessmentCalibrationPerson(mgr,id,own.reviewId)).rejects.toThrow();
    await expect(perf.getAssessmentCalibrationPerson(mgr,id,randomUUID())).rejects.toThrow();
    await expect(perf.getAssessmentCalibrationPerson(peers[0].ctx,id,reviewId)).rejects.toThrow();
    const foreign=await seedBase();await expect(perf.getAssessmentCalibrationPerson(adminCtx(foreign),id,reviewId)).rejects.toThrow();
    await owner.db.update(schema.onehrCalibration).set({reviewerUserIds:[]}).where(eq(schema.onehrCalibration.id,id));
    await expect(perf.getAssessmentCalibrationPerson(mgr,id,reviewId)).rejects.toThrow();
  });
  it('keeps a reviewer’s own calibration hidden even inside an assigned mixed cohort',async()=>{
    const [other]=await owner.db.select().from(schema.onehrReview).where(and(eq(schema.onehrReview.cycleId,cycleId),eq(schema.onehrReview.employmentId,peers[0].employmentId)));
    const sid=await perf.createOnehrCalibration(a,cycleId,{name:'Mixed own cohort',companyId:b.companyId,tier:'group',reviewerUserIds:[self.userId!],reviewIds:[reviewId,other.reviewId],pbtAchievement:null,mode:'replace'});
    const c=await perf.getOnehrCalibration(self,sid);expect(c.canLockCohort).toBe(false);expect(c.rows.map(r=>r.entry.reviewId)).toEqual([other.reviewId]);
    expect((await withTenant(self,tx=>tx.select().from(schema.onehrCalibrationEntry).where(eq(schema.onehrCalibrationEntry.sessionId,sid)))).map(r=>r.reviewId)).toEqual([other.reviewId]);
    await expect(perf.saveOnehrCalibration(self,sid,c.session.revision,{reviewId,performance:'OU',potential:'High',performanceNote:'Own rating',potentialNote:''})).rejects.toThrow(/cannot be calibrated/);
    await expect(perf.lockOnehrCalibration(self,sid,c.session.revision,'')).rejects.toThrow(/own calibration/);
  });
  it('keeps a seat holder’s own calibration hidden inside the anchored scope they lead (WP-B2)',async()=>{
    const [other]=await owner.db.select().from(schema.onehrReview).where(and(eq(schema.onehrReview.cycleId,cycleId),eq(schema.onehrReview.employmentId,peers[0].employmentId)));
    const sid=await withTenant(a,async tx=>{const [s]=await tx.insert(schema.onehrCalibration).values({tenantId:b.tenantId,cycleId,companyId:b.companyId,name:'Seated own cohort',tier:'bu',reviewerUserIds:[],anchorKind:'bu_ceo'}).returning();
      await tx.insert(schema.onehrCalibrationEntry).values({tenantId:b.tenantId,sessionId:s.id,reviewId,employmentId:subject.employmentId});await tx.insert(schema.onehrCalibrationEntry).values({tenantId:b.tenantId,sessionId:s.id,reviewId:other.reviewId,employmentId:peers[0].employmentId});return s.id;});
    await perf.appointLeaderSeat(a,{seatType:'bu_ceo',companyId:b.companyId,holderEmploymentId:subject.employmentId});
    const c=await perf.getOnehrCalibration(self,sid);expect(c.isReviewer).toBe(true);expect(c.canLockCohort).toBe(false);expect(c.rows.map(r=>r.entry.reviewId)).toEqual([other.reviewId]);
    expect((await withTenant(self,tx=>tx.select().from(schema.onehrCalibrationEntry).where(eq(schema.onehrCalibrationEntry.sessionId,sid)))).map(r=>r.reviewId)).toEqual([other.reviewId]);
    await expect(perf.saveOnehrCalibration(self,sid,c.session.revision,{reviewId,performance:'OU',potential:'High',performanceNote:'Own rating',potentialNote:'Own rating'})).rejects.toThrow(/cannot be calibrated/);
  });
  it('confirms reward nominations when the two assessment axes are locked separately',async()=>{
    await complete();
    const bu=await perf.createOnehrCalibration(a,cycleId,{name:'BU baseline',companyId:b.companyId,tier:'bu',reviewerUserIds:[a.userId!],reviewIds:[reviewId],pbtAchievement:null,mode:'after'});
    await perf.lockOnehrCalibration(a,bu,(await perf.getOnehrCalibration(a,bu)).session.revision,'');
    const bg=await perf.createOnehrCalibration(a,cycleId,{name:'BG nominations',companyId:b.companyId,tier:'bg',reviewerUserIds:[a.userId!],reviewIds:[reviewId],pbtAchievement:null,mode:'after'});
    await perf.saveOnehrCalibration(a,bg,(await perf.getOnehrCalibration(a,bg)).session.revision,{reviewId,axis:'potential',performance:null,potential:'High',performanceNote:'',potentialNote:''});
    await perf.saveAssessmentTalentDecision(a,bg,(await perf.getOnehrCalibration(a,bg)).session.revision,reviewId,'specialReward',true,'Exceptional delivery');
    await perf.saveAssessmentTalentDecision(a,bg,(await perf.getOnehrCalibration(a,bg)).session.revision,reviewId,'nomination',true,'Ready for a broader role',{grade:'13',title:'Senior engineer'});
    await perf.lockOnehrCalibration(a,bg,(await perf.getOnehrCalibration(a,bg)).session.revision,'','performance');
    await perf.lockOnehrCalibration(a,bg,(await perf.getOnehrCalibration(a,bg)).session.revision,'','potential');
    await perf.saveAssessmentTalentDecision(a,bg,(await perf.getOnehrCalibration(a,bg)).session.revision,reviewId,'promotion',true,'Confirmed by review panel',{grade:'13',title:'Senior engineer'});
    await perf.confirmAssessmentTalentList(a,bg,(await perf.getOnehrCalibration(a,bg)).session.revision,'pip');
    await perf.confirmAssessmentTalentList(a,bg,(await perf.getOnehrCalibration(a,bg)).session.revision,'promotion');
    await perf.freezeOnehrReview(a,reviewId,(await view(a)).revision);
    const [f]=await owner.db.select().from(schema.onehrResult).where(eq(schema.onehrResult.reviewId,reviewId));expect(f.result).toMatchObject({performance:'ME',potential:'High',promotion:true,specialReward:true,pip:false,confirmedGrade:'13',confirmedTitle:'Senior engineer'});
  });
  it('shares pins across tiers but requires a nomination before promotion approval',async()=>{
    await complete();
    const bu=await perf.createOnehrCalibration(a,cycleId,{name:'Shared BU',companyId:b.companyId,tier:'bu',reviewerUserIds:[a.userId!],reviewIds:[reviewId],pbtAchievement:null,mode:'after'});
    const bg=await perf.createOnehrCalibration(a,cycleId,{name:'Shared BG',companyId:b.companyId,tier:'bg',reviewerUserIds:[a.userId!],reviewIds:[reviewId],pbtAchievement:null,mode:'after'});
    const before=(await perf.getOnehrCalibration(a,bg)).rows[0].talent!.revision;
    await perf.saveAssessmentTalentDecision(a,bu,(await perf.getOnehrCalibration(a,bu)).session.revision,reviewId,'specialReward',true,'Shared evidence');
    expect((await perf.getOnehrCalibration(a,bg)).rows[0].entry).toMatchObject({specialReward:true,specialRewardReason:'Shared evidence'});
    await expect(perf.saveAssessmentTalentDecision(a,bg,(await perf.getOnehrCalibration(a,bg)).session.revision,reviewId,'specialReward',false,'',{talentRevision:before})).rejects.toThrow();
    await expect(perf.saveAssessmentTalentDecision(a,bu,(await perf.getOnehrCalibration(a,bu)).session.revision,reviewId,'nomination',true,'')).rejects.toThrow(/Only the BG/);
    await perf.lockOnehrCalibration(a,bg,(await perf.getOnehrCalibration(a,bg)).session.revision,'');
    await expect(perf.saveAssessmentTalentDecision(a,bg,(await perf.getOnehrCalibration(a,bg)).session.revision,reviewId,'promotion',true,'')).rejects.toThrow(/no nomination/);
    const [history]=await owner.db.select().from(schema.assessmentTalentHistory).where(eq(schema.assessmentTalentHistory.employmentId,subject.employmentId));
    expect(history).toMatchObject({year,category:'Star',performance:'ME',potential:'High'});
    expect(await withTenant(self,tx=>tx.select().from(schema.assessmentTalent))).toEqual([]);
    const [privateContext]=await withTenant(self,tx=>tx.execute<{value:unknown}>(sql`select app.assessment_talent_context(${reviewId}::uuid) as value`));
    expect(privateContext.value).toBeNull();
    await expect(withTenant(self,tx=>tx.execute(sql`select app.assessment_talent_write(${bg}::uuid,${reviewId}::uuid,'promotion',true,'','','',0)`))).rejects.toThrow();
  });
  it.each(['bu','bg','group','final'] as const)('records the year’s talent category once when a %s calibration is locked',async tier=>{
    await complete();
    const id=await perf.createOnehrCalibration(a,cycleId,{name:'Locked cohort',companyId:b.companyId,tier,reviewerUserIds:[a.userId!],reviewIds:[reviewId],pbtAchievement:null,mode:'after'});
    const history=()=>owner.db.select().from(schema.assessmentTalentHistory).where(eq(schema.assessmentTalentHistory.employmentId,subject.employmentId));
    expect(await history()).toEqual([]);
    if(tier==='final')await perf.saveOnehrCalibration(a,id,(await perf.getOnehrCalibration(a,id)).session.revision,{reviewId,performance:'ME',potential:'Mid',performanceNote:'Reviewed the completed outcomes.',potentialNote:'Reviewed the completed outcomes.'});
    await perf.lockOnehrCalibration(a,id,(await perf.getOnehrCalibration(a,id)).session.revision,'');
    expect((await perf.getOnehrCalibration(a,id)).session.lockedAt).not.toBeNull();
    const rows=await history();expect(rows).toHaveLength(1);expect(rows[0]).toMatchObject({tenantId:b.tenantId,year,sessionId:id,reviewId});
    expect(await withTenant(a,tx=>tx.select().from(schema.assessmentTalentHistory))).toEqual([]);
  });
  it('answers the promotion standing of a locked list with yes or no and gives out no earlier category',async()=>{
    await complete();
    const cohort=async(tier:'bu'|'bg')=>perf.createOnehrCalibration(a,cycleId,{name:`Standing ${tier}`,companyId:b.companyId,tier,reviewerUserIds:[a.userId!],reviewIds:[reviewId],pbtAchievement:null,mode:'after'});
    const bu=await cohort('bu'),bg=await cohort('bg');
    await perf.lockOnehrCalibration(a,bu,(await perf.getOnehrCalibration(a,bu)).session.revision,'');
    const history=async(categories:(TalentCategory|null)[])=>{
      await owner.db.delete(schema.assessmentTalentHistory).where(eq(schema.assessmentTalentHistory.employmentId,subject.employmentId));
      for(const [back,category] of categories.entries())if(category)await owner.db.insert(schema.assessmentTalentHistory).values({tenantId:b.tenantId,employmentId:subject.employmentId,year:year-back,category,performance:'ME',potential:'Mid',reviewId,sessionId:bu});
    };
    const standing=async(session=bg,ctx:SessionContext=a,promoted:string|null=null)=>(await withTenant(ctx,tx=>tx.execute<{ok:boolean}>(sql`select app.assessment_promotion_standing(${session}::uuid,${reviewId}::uuid,${promoted}::date) as ok`)))[0].ok;
    await history(['Star','Star','Star']);expect(await standing()).toBe(false);
    await perf.lockOnehrCalibration(a,bg,(await perf.getOnehrCalibration(a,bg)).session.revision,'');
    await history(['Star','Star','Star']);expect(await standing()).toBe(true);
    // The unit's own list, the person, and somebody with no seat in the session learn nothing.
    expect([await standing(bu),await standing(bg,self),await standing(bg,peers[0].ctx)]).toEqual([false,false,false]);
    // A promotion inside the run breaks it; one in the year before does not.
    expect([await standing(bg,a,`${year-2}-01-01`),await standing(bg,a,`${year-3}-12-31`)]).toEqual([false,true]);
    const rows:[(TalentCategory|null)[],boolean][]=[
      [['Super Star','Star','Super Star'],true],[['Star','Star'],false],[['Star',null,'Star','Star'],false],[[null,'Star','Star','Star'],false],
      [['PIP/Improvement','Star','Star'],false],[['Solid Core','Star','Star'],false],[Array(5).fill('Solid Core'),true],[Array(4).fill('Solid Core'),false],
    ];
    for(const [categories,expected] of rows){await history(categories);expect(await standing(),categories.join(', ')).toBe(expected);}
    await history(['Star','Star','Star']);
    const row=(await perf.getOnehrCalibration(a,bg)).rows[0].talent!;
    expect(row.promotionEligible).toBe(true);expect(Object.keys(row).sort()).toEqual(['actions','lastPromotionOn','promotionEligible','promotionHistoryKnown','revision']);
    expect((await perf.getOnehrCalibration(a,bu)).rows[0].talent!.promotionEligible).toBe(false);
    const [context]=await withTenant(a,tx=>tx.execute<{value:object}>(sql`select app.assessment_talent_context(${reviewId}::uuid) as value`));
    expect(Object.keys(context.value).sort()).toEqual(['actions','revision']);
    const rules=(value:object[])=>owner.client.begin(async tx=>{await tx`set local session_replication_role=replica`;await tx`update performance_onehr_cycle set policy=policy||jsonb_build_object('promotionRules',${JSON.stringify(value)}::text::jsonb) where cycle_id=${cycleId}::uuid`;});
    await rules([]);expect(await standing()).toBe(false);
    await rules([{years:2,minimum:'Solid Core'},{years:3,minimum:'Star'}]);await history(['Solid Core','Star']);expect(await standing()).toBe(true);
  });
  it('releases individually locked Group replacements while keeping Rewards frozen until talent confirmation',async()=>{
    await complete();
    const [pending]=await owner.db.select().from(schema.onehrReview).where(and(eq(schema.onehrReview.cycleId,cycleId),eq(schema.onehrReview.employmentId,peers[0].employmentId)));
    const sid=await perf.createOnehrCalibration(a,cycleId,{name:'Group replacement',companyId:b.companyId,tier:'group',reviewerUserIds:[a.userId!],reviewIds:[reviewId,pending.reviewId],pbtAchievement:null,mode:'replace'});
    let c=await perf.getOnehrCalibration(a,sid);await perf.saveOnehrCalibration(a,sid,c.session.revision,{reviewId,performance:'AE',potential:'High',performanceNote:'Cross-company evidence reviewed',potentialNote:''});
    c=await perf.getOnehrCalibration(a,sid);await perf.lockOnehrCalibration(a,sid,c.session.revision,'','both',reviewId);
    expect((await perf.getOnehrCalibration(a,sid)).session.lockedAt).toBeNull();
    await perf.releaseOnehrResult(a,reviewId,'performance',true);expect((await view(self)).result).toMatchObject({performance:'AE',interim:true});
    await expect(perf.freezeOnehrReview(a,reviewId,(await view(a)).revision)).rejects.toThrow(/Confirm the PIP and promotion lists/);
  });
  it('gives HR-assigned matrix moderators only their KPI lines independently of a reporting edge',async()=>{
    const matrix=peers[0];
    await setReportingLine(a,{subordinateEmploymentId:subject.employmentId,managerEmploymentId:matrix.employmentId,lineType:'functional',validFrom:`${year}-01-01`});
    const id=randomUUID(),managerId=randomUUID();await perf.saveOnehrKpis(self,reviewId,(await view(self)).revision,[{id,title:'Matrix objective',description:'',weightBp:5000,unit:'units',scoring:{mechanism:'A',method:'more',rates:[0,1,2,3,4]},moderatorEmploymentId:manager.employmentId},{id:managerId,title:'Manager-only objective',description:'',weightBp:5000,unit:'units',scoring:{mechanism:'A',method:'more',rates:[0,1,2,3,4]},moderatorEmploymentId:manager.employmentId}],false);
    await perf.assignAssessmentKpiModerator(a,reviewId,(await view(a)).revision,id,matrix.employmentId);
    await perf.saveOnehrKpis(self,reviewId,(await view(self)).revision,(await view(self)).kpis,true);
    await perf.approveOnehrScorecard(mgr,reviewId,(await view()).revision,true,'');await perf.approveOnehrScorecard(matrix.ctx,reviewId,(await view(matrix.ctx)).revision,true,'');
    const matrixProof=await perf.addPerformanceAttachment(self,{reviewId,kpiId:id,stageKind:null,fileName:'matrix-proof.txt',mimeType:'text/plain',content:Buffer.from('Assigned KPI proof')});
    const managerProof=await perf.addPerformanceAttachment(self,{reviewId,kpiId:managerId,stageKind:null,fileName:'manager-proof.txt',mimeType:'text/plain',content:Buffer.from('Manager KPI proof')});
    expect(await perf.getPerformanceAttachment(matrix.ctx,matrixProof.id)).not.toBeNull();expect(await perf.getPerformanceAttachment(matrix.ctx,managerProof.id)).toBeNull();
    await perf.submitOnehrResults(self,reviewId,(await view(self)).revision,[{id,actual:2,note:'Delivery'},{id:managerId,actual:2,note:'Manager-only evidence'}],'Completed the agreed outcomes.');
    const attachment=await perf.addPerformanceAttachment(self,{reviewId,stageKind:null,fileName:'private-evidence.txt',mimeType:'text/plain',content:Buffer.from('Evidence for the assigned assessment manager.')});
    expect(await perf.getPerformanceAttachment(matrix.ctx,attachment.id)).toBeNull();expect((await perf.listAttachmentsForReview(matrix.ctx,reviewId)).map(f=>f.id)).toEqual([matrixProof.id]);
    expect((await withTenant(matrix.ctx,tx=>tx.select().from(schema.performanceAttachment).where(eq(schema.performanceAttachment.reviewId,reviewId)))).map(f=>f.id)).toEqual([matrixProof.id]);
    const matrixView=await view(matrix.ctx);expect(matrixView.moderator).toBe(true);expect(matrixView.policy.modules).toEqual({pm:true,tm:false,idp:true,evidence:false});expect(matrixView.competencies).toEqual([]);expect(matrixView.peers).toEqual([]);
    expect(matrixView.kpis.map(k=>k.id)).toEqual([id]);
    await perf.moderateOnehrKpi(matrix.ctx,reviewId,matrixView.revision,id,2,'');
    await perf.moderateOnehrKpi(mgr,reviewId,(await view(mgr)).revision,managerId,2,'');
    await perf.confirmOnehrPerformance(mgr,reviewId,(await view(mgr)).revision,'ME','Private overall assessment');
    expect((await owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.tenantId,b.tenantId),eq(schema.domainEvent.eventType,'onehr.reviewer-remark-saved'))).orderBy(schema.domainEvent.occurredAt,schema.domainEvent.id)).map(e=>e.payload)).toEqual([{fields:['remark']}]);
    expect(await view(matrix.ctx)).toMatchObject({managerPerformance:null,managerScore:null,managerRemark:''});
    await owner.db.update(schema.reportingLine).set({validTo:`${year}-01-01`}).where(and(eq(schema.reportingLine.managerEmploymentId,matrix.employmentId),eq(schema.reportingLine.lineType,'functional')));
    expect((await view(matrix.ctx)).kpis.map(k=>k.id)).toEqual([id]);
  });
  it('counts a person’s review and calibration messages together: the 21st in a minute is refused and not kept',async()=>{
    const id=await perf.createOnehrCalibration(a,cycleId,{name:'Message limit',companyId:b.companyId,tier:'hod',reviewerUserIds:[mgr.userId!,peers[0].ctx.userId!],reviewIds:[reviewId],pbtAchievement:null,mode:'after'});
    let review:number|null=null,calibration:number|null=null;
    for(let i=0;i<10;i++){
      review=(await perf.sendReviewMessage(mgr,reviewId,'moderation',review,randomUUID(),`Help: STAR ${i}`)).revision;
      calibration=(await perf.sendCalibrationMessage(mgr,id,'performance',calibration,randomUUID(),`Help: STAR ${i}`)).revision;
    }
    await expect(perf.sendReviewMessage(mgr,reviewId,'moderation',review,randomUUID(),'Help: STAR')).rejects.toThrow(/few at once/);
    await expect(perf.sendCalibrationMessage(mgr,id,'performance',calibration,randomUUID(),'Help: STAR')).rejects.toThrow(/few at once/);
    expect((await perf.getReviewConversation(mgr,reviewId,'moderation')).messages.filter(m=>m.role==='user')).toHaveLength(10);
    expect((await perf.getCalibrationConversation(mgr,id,'performance')).messages.filter(m=>m.role==='user')).toHaveLength(10);
    // The limit is each person's own.
    expect((await perf.sendCalibrationMessage(peers[0].ctx,id,'performance',null,randomUUID(),'Help: STAR')).messages).toHaveLength(2);
  });
  it('keeps nothing when the results check-in closes while the reply is being made',async()=>{
    const id=randomUUID();await perf.saveOnehrKpis(self,reviewId,(await view(self)).revision,[{id,title:'Example delivery',description:'',weightBp:10000,unit:'units',scoring:{mechanism:'A',method:'more',rates:[0,50,100,150,200]},moderatorEmploymentId:manager.employmentId}],true);
    await perf.approveOnehrScorecard(mgr,reviewId,(await view()).revision,true,'');
    await prepareMockedSpend('performance_assistant');vi.mocked(resolveActiveAiConfig).mockImplementation(issuedFixtureConfig);
    const closes=(at:string|null)=>owner.db.execute(sql`UPDATE performance_onehr_cycle SET policy=jsonb_set(policy,'{windows}',policy->'windows'||jsonb_build_object('pm_results',jsonb_build_object('opensAt',NULL,'closesAt',${at}::text))) WHERE cycle_id=${cycleId}`);
    const send=()=>perf.sendReviewMessage(self,reviewId,'results',null,randomUUID(),'Record Example delivery at 120');
    vi.mocked(generateDraft).mockImplementationOnce(async()=>{await closes(new Date(Date.now()-60_000).toISOString());return '{"items":[0]}';});
    await expect(send()).rejects.toThrow(/results check-in closed on/);expect(generateDraft).toHaveBeenCalledTimes(1);
    expect((await perf.getReviewConversation(self,reviewId,'results')).messages).toEqual([]);expect((await view(self)).drafts).toEqual([]);
    await closes(null);expect((await send()).messages).toHaveLength(2);
  });
  it('stores a signed scorecard copy only for a signer of that group and only while it is owed',async()=>{
    const unit=randomUUID(),people=[self,mgr,peers[0].ctx,peers[1].ctx],[bu,bg,approver,other]=people,fy=year+1,t=b.tenantId,g=b.companyId;
    const png=Buffer.from('89504e470d0a1a0a00','hex'),pdf=Buffer.from('%PDF-example');
    await owner.db.transaction(async tx=>{
      await tx.execute(sql`SET LOCAL session_replication_role=replica`);
      await tx.execute(sql`INSERT INTO company(id,tenant_id,legal_name,parent_company_id) VALUES(${unit},${t},'Example Unit',${g})`);
      for(const [i,p] of people.entries()){
        await tx.execute(sql`INSERT INTO onehr_ye_person(tenant_id,id,employment_id,role,full_name) SELECT ${t},${9001+i},e.id,'user',${`Example ${i}`} FROM employment e WHERE e.person_id=${p.personId}`);
        if(i<3)await tx.execute(sql`INSERT INTO onehr_csf_signature(tenant_id,person_id,kind,image) VALUES(${t},${9001+i},'draw',${png})`);
      }
      for(const [type,company,p] of [['bu_ceo',unit,bu],['bg_ceo',g,bg]] as const)await tx.execute(sql`INSERT INTO performance_leader_seat(tenant_id,seat_type,company_id,holder_employment_id,valid_from,source,created_by)
        SELECT ${t},${type},${company},e.id,'2020-01-01','admin',${a.userId} FROM employment e WHERE e.person_id=${p.personId}`);
      await tx.execute(sql`INSERT INTO performance_chair_seat(tenant_id,holder_employment_id,valid_from,created_by) SELECT ${t},e.id,'2020-01-01',${a.userId} FROM employment e WHERE e.person_id=${approver.personId}`);
      await tx.execute(sql`INSERT INTO onehr_ye_app_setting VALUES(${t},'onehr_csf','1'),(${t},'onehr_csf_seats','1')`);
      await tx.execute(sql`INSERT INTO onehr_csf_plan(tenant_id,company_id,fy) VALUES(${t},${unit},${fy})`);
      await tx.execute(sql`INSERT INTO onehr_csf_sign_window(tenant_id,fy,opens_on,closes_on,set_by) VALUES(${t},${fy},current_date-30,current_date+30,${a.userId})`);
      await tx.execute(sql`INSERT INTO onehr_csf_sign_open(tenant_id,fy,role,open,set_by) SELECT ${t},${fy},r,true,${a.userId} FROM unnest(ARRAY['bu','gceo','ec']) r`);
    });
    const agree=(who:SessionContext,role:string,company:string|null)=>withTenant(who,tx=>tx.execute(sql`INSERT INTO onehr_csf_tick(tenant_id,group_id,company_id,fy,role,wording) VALUES(${t},${g},${company}::uuid,${fy},${role},'I agree')`));
    const sign=(who:SessionContext,role:string,company:string|null)=>withTenant(who,tx=>tx.execute(sql`INSERT INTO onehr_csf_sign(tenant_id,group_id,company_id,fy,role,signature_id,wording)
      SELECT ${t},${g},${company}::uuid,${fy},${role},s.id,'I sign' FROM onehr_csf_signature s WHERE s.person_id=${9001+people.indexOf(who)}`));
    const owed=(who:SessionContext)=>withTenant(who,async tx=>[...await tx.execute<{role:string}>(sql`SELECT role FROM app.onehr_csf_copies_missing(${g}::uuid,${fy}::integer) ORDER BY role`)].map(r=>r.role));
    const put=(who:SessionContext,role:string,company:string|null)=>refused(withTenant(who,tx=>tx.execute(sql`SELECT app.onehr_csf_copy_put(${g}::uuid,${company}::uuid,${fy}::integer,${role},clock_timestamp(),${pdf})`)));
    await agree(bu,'bu',unit);await sign(bu,'bu',unit);expect(await put(bu,'bu',unit)).toMatch(/No signed copy is owed/);
    await agree(bg,'gceo',null);await sign(bg,'gceo',null);await sign(approver,'ec',null);
    expect(await owed(other)).toEqual([]);expect(await put(other,'bu',unit)).toMatch(/not yours to make/);
    // Whoever signs last stores everyone's; a stored one is then no longer owed and stays as it is.
    expect(await owed(approver)).toEqual(['bu','ec','gceo']);expect(await put(approver,'bu',unit)).toBe('accepted');
    expect(await put(bg,'bu',unit)).toMatch(/No signed copy is owed/);expect(await owed(approver)).toEqual(['ec','gceo']);
    expect([...await owner.db.execute(sql`SELECT role,active FROM onehr_csf_signed_copy WHERE tenant_id=${t}`)]).toEqual([{role:'bu',active:true}]);
  });
});
