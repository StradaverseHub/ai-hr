/**
 * D-TM-01 (P1, anonymity). Every read and write below runs through `withTenant`, i.e. as the application role
 * `ai_hr_app` (NOBYPASSRLS) under each persona's GUCs; the first case pins that. `owner` only seeds and observes.
 *
 * Before 0620 the `onehr_panel_read` policy admitted the subject's line manager, so a manager could SELECT each
 * rater's identity, answers and remark directly, even below the anonymity minimum. The manager now reads panel
 * membership only through `app.onehr_manager_panel` and changes unsubmitted members only through
 * `app.onehr_manager_panel_member`; subjects and raters keep exactly their previous access.
 *
 * 12110 holds the same rule for cycle admins: who rated beside what they answered is the super admin's alone.
 * Every other admin gets membership and whether each rater submitted (never when) from `app.onehr_panel_members`.
 * What a panel submitted is not readable by the application; see test/onehr-panel-review-fixes.test.ts.
 *
 * 12120: a row inserted for someone else starts blank; an unsubmitted card is its rater's alone, the super admin
 * included; archived and reset times are flags for everyone but the super admin. 12130: who submitted or declined a
 * card, and when, is not in the event log for anyone but a tenant-wide super admin and the chain verifier.
 */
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
const MEMBER_COLUMNS=['archive_reason','archived_at','peer_employment_id','relationship','request_id','reset_at','submitted_at'];

describe('D-TM-01: a line manager cannot read raw 360 panel rows',()=>{
  let b:Base,a:SessionContext,subject:{employmentId:string;personId:string},manager:{employmentId:string;personId:string},self:SessionContext,mgr:SessionContext,cycleId:string,reviewId:string;
  let peers:{employmentId:string;ctx:SessionContext}[];
  const {hire,view}=createOnehrServiceFixtures({get b(){return b;},get a(){return a;},get subject(){return subject;},get manager(){return manager;},get self(){return self;},get mgr(){return mgr;},get cycleId(){return cycleId;},get reviewId(){return reviewId;},get peers(){return peers;}});

  const rawPanel=(ctx:SessionContext)=>withTenant(ctx,tx=>tx.select().from(schema.onehrPanel).where(eq(schema.onehrPanel.reviewId,reviewId)));
  const allRawPanel=(ctx:SessionContext)=>withTenant(ctx,tx=>tx.select().from(schema.onehrPanel));
  // The reverification's reproduction query, verbatim in shape.
  const reproduction=(ctx:SessionContext)=>withTenant(ctx,tx=>tx.execute(sql`select pe.peer_name,p.answers,p.remark from performance_onehr_panel p join peer_feedback_request pe on pe.id=p.request_id where p.review_id=${reviewId}::uuid`));
  const membership=(ctx:SessionContext)=>withTenant(ctx,tx=>tx.execute<Record<string,unknown>>(sql`select * from app.onehr_manager_panel(${reviewId}::uuid) order by request_id`));
  const setMember=(ctx:SessionContext,requestId:string,archived:boolean,relationship:string|null=null)=>withTenant(ctx,tx=>tx.execute(sql`select app.onehr_manager_panel_member(${requestId}::uuid,${archived}::boolean,${relationship}::text)`));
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
  });
  afterAll(closeAll);

  it('returns no raw panel rows to the line manager below or at the minimum, and keeps subject and rater access unchanged, with raw rows for the super admin only',async()=>{
    for(const ctx of [mgr,self,peers[0].ctx,a]){
      const [who]=await withTenant(ctx,tx=>tx.execute<{role:string;bypass:boolean}>(sql`select current_user as role,(select rolbypassrls from pg_roles where rolname=current_user) as bypass`));
      expect(who).toEqual({role:'ai_hr_app',bypass:false});
    }
    expect((await view(mgr)).manager).toBe(true);expect((await view(a)).admin).toBe(true);expect((await view(a)).manager).toBe(false);
    await assignAll();
    expect(await ownedRows()).toHaveLength(4);
    await submit(0); // One valid submission of the minimum four.
    expect(await rawPanel(mgr)).toEqual([]);expect(await allRawPanel(mgr)).toEqual([]);expect(await reproduction(mgr)).toHaveLength(0);
    for(let i=1;i<4;i++)await submit(i); // At the minimum.
    expect((await ownedRows()).filter(r=>r.submittedAt)).toHaveLength(4);
    expect(await rawPanel(mgr)).toEqual([]);expect(await allRawPanel(mgr)).toEqual([]);expect(await reproduction(mgr)).toHaveLength(0);
    expect(await rawPanel(self)).toEqual([]);expect(await reproduction(self)).toHaveLength(0);
    for(let i=0;i<4;i++){
      const own=await rawPanel(peers[i].ctx);
      expect(own.map(r=>[r.peerEmploymentId,r.remark])).toEqual([[peers[i].employmentId,REMARK(i)]]);
      expect(await reproduction(peers[i].ctx)).toHaveLength(1);
    }
    expect(await rawPanel(a)).toEqual([]);expect(await allRawPanel(a)).toEqual([]);expect(await reproduction(a)).toHaveLength(0);
    const boss=await entitledCtx(b,['super_admin']),all=await rawPanel(boss);
    expect(all.map(r=>r.remark).sort()).toEqual([0,1,2,3].map(REMARK));expect(all.every(r=>r.answers&&r.submittedAt)).toBe(true);
    expect(await reproduction(boss)).toHaveLength(4);
  });

  it('gives the manager no blind UPDATE path to rater content of rows it cannot read',async()=>{
    await assignAll();
    const blind=await withTenant(mgr,tx=>tx.execute(sql`update performance_onehr_panel set remark='Overwritten by the manager'`));
    expect(blind.count).toBe(0);
    expect(await withTenant(mgr,tx=>tx.update(schema.onehrPanel).set({remark:'Overwritten by the manager'}).where(eq(schema.onehrPanel.reviewId,reviewId)).returning())).toEqual([]);
    expect((await ownedRows()).map(r=>r.remark)).toEqual(['','','','']);
    expect((await withTenant(a,tx=>tx.execute(sql`update performance_onehr_panel set remark='Overwritten by the admin'`))).count).toBe(0);
    expect((await ownedRows()).map(r=>r.remark)).toEqual(['','','','']);
    // Raters keep their UPDATE path (a rater declines their own card); HR archives through the panel controls.
    const request=(await perf.onehrAssignments(peers[0].ctx)).feedback[0];await perf.declineOnehrFeedback(peers[0].ctx,request.id);
    const member=(await view(a)).peers.find(p=>p.employmentId===peers[1].employmentId)!;
    await perf.changeAssessmentPanelState(a,reviewId,(await view(a)).revision,member.requestId,'archive','HR fixture');
    expect((await ownedRows()).filter(r=>r.archivedAt).map(r=>r.peerEmploymentId).sort()).toEqual([peers[0].employmentId,peers[1].employmentId].sort());
    // The manager's projection still lists the archived member for restoring, without HR's archive reason.
    const archived=(await membership(mgr)).find(r=>r.peer_employment_id===peers[1].employmentId)!;
    expect(archived.archived_at).not.toBeNull();expect(archived.archive_reason).toBeNull();
    expect((await ownedRows()).find(r=>r.peerEmploymentId===peers[1].employmentId)!.archiveReason).toBe('HR fixture');
  });

  describe('a rater saves or declines their own card only',()=>{
    const REFUSED='permission denied for table performance_onehr_panel';
    const own=(i:number)=>ownedRows().then(rows=>rows.find(r=>r.peerEmploymentId===peers[i].employmentId)!);
    const direct=(i:number,set:ReturnType<typeof sql>)=>withTenant(peers[i].ctx,tx=>tx.execute<{submitted_at:string|null;archived_at:string|null}>(sql`update performance_onehr_panel set ${set} where peer_employment_id=${peers[i].employmentId}::uuid returning submitted_at,archived_at`));
    const refused=async(work:Promise<unknown>,message:string)=>{const e=await work.then(()=>null,(x:unknown)=>x);expect(`${e} ${(e as {cause?:unknown}|null)?.cause}`).toContain(message);};
    const recent=(at:unknown)=>Math.abs(Date.now()-new Date(at as string).getTime())<60_000;

    it('leaves the relationship, the reset, the reason and the people of a card to the administrator',async()=>{
      await assignAll();const before=await ownedRows();
      for(const set of [sql`relationship='direct_report'`,sql`reset_at=now()`,sql`archive_reason='Fixture'`,sql`peer_employment_id=subject_employment_id`,sql`remark='Fixture',relationship='direct_report'`])await refused(direct(0,set),REFUSED);
      expect(await ownedRows()).toEqual(before);
    });

    it('dates a submission and a decline by the database, whatever date is sent',async()=>{
      await assignAll();
      for(const [i,at] of ['2001-01-01','2099-01-01'].entries()){
        const [row]=await direct(i,sql`answers='{}'::jsonb,remark='Fixture',submitted_at=${at}::timestamptz`);
        expect(recent(row.submitted_at)).toBe(true);expect(recent((await own(i)).submittedAt)).toBe(true);
      }
      const [declined]=await direct(2,sql`archived_at='2001-01-01'::timestamptz`);
      expect(recent(declined.archived_at)).toBe(true);expect(recent((await own(2)).archivedAt)).toBe(true);
    });

    it('submits or declines, not both, and leaves a card that is no longer in use as it is',async()=>{
      await assignAll();
      await refused(direct(0,sql`submitted_at=now(),archived_at=now()`),'Submit or decline this feedback, not both.');
      const member=(await view(a)).peers.find(p=>p.employmentId===peers[1].employmentId)!;
      await perf.changeAssessmentPanelState(a,reviewId,(await view(a)).revision,member.requestId,'archive','Fixture');
      await direct(2,sql`archived_at=now()`);const before=await ownedRows();
      for(const i of [1,2])for(const set of [sql`archived_at=null`,sql`archived_at=null,submitted_at=now()`,sql`submitted_at=now()`,sql`remark='Fixture'`]){
        // The card is either out of the rater's sight or refused; it never changes.
        await direct(i,set).then(rows=>expect([...rows]).toEqual([]),(e:unknown)=>expect(String((e as {cause?:unknown}).cause??e)).toMatch(/no longer in use|row-level security|both/));
      }
      expect(await ownedRows()).toEqual(before);
      // The administrator can still bring a card back, and the rater then submits it.
      await perf.changeAssessmentPanelState(a,reviewId,(await view(a)).revision,member.requestId,'restore','Fixture');
      await submit(1);expect(recent((await own(1)).submittedAt)).toBe(true);
    });
  });

  it('exposes panel membership and status to the line manager only, never answers or remarks',async()=>{
    await assignAll();await submit(0);
    const rows=await membership(mgr);
    expect(rows).toHaveLength(4);
    for(const row of rows)expect(Object.keys(row).sort()).toEqual(MEMBER_COLUMNS);
    expect(rows.filter(r=>r.submitted_at!=null)).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain('Rater remark marker');
    expect(rows.map(r=>r.peer_employment_id).sort()).toEqual(peers.map(p=>p.employmentId).sort());
    for(const ctx of [self,a,...peers.map(p=>p.ctx)])expect(await membership(ctx)).toEqual([]);
    const other=await seedBase();expect(await membership(adminCtx(other))).toEqual([]);
    const fns=await owner.db.execute<{name:string;definer:boolean;config:string[]|null;app:boolean;public:boolean}>(sql`select p.proname as name,p.prosecdef as definer,p.proconfig as config,has_function_privilege('ai_hr_app',p.oid,'EXECUTE') as app,exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) x where x.grantee=0 and x.privilege_type='EXECUTE') as public from pg_proc p where p.oid in ('app.onehr_manager_panel(uuid)'::regprocedure,'app.onehr_manager_panel_member(uuid,boolean,text)'::regprocedure) order by p.proname`);
    expect([...fns].map(f=>({...f,config:f.config?.map(v=>v.replaceAll(' ',''))}))).toEqual(['onehr_manager_panel','onehr_manager_panel_member'].map(name=>({name,definer:true,config:['search_path=pg_catalog,public,pg_temp'],app:true,public:false})));

    // The membership writer touches only unsubmitted members of the manager's own reviews.
    const submitted=String(rows.find(r=>r.submitted_at!=null)!.request_id),pending=String(rows.find(r=>r.submitted_at==null)!.request_id);
    await expect(setMember(mgr,submitted,true)).rejects.toMatchObject(refused(/not available to this manager/));
    for(const ctx of [self,a,...peers.map(p=>p.ctx)])await expect(setMember(ctx,pending,true)).rejects.toMatchObject(refused(/not available to this manager/));
    await setMember(mgr,pending,true,'matrix_manager');
    let [stored]=await owner.db.select().from(schema.onehrPanel).where(eq(schema.onehrPanel.requestId,pending));
    expect(stored.archivedAt).not.toBeNull();expect(stored.relationship).toBe('matrix_manager');expect(stored.answers).toBeNull();expect(stored.remark).toBe('');
    await setMember(mgr,pending,false,'peer');
    [stored]=await owner.db.select().from(schema.onehrPanel).where(eq(schema.onehrPanel.requestId,pending));
    expect(stored.archivedAt).toBeNull();expect(stored.relationship).toBe('peer');
    const [kept]=await owner.db.select().from(schema.onehrPanel).where(eq(schema.onehrPanel.requestId,submitted));
    expect(kept.archivedAt).toBeNull();expect(kept.remark).toBe(REMARK(0));
  });

  it('gives a cycle admin membership and submitted-or-not, never what was submitted and never when',async()=>{
    await assignAll();await submit(0);await submit(1);
    const members=(ctx:SessionContext)=>withTenant(ctx,tx=>tx.execute<Record<string,unknown>>(sql`select *,extract(epoch from submitted_at)::float8 as at from app.onehr_panel_members(array[${reviewId}::uuid])`));

    const rows=await members(a);
    expect(Object.keys(rows[0]).sort()).toEqual([...MEMBER_COLUMNS,'at','review_id','subject_employment_id','tenant_id'].sort());
    expect(rows.map(r=>r.peer_employment_id).sort()).toEqual(peers.map(p=>p.employmentId).sort());
    expect(rows.flatMap(r=>r.at==null?[]:[r.at])).toEqual([0,0]);
    expect(JSON.stringify(rows)).not.toContain('Rater remark marker');
    const boss=await entitledCtx(b,['super_admin']);
    expect((await members(boss)).flatMap(r=>r.at==null?[]:[r.at as number]).every(t=>t>0)).toBe(true);

    const other=adminCtx(await seedBase());
    for(const ctx of [mgr,self,...peers.map(p=>p.ctx),other])expect(await members(ctx)).toEqual([]);
    const pending=String(rows.find(r=>r.at==null)!.request_id);
    for(const ctx of [mgr,self,peers[0].ctx,other])for(const change of ['archive','reset'])
      await expect(withTenant(ctx,tx=>tx.execute(sql`select app.onehr_admin_panel_member(${pending}::uuid,${change}::text)`))).rejects.toMatchObject(refused(/not available to this admin/));
    const is360=async(id:string)=>(await withTenant(peers[0].ctx,tx=>tx.execute<{yes:boolean}>(sql`select app.onehr_panel_request(${id}::uuid) as yes`)))[0].yes;
    expect([await is360(pending),await is360(randomUUID())]).toEqual([true,false]);

    const fns=await owner.db.execute<{name:string;app:boolean;public:boolean}>(sql`select p.proname as name,has_function_privilege('ai_hr_app',p.oid,'EXECUTE') as app,exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) x where x.grantee=0) as public from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='app' and p.proname in ('onehr_panel_admin_reviews','onehr_panel_members','onehr_super_company_ids','onehr_panel_party_reviews','onehr_rating_records','onehr_freeze_result','onehr_admin_panel_lock','onehr_admin_panel_member','onehr_panel_request','onehr_own_employment_ids','onehr_super_panel_reviews','onehr_super_panel_all')`);
    expect(fns.filter(f=>f.public)).toEqual([]);expect(fns.filter(f=>!f.app).map(f=>f.name).sort()).toEqual(['onehr_panel_admin_reviews','onehr_super_company_ids']);expect(fns).toHaveLength(12);
  });

  it('gives the reason typed for an archived card to the super admin only',async()=>{
    await assignAll();
    const reasons=(ctx:SessionContext)=>withTenant(ctx,async tx=>[...await tx.execute<{request_id:string;archived_at:unknown;archive_reason:string|null}>(sql`select request_id,archived_at,archive_reason from app.onehr_panel_members(array[${reviewId}::uuid])`)]);
    const boss=await entitledCtx(b,['super_admin']),requestId=(await view(a)).peers.find(p=>p.employmentId===peers[0].employmentId)!.requestId;
    const of=async(ctx:SessionContext)=>(await reasons(ctx)).find(r=>r.request_id===requestId)!;
    await perf.changeAssessmentPanelState(a,reviewId,(await view(a)).revision,requestId,'archive','Fixture reason');
    // The administrator still sees that the card is archived, on the page and by the reader.
    expect(await of(a)).toMatchObject({archived_at:expect.anything(),archive_reason:null});
    expect(await of(boss)).toMatchObject({archive_reason:'Fixture reason'});
    expect(JSON.stringify((await view(a)).peers)).not.toContain('Fixture reason');
    expect(JSON.stringify((await view(boss)).peers)).toContain('Fixture reason');
    for(const ctx of [mgr,self,...peers.map(p=>p.ctx)])expect(await reasons(ctx)).toEqual([]);
    const other=await seedBase();expect(await reasons(await entitledCtx(other,['super_admin']))).toEqual([]);
    const [stored]=await owner.db.select().from(schema.onehrPanel).where(eq(schema.onehrPanel.requestId,requestId));expect(stored.archiveReason).toBe('Fixture reason');
    await perf.changeAssessmentPanelState(a,reviewId,(await view(a)).revision,requestId,'restore','Fixture second reason');
    expect((await of(a)).archive_reason).toBeNull();
  });

  it('keeps the manager review screen and panel assignment output unchanged',async()=>{
    await assignAll();await submit(0);await submit(1);
    const managerPeers=(await view(mgr)).peers,adminPeers=(await view(a)).peers;
    expect(managerPeers.map(p=>p.name)).toEqual(['Peer 0','Peer 1','Peer 2','Peer 3']);
    expect(managerPeers.filter(p=>p.submittedAt instanceof Date)).toHaveLength(2);
    expect(managerPeers).toEqual(adminPeers.filter(p=>!p.archivedAt));
    // Neither learns when anyone submitted; the super admin does.
    const times=(rows:typeof adminPeers)=>rows.flatMap(p=>p.submittedAt?[p.submittedAt.getTime()]:[]);
    expect(times(adminPeers)).toEqual([0,0]);
    expect(times((await view(await entitledCtx(b,['super_admin']))).peers).every(t=>t>0)).toBe(true);
    expect(JSON.stringify(managerPeers)).not.toMatch(/Rater remark marker|"yes"/);
    expect((await view(self)).peers).toEqual([]);

    // A submitted reviewer cannot be dropped; an unsubmitted one is replaced, then restored on the same request.
    await expect(perf.assignOnehrPanel(mgr,reviewId,(await view()).revision,peers.slice(1).map(p=>({employmentId:p.employmentId,relationship:'peer'})))).rejects.toThrow(/Submitted reviewers must remain/);
    const dropped=managerPeers.find(p=>p.employmentId===peers[3].employmentId)!.requestId;
    await perf.assignOnehrPanel(mgr,reviewId,(await view()).revision,[{employmentId:manager.employmentId,relationship:'line_manager'},...peers.slice(0,3).map(p=>({employmentId:p.employmentId,relationship:'peer'}))]);
    const replaced=(await view(mgr)).peers;
    expect(replaced.map(p=>[p.name,p.relationship])).toEqual([['Assessment manager','line_manager'],['Peer 0','peer'],['Peer 1','peer'],['Peer 2','peer']]);
    expect(replaced).toEqual((await view(a)).peers.filter(p=>!p.archivedAt));
    expect((await view(a)).peers.find(p=>p.requestId===dropped)!.archivedAt).toBeInstanceOf(Date);
    const status=async(id:string)=>(await owner.db.select({status:schema.peerFeedbackRequest.status}).from(schema.peerFeedbackRequest).where(eq(schema.peerFeedbackRequest.id,id)))[0].status;
    expect(await status(dropped)).toBe('declined');
    expect((await perf.onehrAssignments(peers[3].ctx)).feedback).toEqual([]);
    // The line manager is now also a rater: the own-card arm shows them exactly their own row.
    const own=await rawPanel(mgr);expect(own.map(r=>[r.peerEmploymentId,r.relationship])).toEqual([[manager.employmentId,'line_manager']]);

    await perf.assignOnehrPanel(mgr,reviewId,(await view()).revision,[{employmentId:manager.employmentId,relationship:'line_manager'},...peers.map(p=>({employmentId:p.employmentId,relationship:'peer'}))]);
    const restored=(await view(mgr)).peers;
    expect(restored.find(p=>p.employmentId===peers[3].employmentId)).toMatchObject({requestId:dropped,archivedAt:null,submittedAt:null});
    expect(restored).toHaveLength(5);expect(restored).toEqual((await view(a)).peers.filter(p=>!p.archivedAt));
    expect(await status(dropped)).toBe('pending');
    expect((await perf.onehrAssignments(peers[3].ctx)).feedback.map(f=>f.id)).toEqual([dropped]);
    expect((await ownedRows()).filter(r=>r.peerEmploymentId===peers[3].employmentId)).toHaveLength(1);
  });

  // The two access rules every ai-hr area checks through the database, for the parts that hold today.
  it('lets no manager, matrix manager, cycle admin, super admin, subject or other rater fill in, change or read a rater\'s answers before submission',async()=>{
    const boss2=await hire('Assessment matrix manager');
    await setReportingLine(a,{subordinateEmploymentId:subject.employmentId,managerEmploymentId:boss2.employmentId,lineType:'functional',validFrom:`${year-2}-01-01`});
    const matrix:SessionContext={...a,userId:await createAppUser(b.tenantId,boss2.personId,'manager'),personId:boss2.personId,roles:['manager'],grants:undefined};
    await assignAll();
    const [mine]=(await ownedRows()).filter(r=>r.peerEmploymentId===peers[0].employmentId);
    const run=(ctx:SessionContext,q:ReturnType<typeof sql>)=>withTenant(ctx,tx=>tx.execute(q));
    const fill=(ctx:SessionContext)=>run(ctx,sql`update performance_onehr_panel set answers='{"x":"yes"}'::jsonb,remark='Filled by someone else',submitted_at=now() where request_id=${mine.requestId}::uuid`);
    const others=[mgr,matrix,a,await entitledCtx(b,['super_admin']),self,peers[1].ctx];
    for(const ctx of others){
      expect((await fill(ctx)).count).toBe(0);
      expect(await rawPanel(ctx).then(rows=>rows.filter(r=>r.requestId===mine.requestId))).toEqual([]);
      expect((await run(ctx,sql`delete from performance_onehr_panel where request_id=${mine.requestId}::uuid`)).count).toBe(0);
    }
    // An update that reads no column is not held by the read rule, so here the update rule stands alone: another rater reaches their own card only.
    for(const ctx of others)expect((await run(ctx,sql`update performance_onehr_panel set remark='Filled without looking'`)).count).toBe(ctx===peers[1].ctx?1:0);
    // Nor can the rater hand their own card to someone else (the person is not a column they may change), even where the request already names that person.
    const setPeer=(id:string)=>owner.db.update(schema.peerFeedbackRequest).set({peerEmploymentId:id}).where(eq(schema.peerFeedbackRequest.id,mine.requestId));
    await setPeer(manager.employmentId);
    await expect(run(peers[0].ctx,sql`update performance_onehr_panel set peer_employment_id=${manager.employmentId}::uuid where request_id=${mine.requestId}::uuid`)).rejects.toMatchObject(refused(/permission denied for table performance_onehr_panel/));
    await expect(run(peers[0].ctx,sql`update performance_onehr_panel set peer_employment_id=${manager.employmentId}::uuid`)).rejects.toMatchObject(refused(/permission denied for table performance_onehr_panel/));
    await setPeer(peers[0].employmentId);
    const [after]=(await ownedRows()).filter(r=>r.requestId===mine.requestId);
    expect([after.answers,after.remark,after.submittedAt]).toEqual([null,'',null]);
  });

  it('lets a manager, HR admin or super admin insert a blank row only, and nobody else any row',async()=>{
    const boss=await entitledCtx(b,['super_admin']),relationship='peer';
    const request=async(i:number)=>(await owner.db.insert(schema.peerFeedbackRequest).values({tenantId:b.tenantId,reviewId,subjectName:'Assessment subject',subjectEmploymentId:subject.employmentId,peerEmploymentId:peers[i].employmentId,peerName:`Peer ${i}`}).returning())[0].id;
    const row=(requestId:string,i:number)=>({tenantId:b.tenantId,requestId,reviewId,subjectEmploymentId:subject.employmentId,peerEmploymentId:peers[i].employmentId,relationship});
    const insert=(ctx:SessionContext,values:typeof schema.onehrPanel.$inferInsert)=>withTenant(ctx,async tx=>{await tx.insert(schema.onehrPanel).values(values);});
    const when=new Date();
    const written:[string,Partial<typeof schema.onehrPanel.$inferInsert>][]=[['answers',{answers:{x:'yes'}}],['remark',{remark:'Written for them'}],['principle comments',{principleComments:{x:'Written for them'}}],
      ['submitted',{submittedAt:when}],['a whole submitted card',{answers:{x:'yes'},remark:'Written for them',submittedAt:when}],['archived',{archivedAt:when}],['reset',{resetAt:when}],['archive reason',{archiveReason:'Written for them'}]];
    for(const [i,ctx] of [mgr,a,boss].entries()){
      const id=await request(i);
      for(const [what,values] of written)await expect(insert(ctx,{...row(id,i),...values}),`${i} ${what}`).rejects.toMatchObject(refused(/row-level security/));
      expect((await ownedRows()).filter(r=>r.requestId===id)).toEqual([]);
      await insert(ctx,row(id,i));
      expect((await ownedRows()).filter(r=>r.requestId===id).map(r=>[r.answers,r.remark,r.principleComments,r.submittedAt])).toEqual([[null,'',{},null]]);
    }
    const id=await request(3);
    for(const ctx of [self,peers[0].ctx,peers[3].ctx])await expect(insert(ctx,row(id,3))).rejects.toMatchObject(refused(/row-level security/));
    // The blank row is a working card: its own rater fills it in and submits it.
    await submit(0);
    expect((await ownedRows()).find(r=>r.peerEmploymentId===peers[0].employmentId)!.submittedAt).toBeInstanceOf(Date);
  });

  it('keeps a card reset to draft private again, and gives the times of a panel to the super admin only',async()=>{
    await assignAll();for(let i=0;i<4;i++)await submit(i);
    const boss=await entitledCtx(b,['super_admin']),rows=await ownedRows(),id=(i:number)=>rows.find(r=>r.peerEmploymentId===peers[i].employmentId)!.requestId;
    expect(await rawPanel(boss)).toHaveLength(4);
    const change=(ctx:SessionContext,requestId:string,what:string)=>withTenant(ctx,tx=>tx.execute(sql`select app.onehr_admin_panel_member(${requestId}::uuid,${what}::text,null,'Asked for by the rater')`));
    await change(boss,id(0),'reset');await change(boss,id(1),'archive');
    const reset=(await ownedRows()).find(r=>r.requestId===id(0))!;
    expect(reset.submittedAt).toBeNull();expect(reset.resetAt).toBeInstanceOf(Date);expect(reset.remark).toBe(REMARK(0));// the answers are kept for the rater
    expect((await rawPanel(boss)).map(r=>r.requestId)).not.toContain(id(0));
    expect((await rawPanel(peers[0].ctx)).map(r=>r.remark)).toEqual([REMARK(0)]);
    const members=(ctx:SessionContext)=>withTenant(ctx,tx=>tx.execute<{request_id:string;submitted_at:string|null;archived_at:string|null;reset_at:string|null}>(sql`select request_id,submitted_at,archived_at,reset_at from app.onehr_panel_members(array[${reviewId}::uuid])`));
    const time=(v:unknown)=>v===null?null:new Date(v as string).getTime();
    const shown=async(ctx:SessionContext,read=members)=>Object.fromEntries((await read(ctx)).map(r=>[r.request_id as string,[time(r.submitted_at),time(r.archived_at),time(r.reset_at)]]));
    const real=await shown(boss),admin=await shown(a),line=await shown(mgr,membership as unknown as typeof members);
    expect(real[id(0)][2]).toBeGreaterThan(0);expect(real[id(1)][1]).toBeGreaterThan(0);expect(real[id(2)][0]).toBeGreaterThan(0);
    for(const seen of [admin,line]){
      expect(seen[id(0)]).toEqual([null,null,0]);expect(seen[id(1)].slice(1)).toEqual([0,null]);expect(seen[id(2)]).toEqual([0,null,null]);
      expect(Object.values(seen).flat().filter(v=>v!==null&&v!==0)).toEqual([]);
    }
  });

  it('shows who submitted or declined a card, and when, in the event log to the super admin and the chain verifier only',async()=>{
    await assignAll();await submit(0);
    const second=(await perf.onehrAssignments(peers[1].ctx)).feedback[0];await perf.declineOnehrFeedback(peers[1].ctx,second.id);
    const types=['onehr.feedback-submitted','onehr.feedback-declined'];
    const events=(ctx:SessionContext,verify=false)=>withTenant(ctx,async tx=>{
      if(verify)await tx.execute(sql`select set_config('app.audit_chain_verification','on',true)`);
      return (await tx.execute<{event_type:string}>(sql`select event_type from domain_event where event_type in (${types[0]},${types[1]}) order by sequence`)).map(r=>r.event_type);
    });
    expect(await events(await entitledCtx(b,['super_admin']))).toEqual(types);
    for(const ctx of [a,mgr,self,peers[0].ctx,peers[1].ctx,peers[2].ctx])expect(await events(ctx)).toEqual([]);
    // The chain verifier must read every chained row; the setting gives a non-administrator nothing.
    expect(await events(a,true)).toEqual(types);
    for(const ctx of [mgr,self,peers[2].ctx])expect(await events(ctx,true)).toEqual([]);
    expect((await withTenant(a,tx=>tx.execute<{n:number}>(sql`select count(*)::int as n from domain_event where event_type not in (${types[0]},${types[1]})`)))[0].n).toBeGreaterThan(0);
  });
});
