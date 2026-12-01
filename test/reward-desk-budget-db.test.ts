/** Board efe64e48 (Reward Desk v42 stage 4, Budget): packs/rewards/budget.ts on a real database with fictional data.
 *
 * The v42 fixture (test/helpers/reward-desk-v42-fixture.ts): four annual reviews in four companies and business units at
 * four stages, seats for the seven v42 users. It checks who may open Budget (Group Rewards, CTRO, Executive Chairman and
 * the PBP team; never a Company CEO, BU CEO or Payroll), which companies each sees, the business-unit and company
 * filters, that a company whose review holds the viewer's own record is withheld whole (the earlier reader's rule), and
 * that every figure equals the engine's own projection of the same review for the same viewer (getRewardUnit budgets).
 * All names are invented. */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {getRewardUnit} from '../packs/rewards/service';
import {rewardBudget} from '../packs/rewards/budget';
import {addRewardBudgetPlans,rewardBudgetBand} from '../packs/rewards/budget-model';
import {closeAll} from './harness';
import {buildRewardDeskV42Fixture,type RewardDeskFixture,type RewardDeskKey,type RewardDeskPersona} from './helpers/reward-desk-v42-fixture';

let f:RewardDeskFixture,companies:string[];
beforeAll(async()=>{f=await buildRewardDeskV42Fixture();companies=Object.values(f.units).map(u=>u.companyId);},300_000);
afterAll(closeAll);

const keysOf=(value:Awaited<ReturnType<typeof rewardBudget>>)=>value.rows.map(r=>(Object.keys(f.units) as RewardDeskKey[]).find(k=>f.units[k].id===r.unitId)).sort();

describe('efe64e48: Reward Desk Budget, set-based, by role',()=>{
 it('opens only for Group Rewards, CTRO, Executive Chairman and the PBP team',async()=>{
  for(const p of ['ceoA','ceoB','buCeo','buCeo2','payroll'] as RewardDeskPersona[]){
   const value=await rewardBudget(f.who[p],companies);
   expect(value.allowed,p).toBe(false);expect(value.rows,p).toEqual([]);
  }
  for(const p of ['gr','ctro','ec','pbp'] as RewardDeskPersona[])expect((await rewardBudget(f.who[p],companies)).allowed,p).toBe(true);
 },120_000);

 it('shows each budget seat its companies, ordered by company, and withholds a company holding the viewer’s own record',async()=>{
  const gr=await rewardBudget(f.who.gr,companies);
  expect(keysOf(gr)).toEqual(['A','B','C','D']);
  expect(gr.rows.map(r=>r.company)).toEqual([...gr.rows.map(r=>r.company)].sort((a,b)=>a.localeCompare(b)));
  expect(gr.withheld).toEqual([]);
  // 7662ab33: Reward Desk shows the Business Unit's code, not its short label.
  expect(gr.businessUnits.map(b=>b.label)).toEqual(['HOME-A','HOME-B','HOME-C','HOME-D']);
  expect(gr.companies.map(c=>c.people)).toEqual([3,1,1,1]);
  for(const p of ['ctro','ec'] as RewardDeskPersona[])expect(keysOf(await rewardBudget(f.who[p],companies)),p).toEqual(['A','B','C','D']);
  // The PBP sits on A and B and is an employee of A: A's budget is withheld whole, B is shown, C and D are not theirs.
  const pbp=await rewardBudget(f.who.pbp,companies);
  expect(keysOf(pbp)).toEqual(['B']);
  expect(pbp.withheld).toEqual([{company:f.units.A.company,reason:'restricted'}]);
  expect(pbp.companies.map(c=>c.id).sort()).toEqual([f.units.A.companyId,f.units.B.companyId].sort());
  // Their own record and the BU CEO direct report are never counted in the PBP's headcount for A.
  expect(pbp.companies.find(c=>c.id===f.units.A.companyId)?.people).toBe(1);
  // Scope narrowing never widens.
  expect(keysOf(await rewardBudget(f.who.gr,[f.units.C.companyId]))).toEqual(['C']);
  expect(keysOf(await rewardBudget(f.who.pbp,[f.units.C.companyId,f.units.D.companyId]))).toEqual([]);
 },120_000);

 it('filters by business unit and company on the server',async()=>{
  const bu=await rewardBudget(f.who.gr,companies,{businessUnit:f.units.B.businessUnitId});
  expect(keysOf(bu)).toEqual(['B']);expect(bu.businessUnit).toBe(f.units.B.businessUnitId);
  expect(bu.companies.map(c=>c.id)).toEqual([f.units.B.companyId]);
  const co=await rewardBudget(f.who.ctro,companies,{company:f.units.D.companyId});
  expect(keysOf(co)).toEqual(['D']);expect(co.companies).toHaveLength(4);
  // An unknown or out-of-scope choice falls back to everything in view.
  expect(keysOf(await rewardBudget(f.who.gr,companies,{businessUnit:'00000000-0000-4000-8000-000000000000',company:'not-a-company'}))).toEqual(['A','B','C','D']);
 },120_000);

 it('reports exactly the engine figures of each review for the same viewer',async()=>{
  for(const p of ['gr','ctro','ec','pbp'] as RewardDeskPersona[]){
   const value=await rewardBudget(f.who[p],companies);
   expect(value.rows.length,p).toBeGreaterThan(0);
   for(const row of value.rows){
    const v=await getRewardUnit(f.who[p],row.unitId);
    for(const plan of ['standard','h'] as const){
     const engine=v.budgets[plan],mine=plan==='standard'?row.standard:row.h;
     if(!mine){expect(engine.payrollCents,`${p} ${row.company} ${plan}`).toBe(0);continue;}
     expect({payrollCents:mine.payrollCents,pools:mine.pools,used:mine.used,bonusPoolCents:mine.bonusPoolCents,standardBonusCents:mine.standardBonusCents,
      increasesCents:mine.increasesCents,reductionsCents:mine.reductionsCents,lumpCents:mine.lumpCents,bonusUsedCents:mine.bonusUsedCents},`${p} ${row.company} ${plan}`)
      .toEqual({payrollCents:engine.payrollCents,pools:engine.pools,used:engine.used,bonusPoolCents:engine.bonusPoolCents,standardBonusCents:engine.standardBonusCents,
       increasesCents:engine.increasesCents,reductionsCents:engine.reductionsCents,lumpCents:engine.lumpCents,bonusUsedCents:engine.bonusUsedCents});
    }
    expect(row.standard.payrollCents,`${p} ${row.company} payroll`).toBeGreaterThan(0);
   }
   // Company C carries the confirmed budget-cap exemption, which is Group Rewards' to see (reward_governance), as on Home.
   const c=value.rows.find(r=>r.unitId===f.units.C.id);if(c)expect(c.exempt,p).toBe(p==='gr');
  }
 },180_000);

 it('adds companies together in integer cents and bands utilisation as v42 does',()=>{
  const plan=(n:number)=>({people:1,payrollCents:n,pools:[n,1,2] as [number,number,number],used:[1,n,3] as [number,number,number],bonusPoolCents:n,standardBonusCents:2,increasesCents:3,reductionsCents:1,lumpCents:4,bonusUsedCents:5});
  expect(addRewardBudgetPlans([plan(10),plan(20)])).toEqual({people:2,payrollCents:30,pools:[30,2,4],used:[2,30,6],bonusPoolCents:30,standardBonusCents:4,increasesCents:6,reductionsCents:2,lumpCents:8,bonusUsedCents:10});
  expect(rewardBudgetBand(7_000,10_000,8_000,10_000,false)).toBe('warn');
  expect(rewardBudgetBand(8_000,10_000,8_000,10_000,false)).toBe('ok');
  expect(rewardBudgetBand(10_000,10_000,8_000,10_000,false)).toBe('ok');
  expect(rewardBudgetBand(10_001,10_000,8_000,10_000,false)).toBe('block');
  expect(rewardBudgetBand(10_001,10_000,8_000,10_000,true)).toBe('exc');
 });
});
