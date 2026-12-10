/** Boards 5932fc04 + 8144aa3b — Data Centre › IR / ER cases on real database fixtures (migration 8410; docs/adr/
 * 2026-11-30-reward-desk-data-centre-matrices.md, amendment of 5 December 2026). Fictional people only.
 *  - authority: Group Rewards, HR Admin and the Group ER contact (granted on Access › Users) read and change the list; a
 *    Company CEO, a PBP and a CTRO are refused, the application role has no table access, and nothing crosses tenants;
 *  - a case applies by itself: the open review's projection changes in the same transaction, Team Review recalculates,
 *    a review whose form has opened gets one 'reward-unit.eligibility-changed' notice with the count only, and the
 *    Company CEO sees "Not eligible – IR / ER case" with no reference, date or note (leakage);
 *  - edit needs the current revision, a duplicate reference is refused, closing restores eligibility;
 *  - the change log (area er_case) is seen on Activity only by the three roles;
 *  - the upload preview gives each row its outcome and reason; Save applies the accepted rows bound to the preview;
 *  - the one-off backfill turns Data check ER marks into cases with the agreed effects, once. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {adminCtx,closeAll,createAppUser,entitledCtx,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {keepCarriedRewardsAdmin} from './helpers/rewards-owner';
import {dispatchNotifications,listNotifications} from '../core/notifications';
import {defaultPolicy,emptyFacts,emptyRecommendation} from '../packs/rewards/model';
import {getRewardUnit} from '../packs/rewards/service';
import {rewardActivity,rewardTeamPeople} from '../packs/rewards/team-review';
import {rewardPersonHistory} from '../packs/rewards/person-history';
import {saveRewardAccessUser} from '../packs/rewards/access-users';
import {RewardErCaseError,applyRewardErCaseUpload,closeRewardErCase,previewRewardErCaseUpload,rewardErCaseAccess,rewardErCaseEmployees,rewardErCases,saveRewardErCase} from '../packs/rewards/er-cases';
import {REWARD_ER_CASE_TEMPLATE_HEADERS,REWARD_IR_ER_NOT_ELIGIBLE} from '../packs/rewards/er-case-model';
import {todayInKualaLumpur} from '../lib/hr-date';
import {runBulkJobTick} from '../core/bulk-job-worker';
import {REWARD_ER_CASE_UPLOAD_CHUNK,rewardErCaseUploadJobHandler} from '../packs/rewards/er-case-upload-job';

type Actor={userId:string;personId:string;employmentId:string;code:string;ctx:SessionContext};
let b:Base,gr:Actor,hr:Actor,erc:Actor,ceo:Actor,pbp:Actor,ctro:Actor,cycleId:string,unitA:string,unitB:string,buA:string,buB:string;
const staff:Actor[]=[];
const year=2026,snapshot='2026-10-31',today=todayInKualaLumpur();
const REF='IR-FICT-0001',NOTE='Fictional confidential note about the hearing';
async function actor(name:string,base=b,businessUnitId?:string):Promise<Actor>{
 const code='ER-'+randomUUID().slice(0,8).toUpperCase();
 const hired=await hireEmployee(adminCtx(base),{person:{fullName:name,primaryEmail:randomUUID()+'@er-cases.test'},companyId:base.companyId,departmentId:base.deptA,costCenterId:base.costCenterId,
  employmentType:'full_time',employeeCode:code,hiredOn:'2024-01-01',...(businessUnitId?{businessUnitId}:{})});
 const userId=await createAppUser(base.tenantId,hired.personId,'employee');
 return{userId,personId:hired.personId,employmentId:hired.employmentId,code,ctx:{...adminCtx(base),userId,personId:hired.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]}};
}
const grant=(a:Actor,role:string,base=b)=>owner.db.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision) values(${base.tenantId}::uuid,${a.userId}::uuid,${role},true,1)`);
const source=(a:Actor,name:string)=>({employmentId:a.employmentId,personId:a.personId,compensationId:randomUUID(),employeeCode:a.code,name,grade:'12',gradeId:null,
 basicCents:450000,currency:'MYR',payMode:'monthly',hiredOn:'2024-01-01',confirmedOn:'2024-04-01',notice:false,lastPayChange:null,confirmationPayChange:false,performanceReviewId:null,performanceRating:null});
const effects=async(a:Actor)=>(await owner.db.execute<{case_effects:unknown}>(sql`select case_effects from reward_entry where employment_id=${a.employmentId}::uuid`))[0].case_effects;
const caseInput=(a:Actor,over:Record<string,unknown>={})=>({id:null,revision:0,employmentId:a.employmentId,rewardYear:year,caseRef:REF,recordedOn:'2026-06-01',
 promotion:true,bonus:true,increment:true,note:NOTE,reason:'',...over});
async function code(work:Promise<unknown>){const e=await work.then(()=>null,(x:unknown)=>x);expect(e).toBeInstanceOf(RewardErCaseError);return (e as RewardErCaseError).code;}
const notices=(unitId:string)=>owner.db.execute<{payload:Record<string,unknown>}>(sql`select payload from domain_event where tenant_id=${b.tenantId}::uuid
 and aggregate_id=${unitId}::uuid and event_type='reward-unit.eligibility-changed' order by occurred_at`);
const csv=(rows:string[][])=>[REWARD_ER_CASE_TEMPLATE_HEADERS.join(','),...rows.map(r=>r.join(','))].join('\n')+'\n';

beforeAll(migrateTestDb,600_000);afterAll(closeAll);
beforeAll(async()=>{
 await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');await setModule(b.tenantId,'notifications','active');
 // The business units exist before anyone is hired: a Company CEO's seat follows their current assignment to the
 // review's business unit (app.reward_member_state, migration 2206), so the CEO is hired into unit B.
 const [rowA,rowB]=await owner.db.insert(schema.businessUnit).values([{tenantId:b.tenantId,companyId:b.companyId,code:'ER-A',name:'Fictional unit A'},
  {tenantId:b.tenantId,companyId:b.companyId,code:'ER-B',name:'Fictional unit B'}]).returning();buA=rowA.id;buB=rowB.id;
 gr=await actor('Fictional Group Rewards lead');hr=await actor('Fictional HR Admin');erc=await actor('Fictional Group ER contact');
 ceo=await actor('Fictional Company CEO',b,buB);pbp=await actor('Fictional PBP');ctro=await actor('Fictional CTRO');
 for(const name of ['Fictional Aina One','Fictional Bala Two','Fictional Chen Three','Fictional Dewi Four','Fictional Eko Five'])staff.push(await actor(name));
 await grant(gr,'gr');await grant(hr,'hr_admin');await grant(ctro,'ctro');
 await owner.db.transaction(async tx=>{
  await tx.execute(sql`set local session_replication_role=replica`);await tx.execute(sql`select set_config('app.tenant_id',${b.tenantId},true)`);
  const [cycle]=await tx.insert(schema.rewardCycle).values({tenantId:b.tenantId,name:'Fictional 2026 IR / ER cycle',year,createdBy:gr.userId}).returning();cycleId=cycle.id;
  const policy={...defaultPolicy(year),ranges:{'12':[300000,400000,500000] as [number,number,number],'13':[350000,450000,550000] as [number,number,number]}};
  const units=await tx.insert(schema.rewardUnit).values([{tenantId:b.tenantId,cycleId,companyId:b.companyId,businessUnitId:buA,policy,snapshotDate:snapshot,createdBy:gr.userId},
   {tenantId:b.tenantId,cycleId,companyId:b.companyId,businessUnitId:buB,policy,snapshotDate:snapshot,createdBy:gr.userId}]).returning({id:schema.rewardUnit.id});
  unitA=units[0].id;unitB=units[1].id;
  // Unit B's form is already open to its Company CEO; unit A is still being prepared.
  await tx.execute(sql`update reward_unit set preparation_required=false where id=${unitB}::uuid`);
  await tx.insert(schema.rewardMember).values([{unitId:unitA,userId:gr.userId,role:'gr' as const},{unitId:unitB,userId:gr.userId,role:'gr' as const},
   {unitId:unitA,userId:pbp.userId,role:'pbp' as const},{unitId:unitB,userId:pbp.userId,role:'pbp' as const},{unitId:unitB,userId:ceo.userId,role:'bu' as const}].map(m=>({tenantId:b.tenantId,...m})));
  await tx.insert(schema.rewardEntry).values(staff.map((s,i)=>({tenantId:b.tenantId,unitId:i<2?unitA:unitB,employmentId:s.employmentId,source:source(s,`Fictional person ${i}`) as never,
   facts:{...emptyFacts(),talent:'STAR' as const,performance:'ME' as const,reviewed:true},recommendation:i===2?{...emptyRecommendation(),promotionGrade:'13'}:emptyRecommendation()})));
  await tx.insert(schema.rewardGovernance).values([unitA,unitB].map(unitId=>({tenantId:b.tenantId,unitId,state:{version:1,inputs:null,selection:null,exemption:null,awards:{},previousPools:null,
   preparation:{version:1,state:'preparing',expectedRelease:null,steps:{}}} as never})));
 });
 // The Group ER contact is assigned at group scope on Access › Users, by a holder of Group Rewards.
 await saveRewardAccessUser(gr.ctx,{kind:'group',userId:erc.userId,role:'er_contact',status:'active',revision:0,validFrom:today,validTo:null,reason:'Fictional Group ER contact for the IR / ER test'});
},300_000);

describe('5932fc04 who may read and change IR / ER cases',()=>{
 it('opens the list to Group Rewards, HR Admin and the Group ER contact only',async()=>{
  const [stored]=await owner.db.execute<{role:string;active:boolean}>(sql`select role,active from reward_group_role_grant where tenant_id=${b.tenantId}::uuid and user_id=${erc.userId}::uuid`);
  expect(stored).toEqual({role:'er_contact',active:true});
  for(const a of [gr,hr,erc]){expect(await rewardErCaseAccess(a.ctx)).toBe(true);expect((await rewardErCases(a.ctx,{year})).allowed).toBe(true);}
  for(const a of [ceo,pbp,ctro]){
   expect(await rewardErCaseAccess(a.ctx)).toBe(false);
   expect(await rewardErCases(a.ctx,{year})).toEqual({allowed:false,value:null});
   expect(await code(saveRewardErCase(a.ctx,caseInput(staff[0])))).toBe('forbidden');
   expect(await rewardErCaseEmployees(a.ctx,'Fictional')).toEqual([]);
  }
  // The Group ER contact reaches no review and holds no whole-group seat.
  const [facts]=await withTenant(erc.ctx,tx=>tx.execute<{roles:string[];gr:boolean;er:boolean}>(sql`select array(select app.reward_current_group_roles()) as roles,
   app.reward_actor_holds_role('gr') as gr,app.reward_actor_holds_role('er_contact') as er`));
  expect(facts).toEqual({roles:[],gr:false,er:true});
  await expect(getRewardUnit(erc.ctx,unitA)).rejects.toThrow();
  // The application role has no table access: every read goes through the definer functions.
  const denied=await withTenant(gr.ctx,tx=>tx.execute(sql`select count(*) from reward_er_case`)).then(()=>'read',(e:unknown)=>String((e as {cause?:{message?:string}}).cause?.message??(e as Error).message));
  expect(denied).toMatch(/permission denied/);
  // The employee picker finds current employees by name or ID for the three roles.
  const found=await rewardErCaseEmployees(erc.ctx,staff[0].code);
  expect(found.map(p=>p.employmentId)).toEqual([staff[0].employmentId]);
 });
});

describe('5932fc04 a case applies by itself',()=>{
 let caseId:string;
 it('projects onto the open review in the same transaction, with no notice before the form opens',async()=>{
  expect(await effects(staff[0])).toBeNull();
  const saved=await saveRewardErCase(erc.ctx,caseInput(staff[0]));caseId=saved.id;
  expect(saved.revision).toBe(1);
  expect(await effects(staff[0])).toEqual({promotion:true,bonus:true,increment:true});
  expect(await effects(staff[1])).toBeNull();
  const view=await getRewardUnit(gr.ctx,unitA),row=view.rows.find(r=>r.source.employmentId===staff[0].employmentId)!;
  expect([row.incrementReason,row.bonusReason,row.meritBp,row.bonusCents]).toEqual(['IR / ER case','IR / ER case',0,0]);
  expect((await notices(unitA)).length).toBe(0);
  const list=(await rewardErCases(erc.ctx,{year})).value!;
  expect(list.summary).toMatchObject({active:1,cases:1,closed:0,recent:1});
  expect(list.rows.map(r=>[r.name,r.caseRef,r.status,r.source,r.createdByName])).toEqual([['Fictional Aina One',REF,'active','manual','Fictional Group ER contact']]);
  // Added today, so the list marks it New (added or changed in the last 7 days).
  expect(list.rows[0].isNew).toBe(true);
 });
 it('refuses a duplicate reference and a stale edit, and an edit needs a reason',async()=>{
  expect(await code(saveRewardErCase(gr.ctx,caseInput(staff[0])))).toBe('duplicate');
  expect(await code(saveRewardErCase(gr.ctx,caseInput(staff[0],{id:caseId,revision:7,reason:'Fictional change of effects'})))).toBe('stale');
  expect(await code(saveRewardErCase(gr.ctx,caseInput(staff[0],{id:caseId,revision:1})))).toBe('invalid');
  expect(await code(saveRewardErCase(gr.ctx,caseInput(staff[0],{promotion:false,bonus:false,increment:false,caseRef:'IR-FICT-0099'})))).toBe('invalid');
  const edited=await saveRewardErCase(hr.ctx,caseInput(staff[0],{id:caseId,revision:1,bonus:false,reason:'Fictional: the bonus effect was recorded in error'}));
  expect(edited.revision).toBe(2);
  expect(await effects(staff[0])).toEqual({promotion:true,bonus:false,increment:true});
 });
 it('recalculates an opened review, sends one count-only notice and shows the Company CEO the words only',async()=>{
  const before=await getRewardUnit(gr.ctx,unitB),nominated=before.rows.find(r=>r.source.employmentId===staff[2].employmentId)!;
  expect(nominated.recommendation.promotionGrade).toBe('13');
  await saveRewardErCase(gr.ctx,caseInput(staff[2],{caseRef:'IR-FICT-0002',note:NOTE+' two'}));
  expect((await notices(unitB)).map(n=>n.payload)).toEqual([{count:1}]);
  const after=await getRewardUnit(gr.ctx,unitB),row=after.rows.find(r=>r.source.employmentId===staff[2].employmentId)!;
  expect([row.recommendation.promotionGrade,row.promotionBp,row.meritBp,row.bonusCents]).toEqual([null,0,0,0]);
  // The salary leaves the pool base: the plan's payroll is the other two people's only (computed from the fixture).
  expect(after.payWindow.standard).toMatchObject({irErCount:1,irErPayrollCents:450000});
  // The review form carries only the words: no case reference, note or date ever enters a review (its entries hold the
  // three effect flags only), whatever role reads it.
  const mine=after.flags.filter(f=>f.entryId===row.id).map(f=>f.message);
  expect(mine).toContain(REWARD_IR_ER_NOT_ELIGIBLE);expect(mine).toContain('Nomination removed – IR / ER case');
  const [stored]=await owner.db.execute<{entry:unknown}>(sql`select to_jsonb(x) as entry from reward_entry x where unit_id=${unitB}::uuid and employment_id=${staff[2].employmentId}::uuid`);
  const secrets=['IR-FICT-0002',NOTE,'2026-06-01','DATA-CHECK'];
  const seen=JSON.stringify(after)+JSON.stringify(stored);
  for(const secret of secrets)expect(seen,secret).not.toContain(secret);
  // The Company CEO of unit B reads the same review through their own seat: the form, the person card's facts and
  // history, and the bell notice say only that eligibility changed.
  const asCeo=await getRewardUnit(ceo.ctx,unitB),ceoRow=asCeo.rows.find(r=>r.source.employmentId===staff[2].employmentId)!;
  expect([ceoRow.recommendation.promotionGrade,ceoRow.promotionBp,ceoRow.meritBp,ceoRow.bonusCents]).toEqual([null,0,0,0]);
  const ceoFlags=asCeo.flags.filter(f=>f.entryId===ceoRow.id).map(f=>f.message);
  expect(ceoFlags).toContain(REWARD_IR_ER_NOT_ELIGIBLE);
  const card=(await rewardTeamPeople(ceo.ctx,unitB))[ceoRow.id],history=await rewardPersonHistory(ceo.ctx,unitB,ceoRow.id);
  expect(card).toBeDefined();
  // 6b85f06a (8890): a signed-in dispatcher's call context needs Rewards administration (app.reward_admin); the Security
  // Center administrator acts through the HR Admin (Rewards) grant the carry-over keeps for them.
  const dispatcher=await entitledCtx(b);await keepCarriedRewardsAdmin(dispatcher);
  for(let i=0;i<10;i++){const r=await dispatchNotifications(dispatcher,{limit:250});if(r.processed===0)break;}
  const bell=(await listNotifications(ceo.ctx,undefined,{limit:100})).filter(n=>n.kind==='rewards.eligibility-changed');
  expect(bell).toHaveLength(1);
  expect(bell[0].body).toContain('Eligibility changed for 1 person');
  const ceoSeen=JSON.stringify(asCeo)+JSON.stringify(card)+JSON.stringify(history)+JSON.stringify(bell);
  for(const secret of [...secrets,'IR / ER case IR-','hearing'])expect(ceoSeen,secret).not.toContain(secret);
  const payloads=JSON.stringify((await notices(unitB)).map(n=>n.payload));
  for(const secret of ['IR-FICT',NOTE,'Fictional person',staff[2].employmentId])expect(payloads).not.toContain(secret);
  // Saving the same effects again changes nothing and sends nothing.
  const [again]=(await rewardErCases(gr.ctx,{year})).value!.rows.filter(r=>r.caseRef==='IR-FICT-0002');
  await saveRewardErCase(gr.ctx,caseInput(staff[2],{id:again.id,revision:again.revision,caseRef:'IR-FICT-0002',note:'Fictional note edited',reason:'Fictional note correction only'}));
  expect((await notices(unitB)).length).toBe(1);
 });
 it('restores eligibility when the case is closed, and records who closed it',async()=>{
  const list=(await rewardErCases(erc.ctx,{year,status:'active'})).value!;
  const target=list.rows.find(r=>r.caseRef==='IR-FICT-0002')!;
  expect(await code(closeRewardErCase(erc.ctx,{id:target.id,revision:target.revision,reason:'short'}))).toBe('invalid');
  await closeRewardErCase(erc.ctx,{id:target.id,revision:target.revision,reason:'Fictional: the hearing closed with no finding'});
  expect(await effects(staff[2])).toEqual({promotion:false,bonus:false,increment:false});
  const row=(await getRewardUnit(gr.ctx,unitB)).rows.find(r=>r.source.employmentId===staff[2].employmentId)!;
  expect([row.incrementEligible,row.bonusEligible,row.incrementReason]).toEqual([true,true,'']);
  expect((await notices(unitB)).map(n=>n.payload)).toEqual([{count:1},{count:1}]);
  const closed=(await rewardErCases(erc.ctx,{year,status:'closed'})).value!.rows;
  expect(closed.map(r=>[r.caseRef,r.status,r.closedReason])).toEqual([['IR-FICT-0002','closed','Fictional: the hearing closed with no finding']]);
  expect(await code(closeRewardErCase(erc.ctx,{id:target.id,revision:target.revision+1,reason:'Fictional second close attempt'}))).toBe('stale');
 });
});

describe('5932fc04 change log and Activity',()=>{
 it('writes one er_case row per change, seen only by the three roles',async()=>{
  const rows=await owner.db.execute<{action:string;reason:string}>(sql`select action,reason from reward_config_change where tenant_id=${b.tenantId}::uuid and area='er_case' order by at,id`);
  expect(rows.length).toBeGreaterThanOrEqual(5);
  const visible=async(a:Actor)=>(await withTenant(a.ctx,tx=>tx.execute<{v:boolean}>(sql`select app.reward_config_change_visible('er_case','{}'::uuid[]) as v`)))[0].v;
  expect([await visible(gr),await visible(hr),await visible(erc)]).toEqual([true,true,true]);
  expect([await visible(ceo),await visible(pbp),await visible(ctro)]).toEqual([false,false,false]);
  const contact=await rewardActivity(erc.ctx,{});
  expect(contact.allowed).toBe(true);
  expect(contact.rows.some(r=>r.config?.area==='er_case')).toBe(true);
  expect(contact.rows.every(r=>r.config?.area==='er_case')).toBe(true);
  const team=await rewardActivity(pbp.ctx,{});
  expect(team.rows.some(r=>r.config?.area==='er_case')).toBe(false);
  expect((await rewardActivity(ceo.ctx,{})).rows.some(r=>r.config?.area==='er_case')).toBe(false);
 });
});

const runJob=async(id:string)=>{
 const read=async()=>(await owner.client<{state:string;result:unknown;error:string|null}[]>`select state,result,error from bulk_job where id=${id}::uuid`)[0];
 for(let i=0;i<400;i++){const row=await read();if(['completed','failed','cancelled'].includes(row.state))return row;
  if(!await runBulkJobTick(owner.client,{handlers:[rewardErCaseUploadJobHandler]}))await new Promise(r=>setTimeout(r,30));}
 throw new Error('the upload job did not finish');
};
describe('5932fc04 upload: preview, then save the accepted rows in a background job',()=>{
 it('gives each row its outcome and reason, and saves only what the preview showed',async()=>{
  const file=csv([
   [staff[1].code,'IR-FICT-0003','2026-07-01','2026','Y','N','N','Active',''],
   ['NOBODY-1','IR-FICT-0004','2026-07-01','2026','Y','Y','Y','Active',''],
   [staff[3].code,'IR-FICT-0005','2026-07-01','2026','N','N','N','Active',''],
   [staff[3].code,'IR-FICT-0006','31/02/2026','2026','Y','Y','Y','Active',''],
   [staff[3].code,'IR-FICT-0007','2026-07-01','2026','Y','Y','Y','Closed',''],
   [staff[0].code,REF,'2026-06-01','2026','Y','N','Y','Active',NOTE],
   [staff[1].code,'IR-FICT-0003','2026-07-01','2026','Y','N','N','Active',''],
  ]);
  expect(await code(previewRewardErCaseUpload(ceo.ctx,file))).toBe('forbidden');
  const preview=await previewRewardErCaseUpload(erc.ctx,file);
  expect(preview.problem).toBeNull();
  expect(preview.rows.map(r=>[r.line,r.outcome,r.reason])).toEqual([[2,'add',null],[3,'rejected','employee'],[4,'rejected','effects'],[5,'rejected','date'],
   [6,'rejected','closeUnknown'],[7,'unchanged',null],[8,'rejected','duplicate']]);
  expect(preview.counts).toEqual({add:1,update:0,unchanged:1,rejected:5});
  expect(await code(applyRewardErCaseUpload(erc.ctx,{token:preview.token,reason:'Fictional upload from the ER register',fileName:'cases.csv'},file.replace('IR-FICT-0003','IR-FICT-0033')))).toBe('token');
  // Save admits a background job (bulk-job kernel); nothing is written until the worker applies its chunks.
  const admitted=await applyRewardErCaseUpload(erc.ctx,{token:preview.token,reason:'Fictional upload from the ER register',fileName:'cases.csv'},file);
  expect(admitted.existing).toBe(false);
  expect(await effects(staff[1])).toBeNull();
  const job=await runJob(admitted.jobId);
  expect(job.state).toBe('completed');
  expect(job.result).toEqual({added:1,updated:0,rejected:5,failed:0});
  // The upload's one change-log row carries the job as its item; a repeated finalize cannot add a second.
  const logged=await owner.db.execute<{item_id:string;changed_count:number}>(sql`select item_id::text,changed_count from reward_config_change where tenant_id=${b.tenantId}::uuid and area='er_case' and action='uploaded'`);
  expect(logged).toEqual([{item_id:admitted.jobId,changed_count:1}]);
  // The tab shows the viewer's latest upload and its outcome.
  expect((await rewardErCases(erc.ctx,{year})).value!.upload).toMatchObject({id:admitted.jobId,state:'completed'});
  expect(REWARD_ER_CASE_UPLOAD_CHUNK).toBeLessThanOrEqual(200);
  expect(await effects(staff[1])).toEqual({promotion:true,bonus:false,increment:false});
  const uploaded=(await rewardErCases(gr.ctx,{year,query:'IR-FICT-0003'})).value!.rows;
  expect(uploaded.map(r=>[r.caseRef,r.source,r.promotion,r.bonus,r.increment])).toEqual([['IR-FICT-0003','upload',true,false,false]]);
 });
});

describe('5932fc04 tenant isolation',()=>{
 it('never shows or changes another tenant\'s cases',async()=>{
  const b2=await seedBase();await setModule(b2.tenantId,'rewards','active');
  const foreign=await actor('Fictional foreign ER contact',b2);await grant(foreign,'er_contact',b2);
  expect(await rewardErCaseAccess(foreign.ctx)).toBe(true);
  const theirs=(await rewardErCases(foreign.ctx,{year})).value!;
  expect(theirs.total).toBe(0);expect(JSON.stringify(theirs)).not.toContain('IR-FICT');
  expect(await rewardErCaseEmployees(foreign.ctx,staff[0].code)).toEqual([]);
  expect(await code(saveRewardErCase(foreign.ctx,caseInput(staff[0],{caseRef:'IR-FICT-FOREIGN'})))).toBe('invalid');
  const [ours]=(await rewardErCases(gr.ctx,{year,query:REF})).value!.rows;
  expect(await code(closeRewardErCase(foreign.ctx,{id:ours.id,revision:ours.revision,reason:'Fictional close from another tenant'}))).toBe('invalid');
  expect(await effects(staff[0])).toEqual({promotion:true,bonus:false,increment:true});
 });
});

describe('5932fc04 one-off backfill of Data check ER marks',()=>{
 const backfill=()=>owner.db.transaction(async tx=>{
  await tx.execute(sql`alter table reward_config_change no force row level security`);
  const [r]=await tx.execute<{value:{cases:number;closed:number;entries:number;inRoute:number}}>(sql`select app.reward_er_case_backfill() as value`);
  await tx.execute(sql`alter table reward_config_change force row level security`);
  return r.value;
 });
 it('turns each mark into one case with the agreed effects, projects it and runs only once',async()=>{
  const mark=(a:Actor,decision:'pending'|'out'|'in')=>owner.db.execute(sql`update reward_entry set facts=facts||jsonb_build_object('erCase',true,'erDecision',${decision}::text,'caseReason','Fictional reason recorded on the Data check')
   where employment_id=${a.employmentId}::uuid`);
  await mark(staff[3],'out');await mark(staff[4],'in');
  // Unit B is in the approval route for the backfill, so the operator's NOTICE counts it as a recalculated review.
  const route=(status:string)=>owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role=replica`);
   await tx.execute(sql`update reward_unit set status=${status} where id=${unitB}::uuid`);});
  await route('bg');
  const first=await backfill();
  await route('draft');
  // staff[0] (and staff[2], closed) already have their own cases; only the two new marks are brought in, and unit B
  // (both people) is the one review in the approval route whose figures change. Unit A is a draft.
  expect(first).toMatchObject({cases:2,closed:0,inRoute:1});
  const rows=await owner.db.execute<{employment_id:string;case_ref:string;source:string;status:string;revoke_promotion:boolean;revoke_bonus:boolean;revoke_increment:boolean;note:string|null}>(sql`
   select employment_id::text,case_ref,source,status,revoke_promotion,revoke_bonus,revoke_increment,note from reward_er_case where tenant_id=${b.tenantId}::uuid and source='data_check' order by case_ref,employment_id`);
  const by=new Map(rows.map(r=>[r.employment_id,r]));
  expect(by.get(staff[3].employmentId)).toMatchObject({case_ref:'DATA-CHECK-2026',status:'active',revoke_promotion:true,revoke_bonus:true,revoke_increment:true,note:'Fictional reason recorded on the Data check'});
  // "Goes ahead" with ER cases kept out of the bonus run (the default policy): the bonus effect only.
  expect(by.get(staff[4].employmentId)).toMatchObject({status:'active',revoke_promotion:false,revoke_bonus:true,revoke_increment:false});
  expect(await effects(staff[3])).toEqual({promotion:true,bonus:true,increment:true});
  expect(await effects(staff[4])).toEqual({promotion:false,bonus:true,increment:false});
  const row=(await getRewardUnit(gr.ctx,unitB)).rows.find(r=>r.source.employmentId===staff[4].employmentId)!;
  expect([row.incrementEligible,row.bonusReason]).toEqual([true,'IR / ER case']);
  const log=await owner.db.execute<{action:string;actor_kind:string;changed_count:number}>(sql`select action,actor_kind,changed_count from reward_config_change where tenant_id=${b.tenantId}::uuid and area='er_case' and action='imported'`);
  expect(log).toEqual([{action:'imported',actor_kind:'system',changed_count:2}]);
  expect(await backfill()).toMatchObject({cases:0,closed:0,inRoute:0});
  expect((await owner.db.execute(sql`select 1 from reward_er_case where tenant_id=${b.tenantId}::uuid and source='data_check'`)).length).toBe(2);
 });
});

describe('8490 a voided employment is not a current employee for a case',()=>{
 it('lists no voided person in the picker and refuses a new case for one',async()=>{
  const reverted=await actor('Fictional Reverted Import');
  expect((await rewardErCaseEmployees(erc.ctx,reverted.code)).map(p=>p.employmentId)).toEqual([reverted.employmentId]);
  // As an employee-import revert does it: final, with the employee code moved aside.
  await owner.db.execute(sql`update employment set voided_at=now(),voided_by=${b.adminUserId}::uuid,void_reason='Fictional reverted import',
   voided_import_attempt_id=${randomUUID()}::uuid,voided_employee_code=employee_code,employee_code=null where id=${reverted.employmentId}::uuid`);
  expect(await rewardErCaseEmployees(erc.ctx,'Fictional Reverted')).toEqual([]);
  expect(await code(saveRewardErCase(erc.ctx,{...caseInput(reverted),caseRef:'IR-FICT-VOID'}))).toBe('invalid');
  expect((await owner.db.execute(sql`select 1 from reward_er_case where employment_id=${reverted.employmentId}::uuid`)).length).toBe(0);
 });
});
