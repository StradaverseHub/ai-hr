/** An open review follows the line manager in force today. Every read runs as `ai_hr_app` through `withTenant`. */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { actorOf, appendEvent } from '../db/events';
import { setReportingLine } from '../core/org';
import * as perf from '../packs/performance/service';
import { defaultPolicy } from '../packs/performance/onehr/model';
import { followLineManagersToday } from '../packs/performance/onehr/line-change';
import framework from '../packs/performance/onehr/framework.json';
import { todayInKualaLumpur } from '../lib/hr-date';
import { adminCtx, closeAll, createAppUser, entitledCtx, owner, resetDb, seedBase, setModule, type Base } from './harness';

vi.mock('../lib/ai',async importActual=>({...await importActual<typeof import('../lib/ai')>(),generateDraft:vi.fn(),readImage:vi.fn()}));
vi.mock('../core/ai-config',async importActual=>({...await importActual<typeof import('../core/ai-config')>(),resolveActiveAiConfig:vi.fn()}));
import { resolveActiveAiConfig } from '../core/ai-config';
import { createOnehrServiceFixtures, year } from './onehr-service-fixture';
import { startOnehrCycle } from './onehr-admin-role-fixture';

type Person={employmentId:string;personId:string};
const dayFromToday=(n:number)=>new Date(Date.parse(`${todayInKualaLumpur()}T00:00:00Z`)+n*86_400_000).toISOString().slice(0,10);

describe('an open review follows the line manager',()=>{
  let b:Base,a:SessionContext,subject:Person,manager:Person,next:Person,other:Person,self:SessionContext,mgr:SessionContext,newMgr:SessionContext,cycleId:string,reviewId:string,peers:Person[];
  const {hire,view}=createOnehrServiceFixtures({get b(){return b;},get a(){return a;},get subject(){return subject;},get manager(){return manager;},get self(){return self;},get mgr(){return mgr;},get cycleId(){return cycleId;},get reviewId(){return reviewId;},get peers(){return peers as never;}});

  beforeEach(async()=>{
    vi.mocked(resolveActiveAiConfig).mockReset().mockResolvedValue(null);
    await resetDb();b=await seedBase();a=adminCtx(b);await setModule(b.tenantId,'performance','active');a=await entitledCtx(b);
    subject=await hire('Assessment subject');manager=await hire('First manager');next=await hire('Second manager');other=await hire('Third manager');
    const ctx=async(personId:string,role:'employee'|'manager'):Promise<SessionContext>=>({...a,userId:await createAppUser(b.tenantId,personId,role),personId,roles:[role],grants:undefined});
    self=await ctx(subject.personId,'employee');mgr=await ctx(manager.personId,'manager');newMgr=await ctx(next.personId,'manager');
    peers=[];for(let i=0;i<4;i++)peers.push(await hire(`Peer ${i}`));
    const [grade]=await owner.db.insert(schema.jobGrade).values({tenantId:b.tenantId,code:'12',name:'Grade 12'}).returning();
    for(const e of [subject,manager,next,other,...peers])await owner.db.update(schema.employment).set({gradeId:grade.id}).where(eq(schema.employment.id,e.employmentId));
    await line(manager,`${year-2}-01-01`);
    ({cycleId}=await perf.createCycle(a,{name:'Native annual assessment',companyId:b.companyId,periodStart:`${year}-01-01`,periodEnd:`${year}-12-31`}));
    await perf.configureOnehrCycle(a,cycleId,null,defaultPolicy(framework));await startOnehrCycle(b,cycleId);
    const [r]=await owner.db.select().from(schema.performanceReview).where(and(eq(schema.performanceReview.cycleId,cycleId),eq(schema.performanceReview.employmentId,subject.employmentId)));reviewId=r.id;
    expect(await reviewer()).toBe(manager.employmentId);
  });
  afterAll(closeAll);

  const line=(to:Person,validFrom=dayFromToday(0),lineType:'administrative'|'functional'='administrative')=>setReportingLine(a,{subordinateEmploymentId:subject.employmentId,managerEmploymentId:to.employmentId,lineType,validFrom});
  const reviewer=async()=>(await owner.db.select().from(schema.performanceReview).where(eq(schema.performanceReview.id,reviewId)))[0].reviewerEmploymentId;
  const detail=async()=>(await owner.db.select().from(schema.onehrReview).where(eq(schema.onehrReview.reviewId,reviewId)))[0];
  const reads=(ctx:SessionContext)=>withTenant(ctx,async tx=>(await tx.execute<{ok:boolean}>(sql`select app.onehr_manager(${reviewId}::uuid) as ok`))[0].ok);
  const opens=(ctx:SessionContext)=>view(ctx).then(()=>true,()=>false);
  /** Seeds rows as the owner without the write rules, inside one transaction only; nothing the test checks runs in here. */
  const seed=<T,>(work:(tx:Parameters<Parameters<typeof owner.db.transaction>[0]>[0])=>Promise<T>)=>owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role=replica`);return work(tx);});
  const native=(values:Partial<typeof schema.performanceReview.$inferInsert>)=>seed(tx=>tx.update(schema.performanceReview).set(values).where(eq(schema.performanceReview.id,reviewId)));
  const endLine=(validTo:string)=>owner.db.update(schema.reportingLine).set({validTo}).where(and(eq(schema.reportingLine.subordinateEmploymentId,subject.employmentId),isNull(schema.reportingLine.validTo)));

  it('gives the new line manager the review and takes it from the old one',async()=>{
    expect([await reads(mgr),await reads(newMgr)]).toEqual([true,false]);
    await line(next);
    expect(await reviewer()).toBe(next.employmentId);
    expect([await reads(mgr),await reads(newMgr)]).toEqual([false,true]);
    expect([await opens(mgr),await opens(newMgr)]).toEqual([false,true]);
    expect(await opens(self)).toBe(true);
  });

  it('keeps the filed panel, the rating and the scores as they are',async()=>{
    await perf.assignOnehrPanel(mgr,reviewId,(await view()).revision,peers.map(p=>({employmentId:p.employmentId,relationship:'peer'})));
    await seed(async tx=>{
      await tx.update(schema.onehrReview).set({managerPerformance:'ME'}).where(eq(schema.onehrReview.reviewId,reviewId));
      await tx.execute(sql`insert into performance_assessment_reviewer_remark(tenant_id,review_id,actor_user_id,actor_role,remark) values(${b.tenantId}::uuid,${reviewId}::uuid,${mgr.userId}::uuid,'line_manager','Example remark')`);
    });
    const remarks=async()=>[...await owner.db.execute(sql`select * from performance_assessment_reviewer_remark where review_id=${reviewId}::uuid order by id`)];
    const panel=()=>owner.db.select().from(schema.onehrPanel).where(eq(schema.onehrPanel.reviewId,reviewId)).orderBy(schema.onehrPanel.requestId);
    const before=await panel(),was=await detail(),written=await remarks();expect(before.length).toBeGreaterThanOrEqual(4);expect(written).toHaveLength(1);
    await line(next);
    expect(await reviewer()).toBe(next.employmentId);expect(await panel()).toEqual(before);expect(await remarks()).toEqual(written);
    expect(await detail()).toMatchObject({managerPerformance:'ME',revision:was.revision+1});
  });

  it.each(['as the line is saved','in the daily step'] as const)('keeps the old manager\'s published remark when the review moves %s',async when=>{
    const kpi={id:randomUUID(),title:'Example line',description:'',weightBp:10000,unit:'',scoring:{mechanism:'A'},moderatorEmploymentId:manager.employmentId,setting:'approved',settingRemark:'',locked:true};
    await seed(async tx=>{
      await tx.execute(sql`update performance_onehr_review set kpis=${JSON.stringify([kpi])}::jsonb,results_submitted_at=now(),manager_remark='Example remark',manager_remark_by_user_id=${mgr.userId}::uuid where review_id=${reviewId}::uuid`);
      await tx.execute(sql`insert into performance_assessment_reviewer_remark(tenant_id,review_id,actor_user_id,actor_role,remark) values(${b.tenantId}::uuid,${reviewId}::uuid,${mgr.userId}::uuid,'line_manager','Example remark')`);
    });
    if(when==='as the line is saved')await line(next);
    else{
      await seed(async tx=>{
        await tx.update(schema.reportingLine).set({validTo:dayFromToday(0)}).where(eq(schema.reportingLine.subordinateEmploymentId,subject.employmentId));
        await tx.insert(schema.reportingLine).values({tenantId:b.tenantId,subordinateEmploymentId:subject.employmentId,managerEmploymentId:next.employmentId,lineType:'administrative',validFrom:dayFromToday(0)});
      });
      // The daily step runs for the tenant with nobody signed in.
      expect(await followLineManagersToday({tenantId:b.tenantId,roles:['hr_admin']},owner.withTenant)).toBe(1);
    }
    expect(await reviewer()).toBe(next.employmentId);
    expect(await detail()).toMatchObject({managerRemark:'Example remark',managerRemarkByUserId:mgr.userId});
  });

  it.each([
    ['submitted',()=>native({status:'submitted'})],['acknowledged',()=>native({status:'acknowledged'})],['closed',()=>native({closedAt:new Date()})],
    ['in a closed cycle',()=>seed(tx=>tx.update(schema.reviewCycle).set({status:'closed'}).where(eq(schema.reviewCycle.id,cycleId)))],
    ['frozen',()=>seed(tx=>tx.execute(sql`insert into performance_onehr_result(review_id,tenant_id,cycle_id,employment_id,result,digest,frozen_at) select review_id,tenant_id,cycle_id,employment_id,'{}'::jsonb,'example',now() from performance_onehr_review where review_id=${reviewId}::uuid`))],
  ] as const)('leaves a review that is %s with the manager it had',async(_name,finish)=>{
    await finish();const revision=(await detail()).revision;
    await line(next);
    expect(await reviewer()).toBe(manager.employmentId);expect((await detail()).revision).toBe(revision);
  });

  it('leaves a reviewer HR chose by hand, and moves back one that follows the line',async()=>{
    await native({reviewerEmploymentId:other.employmentId});
    await line(next);expect(await reviewer()).toBe(other.employmentId);
    // A review still with somebody who once held the line does follow it.
    await native({reviewerEmploymentId:manager.employmentId});
    await line(other);expect(await reviewer()).toBe(other.employmentId);
  });

  it('never gives a person their own review',async()=>{
    await owner.db.transaction(async tx=>{
      await tx.update(schema.reportingLine).set({managerEmploymentId:next.employmentId}).where(and(eq(schema.reportingLine.subordinateEmploymentId,subject.employmentId),isNull(schema.reportingLine.validTo)));
      await tx.update(schema.employment).set({personId:subject.personId}).where(eq(schema.employment.id,next.employmentId));
    });
    expect(await reviewer()).toBe(manager.employmentId);
  });

  it('leaves a review of another kind alone',async()=>{
    await seed(tx=>tx.delete(schema.onehrReview).where(eq(schema.onehrReview.reviewId,reviewId)));
    await line(next);expect(await reviewer()).toBe(manager.employmentId);
  });

  it('follows the reporting line only, not a functional one',async()=>{
    await line(next,dayFromToday(0),'functional');expect(await reviewer()).toBe(manager.employmentId);
    // A functional line that started later than the administrative one is not taken for it.
    await line(other,dayFromToday(0),'functional');await line(next,dayFromToday(-2));
    expect(await reviewer()).toBe(next.employmentId);
  });

  it('leaves nobody reading when the line ends with no one after',async()=>{
    await endLine(dayFromToday(0));
    expect(await reviewer()).toBeNull();expect(await reads(mgr)).toBe(false);expect(await opens(mgr)).toBe(false);
    await line(next);expect(await reviewer()).toBe(next.employmentId);expect(await reads(newMgr)).toBe(true);
  });

  it('judges a close and an insert together, when the change is saved',async()=>{
    const seen=await owner.db.transaction(async tx=>{
      await tx.update(schema.reportingLine).set({validTo:dayFromToday(0)}).where(and(eq(schema.reportingLine.subordinateEmploymentId,subject.employmentId),isNull(schema.reportingLine.validTo)));
      const [mid]=await tx.select().from(schema.performanceReview).where(eq(schema.performanceReview.id,reviewId));
      await tx.insert(schema.reportingLine).values({tenantId:b.tenantId,subordinateEmploymentId:subject.employmentId,managerEmploymentId:next.employmentId,lineType:'administrative',validFrom:dayFromToday(0)});
      return mid.reviewerEmploymentId;
    });
    expect(seen).toBe(manager.employmentId);expect(await reviewer()).toBe(next.employmentId);
    expect((await detail()).revision).toBe(2);
    await expect(owner.db.transaction(async tx=>{
      await tx.update(schema.reportingLine).set({managerEmploymentId:other.employmentId}).where(and(eq(schema.reportingLine.subordinateEmploymentId,subject.employmentId),isNull(schema.reportingLine.validTo)));
      throw Error('undo');
    })).rejects.toThrow('undo');
    expect(await reviewer()).toBe(next.employmentId);
  });

  it('moves the KPI lines nobody has acted on, and no other',async()=>{
    const at=new Date().toISOString(),old=manager.employmentId;
    const kpi=(title:string,more:object={})=>({id:randomUUID(),title,description:'',weightBp:1000,unit:'',scoring:{mechanism:'A'},moderatorEmploymentId:old,setting:'draft',settingRemark:'',...more});
    const step=(employmentId:string,when:string|null=null)=>({employmentId,actual:null,remark:'',at:when});
    const kpis=[
      kpi('Plain'),kpi('Chain',{approvalChain:[step(old),step(other.employmentId)]}),kpi('Somebody else',{moderatorEmploymentId:other.employmentId}),
      kpi('Locked',{locked:true}),kpi('Setting acted',{settingApprovals:[{employmentId:old,action:'approved',remark:'',at}]}),kpi('Chain acted',{approvalChain:[step(old,at)]}),
      kpi('Matrix',{moderatorSource:'matrix'}),kpi('Given by HR',{hrOwned:true}),
      kpi('Already in the chain',{approvalChain:[step(old),step(next.employmentId)]}),
    ];
    await seed(tx=>tx.execute(sql`update performance_onehr_review set kpis=${JSON.stringify(kpis)}::jsonb where review_id=${reviewId}::uuid`));
    await line(next);
    const now=(await detail()).kpis as unknown as typeof kpis;
    expect(now[0]).toEqual({...kpis[0],moderatorEmploymentId:next.employmentId});
    expect(now[1]).toEqual({...kpis[1],moderatorEmploymentId:next.employmentId,approvalChain:[step(next.employmentId),step(other.employmentId)]});
    expect(now.slice(2,-1)).toEqual(kpis.slice(2,-1));
    // The new manager is asked once, not twice.
    expect(now.at(-1)).toEqual({...kpis.at(-1),moderatorEmploymentId:next.employmentId,approvalChain:[step(next.employmentId)]});
    // With no manager the lines keep their moderator; the review itself is with nobody.
    await endLine(dayFromToday(0));
    expect(await reviewer()).toBeNull();expect((await detail()).kpis).toEqual(now);
  });

  it('moves nothing for a line dated ahead until its day, then the daily step moves it',async()=>{
    await line(next,dayFromToday(3));
    expect(await reviewer()).toBe(manager.employmentId);expect([await reads(mgr),await reads(newMgr)]).toEqual([true,false]);
    const sweep=()=>followLineManagersToday(a,owner.withTenant);
    expect(await sweep()).toBe(0);expect(await reviewer()).toBe(manager.employmentId);
    // The day arrives: both dates move back without a write the review could follow.
    await seed(tx=>tx.execute(sql`update reporting_line set valid_from=case when valid_from=${dayFromToday(3)}::date then ${dayFromToday(0)}::date else valid_from end,
      valid_to=case when valid_to=${dayFromToday(3)}::date then ${dayFromToday(0)}::date else valid_to end where subordinate_employment_id=${subject.employmentId}::uuid`));
    expect(await reviewer()).toBe(manager.employmentId);
    expect(await sweep()).toBe(1);expect(await reviewer()).toBe(next.employmentId);expect([await reads(mgr),await reads(newMgr)]).toEqual([false,true]);
    expect(await sweep()).toBe(0);
  });

  it('leaves a reviewer HR chose since the line started to the daily step alone',async()=>{
    // The new line starts today, saved without the trigger, and HR has since given the review to somebody by hand.
    await seed(tx=>tx.execute(sql`update reporting_line set valid_to=${dayFromToday(0)}::date where subordinate_employment_id=${subject.employmentId}::uuid`));
    await seed(tx=>tx.insert(schema.reportingLine).values({tenantId:b.tenantId,subordinateEmploymentId:subject.employmentId,managerEmploymentId:next.employmentId,lineType:'administrative',validFrom:dayFromToday(0)}));
    await owner.withTenant(a,tx=>appendEvent(tx,{tenantId:b.tenantId,aggregateType:'onehr',aggregateId:reviewId,eventType:'onehr.reviewer-reassigned',actor:actorOf(a),payload:{reviewerEmploymentId:manager.employmentId}}));
    expect(await followLineManagersToday(a,owner.withTenant)).toBe(0);expect(await reviewer()).toBe(manager.employmentId);
  });

  it('keeps the moving functions out of the app role\'s reach',async()=>{
    const rows=await owner.client<{proname:string;ok:boolean}[]>`select p.proname,has_function_privilege('ai_hr_app',p.oid,'execute') as ok from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='app' and p.proname in ('onehr_follow_line_manager','onehr_reporting_line_followed') order by 1`;
    expect(rows.map(r=>[r.proname,r.ok])).toEqual([['onehr_follow_line_manager',false],['onehr_reporting_line_followed',false]]);
  });
});
