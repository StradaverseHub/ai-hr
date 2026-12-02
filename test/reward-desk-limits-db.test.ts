/** Boards ce856fee + efe64e48 (Reward Desk v42 stage 2): Budgets & limits, Exemptions and Rules on a real database with
 * the fictional v42 group (test/helpers/reward-desk-v42-fixture.ts: seven users, four companies, four reviews at
 * different stages). Checks:
 *  - Budgets & limits: Group Rewards saves only the values v42 shows; types and every other key keep their setting; the
 *    save and the reset are new versions with one change-log row each; CTRO and EC read, nobody else; a key not on the
 *    page is refused; the reset restores the shipped defaults.
 *  - Exemptions: a reason is required; the exemption reaches every reviewer's calculation of that company's reviews
 *    (never another company's); removing it is explicit; CTRO and EC read the page but cannot change it (service and
 *    database); Company CEO, BU CEO, PBP and Payroll get nothing; every change is logged under 'exemption'.
 *  - Rules: Group Rewards, CTRO, EC and the PBP team read the cycle's limits; Company CEO, BU CEO and Payroll do not.
 * All names are invented. */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {sql} from 'drizzle-orm';
import type {SessionContext} from '../db/client';
import {withTenant} from '../db/client';
import {
 previewRewardBudgetExemption,previewRewardBudgetsSave,rewardBudgetExemptions,rewardLimitControls,rewardLimitsForUnitTx,rewardRulesPage,
 saveRewardBudgetExemption,saveRewardBudgets,
} from '../packs/rewards/limit-controls';
import {rewardCycleReadiness} from '../packs/rewards/readiness';
import {todayInKualaLumpur} from '../lib/hr-date';
import {closeAll,migrateTestDb,owner} from './harness';
import {buildRewardDeskV42Fixture,type RewardDeskFixture} from './helpers/reward-desk-v42-fixture';

const year=Number(todayInKualaLumpur().slice(0,4));
let f:RewardDeskFixture;
beforeAll(async()=>{await migrateTestDb();f=await buildRewardDeskV42Fixture();},600_000);
afterAll(async()=>{await closeAll();});

const refused=async(work:Promise<unknown>)=>{try{await work;}catch(error){return error;}throw new Error('Expected a refusal');};
const changeRows=(area:'limit'|'exemption')=>owner.db.execute<{action:string;high_impact:boolean;item_label:string;reason:string;company_ids:string[]}>(sql`select action,high_impact,item_label,reason,company_ids
 from reward_config_change where tenant_id=${f.b.tenantId}::uuid and area=${area} order by at,id`);
const exemptionFor=(who:SessionContext,unitId:string)=>withTenant(who,async tx=>(await rewardLimitsForUnitTx(tx,{id:unitId})).budgetExemption??null);

describe('Budgets & limits',()=>{
 it('saves only the values v42 shows, keeps every type and other key, logs the save and resets to the shipped defaults',async()=>{
  const before=await rewardLimitControls(f.admin,year);
  expect(before.canEdit).toBe(true);expect(before.values['promotion.successorFrom']).toEqual({value:16,type:'block'});
  const input={year,expectedRevision:before.version?.revision??0,mode:'save' as const,changes:{'pool.standard.merit':600,'promotion.successorFrom':17,'increase.withoutPromotion':1200}};
  const preview=await previewRewardBudgetsSave(f.admin,input);
  expect(preview.summary.lines.map(l=>l.key).sort()).toEqual(['increase.withoutPromotion:value','pool.standard.merit:value','promotion.successorFrom:value']);
  const saved=await saveRewardBudgets(f.admin,{...input,reason:'Fictional pools agreed for the year-end cycle',summaryDigest:preview.digest});
  const after=await rewardLimitControls(f.admin,year);
  expect(after.version?.revision).toBe(saved.revision);
  expect(after.values['pool.standard.merit']).toEqual({value:600,type:'block'});
  expect(after.values['promotion.successorFrom']).toEqual({value:17,type:'block'});
  expect(after.values['increase.withoutPromotion']).toEqual({value:1200,type:before.values['increase.withoutPromotion'].type});
  for(const key of ['pool.h.merit','bonus.poolCap','lump.step','advisor.override'] as const)expect(after.values[key]).toEqual(before.values[key]);
  // A key that is not on Budgets & limits is refused.
  expect(String(await refused(saveRewardBudgets(f.admin,{...input,expectedRevision:saved.revision,changes:{'lump.step':10000},reason:'Fictional lump-sum step change'})))).toMatch(/not on Budgets & limits/);
  // Reset: the shipped defaults, as a new version.
  const reset={year,expectedRevision:saved.revision,mode:'reset' as const,changes:{}};
  const resetPreview=await previewRewardBudgetsSave(f.admin,reset);
  await saveRewardBudgets(f.admin,{...reset,reason:'Fictional reset to the agreed defaults',summaryDigest:resetPreview.digest});
  const restored=await rewardLimitControls(f.admin,year);
  expect([restored.values['pool.standard.merit'].value,restored.values['promotion.successorFrom'].value,restored.values['increase.withoutPromotion'].value]).toEqual([500,16,1000]);
  expect((await changeRows('limit')).map(r=>r.action).slice(-2)).toEqual(['saved','reset']);
  expect((await changeRows('limit')).at(-1)!.item_label).toBe(`Budgets & limits ${year}`);
 },120_000);
 it('lets CTRO and EC read and refuses every other change or read',async()=>{
  for(const who of [f.who.ctro,f.who.ec]){
   const read=await rewardLimitControls(who,year);expect(read.canEdit).toBe(false);
   expect(String(await refused(previewRewardBudgetsSave(who,{year,expectedRevision:read.version?.revision??0,mode:'save',changes:{'pool.standard.merit':700}})))).toMatch(/not available/);
  }
  for(const who of [f.who.ceoA,f.who.buCeo,f.who.pbp,f.who.payroll])expect(String(await refused(rewardLimitControls(who,year)))).toMatch(/not available/);
 },120_000);
});

describe('Exemptions',()=>{
 it('requires a reason, reaches every reviewer of the company only, can be removed, and logs each change',async()=>{
  const page=await rewardBudgetExemptions(f.admin,null);
  expect(page?.access).toBe('edit');expect(page!.cycle?.year).toBe(year);
  expect(page!.companies.map(c=>c.name)).toEqual(Object.values(f.units).map(u=>u.company).sort());
  const cycleId=page!.cycle!.id,B=f.units.B,A=f.units.A;
  const input={cycleId,companyId:B.companyId,active:true,reason:'Fictional acquisition in its integration year',expectedRevision:0};
  expect(await exemptionFor(f.who.buCeo,B.id)).toBeNull();
  // Reason required (service and database).
  const short=await previewRewardBudgetExemption(f.admin,{...input,reason:'short'});
  expect(String(await refused(saveRewardBudgetExemption(f.admin,{...input,reason:'short',summaryDigest:short.digest})))).toMatch(/at least 10 characters/);
  const preview=await previewRewardBudgetExemption(f.admin,input);
  expect(preview.summary.lines).toEqual([{key:'exemption',label:'Budget-limit exemption',before:'Not exempt',after:'Exempt'}]);
  expect(preview.summary.affected.map(a=>a.reviewId)).toEqual([B.id]);
  const saved=await saveRewardBudgetExemption(f.admin,{...input,summaryDigest:preview.digest});
  expect(saved.revision).toBe(1);
  // Every seat on company B's review calculates with the exemption; company A's review does not.
  for(const who of [f.who.ceoB,f.who.buCeo,f.who.ctro,f.who.ec,f.admin])expect(await exemptionFor(who,B.id)).toBe(true);
  expect(await exemptionFor(f.who.ceoA,A.id)).toBeNull();
  // A reviewer of another company learns nothing about B.
  expect(await exemptionFor(f.who.ceoA,B.id)).toBeNull();
  const listed=await rewardBudgetExemptions(f.who.ctro,cycleId);
  expect(listed?.access).toBe('view');expect(listed!.exemptions).toEqual([expect.objectContaining({companyId:B.companyId,active:true,reason:input.reason,revision:1})]);
  // Reason change, then removal (explicit, so it also overrides an earlier review-level exemption).
  const changed={...input,reason:'Fictional budget agreed separately with the CTRO',expectedRevision:1};
  const changePreview=await previewRewardBudgetExemption(f.admin,changed);
  await saveRewardBudgetExemption(f.admin,{...changed,summaryDigest:changePreview.digest});
  const removal={cycleId,companyId:B.companyId,active:false,reason:'Fictional integration finished early',expectedRevision:2};
  const removePreview=await previewRewardBudgetExemption(f.admin,removal);
  await saveRewardBudgetExemption(f.admin,{...removal,summaryDigest:removePreview.digest});
  expect(await exemptionFor(f.who.buCeo,B.id)).toBe(false);
  // A stale revision is refused.
  expect(String(await refused(previewRewardBudgetExemption(f.admin,{...input,expectedRevision:1})))).toMatch(/changed/);
  const rows=await changeRows('exemption');
  expect(rows.map(r=>r.action).slice(-3)).toEqual(['exempted','reason-changed','removed']);
  expect(rows.slice(-3).map(r=>r.company_ids)).toEqual([[B.companyId],[B.companyId],[B.companyId]]);
  expect(rows.at(-1)!.reason).toBe('Fictional integration finished early');
 },180_000);
 it('lets CTRO and EC read but never change, and gives every other seat nothing (service and database)',async()=>{
  const page=await rewardBudgetExemptions(f.admin,null),cycleId=page!.cycle!.id,companyId=f.units.D.companyId;
  for(const who of [f.who.ctro,f.who.ec]){
   expect((await rewardBudgetExemptions(who,cycleId))?.access).toBe('view');
   expect(String(await refused(previewRewardBudgetExemption(who,{cycleId,companyId,active:true,reason:'Fictional reason for an exemption',expectedRevision:0})))).toMatch(/not available/);
  }
  for(const who of [f.who.ceoA,f.who.ceoD,f.who.buCeo,f.who.pbp,f.who.payroll]){
   expect(await rewardBudgetExemptions(who,cycleId)).toBeNull();
   const error=await refused(withTenant(who,tx=>tx.execute(sql`select app.reward_save_budget_exemption(${cycleId}::uuid,${companyId}::uuid,true,'Fictional self-granted exemption',0)`)));
   expect(String((error as {cause?:{code?:string}}).cause?.code??error)).toMatch(/42501/);
  }
  // The table is reached only through the definers.
  const direct=await refused(withTenant(f.admin,tx=>tx.execute(sql`select * from reward_budget_exemption`)));
  expect(String((direct as {cause?:{code?:string}}).cause?.code??direct)).toMatch(/42501/);
 },120_000);
});

describe('Rules',()=>{
 it('shows the cycle limits to Group Rewards, CTRO, EC and the PBP team only',async()=>{
  for(const who of [f.admin,f.who.ctro,f.who.ec,f.who.pbp]){
   const page=await rewardRulesPage(who,null);
   expect(page?.cycle.year).toBe(year);
   expect(page!.values['pool.standard.merit'].value).toBe(500);expect(page!.values['promotion.successorFrom'].value).toBe(16);
   expect(page!.dates.confirmedBy).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  }
  for(const who of [f.who.ceoA,f.who.buCeo,f.who.payroll])expect(await rewardRulesPage(who,null)).toBeNull();
 },120_000);
});

describe('f156ce40 Role permissions rows (8000)',()=>{
 it('mirrors the new rows in SQL; Cycle readiness stays Full for the set-up roles and bounded for a review seat (44c00a5d)',async()=>{
  const level=(who:SessionContext,capability:string)=>withTenant(who,async tx=>(await tx.execute<{level:string}>(sql`select app.reward_actor_page_level(${capability}) as level`))[0].level);
  // 44c00a5d (8070): Group Rewards, CTRO and HR Admin always hold Full on configuration rows; the group administrator
  // (the fixture's Group Rewards officer) reads Full whatever is saved, and a CTRO review seat holds Full on the row.
  expect([await level(f.admin,'readiness.manage'),await level(f.admin,'approvalmatrix.view'),await level(f.admin,'budget.view'),await level(f.who.ctro,'budget.view'),await level(f.who.ctro,'readiness.manage'),await level(f.who.ec,'readiness.manage')])
   .toEqual(['full','full','full','full','full','none']);
  expect((await rewardCycleReadiness(f.admin,null)).allowed).toBe(true);
  // The CTRO seat holds Full on the row but is not the whole-group set-up authority: the page stays closed to it.
  expect((await rewardCycleReadiness(f.who.ctro,null)).allowed).toBe(false);
  // A narrower saved cell left from before 8070 (written as the owner, triggers off, as a fixture) no longer narrows the
  // full set-up authority.
  await owner.db.transaction(async tx=>{
   await tx.execute(sql`set local session_replication_role=replica`);
   await tx.execute(sql`insert into reward_role_permission(tenant_id,role,capability,allowed,level,changed_by,reason)
    values(${f.b.tenantId}::uuid,'gr','readiness.manage',false,'none',${f.admin.userId!}::uuid,'Fictional narrowing of Cycle readiness')`);
  });
  expect(await level(f.admin,'readiness.manage')).toBe('full');
  expect((await rewardCycleReadiness(f.admin,null)).allowed).toBe(true);
  await owner.db.execute(sql`delete from reward_role_permission where tenant_id=${f.b.tenantId}::uuid and role='gr' and capability='readiness.manage'`);
 },120_000);
});
