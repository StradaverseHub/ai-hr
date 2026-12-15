/** Board b47378d2 against the database (migrations 8100 and 8110, packs/rewards/access-users.ts), on the v42 fixture
 * (test/helpers/reward-desk-v42-fixture.ts: companies A-D, one review each in one cycle; A draft, B with the BU CEO,
 * C approved, D with Group Rewards). Fictional data only. It proves:
 *  - Organisation & route owns the Company CEO / BU CEO: naming one projects their access onto the cycle's open reviews
 *    (never an approved one), through employment, person and the person's single sign-in (several sign-ins or none, or
 *    an email twin, is a gap); clearing removes it; Access writers can never change a projected row;
 *  - scope grants (PBP, Payroll, BU CEO proxy): whole group or companies, projected the same way, one Activity row per
 *    change, extra pages saved with them; the self rule; an HR Admin only for their companies; whole group needs full
 *    set-up rights; a proxy covers the BU CEO named in Organisation & route; the last-holder guard ("Add a replacement
 *    first") and the replacement that lifts it;
 *  - a review added to the cycle later receives the cycle's access in its creating transaction;
 *  - the nightly leaver sweep turns a leaver's grant Inactive, keeps it and its history, and removes the access;
 *  - the backfill is a separate step: a dry run writes nothing; applying writes grants and records conflicts; a rerun
 *    has nothing left to write;
 *  - tenant isolation: the new table is closed to the application role and the reads return nothing for another
 *    tenant's cycle. */
import {randomUUID} from 'node:crypto';
import {and,eq,sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {setRewardOrgSeat} from '../packs/rewards/organisation';
import {previewRewardAccessChange} from '../packs/rewards/service';
import {RewardAccessUserError,rewardAccessScopeRows,saveRewardAccessUser} from '../packs/rewards/access-users';
import {sweepRewardAccessLeavers} from '../packs/rewards/access-leaver-sweep';
import {todayInKualaLumpur} from '../lib/hr-date';
import {closeAll,createAppUser,entitledCtx,owner,seedBase,setModule} from './harness';
import {buildRewardDeskV42Fixture,type RewardDeskFixture} from './helpers/reward-desk-v42-fixture';
import {defaultPolicy} from '../packs/rewards/model';
import {keepCarriedRewardsAdmin} from './helpers/rewards-owner';

let f:RewardDeskFixture,gr:SessionContext,cycleId:string;
const today=todayInKualaLumpur(),year=Number(today.slice(0,4));
const rows=(unitId:string)=>owner.db.execute<{user_id:string;role:string;source:string;covers_user_id:string|null}>(sql`
 select user_id,role,source,covers_user_id from reward_member where unit_id=${unitId}::uuid order by role,user_id`);
const projected=async(unitId:string,userId:string)=>(await rows(unitId)).filter(r=>r.user_id===userId&&r.source!=='access');
async function staffOf(companyId:string){
 return owner.db.execute<{employment_id:string;person_id:string;name:string}>(sql`select e.id as employment_id,e.person_id,p.full_name as name from employment e
  join person p on p.id=e.person_id where e.tenant_id=${f.b.tenantId}::uuid and e.company_id=${companyId}::uuid and p.full_name like 'Fictional Home Employee%' order by p.full_name`);
}
async function employee(name:string,companyId=f.units.A.companyId){
 const [dept]=await owner.db.select({id:schema.department.id}).from(schema.department).where(eq(schema.department.companyId,companyId)).limit(1);
 const h=await hireEmployee(f.admin,{person:{fullName:name,primaryEmail:`${randomUUID()}@scope-grants.test`},companyId,departmentId:dept.id,employmentType:'full_time',hiredOn:`${year-1}-01-01`});
 const userId=await createAppUser(f.b.tenantId,h.personId,'employee');
 return {userId,personId:h.personId,employmentId:h.employmentId,ctx:{...f.admin,userId,personId:h.personId,roles:['employee'],grants:[{role:'employee' as const,companyId:null}]} as SessionContext};
}
const scopeInput=(over:Record<string,unknown>)=>({kind:'scope',id:null,revision:0,cycleId,coversUserId:null,wholeGroup:false,companyIds:[],unitIds:[],validFrom:today,validTo:null,
 status:'active',reason:'Fictional access set for the review cycle',extraPages:[],...over});
async function code(work:Promise<unknown>){const e=await work.then(()=>null,(x:unknown)=>x);expect(e).toBeInstanceOf(RewardAccessUserError);return (e as RewardAccessUserError).code;}

beforeAll(async()=>{
 f=await buildRewardDeskV42Fixture();gr=f.admin;
 const [unit]=await owner.db.select({cycleId:schema.rewardUnit.cycleId}).from(schema.rewardUnit).where(eq(schema.rewardUnit.id,f.units.A.id));cycleId=unit.cycleId;
},300_000);
afterAll(async()=>{await closeAll();});

describe('Organisation & route projection',()=>{
 it('projects a named Company CEO onto open reviews only, through their single sign-in, and removes it when cleared',async()=>{
  const [b0]=await staffOf(f.units.B.companyId);
  const login=await createAppUser(f.b.tenantId,b0.person_id,'employee');
  for(const key of ['B','C'] as const)await setRewardOrgSeat(gr,{cycleId,seat:'bu',scopeId:f.units[key].companyId,employmentId:(await staffOf(f.units[key].companyId))[0].employment_id});
  expect(await projected(f.units.B.id,login)).toEqual([{user_id:login,role:'bu',source:'org_route',covers_user_id:null}]);
  // Company C's review is approved: it keeps the people who acted on it.
  const [c0]=await staffOf(f.units.C.companyId);
  expect((await rows(f.units.C.id)).some(r=>r.source==='org_route')).toBe(false);void c0;
  await setRewardOrgSeat(gr,{cycleId,seat:'bu',scopeId:f.units.B.companyId,employmentId:null});
  expect(await projected(f.units.B.id,login)).toEqual([]);
 },60_000);
 it('treats several sign-ins, no sign-in and an email twin as a gap, never a guess',async()=>{
  const staff=await staffOf(f.units.A.companyId);
  const two=[await createAppUser(f.b.tenantId,staff[1].person_id,'employee'),await createAppUser(f.b.tenantId,staff[1].person_id,'employee')];
  await setRewardOrgSeat(gr,{cycleId,seat:'bu',scopeId:f.units.A.companyId,employmentId:staff[1].employment_id});
  for(const id of two)expect(await projected(f.units.A.id,id)).toEqual([]);
  // A person without a sign-in whose email another person's login shares.
  const [p]=await owner.db.select({email:schema.person.primaryEmail}).from(schema.person).where(eq(schema.person.id,staff[0].person_id));
  const [twin]=await owner.db.insert(schema.person).values({tenantId:f.b.tenantId,fullName:'Fictional email twin',primaryEmail:p.email}).returning();
  const twinLogin=await createAppUser(f.b.tenantId,twin.id,'employee');
  await setRewardOrgSeat(gr,{cycleId,seat:'bu',scopeId:f.units.A.companyId,employmentId:staff[0].employment_id});
  expect(await projected(f.units.A.id,twinLogin)).toEqual([]);
  expect((await rows(f.units.A.id)).filter(r=>r.source==='org_route')).toEqual([]);
  await setRewardOrgSeat(gr,{cycleId,seat:'bu',scopeId:f.units.A.companyId,employmentId:null});
 },60_000);
 it('keeps Access writers off projected rows',async()=>{
  // The PBP persona is employee A2 with their own sign-in; named BU CEO of BU A they hold it on the draft review A.
  const pbp=f.who.pbp;
  const [job]=await owner.db.select({id:schema.employment.id}).from(schema.employment).where(eq(schema.employment.personId,pbp.personId!));
  await setRewardOrgSeat(gr,{cycleId,seat:'bg',scopeId:f.units.A.businessUnitId,employmentId:job.id});
  expect(await projected(f.units.A.id,pbp.userId!)).toEqual([{user_id:pbp.userId,role:'bg',source:'org_route',covers_user_id:null}]);
  const [unit]=await owner.db.select({revision:schema.rewardUnit.revision}).from(schema.rewardUnit).where(eq(schema.rewardUnit.id,f.units.A.id));
  await expect(previewRewardAccessChange(gr,{unitId:f.units.A.id,revision:unit.revision,before:{userId:pbp.userId!,role:'bg'},after:null,reason:'Fictional attempt to remove'}))
   .rejects.toMatchObject({code:'managedElsewhere'});
  const guarded={cause:{message:expect.stringMatching(/managed-elsewhere/)}};
  await expect(owner.db.execute(sql`update reward_member set valid_to=current_date where unit_id=${f.units.A.id}::uuid and source='org_route'`)).rejects.toMatchObject(guarded);
  await expect(owner.db.execute(sql`insert into reward_member(tenant_id,unit_id,user_id,role,source) values(${f.b.tenantId}::uuid,${f.units.B.id}::uuid,${pbp.userId}::uuid,'bu','org_route')`)).rejects.toMatchObject(guarded);
 },60_000);
});

describe('scope grants',()=>{
 let payroll:Awaited<ReturnType<typeof employee>>,grantId:string;
 it('grants Payroll for the whole group onto every open review, records Activity, and revokes it',async()=>{
  payroll=await employee('Fictional whole-group Payroll');
  const before=Number((await owner.db.execute<{n:number}>(sql`select count(*)::int as n from reward_config_change where tenant_id=${f.b.tenantId}::uuid and area='access'`))[0].n);
  const saved=await saveRewardAccessUser(gr,scopeInput({userId:payroll.userId,role:'payroll',wholeGroup:true}));
  grantId=(saved as {id?:string}).id!;
  for(const key of ['A','B','D'] as const)expect(await projected(f.units[key].id,payroll.userId)).toEqual([{user_id:payroll.userId,role:'payroll',source:'scope_grant',covers_user_id:null}]);
  expect(await projected(f.units.C.id,payroll.userId)).toEqual([]);
  const log=await owner.db.execute<{action:string;item_id:string}>(sql`select action,item_id from reward_config_change where tenant_id=${f.b.tenantId}::uuid and area='access' order by at desc limit 1`);
  expect(log).toEqual([{action:'scope-granted',item_id:grantId}]);
  expect(Number((await owner.db.execute<{n:number}>(sql`select count(*)::int as n from reward_config_change where tenant_id=${f.b.tenantId}::uuid and area='access'`))[0].n)).toBe(before+1);
  const scope=await rewardAccessScopeRows(gr,cycleId);
  expect(scope.grants.find(g=>g.id===grantId)).toMatchObject({role:'payroll',wholeGroup:true,status:'active',revision:1,eligible:true});
 },60_000);
 it('refuses the last Payroll of a review ("Add a replacement first") until a replacement is added',async()=>{
  // Review D keeps only the whole-group grant as its Payroll once the old per-review seat is gone.
  await owner.db.execute(sql`delete from reward_member where unit_id=${f.units.D.id}::uuid and role='payroll' and source='access'`);
  const revoke=(revision:number)=>saveRewardAccessUser(gr,scopeInput({id:grantId,revision,userId:payroll.userId,role:'payroll',wholeGroup:true,status:'revoked'}));
  expect(await code(revoke(1))).toBe('lastHolder');
  expect(await projected(f.units.D.id,payroll.userId)).toHaveLength(1);
  const replacement=await employee('Fictional replacement Payroll');
  await saveRewardAccessUser(gr,scopeInput({userId:replacement.userId,role:'payroll',companyIds:[f.units.D.companyId]}));
  await revoke(1);
  expect(await projected(f.units.D.id,payroll.userId)).toEqual([]);
  expect((await rewardAccessScopeRows(gr,cycleId)).grants.find(g=>g.id===grantId)).toMatchObject({status:'revoked',revision:2});
 },60_000);
 it('refuses one\'s own access, whole-group scope without full rights and companies an HR Admin does not manage',async()=>{
  expect(await code(saveRewardAccessUser(gr,scopeInput({userId:gr.userId,role:'pbp',companyIds:[f.units.A.companyId]})))).toBe('self');
  const hr=await employee('Fictional company B HR Admin',f.units.B.companyId);
  await owner.db.insert(schema.roleAssignment).values({tenantId:f.b.tenantId,appUserId:hr.userId,companyId:f.units.B.companyId,role:'hr_admin'});
  const hrCtx:SessionContext={...hr.ctx,roles:['employee','hr_admin'],grants:[{role:'employee',companyId:null},{role:'hr_admin',companyId:f.units.B.companyId}]};
  // Board 6b85f06a (9010): the company HR Admin acts as the HR Admin (Rewards) for company B that the carry-over keeps.
  await keepCarriedRewardsAdmin(hrCtx);
  const pbp=await employee('Fictional PBP partner');
  expect(await code(saveRewardAccessUser(hrCtx,scopeInput({userId:pbp.userId,role:'pbp',companyIds:[f.units.A.companyId]})))).toBe('forbidden');
  expect(await code(saveRewardAccessUser(hrCtx,scopeInput({userId:pbp.userId,role:'pbp',wholeGroup:true})))).toBe('forbidden');
  await saveRewardAccessUser(hrCtx,scopeInput({userId:pbp.userId,role:'pbp',companyIds:[f.units.B.companyId]}));
  expect(await projected(f.units.B.id,pbp.userId)).toEqual([{user_id:pbp.userId,role:'pbp',source:'scope_grant',covers_user_id:null}]);
 },60_000);
 it('saves a BU CEO proxy only for the BU CEO named in Organisation & route, with its end date, and extra pages',async()=>{
  const proxy=await employee('Fictional BU CEO proxy');
  const buCeo=f.who.pbp.userId!; // named BU CEO of BU A above
  expect(await code(saveRewardAccessUser(gr,scopeInput({userId:proxy.userId,role:'proxy',coversUserId:f.who.ctro.userId,unitIds:[f.units.A.businessUnitId],validTo:`${year+1}-01-31`})))).toBe('proxy');
  await saveRewardAccessUser(gr,scopeInput({userId:proxy.userId,role:'proxy',coversUserId:buCeo,unitIds:[f.units.A.businessUnitId],validTo:`${year+1}-01-31`,extraPages:['analytics.view']}));
  expect(await projected(f.units.A.id,proxy.userId)).toEqual([{user_id:proxy.userId,role:'bg',source:'scope_grant',covers_user_id:buCeo}]);
  const pages=await owner.db.execute<{capability:string;active:boolean}>(sql`select capability,active from reward_page_grant where tenant_id=${f.b.tenantId}::uuid and user_id=${proxy.userId}::uuid and company_id=${f.units.A.companyId}::uuid`);
  expect(pages).toEqual([{capability:'analytics.view',active:true}]);
 },60_000);
 it('gives a review added to a cycle later the cycle\'s access in its creating transaction',async()=>{
  // A later cycle that already names company B's Company CEO (employee B0, who signs in) before any review exists.
  const [b0]=await staffOf(f.units.B.companyId);
  const [login]=await owner.db.select({id:schema.appUser.id}).from(schema.appUser).where(eq(schema.appUser.personId,b0.person_id));
  const [later]=await owner.db.insert(schema.rewardCycle).values({tenantId:f.b.tenantId,name:'Fictional later cycle',year:year+1,createdBy:gr.userId!}).returning();
  await owner.db.insert(schema.rewardOrgSeat).values({tenantId:f.b.tenantId,cycleId:later.id,seat:'bu',scopeId:f.units.B.companyId,employmentId:b0.employment_id,updatedBy:gr.userId!});
  const [unit]=await owner.withTenant(gr,tx=>tx.insert(schema.rewardUnit).values({tenantId:f.b.tenantId,createdBy:gr.userId!,cycleId:later.id,companyId:f.units.B.companyId,
   businessUnitId:f.units.B.businessUnitId,kind:'annual',policy:defaultPolicy(year+1),snapshotDate:today,policyGroupVersionId:null}).returning({id:schema.rewardUnit.id}));
  expect(await projected(unit.id,login.id)).toEqual([{user_id:login.id,role:'bu',source:'org_route',covers_user_id:null}]);
 },60_000);
 it('turns a leaver\'s grant Inactive in the nightly sweep, keeps it and removes their access',async()=>{
  const leaver=(await rewardAccessScopeRows(gr,cycleId)).grants.find(g=>g.name==='Fictional PBP partner')!;
  const [job]=await owner.db.select({id:schema.employment.id}).from(schema.employment).innerJoin(schema.appUser,eq(schema.appUser.personId,schema.employment.personId)).where(eq(schema.appUser.id,leaver.userId));
  await owner.db.update(schema.employment).set({terminatedOn:`${year-1}-12-31`}).where(eq(schema.employment.id,job.id));
  const result=await sweepRewardAccessLeavers({tenantId:f.b.tenantId,roles:['hr_admin']},owner.withTenant);
  expect(result.deactivated).toBe(1);
  expect(await projected(f.units.B.id,leaver.userId)).toEqual([]);
  expect((await rewardAccessScopeRows(gr,cycleId)).grants.find(g=>g.id===leaver.id)).toMatchObject({status:'inactive',revision:leaver.revision+1});
  const events=await owner.db.select().from(schema.domainEvent).where(and(eq(schema.domainEvent.aggregateId,leaver.userId),eq(schema.domainEvent.eventType,'reward-access.scope-grant.changed')));
  expect(events.some(e=>e.actorType==='system'&&(e.payload as {after:{status:string}}).after.status==='inactive')).toBe(true);
  // Idempotent.
  expect((await sweepRewardAccessLeavers({tenantId:f.b.tenantId,roles:['hr_admin']},owner.withTenant)).deactivated).toBe(0);
 },60_000);
});

describe('backfill and isolation',()=>{
 it('plans without writing, applies grants and conflicts, and has nothing left on a rerun',async()=>{
  const run=(apply:boolean)=>owner.withTenant({tenantId:f.b.tenantId,roles:['hr_admin']},async tx=>(await tx.execute<{plan:{orgSeats:unknown[];grants:{role:string;userId:string}[];conflicts:{kind:string;seat:string}[];grantsWritten?:number}}>(sql`
   select app.reward_access_backfill(${cycleId}::uuid,${gr.userId}::uuid,${apply}) as plan`))[0].plan);
  const grants=async()=>Number((await owner.db.execute<{n:number}>(sql`select count(*)::int as n from reward_scope_grant where tenant_id=${f.b.tenantId}::uuid`))[0].n);
  const before=await grants();
  const dry=await run(false);
  expect(await grants()).toBe(before);
  // The fixture's Company CEO and BU CEO personas have no employment: each scope is listed, nothing is guessed.
  expect(dry.conflicts.some(c=>c.kind==='no-employment')).toBe(true);
  expect(dry.conflicts.every(c=>['several-people','named-differently','no-employment'].includes(c.kind)&&['bu','bg'].includes(c.seat))).toBe(true);
  expect(dry.grants.some(g=>g.role==='payroll'&&g.userId===f.who.payroll.userId)).toBe(true);
  const applied=await run(true);
  expect(applied.grantsWritten).toBe(dry.grants.length);
  expect(await grants()).toBe(before+dry.grants.length);
  const conflicts=await owner.db.execute<{n:number}>(sql`select count(*)::int as n from reward_access_backfill_conflict where tenant_id=${f.b.tenantId}::uuid and cycle_id=${cycleId}::uuid`);
  expect(Number(conflicts[0].n)).toBe(applied.conflicts.length);
  expect((await rewardAccessScopeRows(gr,cycleId)).conflicts).toHaveLength(applied.conflicts.length);
  const rerun=await run(false);
  expect(rerun.grants).toEqual([]);expect(rerun.orgSeats).toEqual([]);
 },120_000);
 it('closes the new tables to the application role and returns nothing for another tenant\'s cycle',async()=>{
  for(const table of ['reward_scope_grant','reward_access_backfill_conflict'])
   await expect(withTenant(gr,tx=>tx.execute(sql.raw(`select * from ${table}`)))).rejects.toThrow();
  const other=await seedBase();await setModule(other.tenantId,'rewards','active');
  const foreign=await entitledCtx(other);
  expect(await rewardAccessScopeRows(foreign,cycleId)).toEqual({grants:[],org:[],conflicts:[]});
  await expect(withTenant(foreign,tx=>tx.execute(sql`select app.reward_access_leaver_sweep(10)`))).rejects.toThrow();
 },60_000);
});

// Last in the file: it removes review B's per-review Company CEO seat from the shared fixture.
describe('Organisation & route keeps a Company CEO on open reviews (b47378d2, 8120)',()=>{
 it('refuses clearing or changing the Company CEO when an open review would be left without one ("Add a replacement first")',async()=>{
  const B=f.units.B,[b0]=await staffOf(B.companyId);
  const [dept]=await owner.db.select({id:schema.department.id}).from(schema.department).where(eq(schema.department.companyId,B.companyId)).limit(1);
  const noLogin=await hireEmployee(f.admin,{person:{fullName:'Fictional Company CEO without a sign-in',primaryEmail:`${randomUUID()}@scope-grants.test`},companyId:B.companyId,
   departmentId:dept.id,employmentType:'full_time',hiredOn:`${year-1}-01-01`});
  // Review B's only Company CEO is the one Organisation & route names (the fixture's per-review seat is removed).
  await owner.db.execute(sql`delete from reward_member where unit_id=${B.id}::uuid and role='bu' and source='access'`);
  const login0=(await owner.db.select({id:schema.appUser.id}).from(schema.appUser).where(eq(schema.appUser.personId,b0.person_id)))[0]?.id
   ??await createAppUser(f.b.tenantId,b0.person_id,'employee');
  await setRewardOrgSeat(gr,{cycleId,seat:'bu',scopeId:B.companyId,employmentId:b0.employment_id});
  expect(await projected(B.id,login0)).toEqual([{user_id:login0,role:'bu',source:'org_route',covers_user_id:null}]);
  const refusal=async(work:Promise<unknown>)=>{const e=await work.then(()=>null,(x:unknown)=>x) as {code?:string;message?:string}|null;expect(e?.code).toBe('replacement');expect(e?.message).toBe('Add a replacement first.');};
  // Clearing, or naming someone without a single sign-in, would leave review B without a Company CEO: nothing changes.
  await refusal(setRewardOrgSeat(gr,{cycleId,seat:'bu',scopeId:B.companyId,employmentId:null}));
  await refusal(setRewardOrgSeat(gr,{cycleId,seat:'bu',scopeId:B.companyId,employmentId:noLogin.employmentId}));
  expect(await projected(B.id,login0)).toHaveLength(1);
  const [seat]=await owner.db.select({employmentId:schema.rewardOrgSeat.employmentId}).from(schema.rewardOrgSeat)
   .where(and(eq(schema.rewardOrgSeat.cycleId,cycleId),eq(schema.rewardOrgSeat.seat,'bu'),eq(schema.rewardOrgSeat.scopeId,B.companyId)));
  expect(seat.employmentId).toBe(b0.employment_id);
  // A replacement who signs in is accepted, and their access replaces the previous one.
  const replacement=await employee('Fictional replacement Company CEO',B.companyId),login1=replacement.userId;
  await setRewardOrgSeat(gr,{cycleId,seat:'bu',scopeId:B.companyId,employmentId:replacement.employmentId});
  expect(await projected(B.id,login1)).toEqual([{user_id:login1,role:'bu',source:'org_route',covers_user_id:null}]);
  expect(await projected(B.id,login0)).toEqual([]);
  // Company C's review is approved (not open): clearing its Company CEO is not blocked by this rule.
  await setRewardOrgSeat(gr,{cycleId,seat:'bu',scopeId:f.units.C.companyId,employmentId:null});
 },60_000);
});
