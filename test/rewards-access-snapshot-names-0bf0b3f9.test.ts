/**
 * Board 0bf0b3f9 follow-up (commit 025c62fc0a): when a Rewards access change is applied without a second approval, the
 * change-log snapshot (reward_config_change, area 'access', action 'applied') stores the seat holders' NAMES, named
 * through the names-only app.actor_display_names (10360) from the stored reward_access_request row, falling back to
 * 'User', never a raw login id.
 *
 * The writer here is a CTRO seat holder with the employee role only (an exempt access owner, 6b85f06a / 9010): row
 * security lets them read their own person row and nobody else's, so the seat holder's person row lies outside their scope
 * (the same position as a company-scoped administrator and a seat holder of another company since 10360). Before the
 * follow-up the snapshot fell back to the raw login id. All data is fictional; everything is written as the restricted
 * application role through the real service; the stored snapshot and the expected name are read independently by owner.
 */
import {createApprovedRewardUnit} from './rewards-setup-fixture';
import {randomUUID} from 'node:crypto';
import {beforeAll,beforeEach,afterAll,describe,it,expect} from 'vitest';
import {eq,sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../db/client';
import * as s from '../db/schema';
import {todayInKualaLumpur} from '../lib/hr-date';
import {getRewardConfiguration,previewRewardAccessChange,saveRewardAccessChange,rewardRoleLabels} from '../packs/rewards/service';
import {migrateRewardMembershipFixture,establishRewardMembership} from './rewards-shared-policy-fixture';
import {owner,resetDb,seedBase,setModule,entitledCtx,createAppUser,closeAll,type Base} from './harness';
import {keepCarriedRewardsAdmin} from './helpers/rewards-owner';

let b:Base,admin:SessionContext,unitId:string;
const today=todayInKualaLumpur(),year=Number(today.slice(0,4)),reason='Reviewed fictional access snapshot change';
beforeAll(migrateRewardMembershipFixture);afterAll(closeAll);

async function user(name:string,role:'employee'|'hr_admin'='employee'){
 const [p]=await owner.db.insert(s.person).values({tenantId:b.tenantId,fullName:name,primaryEmail:randomUUID()+'@rewards-names.test'}).returning();
 const id=await createAppUser(b.tenantId,p.id,role);const ctx={...admin,userId:id,personId:p.id,roles:[role],grants:[{role,companyId:null}]} satisfies SessionContext;
 await keepCarriedRewardsAdmin(ctx);return ctx;
}
const seat=(ctx:SessionContext,role:'ctro'|'pbp')=>owner.db.insert(s.rewardMember).values({tenantId:b.tenantId,unitId,userId:ctx.userId!,role});
const revision=async()=>(await getRewardConfiguration(admin,unitId)).unit.revision;
async function fullName(personId:string){
 const [row]=await owner.client<{name:string}[]>`select full_name as name from person where id=${personId}::uuid`;
 expect(row?.name,'fixture person exists').toBeTruthy();return row.name;
}
const personRows=(ctx:SessionContext,personId:string)=>withTenant(ctx,async tx=>(await tx.execute(sql`select 1 from person where id=${personId}::uuid`)).length);
/** Independent owner read of the stored change-log rows for one applied request. */
async function snapshot(requestId:string){
 const rows=await owner.client<{area:string;action:string;summary:{lines:{before:string|null;after:string|null}[]}}[]>`select area,action,summary
  from reward_config_change where tenant_id=${b.tenantId}::uuid and item_id=${requestId}::uuid`;
 expect(rows).toHaveLength(1);expect(rows[0]).toMatchObject({area:'access',action:'applied'});
 return rows[0].summary;
}

beforeEach(async()=>{
 await resetDb();b=await seedBase();await setModule(b.tenantId,'rewards','active');admin=await entitledCtx(b);
 const [unit]=await owner.db.insert(s.businessUnit).values({tenantId:b.tenantId,companyId:b.companyId,code:'NAMES',name:'Fictional snapshot names scope'}).returning();
 await establishRewardMembership(admin,{tenantId:b.tenantId,companyId:b.companyId,businessUnitId:unit.id,departmentId:b.deptA,year});
 unitId=await createApprovedRewardUnit(admin,{name:'Snapshot names fixture',companyId:b.companyId,businessUnitId:unit.id,year,snapshotDate:today});
});

describe('0bf0b3f9 follow-up: the Rewards access change snapshot stores names, never login ids',()=>{
 it('an added seat holder outside the writer\'s person scope is stored by name',async()=>{
  const writer=await user('Fictional Snapshot CTRO'),holder=await user('Fictional Snapshot Seat Holder');await seat(writer,'ctro');
  // The writer cannot read the holder's person row (row security), but reads their own (non-vacuous).
  expect(await personRows(writer,holder.personId!)).toBe(0);
  expect(await personRows(writer,writer.personId!)).toBe(1);
  const input={unitId,revision:await revision(),before:null,after:{userId:holder.userId!,role:'pbp' as const},reason};
  const preview=await previewRewardAccessChange(writer,input);expect(preview.pending).toBe(false);
  const result=await saveRewardAccessChange(writer,input,preview.digest);
  expect(result).toMatchObject({pending:false,status:'applied_no_second_approval'});
  const [request]=await owner.db.select().from(s.rewardAccessRequest).where(eq(s.rewardAccessRequest.id,result.requestId));
  expect(request).toMatchObject({requestedBy:writer.userId,status:'applied_no_second_approval'});
  const summary=await snapshot(result.requestId);
  const expected=`${await fullName(holder.personId!)} · ${rewardRoleLabels.pbp}`;
  expect(summary.lines.map(l=>({before:l.before,after:l.after}))).toEqual([{before:null,after:expected}]);
  const text=JSON.stringify(summary);
  expect(text.toLowerCase()).not.toContain(holder.userId!.toLowerCase());
  expect(text).not.toContain(`User · ${rewardRoleLabels.pbp}`);
  // Naming the holder opened no person row for the writer.
  expect(await personRows(writer,holder.personId!)).toBe(0);
 });

 it('a removed seat holder outside the writer\'s person scope is stored by name on the before line',async()=>{
  const writer=await user('Fictional Removal CTRO'),holder=await user('Fictional Removed Seat Holder');await seat(writer,'ctro');await seat(holder,'pbp');
  expect(await personRows(writer,holder.personId!)).toBe(0);
  const input={unitId,revision:await revision(),before:{userId:holder.userId!,role:'pbp' as const},after:null,reason};
  const preview=await previewRewardAccessChange(writer,input);expect(preview.pending).toBe(false);
  const result=await saveRewardAccessChange(writer,input,preview.digest);
  expect(result).toMatchObject({pending:false,status:'applied_no_second_approval'});
  const summary=await snapshot(result.requestId);
  const expected=`${await fullName(holder.personId!)} · ${rewardRoleLabels.pbp}`;
  expect(summary.lines.map(l=>({before:l.before,after:l.after}))).toEqual([{before:expected,after:null}]);
  expect(JSON.stringify(summary).toLowerCase()).not.toContain(holder.userId!.toLowerCase());
  expect(await personRows(writer,holder.personId!)).toBe(0);
 });
});
