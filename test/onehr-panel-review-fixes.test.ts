/** What the rating record, the frozen 360 result and an admin panel change allow, all through `withTenant` (`ai_hr_app`). `owner` only seeds and observes. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { setReportingLine } from '../core/org';
import * as perf from '../packs/performance/service';
import { defaultPolicy } from '../packs/performance/onehr/model';
import framework from '../packs/performance/onehr/framework.json';
import { adminCtx, closeAll, createAppUser, entitledCtx, owner, resetDb, seedBase, setModule, type Base } from './harness';

vi.mock('../lib/ai',async importActual=>({...await importActual<typeof import('../lib/ai')>(),generateDraft:vi.fn(),readImage:vi.fn()}));
vi.mock('../core/ai-config',async importActual=>({...await importActual<typeof import('../core/ai-config')>(),resolveActiveAiConfig:vi.fn()}));
import { resolveActiveAiConfig } from '../core/ai-config';
import { createOnehrServiceFixtures, year } from './onehr-service-fixture';
import { exclude, moveTo } from './performance-unit-exclusion-fixture';

const REMARK=(i:number)=>`Rater remark marker ${i}`;

describe('360 record, results and panel changes by who is asking',()=>{
  let b:Base,a:SessionContext,subject:{employmentId:string;personId:string},manager:{employmentId:string;personId:string},self:SessionContext,mgr:SessionContext,cycleId:string,reviewId:string;
  let peers:{employmentId:string;ctx:SessionContext}[];
  const {hire,view}=createOnehrServiceFixtures({get b(){return b;},get a(){return a;},get subject(){return subject;},get manager(){return manager;},get self(){return self;},get mgr(){return mgr;},get cycleId(){return cycleId;},get reviewId(){return reviewId;},get peers(){return peers;}});

  const rawPanel=(ctx:SessionContext)=>withTenant(ctx,tx=>tx.select().from(schema.onehrPanel).where(eq(schema.onehrPanel.reviewId,reviewId)));
  const refused=(pattern:RegExp)=>({cause:expect.objectContaining({message:expect.stringMatching(pattern)})});
  const ownedRows=()=>owner.db.select().from(schema.onehrPanel).where(eq(schema.onehrPanel.reviewId,reviewId));
  async function assignAll(){await perf.assignOnehrPanel(mgr,reviewId,(await view()).revision,peers.map(p=>({employmentId:p.employmentId,relationship:'peer'})));}
  async function submit(i:number){
    const request=(await perf.onehrAssignments(peers[i].ctx)).feedback.find(r=>r.subject==='Assessment subject')!;
    const card=await perf.getOnehrFeedback(peers[i].ctx,request.id);
    await perf.submitOnehrFeedback(peers[i].ctx,request.id,Object.fromEntries(card.statements.map(s=>[s.id,'yes'])),REMARK(i));
  }

  beforeEach(async()=>{
    vi.mocked(resolveActiveAiConfig).mockReset().mockResolvedValue(null);
    await resetDb();b=await seedBase();a=adminCtx(b);await setModule(b.tenantId,'performance','active');a=await entitledCtx(b);
    subject=await hire('Assessment subject');manager=await hire('Assessment manager');
    const ctx=async(personId:string,role:'employee'|'manager'):Promise<SessionContext>=>({...a,userId:await createAppUser(b.tenantId,personId,role),personId,roles:[role],grants:undefined});
    self=await ctx(subject.personId,'employee');mgr=await ctx(manager.personId,'manager');
    peers=[];for(let i=0;i<4;i++){const h=await hire(`Peer ${i}`);peers.push({employmentId:h.employmentId,ctx:await ctx(h.personId,'employee')});}
    const [grade]=await owner.db.insert(schema.jobGrade).values({tenantId:b.tenantId,code:'12',name:'Grade 12'}).returning();
    for(const e of [subject,manager,...peers])await owner.db.update(schema.employment).set({gradeId:grade.id}).where(eq(schema.employment.id,e.employmentId));
    for(const e of [subject,...peers])await setReportingLine(a,{subordinateEmploymentId:e.employmentId,managerEmploymentId:manager.employmentId,lineType:'administrative',validFrom:`${year-2}-01-01`});
    ({cycleId}=await perf.createCycle(a,{name:'Native annual assessment',companyId:b.companyId,periodStart:`${year}-01-01`,periodEnd:`${year}-12-31`}));
    const policy=defaultPolicy(framework);
    expect(policy.minValid).toBe(4);
    await perf.configureOnehrCycle(a,cycleId,null,policy);await perf.openCycle(a,{cycleId});
    const [r]=await owner.db.select().from(schema.performanceReview).where(and(eq(schema.performanceReview.cycleId,cycleId),eq(schema.performanceReview.employmentId,subject.employmentId)));reviewId=r.id;
    // The manager's rating is in, so the close, which now works the result out and checks it, has every part it needs.
    await owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role=replica`);await tx.update(schema.onehrReview).set({managerPerformance:'ME'}).where(eq(schema.onehrReview.reviewId,reviewId));});
  });
  afterAll(closeAll);

  type Grants=NonNullable<SessionContext['grants']>;
  const PUBLIC_360=['leadershipScore','submitted','valid','potentialScore','potential360Pct','potentialBasis','computedPotential'];
  const granted=(ctx:SessionContext,grants:Grants):SessionContext=>({...ctx,roles:[...new Set(grants.map(g=>g.role))],grants});
  const records=(ctx:SessionContext)=>withTenant(ctx,async tx=>[...await tx.execute<{review_id:string;snapshot:Record<string,unknown>;last_event:string;recorded_at:string|null;frozen_at:string|null}>(sql`select * from app.onehr_rating_records(${cycleId}::uuid)`)].filter(r=>r.review_id===reviewId));
  const members=(ctx:SessionContext)=>withTenant(ctx,async tx=>[...await tx.execute<{submitted_at:string|null}>(sql`select submitted_at from app.onehr_panel_members(array[${reviewId}]::uuid[])`)]);
  const change=(ctx:SessionContext,requestId:string,kind='relationship',relationship:string|null='peer')=>withTenant(ctx,tx=>tx.execute(sql`select app.onehr_admin_panel_member(${requestId}::uuid,${kind}::text,${relationship}::text,'Reason given')`));
  const as=async(personId:string,grants:Grants)=>granted({...a,userId:await createAppUser(b.tenantId,personId,'hr_admin'),personId},grants);
  const company=async(parentCompanyId:string|null=null)=>(await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:`Example company ${randomUUID().slice(0,8)}`,parentCompanyId}).returning())[0].id;
  const allSubmitted=async()=>{await assignAll();for(let i=0;i<4;i++)await submit(i);};
  const freeze=async(ctx:SessionContext)=>withTenant(ctx,async tx=>[...await tx.execute<{id:string;digest:string}>(sql`select * from app.onehr_freeze_result(${reviewId}::uuid,'{"version":1}'::jsonb)`)][0]);

  it('shows an administrator the rating record without who, when, or the 360 figures while the panel is open',async()=>{
    await allSubmitted();
    const [stored]=await owner.db.select().from(schema.assessmentRatingRecord).where(eq(schema.assessmentRatingRecord.reviewId,reviewId));
    expect(stored.snapshot).toMatchObject({submitted:4,valid:true,leadershipScore:expect.any(Number)});
    const [seen]=await records(a);
    expect(seen).toMatchObject({last_event:'updated',recorded_at:null,frozen_at:null});
    expect(Object.keys(seen).sort()).toEqual(['frozen_at','last_event','recorded_at','review_id','snapshot']);
    for(const key of PUBLIC_360)expect(seen.snapshot[key],key).toBeNull();
    expect(Object.keys(seen.snapshot).sort()).toEqual(Object.keys(stored.snapshot as object).sort());
    await expect(withTenant(a,tx=>tx.select().from(schema.assessmentRatingRecord))).rejects.toMatchObject(refused(/permission denied/));
    const page=await perf.getAssessmentRatingRecords(a,cycleId),row=page.rows.find(r=>r.reviewId===reviewId)!;
    expect(row).toMatchObject({lastEvent:'updated',recordedAt:null,snapshot:{submitted:null,leadershipScore:null}});
    expect((await perf.exportAssessmentRatingRecords(a,cycleId)).records.find(r=>r.reviewId===reviewId)).toMatchObject({recordedAt:null,snapshot:{submitted:null}});
    const superPage=await perf.getAssessmentRatingRecords(await entitledCtx(b,['super_admin']),cycleId);
    expect(superPage.rows.find(r=>r.reviewId===reviewId)).toMatchObject({lastEvent:stored.lastEvent,recordedAt:stored.recordedAt,snapshot:{submitted:4,leadershipScore:(stored.snapshot as {leadershipScore:number}).leadershipScore}});
    expect(await records(mgr)).toEqual([]);expect(await records(self)).toEqual([]);
  });

  it('leaves out a potential band taken from the manager while the panel is open, and keeps any other',async()=>{
    await allSubmitted();const where=eq(schema.assessmentRatingRecord.reviewId,reviewId);
    const [stored]=await owner.db.select().from(schema.assessmentRatingRecord).where(where);
    const potential=async(potentialSource:string)=>{
      await owner.db.update(schema.assessmentRatingRecord).set({snapshot:{...stored.snapshot as object,potential:'High',potentialSource} as never}).where(where);
      return (await records(a))[0].snapshot;
    };
    expect(await potential('manager')).toMatchObject({potential:null,potentialSource:null});
    expect(await potential('calibration')).toMatchObject({potential:'High',potentialSource:'calibration'});
    await potential('manager');
    await owner.db.update(schema.assessmentRatingRecord).set({frozenAt:new Date(Date.now()-3600_000)}).where(where);
    expect((await records(a))[0].snapshot).toMatchObject({potential:'High',potentialSource:'manager'});
  });

  it('shows the 360 figures once the panel has closed, not in the transaction that closes it',async()=>{
    await allSubmitted();
    await owner.db.update(schema.assessmentRatingRecord).set({frozenAt:new Date(Date.now()+3600_000)}).where(eq(schema.assessmentRatingRecord.reviewId,reviewId));
    expect((await records(a))[0].snapshot.submitted).toBeNull();
  });

  it('shows the 360 figures of a closed panel, still without who and when',async()=>{
    await allSubmitted();
    await owner.db.update(schema.assessmentRatingRecord).set({frozenAt:new Date(Date.now()-3600_000)}).where(eq(schema.assessmentRatingRecord.reviewId,reviewId));
    expect((await records(a))[0]).toMatchObject({last_event:'updated',recorded_at:null,snapshot:{submitted:4,valid:true}});
  });

  it('counts a super administrator by the company of the review',async()=>{
    await allSubmitted();const other=await company(),below=await company(b.companyId);
    const wide:Grants[number]={role:'hr_admin',companyId:null};
    const elsewhere=granted(a,[wide,{role:'super_admin',companyId:other}]),lower=granted(a,[wide,{role:'super_admin',companyId:below}]);
    const here=granted(a,[wide,{role:'super_admin',companyId:b.companyId}]),everywhere=granted(a,[{role:'super_admin',companyId:null}]);
    for(const ctx of [a,elsewhere,lower]){
      expect(await rawPanel(ctx)).toEqual([]);
      const rows=await members(ctx);expect(rows).toHaveLength(4);
      for(const r of rows)expect(new Date(r.submitted_at!).getTime()).toBe(0);
      expect((await records(ctx))[0]).toMatchObject({last_event:'updated',recorded_at:null});
    }
    for(const ctx of [here,everywhere]){
      expect(await rawPanel(ctx)).toHaveLength(4);
      for(const r of await members(ctx))expect(new Date(r.submitted_at!).getTime()).toBeGreaterThan(0);
      expect((await records(ctx))[0].recorded_at).not.toBeNull();
    }
    const events=(ctx:SessionContext)=>withTenant(ctx,async tx=>(await tx.select().from(schema.domainEvent).where(eq(schema.domainEvent.eventType,'onehr.feedback-submitted'))).length);
    const stored=(await owner.db.select().from(schema.domainEvent).where(eq(schema.domainEvent.eventType,'onehr.feedback-submitted'))).length;
    expect(stored).toBe(4);
    expect(await events(everywhere)).toBe(4);
    for(const ctx of [a,elsewhere,here])expect(await events(ctx)).toBe(0);
  });

  it('counts a super administrator of a parent company for the companies below it',async()=>{
    await allSubmitted();const parent=await company();
    await owner.db.update(schema.company).set({parentCompanyId:parent}).where(eq(schema.company.id,b.companyId));
    expect(await rawPanel(granted(a,[{role:'hr_admin',companyId:null},{role:'super_admin',companyId:parent}]))).toHaveLength(4);
  });

  it('does not open the rating record to an administrator who is the line manager or a rater',async()=>{
    await allSubmitted();
    const admin:Grants=[{role:'hr_admin',companyId:null}];
    const managerAdmin=await as(manager.personId,admin),raterAdmin=await as(peers[0].ctx.personId!,admin);
    expect(await records(a)).toHaveLength(1);
    for(const ctx of [managerAdmin,raterAdmin]){
      expect(await records(ctx)).toEqual([]);
      const page=await perf.getAssessmentRatingRecords(ctx,cycleId);
      expect(page.rows.map(r=>r.reviewId)).not.toContain(reviewId);
    }
    const card=(await ownedRows()).find(r=>r.peerEmploymentId===peers[0].employmentId)!;
    await change(a,card.requestId,'archive',null);
    expect((await ownedRows()).find(r=>r.requestId===card.requestId)!.archivedAt).not.toBeNull();
    expect(await records(raterAdmin)).toEqual([]);
    expect(await records(await as(manager.personId,[{role:'super_admin',companyId:null}]))).toHaveLength(1);
  });

  it('does not open the rating record to an administrator who stands in for an excluded line manager',async()=>{
    await allSubmitted();const upper=await hire('Upper manager');
    await setReportingLine(a,{subordinateEmploymentId:manager.employmentId,managerEmploymentId:upper.employmentId,lineType:'administrative',validFrom:`${year-2}-01-01`});
    const [unit]=await owner.db.insert(schema.department).values({tenantId:b.tenantId,companyId:b.companyId,name:'Example unit'}).returning();
    await moveTo(manager,unit.id);
    const standIn=await as(upper.personId,[{role:'hr_admin',companyId:null}]);
    expect(await records(standIn)).toHaveLength(1);
    await exclude(a,cycleId,b.companyId,unit.id);
    expect(await records(standIn)).toEqual([]);
    expect(await records(a)).toHaveLength(1);
  });

  it('gives the application no read of what a panel submitted, and freezes it without returning it',async()=>{
    await allSubmitted();
    await expect(withTenant(a,tx=>tx.execute(sql`select * from app.onehr_panel_submissions(${reviewId}::uuid)`))).rejects.toMatchObject(refused(/does not exist|permission denied/));
    await expect(freeze(mgr)).rejects.toMatchObject(refused(/not available/));
    await expect(freeze(self)).rejects.toMatchObject(refused(/not available/));
    const seen=await withTenant(a,async tx=>{
      const [made]=await tx.execute<Record<string,unknown>>(sql`select * from app.onehr_freeze_result(${reviewId}::uuid,'{"version":1}'::jsonb)`);
      return {made,rows:await tx.select({id:schema.onehrResult.id}).from(schema.onehrResult).where(eq(schema.onehrResult.reviewId,reviewId))};
    });
    expect(Object.keys(seen.made).sort()).toEqual(['digest','id']);expect(seen.rows).toEqual([]);
    const [kept]=await owner.db.select().from(schema.onehrResult).where(eq(schema.onehrResult.reviewId,reviewId));
    const result=kept.result as unknown as {version:number;anonymousFeedback:{remarks:string[]}};
    expect(result.version).toBe(1);
    expect(result.anonymousFeedback.remarks).toEqual([0,1,2,3].map(REMARK));
    expect(JSON.stringify(result)).not.toContain(peers[0].employmentId);
    expect(kept.digest).toMatch(/^[0-9a-f]{64}$/);
    await expect(freeze(a)).rejects.toMatchObject(refused(/already/));
  });

  it('freezes no result on a closed cycle or a closed review',async()=>{
    await allSubmitted();
    const cycle=(status:'open'|'closed')=>owner.db.update(schema.reviewCycle).set({status}).where(eq(schema.reviewCycle.id,cycleId));
    const review=(closedAt:Date|null)=>owner.db.update(schema.performanceReview).set({closedAt}).where(eq(schema.performanceReview.id,reviewId));
    await cycle('closed');await expect(freeze(a)).rejects.toMatchObject(refused(/closed/));await cycle('open');
    await review(new Date());await expect(freeze(a)).rejects.toMatchObject(refused(/closed/));await review(null);
    expect(await owner.db.select().from(schema.onehrResult).where(eq(schema.onehrResult.reviewId,reviewId))).toEqual([]);
    expect((await freeze(a)).id).toBeTruthy();
  });

  it('refuses a caller-made feedback report',async()=>{
    await allSubmitted();
    await expect(withTenant(a,tx=>tx.execute(sql`select * from app.onehr_freeze_result(${reviewId}::uuid,'{"version":1,"anonymousFeedback":{}}'::jsonb)`))).rejects.toMatchObject(refused(/feedback/));
  });

  it('refuses a panel change on a closed cycle, a frozen result or a closed review, straight from the database',async()=>{
    await assignAll();const [row]=await ownedRows();
    await change(a,row.requestId);
    const state=async()=>(await ownedRows()).map(r=>[r.requestId,r.relationship,r.archivedAt]).sort();
    const before=await state();
    for(const kind of ['relationship','archive','restore','reset','assign']){
      await owner.db.update(schema.reviewCycle).set({status:'closed'}).where(eq(schema.reviewCycle.id,cycleId));
      await expect(change(a,row.requestId,kind,'other'),kind).rejects.toMatchObject(refused(/closed/));
      await owner.db.update(schema.reviewCycle).set({status:'open'}).where(eq(schema.reviewCycle.id,cycleId));
    }
    await owner.db.update(schema.performanceReview).set({closedAt:new Date()}).where(eq(schema.performanceReview.id,reviewId));
    await expect(change(a,row.requestId,'archive')).rejects.toMatchObject(refused(/closed/));
    await owner.db.update(schema.performanceReview).set({closedAt:null}).where(eq(schema.performanceReview.id,reviewId));
    for(let i=0;i<4;i++)await submit(i);
    await freeze(a);
    await expect(change(a,row.requestId,'archive')).rejects.toMatchObject(refused(/closed/));
    await expect(change(mgr,row.requestId)).rejects.toMatchObject(refused(/not available/));
    expect(await state()).toEqual(before);
  });

  it('queues no notification work for a rater card, and still queues it for other events',async()=>{
    await assignAll();await submit(0);
    const request=(await perf.onehrAssignments(peers[1].ctx)).feedback.find(r=>r.subject==='Assessment subject')!;
    await perf.declineOnehrFeedback(peers[1].ctx,request.id);
    const queued=await owner.db.select({type:schema.domainEvent.eventType,work:schema.notificationEventProcessing.eventId}).from(schema.domainEvent).leftJoin(schema.notificationEventProcessing,eq(schema.notificationEventProcessing.eventId,schema.domainEvent.id));
    const cards=queued.filter(r=>['onehr.feedback-submitted','onehr.feedback-declined'].includes(r.type));
    expect(cards.map(r=>r.type).sort()).toEqual(['onehr.feedback-declined','onehr.feedback-submitted']);
    expect(cards.every(r=>r.work===null)).toBe(true);
    const rest=queued.filter(r=>!cards.includes(r));
    expect(rest.length).toBeGreaterThan(0);expect(rest.every(r=>r.work!==null)).toBe(true);
  });
});
