/** Who reads the 360 part of a result card, open and closed, all through `withTenant` (`ai_hr_app`). `owner` only seeds and observes. */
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

const REMARK=(i:number)=>`Rater remark marker ${i}`;

describe('the result card by who is asking',()=>{
  let b:Base,a:SessionContext,subject:{employmentId:string;personId:string},manager:{employmentId:string;personId:string},self:SessionContext,mgr:SessionContext,cycleId:string,reviewId:string;
  let peers:{employmentId:string;ctx:SessionContext}[];
  const {hire,view}=createOnehrServiceFixtures({get b(){return b;},get a(){return a;},get subject(){return subject;},get manager(){return manager;},get self(){return self;},get mgr(){return mgr;},get cycleId(){return cycleId;},get reviewId(){return reviewId;},get peers(){return peers;}});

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
  const granted=(ctx:SessionContext,grants:Grants):SessionContext=>({...ctx,roles:[...new Set(grants.map(g=>g.role))],grants});
  const as=async(personId:string,grants:Grants)=>granted({...a,userId:await createAppUser(b.tenantId,personId,'hr_admin'),personId},grants);
  const company=async(parentCompanyId:string|null=null)=>(await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:`Example company ${randomUUID().slice(0,8)}`,parentCompanyId}).returning())[0].id;
  const allSubmitted=async()=>{await assignAll();for(let i=0;i<4;i++)await submit(i);};
  const freeze=async(ctx:SessionContext)=>withTenant(ctx,async tx=>[...await tx.execute<{id:string;digest:string}>(sql`select * from app.onehr_freeze_result(${reviewId}::uuid,'{"version":1,"feedback":[{"principle":"Example","band":"Able"}]}'::jsonb)`)][0]);

  type Card={frozen:boolean;feedbackReleasedAt:string|null;result:{performance:string|null;potential:string|null;talent:string|null;potentialSource:string|null;anonymousFeedback:unknown;feedback:unknown[]}};
  type Tx=Parameters<Parameters<typeof withTenant>[1]>[0];
  const cardIn=async(tx:Tx,id=reviewId)=>(await tx.execute<{card:Card|null}>(sql`select app.onehr_result_card(${id}::uuid) as card`))[0].card;
  const card=(ctx:SessionContext,id=reviewId)=>withTenant(ctx,tx=>cardIn(tx,id));
  const closeIn=(tx:Tx)=>tx.execute(sql`select app.onehr_freeze_result(${reviewId}::uuid,'{"version":1,"feedback":[{"principle":"Example","band":"Able"}]}'::jsonb)`);
  const archiveIn=(tx:Tx,requestId:string)=>tx.execute(sql`select app.onehr_admin_panel_member(${requestId}::uuid,'archive'::text,null::text,'Reason given'::text)`);
  /** Runs the steps in one transaction and undoes them all. */
  const undone=async<T>(ctx:SessionContext,run:(tx:Tx)=>Promise<T>)=>{let out:T|undefined;await withTenant(ctx,async tx=>{out=await run(tx);throw Error('undo');}).catch((e:Error)=>{if(e.message!=='undo')throw e;});return out!;};
  const SUPER:Grants=[{role:'super_admin',companyId:null}],HR:Grants=[{role:'hr_admin',companyId:null}];
  const without=(c:Card|null)=>{expect(c).not.toBeNull();expect(c!.result.anonymousFeedback).toBeNull();expect(c!.result.feedback).toEqual([]);expect(JSON.stringify(c)).not.toMatch(/Rater remark marker|"statements"|"principles"/);};
  const withRemarks=(c:Card|null)=>{expect(JSON.stringify(c!.result.anonymousFeedback)).toMatch(/Rater remark marker 0/);expect(c!.result.feedback.length).toBeGreaterThan(0);};
  /** The person reads the report and the feedback, never a rater's overall remark. */
  const selfReport=(c:Card|null)=>{expect(c!.result.anonymousFeedback).toMatchObject({remarks:[]});expect(c!.result.feedback.length).toBeGreaterThan(0);expect(JSON.stringify(c)).not.toMatch(/Rater remark marker/);};
  /** Fewer raters than the cycle asks for: the final calibration tier has settled both bands. */
  const settle=()=>owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role=replica`);const at=new Date();
    const [s]=await tx.insert(schema.onehrCalibration).values({tenantId:b.tenantId,cycleId,companyId:b.companyId,name:'Example cohort',tier:'final',reviewerUserIds:[a.userId!],performanceLockedAt:at,potentialLockedAt:at,lockedAt:at,pipLockedAt:at,promotionLockedAt:at}).returning();
    await tx.insert(schema.onehrCalibrationEntry).values({tenantId:b.tenantId,sessionId:s.id,reviewId,employmentId:subject.employmentId,performance:'ME',potential:'Mid',performanceLockedAt:at,potentialLockedAt:at,lockedAt:at});});

  it('gives an administrator the card of an open panel without its 360 part, and the super administrator the whole',async()=>{
    await allSubmitted();
    const seen=await card(a);without(seen);expect(seen!.frozen).toBe(false);
    if(seen!.result.potentialSource==='manager'||seen!.result.potential===null)expect(seen!.result.talent).toBeNull();
    withRemarks(await card(await entitledCtx(b,['super_admin'])));
    expect(await card(self)).not.toBeNull();without(await card(self));
    expect(await card(mgr)).toBeNull();expect(await card(peers[0].ctx)).toBeNull();
  });

  it('gives the same card whatever a transaction changes first and takes back',async()=>{
    await allSubmitted();await settle();
    const rows=await ownedRows(),before=JSON.stringify(await card(a));
    for(const row of rows)without(await undone(a,async tx=>{await archiveIn(tx,row.requestId);return cardIn(tx);}));
    without(await undone(a,async tx=>{await closeIn(tx);return cardIn(tx);}));
    without(await undone(a,async tx=>{await archiveIn(tx,rows[0].requestId);await closeIn(tx);return cardIn(tx);}));
    without(await undone(a,async tx=>{await tx.execute(sql`savepoint s`);await archiveIn(tx,rows[0].requestId);const c=await cardIn(tx);await tx.execute(sql`rollback to savepoint s`);return c;}));
    without(await undone(a,async tx=>{await archiveIn(tx,rows[0].requestId);await tx.execute(sql`select app.onehr_admin_panel_member(${rows[0].requestId}::uuid,'restore'::text,null::text,'Reason given'::text)`);return cardIn(tx);}));
    expect(JSON.stringify(await card(a))).toBe(before);
  });

  it('gives an administrator the 360 part of a closed result',async()=>{
    await allSubmitted();await freeze(a);
    const seen=await card(a);withRemarks(seen);expect(seen!.frozen).toBe(true);
    without(await card(self));
  });

  it('keeps the 360 part from an administrator who is the line manager or a rater',async()=>{
    await allSubmitted();
    const line=await as(manager.personId,HR),rater=await as(peers[0].ctx.personId!,HR);
    without(await card(line));without(await card(rater));
    await freeze(a);
    without(await card(line));without(await card(rater));
    await perf.releaseOnehrResult(a,reviewId,'feedback',true);
    withRemarks(await card(line));without(await card(rater));selfReport(await card(self));
    await perf.releaseOnehrResult(a,reviewId,'feedback',false);
    without(await card(line));without(await card(self));
  });

  it.each([[2,false],[3,true]] as const)('shows the line manager the 360 part of %i submissions: %s',async(count,shown)=>{
    // A cycle that asks for two raters, so the report can be released and only the manager's own rule decides.
    await owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role=replica`);await tx.execute(sql`update performance_onehr_cycle set policy=jsonb_set(policy,'{minValid}','2') where cycle_id=${cycleId}::uuid`);});
    await assignAll();for(let i=0;i<count;i++)await submit(i);await settle();
    await freeze(a);
    await withTenant(a,tx=>tx.insert(schema.assessmentRelease).values({tenantId:b.tenantId,reviewId,feedbackReleasedAt:new Date(),updatedBy:a.userId!}));
    const seen=await card(await as(manager.personId,HR));
    if(shown)withRemarks(seen);else without(seen);
    selfReport(await card(self));
  });

  it('counts a super administrator by the company of the review',async()=>{
    await allSubmitted();
    const other=await company();
    without(await card(granted(a,[...HR,{role:'super_admin',companyId:other}])));
    withRemarks(await card(granted(a,[...HR,{role:'super_admin',companyId:b.companyId}])));
    withRemarks(await card(granted(a,SUPER)));
    without(await card(granted(self,SUPER)));
  });

  it('tells the release step whether there is a result, never what it is, and only to an administrator',async()=>{
    await allSubmitted();
    const resolves=(ctx:SessionContext)=>withTenant(ctx,async tx=>[...await tx.execute<Record<string,unknown>>(sql`select * from app.onehr_result_resolves(${reviewId}::uuid)`)]);
    const [row]=await resolves(a);
    expect(Object.keys(row).sort()).toEqual(['closed','performance','potential','talent']);
    for(const value of Object.values(row))expect(typeof value).toBe('boolean');
    for(const ctx of [self,mgr,peers[0].ctx])expect(await resolves(ctx)).toEqual([]);
    // The reading rule stays its owner's; the application asks through the administrator's reader.
    for(const [name,ok] of [['onehr_result_360_visible(uuid)',false],['onehr_admin_360_open(uuid[])',true]] as const)expect((await owner.db.execute<{ok:boolean}>(sql`select has_function_privilege('ai_hr_app',${'app.'+name},'execute') as ok`))[0].ok).toBe(ok);
  });

  describe('the closed result has one writer',()=>{
    const stored=()=>owner.db.select().from(schema.onehrResult).where(eq(schema.onehrResult.reviewId,reviewId));
    const refused=async(run:Promise<unknown>,why:RegExp)=>expect(await run.then(()=>'done',(e:{message:string;cause?:{message?:string}})=>e.cause?.message??e.message)).toMatch(why);

    it('takes no row, change or removal from any session, whatever the statement',async()=>{
      await allSubmitted();
      const add=(when:string)=>sql`insert into performance_onehr_result(tenant_id,review_id,cycle_id,employment_id,result,digest,frozen_at) values(${b.tenantId}::uuid,${reviewId}::uuid,${cycleId}::uuid,${subject.employmentId}::uuid,'{"version":1}'::jsonb,'example',${when}::timestamptz)`;
      const everyone=[a,await entitledCtx(b,['super_admin']),await as(manager.personId,HR),mgr,self,peers[0].ctx];
      for(const ctx of everyone)for(const when of ['2020-01-01','now'])await refused(withTenant(ctx,tx=>tx.execute(add(when))),/permission denied/);
      await refused(withTenant(a,tx=>tx.execute(sql`${add('2020-01-01')} on conflict do nothing returning result`)),/permission denied/);
      expect(await stored()).toEqual([]);
      await freeze(a);const before=await stored();
      for(const ctx of everyone){
        for(const change of [sql`update performance_onehr_result set frozen_at='2020-01-01'`,sql`update performance_onehr_result set feedback_released_at=now() returning result`,sql`delete from performance_onehr_result`,sql`truncate performance_onehr_result cascade`,
          sql`merge into performance_onehr_result r using (select ${reviewId}::uuid id) s on r.review_id=s.id when matched then update set digest='example'`])await refused(withTenant(ctx,tx=>tx.execute(change)),/permission denied/);
      }
      expect(await stored()).toEqual(before);
    });
    it('holds no writing privilege for the application role, on the table or a column, and no writing rule',async()=>{
      const [p]=await owner.db.execute<{writes:string[]|null;reads:boolean;rules:string}>(sql`select
        (select array_agg(k) from unnest(array['INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) k where has_table_privilege('ai_hr_app','performance_onehr_result',k) or (k in('INSERT','UPDATE','REFERENCES') and has_any_column_privilege('ai_hr_app','performance_onehr_result',k))) writes,
        has_any_column_privilege('ai_hr_app','performance_onehr_result','SELECT') reads,
        (select string_agg(distinct cmd,',') from pg_policies where tablename='performance_onehr_result') rules`);
      expect(p).toEqual({writes:null,reads:true,rules:'SELECT'});
    });
    it('follows the release of each part to the person and its withdrawal, and never the leaders\' step',async()=>{
      await allSubmitted();await freeze(a);
      const dates=async()=>{const [r]=await stored(),[x]=await owner.db.select().from(schema.assessmentRelease).where(eq(schema.assessmentRelease.reviewId,reviewId));
        expect([r.performanceReleasedAt,r.potentialReleasedAt,r.talentReleasedAt,r.feedbackReleasedAt]).toEqual([x?.performanceReleasedAt??null,x?.potentialReleasedAt??null,x?.talentReleasedAt??null,x?.feedbackReleasedAt??null]);return r;};
      await perf.releaseOnehrResult(a,reviewId,'feedback',true);
      expect((await dates()).feedbackReleasedAt).toBeInstanceOf(Date);selfReport(await card(self));
      await perf.releaseOnehrResult(a,reviewId,'feedback',false);
      expect((await dates()).feedbackReleasedAt).toBeNull();without(await card(self));
      await withTenant(a,tx=>tx.update(schema.assessmentRelease).set({performanceLeaderReleasedAt:new Date()}).where(eq(schema.assessmentRelease.reviewId,reviewId)));
      expect((await dates()).performanceReleasedAt).toBeNull();
    });
  });
  describe('what a closed result says has one reader',()=>{
    type Row={review_id:string;id:string;result:Record<string,unknown>};
    const read=(ctx:SessionContext,panel=true)=>withTenant(ctx,async tx=>[...await tx.execute<Row>(sql`select * from app.onehr_frozen_results(array[${reviewId}]::uuid[],${panel})`)]);
    const denied=async(run:Promise<unknown>)=>expect(await run.then(()=>'done',(e:{message:string;cause?:{message?:string}})=>e.cause?.message??e.message)).toMatch(/permission denied/);
    const panelOf=(rows:Row[])=>{expect(rows).toHaveLength(1);return rows[0].result.anonymousFeedback as {remarks:string[]}|null;};
    const everyone=async()=>[a,await entitledCtx(b,['super_admin']),await as(manager.personId,HR),mgr,self,peers[0].ctx];

    it('answers no question about the result column itself, in any clause, before or after the release',async()=>{
      await allSubmitted();await freeze(a);
      const ways=[sql`select result from performance_onehr_result`,sql`select * from performance_onehr_result`,sql`select r from performance_onehr_result r`,sql`select to_jsonb(r) from performance_onehr_result r`,
        sql`select id from performance_onehr_result where result::text like '%a%'`,sql`select id from performance_onehr_result order by result`,sql`select count(result) from performance_onehr_result`,
        sql`select length(result::text) from performance_onehr_result`,sql`copy performance_onehr_result(result) to stdout`,sql`select id from performance_onehr_result for update`];
      const all=async()=>{for(const ctx of await everyone())for(const way of ways)await denied(withTenant(ctx,tx=>tx.execute(way)));};
      await all();await perf.releaseOnehrResult(a,reviewId,'feedback',true);await all();
      for(const ctx of [a,mgr])expect(await withTenant(ctx,tx=>tx.select({id:schema.onehrResult.id,at:schema.onehrResult.frozenAt}).from(schema.onehrResult))).toHaveLength(1);
    });
    it('gives the line manager the 360 part only while it is shared with the person, and bands only by the leaders\' step',async()=>{
      await allSubmitted();await freeze(a);
      expect(panelOf(await read(mgr))).toBeNull();
      expect((await read(mgr))[0].result).toMatchObject({performance:null,potential:null,talent:null,performanceSource:null,potentialSource:null,feedback:[]});
      await perf.releaseOnehrResult(a,reviewId,'feedback',true);
      expect(panelOf(await read(mgr))!.remarks.length).toBeGreaterThan(0);
      expect(panelOf(await read(mgr,false))).toBeNull();
      expect(JSON.stringify(await read(mgr))).not.toMatch(/employmentId|requestId|relationship|submittedAt|authorUserId/);
      await perf.releaseOnehrResult(a,reviewId,'feedback',false);
      expect(panelOf(await read(mgr))).toBeNull();
    });
    it('gives the person, a colleague who answered and another company nothing',async()=>{
      await allSubmitted();await freeze(a);await perf.releaseOnehrResult(a,reviewId,'feedback',true);
      for(const ctx of [self,peers[0].ctx])expect(await read(ctx)).toEqual([]);
      const other=await seedBase();
      expect(await read(await entitledCtx(other,['super_admin']))).toEqual([]);
    });
    it('answers the same for a result closed long ago, and nothing for one closed in the same transaction',async()=>{
      await allSubmitted();
      await expect(withTenant(a,async tx=>{await closeIn(tx);expect([...await tx.execute(sql`select * from app.onehr_frozen_results(array[${reviewId}]::uuid[],true)`)]).toEqual([]);throw Error('undo');})).rejects.toThrow('undo');
      expect(await read(a)).toEqual([]);
      await freeze(a);
      await owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role=replica`);await tx.execute(sql`update performance_onehr_result set frozen_at='2019-01-01' where review_id=${reviewId}::uuid`);});
      expect(panelOf(await read(mgr))).toBeNull();
      await denied(withTenant(mgr,tx=>tx.execute(sql`select result from performance_onehr_result`)));
    });
    it('gives a manager who is also an administrator of the cycle no more of the 360 part than a manager',async()=>{
      await allSubmitted();await freeze(a);
      const both=await as(manager.personId,HR);
      expect(panelOf(await read(both))).toBeNull();
      expect(panelOf(await read(a))!==undefined).toBe(true);
    });
  });
  describe('the 360 report is released from a closed result',()=>{
    const shown=()=>withTenant(self,async tx=>(await cardIn(tx))?.result.anonymousFeedback??null);
    const date=async()=>(await owner.db.select().from(schema.assessmentRelease).where(eq(schema.assessmentRelease.reviewId,reviewId)))[0]?.feedbackReleasedAt??null;
    const early=(run:Promise<unknown>)=>expect(run).rejects.toMatchObject({cause:expect.objectContaining({message:expect.stringMatching(/Close this assessment before releasing its 360 report/)})});
    const insert=(tx:Tx,at:string|null)=>tx.execute(sql`insert into performance_assessment_release(tenant_id,review_id,feedback_released_at,updated_by) values(${b.tenantId}::uuid,${reviewId}::uuid,${at}::timestamptz,${a.userId}::uuid)
      on conflict(review_id) do update set feedback_released_at=excluded.feedback_released_at returning review_id`);
    it('refuses the release while the assessment is open, on every path',async()=>{
      await allSubmitted();
      await expect(perf.releaseOnehrResult(a,reviewId,'feedback',true)).rejects.toThrow('Close this assessment before releasing its 360 report.');
      for(const ctx of [a,await as(manager.personId,HR)])for(const at of [new Date().toISOString(),'2001-01-01T00:00:00Z','2999-01-01T00:00:00Z','-infinity'])await early(withTenant(ctx,tx=>insert(tx,at)));
      await withTenant(a,tx=>insert(tx,null));
      await early(withTenant(a,tx=>insert(tx,new Date().toISOString())));
      await early(withTenant(a,tx=>tx.update(schema.assessmentRelease).set({feedbackReleasedAt:new Date()}).where(eq(schema.assessmentRelease.reviewId,reviewId)).returning()));
      expect(await date()).toBeNull();expect(await shown()).toBeNull();
    });
    it('a close that is rolled back leaves no release and shows nothing',async()=>{
      await allSubmitted();
      expect(await undone(a,async tx=>{await closeIn(tx);await insert(tx,new Date().toISOString());const c=await cardIn(tx);return JSON.stringify(c?.result.anonymousFeedback??null);})).toBe('null');
      await early(withTenant(a,async tx=>{await tx.execute(sql`savepoint s`);await closeIn(tx);await tx.execute(sql`rollback to savepoint s`);await insert(tx,new Date().toISOString());}));
      expect(await date()).toBeNull();expect(await shown()).toBeNull();
    });
    it('a date stored earlier on an open assessment shows nothing and can still be withdrawn',async()=>{
      await allSubmitted();
      await owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role=replica`);await tx.insert(schema.assessmentRelease).values({tenantId:b.tenantId,reviewId,feedbackReleasedAt:new Date(),updatedBy:a.userId!,updatedAt:new Date()});});
      expect(await shown()).toBeNull();
      await withTenant(a,tx=>tx.update(schema.assessmentRelease).set({updatedAt:new Date()}).where(eq(schema.assessmentRelease.reviewId,reviewId)));
      await perf.releaseOnehrResult(a,reviewId,'feedback',false);expect(await date()).toBeNull();
      await expect(perf.releaseOnehrResult(a,reviewId,'feedback',true)).rejects.toThrow(/Close this assessment/);
    });
    it('closing, releasing and withdrawing work in order',async()=>{
      await allSubmitted();await freeze(a);expect(await shown()).toBeNull();
      await perf.releaseOnehrResult(a,reviewId,'feedback',true);expect(await date()).not.toBeNull();expect(await shown()).not.toBeNull();
      await perf.releaseOnehrResult(a,reviewId,'feedback',false);expect(await date()).toBeNull();expect(await shown()).toBeNull();
    });
  });
});
