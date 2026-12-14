import {createApprovedRewardUnit} from './rewards-setup-fixture';
import {randomUUID} from 'node:crypto';
import {beforeAll,beforeEach,afterAll,describe,it,expect} from 'vitest';
import {and,eq,sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {todayInKualaLumpur} from '../lib/hr-date';
import {createRewardUnit,getRewardConfiguration,previewRewardAccessChange,saveRewardAccessChange,previewRewardAccessBatch,saveRewardAccessBatch,decideRewardAccessRequest,rewardAccessRequests,rewardAccessAdministration,rewardAccessCompanies} from '../packs/rewards/service';
import {migrateRewardMembershipFixture,establishRewardMembership} from './rewards-shared-policy-fixture';
import {owner,resetDb,seedBase,setModule,entitledCtx,createAppUser,closeAll,type Base} from './harness';
import {keepCarriedRewardsAdmin} from './helpers/rewards-owner';
let b:Base,admin:SessionContext,unitId:string,bu:string;
const today=todayInKualaLumpur(),year=Number(today.slice(0,4)),reason='Reviewed fictional access request';
beforeAll(migrateRewardMembershipFixture);afterAll(closeAll);
async function user(name:string,role:'employee'|'hr_admin'|'super_admin'='employee'){
 const [p]=await owner.db.insert(s.person).values({tenantId:b.tenantId,fullName:name,primaryEmail:randomUUID()+'@rewards.test'}).returning();
 const id=await createAppUser(b.tenantId,p.id,role);const ctx={...admin,userId:id,personId:p.id,roles:[role],grants:[{role,companyId:null}]} satisfies SessionContext;
 // 6b85f06a (9010): an administrator acts through the HR Admin (Rewards) grant the carry-over keeps for them.
 await keepCarriedRewardsAdmin(ctx);return ctx;
}
async function seat(ctx:SessionContext,role:'gr'|'ctro'|'bg'|'pbp',unit=unitId){await owner.db.insert(s.rewardMember).values({tenantId:b.tenantId,unitId:unit,userId:ctx.userId!,role});}
async function revision(id=unitId){return (await getRewardConfiguration(admin,id)).unit.revision;}
async function change(ctx:SessionContext,target:SessionContext,role:'gr'|'ctro'|'pbp'='pbp'){
 const input={unitId,revision:await revision(),before:null,after:{userId:target.userId!,role},reason};
 const preview=await previewRewardAccessChange(ctx,input);return {input,preview,save:()=>saveRewardAccessChange(ctx,input,preview.digest)};
}
/** Board 6b85f06a (9010, approved plan: Group Rewards, HR Admin (Rewards) and CTRO change access with no second-person
 *  approval): a kept system administrator is HR Admin (Rewards) and exempt, so their request no longer waits. A request
 *  still waits when a Company CEO nominates their dated proxy or a PBP changes their own seat (the mixed batch below saves
 *  one through the service). The independence, lapse and barrier rules are exercised on such a waiting request: the
 *  change is previewed through the service as the requester, then stored by the owner writer every waiting request uses
 *  (app.reward_access_request_prepare, the first half of app.reward_access_request_create), without the exempt apply. */
async function waiting(ctx:SessionContext,target:SessionContext,role:'gr'|'ctro'|'pbp'='pbp'){
 const {input}=await change(ctx,target,role),{reason:why,...one}=input;
 const [row]=await owner.withTenant(ctx,tx=>tx.execute<{id:string}>(sql`select app.reward_access_request_prepare(${JSON.stringify([one])}::jsonb,${why}) as id`));
 return {requestId:row.id,pending:true};
}
beforeEach(async()=>{
 await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');admin=await entitledCtx(b);
 const [unit]=await owner.db.insert(s.businessUnit).values({tenantId:b.tenantId,companyId:b.companyId,code:'EXEMPT',name:'Fictional exemption scope'}).returning();bu=unit.id;
 await establishRewardMembership(admin,{tenantId:b.tenantId,companyId:b.companyId,businessUnitId:bu,departmentId:b.deptA,year});
 unitId=await createApprovedRewardUnit(admin,{name:'Exemption fixture',companyId:b.companyId,businessUnitId:bu,year,snapshotDate:today});
});
describe('Rewards authoritative immediate application and GR decisions',()=>{
 it.each(['gr','ctro','hr_admin'] as const)('applies %s immediately from current native authority, with no fabricated checker',async role=>{
  const actor=await user('Fictional access owner',role==='hr_admin'?'hr_admin':'employee'),target=await user('Fictional view recipient');
  if(role!=='hr_admin')await seat(actor,role);
  expect((await rewardAccessCompanies(actor)).map(c=>c.id)).toContain(b.companyId);
  expect((await rewardAccessAdministration(actor,[b.companyId])).reviews.map(r=>r.id)).toContain(unitId);
  const p=await change(actor,target);expect(p.preview.pending).toBe(false);
  const result=await p.save();expect(result).toMatchObject({pending:false,status:'applied_no_second_approval'});
  const [q]=await owner.db.select().from(s.rewardAccessRequest).where(eq(s.rewardAccessRequest.id,result.requestId));
  expect(q).toMatchObject({requestedBy:actor.userId,decidedBy:null,requestReason:reason,status:'applied_no_second_approval',exemptionBasis:{[unitId]:role}});
  expect(q.decidedAt).not.toBeNull();
  const members=await owner.db.select().from(s.rewardMember).where(and(eq(s.rewardMember.unitId,unitId),eq(s.rewardMember.userId,target.userId!)));expect(members).toHaveLength(1);
  await expect(decideRewardAccessRequest(actor,result.requestId,true)).rejects.toMatchObject({code:'changed'});
 });
 it('gives a Security Center system administrator no Rewards authority until kept, applies a kept one at once, and admits only independent current GR to decide',async()=>{
  // 6b85f06a (9010): the Security Center role alone opens nothing; the carry-over keeps a system administrator as HR
  // Admin (Rewards), an exempt access owner (before 9010 a system administrator's request waited for Group Rewards).
  const [unkeptPerson]=await owner.db.insert(s.person).values({tenantId:b.tenantId,fullName:'Unkept system administrator',primaryEmail:randomUUID()+'@rewards.test'}).returning();
  const unkept={...admin,userId:await createAppUser(b.tenantId,unkeptPerson.id,'super_admin'),personId:unkeptPerson.id,roles:['super_admin'],grants:[{role:'super_admin',companyId:null}]} satisfies SessionContext;
  const requester=await user('Kept company administrator','super_admin'),hr=await user('HR administrator','hr_admin'),ctro=await user('CTRO reviewer'),gr=await user('GR checker'),applied=await user('Recipient applied at once'),target=await user('Recipient');
  await expect(change(unkept,applied)).rejects.toThrow();
  const direct=await change(requester,applied);expect(direct.preview.pending).toBe(false);expect(await direct.save()).toMatchObject({pending:false,status:'applied_no_second_approval'});
  expect((await owner.db.select().from(s.rewardMember).where(eq(s.rewardMember.userId,applied.userId!)))).toHaveLength(1);
  await seat(ctro,'ctro');await seat(gr,'gr');
  const result=await waiting(requester,target);
  expect((await owner.db.select().from(s.rewardMember).where(eq(s.rewardMember.userId,target.userId!)))).toHaveLength(0);
  for(const actor of [requester,hr,ctro]){expect((await rewardAccessRequests(actor)).find(q=>q.id===result.requestId)?.canDecide).toBe(false);await expect(decideRewardAccessRequest(actor,result.requestId,true)).rejects.toMatchObject({code:'checker'});}
  expect((await rewardAccessRequests(gr)).find(q=>q.id===result.requestId)?.canDecide).toBe(true);
  const attempts=await Promise.allSettled([decideRewardAccessRequest(gr,result.requestId,true,'Reviewed terms and scope'),decideRewardAccessRequest(gr,result.requestId,true,'Reviewed terms and scope')]);
  expect(attempts.filter(a=>a.status==='fulfilled')).toHaveLength(1);
  const [q]=await owner.db.select().from(s.rewardAccessRequest).where(eq(s.rewardAccessRequest.id,result.requestId));expect(q).toMatchObject({status:'approved',decidedBy:gr.userId});
 });
 it('keeps person-level independence across alternate requester and affected-person logins',async()=>{
  const requester=await user('Requester with another login','super_admin'),target=await user('Affected person with another login'),independent=await user('Actually independent GR');
  const requesterAlternate={...requester,userId:await createAppUser(b.tenantId,requester.personId!,'employee'),roles:['employee'],grants:[{role:'employee',companyId:null}]} satisfies SessionContext;
  const affectedAlternate={...target,userId:await createAppUser(b.tenantId,target.personId!,'employee')} satisfies SessionContext;
  for(const actor of [requesterAlternate,affectedAlternate,independent])await seat(actor,'gr');
  const pending=await waiting(requester,target);
  for(const actor of [requesterAlternate,affectedAlternate]){
   expect((await rewardAccessRequests(actor)).find(q=>q.id===pending.requestId)?.canDecide).toBe(false);
   await expect(decideRewardAccessRequest(actor,pending.requestId,true,'Alternate account must not approve')).rejects.toMatchObject({code:'checker'});
   await expect(withTenant(actor,tx=>tx.execute(sql`select app.reward_access_request_decide(${pending.requestId}::uuid,true,'Alternate account direct native refusal')`))).rejects.toThrow();
  }
  expect((await owner.db.select().from(s.rewardAccessRequest).where(eq(s.rewardAccessRequest.id,pending.requestId)))[0].status).toBe('pending');
  await decideRewardAccessRequest(independent,pending.requestId,true,'Different person independently reviewed');
  expect((await owner.db.select().from(s.rewardAccessRequest).where(eq(s.rewardAccessRequest.id,pending.requestId)))[0]).toMatchObject({status:'approved',decidedBy:independent.userId});
 });
 it('decides ahead of a legacy archival waiting at the canonical barrier without acquiring its account tuple',async()=>{
  const requester=await user('Waiting requester','super_admin'),target=await user('Pending recipient'),checker=await user('Independent live GR');await seat(checker,'gr');
  const pending=await waiting(requester,target);
  let unlock!:()=>void,ready!:(pid:number)=>void;const held=new Promise<void>(resolve=>{unlock=resolve;}),started=new Promise<number>(resolve=>{ready=resolve;});
  const decision=withTenant(checker,async tx=>{await tx.execute(sql`select app.access_configuration_write_lock()`);const [backend]=await tx.execute<{pid:number}>(sql`select pg_backend_pid() as pid`);ready(backend.pid);await held;const [r]=await tx.execute<{status:string}>(sql`select app.reward_access_request_decide(${pending.requestId}::uuid,true,'Independently checked before archival') as status`);return r.status;}).then(value=>({ok:true as const,value}),error=>({ok:false as const,error}));
  let archival:Promise<{ok:boolean;error?:unknown}>|undefined;
  try{
   const blocker=await started;
   // 5003: only an owner or maintenance session still waits at the barrier (app.access_lock_legacy_writer); a
   // request session is refused as busy at once instead of queueing, so the waiting archival is an owner's.
   archival=owner.db.execute(sql`update app_user set archived_at=now() where tenant_id=${b.tenantId}::uuid and id=${target.userId}::uuid`).then(()=>({ok:true}),error=>({ok:false,error}));
   let blocked=false;const deadline=Date.now()+3000;
   while(Date.now()<deadline){const [wait]=await owner.db.execute<{blocked:boolean}>(sql`select exists(select 1 from pg_locks l where l.locktype='advisory' and not l.granted and ${blocker}::integer=any(pg_blocking_pids(l.pid))) as blocked`);if(wait.blocked){blocked=true;break;}await new Promise(resolve=>setTimeout(resolve,10));}
   expect(blocked).toBe(true);unlock();
   expect(await decision).toEqual({ok:true,value:'approved'});expect(await archival).toEqual({ok:true});
   const [state]=await withTenant(checker,tx=>tx.execute<{eligible:boolean}>(sql`select app.reward_member_eligible(id) as eligible from reward_member where tenant_id=${b.tenantId}::uuid and unit_id=${unitId}::uuid and user_id=${target.userId}::uuid`));expect(state.eligible).toBe(false);
  }finally{unlock();await decision;if(archival)await archival;}
 });
 it('cannot acquire its own exemption through a pending grant and preserves existing pending rows after the role changes',async()=>{
  const requester=await user('Kept administrator','super_admin'),gr=await user('Independent Group Rewards');await seat(gr,'gr');
  // 5785648f: Group Rewards is whole-group only, so the self-widening request asks for CTRO on the review.
  // 60f1fdcd: an exempt access owner cannot widen their own access at once; a waiting one cannot approve it either.
  await expect((await change(requester,requester,'ctro')).save()).rejects.toMatchObject({code:'self'});
  const pending=await waiting(requester,requester,'ctro');
  await expect(decideRewardAccessRequest(requester,pending.requestId,true)).rejects.toMatchObject({code:'checker'});
  const target=await user('Another recipient'),stale=await waiting(requester,target);
  await seat(requester,'ctro');
  expect((await rewardAccessRequests(requester)).find(q=>q.id===stale.requestId)?.status).toBe('lapsed');
  await expect(decideRewardAccessRequest(requester,stale.requestId,true)).rejects.toMatchObject({code:'changed'});
 });
 it('keeps a mixed-scope batch wholly pending and prevents a GR holder approving changes to themselves',async()=>{
  const actor=await user('Mixed authority requester'),checker=await user('All-scope GR'),target=await user('View recipient');
  const [otherCompany]=await owner.db.insert(s.company).values({tenantId:b.tenantId,legalName:'Other mixed-authority company'}).returning();
  const [unit]=await owner.db.insert(s.businessUnit).values({tenantId:b.tenantId,companyId:otherCompany.id,code:'OTHER',name:'Other review'}).returning();
  await establishRewardMembership(admin,{tenantId:b.tenantId,companyId:otherCompany.id,businessUnitId:unit.id,year});
  const second=await createApprovedRewardUnit(admin,{name:'Second scope',companyId:otherCompany.id,businessUnitId:unit.id,year,snapshotDate:today});
  await seat(actor,'gr');await seat(actor,'pbp',second);await seat(checker,'gr');await seat(checker,'gr',second);
  const input={changes:[{unitId,revision:await revision(),before:null,after:{userId:target.userId!,role:'pbp' as const}},{unitId:second,revision:await revision(second),before:{userId:actor.userId!,role:'pbp' as const},after:null}],reason};
  const preview=await previewRewardAccessBatch(actor,input);expect(preview.pending).toBe(true);const pending=await saveRewardAccessBatch(actor,input,preview.digest);expect(pending.pending).toBe(true);
  expect(await owner.db.select().from(s.rewardMember).where(eq(s.rewardMember.userId,target.userId!))).toHaveLength(0);
  expect((await owner.db.select().from(s.rewardMember).where(and(eq(s.rewardMember.unitId,second),eq(s.rewardMember.userId,actor.userId!))))).toHaveLength(1);
  await expect(decideRewardAccessRequest(actor,pending.requestId!,true)).rejects.toMatchObject({code:'checker'});
  await decideRewardAccessRequest(checker,pending.requestId!,true);
  expect(await owner.db.select().from(s.rewardMember).where(eq(s.rewardMember.userId,target.userId!))).toHaveLength(1);
 });
 it('refuses expired/archived roles, unreasoned SQL and direct mutation; invalidates previews when role authority changes',async()=>{
  const gr=await user('Former GR'),target=await user('Recipient');await seat(gr,'gr');
  const p=await change(gr,target);
  await owner.db.update(s.rewardMember).set({validTo:'2000-01-01',validFrom:'1999-01-01'}).where(and(eq(s.rewardMember.unitId,unitId),eq(s.rewardMember.userId,gr.userId!)));
  await expect(p.save()).rejects.toThrow();
  await expect(withTenant(gr,tx=>tx.execute(sql`select app.reward_access_request_create(${JSON.stringify([p.input])}::jsonb)`))).rejects.toThrow();
  await expect(withTenant(admin,tx=>tx.insert(s.rewardMember).values({tenantId:b.tenantId,unitId,userId:target.userId!,role:'pbp'}))).rejects.toThrow();
  await expect(withTenant(admin,tx=>tx.execute(sql`select app.reward_access_request_apply(${randomUUID()}::uuid,true,'Forged bypass attempt',true)`))).rejects.toThrow();
  await expect(saveRewardAccessChange(admin,{unitId,revision:await revision(),before:null,after:{userId:target.userId!,role:'pbp'}},'a'.repeat(64))).rejects.toThrow();
 });
 it('refuses last-GR loss and locked reviews and records rejection without granting access',async()=>{
  const target=await user('Recipient'),requester=await user('Waiting administrator','super_admin'),gr=await user('GR checker');
  // 5785648f: a whole-group Group Rewards would cover the review; without one the old per-review seat must stay.
  // df0567ea: the last current Group Rewards cannot be switched off (8120 guard), so the fixture removes the grants.
  await owner.db.execute(sql`delete from reward_group_role_grant where tenant_id=${b.tenantId}::uuid and role='gr'`);
  const remove={unitId,revision:await revision(),before:{userId:admin.userId!,role:'gr' as const},after:null,reason};await expect(previewRewardAccessChange(admin,remove)).rejects.toMatchObject({code:'lastGr'});
  await seat(gr,'gr');const pending=await waiting(requester,target);
  await expect(decideRewardAccessRequest(gr,pending.requestId,false,'tiny')).rejects.toMatchObject({code:'reason'});
  await decideRewardAccessRequest(gr,pending.requestId,false,'Not the approved reviewer');
  expect((await rewardAccessRequests(requester)).find(q=>q.id===pending.requestId)).toMatchObject({status:'rejected',reason:'Not the approved reviewer'});
  expect(await owner.db.select().from(s.rewardMember).where(eq(s.rewardMember.userId,target.userId!))).toHaveLength(0);
  await owner.db.update(s.rewardUnit).set({status:'bg'}).where(eq(s.rewardUnit.id,unitId));await expect(change(admin,target)).rejects.toMatchObject({code:'locked'});
 });
});
