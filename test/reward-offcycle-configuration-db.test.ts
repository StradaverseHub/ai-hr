/** Board c0085e6b — Configuration › Eligibility & dates › Off-cycle against the database (migration 8140,
 * packs/rewards/offcycle-section.ts, packs/rewards/organisation.ts and the off-cycle set-up in packs/rewards/service.ts).
 * Fictional tenant data only.
 *
 * The fixture is written directly (owner, triggers off): a reward year with two companies' year-end reviews, A handed to
 * Payroll (posted, frozen remainder 943.40 a month) and B still with the Executive Chairman, and the year before with one
 * posted review. Seats: Company CEOs of A and B (an archived one on A too), the CTRO and the Executive Chairman as
 * whole-group roles, Group Rewards through a whole-group set-up grant; the CTRO also holds A's Company CEO seat. It proves:
 *  - the section reads in the page's one statement for Group Rewards and the CTRO (who may change it), the Executive
 *    Chairman (read-only) and nobody else; its balances are app.reward_offcycle_balances' frozen remainders and total;
 *  - opening is refused while a year-end review is in progress, and to a Company CEO; the whole-group predicate
 *    (app.reward_full_config_admin) admits the CTRO at the writer; Group Rewards opens with a reason: one Activity row,
 *    one notice per company, each to that company's active Company CEO seat holders only, never the opener, never
 *    another tenant, with no amount;
 *  - a later mid-year window change is logged and notifies nobody; earlier reward years are read-only. */
import {randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {withTenant,type SessionContext} from '../db/client';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {adminCtx,closeAll,createAppUser,migrateTestDb,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {defaultPolicy} from '../packs/rewards/model';
import {rewardOrganisation} from '../packs/rewards/organisation';
import {previewRewardOffcycleYearSave,saveRewardOffcycleYear} from '../packs/rewards/service';

type Actor={userId:string;personId:string;employmentId:string;ctx:SessionContext};
let b:Base,other:Base,gr:Actor,ctro:Actor,ec:Actor,ceoA:Actor,ceoB:Actor,ceoGone:Actor,companyB:string,cycle:string,previous:string,unitB:string;
const today=new Date(),year=today.getUTCFullYear();
const reason='Fictional: every year-end review is with Payroll';

const raw=<T,>(base:Base,fn:(tx:Parameters<Parameters<typeof owner.db.transaction>[0]>[0])=>Promise<T>)=>owner.db.transaction(async tx=>{
 await tx.execute(sql`set local session_replication_role=replica`);await tx.execute(sql`select set_config('app.tenant_id',${base.tenantId},true)`);return fn(tx);});
async function actor(base:Base,name:string,companyId=base.companyId,departmentId=base.deptA):Promise<Actor>{
 const hired=await hireEmployee(adminCtx(base),{person:{fullName:name,primaryEmail:randomUUID()+'@offcycle-config.test'},companyId,departmentId,...(companyId===base.companyId?{costCenterId:base.costCenterId}:{}),
  employmentType:'full_time',employeeCode:'OC-'+randomUUID().slice(0,8),hiredOn:'2024-01-01'});
 const userId=await createAppUser(base.tenantId,hired.personId,'employee');
 return{userId,personId:hired.personId,employmentId:hired.employmentId,ctx:{...adminCtx(base),userId,personId:hired.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]}};
}
const policy=(y:number)=>({...defaultPolicy(y),effectiveFrom:`${y+1}-01-01`});
const section=async(who:SessionContext,id=cycle)=>(await rewardOrganisation(who,id,'eligibility')).value?.offcycle??null;
const pgCode=(e:unknown)=>String((e as {cause?:{code?:string}})?.cause?.code??(e as {code?:string})?.code??'');
const recipients=(who:SessionContext,eventId:string)=>withTenant(who,tx=>tx.execute<{id:string}>(sql`select app.reward_offcycle_opened_recipients(${eventId}::uuid) as id`)).then(rows=>rows.map(r=>r.id).sort());

beforeAll(async()=>{
 await migrateTestDb();await resetDb();
 b=await seedBase();other=await seedBase();
 for(const base of [b,other])await setModule(base.tenantId,'rewards','active');
 const [company]=await owner.db.insert(schema.company).values({tenantId:b.tenantId,legalName:'Fictional Off-cycle Company 02'}).returning();companyB=company.id;
 await owner.db.update(schema.company).set({legalName:'Fictional Off-cycle Company 01'}).where(sql`id=${b.companyId}::uuid`);
 const [deptB]=await owner.db.insert(schema.department).values({tenantId:b.tenantId,companyId:companyB,name:'Fictional department B'}).returning();
 gr=await actor(b,'Fictional Group Rewards lead');ctro=await actor(b,'Fictional CTRO');ec=await actor(b,'Fictional Executive Chairman');
 ceoA=await actor(b,'Fictional Company CEO A');ceoB=await actor(b,'Fictional Company CEO B',companyB,deptB.id);ceoGone=await actor(b,'Fictional former Company CEO A');
 const otherCeo=await actor(other,'Fictional other-tenant Company CEO');
 await raw(b,async tx=>{
  await tx.execute(sql`insert into reward_setup_grant(tenant_id,user_id,role,valid_from,created_by,reason) values(${b.tenantId}::uuid,${gr.userId}::uuid,'gr','2000-01-01',${b.adminUserId}::uuid,'Fictional whole-group Group Rewards editor')`);
  await tx.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision) values(${b.tenantId}::uuid,${ctro.userId}::uuid,'ctro',true,1),(${b.tenantId}::uuid,${ec.userId}::uuid,'ec',true,1)`);
  await tx.execute(sql`update app_user set archived_at=now() where id=${ceoGone.userId}::uuid`);
  const [buA]=await tx.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId:b.companyId,code:'OC-A',name:'Fictional unit A'}).returning();
  const [buB]=await tx.insert(schema.businessUnit).values({tenantId:b.tenantId,companyId:companyB,code:'OC-B',name:'Fictional unit B'}).returning();
  const [current]=await tx.insert(schema.rewardCycle).values({tenantId:b.tenantId,name:`Fictional ${year} year-end`,year,createdBy:gr.userId}).returning();cycle=current.id;
  const [earlier]=await tx.insert(schema.rewardCycle).values({tenantId:b.tenantId,name:`Fictional ${year-1} year-end`,year:year-1,createdBy:gr.userId}).returning();previous=earlier.id;
  const units=await tx.insert(schema.rewardUnit).values([
   {tenantId:b.tenantId,cycleId:cycle,companyId:b.companyId,businessUnitId:buA.id,policy:policy(year),snapshotDate:`${year}-10-31`,createdBy:gr.userId,status:'posted',fundingCents:{standard:90000,h:4340}},
   {tenantId:b.tenantId,cycleId:cycle,companyId:companyB,businessUnitId:buB.id,policy:policy(year),snapshotDate:`${year}-10-31`,createdBy:gr.userId,status:'ec',fundingCents:{standard:0,h:0}},
   {tenantId:b.tenantId,cycleId:previous,companyId:b.companyId,businessUnitId:buA.id,policy:policy(year-1),snapshotDate:`${year-1}-10-31`,createdBy:gr.userId,status:'posted',fundingCents:{standard:50000,h:0}},
  ]).returning({id:schema.rewardUnit.id});
  unitB=units[1].id;
  await tx.insert(schema.rewardMember).values([[ceoA,units[0].id],[ctro,units[0].id],[ceoGone,units[0].id],[ceoB,units[1].id],[ceoA,units[2].id]]
   .map(([who,unitId])=>({tenantId:b.tenantId,unitId:unitId as string,userId:(who as Actor).userId,role:'bu' as const})));
 });
 // Another tenant with its own posted review and Company CEO: never reached by this tenant's notices.
 await raw(other,async tx=>{
  const [bu]=await tx.insert(schema.businessUnit).values({tenantId:other.tenantId,companyId:other.companyId,code:'OC-X',name:'Fictional other unit'}).returning();
  const [c]=await tx.insert(schema.rewardCycle).values({tenantId:other.tenantId,name:`Fictional other ${year}`,year,createdBy:otherCeo.userId}).returning();
  const [u]=await tx.insert(schema.rewardUnit).values({tenantId:other.tenantId,cycleId:c.id,companyId:other.companyId,businessUnitId:bu.id,policy:policy(year),snapshotDate:`${year}-10-31`,
   createdBy:otherCeo.userId,status:'posted',fundingCents:{standard:1000,h:0}}).returning();
  await tx.insert(schema.rewardMember).values({tenantId:other.tenantId,unitId:u.id,userId:otherCeo.userId,role:'bu'});
 });
},300_000);
afterAll(async()=>{await closeAll();});

describe('c0085e6b Eligibility & dates › Off-cycle',()=>{
 it('reads the section in the page statement for Group Rewards, CTRO and the Executive Chairman, and for nobody else',async()=>{
  const g=await section(gr.ctx);
  expect(g).toMatchObject({cycleId:cycle,year,budgetYear:year+1,readiness:{total:2,posted:1,inProgress:1},opened:null,earlier:false,canEdit:true,canOpen:false,
   ecGrade:22,blocked:{from:`${year}-10-01`,to:`${year+1}-01-31`},balances:[{companyId:b.companyId,company:'Fictional Off-cycle Company 01',startCents:94340}],totalCents:94340});
  // The starting balances are the balance owner's frozen remainders, independently read.
  const frozen=await withTenant(gr.ctx,tx=>tx.execute<{company_id:string;frozen_cents:string}>(sql`select company_id,frozen_cents from app.reward_offcycle_balances(${cycle}::uuid)`));
  expect(frozen.map(r=>[r.company_id,Number(r.frozen_cents)])).toEqual(g!.balances.map(r=>[r.companyId,r.startCents]));
  expect((await section(ctro.ctx))).toMatchObject({canEdit:true,totalCents:94340});
  expect((await section(ec.ctx))).toMatchObject({canEdit:false,canOpen:false,readiness:{total:2,posted:1}});
  // A Company CEO neither opens the page nor reads the section's definer.
  expect((await rewardOrganisation(ceoA.ctx,cycle,'eligibility')).allowed).toBe(false);
  const [direct]=await withTenant(ceoA.ctx,tx=>tx.execute<{value:unknown}>(sql`select app.reward_offcycle_section(${cycle}::uuid) as value`));
  expect(direct.value).toBeNull();
  // Organisation & route does not carry it; the earlier year reads read-only.
  expect((await rewardOrganisation(gr.ctx,cycle,'organisation')).value?.offcycle).toBeNull();
  expect(await section(gr.ctx,previous)).toMatchObject({earlier:true,canEdit:false,canOpen:false,totalCents:50000});
 });

 it('opens only when every year-end review is with Payroll, to the whole-group roles, logging once and telling each company its Company CEOs',async()=>{
  const input={cycleId:cycle,expectedRevision:0,midyearFrom:null,midyearTo:null};
  await expect(previewRewardOffcycleYearSave(gr.ctx,input)).rejects.toThrow(/Every year-end review must finish/);
  const early=await withTenant(gr.ctx,tx=>tx.execute(sql`select app.reward_offcycle_year_save(${cycle}::uuid,0,null,null)`)).then(()=>null,(e:unknown)=>e);
  expect(String((early as Error)?.message)+String((early as {cause?:Error})?.cause?.message)).toMatch(/Every year-end review must finish/);
  // A Company CEO (company-scoped) keeps today's rights: no off-cycle set-up.
  await expect(previewRewardOffcycleYearSave(ceoA.ctx,input)).rejects.toThrow(/for the whole group only/);
  // B is handed to Payroll (fixture write: owner, triggers off).
  await raw(b,tx=>tx.update(schema.rewardUnit).set({status:'posted',fundingCents:{standard:61200,h:0}}).where(sql`id=${unitB}::uuid`));
  expect(await section(gr.ctx)).toMatchObject({readiness:{total:2,posted:2,inProgress:0},canOpen:true,totalCents:155540,
   balances:[{company:'Fictional Off-cycle Company 01',startCents:94340},{company:'Fictional Off-cycle Company 02',startCents:61200}]});
  const ceo=await withTenant(ceoA.ctx,tx=>tx.execute(sql`select app.reward_offcycle_year_save(${cycle}::uuid,0,null,null)`)).then(()=>null,(e:unknown)=>e);
  expect(pgCode(ceo)).toBe('42501');
  // The CTRO holds no Group Rewards set-up grant; the shared whole-group predicate admits them (8050 via 8140).
  const [rights]=await withTenant(ctro.ctx,tx=>tx.execute<{setup:boolean;full:boolean;offcycle:boolean}>(sql`select coalesce(app.reward_setup_allowed(NULL,'manage'),false) as setup,
   app.reward_full_config_admin() as full,app.reward_offcycle_config_allowed() as offcycle`));
  expect(rights).toEqual({setup:false,full:true,offcycle:true});
  expect((await previewRewardOffcycleYearSave(ctro.ctx,input)).summary.lines.map(l=>l.key)).toEqual(['state']);
  const rollback=Symbol('rollback');
  await expect(withTenant(ctro.ctx,async tx=>{const [row]=await tx.execute<{revision:number}>(sql`select app.reward_offcycle_year_save(${cycle}::uuid,0,null,null) as revision`);expect(row.revision).toBe(1);throw rollback;})).rejects.toBe(rollback);
  // Group Rewards opens it.
  const {digest}=await previewRewardOffcycleYearSave(gr.ctx,input);
  expect(await saveRewardOffcycleYear(gr.ctx,{...input,reason,summaryDigest:digest})).toEqual({revision:1});
  const log=await owner.db.execute<{action:string;reason:string;actor_id:string}>(sql`select action,reason,actor_id from reward_config_change where tenant_id=${b.tenantId}::uuid and area='offcycle' order by at,id`);
  expect(log.map(r=>({...r}))).toEqual([{action:'opened',reason,actor_id:gr.userId}]);
  const events=await owner.db.execute<{id:string;tenant_id:string;actor_id:string;aggregate_id:string;payload:Record<string,unknown>}>(sql`select id,tenant_id,actor_id,aggregate_id,payload from domain_event
   where event_type='reward-offcycle.opened' order by payload->>'company'`);
  expect(events.map(e=>[e.tenant_id,e.actor_id,e.aggregate_id,e.payload])).toEqual([
   [b.tenantId,gr.userId,cycle,{cycleId:cycle,companyId:b.companyId,company:'Fictional Off-cycle Company 01',cycle:`Fictional ${year} year-end`,budgetYear:year+1}],
   [b.tenantId,gr.userId,cycle,{cycleId:cycle,companyId:companyB,company:'Fictional Off-cycle Company 02',cycle:`Fictional ${year} year-end`,budgetYear:year+1}]]);
  // Each company's notice reaches its active Company CEO seat holders once (the CTRO holds A's too): not the archived
  // one, not another company's.
  expect(await recipients(adminCtx(b),events[0].id)).toEqual([ceoA.employmentId,ctro.employmentId].sort());
  expect(await recipients(adminCtx(b),events[1].id)).toEqual([ceoB.employmentId]);
  // Never another tenant, and nobody who is not dispatching notices.
  expect(await recipients(adminCtx(other),events[0].id)).toEqual([]);
  expect(await recipients(ceoA.ctx,events[0].id)).toEqual([]);
  expect(await section(gr.ctx)).toMatchObject({opened:{revision:1,midyearFrom:null,midyearTo:null},canOpen:false,canEdit:true});
  await expect(previewRewardOffcycleYearSave(gr.ctx,input)).rejects.toThrow(/changed/);
 });

 it('never tells the person who opened the year, even when they hold a Company CEO seat',async()=>{
  // The same notice for company A with a seat holder as its actor: that person is left out, the other seat holder is told.
  const insert=(actorId:string)=>raw(b,tx=>tx.execute<{id:string}>(sql`insert into domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,actor_id,payload)
   values(${b.tenantId}::uuid,'reward-cycle',${cycle}::uuid,'reward-offcycle.opened','user',${actorId}::uuid,${JSON.stringify({cycleId:cycle,companyId:b.companyId,company:'Fictional Off-cycle Company 01',cycle:'x',budgetYear:year+1})}::jsonb) returning id`)).then(rows=>rows[0].id);
  expect(await recipients(adminCtx(b),await insert(ceoA.userId))).toEqual([ctro.employmentId]);
  expect(await recipients(adminCtx(b),await insert(ctro.userId))).toEqual([ceoA.employmentId]);
 });

 it('logs a mid-year window change without a new notice, and keeps earlier reward years read-only',async()=>{
  const window={from:`${year+1}-06-01`,to:`${year+1}-06-30`},input={cycleId:cycle,expectedRevision:1,midyearFrom:window.from,midyearTo:window.to};
  const {digest,summary}=await previewRewardOffcycleYearSave(gr.ctx,input);
  expect(summary.lines.map(l=>[l.key,l.before,l.after])).toEqual([['midyear',null,`${window.from} – ${window.to}`]]);
  expect(await saveRewardOffcycleYear(gr.ctx,{...input,reason:'Fictional mid-year window for next June',summaryDigest:digest})).toEqual({revision:2});
  expect((await owner.db.execute<{action:string}>(sql`select action from reward_config_change where tenant_id=${b.tenantId}::uuid and area='offcycle' order by at,id`)).map(r=>r.action)).toEqual(['opened','saved']);
  expect(Number((await owner.db.execute<{n:number}>(sql`select count(*)::int as n from domain_event where tenant_id=${b.tenantId}::uuid and event_type='reward-offcycle.opened' and actor_id=${gr.userId}::uuid`))[0].n)).toBe(2);
  expect(await section(gr.ctx)).toMatchObject({opened:{revision:2,midyearFrom:window.from,midyearTo:window.to}});
  // The year before: refused by the service and by the definer, for every editor.
  await expect(previewRewardOffcycleYearSave(gr.ctx,{cycleId:previous,expectedRevision:0,midyearFrom:null,midyearTo:null})).rejects.toThrow('Earlier reward years are read-only.');
  for(const who of [gr,ctro]){
   const error=await withTenant(who.ctx,tx=>tx.execute(sql`select app.reward_offcycle_year_save(${previous}::uuid,0,null,null)`)).then(()=>null,(e:unknown)=>e);
   expect(pgCode(error)).toBe('42501');expect(String((error as Error)?.message)+String((error as {cause?:Error})?.cause?.message)).toMatch(/Earlier reward years are read-only/);
  }
  expect(Number((await owner.db.execute<{n:number}>(sql`select count(*)::int as n from reward_offcycle_year where cycle_id=${previous}::uuid`))[0].n)).toBe(0);
 });
});
