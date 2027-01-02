/** What each reader gets of a 360, run as `ai_hr_app` through `withTenant`: the raters' scores and overall remarks, the
 *  closed result, and the line manager's 360 band. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { setReportingLine } from '../core/org';
import { submitPeerFeedback } from '../core/performance';
import * as perf from '../packs/performance/service';
import { defaultPolicy, minimumRaters } from '../packs/performance/onehr/model';
import framework from '../packs/performance/onehr/framework.json';
import { adminCtx, closeAll, createAppUser, entitledCtx, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { startOnehrCycle } from './onehr-admin-role-fixture';

vi.mock('../lib/ai',async importActual=>({...await importActual<typeof import('../lib/ai')>(),generateDraft:vi.fn(),readImage:vi.fn()}));
vi.mock('../core/ai-config',async importActual=>({...await importActual<typeof import('../core/ai-config')>(),resolveActiveAiConfig:vi.fn()}));
import { resolveActiveAiConfig } from '../core/ai-config';
import { createOnehrServiceFixtures, year } from './onehr-service-fixture';

const REMARK=(i:number)=>`Rater remark marker ${i}`;

describe('the 360 answers stay with who may read them',()=>{
  let b:Base,a:SessionContext,subject:{employmentId:string;personId:string},manager:{employmentId:string;personId:string},self:SessionContext,mgr:SessionContext,cycleId:string,reviewId:string;
  let peers:{employmentId:string;personId:string;ctx:SessionContext}[];
  const {hire,view}=createOnehrServiceFixtures({get b(){return b;},get a(){return a;},get subject(){return subject;},get manager(){return manager;},get self(){return self;},get mgr(){return mgr;},get cycleId(){return cycleId;},get reviewId(){return reviewId;},get peers(){return peers;}});

  async function assignAll(){await perf.assignOnehrPanel(mgr,reviewId,(await view()).revision,peers.map(p=>({employmentId:p.employmentId,relationship:'peer'})));}

  beforeEach(async()=>{
    vi.mocked(resolveActiveAiConfig).mockReset().mockResolvedValue(null);
    await resetDb();b=await seedBase();a=adminCtx(b);await setModule(b.tenantId,'performance','active');a=await entitledCtx(b);
    subject=await hire('Assessment subject');manager=await hire('Assessment manager');
    const ctx=async(personId:string,role:'employee'|'manager'):Promise<SessionContext>=>({...a,userId:await createAppUser(b.tenantId,personId,role),personId,roles:[role],grants:undefined});
    self=await ctx(subject.personId,'employee');mgr=await ctx(manager.personId,'manager');
    peers=[];for(let i=0;i<4;i++){const h=await hire(`Peer ${i}`);peers.push({employmentId:h.employmentId,personId:h.personId,ctx:await ctx(h.personId,'employee')});}
    const [grade]=await owner.db.insert(schema.jobGrade).values({tenantId:b.tenantId,code:'12',name:'Grade 12'}).returning();
    for(const e of [subject,manager,...peers])await owner.db.update(schema.employment).set({gradeId:grade.id}).where(eq(schema.employment.id,e.employmentId));
    for(const e of [subject,...peers])await setReportingLine(a,{subordinateEmploymentId:e.employmentId,managerEmploymentId:manager.employmentId,lineType:'administrative',validFrom:`${year-2}-01-01`});
    ({cycleId}=await perf.createCycle(a,{name:'Native annual assessment',companyId:b.companyId,periodStart:`${year}-01-01`,periodEnd:`${year}-12-31`}));
    const policy=defaultPolicy(framework);
    expect(policy.minValid).toBe(4);
    await perf.configureOnehrCycle(a,cycleId,null,policy);await startOnehrCycle(b,cycleId);
    const [r]=await owner.db.select().from(schema.performanceReview).where(and(eq(schema.performanceReview.cycleId,cycleId),eq(schema.performanceReview.employmentId,subject.employmentId)));reviewId=r.id;
  });
  afterAll(closeAll);

  type Grants=NonNullable<SessionContext['grants']>;
  const granted=(ctx:SessionContext,grants:Grants):SessionContext=>({...ctx,roles:[...new Set(grants.map(g=>g.role))],grants});
  const as=async(personId:string,grants:Grants)=>granted({...a,userId:await createAppUser(b.tenantId,personId,'hr_admin'),personId},grants);
  /** Only a super administrator gives out a 360 report. */
  const boss=async()=>granted({...a,userId:await createAppUser(b.tenantId,null,'super_admin'),personId:null},[{role:'super_admin',companyId:null}]);

  type Card={frozen:boolean;feedbackReleasedAt:string|null;result:{performance:string|null;potential:string|null;talent:string|null;potentialSource:string|null;anonymousFeedback:unknown;feedback:unknown[]}};
  type Tx=Parameters<Parameters<typeof withTenant>[1]>[0];
  const cardIn=async(tx:Tx,id=reviewId)=>(await tx.execute<{card:Card|null}>(sql`select app.onehr_result_card(${id}::uuid) as card`))[0].card;
  const card=(ctx:SessionContext,id=reviewId)=>withTenant(ctx,tx=>cardIn(tx,id));
  const SUPER:Grants=[{role:'super_admin',companyId:null}];
  type Statement={id:string;future?:boolean};
  const weight=(s:Statement)=>s.future?1.5:1;
  /** Answers with exactly this weighted number of points, so a test can sit on a band's edge. */
  const answersWorth=(statements:Statement[],points:number)=>{
    const best=new Map<number,string[]>([[0,[]]]);
    for(const s of statements)for(const [sum,ids] of [...best])if(!best.has(sum+weight(s)))best.set(sum+weight(s),[...ids,s.id]);
    const yes=best.get(points);if(!yes)throw Error(`No answers worth ${points}`);
    return Object.fromEntries(statements.map(s=>[s.id,yes.includes(s.id)?'yes':'no'] as const));
  };
  async function submitWorth(i:number,points:number|null=null){
    const request=(await perf.onehrAssignments(peers[i].ctx)).feedback.find(r=>r.subject==='Assessment subject')!;
    const card=await perf.getOnehrFeedback(peers[i].ctx,request.id);
    const full=card.statements.reduce((n,s)=>n+weight(s),0);
    await perf.submitOnehrFeedback(peers[i].ctx,request.id,answersWorth(card.statements,points??full),REMARK(i));
  }

  type Inputs={leadership:{score:number;max:number;count?:number}[];leadershipHeld?:boolean;leadershipBands?:{manager:string|null;self:string|null}|null;principles:unknown[]};
  const inputs=(ctx:SessionContext)=>withTenant(ctx,async tx=>(await tx.execute<{v:Inputs|null}>(sql`select app.onehr_assessment_inputs(${reviewId}::uuid) as v`))[0].v);
  /** Seeds rows as the owner without the write rules, inside one transaction only; nothing the test checks runs in here. */
  const seed=<T,>(work:(tx:Parameters<Parameters<typeof owner.db.transaction>[0]>[0])=>Promise<T>)=>owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role=replica`);return work(tx);});
  /** A named calibrator who is no rater, line manager or administrator of the person. */
  async function calibrator(tier='hod',bands:{performance?:string;potential?:string;locked?:boolean}={}){
    const h=await hire('Assessment calibrator');
    const ctx:SessionContext={...a,userId:await createAppUser(b.tenantId,h.personId,'manager'),personId:h.personId,roles:['manager'],grants:undefined};
    const at=bands.locked?new Date():null;
    await seed(async tx=>{
    const [s]=await tx.insert(schema.onehrCalibration).values({tenantId:b.tenantId,cycleId,companyId:b.companyId,name:'Example cohort',tier,reviewerUserIds:[ctx.userId!],performanceLockedAt:at,potentialLockedAt:at,lockedAt:at,pipLockedAt:at,promotionLockedAt:at}).returning();
    await tx.insert(schema.onehrCalibrationEntry).values({tenantId:b.tenantId,sessionId:s.id,reviewId,employmentId:subject.employmentId,performance:bands.performance??null,potential:bands.potential??null,performanceLockedAt:at,potentialLockedAt:at,lockedAt:at});
    });
    return ctx;
  }
  const rate=(performance:string)=>seed(tx=>tx.update(schema.onehrReview).set({managerPerformance:performance}).where(eq(schema.onehrReview.reviewId,reviewId)));
  const frozenRow=async()=>(await owner.db.select().from(schema.onehrResult).where(eq(schema.onehrResult.reviewId,reviewId)))[0];
  const freezeWith=(ctx:SessionContext,result:object)=>withTenant(ctx,tx=>tx.execute(sql`select * from app.onehr_freeze_result(${reviewId}::uuid,${JSON.stringify(result)}::jsonb)`));
  const scopedHr=()=>as(peers[3].personId,[{role:'hr_admin',companyId:b.companyId}]);
  const cause=async(run:Promise<unknown>)=>{try{await run;}catch(e){const x=e as Error&{cause?:Error};return `${x.message} ${x.cause?.message??''}`;}return 'no refusal';};

  it('shows no one a rater\'s own score while the 360 runs',async()=>{
    await assignAll();await submitWorth(0,20);
    // The calibration exists before the administrator reads, so its being there is what is tried.
    const seat=await calibrator(),hr=await scopedHr();
    for(const [who,ctx] of [['line manager',mgr],['administrator',hr]] as const){
      const v=await inputs(ctx);
      expect(v,who).not.toBeNull();expect(v!.leadership,who).toEqual([]);expect(v!.principles,who).toEqual([]);expect(v!.leadershipHeld,who).toBe(true);
    }
    expect((await inputs(hr))!.leadershipBands).toBeNull();
    const v=(await inputs(seat))!;
    expect(v.leadership).toEqual([]);expect(v.principles).toEqual([]);expect(v.leadershipHeld).toBe(true);expect(v.leadershipBands).toEqual({manager:null,self:null});
  });

  it('gives a calibrator one combined score, in no rater\'s order, and only once enough have answered',async()=>{
    await assignAll();const seat=await calibrator();const worth=[14,20,26,32];
    for(const i of [2,0,3])await submitWorth(i,worth[i]);
    expect((await inputs(seat))!.leadership).toEqual([]);
    await submitWorth(1,worth[1]);
    const v=(await inputs(seat))!;
    expect(v.leadership).toHaveLength(1);expect(v.leadership[0]).toMatchObject({count:4,max:400});
    expect(v.leadership[0].score).toBeCloseTo(worth.reduce((n,p)=>n+p/35*100,0),9);
    expect(v.principles).toEqual([]);
    expect((await inputs(mgr))!.leadership).toEqual([]);
    // The company's administrator is no calibrator because a calibration exists. One who is named as its reviewer is.
    const admin=await scopedHr(),hr=(await inputs(admin))!;
    expect(hr.leadership).toEqual([]);expect(hr.leadershipHeld).toBe(true);expect(hr.leadershipBands).toBeNull();expect(hr.principles).toEqual([]);
    await seed(tx=>tx.update(schema.onehrCalibration).set({reviewerUserIds:[admin.userId!]}).where(eq(schema.onehrCalibration.cycleId,cycleId)));
    const both=(await inputs(admin))!;expect(both.leadership).toEqual(v.leadership);expect(both.principles).toEqual([]);
    for(const w of worth)expect(JSON.stringify(v)).not.toContain(`"score":${w},`);
  });

  it('tells the line manager a potential is held, never a wrong band',async()=>{
    await assignAll();for(let i=0;i<4;i++)await submitWorth(i);
    const v=await view(mgr) as {potential:string|null;potentialHeld?:boolean};
    expect(v.potential).toBeNull();expect(v.potentialHeld).toBe(true);
  });

  it('never gives the person the raters\' overall remarks, only the comments and the scores',async()=>{
    await assignAll();for(let i=0;i<4;i++)await submitWorth(i);await rate('ME');
    const v0=await view(a);await perf.freezeOnehrReview(a,reviewId,v0.revision);
    await perf.releaseOnehrResult(await boss(),reviewId,'feedback',true);
    const own=(await card(self))!,report=own.result.anonymousFeedback as {remarks:string[];principles:unknown[];statements:unknown[]};
    expect(report.principles.length).toBeGreaterThan(0);expect(report.statements.length).toBeGreaterThan(0);
    expect(report.remarks).toEqual([]);
    expect(JSON.stringify(own)).not.toMatch(/Rater remark marker/);
    const seen=await perf.getOnehrReview(self,reviewId);
    expect(JSON.stringify(seen)).not.toMatch(/Rater remark marker/);
    const [feed]=await withTenant(self,tx=>tx.execute<{v:unknown}>(sql`select app.assessment_development_feedback(${reviewId}::uuid) as v`));
    expect(JSON.stringify(feed?.v??null)).not.toMatch(/Rater remark marker/);
    expect((await frozenRow()).result).toMatchObject({anonymousFeedback:{remarks:[0,1,2,3].map(REMARK)}});
  });

  it('keeps the remarks from a person who also administers the cycle',async()=>{
    await assignAll();for(let i=0;i<4;i++)await submitWorth(i);await rate('ME');
    const v0=await view(a);await perf.freezeOnehrReview(a,reviewId,v0.revision);await perf.releaseOnehrResult(await boss(),reviewId,'feedback',true);
    const both=granted(self,SUPER);
    expect(JSON.stringify(await card(both))).not.toMatch(/Rater remark marker/);
  });

  it('refuses a frozen result whose bands the caller made up',async()=>{
    await assignAll();for(let i=0;i<4;i++)await submitWorth(i);await rate('ME');
    const hr=await scopedHr();
    for(const forged of [{performance:'Forged'},{potential:'Forged'},{talent:'Forged'},{performance:'OU'},{potential:'Low'},{potential:null},{performanceSource:'final'},{potentialSource:'final'},{talent:'Super Star'}])
      expect(await cause(freezeWith(hr,{version:1,...forged})),JSON.stringify(forged)).toMatch(/does not match the assessment/);
    expect(await frozenRow()).toBeUndefined();
    await freezeWith(hr,{version:1,feedback:[{principle:'Example',band:'Invented'}],potentialPct:1,provenance:{selfRemark:'Invented',leadership:[{score:1,max:35}]}});
    const r=(await frozenRow()).result as Record<string,unknown>&{feedback:unknown[]};
    expect(r).toMatchObject({performance:'ME',potential:'High',talent:'Star',performanceSource:'manager',potentialSource:'manager',potentialPct:100,provenance:{selfRemark:'',leadership:[{score:400,max:400,count:4}]}});
    expect(JSON.stringify(r.feedback)).not.toMatch(/Invented/);expect(r.feedback.length).toBeGreaterThan(0);
  });

  it('writes a closed result from the review, not from what the caller sends',async()=>{
    await assignAll();for(let i=0;i<4;i++)await submitWorth(i);
    const decided={pip:false,promotion:true,specialReward:true,pipReason:'',promotionReason:'Example promotion reason',specialRewardReason:'Example reward reason',confirmedGrade:'13',confirmedTitle:'Example senior title'};
    await seed(async tx=>{
      await tx.update(schema.onehrReview).set({managerPerformance:'ME',managerScore:'101.5',selfRemark:'Example own remark',managerRemark:'Example manager remark'}).where(eq(schema.onehrReview.reviewId,reviewId));
      await tx.execute(sql`insert into performance_assessment_talent(review_id,tenant_id,actions) values (${reviewId},${b.tenantId},${JSON.stringify(decided)}::jsonb)`);
      await tx.execute(sql`insert into performance_assessment_release(tenant_id,review_id,feedback_released_at,updated_by) values (${b.tenantId},${reviewId},now(),${a.userId})`);
    });
    const [review]=await owner.db.select().from(schema.onehrReview).where(eq(schema.onehrReview.reviewId,reviewId));
    await freezeWith(await scopedHr(),{version:9,invented:true,grade:'99',managerScore:1,selfScore:1,policyDigest:'invented',pip:true,promotion:false,specialReward:false,pipReason:'Invented',promotionReason:'Invented',specialRewardReason:'Invented',confirmedGrade:'99',confirmedTitle:'Invented',
      provenance:{selfRemark:'Invented',managerRemark:'Invented',reviewerRemarks:[{remark:'Invented'}],kpis:[{name:'Invented'}],competencies:[{name:'Invented'}],decisions:[{tier:'Invented'}],evidence:[{body:'Invented'}],attachments:[{fileName:'Invented'}],attachmentLinks:[{attachmentId:'Invented'}]}});
    const row=await frozenRow(),r=row.result as Record<string,unknown>;
    expect(r).toMatchObject({version:1,...decided,grade:'12',managerScore:101.5,selfScore:null,
      provenance:{selfRemark:'Example own remark',managerRemark:'Example manager remark',reviewerRemarks:[],kpis:review.kpis,competencies:review.competencies,decisions:[],evidence:[],attachments:[],attachmentLinks:[]}});
    expect(r).not.toHaveProperty('invented');expect(JSON.stringify(r)).not.toMatch(/nvented/);
    // A 360 release dated from before the close is not carried over; it has to be given again.
    expect(row.feedbackReleasedAt).toBeNull();
    const [release]=await owner.db.execute<{at:string|null}>(sql`select feedback_released_at as at from performance_assessment_release where review_id=${reviewId}`);
    expect(release.at).toBeNull();
  });

  it('refuses a direct close with a quarterly check-in or the talent lists unfinished',async()=>{
    await assignAll();for(let i=0;i<4;i++)await submitWorth(i);await rate('ME');const hr=await scopedHr();
    const [cycle]=await owner.db.select().from(schema.onehrCycle).where(eq(schema.onehrCycle.cycleId,cycleId));
    const policy=cycle.policy as Record<string,unknown>&{modules:object};
    const use=(next:object)=>seed(tx=>tx.update(schema.onehrCycle).set({policy:next as typeof cycle.policy}).where(eq(schema.onehrCycle.cycleId,cycleId)));
    await use({...policy,kind:'quarterly',modules:{...policy.modules,pm:true}});
    expect(await cause(freezeWith(hr,{version:1}))).toMatch(/Complete every quarterly KPI check-in before finalizing\./);
    await use(policy);
    await calibrator('bg',{performance:'ME',potential:'High',locked:true});
    await seed(tx=>tx.update(schema.onehrCalibration).set({pipLockedAt:null}).where(eq(schema.onehrCalibration.cycleId,cycleId)));
    expect(await cause(freezeWith(hr,{version:1}))).toMatch(/Confirm the PIP and promotion lists before finalizing/);
    expect(await frozenRow()).toBeUndefined();
  });

  it('gives the closed record\'s checksum to an administrator only',async()=>{
    await assignAll();for(let i=0;i<4;i++)await submitWorth(i);await rate('ME');
    await perf.freezeOnehrReview(a,reviewId,(await view(a)).revision);
    for(const kind of ['performance','feedback'] as const)await perf.releaseOnehrResult(await boss(),reviewId,kind,true);
    const digest=(await frozenRow()).digest;
    const read=async(ctx:SessionContext)=>withTenant(ctx,async tx=>[(await cardIn(tx) as (Card&{digest:string|null})|null)?.digest,(await tx.execute<{digest:string|null}>(sql`select digest from app.onehr_frozen_results(array[${reviewId}]::uuid[])`))[0]?.digest??null]);
    expect(await read(a)).toEqual([digest,digest]);
    expect(await read(self)).toEqual([null,null]);expect(await read(mgr)).toEqual([undefined,null]);// the manager has no result card at all
  });

  it('repeats the finalizing checks in the database',async()=>{
    const hr=await scopedHr();await assignAll();for(let i=0;i<3;i++)await submitWorth(i);
    expect(await cause(freezeWith(hr,{version:1}))).toMatch(/Complete the required valid 360 submissions first\./);
    await submitWorth(3);
    expect(await cause(freezeWith(hr,{version:1}))).toMatch(/Complete every enabled assessment axis before finalizing\./);
    await rate('ME');await calibrator('hod',{performance:'AE',potential:'Mid'});
    expect(await cause(freezeWith(hr,{version:1}))).toMatch(/Lock every assigned calibration scope or its superseding tier before finalizing\./);
    expect(await cause(perf.freezeOnehrReview(a,reviewId,(await view(a)).revision))).toMatch(/Lock every assigned calibration scope or its superseding tier before finalizing\./);
    await calibrator('bu',{performance:'OU',potential:'High',locked:true});
    await freezeWith(hr,{version:1});
    expect((await frozenRow()).result).toMatchObject({performance:'OU',potential:'High',talent:'Super Star',performanceSource:'bu',potentialSource:'bu'});
  });

  const releaseBySql=(ctx:SessionContext,column:string)=>withTenant(ctx,tx=>tx.execute(sql`insert into performance_assessment_release(tenant_id,review_id,${sql.raw(column)},updated_by) values (${b.tenantId},${reviewId},now(),${ctx.userId}) on conflict (review_id) do update set ${sql.raw(column)}=now()`));

  it('releases no 360 report from a closed result with too few raters',async()=>{
    await assignAll();await submitWorth(0);await rate('ME');await calibrator('hod',{performance:'ME',potential:'High',locked:true});
    const hr=await scopedHr();await freezeWith(hr,{version:1});
    expect((await frozenRow()).result).toMatchObject({potential:'High'});
    // Closed, but worked out from one rater: the company's administrator gets the bands and not the 360.
    const shown=(await card(hr))!;expect(shown.frozen).toBe(true);expect(shown.result.potential).toBe('High');
    expect(shown.result.anonymousFeedback).toBeNull();expect(shown.result.feedback).toEqual([]);
    expect((await card(await as(peers[2].personId,SUPER)))!.result.anonymousFeedback).not.toBeNull();
    // It is the number of raters that holds it back, not that this administrator was asked to rate.
    await seed(tx=>tx.execute(sql`delete from performance_onehr_panel where review_id=${reviewId} and peer_employment_id=${peers[3].employmentId}`));
    expect((await card(hr))!.result.anonymousFeedback).toBeNull();
    const [cycle]=await owner.db.select().from(schema.onehrCycle).where(eq(schema.onehrCycle.cycleId,cycleId));
    await seed(tx=>tx.update(schema.onehrCycle).set({policy:{...cycle.policy,minValid:1}}).where(eq(schema.onehrCycle.cycleId,cycleId)));
    expect((await card(hr))!.result.anonymousFeedback).not.toBeNull();
    await seed(tx=>tx.update(schema.onehrCycle).set({policy:cycle.policy}).where(eq(schema.onehrCycle.cycleId,cycleId)));
    expect(await cause(releaseBySql(hr,'feedback_released_at'))).toMatch(/Only 1 of 4 raters have submitted\. Ask for more before releasing\./);
    // The other releases wait for no rater.
    await releaseBySql(hr,'performance_released_at');
    expect(await cause(releaseBySql(hr,'feedback_released_at'))).toMatch(/Only 1 of 4 raters/);
    expect((await card(hr))!.feedbackReleasedAt).toBeNull();
  });

  it('lets a performance band go out before the close while the 360 waits',async()=>{
    await assignAll();for(let i=0;i<4;i++)await submitWorth(i);await rate('ME');
    expect((await card(self))?.result.performance??null).toBeNull();
    const hr=await scopedHr();
    await releaseBySql(hr,'performance_released_at');
    expect(await frozenRow()).toBeUndefined();
    const own=(await card(self))!;
    expect(own.frozen).toBe(false);expect(own.result.performance).toBe('ME');
    expect(own.result.potential).toBeNull();expect(own.result.talent).toBeNull();
    expect(own.result.anonymousFeedback).toBeNull();expect(own.result.feedback).toEqual([]);
    expect(await cause(releaseBySql(hr,'feedback_released_at'))).toMatch(/Close this assessment before releasing its 360 report/);
    expect((await card(self))!.feedbackReleasedAt).toBeNull();
  });

  it('takes no answer to a 360 request through the older peer feedback form',async()=>{
    await assignAll();
    const [asked]=await owner.db.select().from(schema.peerFeedbackRequest).where(eq(schema.peerFeedbackRequest.peerEmploymentId,peers[0].employmentId));
    expect(asked.reviewId).toBe(reviewId);
    await expect(submitPeerFeedback(peers[0].ctx,{requestId:asked.id,strengths:'Example strength',named:true})).rejects.toThrow(/OneHR|360/);
    expect(await owner.db.select().from(schema.peerFeedback)).toEqual([]);
    const [after]=await owner.db.select().from(schema.peerFeedbackRequest).where(eq(schema.peerFeedbackRequest.id,asked.id));
    expect(after.status).toBe('pending');
    const add=(id:string)=>sql`insert into peer_feedback(tenant_id,request_id,subject_employment_id,strengths,named) values (${b.tenantId},${id},${subject.employmentId},'Example strength',true)`;
    expect(await cause(withTenant(peers[0].ctx,tx=>tx.execute(add(asked.id))))).toMatch(/Answer this request in the 360 form/);
    expect(await cause(owner.db.execute(add(asked.id)))).toMatch(/Answer this request in the 360 form/);
    // Nor by moving an ordinary answer onto the 360 request.
    const [other]=await seed(tx=>tx.insert(schema.peerFeedbackRequest).values({tenantId:b.tenantId,reviewId,subjectEmploymentId:subject.employmentId,peerEmploymentId:manager.employmentId,subjectName:'Example Person',peerName:'Example Manager',cycleName:'Example Cycle',requestedByUserId:a.userId!}).returning());
    await owner.db.execute(add(other.id));
    expect(await cause(owner.db.execute(sql`update peer_feedback set request_id=${asked.id} where request_id=${other.id}`))).toMatch(/Answer this request in the 360 form/);
    expect((await owner.db.select().from(schema.peerFeedback)).map(x=>x.requestId)).toEqual([other.id]);
  });

  it('asks for the same number of raters in the database and the app',async()=>{
    const policy={minValid:4};
    for(const [grade,needed] of [['12',4],['JG 12',4],['jg7',4],['',4],['  ',4],[null,4],['H',1],['GM',1],['JG H',1],['12A',1]] as const){
      expect(minimumRaters(grade,policy),String(grade)).toBe(needed);
      const [row]=await owner.db.execute<{n:number}>(sql`select app.onehr_360_minimum(${grade}::text,${JSON.stringify(policy)}::jsonb) as n`);
      expect(row.n,String(grade)).toBe(needed);
    }
  });

  it('gives the line manager no potential worked out from the 360 before the reading rule passes',async()=>{
    type Chain={axes:{axis:string;steps:{tier:string;band:string|null}[];final:string|null;full:boolean;hasResult:boolean}[];talent:string|null};
    const chain=(ctx:SessionContext)=>withTenant(ctx,async tx=>(await tx.execute<{v:Chain}>(sql`select app.onehr_leader_result(${reviewId}::uuid) as v`))[0].v);
    const pot=(c:Chain)=>c.axes.find(x=>x.axis==='potential')!,step=(c:Chain,t:string)=>pot(c).steps.find(x=>x.tier===t)?.band??null;
    await assignAll();for(let i=0;i<4;i++)await submitWorth(i);await rate('ME');
    const open=await chain(mgr);expect(step(open,'lm')).toBeNull();expect(step(open,'self')).toBeNull();expect(pot(open).final).toBeNull();
    await perf.freezeOnehrReview(a,reviewId,(await view(a)).revision);
    const closed=await chain(mgr);expect(step(closed,'lm')).toBeNull();expect(pot(closed).final).toBeNull();expect((await inputs(mgr))!.leadership).toEqual([]);
    for(const key of ['performance','potential','talent'] as const)await owner.db.execute(sql`insert into performance_assessment_release(tenant_id,review_id,${sql.raw(key+'_leader_released_at')},updated_by) values (${b.tenantId},${reviewId},now(),${a.userId}) on conflict (review_id) do update set ${sql.raw(key+'_leader_released_at')}=now()`);
    // The leader releases are out, the 360 is closed and enough have answered, so the band and the score are both read.
    const held=await chain(mgr);
    expect(step(held,'lm')).toBe('High');expect(pot(held).final).toBe('High');expect(held.talent).toBe('Star');
    const scored=(await inputs(mgr))!;expect(scored.leadership).toMatchObject([{count:4,max:400}]);expect(scored.leadershipHeld).toBe(false);expect(scored.principles).toEqual([]);
    expect(held.axes.find(x=>x.axis==='performance')).toMatchObject({final:'ME',full:true});
    await perf.releaseOnehrResult(await boss(),reviewId,'feedback',true);
    const read=await chain(mgr);
    expect(step(read,'lm')).toBe('High');expect(pot(read).final).toBe('High');expect(read.talent).toBe('Star');
  });

  const policyIs=async(change:(p:Record<string,any>)=>object)=>{const [c]=await owner.db.select().from(schema.onehrCycle).where(eq(schema.onehrCycle.cycleId,cycleId));await seed(tx=>tx.update(schema.onehrCycle).set({policy:change(c.policy as Record<string,any>) as typeof c.policy}).where(eq(schema.onehrCycle.cycleId,cycleId)));};
  const ends=(at:Date)=>policyIs(p=>({...p,windows:{...p.windows,f360:{...p.windows?.f360,closesAt:at.toISOString()}}}));
  const later=()=>new Date(Date.now()+5*86_400_000),earlier=()=>new Date(Date.now()-60_000);
  /** A fifth rater who has not answered keeps the 360 open while enough have. */
  async function fifthRater(){
    const h=await hire('Peer 4');await seed(tx=>tx.update(schema.employment).set({gradeId:sql`(select grade_id from employment where id=${peers[0].employmentId})`}).where(eq(schema.employment.id,h.employmentId)));
    const ctx:SessionContext={...a,userId:await createAppUser(b.tenantId,h.personId,'employee'),personId:h.personId,roles:['employee'],grants:undefined};
    peers.push({...h,ctx});
  }
  /** Runs a function the app role may not call itself, as that person. */
  const inside=<T extends Record<string,unknown>>(ctx:SessionContext,query:ReturnType<typeof sql>)=>owner.db.transaction(async tx=>{await tx.execute(sql`select set_config('app.tenant_id',${ctx.tenantId},true),set_config('app.user_id',${ctx.userId},true)`);return tx.execute<T>(query);});
  const capture=()=>inside(a,sql`select app.assessment_rating_record_capture(${reviewId}::uuid,'test')`);
  type Source={raters:number;valid:boolean;principles:{yes:number;total:number}[]};
  const source=(ctx:SessionContext,name:'potential'|'talent')=>withTenant(ctx,async tx=>(await tx.execute<{v:unknown}>(sql`select app.${sql.raw(`assessment_${name}_source`)}(${reviewId}::uuid,(select ce.session_id from performance_onehr_calibration_entry ce where ce.review_id=${reviewId}::uuid limit 1)) as v`))[0].v);

  it('gives a calibrator the bands before the 360 closes and the combined score after',async()=>{
    await fifthRater();await assignAll();for(let i=0;i<4;i++)await submitWorth(i,[14,20,26,32][i]);
    await capture();const seat=await calibrator('bg');
    const open=(await inputs(seat))!;
    expect(open.leadership).toEqual([]);expect(open.leadershipHeld).toBe(true);expect(open.leadershipBands!.manager).toMatch(/^(Low|Mid|High)$/);
    expect(JSON.stringify(open.leadershipBands)).not.toMatch(/\d/);
    // Another answer cannot be worked out by reading twice: the counts stand still too.
    const before=await source(seat,'potential') as Source;
    expect(before.raters).toBe(4);expect(before.principles.length).toBeGreaterThan(0);for(const p of before.principles)expect(p).toMatchObject({yes:0,total:0});
    const talent=await source(seat,'talent') as {leadership:{yes:number;total:number}[]};
    expect(talent.leadership.length).toBeGreaterThan(0);for(const p of talent.leadership)expect(p).toMatchObject({yes:0,total:0});
    const hr=await scopedHr();expect(await source(hr,'potential')).toBeNull();
    expect((await source(hr,'talent') as {pot:unknown;leadership:unknown[]}|null)??{pot:null,leadership:[]}).toMatchObject({pot:null,leadership:[]});
    await submitWorth(4,8);
    const done=(await inputs(seat))!;expect(done.leadershipHeld).toBe(false);expect(done.leadershipBands).toBeNull();expect(done.leadership).toMatchObject([{count:5,max:500}]);
    const after=await source(seat,'potential') as Source;expect(after.raters).toBe(5);expect(after.principles.reduce((n,p)=>n+p.total,0)).toBeGreaterThan(0);
    expect((await source(seat,'talent') as typeof talent).leadership.some(p=>p.total===5)).toBe(true);
  });

  it('counts no more raters than are needed while a sixth is still out',async()=>{
    await policyIs(p=>({...p,panelTarget:10}));await fifthRater();await fifthRater();await assignAll();
    for(let i=0;i<5;i++)await submitWorth(i);
    const seat=await calibrator('bg');expect((await source(seat,'potential') as Source).raters).toBe(4);
  });

  it('ends the 360 for its readers when the window ends',async()=>{
    await fifthRater();await assignAll();for(let i=0;i<4;i++)await submitWorth(i);
    const seat=await calibrator();await ends(later());expect((await inputs(seat))!.leadership).toEqual([]);
    await ends(earlier());expect((await inputs(seat))!.leadership).toMatchObject([{count:4}]);
  });

  it('takes no 360 answer by SQL after the closing time',async()=>{
    await assignAll();
    const [mine]=await owner.db.select().from(schema.peerFeedbackRequest).where(eq(schema.peerFeedbackRequest.peerEmploymentId,peers[0].employmentId));
    const answer=()=>withTenant(peers[0].ctx,tx=>tx.execute(sql`update performance_onehr_panel set submitted_at=now() where request_id=${mine.id} returning request_id`));
    await ends(earlier());expect(await cause(answer())).toMatch(/This step is closed\./);
    await ends(later());expect(await answer()).toHaveLength(1);
    // An answer already in can still be archived or reopened by the app after the close.
    await ends(earlier());expect(await inside(a,sql`update performance_onehr_panel set archived_at=now() where request_id=${mine.id} returning request_id`)).toHaveLength(1);
  });

  const ready=async(ctx:SessionContext)=>(await inside<{v:boolean}>(ctx,sql`select app.onehr_360_manager_ready(${reviewId}::uuid) as v`))[0].v;

  it('gives the line manager nothing after a release while the 360 is short or still open',async()=>{
    await fifthRater();await assignAll();for(let i=0;i<4;i++)await submitWorth(i);await rate('ME');
    await seed(tx=>tx.execute(sql`insert into performance_assessment_release(tenant_id,review_id,potential_leader_released_at,updated_by) values (${b.tenantId},${reviewId},now(),${a.userId})`));
    expect((await inputs(mgr))!.leadership).toEqual([]);
    await ends(earlier());expect((await inputs(mgr))!.leadership).toMatchObject([{count:4,max:400}]);
    expect(await ready(mgr)).toBe(true);expect(await ready(peers[1].ctx)).toBe(false);
    // The performance band's own release says nothing about the 360.
    await seed(tx=>tx.execute(sql`update performance_assessment_release set potential_leader_released_at=null,performance_leader_released_at=now() where review_id=${reviewId}`));
    expect(await ready(mgr)).toBe(false);expect((await inputs(mgr))!.leadership).toEqual([]);
    await seed(tx=>tx.execute(sql`update performance_assessment_release set potential_leader_released_at=now() where review_id=${reviewId}`));expect(await ready(mgr)).toBe(true);
    await seed(tx=>tx.execute(sql`update performance_onehr_panel set archived_at=now() where review_id=${reviewId} and peer_employment_id=${peers[0].employmentId}`));
    expect(await ready(mgr)).toBe(false);expect((await inputs(mgr))!.leadership).toEqual([]);
    expect((await inputs(peers[1].ctx))?.leadership??[]).toEqual([]);
  });

  it('closes the line manager\'s reading on no part, the leader switch or an open reopen',async()=>{
    await assignAll();for(let i=0;i<4;i++)await submitWorth(i);await rate('ME');
    await seed(tx=>tx.execute(sql`insert into performance_assessment_release(tenant_id,review_id,potential_leader_released_at,updated_by) values (${b.tenantId},${reviewId},now(),${a.userId})`));
    const both=async()=>[await ready(mgr),(await inputs(mgr))?.leadership?.length??0];
    expect(await both()).toEqual([true,1]);
    const part=(v:string|null)=>seed(tx=>tx.execute(sql`update performance_assessment_participation set override=${v} where cycle_id=${cycleId} and employment_id=${subject.employmentId}`));
    await part('remove');expect(await ready(mgr)).toBe(false);await part(null);expect(await ready(mgr)).toBe(true);
    const ability=(allowed:boolean)=>seed(tx=>tx.execute(sql`insert into onehr_leader_ability(tenant_id,ability,allowed) values (${b.tenantId},'lm.see_360',${allowed}) on conflict (tenant_id,ability) do update set allowed=excluded.allowed`));
    await ability(false);expect(await both()).toEqual([false,0]);await ability(true);expect(await both()).toEqual([true,1]);
    const reopen=(part:string,holder:string,until:Date|null,o:{follows?:boolean;days?:number}={})=>seed(tx=>tx.execute(sql`insert into performance_onehr_reopen(tenant_id,cycle_id,part,subject_employment_id,holder_employment_id,reason,follows,days,until_at,reopened_by) values (${b.tenantId},${cycleId},${part},${subject.employmentId},${holder},'Invented reason',${o.follows??false},${o.days??null},${until?.toISOString()??null}::timestamptz,${a.userId})`));
    const rater=peers[0].employmentId;
    // Another part, one that ran out, one still waiting for the step before it: the 360 stays closed.
    await reopen('pm_results',subject.employmentId,null);await reopen('f360',rater,earlier());await reopen('f360',rater,null,{follows:true,days:3});expect(await both()).toEqual([true,1]);
    await reopen('f360',rater,later());expect(await both()).toEqual([false,0]);
    await seed(tx=>tx.execute(sql`update performance_onehr_reopen set closed_at=now() where until_at>now()`));expect(await both()).toEqual([true,1]);
  });

  type Led={axes:{axis:string;steps:{tier:string;band:string|null}[];final:string|null}[];talent:string|null};
  /** What the line manager reads: the potential axis's own step and final band, the talent status, and the 360 score. */
  const ledAndScore=async()=>{
    const led=(await inside<{v:Led}>(mgr,sql`select app.onehr_leader_result(${reviewId}::uuid) as v`))[0].v,pot=led.axes.find(x=>x.axis==='potential')!;
    return {lm:pot.steps.find(s=>s.tier==='lm')?.band??null,final:pot.final,talent:led.talent,scores:(await inputs(mgr))?.leadership?.length??0};
  };
  const BAND={lm:'High',final:'High',talent:'Star'},HIDDEN={lm:null,final:null,talent:null,scores:0};
  const toLeaders=()=>seed(tx=>tx.execute(sql`insert into performance_assessment_release(tenant_id,review_id,potential_leader_released_at,talent_leader_released_at,updated_by) values (${b.tenantId},${reviewId},now(),now(),${a.userId})`));
  const answered=async()=>{await assignAll();for(let i=0;i<4;i++)await submitWorth(i);await rate('ME');};

  it('keeps the released band and talent status with the leader switch for the 360 off',async()=>{
    await answered();
    const see360=(allowed:boolean)=>seed(tx=>tx.execute(sql`insert into onehr_leader_ability(tenant_id,ability,allowed) values (${b.tenantId},'lm.see_360',${allowed}) on conflict (tenant_id,ability) do update set allowed=excluded.allowed`));
    await see360(false);expect(await ledAndScore()).toEqual(HIDDEN);await see360(true);expect(await ledAndScore()).toEqual(HIDDEN);
    await toLeaders();expect(await ledAndScore()).toEqual({...BAND,scores:1});
    await see360(false);expect(await ledAndScore()).toEqual({...BAND,scores:0});
  });

  it('keeps the released band and talent status while a 360 reopen is open',async()=>{
    await answered();
    await seed(tx=>tx.execute(sql`insert into performance_onehr_reopen(tenant_id,cycle_id,part,subject_employment_id,holder_employment_id,reason,until_at,reopened_by) values (${b.tenantId},${cycleId},'f360',${subject.employmentId},${peers[0].employmentId},'Invented reason',${later().toISOString()}::timestamptz,${a.userId})`));
    expect(await ledAndScore()).toEqual(HIDDEN);
    await toLeaders();expect(await ledAndScore()).toEqual({...BAND,scores:0});
  });

  it('follows the chair\'s competency tick for the 360 score only',async()=>{
    await answered();
    await seed(tx=>tx.execute(sql`insert into performance_chair_seat(tenant_id,holder_employment_id,valid_from,created_by) values (${b.tenantId},${manager.employmentId},(now() at time zone 'Asia/Kuala_Lumpur')::date,${a.userId})`));
    const tick=(on:boolean)=>seed(tx=>tx.execute(sql`insert into performance_chair_team(tenant_id,competency) values (${b.tenantId},${on}) on conflict (tenant_id) do update set competency=excluded.competency`));
    await tick(false);expect(await ledAndScore()).toEqual(HIDDEN);
    await toLeaders();expect(await ledAndScore()).toEqual({...BAND,scores:0});expect(await ready(mgr)).toBe(false);
    await tick(true);expect(await ledAndScore()).toEqual({...BAND,scores:1});expect(await ready(mgr)).toBe(true);
  });

  it('counts results as out once they went to the leaders',async()=>{
    const admin=await boss(),out=async()=>(await inside<{v:boolean}>(admin,sql`select app.onehr_subject_released(${cycleId}::uuid,${subject.employmentId}::uuid) as v`))[0].v;
    expect(await out()).toBe(false);
    await seed(tx=>tx.execute(sql`insert into performance_assessment_release(tenant_id,review_id,updated_by) values (${b.tenantId},${reviewId},${a.userId})`));expect(await out()).toBe(false);
    for(const c of ['performance_leader_released_at','potential_leader_released_at','talent_leader_released_at','feedback_released_at']){
      await seed(tx=>tx.execute(sql`update performance_assessment_release set ${sql.raw(c)}=now() where review_id=${reviewId}`));expect(await out(),c).toBe(true);
      await seed(tx=>tx.execute(sql`update performance_assessment_release set ${sql.raw(c)}=null where review_id=${reviewId}`));expect(await out(),c).toBe(false);
    }
  });

  it('tells whether results are out to an opening\'s administrators, its holder and the reminder job only',async()=>{
    const out=async(ctx:SessionContext)=>(await withTenant(ctx,tx=>tx.execute<{v:boolean|null}>(sql`select app.onehr_subject_released(${cycleId}::uuid,${subject.employmentId}::uuid) as v`)))[0].v;
    const job:SessionContext={...a,userId:undefined,personId:null,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:null}]};
    await seed(tx=>tx.execute(sql`insert into performance_assessment_release(tenant_id,review_id,updated_by,feedback_released_at) values (${b.tenantId},${reviewId},${a.userId},now())`));
    expect([await out(await boss()),await out(job)]).toEqual([true,true]);
    expect(await out(a)).toBeNull();
    expect([await out(self),await out(mgr),await out(peers[0].ctx)]).toEqual([null,null,null]);
    await seed(tx=>tx.execute(sql`insert into performance_onehr_reopen(tenant_id,cycle_id,part,subject_employment_id,holder_employment_id,reason,until_at,reopened_by)
      values (${b.tenantId},${cycleId},'tc_approve',${subject.employmentId},${manager.employmentId},'Example',now()+interval '1 day',${a.userId})`));
    expect([await out(mgr),await out(self),await out(peers[0].ctx)]).toEqual([true,null,null]);
    expect((await withTenant(peers[0].ctx,tx=>tx.execute<{v:boolean}>(sql`select app.onehr_subject_released(${cycleId}::uuid,null::uuid) as v`)))[0].v).toBe(false);
  });

  it('tells whether a competency list is open to those who open the assessment and the reminder job only',async()=>{
    const open=async(ctx:SessionContext)=>(await withTenant(ctx,tx=>tx.execute<{v:boolean}>(sql`select app.onehr_competency_add_open(${reviewId}::uuid) as v`)))[0].v;
    const job:SessionContext={...a,userId:undefined,personId:null,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:null}]};
    expect([await open(a),await open(job),await open(self),await open(mgr)]).toEqual([true,true,true,true]);
    expect(await open(peers[0].ctx)).toBe(false);
  });

  it('tells whether a release notice stands to the person and to group administrators only',async()=>{
    const release=randomUUID();
    await seed(tx=>tx.execute(sql`insert into onehr_gradeh_release(id,tenant_id,cycle_id,company_id,people,released_by) values (${release},${b.tenantId},${cycleId},${b.companyId},1,${a.userId})`));
    const stands=async(ctx:SessionContext)=>(await withTenant(ctx,tx=>tx.execute<{v:boolean}>(sql`select app.onehr_gradeh_notice_stands(${release}::uuid,${subject.employmentId}::uuid) as v`)))[0].v;
    const job:SessionContext={...a,userId:undefined,personId:null,roles:['hr_admin'],grants:[{role:'hr_admin',companyId:null}]};
    expect([await stands(a),await stands(job),await stands(self)]).toEqual([true,true,true]);
    expect([await stands(mgr),await stands(peers[0].ctx)]).toEqual([false,false]);
  });

  it('counts one person with two employments once',async()=>{
    await assignAll();for(let i=0;i<4;i++)await submitWorth(i);await rate('ME');
    await perf.freezeOnehrReview(a,reviewId,(await view(a)).revision);await perf.releaseOnehrResult(await boss(),reviewId,'feedback',true);
    expect((await inputs(mgr))!.leadership).toMatchObject([{count:4}]);
    const visible=(ctx:SessionContext)=>(async()=>(await inside<{v:boolean|null}>(ctx,sql`select app.onehr_result_360_visible(${reviewId}::uuid) as v`))[0].v)();
    const hr=await as((await hire('Assessment officer')).personId,[{role:'hr_admin',companyId:b.companyId}]);
    expect(await visible(hr)).toBe(true);
    await seed(tx=>tx.update(schema.employment).set({personId:peers[0].personId}).where(eq(schema.employment.id,peers[1].employmentId)));
    expect(await visible(hr)).toBe(false);expect((await inputs(mgr))!.leadership).toEqual([]);
  });

  it('lets no session without a user read a closed result',async()=>{
    await assignAll();for(let i=0;i<4;i++)await submitWorth(i);await rate('ME');await perf.freezeOnehrReview(a,reviewId,(await view(a)).revision);
    const job:SessionContext={tenantId:b.tenantId,userId:null,personId:null,roles:['super_admin'],grants:[{role:'super_admin',companyId:null}]} as unknown as SessionContext;
    expect(await withTenant(job,tx=>tx.select({id:schema.onehrResult.reviewId}).from(schema.onehrResult))).toEqual([]);
    expect(await withTenant(job,tx=>tx.select({id:schema.onehrReview.reviewId}).from(schema.onehrReview).where(eq(schema.onehrReview.reviewId,reviewId)))).toEqual([]);
  });

  it('lists a panel by name, not in the order it was stored',async()=>{
    peers=[2,0,3,1].map(i=>peers[i]);await assignAll();
    const names=async(ctx:SessionContext,fn:string)=>withTenant(ctx,async tx=>(await tx.execute<{e:string}>(sql.raw(`select peer_employment_id as e from ${fn}`))).map(x=>x.e));
    const wanted=[1,3,0,2].map(i=>peers[i].employmentId);
    // Rewriting a row moves it to the end of the table.
    await seed(tx=>tx.execute(sql`update performance_onehr_panel set remark=remark where peer_employment_id=${wanted[0]}`));
    expect(await names(mgr,`app.onehr_manager_panel('${reviewId}'::uuid)`)).toEqual(wanted);
  });

  it('uses the grade\'s own weight in the rating record when the grade is kept as "JG 12"',async()=>{
    await assignAll();for(let i=0;i<4;i++)await submitWorth(i);
    await policyIs(p=>({...p,weights:{...p.weights,'12':7000}}));
    const weightOf=async(grade:string)=>{
      await seed(tx=>tx.update(schema.onehrReview).set({grade}).where(eq(schema.onehrReview.reviewId,reviewId)));await capture();
      return (await owner.db.execute<{w:string}>(sql`select snapshot->'configuration'->>'weight360' as w from performance_assessment_rating_record where review_id=${reviewId}`))[0].w;
    };
    const plain=await weightOf('12');expect(Number(plain)).toBe(7000);expect(await weightOf('JG 12')).toBe(plain);
  });
});
