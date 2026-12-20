/** Board 5785648f: whole-group Group Rewards, CTRO and Executive Chairman count as Reward Desk users and cover their role
 * on every review; the holder read is tenant-bound and only for people who administer Rewards access; Business Units
 * read by name and reviews carry their cycle year. Real migrations, fictional people. */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,beforeEach,expect,it} from 'vitest';
import {eq,sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {hireEmployee} from '../core/org';
import {rewardAccessAdministration} from '../packs/rewards/service';
import {rewardActiveAccessUserCount,rewardActiveAccessUserIds} from '../packs/rewards/access-users-model';
import {historicalRewardDraft} from './rewards-historical-fixture';
import {establishRewardMembership,migrateRewardMembershipFixture} from './rewards-shared-policy-fixture';
import {closeAll,createAppUser,entitledCtx,owner,resetDb,seedBase,setModule,type Base} from './harness';
import {todayInKualaLumpur} from '../lib/hr-date';
import {keepCarriedRewardsAdmin} from './helpers/rewards-owner';

const today=todayInKualaLumpur(),year=Number(today.slice(0,4));
let b:Base,admin:SessionContext,unitId:string,buId:string;
beforeAll(migrateRewardMembershipFixture);
afterAll(closeAll);
beforeEach(async()=>{
 await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');admin=await entitledCtx(b);
 const [bu]=await owner.db.insert(s.businessUnit).values({tenantId:b.tenantId,companyId:b.companyId,code:'CHCE',name:'Fictional Construction Engineering',label:'GCHCE'}).returning();buId=bu.id;
 const hire=await establishRewardMembership(admin,{tenantId:b.tenantId,companyId:b.companyId,businessUnitId:buId,departmentId:b.deptA,year});
 // The cycle was named with an earlier year; it belongs to this reward year.
 unitId=await historicalRewardDraft(admin,{name:`${year-1} Annual Compensation Review`,year,companyId:b.companyId,businessUnitId:buId,snapshotDate:today,employmentId:hire.employmentId});
});

async function employee(name:string){
 const h=await hireEmployee(admin,{person:{fullName:name,primaryEmail:`${randomUUID()}@whole-group.test`},companyId:b.companyId,departmentId:b.deptA,employmentType:'full_time',hiredOn:`${year-1}-01-01`});
 return {userId:await createAppUser(b.tenantId,h.personId,'employee'),employmentId:h.employmentId,personId:h.personId};
}
const grant=(tenantId:string,userId:string,role:'gr'|'ctro'|'ec',active=true)=>owner.db.execute(sql`insert into reward_group_role_grant(tenant_id,user_id,role,active,revision) values(${tenantId}::uuid,${userId}::uuid,${role},${active},1) on conflict(tenant_id,user_id,role) do update set active=excluded.active,revision=reward_group_role_grant.revision+1`);
const ctroOf=async()=>(await rewardAccessAdministration(admin,[b.companyId])).reviews.find(r=>r.id===unitId)!.coverage;

it('one active whole-group CTRO means no review shows CTRO missing; revoked or a leaver shows it missing again',async()=>{
 expect((await ctroOf()).missing).toContain('ctro');
 const irwin=await employee('Irwin Example');
 await grant(b.tenantId,irwin.userId,'ctro');
 let coverage=await ctroOf();
 expect(coverage.missing).not.toContain('ctro');
 expect(coverage.roles.find(r=>r.role==='ctro')).toMatchObject({required:true,wholeGroup:true,activeHolders:[]});
 // Revoked: missing again. (df0567ea: the last CTRO cannot be revoked through the guarded store, so the fixture writes
 // the revoked state with triggers off.)
 await owner.db.transaction(async tx=>{await tx.execute(sql`set local session_replication_role=replica`);
  await tx.execute(sql`update reward_group_role_grant set active=false where tenant_id=${b.tenantId}::uuid and user_id=${irwin.userId}::uuid and role='ctro'`);});
 coverage=await ctroOf();
 expect(coverage.missing).toContain('ctro');expect(coverage.roles.find(r=>r.role==='ctro')!.wholeGroup).toBe(false);
 // Active again, then the holder leaves: an ineligible grant never covers.
 await grant(b.tenantId,irwin.userId,'ctro',true);expect((await ctroOf()).missing).not.toContain('ctro');
 await owner.db.update(s.employment).set({terminatedOn:`${year-1}-06-30`}).where(eq(s.employment.id,irwin.employmentId));
 expect((await ctroOf()).missing).toContain('ctro');
});

it('counts whole-group holders as users, once each, never revoked ones or another tenant\'s grants',async()=>{
 const irwin=await employee('Irwin Example'),wai=await employee('Wai Example'),gone=await employee('Revoked Example');
 await grant(b.tenantId,irwin.userId,'ctro');await grant(b.tenantId,irwin.userId,'ec');await grant(b.tenantId,wai.userId,'gr');await grant(b.tenantId,gone.userId,'gr',false);
 // Another tenant with its own active whole-group grant.
 const other=await seedBase();await setModule(other.tenantId,'rewards','active');const otherAdmin=await entitledCtx(other);
 const h=await hireEmployee(otherAdmin,{person:{fullName:'Foreign Example',primaryEmail:`${randomUUID()}@whole-group.test`},companyId:other.companyId,departmentId:other.deptA,employmentType:'full_time',hiredOn:`${year-1}-01-01`});
 const foreign=await createAppUser(other.tenantId,h.personId,'employee');await grant(other.tenantId,foreign,'gr');
 const value=await rewardAccessAdministration(admin,[b.companyId]);
 // Board 6b85f06a (9010): the fixture's administrator acts as the whole-group HR Admin (Rewards) the carry-over keeps, so it
 // is a listed, counted holder too (its person is the helper's 'Fictional Rewards administrator').
 expect(value.wholeGroup.map(g=>[g.name,g.role,g.active,g.eligible]).sort()).toEqual([['Fictional Rewards administrator','hr_admin',true,true],['Irwin Example','ctro',true,true],['Irwin Example','ec',true,true],['Revoked Example','gr',false,true],['Wai Example','gr',true,true]].sort());
 expect(value.wholeGroup.some(g=>g.userId===foreign)).toBe(false);
 // Seat holders plus Irwin (two whole-group roles, counted once), Wai and the HR Admin (Rewards); never the revoked or the
 // foreign holder.
 const seats=new Set(value.members.filter(m=>!m.disabled).map(m=>m.userId));
 expect(seats.has(irwin.userId)||seats.has(wai.userId)||seats.has(gone.userId)).toBe(false);
 const expected=new Set([...seats,irwin.userId,wai.userId,admin.userId!]);
 expect(rewardActiveAccessUserCount(value.members,value.wholeGroup)).toBe(expected.size);
 expect(rewardActiveAccessUserIds(value.members,value.wholeGroup)).toEqual(expected);
 // The foreign tenant's administrator sees only their own tenant's holders. 6b85f06a (9010): they administer Rewards
 // access as the whole-group HR Admin (Rewards) the carry-over keeps, so that grant is one of them.
 await keepCarriedRewardsAdmin(otherAdmin);
 const foreignView=await withTenant(otherAdmin,tx=>tx.execute<{user_id:string}>(sql`select user_id from app.reward_access_group_holders()`));
 expect(foreignView.map(r=>r.user_id).sort()).toEqual([foreign,otherAdmin.userId!].sort());
 expect(foreignView.some(r=>r.user_id===admin.userId||r.user_id===irwin.userId)).toBe(false);
});

it('returns the holders only to people who administer Rewards access',async()=>{
 const irwin=await employee('Irwin Example'),plain=await employee('Plain Example');await grant(b.tenantId,irwin.userId,'ctro');
 const asPlain:SessionContext={...admin,userId:plain.userId,personId:plain.personId,roles:['employee'],grants:[{role:'employee',companyId:null}]};
 expect(await withTenant(asPlain,tx=>tx.execute(sql`select * from app.reward_access_group_holders()`))).toEqual([]);
 // An old per-review Group Rewards seat holder administers access and sees them.
 await owner.db.insert(s.rewardMember).values({tenantId:b.tenantId,unitId,userId:plain.userId,role:'gr'});
 // 6b85f06a (9010): the administrator's kept whole-group HR Admin (Rewards) grant is a holder too.
 expect((await withTenant(asPlain,tx=>tx.execute<{user_id:string}>(sql`select user_id from app.reward_access_group_holders()`))).map(r=>r.user_id).sort()).toEqual([irwin.userId,admin.userId!].sort());
 // The application role cannot read the grant table itself.
 await expect(withTenant(asPlain,tx=>tx.execute(sql`select * from reward_group_role_grant`))).rejects.toThrow();
});

it('shows the Business Unit by name and the cycle year with the review',async()=>{
 const value=await rewardAccessAdministration(admin,[b.companyId]);
 expect(value.reviews.find(r=>r.id===unitId)).toMatchObject({unit:'Fictional Construction Engineering',cycle:`${year-1} Annual Compensation Review`,year});
 const [row]=await withTenant(admin,tx=>tx.execute<{business_unit_name:string;business_unit_code:string}>(sql`select business_unit_name,business_unit_code from app.reward_maintenance_units(${unitId}::uuid,false)`));
 expect(row).toEqual({business_unit_name:'Fictional Construction Engineering',business_unit_code:'CHCE'});
});
