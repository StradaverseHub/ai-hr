/** Board 189d139a — budget sharing within a Business Unit, the pure parts (docs/adr/2026-12-14-reward-budget-sharing.md):
 *  - surplus arithmetic: approved transfers move pools, waiting transfers out hold the giver's surplus, nothing else moves;
 *  - the engine: an approved transfer lowers the giver's pool and raises the receiver's by the same amount before every
 *    check (POOL-03 and BUD-01 per company), shows a POOL-11 exception on both, and changes nothing without sharing;
 *  - the Business Unit total never exceeds the sum of the companies' own pools;
 *  - the flag's wording and the box line. */
import {describe,expect,it} from 'vitest';
import {calculateRewards} from '../packs/rewards/engine';
import {defaultPolicy,emptyFacts,emptyRecommendation,type RewardEntry} from '../packs/rewards/model';
import {baselineRewardLimits} from '../packs/rewards/limit-controls-model';
import {
 REWARD_TRANSFER_FLAG,rewardPendingHold,rewardPoolAdjustments,rewardTransferAvailable,rewardTransferFlagMessage,rewardTransferInputProblem,rewardTransferLine,
 rewardUnitTransfersFrom,type RewardUnitTransfer,type RewardUnitTransfers,
} from '../packs/rewards/budget-sharing-model';
import {flagSection,flagText} from '../app/rewards/[unitId]/desk/flag-text';
import {rewardRuleReference} from '../packs/rewards/applied-rules-model';

const policy=()=>({...defaultPolicy(2026),patActual:100,patTarget:100,ranges:{'12':[300000,500000,700000] as [number,number,number],H:[100000,200000,300000] as [number,number,number]}});
const entry=(id:string,grade='12'):RewardEntry=>({id,source:{employmentId:id,personId:`person-${id}`,compensationId:`comp-${id}`,gradeId:null,employeeCode:id,name:id,grade,basicCents:500000,currency:'MYR',payMode:'monthly',
 hiredOn:'2020-01-01',confirmedOn:'2020-04-01',notice:false,lastPayChange:null,confirmationPayChange:false,performanceReviewId:null,performanceRating:null},
 facts:{...emptyFacts(),reviewed:true,talent:'SCORE',performance:'ME'},recommendation:emptyRecommendation()} as RewardEntry);
let n=0;
const transfer=(over:Partial<RewardUnitTransfer>):RewardUnitTransfer=>({id:`t${++n}`,direction:'out',budget:'salary',plan:'standard',pool:'merit',amountCents:10000,status:'approved',revision:2,
 otherUnitId:'u-other',otherCompany:'Fictional Beta Sdn Bhd',otherStatus:'draft',raisedAt:'2026-12-14T00:00:00Z',raisedSeat:'bg',decidedAt:null,reversedAt:null,reason:null,decisionReason:null,...over});
const sharing=(transfers:RewardUnitTransfer[]):RewardUnitTransfers=>({sharing:{id:'s',active:true,salary:true,bonus:true,included:true},seat:{raise:false,reverse:false,decide:false},transfers,units:[]});

describe('surplus arithmetic',()=>{
 it('moves only approved transfers, per plan, budget and pool',()=>{
  const adj=rewardPoolAdjustments([transfer({amountCents:30000}),transfer({direction:'in',pool:'special',amountCents:5000}),transfer({budget:'bonus',pool:null,plan:'h',direction:'in',amountCents:7000}),
   transfer({status:'requested',amountCents:99900}),transfer({status:'returned',amountCents:99900}),transfer({status:'reversed',amountCents:99900})]);
  expect(adj.standard).toEqual({salary:[-30000,0,5000],bonus:0});
  expect(adj.h).toEqual({salary:[0,0,0],bonus:7000});
  expect(rewardPoolAdjustments(null)).toEqual({standard:{salary:[0,0,0],bonus:0},h:{salary:[0,0,0],bonus:0}});
 });
 it('holds back waiting transfers out of the giver, and leaves one out when it is the one being approved',()=>{
  const waiting=[transfer({status:'requested',amountCents:20000,id:'w1'}),transfer({status:'requested',amountCents:5000,id:'w2'}),
   transfer({status:'requested',direction:'in',amountCents:70000}),transfer({status:'requested',pool:'promotion',amountCents:90000})];
  expect(rewardPendingHold(waiting,'salary','standard','merit')).toBe(25000);
  expect(rewardPendingHold(waiting,'salary','standard','merit','w1')).toBe(5000);
  const figures={pools:[100000,50000,20000],used:[60000,0,0],bonusPoolCents:400000,bonusUsedCents:390000};
  // Pool 1,000 − recommended 600 − waiting 250 = 150 ringgit.
  expect(rewardTransferAvailable(figures,waiting,'salary','standard','merit')).toBe(15000);
  expect(rewardTransferAvailable(figures,waiting,'salary','standard','merit','w1')).toBe(35000);
  expect(rewardTransferAvailable(figures,waiting,'salary','standard','promotion')).toBe(-40000);
  expect(rewardTransferAvailable(figures,[],'bonus','standard',null)).toBe(10000);
 });
 it('refuses malformed input before any database call',()=>{
  const ok={fromUnitId:'a',toUnitId:'b',budget:'salary' as const,plan:'standard' as const,pool:'merit' as const,amountCents:100000,reason:'Shift surplus merit to the receiving company'};
  expect(rewardTransferInputProblem(ok)).toBeNull();
  expect(rewardTransferInputProblem({...ok,toUnitId:'a'})).toBe('pair');
  expect(rewardTransferInputProblem({...ok,pool:null})).toBe('pool');
  expect(rewardTransferInputProblem({...ok,budget:'bonus'})).toBe('pool');
  expect(rewardTransferInputProblem({...ok,amountCents:100050})).toBe('amount');
  expect(rewardTransferInputProblem({...ok,amountCents:0})).toBe('amount');
  expect(rewardTransferInputProblem({...ok,amountCents:-100})).toBe('amount');
  expect(rewardTransferInputProblem({...ok,reason:'too short'})).toBe('reason');
 });
 it('drops a malformed transfer rather than moving money with it',()=>{
  const parsed=rewardUnitTransfersFrom({sharing:{id:'s',active:true,salary:true,bonus:false,included:true},seat:{raise:true},transfers:[
   {...transfer({}),amountCents:'12300'},{...transfer({}),amountCents:-5},{...transfer({}),budget:'bonus',pool:'merit'},{...transfer({}),plan:'ec'},{...transfer({}),direction:'sideways'}]});
  expect(parsed?.transfers.map(x=>x.amountCents)).toEqual([12300]);
  expect(parsed?.seat).toEqual({raise:true,reverse:false,decide:false});
  expect(rewardUnitTransfersFrom(null)).toBeNull();
  expect(rewardUnitTransfersFrom({transfers:[]})).toBeNull();
 });
});

describe('the engine with transfers',()=>{
 // Two people at RM 5,000, one on a 2% merit: the transfer amounts below are worked from the engine's own surplus.
 const rows=()=>{const r=[entry('a'),entry('b')];r[0].recommendation.meritBp=200;return r;};
 const p=policy();
 const run=(transfers:RewardUnitTransfer[]|null)=>calculateRewards(rows(),p,{limits:{...baselineRewardLimits(p),...(transfers?{transfers:sharing(transfers)}:{})}});
 it('changes nothing without sharing, or with only waiting, returned or reversed transfers',()=>{
  const plain=run(null);
  for(const status of ['requested','returned','reversed'] as const){
   const other=run([transfer({status,amountCents:30000})]);
   expect(other.budgets.standard.pools).toEqual(plain.budgets.standard.pools);
   expect(other.flags.map(f=>f.code)).toEqual(plain.flags.map(f=>f.code));
   expect(other.rows.map(r=>r.newBasicCents)).toEqual(plain.rows.map(r=>r.newBasicCents));
  }
  expect(plain.budgets.standard.ownPools).toBeUndefined();
 });
 it('lowers the giver\'s pool, flags it POOL-11 and blocks once it goes over its reduced pool',()=>{
  const plain=run(null),own=plain.budgets.standard.pools[0],spare=own-plain.budgets.standard.used[0];
  expect(spare).toBeGreaterThan(200);
  const blocked=(r:ReturnType<typeof run>)=>r.flags.some(f=>f.code==='POOL-03'&&f.severity==='block');
  expect(blocked(plain)).toBe(false);
  const half=Math.floor(spare/200)*100;
  const within=run([transfer({amountCents:half})]);
  expect(within.budgets.standard.ownPools).toEqual(plain.budgets.standard.pools);
  expect(within.budgets.standard.pools[0]).toBe(own-half);
  expect(within.flags).toContainEqual(expect.objectContaining({code:'POOL-11',severity:'exception'}));
  expect(blocked(within)).toBe(false);
  // Moving away more than the surplus leaves the giver over its reduced pool: blocked as today.
  expect(blocked(run([transfer({amountCents:spare+10000})]))).toBe(true);
 });
 it('raises the receiver\'s pool by the same amount, so the Business Unit total equals the sum of own pools',()=>{
  const giver=run([transfer({amountCents:10000})]),receiver=run([transfer({direction:'in',amountCents:10000})]),plain=run(null);
  const total=(r:ReturnType<typeof run>)=>r.budgets.standard.pools.reduce((a,b)=>a+b,0);
  expect(total(giver)+total(receiver)).toBe(2*total(plain));
  expect(receiver.flags).toContainEqual(expect.objectContaining({code:'POOL-11',severity:'exception'}));
 });
 it('moves a bonus transfer on the bonus pool only, keeping per-person amounts',()=>{
  const plain=run(null),bonus=run([transfer({budget:'bonus',pool:null,direction:'in',amountCents:50000})]);
  expect(bonus.budgets.standard.bonusPoolCents).toBe(plain.budgets.standard.bonusPoolCents+50000);
  expect(bonus.budgets.standard.ownBonusPoolCents).toBe(plain.budgets.standard.bonusPoolCents);
  expect(bonus.budgets.standard.pools).toEqual(plain.budgets.standard.pools);
  expect(bonus.rows.map(r=>r.newBasicCents)).toEqual(plain.rows.map(r=>r.newBasicCents));
 });
});

describe('wording',()=>{
 it('writes one engine sentence per approved transfer and reads it back for every language',()=>{
  const out=rewardTransferFlagMessage(transfer({amountCents:123400,pool:'special',plan:'h'}));
  expect(out).toBe('Budget transfer approved: JG H special adjustment pool RM 1234 out to Fictional Beta Sdn Bhd.');
  expect(REWARD_TRANSFER_FLAG.test(out)).toBe(true);
  expect(flagText({code:'POOL-11',message:out})).toEqual({key:'transferOut',plan:'h',part:'special',amount:'1234',company:'Fictional Beta Sdn Bhd'});
  const bonus=rewardTransferFlagMessage(transfer({budget:'bonus',pool:null,direction:'in',amountCents:5000}));
  expect(flagText({code:'POOL-11',message:bonus})).toEqual({key:'transferInBonus',plan:'standard',amount:'50',company:'Fictional Beta Sdn Bhd'});
  expect(flagSection({code:'POOL-11',message:bonus})).toBe('bonus');
  expect(flagSection({code:'POOL-11',message:out})).toBe('salary-increase');
  expect(rewardRuleReference({code:'POOL-11',message:out})).toBe('POOL-11');
 });
 it('builds the box line from the engine\'s own pool and the transfers',()=>{
  const line=rewardTransferLine(100000,30000,[transfer({direction:'in',amountCents:20000}),transfer({amountCents:5000}),transfer({status:'requested',amountCents:7000}),
   transfer({status:'returned',amountCents:99900}),transfer({budget:'bonus',pool:null,amountCents:99900}),transfer({plan:'h',amountCents:99900})],'salary','standard');
  // 1,000 + 200 in − 50 out − 70 waiting − 300 used = 780 ringgit.
  expect(line).toEqual({ownCents:100000,inCents:20000,outCents:5000,pendingOutCents:7000,availableCents:78000});
 });
});
